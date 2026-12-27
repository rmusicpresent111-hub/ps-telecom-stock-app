# PRD — Smart Product Scanner & Inventory Management
# PHASE 1: TECHNICAL AUDIT REPORT + PHASE 2 MIGRATION PLAN

> Status: **AUDIT COMPLETE — AWAITING OWNER REVIEW. No production code or
> database has been modified.** Per PRD §25: implementation starts only after
> this audit + migration plan are reviewed.
>
> Basis: read-only audit by 4 parallel agents (data layer, sync/cloud/API,
> billing/screens, auth/admin/infra) against the live v2.55.0 tree. Every
> claim below cites file:line. "NOT FOUND" means grep-verified absent.

---

## PART A — ARCHITECTURE REALITY MAP (verified)

| PRD assumption | In-repo reality (v2.55.0) |
|---|---|
| Server-side DB (D1) with SQL tables per entity | **One** D1 table `sync_data (user_id, store, id, payload, updated_at)`; every entity is an encrypted JSON row keyed by `store` name (src/lib/d1-sync.ts:269-288). No per-entity D1 tables exist. |
| Migrations folder / .sql files | **NOT FOUND.** Schema is created ad-hoc at first sync by `ensureSchema()` (d1-sync.ts:269-288). The `/api/cloud/d1` proxy **whitelists DDL** to exactly `sync_data|sync_accounts|sync_tombstones` (src/app/api/cloud/d1/route.ts:268-279) — **a new D1 table is neither needed nor creatable.** New entity = new `store` value in `sync_data`. |
| Prisma / server ORM | **Dead scaffolding.** prisma/schema.prisma has only starter User/Post models; zero importers of `@/lib/db`; `@prisma/client` not even in package.json. Real persistence = IndexedDB (`idb` package, **not** localforage — doc drift in ENGINEERING-CHARTER.md:21,140) + D1 sync. |
| User accounts / roles / NextAuth | **NOT FOUND.** No login system ("the app has NO login system" — src/lib/local-auth.ts:2). Single device profile `DEFAULT_USER_ID='local-owner'` (local-auth.ts:21). NextAuth was removed historically (worklog.md:250). **No `isAdmin`/role checks anywhere.** |
| Admin panel PIN gate | **Removed at owner request (v2.29.0)** — AdminShell renders inner shell directly; AdminPinGate.tsx is orphaned dead code (src/components/admin/AdminShell.tsx:977-984). Admin PIN (`9732881732` default, src/lib/admin-pin.ts:18) exists only as a legacy BillingSettings field. Server-side `src/proxy.ts` site-gate (5-min httpOnly cookie via /api/site-auth) protects pages+API on the Vercel server build — but build scripts **physically remove proxy.ts** for static builds (APK: scripts/build-apk.js:30-35, Pages: build-web-pages.js:33-38). |
| REST inventory APIs | Only 3 API routes exist: `/api/cloud/d1` (sync proxy — the only live one), `/api/site-auth` (site gate), `/api/route.ts` (hello-world, dead-listed). Static builds (APK + GitHub Pages) **ship no API routes at all** (output:"export", next.config.ts:30). |
| Client libs: @zxing, qrcode, jsbarcode, xlsx, zod | **NOT INSTALLED** (grep-verified). Installed & relevant: **jspdf 4.2.1** (src/lib/bill-pdf.ts:20), html2canvas, idb. Excel export today = hand-rolled CSV (src/components/admin/csv.ts). Validation = manual coerces in offline-service. |
| Camera / scanner code | **NOT FOUND.** No getUserMedia / BarcodeDetector / zxing anywhere in src/. Only image inputs are OS file-pickers. Only "QR" today = shop payment QR image printed on bills (types.ts:394). |

### What the app actually is
Offline-first single-page app (one route `src/app/page.tsx`, 22-state screen
map) + a web admin console at `/admin` (14 sections). All trade data lives in
IndexedDB `ps-telecom-offline` (version 12, 16 stores, src/lib/offline-db.ts)
written through **atomic readwrite transactions** in offline-service.ts, and
replicates to Cloudflare D1 via `d1-sync.ts` (per-row AES-256-GCM payloads,
watermarks, tombstones, wipe markers, integrity+heal passes). Deploy triad:
Vercel (server build) / GitHub Pages mirror / Android APK (Capacitor).

---

## PART B — EXISTING MODEL INVENTORY (what we must extend, not rebuild)

### B1. Product (src/lib/types.ts:54-73)
Existing: `id, name, categoryId, category(snapshot), quantity, boxNumber,
serialNumber(s) (IMEI), purchasePrice, sellingPrice, lowStockThreshold,
userId, createdAt, updatedAt`.
**PRD fields missing (grep-verified NOT FOUND):** `sku, barcode, qrIdentifier,
brand, modelNumber, unit, productImage, productStatus`.
Hard delete only (offline-service.ts:820-839); no archive/status.

### B2. Stock transaction (types.ts:75-97)
Existing: `id, productId, type('STOCK_IN'|'STOCK_OUT'|'SELL'), quantity,
unitPrice, totalAmount, date, userId, createdAt, product price snapshot,
correction?, billDeleted?, _synced/_dirty`.
**Missing for PRD §10:** `previousStock/newStock, reason, referenceNumber,
note, createdBy(display), reversedTransactionId`.
Type taxonomy is **3 values only** — PRD §6 reason taxonomy (sale/damaged/
lost/internal-use/return-to-supplier/other) does **not** exist. Critical
semantics: every `STOCK_OUT`/`SELL` today is a **revenue sale** with a
mandatory price>0 (offline-service.ts:144-146 isSaleType; StockOperation
Screen.tsx:227-236) — recording damage/loss today would book phantom revenue.

### B3. Stock engine (offline-service.ts)
- **Stock IN:** `createTransactionOffline` (:850-1011), atomic tx over
  `['products','transactions']` (:875), qty added :995. Product-create mints
  opening-stock STOCK_IN lot in the same tx (:613-668).
- **FIFO:** virtual, replayed from transaction history per sale
  (`computeFifoUnitCost` :180-246); cost snapshot embedded per OUT row
  (:944-950,978). No lots table. No `by-productId` index on `transactions`
  (offline-db.ts:315-317) — full per-user scan per sale (hot path risk noted).
- **Stock OUT:** cannot go negative — throws inside the tx (:891-894);
  same-frame double-tap safe (validation+write share one tx).
- **Correction path:** direct qty edits via `updateProductOffline` mirror a
  `correction:true` row (:771-813), excluded from revenue by `isRevenueSale`
  (:156-165). **This is the proven pattern a reason-taxonomy will reuse.**
- **No stock restore on bill delete** — by documented design: "goods did
  physically leave — re-add via Stock-In to correct" (:157-164, deleteBill
  Offline :3467-3518 stamps `billDeleted`). PRD §13 cancel→restock does not
  exist and **changes documented behavior** (owner decision required).
- **No draft invoices** (InvoiceScreen mode is UI-only, InvoiceScreen.tsx:28).

### B4. Billing / GST (gst.ts, offline-service.ts, bill-pdf.ts, thermal-print.ts)
- GST is **bill-level**: one global `gstRate` (BillingSettings), inclusive
  default, CGST=half/SGST=remainder, exact-rounding (gst.ts:49-77). No
  per-item rates, no IGST/inter-state (Place-of-Supply is cosmetic,
  bill-pdf.ts:275-278). `BillItem.hsnCode` exists in type but no UI collects it.
- Bill types: one physical `Bill`; GST vs regular is `gstEnabled`; "e-Bill"
  is the screen name. Status derived from paid/due amounts (PDF panel
  bill-pdf.ts:290-303). `billNumber` PREFIX-YYMM-0001 monthly seq (:2889-2913);
  `invoiceNumber` PREFIX-DDMMYYYY-N (:2922-2948); orderId random-10 (:2953-2967).
- **Stock deduction paths:** single-sale = transaction tx first, bill documents
  it (:850-1011 → :3049-3159); cart path (admin-only, SellCartModal.tsx:398) =
  one SELL row per line + product decrements + bill in ONE atomic tx
  (offline-service.ts:3260-3426) with in-tx stock revalidation (:3271-3288).
  **Duplicate-deduction is structurally prevented** (bill vs transaction
  cross-check :3055-3064; record ids are the idempotency keys; sync UPSERTs
  on PK (user_id,store,id) d1-sync.ts:819-836). v2.54 discount restate
  (:3132-3158) keeps revenue truthful.

### B5. Sync engine (d1-sync.ts) — template for new entities
- `SYNCED_STORES` (d1-sync.ts:103-117): 12 stores + special `billingSettings`.
  Push/pull/integrity/heal/tombstones are **generic** over this list.
- **Adding an entity historically = the `duePlans` change-set (v2.46.0,
  worklog.md:2511-2523):** type → offline-db (DB_VERSION bump + store + index
  + accessor + clearOfflineData) → one line in SYNCED_STORES → write paths
  stamping `_dirty` + `notifyLocalDataChanged` → `recordPendingDelete` union →
  backup export/import lists → UI → sw cache bump. **Zero engine changes.**
- Idempotency: record UUIDs (src/lib/id.ts:5-17) + PK upsert + `_sv` echo
  guard + tomb/wipe epoch guards. Row payload cap 450K chars (d1-sync.ts:101).

### B6. Low stock, search, dashboard, reports, backup (existing)
- Low stock: `lowStockThreshold` (default 5 app / '3' admin) + dashboard
  lowItems/lowStockProducts top-10 (offline-service.ts:1056-1058) + admin
  bell/badges/CSV. No brand/category filter UI yet.
- Search: products searchable by **name + boxNumber only** (ProductList
  Screen.tsx:110-117; DB helper name-only offline-db.ts:464-471). Serials not
  searchable. No sku/barcode search (fields don't exist).
- Dashboard (app): Total Items / Low Items / Today's Transactions / Stock
  Value + Today's Profit + low-stock banner + due banner + 7-day chart + pie
  (DashboardScreen.tsx:360-446). Missing PRD §11: Total Inventory Quantity,
  Today's Stock IN count, Today's Stock OUT count, Out-of-Stock count,
  Recent activities feed. All computable from real rows.
- Reports: app 4 tabs (stock-value/category/daily/monthly), Daily Book,
  Profit, admin 8 report tabs (AdminReports.tsx:84-98). JSON/CSV exports exist.
- Backup: full JSON backup/restore (`exportBackupOffline` :3593-3630 /
  `importBackupOffline` :3632-3964, one atomic tx, replace-in-place) +
  CSV exports + D1 auto-sync. **Backup-before-risky-change rule is
  mechanically satisfiable with these.**

### B7. Known hazards found during audit (no action taken — for owner awareness)
1. ~25 dead-list files exist on disk (guard-check.js:50-84) incl. cloud-sync
   .ts, sync-dirty.ts, AdminPinGate.tsx — fully unmounted. **New code must
   follow live patterns only** (`_dirty` stamps + sync-events.ts), never the
   retired Firestore-era dirty trackers. Prisma scaffolding + `/api/route.ts`
   hello-world are dead weight (removal is a separate owner decision — not
   part of this PRD).
2. Factory PIN `9732881732` hardcoded in 3 places and its sha256 precomputed
   in the shipped bundle (SiteLockForm.tsx:32) — pre-existing condition,
   documented honestly; out of PRD scope.
3. `/admin` is intentionally gate-less (owner decision v2.29.0). PRD §14's
   Admin/Staff permission model therefore needs a design decision (below).
4. ENGINEERING-CHARTER.md mentions localforage; reality is `idb`. (Doc-only
   correction candidate.)

---

## PART C — PRD → REALITY GAP MATRIX

| # | PRD module | Status today | Effort class |
|---|---|---|---|
| 1 | Barcode/QR scanning | NOT FOUND (no camera code) | New (lib + UI) |
| 2 | Manual search (name/SKU/barcode/ID/brand/model) | name+boxNumber only | Extend |
| 3 | Product identification + Not-Found→Add flow | product screens exist; no barcode assignment | Extend |
| 4 | Stock IN mgmt (supplier, invoice no, unit) | core exists; supplier/invoice#/unit/notes missing | Extend fields |
| 5 | Stock OUT reasons | **taxonomy absent; STOCK_OUT=phantom revenue today** | Extend + behavior decision |
| 6 | Stock adjustment approval | correction path exists; no request/approve flow | New store + UI |
| 7 | Barcode/QR generator + labels | NOT FOUND (jspdf exists) | New (libs + UI) |
| 8 | Transaction history immutable + prev/new stock | history exists; prev/new stock + reason + ref missing | Extend fields |
| 9 | Inventory dashboard | partial (missing IN/OUT/OOS/total-qty/recent) | Extend |
| 10 | Low stock alerts + filters | exists; brand filter needs brand field | Extend |
| 11 | GST billing scan-to-invoice | cart path exists (admin); app invoice single-line | Extend |
| 12 | Draft / cancel→restock | NOT FOUND; delete intentionally never restocks | **Owner decision** |
| 13 | User roles/permissions (Admin/Staff) | **no accounts system at all** | New subsystem (design decision) |
| 14 | Audit logs | NOT FOUND (only stock history) | New store |
| 15 | Server-side permission checks | impossible offline-first (see D5) | **Owner decision** |
| 16 | Idempotency keys | record-id + PK-upsert + busy guards exist | Reuse/document |
| 17 | Excel (xlsx) export | CSV only | Lib decision |
| 18 | Zod validation | manual validation exists | Keep manual (justify) |

---

## PART D — PHASE 2 DESIGN: DATABASE ARCHITECTURE & MIGRATION PLAN (proposal, not yet applied)

### D0. Governing constraints (from charter + PRD §23)
1. Additive only. Zero data rewrite. Zero row migration. Legacy rows keep
   working (round-5 already hardened every comparator against missing fields).
2. **No new D1 tables** (proxy DDL whitelist forbids; unnecessary). New
   entities join `sync_data` as new `store` values via `SYNCED_STORES`.
3. IndexedDB upgrade = **additive createObjectStore/createIndex only** in the
   version-change callback; no deleteObjectStore of existing stores; no
   existing record touched.
4. Backup FIRST: full `exportBackupOffline` JSON is taken before any upgrade
   path runs in dev/E2E, and the upgrade itself is non-lossy by construction.

### D1. IndexedDB changes (DB_VERSION 12 → 13)
New stores (all keyPath `id`, indexes `by-userId` + relevant lookups):
1. **`productCodes`** — Product Barcode/QR Mapping (PRD §15.1):
   `{id, userId, productId, code (normalized string), kind:'barcode'|'qr'|'internal',
   format? ('EAN13'|'EAN8'|'UPC-A'|'UPC-E'|'CODE128'|'CODE39'|'ITF'|'QR'),
   label?, createdAt, updatedAt}`; index `by-code` (unique enforced in-tx
   duplicate check — same pattern as product-name dup guard :655-665).
   Manufacturer barcodes and internal codes coexist (PRD §8 preserve rule).
2. **`adjustments`** — Stock Adjustment Requests (PRD §7/§15.4):
   `{id, userId, productId, productSnapshot{name,boxNumber}, previousQty,
   adjustedQty, difference, reason, note?, status:'pending'|'approved'|'rejected',
   requestedBy, requestedAt, approvedBy?, decidedAt?, txId? (mirrored correction
   transaction id), createdAt, updatedAt}`.
3. **`auditLogs`** — Inventory Audit Log (PRD §15.5):
   `{id, userId, actor, action, entityType, entityId, summary, createdAt}` —
   append-only; UI paginated (PRD §21).
4. **`staffUsers`** — RBAC (PRD §14, if approved):
   `{id, name, pinHash (salted sha256, device-local), role:'admin'|'staff',
   permissions:{scan, manualSearch, stockIn, stockOut, adjustmentRequest,
   viewCost, viewProfit, viewReports}, active, createdAt, updatedAt}`.
   Single-owner `local-owner` admin record is the existing identity.

Field additions (optional, defaults, no backfill):
- `Product`: `sku?, barcode? (display/primary), brand?, modelNumber?, unit?
  (default 'pcs'), imageUrl?, status? ('active' default), internalCode? (QR)`.
- `Transaction`: `reason? ('sale'|'damaged'|'lost'|'internal-use'|'return-to
  -supplier'|'correction'|'other'; default semantics = today's when absent),
  referenceNo?, note?, previousStock?, newStock?, reversedTxId?, createdBy?`.

### D2. Cloud sync additions
- `SYNCED_STORES` += `'productCodes', 'adjustments', 'auditLogs', 'staffUsers'`
  (d1-sync.ts:103-117) — engine changes required: **zero** (proven by duePlans
  template).
- Legacy cloud-d1.ts full-backup path: add the same store list for parity
  (same change-set shape as duePlans v2.46.0 did).
- Backup/export/import lists (offline-service.ts:3593-3964) += the 4 stores.

### D3. Migration & rollback instructions (documented per PRD rule 14)
- Migration: bump `DB_VERSION` 12→13; upgrade callback creates 4 stores +
  `by-code`/`by-userId` indexes; existing stores untouched → old data
  byte-identical. First sync after upgrade pushes new stores as new `store`
  values (PK conflict-free).
- Rollback: app downgrade is safe (extra stores ignored by v12 code);
  `sync_data` rows of new stores are inert to old clients (they only read
  their known stores). Worst-case rollback = restore pre-upgrade JSON backup.
- Idempotency across devices: PK `(user_id, store, id)` upsert + `_sv` echo
  guard + tombstones work unchanged for new stores.

### D4. New dependencies (require owner approval — PRD §18)
| Package | Purpose | Size/notes |
|---|---|---|
| `@zxing/browser` | camera scan: EAN-13/8, UPC-A/E, Code128/39, ITF, QR; continuous scan; torch via track constraints | recommended; no native deps |
| `jsbarcode` | Code128 label generation (PRD §8) | tiny |
| `qrcode` | QR label generation | tiny |
| `xlsx` (optional) | true .xlsx export | ~big; CSV already opens in Excel — **recommend staying CSV** unless owner insists |

**zod: recommend NOT installing** — PRD itself says "use existing libraries
if equivalent functionality already implemented"; manual service-layer
coercion is established (offline-service.ts:3652-3689 pattern) and the
`/api/cloud/d1` proxy already validates strictly.

### D5. Security model adjustment (PRD §14/§19 vs offline-first reality)
- **Server-side permission checks (PRD "all checks on server") cannot be
  satisfied in this architecture** without rebuilding the data layer into a
  server-authoritative system — which PRD rule 1 ("never rebuild") forbids
  and static builds (APK/Pages) would break. **Proposal:** enforce at the
  service layer (offline-service = the trusted core, same layer that already
  enforces atomicity + stock validation) + gate UI by role + record every
  privileged action in `auditLogs` + admin-only reversal. This is the honest
  maximum achievable without a rebuild; documented as a deviation.
- Staff devices: role resolved from synced `staffUsers` (device-local PIN
  unlock); purchase cost/profit hidden from staff role in UI + service
  outputs (`viewCost/viewProfit` flags).
- Never trust client stock values: unchanged — all stock math happens in
  atomic IDB transactions reading authoritative local rows (already true).
- QR safety (PRD §3.2): scanned QR strings are **looked up** against
  `productCodes.by-code` only; arbitrary URLs are never opened/executed.

### D6. API surface decision (PRD §16)
PRD suggests REST endpoints. Reality: static builds ship no API; all flows
are offline-first. **Proposal:** implement §16 semantics as offline-service
functions (atomic, idempotent via record ids) + `productCodes` lookup index;
add thin Vercel-only REST wrappers later ONLY if a server-authoritative need
appears. No `/api/stock/*` endpoints are planned for the initial phases —
an honest architecture-fit deviation from the PRD's suggestion list (PRD:
"Use compatible libraries based on the existing project", "extend, do not
rebuild").

### D7. Behavior-change decisions requiring explicit owner approval (STOP list)
1. **Stock OUT reasons:** new non-sale reasons (damaged/lost/return/internal)
   will be **excluded from revenue/profit** (reusing the proven
   `isRevenueSale` exclusion pattern). Today STOCK_OUT always books revenue
   at a mandatory price>0. Existing rows/behavior untouched; new reasons are
   opt-in per entry. → Owner must confirm this profit-semantics change.
2. **Draft invoices / cancel→restock (PRD §13):** current documented design
   intentionally never restocks on bill delete. Proposal: add
   `billStatus? ('confirmed' default; 'draft'|'cancelled')` for NEW bills
   only — drafts deduct nothing; confirming deducts once (idempotent by
   transaction ids); cancelling a confirmed bill creates a reversing
   transaction (never deletes history). Legacy bills unchanged.
   → Owner must confirm before Phase 8.
3. **Admin panel gate:** PRD §14 implies an Admin/Staff model; the admin
   panel currently has NO PIN (owner removed it v2.29.0). Proposal: staff
   accounts control the APP-side role only; admin panel stays as-is unless
   owner wants the gate back. → Owner must confirm.
4. **xlsx dependency** (D4) and any new libs → owner approval.

### D8. Phase plan (matched to real architecture)
- Phase 2 (this doc): schema + migration plan — awaiting review.
- Phase 3: offline-service layer — productCodes CRUD + unique checks,
  transaction field extensions (reason/ref/prev/new stock), adjustment +
  auditLog + staffUsers services, idempotent ops. All additive.
- Phase 4: Scanner UI (@zxing/browser) — camera perms (Capacitor webview +
  web), torch/switch, continuous scan, duplicate-scan guard, beep (reuse
  src/lib/sound-service.ts) + vibrate, manual-search fallback, Not-Found →
  Add-with-code flow.
- Phase 5: Stock IN/OUT screens on the new fields (supplier, invoice no,
  unit, notes; reasons; validation identical to today).
- Phase 6: Adjustment request/approve + History filters (date/product/code/
  sku/type/staff/reference) + printable + CSV.
- Phase 7: Generators — Code128 labels + QR labels + PDF sheets (jspdf) +
  bulk print.
- Phase 8: Scan-into-invoice + stock validation at confirm; draft/cancel per
  owner decision (D7.2).
- Phase 9: Inventory Dashboard extension (Total Qty, Today IN/OUT, OOS,
  Recent activities) + inventory reports (daily/weekly/monthly/custom) +
  low-stock filters (category/brand).
- Phase 10: security pass, regression E2E (existing golden paths + new
  flows), triad deploy (Vercel + Pages + APK), version triple bump.

Each phase lands as its own reviewed commit (vX.Y.Z), gates run honestly
(tsc/eslint/guard/CI/E2E), zero feature/data loss asserted by E2E on the
golden paths (product create → stock in → sale → bill → profit → reports →
sync → backup/restore).

---

## PART E — VERIFICATION NOTE
This audit is read-only; no production code, schema, or data was modified.
The only file added by this session is this document. Verification of
correctness of claims = file:line citations above from the v2.55.0 tree
(commit cef2036).
