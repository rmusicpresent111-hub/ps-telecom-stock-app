/**
 * Cloudflare D1 proxy — the ONLY piece of the cloud that holds credentials.
 *
 * The client (src/lib/d1-sync.ts) posts
 * { sql, params, pin } and this route forwards the statement to the official
 * Cloudflare REST API:
 *
 *   POST {base}/accounts/{accountId}/d1/database/{databaseId}/query
 *
 * SERVER-MANAGED MODE (v2.28.0 — the only mode):
 *  Credentials come EXCLUSIVELY from the deployment's environment variables
 *  (CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_D1_DATABASE_ID, CLOUDFLARE_D1_API_TOKEN).
 *  The app bundle — APK or web — carries no Cloudflare keys at all, so an
 *  expired/revoked token is fixed by a Vercel env change, never an APK
 *  rebuild, and the token can never be extracted from a client.
 *
 * AUTH (who may relay SQL through this route?):
 *  - Same-origin browser calls (the Vercel site itself): allowed — they are
 *    the user's own app, already behind the site password gate.
 *  - EVERYTHING else (the APK shell, curl, other sites): must present
 *    body.pin === SYNC_PIN (falls back to NEXT_PUBLIC_SYNC_PIN). The PIN is
 *    compared timing-safely. Wrong/missing pin → 403.
 *
 * Hardening:
 *  - Per-IP in-memory rate limit: 90 requests / rolling 60s window (429).
 *  - SQL payload capped at 1 MB; bound params strictly validated.
 *  - CORS: preflight + permissive ACAO so the APK WebView fallback and any
 *    future cross-origin FIRST-PARTY host can call it; the pin gate above is
 *    what actually protects the endpoint.
 *
 * CLOUDFLARE_API_BASE env var can override the API base (used by the local
 * d1-mock mini-service for end-to-end testing). Defaults to the real API.
 */

import { NextRequest, NextResponse } from 'next/server';
import { createHash, timingSafeEqual } from 'node:crypto';

const CF_BASE = process.env.CLOUDFLARE_API_BASE || 'https://api.cloudflare.com/client/v4';
const TIMEOUT_MS = 30_000;
const MAX_SQL_LENGTH = 1_000_000;
/** v2.45.1 audit: bound the whole request body — previously only `sql` was
 *  capped and `params` could be unbounded (memory/upstream DoS). 3MB leaves
 *  headroom above the sync engine's 450K-char row payloads (encrypted+base64). */
const MAX_BODY_BYTES = 3_000_000;

interface D1RequestBody {
  /** Ignored — credentials are server-side only since v2.28.0. */
  accountId?: string;
  databaseId?: string;
  apiToken?: string;
  sql?: string;
  params?: unknown[];
  /** Sync PIN — required from EVERY caller (v2.45.1 audit: the old
   *  same-origin exemption let any visitor of the site run arbitrary
   *  DML from devtools without knowing the PIN). The app client already
   *  sends its PIN on every request, so this changes nothing for it. */
  pin?: string;
}

// ---- CORS (APK / first-party cross-origin callers) ----

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Access-Control-Max-Age': '86400',
  Vary: 'Origin',
};

export async function OPTIONS(): Promise<NextResponse> {
  return new NextResponse(null, { status: 204, headers: CORS_HEADERS });
}

// ---- Per-IP rate limiting (module-scope; in-memory, pruned opportunistically) ----

const RATE_WINDOW_MS = 60_000;
// A live sync device spends ~18 req/min on the normal cycle (pull + push +
// clock) plus ONE integrity id-list per minute. 90/IP/min leaves headroom
// while keeping brute-force pin guessing impractical (10-digit space).
const RATE_MAX_REQUESTS = 90;

const rateMap = new Map<string, { count: number; resetAt: number }>();

function clientIp(req: NextRequest): string {
  // v2.35.0 audit: use the LAST entry of x-forwarded-for — the leftmost value
  // is client-supplied and spoofable on platforms that append; the last one
  // is added by our own edge (Vercel/Caddy set it from the real peer).
  const fwd = req.headers.get('x-forwarded-for');
  if (fwd) {
    const parts = fwd.split(',').map((s) => s.trim()).filter(Boolean);
    if (parts.length > 0) return parts[parts.length - 1];
  }
  // v2.53.0 audit — do NOT trust client-supplied x-real-ip: on a host without
  // a stripping proxy a brute-forcer rotates it per request and the 90/min
  // pin-guessing throttle never binds. Everyone without XFF shares one bucket.
  return 'unknown';
}

function checkRateLimit(ip: string): { allowed: boolean; retryAfterS: number } {
  const now = Date.now();
  // Prune expired entries so the map cannot grow without bound.
  for (const [key, entry] of rateMap) {
    if (entry.resetAt <= now) rateMap.delete(key);
  }

  const entry = rateMap.get(ip);
  if (!entry || entry.resetAt <= now) {
    rateMap.set(ip, { count: 1, resetAt: now + RATE_WINDOW_MS });
    return { allowed: true, retryAfterS: 0 };
  }

  entry.count += 1;
  if (entry.count > RATE_MAX_REQUESTS) {
    return { allowed: false, retryAfterS: Math.max(1, Math.ceil((entry.resetAt - now) / 1000)) };
  }
  return { allowed: true, retryAfterS: 0 };
}

// ---- Response helper ----

interface D1Response {
  ok: boolean;
  rows?: Record<string, unknown>[];
  changes?: number;
  error?: string;
  /** Stable machine code so the UI can show a translated message. */
  errorCode?: string;
  status?: number;
}

function json(payload: D1Response, status = 200): NextResponse {
  return NextResponse.json(payload, {
    status,
    headers: { 'Cache-Control': 'no-store', ...CORS_HEADERS },
  });
}

// ---- Auth helpers ----

/** Constant-time pin comparison (both sides hashed to fixed length first). */
function pinMatches(candidate: string, serverPin: string): boolean {
  const a = createHash('sha256').update(candidate).digest();
  const b = createHash('sha256').update(serverPin).digest();
  return timingSafeEqual(a, b);
}

/**
 * Stable error codes the client UI maps to translated, friendly messages.
 * Keep in sync with the d1-sync client and the i18n keys.
 */
type CloudErrorCode = 'ids_wrong' | 'token_invalid' | 'ids_malformed' | 'rate_limit' | 'missing_creds';

/**
 * Maps raw Cloudflare API failures to short, actionable messages a shop owner
 * can act on (the raw detail is kept in parentheses when available).
 */
function friendlyCloudflareError(
  status: number,
  parsed: { errors?: { message?: string; code?: number }[] } | null,
  rawText: string
): { message: string; code?: CloudErrorCode } {
  const cfMsg = parsed?.errors?.[0]?.message || '';
  const cfCode = parsed?.errors?.[0]?.code || 0;
  const lower = `${cfMsg} ${rawText}`.toLowerCase();

  if (status === 404 || cfCode === 7003 || lower.includes('could not route')) {
    return { message: `Cloudflare Account ID or Database ID is wrong (server env)${cfMsg ? ` (${cfMsg})` : ''}`, code: 'ids_wrong' };
  }
  if (status === 403 || cfCode === 9109 || cfCode === 10000 || lower.includes('authentication error') || lower.includes('unauthorized')) {
    return { message: `The server's Cloudflare API token is invalid or expired — update the CLOUDFLARE_D1_API_TOKEN env var on the deployment${cfMsg ? ` (${cfMsg})` : ''}`, code: 'token_invalid' };
  }
  if (status === 400 && lower.includes('invalid')) {
    return { message: `Cloudflare Account ID or Database ID looks malformed (server env)${cfMsg ? ` (${cfMsg})` : ''}`, code: 'ids_malformed' };
  }
  if (status === 429) {
    return { message: 'Cloudflare rate limit reached — please wait a minute and try again', code: 'rate_limit' };
  }
  return {
    message: (
      cfMsg ||
      (rawText && rawText.length < 400 ? rawText : `Cloudflare API returned HTTP ${status}`)
    ),
  };
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  // ---- Per-IP rate limit (also throttles pin guessing) ----
  const limit = checkRateLimit(clientIp(req));
  if (!limit.allowed) {
    return json({ ok: false, error: 'Too many requests' }, 429);
  }

  let body: D1RequestBody;
  try {
    // v2.45.1 audit: reject oversized bodies before parsing them.
    const contentLength = Number(req.headers.get('content-length') || 0);
    if (contentLength > MAX_BODY_BYTES) {
      return json({ ok: false, error: 'Request body too large' }, 413);
    }
    body = (await req.json()) as D1RequestBody;
  } catch {
    // v2.55.0 audit — validation rejections returned HTTP 200 (only 403/429/413
    // used real codes): monitoring and curl could not tell a rejection from a
    // success. Status codes only — the gate order, PIN check and param binding
    // are untouched, and the first-party client keys off body.ok.
    return json({ ok: false, error: 'Invalid request body' }, 400);
  }

  // ---- Auth gate: EVERY caller must present the sync PIN ----
  // v2.45.1 audit: the previous same-origin exemption meant anyone simply
  // VISITING the deployed site could fire arbitrary DML (DELETE/INSERT/SELECT
  // all passed the statement guard — only DDL was blocked) from devtools
  // without knowing the PIN, and even forge plaintext rows that every device
  // would apply. The client always sends its PIN, so this costs it nothing.
  {
    const serverPin = (process.env.SYNC_PIN || process.env.NEXT_PUBLIC_SYNC_PIN || '').trim();
    if (!serverPin) {
      return json(
        { ok: false, error: 'Sync server auth is not configured (set SYNC_PIN in the deployment env vars)', errorCode: 'pin_unconfigured' },
        403
      );
    }
    const pin = typeof body.pin === 'string' ? body.pin.trim() : '';
    if (!pin || !pinMatches(pin, serverPin)) {
      return json({ ok: false, error: 'Invalid sync PIN', errorCode: 'pin_invalid' }, 403);
    }
  }

  // ---- Credentials: SERVER ENV ONLY (the client never sends any) ----
  const accountId = (process.env.CLOUDFLARE_ACCOUNT_ID || '').trim();
  const databaseId = (process.env.CLOUDFLARE_D1_DATABASE_ID || '').trim();
  const apiToken = (process.env.CLOUDFLARE_D1_API_TOKEN || '').trim();

  // v2.53.0 audit — a non-string truthy body.sql (number/object) used to
  // reach .trim() and throw a TypeError → generic 500. Validate the type
  // explicitly, same contract as body.pin.
  const rawSql = typeof body.sql === 'string' ? body.sql : '';
  const sql = rawSql.trim();
  const params = Array.isArray(body.params) ? body.params : undefined;

  // v2.77.0 audit — content-length can be absent (chunked transfer), which
  // would skip the pre-parse cap above. Enforce the same byte budget on the
  // PARSED body too (SQL text + bound params), so no path can relay an
  // unbounded payload to the D1 endpoint.
  {
    let paramBytes = 0;
    if (params) {
      try {
        paramBytes = JSON.stringify(params).length;
      } catch {
        return json({ ok: false, error: 'Invalid request body' }, 400);
      }
    }
    if (sql.length + paramBytes > MAX_BODY_BYTES) {
      return json({ ok: false, error: 'Request body too large' }, 413);
    }
  }

  if (!accountId || !databaseId || !apiToken) {
    return json({
      ok: false,
      error: 'Cloud sync is not configured on this server (CLOUDFLARE_ACCOUNT_ID / CLOUDFLARE_D1_DATABASE_ID / CLOUDFLARE_D1_API_TOKEN env vars missing)',
      errorCode: 'missing_creds',
    });
  }
  if (!sql) {
    return json({ ok: false, error: 'Missing sql' }, 400);
  }
  if (sql.length > MAX_SQL_LENGTH) {
    return json({ ok: false, error: 'SQL payload too large' }, 413);
  }
  // v2.35.0 audit: statement guard — the proxy is only meant to relay the
  // sync engine's single parameterized statements against sync_data. Reject
  // multi-statement strings and any DDL/PRAGMA/ATTACH so a same-origin
  // visitor cannot DROP/ALTER the database from devtools.
  //
  // v2.47.0 audit fix: the client's own `ensureSchema()` bootstrap DDL
  // (CREATE TABLE/INDEX IF NOT EXISTS for the three sync_* tables) was
  // rejected by this very guard since v2.35.0 — every FRESH device failed
  // connectSync with "Forbidden SQL statement" and could never join/create
  // a shop, and a dropped table could never self-heal. The exact idempotent
  // bootstrap statements are now whitelisted; everything else stays blocked.
  // Still safe: every caller must present the sync PIN (timing-safe) to get
  // here, and the whitelist pins the full statement prefix — no arbitrary
  // CREATE can slip through.
  {
    const noStrings = sql.replace(/'(?:[^']|'')*'/g, "''");
    if ((noStrings.match(/;/g) || []).length > 0) {
      return json({ ok: false, error: 'Multiple SQL statements are not allowed' }, 400);
    }
    const trimmed = noStrings.trim();
    const isBootstrapDdl =
      /^CREATE TABLE IF NOT EXISTS (sync_data|sync_accounts|sync_tombstones)\s*\(/i.test(trimmed) ||
      /^CREATE INDEX IF NOT EXISTS idx_sd_ver\b/i.test(trimmed);
    if (!isBootstrapDdl && /\b(drop|alter|create|pragma|attach|detach|vacuum|reindex)\b/i.test(noStrings)) {
      return json({ ok: false, error: 'Forbidden SQL statement' }, 400);
    }
  }
  // Bound params must be plain scalars — anything else is rejected outright.
  if (params) {
    for (const p of params) {
      const t = typeof p;
      if (!(p === null || t === 'string' || t === 'number' || t === 'boolean')) {
        return json({ ok: false, error: 'Invalid params' }, 400);
      }
    }
  }

  const url = `${CF_BASE}/accounts/${encodeURIComponent(accountId)}/d1/database/${encodeURIComponent(databaseId)}/query`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);

  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(
        params && params.length > 0 ? { sql, params } : { sql }
      ),
      signal: controller.signal,
    });

    const text = await res.text();
    let parsed: {
      success?: boolean;
      errors?: { message?: string; code?: number }[];
      result?: unknown;
    } | null = null;
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = null;
    }

    if (!res.ok || !parsed || parsed.success === false) {
      const fe = friendlyCloudflareError(res.status, parsed, text);
      // Server-side diagnosis: dev.log now shows WHY a cloud call failed
      // (never log the token, the pin, or SQL contents).
      console.log(`[d1-proxy] FAIL http=${res.status} code=${fe.code || 'unknown'}`);
      return json({ ok: false, error: fe.message, errorCode: fe.code, status: res.status });
    }

    // /query returns an array of per-statement results (multi-statement SQL)
    const resultArr = Array.isArray(parsed.result) ? parsed.result : [parsed.result];
    const rows: Record<string, unknown>[] = [];
    let changes = 0;
    for (const r of resultArr) {
      const rr = r as { results?: unknown[]; meta?: { changes?: number } } | null;
      if (rr && Array.isArray(rr.results)) {
        for (const row of rr.results) {
          if (row && typeof row === 'object') rows.push(row as Record<string, unknown>);
        }
      }
      if (rr?.meta && typeof rr.meta.changes === 'number') changes += rr.meta.changes;
    }

    console.log(`[d1-proxy] OK changes=${changes} rows=${rows.length}`);
    return json({ ok: true, rows, changes });
  } catch (e) {
    const err = e as Error;
    const timedOut = err.name === 'AbortError';
    const msg = timedOut
      ? 'Cloudflare request timed out'
      : err.message || 'Network error while contacting Cloudflare';
    console.log(`[d1-proxy] FAIL network=${timedOut ? 'timeout' : 'error'}`);
    return json({ ok: false, error: msg, ...(timedOut ? { errorCode: 'timeout' } : {}) });
  } finally {
    // Never leave a stray 30s abort timer behind, even when fetch throws.
    clearTimeout(timer);
  }
}
