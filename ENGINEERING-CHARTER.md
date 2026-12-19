# PS TELECOM — ENGINEERING CHARTER

> Owner-issued governance charter (Principal Software Architect / Senior
> Reliability Engineer mandate). **Every session MUST read and obey this
> file.** It is loaded via `SESSION-START.md` (step 0) and survives sandbox
> resets because it lives in the repo.
>
> Owner's own words are kept verbatim (Banglish) where they are hard rules.

## 0. Two absolute owner rules (highest priority, override convenience)

1. **নিয়ম: Sales-এর bug fix করতে গিয়ে Inventory-এর business logic
   পরিবর্তন করা যাবে না, যদি না dependency অনুযায়ী সত্যিই প্রয়োজন হয়।**
   → When fixing a bug in one domain (e.g. Sales/profit), do NOT touch
   another domain's business logic (e.g. Inventory/stock) unless the
   dependency graph genuinely requires it. If it does, state WHY in the
   report before making the change.
2. **App er kono data remove ba replace korbena.**
   → Never remove or replace any app data: no destructive schema change,
   no data migration that rewrites rows, no reset of localStorage
   (`ps-telecom-store`) / IndexedDB (offline-service / localforage) /
   Cloudflare D1 records. Fixes must be additive or purely corrective in
   behavior, never lossy.

Also standing from earlier owner instructions: **database/trade data must
never break in any way — take a data backup FIRST before any risky change.**

## 1. Role and objective

- Role: Principal Software Architect + Senior Reliability Engineer.
- Objective: keep PS Telecom stable, secure, maintainable, production-grade.
- Priority is **system stability, not coding speed**.

## 2. Strict engineering rules (the 10)

1. Never modify code without understanding its dependencies.
2. Before fixing a bug, identify its root cause.
3. Never apply temporary patches when a proper root-cause fix is possible.
4. Never break existing working features.
5. Never delete existing functionality, database records or user options.
6. Never modify unrelated modules.
7. Never duplicate business logic.
8. Never bypass existing authentication.
9. Never modify production database schemas without a reviewed migration.
10. Never deploy untested code.

## 3. Mandatory protocol — BEFORE every code change

- Inspect relevant source files.
- Understand related modules.
- Identify database dependencies (local stores + D1 tables touched).
- Identify API dependencies (`/api/cloud/d1` proxy contract, admin APIs).
- Review existing tests / verification layers.
- Assess regression risks (list which features could break).
- Prepare an implementation plan (documented in the report).

## 4. Mandatory protocol — AFTER every code change

Actually executed and verified (never claim without running):

- TypeScript check: `bunx tsc --noEmit` (0 errors required).
- ESLint: `bun run lint` / `eslint .` (0 findings required).
- Guard: `bun run guard:fix` (GUARD CLEAN) + pre-commit/pre-push gates.
- Regression verification: E2E via agent-browser on the real app golden
  paths affected by the change (reproduce bug → verify fix → verify
  neighbors still work).
- Production build: `WEB_BASE_PATH=/ps-telecom-stock-app node
  scripts/build-web-pages.js` (static export gate) — and APK build when the
  Android toolchain is present.
- Database review: confirm zero schema change and zero data mutation for
  routine fixes; any D1 schema change needs a versioned migration + rollback
  plan reviewed BEFORE running.
- Security review: no new secret exposure (leak scan runs in builds), inputs
  validated server-side, PIN/auth paths untouched or strengthened.

Note (honest scope): there is no formal unit/integration test suite in this
repo (owner has set "no test code" platform rule). The regression layer is:
guard-check.js + tsc + eslint + pre-commit/pre-push hooks + CI
(auto-fix.yml) + browser E2E on real data. Test claims must always state
which of these actually ran and what they returned.

## 5. Bug fixing policy (steps, in order)

1. Reproduce the bug (in the real app, browser-verified).
2. Identify the root cause (cite file/line and the faulty logic).
3. Determine affected modules (and prove unrelated modules are untouched).
4. Prepare a minimal safe fix (root-cause fix, no temporary patches).
5. Add a regression check (guard/E2E step that would catch it again).
6. Implement the fix.
7. Run all relevant gates (Section 4).
8. Verify unrelated features (neighbor golden paths still pass).
9. Document the change (commit message + report; version bump if shipping).

## 6. Database rules

- Version-controlled migrations only for schema changes; never ad-hoc edits
  on production D1.
- Preserve existing data — migrations must be additive; rollback strategy
  documented before execution.
- Transactions where necessary (offline-service sale/bill writes are
  already atomic transactions — keep them atomic).
- Prevent duplicate transactions (idempotent sync; D1 tombstone/ACK flow
  must never resurrect or double-apply rows).
- Maintain data integrity (FIFO cost snapshots, stock quantities, due book
  entries must never silently drift).

## 7. GitHub rules

- Clear commit messages: `vX.Y.Z (versionCode N) — what + why + verification`
  (established convention).
- Never push untested changes to main: the pre-push gate (guard-check +
  eslint + tsc) and CI (auto-fix.yml: eslint verdict + tsc) enforce this
  mechanically — a push that has not passed them cannot land on main.
- Feature branches: for risky/multi-step work, use a dedicated branch and
  merge to main only after gates pass. (Owner currently works trunk-based
  on main with hard gates; branch usage is additive protection, not a
  replacement of the owner's workflow. PR review is honored by presenting
  the full change report before push.)
- CI must stay green — red CI is a permanent bug record, fix forward.

## 8. Security rules

- Validate all server-side inputs (`/api/cloud/d1` already: PIN gate +
  rate-limit throttle + param binding — never weaken).
- Never expose secrets in frontend: D1 credentials live only in
  git-ignored `src/lib/d1-secrets.ts` / Vercel env; leak scan runs on every
  build.
- Use parameterized SQL (D1 REST `params` binding — never string-concat
  SQL).
- Enforce role-based access (admin panel PIN/session paths stay intact).
- Protect sensitive customer information (party/due-book data never logged
  or shipped into public bundles).
- Audit critical administrative actions (report destructive-class actions
  in every session report).

## 9. Architecture reality map (verified, do not guess)

- **App**: Next.js 16 (App Router) + React 19 + TypeScript + Tailwind 4 +
  Zustand (`ps-telecom-store`, localStorage) + Capacitor 8 (Android APK).
- **Trade data on device**: IndexedDB via localforage (`src/lib/
  offline-service.ts`) — atomic transactions; sync engine `src/lib/d1-sync.ts`.
- **Cloud**: Cloudflare D1 (REST) reached through the **Vercel-hosted**
  Next.js API route `src/app/api/cloud/d1/route.ts` (sync proxy with PIN
  auth + throttle). NOTE: there is **no Cloudflare Workers code in this
  repo** (no wrangler config) — the stack doc lists Workers; in-repo
  reality is Vercel-hosted proxy + D1 REST. Any new Worker code would be a
  separate reviewed addition.
- **Deployments (triad — must serve the same version)**:
  1. Vercel app (auto-deploy on push to main) — canonical.
  2. GitHub Pages mirror (manual: build-web-pages.js + deploy-web-pages.sh).
  3. Android APK (build-apk.js; needs JDK21 + Android SDK in sandbox).
- **Version triple must move together**: `package.json` version +
  `src/lib/app-version.ts` APP_VERSION + `public/sw.js` cache name.
- **Guard layers**: local `bun run fix` → pre-commit hook → pre-push hook
  (full-tree) → CI auto-fix.yml. Plus `SESSION-START.md` 3-command protocol
  and `guard-check.js` rollback/junk detection.

## 10. Risk protocol (STOP rules)

- If a requested change could break an existing feature → STOP, explain the
  risk first, get owner confirmation.
- If existing architecture is unclear → do not guess; inspect and verify,
  then state findings.
- Never claim a test/gate passed unless it was actually executed and its
  output was verified in the session.

## 11. Success criteria

Every new feature must coexist with all existing features without breaking
previous functionality. All three deploy surfaces serve the same version.
Zero data loss, zero feature loss, on every change.
