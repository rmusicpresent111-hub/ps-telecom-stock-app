export type Screen =
  | 'splash'
  | 'welcome'
  | 'tutorial'
  | 'language'
  | 'dashboard'
  | 'category-detail'
  | 'add-product'
  | 'product-list'
  | 'product-detail'
  | 'profit'
  | 'history'
  | 'profile'
  | 'reports'
  | 'stock-in'
  | 'stock-out'
  | 'instant-sell'
  | 'add-category'
  | 'invoice'
  | 'billing-settings'
  | 'daily-book'
  | 'due-book'
  | 'service-category'
  | 'extra-income'
  | 'adjustments'
  | 'scanner'
  | 'labels'
  | 'purchase'
  | 'damaged'
  | 'returns';

/** Extra Income (v2.38.0) — one-off income entries (commission, scrap sale,
 *  old-device resale…) that are added DIRECTLY to the displayed profit. */
export interface ExtraIncome {
  id: string;
  userId: string;
  sourceName: string;
  amount: number;
  /** YYYY-MM-DD (local) — the day the income is counted into profit. */
  date: string;
  note: string;
  createdAt: string;
  updatedAt: string;
}

export type Language = 'bn' | 'en' | 'hi';

export type ThemeMode = 'light' | 'dark';

export interface Category {
  id: string;
  name: string;
  image: string;
  userId: string;
  createdAt: string;
  updatedAt: string;
  _count?: { products: number };
}

export interface Product {
  id: string;
  name: string;
  categoryId: string;
  category?: Category;
  quantity: number;
  boxNumber: string;
  /** LEGACY single serial (v2.11.5) — kept as a mirror of serialNumbers[0]
   *  so older builds/search keep working. New code reads serialNumbers. */
  serialNumber?: string;
  /** Phone serials/IMEIs — ONE PER UNIT, only for mobile-category products.
   *  Selling a unit removes its serial from this array (per-unit tracking). */
  serialNumbers?: string[];
  purchasePrice: number;
  sellingPrice: number;
  lowStockThreshold: number;
  /** v2.56.0 PRD scanner/inventory — additive optional catalog fields.
   *  Legacy rows lack them → decode untouched. Multi-code mapping (a product
   *  can carry a manufacturer barcode AND an internal QR) lives in the
   *  `productCodes` store; `barcode` here is the primary display code. */
  sku?: string;
  barcode?: string;
  brand?: string;
  modelNumber?: string;
  /** Unit of measure label (pcs, box, kg…) — new products default 'pcs'. */
  unit?: string;
  imageUrl?: string;
  /** 'active' (sellable) vs 'archived' (hidden from pickers, history intact).
   *  Missing on legacy rows = active. Deletion stays a hard delete. */
  status?: 'active' | 'archived';
  /** Internal QR identifier payload (generated label). */
  internalCode?: string;
  /** v2.66.0 Master PRD Phase 4 (owner decision R4) — units physically in the
   *  shop but NOT sellable: tracked damaged state. Mirror field, additive
   *  optional — legacy rows lack it ⇒ 0 damaged. Good stock stays
   *  `quantity` (every report/FIFO/POS surface untouched); damaged units are
   *  managed (restored / written off) via the `damagedMovements` ledger. */
  damagedQty?: number;
  /** v2.81.0 Label Center — stickers already generated for this product
   *  (sheet prints, PDF exports and label-job prints each bump it; test
   *  prints and pending Save-as-Job do NOT). Additive optional — legacy rows
   *  lack it ⇒ 0 generated. Remaining-to-generate = max(0, quantity −
   *  labelsGenerated): the GENERATE picker hides products with nothing
   *  remaining and re-shows them with only the new balance when stock is
   *  added. NEVER touches stock — a pure label counter. */
  labelsGenerated?: number;
  userId: string;
  createdAt: string;
  updatedAt: string;
}

export interface Transaction {
  id: string;
  productId: string;
  product?: Product;
  type: 'STOCK_IN' | 'STOCK_OUT' | 'SELL';
  quantity: number;
  unitPrice: number;
  totalAmount: number;
  date: string;
  userId: string;
  createdAt: string;
  /** v2.47.0 audit — quantity CORRECTION mirror row (a direct quantity edit
   *  on the product screen), not a real sale: carries ₹0 revenue by design.
   *  Every revenue/profit surface must exclude these or a ₹10k stock typo
   *  books a ₹10k phantom loss. Additive optional — old rows decode untouched. */
  correction?: boolean;
  /** v2.52.0 audit — the bill this sale line belongs to was DELETED (voided):
   *  the goods left stock but the sale no longer exists. Before this stamp a
   *  deleted bill's lines silently became "standalone sales" in the cash book
   *  (full gross amount counted as collected cash) and re-entered every
   *  revenue/profit surface. Additive optional — old rows decode untouched. */
  billDeleted?: boolean;
  /** v2.61.0 PRD Phase 8 (owner D7.2) — the bill this sale line belongs to
 *  was CANCELLED: the bill row survives with billStatus 'cancelled', these
 *  sale lines become bookkeeping (isRevenueSale → excluded from revenue/
 *  profit/cash) and the goods come back via the reversal STOCK_IN rows.
 *  History is never rewritten away — the row stays visible forever.
 *  Additive optional — legacy rows decode untouched. */
  billCancelled?: boolean;
  /** v2.56.0 PRD inventory — WHY the stock moved. For STOCK_OUT rows:
   *  'sale' (default when absent) | 'damaged' | 'lost' | 'internal-use' |
   *  'return-to-supplier' | 'other'. A non-sale reason marks the row as
   *  bookkeeping (isRevenueSale → excluded from revenue/profit) — approved
   *  by the owner (Q1). Absent on legacy rows ⇒ old revenue semantics. */
  reason?: string;
  /** Reference / supplier invoice / voucher number (PRD §5/§6/§10). */
  referenceNo?: string;
  /** v2.58.0 PRD Phase 5 — supplier name on STOCK_IN rows (PRD §4).
   *  Additive optional — legacy rows lack it → decode untouched. */
  supplier?: string;
  note?: string;
  /** Stock level before / after this movement — audit trail (PRD §10).
   *  Absent on legacy rows. */
  previousStock?: number;
  newStock?: number;
  /** Admin reversal link — THIS row undoes the transaction with this id
   *  (PRD §10 Reversal). The original row is never modified or deleted. */
  reversedTxId?: string;
  /** Master PRD Phase 2 — the STOCK_IN row was minted by goods receiving:
   *  purchaseId → PurchaseOrder, receiptId → GoodsReceipt (GRN). Additive
   *  optional — legacy rows decode untouched. */
  purchaseId?: string;
  receiptId?: string;
  /** Master PRD Phase 6 — this row belongs to a customer return / exchange:
   *  returnId → ReturnExchange record, returnOfBillId → the original invoice.
   *  A RETURN CREDIT row is a negative SELL row (quantity < 0, totalAmount
   *  < 0) — it reverses the returned units' revenue/profit everywhere the
   *  canonical revenue surfaces already look, without rewriting history.
   *  Additive optional — legacy rows decode untouched. */
  returnId?: string;
  returnOfBillId?: string;
  /** Cash actually paid back to the customer for THIS return-credit row
   *  (cash/upi/card refunds and exchange leftovers). Absent / 0 = the credit
   *  settled a due or was applied to an exchange bill — no cash moved. */
  returnCashOut?: number;
  /** Display name of the acting user (staff RBAC, PRD §14). */
  createdBy?: string;
}

export interface User {
  id: string;
  email: string;
  name: string;
  shopName: string;
  role: string;
  language: string;
  theme: string;
}

export interface DashboardStats {
  totalItems: number;
  lowItems: number;
  todayTransactions: number;
  stockValue: number;
  /** All customer credit — bills' dueAmount + বাকি এন্ট্রি outstanding. Powers the dashboard Due Book banner. */
  totalDue: number;
  /** How many bills/বাকি এন্ট্রি still carry an outstanding amount. */
  dueBills: number;
  /** ── v2.62.0 PRD Phase 9 (additive, optional for legacy callers) ── */
  /** Σ product quantities on hand. */
  totalQty?: number;
  /** Products with qty <= 0. */
  oosCount?: number;
  /** Today's physical arrivals (STOCK_IN rows dated today). */
  todayIn?: { count: number; qty: number };
  /** Today's physical departures (STOCK_OUT + SELL rows dated today). */
  todayOut?: { count: number; qty: number; saleQty: number; nonSaleQty: number };
}

export interface CashEntry {
  id: string;
  userId: string;
  date: string;
  handCash: number;
  liquidCash: number;
  note: string;
  createdAt: string;
  updatedAt: string;
}

export interface Expense {
  id: string;
  userId: string;
  date: string;
  amount: number;
  category: string;
  description: string;
  createdAt: string;
  updatedAt: string;
}

// ============ STAFF PAYMENTS (admin panel) ============

export type StaffPaymentKind = 'salary' | 'advance' | 'bonus' | 'other';

export interface StaffPayment {
  id: string;
  userId: string;
  date: string;           // YYYY-MM-DD (local)
  staffName: string;
  staffPhone: string;     // optional, for call/WhatsApp
  kind: StaffPaymentKind; // salary | advance | bonus | other
  amount: number;
  note: string;
  createdAt: string;
  updatedAt: string;
}

/** Others Invest — cash added INTO the business for any other purpose
 *  (new stock, shop work, extra capital…). Counts as cash-in in the Cash Book. */
export interface Investment {
  id: string;
  userId: string;
  date: string;      // YYYY-MM-DD (local)
  amount: number;
  purpose: string;
  note: string;
  createdAt: string;
  updatedAt: string;
}

export interface ServiceTransaction {
  id: string;
  userId: string;
  categoryType: 'repairing' | 'withdraw-deposit';
  transactionType: 'income' | 'expense';
  amount: number;
  purpose: string;
  date: string;
  createdAt: string;
  updatedAt: string;
}

export type ServiceCategoryType = 'repairing' | 'withdraw-deposit';

// ============ DUE ENTRY (বাকি এন্ট্রি — custom customer credit ledger) ============

/** One scheduled installment (কিস্তি) of a due entry. */
export interface DueScheduleItem {
  id: string;
  dueDate: string;        // YYYY-MM-DD
  amount: number;         // installment amount (₹)
  /** How much of THIS installment has been collected so far (₹). */
  paidAmount: number;
  /** ISO timestamp — set when the installment is fully collected. */
  paidAt?: string;
}

/** How an installment was collected — printed as a badge in the payment
 *  history timeline. 'bank' covers net-banking / NEFT style transfers. */
export type DuePaymentMethod = 'cash' | 'upi' | 'card' | 'bank';

/**
 * ONE collected installment (কিস্তি পেমেন্ট) against a due — v2.45.0.
 * An append-only ledger row: every partial/full collection against a bill
 * due or a due entry lands here with the exact date+time the money was
 * taken (shopkeepers back-fill yesterday's collections, so `at` is freely
 * editable at record time — never in the future).
 * Additive field on Bill/DueEntry — old synced rows decode untouched.
 */
export interface DuePaymentRecord {
  id: string;
  /** Collected amount (₹). */
  amount: number;
  /** ISO datetime — when the money was actually taken. */
  at: string;
  method: DuePaymentMethod;
  /** Optional one-line note (e.g. "2nd kisti", "by brother"). */
  note?: string;
  /** v2.68.0 Phase 6 — TRUE when this record is NOT real money (a customer
   *  return credited against the due). Cash-book surfaces must skip it; the
   *  bill's paidAmount still carries it so total = paid + due stays intact.
   *  Additive optional — legacy rows decode untouched. */
  nonCash?: boolean;
}

/**
 * A standalone due entry created from the Admin Panel / Due Book —
 * customer buys on credit with CUSTOMER + PRODUCT photos, an amount and
 * an optional payment schedule (kisti). Syncs via the generic D1 store
 * `dueEntries` (encrypted), independent from bill-based dues.
 */
export interface DueEntry {
  id: string;
  userId: string;
  customerName: string;
  customerMobile: string;
  /** Compressed JPEG data URL (≤ ~60 KB) — customer's face/KYC photo. */
  customerPhotoDataUrl?: string;
  productName: string;
  /** Compressed JPEG data URL (≤ ~80 KB) — photo of the product sold on credit. */
  productPhotoDataUrl?: string;
  /** Total due amount (₹). */
  amount: number;
  /** Collected so far (₹) — source of truth, mirrors Σ schedule.paidAmount. */
  paidAmount: number;
  /** Payment schedule (কিস্তি) — may be empty when there is no fixed plan. */
  schedule: DueScheduleItem[];
  /** v2.45.0 — append-only installment payment ledger (amount+date+time+method).
   *  Legacy rows (pre-2.45) lack it → treated as empty. */
  duePayments?: DuePaymentRecord[];
  note: string;
  /** YYYY-MM-DD (local) — the day the credit was given. */
  date: string;
  createdAt: string;
  updatedAt: string;
}

// ============ DUE PAYMENT PLAN (পেমেন্ট শিডিউল — v2.46.0) ============

/** How often a planned kisti repeats. */
export type DuePlanFrequency = 'daily' | 'weekly' | 'monthly';

/** One planned installment (শিডিউল কিস্তি) of a customer's payment plan. */
export interface DuePlanItem {
  id: string;
  /** Planned collection date — YYYY-MM-DD (may be in the future, unlike ledger payments). */
  dueDate: string;
  /** Planned amount (₹). */
  amount: number;
  /** ISO timestamp — set when THIS installment has been collected. */
  paidAt?: string;
}

/**
 * A payment schedule (কিস্তি শিডিউল) for one Due Book customer GROUP —
 * v2.46.0. Plans the outstanding due into dated installments; collecting a
 * slot distributes the money across the group's open bills/entries through
 * the normal payment services, so ledgers/cash reports stay consistent.
 * Keyed by the SAME customer key the Due Book groups by (mobile || name ||
 * 'walk-in'), one plan per group. Syncs via the generic D1 store `duePlans`.
 * (Type ALIAS, not an interface — stripSync's Record<string, unknown>
 * parameter relies on the implicit index signature only aliases get.)
 */
export type DuePaymentPlan = {
  id: string;
  userId: string;
  customerKey: string;
  customerName: string;
  customerMobile: string;
  frequency: DuePlanFrequency;
  items: DuePlanItem[];
  note?: string;
  createdAt: string;
  updatedAt: string;
};

// ============ BILLING (e-Bill / Invoice) ============

export type PaymentMethod = 'cash' | 'upi' | 'card' | 'due';

/** Receipt styles shown on the bill screen (v2.31.0 — 5 templates).
 *  'royal-gold' is the original v2.25 receipt; the rest were added around it.
 *  Old synced settings rows simply lack the field → treated as 'royal-gold'. */
export type BillTemplateId =
  | 'royal-gold'
  | 'royal-blue'
  | 'classic-white'
  | 'modern-dark'
  | 'thermal-58';

export interface BillItem {
  productId: string;
  name: string;
  /** Resolved from the product at bill time — printed under the item on the
   *  invoice ("bill e category ashe"). Undefined on pre-2.25 legacy bills. */
  categoryName?: string;
  /** HSN classification code printed in the GST invoice items grid
   *  (v2.40.0 "PS TELECOM GST Invoice" template column). Optional additive
   *  field — old synced rows decode untouched; prints "—" when missing. */
  hsnCode?: string;
  quantity: number;
  unitPrice: number;
  total: number;
  /** The serial(s) the customer bought — shown on the receipt. */
  serialNumbers?: string[];
}

/** How GST relates to the entered price — set once in Bill Settings.
 *  inclusive: the entered amount IS the final amount (tax carved out of it)
 *  exclusive: tax is added on top of the entered amount (legacy). */
export type GstMode = 'inclusive' | 'exclusive';

/** Lifecycle of a bill (v2.61.0 PRD Phase 8, owner decision D7.2):
 *  - 'confirmed' — the live sale (stock deducted, revenue booked). Also the
 *    decoded default for LEGACY rows that lack the field entirely.
 *  - 'draft' — a saved-not-yet-sold invoice: deducts NOTHING, books NOTHING;
 *    every money/stock surface must skip it. Confirm mints the sale once.
 *  - 'cancelled' — a dead bill: kept forever (history is never deleted);
 *    its sale lines are stamped billCancelled and the goods return via
 *    reversal STOCK_IN rows. Legacy rows WITHOUT the field are real
 *    confirmed bills (decode default) but are NOT cancellable in-place —
 *    the cancel feature applies to NEW bills only (owner D7.2). */
export type BillStatus = 'confirmed' | 'draft' | 'cancelled';

export interface Bill {
  id: string;
  userId: string;
  billNumber: string;
  customerName: string;
  customerMobile: string;
  /** Optional delivery/address line — printed in the Bill-To box (v2.25). */
  customerAddress?: string;
  items: BillItem[];
  subtotal: number;
  discountValue: number;   // amount or percent depending on discountType
  discountType: 'amount' | 'percent';
  discountAmount: number;  // resolved rupee value
  gstEnabled: boolean;
  gstRate: number;
  gstAmount: number;
  /** GST mode this bill was computed with — undefined on pre-2.13 bills (legacy exclusive). */
  gstMode?: GstMode;
  /** Inclusive-mode breakdown (taxable + CGST + SGST == total exactly).
   *  Undefined on legacy exclusive bills — they print the old "+ GST" row. */
  taxableValue?: number;
  cgstAmount?: number;
  sgstAmount?: number;
  total: number;
  paymentMethod: PaymentMethod;
  paidAmount: number;
  dueAmount: number;
  note: string;
  transactionId: string;   // the STOCK_OUT/SELL transaction this bill documents
  /** v2.43.0 — per-bill GST invoice number in `PS-DDMMYYYY-N` format (user
   *  spec: every bill gets its own number, per-day sequence). Generated at
   *  bill creation; additive optional field — old synced rows decode untouched. */
  invoiceNumber?: string;
  /** v2.43.0 — unique 10-digit Order ID generated per bill (user spec).
   *  Additive optional field — pre-2.43 bills fall back to a stable id hash on print. */
  orderId?: string;
  /** v2.45.0 — append-only installment payment ledger for THIS bill's due
   *  (amount + date + time + method per collection). Bills previously had
   *  no payment history at all. Additive optional field — old synced rows
   *  decode untouched. */
  duePayments?: DuePaymentRecord[];
  /** v2.47.0 audit — ALL transaction ids this bill documents. Cart bills
   *  mint one SELL txn per line but only stored ids[0] before, so the cash
   *  book double-counted the sibling lines as standalone sales. Additive
   *  optional — old synced rows decode untouched. */
  transactionIds?: string[];
  /** v2.61.0 PRD Phase 8 (owner D7.2) — lifecycle stamp. Undefined on
   *  legacy rows ⇒ they decode as confirmed but are NOT cancellable.
   *  New bills (createBillOffline / createCartBillOffline / drafts) always
   *  carry an explicit value. */
  billStatus?: BillStatus;
  /** ISO timestamp when the bill was cancelled (reversal completed). */
  cancelledAt?: string;
  /** Free-text reason recorded at cancel time (max 200 chars). */
  cancelReason?: string;
  /** Master PRD Phase 6 — ids of the ReturnExchange records booked against
   *  this invoice (per-item returns / exchanges). Append-only; the bill row
   *  itself is never rewritten beyond this additive list. Optional additive
   *  field — legacy bills decode untouched. */
  returns?: string[];
  shopSnapshot: { name: string; address: string; phone: string; gstNumber: string; proprietorName?: string };
  date: string;            // YYYY-MM-DD (local)
  createdAt: string;
  updatedAt: string;
}

export interface BillingSettings {
  userId: string;
  shopName: string;
  proprietorName: string;  // e.g. 'Avijit Maity & Brother'
  shopAddress: string;
  shopPhone: string;
  gstNumber: string;
  gstEnabled: boolean;
  gstRate: number;         // percent, e.g. 18 → 9% CGST + 9% SGST
  gstMode: GstMode;        // inclusive (default v2.13): entered amount is final
  defaultDiscountPercent: number;
  upiId: string;
  signatureDataUrl: string; // dataURL image, '' when unset
  qrCodeDataUrl: string;    // payment QR image dataURL, '' when unset
  billPrefix: string;       // e.g. 'PS'
  thankYouNote: string;
  termsText: string;
  /** Bank details printed in the invoice "Our Bank Details" box (v2.42.0).
   *  Additive optional fields — pre-2.42 synced rows decode untouched. */
  bankName?: string;
  bankBranch?: string;
  bankAccountNo?: string;
  bankIfsc?: string;
  adminPin: string;         // legacy field (lock system removed v2.29.0) — kept so old synced rows decode
  /** Bill receipt template — optional so pre-2.31 synced rows decode untouched
   *  (missing = 'royal-gold'). Additive field: sync-safe, DB schema untouched. */
  billTemplate?: BillTemplateId;
  /** Thermal printer paper width — 58 (default, 32 chars) or 80 (48 chars). */
  thermalWidthMm?: number;
  updatedAt: string;
}

// ============ SMART SCANNER & INVENTORY (v2.56.0 PRD) ============

export type ProductCodeKind = 'barcode' | 'qr' | 'internal';

export type ProductCodeFormat =
  | 'EAN13'
  | 'EAN8'
  | 'UPC-A'
  | 'UPC-E'
  | 'CODE128'
  | 'CODE39'
  | 'ITF'
  | 'QR';

/**
 * One scanned/printed code ↔ product mapping. A product may carry SEVERAL
 * codes (manufacturer EAN + internal QR + …) — the scanned value is looked
 * up here first, then falls back to Product.barcode/sku/internalCode.
 * Duplicate `code` per account is refused at the service layer (PRD §4
 * "prevent duplicate barcode registration"). Syncs as D1 store `productCodes`.
 * (Type ALIAS, not an interface — stripSync's Record<string, unknown>
 * parameter relies on the implicit index signature only aliases get.)
 */
export type ProductCode = {
  id: string;
  userId: string;
  productId: string;
  /** Normalized scanned value (trimmed; ≤200 chars). */
  code: string;
  kind: ProductCodeKind;
  format?: ProductCodeFormat;
  label?: string;
  createdAt: string;
  updatedAt: string;
};

export type StockAdjustmentStatus = 'pending' | 'approved' | 'rejected';

/**
 * Stock adjustment REQUEST (staff) → admin approves/rejects (PRD §7).
 * Approval NEVER overwrites stock directly — it mirrors the delta as a
 * `correction:true` transaction inside one atomic tx, exactly like the
 * product-screen quantity edit path. Stock is re-checked against CURRENT
 * quantity at decision time (stock may have moved since the request).
 * Syncs as D1 store `adjustments`.
 */
export type StockAdjustment = {
  id: string;
  userId: string;
  productId: string;
  /** Display snapshot — the product may be renamed/deleted later. */
  productName: string;
  productBoxNumber?: string;
  previousQty: number;
  adjustedQty: number;
  /** adjustedQty - previousQty (± when requested). */
  difference: number;
  reason: string;
  note?: string;
  status: StockAdjustmentStatus;
  requestedBy: string;
  requestedAt: string;
  approvedBy?: string;
  decidedAt?: string;
  /** The correction transaction minted on approval. */
  txId?: string;
  createdAt: string;
  updatedAt: string;
};

/**
 * Append-only privileged-action log (PRD §15.5). NOT a copy of stock
 * movements (those live permanently in `transactions`) — it records WHO did
 * WHAT to the inventory configuration: adjustments, reversals, code
 * registrations, staff account changes. Syncs as D1 store `auditLogs`.
 */
export type AuditLog = {
  id: string;
  userId: string;
  actor: string;
  action: string; // 'adjustment.request' | 'adjustment.approve' | 'adjustment.reject' | 'stock.reverse' | 'product.code.add' | 'product.code.delete' | 'staff.create' | 'staff.update'
  entityType: string; // 'adjustment' | 'transaction' | 'productCode' | 'staffUser'
  entityId: string;
  summary?: string;
  createdAt: string;
};

// ==================== MASTER PRD v2.0 — PHASE 2: PURCHASE MANAGEMENT & GOODS RECEIVING ====================

/** Purchase Order lifecycle (Master PRD Phase 2).
 *  draft → ordered → partially_received → received; cancelled from any
 *  pre-received state. Draft POs move NO stock; receiving sessions (GRNs)
 *  are the only path that mints STOCK_IN rows. */
export type PurchaseOrderStatus = 'draft' | 'ordered' | 'partially_received' | 'received' | 'cancelled';

/** Purchase Order (Master PRD Phase 2). Header of an order to a supplier.
 *  The supplier is a free-text name — exactly like transactions.supplier —
 *  so no separate supplier master table is invented (reuse-first).
 *  (type alias, not interface — so stripSync<Record<string,unknown>> accepts rows) */
export type PurchaseOrder = {
  id: string;
  userId: string;
  /** Human number, e.g. PO-281226-0001 (per-day sequence, collision-checked). */
  poNumber: string;
  supplier: string;
  supplierPhone?: string;
  /** Expected delivery date, YYYY-MM-DD (local). */
  expectedDate?: string;
  note?: string;
  status: PurchaseOrderStatus;
  /** Snapshotted order totals (Σ ordered qty / Σ qty×unitCost). */
  totalQty: number;
  totalCost: number;
  /** Σ received good qty across all confirmed receipts (denormalized counter). */
  receivedQty: number;
  /** Σ damaged qty recorded across receipts (tracked, never stocked). */
  damagedQty: number;
  cancelledAt?: string;
  cancelReason?: string;
  createdBy?: string;
  createdAt: string;
  updatedAt: string;
}

/** One ordered line of a Purchase Order. receivedQty/damagedQty are live
 *  counters updated INSIDE the same atomic transaction as the receipt
 *  confirm — they can never drift from the receipts that produced them. */
export type PurchaseItem = {
  id: string;
  userId: string;
  purchaseId: string;
  productId: string;
  /** Display snapshot — the product may be renamed/deleted later. */
  productName: string;
  orderedQty: number;
  /** Per-unit expected purchase cost (₹) at order time. */
  unitCost: number;
  receivedQty: number;
  damagedQty: number;
  createdAt: string;
  updatedAt: string;
}

/** Goods Receipt (GRN) lifecycle. draft → confirmed. A draft receipt holds
 *  NO stock effect; confirm is an idempotent, atomic, in-tx re-checked
 *  operation (double-tap / duplicate confirm can never double-count stock).
 *  Confirmed receipts are PERMANENT (history-never-deleted rule) — a wrong
 *  receive is corrected by later stock movements, never by rewriting. */
export type ReceiptStatus = 'draft' | 'confirmed';

export type GoodsReceipt = {
  id: string;
  userId: string;
  purchaseId: string;
  /** Human number, e.g. GRN-281226-0001 (per-day sequence, collision-checked). */
  receiptNumber: string;
  status: ReceiptStatus;
  /** Supplier snapshot from the PO at receipt time. */
  supplier?: string;
  /** Σ good qty received in THIS receipt (stocked). */
  totalReceivedQty: number;
  /** Σ damaged qty in THIS receipt (recorded only — never stocked). */
  totalDamagedQty: number;
  /** Σ good qty × line unitCost — the stocked purchase value. */
  totalCost: number;
  /** Supplier invoice no — mirrored onto each STOCK_IN row's referenceNo. */
  invoiceNo?: string;
  note?: string;
  /** STOCK_IN transaction ids minted by the confirm (lines with qty > 0). */
  transactionIds?: string[];
  /** Master PRD Phase 3 — when true, the confirm ALSO mints one labelJob
   *  per stocked line (quantity = receivedQty). Set by the receive form's
   *  "auto label jobs" checkbox. Additive optional — legacy rows decode
   *  untouched (absent = no auto jobs, preserving v2.64 behaviour). */
  autoLabelJobs?: boolean;
  receivedBy?: string;
  confirmedAt?: string;
  createdAt: string;
  updatedAt: string;
}

/** One line of a Goods Receipt. unitCost may differ from the ordered cost —
 *  the ACTUAL cost is what flows into stock valuation / FIFO. */
export type GoodsReceiptItem = {
  id: string;
  userId: string;
  receiptId: string;
  purchaseId: string;
  purchaseItemId: string;
  productId: string;
  /** Display snapshot. */
  productName: string;
  /** Good units received & stocked by THIS receipt line. */
  receivedQty: number;
  /** Damaged/short units observed (recorded, never stocked). */
  damagedQty: number;
  /** Actual per-unit cost applied to the STOCK_IN row. */
  unitCost: number;
  createdAt: string;
  updatedAt: string;
}

// ==================== MASTER PRD v2.0 — PHASE 3: BARCODE/QR & LABEL PRINTING MANAGEMENT ====================

/** Label print-job lifecycle (Master PRD Phase 3).
 *  pending → printed → verified → applied. The PRD's "generated" step is
 *  folded into "printed": in this app printing IS pdf generation — the same
 *  action produces the PDF and stamps the job atomically. Printing NEVER
 *  touches stock — a job only mutates its own counters/status. */
export type LabelJobStatus = 'pending' | 'printed' | 'verified' | 'applied';

/** Size preset key. `narrow5025` = 50×25, `square4030` = 40×30 (Master PRD
 *  sizes); small/medium/large are the legacy v2.60 presets; `custom` reads
 *  its dimensions from the job's `custom` config. */
export type LabelSizeKey = 'small' | 'medium' | 'large' | 'narrow5025' | 'square4030' | 'custom';

/** Custom label geometry (mm) — PRD "custom w/h/margins/gaps". */
export type LabelCustomSize = {
  wMm: number;
  hMm: number;
  marginMm: number;
  gapMm: number;
};

/** Label print job. Counters live on the job (NOT one row per physical
 *  label — Phase-1 audit risk R5 decision: 200 received units must never
 *  become 200 sync rows). One job per product line. */
export type LabelJob = {
  id: string;
  userId: string;
  productId: string;
  /** Display snapshot — the product may be renamed/deleted later. */
  productName: string;
  /** How many stickers this job is for. */
  quantity: number;
  /** Cumulative stickers actually printed (reprints add up). */
  printedCount: number;
  /** Stickers physically verified (scanned/checked) by the shop. */
  verifiedCount: number;
  status: LabelJobStatus;
  sizeKey: LabelSizeKey;
  /** Present ONLY when sizeKey === 'custom'. */
  custom?: LabelCustomSize;
  showPrice: boolean;
  showShop: boolean;
  /** Where the job came from: a goods receipt (auto) or manual creation. */
  sourceType?: 'manual' | 'receiving';
  /** goodsReceipts.id when sourceType === 'receiving'. */
  sourceId?: string;
  /** Display snapshots for the receiving source. */
  grnNumber?: string;
  poNumber?: string;
  note?: string;
  /** Print history counters. */
  printSessions: number;
  lastPrintedAt?: string;
  verifiedBy?: string;
  appliedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export type StaffRole = 'admin' | 'staff';

/** App-side permission flags (PRD §14). Enforced at the service/UI layer —
 *  the offline-first architecture has no server session to check against
 *  (documented deviation, Phase-1 audit §D5). */
export type StaffPermissions = {
  scan: boolean;
  manualSearch: boolean;
  stockIn: boolean;
  stockOut: boolean;
  adjustmentRequest: boolean;
  /** Purchase cost / profit / reports visibility — hidden for staff by default. */
  viewCost: boolean;
  viewProfit: boolean;
  viewReports: boolean;
};

/**
 * An app-side staff identity (the owner device account `local-owner` stays
 * the implicit admin). PIN is stored ONLY as a salted SHA-256 hash — the
 * synced row is AES-256-GCM encrypted in transit, but the hash keeps the
 * PIN unrecoverable even from a decrypted blob. Syncs as D1 store `staffUsers`.
 */
export type StaffUser = {
  id: string;
  userId: string;
  name: string;
  pinHash: string;
  role: StaffRole;
  permissions: StaffPermissions;
  active: boolean;
  createdAt: string;
  updatedAt: string;
};

export type StockOutReason = 'sale' | 'damaged' | 'lost' | 'internal-use' | 'return-to-supplier' | 'other';

// ==================== MASTER PRD v2.0 — PHASE 4: INVENTORY MANAGEMENT (DAMAGED-STOCK STATE, R4) ====================

/** Damaged-state movement kinds (Master PRD Phase 4, owner decision R4).
 *  - to_damaged        good stock → damaged state (quantity--, damagedQty++)
 *                      — mints an immutable STOCK_OUT row (reason 'damaged').
 *  - restore           damaged → good stock (damagedQty--, quantity++)
 *                      — mints an immutable STOCK_IN row (manual stock-in
 *                      convention: unit price = current purchase price).
 *  - writeoff          damaged → disposed (damagedQty--, good stock untouched)
 *                      — NO transactions row (the unit was never in
 *                      `quantity`); this ledger row IS the audit trail.
 *  - receiving_damaged damaged units captured on a confirmed GRN — they never
 *                      entered good stock, they land straight in the damaged
 *                      state (Phase-2 deferred behaviour, resolved here). */
export type DamagedMovementKind = 'to_damaged' | 'restore' | 'writeoff' | 'receiving_damaged' | 'return_damaged';

/** One immutable damaged-state ledger row (v2.66.0). Append-only — history is
 *  never rewritten or deleted. Serialized (mobile) units carry their IMEIs in
 *  `serials` so a restore can put the EXACT units back into good stock. */
export type DamagedMovement = {
  id: string;
  userId: string;
  productId: string;
  /** Display snapshot — the product may be renamed/deleted later. */
  productName: string;
  kind: DamagedMovementKind;
  /** Units moved in THIS entry (always > 0). */
  quantity: number;
  previousDamaged: number;
  newDamaged: number;
  /** Good-stock before/after — present only when kind touched `quantity`
 *  (to_damaged / restore). Absent on writeoff/receiving_damaged rows. */
  previousGood?: number;
  newGood?: number;
  /** link → transactions.id when kind touched good stock. */
  txId?: string;
  /** link → the receiving session when kind === 'receiving_damaged'. */
  purchaseId?: string;
  receiptId?: string;
  /** GRN display snapshot for receiving rows. */
  grnNumber?: string;
  poNumber?: string;
  /** Serials/IMEIs moved with the units (serialized products only). */
  serials?: string[];
  /** Free-text why (damage reason / write-off disposal note). */
  reason?: string;
  note?: string;
  createdBy?: string;
  createdAt: string;
  updatedAt: string;
}

// ==================== MASTER PRD v2.0 — PHASE 6: SERIAL/IMEI TRACKING, RETURNS & EXCHANGE ====================

/** Lifecycle of one individually-tracked unit (v2.68.0). available = in
 *  stock & sellable; sold = left through an invoice (billId/soldAt set);
 *  returned = came back via a customer return/exchange (returnId set) — a
 *  good-condition return is re-sellable through the normal stock list, and
 *  selling it again flips the row back to 'sold' (history stays in the
 *  return records). */
export type SerialItemStatus = 'available' | 'sold' | 'returned';

/** One individually-tracked unit — the serialItems registry (v2.68.0, Master
 *  PRD Phase 6). IMEI1 is the unique identity inside each account; IMEI2 /
 *  serial / itemBarcode are optional additional identities (a dual-SIM phone
 *  or a unit-level barcode), all resolvable through the scan chain (audit
 *  R6). Warranty is optional per unit: months + computed until-date.
 *  Metadata is editable; rows are NEVER deleted — the registry is inventory
 *  history (only clearOfflineData / backup-restore wipe it). */
export type SerialItem = {
  id: string;
  userId: string;
  productId: string;
  /** Display snapshot — the product may be renamed/deleted later. */
  productName: string;
  /** Unique per account (case-insensitive). */
  imei1: string;
  imei2?: string;
  serial?: string;
  /** Unique item barcode (R6 — scanned BEFORE product codes). */
  itemBarcode?: string;
  status: SerialItemStatus;
  /** Cost/price snapshots at registration time. */
  purchasePrice?: number;
  sellingPrice?: number;
  /** Optional warranty — months from purchase/sale; until = computed.
   *  Starts at purchasedAt while available, moves to soldAt on sale. */
  warrantyMonths?: number;
  warrantyStart?: string;
  warrantyUntil?: string;
  purchasedAt: string;
  /** Sale link (status = sold). */
  billId?: string;
  billNumber?: string;
  soldAt?: string;
  /** Return link (status = returned). */
  returnId?: string;
  returnNumber?: string;
  returnedAt?: string;
  returnCondition?: ReturnCondition;
  source?: 'stock-in' | 'manual' | 'sync' | 'import';
  createdAt: string;
  updatedAt: string;
};

/** Physical state of a returned unit (PRD Phase 6):
 *  good → back to available (good) stock · damaged → the tracked damaged
 *  state (not sellable) · defective → damaged state + defect recorded
 *  (quarantine semantics — never auto-restored to sellable stock). */
export type ReturnCondition = 'good' | 'damaged' | 'defective';

export type ReturnExchangeKind = 'return' | 'exchange';

/** How the refund credit is settled: cash/upi/card = money back now;
 *  'due' = credited against the original bill's outstanding due; 'exchange'
 *  = applied to the exchange bill (leftover refunded in cash). */
export type ReturnRefundMethod = 'cash' | 'upi' | 'card' | 'due' | 'exchange';

/** One returned line of a return/exchange record. */
export type ReturnLine = {
  productId: string;
  productName: string;
  /** Registry unit for serialized products (1 line per unit). */
  serialItemId?: string;
  serial?: string;
  quantity: number;
  condition: ReturnCondition;
  /** Per-unit refund = the ORIGINAL invoice line's unit price (what the
   *  customer actually paid, GST-inclusive where applicable). */
  refundPerUnit: number;
  refundTotal: number;
  reason?: string;
};

/** Replacement item(s) of an exchange. */
export type ExchangeNewItem = {
  productId: string;
  productName: string;
  quantity: number;
  unitPrice: number;
  total: number;
  serialItemId?: string;
  serial?: string;
};

/** One append-only return / exchange record (v2.68.0, Master PRD Phase 6).
 *  Numbers: RET-<DDMMYY>-NNNN / EXC-<DDMMYY>-NNNN. The record IS the credit
 *  note; the ledger carries the negative SELL credit rows + the STOCK_IN
 *  restock rows that reference it by returnId. Never edited; v2.78.0 lets the
 *  owner delete the RECORD from the admin history list (record-only — the
 *  ledger/money/stock effects stay; the removal tombstone-syncs). */
export type ReturnExchange = {
  id: string;
  userId: string;
  number: string;
  kind: ReturnExchangeKind;
  billId: string;
  /** Display snapshots — the bill may be edited/cancelled later. */
  billNumber: string;
  customerName: string;
  customerMobile: string;
  lines: ReturnLine[];
  refundMethod: ReturnRefundMethod;
  /** Σ line refundTotal (the full credit). */
  refundTotal: number;
  /** Part of the credit paid back in cash/upi/card NOW (also exchange
   *  leftovers). The rest settled a due / was applied to the exchange bill. */
  refundCash: number;
  /** Part of the credit applied to the original bill's outstanding due. */
  dueCredit: number;
  /** Part of the credit applied as discount on the exchange bill. */
  exchangeCredit?: number;
  /** kind = 'exchange' only: the replacement sale. */
  exchange?: {
    newItems: ExchangeNewItem[];
    newBillId?: string;
    newBillNumber?: string;
    /** Σ new items at their selling prices (GST handled on the new bill). */
    newTotal: number;
    /** credit applied as the bill's discount (≤ newTotal). */
    creditApplied: number;
    /** what the customer paid on top (newTotal − creditApplied). */
    customerPays: number;
    /** leftover credit refunded in cash (credit > newTotal). */
    refunded: number;
  };
  note?: string;
  createdBy?: string;
  createdAt: string;
  updatedAt: string;
};

/** Registry counters — powers the app badge, admin stat cards and dashboard
 *  strips. Good-stock metrics are never mixed in. */
export interface SerialRegistrySummary {
  total: number;
  available: number;
  sold: number;
  returned: number;
  /** Units with a warrantyUntil date still in the future. */
  warrantyActive: number;
  /** Units whose warranty expired within the last 30 days (heads-up). */
  warrantyExpiring: number;
  warrantyExpired: number;
}

/** Returns & exchange summary — app badge + admin stat cards. */
export interface ReturnsSummaryData {
  returnCount: number;
  exchangeCount: number;
  /** Σ refundTotal across ALL records (credit issued). */
  refundTotal: number;
  /** Σ refundCash across ALL records (money actually paid back). */
  refundCashTotal: number;
  todayCount: number;
  todayRefund: number;
  /** Σ refundTotal of records against bills dated today? No — returns
   *  themselves dated today; per-condition split for the admin cards. */
  conditionCounts: { good: number; damaged: number; defective: number };
  recent: ReturnExchange[];
}
