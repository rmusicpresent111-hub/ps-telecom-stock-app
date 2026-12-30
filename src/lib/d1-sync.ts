/**
 * Cloudflare D1 sync engine — PS TELECOM multi-device sync (SECURE v2).
 *
 * Architecture (offline-first, IndexedDB stays the source of truth):
 *  - ACCOUNT: one shop = one Sync ID + PIN. connectSync() registers it in
 *    D1 `sync_accounts` (create) or verifies it (join from another device).
 *    The engine is dormant ('off') until an account is connected.
 *  - E2E ENCRYPTION: every payload is AES-256-GCM encrypted with a key
 *    derived from the PIN (sync-crypto.ts). The D1 token inside the APK
 *    therefore exposes nothing readable. Forged rows fail auth → skipped.
 *  - PUSH: local writes fire notifyLocalDataChanged → near-instant push
 *    (1s micro-batch; ≤5s max wait during continuous writes) of records
 *    newer than the push watermark, then an immediate pull-back. Deletes
 *    go through the local
 *    `pendingDeletes` queue and become ENCRYPTED tombstone rows in the
 *    `_tomb` store (outsiders cannot forge deletions).
 *  - PULL: every 12s (+ boot / network-online / app focus), rows newer than
 *    the pull watermark are decrypted and applied last-writer-wins via the
 *    cloud version (_sv). Rows with un-pushed local edits are never
 *    overwritten.
 *  - INTEGRITY PASS (v2.17.0): after every pull, a watermark-FREE id-diff
 *    runs for EVERY store: any row that exists in the cloud but not locally
 *    is fetched + applied, and any local row missing in the cloud is
 *    re-asserted — so a row can never stay "lost" because of a watermark
 *    edge case. Categories additionally ride the same pass every cycle.
 *  - SERVER-DOMAIN VERSIONS (v2.17.0): outgoing pushes carry
 *    ver = max(record updatedAt, server-normalised now) — a device with a
 *    wrong clock can no longer write rows that other devices' pull
 *    watermarks permanently skip (the real "kokhono ashe kokhono ashe na").
 *  - CONDITIONAL UPSERT (v2.17.0): the cloud only overwrites a payload when
 *    the incoming version is newer — a late push of a stale row can no
 *    longer clobber the cloud's newer copy.
 *  - MERGE ALIASES (v2.17.0): when two devices create the same-named
 *    category, adoption collapses them into one deterministic row and the
 *    loser's id is recorded in a persisted alias map — the zombie row can
 *    never resurrect as a duplicate, and every product pointing at the
 *    loser is rewired to the winner on every device (with a dirty bump so
 *    the fix propagates cloud-wide). Merge losers are STILL never re-asserted
 *    by the heal pass and never pushed (alias map skip).
 *  - CATEGORY DELETES (v2.48.0): the v2.14.0 "categories are immortal"
 *    policy is retired — Manage Categories deletes empty categories through
 *    the normal tombstone pipeline (guarded in offline-service: a category
 *    that still holds products cannot be deleted), so the removal reaches
 *    every device. Merge losers keep the alias protection above.
 *  - SELF-HEAL: if an attacker wipes or poisons cloud rows, devices restore:
 *      (a) rows missing in the cloud are re-asserted from local copies
 *      (b) rows that fail decryption ("poison") are force-overwritten
 *    Heal runs at boot and every 6h.
 *  - CLOCK SKEW: every cycle reads D1 server time; pushes carry a
 *    server-normalised timestamp so wrong device clocks still converge.
 *
 * D1 REST notes (verified against the live API):
 *  - one statement per request: {sql, params[]} (array-of-statements bodies
 *    are NOT accepted) → batching = multi-row INSERT ... VALUES (...),(...)
 *  - UPSERT guard: ON CONFLICT ... updated_at = MAX(existing+1, excluded)
 *    keeps cloud versions monotonic (last push wins, never regresses)
 *  - 100 bound parameters max per statement → 16 rows × 5 params per batch
 */

import { getOfflineDB, type OfflineDBSchema } from './offline-db';
import { onLocalDataChanged, onLocalWipe } from './sync-events';
import { DEFAULT_USER_ID } from './local-auth';
import {
  SYNC_SERVER_BASE,
  DEFAULT_SYNC_ID,
  DEFAULT_SYNC_PIN,
  DEFAULT_SYNC_CONFIGURED,
  getSyncAccount,
  setSyncAccount,
  onSyncAccountChanged,
  isStaticWebHost,
  SYNC_ID_RE,
} from './d1-config';
import {
  deriveEncKey,
  encryptRow,
  decryptRow,
  hashPinForAccount,
  safeEqualHex,
  randomSalt,
} from './sync-crypto';

// ============ tunables ============

const POLL_INTERVAL_MS = 12_000; // "realtime" cadence for other devices' changes
const PUSH_DEBOUNCE_MS = 1_000; // near-instant push right after add/edit/delete
const PUSH_MAX_WAIT_MS = 5_000; // continuous writes can't postpone a push beyond this
const REQUEST_TIMEOUT_MS = 25_000;
const RETRY_DELAY_MS = 2_500;
const PULL_PAGE_LIMIT = 400;
const PUSH_ROWS_PER_STMT = 16; // 16 rows × 5 params = 80 (D1 limit: 100 params)
const PUSH_CONCURRENCY = 3;
// Trust clock offsets up to 48h: a phone with a badly-wrong clock (auto-time
// off, battery pull) must still get server-normalised timestamps, otherwise
// its pushes land below every other device's pull watermark and those rows
// NEVER propagate ("category kokhono ashe kokhono ashe na").
const CLOCK_OFFSET_MAX_MS = 48 * 60 * 60 * 1000;
const HEAL_INTERVAL_MS = 6 * 60 * 60 * 1000; // self-heal sweep every 6h
const HEAL_MAX_MISSING = 1000; // cap re-asserts per heal sweep
const MAX_PAYLOAD_JSON = 450_000; // skip pathological rows (JSON chars). v2.45.1 audit: 200K silently dropped media rows FOREVER — the 250KB payment QR (~345K JSON) and dual due photos (~190K) never synced, with zero signal. D1 rows tolerate 2MB, so 450K covers QR + photos + a growing kisti ledger; oversized rows now also log a visible warning.

const SYNCED_STORES = [
  'categories',
  'products',
  'transactions',
  'expenses',
  'cashEntries',
  'serviceTransactions',
  'bills',
  'staffPayments',
  'investments', // v2.20.0 — Others Invest (admin Cash Book)
  'dueEntries',  // v2.23.0 — Due Entry (custom credit ledger, photos + kisti schedule)
  'extraIncome', // v2.38.0 — Extra Income (entries added directly to profit)
  'duePlans',    // v2.46.0 — per-customer payment schedule (Due Book সব বাকি)
  'productCodes', // v2.56.0 — PRD Smart Scanner: barcode/QR ↔ product map
  'adjustments',  // v2.56.0 — PRD §7: stock adjustment request/approval
  'auditLogs',    // v2.56.0 — PRD §15.5: privileged-action audit trail
  'staffUsers',   // v2.56.0 — PRD §14: app-side staff RBAC identities
  // v2.64.0 — Master PRD Phase 2: Purchase Management & Goods Receiving
  'purchases',          // purchase orders (header + status lifecycle)
  'purchaseItems',      // PO ordered lines (ordered vs received counters)
  'goodsReceipts',      // GRN receiving sessions (draft → confirmed)
  'goodsReceiptItems',  // GRN lines (received/damaged/actual cost)
  'labelJobs',          // v2.65.0 — Master PRD Phase 3: label print-job queue
  'damagedMovements',   // v2.66.0 — Master PRD Phase 4 (R4): damaged-state ledger
  'serialItems',        // v2.68.0 — Master PRD Phase 6: per-unit serial/IMEI registry
  'returnExchanges',    // v2.68.0 — Master PRD Phase 6: append-only return/exchange credit notes
  'billingSettings',
] as const;
type SyncStore = (typeof SYNCED_STORES)[number];

/** Encrypted tombstone rows live in this pseudo-store inside sync_data. */
const TOMB_STORE = '_tomb';

const wmKey = (base: string, syncId: string): string => `${base}:${syncId}`;
const WM_PULL = 'd2-pull';
const WM_PUSH = 'd2-push';
const WM_HEAL = 'd2-heal';
// v2.53.0 audit — wipe marker: "Reset All Data" must stick on EVERY device.
// The old raw cloud DELETE was undone within ~60s: other devices' integrity
// passes saw their local rows "missing in the cloud" and re-asserted them,
// refilling the cloud behind the wiping device's back. The wipe now records
// one encrypted marker row; every device that pulls it sweeps its OWN local
// rows and rejects any pre-wipe data row from then on (see applyPulledRow).
const WM_WIPE = 'd2-wipe';
const WIPE_MARKER_STORE = '_wipe';
const WIPE_MARKER_ID = 't:_wipe:1';
let wipeMarkerVer = 0; // server-domain ver of the last observed wipe marker

// ============ status surface (UI) ============

type D1SyncState = 'off' | 'idle' | 'syncing' | 'error' | 'offline';

export interface D1SyncStatus {
  state: D1SyncState;
  lastSyncAt: number; // epoch ms (0 = never)
  lastError: string | null;
}

let status: D1SyncStatus = { state: 'off', lastSyncAt: 0, lastError: null };
const statusListeners = new Set<(s: D1SyncStatus) => void>();

function setStatus(patch: Partial<D1SyncStatus>): void {
  status = { ...status, ...patch };
  statusListeners.forEach((fn) => {
    try {
      fn(status);
    } catch {
      /* listener errors are non-fatal */
    }
  });
}

export function getD1SyncStatus(): D1SyncStatus {
  return status;
}

export function subscribeD1Status(fn: (s: D1SyncStatus) => void): () => void {
  statusListeners.add(fn);
  return () => {
    statusListeners.delete(fn);
  };
}

// ============ low-level transport ============

type Row = Record<string, unknown> & { id: string };

function isNetworkError(msg?: string): boolean {
  if (!msg) return false;
  return /timeout|failed to fetch|network|offline|unavailable|aborted|dns|socket/i.test(msg);
}

/** Cached native-runtime probe (CapacitorHttp patches fetch → CORS-free). */
let nativeRt: boolean | null = null;
async function isNativeRuntime(): Promise<boolean> {
  if (nativeRt === null) {
    try {
      const { Capacitor } = await import('@capacitor/core');
      nativeRt = Capacitor.isNativePlatform();
    } catch {
      nativeRt = false;
    }
  }
  return nativeRt;
}

/**
 * One D1 statement per request — ALWAYS through the /api/cloud/d1 proxy
 * (v2.28.0: the app carries ZERO cloud credentials; the proxy injects the
 * SERVER's own CLOUDFLARE_* env vars. The old direct-to-Cloudflare native
 * path is gone, so an expired/revoked token can never be baked into a
 * build again — rotating the token is a Vercel env change, not an APK rebuild).
 *
 * Transport:
 *  - Web (dev server / Vercel): same-origin fetch — the proxy is right there.
 *  - Native (APK): the same proxy on the deployed server
 *    (NEXT_PUBLIC_SYNC_API_URL, e.g. https://artechnologyapp.com) via plain
 *    fetch — CapacitorHttp patches fetch natively, so the cross-origin call
 *    bypasses WebView CORS entirely.
 *
 * Every request carries the device's sync PIN: same-origin calls don't need
 * it, but the proxy requires it from cross-origin callers (the APK) and from
 * any non-browser client — that is the anti-abuse gate protecting the
 * server-side credentials from random SQL relay abuse.
 */
async function d1Query<T = Row>(sql: string, params: unknown[] = []): Promise<T[]> {
  const native = await isNativeRuntime();
  const base = native ? SYNC_SERVER_BASE : '';
  if (native && !base) {
    throw new Error('D1: sync server URL missing in this build (NEXT_PUBLIC_SYNC_API_URL)');
  }
  const pin = getSyncAccount()?.pin || DEFAULT_SYNC_PIN;
  // Timeout via Promise.race (NOT AbortController): CapacitorHttp's native
  // fetch on Android ignores abort signals — race works identically everywhere.
  const exec = (async () => {
    const res = await fetch(`${base}/api/cloud/d1/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sql, params, pin }),
    });
    const body = (await res.json().catch(() => null)) as {
      ok?: boolean;
      rows?: Record<string, unknown>[];
      error?: string;
      errorCode?: string;
    } | null;
    if (!res.ok || !body || typeof body.ok !== 'boolean') {
      const apiMsg = body?.error || `HTTP ${res.status}`;
      throw new Error(`D1: ${apiMsg}`);
    }
    if (body.ok !== true) throw new Error(`D1: ${body.error || 'statement failed'}`);
    return (body.rows ?? []) as T[];
  })();
  // v2.54.0 audit — clear the timeout timer once the race settles; previously
  // EVERY request left a stray 25s timer behind (the route's own rule: never
  // leave a stray abort timer). Harmless but wasteful; also lets failed timers
  // GC promptly on long offline stretches.
  let timerId: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timerId = setTimeout(() => reject(new Error('D1: request timeout')), REQUEST_TIMEOUT_MS);
  });
  return Promise.race([exec, timeout]).finally(() => {
    if (timerId !== undefined) clearTimeout(timerId);
  });
}

/** Query with automatic schema repair + one retry (survives table drops). */
async function d1QuerySafe<T = Row>(sql: string, params: unknown[] = []): Promise<T[]> {
  try {
    return await d1Query<T>(sql, params);
  } catch (err) {
    if (/no such table/i.test((err as Error)?.message || '')) {
      await ensureSchema();
      return d1Query<T>(sql, params);
    }
    throw err;
  }
}

async function ensureSchema(): Promise<void> {
  await d1Query(
    `CREATE TABLE IF NOT EXISTS sync_data (
      user_id TEXT NOT NULL, store TEXT NOT NULL, id TEXT NOT NULL,
      payload TEXT NOT NULL, updated_at INTEGER NOT NULL,
      PRIMARY KEY (user_id, store, id))`
  );
  await d1Query('CREATE INDEX IF NOT EXISTS idx_sd_ver ON sync_data(user_id, updated_at)');
  await d1Query(
    `CREATE TABLE IF NOT EXISTS sync_accounts (
      sync_id TEXT PRIMARY KEY, salt TEXT NOT NULL, code_hash TEXT NOT NULL,
      created_at INTEGER NOT NULL, last_login INTEGER NOT NULL DEFAULT 0)`
  );
  // legacy table kept only so old rows (if any) never error the engine
  await d1Query(
    `CREATE TABLE IF NOT EXISTS sync_tombstones (
      user_id TEXT NOT NULL, store TEXT NOT NULL, id TEXT NOT NULL,
      deleted_at INTEGER NOT NULL, PRIMARY KEY (user_id, store, id))`
  );
}

// ============ engine state ============

let started = false; // engine lifecycle (independent of account presence)
let syncing = false;
let pushAgainAfterCycle = false;
let pushTimer: ReturnType<typeof setTimeout> | null = null;
let pollTimer: ReturnType<typeof setInterval> | null = null;
let clockOffsetMs = 0; // serverNow - localNow (refreshed each cycle)
let clockOffsetUpdatedAt = 0;
let pullWatermark = 0; // server domain (sync_data.updated_at)
let pushWatermark = 0; // DEVICE domain — pushes are selected by record time > this
let lastHealAt = 0;
let lastServerNow = 0;
let lastServerNowAt = 0; // v2.54.0 audit — device-clock time of the lastServerNow sample (drives the serverNowMs projection)
let encKey: CryptoKey | null = null; // AES-GCM payload key for the connected account
let currentSyncId = '';
const tombstoneCache = new Map<string, number>(); // "store:id" → deleted_at (server domain)
const poisonedRows = new Set<string>(); // "store:id" — cloud rows that failed decryption
let tombVerLast = 0; // monotonic generator for outgoing tombstone versions

// v2.17.0 — category merge aliases: loserId → winnerId (chain-resolved).
// Persisted per sync account in syncMeta so merged categories can never
// resurrect as duplicates on ANY pull path, on ANY device.
const catAlias = new Map<string, string>();

function nowMs(): number {
  return Date.now() + clockOffsetMs;
}

/**
 * v2.52.0 audit — server-domain "now" for OUTGOING version stamps.
 * refreshClockOffset() measures the D1 server clock every cycle; when the
 * device clock skews MORE than CLOCK_OFFSET_MAX_MS (battery pull, auto-time
 * off) the correction used to be DISCARDED, so pushes went out stamped with
 * raw device time: an ahead-clock device poisoned every other device's pull
 * watermark (their subsequent pushes then failed the payload CASE guard —
 * rows were ACKed but never stored, silent edit loss), and a behind-clock
 * device's pushes were dropped the same way. The measured sample is still
 * valid beyond the clamp: project it forward with elapsed local time instead
 * of trusting the raw clock, and cap the projection at 7 days of drift.
 */
function serverNowMs(): number {
  // v2.54.0 audit — the projection used to REQUIRE clockOffsetUpdatedAt > 0,
  // which is never set when the measured offset exceeds CLOCK_OFFSET_MAX_MS —
  // exactly the badly-wrong-clock case this function exists for. The fallback
  // then returned the RAW device clock, so a >48h-skewed device published
  // versions stamped months/years ahead (or behind) and permanently poisoned
  // every other device's pull watermark ("kokhono ashe na" again). Project
  // from the SAMPLE time instead and trust it while the measurement is <7
  // days old: identical results for sane clocks (sample refreshed every
  // cycle), correct server-domain stamps for pathological ones. The 7-day
  // cap now bounds the EXTRAPOLATION, not the difference from a skewed local
  // clock (a correct projection looks "insane" next to a wrong clock).
  if (
    lastServerNow > 0 &&
    lastServerNowAt > 0 &&
    Date.now() - lastServerNowAt < 7 * 24 * 60 * 60 * 1000
  ) {
    return lastServerNow + (Date.now() - lastServerNowAt);
  }
  return nowMs();
}

/**
 * v2.54.0 audit — cloud-safe version for a DEVICE-domain timestamp.
 * Outgoing versions are max(recordVer, serverNow) — but recordVer is the
 * row's updatedAt in the DEVICE clock domain, so a device whose clock runs
 * years ahead published versions years ahead: every other device's pull
 * watermark jumped to that future and their real-time updates were skipped
 * by the watermark pull until real time caught up (the exact "kokhono ashe
 * kokhono ashe na" disease the server-domain versioning was built to kill).
 * Clamp the device-domain contribution to serverNow + CLOCK_OFFSET_MAX_MS —
 * a strict no-op for any clock inside the trusted ±48h band, a hard bound
 * for the pathological ones (skewed pushes/deletes now age out of other
 * devices' watermarks within ≤48h instead of never).
 */
function cloudSafeVer(deviceTs: number): number {
  const sNow = serverNowMs();
  return Math.min(Math.max(deviceTs, sNow), sNow + CLOCK_OFFSET_MAX_MS);
}

function recordVersionEpoch(row: Record<string, unknown>): number {
  const raw = (row.updatedAt ?? row.createdAt ?? 0) as string | number | undefined;
  if (typeof raw === 'number') return raw;
  if (typeof raw === 'string') {
    const t = raw.length === 10 ? new Date(`${raw}T00:00:00`).getTime() : new Date(raw).getTime();
    if (!Number.isNaN(t)) return t;
  }
  return 0;
}

function tombKey(store: string, id: string): string {
  return `${store}:${id}`;
}

function stripForCloud(row: Record<string, unknown>): Record<string, unknown> {
  const { _synced: _s, _dirty: _d, _sv: _v, ...rest } = row;
  return rest;
}

async function requireKey(): Promise<CryptoKey> {
  if (!encKey) throw new Error('sync: not connected');
  return encKey;
}

// ============ watermark persistence (syncMeta store) ============

async function loadWatermarks(syncId: string): Promise<void> {
  const db = await getOfflineDB();
  const rows = await db.getAll('syncMeta');
  const kPull = wmKey(WM_PULL, syncId);
  const kPush = wmKey(WM_PUSH, syncId);
  const kHeal = wmKey(WM_HEAL, syncId);
  const kWipe = wmKey(WM_WIPE, syncId);
  for (const r of rows) {
    if (r.userId !== syncId) continue;
    const v = typeof r.data === 'number' ? r.data : 0;
    if (r.key === kPull) pullWatermark = v;
    else if (r.key === kPush) pushWatermark = v;
    else if (r.key === kHeal) lastHealAt = v;
    else if (r.key === kWipe) wipeMarkerVer = v;
  }
}

async function saveWatermark(base: string, syncId: string, value: number): Promise<void> {
  const db = await getOfflineDB();
  const key = wmKey(base, syncId);
  await db.put('syncMeta', { key, userId: syncId, lastSync: value, data: value });
}

async function resetWatermarks(syncId: string): Promise<void> {
  pullWatermark = 0;
  pushWatermark = 0;
  lastHealAt = 0;
  wipeMarkerVer = 0;
  tombstoneCache.clear();
  poisonedRows.clear();
  await saveWatermark(WM_PULL, syncId, 0);
  await saveWatermark(WM_PUSH, syncId, 0);
  await saveWatermark(WM_HEAL, syncId, 0);
  await saveWatermark(WM_WIPE, syncId, 0);
}

// ============ category merge aliases (v2.17.0) ============

function catAliasMetaKey(syncId: string): string {
  return `cat-alias:${syncId}`;
}

async function loadCatAlias(syncId: string): Promise<void> {
  try {
    const db = await getOfflineDB();
    const row = await db.get('syncMeta', catAliasMetaKey(syncId));
    const data = (row?.data ?? {}) as Record<string, string>;
    catAlias.clear();
    for (const [k, v] of Object.entries(data)) {
      if (typeof k === 'string' && typeof v === 'string') catAlias.set(k, v);
    }
  } catch {
    catAlias.clear();
  }
}

async function saveCatAlias(syncId: string): Promise<void> {
  try {
    const db = await getOfflineDB();
    await db.put('syncMeta', {
      key: catAliasMetaKey(syncId),
      userId: syncId,
      lastSync: Date.now(),
      data: Object.fromEntries(catAlias),
    });
  } catch {
    /* alias persistence is best-effort; the in-memory map still guards this session */
  }
}

/** Resolve a (possibly chained) loser id to its final winner id. */
function resolveCatAlias(id: string): string {
  let cur = id;
  for (let i = 0; i < 10 && catAlias.has(cur); i++) cur = catAlias.get(cur) as string;
  return cur;
}

// ============ clock sync (server domain) ============

async function refreshClockOffset(): Promise<void> {
  try {
    const t = await d1Query<{ t: number }>(
      "SELECT CAST(strftime('%s','now') AS INTEGER) * 1000 AS t"
    );
    const serverNow = Number(t[0]?.t ?? 0);
    if (serverNow > 0) {
      const offset = serverNow - Date.now();
      if (Math.abs(offset) < CLOCK_OFFSET_MAX_MS) {
        clockOffsetMs = offset;
        clockOffsetUpdatedAt = Date.now();
      }
      lastServerNow = serverNow;
      // v2.54.0 audit — record the sample time even when the offset is
      // clamped out: serverNowMs's projection needs it to normalise stamps
      // for clocks skewed beyond CLOCK_OFFSET_MAX_MS.
      lastServerNowAt = Date.now();
    }
  } catch {
    /* clock sync is best-effort; pushes proceed with local stamps */
  }
}

// ============ account connect / disconnect ============

type ConnectMode = 'create' | 'join';
type ConnectResult = { ok: boolean; error?: string };

function validateConnectInput(syncId: string, pin: string, mode: ConnectMode): string | null {
  if (!SYNC_ID_RE.test(syncId)) return 'bad-id';
  const min = mode === 'create' ? 6 : 4;
  if (typeof pin !== 'string' || pin.length < min || pin.length > 128) return 'bad-pin';
  return null;
}

/**
 * Register (mode='create') or verify (mode='join') a shop sync account in
 * D1, store it locally and start the engine. Errors (for the UI):
 *   bad-id, bad-pin, taken, not-found, wrong-pin, offline
 */
async function connectSync(
  syncIdRaw: string,
  pin: string,
  mode: ConnectMode
): Promise<ConnectResult> {
  if (isStaticWebHost()) return { ok: false, error: 'static-host' };
  const syncId = syncIdRaw.trim();
  const inputErr = validateConnectInput(syncId, pin, mode);
  if (inputErr) return { ok: false, error: inputErr };

  try {
    await ensureSchema();
    if (mode === 'create') {
      const exists = await d1Query('SELECT 1 AS x FROM sync_accounts WHERE sync_id=?', [syncId]);
      if (exists.length > 0) return { ok: false, error: 'taken' };
      const salt = randomSalt();
      const hash = await hashPinForAccount(pin, salt);
      try {
        await d1Query(
          'INSERT INTO sync_accounts (sync_id, salt, code_hash, created_at, last_login) VALUES (?,?,?,?,?)',
          [syncId, salt, hash, Date.now(), Date.now()]
        );
      } catch (err) {
        if (/unique|constraint/i.test((err as Error)?.message || '')) {
          return { ok: false, error: 'taken' };
        }
        throw err;
      }
    } else {
      const rows = await d1Query<{ salt: string; code_hash: string }>(
        'SELECT salt, code_hash FROM sync_accounts WHERE sync_id=?',
        [syncId]
      );
      const row = rows[0];
      if (!row || typeof row.salt !== 'string' || typeof row.code_hash !== 'string') {
        return { ok: false, error: 'not-found' };
      }
      const hash = await hashPinForAccount(pin, row.salt);
      if (!safeEqualHex(hash, row.code_hash)) return { ok: false, error: 'wrong-pin' };
    }

    // fresh connect → start from watermark 0 so the device fills/republishes
    currentSyncId = syncId;
    encKey = await deriveEncKey(syncId, pin);
    await resetWatermarks(syncId);
    setSyncAccount({ syncId, pin, createdAt: Date.now() });
    setStatus({ state: 'idle', lastError: null });
    void beginCycle(true);
    return { ok: true };
  } catch (err) {
    const msg = (err as Error)?.message || 'connect failed';
    setStatus({ state: isNetworkError(msg) ? 'offline' : 'error', lastError: msg });
    if (isNetworkError(msg)) return { ok: false, error: 'offline' };
    // Deployment has no cloud credentials at all (the proxy answers
    // "Cloud sync is not configured on this server ..."). Distinct,
    // actionable code instead of a generic "fail".
    if (/not configured on this server|missing accountId|server-managed cloud/i.test(msg)) {
      return { ok: false, error: 'no-server-cloud' };
    }
    return { ok: false, error: 'fail' };
  }
}

// ============ AUTO-CONNECT (v2.19.0 — cloud sign-in UI removed) ============

/**
 * Signs the device into the default sync account from the environment
 * (NEXT_PUBLIC_SYNC_ID + NEXT_PUBLIC_SYNC_PIN) with NO user interaction —
 * the sign-in/create/join UI has been removed entirely.
 *
 * Resolution order at boot (startD1Sync):
 *   1. Locally saved account (localStorage) — every previously connected
 *      device keeps working byte-for-byte as before.
 *   2. This auto-connect: join first; if the account does not exist yet the
 *      FIRST device creates it; a concurrent create race is resolved by one
 *      delayed join retry. Failures (wrong-pin / offline / not configured)
 *      leave the engine OFF with the status surface showing why — the app
 *      itself keeps working 100% offline.
 */
async function autoConnectFromEnv(): Promise<void> {
  if (!DEFAULT_SYNC_CONFIGURED || isStaticWebHost()) return;
  const syncId = DEFAULT_SYNC_ID;
  const pin = DEFAULT_SYNC_PIN;
  if (!SYNC_ID_RE.test(syncId)) {
    setStatus({ state: 'error', lastError: 'Default Sync ID in .env is malformed (expected PS-XXXX-XXXX style)' });
    return;
  }
  let res = await connectSync(syncId, pin, 'join');
  if (!res.ok && res.error === 'not-found') {
    // First device ever / fresh cloud → register the default account.
    res = await connectSync(syncId, pin, 'create');
    if (!res.ok && res.error === 'taken') {
      // Another device created it in parallel — join after a short grace.
      await new Promise((r) => setTimeout(r, 1500));
      res = await connectSync(syncId, pin, 'join');
    }
  }
  // wrong-pin / bad-pin / offline / no-server-cloud / fail → connectSync
  // already set the status surface (error/offline); stay OFF, never crash.
  void res;
}

// ============ PUSH ============

function chunk<T>(arr: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

// v2.52.0 audit — size-aware push batching. Batches were split by ROW COUNT
// only: 16 rows × up-to-450K payloads ≈ 7.2 MB of SQL against the proxy's
// 1 MB SQL / 3 MB body caps → "SQL payload too large", the WHOLE cycle's
// push failed, nothing was marked pushed, and since chunking is deterministic
// the same poison batch was re-selected forever — one photo/QR-heavy account
// permanently stalled the entire push. Statements are now capped by
// cumulative encrypted bytes AND row count; a failed batch additionally
// falls back to single-row statements so one pathological row can never
// block its siblings.
const MAX_STMT_CHARS = 800_000;
function chunkBySize<T extends { blob: string }>(arr: T[], maxRows: number, maxChars: number): T[][] {
  const out: T[][] = [];
  let cur: T[] = [];
  let chars = 0;
  for (const it of arr) {
    const len = it.blob.length + 80; // blob + SQL scaffolding ≈ 80 chars/row
    if (cur.length >= maxRows || (cur.length > 0 && chars + len > maxChars)) {
      out.push(cur);
      cur = [];
      chars = 0;
    }
    cur.push(it);
    chars += len;
  }
  if (cur.length > 0) out.push(cur);
  return out;
}

interface PushItem {
  store: SyncStore | typeof TOMB_STORE;
  id: string;
  payload: Record<string, unknown>;
  ver: number;
  /** the row's _dirty value when it was collected (used by markPushedRows) */
  dirty?: number;
}

/** Push pending local deletes as encrypted `_tomb` rows + drop cloud rows. */
async function pushPendingDeletes(syncId: string): Promise<void> {
  const key = await requireKey();
  const db = await getOfflineDB();
  const pending = (await db.getAll('pendingDeletes')).filter((p) => p.userId === DEFAULT_USER_ID);
  if (pending.length === 0) return;

  // v2.48.0: categories now delete through the normal tombstone pipeline
  // (Manage Categories — guarded to empty categories only). The v2.13.1
  // legacy purge that silently dropped queued category deletes is retired.
  const seen = new Map<string, number>();
  for (const p of pending) {
    const k = tombKey(p.storeName, p.itemId);
    seen.set(k, Math.max(seen.get(k) ?? 0, p.deletedAt));
  }

  const items: PushItem[] = [];
  for (const [k, deletedAt] of seen.entries()) {
    const idx = k.indexOf(':');
    const storeName = k.slice(0, idx);
    const itemId = k.slice(idx + 1);
    // v2.54.0 audit — deletedAt is DEVICE-domain: an ahead-clock device's
    // delete stamped its tombstone years into the future, poisoning every
    // other device's pull watermark and erasing newer edits tomb-guarded by
    // it. Clamp it like every other device stamp (see cloudSafeVer).
    tombVerLast = Math.max(tombVerLast + 1, cloudSafeVer(deletedAt));
    items.push({
      store: TOMB_STORE,
      id: `t:${storeName}:${itemId}`,
      payload: { sid: storeName, iid: itemId, at: deletedAt },
      ver: tombVerLast,
    });
  }
  const pushed = await pushDataItems(syncId, items, key);

  // v2.54.0 audit — only tombstones the server actually ACKed may drive the
  // cloud DELETE + queue clear below. pushDataItems deliberately does NOT
  // throw when some rows fail standalone (one poison row must not block its
  // siblings) — the old code then cleared the ENTIRE queue and deleted the
  // cloud data rows anyway, so a tombstone INSERT that failed left behind no
  // delete marker while its data row vanished → other devices' integrity
  // pass re-asserted the "deleted" row everywhere (the delete was lost).
  // Failed tombstones stay queued and re-push next cycle (idempotent upsert).
  const pushedTombVers = new Map<string, number>(); // "store:id" → pushed cloud ver
  for (const it of pushed) pushedTombVers.set(String(it.id).slice(2), it.ver);

  // remove the cloud data rows these tombstones hide (OR-groups of pairs)
  // v2.53.0 audit fix — version-bounded DELETE: the old statement had NO ver
  // guard, so a NEWER edit pushed by another device between this device's
  // tomb INSERT and its DELETE (several RTTs apart) was physically removed
  // from the cloud and then wiped locally by the arriving tomb — a silent
  // multi-device edit loss. Each pair is now bounded to its own tombstone's
  // pushed ver: rows pushed AFTER the tomb (updated_at > ver) survive, and
  // the LWW pull treats them as the winner exactly like every other guard.
  const pairs = [...pushedTombVers.entries()].map(([k, ver]) => {
    const idx = k.indexOf(':');
    return { storeName: k.slice(0, idx), itemId: k.slice(idx + 1), ver };
  });
  for (const group of chunk(pairs, 20)) {
    const conds = group.map(() => '(store=? AND id=? AND updated_at<=?)').join(' OR ');
    const params: unknown[] = [syncId];
    for (const it of group) params.push(it.storeName, it.itemId, it.ver);
    await d1QuerySafe(`DELETE FROM sync_data WHERE user_id=? AND (${conds})`, params);
  }

  // clear the local queue + refresh the resurrection-guard cache (ACKed only)
  const tx = db.transaction('pendingDeletes', 'readwrite');
  for (const p of pending) {
    if (pushedTombVers.has(`${p.storeName}:${p.itemId}`)) void tx.store.delete(p.id);
  }
  await tx.done;
  for (const [k, deletedAt] of seen.entries()) {
    if (pushedTombVers.has(k)) tombstoneCache.set(k, deletedAt);
  }
}

function collectPushCandidates(
  store: SyncStore,
  rows: Record<string, unknown>[],
  pushWm: number
): PushItem[] {
  const out: PushItem[] = [];
  for (const row of rows) {
    const recordVer = recordVersionEpoch(row);
    const dirtyAtCollect = typeof row._dirty === 'number' ? row._dirty : 0;
    // v2.47.0 audit fix: rows carrying an UN-CLEARED _dirty are selected even
    // when their recordVer sits below the push watermark. A small backwards
    // clock jump (<60s) used to leave rows written during the blind window
    // permanently below the watermark — the integrity pass skipped them too
    // because the OLD row still existed in the cloud, so those writes never
    // propagated until re-edited. markPushedRows clears _dirty after the
    // server acknowledges, so this converges (re-push is an idempotent
    // conditional UPSERT); oversized payloads keep their stamp and simply
    // warn again each cycle.
    if (recordVer <= pushWm && !(dirtyAtCollect > 0)) continue; // unchanged since last push (device clock domain)
    // v2.17.0 SERVER-DOMAIN VERSIONS: the outgoing cloud version is normalised
    // to push time (server clock). Previously the cloud version was the origin
    // device's LOCAL record time — a device with a behind clock wrote rows
    // below every other device's pull watermark, so those rows NEVER arrived
    // ("kokhono ashe kokhono ashe na"). Selection stays record-based (only
    // re-edited rows are picked); only the published version is normalised.
    const pushVer = cloudSafeVer(recordVer); // v2.54.0 audit — clamp device-domain stamp (see cloudSafeVer)
    const sv = typeof row._sv === 'number' ? row._sv : 0;
    if (sv && sv >= pushVer) continue; // echo guard: row came from the cloud unchanged
    // resurrection guard: a newer tombstone for this id exists — drop locally instead.
    // v2.48.0: categories now OBEY this guard too (Manage Categories deletes
    // empty categories; the marker then correctly blocks re-publishing the
    // dead row). Merge losers are protected by the alias map, not this guard.
    {
      const t = tombstoneCache.get(tombKey(store, String(row.id)));
      if (t !== undefined && t >= pushVer) {
        void (async () => {
          try {
            const db = await getOfflineDB();
            await db.delete(store as 'products', row.id as string);
          } catch {
            /* non-fatal */
          }
        })();
        continue;
      }
    }
    const rowKey = (row.id ?? row.userId ?? DEFAULT_USER_ID) as string;
    const payload = stripForCloud(row);
    // v2.52.0 audit — billingSettings is keyed by userId (single-row store,
    // no `id` field): it used to push under the literal id "undefined" with
    // a payload lacking `id`, and EVERY receiving device rejected it via the
    // payload.id !== row-key integrity check — shop name, GST settings, bill
    // prefix, thermal width, payment QR and signature NEVER reached other
    // devices. Key it by its userId (the store's keyPath value).
    payload.id = rowKey;
    payload.userId = (row.userId as string) ?? DEFAULT_USER_ID;
    if (JSON.stringify(payload).length > MAX_PAYLOAD_JSON) {
      console.warn(`[d1-sync] ${store}/${rowKey} payload exceeds ${MAX_PAYLOAD_JSON} chars — skipped (shrink its photos/QR)`);
      continue; // pathological row
    }
    out.push({ store, id: String(rowKey), payload, ver: pushVer, dirty: dirtyAtCollect });
  }
  return out;
}

async function pushDataItems(
  syncId: string,
  items: PushItem[],
  key: CryptoKey
): Promise<PushItem[]> {
  if (items.length === 0) return [];
  // encrypt first (sequential — WebCrypto handles throughput fine)
  const encrypted: { store: string; id: string; blob: string; ver: number; ref: PushItem }[] = [];
  for (const it of items) {
    const blob = await encryptRow(key, it.payload);
    encrypted.push({ store: it.store, id: it.id, blob, ver: it.ver, ref: it });
  }
  const batches = chunkBySize(encrypted, PUSH_ROWS_PER_STMT, MAX_STMT_CHARS);
  let idx = 0;
  const pushed: PushItem[] = [];
  const pushBatch = async (batch: typeof encrypted): Promise<void> => {
    const placeholders = batch.map(() => '(?,?,?,?,?)').join(',');
    const params: unknown[] = [];
    for (const it of batch) {
      params.push(syncId, it.store, it.id, it.blob, it.ver);
    }
    await d1QuerySafe(
      `INSERT INTO sync_data (user_id, store, id, payload, updated_at) VALUES ${placeholders} ` +
        `ON CONFLICT(user_id, store, id) DO UPDATE SET ` +
        // v2.17.0 CONDITIONAL payload: a late push of a STALE row must never
        // clobber the cloud's newer copy (the old unconditional
        // "payload = excluded.payload" let an out-of-order device silently
        // revert newer data). The version still advances (MAX guard) so the
        // winning payload gets re-pulled by everyone and everything converges.
        `payload = CASE WHEN excluded.updated_at > sync_data.updated_at THEN excluded.payload ELSE sync_data.payload END, ` +
        `updated_at = MAX(sync_data.updated_at + 1, excluded.updated_at)`,
      params
    );
  };
  const worker = async (): Promise<void> => {
    while (idx < batches.length) {
      const my = idx++;
      const batch = batches[my];
      try {
        await pushBatch(batch);
        pushed.push(...batch.map(b => b.ref));
      } catch (err) {
        if (batch.length === 1) throw err;
        // v2.77.0 audit — a 429 rate-limit must NOT fall into the per-row
        // fallback: N standalone requests would each count against the same
        // 90/min window and DEEPEN the lockout. Fail the cycle instead; rows
        // keep their _dirty stamp and re-push on the next poll (the cycle
        // runner stays silent about watermarks — nothing is falsely acked).
        if (/429|too many requests/i.test((err as Error)?.message || '')) throw err;
        // v2.52.0 audit — per-batch isolation: retry each row on its own so
        // one oversized/pathological row can never keep its siblings (and
        // every later batch in the cycle) unpushed forever. A row that fails
        // even standalone is EXCLUDED from the pushed list — it keeps its
        // _dirty stamp and re-pushes next cycle (never falsely acked).
        for (const it of batch) {
          try {
            await pushBatch([it]);
            pushed.push(it.ref);
          } catch (rowErr) {
            console.warn(`[d1-sync] ${it.store}/${it.id} failed even standalone — re-pushes next cycle: ${(rowErr as Error)?.message}`);
          }
        }
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(PUSH_CONCURRENCY, batches.length) }, worker));
  return pushed;
}

/**
 * v2.35.0 audit — mark successfully pushed rows as synced locally
 * (_dirty: 0 + _sv: ver). This makes applyPulledRow's "never clobber an
 * un-pushed local edit" guard REAL: offline-service now stamps _dirty on
 * every write, and this is the only place that clears it after the server
 * acknowledged the row. Rows RE-EDITED while the push was in flight keep
 * their fresh _dirty and re-push on the next cycle.
 */
async function markPushedRows(items: PushItem[]): Promise<void> {
  if (items.length === 0) return;
  try {
    const db = await getOfflineDB();
    const now = Date.now();
    for (const it of items) {
      if (it.store === TOMB_STORE) continue;
      // v2.48.0 audit fix: TOCTOU — the row was read OUTSIDE the write tx, so
      // an edit landing between the get and the put was overwritten with the
      // stale snapshot AND its _dirty cleared → the edit never re-pushed.
      // Re-read inside the same readwrite tx (same pattern as applyPulledRow).
      const tx = db.transaction(it.store as 'products', 'readwrite');
      try {
        const cur = (await tx.store.get(it.id)) as unknown as Row | undefined;
        if (!cur) {
          tx.abort();
          tx.done.catch(() => {});
          continue; // deleted while pushing — nothing to mark
        }
        if (cur._dirty !== it.dirty) {
          tx.abort();
          tx.done.catch(() => {});
          continue; // re-edited mid-push — its own guard protects it
        }
        void tx.store.put({ ...cur, _dirty: 0, _sv: it.ver, _synced: now } as unknown as Row);
        await tx.done;
      } catch {
        /* aborted (re-edited mid-tx) or write failure — row re-pushes next cycle */
      }
    }
  } catch {
    /* non-fatal — worst case the row re-pushes next cycle (idempotent UPSERT) */
  }
}

async function pushOnce(syncId: string): Promise<{ ok: boolean; error?: string }> {
  if (!getSyncAccount() || !encKey) return { ok: false, error: 'no-account' };
  if (syncing) {
    pushAgainAfterCycle = true;
    return { ok: true, error: 'busy' };
  }
  syncing = true;
  setStatus({ state: 'syncing' });
  const cycleStartDeviceMs = Date.now();
  try {
    // v2.17.0 clock-jump guard: the push watermark lives in the DEVICE clock
    // domain. If the clock jumped BACKWARDS (manual change, NTP correction),
    // the watermark sits in the future and every new row would be skipped
    // forever. Reset once — re-pushing is safe (idempotent conditional UPSERTs).
    if (pushWatermark > Date.now() + 60_000) pushWatermark = 0;

    if (Date.now() - clockOffsetUpdatedAt > 10 * 60 * 1000) await refreshClockOffset();

    await pushPendingDeletes(syncId);

    const db = await getOfflineDB();
    const all: PushItem[] = [];
    for (const store of SYNCED_STORES) {
      let rows: Record<string, unknown>[];
      if (store === 'billingSettings') {
        const r = await db.get('billingSettings', DEFAULT_USER_ID);
        rows = r ? [r as unknown as Record<string, unknown>] : [];
      } else {
        rows = (await db.getAllFromIndex(store, 'by-userId', DEFAULT_USER_ID)) as unknown as Record<
          string,
          unknown
        >[];
      }
      all.push(...collectPushCandidates(store, rows, pushWatermark));
    }

    await pushDataItems(syncId, all, encKey).then((pushed) => markPushedRows(pushed));

    pushWatermark = cycleStartDeviceMs;
    await saveWatermark(WM_PUSH, syncId, pushWatermark);
    lastServerNow = lastServerNow || nowMs();
    setStatus({ state: 'idle', lastSyncAt: lastServerNow, lastError: null });
    return { ok: true };
  } catch (err) {
    const msg = (err as Error)?.message || 'push failed';
    const offline = isNetworkError(msg);
    setStatus({ state: offline ? 'offline' : 'error', lastError: msg });
    return { ok: false, error: msg };
  } finally {
    syncing = false;
  }
}

async function pushToD1(userId: string): Promise<{ ok: boolean; error?: string }> {
  const syncId = currentSyncId || getSyncAccount()?.syncId;
  if (!syncId || !encKey) return { ok: false, error: 'no-account' };
  void userId;
  const first = await pushOnce(syncId);
  if (first.ok) return first;
  if (first.error !== 'busy' && isNetworkError(first.error)) {
    await new Promise((r) => setTimeout(r, RETRY_DELAY_MS));
    return pushOnce(syncId);
  }
  return first;
}

let pushBurstStart = 0; // when the current pending push burst began

/** Push immediately; on success pull right back so the device converges fast. */
function firePushNow(userId: string): void {
  pushTimer = null;
  pushBurstStart = 0;
  void pushToD1(userId).then((res) => {
    if (!res.ok) return;
    // our own change just landed in the cloud — grab other devices' updates now
    const syncId = currentSyncId || getSyncAccount()?.syncId;
    if (syncId && encKey) void pullOnce(syncId);
  });
}

function schedulePush(userId: string): void {
  if (!getSyncAccount()) return;
  const now = Date.now();
  if (pushTimer) {
    // writes keep arriving — reschedule, but never beyond PUSH_MAX_WAIT_MS
    if (now - pushBurstStart < PUSH_MAX_WAIT_MS) {
      clearTimeout(pushTimer);
      pushTimer = setTimeout(() => firePushNow(userId), PUSH_DEBOUNCE_MS);
    }
    return;
  }
  pushBurstStart = now;
  pushTimer = setTimeout(() => firePushNow(userId), PUSH_DEBOUNCE_MS);
}

// ============ PULL ============

interface PullRow {
  store: string;
  id: string;
  payload: string;
  ver: number;
}

/**
 * Apply one decrypted tombstone payload ({sid, iid}) with integrity checks.
 * Returns false when the row looks forged/corrupt (caller treats it as poison).
 */
function parseTombPayload(row: PullRow, payload: Record<string, unknown>): { sid: string; iid: string } | null {
  const sid = payload.sid;
  const iid = payload.iid;
  if (typeof sid !== 'string' || typeof iid !== 'string') return null;
  // v2.35.0 audit: validate against the REAL store list. The old lowercase
  // regex rejected every camelCase store (cashEntries, serviceTransactions,
  // staffPayments, dueEntries) — deletes of those never propagated and the
  // integrity pass resurrected them on every other device.
  if (!(SYNCED_STORES as readonly string[]).includes(sid)) return null;
  if (row.id !== `t:${sid}:${iid}`) return null;
  return { sid, iid };
}

async function applyLocalDelete(store: string, id: string, tombVer?: number): Promise<void> {
  const db = await getOfflineDB();
  // v2.48.0 audit fix: TOCTOU — the dirty check ran on a row read OUTSIDE
  // the write tx; an edit stamped between the read and the delete was
  // silently erased. Re-read inside the same readwrite tx and abort when a
  // pending local edit exists (it re-pushes and wins via the MAX guard).
  const tx = db.transaction(store as 'products', 'readwrite');
  try {
    const local = (await tx.store.get(id)) as unknown as Row | undefined;
    if (!local) {
      tx.abort();
      tx.done.catch(() => {});
      return;
    }
    const localDirty = typeof local._dirty === 'number' && local._dirty > 0;
    if (localDirty) {
      tx.abort();
      tx.done.catch(() => {});
      return; // local edit pending — it re-pushes and wins via MAX guard
    }
    // v2.53.0 audit fix — LWW parity with the data-row tomb guard: a tomb
    // only hides writes OLDER than itself (applyPulledRow: t >= ver → skip).
    // applyLocalDelete ignored versions entirely, so a tomb could erase a
    // local row that is NEWER than the tomb (edit raced the delete across
    // devices: B pushed T2, A's tomb T1 arrived after — B's newer copy was
    // wiped and the edit was lost everywhere). A local copy whose synced or
    // record version is ahead of the tomb survives and keeps winning (the
    // ver-bounded cloud DELETE leaves its cloud row intact too).
    if (typeof tombVer === 'number') {
      const localSv = typeof local._sv === 'number' ? local._sv : 0;
      if (Math.max(recordVersionEpoch(local), localSv) > tombVer) {
        tx.abort();
        tx.done.catch(() => {});
        return; // local row is newer than the delete — it wins (LWW)
      }
    }
    void tx.store.delete(id);
    await tx.done;
  } catch {
    /* aborted (edit landed mid-tx) — the edit re-pushes and wins */
  }
}

/**
 * Rewire every local product from category `fromId` to `toId` and BUMP the
 * rows (updatedAt + _dirty) so the fix re-pushes and reaches every device.
 * v2.17.0: the old code remapped without bumping — products that had already
 * been pushed kept their broken categoryId in the cloud forever, so on other
 * devices the product's category looked "missing" (kokhono ashe kokhono na).
 */
async function remapCategoryProducts(fromId: string, toId: string): Promise<number> {
  const db = await getOfflineDB();
  const prods = (await db.getAllFromIndex('products', 'by-userId', DEFAULT_USER_ID)) as unknown as Row[];
  const nowIso = new Date().toISOString();
  const dirty = Date.now();
  let n = 0;
  const tx = db.transaction('products', 'readwrite');
  for (const p of prods) {
    if (p.categoryId !== fromId) continue;
    // v2.54.0 audit — TOCTOU: the product list was read OUTSIDE this write
    // tx, so a sale/stock edit landing between the read and the put was
    // overwritten with the stale snapshot (its stock/price change silently
    // reverted AND re-pushed). Re-read inside the tx like markPushedRows /
    // applyPulledRow do; skip rows that vanished or were already remapped.
    const cur = (await tx.store.get(p.id)) as unknown as Row | undefined;
    if (!cur || cur.categoryId !== fromId) continue;
    void tx.store.put({ ...cur, categoryId: toId, updatedAt: nowIso, _dirty: dirty } as unknown as Row);
    n++;
  }
  await tx.done;
  // v2.52.0 audit — the rewired rows sat dirty with NOTHING scheduled to push
  // them (the poll/online/focus handlers are pull-only): they reached the
  // cloud only when the user next edited something or restarted. Trigger the
  // debounce push like a local edit would.
  if (n > 0) schedulePush(DEFAULT_USER_ID);
  return n;
}

/**
 * When a cloud category arrives whose name matches a local category with a
 * DIFFERENT id, keep a deterministic single row (older createdAt wins; tie ->
 * smaller id wins) and record the loser in the alias map.
 *
 * v2.17.0 fixes vs the old adoption:
 *  - name match is CASE-INSENSITIVE + trimmed (matches ensureCategoryOffline,
 *    so "Mobile" and "mobile" from two devices collapse instead of duplicating)
 *  - the loser is recorded in the persisted ALIAS MAP - its zombie cloud row
 *    can never resurrect as a live duplicate later (e.g. after the winner is
 *    renamed and the name no longer matches)
 *  - EVERY local product pointing at EITHER loser id is rewired to the winner
 *    with a dirty bump - the old code only remapped in one of the two
 *    branches and never re-pushed, leaving orphan products whose category
 *    looked "missing" on other devices
 *  - the local-wins branch no longer overwrites the local winner's data with
 *    the loser's payload (that silently reverted the owner's tile image)
 * Returns 'applied' (caller should put the incoming payload), 'skipped'
 * (incoming row must be dropped) or 'new' (no twin - normal apply).
 */
async function adoptCategory(
  userId: string,
  payload: Record<string, unknown>,
  syncId: string
): Promise<'applied' | 'skipped' | 'new'> {
  const incomingId = String(payload.id);

  // zombie re-arrival: this id already lost a merge - never a live row again
  if (catAlias.has(incomingId)) return 'skipped';

  const db = await getOfflineDB();
  const incomingName = String(payload.name ?? '').trim().toLowerCase();
  const incomingCreated = String(payload.createdAt ?? '');
  if (!incomingName) return 'new';

  const locals = (await db.getAllFromIndex('categories', 'by-userId', userId)) as unknown as Row[];
  const twin = locals.find(
    (c) => String(c.name ?? '').trim().toLowerCase() === incomingName && c.id !== incomingId
  );
  if (!twin) return 'new';

  const twinCreated = String(twin.createdAt ?? '');
  const incomingWins =
    incomingCreated < twinCreated || (incomingCreated === twinCreated && incomingId < twin.id);

  if (incomingWins) {
    // incoming wins: delete the local twin, remap its products, adopt its id
    await remapCategoryProducts(twin.id, incomingId);
    const tx = db.transaction('categories', 'readwrite');
    void tx.objectStore('categories').delete(twin.id);
    await tx.done;
    catAlias.set(twin.id, incomingId);
    await saveCatAlias(syncId);
    // v2.13.1: NO cloud tombstone for the loser - the loser's cloud row
    // simply stays behind as an inert zombie; the alias map (and every
    // device's adoption) skips it on every path forever.
    return 'applied';
  }

  // local twin wins: keep the local row UNTOUCHED (the old code overwrote it
  // with the incoming payload, silently reverting the owner's icon/image),
  // rewire any local product that already references the incoming (loser) id,
  // and remember the loser so it can never come back.
  await remapCategoryProducts(incomingId, twin.id);
  catAlias.set(incomingId, twin.id);
  await saveCatAlias(syncId);
  return 'skipped';
}

/**
 * Apply one decrypted DATA row (store already validated) to IndexedDB.
 * Shared by the watermark pull AND the watermark-free integrity pass so both
 * paths enforce the exact same guards:
 *  - payload integrity (payload.id must match the row key)
 *  - tombstone guard (categories exempt — immortal since v2.14.0)
 *  - billingSettings single-row upsert
 *  - "never clobber an un-pushed local edit" + cloud-version gate
 *  - category merge adoption + zombie alias skip
 *  - v2.17.0: userId forced to DEFAULT_USER_ID (one shop = one sync account;
 *    legacy rows with odd userId values used to land invisible forever)
 * Returns true when the row was applied.
 */
async function applyPulledRow(
  store: string,
  id: string,
  ver: number,
  payload: Record<string, unknown>,
  key: CryptoKey
): Promise<boolean> {
  if (!(SYNCED_STORES as readonly string[]).includes(store)) return false;
  if (payload.id !== id) return false; // integrity: payload must match row key

  // v2.53.0 — wipe marker: a row whose record epoch PREDATES the last wipe is
  // dead data (the owner erased everything at that moment) — even if another
  // device re-asserted it into the cloud in the race window before its own
  // marker pull. Reject it on every apply path (pull + integrity + heal);
  // rows re-created AFTER the wipe carry a newer epoch and pass freely.
  if (wipeMarkerVer > 0 && recordVersionEpoch(payload) < wipeMarkerVer) return false;

  // tombstone guard (v2.48.0: categories included — a delete marker hides
  // the dead category row everywhere; merge losers are alias-protected)
  {
    const t = tombstoneCache.get(tombKey(store, id));
    if (t !== undefined && t >= ver) return false; // deleted after this write — skip
  }

  const db = await getOfflineDB();

  if (store === 'billingSettings') {
    const local = (await db.get('billingSettings', DEFAULT_USER_ID)) as unknown as Row | undefined;
    if (local) {
      // v2.45.1 audit fix: the general path's guards were missing here — a
      // cloud settings row could silently revert an un-pushed local edit
      // (bill prefix, GST mode, admin PIN…). Same dirty + version gates now.
      const localDirty = typeof local._dirty === 'number' && local._dirty > 0;
      if (localDirty) return false; // never clobber an un-pushed local edit
      const localSv = typeof local._sv === 'number' ? local._sv : 0;
      if (localSv >= ver) return false; // already have this (or newer) version
      if (localSv === 0 && recordVersionEpoch(local) > ver) return false;
    }
    payload.userId = DEFAULT_USER_ID;
    payload._sv = ver;
    payload._dirty = 0;
    payload._synced = Date.now();
    // v2.47.0 audit fix: the guard read above and this write were separate
    // transactions — a local edit stamping _dirty between the two was
    // silently overwritten by the cloud payload. Re-check inside the write tx.
    const tx = db.transaction('billingSettings', 'readwrite');
    try {
      const fresh = (await tx.store.get(DEFAULT_USER_ID)) as unknown as Row | undefined;
      if (fresh && typeof fresh._dirty === 'number' && fresh._dirty > 0) {
        tx.abort();
        tx.done.catch(() => {});
        return false; // the local edit wins — it pushes next cycle
      }
      void tx.store.put(payload as unknown as OfflineDBSchema['billingSettings']['value']);
      await tx.done;
    } catch {
      return false; // aborted by the dirty re-check or a write failure
    }
    return true;
  }

  const local = (await db.get(store as 'products', id)) as unknown as Row | undefined;
  if (local) {
    const localDirty = typeof local._dirty === 'number' && local._dirty > 0;
    if (localDirty) return false; // never clobber an un-pushed local edit
    const localSv = typeof local._sv === 'number' ? local._sv : 0;
    if (localSv >= ver) return false; // already have this (or newer) version
    // v2.35.0 audit: belt-and-braces — a never-pulled-back row (_sv: 0) whose
    // own updatedAt is NEWER than the incoming version is an un-synced local
    // edit (pre-update rows / missed stamps); protect it too.
    if (localSv === 0 && recordVersionEpoch(local) > ver) return false;
  }

  // category adoption: a cloud category colliding with a same-name local
  // seed must not become a duplicate — deterministic winner keeps its id
  if (store === 'categories') {
    const res = await adoptCategory(DEFAULT_USER_ID, payload, currentSyncId);
    if (res === 'skipped') return false;
    // 'applied' | 'new' → fall through and put the payload
  }

  // v2.17.0: a product may arrive STILL pointing at a category id that lost
  // a merge on THIS device (the product was pushed before the loser's other
  // device adopted). Rewire through the alias map or it lands as an orphan
  // whose category looks "missing" forever.
  if (store === 'products' && typeof payload.categoryId === 'string') {
    const resolved = resolveCatAlias(payload.categoryId);
    if (resolved !== payload.categoryId) payload.categoryId = resolved;
  }

  payload._sv = ver;
  payload._dirty = 0;
  payload._synced = Date.now();
  payload.userId = DEFAULT_USER_ID; // v2.17.0: legacy userId rows stay visible
  // v2.47.0 audit fix: TOCTOU — the _dirty guard read and this put ran in
  // DIFFERENT transactions. A user write stamping _dirty between the two was
  // overwritten by the cloud payload and, already marked synced, never
  // re-pushed: the payment vanished silently. The re-check now runs inside
  // the same write transaction that applies the row.
  const tx = db.transaction(store as 'products', 'readwrite');
  try {
    const fresh = (await tx.store.get(id)) as unknown as Row | undefined;
    if (fresh && typeof fresh._dirty === 'number' && fresh._dirty > 0) {
      tx.abort();
      tx.done.catch(() => {});
      return false; // the un-pushed local edit wins — it pushes next cycle
    }
    void tx.store.put(payload as unknown as OfflineDBSchema['products']['value']);
    await tx.done;
  } catch {
    return false; // aborted by the dirty re-check or a write failure
  }
  return true;
}

/**
 * v2.17.0 INTEGRITY PASS — the "a row can never stay lost" guarantee.
 *
 * Runs at most once a minute (NOT on every 12s pull — the /api/cloud/d1
 * proxy rate-limits per IP), WATERMARK-FREE, for every store:
 *  (1) ONE combined id-list query diffs every store against the cloud;
 *      any row that exists in the cloud but not locally is fetched and
 *      applied — a watermark skip, a version collision or a fresh-device
 *      race can no longer leave a category/product invisible;
 *  (2) any local row missing in the cloud is re-asserted immediately
 *      (tombstone-guarded for deletable stores) — the owner never waits
 *      up to 6h for the heal sweep.
 * Healthy devices pay ONE tiny id-only SELECT per minute.
 */
const INTEGRITY_INTERVAL_MS = 60_000;
let lastIntegrityAt = 0;

async function integrityPass(syncId: string, key: CryptoKey): Promise<void> {
  const db = await getOfflineDB();
  let fixed = 0;
  try {
    // ONE combined id-list for every synced store (rate-limit friendly)
    const storeList = SYNCED_STORES.map((s) => `'${s}'`).join(',');
    const cloudRows = await d1QuerySafe<{ store: string; id: string }>(
      `SELECT store, id FROM sync_data WHERE user_id=? AND store IN (${storeList})`,
      [syncId]
    );
    const cloudIds = new Map<string, Set<string>>();
    for (const r of cloudRows) {
      let set = cloudIds.get(r.store);
      if (!set) cloudIds.set(r.store, (set = new Set()));
      set.add(String(r.id));
    }

    for (const store of SYNCED_STORES) {
      let locals: Record<string, unknown>[];
      if (store === 'billingSettings') {
        const r = await db.get('billingSettings', DEFAULT_USER_ID);
        locals = r ? [r as unknown as Record<string, unknown>] : [];
      } else {
        locals = (await db.getAllFromIndex(store, 'by-userId', DEFAULT_USER_ID)) as unknown as Record<
          string,
          unknown
        >[];
      }
      const localIds = new Set(locals.map((r) => String(r.id)));
      const cloudIdSet = cloudIds.get(store) ?? new Set<string>();

      // (1) cloud rows missing locally -> fetch + apply (watermark-independent)
      const missingIds = [...cloudIdSet].filter((id) => !localIds.has(id));
      for (const group of chunk(missingIds, 20)) {
        const ph = group.map(() => '?').join(',');
        const rows = await d1QuerySafe<PullRow>(
          `SELECT store, id, payload, updated_at AS ver FROM sync_data WHERE user_id=? AND store=? AND id IN (${ph})`,
          [syncId, store, ...group]
        );
        for (const r of rows) {
          let payload: Record<string, unknown> | null = null;
          try {
            if (typeof r.payload === 'string' && r.payload.startsWith('v1.')) {
              payload = await decryptRow(key, r.payload);
            } else if (typeof r.payload === 'string' && r.payload.startsWith('{')) {
              payload = JSON.parse(r.payload) as Record<string, unknown>;
            }
          } catch {
            payload = null;
          }
          if (!payload) {
            poisonedRows.add(tombKey(r.store, r.id)); // heal later (self-heal sweep)
            console.warn(`[d1-sync] undecryptable row ${r.store}/${r.id} (integrity) — poisoned, queued for heal`);
            continue;
          }
          const ok = await applyPulledRow(r.store, r.id, Number(r.ver), payload, key);
          if (ok) fixed++;
        }
      }

      // (2) local rows missing in the cloud -> re-assert immediately
      const extra: PushItem[] = [];
      for (const row of locals) {
        // v2.52.0 audit — billingSettings has no `id` (keyPath userId): the
        // old String(row.id) computed "undefined" and never matched the
        // correctly-keyed cloud row, so the re-assert loop re-pushed a NEW
        // "undefined" row every sweep. Use the same key rule as the push path.
        const id = String(row.id ?? row.userId ?? DEFAULT_USER_ID);
        if (cloudIdSet.has(id)) continue;
        if (store === 'categories' && catAlias.has(id)) continue; // merged loser — never re-assert
        // v2.53.0 — never re-assert a row the wipe marker already killed:
        // pushing pre-wipe data back would refill the cloud the owner just
        // emptied (every other device would reject it on pull, but the junk
        // rows would linger and reach fresh devices).
        if (wipeMarkerVer > 0 && recordVersionEpoch(row) < wipeMarkerVer) continue;
        const recordVer = recordVersionEpoch(row);
        const pushVer = cloudSafeVer(recordVer); // v2.54.0 audit — clamp device-domain stamp (see cloudSafeVer)
        {
          const t = tombstoneCache.get(tombKey(store, id));
          if (t !== undefined && t >= pushVer) continue; // legitimately deleted elsewhere
        }
        const payload = stripForCloud(row);
        payload.id = id;
        payload.userId = (row.userId as string) ?? DEFAULT_USER_ID;
        if (JSON.stringify(payload).length > MAX_PAYLOAD_JSON) {
          console.warn(`[d1-sync] ${store}/${id} payload exceeds ${MAX_PAYLOAD_JSON} chars — skipped (shrink its photos/QR)`);
          continue;
        }
        extra.push({ store, id, payload, ver: pushVer });
        if (extra.length >= 50) break;
      }
      if (extra.length > 0) {
        await pushDataItems(syncId, extra, key);
        fixed += extra.length;
      }
    }
    if (fixed > 0) console.info(`[d1-sync] integrity pass restored ${fixed} rows`);
  } catch (err) {
    // never break the pull cycle on integrity failures
    console.warn('[d1-sync] integrity pass failed:', (err as Error)?.message);
  }
}

async function pullOnce(syncId: string): Promise<{ ok: boolean; error?: string }> {
  if (isStaticWebHost()) return { ok: false, error: 'static-host' };
  if (!getSyncAccount() || !encKey) return { ok: false, error: 'no-account' };
  if (syncing) return { ok: true, error: 'busy' };
  syncing = true;
  setStatus({ state: 'syncing' });
  const key = encKey;
  try {
    if (Date.now() - clockOffsetUpdatedAt > 10 * 60 * 1000) await refreshClockOffset();

    // v2.77.0 dead-code audit — the local handle was never read here; the
    // pull path works purely on decrypted rows + watermarks.
    let maxVer = pullWatermark;

    // v2.47.0 audit fix — keyset pagination: the old loop advanced the
    // watermark to the page's MAX updated_at and re-queried with a strictly
    // greater comparison, so rows sharing the page's max ver beyond row 400
    // (bulk restore/import: hundreds of rows stamped the same instant) were
    // NEVER delivered by the watermark path. The cursor now continues at
    // (updated_at, store, id) — nothing at or after the page boundary is
    // skipped, regardless of ver ties.
    let cursor: { ver: number; store: string; id: string } | null = null;

    for (;;) {
      const rows = cursor
        ? await d1QuerySafe<PullRow>(
            'SELECT store, id, payload, updated_at AS ver FROM sync_data WHERE user_id=? AND (updated_at > ? OR (updated_at = ? AND (store > ? OR (store = ? AND id > ?)))) ORDER BY updated_at ASC, store ASC, id ASC LIMIT ?',
            [syncId, cursor.ver, cursor.ver, cursor.store, cursor.store, cursor.id, PULL_PAGE_LIMIT]
          )
        : await d1QuerySafe<PullRow>(
            'SELECT store, id, payload, updated_at AS ver FROM sync_data WHERE user_id=? AND updated_at>? ORDER BY updated_at ASC, store ASC, id ASC LIMIT ?',
            [syncId, pullWatermark, PULL_PAGE_LIMIT]
          );
      for (const r of rows) {
        const ver = Number(r.ver);
        maxVer = Math.max(maxVer, ver);

        // ── decrypt (E2E); plaintext tolerated for legacy rows ──
        let payload: Record<string, unknown> | null = null;
        if (typeof r.payload === 'string' && r.payload.startsWith('v1.')) {
          payload = await decryptRow(key, r.payload);
        } else if (typeof r.payload === 'string' && r.payload.startsWith('{')) {
          try {
            payload = JSON.parse(r.payload) as Record<string, unknown>;
          } catch {
            payload = null;
          }
        }
        if (!payload) {
          poisonedRows.add(tombKey(r.store, r.id)); // heal later (self-heal sweep)
          // v2.53.0 audit — decryption failures used to be COMPLETELY silent:
          // the owner got zero signal that a row was unreadable (the heal
          // sweep can only fix rows this device has a local copy of). Log it.
          console.warn(`[d1-sync] undecryptable row ${r.store}/${r.id} — poisoned, queued for heal`);
          continue; // forged/corrupt row — inert, never touches device data
        }

        // ── tombstone rows (encrypted deletes) ──
        if (r.store === TOMB_STORE) {
          // v2.53.0 — wipe marker ("Reset All Data" from another device):
          // sweep local rows, remember the ver, persist it (a reboot before
          // the next pull must still reject pre-wipe rows).
          if (r.id === WIPE_MARKER_ID && payload.sid === WIPE_MARKER_STORE) {
            if (ver > wipeMarkerVer) {
              // v2.54.0 audit — record the marker ver only AFTER the sweep
              // succeeds: a failed sweep now throws → this pull aborts
              // BEFORE the pull watermark advances → the marker is
              // re-delivered next cycle and the (idempotent) sweep retries.
              // The old order stamped the ver first and saved WM_WIPE
              // unconditionally even on failure, so an incomplete "Reset All
              // Data" was never retried and stale rows lingered forever.
              await applyWipeSweep(ver);
              wipeMarkerVer = ver;
              await saveWatermark(WM_WIPE, syncId, ver);
            }
            continue;
          }
          const tomb = parseTombPayload(r, payload);
          if (!tomb) continue; // integrity check failed — ignore
          // v2.48.0: category tombstones now APPLY (Manage Categories deletes
          // empty categories). The v2.14.0 immortal skip is retired — the
          // adoption-era poison rows were wiped from the cloud by the boot
          // purge long ago, and merge losers stay protected by the alias map.
          tombstoneCache.set(tombKey(tomb.sid, tomb.iid), ver);
          await applyLocalDelete(tomb.sid, tomb.iid, ver);
          continue;
        }

        // v2.17.0: one shared apply path for the watermark pull AND the
        // integrity pass (same guards everywhere, no drift between them).
        await applyPulledRow(r.store, r.id, ver, payload, key);
      }
      if (rows.length < PULL_PAGE_LIMIT) break;
      const lastRow = rows[rows.length - 1];
      cursor = { ver: Number(lastRow.ver), store: String(lastRow.store), id: String(lastRow.id) };
      // v2.53.0 audit fix — the mid-loop watermark persist was DANGEROUS: a
      // later page failing (timeout/429/network) left the saved watermark at
      // the last COMPLETED page's max ver, and rows SHARING that ver at the
      // head of the next page were then skipped forever by `updated_at > wm`
      // (the keyset cursor is only correct within a single run). Watermark
      // now advances only AFTER the whole pull loop completes successfully —
      // a failed long pull re-pulls from the old watermark next cycle, which
      // is idempotent (_sv echo guard).
    }

    pullWatermark = maxVer;
    await saveWatermark(WM_PULL, syncId, pullWatermark);

    // v2.17.0: watermark-free existence check both ways — a row can never
    // stay lost because of a watermark/version edge case. Rate-limit friendly:
    // at most once a minute, not on every 12s pull.
    if (Date.now() - lastIntegrityAt >= INTEGRITY_INTERVAL_MS) {
      lastIntegrityAt = Date.now();
      await integrityPass(syncId, key);
    }

    lastServerNow = lastServerNow || nowMs();
    setStatus({ state: 'idle', lastSyncAt: lastServerNow, lastError: null });
    return { ok: true };
  } catch (err) {
    const msg = (err as Error)?.message || 'pull failed';
    const offline = isNetworkError(msg);
    setStatus({ state: offline ? 'offline' : 'error', lastError: msg });
    return { ok: false, error: msg };
  } finally {
    syncing = false;
    if (pushAgainAfterCycle) {
      pushAgainAfterCycle = false;
      schedulePush(DEFAULT_USER_ID);
    }
  }
}

// ============ SELF-HEAL (survives cloud vandalism) ============

/**
 * Re-assert this device's data into the cloud when the cloud copy was
 * vandalised: (a) rows deleted from the cloud are re-pushed from local
 * copies; (b) rows whose ciphertext failed decryption are force-overwritten.
 */
async function healPass(syncId: string): Promise<void> {
  if (!encKey) return;
  // v2.52.0 audit — never run the heal sweep concurrently with an active
  // push/pull cycle: the poll loop used to fire healPass even when pullOnce
  // busy-returned, racing pushOnce for D1 writes and IndexedDB transactions
  // (duplicate re-asserts of the same rows, interleaved watermark writes).
  if (syncing) return;
  // v2.53.0 audit — the v2.52 entry check was TOCTOU: the heal then ran
  // multi-second cloud writes OUTSIDE the flag, so a poll/firePush cycle
  // could interleave with it. Hold the same busy flag push/pull use (their
  // busy-return schedules a retry via pushAgainAfterCycle, nothing is lost).
  syncing = true;
  const key = encKey;

  try {
    // v2.54.0 audit — getOfflineDB() used to run OUTSIDE this try: one
    // rejection (corrupt/unavailable IndexedDB) left `syncing` stuck TRUE
    // forever — every later push/pull/heal busy-returned and cloud sync was
    // bricked until page reload — and surfaced as an unhandled rejection
    // from the poll loop. Move it inside so the catch + finally handle it.
    const db = await getOfflineDB();
    // v2.52.0 audit — one-time cleanup of legacy billingSettings cloud rows:
    // they were pushed under the literal id "undefined" (the store has no id
    // field) and could never pass any device's payload-integrity check, so
    // they lingered forever doing nothing. The correctly-keyed row
    // (id = userId) is pushed by the normal path.
    await d1QuerySafe(
      "DELETE FROM sync_data WHERE user_id=? AND store='billingSettings' AND id='undefined'",
      [syncId]
    );
    // (b) force-overwrite poisoned rows (failed decryption during pulls)
    if (poisonedRows.size > 0) {
      const targets = [...poisonedRows].slice(0, 200);
      for (const k of targets) {
        const idx = k.indexOf(':');
        const store = k.slice(0, idx);
        const id = k.slice(idx + 1);
        let local: Record<string, unknown> | undefined;
        if (store === 'billingSettings') {
          const r = await db.get('billingSettings', DEFAULT_USER_ID);
          local = r ? (r as unknown as Record<string, unknown>) : undefined;
        } else if ((SYNCED_STORES as readonly string[]).includes(store)) {
          const r = await db.get(store as 'products', id);
          local = r ? (r as unknown as Record<string, unknown>) : undefined;
        }
        if (!local) continue;
        // v2.53.0 — never force-overwrite with a pre-wipe row: the wipe marker
        // killed it everywhere, healing it back would refill the cloud.
        if (wipeMarkerVer > 0 && recordVersionEpoch(local) < wipeMarkerVer) {
          poisonedRows.delete(k);
          continue;
        }
        const payload = stripForCloud(local);
        payload.id = id;
        payload.userId = (local.userId as string) ?? DEFAULT_USER_ID;
        const blob = await encryptRow(key, payload);
        // force: payload = ours, ver = poison+1 (monotonic) so pulls re-fetch it
        await d1QuerySafe(
          `UPDATE sync_data SET payload=?, updated_at=MAX(updated_at+1, ?) WHERE user_id=? AND store=? AND id=?`,
          [blob, serverNowMs(), syncId, store, id]
        );
      }
      for (const k of targets) poisonedRows.delete(k);
    }

    // (a) re-push local rows that vanished from the cloud
    let pushed = 0;
    for (const store of SYNCED_STORES) {
      if (pushed >= HEAL_MAX_MISSING) break;
      const cloudIds = new Set(
        (
          await d1QuerySafe<{ id: string }>(
            'SELECT id FROM sync_data WHERE user_id=? AND store=?',
            [syncId, store]
          )
        ).map((r) => String(r.id))
      );
      let locals: Record<string, unknown>[];
      if (store === 'billingSettings') {
        const r = await db.get('billingSettings', DEFAULT_USER_ID);
        // v2.52.0 audit — key the settings row by its userId (keyPath), never
        // String(undefined) — see the billingSettings note in collectPushCandidates.
        locals = r ? [{ ...r, id: r.userId ?? DEFAULT_USER_ID } as unknown as Record<string, unknown>] : [];
      } else {
        locals = (await db.getAllFromIndex(store, 'by-userId', DEFAULT_USER_ID)) as unknown as Record<
          string,
          unknown
        >[];
      }
      const missing: PushItem[] = [];
      for (const row of locals) {
        const id = String(row.id);
        if (cloudIds.has(id)) continue;
        // v2.52.0 audit — CATEGORY RESURRECTION FIX: this sweep still carried
        // the v2.14.0 "categories are immortal" exemption from the tombstone
        // guard, but categories became deletable in v2.48.0. After device A
        // deleted a category (tombstone pushed + cloud row deleted), device B
        // saw it "missing in cloud", re-asserted it at a NEWER version than
        // the tombstone, and the dead category resurrected on every device —
        // including A — forever. It now obeys the tombstone cache like every
        // other store (the integrity pass already did).
        const t = tombstoneCache.get(tombKey(store, id));
        const ver = recordVersionEpoch(row);
        if (t !== undefined && t >= ver) continue; // legitimately deleted elsewhere
        // v2.53.0 — wipe guard: pre-wipe rows must never heal back into the
        // cloud the owner just emptied (same rule as the integrity pass).
        if (wipeMarkerVer > 0 && ver < wipeMarkerVer) continue;
        const payload = stripForCloud(row);
        payload.id = id;
        payload.userId = (row.userId as string) ?? DEFAULT_USER_ID;
        if (JSON.stringify(payload).length > MAX_PAYLOAD_JSON) {
          console.warn(`[d1-sync] ${store}/${id} payload exceeds ${MAX_PAYLOAD_JSON} chars — skipped (shrink its photos/QR)`);
          continue;
        }
        missing.push({ store, id, payload, ver: cloudSafeVer(ver) }); // v2.54.0 audit — clamp device-domain stamp (see cloudSafeVer)
        if (missing.length + pushed >= HEAL_MAX_MISSING) break;
      }
      if (missing.length > 0) {
        await pushDataItems(syncId, missing, key);
        pushed += missing.length;
      }
    }

    lastHealAt = Date.now();
    await saveWatermark(WM_HEAL, syncId, lastHealAt);
    if (pushed > 0) console.info(`[d1-sync] self-heal re-pushed ${pushed} rows`);
  } catch (err) {
    console.warn('[d1-sync] heal failed:', (err as Error)?.message);
  } finally {
    syncing = false;
  }
}

// ============ wipe (Reset All Data) ============

/**
 * v2.53.0 — apply a cloud wipe marker: the owner ran "Reset All Data" on
 * another device. Every local row in the synced stores is erased (matching
 * the wiping device's own unconditional local reset) so the reset sticks
 * everywhere instead of flowing back via integrity re-asserts. Rows edited
 * after the wipe moment can no longer exist locally — new work starts fresh.
 */
async function applyWipeSweep(markerVer: number): Promise<void> {
  const db = await getOfflineDB();
  let n = 0;
  // v2.54.0 audit — the old catch+return was a lie about the caller: pullOnce
  // saves WM_WIPE and advances the pull watermark right after this returns,
  // so a FAILED sweep was persisted as "done" and never retried (this
  // session or after reboot) — pre-wipe rows lingered locally forever and
  // were then re-asserted into the cloud by nothing (their epoch guard kept
  // them) but also never cleaned. Failures now propagate to pullOnce, which
  // aborts the cycle before its watermark advances so the marker is
  // re-delivered and the sweep (idempotent) retries next cycle.
  for (const store of SYNCED_STORES) {
    if (store === 'billingSettings') {
      const row = (await db.get('billingSettings', DEFAULT_USER_ID)) as unknown as Row | undefined;
      if (row && recordVersionEpoch(row) < markerVer) {
        await db.delete('billingSettings', DEFAULT_USER_ID);
        n++;
      }
      continue;
    }
    const tx = db.transaction(store as 'products', 'readwrite');
    let cursor = await tx.store.openCursor();
    while (cursor) {
      const row = cursor.value as unknown as Row;
      if (recordVersionEpoch(row) < markerVer) {
        void cursor.delete();
        n++;
      }
      cursor = await cursor.continue();
    }
    await tx.done;
  }
  if (n > 0) console.info(`[d1-sync] wipe marker applied — cleared ${n} local rows`);
}

async function wipeCloudData(syncId: string): Promise<void> {
  try {
    // v2.53.0 audit fix — a raw cloud DELETE used to be undone within ~60s:
    // every OTHER device's integrity pass saw its local rows "missing in the
    // cloud" and re-asserted them straight back, then the wiping device (its
    // watermarks reset to 0) pulled the shop right back in. The wipe now
    // records one encrypted MARKER row first; every device that pulls it
    // sweeps its own local rows (applyWipeSweep) and permanently rejects
    // pre-wipe data rows (applyPulledRow epoch guard) — the reset sticks.
    const key = await requireKey();
    tombVerLast = Math.max(tombVerLast + 1, serverNowMs());
    await pushDataItems(syncId, [{
      store: TOMB_STORE,
      id: WIPE_MARKER_ID,
      payload: { sid: WIPE_MARKER_STORE, iid: '1', at: Date.now() },
      ver: tombVerLast,
    }], key);
    // delete ONLY data rows — the marker (and the tombstones) survive so
    // every device, including fresh ones, learns about the wipe.
    await d1QuerySafe("DELETE FROM sync_data WHERE user_id=? AND store != '_tomb'", [syncId]);
    await d1QuerySafe('DELETE FROM sync_tombstones WHERE user_id=?', [syncId]);
    await resetWatermarks(syncId);
  } catch (err) {
    console.warn('[d1-sync] cloud wipe failed:', (err as Error)?.message);
    // v2.55.0 audit — the initiator-side failure used to be swallowed: the
    // local reset had already happened, but the cloud was untouched and the
    // shop silently pulled itself back on the next poll ("Reset All Data"
    // appeared to do nothing) with zero user signal. Surface it through the
    // sync status so the Sync section shows the error (receiving-side sweep
    // failure handling is separate — fixed in v2.54.0).
    setStatus({ state: 'error', lastError: 'Cloud wipe failed — data will return on next sync. Retry Reset All Data.' });
  }
}

// ============ lifecycle ============

/** Manual "Sync Now": pull other devices' changes, then push local ones. */
export async function syncNowD1(userId: string): Promise<{ ok: boolean; error?: string }> {
  const syncId = currentSyncId || getSyncAccount()?.syncId;
  if (!syncId || !encKey) return { ok: false, error: 'no-account' };
  void userId;
  const pulled = await pullOnce(syncId);
  if (!pulled.ok) return pulled;
  return pushOnce(syncId);
}

/**
 * v2.17.0 one-time-per-boot normalization: every synced row MUST carry
 * userId = DEFAULT_USER_ID. Legacy rows with a foreign/undefined userId are
 * invisible to every by-userId query AND never pushed (push reads the same
 * index) — a silent permanent "category/product missing" on that device.
 */
async function normalizeUserIds(): Promise<void> {
  const db = await getOfflineDB();
  let fixed = 0;
  try {
    for (const store of SYNCED_STORES) {
      if (store === 'billingSettings') continue; // keyed by userId itself
      const all = (await db.getAll(store as 'products')) as unknown as Row[];
      const tx = db.transaction(store as 'products', 'readwrite');
      for (const r of all) {
        if (r.userId === DEFAULT_USER_ID) continue;
        // v2.54.0 audit — TOCTOU: `all` was read before this tx; a concurrent
        // pull apply could have already fixed/updated the row — re-read
        // inside the tx so the stale snapshot never overwrites fresh data.
        const cur = (await tx.store.get(r.id)) as unknown as Row | undefined;
        if (!cur || cur.userId === DEFAULT_USER_ID) continue;
        void tx.store.put({ ...cur, userId: DEFAULT_USER_ID } as unknown as Row);
        fixed++;
      }
      await tx.done;
    }
    if (fixed > 0) console.info(`[d1-sync] normalized userId on ${fixed} legacy rows`);
  } catch (err) {
    console.warn('[d1-sync] userId normalization failed:', (err as Error)?.message);
  }
}

async function hydrateTombCache(syncId: string): Promise<void> {
  const key = await requireKey();
  // v2.48.0: the v2.14.0 boot purge of `t:categories:%` rows is RETIRED —
  // category deletes are legitimate now (Manage Categories, empty-only).
  // The adoption-era poison rows were wiped from the cloud by every device
  // boot since v2.14.0, so nothing dangerous lingers.
  const rows = await d1QuerySafe<PullRow>(
    "SELECT store, id, payload, updated_at AS ver FROM sync_data WHERE user_id=? AND store='_tomb'",
    [syncId]
  );
  for (const r of rows) {
    const ver = Number(r.ver);
    if (typeof r.payload !== 'string' || !r.payload.startsWith('v1.')) continue;
    const payload = await decryptRow(key, r.payload);
    if (!payload) continue;
    // v2.53.0 — the wipe marker rides the same `_tomb` store: pick it up at
    // boot so pre-wipe rows are rejected even before the first watermark pull
    // (covers devices whose WM_WIPE meta row was lost but pull watermark is
    // already past the marker).
    if (r.id === WIPE_MARKER_ID && payload.sid === WIPE_MARKER_STORE) {
      if (ver > wipeMarkerVer) wipeMarkerVer = ver;
      continue;
    }
    const tomb = parseTombPayload(r, payload);
    if (tomb) tombstoneCache.set(tombKey(tomb.sid, tomb.iid), ver);
  }
}

async function beginCycle(fullStart: boolean): Promise<void> {
  if (isStaticWebHost()) return; // static mirror → engine stays dormant
  const acct = getSyncAccount();
  if (!acct) return;
  const syncId = acct.syncId;
  try {
    if (fullStart) {
      await loadWatermarks(syncId);
      await loadCatAlias(syncId); // merged-category zombies must skip every pull
      await hydrateTombCache(syncId);
      await normalizeUserIds(); // legacy rows with a foreign userId are invisible forever
    }
    await pullOnce(syncId); // fill this device with everything first
    if (Date.now() - lastHealAt > HEAL_INTERVAL_MS) {
      await healPass(syncId); // self-heal: restore vandalised cloud rows
    }
    await pushOnce(syncId); // then publish anything local
  } catch (err) {
    const msg = (err as Error)?.message || 'sync boot failed';
    setStatus({ state: isNetworkError(msg) ? 'offline' : 'error', lastError: msg });
  }
}

function stopEngineTimers(): void {
  if (pollTimer) clearInterval(pollTimer);
  if (pushTimer) clearTimeout(pushTimer);
  pollTimer = null;
  pushTimer = null;
  pushBurstStart = 0;
}

export function startD1Sync(): void {
  if (started || typeof window === 'undefined') return;
  started = true;

  // local writes → near-instant push (1s micro-batch) + pull right after
  onLocalDataChanged((userId) => schedulePush(userId || DEFAULT_USER_ID));
  // Reset All Data → wipe the cloud mirror so it can't flow back
  onLocalWipe((userId) => {
    const syncId = currentSyncId || getSyncAccount()?.syncId;
    if (syncId) void wipeCloudData(syncId);
    void userId;
  });

  // account connect/disconnect (from the Profile UI) starts/stops the engine
  onSyncAccountChanged(() => {
    const acct = getSyncAccount();
    if (acct && acct.syncId !== currentSyncId) {
      currentSyncId = acct.syncId;
      void deriveEncKey(acct.syncId, acct.pin)
        .then((k) => {
          encKey = k;
          return beginCycle(true);
        })
        .catch((e) => setStatus({ state: 'error', lastError: (e as Error)?.message || 'key derive failed' }));
    } else if (!acct && currentSyncId) {
      currentSyncId = '';
      encKey = null;
      stopEngineTimers();
      setStatus({ state: 'off', lastSyncAt: 0, lastError: null });
    }
  });

  // boot: if an account is already connected, resume syncing; otherwise
  // auto-connect from the environment (no sign-in UI since v2.19.0)
  const acct = getSyncAccount();
  if (acct) {
    currentSyncId = acct.syncId;
    void deriveEncKey(acct.syncId, acct.pin)
      .then((k) => {
        encKey = k;
        return beginCycle(true);
      })
      .catch((e) => setStatus({ state: 'error', lastError: (e as Error)?.message || 'key derive failed' }));
  } else {
    setStatus({ state: 'off', lastSyncAt: 0, lastError: null });
    void autoConnectFromEnv();
  }

  // realtime-ish pull loop + instant pull on focus / connectivity
  pollTimer = setInterval(() => {
    const syncId = currentSyncId || getSyncAccount()?.syncId;
    if (!syncId || !encKey) return;
    void (async () => {
      const pulled = await pullOnce(syncId);
      // v2.52.0 audit — pullOnce busy-returns {ok:true,error:'busy'}; only run
      // the heal sweep when a real cycle completed (healPass also re-checks).
      if (pulled.ok && !pulled.error && Date.now() - lastHealAt > HEAL_INTERVAL_MS) {
        await healPass(syncId);
      }
    })();
  }, POLL_INTERVAL_MS);
  window.addEventListener('online', () => {
    const syncId = currentSyncId || getSyncAccount()?.syncId;
    if (syncId && encKey) void pullOnce(syncId);
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    const syncId = currentSyncId || getSyncAccount()?.syncId;
    if (syncId && encKey) void pullOnce(syncId);
  });
}

