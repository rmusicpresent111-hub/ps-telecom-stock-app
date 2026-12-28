# PS TELECOM — MASTER PRD (8-PHASE) — PHASE 1: PROJECT AUDIT & SYSTEM ARCHITECTURE

**Audit date:** 2026-12-28
**Audited tree:** commit `dc01906` (v2.63.0, versionCode 26300) == `origin/main`
**Method:** read-only. **No production code, schema, or data was modified.** The only files added by this session are this document and `DEVELOPMENT_PROGRESS.md`.
**Owner data-safety notice honored:** no existing data read from production; no destructive operation executed; the app's own databases (IndexedDB + Cloudflare D1) were never touched by this audit.

---

## PART A — CODEBASE AUDIT

### A1. Stack and framework
| Item | Finding | Evidence |
|---|---|---|
| Framework | Next.js **^16.1.1** (App Router), React **^19** | `package.json` |
| Language | TypeScript, strict-safe project code (`npx tsc --noEmit` = 0 errors at v2.63.0) | tsconfig.json |
| Styling | Tailwind 4 + shadcn/ui components (`src/components/ui/*`) | package.json, src/components/ui |
| State | Zustand (`src/store/appStore.ts`, `src/store/adminStore.ts`) + per-screen local state | src/store |
| Data layer | **Offline-first IndexedDB** (`idb` ^8.0.3, DB `ps-telecom-offline`, DB_VERSION 13) with cloud sync to **Cloudflare D1** via an encrypted row-sync engine | src/lib/offline-db.ts:21, src/lib/d1-sync.ts |
| Charts | recharts | package.json |
| Scanning | `@zxing/browser` ^0.2.1 (camera) + custom HID keyboard-wedge listener + manual entry | src/lib/scanner-service.ts |
| Codes | `jsbarcode` ^3.12.3 (CODE128 render), `qrcode` ^1.5.4 (QR render) | src/lib/label-service.ts:25 |
| PDF/labels | `jspdf` ^4.2.1 + `html2canvas` 1.4.1 (A4 sheets + bulk PDF) | src/lib/label-service.ts |
| Native | Capacitor 8 (`@capacitor/android`, `@capacitor/filesystem`, `@capacitor/share`); native `BluetoothPrinter.java` plugin (ESC/POS thermal, SPP) | capacitor.config.json, native/android/BluetoothPrinter.java |
| PWA | `public/sw.js` version-tied cache `ps-telecom-v2.63.0` | public/sw.js:21 |

### A2. Routing surface (App Router)
- `/` — the mobile app (single-page screen router driven by `Screen` union type, src/lib/types.ts:1; screens under `src/components/screens/` — Dashboard, Products, AddProduct, ProductDetail, StockOperation, Scanner, Labels, Adjustments, History, Invoice, DueBook, DailyBook, Profit, Reports, Profile, Tutorial, etc.).
- `/admin/` — the web management console (`src/app/admin/page.tsx` + `src/components/admin/*` — Dashboard, Cash, Products, Categories, Bills, DueBook, Parties, Expenses, ExtraIncome, StaffPayments, Reports, BillSettings, Sync; `AdminShell.tsx` sidebar).
- `/api/cloud/d1` — the **only** server endpoint: a hardened Cloudflare D1 query proxy (src/app/api/cloud/d1/route.ts). Holds the only server-side credentials (env vars).

### A3. Authentication & roles (existing, reused — no duplicate auth to build)
- **No login system.** Single device-local profile `local-owner` auto-created at boot (src/lib/local-auth.ts:14-33). Legacy `password` column kept empty for schema compatibility.
- **Admin panel is gate-less by owner decision** (v2.29.0, re-affirmed D7.3): the panel controls the same shop data; no PIN gate.
- **App-side staff accounts**: `staffUsers` store — name + salted SHA-256 PIN hash, role `admin|staff`, per-permission flags (`scan, manualSearch, stockIn, stockOut, adjustmentRequest, viewCost, viewProfit, viewReports`) (src/lib/types.ts:577-610). Service: create/update/delete/listStaffUsersOffline + verifyStaffPinOffline (src/lib/offline-service.ts:5608-5749).
- Documented deviation (Phase-1 audit §D5 of the earlier PRD): enforcement is at the service/UI layer — an offline-first app has no server session to check against.

### A4. Backend/API architecture
- The app is **offline-first**: every write goes through the additive service layer `src/lib/offline-service.ts` (≈5,800 lines, 80+ exported functions) into IndexedDB in **atomic IndexedDB transactions**, then syncs to D1.
- Cloud sync engine (`src/lib/d1-sync.ts`): PUSH near-instant after writes (debounce 1s, rows-per-stmt 16, concurrency 3); PULL every 12s + boot/network-online/focus; tombstones for deletes; `syncMeta` watermark per store.
- **Security hardening already in place** (all live-verified at v2.63.0):
  - D1 proxy: sync-PIN gate (timing-safe sha256 compare, route.ts:141-145, 209-227), per-IP rate limit 90/min (route.ts:76-117), single-statement guard + DDL whitelist (route.ts:268-280), scalar-only bound params (route.ts:282-289), body ≤3MB / SQL ≤1MB caps (route.ts:40-44, 196-199), correct HTTP status codes.
  - Payloads: AES-256-GCM end-to-end encryption keyed from the Sync PIN (PBKDF2-100k; src/lib/sync-crypto.ts). Attacker holding the D1 token sees only ciphertext.
  - CSV formula-injection guard (`csvEscape`, src/components/admin/csv.ts:10-17); label/print HTML escaping (`escHtml`, src/lib/label-service.ts); baseline security headers incl. `X-Frame-Options: DENY` + `Permissions-Policy` (next.config.ts:14-31).
- **Idempotency/concurrency patterns already established** (critical for the new PRD's Phase 4/5 rules):
  - Every stock write is ONE atomic IDB tx across `products` + `transactions` (+ `bills` where relevant).
  - Fresh product re-reads inside the tx (v2.35.0 lost-update pattern) → concurrent overselling blocked; negative stock refused in-tx.
  - In-tx status re-checks make confirm operations idempotent (double-tap cannot deduct twice — confirmDraftBillOffline, offline-service.ts:4163).
  - History is immutable: corrections/cancels/returns are mirror/reversal rows (`correction`, `billCancelled`, `reversedTxId`, `previousStock/newStock` audit trail) — never deletes (types.ts:105-143).

### A5. Deploy triad
- **Vercel** (server build, VERCEL=1 → full server incl. the D1 proxy) — auto-deploys from `origin/main`; live at `ps-telecom-stock-app.vercel.app`.
- **GitHub Pages tokenless mirror** (`scripts/build-web-pages.js` + `scripts/deploy-web-pages.sh`, one-shot credential helper) — live.
- **APK** via `scripts/build-apk.js` (static export → Capacitor; stamps android versionName/versionCode from package.json; injects BT permissions; ships `PS-TELECOM.apk` / `PS-TELECOM-release.apk`).

---

## PART B — DATABASE AUDIT

### B1. Primary store: IndexedDB `ps-telecom-offline` (DB_VERSION 13)
20 object stores (src/lib/offline-db.ts:362-477). All stores carry `id` keyPath + `userId`/`_dirty` indexes where syncable:

| Store | Purpose | Key fields (beyond id/userId) |
|---|---|---|
| `users` | device-local profile(s) | name, shopName, role, language, theme, legacy empty password |
| `categories` | product categories | name, image; index by-categoryId on products |
| `products` | catalog + stock | name, categoryId, **quantity** (on-hand), boxNumber, **serialNumbers[]** (per-unit, mobile category), serialNumber (legacy mirror), purchasePrice, sellingPrice, lowStockThreshold, **sku?, barcode?, brand?, modelNumber?, unit?, imageUrl?, internalCode?, status: active|archived** (types.ts:57-92) |
| `transactions` | **immutable stock ledger** | type `STOCK_IN|STOCK_OUT|SELL`, quantity, unitPrice, totalAmount, date, `correction?`, `billDeleted?`, `billCancelled?`, `reason?` (sale/damaged/lost/internal-use/return-to-supplier/other), `referenceNo?`, `supplier?`, `note?`, **`previousStock?`, `newStock?`**, `reversedTxId?`, `createdBy?` (types.ts:94-144); FIFO cost carried as unitPrice on sale rows |
| `bills` | invoices | billNumber, customer{name,mobile,address?}, items[] (productId, name, categoryName?, hsnCode?, quantity, unitPrice, total, **serialNumbers?**), subtotal, discount(3 fields), **gstEnabled/gstRate/gstAmount/gstMode + taxableValue?/cgstAmount?/sgstAmount?**, total, paymentMethod cash|upi|card|due, paidAmount, dueAmount, `transactionIds?`, `invoiceNumber?` (PS-DDMMYYYY-N), `orderId?`, `duePayments[]`, **`billStatus?` confirmed|draft|cancelled + cancelledAt?/cancelReason?**, shopSnapshot (types.ts:397-456) |
| `billingSettings` | shop + GST + print config | shopName, proprietor, address, phone, **gstNumber, gstEnabled, gstRate, gstMode inclusive|exclusive**, defaultDiscountPercent, upiId, signature/QR dataURLs, billPrefix, 5 bill templates (royal-gold/royal-blue/classic-white/modern-dark/thermal-58), thermalWidthMm 58|80, bank fields |
| `productCodes` | **multi-code ↔ product registry** (dedupe enforced at service layer) | code (unique per account), kind `barcode|qr|internal`, format `EAN13|EAN8|UPC-A|UPC-E|CODE128|CODE39|ITF|QR`, label? (types.ts:492-524) |
| `adjustments` | stock-adjustment request/approve workflow | productName snapshot, previousQty, adjustedQty, difference, reason, status pending|approved|rejected, requestedBy/At, approvedBy, decidedAt, txId (types.ts:526-558) |
| `auditLogs` | append-only privileged-action log | actor, action (adjustment.request/approve/reject, stock.reverse, product.code.add/delete, staff.*), entityType, entityId, summary (types.ts:566-575) |
| `staffUsers` | app-side staff identities | name, pinHash (salted SHA-256), role, permissions, active |
| `cashEntries` | daily cash book | date, handCash, liquidCash, note |
| `expenses` | expense book | date, amount, category, description |
| `extraIncome` | non-sale income (added to profit) | sourceName, amount, date, note |
| `investments` | capital investments | type, amount, note, date |
| `serviceTransactions` | repair/deposit service book | categoryType repairing|withdraw-deposit |
| `dueEntries` | customer credit ledger | amount, paidAmount, duePayments[], payment plan link |
| `duePlans` | installment payment plans | frequency daily|weekly|monthly, schedule items |
| `staffPayments` | salary/advance/bonus | staffName, staffPhone, kind, amount |
| `syncMeta` | sync watermarks per store | by-userId |
| `pendingDeletes` | delete tombstones | storeName, entity ids |

### B2. Cloud store: Cloudflare D1
- Tables `sync_data` (encrypted row blobs: store, rowId, payload, version, updatedAt), `sync_accounts` (syncId + PIN-hash + salt), `sync_tombstones` (src/lib/d1-sync.ts:275+; bootstrap DDL whitelisted in the proxy route).
- **D1 never holds plaintext business data** — every payload is AES-256-GCM ciphertext keyed from the Sync PIN. D1 is a *sync mirror*, NOT the operational database; the app runs fully offline.
- Existing deployment: account/db ids + token live ONLY in Vercel env vars (`CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_D1_DATABASE_ID`, `CLOUDFLARE_D1_API_TOKEN`, `SYNC_PIN`).

### B3. Existing relationships (documented)
- products.categoryId → categories.id
- productCodes.productId → products.id (multi-code; duplicate code refused per account)
- transactions.productId → products.id; bills.transactionIds[] → transactions.id; transactions.billCancelled/billDeleted ↔ bills
- adjustments.productId → products.id; adjustments.txId → transactions.id
- dueEntries ↔ bills (via billNumber/customer), duePlans → dueEntries
- staffUsers.userId → account; auditLogs.entityId → any protected entity
- Every row is scoped by `userId` (the account id) and carries `_dirty` + `updatedAt` for sync.

### B4. Stock & money semantics (must be preserved exactly)
- **On-hand quantity** = `products.quantity`; every change writes an immutable `transactions` row (previousStock → newStock).
- **Movement classification**: IN = STOCK_IN (+ approved corrections + bill-cancel reversals); OUT = STOCK_OUT + SELL. `isRevenueSale()` (offline-service.ts:174) decides revenue/profit membership: excludes `correction`, `billDeleted`, `billCancelled`, and non-sale STOCK_OUT reasons (owner decision D7.1).
- **Costing = FIFO** (`computeFifoUnitCost` + `txnCostBasis`, offline-service.ts:142; consume sibling lines pattern). The new PRD Phase 7.5 allows "preserve an existing costing method if already implemented" → **we preserve FIFO** and document it (no weighted-average migration needed).
- GST: inclusive (default) / exclusive modes; taxable + CGST + SGST sum exactly (paisa absorbed by SGST, src/lib/gst.ts:1-40).

---

## PART C — EXISTING MODULE ANALYSIS vs THE 8-PHASE MASTER PRD

Legend: ✅ exists (reuse) · 🟡 partial (extend) · ❌ missing (build)

| New-PRD module | Status | What exists today | Gap |
|---|---|---|---|
| Product management (categories, codes, brands, units) | ✅ | full CRUD, archive status, brand/model/unit/sku/barcode fields, productCodes multi-code registry, AdminCategories | none |
| **Phase 2 — Purchase Orders** | ❌ | Stock IN is transaction-level: supplier name, supplier invoice no (`referenceNo`), note, FIFO unit cost (offline-service.ts:926) | No PO entity, no PO statuses (draft/pending/partial/received/cancelled), no PO→products lines |
| **Phase 2 — Goods Receiving sessions** | 🟡 | Stock In flow with supplier/invoice fields + audit trail; duplicate stock moves already idempotent at tx level | No receiving SESSION model (ordered qty vs received qty, damaged/missing capture, multi-session partial receiving, excess warning, auto label-job generation on confirm) |
| **Phase 3 — Barcode/QR generation** | ✅ | CODE128 (any charset) + QR via jsbarcode/qrcode; formats EAN13/EAN8/UPC-A/UPC-E/CODE128/CODE39/ITF/QR declared; productCodes registry prevents duplicates | EAN-13/8/UPC-A *label rendering* (jsbarcode supports it — small additive work) |
| **Phase 3 — Label printing center** | 🟡 | LabelsScreen: 3 fixed sizes (38×19, 50×30, 60×40 mm), price/shop toggles, A4 sheet print, bulk PDF, per-product label (src/lib/label-service.ts:32-35, LabelsScreen) | No print-JOB queue with lifecycle (pending/generated/printed/verified/applied), no print history, no verification counters, no **custom size** (w/h/margins/gaps/fonts config), no auto-generation from receiving. Sizes ≠ PRD's 50×25/40×30/50×30/custom |
| **Phase 4 — Inventory dashboard** | ✅ | `getInventoryDashboardOffline`: totals, low, OOS, today IN/OUT with sale/non-sale split, recent activities (offline-service.ts:1352); app + admin surfaces (v2.62.0) | Damaged-stock tile (see below) |
| **Phase 4 — Stock IN/OUT + reasons** | ✅ | StockOperationScreen + service: reasons sale/damaged/lost/internal-use/return-to-supplier/other; supplier/ref/note fields; staff attribution (v2.58.0) | Customer-RETURN stock-in source (goes to Phase 6 returns) |
| **Phase 4 — Adjustments** | ✅ | request/approve/reject + audit + correction-mirror semantics (v2.59.0) | none |
| **Phase 4 — Ledger** | ✅ | `transactions` immutable, previousStock/newStock, reversal pattern, CSV/print | none |
| **Phase 4 — Damaged stock separation** | ❌ | Damaged today = STOCK_OUT (leaves inventory entirely, ₹0 row) | PRD wants damaged qty as a tracked inventory state; needs owner decision (see Risks R4) |
| **Phase 5 — POS checkout** | ✅ | Admin `SellCartModal`: category→product→cart, SCAN (camera + wedge + manual), qty/price sheet, checkout (cash/upi/card/due), draft save (v2.61.0); App Instant Sell with scan-to-pick | Scan-repeat behavior: today a scan opens a prefilled qty sheet; PRD 5.4 wants first scan = +1, repeated SKU scan = increment with NO extra confirm; unique-item duplicate-scan guard exists in scanner-service (1500ms dedupe) but not cart-level |
| **Phase 5 — GST billing** | ✅ | Full GST module (inclusive/exclusive, CGST/SGST exact-split), 5 invoice templates, A4 PDF + thermal ESC/POS 58/80mm, invoiceNumber PS-DDMMYYYY-N, orderId, HSN per item, bank box, UPI QR | none — preserve |
| **Phase 5 — Draft/confirm/cancel** | ✅ | billStatus lifecycle, reserved number, confirm-time stock re-validation, cancel = reversal rows (v2.61.0, D7.2) | none — PRD 5.6 semantics already exact |
| **Phase 6 — IMEI/serial tracking** | 🟡 | `products.serialNumbers[]` per-unit (mobile category), serial removed on sale, printed on receipt, dup serial blocked in cart | No warranty fields (period/start/expiry), no unique item barcode per unit, no item lifecycle states (available/sold/returned), no registry store for individually-tracked items |
| **Phase 6 — Returns** | ❌ | Whole-bill cancel→restock exists (D7.2) | No per-item return flow against an invoice (condition good/damaged/defective/missing-accessories, reason, link to original invoice) |
| **Phase 6 — Exchange** | ❌ | none | Exchange invoice + price difference/refund |
| **Phase 7 — Dashboard cards** | ✅/🟡 | Total products, total qty, stock value, today sales/profit/IN/OUT, low, OOS | Today's Purchase (needs PO/receiving), Pending label jobs (needs Phase 3) |
| **Phase 7 — Purchase reports** | 🟡 | AdminReports 'purchases' tab: STOCK_IN-derived (qty, value, supplier chips) with CSV/print | PO-wise + receiving-session-wise reports (Phase 2 feeds this) |
| **Phase 7 — Sales reports** | ✅ | daily/weekly/monthly, product-wise, category-wise, staff tab, payment split in cash book; CSV/print/PDF | staff-wise sales is a payments/staff tab — extend to sales attribution (createdBy exists on txns) |
| **Phase 7 — Inventory reports** | ✅ | inventory tab (daily/weekly/monthly/custom + in/out/sale/non-sale/net/profit/purchaseCost), low-stock, category qty/profit (v2.62.0) | damaged-stock report (depends on Phase 4 decision) |
| **Phase 7 — Profit reports** | ✅ | FIFO profit everywhere (same money definition across all surfaces) | preserve FIFO (PRD-sanctioned) |
| **Phase 7 — Export** | ✅ | CSV everywhere (BOM + injection guard), print + PDF via print.ts/printGenericReport | Excel-ready CSV is the pragmatic "Excel export" (xlsx lib needs owner approval if true .xlsx wanted) |
| **Phase 8 — Security** | ✅ | PIN-gated encrypted sync proxy, rate limit, SQL guard, auditLogs, append-only ledger, RBAC flags, safe errors, CSV/HTML escaping, headers | Server-side validation stays service-layer (offline-first deviation, documented) |
| **Phase 8 — Testing** | 🟡 | Honest gates at every release: tsc, eslint, guard-check (anti-rollback), agent-browser E2E on real data, curl security tests | PRD asks for unit/integration/db test suites — propose the agent-browser regression pack + targeted service-level assertions as the executable equivalent (no separate test framework exists in-repo today) |
| **Phase 8 — Backup/restore** | ✅ | exportBackupOffline / importBackupOffline (offline-service.ts:4583/4632) + cloud sync + tombstones | none |

---

## PART D — INTEGRATION ARCHITECTURE (reuse-first)

1. **Keep the entire existing architecture.** No rebuild, no parallel system, no duplicate tables. The new modules plug into the established stack: screens → offline-service (atomic IDB tx) → d1-sync (encrypted rows) → D1 mirror.
2. **New entities ride the existing patterns**: new IDB stores (purchases, purchaseItems, goodsReceipts, goodsReceiptItems, labelJobs, labelItems, serialItems) get `id/userId/createdAt/updatedAt/_dirty` and sync automatically like every store since v2.43.
3. **Money/stock rules stay canonical**: any new write path (receiving, returns, exchange) must (a) mint immutable `transactions` rows with previousStock/newStock, (b) never overwrite/delete history, (c) re-validate stock inside the atomic tx (fresh re-read), (d) classify revenue via `isRevenueSale`.
4. **FIFO costing preserved** for all new cost surfaces (receiving cost flows into the same FIFO consumption chain).
5. **RBAC**: new actions get permission flags added to `StaffPermissions` (e.g. purchase.create, receive, return.create) — service-layer enforcement as today.
6. **Reports** extend the existing AdminReports tab framework (additive tabs) and reuse printGenericReport/CSV helpers.

---

## PART E — PROPOSED DATABASE MIGRATION PLAN (all additive)

- **IndexedDB DB_VERSION 13 → 14** (single upgrade, no data rewrite — the current upgrader pattern only *adds* stores/indexes, offline-db.ts:362-477):
  - NEW stores: `purchases`, `purchaseItems`, `goodsReceipts`, `goodsReceiptItems`, `labelJobs`, `labelItems`, `serialItems` — all with by-userId/by-dirty (+ by-status / by-purchaseId / by-productId indexes).
  - EXISTING stores: **no store rewrite**; additive optional fields only (PRD-sanctioned pattern — legacy rows decode untouched):
    - products: `warrantyMonths?`, `trackSerial?` flags (only if owner approves Phase 6 scope).
    - transactions: `purchaseId?`, `receiptId?`, `returnOfBillId?` link fields.
    - bills: `exchangeOfBillId?`, `returns[]` (additive, optional).
- **Cloudflare D1**: no schema change at all — sync_data payloads are opaque encrypted blobs; new stores ride as new `store` values. Bootstrap DDL whitelist already covers the 3 tables.
- **No existing row is ever rewritten or deleted by a migration.** Rollback = previous APK version still opens DB_VERSION-13 stores cleanly (new fields simply absent).
- Sync/backup safety: exportBackupOffline/importBackupOffline get the new stores added to their store list (additive); sync counters auto-extend.

---

## PART F — POTENTIAL RISKS

| # | Risk | Mitigation |
|---|---|---|
| R1 | **Sandbox stale-snapshot restores** (observed again this session: HEAD rolled back to v2.31.0+junk; repaired via guard-check --fix) | guard-check.js runs on every build/push; any future phase starts with `git fetch + guard-check` |
| R2 | **Duplicate receiving double-counting stock** | receiving confirm becomes an idempotent in-tx operation (status re-check pattern already proven in confirmDraftBillOffline) |
| R3 | **Sync payload growth** (purchases/receipts/label items multiply rows) | rows-per-stmt 16 + concurrency 3 already tuned; labelItems can be generated lazily at print time rather than 1 row per physical label (decision at Phase 3) |
| R4 | **Damaged-stock semantics conflict**: today damaged = leaves inventory (owner-approved D7.1); new PRD wants damaged *inventory state* | **Owner decision required before Phase 4** — proposal: add `damagedQty` mirror on products + damaged STOCK_OUT rows reclassified, OR keep current semantics and report damaged as movement-only |
| R5 | **Label job explosion** (50 received → 50 job items) | store job with quantity + printed-count instead of one row per label |
| R6 | **Unique item barcodes vs SKU barcodes confusion** at scan time | resolution order: serialItems.itemBarcode → productCodes → product.barcode/sku (documented lookup chain) |
| R7 | **POS auto-add UX change** (scan = +1 immediately) vs current sheet-confirm | keep sheet-confirm as fallback toggle; default per PRD; regression-gate the cash/due paths |
| R8 | **Returns against cancelled/deleted bills** | refuse (original bill must be active); per-line return only from confirmed bills with billStatus present |
| R9 | **Excel export expectation** (true .xlsx) | CSV w/ BOM opens in Excel already; true .xlsx = new dependency → owner approval per CRITICAL RULE 4 |

---

## PART G — PHASE-BY-PHASE IMPLEMENTATION PLAN (8 phases, sequential)

- **Phase 2 — Purchase Management & Goods Receiving**: `purchases` + `purchaseItems` + `goodsReceipts` + `goodsReceiptItems` stores; PO statuses; receiving sessions (full/partial/multi); damaged/missing capture; idempotent confirm → stock-in transactions + auto label-job; excess warning; receiving history; admin Purchase screen + app surface. *(No stock change on draft; cancel never creates stock.)*
- **Phase 3 — Barcode/QR & Label Printing Management**: labelJobs/labelItems with lifecycle pending→generated→printed→verified→applied; auto-generation from receiving; Label Printing Center (queue, print all/selected/single, reprint, history, verification counters); custom label size config (50×25, 40×30, 50×30, custom w/h/margins/gaps/fonts); EAN-13/EAN-8/UPC-A rendering; thermal browser/PDF test-print. *(Printing never touches stock.)*
- **Phase 4 — Inventory Management**: damaged-stock decision (R4) → dashboard tiles + damaged separation; stock IN sources complete (purchase receiving, customer return, manual adjustment, opening stock); ledger already done → verify + document; concurrency/idempotency tests.
- **Phase 5 — Fast POS & GST Billing**: scan = auto-add +1 (SKU) / duplicate-guard (unique item); cart GST columns (CGST/SGST visible); USB/BT wedge focus field stays ready; keep draft/confirm/cancel semantics (already exact); regression-gate existing invoice templates.
- **Phase 6 — Serial/IMEI, Returns & Exchange**: serialItems registry (IMEI1/IMEI2/serial/unique item barcode + warranty fields + lifecycle available→sold→returned); dup IMEI refused; per-item return against original invoice with condition (good→available stock, damaged→damaged state, defective→quarantine); exchange invoice with price difference/refund.
- **Phase 7 — Dashboard/Reports/Analytics**: today's purchase + pending label jobs cards; purchase reports (supplier/product/date-wise from POs); sales attribution (createdBy); damaged/quarantine reports; export stays CSV/PDF (+ .xlsx if owner approves).
- **Phase 8 — Integration, Security & Production Deployment**: cross-module E2E of the FULL chain (purchase → receiving → labels → verification → scanning → POS → stock OUT → return/exchange → reports); security re-audit; idempotency + concurrency tests; backup/restore round-trip; triad deploy; version triple bump; rollback instructions.

Every phase: additive-only, one reviewed release commit, gates (tsc/eslint/guard/agent-browser E2E) run honestly, zero feature/data loss asserted, completion report + **stop for owner approval**.

---

## PART H — DATA-SAFETY GUARANTEES (owner notice)

- Phase 1 touched **zero** business rows: no IDB/D1 access, no deletes, no schema change.
- All migrations (later phases) are additive; legacy rows decode untouched (the pattern every release since v2.43 has proven across 20+ additive fields/stores).
- History is append-only in the existing design and stays that way — corrections, cancels and returns are reversal/mirror rows, never edits or deletes.
- Backup/restore + encrypted cloud sync remain intact throughout.
