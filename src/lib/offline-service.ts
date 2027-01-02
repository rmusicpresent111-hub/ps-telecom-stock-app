/**
 * Local-First Service Layer — 100% offline, NO cloud database.
 *
 * READ STRATEGY:  Always served from local IndexedDB (instant, works with zero internet).
 * WRITE STRATEGY: Written to local IndexedDB immediately (atomic where it matters).
 * DELETE STRATEGY: Deleted from local IndexedDB (with cascades where required).
 *
 * Stock transactions are applied atomically (products + transactions stores in a
 * single IndexedDB transaction) so rapid taps can never create negative stock.
 * Profit/report math uses the purchase-price SNAPSHOT captured on each transaction,
 * so later price edits never rewrite historical profit.
 */

import { buildCashDaily, type CashDailyPoint } from './cash-daily';
import {
  offlineCategories,
  offlineProducts,
  offlineTransactions,
  offlineExpenses,
  offlineCashEntries,
  offlineServiceTransactions,
  offlineBills,
  offlineStaffPayments,
  offlineInvestments,
  offlineDueEntries,
  offlineDuePlans,
  offlineExtraIncome,
  offlineProductCodes,
  offlineAdjustments,
  offlineAuditLogs,
  offlineStaffUsers,
  offlinePurchases,
  offlinePurchaseItems,
  offlineGoodsReceipts,
  offlineGoodsReceiptItems,
  offlineLabelJobs,
  offlineDamagedMovements,
  offlineSerialItems,
  offlineReturnExchanges,
  clearOfflineData,
  getOfflineDB,
  type OfflineDBSchema,
} from './offline-db';
import { getLocalUser, updateLocalUser } from './local-auth';
import { generateRecordId } from './id';
import { notifyLocalDataChanged, notifyLocalWipe } from './sync-events';
import { computeGst, normalizeGstMode, round2 } from './gst';
import { Category, Product, Transaction, Expense, CashEntry, ServiceTransaction, ServiceCategoryType, Bill, BillItem, BillingSettings, PaymentMethod, StaffPayment, StaffPaymentKind, Investment, DueEntry, DueScheduleItem, DuePaymentMethod, DuePaymentRecord, DuePaymentPlan, DuePlanFrequency, DuePlanItem, BillTemplateId, ExtraIncome } from './types';
import type { AuditLog, DamagedMovement, DamagedMovementKind, ExchangeNewItem, GoodsReceipt, GoodsReceiptItem, LabelJob, ProductCode, ProductCodeFormat, PurchaseItem, PurchaseOrder, ProductCodeKind, ReturnCondition, ReturnExchange, ReturnExchangeKind, ReturnLine, ReturnRefundMethod, SerialItem, SerialItemStatus, SerialRegistrySummary, ReturnsSummaryData, StockAdjustment, StockOutReason } from './types';
import { BILL_TEMPLATE_IDS } from './bill-templates';

// ============ DATE HELPERS (local timezone — never use UTC for business days) ============

/**
 * Returns YYYY-MM-DD for a Date in LOCAL time.
 * toISOString() uses UTC — for IST (UTC+5:30) sales between 00:00–05:30 local
 * would land on the previous day. This helper fixes that class of bugs.
 */
export function localDateStr(d: Date = new Date()): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/**
 * v2.77.0 audit — local YYYY-MM-DD of an ISO timestamp WITHOUT the UTC-day
 * drift: ReturnExchange.createdAt is a full UTC ISO string, so slicing it
 * placed 00:00–05:30 IST rows on the PREVIOUS day in every returns surface
 * (summary today-tile, list from/to filter, analytics). Date-only strings
 * stay their own day (AdminDashboard.dayOfIsoLocal convention); invalid
 * values fall back to the raw slice — never throws, never shifts legacy rows.
 */
export function dayOfIsoLocal(iso: string): string {
  const s = String(iso || '');
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? s.slice(0, 10) : localDateStr(d);
}

/**
 * Resolves a reporting period to a [from, to] date range (local time).
 */
function resolvePeriodRange(options?: { period?: string; date?: string; from?: string; to?: string }): { from: string; to: string } {
  const now = new Date();
  if (options?.from && options?.to) {
    // Guard against inverted custom ranges (from > to) — silently swap.
    return options.from <= options.to
      ? { from: options.from, to: options.to }
      : { from: options.to, to: options.from };
  }
  if (options?.date) return { from: options.date, to: options.date };

  const todayStr = localDateStr(now);
  const period = options?.period || 'today';
  if (period === 'week') {
    const weekStart = new Date(now);
    const day = weekStart.getDay();
    const diff = weekStart.getDate() - day + (day === 0 ? -6 : 1); // Monday start
    weekStart.setDate(diff);
    return { from: localDateStr(weekStart), to: todayStr };
  }
  if (period === 'month') {
    return { from: `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`, to: todayStr };
  }
  // today (default) or any unknown period
  return { from: todayStr, to: todayStr };
}

// ============ SHARED STRIP HELPERS ============

function stripSync<T>(row: Record<string, unknown>): T {
  const { _synced: _s, _dirty: _d, ...rest } = row;
  return rest as T;
}

/**
 * Record an explicit local delete so the cloud sync engine can propagate it
 * to Firestore (tombstone + cloud doc delete) and thereby to every other
 * device. Without this, a delete on device A would silently reappear from
 * the cloud on device B.
 */
async function recordPendingDelete(
  storeName: 'products' | 'expenses' | 'cashEntries' | 'serviceTransactions' | 'bills' | 'staffPayments' | 'investments' | 'dueEntries' | 'duePlans' | 'extraIncome' | 'categories' | 'productCodes' | 'adjustments' | 'auditLogs' | 'staffUsers' | 'purchases' | 'purchaseItems' | 'goodsReceipts' | 'goodsReceiptItems' | 'labelJobs' | 'returnExchanges',
  itemId: string,
  userId: string
): Promise<void> {
  try {
    const db = await getOfflineDB();
    await db.put('pendingDeletes', {
      id: `${storeName}:${itemId}`,
      storeName,
      itemId,
      userId,
      deletedAt: Date.now(),
    });
  } catch {
    // non-fatal — worst case the record resurfaces from the cloud mirror
  }
}

function sortTxnsDesc(rows: OfflineDBSchema['transactions']['value'][]): OfflineDBSchema['transactions']['value'][] {
  return [...rows].sort((a, b) => {
    // v2.55.0 audit — legacy/cloud rows can lack date/createdAt; one
    // malformed row used to TypeError every transactions read.
    const ad = String(a.date || '');
    const bd = String(b.date || '');
    if (ad !== bd) return bd.localeCompare(ad);
    return (new Date(b.createdAt || 0).getTime() || 0) - (new Date(a.createdAt || 0).getTime() || 0);
  });
}

function localTxnsToTransactions(localTxns: OfflineDBSchema['transactions']['value'][]): Transaction[] {
  return sortTxnsDesc(localTxns).map(t => {
    const row = stripSync<Transaction>(t);
    // Legacy rows stored a full ISO timestamp in `date` — normalize to
    // YYYY-MM-DD so "today" filters, 7-day charts and daily grouping
    // can never silently drop them.
    if (row.date && row.date.length > 10) row.date = row.date.slice(0, 10);
    return row;
  });
}

/** Cost basis for a transaction: the SNAPSHOT taken at sale time, falling back to the current product.
 *  ⚡ v2.80.0 perf — also accepts a prebuilt productId→purchasePrice Map
 *  (productCostMap) so hot aggregation loops stop paying an O(n)
 *  products.find() per transaction. */
function txnCostBasis(t: Transaction, products: Product[] | ReadonlyMap<string, number>): number {
  if (Array.isArray(products)) return t.product?.purchasePrice ?? products.find(p => p.id === t.productId)?.purchasePrice ?? 0;
  return t.product?.purchasePrice ?? products.get(t.productId) ?? 0;
}

/** ⚡ v2.80.0 perf — O(1) productId→purchasePrice lookup for the hot
 *  aggregation loops (dashboard chart + today profit, cash-book FIFO profit,
 *  daily/monthly/category reports, inventory + staff analytics). Building ONE
 *  Map per call replaces an O(txns × products) products.find() scan per reload. */
function productCostMap(products: Product[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const p of products) m.set(p.id, Number(p.purchasePrice) || 0);
  return m;
}

/**
 * v2.80.0 audit B8 — blended FIFO cost for returned/restocked units.
 * A cart bill can sell one product on SEVERAL lines at different FIFO lot
 * costs; the old first-row-only lookup costed every credit/restock lot of
 * that product at the first line's snapshot. Allocation walks the bill's sale
 * rows in order; `alreadyReturned` units consume the earliest lots first
 * (mirroring the order earlier returns actually booked), so a second return
 * on the same bill continues the walk instead of re-costing lot #1. Falls
 * back to the product's current purchase price when no sale rows survive.
 */
function allocatedReturnCost(
  rows: OfflineDBSchema['transactions']['value'][] | undefined,
  qty: number,
  alreadyReturned: number,
  fallback: number
): number {
  if (!rows || rows.length === 0 || qty <= 0) return fallback;
  let skip = Math.max(0, Math.floor(alreadyReturned) || 0);
  let costSum = 0;
  let taken = 0;
  for (const r of rows) {
    if (taken >= qty) break;
    const avail = Math.max(0, Math.floor(Number(r.quantity) || 0));
    const cost = Math.max(0, Number(r.product?.purchasePrice) || 0);
    const fresh = Math.max(0, avail - skip);
    skip = Math.max(0, skip - avail);
    if (fresh <= 0) continue;
    const take = Math.min(fresh, qty - taken);
    costSum += take * cost;
    taken += take;
  }
  if (taken <= 0) return fallback;
  if (taken < qty) {
    // The rows cover less than the returned qty (imported/hand-edited
    // history) — top the remainder up at the last lot's cost instead of
    // silently zero-costing it.
    const lastCost = Math.max(0, Number(rows[rows.length - 1]?.product?.purchasePrice) || 0) || fallback;
    costSum += (qty - taken) * lastCost;
  }
  return round2(costSum / qty);
}

/** A "sale" = SELL *or* STOCK_OUT — both consume stock and earn revenue.
 *  Shopkeepers record everyday sales through Stock Out, so every profit
 *  surface must count BOTH types or the Profit tab looks "broken". */
export function isSaleType(type: string): boolean {
  return type === 'SELL' || type === 'STOCK_OUT';
}

/**
 * v2.56.0 PRD §6 — non-sale stock-out reasons (owner-approved Q1: these are
 * bookkeeping, NOT revenue). A STOCK_OUT row carrying one of these reasons
 * feeds stock-movement stats but never revenue/profit — same exclusion the
 * `correction` mirror rows already use. Legacy rows (no reason) and explicit
 * reason 'sale' keep the existing revenue semantics byte-for-byte.
 */
const NON_SALE_STOCK_OUT_REASONS = new Set<string>(['damaged', 'lost', 'internal-use', 'return-to-supplier', 'other']);

export function isNonSaleStockOut(t: Pick<Transaction, 'type' | 'reason'>): boolean {
  return t.type === 'STOCK_OUT' && typeof t.reason === 'string' && NON_SALE_STOCK_OUT_REASONS.has(t.reason);
}

/**
 * v2.47.0 audit — revenue-side sale predicate. A quantity CORRECTION
 * (product-screen quantity edit mirrored as a ₹0 STOCK_OUT/STOCK_IN row)
 * is bookkeeping, not a sale: it must feed stock-movement stats but NEVER
 * revenue/profit/units-sold surfaces (a ₹10,000 purchase-price product
 * corrected 10→9 used to book a ₹10,000 phantom LOSS on the dashboard,
 * Profit tab, reports and the cash book).
 */
export function isRevenueSale(t: Pick<Transaction, 'type' | 'correction' | 'billDeleted' | 'billCancelled' | 'reason'>): boolean {
  // v2.52.0 audit: a transaction whose BILL was deleted (voided) is no longer a
  // sale either — before this guard the voided lines silently turned into
  // "standalone sales" the moment the bill row disappeared: the cash book
  // re-counted their full gross amount as collected cash (a ₹0-paid/due bill
  // booked its ENTIRE total as cash-in) and every dashboard/profit/report
  // surface re-counted them as revenue. Stock stays decremented on purpose —
  // the goods did physically leave (re-add via Stock-In to correct).
  // v2.56.0: a STOCK_OUT with a non-sale reason (damaged/lost/internal-use/
  // return-to-supplier/other) is stock bookkeeping, not revenue (owner Q1).
  // v2.61.0 Phase 8 (owner D7.2): a sale line whose bill was CANCELLED is no
  // longer revenue either — the bill row survives (history never deleted),
  // the goods physically returned via the reversal STOCK_IN rows, so the
  // revenue/profit/cash bookkeeping must reverse too. The stamp (not a row
  // rewrite) keeps the history honest and visible forever.
  return isSaleType(t.type) && !t.correction && !t.billDeleted && !t.billCancelled && !isNonSaleStockOut(t);
}

// ── v2.79.0 — deleted-return profit guard (owner: "Return exchange er item
//    delete korar poreo profit section theke amount bad jayni eta fix koro") ──
// v2.78.0 lets the owner delete a return/exchange ENTRY (record-only: the
// credit/restock/money rows booked at return time stay in the DB forever).
// Those rows still reverse profit in every aggregation, so a deleted return's
// amount never left the Profit tab / dashboard / reports. An ORPHANED credit
// row (reason 'customer-return' whose returnId no longer resolves to a
// returnExchanges record) must therefore stop COUNTING in profit/revenue/cost
// surfaces. The rows themselves are never rewritten or deleted — financial
// history, sync integrity and the cash book's money (real refund out) stay
// byte-identical; only the profit math stops counting the erased entry.

/** Shared zero-set for pure builders called without a live-return set. */
const EMPTY_RETURN_ID_SET: ReadonlySet<string> = new Set<string>();

/** ids of the returnExchanges records that still exist (from rows already loaded). */
export function liveReturnIdSet(rows: ReadonlyArray<{ id?: string } | null | undefined>): Set<string> {
  const ids = new Set<string>();
  for (const r of rows) if (r && typeof r.id === 'string' && r.id) ids.add(r.id);
  return ids;
}

/** ids of the returnExchanges records that still exist (component-side load). */
export async function getLiveReturnIds(userId: string): Promise<Set<string>> {
  const rows = await offlineReturnExchanges.getAll(userId);
  return liveReturnIdSet(rows);
}

/**
 * TRUE = this transaction is a return-credit row whose returnExchanges record
 * was deleted by the owner (v2.78.0 per-entry delete) — its profit/revenue
 * effect must leave every profit surface. Rows WITHOUT a returnId (legacy or
 * hand-imported) stay counted (live by default), and an UNDEFINED set (a
 * caller that did not load the store) changes nothing — pure backward safety.
 * An EMPTY set is meaningful: the owner deleted every return, so every
 * credited row is orphaned.
 */
export function isDeletedReturnCredit(
  t: Pick<Transaction, 'reason' | 'returnId'>,
  liveReturnIds: ReadonlySet<string> | undefined
): boolean {
  if (!liveReturnIds) return false;
  return t.reason === 'customer-return'
    && typeof t.returnId === 'string' && t.returnId !== ''
    && !liveReturnIds.has(t.returnId);
}

// ── v2.61.0 PRD Phase 8 (owner D7.2) — bill lifecycle helpers ──────────────
/** A saved-not-yet-sold invoice: deducts nothing, books nothing, appears in
 *  NO money/stock/due surface. Only the Bills register (status:'all') shows it. */
export function isDraftBill(b: Pick<Bill, 'billStatus'>): boolean {
  return b.billStatus === 'draft';
}
/** A cancelled bill: kept forever (history never deleted) but excluded from
 *  every money surface — its sale lines were stamped billCancelled and the
 *  goods returned via reversal STOCK_IN rows. */
export function isCancelledBill(b: Pick<Bill, 'billStatus'>): boolean {
  return b.billStatus === 'cancelled';
}
/** Bills that count toward money/stock surfaces: legacy rows (no field) AND
 *  explicitly-confirmed new bills. Drafts and cancelled bills never count. */
export function isActiveBill(b: Pick<Bill, 'billStatus'>): boolean {
  return b.billStatus !== 'draft' && b.billStatus !== 'cancelled';
}

/**
 * FIFO cost engine — "purches price ager gulo theke suruhobe, tarpor last
 * purches price asbe".
 *
 * Replays the product's full transaction history in chronological order and
 * maintains a queue of purchase lots (every STOCK_IN row = one lot at its
 * recorded price). Each earlier sale/stock-out consumes the OLDEST lots
 * first. The NEW sale's cost = whatever the oldest remaining lots supply,
 * and when every lot is dry the balance is priced at the product's LAST
 * known purchase price. Returns the blended PER-UNIT cost of this sale —
 * the caller snapshots it into the transaction, so every profit surface
 * (Profit tab, dashboard, reports) uses FIFO automatically.
 */
function computeFifoUnitCost(
  product: OfflineDBSchema['products']['value'],
  history: OfflineDBSchema['transactions']['value'][],
  sellQty: number
): number {
  if (sellQty <= 0) return 0;

  type Lot = { qty: number; price: number };
  const lots: Lot[] = [];

  const chron = history
    .filter(t => t.productId === product.id)
    .sort((a, b) => {
      // v2.55.0 audit — legacy rows can lack date/createdAt (String guards)
      const ad = String(a.date || '');
      const bd = String(b.date || '');
      if (ad !== bd) return ad.localeCompare(bd);
      const ca = (new Date(a.createdAt || 0).getTime() || 0) - (new Date(b.createdAt || 0).getTime() || 0);
      if (ca !== 0) return ca;
      // v2.47.0 audit: same-millisecond rows (one cart call mints several)
      // used to fall back to IDB primary-key order — a random-suffix id —
      // so per-line FIFO attribution could pick the wrong lot boundary.
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    });

  for (const t of chron) {
    const qty = Math.max(0, Math.floor(Number(t.quantity)) || 0);
    if (qty <= 0) continue;
    if (t.type === 'STOCK_IN') {
      // The price typed at stock-in time; fall back to the row total, then
      // to the product's current purchase price.
      const price = t.unitPrice > 0
        ? t.unitPrice
        : (t.totalAmount > 0 ? t.totalAmount / qty : 0) || product.purchasePrice;
      // v2.55.0 audit — a legacy product without purchasePrice used to push
      // an undefined lot price → NaN cost snapshot (dry-lots tail already
      // guards with || 0; the lot-price line was missed).
      lots.push({ qty, price: price || product.purchasePrice || 0 });
    } else if (t.type === 'STOCK_OUT' || t.type === 'SELL') {
      // Replay earlier consumption — oldest lots leave the queue first.
      let need = qty;
      while (need > 0 && lots.length > 0) {
        const lot = lots[0];
        const take = Math.min(lot.qty, need);
        lot.qty -= take;
        need -= take;
        if (lot.qty <= 0) lots.shift();
      }
    }
  }

  // THIS sale: blended cost across the oldest remaining lots…
  let cost = 0;
  let need = sellQty;
  while (need > 0 && lots.length > 0) {
    const lot = lots[0];
    const take = Math.min(lot.qty, need);
    cost += take * lot.price;
    lot.qty -= take;
    need -= take;
    if (lot.qty <= 0) lots.shift();
  }
  // …and when lots run dry, the LAST known purchase price applies.
  if (need > 0) cost += need * (product.purchasePrice || 0);

  return cost / sellQty;
}

// ============ CATEGORIES (Local) ============

/** The 20 shop-ready starter categories, seeded into a FRESH device once.
 *  Without this the Add Product form's category dropdown is empty on a new
 *  install and the owner cannot add a single product. */
const DEFAULT_CATEGORY_SEED: { name: string; image: string }[] = [
  { name: 'Mobile', image: '/categories/mobile.png' },
  { name: 'Display/Combo', image: '/categories/display.png' },
  { name: 'Tempered Glass', image: '/categories/tempered-glass.png' },
  { name: 'Flip Cover', image: '/categories/flip-cover.png' },
  { name: 'Back Cover', image: '/categories/back-cover.png' },
  { name: 'UV Glass', image: '/categories/uv-glass.png' },
  { name: 'Smart Watch', image: '/categories/smart-watch.png' },
  { name: 'Battery', image: '/categories/battery.png' },
  { name: 'Charger', image: '/categories/charger.png' },
  { name: 'Neck Band', image: '/categories/neckband.png' },
  { name: 'Ear Pods', image: '/categories/earpods.png' },
  { name: 'Selfie Stick', image: '/categories/selfie-stick.png' },
  { name: 'Ring Light', image: '/categories/ring-light.png' },
  { name: 'Mobile Stand', image: '/categories/mobile-stand.png' },
  { name: 'Watch Strap', image: '/categories/watch-strap.png' },
  { name: 'Earphone', image: '/categories/earphone.png' },
  { name: 'Memory Card', image: '/categories/memory-card.png' },
  { name: 'Data Cable', image: '/categories/data-cable.png' },
  { name: 'Home Theater', image: '/categories/home-theater.png' },
  { name: 'Refrigerator', image: '/categories/refrigerator.png' },
];

/**
 * v2.73.0 — device-local "the starter seed already ran here" flag.
 *
 * OWNER BUG FIX ("menage category theke jekono category delete korle abar
 * fire asche"): the interrupted-seed completion below could not tell a
 * crashed seed apart from the owner deliberately deleting starter
 * categories — every boot re-added every missing starter NAME, so a deleted
 * category resurrected itself forever. The flag ends that: once this device
 * has seeded once (or once it demonstrably holds categories), the seed never
 * runs again here, and deleted categories stay deleted.
 *
 * localStorage (not IndexedDB): the flag is per-DEVICE UI bootstrap state —
 * the same scope the seed itself has — and must survive clearOfflineData
 * deliberately (resetDataOffline removes it again so a real "Reset All
 * Data" re-seeds a fresh shop).
 */
const CAT_SEED_DONE_KEY = 'ps-cat-seed-done-v1';

function catSeedFlagDone(): boolean {
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem(CAT_SEED_DONE_KEY) === '1';
  } catch {
    return false; // private mode — behave exactly like before
  }
}

function markCatSeedDone(): void {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(CAT_SEED_DONE_KEY, '1');
  } catch {
    /* private mode — seeding stays best-effort; nothing to mark */
  }
}

/**
 * Creates the starter categories ONCE per device (no-op when the owner
 * already has any category — never overwrites their own setup).
 * v2.53.0 — a crash/quota error mid-seed used to leave k/20 categories
 * forever (next boot saw rows and refused to finish). A crash is detected
 * precisely: rows whose names are ALL default seed names are our own
 * partial seed → complete the missing ones. Any other name (cloud-synced
 * shop data or the owner's own category) keeps the strict skip — a device
 * joining a synced shop must never get starter pollution.
 * v2.73.0 owner-bug retirement of the completion pass: "ALL seed names"
 * is ALSO exactly what a device looks like after the owner deletes some
 * starter categories — completing the "missing" names resurrected every
 * deletion on every boot. Existing categories now ALWAYS mark the seed
 * done (starter pollution risk is limited to a crash on a brand-new
 * device, where the + Add Category button still adds anything manually);
 * deleted categories can never resurrect again.
 */
export async function seedDefaultCategoriesOffline(userId: string): Promise<void> {
  if (!userId) return;
  if (catSeedFlagDone()) return; // v2.73.0 — this device already seeded once
  try {
    const existing = await offlineCategories.getAll(userId);
    if (existing.length === 0) {
      await putDefaultCategories(userId);
      markCatSeedDone();
      return;
    }
    // existing rows present — the device has its own category set now
    // (owner data, cloud-synced data, or an older seed). Never add
    // anything, never revisit: deleted categories stay deleted.
    markCatSeedDone();
  } catch {
    // Seeding is best-effort; the + Add Category button still works.
    // Flag deliberately NOT set — a transient IndexedDB hiccup retries.
  }
}

async function putOneCategory(userId: string, seed: { name: string; image: string }, now: string): Promise<void> {
  await offlineCategories.put({
    id: generateRecordId(),
    name: seed.name,
    image: seed.image,
    userId,
    createdAt: now,
    updatedAt: now,
    _count: { products: 0 },
    _synced: Date.now(),
    _dirty: Date.now(),
  } as OfflineDBSchema['categories']['value']);
}

async function putDefaultCategories(userId: string): Promise<void> {
  const now = new Date().toISOString();
  for (const seed of DEFAULT_CATEGORY_SEED) {
    await putOneCategory(userId, seed, now);
  }
}

export async function getCategoriesOffline(userId: string): Promise<Category[]> {
  const localCats = await offlineCategories.getAll(userId);
  return localCats.map(c => stripSync<Category>(c));
}

export async function createCategoryOffline(name: string, image: string, userId: string): Promise<{ category: Category; created: boolean }> {
  const trimmed = name.trim();
  if (!trimmed) throw new Error('Category name is required');

  const db = await getOfflineDB();
  // v2.53.0 audit fix — the duplicate re-check and the insert now share ONE
  // readwrite tx. Before, create/ensure were check-then-put across awaits:
  // two concurrent creators (double-tap, product save racing the type-to-
  // create field) both saw "no match" and minted two same-name rows (there
  // is no unique index on categories.name to stop them). Concurrent callers
  // now converge on the single pre-existing row — same guarantee the sync
  // layer's adoptCategory provides across devices.
  const tx = db.transaction('categories', 'readwrite');
  const store = tx.objectStore('categories');
  const existing = await store.getAll();
  const dup = existing.find(
    (c) => c.userId === userId && String(c.name ?? '').trim().toLowerCase() === trimmed.toLowerCase()
  );
  if (dup) {
    await tx.done; // empty commit — nothing was written
    return { category: stripSync<Category>(dup), created: false };
  }

  const now = new Date().toISOString();
  const category = {
    id: generateRecordId(),
    name: trimmed,
    image: image || '',
    userId,
    createdAt: now,
    updatedAt: now,
    _count: { products: 0 },
  };

  void store.put({
    ...category,
    _synced: Date.now(),
    _dirty: Date.now(),
  } as OfflineDBSchema['categories']['value']);
  await tx.done;

  notifyLocalDataChanged(userId);
  return { category, created: true };
}

/**
 * Find-or-create a category by (trimmed, case-insensitive) name — powers the
 * product form's type-to-create field: a category typed onto a product is
 * guaranteed to exist before the product row lands, on this device AND on
 * every other device via cloud sync (app + web). New categories get the 📦
 * default tile and can be restyled later from Add Category presets.
 * Idempotent: the fast pre-check below is only an optimization —
 * createCategoryOffline re-checks duplicates INSIDE its write tx, so even
 * concurrent callers converge on the same row (v2.53.0).
 */
export async function ensureCategoryOffline(
  rawName: string,
  userId: string
): Promise<{ category: Category; created: boolean }> {
  const name = rawName.trim();
  if (!name) throw new Error('Category name is required');
  const existing = await offlineCategories.getAll(userId);
  const match = existing.find((c) => String(c.name ?? '').trim().toLowerCase() === name.toLowerCase());
  if (match) return { category: stripSync<Category>(match), created: false };
  return createCategoryOffline(name, '📦', userId);
}

/**
 * v2.48.0 — Rename / re-icon a category (Manage Categories in the admin
 * panel). Products reference the category by ID, so a rename is safe for
 * every live surface; bills keep their own historical categoryName snapshot
 * (deliberately untouched). Duplicate names stay impossible (same rule as
 * create). Pushes through the normal D1 dirty-row path.
 */
export async function updateCategoryOffline(
  id: string,
  updates: { name?: string; image?: string },
  userId: string
): Promise<{ category: Category }> {
  const db = await getOfflineDB();

  // Duplicate-name guard BEFORE the write tx opens (same phase-1 pattern as
  // updateProductOffline — an IndexedDB tx must never idle on a query).
  if (updates.name !== undefined) {
    const nextName = String(updates.name).trim();
    if (!nextName) throw new Error('Category name is required');
    const all = await offlineCategories.getAll(userId);
    const clash = all.find(
      (c) => c.id !== id && String(c.name ?? '').trim().toLowerCase() === nextName.toLowerCase()
    );
    if (clash) throw new Error('A category with this name already exists');
  }

  const tx = db.transaction('categories', 'readwrite');
  const row = await tx.objectStore('categories').get(id);
  if (!row || (userId && row.userId !== userId)) throw new Error('Category not found');

  const updated = {
    ...row,
    ...(updates.name !== undefined ? { name: String(updates.name).trim() } : {}),
    ...(updates.image !== undefined ? { image: String(updates.image) } : {}),
    updatedAt: new Date().toISOString(),
    _synced: Date.now(),
    _dirty: Date.now(),
  } as OfflineDBSchema['categories']['value'];
  void tx.objectStore('categories').put(updated);
  await tx.done;

  notifyLocalDataChanged(userId);
  return { category: stripSync<Category>(updated) };
}

/**
 * v2.48.0 — Delete a category (Manage Categories). Guarded: a category that
 * still holds products cannot be deleted — the toast tells the exact count
 * so the owner can move/delete them first. Empty categories go through the
 * normal tombstone pipeline, so the removal syncs to every device (the
 * v2.13.1 "categories are immortal" sync policy is retired alongside this
 * — see d1-sync.ts).
 */
export async function deleteCategoryOffline(id: string, userId: string): Promise<{ message: string }> {
  const products = await offlineProducts.getByCategory(userId, id);
  if (products.length > 0) {
    throw new Error(`${products.length} product(s) still use this category`);
  }

  const db = await getOfflineDB();
  // v2.55.0 audit — the product-count guard ran OUTSIDE the delete tx: a
  // product saved into the category between the check and the commit left
  // orphan products behind. Re-count inside the same readwrite tx.
  const tx = db.transaction(['categories', 'products'], 'readwrite');
  const row = await tx.objectStore('categories').get(id);
  if (!row || (userId && row.userId !== userId)) {
    tx.abort();
    try { await tx.done; } catch { /* aborted as intended */ }
    throw new Error('Category not found');
  }
  const inTxProducts = await tx.objectStore('products').index('by-categoryId').getAll(id);
  if (inTxProducts.length > 0) {
    tx.abort();
    try { await tx.done; } catch { /* aborted as intended */ }
    throw new Error(`${inTxProducts.length} product(s) still use this category`);
  }
  void tx.objectStore('categories').delete(id);
  await tx.done;

  await recordPendingDelete('categories', id, userId);
  notifyLocalDataChanged(userId);
  return { message: 'Category deleted successfully' };
}

// ============ PRODUCTS (Local) ============

/**
 * ⚡ Single product by id — direct IndexedDB key get (O(1)).
 * Used where only ONE product is needed (edit prefill); the old path loaded
 * the user's entire product list just to find one row.
 */
export async function getProductByIdOffline(id: string): Promise<Product | null> {
  const row = await offlineProducts.getById(id);
  return row ? stripSync<Product>(row) : null;
}

export async function getProductsOffline(userId: string, options?: { categoryId?: string; search?: string }): Promise<Product[]> {
  let localProducts: OfflineDBSchema['products']['value'][];

  if (options?.categoryId) {
    localProducts = await offlineProducts.getByCategory(userId, options.categoryId);
  } else if (options?.search) {
    localProducts = await offlineProducts.search(userId, options.search);
  } else {
    localProducts = await offlineProducts.getAll(userId);
  }

  return localProducts.map(p => stripSync<Product>(p));
}

/**
 * Thrown when a product with the same (trimmed, case-insensitive) name
 * already exists in the same category. UI layers map `code` to a localized
 * message; the raw message is a readable English fallback.
 */
class DuplicateProductError extends Error {
  code = 'DUPLICATE_PRODUCT';
  constructor(name: string) {
    super(`A product named "${name}" already exists in this category`);
    this.name = 'DuplicateProductError';
  }
}

/**
 * Duplicate guard — one name per category (trimmed + case-insensitive).
 * `excludeId` lets edits keep their own row. Returns the conflicting row.
 */
async function findDuplicateProduct(
  userId: string,
  categoryId: string,
  name: string,
  excludeId?: string
): Promise<OfflineDBSchema['products']['value'] | null> {
  const needle = name.trim().toLowerCase();
  if (!needle) return null;
  const rows = await offlineProducts.getByCategory(userId, categoryId);
  return rows.find((r) => r.id !== excludeId && String(r.name ?? '').trim().toLowerCase() === needle) || null;
}

async function assertNoDuplicateProduct(
  userId: string,
  categoryId: string,
  name: string,
  excludeId?: string
): Promise<void> {
  const dup = await findDuplicateProduct(userId, categoryId, name, excludeId);
  if (dup) throw new DuplicateProductError(dup.name);
}

/**
 * Per-unit serial list cleaner — trims, drops empties and de-duplicates
 * (case-insensitive: an IMEI typed twice with different casing is still one
 * phone). Order is preserved — array position = stock entry order.
 */
export function normalizeSerialList(input: unknown): string[] {
  if (!Array.isArray(input)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of input) {
    const s = String(raw ?? '').trim();
    if (!s) continue;
    const key = s.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(s);
  }
  return out;
}

export async function createProductOffline(productData: {
  name: string;
  categoryId: string;
  quantity?: number;
  boxNumber?: string;
  serialNumber?: string;
  serialNumbers?: string[];
  purchasePrice?: number;
  sellingPrice?: number;
  lowStockThreshold?: number;
  /** v2.56.0 PRD — additive optional catalog fields (scanner/inventory). */
  sku?: string;
  barcode?: string;
  brand?: string;
  modelNumber?: string;
  unit?: string;
  imageUrl?: string;
  internalCode?: string;
  userId: string;
}): Promise<{ product: Product }> {
  if (!productData.name.trim()) throw new Error('Product name is required');

  // Duplicate guard — the same name must never appear twice inside ONE
  // category. Enforced at the service level so every entry point (app,
  // admin panel, future importers) is protected, not just one UI form.
  await assertNoDuplicateProduct(productData.userId, productData.categoryId, productData.name);

  const quantity = Math.max(0, Math.floor(Number(productData.quantity ?? 0)) || 0);
  const purchasePrice = Math.max(0, Number(productData.purchasePrice ?? 0)) || 0;
  const sellingPrice = Math.max(0, Number(productData.sellingPrice ?? 0)) || 0;
  const lowStockThreshold = Math.max(0, Math.floor(Number(productData.lowStockThreshold ?? 5)) || 0);

  const now = new Date().toISOString();
  // Per-unit serials (mobile products): one S/N per physical unit. The legacy
  // single `serialNumber` stays in sync as the FIRST serial so v2.11.5 builds
  // and old search paths keep reading something meaningful.
  const serialNumbers = normalizeSerialList(productData.serialNumbers);
  const trimField = (v: string | undefined): string | undefined => {
    const s = String(v ?? '').trim().slice(0, 200);
    return s ? s : undefined;
  };
  const product = {
    id: generateRecordId(),
    name: productData.name.trim(),
    categoryId: productData.categoryId,
    quantity,
    boxNumber: productData.boxNumber ?? '',
    serialNumber: serialNumbers[0] ?? (productData.serialNumber ?? '').trim(),
    serialNumbers,
    purchasePrice,
    sellingPrice,
    lowStockThreshold,
    // v2.56.0 PRD — optional catalog fields; omitted when empty so legacy
    // readers see exactly the shape they always saw.
    ...(trimField(productData.sku) ? { sku: trimField(productData.sku) } : {}),
    ...(trimField(productData.barcode) ? { barcode: trimField(productData.barcode) } : {}),
    ...(trimField(productData.brand) ? { brand: trimField(productData.brand) } : {}),
    ...(trimField(productData.modelNumber) ? { modelNumber: trimField(productData.modelNumber) } : {}),
    ...(trimField(productData.unit) ? { unit: trimField(productData.unit) } : { unit: 'pcs' }),
    ...(trimField(productData.imageUrl) ? { imageUrl: trimField(productData.imageUrl) } : {}),
    ...(trimField(productData.internalCode) ? { internalCode: trimField(productData.internalCode) } : {}),
    status: 'active' as const,
    userId: productData.userId,
    createdAt: now,
    updatedAt: now,
  };

  // Opening stock becomes FIFO lot #1: an initial STOCK_IN row at the
  // creation-time purchase price. Without it the FIFO engine would have no
  // lot for the quantity entered on the Add Product form (it would fall
  // straight through to "last purchase price" for the very first sales).
  // Product + opening lot are written in ONE atomic IndexedDB transaction —
  // a crash can never leave a product whose quantity has no ledger lot.
  const productRow = {
    ...product,
    _synced: Date.now(),
    _dirty: Date.now(),
  } as OfflineDBSchema['products']['value'];

  let openingTxn: OfflineDBSchema['transactions']['value'] | null = null;
  if (quantity > 0) {
    openingTxn = {
      id: generateRecordId(),
      productId: product.id,
      type: 'STOCK_IN',
      quantity,
      unitPrice: purchasePrice,
      totalAmount: purchasePrice * quantity,
      date: localDateStr(new Date(now)),
      userId: productData.userId,
      createdAt: now,
      product: {
        id: product.id,
        name: product.name,
        purchasePrice,
        sellingPrice,
      },
      _synced: Date.now(),
      _dirty: Date.now(),
    };
  }

  const db = await getOfflineDB();
  const tx = db.transaction(['products', 'transactions'], 'readwrite');
  // v2.55.0 audit — the phase-1 duplicate guard ran OUTSIDE this write tx:
  // two concurrent creates (double-tap Save, product save racing the
  // type-to-create field) both saw "no duplicate" and minted two same-name
  // products. The category path got this in-tx re-check in v2.53.0 — the
  // product path now has the same guarantee. Re-check inside the tx.
  {
    const catRows = await tx.objectStore('products').index('by-categoryId').getAll(productData.categoryId);
    const dup = catRows.find(
      (r) => r.id !== product.id && String(r.name ?? '').trim().toLowerCase() === product.name.trim().toLowerCase()
    );
    if (dup) {
      tx.abort();
      try { await tx.done; } catch { /* aborted as intended */ }
      throw new DuplicateProductError(dup.name);
    }
  }
  tx.objectStore('products').put(productRow);
  if (openingTxn) tx.objectStore('transactions').put(openingTxn);
  await tx.done;

  // v2.68.0 Phase 6 — serials on a NEW product auto-register in the IMEI
  // registry (post-commit, non-fatal — the sync service heals any miss).
  {
    const newSerials = normalizeSerialList(productRow.serialNumbers);
    if (newSerials.length) {
      void registerSerialItemsSafe(productData.userId, product.id, String(product.name || ''), newSerials, 'stock-in');
    }
  }

  notifyLocalDataChanged(productData.userId);
  return { product };
}

/** Only these keys may be changed by an update — never trust raw spreads. */
function applyProductUpdates(
  product: OfflineDBSchema['products']['value'],
  updates: Partial<Product>
): OfflineDBSchema['products']['value'] {
  const next = { ...product };
  if (updates.name !== undefined) {
    const name = String(updates.name).trim();
    if (name) next.name = name;
  }
  if (updates.categoryId !== undefined) next.categoryId = updates.categoryId;
  if (updates.boxNumber !== undefined) next.boxNumber = updates.boxNumber;
  if (updates.serialNumber !== undefined) next.serialNumber = String(updates.serialNumber).trim();
  if (updates.serialNumbers !== undefined) {
    next.serialNumbers = normalizeSerialList(updates.serialNumbers);
    // legacy mirror: first serial keeps older builds/search functional
    next.serialNumber = next.serialNumbers[0] ?? '';
  }
  if (updates.quantity !== undefined) {
    const nextQty = Math.max(0, Math.floor(Number(updates.quantity)) || 0);
    const delta = nextQty - (product.quantity || 0);
    next.quantity = nextQty;
    // v2.53.0 audit fix — a quantity DECREASE on a serial-tracked product must
    // also remove the corresponding serials. The mobile Edit Product screen
    // sends quantity WITHOUT serialNumbers (only the admin panel sends both),
    // so the IMEIs stayed "in stock" while quantity dropped — the serial
    // picker then offered units that had already left, receipts could print a
    // wrong IMEI, and quantity/serialNumbers permanently disagreed (phantom
    // stock). Prune the OLDEST serials first — the exact units the sell paths
    // auto-consume (FIFO order). An explicit serialNumbers update always wins.
    if (delta < 0 && updates.serialNumbers === undefined) {
      const list = normalizeSerialList(product.serialNumbers);
      if (list.length > 0) {
        const removed = Math.min(-delta, list.length);
        next.serialNumbers = list.slice(removed);
        next.serialNumber = next.serialNumbers[0] ?? '';
      }
    }
  }
  if (updates.purchasePrice !== undefined) {
    next.purchasePrice = Math.max(0, Number(updates.purchasePrice)) || 0;
  }
  if (updates.sellingPrice !== undefined) {
    next.sellingPrice = Math.max(0, Number(updates.sellingPrice)) || 0;
  }
  if (updates.lowStockThreshold !== undefined) {
    next.lowStockThreshold = Math.max(0, Math.floor(Number(updates.lowStockThreshold)) || 0);
  }
  // v2.56.0 PRD — additive optional catalog fields (scanner/inventory).
  // Trimmed, capped at 200 chars, empty string CLEARS the field (so the UI
  // can un-set a wrong barcode); fields the caller never sent stay untouched.
  if (updates.sku !== undefined) next.sku = String(updates.sku).trim().slice(0, 200) || undefined;
  if (updates.barcode !== undefined) next.barcode = String(updates.barcode).trim().slice(0, 200) || undefined;
  if (updates.brand !== undefined) next.brand = String(updates.brand).trim().slice(0, 200) || undefined;
  if (updates.modelNumber !== undefined) next.modelNumber = String(updates.modelNumber).trim().slice(0, 200) || undefined;
  if (updates.unit !== undefined) next.unit = String(updates.unit).trim().slice(0, 40) || 'pcs';
  if (updates.imageUrl !== undefined) next.imageUrl = String(updates.imageUrl).trim().slice(0, 2000) || undefined;
  if (updates.internalCode !== undefined) next.internalCode = String(updates.internalCode).trim().slice(0, 200) || undefined;
  if (updates.status !== undefined) next.status = updates.status === 'archived' ? 'archived' : 'active';
  return next;
}

export async function updateProductOffline(id: string, updates: Partial<Product> & { userId: string }): Promise<{ product: Product }> {
  const db = await getOfflineDB();

  // Phase 1 — duplicate guard BEFORE the readwrite transaction opens: an
  // IndexedDB tx auto-commits the moment it idles, so it must never sit
  // waiting on another store query. (Read current row first to know the
  // effective next name/category.)
  {
    const current = await db.transaction('products').objectStore('products').get(id);
    if (!current || current.userId !== updates.userId) throw new Error('Product not found');
    const nextName = updates.name !== undefined ? String(updates.name).trim() || current.name : current.name;
    const nextCategoryId = updates.categoryId !== undefined ? updates.categoryId : current.categoryId;
    const changing = nextName.trim().toLowerCase() !== String(current.name).trim().toLowerCase() || nextCategoryId !== current.categoryId;
    if (changing) {
      await assertNoDuplicateProduct(updates.userId, nextCategoryId, nextName, id);
    }
  }

  const tx = db.transaction(['products', 'transactions'], 'readwrite');
  const product = await tx.objectStore('products').get(id);
  if (!product || product.userId !== updates.userId) throw new Error('Product not found');

  const prevQuantity = product.quantity || 0;
  const updatedProduct = {
    ...applyProductUpdates(product, updates),
    updatedAt: new Date().toISOString(),
  };

  // v2.55.0 audit — the phase-1 duplicate guard was advisory only (it ran
  // before this tx): two concurrent edits renaming to the same name both
  // passed it. Re-check inside the write tx with the row re-read here.
  if (
    String(updatedProduct.name).trim().toLowerCase() !== String(product.name).trim().toLowerCase() ||
    updatedProduct.categoryId !== product.categoryId
  ) {
    const catRows = await tx.objectStore('products').index('by-categoryId').getAll(updatedProduct.categoryId);
    const dup = catRows.find(
      (r) => r.id !== id && String(r.name ?? '').trim().toLowerCase() === String(updatedProduct.name).trim().toLowerCase()
    );
    if (dup) {
      tx.abort();
      try { await tx.done; } catch { /* aborted as intended */ }
      throw new DuplicateProductError(dup.name);
    }
  }

  // A quantity edit is a stock correction: mirror it in the FIFO ledger so
  // the lot replay stays truthful (a direct quantity write used to leave lots
  // that no longer matched reality — later sales costed from stale lots).
  //   increase -> STOCK_IN lot at the effective purchase price
  //   decrease -> STOCK_OUT consumption of the oldest lots (revenue ₹0 —
  //               a correction is not a sale, but the lots must leave).
  const delta = (updatedProduct.quantity || 0) - prevQuantity;
  const now = new Date().toISOString();
  const effectivePurchasePrice = updatedProduct.purchasePrice || 0;
  let adjustment: OfflineDBSchema['transactions']['value'] | null = null;
  if (delta !== 0) {
    adjustment = {
      id: generateRecordId(),
      productId: id,
      type: delta > 0 ? 'STOCK_IN' : 'STOCK_OUT',
      quantity: Math.abs(delta),
      unitPrice: delta > 0 ? effectivePurchasePrice : 0,
      totalAmount: delta > 0 ? effectivePurchasePrice * delta : 0,
      date: localDateStr(new Date(now)),
      userId: updates.userId,
      createdAt: now,
      // v2.47.0 audit: flag the mirror row so every revenue/profit surface
      // (isRevenueSale) skips it — an un-flagged row booked the correction's
      // ₹0 revenue as a phantom loss of qty × purchase price.
      correction: true,
      product: {
        id,
        name: updatedProduct.name,
        purchasePrice: effectivePurchasePrice,
        sellingPrice: updatedProduct.sellingPrice || 0,
      },
      _synced: Date.now(),
      _dirty: Date.now(),
    };
  }

  tx.objectStore('products').put({
    ...updatedProduct,
    _synced: Date.now(),
    _dirty: Date.now(),
  } as OfflineDBSchema['products']['value']);
  if (adjustment) tx.objectStore('transactions').put(adjustment);
  await tx.done;

  // v2.68.0 Phase 6 — serials ADDED through the product form auto-register in
  // the IMEI registry (post-commit, non-fatal — the sync service heals any
  // miss). Only genuinely NEW identities register; existing rows are never
  // duplicated or reclassified. Removed serials are NOT touched here (they
  // left through a real movement path).
  {
    const prevSerials = normalizeSerialList(product.serialNumbers);
    const nextSerials = normalizeSerialList(updatedProduct.serialNumbers);
    const prevSet = new Set(prevSerials.map((s) => s.toLowerCase()));
    const added = nextSerials.filter((s) => !prevSet.has(s.toLowerCase()));
    if (added.length) {
      void registerSerialItemsSafe(updates.userId, id, String(updatedProduct.name || ''), added, 'stock-in');
    }
  }

  const { _synced, _dirty, ...prodData } = updatedProduct;
  notifyLocalDataChanged(updates.userId);
  return { product: prodData as Product };
}

// v2.81.0 Label Center — bump the "labels already generated" counter after
// real stickers came out (A4 sheet print, PDF export, label-job print).
// ONE readwrite tx for the whole batch; every row is re-read INSIDE the tx
// so a concurrent edit can never be clobbered; only `labelsGenerated`,
// `updatedAt` and the sync flags are written — stock, prices, serials and
// every other field pass through untouched (owner rule: no data loss).
// Rows missing / owned by another account are skipped silently: the labels
// themselves already printed, and history keeps its own snapshots.
export async function bumpLabelGeneratedOffline(
  userId: string,
  items: { productId: string; add: number }[],
): Promise<{ bumped: number }> {
  const clean = items
    .map((it) => ({ productId: it.productId, add: Math.max(0, Math.floor(Number(it.add)) || 0) }))
    .filter((it) => it.add > 0);
  if (clean.length === 0) return { bumped: 0 };
  const db = await getOfflineDB();
  const now = Date.now();
  const tx = db.transaction('products', 'readwrite');
  const store = tx.objectStore('products');
  let bumped = 0;
  for (const it of clean) {
    const p = await store.get(it.productId);
    if (!p || p.userId !== userId) continue;
    store.put({
      ...p,
      labelsGenerated: Math.max(0, (Number(p.labelsGenerated) || 0) + it.add),
      updatedAt: new Date().toISOString(),
      _synced: now,
      _dirty: now,
    } as OfflineDBSchema['products']['value']);
    bumped += 1;
  }
  await tx.done;
  if (bumped > 0) notifyLocalDataChanged(userId);
  return { bumped };
}

export async function deleteProductOffline(id: string, userId: string): Promise<{ message: string }> {
  // Ownership check — a product must never be deleted by a different account
  // on a shared device. The delete itself runs in a single atomic
  // IndexedDB transaction.
  const db = await getOfflineDB();
  const tx = db.transaction('products', 'readwrite');
  const product = await tx.objectStore('products').get(id);
  if (!product || (userId && product.userId !== userId)) throw new Error('Not found');

  // Historical transactions are deliberately KEPT: every row carries a
  // purchase-price snapshot, so past profit/reports must still count sales
  // of a product that was later deleted ("deleted products still count").
  // History renders those rows via the snapshot (txn.product?.name).
  void tx.objectStore('products').delete(id);
  await tx.done;

  await recordPendingDelete('products', id, userId);
  notifyLocalDataChanged(userId);
  return { message: 'Product deleted successfully' };
}

// ============ TRANSACTIONS (Local, ATOMIC stock updates) ============

/**
 * Creates a transaction AND applies the stock change in ONE atomic IndexedDB
 * transaction. Two rapid sells can never both pass the same stock check.
 *
 * NOTE: idb v8's db.transaction() has NO callback parameter — the correct
 * atomic pattern is: open tx → await requests → `await tx.done`.
 */
export async function createTransactionOffline(transactionData: {
  type: 'STOCK_IN' | 'STOCK_OUT' | 'SELL';
  productId: string;
  quantity: number;
  unitPrice?: number;
  totalAmount?: number;
  date?: string;
  /** For serialized (mobile) stock going OUT: exactly these per-unit serials
   *  leave the inventory — each is removed from the product's serial list.
   *  Validated against the product INSIDE the atomic transaction. */
  soldSerials?: string[];
  /** v2.56.0 PRD — WHY the stock moved (Stock Out reasons). A non-sale
   *  reason (damaged/lost/internal-use/return-to-supplier/other) marks the
   *  row as bookkeeping: excluded from revenue/profit (isRevenueSale).
   *  Omitted/'sale' keeps the existing revenue semantics. */
  reason?: StockOutReason | string;
  /** Supplier invoice / voucher reference (PRD §5/§6). */
  referenceNo?: string;
  /** v2.58.0 PRD Phase 5 — supplier name (Stock In, PRD §4). Stored only
   *  when the caller sent it → legacy-shaped rows stay byte-identical. */
  supplier?: string;
  note?: string;
  /** Display name of the acting user (staff RBAC, PRD §14). */
  createdBy?: string;
  userId: string;
}): Promise<{ transaction: Transaction }> {
  const quantity = Math.floor(Number(transactionData.quantity));
  if (!Number.isFinite(quantity) || quantity <= 0) throw new Error('Quantity must be a positive whole number');

  const unitPrice = Number(transactionData.unitPrice ?? 0);
  const totalAmount = Number(transactionData.totalAmount ?? 0);
  if (!Number.isFinite(unitPrice) || unitPrice < 0) throw new Error('Price cannot be negative');
  if (!Number.isFinite(totalAmount) || totalAmount < 0) throw new Error('Total amount cannot be negative');

  const db = await getOfflineDB();
  const now = new Date().toISOString();
  const id = generateRecordId();

  // v2.68.0 Phase 6 — the serial/IMEI registry rides in the same atomic tx
  // so a sold unit's registry row can never drift from the stock list.
  // ADDITIVE: only registry rows are written here — no existing store/row
  // semantics change.
  const tx = db.transaction(['products', 'transactions', 'serialItems'], 'readwrite');
  const productsStore = tx.objectStore('products');
  const transactionsStore = tx.objectStore('transactions');
  const serialItemsStore = tx.objectStore('serialItems');

  // Validate BEFORE writing anything — a readwrite tx with no writes commits empty.
  const product = await productsStore.get(transactionData.productId);
  if (!product) {
    throw new Error('Product not found');
  }
  // Ownership check — a second account on a shared device must never be able
  // to move stock on (or write transactions against) someone else's product.
  // Generic message, same as the not-found case (no enumeration).
  if (product.userId !== transactionData.userId) {
    throw new Error('Product not found');
  }

  const isOut = transactionData.type === 'STOCK_OUT' || transactionData.type === 'SELL';
  if (isOut && product.quantity < quantity) {
    throw new Error(`Insufficient stock — only ${product.quantity} left`);
  }

  // ---- per-unit serial bookkeeping (mobile products) ----
  // Every requested serial must physically exist in the product's stock list —
  // a sell can never remove a serial that isn't there (data integrity).
  let soldSerials: string[] = [];
  if (isOut && transactionData.soldSerials?.length) {
    const inStock = normalizeSerialList(product.serialNumbers);
    const requested = normalizeSerialList(transactionData.soldSerials);
    const stockSet = new Set(inStock.map((s) => s.toLowerCase()));
    for (const s of requested) {
      if (!stockSet.has(s.toLowerCase())) {
        throw new Error(`Serial "${s}" is not in stock for this product`);
      }
    }
    if (requested.length > quantity) {
      throw new Error('More serials selected than units sold');
    }
    soldSerials = requested;
  }
  // v2.52.0 audit — SERIAL PARITY: a serialized (IMEI-tracked) product sold
  // through this single-sale path used to be allowed with NO serials at all
  // (the cart path at createCartBillOffline already demanded exactly
  // min(qty, inStock)). Quantity decremented while the IMEIs stayed "in
  // stock", so a phone could be sold twice via the serial-select flows.
  // Mirror the cart rule: serialized OUT sale ⇒ must consume exactly
  // min(qty, in-stock serials) units' serials.
  // v2.53.0 — the app's Instant Sell / Stock Out forms have NO serial picker
  // (that UI exists only in the admin panel), so this guard hard-failed every
  // serialized product sold from the app. When the caller passes no serials
  // at all, auto-consume the OLDEST units' serials (same order the FIFO cost
  // basis uses) instead of throwing — quantity and serials stay in perfect
  // parity and a phone can still never be sold twice. Callers that DO pass a
  // partial/wrong selection are still rejected.
  if (isOut) {
    const inStockSerials = normalizeSerialList(product.serialNumbers);
    const serialsNeeded = Math.min(quantity, inStockSerials.length);
    if (inStockSerials.length > 0 && soldSerials.length !== serialsNeeded) {
      if (soldSerials.length === 0) {
        soldSerials = inStockSerials.slice(0, serialsNeeded);
      } else {
        throw new Error(`Select serial numbers for ${product.name}`);
      }
    }
  }

  // ---- FIFO cost basis (oldest purchase lots first, then last price) ----
  // Read the product's transaction history INSIDE the same atomic tx so the
  // replay can never race a concurrent sell. Only prior rows exist here —
  // the new row is put() below.
  let fifoUnitCost = product.purchasePrice || 0;
  if (isOut) {
    const history = await transactionsStore
      .index('by-userId')
      .getAll(transactionData.userId);
    fifoUnitCost = computeFifoUnitCost(product, history, quantity);
  }

  const quantityChange = transactionData.type === 'STOCK_IN' ? quantity : -quantity;

  // Stocking in at a new price moves the product's "last purchase price"
  // forward — once older lots are consumed, sales cost THIS price.
  const lastPurchasePrice = transactionData.type === 'STOCK_IN' && unitPrice > 0
    ? unitPrice
    : product.purchasePrice;

  const row: OfflineDBSchema['transactions']['value'] = {
    id,
    productId: transactionData.productId,
    type: transactionData.type,
    quantity,
    unitPrice,
    totalAmount,
    date: transactionData.date || localDateStr(),
    userId: transactionData.userId,
    createdAt: now,
    // v2.56.0 PRD §10 — audit trail: stock level before/after this movement.
    previousStock: product.quantity || 0,
    newStock: product.quantity + quantityChange,
    // v2.56.0 — reason / reference / note / createdBy: stored only when the
    // caller sent them, so legacy-shaped rows stay byte-identical.
    ...(transactionData.reason ? { reason: String(transactionData.reason).trim().slice(0, 60) } : {}),
    ...(transactionData.referenceNo ? { referenceNo: String(transactionData.referenceNo).trim().slice(0, 100) } : {}),
    ...(transactionData.supplier ? { supplier: String(transactionData.supplier).trim().slice(0, 100) } : {}),
    ...(transactionData.note ? { note: String(transactionData.note).trim().slice(0, 500) } : {}),
    ...(transactionData.createdBy ? { createdBy: String(transactionData.createdBy).trim().slice(0, 100) } : {}),
    // Snapshot the prices at transaction time — historical profit must
    // never change when the user later edits the product's prices.
    // For sales the snapshot IS the FIFO per-unit cost, so every profit
    // surface (Profit tab / dashboard / reports) computes FIFO profit
    // without any extra plumbing.
    product: {
      id: product.id,
      name: product.name,
      purchasePrice: isOut ? fifoUnitCost : lastPurchasePrice,
      sellingPrice: product.sellingPrice,
    },
    _synced: Date.now(),
    _dirty: Date.now(),
  };

  await transactionsStore.put(row);
  // a sold unit's serial leaves the stock list — that phone is gone.
  // Legacy single-serial mirror stays = first remaining serial (or '').
  const remainingSerials = soldSerials.length
    ? normalizeSerialList(product.serialNumbers).filter(
        (s) => !soldSerials.some((x) => x.toLowerCase() === s.toLowerCase())
      )
    : normalizeSerialList(product.serialNumbers);
  await productsStore.put({
    ...product,
    quantity: product.quantity + quantityChange,
    purchasePrice: lastPurchasePrice,
    ...(soldSerials.length ? { serialNumbers: remainingSerials, serialNumber: remainingSerials[0] ?? '' } : {}),
    updatedAt: now,
    // v2.45.1 audit fix: a sale mutates stock/serials — the row MUST be
    // stamped dirty or a concurrent pull (other device's push landing before
    // ours) overwrites it via the dirty-guard and the sold stock reverts.
    _synced: Date.now(),
    _dirty: Date.now(),
  });

  // Commit — rejects (and rolls back both stores) if anything failed.
  // v2.68.0 Phase 6 — a SOLD unit leaves the registry as 'sold' too (only
  // SELL rows: manual non-sale stock-outs leave the registry untouched, the
  // drift flag in listSerialItemsOffline surfaces those honestly).
  if (transactionData.type === 'SELL' && soldSerials.length) {
    await markSerialItemsSoldInTx(serialItemsStore, transactionData.userId, soldSerials, null);
  }
  await tx.done;

  notifyLocalDataChanged(transactionData.userId);
  return { transaction: stripSync<Transaction>(row) };
}

export async function getTransactionsOffline(userId: string, options?: { type?: string; productId?: string; from?: string; to?: string }): Promise<Transaction[]> {
  const localTxns = await offlineTransactions.getAll(userId);
  const txns = localTxnsToTransactions(localTxns);
  // v2.47.0 audit fix: filter AFTER normalization — legacy rows store a full
  // ISO timestamp in `date`; filtering on the raw value before
  // localTxnsToTransactions sliced it made dated queries silently drop
  // them (report ranges / category detail lost those rows entirely).
  let out = txns;
  if (options?.type) out = out.filter(t => t.type === options.type);
  if (options?.productId) out = out.filter(t => t.productId === options.productId);
  if (options?.from) out = out.filter(t => t.date >= options.from!);
  if (options?.to) out = out.filter(t => t.date <= options.to!);
  return out;
}

// ============ DASHBOARD (Local) ============

export async function getDashboardOffline(userId: string) {
  const [localProducts, localCategories, localTransactions, localBills, localDueEntries, localExtraIncome, localServiceTxns, localReturnExchanges] = await Promise.all([
    offlineProducts.getAll(userId),
    offlineCategories.getAll(userId),
    offlineTransactions.getAll(userId),
    offlineBills.getAll(userId),
    // v2.37.0: বাকি এন্ট্রি (custom credit ledger) counts toward the Due Book
    // banner too — the old banner silently ignored standalone dues.
    offlineDueEntries.getAll(userId),
    // v2.38.0: extra income adds DIRECTLY to the displayed profit.
    offlineExtraIncome.getAll(userId),
    // v2.45.1 audit fix: today's profit must match the Profit tab — service
    // income/expense rows are part of that definition.
    offlineServiceTransactions.getAll(userId),
    // v2.79.0: deleted-return profit guard — live return record ids.
    offlineReturnExchanges.getAll(userId),
  ]);
  const liveReturnIds = liveReturnIdSet(localReturnExchanges);

  const products = localProducts.map(p => stripSync<Product>(p));
  // ⚡ v2.80.0 perf — O(1) cost lookups for the chart + today-profit loops.
  const prodCostById = productCostMap(products);
  const categories = localCategories.map(c => stripSync<Category>(c));
  const transactions = localTxnsToTransactions(localTransactions);

  const today = localDateStr();
  const todayTxns = transactions.filter(t => t.date === today);

  // v2.55.0 audit — legacy products can lack quantity/price/threshold:
  // an undefined threshold silently hid rows from low-stock alerts and one
  // undefined purchasePrice NaN-poisoned the whole stock value.
  const lowItems = products.filter(p => (p.quantity || 0) <= (p.lowStockThreshold ?? 0)).length;
  const stockValue = products.reduce((sum, p) => sum + (p.quantity || 0) * (p.purchasePrice || 0), 0);
  const lowStockProducts = products.filter(p => (p.quantity || 0) <= (p.lowStockThreshold ?? 0)).slice(0, 10);
  const recentTransactions = transactions.slice(0, 5);

  const productCountMap: Record<string, number> = {};
  for (const p of products) {
    productCountMap[p.categoryId] = (productCountMap[p.categoryId] || 0) + 1;
  }
  const catsWithCount = categories.map(c => ({
    ...c,
    _count: { products: productCountMap[c.id] || 0 },
  }));
  // ⚡ Map lookup instead of catsWithCount.find() inside the product loop
  // (was O(products × categories), now O(products))
  const catNameMap = new Map(catsWithCount.map(c => [c.id, c.name]));

  const sevenDaysAgo = new Date();
  sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 6);
  const sevenDaysAgoStr = localDateStr(sevenDaysAgo);

  // v2.79.0: orphaned return credits (owner deleted the entry) stop counting
  // in the 7-day sales/profit chart — same rule as the Profit tab.
  const saleTxns = transactions.filter(t => isRevenueSale(t) && !isDeletedReturnCredit(t, liveReturnIds) && t.date >= sevenDaysAgoStr);
  const saleMap = new Map<string, { sales: number; quantity: number; profit: number }>();
  for (const t of saleTxns) {
    const existing = saleMap.get(t.date) || { sales: 0, quantity: 0, profit: 0 };
    existing.sales += t.totalAmount;
    existing.quantity += t.quantity;
    // Daily profit line for the dashboard chart — same FIFO snapshot math as
    // todayProfit below, so bar + line can never disagree.
    existing.profit += (t.totalAmount || 0)
      - (t.quantity || 0) * (t.product?.purchasePrice ?? prodCostById.get(t.productId) ?? 0);
    saleMap.set(t.date, existing);
  }

  // v2.38.0: extra income per day — folded into the 7-day profit line and
  // today's profit below (owner request: "bosano amount direct profit e jog"),
  const extraByDay = new Map<string, number>();
  for (const e of localExtraIncome) {
    if (!e || typeof e.date !== 'string') continue;
    const day = e.date.slice(0, 10);
    extraByDay.set(day, (extraByDay.get(day) || 0) + (Number(e.amount) || 0));
  }

  const saleOverview: { date: string; label: string; sales: number; quantity: number; profit: number }[] = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    const dateStr = localDateStr(d);
    const dayLabel = d.toLocaleDateString('en-US', { weekday: 'short' });
    const dayData = saleMap.get(dateStr) || { sales: 0, quantity: 0, profit: 0 };
    // copy — the saleMap object is shared, mutation would double-count
    saleOverview.push({
      date: dateStr,
      label: dayLabel,
      sales: dayData.sales,
      quantity: dayData.quantity,
      profit: dayData.profit + (extraByDay.get(dateStr) || 0),
    });
  }

  const stockByCategory = new Map<string, { quantity: number; value: number }>();
  for (const p of products) {
    const catName = catNameMap.get(p.categoryId) || 'Unknown';
    const existing = stockByCategory.get(catName) || { quantity: 0, value: 0 };
    existing.quantity += p.quantity;
    existing.value += p.quantity * p.purchasePrice;
    stockByCategory.set(catName, existing);
  }

  const stockOverview = Array.from(stockByCategory.entries())
    .filter(([_, data]) => data.quantity > 0)
    .map(([category, data]) => ({ category, ...data }));

  // ⚡ Today's profit computed from the ALREADY-LOADED transactions — the
  // dashboard used to re-scan the whole transactions store a second time.
  // Profit = totalAmount − (quantity × FIFO cost snapshot at sale time).
  // Both SELL and STOCK_OUT count — everyday sales are recorded via Stock Out.
  const todayProfit = todayTxns.reduce((sum, tx) => {
    if (!isRevenueSale(tx) || isDeletedReturnCredit(tx, liveReturnIds)) return sum;
    // Same fallback as txnCostBasis(): legacy/imported rows without a price
    // snapshot cost the product's CURRENT purchase price — never ₹0-cost.
    const cost = (tx.quantity || 0)
      * (tx.product?.purchasePrice ?? prodCostById.get(tx.productId) ?? 0);
    return sum + ((tx.totalAmount || 0) - cost);
  }, 0)
    // v2.45.1 audit fix: service profit (repairing income / withdraw-deposit
    // expense) dated today now counts here too — the Profit tab already
    // included it, so the dashboard card and its Details tab disagreed.
    + localServiceTxns
        .filter(s => s.date === today)
        .reduce((sum, s) => sum + (s.transactionType === 'income' ? (s.amount || 0) : -(s.amount || 0)), 0)
    // v2.38.0: extra income entries dated today are added DIRECTLY to profit.
    + (extraByDay.get(today) || 0);

  // ---- Due Book aggregates (customer credit) — same pass, no extra store scan
  // v2.37.0: bill dues + বাকি এন্ট্রি outstanding = the money customers owe.
  const entryDue = round2(localDueEntries.reduce(
    (sum, e) => sum + Math.max(0, round2((Number(e.amount) || 0) - (Number(e.paidAmount) || 0))),
    0
  ));
  const totalDue = round2(
    // v2.52.0 audit — clamp per-bill dues at 0 like the entry side does: one
    // corrupt/edited negative dueAmount used to silently DEFLATE the banner
    // (a −₹5,000 row hid ₹5,000 of real receivables).
    // v2.61.0 Phase 8 — drafts/cancelled bills carry no real receivable.
    localBills.filter(b => isActiveBill(b)).reduce((sum, b) => sum + Math.max(0, round2(Number(b.dueAmount) || 0)), 0) + entryDue
  );
  const dueBills =
    localBills.filter(b => isActiveBill(b) && (b.dueAmount || 0) > 0.009).length +
    localDueEntries.filter(e => (Number(e.amount) || 0) - (Number(e.paidAmount) || 0) > 0.009).length;

  // ---- v2.62.0 PRD Phase 9 (additive) — inventory movement in the SAME pass.
  // Same semantics as getInventoryDashboardOffline: IN = every STOCK_IN row
  // dated today; OUT = every STOCK_OUT + SELL row (sale split via
  // isRevenueSale / isNonSaleStockOut). OOS = qty <= 0.
  let invInCount = 0;
  let invInQty = 0;
  let invOutCount = 0;
  let invOutQty = 0;
  let invSaleQty = 0;
  let invNonSaleQty = 0;
  for (const t of todayTxns) {
    const q = Math.max(0, Math.floor(Number(t.quantity) || 0));
    if (t.type === 'STOCK_IN') {
      invInCount += 1;
      invInQty += q;
    } else if (t.type === 'STOCK_OUT' || t.type === 'SELL') {
      invOutCount += 1;
      invOutQty += q;
      if (isRevenueSale(t)) invSaleQty += q;
      else if (isNonSaleStockOut(t)) invNonSaleQty += q;
    }
  }

  return {
    stats: {
      totalItems: products.length,
      lowItems,
      todayTransactions: todayTxns.length,
      stockValue,
      totalDue,
      dueBills,
      // v2.62.0 PRD Phase 9 — additive inventory fields (app dashboard cards)
      totalQty: products.reduce((sum, p) => sum + (Number(p.quantity) || 0), 0),
      oosCount: products.filter(p => (Number(p.quantity) || 0) <= 0).length,
      todayIn: { count: invInCount, qty: invInQty },
      todayOut: { count: invOutCount, qty: invOutQty, saleQty: invSaleQty, nonSaleQty: invNonSaleQty },
    },
    lowStockProducts,
    recentTransactions,
    categories: catsWithCount,
    saleOverview,
    stockOverview,
    todayProfit,
    // v2.66.0 Phase 4 (R4) — tracked damaged state for the dashboard entry
    // badge (additive; legacy consumers decode the extra fields untouched).
    // Damaged units are NEVER folded into totalQty/stockValue — good stock
    // only, exactly like every other surface.
    damagedQtyTotal: products.reduce((sum, p) => sum + Math.max(0, Math.floor(Number(p.damagedQty) || 0)), 0),
    damagedCount: products.filter((p) => Math.max(0, Math.floor(Number(p.damagedQty) || 0)) > 0).length,
  };
}

// Alias for backward compatibility with existing imports
export { getDashboardOffline as getDashboard };

// ============ INVENTORY DASHBOARD (PRD Phase 9, v2.62.0) ============

/**
 * PRD Phase 9 — inventory-focused dashboard aggregate.
 *
 * One pass over products + categories + transactions produces everything the
 * "Inventory Today" surfaces need: total quantity on hand, TODAY's physical
 * stock movement (IN/OUT with sale vs non-sale split), the out-of-stock list
 * and the most recent stock activities (each row already carries the
 * reason/supplier/reference/prev→new audit trail minted by
 * createTransactionOffline).
 *
 * Movement semantics (consistent with every revenue surface):
 *  - IN  = every STOCK_IN row dated today (purchases, bill-cancel reversal
 *          rows and approved-correction rows are all physical arrivals).
 *  - OUT = every STOCK_OUT + SELL row dated today (physical departures).
 *    saleQty  = isRevenueSale rows (revenue-side, non-sale reasons excluded).
 *    nonSaleQty = isNonSaleStockOut rows (damaged/lost/internal-use/…).
 *  - Corrections/cancelled-bill lines stay in the physical totals, exactly
 *    like every other stock-movement stat — only the money split filters them.
 */
export interface InventoryDashboardData {
  totalItems: number;
  totalQty: number;
  stockValue: number;
  lowCount: number;
  oosCount: number;
  todayIn: { count: number; qty: number };
  todayOut: { count: number; qty: number; saleQty: number; nonSaleQty: number };
  /** qty <= 0, most critical first, category name attached. */
  oosProducts: (Product & { categoryName: string })[];
  /** 0 < qty <= threshold, most critical first, category name attached. */
  lowProducts: (Product & { categoryName: string })[];
  /** Newest-first audit trail (createTransactionOffline rows). */
  recentActivities: Transaction[];
  /** v2.66.0 Phase 4 (R4) — tracked damaged state. Additive: legacy
   *  consumers decode the extra fields untouched. damagedQty counts units
   *  physically in the shop but NOT sellable (never part of `totalQty`). */
  damagedCount: number;
  damagedQty: number;
  damagedValue: number;
  /** damagedQty > 0, most damaged first, category name attached. */
  damagedProducts: (Product & { categoryName: string })[];
}

export async function getInventoryDashboardOffline(userId: string): Promise<InventoryDashboardData> {
  const [localProducts, localCategories, localTransactions] = await Promise.all([
    offlineProducts.getAll(userId),
    offlineCategories.getAll(userId),
    offlineTransactions.getAll(userId),
  ]);

  const products = localProducts.map(p => stripSync<Product>(p));
  const catName = new Map(localCategories.map(c => [stripSync<Category>(c).id, stripSync<Category>(c).name]));
  const transactions = localTxnsToTransactions(localTransactions);

  const today = localDateStr();
  const todayTxns = transactions.filter(t => t.date === today);

  // v2.55.0-audit guards — legacy products can lack quantity/price/threshold.
  const qtyOf = (p: Product) => Number(p.quantity) || 0;
  const thresholdOf = (p: Product) => Number(p.lowStockThreshold ?? 0);

  const totalQty = products.reduce((sum, p) => sum + qtyOf(p), 0);
  const stockValue = products.reduce((sum, p) => sum + qtyOf(p) * (Number(p.purchasePrice) || 0), 0);

  const withCat = (p: Product) => ({ ...p, categoryName: catName.get(p.categoryId) || '' });
  const oosProducts = products
    .filter(p => qtyOf(p) <= 0)
    .sort((a, b) => qtyOf(a) - qtyOf(b) || String(a.name || '').localeCompare(String(b.name || '')))
    .map(withCat);
  const lowProducts = products
    .filter(p => qtyOf(p) > 0 && qtyOf(p) <= thresholdOf(p))
    .sort((a, b) => qtyOf(a) - qtyOf(b) || String(a.name || '').localeCompare(String(b.name || '')))
    .map(withCat);

  // v2.66.0 Phase 4 (R4) — tracked damaged state (mirror field, 0 on legacy
  // rows). NEVER folded into totalQty/stockValue: those stay good-stock-only
  // so every existing report/POS/FIFO surface keeps its exact semantics.
  const damagedQtyOf = (p: Product) => Math.max(0, Math.floor(Number(p.damagedQty) || 0));
  const damagedProducts = products
    .filter(p => damagedQtyOf(p) > 0)
    .sort((a, b) => damagedQtyOf(b) - damagedQtyOf(a) || String(a.name || '').localeCompare(String(b.name || '')))
    .map(withCat);
  const damagedQty = damagedProducts.reduce((sum, p) => sum + damagedQtyOf(p), 0);
  const damagedValue = damagedProducts.reduce((sum, p) => sum + damagedQtyOf(p) * (Number(p.purchasePrice) || 0), 0);

  let inCount = 0;
  let inQty = 0;
  let outCount = 0;
  let outQty = 0;
  let saleQty = 0;
  let nonSaleQty = 0;
  for (const t of todayTxns) {
    const q = Math.max(0, Math.floor(Number(t.quantity) || 0));
    if (t.type === 'STOCK_IN') {
      inCount += 1;
      inQty += q;
    } else if (t.type === 'STOCK_OUT' || t.type === 'SELL') {
      outCount += 1;
      outQty += q;
      if (isRevenueSale(t)) saleQty += q;
      else if (isNonSaleStockOut(t)) nonSaleQty += q;
    }
  }

  return {
    totalItems: products.length,
    totalQty,
    stockValue,
    lowCount: lowProducts.length,
    oosCount: oosProducts.length,
    todayIn: { count: inCount, qty: inQty },
    todayOut: { count: outCount, qty: outQty, saleQty, nonSaleQty },
    oosProducts,
    lowProducts,
    recentActivities: transactions.slice(0, 10),
    damagedCount: damagedProducts.length,
    damagedQty,
    damagedValue: round2(damagedValue),
    damagedProducts,
  };
}

// ============ INVESTMENTS (Others Invest — Local) ============

export async function getInvestmentsOffline(userId: string): Promise<Investment[]> {
  const rows = await offlineInvestments.getAll(userId);
  return rows
    .map(r => stripSync<Investment>(r))
    .sort((a, b) => {
      // v2.55.0 audit — legacy rows can lack date/createdAt (String guards)
      const ad = String(a.date || '');
      const bd = String(b.date || '');
      if (ad !== bd) return bd.localeCompare(ad);
      return (new Date(b.createdAt || 0).getTime() || 0) - (new Date(a.createdAt || 0).getTime() || 0);
    });
}

export async function createInvestmentOffline(data: {
  userId: string;
  date?: string;
  amount: number;
  purpose?: string;
  note?: string;
}): Promise<{ investment: Investment }> {
  const amount = round2(Number(data.amount));
  if (!Number.isFinite(amount) || amount <= 0) throw new Error('Investment amount must be greater than 0');

  const now = new Date().toISOString();
  const row: OfflineDBSchema['investments']['value'] = {
    id: generateRecordId(),
    userId: data.userId,
    date: data.date || localDateStr(),
    amount,
    purpose: (data.purpose || '').trim(),
    note: (data.note || '').trim(),
    createdAt: now,
    updatedAt: now,
    _synced: Date.now(),
    _dirty: Date.now(),
  };

  await offlineInvestments.put(row);
  notifyLocalDataChanged(data.userId);
  return { investment: stripSync<Investment>(row) };
}

export async function deleteInvestmentOffline(id: string, userId: string): Promise<{ success: boolean }> {
  const db = await getOfflineDB();
  const row = await db.get('investments', id);
  if (!row || row.userId !== userId) throw new Error('Investment not found');
  await db.delete('investments', id);
  await recordPendingDelete('investments', id, userId);
  notifyLocalDataChanged(userId);
  return { success: true };
}

// ============ DUE ENTRIES (বাকি এন্ট্রি — custom credit ledger, Local) ============

/** Rupee rounding tolerance for "fully collected" checks. */
const DUE_EPS = 0.009;

/** Coerce/repair a raw schedule array (create/update/import all funnel here):
 *  clamps amounts, generates missing ids, drops empty rows, sorts by date. */
function normalizeSchedule(raw: unknown): DueScheduleItem[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((it, ix): DueScheduleItem => {
      const r = (it && typeof it === 'object' ? it : {}) as Record<string, unknown>;
      const amount = round2(Math.max(0, Number(r.amount) || 0));
      const paidAmount = round2(Math.min(amount, Math.max(0, Number(r.paidAmount) || 0)));
      const item: DueScheduleItem = {
        id: typeof r.id === 'string' && r.id ? r.id : `k${ix}-${Date.now().toString(36)}-${ix}`,
        dueDate: typeof r.dueDate === 'string' ? r.dueDate.slice(0, 10) : '',
        amount,
        paidAmount,
      };
      if (amount > 0 && paidAmount >= amount - DUE_EPS) {
        item.paidAt = typeof r.paidAt === 'string' && r.paidAt ? r.paidAt : new Date().toISOString();
      }
      return item;
    })
    .filter(it => it.amount > DUE_EPS || it.paidAmount > DUE_EPS)
    .sort((a, b) => (a.dueDate || '9999-99-99').localeCompare(b.dueDate || '9999-99-99'));
}

/** Remaining un-collected amount of a due entry. */
export function dueEntryOutstanding(e: Pick<DueEntry, 'amount' | 'paidAmount'>): number {
  return round2(Math.max(0, (Number(e.amount) || 0) - (Number(e.paidAmount) || 0)));
}

export async function getDueEntriesOffline(userId: string): Promise<DueEntry[]> {
  const rows = await offlineDueEntries.getAll(userId);
  return rows
    .map(r => stripSync<DueEntry>(r))
    .map(e => ({ ...e, schedule: normalizeSchedule(e.schedule) }))
    .sort((a, b) => {
      // v2.55.0 audit — legacy rows can lack date/createdAt (String guards)
      const ad = String(a.date || '');
      const bd = String(b.date || '');
      if (ad !== bd) return bd.localeCompare(ad);
      return (new Date(b.createdAt || 0).getTime() || 0) - (new Date(a.createdAt || 0).getTime() || 0);
    });
}

export async function createDueEntryOffline(data: {
  userId: string;
  customerName: string;
  customerMobile?: string;
  customerPhotoDataUrl?: string;
  productName: string;
  productPhotoDataUrl?: string;
  amount: number;
  /** Installment plan — {dueDate, amount} rows; ids/progress are assigned here. */
  schedule?: { dueDate: string; amount: number }[];
  note?: string;
  date?: string;
}): Promise<{ dueEntry: DueEntry }> {
  const amount = round2(Number(data.amount));
  if (!Number.isFinite(amount) || amount <= 0) throw new Error('Due amount must be greater than 0');
  const customerName = (data.customerName || '').trim();
  const productName = (data.productName || '').trim();
  if (!customerName) throw new Error('Customer name is required');
  if (!productName) throw new Error('Product name is required');

  const now = new Date().toISOString();
  const row: OfflineDBSchema['dueEntries']['value'] = {
    id: generateRecordId(),
    userId: data.userId,
    customerName,
    customerMobile: (data.customerMobile || '').trim(),
    customerPhotoDataUrl: data.customerPhotoDataUrl || '',
    productName,
    productPhotoDataUrl: data.productPhotoDataUrl || '',
    amount,
    paidAmount: 0,
    schedule: normalizeSchedule(data.schedule),
    note: (data.note || '').trim(),
    date: data.date || localDateStr(),
    createdAt: now,
    updatedAt: now,
    _synced: Date.now(),
    _dirty: Date.now(),
  };

  await offlineDueEntries.put(row);
  notifyLocalDataChanged(data.userId);
  return { dueEntry: stripSync<DueEntry>(row) };
}

export async function updateDueEntryOffline(
  id: string,
  updates: {
    customerName?: string;
    customerMobile?: string;
    customerPhotoDataUrl?: string;
    productName?: string;
    productPhotoDataUrl?: string;
    amount?: number;
    /** Full replacement plan; per-item collection progress is carried over by id. */
    schedule?: { id?: string; dueDate: string; amount: number }[];
    note?: string;
    date?: string;
  },
  userId: string
): Promise<{ dueEntry: DueEntry }> {
  // v2.55.0 audit — get→compute→put ran OUTSIDE any IndexedDB transaction:
  // a concurrent collection (recordDueEntryPaymentOffline is atomic) landing
  // between the read and this write was overwritten by the stale spread —
  // paidAmount reverted AND the appended duePayments ledger record erased (a
  // real cash collection vanished). One readwrite tx serializes writers; the
  // same fix markBillPaidOffline / recordDueEntryPaymentOffline already have.
  const db = await getOfflineDB();
  const tx = db.transaction('dueEntries', 'readwrite');
  const row = await tx.store.get(id);
  if (!row || row.userId !== userId) {
    tx.abort();
    try { await tx.done; } catch { /* aborted as intended */ }
    throw new Error('Due entry not found');
  }

  if (updates.customerName !== undefined && !updates.customerName.trim()) throw new Error('Customer name is required');
  if (updates.productName !== undefined && !updates.productName.trim()) throw new Error('Product name is required');

  let amount = row.amount;
  if (updates.amount !== undefined) {
    amount = round2(Number(updates.amount));
    if (!Number.isFinite(amount) || amount <= 0) throw new Error('Due amount must be greater than 0');
  }

  // Collection progress lives on the entry (payments only ever go through
  // recordDueEntryPaymentOffline) — an edit can lower the total, never the
  // already-collected amount.
  // v2.80.0 audit B6 — the old Math.min(amount, paid) CLAMPED the stored
  // collected value down to the edited total: a ₹1,000 due with ₹800
  // collected, edited to ₹500, stored paidAmount 500 while its own
  // duePayments ledger (and the cash book) still recorded ₹800 taken — the
  // two money fields on the same row disagreed forever. The ledger is the
  // truth: paidAmount keeps the real collected value; every read side
  // (dueEntryOutstanding, dashboard banner, Due Book) already clamps the
  // outstanding at 0, so an over-collected entry shows as settled, never
  // negative, and no collected money is ever erased by an edit.
  const paidAmount = round2(Number(row.paidAmount) || 0);

  let schedule = row.schedule;
  if (updates.schedule !== undefined) {
    const prevById = new Map(
      (row.schedule as DueScheduleItem[]).map((it) => [it.id, it] as const)
    );
    schedule = normalizeSchedule(
      updates.schedule.map(it => ({
        id: typeof it.id === 'string' && it.id ? it.id : undefined,
        dueDate: it.dueDate,
        amount: it.amount,
        paidAmount: 0,
      }))
    );
    // Carry each previously-collected installment's progress over by id.
    schedule = schedule.map(it => {
      const prev = prevById.get(it.id);
      const carried = prev ? Math.min(it.amount, prev.paidAmount) : 0;
      const out: DueScheduleItem = { ...it, paidAmount: round2(carried) };
      if (carried >= it.amount - DUE_EPS) out.paidAt = prev?.paidAt || new Date().toISOString();
      return out;
    });
    // If the trimmed plan now accounts for MORE progress than the entry has
    // collected, shed the difference from the LAST items (predictable, rare).
    let excess = round2(schedule.reduce((s, it) => s + it.paidAmount, 0) - paidAmount);
    if (excess > 0) {
      schedule = [...schedule].reverse().map(it => {
        if (excess <= 0 || it.paidAmount <= 0) return it;
        const take = Math.min(it.paidAmount, excess);
        excess = round2(excess - take);
        const left = round2(it.paidAmount - take);
        const out: DueScheduleItem = { ...it, paidAmount: left };
        if (left < it.amount - DUE_EPS) delete out.paidAt;
        return out;
      }).reverse();
    }
  }

  const next: OfflineDBSchema['dueEntries']['value'] = {
    ...row,
    ...(updates.customerName !== undefined ? { customerName: updates.customerName.trim() } : {}),
    ...(updates.customerMobile !== undefined ? { customerMobile: updates.customerMobile.trim() } : {}),
    ...(updates.customerPhotoDataUrl !== undefined ? { customerPhotoDataUrl: updates.customerPhotoDataUrl } : {}),
    ...(updates.productName !== undefined ? { productName: updates.productName.trim() } : {}),
    ...(updates.productPhotoDataUrl !== undefined ? { productPhotoDataUrl: updates.productPhotoDataUrl } : {}),
    amount,
    paidAmount,
    schedule,
    ...(updates.note !== undefined ? { note: updates.note.trim() } : {}),
    ...(updates.date ? { date: updates.date } : {}),
    updatedAt: new Date().toISOString(),
    // v2.45.1 audit fix: edits must be dirty or a concurrent cloud pull can
    // revert them before this device pushes (lost-update guard in d1-sync).
    _synced: Date.now(),
    _dirty: Date.now(),
  };

  tx.store.put(next);
  await tx.done;

  // v2.47.0 audit fix: a rename that changes the GROUP KEY (mobile || name)
  // used to orphan the customer's payment schedule — the plan card vanished
  // ("Create schedule" showed as if none existed) and the shopkeeper would
  // create a second, duplicate plan. Re-key the plan when no OTHER open
  // bill/entry still holds the old key.
  const planKeyOf = (x: { customerMobile?: string; customerName?: string }): string =>
    (x.customerMobile || '').trim() || (x.customerName || '').trim() || 'walk-in';
  const oldKey = planKeyOf(row);
  const newKey = planKeyOf(next);
  if (newKey !== oldKey) {
    try {
      const [otherEntries, allBills, allPlans] = await Promise.all([
        offlineDueEntries.getAll(userId),
        offlineBills.getAll(userId),
        offlineDuePlans.getAll(userId),
      ]);
      const othersOnOldKey =
        otherEntries.some(e => e.id !== row.id && (Number(e.amount) - Number(e.paidAmount || 0)) > DUE_EPS && planKeyOf(e) === oldKey) ||
        allBills.some(b => (Number(b.dueAmount) || 0) > DUE_EPS && planKeyOf(b) === oldKey);
      if (!othersOnOldKey) {
        const plan = allPlans.find(p => (p.customerKey || '').trim() === oldKey);
        if (plan) {
          await offlineDuePlans.put({
            ...plan,
            customerKey: newKey,
            customerName: (next.customerName || '').trim(),
            customerMobile: (next.customerMobile || '').trim(),
            updatedAt: new Date().toISOString(),
            _synced: Date.now(),
            _dirty: Date.now(),
          });
        }
      }
    } catch { /* re-keying is a repair — never block the entry save */ }
  }

  notifyLocalDataChanged(userId);
  return { dueEntry: stripSync<DueEntry>(next) };
}

export async function deleteDueEntryOffline(id: string, userId: string): Promise<{ success: boolean }> {
  const row = await offlineDueEntries.getById(id);
  if (!row || row.userId !== userId) throw new Error('Due entry not found');
  await offlineDueEntries.delete(id);
  await recordPendingDelete('dueEntries', id, userId);
  notifyLocalDataChanged(userId);
  return { success: true };
}

// ============ DUE PAYMENT PLANS (v2.46.0 — পেমেন্ট শিডিউল per customer) ============

/** Coerce/repair a raw plan-items array (save/import funnel here): clamps
 *  amounts, generates missing ids, drops empty rows, sorts by date. */
function normalizePlanItems(raw: unknown): DuePlanItem[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((it, ix): DuePlanItem => {
      const r = (it && typeof it === 'object' ? it : {}) as Record<string, unknown>;
      const amount = round2(Math.max(0, Number(r.amount) || 0));
      const item: DuePlanItem = {
        id: typeof r.id === 'string' && r.id ? r.id : `p${ix}-${Date.now().toString(36)}-${ix}`,
        // v2.47.0 audit: strict date shape — a hand-edited backup with
        // "2025-1-5" used to restore cleanly and then misfire the overdue
        // compare (string compare) and print the raw string.
        dueDate: typeof r.dueDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(r.dueDate) ? r.dueDate.slice(0, 10) : '',
        amount,
      };
      // v2.47.0 audit: keep a collected slot's paidAt even when its amount
      // was later edited down to ~0 — dropping it silently erased the
      // collection progress from the plan view (the money stays in the ledger).
      const paidAt = typeof r.paidAt === 'string' && r.paidAt && Number.isFinite(Date.parse(r.paidAt)) ? r.paidAt : '';
      if (paidAt) item.paidAt = paidAt;
      return item;
    })
    // v2.55.0 audit — a COLLECTED slot (paidAt set) with a broken/missing
    // dueDate used to be dropped on every read, erasing the collection
    // progress marker. Collected slots are kept regardless of date shape.
    .filter(it => (it.amount > DUE_EPS || !!it.paidAt) && (/^\d{4}-\d{2}-\d{2}$/.test(it.dueDate) || !!it.paidAt))
    .sort((a, b) => (a.dueDate || '9999-99-99').localeCompare(b.dueDate || '9999-99-99'));
}

export async function getDuePlansOffline(userId: string): Promise<DuePaymentPlan[]> {
  const rows = await offlineDuePlans.getAll(userId);
  return rows
    .map(r => stripSync<DuePaymentPlan>(r))
    .map(p => ({ ...p, items: normalizePlanItems(p.items) }))
    .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
}

/** Create or replace ONE plan per customer key (the Due Book group key). */
export async function saveDuePlanOffline(data: {
  userId: string;
  /** Existing plan id — updates that plan instead of creating a new one. */
  id?: string;
  /** The Due Book group key (mobile || name || 'walk-in'); one plan per key. */
  customerKey: string;
  customerName?: string;
  customerMobile?: string;
  frequency: DuePlanFrequency;
  /** Full replacement rows; per-item paidAt progress carries over by id. */
  items: { id?: string; dueDate: string; amount: number; paidAt?: string }[];
  note?: string;
  /** v2.47.0 audit — when the addressed plan is missing (deleted on another
   *  device between modal open and save), ADOPT any other plan for the same
   *  customerKey instead of creating an invisible duplicate. Slot-marking
   *  after a one-tap collect must NOT set this: re-creating a deleted plan
   *  would resurrect it behind a tombstone. */
  adoptExisting?: boolean;
}): Promise<{ plan: DuePaymentPlan }> {
  const customerKey = (data.customerKey || '').trim();
  if (!customerKey) throw new Error('Customer key is required');
  const freq: DuePlanFrequency = data.frequency === 'daily' || data.frequency === 'weekly' ? data.frequency : 'monthly';
  const items = normalizePlanItems(data.items);
  if (items.length === 0) throw new Error('At least one installment is required');
  for (const it of items) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(it.dueDate)) throw new Error('Every installment needs a date');
  }

  const now = new Date().toISOString();
  // v2.47.0 audit fix: resolve the TARGET plan — the addressed id, or (when
  // adopting) any other plan sharing this customerKey. Two devices creating
  // a schedule for the same customer offline used to sync TWO plans; the
  // loser stayed invisible and undeletable forever (plansByKey first-wins).
  let target: OfflineDBSchema['duePlans']['value'] | undefined;
  if (data.id) {
    const existing = await offlineDuePlans.getById(data.id);
    if (existing && existing.userId === data.userId) target = existing;
  }
  if (!target && data.adoptExisting) {
    const all = await offlineDuePlans.getAll(data.userId);
    target = all.find(p => (p.customerKey || '').trim() === customerKey);
  }
  let row: OfflineDBSchema['duePlans']['value'];
  if (target) {
    // Carry each previously-collected installment's progress over by id
    // (same rule the due-entry schedule editor uses).
    const prevById = new Map(normalizePlanItems(target.items).map(it => [it.id, it] as const));
    const carried = items.map(it => {
      const prev = prevById.get(it.id);
      return prev?.paidAt ? { ...it, paidAt: prev.paidAt } : it;
    });
    row = {
      ...(target as OfflineDBSchema['duePlans']['value']),
      customerKey,
      customerName: (data.customerName ?? target.customerName ?? '').trim(),
      customerMobile: (data.customerMobile ?? target.customerMobile ?? '').trim(),
      frequency: freq,
      items: carried,
      ...(data.note !== undefined ? { note: (data.note || '').trim().slice(0, 200) } : {}),
      updatedAt: now,
      _synced: Date.now(),
      _dirty: Date.now(),
    };
  } else {
    row = {
      id: generateRecordId(),
      userId: data.userId,
      customerKey,
      customerName: (data.customerName || '').trim(),
      customerMobile: (data.customerMobile || '').trim(),
      frequency: freq,
      items,
      ...(data.note && data.note.trim() ? { note: data.note.trim().slice(0, 200) } : {}),
      createdAt: now,
      updatedAt: now,
      _synced: Date.now(),
      _dirty: Date.now(),
    };
  }

  await offlineDuePlans.put(row);
  notifyLocalDataChanged(data.userId);
  return { plan: stripSync<DuePaymentPlan>(row) };
}

export async function deleteDuePlanOffline(id: string, userId: string): Promise<{ success: boolean }> {
  const row = await offlineDuePlans.getById(id);
  if (!row || row.userId !== userId) throw new Error('Payment plan not found');
  await offlineDuePlans.delete(id);
  await recordPendingDelete('duePlans', id, userId);
  notifyLocalDataChanged(userId);
  return { success: true };
}

// ============ EXTRA INCOME (v2.38.0 — added directly to profit) ============

export async function getExtraIncomeOffline(userId: string): Promise<ExtraIncome[]> {
  const rows = await offlineExtraIncome.getAll(userId);
  return rows
    .map(r => stripSync<ExtraIncome>(r))
    .sort((a, b) => {
      // v2.55.0 audit — legacy rows can lack date/createdAt (String guards)
      const ad = String(a.date || '');
      const bd = String(b.date || '');
      if (ad !== bd) return bd.localeCompare(ad);
      return (new Date(b.createdAt || 0).getTime() || 0) - (new Date(a.createdAt || 0).getTime() || 0);
    });
}

export async function createExtraIncomeOffline(data: {
  userId: string;
  sourceName: string;
  amount: number;
  date?: string;
  note?: string;
}): Promise<{ income: ExtraIncome }> {
  const amount = round2(Number(data.amount));
  const sourceName = (data.sourceName || '').trim();
  if (!sourceName) throw new Error('Income source is required');
  if (!Number.isFinite(amount) || amount <= 0) throw new Error('Income amount must be greater than 0');

  const now = new Date().toISOString();
  const row: OfflineDBSchema['extraIncome']['value'] = {
    id: generateRecordId(),
    userId: data.userId,
    sourceName,
    amount,
    date: data.date || localDateStr(),
    note: (data.note || '').trim(),
    createdAt: now,
    updatedAt: now,
    _synced: Date.now(),
    _dirty: Date.now(),
  };

  await offlineExtraIncome.put(row);
  notifyLocalDataChanged(data.userId);
  return { income: stripSync<ExtraIncome>(row) };
}

export async function deleteExtraIncomeOffline(id: string, userId: string): Promise<{ success: boolean }> {
  const row = await offlineExtraIncome.getById(id);
  if (!row || row.userId !== userId) throw new Error('Extra income entry not found');
  await offlineExtraIncome.delete(id);
  await recordPendingDelete('extraIncome', id, userId);
  notifyLocalDataChanged(userId);
  return { success: true };
}

/**
 * v2.45.0 — normalize the "when was the money taken" timestamp for an
 * installment payment. Shopkeepers back-fill yesterday's collections, so a
 * past date/time is fine — but a future one would poison the day-wise due
 * history, so it is rejected. Returns an ISO string.
 */
function resolveDuePaymentAt(at?: string): string {
  if (!at || !at.trim()) return new Date().toISOString();
  const t = Date.parse(at);
  if (!Number.isFinite(t)) throw new Error('Invalid payment date/time');
  if (t > Date.now() + 60_000) throw new Error('Payment date/time cannot be in the future');
  return new Date(t).toISOString();
}

/**
 * v2.45.0 — append one installment payment to the due's payment ledger
 * (`duePayments`). Append-only: history rows are never rewritten, so the
 * timeline always reflects exactly what was collected and when.
 */
function appendDuePaymentLedger(
  row: { duePayments?: DuePaymentRecord[] },
  payment: { amount: number; at: string; method?: DuePaymentMethod; note?: string }
): DuePaymentRecord[] {
  const rec: DuePaymentRecord = {
    id: generateRecordId(),
    amount: payment.amount,
    at: payment.at,
    method: payment.method || 'cash',
    ...(payment.note && payment.note.trim() ? { note: payment.note.trim().slice(0, 200) } : {}),
  };
  return [...(row.duePayments || []), rec];
}

/**
 * Record a collection against a due entry.
 *  - `opts.scheduleItemId` → pay THAT installment's remaining balance first.
 *  - otherwise            → fill unpaid installments chronologically.
 * Any leftover (advance payment / no fixed schedule) lands on the entry itself.
 * v2.45.0 — every collection also appends to the entry's `duePayments`
 * ledger (amount + date + time + method + note).
 */
export async function recordDueEntryPaymentOffline(
  id: string,
  userId: string,
  amount?: number,
  opts?: { scheduleItemId?: string; at?: string; method?: DuePaymentMethod; note?: string }
): Promise<{ dueEntry: DueEntry }> {
  const db = await getOfflineDB();
  // v2.52.0 audit — get→compute→put ran outside any IndexedDB transaction:
  // two rapid collections (second tab / pull racing the write) both read the
  // same stale paidAmount and the second put overwrote the first — a real
  // collection vanished from paidAmount AND the ledger. One readwrite tx
  // serializes writers; see markBillPaidOffline for the same fix on bills.
  const tx = db.transaction('dueEntries', 'readwrite');
  const row = await tx.store.get(id);
  if (!row || row.userId !== userId) {
    tx.abort();
    try { await tx.done; } catch { /* aborted as intended */ }
    throw new Error('Due entry not found');
  }

  const total = round2(Number(row.amount) || 0);
  const paid = round2(Number(row.paidAmount) || 0);
  const outstanding = round2(total - paid);
  if (outstanding <= DUE_EPS) {
    tx.abort();
    try { await tx.done; } catch { /* aborted as intended */ }
    throw new Error('This due is already fully settled');
  }

  // v2.55.0 audit — a non-array schedule (malformed cloud/import row) threw
  // here before the tx could complete; treat it as empty like null/undefined.
  let schedule = (Array.isArray(row.schedule) ? row.schedule : []).map(it => ({ ...it }));

  // Resolve the pay amount FIRST: a per-installment tap with no explicit
  // amount collects exactly THAT kisti's balance (never the whole due —
  // the old behaviour swept the remaining outstanding in as "advance").
  let pay: number;
  if (opts?.scheduleItemId) {
    const target = schedule.find(it => it.id === opts.scheduleItemId);
    if (!target) {
      tx.abort();
      try { await tx.done; } catch { /* aborted as intended */ }
      throw new Error('Installment not found');
    }
    const itemRemaining = round2(target.amount - (Number(target.paidAmount) || 0));
    if (itemRemaining <= DUE_EPS) {
      tx.abort();
      try { await tx.done; } catch { /* aborted as intended */ }
      throw new Error('This installment is already settled');
    }
    pay = amount === undefined ? itemRemaining : round2(Math.max(0, Number(amount) || 0));
  } else {
    pay = amount === undefined ? outstanding : round2(Math.max(0, Number(amount) || 0));
  }
  pay = Math.min(pay, outstanding);
  if (pay <= DUE_EPS) {
    tx.abort();
    try { await tx.done; } catch { /* aborted as intended */ }
    throw new Error('Payment amount must be greater than 0');
  }

  let left = pay;

  if (opts?.scheduleItemId) {
    const item = schedule.find(it => it.id === opts.scheduleItemId);
    if (!item) {
      tx.abort();
      try { await tx.done; } catch { /* aborted as intended */ }
      throw new Error('Installment not found');
    }
    const itemRemaining = round2(item.amount - (Number(item.paidAmount) || 0));
    if (itemRemaining <= DUE_EPS) {
      tx.abort();
      try { await tx.done; } catch { /* aborted as intended */ }
      throw new Error('This installment is already settled');
    }
    const take = Math.min(left, itemRemaining);
    item.paidAmount = round2((Number(item.paidAmount) || 0) + take);
    if (item.paidAmount >= item.amount - DUE_EPS) item.paidAt = new Date().toISOString();
    left = round2(left - take);
    // v2.52.0 audit — a payment larger than THIS kisti's remainder used to be
    // silently dropped here (paidAmount rose, the schedule didn't): the
    // schedule showed less collected than the entry. Spill the leftover into
    // the remaining unpaid installments (chronological), same as the
    // no-scheduleItemId branch below.
    if (left > DUE_EPS) {
      const spill = [...schedule]
        .filter(it => it.id !== item.id)
        .sort((a, b) => (a.dueDate || '9999-99-99').localeCompare(b.dueDate || '9999-99-99'));
      for (const si of spill) {
        if (left <= DUE_EPS) break;
        const siRemaining = round2(si.amount - (Number(si.paidAmount) || 0));
        if (siRemaining <= DUE_EPS) continue;
        const siTake = Math.min(left, siRemaining);
        si.paidAmount = round2((Number(si.paidAmount) || 0) + siTake);
        if (si.paidAmount >= si.amount - DUE_EPS) si.paidAt = new Date().toISOString();
        left = round2(left - siTake);
      }
    }
  } else {
    const sorted = [...schedule].sort((a, b) => (a.dueDate || '9999-99-99').localeCompare(b.dueDate || '9999-99-99'));
    for (const item of sorted) {
      if (left <= DUE_EPS) break;
      const remaining = round2(item.amount - (Number(item.paidAmount) || 0));
      if (remaining <= DUE_EPS) continue;
      const take = Math.min(left, remaining);
      item.paidAmount = round2((Number(item.paidAmount) || 0) + take);
      if (item.paidAmount >= item.amount - DUE_EPS) item.paidAt = new Date().toISOString();
      left = round2(left - take);
    }
  }

  const payAt = resolveDuePaymentAt(opts?.at);

  const next: OfflineDBSchema['dueEntries']['value'] = {
    ...row,
    paidAmount: round2(paid + pay),
    schedule,
    duePayments: appendDuePaymentLedger(row, { amount: pay, at: payAt, method: opts?.method, note: opts?.note }),
    updatedAt: new Date().toISOString(),
    // v2.45.1 audit fix: stamp dirty — a concurrent pull must never revert a
    // recorded installment (paidAmount/duePayments lost-update guard).
    _synced: Date.now(),
    _dirty: Date.now(),
  };

  tx.store.put(next);
  await tx.done;
  notifyLocalDataChanged(userId);
  return { dueEntry: stripSync<DueEntry>(next) };
}

// ============ CASH BOOK (Local — admin Cash section) ============

export type { CashDailyPoint } from './cash-daily';

export interface CashLedgerEntry {
  id: string;
  /** v2.68.0 Phase 6 — 'return' = customer-return refund credit (money back
   *  to the customer; cashOut only, profit reversed via the credit row). */
  kind: 'sale' | 'invest' | 'expense' | 'return';
  date: string;      // YYYY-MM-DD
  at: number;        // createdAt epoch ms (tie-breaker within a day)
  title: string;     // bill no · customer / product name / purpose / category
  sub: string;       // optional extra info (raw, UI localizes the prefix)
  cashIn: number;
  cashOut: number;
  profit: number;    // sales only (FIFO snapshot)
  due: number;       // bills only — unpaid portion (NOT in cash yet)
}

export interface CashBook {
  balance: number;    // cash in hand = salesIn + investIn − expenseOut − returnOut
  salesIn: number;    // collected sale money (sell amount, profit included)
  investIn: number;   // Others Invest total
  expenseOut: number; // Expenses total
  /** v2.68.0 Phase 6 — customer refunds actually paid out (cash/upi/card +
   *  exchange leftovers). Additive field — legacy consumers decode untouched. */
  returnOut: number;
  todayIn: number;
  todayOut: number;
  entries: CashLedgerEntry[];
  daily: CashDailyPoint[]; // ascending day-by-day points for the growth graph + daily history
}

/**
 * The admin Cash Book — ONE merged ledger of every rupee that moves cash:
 *  - Sales: each bill contributes what was actually COLLECTED (paidAmount);
 *    due collections later raise paidAmount, so collecting a due adds cash
 *    automatically. Sale transactions WITHOUT a bill (Stock-Out / quick SELL)
 *    contribute their full amount. Profit (FIFO snapshot) rides along for display.
 *  - Others Invest: cash added into the business for any other purpose (+).
 *  - Expenses: every expense takes cash out (−).
 */
export async function getCashBookOffline(userId: string, options?: { limit?: number }): Promise<CashBook> {
  // v2.47.0 audit fix: due ENTRIES load too — cash collected against a
  // বাকি এন্ট্রি (recordDueEntryPaymentOffline) never appeared in the cash
  // book before; the balance and the growth graph under-reported real cash.
  const [localBills, localTxns, localExpenses, localInvestments, localProducts, localDueEntries, localReturnExchanges] = await Promise.all([
    offlineBills.getAll(userId),
    offlineTransactions.getAll(userId),
    offlineExpenses.getAll(userId),
    offlineInvestments.getAll(userId),
    offlineProducts.getAll(userId),
    offlineDueEntries.getAll(userId),
    // v2.79.0: deleted-return profit guard — live return record ids.
    offlineReturnExchanges.getAll(userId),
  ]);
  const liveReturnIds = liveReturnIdSet(localReturnExchanges);

  const products = localProducts.map(p => stripSync<Product>(p));
  // ⚡ v2.80.0 perf — O(1) cost lookups inside the FIFO profit loop.
  const prodCostById = productCostMap(products);
  const txns = localTxnsToTransactions(localTxns);
  const txnById = new Map(txns.map(t => [t.id, t]));
  // v2.47.0 audit fix: cart bills mint ONE SELL txn per line but only stored
  // ids[0] — every sibling line used to leak into section 2 below as a
  // "standalone sale" on top of the bill's own entry (balance inflated by
  // the extra line totals). Collect every documented id (legacy single id +
  // the v2.47 `transactionIds` array) into the exclusion set.
  const billTxnIds = new Set<string>();
  for (const b of localBills) {
    if (typeof b.transactionId === 'string' && b.transactionId !== '') billTxnIds.add(b.transactionId);
    if (Array.isArray(b.transactionIds)) {
      for (const x of b.transactionIds) if (typeof x === 'string' && x !== '') billTxnIds.add(x);
    }
  }
  // Legacy repair: pre-2.47 cart bills only carry ids[0] — their sibling
  // lines are linkable by the EXACT same createdAt (minted together in one
  // atomic call; a same-millisecond unrelated sale is practically impossible).
  // These siblings must not double-count as standalone sales either.
  const legacyCartCreatedAt = new Set<string>();
  for (const b of localBills) {
    if (
      typeof b.transactionId === 'string' && b.transactionId !== '' &&
      Array.isArray(b.items) && b.items.length > 1 &&
      typeof b.createdAt === 'string' && b.createdAt !== ''
    ) legacyCartCreatedAt.add(b.createdAt);
  }

  const fifoProfit = (t: Transaction): number =>
    round2((t.totalAmount || 0) - (t.quantity || 0) * txnCostBasis(t, prodCostById));

  const entries: CashLedgerEntry[] = [];

  // 1) Bills — collected money (paidAmount). Dues are NOT cash yet; when the
  //    due is collected (markBillPaidOffline) paidAmount rises. v2.48.0 audit
  //    fix: the whole paid used to sit on the BILL's date, so a kisti
  //    collected TODAY on a 3-month-old bill never appeared in todayIn and
  //    the daily balances misattributed (due-ENTRY collections were already
  //    fixed in v2.47 to date by payment day — now bills match). The base
  //    entry carries paidAmount − Σ(duePayments) on the bill's day; every
  //    recorded kisti becomes its own entry dated by the payment's `at`.
  //    Legacy rows (pre-2.45, no duePayments) keep the old single-entry shape.
  for (const b of localBills) {
    // v2.61.0 Phase 8 — drafts book nothing (they never touched money).
    // v2.80.0 audit B5 — a CANCELLED bill no longer vanishes from the cash
    // book. Cancel reverses stock/revenue but never refunds the customer, so
    // the money collected on that bill is still in the drawer — skipping the
    // row silently shrank the balance and rewrote the daily graph. The
    // entries stay with profit and due zeroed (revenue was already reversed
    // via the billCancelled stamps, so the cash book and the Profit tab can
    // never disagree) and the title marked বাতিল.
    const cancelledBill = b.billStatus === 'cancelled';
    if (!isActiveBill(b) && !cancelledBill) continue;
    const paid = round2(Number(b.paidAmount) || 0);
    if (paid <= 0) continue; // pure-due bill — nothing in cash yet
    // v2.47.0 audit fix: the profit line must cover EVERY documented txn —
    // it used to read only ids[0], so multi-line cart bills showed the
    // first line's FIFO profit and silently dropped the rest.
    const docIds = new Set<string>([
      ...(typeof b.transactionId === 'string' && b.transactionId !== '' ? [b.transactionId] : []),
      ...(Array.isArray(b.transactionIds) ? (b.transactionIds.filter(x => typeof x === 'string') as string[]) : []),
    ]);
    let profit = 0;
    if (!cancelledBill) {
      for (const tid of docIds) {
        const tx = txnById.get(tid);
        if (tx && !tx.correction) profit += fifoProfit(tx);
      }
      if (legacyCartCreatedAt.has(b.createdAt || '')) {
        // v2.48.0 audit fix: this repair branch was UNREACHABLE — it required
        // `docIds.size === 0`, but every bill in legacyCartCreatedAt carries a
        // transactionId, so docIds was never empty. Sibling-line profit of
        // pre-2.47 cart bills vanished (ids[0] only in docIds, siblings
        // excluded from section 2). The same-millisecond group sum is ADDITIVE
        // and self-guarded (`!billTxnIds.has` skips ids already covered by
        // docIds/transactionIds), so it is safe for legacy AND v2.47+ bills.
        for (const t of txns) {
          if (t.createdAt === b.createdAt && isSaleType(t.type) && !billTxnIds.has(t.id) && !t.correction) profit += fifoProfit(t);
        }
      }
      profit = round2(profit);
    }
    const due = cancelledBill ? 0 : round2(Number(b.dueAmount) || 0);
    // v2.80.0 audit B5 — cancelled bills are marked so the money trail stays
    // readable (same Bengali tone the cash book already uses).
    const billTitle = `${b.billNumber || '—'} · ${b.customerName || 'Walk-in'}${cancelledBill ? ' · বাতিল' : ''}`;

    // v2.48.0: split the bill's cash by payment day. kistiSum = money taken
    // AFTER creation via the installment ledger; the rest arrived on bill day.
    // v2.68.0 Phase 6 — nonCash records (return credits against the due) are
    // NOT money: they are skipped as entries AND subtracted from the base so
    // the bill-day cash stays real (paidAmount carries the credit to keep
    // total = paid + due intact, but the credit never entered the drawer).
    const payments = Array.isArray(b.duePayments) ? b.duePayments : [];
    let kistiSum = 0;
    let nonCashKistiSum = 0;
    for (const p of payments) {
      const amount = round2(Number(p?.amount) || 0);
      if (amount <= 0) continue;
      if ((p as DuePaymentRecord).nonCash) {
        nonCashKistiSum = round2(nonCashKistiSum + amount);
        continue;
      }
      kistiSum = round2(kistiSum + amount);
      const atMs = Date.parse(p.at || '') || 0;
      // v2.53.0 audit — an unparseable `at` (hand-edited import) used to leak
      // raw garbage ("2025-13-45") as the day, which sorted before every
      // real day and made buildCashDaily blank the whole growth graph.
      // Fall back to today unless it is a genuine YYYY-MM-DD string.
      const day = atMs
        ? localDateStr(new Date(atMs))
        : /^\d{4}-\d{2}-\d{2}/.test(p.at || '')
          ? (p.at || '').slice(0, 10)
          : localDateStr();
      entries.push({
        id: `bp:${p.id || `${b.id}:${p.at}`}`,
        kind: 'sale',
        date: day || localDateStr(),
        at: atMs,
        title: billTitle,
        sub: 'বাকি কিস্তি',
        cashIn: amount,
        cashOut: 0,
        profit: 0,
        due: 0,
      });
    }
    const base = round2(paid - kistiSum - nonCashKistiSum);
    if (base > 0) {
      entries.push({
        id: `b:${b.id}`,
        kind: 'sale',
        date: b.date,
        at: Date.parse(b.createdAt) || 0,
        title: billTitle,
        sub: due > 0 ? String(due) : '',
        cashIn: base,
        cashOut: 0,
        profit,
        due,
      });
    } else if (profit !== 0) {
      // fully collected later — the profit still belongs to the bill's day
      entries.push({
        id: `bp0:${b.id}`,
        kind: 'sale',
        date: b.date,
        at: Date.parse(b.createdAt) || 0,
        title: billTitle,
        sub: due > 0 ? String(due) : '',
        cashIn: 0,
        cashOut: 0,
        profit,
        due,
      });
    }
  }

  // 2) Sale transactions not documented by any bill (Stock-Out / instant SELL)
  //    — the full sell amount (profit included) lands in cash.
  for (const t of txns) {
    if (!isRevenueSale(t)) continue; // v2.47.0: corrections are not sales
    if (billTxnIds.has(t.id)) continue; // the bill entry above already counts it
    if (legacyCartCreatedAt.has(t.createdAt) && !billTxnIds.has(t.id)) continue; // legacy cart sibling line
    // v2.68.0 Phase 6 — RETURN CREDIT rows (negative SELL rows minted by
    // customer returns/exchanges): shown as their own cash-book entries. The
    // cashOut is only the money actually paid back (cash/upi/card refunds and
    // exchange leftovers); a due-credit return moved no cash. The negative
    // fifoProfit reverses the returned units' profit here rather than inside
    // the original bill's entry — history stays day-accurate.
    if (t.reason === 'customer-return' && (t.quantity || 0) < 0) {
      const cashOut = round2(Math.max(0, Number(t.returnCashOut) || 0));
      entries.push({
        id: `ret:${t.id}`,
        kind: 'return',
        date: t.date,
        at: Date.parse(t.createdAt) || 0,
        title: t.product?.name || 'Return',
        sub: String(t.note || '').slice(0, 80),
        cashIn: 0,
        cashOut,
        // v2.79.0: an orphaned credit (owner deleted the return entry) keeps
        // its REAL refund cashOut (money truly left the drawer) but stops
        // reversing profit — the Profit tab and the cash book can never
        // disagree about a deleted return.
        profit: isDeletedReturnCredit(t, liveReturnIds) ? 0 : fifoProfit(t),
        due: 0,
      });
      continue;
    }
    entries.push({
      id: `t:${t.id}`,
      kind: 'sale',
      date: t.date,
      at: Date.parse(t.createdAt) || 0,
      title: t.product?.name || 'Sale',
      sub: String(t.quantity || 0),
      cashIn: round2(t.totalAmount || 0),
      cashOut: 0,
      profit: fifoProfit(t),
      due: 0,
    });
  }

  // 2b) বাকি এন্ট্রি collections — v2.47.0 audit fix: standalone due-entry
  //     payments are real cash-in but never showed up here (only BILL dues
  //     fed the cash book via paidAmount). One entry per duePayment record.
  for (const e of localDueEntries) {
    const payments = Array.isArray(e.duePayments) ? e.duePayments : [];
    for (const p of payments) {
      const amount = round2(Number(p?.amount) || 0);
      if (amount <= 0) continue;
      const atMs = Date.parse(p.at || '') || 0;
      // v2.53.0 audit — an unparseable `at` (hand-edited import) used to leak
      // raw garbage ("2025-13-45") as the day, which sorted before every
      // real day and made buildCashDaily blank the whole growth graph.
      // Fall back to today unless it is a genuine YYYY-MM-DD string.
      const day = atMs
        ? localDateStr(new Date(atMs))
        : /^\d{4}-\d{2}-\d{2}/.test(p.at || '')
          ? (p.at || '').slice(0, 10)
          : localDateStr();
      entries.push({
        id: `dp:${p.id || `${e.id}:${p.at}`}`,
        kind: 'sale',
        date: day || localDateStr(),
        at: atMs,
        title: e.productName ? `${e.customerName || 'Walk-in'} · ${e.productName}` : (e.customerName || 'Walk-in'),
        sub: 'বাকি এন্ট্রি',
        cashIn: amount,
        cashOut: 0,
        profit: 0,
        due: 0,
      });
    }
  }

  // 3) Others Invest — extra cash brought into the business (+)
  for (const inv of localInvestments) {
    entries.push({
      id: `i:${inv.id}`,
      kind: 'invest',
      date: inv.date,
      at: Date.parse(inv.createdAt) || 0,
      title: inv.purpose || 'Others Invest',
      sub: inv.note || '',
      cashIn: round2(Number(inv.amount) || 0),
      cashOut: 0,
      profit: 0,
      due: 0,
    });
  }

  // 4) Expenses — cash leaves the box (−)
  for (const e of localExpenses) {
    entries.push({
      id: `e:${e.id}`,
      kind: 'expense',
      date: e.date,
      at: Date.parse(e.createdAt) || 0,
      title: e.category || 'Expense',
      sub: e.description || '',
      cashIn: 0,
      cashOut: round2(Number(e.amount) || 0),
      profit: 0,
      due: 0,
    });
  }

  entries.sort((a, b) => {
    // v2.55.0 audit — legacy rows can lack date (String guard)
    const ad = String(a.date || '');
    const bd = String(b.date || '');
    if (ad !== bd) return bd.localeCompare(ad);
    return b.at - a.at;
  });

  const today = localDateStr();
  let salesIn = 0, investIn = 0, expenseOut = 0, returnOut = 0, todayIn = 0, todayOut = 0;
  for (const e of entries) {
    if (e.kind === 'sale') salesIn += e.cashIn;
    else if (e.kind === 'invest') investIn += e.cashIn;
    else if (e.kind === 'return') returnOut += e.cashOut; // v2.68.0 Phase 6
    else expenseOut += e.cashOut;
    if (e.date === today) {
      todayIn += e.cashIn;
      todayOut += e.cashOut;
    }
  }

  return {
    balance: round2(salesIn + investIn - expenseOut - returnOut),
    salesIn: round2(salesIn),
    investIn: round2(investIn),
    expenseOut: round2(expenseOut),
    returnOut: round2(returnOut),
    todayIn: round2(todayIn),
    todayOut: round2(todayOut),
    entries: entries.slice(0, options?.limit ?? 400),
    daily: buildCashDaily(entries), // FULL history (not the display-sliced ledger)
  };
}

// ============ EXPENSES (Local) ============

export async function getExpensesOffline(userId: string, options?: { period?: string; date?: string; from?: string; to?: string; category?: string }) {
  let localExpenses = await offlineExpenses.getAll(userId);

  // Honor the reporting period exactly — otherwise "Today" would show all-time totals.
  const { from, to } = resolvePeriodRange(options);
  localExpenses = localExpenses.filter(e => e.date >= from && e.date <= to);
  if (options?.category) localExpenses = localExpenses.filter(e => e.category === options.category);

  const expenses = localExpenses
    .map(e => stripSync<Expense>(e))
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  const totalExpense = expenses.reduce((sum, e) => sum + (e.amount || 0), 0);
  const byCategory = expenses.reduce((acc, e) => {
    const cat = e.category || 'other';
    acc[cat] = (acc[cat] || 0) + (e.amount || 0);
    return acc;
  }, {} as Record<string, number>);

  return {
    expenses,
    summary: { totalExpense, byCategory, count: expenses.length },
  };
}

export async function createExpenseOffline(expenseData: {
  userId: string;
  date: string;
  amount: number;
  category?: string;
  description?: string;
}): Promise<{ expense: Expense }> {
  const amount = Number(expenseData.amount);
  if (!Number.isFinite(amount) || amount <= 0) throw new Error('Expense amount must be greater than 0');

  const now = new Date().toISOString();
  const expense = {
    id: generateRecordId(),
    userId: expenseData.userId,
    date: expenseData.date || localDateStr(),
    amount,
    category: expenseData.category || 'other',
    description: expenseData.description || '',
    createdAt: now,
    updatedAt: now,
  };

  await offlineExpenses.put({
    ...expense,
    _synced: Date.now(),
    _dirty: Date.now(),
  });

  notifyLocalDataChanged(expenseData.userId);
  return { expense };
}

export async function updateExpenseOffline(id: string, updates: { amount?: number; category?: string; description?: string }, userId: string): Promise<{ expense: Expense }> {
  // v2.55.0 audit — read-modify-write moved into ONE readwrite tx: a
  // concurrent delete/pull landing between the old getAll+find and the put
  // used to resurrect the expense with a stale full-row spread.
  const db = await getOfflineDB();
  const tx = db.transaction('expenses', 'readwrite');
  const existing = await tx.store.get(id);
  if (!existing || existing.userId !== userId) {
    tx.abort();
    try { await tx.done; } catch { /* aborted as intended */ }
    throw new Error('Expense not found');
  }

  if (updates.amount !== undefined) {
    const amount = Number(updates.amount);
    if (!Number.isFinite(amount) || amount <= 0) throw new Error('Expense amount must be greater than 0');
  }

  const updatedExpense = {
    ...existing,
    ...(updates.amount !== undefined ? { amount: Number(updates.amount) } : {}),
    ...(updates.category !== undefined ? { category: updates.category } : {}),
    ...(updates.description !== undefined ? { description: updates.description } : {}),
    updatedAt: new Date().toISOString(),
  };

  tx.store.put({
    ...updatedExpense,
    _synced: Date.now(),
    _dirty: Date.now(),
  });
  await tx.done;

  notifyLocalDataChanged(userId);
  return { expense: stripSync<Expense>(updatedExpense) };
}

export async function deleteExpenseOffline(id: string, userId: string): Promise<{ success: boolean }> {
  // Ownership check — ignore requests for rows belonging to another account.
  const db = await getOfflineDB();
  const row = await db.get('expenses', id);
  if (!row || (userId && row.userId !== userId)) throw new Error('Not found');
  await offlineExpenses.delete(id);
  await recordPendingDelete('expenses', id, userId);
  notifyLocalDataChanged(userId);
  return { success: true };
}

// ============ STAFF PAYMENTS (Local, synced via D1) ============

const STAFF_KINDS: StaffPaymentKind[] = ['salary', 'advance', 'bonus', 'other'];

function normalizeStaffKind(k: unknown): StaffPaymentKind {
  return STAFF_KINDS.includes(k as StaffPaymentKind) ? (k as StaffPaymentKind) : 'other';
}

export async function getStaffPaymentsOffline(
  userId: string,
  options?: { from?: string; to?: string; staff?: string }
): Promise<{
  staffPayments: StaffPayment[];
  summary: { total: number; count: number; byStaff: { name: string; total: number; count: number }[] };
}> {
  let rows = await offlineStaffPayments.getAll(userId);
  if (options?.from) rows = rows.filter(p => p.date >= options.from!);
  if (options?.to) rows = rows.filter(p => p.date <= options.to!);
  if (options?.staff) {
    const q = options.staff.trim().toLowerCase();
    if (q) rows = rows.filter(p => (p.staffName || '').toLowerCase().includes(q));
  }
  const staffPayments = rows
    .map(p => stripSync<StaffPayment>(p))
    .sort((a, b) => (a.date === b.date ? String(b.createdAt).localeCompare(String(a.createdAt)) : String(b.date || '').localeCompare(String(a.date || ''))));
  const total = staffPayments.reduce((s, p) => s + (p.amount || 0), 0);
  const staffMap = new Map<string, { name: string; total: number; count: number }>();
  for (const p of staffPayments) {
    const key = (p.staffName || '—').trim();
    const e = staffMap.get(key) || { name: key, total: 0, count: 0 };
    e.total += p.amount || 0;
    e.count += 1;
    staffMap.set(key, e);
  }
  const byStaff = [...staffMap.values()].sort((a, b) => b.total - a.total);
  return { staffPayments, summary: { total, count: staffPayments.length, byStaff } };
}

export async function createStaffPaymentOffline(data: {
  userId: string;
  date?: string;
  staffName: string;
  staffPhone?: string;
  kind?: StaffPaymentKind;
  amount: number;
  note?: string;
}): Promise<{ staffPayment: StaffPayment }> {
  const staffName = (data.staffName || '').trim();
  if (!staffName) throw new Error('Staff name is required');
  const amount = Number(data.amount);
  if (!Number.isFinite(amount) || amount <= 0) throw new Error('Payment amount must be greater than 0');

  const now = new Date().toISOString();
  const row = {
    id: generateRecordId(),
    userId: data.userId,
    date: data.date || localDateStr(),
    staffName,
    staffPhone: (data.staffPhone || '').trim(),
    kind: normalizeStaffKind(data.kind),
    amount,
    note: (data.note || '').trim(),
    createdAt: now,
    updatedAt: now,
  };

  await offlineStaffPayments.put({ ...row, _synced: Date.now(), _dirty: Date.now() });
  notifyLocalDataChanged(data.userId);
  return { staffPayment: row };
}

export async function updateStaffPaymentOffline(
  id: string,
  updates: { date?: string; staffName?: string; staffPhone?: string; kind?: StaffPaymentKind; amount?: number; note?: string },
  userId: string
): Promise<{ staffPayment: StaffPayment }> {
  // v2.55.0 audit — read-modify-write moved into ONE readwrite tx (same
  // lost-update class as updateExpenseOffline above).
  const db = await getOfflineDB();
  const tx = db.transaction('staffPayments', 'readwrite');
  const existing = await tx.store.get(id);
  if (!existing || existing.userId !== userId) {
    tx.abort();
    try { await tx.done; } catch { /* aborted as intended */ }
    throw new Error('Staff payment not found');
  }

  let amount = existing.amount;
  if (updates.amount !== undefined) {
    amount = Number(updates.amount);
    if (!Number.isFinite(amount) || amount <= 0) throw new Error('Payment amount must be greater than 0');
  }
  const staffName = updates.staffName !== undefined ? updates.staffName.trim() : existing.staffName;
  if (!staffName) throw new Error('Staff name is required');

  const updated = {
    ...existing,
    ...(updates.date !== undefined ? { date: updates.date || existing.date } : {}),
    staffName,
    ...(updates.staffPhone !== undefined ? { staffPhone: updates.staffPhone.trim() } : {}),
    ...(updates.kind !== undefined ? { kind: normalizeStaffKind(updates.kind) } : {}),
    amount,
    ...(updates.note !== undefined ? { note: updates.note.trim() } : {}),
    updatedAt: new Date().toISOString(),
  };

  tx.store.put({ ...updated, _synced: Date.now(), _dirty: Date.now() });
  await tx.done;
  notifyLocalDataChanged(userId);
  return { staffPayment: stripSync<StaffPayment>(updated) };
}

export async function deleteStaffPaymentOffline(id: string, userId: string): Promise<{ success: boolean }> {
  const db = await getOfflineDB();
  const row = await db.get('staffPayments', id);
  if (!row || (userId && row.userId !== userId)) throw new Error('Not found');
  await offlineStaffPayments.delete(id);
  await recordPendingDelete('staffPayments', id, userId);
  notifyLocalDataChanged(userId);
  return { success: true };
}

// ============ CASH ENTRIES (Local) ============

export async function getCashEntriesOffline(userId: string, options?: { period?: string; date?: string; from?: string; to?: string }) {
  let localEntries = await offlineCashEntries.getAll(userId);

  // Honor the reporting period.
  const { from, to } = resolvePeriodRange(options);
  localEntries = localEntries.filter(e => e.date >= from && e.date <= to);

  const entries = localEntries
    .map(e => stripSync<CashEntry>(e))
    // v2.55.0 audit — legacy rows can lack date (String guard)
    .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
  // Balance semantics: the LATEST entry in the filtered period holds the running balance.
  const latest = entries[0];
  const totalHandCash = latest?.handCash || 0;
  const totalLiquidCash = latest?.liquidCash || 0;

  return {
    entries,
    summary: { totalHandCash, totalLiquidCash, totalCash: totalHandCash + totalLiquidCash },
  };
}

export async function upsertCashEntryOffline(entryData: {
  userId: string;
  date: string;
  handCash?: number;
  liquidCash?: number;
  note?: string;
}): Promise<{ entry: CashEntry }> {
  for (const value of [entryData.handCash, entryData.liquidCash]) {
    if (value !== undefined) {
      const num = Number(value);
      if (!Number.isFinite(num) || num < 0) throw new Error('Cash amounts cannot be negative');
    }
  }

  const now = new Date().toISOString();

  // One balance entry per date — upsert by date.
  // Read + write happen in ONE readwrite transaction so two rapid saves for
  // the same date can never both miss `existing` and insert duplicates.
  const db = await getOfflineDB();
  const tx = db.transaction('cashEntries', 'readwrite');
  const allEntries = await tx.objectStore('cashEntries').index('by-userId').getAll(entryData.userId);
  const existing = allEntries.find(e => e.date === entryData.date);

  if (existing) {
    const updated = {
      ...existing,
      handCash: entryData.handCash !== undefined ? Number(entryData.handCash) : existing.handCash,
      liquidCash: entryData.liquidCash !== undefined ? Number(entryData.liquidCash) : existing.liquidCash,
      note: entryData.note !== undefined ? entryData.note : existing.note,
      updatedAt: now,
    };

    await tx.objectStore('cashEntries').put({
      ...updated,
      _synced: Date.now(),
      _dirty: Date.now(),
    });
    await tx.done; // v2.35.0 audit: commit before reporting success

    notifyLocalDataChanged(entryData.userId);
    return { entry: stripSync<CashEntry>(updated) };
  }

  const newEntry = {
    id: generateRecordId(),
    userId: entryData.userId,
    date: entryData.date,
    handCash: Number(entryData.handCash ?? 0),
    liquidCash: Number(entryData.liquidCash ?? 0),
    note: entryData.note || '',
    createdAt: now,
    updatedAt: now,
  };

  await tx.objectStore('cashEntries').put({
    ...newEntry,
    _synced: Date.now(),
    _dirty: Date.now(),
  });
  await tx.done; // v2.35.0 audit: commit before reporting success

  notifyLocalDataChanged(entryData.userId);
  return { entry: newEntry };
}

export async function updateCashEntryOffline(id: string, updates: { handCash?: number; liquidCash?: number; note?: string }, userId: string): Promise<{ entry: CashEntry }> {
  // v2.55.0 audit — read-modify-write moved into ONE readwrite tx (same
  // lost-update class as updateExpenseOffline above).
  const db = await getOfflineDB();
  const tx = db.transaction('cashEntries', 'readwrite');
  const existing = await tx.store.get(id);
  if (!existing || existing.userId !== userId) {
    tx.abort();
    try { await tx.done; } catch { /* aborted as intended */ }
    throw new Error('Cash entry not found');
  }

  for (const value of [updates.handCash, updates.liquidCash]) {
    if (value !== undefined) {
      const num = Number(value);
      if (!Number.isFinite(num) || num < 0) throw new Error('Cash amounts cannot be negative');
    }
  }

  const updatedEntry = {
    ...existing,
    ...(updates.handCash !== undefined ? { handCash: Number(updates.handCash) } : {}),
    ...(updates.liquidCash !== undefined ? { liquidCash: Number(updates.liquidCash) } : {}),
    ...(updates.note !== undefined ? { note: updates.note } : {}),
    updatedAt: new Date().toISOString(),
  };

  tx.store.put({
    ...updatedEntry,
    _synced: Date.now(),
    _dirty: Date.now(),
  });
  await tx.done;

  notifyLocalDataChanged(userId);
  return { entry: stripSync<CashEntry>(updatedEntry) };
}

export async function deleteCashEntryOffline(id: string, userId: string): Promise<{ success: boolean }> {
  // Ownership check — ignore requests for rows belonging to another account.
  const db = await getOfflineDB();
  const row = await db.get('cashEntries', id);
  if (!row || (userId && row.userId !== userId)) throw new Error('Not found');
  await offlineCashEntries.delete(id);
  await recordPendingDelete('cashEntries', id, userId);
  notifyLocalDataChanged(userId);
  return { success: true };
}

// ============ REPORTS (Local) ============

export async function getReportsOffline(userId: string, type: string, options?: { from?: string; to?: string }) {
  const [localProducts, localCategories, localTransactions, localReturnExchanges] = await Promise.all([
    offlineProducts.getAll(userId),
    offlineCategories.getAll(userId),
    offlineTransactions.getAll(userId),
    // v2.79.0: deleted-return profit guard — live return record ids.
    offlineReturnExchanges.getAll(userId),
  ]);

  const products = localProducts.map(p => stripSync<Product>(p));
  // ⚡ v2.80.0 perf — O(1) product + cost lookups for the report loops.
  const prodCostById = productCostMap(products);
  const productById = new Map(products.map(p => [p.id, p]));
  const categories = localCategories.map(c => stripSync<Category>(c));
  const transactions = localTxnsToTransactions(localTransactions);
  const liveReturnIds = liveReturnIdSet(localReturnExchanges);

  // Apply date filters
  let filteredTxns = transactions;
  if (options?.from) filteredTxns = filteredTxns.filter(t => t.date >= options.from!);
  if (options?.to) filteredTxns = filteredTxns.filter(t => t.date <= options.to!);

  if (type === 'stock-value') {
    const stockValueData = categories.map(cat => {
      const catProducts = products.filter(p => p.categoryId === cat.id);
      const totalQty = catProducts.reduce((sum, p) => sum + p.quantity, 0);
      const totalPurchaseValue = catProducts.reduce((sum, p) => sum + p.quantity * p.purchasePrice, 0);
      const totalSellingValue = catProducts.reduce((sum, p) => sum + p.quantity * p.sellingPrice, 0);
      const totalProfit = totalSellingValue - totalPurchaseValue;
      const lowStockCount = catProducts.filter(p => p.quantity <= p.lowStockThreshold).length;

      return {
        categoryId: cat.id,
        categoryName: cat.name,
        categoryImage: cat.image,
        productCount: catProducts.length,
        totalQty,
        totalPurchaseValue,
        totalSellingValue,
        totalProfit,
        lowStockCount,
        products: catProducts.map(p => ({
          id: p.id,
          name: p.name,
          quantity: p.quantity,
          purchasePrice: p.purchasePrice,
          sellingPrice: p.sellingPrice,
          stockValue: p.quantity * p.purchasePrice,
          purchaseValue: p.quantity * p.purchasePrice,
          lowStock: p.quantity <= p.lowStockThreshold,
        })),
      };
    }).filter(item => item.productCount > 0);

    const grandTotal = {
      totalProducts: stockValueData.reduce((s, d) => s + d.productCount, 0),
      totalQty: stockValueData.reduce((s, d) => s + d.totalQty, 0),
      totalPurchaseValue: stockValueData.reduce((s, d) => s + d.totalPurchaseValue, 0),
      totalSellingValue: stockValueData.reduce((s, d) => s + d.totalSellingValue, 0),
      totalProfit: stockValueData.reduce((s, d) => s + d.totalProfit, 0),
      totalLowStock: stockValueData.reduce((s, d) => s + d.lowStockCount, 0),
    };

    return { type: 'stock-value', data: stockValueData, grandTotal };
  }

  // Daily report
  if (type === 'daily') {
    const dailyMap = new Map<string, {
      date: string; revenue: number; cost: number; profit: number;
      stockIn: number; stockOut: number; sell: number;
    }>();

    for (const t of filteredTxns) {
      if (!dailyMap.has(t.date)) {
        dailyMap.set(t.date, { date: t.date, revenue: 0, cost: 0, profit: 0, stockIn: 0, stockOut: 0, sell: 0 });
      }
      const entry = dailyMap.get(t.date)!;
      const costBasis = txnCostBasis(t, prodCostById);

      // SELL *and* STOCK_OUT earn revenue — everyday sales are recorded via
      // Stock Out, so reports must match the Dashboard/Profit surfaces.
      if (isRevenueSale(t) && !isDeletedReturnCredit(t, liveReturnIds)) {
        entry.revenue += t.totalAmount || 0;
        entry.cost += (t.quantity || 0) * costBasis;
        entry.profit += (t.totalAmount || 0) - (t.quantity || 0) * costBasis;
        entry.sell += t.quantity || 0;
      }
      if (t.type === 'STOCK_IN') {
        entry.cost += (t.quantity || 0) * (t.unitPrice || 0);
        entry.stockIn += t.quantity || 0;
      }
      if (t.type === 'STOCK_OUT') {
        entry.stockOut += t.quantity || 0;
      }
    }

    const values = Array.from(dailyMap.values());
    return {
      type: 'daily',
      data: values.sort((a, b) => String(b.date || '').localeCompare(String(a.date || ''))),
      grandTotal: {
        totalRevenue: values.reduce((s, d) => s + d.revenue, 0),
        totalCost: values.reduce((s, d) => s + d.cost, 0),
        totalProfit: values.reduce((s, d) => s + d.profit, 0),
        totalStockIn: values.reduce((s, d) => s + d.stockIn, 0),
        totalStockOut: values.reduce((s, d) => s + d.stockOut, 0),
        totalSell: values.reduce((s, d) => s + d.sell, 0),
      },
    };
  }

  // Monthly report
  if (type === 'monthly') {
    const monthlyMap = new Map<string, {
      month: string; revenue: number; cost: number; profit: number;
      stockIn: number; stockOut: number; sell: number;
    }>();

    for (const t of filteredTxns) {
      const month = t.date.substring(0, 7); // YYYY-MM
      if (!monthlyMap.has(month)) {
        monthlyMap.set(month, { month, revenue: 0, cost: 0, profit: 0, stockIn: 0, stockOut: 0, sell: 0 });
      }
      const entry = monthlyMap.get(month)!;
      const costBasis = txnCostBasis(t, prodCostById);

      if (isRevenueSale(t) && !isDeletedReturnCredit(t, liveReturnIds)) {
        entry.revenue += t.totalAmount || 0;
        entry.cost += (t.quantity || 0) * costBasis;
        entry.profit += (t.totalAmount || 0) - (t.quantity || 0) * costBasis;
        entry.sell += t.quantity || 0;
      }
      if (t.type === 'STOCK_IN') {
        entry.cost += (t.quantity || 0) * (t.unitPrice || 0);
        entry.stockIn += t.quantity || 0;
      }
      if (t.type === 'STOCK_OUT') {
        entry.stockOut += t.quantity || 0;
      }
    }

    const values = Array.from(monthlyMap.values());
    return {
      type: 'monthly',
      data: values.sort((a, b) => String(b.month || '').localeCompare(String(a.month || ''))),
      grandTotal: {
        totalRevenue: values.reduce((s, d) => s + d.revenue, 0),
        totalCost: values.reduce((s, d) => s + d.cost, 0),
        totalProfit: values.reduce((s, d) => s + d.profit, 0),
        totalStockIn: values.reduce((s, d) => s + d.stockIn, 0),
        totalStockOut: values.reduce((s, d) => s + d.stockOut, 0),
        totalSell: values.reduce((s, d) => s + d.sell, 0),
      },
    };
  }

  // Category report
  if (type === 'category') {
    const categoryMap = new Map<string, {
      categoryId: string; categoryName: string;
      revenue: number; cost: number; profit: number;
      stockIn: number; stockOut: number; sell: number; quantity: number;
    }>();

    for (const t of filteredTxns) {
      const product = productById.get(t.productId) ?? (t.product ? ({ ...t.product, categoryId: '', createdAt: '', updatedAt: '', boxNumber: '', lowStockThreshold: 0, quantity: 0, userId: '' } as Product) : undefined);
      const cat = categories.find(c => c.id === product?.categoryId);
      const catId = cat?.id || 'unknown';
      const catName = cat?.name || 'Unknown';

      if (!categoryMap.has(catId)) {
        categoryMap.set(catId, { categoryId: catId, categoryName: catName, revenue: 0, cost: 0, profit: 0, stockIn: 0, stockOut: 0, sell: 0, quantity: 0 });
      }
      const entry = categoryMap.get(catId)!;
      const costBasis = txnCostBasis(t, prodCostById);

      if (isRevenueSale(t) && !isDeletedReturnCredit(t, liveReturnIds)) {
        entry.revenue += t.totalAmount || 0;
        entry.cost += (t.quantity || 0) * costBasis;
        entry.profit += (t.totalAmount || 0) - (t.quantity || 0) * costBasis;
        entry.sell += t.quantity || 0;
      }
      if (t.type === 'STOCK_IN') {
        entry.cost += (t.quantity || 0) * (t.unitPrice || 0);
        entry.stockIn += t.quantity || 0;
        entry.quantity += t.quantity || 0;
      }
      if (t.type === 'STOCK_OUT') {
        entry.stockOut += t.quantity || 0;
        entry.quantity += t.quantity || 0;
      }
    }

    const values = Array.from(categoryMap.values());
    return {
      type: 'category',
      data: values.sort((a, b) => b.revenue - a.revenue),
      grandTotal: {
        totalRevenue: values.reduce((s, d) => s + d.revenue, 0),
        totalCost: values.reduce((s, d) => s + d.cost, 0),
        totalProfit: values.reduce((s, d) => s + d.profit, 0),
        totalStockIn: values.reduce((s, d) => s + d.stockIn, 0),
        totalStockOut: values.reduce((s, d) => s + d.stockOut, 0),
        totalSell: values.reduce((s, d) => s + d.sell, 0),
        totalQuantity: values.reduce((s, d) => s + d.quantity, 0),
      },
    };
  }

  return { type, data: [], grandTotal: {} };
}

// ============ INVENTORY REPORT (PRD Phase 9, v2.62.0) ============

export type InventoryGranularity = 'daily' | 'weekly' | 'monthly';

export interface InventoryReportRow {
  /** Bucket key: YYYY-MM-DD (daily / week-start) or YYYY-MM (monthly). */
  key: string;
  /** Inclusive local YYYY-MM-DD bounds of this bucket (label rendering). */
  from: string;
  to: string;
  /** Neutral machine label — UI layers format it per language. */
  label: string;
  inQty: number;
  inCount: number;
  /** Physical departures: every STOCK_OUT + SELL row. */
  outQty: number;
  outCount: number;
  /** Revenue-side sold qty (isRevenueSale). */
  saleQty: number;
  /** Bookkeeping outs (damaged/lost/internal-use/return-to-supplier/other). */
  nonSaleQty: number;
  /** inQty − outQty (net stock movement of the bucket). */
  netQty: number;
  txCount: number;
  /** Revenue-side money (FIFO snapshot cost basis, same as sales reports). */
  revenue: number;
  cost: number;
  profit: number;
  /** Purchase money: Σ STOCK_IN qty × unitPrice. */
  purchaseCost: number;
}

export interface InventoryReport {
  rows: InventoryReportRow[];
  totals: {
    inQty: number;
    outQty: number;
    saleQty: number;
    nonSaleQty: number;
    netQty: number;
    txCount: number;
    revenue: number;
    cost: number;
    profit: number;
    purchaseCost: number;
  };
}

/** Monday-start week bucket key for a local YYYY-MM-DD string. */
function weekStartOf(dateStr: string): string {
  const d = new Date(`${dateStr.slice(0, 10)}T00:00:00`);
  if (Number.isNaN(d.getTime())) return dateStr.slice(0, 10);
  const day = d.getDay();
  const diff = d.getDate() - day + (day === 0 ? -6 : 1); // Monday start
  const monday = new Date(d);
  monday.setDate(diff);
  return localDateStr(monday);
}

function addDays(dateStr: string, n: number): string {
  const d = new Date(`${dateStr.slice(0, 10)}T00:00:00`);
  if (Number.isNaN(d.getTime())) return dateStr;
  d.setDate(d.getDate() + n);
  return localDateStr(d);
}

/**
 * PRD Phase 9 — pure inventory-movement report builder. Consumes an
 * ALREADY date-filtered transaction list (local YYYY-MM-DD dates, i.e. the
 * output of getTransactionsOffline / localTxnsToTransactions) and buckets it
 * by day / week (Monday-start) / month.
 *
 * Every quantity is PHYSICAL stock movement; every money figure is the
 * canonical revenue-side definition (isRevenueSale + FIFO snapshot cost) so
 * this report can never disagree with the sales/profit surfaces.
 */
export function buildInventoryReport(
  txns: Transaction[],
  products: Product[],
  opts: { granularity: InventoryGranularity; from?: string; to?: string },
  // v2.79.0: orphaned return credits (owner deleted the entry) stop feeding
  // this report's revenue/cost/profit — pass the live return-id set.
  liveReturnIds?: ReadonlySet<string>
): InventoryReport {
  const granularity = opts.granularity === 'weekly' || opts.granularity === 'monthly' ? opts.granularity : 'daily';
  // ⚡ v2.80.0 perf — O(1) cost lookups inside the per-txn aggregation loop.
  const prodCostById = productCostMap(products);

  const emptyRow = (key: string, from: string, to: string, label: string): InventoryReportRow => ({
    key, from, to, label,
    inQty: 0, inCount: 0, outQty: 0, outCount: 0,
    saleQty: 0, nonSaleQty: 0, netQty: 0, txCount: 0,
    revenue: 0, cost: 0, profit: 0, purchaseCost: 0,
  });

  const rows = new Map<string, InventoryReportRow>();
  for (const t of txns) {
    const date = String(t.date || '').slice(0, 10);
    if (!date) continue;

    let key = date;
    let from = date;
    let to = date;
    if (granularity === 'weekly') {
      key = weekStartOf(date);
      from = key;
      to = addDays(key, 6);
    } else if (granularity === 'monthly') {
      key = date.slice(0, 7);
      from = `${key}-01`;
      to = date; // month end refined by data; label uses YYYY-MM anyway
    }

    let row = rows.get(key);
    if (!row) {
      row = emptyRow(key, from, to, key);
      rows.set(key, row);
    }

    const q = Math.max(0, Math.floor(Number(t.quantity) || 0));
    row.txCount += 1;
    if (t.type === 'STOCK_IN') {
      row.inQty += q;
      row.inCount += 1;
      row.purchaseCost += q * (Number(t.unitPrice) || 0);
    } else if (t.type === 'STOCK_OUT' || t.type === 'SELL') {
      row.outQty += q;
      row.outCount += 1;
      if (isRevenueSale(t) && !isDeletedReturnCredit(t, liveReturnIds ?? EMPTY_RETURN_ID_SET)) {
        row.saleQty += q;
        // Same cost basis as the sales/profit surfaces: FIFO snapshot at sale
        // time, falling back to the product's CURRENT purchase price (a
        // deleted product's snapshot used to silently zero the cost).
        const cost = q * txnCostBasis(t, prodCostById);
        row.revenue += Number(t.totalAmount) || 0;
        row.cost += cost;
        row.profit += (Number(t.totalAmount) || 0) - cost;
      } else if (isNonSaleStockOut(t)) {
        row.nonSaleQty += q;
      }
    }
  }

  // Finalize bounds + net after all rows exist (monthly "to" = last day seen).
  const list = Array.from(rows.values());
  if (granularity === 'monthly') {
    const monthMax = new Map<string, string>();
    for (const t of txns) {
      const date = String(t.date || '').slice(0, 10);
      const key = date.slice(0, 7);
      if (!key) continue;
      const cur = monthMax.get(key);
      if (!cur || date > cur) monthMax.set(key, date);
    }
    for (const r of list) {
      r.to = monthMax.get(r.key) || `${r.key}-28`;
      r.netQty = r.inQty - r.outQty;
    }
  } else {
    for (const r of list) r.netQty = r.inQty - r.outQty;
  }

  // Newest bucket first — matches the daily/monthly report convention.
  list.sort((a, b) => b.key.localeCompare(a.key));

  const totals = {
    inQty: list.reduce((s, r) => s + r.inQty, 0),
    outQty: list.reduce((s, r) => s + r.outQty, 0),
    saleQty: list.reduce((s, r) => s + r.saleQty, 0),
    nonSaleQty: list.reduce((s, r) => s + r.nonSaleQty, 0),
    netQty: list.reduce((s, r) => s + r.netQty, 0),
    txCount: list.reduce((s, r) => s + r.txCount, 0),
    revenue: list.reduce((s, r) => s + r.revenue, 0),
    cost: list.reduce((s, r) => s + r.cost, 0),
    profit: list.reduce((s, r) => s + r.profit, 0),
    purchaseCost: list.reduce((s, r) => s + r.purchaseCost, 0),
  };

  return { rows: list, totals };
}

/**
 * PRD Phase 9 — inventory report service entry. Date range is inclusive
 * (local YYYY-MM-DD), granularity buckets the movement rows.
 */
export async function getInventoryReportOffline(
  userId: string,
  options?: { from?: string; to?: string; granularity?: InventoryGranularity }
): Promise<{ type: 'inventory'; granularity: InventoryGranularity; from: string; to: string } & InventoryReport> {
  const [localTransactions, localProducts] = await Promise.all([
    offlineTransactions.getAll(userId),
    offlineProducts.getAll(userId),
  ]);
  const txns = localTxnsToTransactions(localTransactions);
  const products = localProducts.map(p => stripSync<Product>(p));
  const from = options?.from || localDateStr();
  const to = options?.to || localDateStr();
  const range = from <= to ? { from, to } : { from: to, to: from };
  const filtered = txns.filter(t => String(t.date || '').slice(0, 10) >= range.from && String(t.date || '').slice(0, 10) <= range.to);
  const report = buildInventoryReport(filtered, products, { granularity: options?.granularity || 'daily', from: range.from, to: range.to });
  return { type: 'inventory', granularity: options?.granularity || 'daily', ...range, ...report };
}

// ============ MASTER PRD PHASE 7 — DASHBOARD, REPORTS & BUSINESS ANALYTICS (v2.69.0) ============
// Pure report builders (same pattern as buildInventoryReport, v2.62.0): they
// consume ALREADY-LOADED rows — no extra IndexedDB pass, no schema change, no
// store write. Money figures reuse the canonical definitions (STOCK_IN rows
// for purchase money, isRevenueSale + FIFO snapshot cost for sales money) so
// a Phase-7 report can never disagree with the existing surfaces.

export interface PurchaseSupplierRow {
  /** Supplier name as written on the STOCK_IN row ('' = manual stock-in
   *  without a supplier — the UI renders it as a dash). */
  supplier: string;
  entries: number;
  qty: number;
  value: number;
  /** Latest purchase date of this supplier (local YYYY-MM-DD). */
  lastDate: string;
  /** Distinct products bought from this supplier in the period. */
  products: number;
}

export interface PurchaseProductRow {
  productId: string;
  name: string;
  qty: number;
  value: number;
  /** Distinct suppliers this product was bought from in the period. */
  suppliers: number;
}

export interface PurchaseDayRow {
  date: string;
  entries: number;
  qty: number;
  value: number;
}

export interface PurchaseAnalytics {
  supplierRows: PurchaseSupplierRow[];
  productRows: PurchaseProductRow[];
  dayRows: PurchaseDayRow[];
  totals: { entries: number; qty: number; value: number; suppliers: number; products: number };
}

/**
 * Master PRD Phase 7 — supplier/product/date-wise purchase analytics.
 * Consumes the period's STOCK_IN rows (the canonical purchase feed: GRN
 * receiving, manual stock-in, approved corrections and bill-cancel reversal
 * rows are ALL physical arrivals). `value` = the row's booked totalAmount
 * (qty × unitPrice at row time), never recomputed from today's prices.
 */
export function buildPurchaseAnalytics(txns: Transaction[]): PurchaseAnalytics {
  const sup = new Map<string, PurchaseSupplierRow & { _set: Set<string> }>();
  const prod = new Map<string, PurchaseProductRow & { _set: Set<string> }>();
  const day = new Map<string, PurchaseDayRow>();

  for (const t of txns) {
    if (t.type !== 'STOCK_IN') continue;
    const qty = Math.max(0, Math.floor(Number(t.quantity) || 0));
    const value = Number(t.totalAmount) || 0;
    const date = String(t.date || '').slice(0, 10);
    const supplier = String(t.supplier || '').trim();

    let s = sup.get(supplier);
    if (!s) {
      s = { supplier, entries: 0, qty: 0, value: 0, lastDate: '', products: 0, _set: new Set() };
      sup.set(supplier, s);
    }
    s.entries += 1;
    s.qty += qty;
    s.value += value;
    if (date && date > s.lastDate) s.lastDate = date;
    s._set.add(t.productId);

    let p = prod.get(t.productId);
    if (!p) {
      p = { productId: t.productId, name: t.product?.name || '—', qty: 0, value: 0, suppliers: 0, _set: new Set() };
      prod.set(t.productId, p);
    }
    p.qty += qty;
    p.value += value;
    p._set.add(supplier);

    if (date) {
      let d = day.get(date);
      if (!d) {
        d = { date, entries: 0, qty: 0, value: 0 };
        day.set(date, d);
      }
      d.entries += 1;
      d.qty += qty;
      d.value += value;
    }
  }

  const supplierRows = [...sup.values()]
    .map(({ _set, ...r }) => ({ ...r, products: _set.size }))
    .sort((a, b) => b.value - a.value || b.qty - a.qty || a.supplier.localeCompare(b.supplier));
  const productRows = [...prod.values()]
    .map(({ _set, ...r }) => ({ ...r, suppliers: _set.size }))
    .sort((a, b) => b.value - a.value || b.qty - a.qty || a.name.localeCompare(b.name));
  const dayRows = [...day.values()].sort((a, b) => b.date.localeCompare(a.date));

  return {
    supplierRows,
    productRows,
    dayRows,
    totals: {
      entries: supplierRows.reduce((s, r) => s + r.entries, 0),
      qty: supplierRows.reduce((s, r) => s + r.qty, 0),
      value: supplierRows.reduce((s, r) => s + r.value, 0),
      suppliers: supplierRows.length,
      products: productRows.length,
    },
  };
}

export interface StaffSalesRow {
  /** Acting user's display name from the SELL row (createdBy). '' = legacy
   *  rows sold before staff attribution existed — the UI renders a dash. */
  name: string;
  salesCount: number;
  qty: number;
  revenue: number;
  cost: number;
  profit: number;
}

export interface StaffSalesReport {
  rows: StaffSalesRow[];
  totals: { salesCount: number; qty: number; revenue: number; cost: number; profit: number; staff: number };
}

/**
 * Master PRD Phase 7 — sales attribution (createdBy). Consumes the period's
 * transactions; only revenue-side rows (isRevenueSale) count, so
 * cancelled/draft/correction rows can never inflate a staff member's sales.
 * QTY AND COST ARE SIGNED (same convention as the sales/profit tab): a
 * return-credit SELL row (quantity −q, total −credit, FIFO snapshot cost)
 * carries its own createdBy, so each staff member's NET revenue/profit here
 * reconciles EXACTLY with the canonical surfaces — the grand total can never
 * disagree with the sales report.
 */
export function buildStaffSalesReport(txns: Transaction[], products: Product[], liveReturnIds?: ReadonlySet<string>): StaffSalesReport {
  // ⚡ v2.80.0 perf — O(1) cost lookups inside the per-txn aggregation loop.
  const prodCostById = productCostMap(products);
  const byStaff = new Map<string, StaffSalesRow>();
  for (const t of txns) {
    // v2.79.0: orphaned return credits stop feeding staff revenue/profit too.
    if (!isRevenueSale(t) || isDeletedReturnCredit(t, liveReturnIds ?? EMPTY_RETURN_ID_SET)) continue;
    const name = String(t.createdBy || '').trim();
    const q = Math.floor(Number(t.quantity) || 0);
    const revenue = Number(t.totalAmount) || 0;
    const cost = q * txnCostBasis(t, prodCostById);
    let row = byStaff.get(name);
    if (!row) {
      row = { name, salesCount: 0, qty: 0, revenue: 0, cost: 0, profit: 0 };
      byStaff.set(name, row);
    }
    row.salesCount += 1;
    row.qty += q;
    row.revenue += revenue;
    row.cost += cost;
    row.profit += revenue - cost;
  }
  const rows = [...byStaff.values()].sort((a, b) => b.revenue - a.revenue || b.qty - a.qty || a.name.localeCompare(b.name));
  return {
    rows,
    totals: {
      salesCount: rows.reduce((s, r) => s + r.salesCount, 0),
      qty: rows.reduce((s, r) => s + r.qty, 0),
      revenue: rows.reduce((s, r) => s + r.revenue, 0),
      cost: rows.reduce((s, r) => s + r.cost, 0),
      profit: rows.reduce((s, r) => s + r.profit, 0),
      staff: rows.length,
    },
  };
}

export interface ReturnMethodRow {
  method: ReturnRefundMethod;
  count: number;
  /** Σ refundTotal of the records settled this way. */
  credit: number;
  /** Σ refundCash — the money that actually went back to the customer. */
  cashBack: number;
  /** Σ dueCredit — credit that settled an outstanding due. */
  dueCredit: number;
  /** Σ exchangeCredit — credit applied as the exchange bill's discount. */
  exchangeCredit: number;
}

export interface ReturnReasonRow {
  reason: string;
  count: number;
  qty: number;
  credit: number;
}

export interface ReturnProductRow {
  productId: string;
  name: string;
  qty: number;
  credit: number;
}

export interface ReturnAnalytics {
  kindCounts: { return: number; exchange: number };
  /** Records dated today (local) — feeds the dashboard tile. */
  todayCount: number;
  todayCredit: number;
  conditionCounts: { good: number; damaged: number; defective: number };
  creditTotal: number;
  refundCashTotal: number;
  dueCreditTotal: number;
  exchangeCreditTotal: number;
  methodRows: ReturnMethodRow[];
  reasonRows: ReturnReasonRow[];
  productRows: ReturnProductRow[];
}

/**
 * Master PRD Phase 7 — return/exchange analytics. Consumes the period's
 * returnExchange records (append-only credit notes; pass the pre-filtered
 * list — listReturnExchangesOffline already sorts newest-first). Every Σ
 * here mirrors what the ledger booked: creditTotal = refundCashTotal +
 * dueCreditTotal + exchangeCreditTotal + exchange-leftover refunds.
 */
export function buildReturnAnalytics(records: ReturnExchange[]): ReturnAnalytics {
  const today = localDateStr();
  const methods = new Map<ReturnRefundMethod, ReturnMethodRow>();
  const reasons = new Map<string, ReturnReasonRow>();
  const prods = new Map<string, ReturnProductRow>();
  const out: ReturnAnalytics = {
    kindCounts: { return: 0, exchange: 0 },
    todayCount: 0,
    todayCredit: 0,
    conditionCounts: { good: 0, damaged: 0, defective: 0 },
    creditTotal: 0,
    refundCashTotal: 0,
    dueCreditTotal: 0,
    exchangeCreditTotal: 0,
    methodRows: [],
    reasonRows: [],
    productRows: [],
  };

  for (const r of records) {
    const created = dayOfIsoLocal(r.createdAt || '');
    if (created === today) {
      out.todayCount += 1;
      out.todayCredit += Number(r.refundTotal) || 0;
    }
    if (r.kind === 'exchange') out.kindCounts.exchange += 1;
    else out.kindCounts.return += 1;

    out.creditTotal += Number(r.refundTotal) || 0;
    out.refundCashTotal += Number(r.refundCash) || 0;
    out.dueCreditTotal += Number(r.dueCredit) || 0;
    out.exchangeCreditTotal += Number(r.exchangeCredit) || 0;

    let m = methods.get(r.refundMethod);
    if (!m) {
      m = { method: r.refundMethod, count: 0, credit: 0, cashBack: 0, dueCredit: 0, exchangeCredit: 0 };
      methods.set(r.refundMethod, m);
    }
    m.count += 1;
    m.credit += Number(r.refundTotal) || 0;
    m.cashBack += Number(r.refundCash) || 0;
    m.dueCredit += Number(r.dueCredit) || 0;
    m.exchangeCredit += Number(r.exchangeCredit) || 0;

    for (const line of r.lines || []) {
      const cond = line.condition === 'good' || line.condition === 'damaged' || line.condition === 'defective' ? line.condition : null;
      if (cond) out.conditionCounts[cond] += Math.max(0, Math.floor(Number(line.quantity) || 0));

      const reason = String(line.reason || '').trim();
      if (reason) {
        let rr = reasons.get(reason);
        if (!rr) {
          rr = { reason, count: 0, qty: 0, credit: 0 };
          reasons.set(reason, rr);
        }
        rr.count += 1;
        rr.qty += Math.max(0, Math.floor(Number(line.quantity) || 0));
        rr.credit += Number(line.refundTotal) || 0;
      }

      let pr = prods.get(line.productId);
      if (!pr) {
        pr = { productId: line.productId, name: line.productName || '—', qty: 0, credit: 0 };
        prods.set(line.productId, pr);
      }
      pr.qty += Math.max(0, Math.floor(Number(line.quantity) || 0));
      pr.credit += Number(line.refundTotal) || 0;
    }
  }

  out.methodRows = [...methods.values()].sort((a, b) => b.count - a.count || b.credit - a.credit);
  out.reasonRows = [...reasons.values()].sort((a, b) => b.count - a.count || b.credit - a.credit);
  out.productRows = [...prods.values()].sort((a, b) => b.qty - a.qty || b.credit - a.credit);
  return out;
}

// ============ PROFILE (Local) ============

export async function getProfileOffline(userId: string) {
  const user = await getLocalUser(userId);
  return user ? { user } : null;
}

export async function updateProfileOffline(id: string, updates: { name?: string; shopName?: string; language?: string; theme?: string }) {
  const user = await updateLocalUser(id, updates);
  return { user };
}

// ============ SERVICE TRANSACTIONS (Local) ============

export async function getServiceTransactionsOffline(userId: string, options?: { categoryType?: ServiceCategoryType; from?: string; to?: string }): Promise<ServiceTransaction[]> {
  let localTxns = await offlineServiceTransactions.getAll(userId);

  if (options?.categoryType) localTxns = localTxns.filter(t => t.categoryType === options.categoryType);
  if (options?.from) localTxns = localTxns.filter(t => t.date >= options.from!);
  if (options?.to) localTxns = localTxns.filter(t => t.date <= options.to!);

  return localTxns
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
    .map(t => stripSync<ServiceTransaction>(t));
}

export async function createServiceTransactionOffline(data: {
  categoryType: ServiceCategoryType;
  transactionType: 'income' | 'expense';
  amount: number;
  purpose: string;
  userId: string;
}): Promise<{ serviceTransaction: ServiceTransaction }> {
  const amount = Number(data.amount);
  if (!Number.isFinite(amount) || amount <= 0) throw new Error('Amount must be greater than 0');
  if (!data.purpose.trim()) throw new Error('Purpose is required');

  const now = new Date().toISOString();
  const serviceTransaction = {
    id: generateRecordId(),
    userId: data.userId,
    categoryType: data.categoryType,
    transactionType: data.transactionType,
    amount,
    purpose: data.purpose.trim(),
    date: localDateStr(),
    createdAt: now,
    updatedAt: now,
  };

  await offlineServiceTransactions.put({
    ...serviceTransaction,
    _synced: Date.now(),
    _dirty: Date.now(),
  });

  notifyLocalDataChanged(data.userId);
  return { serviceTransaction };
}

export async function deleteServiceTransactionOffline(id: string, userId: string): Promise<{ success: boolean }> {
  // Ownership check — ignore requests for rows belonging to another account.
  const db = await getOfflineDB();
  const row = await db.get('serviceTransactions', id);
  if (!row || (userId && row.userId !== userId)) throw new Error('Not found');
  await offlineServiceTransactions.delete(id);
  await recordPendingDelete('serviceTransactions', id, userId);
  notifyLocalDataChanged(userId);
  return { success: true };
}

// ============ BILLS (e-Bill / Invoice) ============

const DEFAULT_BILLING_SETTINGS: Omit<BillingSettings, 'userId' | 'updatedAt'> = {
  shopName: 'PS TELECOM',
  proprietorName: 'Avijit Maity & Brother',
  shopAddress: '',
  shopPhone: '',
  gstNumber: '',
  gstEnabled: false,
  gstRate: 18,
  gstMode: 'inclusive', // entered amount = final amount (shop owner's requested behaviour)
  defaultDiscountPercent: 0,
  upiId: '',
  signatureDataUrl: '',
  qrCodeDataUrl: '',
  billPrefix: 'PS',
  thankYouNote: 'Thank you for your business!',
  termsText: '',
  bankName: '',   // invoice "Our Bank Details" box (v2.42.0)
  bankBranch: '',
  bankAccountNo: '',
  bankIfsc: '',
  adminPin: '9732881732', // admin panel security PIN (change in Bill Settings)
  billTemplate: 'royal-gold', // receipt style (v2.31.0)
  thermalWidthMm: 58,         // thermal printer paper width
};

export async function getBillingSettingsOffline(userId: string): Promise<BillingSettings> {
  const db = await getOfflineDB();
  const existing = await db.get('billingSettings', userId);
  if (existing) {
    return {
      // v2.35.0 audit: defaults FIRST — an old synced row missing newer fields
      // (proprietorName, gstNumber, billTemplate, …) must not hand out
      // undefined to code that calls .trim() or renders controlled inputs.
      ...DEFAULT_BILLING_SETTINGS,
      ...existing,
      gstMode: normalizeGstMode(existing.gstMode),
      // v2.31.0 additive fields — old synced rows lack them; normalize instead
      // of mutating the stored row (keeps _sv/_dirty sync bookkeeping intact).
      billTemplate: BILL_TEMPLATE_IDS.includes(existing.billTemplate as BillTemplateId)
        ? (existing.billTemplate as BillTemplateId)
        : 'royal-gold',
      thermalWidthMm: existing.thermalWidthMm === 80 ? 80 : 58,
    };
  }
  return {
    ...DEFAULT_BILLING_SETTINGS,
    userId,
    updatedAt: new Date().toISOString(),
  };
}

export async function saveBillingSettingsOffline(userId: string, updates: Partial<Omit<BillingSettings, 'userId' | 'updatedAt'>>): Promise<BillingSettings> {
  const current = await getBillingSettingsOffline(userId);
  const next: BillingSettings & { _synced?: number; _dirty?: number } = {
    ...current,
    ...updates,
    // Never allow blank shop name — bill header must always render
    shopName: (updates.shopName ?? current.shopName).trim() || DEFAULT_BILLING_SETTINGS.shopName,
    gstRate: clampNumber(updates.gstRate ?? current.gstRate, 0, 100),
    gstMode: normalizeGstMode(updates.gstMode ?? current.gstMode),
    defaultDiscountPercent: clampNumber(updates.defaultDiscountPercent ?? current.defaultDiscountPercent, 0, 100),
    adminPin: (updates.adminPin ?? current.adminPin ?? '').replace(/\D/g, '').slice(0, 12) || '9732881732',
    userId,
    updatedAt: new Date().toISOString(),
    // v2.45.1 audit fix: settings edits must be dirty — the sync pull path
    // honours this guard, otherwise an un-pushed edit is overwritten by a
    // concurrent cloud copy of the same row.
    _synced: Date.now(),
    _dirty: Date.now(),
  };
  const db = await getOfflineDB();
  await db.put('billingSettings', next);
  notifyLocalDataChanged(userId);
  return next;
}

function clampNumber(value: number, min: number, max: number): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return min;
  return Math.min(max, Math.max(min, num));
}

/**
 * Generates the next sequential bill number: PREFIX-YYMM-0001.
 * Runs against rows already fetched inside the SAME transaction that will save
 * the new bill (no read-then-write race), and skips any number that is already
 * taken (e.g. numbers that arrived via a restore/import) so duplicates are
 * impossible.
 */
function nextBillNumberFromRows(
  bills: OfflineDBSchema['bills']['value'][],
  prefix: string
): string {
  const now = new Date();
  const yy = String(now.getFullYear()).slice(-2);
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const monthPrefix = `${prefix}-${yy}${mm}-`;
  let maxSeq = 0;
  const taken = new Set<string>();
  for (const b of bills) {
    if (typeof b.billNumber === 'string' && b.billNumber.startsWith(monthPrefix)) {
      taken.add(b.billNumber);
      const seq = parseInt(b.billNumber.slice(monthPrefix.length), 10);
      if (Number.isFinite(seq) && seq > maxSeq) maxSeq = seq;
    }
  }
  let seq = maxSeq + 1;
  let candidate = `${monthPrefix}${String(seq).padStart(4, '0')}`;
  while (taken.has(candidate)) {
    seq += 1;
    candidate = `${monthPrefix}${String(seq).padStart(4, '0')}`;
  }
  return candidate;
}

/** v2.43.0 — per-bill GST invoice number in the user's spec format
 *  `PS-DDMMYYYY-N` (example PS-08112026-1): the prefix comes from Bill
 *  Settings, the date key is the BILL's local date, and `-N` is a sequence
 *  that increments per calendar day so every bill gets its own number.
 *  Allocation is collision-checked inside the same atomic IndexedDB
 *  transaction as the bill save, so a double-tap can never mint two equal
 *  invoice numbers. */
function nextInvoiceNumberFromRows(
  bills: OfflineDBSchema['bills']['value'][],
  prefix: string,
  dateStr: string
): string {
  // dateStr is YYYY-MM-DD (local) → DDMMYYYY
  const parts = dateStr.split('-');
  const dayKey = parts.length === 3 ? `${parts[2]}${parts[1]}${parts[0]}` : dateStr.replace(/\D/g, '');
  const dayPrefix = `${prefix}-${dayKey}-`;
  let maxSeq = 0;
  const taken = new Set<string>();
  for (const b of bills) {
    const inv = typeof b.invoiceNumber === 'string' ? b.invoiceNumber : '';
    if (inv.startsWith(dayPrefix)) {
      taken.add(inv);
      const seq = parseInt(inv.slice(dayPrefix.length), 10);
      if (Number.isFinite(seq) && seq > maxSeq) maxSeq = seq;
    }
  }
  let seq = maxSeq + 1;
  let candidate = `${dayPrefix}${seq}`;
  while (taken.has(candidate)) {
    seq += 1;
    candidate = `${dayPrefix}${seq}`;
  }
  return candidate;
}

/** v2.43.0 — unique 10-digit Order ID per bill (user spec: every bill gets
 *  its own 10-digit order id). Random 10-digit number, collision-checked
 *  against every existing row inside the same atomic transaction. */
function nextOrderIdFromRows(bills: OfflineDBSchema['bills']['value'][]): string {
  const taken = new Set<string>();
  for (const b of bills) {
    if (typeof b.orderId === 'string' && b.orderId) taken.add(b.orderId);
  }
  for (let attempt = 0; attempt < 40; attempt++) {
    // 1000000000..9999999999 — always exactly 10 digits, never a leading 0
    const candidate = String(Math.floor(1e9 + Math.random() * 9e9));
    if (!taken.has(candidate)) return candidate;
  }
  // Astronomically unlikely fallback: time-derived 10-digit value.
  let t = Date.now() % 10_000_000_000;
  while (taken.has(String(t).padStart(10, '0'))) t = (t + 1) % 10_000_000_000;
  return String(t).padStart(10, '0');
}

export async function createBillOffline(data: {
  userId: string;
  transactionId: string;
  productId: string;
  productName: string;
  quantity: number;
  unitPrice: number;
  /** Serial(s) the customer bought — printed on the receipt under the item. */
  soldSerials?: string[];
  customerName?: string;
  customerMobile?: string;
  /** Optional address line — printed in the Bill-To box (v2.25). */
  customerAddress?: string;
  discountType?: 'amount' | 'percent';
  discountValue?: number;
  paymentMethod?: PaymentMethod;
  paidAmount?: number;
  note?: string;
  date?: string;
}): Promise<{ bill: Bill }> {
  const qty = Math.floor(Number(data.quantity));
  if (!Number.isFinite(qty) || qty <= 0) throw new Error('Quantity must be a positive whole number');
  const unitPrice = Number(data.unitPrice);
  if (!Number.isFinite(unitPrice) || unitPrice < 0) throw new Error('Price cannot be negative');

  const settings = await getBillingSettingsOffline(data.userId);

  // Resolve the product's CATEGORY so the invoice can print it under the
  // item name ("bill e category ashe"). A missing product/category (e.g.
  // a transaction pointing at data deleted long ago) simply skips the line.
  let categoryName = '';
  try {
    const db = await getOfflineDB();
    const prod = await db.get('products', data.productId);
    if (prod && prod.userId === data.userId && prod.categoryId) {
      const cat = await db.get('categories', prod.categoryId);
      if (cat && cat.userId === data.userId) categoryName = String(cat.name || '').trim();
    }
  } catch { /* category is cosmetic — never block the bill */ }

  const discountType = data.discountType === 'percent' ? 'percent' : 'amount';
  let discountValue = Math.max(0, Number(data.discountValue ?? 0) || 0);
  const subtotal = round2(qty * unitPrice);

  let discountAmount = 0;
  if (discountType === 'percent') {
    discountValue = clampNumber(discountValue, 0, 100);
    discountAmount = round2((subtotal * discountValue) / 100);
  } else {
    discountAmount = round2(Math.min(discountValue, subtotal));
  }

  const gstEnabled = !!settings.gstEnabled && !!settings.gstNumber.trim() && settings.gstRate > 0;
  const gstMode = normalizeGstMode(settings.gstMode);
  const afterDiscount = round2(subtotal - discountAmount);
  const breakup = gstEnabled
    ? computeGst(afterDiscount, settings.gstRate, gstMode)
    : { taxable: afterDiscount, gstAmount: 0, cgst: 0, sgst: 0, total: afterDiscount };
  const total = breakup.total;

  const paymentMethod: PaymentMethod = data.paymentMethod ?? 'cash';
  let paidAmount = data.paidAmount === undefined ? total : Math.max(0, Number(data.paidAmount) || 0);
  if (paymentMethod === 'due') paidAmount = 0;
  paidAmount = round2(Math.min(paidAmount, total));
  const dueAmount = round2(total - paidAmount);

  const now = new Date().toISOString();

  // Atomic bill creation: the duplicate-transaction guard, the bill-number
  // allocation and the save run inside ONE IndexedDB transaction, so a
  // double-tap or racing call can never mint two bills for one stock-out
  // transaction or allocate the same number twice.
  // v2.54.0 audit — the tx now also covers the LINKED transaction: a bill
  // created with a discount used to leave the stock-out transaction at its
  // full pre-discount total, so every profit surface (Profit tab, dashboard,
  // day drill-down, reports) counted revenue the customer never paid — the
  // profit calculator overstated profit by exactly the discount amount
  // (₹150 sale − ₹20 discount = ₹130 collected, profit still showed ₹150 −
  // cost). The sale row is now restated to the after-discount revenue
  // (pre-GST, same basis cart SELL rows use) inside the same atomic tx.
  const db = await getOfflineDB();
  // v2.68.0 Phase 6 — the registry rides in the tx: the bill context (bill id
  // + number) lands on the sold units' registry rows atomically.
  const tx = db.transaction(['bills', 'transactions', 'serialItems'], 'readwrite');
  const billsOs = tx.objectStore('bills');
  const txnsOs = tx.objectStore('transactions');
  const serialItemsStore = tx.objectStore('serialItems');
  const existingBills = await billsOs.index('by-userId').getAll(data.userId);

  // v2.48.0 audit fix: cart bills store EVERY cart-line txn id in
  // `transactionIds[]` (only [0] is mirrored into `transactionId`). The old
  // guard missed the array, so a sibling cart line could still be billed
  // again — a second full bill for the same goods.
  const dupe = existingBills.find(
    b =>
      b.transactionId === data.transactionId ||
      (Array.isArray(b.transactionIds) && b.transactionIds.includes(data.transactionId))
  );
  if (dupe) throw new Error('A bill already exists for this transaction');

  const billNumber = nextBillNumberFromRows(existingBills, settings.billPrefix.trim() || 'PS');
  // v2.43.0 — per-bill invoice number (PS-DDMMYYYY-N) + unique 10-digit Order ID
  const date = data.date || localDateStr();
  const invoiceNumber = nextInvoiceNumberFromRows(existingBills, settings.billPrefix.trim() || 'PS', date);
  const orderId = nextOrderIdFromRows(existingBills);

  const bill: OfflineDBSchema['bills']['value'] = {
    id: generateRecordId(),
    userId: data.userId,
    billNumber,
    invoiceNumber,
    orderId,
    customerName: (data.customerName ?? '').trim() || 'Walk-in Customer',
    customerMobile: (data.customerMobile ?? '').replace(/[^\d+]/g, ''),
    ...((data.customerAddress ?? '').trim() ? { customerAddress: (data.customerAddress ?? '').trim() } : {}),
    items: [
      {
        productId: data.productId,
        name: data.productName,
        ...(categoryName ? { categoryName } : {}),
        quantity: qty,
        unitPrice,
        total: subtotal,
        ...(data.soldSerials?.length ? { serialNumbers: normalizeSerialList(data.soldSerials) } : {}),
      },
    ],
    subtotal,
    discountValue,
    discountType,
    discountAmount,
    gstEnabled,
    gstRate: gstEnabled ? settings.gstRate : 0,
    gstAmount: breakup.gstAmount,
    ...(gstEnabled
      ? { gstMode, taxableValue: breakup.taxable, cgstAmount: breakup.cgst, sgstAmount: breakup.sgst }
      : {}),
    total,
    paymentMethod,
    paidAmount,
    dueAmount,
    note: (data.note ?? '').trim(),
    transactionId: data.transactionId,
    // v2.47.0 audit: uniform id list (single-line bill → exactly one id) so
    // the cash book and profit surfaces can trust the set without legacy
    // special-casing.
    transactionIds: [data.transactionId],
    // v2.61.0 Phase 8 (owner D7.2): every NEW bill carries an explicit
    // lifecycle stamp — it decodes as a live, cancellable bill.
    billStatus: 'confirmed' as const,
    date,
    shopSnapshot: {
      name: settings.shopName,
      proprietorName: settings.proprietorName,
      address: settings.shopAddress,
      phone: settings.shopPhone,
      gstNumber: settings.gstNumber,
    },
    createdAt: now,
    updatedAt: now,
    // v2.47.0 audit: stamp dirty at creation — without it the row's only
    // lost-update guard (_dirty > 0) didn't exist until the pull echo
    // stamped it, leaving a push→pull-failure window where a concurrent
    // cloud row could overwrite this bill.
    _synced: Date.now(),
    _dirty: Date.now(),
  };

  void billsOs.put(bill);

  // v2.54.0 audit — restate the linked sale to the after-discount revenue so
  // profit math matches what the customer actually paid. Only a live,
  // uncorrected, un-voided sale row is touched; anything else (legacy
  // imports, missing row, other user's row) is left untouched — the bill is
  // still created.
  if (discountAmount > 0) {
    const linkedTxn = await txnsOs.get(data.transactionId) as
      | OfflineDBSchema['transactions']['value']
      | undefined;
    if (
      linkedTxn &&
      linkedTxn.userId === data.userId &&
      isSaleType(linkedTxn.type) &&
      !linkedTxn.correction &&
      !linkedTxn.billDeleted
    ) {
      // FIFO cost snapshot (linkedTxn.product) stays EXACTLY as captured —
      // only the revenue side is restated (pre-GST, like cart SELL rows).
      void txnsOs.put({
        ...linkedTxn,
        totalAmount: afterDiscount,
        unitPrice: qty > 0 ? round2(afterDiscount / qty) : linkedTxn.unitPrice,
        _synced: Date.now(),
        _dirty: Date.now(),
      });
    }
  }

  // v2.68.0 Phase 6 — the single-sale path's sold serials get their invoice
  // context on the registry rows (same atomic tx as the bill).
  if (data.soldSerials?.length) {
    await markSerialItemsSoldInTx(serialItemsStore, data.userId, data.soldSerials, {
      billId: bill.id,
      billNumber,
    });
  }
  await tx.done;

  notifyLocalDataChanged(data.userId);
  return { bill: bill as unknown as Bill };
}

/**
 * CART CHECKOUT (v2.25) — sells EVERY cart line in ONE atomic IndexedDB
 * transaction: all products are validated first (existence, ownership,
 * stock, serials — including duplicate-serial checks ACROSS lines), then
 * one SELL transaction is written per product and a single multi-item bill
 * is minted. Either the whole cart lands or nothing does — a mid-cart
 * failure can never leave half the stock sold with no bill.
 */
export async function createCartBillOffline(data: {
  userId: string;
  entries: Array<{
    productId: string;
    quantity: number;
    unitPrice: number;
    /** Serial(s) of THIS line — required when the product tracks serials. */
    soldSerials?: string[];
  }>;
  customerName?: string;
  customerMobile?: string;
  customerAddress?: string;
  paymentMethod?: PaymentMethod;
  /** Partial payment at checkout — undefined/'' = full cash; 'due' method forces 0. */
  paidAmount?: number;
  note?: string;
  date?: string;
  /** v2.69.0 PRD Phase 7 — sales attribution: the acting user's display name
   *  stamped onto every SELL row this checkout mints (staff reports read it).
   *  Additive optional — legacy callers omit it, rows decode byte-identical. */
  createdBy?: string;
}): Promise<{ bill: Bill }> {
  if (!data.entries.length) throw new Error('Cart is empty');

  const entries = data.entries.map((e) => ({
    productId: String(e.productId),
    quantity: Math.floor(Number(e.quantity)),
    unitPrice: Number(e.unitPrice) || 0,
    soldSerials: normalizeSerialList(e.soldSerials),
  }));
  for (const e of entries) {
    if (!Number.isFinite(e.quantity) || e.quantity <= 0) throw new Error('Quantity must be a positive whole number');
    if (!Number.isFinite(e.unitPrice) || e.unitPrice < 0) throw new Error('Price cannot be negative');
  }
  // The same physical unit can never appear on two cart lines.
  const seenSerial = new Set<string>();
  for (const e of entries) {
    for (const s of e.soldSerials) {
      const k = s.toLowerCase();
      if (seenSerial.has(k)) throw new Error(`Serial "${s}" is selected more than once`);
      seenSerial.add(k);
    }
  }

  const settings = await getBillingSettingsOffline(data.userId);

  // ---- validate EVERYTHING before a single byte is written ----
  const db = await getOfflineDB();
  const now = new Date().toISOString();

  const prods = new Map<string, OfflineDBSchema['products']['value']>();
  const catNames = new Map<string, string>();
  const byProduct = new Map<string, typeof entries>();
  for (const e of entries) {
    const list = byProduct.get(e.productId) || [];
    list.push(e);
    byProduct.set(e.productId, list);
  }

  for (const [productId, lines] of byProduct) {
    const product = await db.get('products', productId);
    if (!product) throw new Error('Product not found');
    if (product.userId !== data.userId) throw new Error('Product not found');
    const totalQty = lines.reduce((s, e) => s + e.quantity, 0);
    if (product.quantity < totalQty) {
      throw new Error(`Insufficient stock — ${product.name}: only ${product.quantity} left`);
    }
    const inStock = normalizeSerialList(product.serialNumbers);
    const stockSet = new Set(inStock.map((s) => s.toLowerCase()));
    const requested = lines.flatMap((e) => e.soldSerials);
    for (const s of requested) {
      if (!stockSet.has(s.toLowerCase())) {
        throw new Error(`Serial "${s}" is not in stock for this product`);
      }
    }
    if (inStock.length > 0 && requested.length !== Math.min(totalQty, inStock.length)) {
      throw new Error(`Select serial numbers for ${product.name}`);
    }
    if (product.categoryId) {
      const cat = await db.get('categories', product.categoryId);
      if (cat && cat.userId === data.userId && String(cat.name || '').trim()) {
        catNames.set(productId, String(cat.name).trim());
      }
    }
    prods.set(productId, product);
  }

  const gstEnabled = !!settings.gstEnabled && !!settings.gstNumber.trim() && settings.gstRate > 0;
  const gstMode = normalizeGstMode(settings.gstMode);

  // ---- ONE atomic transaction: transactions + products + bills together ----
  // v2.68.0 Phase 6 — serialItems rides in the tx (sold units' registry rows
  // get the invoice context atomically).
  const tx = db.transaction(['transactions', 'products', 'bills', 'serialItems'], 'readwrite');
  const transactionsStore = tx.objectStore('transactions');
  const productsStore = tx.objectStore('products');
  const billsOs = tx.objectStore('bills');
  const serialItemsStore = tx.objectStore('serialItems');

  const items: BillItem[] = [];
  const createdTxnIds: string[] = [];
  const date = data.date || localDateStr();
  const touched = new Map<string, OfflineDBSchema['products']['value']>();

  for (const [productId, lines] of byProduct) {
    // v2.35.0 audit: RE-READ inside the write tx. The pre-validation pass read
    // a snapshot — a concurrent checkout/stock op could change the row between
    // validation and commit (lost update → stock corruption). Re-validate
    // against the fresh row or abort the whole atomic tx.
    const fresh = (await productsStore.get(productId)) as
      | OfflineDBSchema['products']['value']
      | undefined;
    if (!fresh || fresh.userId !== data.userId) throw new Error('Product not found');
    const freshQty = lines.reduce((s, e) => s + e.quantity, 0);
    if (fresh.quantity < freshQty) {
      throw new Error(`Insufficient stock — ${fresh.name}: only ${fresh.quantity} left`);
    }
    const freshStock = new Set(normalizeSerialList(fresh.serialNumbers).map((x) => x.toLowerCase()));
    for (const sl of lines.flatMap((e) => e.soldSerials)) {
      if (!freshStock.has(sl.toLowerCase())) {
        throw new Error(`Serial "${sl}" is not in stock for this product`);
      }
    }
    const product = fresh;
    let remaining = normalizeSerialList(product.serialNumbers);
    // v2.52.0 audit (correctness): the FIFO history is read once up front for
    // perf, but SELL rows DO consume lots during the replay — giving every
    // line of the same product the same pristine queue priced lines 2..n at
    // lots line 1 already consumed (lots 10@₹100 + 10@₹200, cart 10+10 →
    // both lines costed ₹100/unit, profit overstated). Each minted SELL row
    // is now appended to the shared history before the next line's cost is
    // computed, so the replay carries consumption across sibling lines.
    const fifoHistory = await transactionsStore.index('by-userId').getAll(data.userId);
    for (const e of lines) {
      const fifoUnitCost = computeFifoUnitCost(product, fifoHistory, e.quantity);
      const lineTotal = round2(e.quantity * e.unitPrice);

      const row: OfflineDBSchema['transactions']['value'] = {
        id: generateRecordId(),
        productId,
        type: 'SELL',
        quantity: e.quantity,
        unitPrice: e.unitPrice,
        totalAmount: lineTotal,
        date,
        userId: data.userId,
        createdAt: now,
        ...(data.createdBy ? { createdBy: String(data.createdBy).trim().slice(0, 100) } : {}),
        product: {
          id: product.id,
          name: product.name,
          purchasePrice: fifoUnitCost,
          sellingPrice: product.sellingPrice,
        },
        _synced: Date.now(),
        _dirty: Date.now(),
      };
      void transactionsStore.put(row);
      createdTxnIds.push(row.id);
      // The new SELL row now exists for FIFO purposes — sibling lines of the
      // same product must replay through its consumption.
      fifoHistory.push(row);

      items.push({
        productId,
        name: product.name,
        ...(catNames.get(productId) ? { categoryName: catNames.get(productId) } : {}),
        quantity: e.quantity,
        unitPrice: e.unitPrice,
        total: lineTotal,
        ...(e.soldSerials.length ? { serialNumbers: e.soldSerials } : {}),
      });
    }

    // stock + serial bookkeeping for this product (all its lines at once)
    const totalQty = lines.reduce((s, e) => s + e.quantity, 0);
    const soldSerials = lines.flatMap((e) => e.soldSerials);
    if (soldSerials.length) {
      remaining = remaining.filter((s) => !soldSerials.some((x) => x.toLowerCase() === s.toLowerCase()));
    }
    touched.set(productId, {
      ...product,
      quantity: product.quantity - totalQty,
      ...(soldSerials.length ? { serialNumbers: remaining, serialNumber: remaining[0] ?? '' } : {}),
      updatedAt: now,
      // v2.45.1 audit fix: stamp dirty — same lost-update class as single
      // sales; see createTransactionOffline.
      _synced: Date.now(),
      _dirty: Date.now(),
    });
  }
  for (const p of touched.values()) void productsStore.put(p);

  const subtotal = round2(items.reduce((s, it) => s + it.total, 0));
  const breakup = gstEnabled
    ? computeGst(subtotal, settings.gstRate, gstMode)
    : { taxable: subtotal, gstAmount: 0, cgst: 0, sgst: 0, total: subtotal };
  const total = breakup.total;

  const paymentMethod: PaymentMethod = data.paymentMethod ?? 'cash';
  // v2.37.0: checkout can pay PART of the total now — the rest lands in the
  // Due Book automatically (mirrors createBillOffline). 'due' = nothing paid.
  let paidAmount = data.paidAmount === undefined ? total : Math.max(0, Number(data.paidAmount) || 0);
  if (paymentMethod === 'due') paidAmount = 0;
  paidAmount = round2(Math.min(paidAmount, total));
  const dueAmount = round2(total - paidAmount);

  const existingBills = await billsOs.index('by-userId').getAll(data.userId);
  const billNumber = nextBillNumberFromRows(existingBills, settings.billPrefix.trim() || 'PS');
  // v2.43.0 — per-bill invoice number (PS-DDMMYYYY-N) + unique 10-digit Order ID
  const invoiceNumber = nextInvoiceNumberFromRows(existingBills, settings.billPrefix.trim() || 'PS', date);
  const orderId = nextOrderIdFromRows(existingBills);

  const bill: OfflineDBSchema['bills']['value'] = {
    id: generateRecordId(),
    userId: data.userId,
    billNumber,
    invoiceNumber,
    orderId,
    customerName: (data.customerName ?? '').trim() || 'Walk-in Customer',
    customerMobile: (data.customerMobile ?? '').replace(/[^\d+]/g, ''),
    ...((data.customerAddress ?? '').trim() ? { customerAddress: (data.customerAddress ?? '').trim() } : {}),
    items,
    subtotal,
    discountValue: 0,
    discountType: 'amount',
    discountAmount: 0,
    gstEnabled,
    gstRate: gstEnabled ? settings.gstRate : 0,
    gstAmount: breakup.gstAmount,
    ...(gstEnabled
      ? { gstMode, taxableValue: breakup.taxable, cgstAmount: breakup.cgst, sgstAmount: breakup.sgst }
      : {}),
    total,
    paymentMethod,
    paidAmount,
    dueAmount,
    note: (data.note ?? '').trim(),
    transactionId: createdTxnIds[0],
    // v2.47.0 audit fix: cart bills mint ONE SELL txn PER LINE — storing only
    // ids[0] made the cash book count every sibling line AGAIN as a
    // standalone sale (balance inflated by the extra line totals). All ids
    // now ride on the bill.
    transactionIds: [...createdTxnIds],
    // v2.61.0 Phase 8 (owner D7.2): every NEW bill carries an explicit
    // lifecycle stamp — it decodes as a live, cancellable bill.
    billStatus: 'confirmed' as const,
    shopSnapshot: {
      name: settings.shopName,
      proprietorName: settings.proprietorName,
      address: settings.shopAddress,
      phone: settings.shopPhone,
      gstNumber: settings.gstNumber,
    },
    date,
    createdAt: now,
    updatedAt: now,
    // v2.47.0 audit: dirty stamp at creation (see createBillOffline).
    _synced: Date.now(),
    _dirty: Date.now(),
  };
  void billsOs.put(bill);

  // v2.68.0 Phase 6 — every sold serial's registry row flips to 'sold' with
  // the invoice context, in the SAME atomic tx (an IMEI can never stay
  // 'available' in the registry while its unit left through this bill).
  const cartSoldSerials = entries.flatMap((e) => e.soldSerials);
  if (cartSoldSerials.length) {
    await markSerialItemsSoldInTx(serialItemsStore, data.userId, cartSoldSerials, {
      billId: bill.id,
      billNumber,
    });
  }

  // Commit — ANY failure above rolls back stock, serials, transactions and bill.
  await tx.done;

  notifyLocalDataChanged(data.userId);
  return { bill: bill as unknown as Bill };
}

export async function getBillsOffline(userId: string, options?: { from?: string; to?: string; search?: string; /** v2.61.0 Phase 8 — 'active' (default) hides drafts + cancelled bills from every money surface; the Bills register passes 'all' to show the full lifecycle. */ status?: 'active' | 'all' }): Promise<Bill[]> {
  let rows = await offlineBills.getAll(userId);
  if (options?.from) rows = rows.filter(b => b.date >= options.from!);
  if (options?.to) rows = rows.filter(b => b.date <= options.to!);
  // v2.61.0 Phase 8 (owner D7.2) — drafts book nothing and cancelled bills
  // were reversed, so EVERY existing consumer (due books, customer dues,
  // dashboard, cash, parties, sync counts) now skips them by default. The
  // Bills register opts into the full lifecycle with status:'all'.
  if ((options?.status ?? 'active') === 'active') rows = rows.filter(b => isActiveBill(b));
  if (options?.search) {
    const q = options.search.toLowerCase();
    // v2.52.0 audit — guard the string reads: legacy/cloud-synced bills can
    // lack customerName/customerMobile/billNumber and crash this filter.
    rows = rows.filter(b =>
      String(b.customerName ?? '').toLowerCase().includes(q) ||
      String(b.customerMobile ?? '').includes(q) ||
      String(b.billNumber ?? '').toLowerCase().includes(q) ||
      // v2.53.0 audit: `items` itself can be missing on legacy/cloud rows —
      // one malformed row must not crash the whole bills list.
      (Array.isArray(b.items) ? b.items : []).some(i => String(i?.name ?? '').toLowerCase().includes(q))
    );
  }
  return rows
    .sort((a, b) => {
      // v2.55.0 audit — legacy rows can lack date/createdAt (String guards)
      const ad = String(a.date || '');
      const bd = String(b.date || '');
      if (ad !== bd) return bd.localeCompare(ad);
      return (new Date(b.createdAt || 0).getTime() || 0) - (new Date(a.createdAt || 0).getTime() || 0);
    })
    .map(b => b as unknown as Bill);
}

export async function getBillByIdOffline(id: string, userId: string): Promise<Bill | null> {
  const db = await getOfflineDB();
  const row = await db.get('bills', id);
  if (!row || row.userId !== userId) return null;
  return row as unknown as Bill;
}

export async function deleteBillOffline(id: string, userId: string): Promise<{ success: boolean }> {
  const db = await getOfflineDB();
  // v2.52.0 audit — ONE atomic transaction: read bill → delete bill → stamp
  // its sale lines `billDeleted: true`. Before this fix deleting a bill left
  // its SELL transactions untouched: the cash book's "transactions not
  // documented by any bill" section (§2) re-counted them as standalone sales
  // at FULL gross amount — a ₹0-paid/due bill instantly booked its entire
  // total as collected cash, and every revenue/profit/report surface (all
  // funnel through isRevenueSale) re-counted the voided sale forever.
  const tx = db.transaction(['bills', 'transactions'], 'readwrite');
  const row = await tx.objectStore('bills').get(id);
  // Fail loudly — a missing/foreign bill must never report success
  // (the caller toasts "Bill deleted" only when the row really went).
  if (!row || row.userId !== userId) throw new Error('Bill not found');

  // v2.80.0 audit B5 — the bill ROW is the record of money collected (and
  // money still owed): hard-deleting a paid/part-paid/due bill erased the
  // collected cash from the cash book and the outstanding due from every
  // receivable surface with no compensating entry. Cancel (bill.cancel) is
  // the lifecycle path for these — it keeps the history, reverses
  // revenue/stock and (this release) preserves the collected-cash truth in
  // the cash book. Drafts (money never touched) and true ₹0 bills still
  // delete freely.
  if (row.billStatus !== 'draft') {
    const paidMoney = round2(Number(row.paidAmount) || 0);
    const dueMoney = round2(Number(row.dueAmount) || 0);
    const kistiMoney = round2(
      (Array.isArray(row.duePayments) ? row.duePayments : []).reduce(
        (s, p) => s + Math.max(0, Number((p as { amount?: number } | null)?.amount) || 0),
        0
      )
    );
    if (paidMoney > 0 || dueMoney > 0 || kistiMoney > 0) {
      throw new Error('Ei bill e taka ache (paid/due) — delete na kore bill CANCEL korun; cancel korle history o taka duto thakbe');
    }
  }

  void tx.objectStore('bills').delete(id);

  // Stamp every transaction the bill documented. Links: transactionIds[] is
  // the authoritative array created at bill time (v2.47+), transactionId is
  // the legacy single-line link that ALWAYS exists (pre-2.47 bills carry ONLY
  // it) — v2.53.0 audit fix: ignoring it meant deleting an old single-line
  // bill never stamped its sale `billDeleted`, so the voided sale resurrected
  // as standalone revenue in cash/profit/reports. Fall back to legacyCart
  // sibling matching for cart rows created before bill linking existed.
  const documented = new Set<string>([
    ...(typeof row.transactionId === 'string' && row.transactionId ? [row.transactionId] : []),
    ...((Array.isArray(row.transactionIds) ? row.transactionIds : []) as string[]),
  ]);
  if (documented.size === 0 && Array.isArray(row.items) && row.createdAt) {
    // legacy cart fallback — same sibling rule the cash book uses
    for (const t of await tx.objectStore('transactions').index('by-userId').getAll(userId)) {
      if (t.createdAt === row.createdAt && isSaleType(t.type)) documented.add(t.id);
    }
  }
  for (const txnId of documented) {
    const t = await tx.objectStore('transactions').get(txnId);
    if (!t || t.userId !== userId) continue;
    if (t.billDeleted) continue;
    void tx.objectStore('transactions').put({
      ...t,
      billDeleted: true,
      updatedAt: new Date().toISOString(),
      _synced: Date.now(),
      _dirty: Date.now(),
    });
  }

  await tx.done;
  await recordPendingDelete('bills', id, userId);
  notifyLocalDataChanged(userId);
  return { success: true };
}

// ═══════════════════════════════════════════════════════════════════════════
// v2.61.0 PRD PHASE 8 — DRAFT / CONFIRM / CANCEL (owner decision D7.2)
//
// - A DRAFT is a saved-not-yet-sold invoice: it deducts NO stock, mints NO
//   transactions, books NO revenue/cash/due. It reserves its bill/invoice
//   number at creation (real POS behaviour) and carries the payment info the
//   seller entered, so confirming reproduces the intended bill exactly.
// - CONFIRMING a draft validates stock (and serials) FRESH inside the atomic
//   write transaction and mints the sale exactly once (idempotent by the
//   in-tx status re-check — a double-tap can never deduct twice).
// - CANCELLING a confirmed bill creates REVERSING transactions (the sale
//   lines are stamped `billCancelled` — excluded from revenue/profit/cash by
//   isRevenueSale — and per-line STOCK_IN reversal rows bring the goods back
//   with the original FIFO cost). The bill row itself is KEPT forever with
//   billStatus 'cancelled' — history is never deleted. Drafts cancel with
//   no stock side-effects (they never had any).
// - LEGACY bills (rows without billStatus) decode as confirmed but are NOT
//   cancellable in-place — the draft/cancel feature applies to NEW bills
//   only, exactly per the owner's D7.2 decision. Legacy bills keep the
//   existing delete flow.
// ═══════════════════════════════════════════════════════════════════════════

/**
 * Save the current cart as a DRAFT invoice (PRD Phase 8, owner D7.2).
 * Deducts NOTHING — stock is only validated loosely here (product must
 * exist + belong to the shop); the real stock/serial validation happens at
 * confirm time, so a draft can be written today and confirmed tomorrow when
 * the goods arrived. Every money surface (cash book, dashboard, due book,
 * reports) skips drafts automatically (getBillsOffline default 'active').
 */
export async function createDraftBillOffline(data: {
  userId: string;
  entries: Array<{
    productId: string;
    quantity: number;
    unitPrice: number;
    /** Serial(s) intended for THIS line — re-validated against stock at confirm. */
    soldSerials?: string[];
  }>;
  customerName?: string;
  customerMobile?: string;
  customerAddress?: string;
  paymentMethod?: PaymentMethod;
  /** Payment intent stored for confirm time — a draft books NO cash. */
  paidAmount?: number;
  note?: string;
  date?: string;
}): Promise<{ bill: Bill }> {
  if (!data.entries.length) throw new Error('Cart is empty');

  const entries = data.entries.map((e) => ({
    productId: String(e.productId),
    quantity: Math.floor(Number(e.quantity)),
    unitPrice: Number(e.unitPrice) || 0,
    soldSerials: normalizeSerialList(e.soldSerials),
  }));
  for (const e of entries) {
    if (!Number.isFinite(e.quantity) || e.quantity <= 0) throw new Error('Quantity must be a positive whole number');
    if (!Number.isFinite(e.unitPrice) || e.unitPrice < 0) throw new Error('Price cannot be negative');
  }
  // The same physical unit can never appear on two draft lines.
  const seenSerial = new Set<string>();
  for (const e of entries) {
    for (const s of e.soldSerials) {
      const k = s.toLowerCase();
      if (seenSerial.has(k)) throw new Error(`Serial "${s}" is selected more than once`);
      seenSerial.add(k);
    }
  }

  const settings = await getBillingSettingsOffline(data.userId);
  const db = await getOfflineDB();

  // Light validation — products must exist and belong to this shop. NO stock
  // requirement: a draft is an intent, not a sale (PRD Phase 8 / owner D7.2).
  const prods = new Map<string, OfflineDBSchema['products']['value']>();
  const catNames = new Map<string, string>();
  const byProduct = new Map<string, typeof entries>();
  for (const e of entries) {
    const list = byProduct.get(e.productId) || [];
    list.push(e);
    byProduct.set(e.productId, list);
  }
  for (const productId of byProduct.keys()) {
    const product = await db.get('products', productId);
    if (!product || product.userId !== data.userId) throw new Error('Product not found');
    if (product.categoryId) {
      const cat = await db.get('categories', product.categoryId);
      if (cat && cat.userId === data.userId && String(cat.name || '').trim()) {
        catNames.set(productId, String(cat.name).trim());
      }
    }
    prods.set(productId, product);
  }

  const items: BillItem[] = [];
  for (const [productId, lines] of byProduct) {
    const product = prods.get(productId)!;
    for (const e of lines) {
      items.push({
        productId,
        name: product.name,
        ...(catNames.get(productId) ? { categoryName: catNames.get(productId) } : {}),
        quantity: e.quantity,
        unitPrice: e.unitPrice,
        total: round2(e.quantity * e.unitPrice),
        ...(e.soldSerials.length ? { serialNumbers: e.soldSerials } : {}),
      });
    }
  }

  const subtotal = round2(items.reduce((s, it) => s + it.total, 0));
  const gstEnabled = !!settings.gstEnabled && !!settings.gstNumber.trim() && settings.gstRate > 0;
  const gstMode = normalizeGstMode(settings.gstMode);
  const breakup = gstEnabled
    ? computeGst(subtotal, settings.gstRate, gstMode)
    : { taxable: subtotal, gstAmount: 0, cgst: 0, sgst: 0, total: subtotal };
  const total = breakup.total;

  const paymentMethod: PaymentMethod = data.paymentMethod ?? 'cash';
  let paidAmount = data.paidAmount === undefined ? total : Math.max(0, Number(data.paidAmount) || 0);
  if (paymentMethod === 'due') paidAmount = 0;
  paidAmount = round2(Math.min(paidAmount, total));
  const dueAmount = round2(total - paidAmount);

  const now = new Date().toISOString();
  const dbTx = db.transaction('bills', 'readwrite');
  const billsOs = dbTx.objectStore('bills');
  const existingBills = await billsOs.index('by-userId').getAll(data.userId);
  // Number reservation happens NOW — a printed draft carries its real number
  // and confirming never re-allocates (real POS behaviour; a cancelled draft
  // burns its number, history stays gapless and honest).
  const billNumber = nextBillNumberFromRows(existingBills, settings.billPrefix.trim() || 'PS');
  const date = data.date || localDateStr();
  const invoiceNumber = nextInvoiceNumberFromRows(existingBills, settings.billPrefix.trim() || 'PS', date);
  const orderId = nextOrderIdFromRows(existingBills);

  const bill: OfflineDBSchema['bills']['value'] = {
    id: generateRecordId(),
    userId: data.userId,
    billNumber,
    invoiceNumber,
    orderId,
    customerName: (data.customerName ?? '').trim() || 'Walk-in Customer',
    customerMobile: (data.customerMobile ?? '').replace(/[^\d+]/g, ''),
    ...((data.customerAddress ?? '').trim() ? { customerAddress: (data.customerAddress ?? '').trim() } : {}),
    items,
    subtotal,
    discountValue: 0,
    discountType: 'amount',
    discountAmount: 0,
    gstEnabled,
    gstRate: gstEnabled ? settings.gstRate : 0,
    gstAmount: breakup.gstAmount,
    ...(gstEnabled
      ? { gstMode, taxableValue: breakup.taxable, cgstAmount: breakup.cgst, sgstAmount: breakup.sgst }
      : {}),
    total,
    paymentMethod,
    paidAmount,
    dueAmount,
    note: (data.note ?? '').trim(),
    // A draft documents NOTHING yet — confirming fills these in.
    transactionId: '',
    transactionIds: [],
    billStatus: 'draft',
    shopSnapshot: {
      name: settings.shopName,
      proprietorName: settings.proprietorName,
      address: settings.shopAddress,
      phone: settings.shopPhone,
      gstNumber: settings.gstNumber,
    },
    date,
    createdAt: now,
    updatedAt: now,
    _synced: Date.now(),
    _dirty: Date.now(),
  };
  void billsOs.put(bill);
  await dbTx.done;

  notifyLocalDataChanged(data.userId);
  void appendAuditLog({
    userId: data.userId,
    action: 'bill.draft',
    entityType: 'bill',
    entityId: bill.id,
    summary: `${billNumber} draft (${items.length} item, ₹${total})`,
  });
  return { bill: bill as unknown as Bill };
}

/**
 * CONFIRM a draft invoice — the moment the sale actually happens (PRD Phase
 * 8, owner D7.2). Everything runs in ONE atomic IndexedDB transaction: the
 * bill's status is re-checked inside the tx (idempotency — a double-tap or
 * racing call can never mint the sale twice), stock and serials are
 * re-validated against FRESH product rows (v2.35.0 lost-update pattern), one
 * SELL transaction per line is minted with FIFO costing, stock is deducted,
 * and the bill flips to 'confirmed'. Insufficient stock → the whole thing
 * aborts and the draft survives untouched for when the goods arrive.
 */
export async function confirmDraftBillOffline(
  id: string,
  userId: string,
  opts?: { actor?: string }
): Promise<{ bill: Bill }> {
  const db = await getOfflineDB();
  // v2.68.0 Phase 6 — serialItems rides in the confirm tx (sold registry rows
  // get the invoice context atomically).
  const tx = db.transaction(['transactions', 'products', 'bills', 'serialItems'], 'readwrite');
  const billsOs = tx.objectStore('bills');
  const productsStore = tx.objectStore('products');
  const transactionsStore = tx.objectStore('transactions');
  const serialItemsStore = tx.objectStore('serialItems');

  const row = await billsOs.get(id);
  if (!row || row.userId !== userId) {
    tx.abort();
    try { await tx.done; } catch { /* aborted as intended */ }
    throw new Error('Bill not found');
  }
  // Idempotency guard INSIDE the write tx: only a draft can confirm.
  if (row.billStatus && row.billStatus !== 'draft') {
    tx.abort();
    try { await tx.done; } catch { /* aborted as intended */ }
    throw new Error(row.billStatus === 'cancelled' ? 'This bill was cancelled — drafts only' : 'This bill is already confirmed');
  }

  // NOTE: every await between here and tx.done MUST be an IndexedDB
  // operation on THIS transaction — an awaited non-IDB promise (e.g. a
  // settings read) lets the IDB tx auto-commit and every later store call
  // throws TransactionInactiveError (the same rule createCartBillOffline
  // follows: settings are read BEFORE the write tx opens).

  const now = new Date().toISOString();
  const date = String(row.date || '') || localDateStr();

  // Group the draft's items per product (same shape as cart checkout).
  const items = Array.isArray(row.items) ? row.items : [];
  if (!items.length) {
    tx.abort();
    try { await tx.done; } catch { /* aborted as intended */ }
    throw new Error('Draft has no items');
  }
  const byProduct = new Map<string, BillItem[]>();
  for (const it of items) {
    const list = byProduct.get(it.productId) || [];
    list.push(it);
    byProduct.set(it.productId, list);
  }

  // FIFO history is read once per confirm; minted rows are appended as they
  // are created so sibling lines replay consumption (v2.52.0 cart pattern).
  const fifoHistory = await transactionsStore.index('by-userId').getAll(userId);

  const createdTxnIds: string[] = [];
  const touched = new Map<string, OfflineDBSchema['products']['value']>();

  for (const [productId, lines] of byProduct) {
    // Re-read FRESH inside the write tx — the validation snapshot can never
    // race a concurrent checkout/stock op (v2.35.0 lost-update pattern).
    const fresh = (await productsStore.get(productId)) as
      | OfflineDBSchema['products']['value']
      | undefined;
    if (!fresh || fresh.userId !== userId) {
      tx.abort();
      try { await tx.done; } catch { /* aborted as intended */ }
      throw new Error('Product not found — the stock situation changed since the draft');
    }
    const totalQty = lines.reduce((s, it) => s + (Number(it.quantity) || 0), 0);
    if (fresh.quantity < totalQty) {
      tx.abort();
      try { await tx.done; } catch { /* aborted as intended */ }
      throw new Error(`Insufficient stock — ${fresh.name}: only ${fresh.quantity} left`);
    }
    const requested = lines.flatMap((it) => normalizeSerialList(it.serialNumbers));
    const freshStock = new Set(normalizeSerialList(fresh.serialNumbers).map((x) => x.toLowerCase()));
    for (const sl of requested) {
      if (!freshStock.has(sl.toLowerCase())) {
        tx.abort();
        try { await tx.done; } catch { /* aborted as intended */ }
        throw new Error(`Serial "${sl}" is not in stock for ${fresh.name}`);
      }
    }
    if (normalizeSerialList(fresh.serialNumbers).length > 0 && requested.length !== Math.min(totalQty, normalizeSerialList(fresh.serialNumbers).length)) {
      tx.abort();
      try { await tx.done; } catch { /* aborted as intended */ }
      throw new Error(`Select serial numbers for ${fresh.name}`);
    }

    let remaining = normalizeSerialList(fresh.serialNumbers);
    for (const it of lines) {
      const qty = Math.floor(Number(it.quantity) || 0);
      const unitPrice = Number(it.unitPrice) || 0;
      const fifoUnitCost = computeFifoUnitCost(fresh, fifoHistory, qty);
      const lineTotal = round2(qty * unitPrice);
      const soldSerials = normalizeSerialList(it.serialNumbers);

      const txnRow: OfflineDBSchema['transactions']['value'] = {
        id: generateRecordId(),
        productId,
        type: 'SELL',
        quantity: qty,
        unitPrice,
        totalAmount: lineTotal,
        date,
        userId,
        createdAt: now,
        // v2.69.0 PRD Phase 7 — draft confirms attribute their SELL rows too
        // (opts.actor already reached the audit log; now it reaches the row).
        ...(opts?.actor ? { createdBy: String(opts.actor).trim().slice(0, 100) } : {}),
        product: {
          id: fresh.id,
          name: fresh.name,
          purchasePrice: fifoUnitCost,
          sellingPrice: fresh.sellingPrice,
        },
        ...(soldSerials.length ? { note: `S/N: ${soldSerials.join(', ')}` } : {}),
        _synced: Date.now(),
        _dirty: Date.now(),
      };
      void transactionsStore.put(txnRow);
      createdTxnIds.push(txnRow.id);
      fifoHistory.push(txnRow);
    }

    const soldSerials = lines.flatMap((it) => normalizeSerialList(it.serialNumbers));
    if (soldSerials.length) {
      remaining = remaining.filter((s) => !soldSerials.some((x) => x.toLowerCase() === s.toLowerCase()));
    }
    touched.set(productId, {
      ...fresh,
      quantity: fresh.quantity - totalQty,
      ...(soldSerials.length ? { serialNumbers: remaining, serialNumber: remaining[0] ?? '' } : {}),
      updatedAt: now,
      _synced: Date.now(),
      _dirty: Date.now(),
    });
  }
  for (const p of touched.values()) void productsStore.put(p);

  // Flip the draft to a live, confirmed bill — the numbers stay as reserved.
  const confirmed: OfflineDBSchema['bills']['value'] = {
    ...row,
    billStatus: 'confirmed',
    transactionId: createdTxnIds[0] || '',
    transactionIds: [...createdTxnIds],
    updatedAt: now,
    _synced: Date.now(),
    _dirty: Date.now(),
  };
  void billsOs.put(confirmed);

  // v2.68.0 Phase 6 — the draft's serials leave with invoice context on the
  // registry rows, same atomic tx as the confirm itself.
  const draftSoldSerials = items.flatMap((it) => normalizeSerialList(it.serialNumbers));
  if (draftSoldSerials.length) {
    await markSerialItemsSoldInTx(serialItemsStore, userId, draftSoldSerials, {
      billId: row.id,
      billNumber: String(row.billNumber || ''),
    });
  }

  await tx.done;

  notifyLocalDataChanged(userId);
  void appendAuditLog({
    userId,
    ...(opts?.actor ? { actor: opts.actor } : {}),
    action: 'bill.confirm',
    entityType: 'bill',
    entityId: id,
    summary: `${row.billNumber || ''} confirmed (${createdTxnIds.length} sale line, ₹${row.total})`,
  });
  return { bill: confirmed as unknown as Bill };
}

/**
 * CANCEL a bill (PRD Phase 8, owner decision D7.2) — history is NEVER
 * deleted. A CONFIRMED bill's sale lines are stamped `billCancelled` (so
 * isRevenueSale removes them from every revenue/profit/cash surface) and
 * per-line reversal STOCK_IN rows bring the goods back at the ORIGINAL FIFO
 * cost with a `CANCEL-<billNumber>` reference. The bill row survives with
 * billStatus 'cancelled'. A DRAFT cancels with zero side-effects (it never
 * touched stock). LEGACY bills (no billStatus field) are refused — the
 * feature applies to NEW bills only per the owner's decision.
 */
export async function cancelBillOffline(
  id: string,
  userId: string,
  opts?: { reason?: string; actor?: string }
): Promise<{ bill: Bill; restockedLines: number }> {
  const db = await getOfflineDB();
  // v2.68.0 Phase 6 — serialItems rides in the cancel tx: a cancelled bill's
  // units come back to the registry as 'available' (re-sellable) exactly
  // when their serials re-enter the product's stock list.
  const tx = db.transaction(['bills', 'transactions', 'products', 'serialItems'], 'readwrite');
  const billsOs = tx.objectStore('bills');
  const txnsOs = tx.objectStore('transactions');
  const productsStore = tx.objectStore('products');
  const serialItemsStore = tx.objectStore('serialItems');

  const row = await billsOs.get(id);
  if (!row || row.userId !== userId) {
    tx.abort();
    try { await tx.done; } catch { /* aborted as intended */ }
    throw new Error('Bill not found');
  }
  // Owner D7.2 — NEW bills only: legacy rows (no field) keep the delete flow.
  if (!row.billStatus) {
    tx.abort();
    try { await tx.done; } catch { /* aborted as intended */ }
    throw new Error('Purano bill cancel kora jay na — delete use korun');
  }
  if (row.billStatus === 'cancelled') {
    tx.abort();
    try { await tx.done; } catch { /* aborted as intended */ }
    throw new Error('This bill is already cancelled');
  }

  const reason = String(opts?.reason ?? '').trim().slice(0, 200);
  const now = new Date().toISOString();
  let restockedLines = 0;

  if (row.billStatus === 'draft') {
    // A draft never touched stock or money — cancelling is a pure stamp.
    void billsOs.put({
      ...row,
      billStatus: 'cancelled',
      ...(reason ? { cancelReason: reason } : {}),
      cancelledAt: now,
      updatedAt: now,
      _synced: Date.now(),
      _dirty: Date.now(),
    } as OfflineDBSchema['bills']['value']);
    await tx.done;
    notifyLocalDataChanged(userId);
    void appendAuditLog({
      userId,
      ...(opts?.actor ? { actor: opts.actor } : {}),
      action: 'bill.cancel',
      entityType: 'bill',
      entityId: id,
      summary: `${row.billNumber || ''} draft cancelled${reason ? `: ${reason}` : ''}`,
    });
    return { bill: row as unknown as Bill, restockedLines: 0 };
  }

  // ── confirmed bill: reverse everything, keep every row visible ──
  const documented = new Set<string>([
    ...(typeof row.transactionId === 'string' && row.transactionId ? [row.transactionId] : []),
    ...((Array.isArray(row.transactionIds) ? row.transactionIds : []) as string[]),
  ]);

  // Stamp the sale lines as bill-cancelled bookkeeping. The FIFO cost
  // snapshots on them stay EXACTLY as captured — reversal rows read them.
  const costByProduct = new Map<string, number>();
  for (const txnId of documented) {
    const t = (await txnsOs.get(txnId)) as OfflineDBSchema['transactions']['value'] | undefined;
    if (!t || t.userId !== userId) continue;
    if (!isSaleType(t.type) || t.correction || t.billCancelled || t.billDeleted) continue;
    void txnsOs.put({
      ...t,
      billCancelled: true,
      updatedAt: now,
      _synced: Date.now(),
      _dirty: Date.now(),
    });
    if (typeof t.product?.purchasePrice === 'number' && Number.isFinite(t.product.purchasePrice)) {
      costByProduct.set(t.productId, t.product.purchasePrice);
    }
  }

  // Per-line reversal: goods return to stock + a visible STOCK_IN row
  // documents the restock at the original FIFO cost (never the sale price —
  // stock valuation must survive the cancel unchanged).
  const items = Array.isArray(row.items) ? row.items : [];
  for (const it of items) {
    const qty = Math.floor(Number(it.quantity) || 0);
    if (qty <= 0) continue;
    const productId = String(it.productId || '');
    const fresh = (await productsStore.get(productId)) as
      | OfflineDBSchema['products']['value']
      | undefined;
    const cost = costByProduct.get(productId)
      ?? (fresh && Number.isFinite(Number(fresh.purchasePrice)) ? Number(fresh.purchasePrice) : 0);
    if (fresh && fresh.userId === userId) {
      const current = normalizeSerialList(fresh.serialNumbers);
      const returned = normalizeSerialList(it.serialNumbers);
      const have = new Set(current.map((s) => s.toLowerCase()));
      const merged = [...current];
      for (const s of returned) {
        if (!have.has(s.toLowerCase())) {
          merged.push(s);
          have.add(s.toLowerCase());
        }
      }
      const prevQty = fresh.quantity;
      void productsStore.put({
        ...fresh,
        quantity: fresh.quantity + qty,
        ...(merged.length ? { serialNumbers: merged, serialNumber: merged[0] ?? '' } : {}),
        updatedAt: now,
        _synced: Date.now(),
        _dirty: Date.now(),
      } as OfflineDBSchema['products']['value']);
      // v2.68.0 Phase 6 — the cancelled bill's units re-enter the registry as
      // 'available' (same atomic tx).
      if (returned.length) {
        await markSerialItemsAvailableInTx(serialItemsStore, userId, returned);
      }
      restockedLines += 1;
      // The visible reversing transaction (D7.2): history shows exactly what
      // came back, when, and why — nothing was rewritten or deleted.
      const reversal: OfflineDBSchema['transactions']['value'] = {
        id: generateRecordId(),
        productId,
        type: 'STOCK_IN',
        quantity: qty,
        unitPrice: round2(cost),
        totalAmount: round2(qty * cost),
        date: localDateStr(),
        userId,
        createdAt: now,
        product: {
          id: fresh.id,
          name: fresh.name,
          purchasePrice: round2(cost),
          sellingPrice: fresh.sellingPrice,
        },
        referenceNo: `CANCEL-${String(row.billNumber || id)}`,
        note: `Bill cancel restock${reason ? `: ${reason}` : ''}` + (returned.length ? ` · S/N: ${returned.join(', ')}` : ''),
        previousStock: prevQty,
        newStock: prevQty + qty,
        supplier: '—',
        _synced: Date.now(),
        _dirty: Date.now(),
      };
      void txnsOs.put(reversal);
    }
  }

  void billsOs.put({
    ...row,
    billStatus: 'cancelled',
    ...(reason ? { cancelReason: reason } : {}),
    cancelledAt: now,
    updatedAt: now,
    _synced: Date.now(),
    _dirty: Date.now(),
  } as OfflineDBSchema['bills']['value']);

  await tx.done;
  notifyLocalDataChanged(userId);
  void appendAuditLog({
    userId,
    ...(opts?.actor ? { actor: opts.actor } : {}),
    action: 'bill.cancel',
    entityType: 'bill',
    entityId: id,
    summary: `${row.billNumber || ''} cancelled — ₹${row.total} reversed, ${restockedLines} line(s) restocked${reason ? `: ${reason}` : ''}`,
  });
  return { bill: row as unknown as Bill, restockedLines };
}

/**
 * Record a payment against a bill's due (Due Book). Passing no amount clears
 * the ENTIRE due (full settlement); a partial amount reduces the due by that
 * much. The updated `updatedAt` makes the D1 push pick the bill up on the
 * next sync — the customer's state reaches every device on the same account.
 */
export async function markBillPaidOffline(
  id: string,
  userId: string,
  amount?: number,
  opts?: { at?: string; method?: DuePaymentMethod; note?: string }
): Promise<{ bill: Bill }> {
  const db = await getOfflineDB();
  // v2.52.0 audit — the read→compute→write used to run OUTSIDE any IndexedDB
  // transaction: two rapid partial payments (second tab, double tap before
  // re-render, pull racing a push) both read the same stale `paidAmount` and
  // the second put OVERWROTE the first — one real collection silently
  // vanished from both paidAmount and the append-only ledger. get+put now
  // share one readwrite tx, so writers serialize (same pattern as
  // upsertCashEntryOffline / createCartBillOffline).
  const tx = db.transaction('bills', 'readwrite');
  const row = await tx.store.get(id);
  if (!row || row.userId !== userId) {
    tx.abort();
    try { await tx.done; } catch { /* aborted as intended */ }
    throw new Error('Bill not found');
  }
  // v2.61.0 Phase 8 — dead bills can never take money: a DRAFT books nothing
  // and a CANCELLED bill was reversed; collecting on either would silently
  // re-mint phantom cash the ledger already removed.
  if (row.billStatus === 'draft' || row.billStatus === 'cancelled') {
    tx.abort();
    try { await tx.done; } catch { /* aborted as intended */ }
    throw new Error(row.billStatus === 'draft' ? 'Draft bill — confirm age korun' : 'Cancelled bill — payment nished');
  }

  const total = Number(row.total) || 0;
  const due = Number(row.dueAmount) || 0;
  if (due <= 0) {
    tx.abort();
    try { await tx.done; } catch { /* aborted as intended */ }
    throw new Error('This bill has no due left');
  }

  let pay = amount === undefined ? due : round2(Math.max(0, Number(amount) || 0));
  pay = Math.min(pay, due);
  if (pay <= 0) {
    tx.abort();
    try { await tx.done; } catch { /* aborted as intended */ }
    throw new Error('Payment amount must be greater than 0');
  }

  const payAt = resolveDuePaymentAt(opts?.at);

  const paidAmount = round2(Math.min(total, (Number(row.paidAmount) || 0) + pay));
  const dueAmount = round2(total - paidAmount);

  const next = {
    ...row,
    paidAmount,
    dueAmount,
    // v2.45.0 — installment ledger: this collection is appended with the
    // exact date+time (+method/note) it was taken.
    duePayments: appendDuePaymentLedger(row, { amount: pay, at: payAt, method: opts?.method, note: opts?.note }),
    // A full settlement makes the payment obvious in every list/report.
    paymentMethod: dueAmount === 0 && row.paymentMethod === 'due' ? 'cash' : row.paymentMethod,
    updatedAt: new Date().toISOString(),
    // v2.45.1 audit fix: stamp dirty — a concurrent pull must never revert a
    // recorded collection (paidAmount/duePayments lost-update guard).
    _synced: Date.now(),
    _dirty: Date.now(),
  } as OfflineDBSchema['bills']['value'];

  tx.store.put(next);
  await tx.done;
  notifyLocalDataChanged(userId);
  return { bill: next as unknown as Bill };
}

// ============ BACKUP (Local) ============

export async function exportBackupOffline(userId: string) {
  const [localCategories, localProducts, localTransactions, localExpenses, localCashEntries, localServiceTxns, localBills, localStaffPayments, localInvestments, localDueEntries, localExtraIncome, localDuePlans, localProductCodes, localAdjustments, localAuditLogs, localStaffUsers, localPurchases, localPurchaseItems, localGoodsReceipts, localGoodsReceiptItems, localLabelJobs, localDamagedMovements, localSerialItems, localReturnExchanges, billingSettings] = await Promise.all([
    offlineCategories.getAll(userId),
    offlineProducts.getAll(userId),
    offlineTransactions.getAll(userId),
    offlineExpenses.getAll(userId),
    offlineCashEntries.getAll(userId),
    offlineServiceTransactions.getAll(userId),
    offlineBills.getAll(userId),
    offlineStaffPayments.getAll(userId),
    offlineInvestments.getAll(userId),
    offlineDueEntries.getAll(userId),
    offlineExtraIncome.getAll(userId),
    offlineDuePlans.getAll(userId),
    offlineProductCodes.getAll(userId),
    offlineAdjustments.getAll(userId),
    offlineAuditLogs.getAll(userId),
    offlineStaffUsers.getAll(userId),
    offlinePurchases.getAll(userId),
    offlinePurchaseItems.getAll(userId),
    offlineGoodsReceipts.getAll(userId),
    offlineGoodsReceiptItems.getAll(userId),
    offlineLabelJobs.getAll(userId),
    offlineDamagedMovements.getAll(userId),
    offlineSerialItems.getAll(userId),
    offlineReturnExchanges.getAll(userId),
    getBillingSettingsOffline(userId),
  ]);

  // NOTE: the purchase-price snapshot (`product`) on transactions is kept —
  // stripping it made historical profit silently change after a restore.
  return {
    categories: localCategories.map(c => stripSync(c)),
    products: localProducts.map(p => stripSync(p)),
    transactions: localTransactions.map(t => stripSync(t)),
    expenses: localExpenses.map(e => stripSync(e)),
    cashEntries: localCashEntries.map(e => stripSync(e)),
    serviceTransactions: localServiceTxns.map(s => stripSync(s)),
    // v2.47.0 audit: strip sync bookkeeping here too — every other store
    // does; import re-stamps _dirty anyway.
    bills: localBills.map(b => stripSync(b as unknown as Record<string, unknown>)),
    staffPayments: localStaffPayments.map(p => stripSync(p)),
    investments: localInvestments.map(i => stripSync(i)),
    dueEntries: localDueEntries.map(d => stripSync(d)),
    extraIncome: localExtraIncome.map(e => stripSync(e)),
    duePlans: localDuePlans.map(p => stripSync(p)),
    // v2.56.0 PRD — Smart Scanner & Inventory stores (optional for older
    // backups; fresh installs may have empty ones).
    productCodes: localProductCodes.map(r => stripSync(r)),
    adjustments: localAdjustments.map(r => stripSync(r)),
    auditLogs: localAuditLogs.map(r => stripSync(r)),
    staffUsers: localStaffUsers.map(r => stripSync(r)),
    // v2.64.0 Master PRD Phase 2 — purchase & receiving stores (optional for
    // older backups; fresh installs may have empty ones).
    purchases: localPurchases.map(r => stripSync(r)),
    purchaseItems: localPurchaseItems.map(r => stripSync(r)),
    goodsReceipts: localGoodsReceipts.map(r => stripSync(r)),
    goodsReceiptItems: localGoodsReceiptItems.map(r => stripSync(r)),
    // v2.65.0 Master PRD Phase 3 — label print jobs (optional for older backups).
    labelJobs: localLabelJobs.map(r => stripSync(r)),
    // v2.66.0 Master PRD Phase 4 — damaged-state ledger (optional for older backups).
    damagedMovements: localDamagedMovements.map(r => stripSync(r)),
    // v2.68.0 Master PRD Phase 6 — serial/IMEI registry + returns & exchanges
    // (optional for older backups; fresh installs may have empty ones).
    serialItems: localSerialItems.map(r => stripSync(r)),
    returnExchanges: localReturnExchanges.map(r => stripSync(r)),
    billingSettings,
    exportedAt: new Date().toISOString(),
  };
}

export async function importBackupOffline(userId: string, backupData: {
  categories: unknown[];
  products: unknown[];
  transactions: unknown[];
  expenses?: unknown[];
  cashEntries?: unknown[];
  serviceTransactions?: unknown[];
  bills?: unknown[];
  staffPayments?: unknown[];
  investments?: unknown[];
  dueEntries?: unknown[];
  extraIncome?: unknown[];
  /** v2.46.0 — payment schedules; optional (older backups lack it). */
  duePlans?: unknown[];
  /** v2.56.0 — Smart Scanner & Inventory stores; optional (older backups lack them). */
  productCodes?: unknown[];
  adjustments?: unknown[];
  auditLogs?: unknown[];
  staffUsers?: unknown[];
  /** v2.64.0 Master PRD Phase 2 — purchase & receiving stores; optional (older backups lack them). */
  purchases?: unknown[];
  purchaseItems?: unknown[];
  goodsReceipts?: unknown[];
  goodsReceiptItems?: unknown[];
  /** v2.65.0 Master PRD Phase 3 — label print jobs; optional (older backups lack them). */
  labelJobs?: unknown[];
  /** v2.66.0 Master PRD Phase 4 — damaged-state ledger; optional (older backups lack it). */
  damagedMovements?: unknown[];
  /** v2.68.0 Master PRD Phase 6 — serial/IMEI registry + returns; optional (older backups lack them). */
  serialItems?: unknown[];
  returnExchanges?: unknown[];
  billingSettings?: unknown;
}) {
  const now = Date.now();
  const nowIso = new Date().toISOString();

  // ---- Numeric coercion helpers (same clamps the create* functions use) ----
  const toNum = (v: unknown): number => {
    const n = Number(v);
    return Number.isFinite(n) ? n : 0;
  };
  /** Non-negative number — mirrors Math.max(0, Number(x)) || 0 in create*. */
  const numPos = (v: unknown): number => Math.max(0, toNum(v));
  /** Non-negative whole number — mirrors Math.max(0, Math.floor(Number(x))) || 0. */
  const intPos = (v: unknown): number => Math.max(0, Math.floor(toNum(v)) || 0);
  /** Coerces the listed numeric fields (only when present) on a raw backup row. */
  const coerce = (row: Record<string, unknown>, fields: Record<string, 'int' | 'num'>): Record<string, unknown> => {
    const out: Record<string, unknown> = { ...row };
    for (const [key, kind] of Object.entries(fields)) {
      if (key in out) out[key] = kind === 'int' ? intPos(out[key]) : numPos(out[key]);
    }
    return out;
  };
  const hasName = (row: Record<string, unknown>): boolean =>
    typeof row.name === 'string' && row.name.trim() !== '';
  /** A hand-edited backup with date: 20251012 (number) would crash every
   *  localeCompare()/date filter later — force date-ish fields to strings. */
  const isoStr = (v: unknown): string => (typeof v === 'string' ? v : v == null ? '' : String(v));
  /** Normalizes any date-ish field that is PRESENT in the row to a string. */
  const fixDates = (row: Record<string, unknown>): Record<string, unknown> => {
    const out: Record<string, unknown> = { ...row };
    if (out.date !== undefined) out.date = isoStr(out.date);
    if (out.createdAt !== undefined) out.createdAt = isoStr(out.createdAt);
    if (out.updatedAt !== undefined) out.updatedAt = isoStr(out.updatedAt);
    return out;
  };

  // Validate rows: every row MUST have an id — malformed backups must never
  // be written into IndexedDB.
  const asRows = (rows: unknown[]): Record<string, unknown>[] => {
    if (!Array.isArray(rows)) return [];
    return rows.filter((r): r is Record<string, unknown> =>
      !!r && typeof r === 'object' && typeof (r as Record<string, unknown>).id === 'string' && (r as Record<string, unknown>).id !== ''
    );
  };

  const categories = asRows(backupData.categories || []).filter(hasName);
  const products = asRows(backupData.products || []).filter(hasName);
  const transactions = asRows(backupData.transactions || []);
  const expenses = asRows(backupData.expenses || []);
  const cashEntries = asRows(backupData.cashEntries || []);
  const serviceTransactions = asRows(backupData.serviceTransactions || []);
  const bills = asRows(backupData.bills || []);
  const staffPayments = asRows(backupData.staffPayments || []);
  const investments = asRows(backupData.investments || []);
  const dueEntries = asRows(backupData.dueEntries || []);
  const extraIncome = asRows(backupData.extraIncome || []);
  const duePlans = asRows(backupData.duePlans || []);
  const productCodes = asRows(backupData.productCodes || []);
  const adjustments = asRows(backupData.adjustments || []);
  const auditLogs = asRows(backupData.auditLogs || []);
  const staffUsers = asRows(backupData.staffUsers || []);
  const purchases = asRows(backupData.purchases || []);
  const purchaseItems = asRows(backupData.purchaseItems || []);
  const goodsReceipts = asRows(backupData.goodsReceipts || []);
  const goodsReceiptItems = asRows(backupData.goodsReceiptItems || []);
  const labelJobs = asRows(backupData.labelJobs || []);
  const damagedMovements = asRows(backupData.damagedMovements || []);
  const serialItems = asRows(backupData.serialItems || []);
  const returnExchanges = asRows(backupData.returnExchanges || []);
  const billingSettings = (backupData.billingSettings && typeof backupData.billingSettings === 'object')
    ? backupData.billingSettings as Record<string, unknown>
    : null;

  if (categories.length === 0 && products.length === 0 && transactions.length === 0 && expenses.length === 0 && cashEntries.length === 0 && serviceTransactions.length === 0 && bills.length === 0 && staffPayments.length === 0 && investments.length === 0 && dueEntries.length === 0 && extraIncome.length === 0 && duePlans.length === 0 && productCodes.length === 0 && adjustments.length === 0 && auditLogs.length === 0 && staffUsers.length === 0 && purchases.length === 0 && purchaseItems.length === 0 && goodsReceipts.length === 0 && goodsReceiptItems.length === 0 && labelJobs.length === 0 && damagedMovements.length === 0 && serialItems.length === 0 && returnExchanges.length === 0 && !billingSettings) {
    // A settings-only backup (fresh shop, no rows yet) is legitimate — only
    // reject a file that has literally nothing usable.
    throw new Error('Backup file contains no valid data');
  }

  // ---- REPLACE semantics, ATOMICALLY ----
  // The old rows and the imported rows swap inside ONE IndexedDB transaction
  // spanning every store: a crash or quota error mid-restore can never leave
  // the device half-wiped or half-imported. (Previously the wipe and the write
  // ran in separate transactions — a failure in between destroyed local data.)

  // 1. Prepare all validated + coerced rows first (pure data, no I/O) so the
  //    transaction itself stays short.
  const catRows: OfflineDBSchema['categories']['value'][] = categories.map(
    (cat) => ({ ...fixDates(cat), userId, updatedAt: nowIso, _synced: now, _dirty: Date.now() }) as OfflineDBSchema['categories']['value']
  );
  const prodRows: OfflineDBSchema['products']['value'][] = products.map(
    (prod) => coerce({ ...fixDates(prod), userId, updatedAt: nowIso, _synced: now, _dirty: Date.now() }, {
      quantity: 'int',
      purchasePrice: 'num',
      sellingPrice: 'num',
      lowStockThreshold: 'int',
      damagedQty: 'int',
    }) as OfflineDBSchema['products']['value']
  );
  const txnRows: OfflineDBSchema['transactions']['value'][] = transactions.map(
    (txn) => coerce({ ...fixDates(txn), date: isoStr(txn.date), userId, updatedAt: nowIso, _synced: now, _dirty: Date.now() }, {
      quantity: 'int',
      unitPrice: 'num',
      totalAmount: 'num',
    }) as OfflineDBSchema['transactions']['value']
  );
  const expRows: OfflineDBSchema['expenses']['value'][] = expenses.map(
    (exp) => coerce({ ...fixDates(exp), date: isoStr(exp.date), userId, updatedAt: nowIso, _synced: now, _dirty: Date.now() }, { amount: 'num' }) as OfflineDBSchema['expenses']['value']
  );
  const cashRows: OfflineDBSchema['cashEntries']['value'][] = (() => {
    const rows = cashEntries.map(
      (entry) => coerce({ ...fixDates(entry), date: isoStr(entry.date), userId, updatedAt: nowIso, _synced: now, _dirty: Date.now() }, {
        handCash: 'num',
        liquidCash: 'num',
      }) as OfflineDBSchema['cashEntries']['value']
    );
    // v2.53.0 audit fix — the live store enforces ONE balance row per date
    // (upsertCashEntryOffline), but a backup carrying two rows for the same
    // date imported both, making the day's running balance ambiguous (reads
    // took entries[0], upsert updated only the first match). Keep the LAST
    // row per date (same "latest wins" rule the upsert uses).
    const byDate = new Map<string, OfflineDBSchema['cashEntries']['value']>();
    const dateless: OfflineDBSchema['cashEntries']['value'][] = [];
    for (const r of rows) {
      const k = String((r as { date?: string }).date || '');
      // v2.55.0 audit — dateless rows collapsed into ONE ''-key row (N rows
      // silently became 1 on restore). Only dated rows dedupe (latest wins);
      // every dateless row survives the import.
      if (k) byDate.set(k, r); // later rows overwrite earlier ones
      else dateless.push(r);
    }
    return [...byDate.values(), ...dateless];
  })();
  const svcRows: OfflineDBSchema['serviceTransactions']['value'][] = serviceTransactions.map(
    (svc) => coerce({ ...fixDates(svc), date: isoStr(svc.date), userId, updatedAt: nowIso, _synced: now, _dirty: Date.now() }, { amount: 'num' }) as OfflineDBSchema['serviceTransactions']['value']
  );
  const billRows: OfflineDBSchema['bills']['value'][] = bills.map(
    (bill) => coerce({
      ...fixDates(bill),
      date: isoStr(bill.date),
      userId,
      createdAt: isoStr(bill.createdAt) || nowIso,
      // v2.35.0 audit: bump updatedAt on import so restored rows are selected
      // for push (watermark selection is updatedAt-based) and reach other devices.
      updatedAt: nowIso,
      // Shape-defend the fields the bills list/search later calls string and
      // array methods on — a hand-edited backup must never crash that tab.
      items: Array.isArray(bill.items) ? bill.items : [],
      customerName: typeof bill.customerName === 'string' ? bill.customerName : '',
      customerMobile: typeof bill.customerMobile === 'string' ? bill.customerMobile : '',
      billNumber: typeof bill.billNumber === 'string' ? bill.billNumber : '',
      paymentMethod: typeof bill.paymentMethod === 'string' ? bill.paymentMethod : 'cash',
    }, {
      subtotal: 'num',
      discountValue: 'num',
      discountAmount: 'num',
      gstRate: 'num',
      gstAmount: 'num',
      taxableValue: 'num',
      cgstAmount: 'num',
      sgstAmount: 'num',
      total: 'num',
      paidAmount: 'num',
      dueAmount: 'num',
    }) as unknown as OfflineDBSchema['bills']['value']
  );
  // v2.53.0 audit — clamp paidAmount ≤ total (mirrors the due-entry clamp):
  // a hand-edited backup with paidAmount > total restored a negative
  // effective due, and the cash book counted the overpayment as cash-in.
  for (const b of billRows) {
    const row = b as unknown as { total: number; paidAmount: number; dueAmount: number };
    if (row.paidAmount > row.total) row.paidAmount = row.total;
    if (row.dueAmount < 0) row.dueAmount = Math.max(0, row.total - row.paidAmount);
  }
  const staffRows: OfflineDBSchema['staffPayments']['value'][] = staffPayments.map(
    (row) => coerce({
      ...fixDates(row),
      date: isoStr(row.date),
      userId,
      updatedAt: nowIso,
      staffName: typeof row.staffName === 'string' ? row.staffName : '',
      staffPhone: typeof row.staffPhone === 'string' ? row.staffPhone : '',
      note: typeof row.note === 'string' ? row.note : '',
    }, { amount: 'num' }) as OfflineDBSchema['staffPayments']['value']
  );
  const invRows: OfflineDBSchema['investments']['value'][] = investments.map(
    (row) => coerce({
      ...fixDates(row),
      date: isoStr(row.date),
      userId,
      updatedAt: nowIso,
      purpose: typeof row.purpose === 'string' ? row.purpose : '',
      note: typeof row.note === 'string' ? row.note : '',
    }, { amount: 'num' }) as OfflineDBSchema['investments']['value']
  );
  const dueRows: OfflineDBSchema['dueEntries']['value'][] = dueEntries.map(
    (row) => {
      const coerced = coerce({
        ...fixDates(row),
        date: isoStr(row.date) || localDateStr(),
        userId,
        customerName: typeof row.customerName === 'string' ? row.customerName : '',
        customerMobile: typeof row.customerMobile === 'string' ? row.customerMobile : '',
        customerPhotoDataUrl: typeof row.customerPhotoDataUrl === 'string' ? row.customerPhotoDataUrl : '',
        productName: typeof row.productName === 'string' ? row.productName : '',
        productPhotoDataUrl: typeof row.productPhotoDataUrl === 'string' ? row.productPhotoDataUrl : '',
        note: typeof row.note === 'string' ? row.note : '',
        schedule: normalizeSchedule(row.schedule),
        createdAt: isoStr(row.createdAt) || nowIso,
        updatedAt: nowIso,
        _synced: now,
        _dirty: Date.now(),
      }, { amount: 'num', paidAmount: 'num' });
      // Collected can never exceed the total.
      coerced.paidAmount = Math.min(Number(coerced.paidAmount) || 0, Number(coerced.amount) || 0);
      return coerced as OfflineDBSchema['dueEntries']['value'];
    }
  );
  const eiRows: OfflineDBSchema['extraIncome']['value'][] = extraIncome.map(
    (row) => coerce({
      ...fixDates(row),
      date: isoStr(row.date) || localDateStr(),
      userId,
      sourceName: typeof row.sourceName === 'string' ? row.sourceName : '',
      note: typeof row.note === 'string' ? row.note : '',
      createdAt: isoStr(row.createdAt) || nowIso,
      updatedAt: nowIso,
      _synced: now,
      _dirty: Date.now(),
    }, { amount: 'num' }) as OfflineDBSchema['extraIncome']['value']
  );
  const planRows: OfflineDBSchema['duePlans']['value'][] = duePlans.map(
    (row) => ({
      ...fixDates(row),
      userId,
      // customerKey is the group identity — never restore an empty one.
      customerKey: typeof row.customerKey === 'string' && row.customerKey.trim()
        ? row.customerKey.trim()
        : (typeof row.customerMobile === 'string' && row.customerMobile.trim()
          ? row.customerMobile.trim()
          : (typeof row.customerName === 'string' && row.customerName.trim() ? row.customerName.trim() : 'walk-in')),
      customerName: typeof row.customerName === 'string' ? row.customerName : '',
      customerMobile: typeof row.customerMobile === 'string' ? row.customerMobile : '',
      frequency: row.frequency === 'daily' || row.frequency === 'weekly' ? row.frequency : 'monthly',
      items: normalizePlanItems(row.items),
      ...(typeof row.note === 'string' && row.note ? { note: row.note } : {}),
      createdAt: isoStr(row.createdAt) || nowIso,
      updatedAt: nowIso,
      _synced: now,
      _dirty: Date.now(),
    }) as unknown as OfflineDBSchema['duePlans']['value']
  );

  // v2.56.0 — Smart Scanner & Inventory stores (shape-defended like every
  // other store: a hand-edited backup must never crash a list read).
  const codeRows: OfflineDBSchema['productCodes']['value'][] = productCodes
    .filter((r) => typeof r.productId === 'string' && r.productId && typeof r.code === 'string' && String(r.code).trim())
    .map((row) => ({
      ...fixDates(row),
      userId,
      productId: row.productId,
      code: String(row.code).trim().slice(0, 200),
      kind: row.kind === 'qr' || row.kind === 'internal' ? row.kind : 'barcode',
      ...(typeof row.format === 'string' && row.format ? { format: row.format } : {}),
      ...(typeof row.label === 'string' && row.label ? { label: row.label.slice(0, 100) } : {}),
      createdAt: isoStr(row.createdAt) || nowIso,
      updatedAt: nowIso,
      _synced: now,
      _dirty: Date.now(),
    }) as unknown as OfflineDBSchema['productCodes']['value']);
  // v2.80.0 audit B11 — a merged/hand-edited backup can carry the same code
  // twice; the live create path refuses duplicate registrations of one code
  // but the restore path only shape-filtered, so scanner resolution could
  // land on matches[0] arbitrarily. Dedupe by the SAME normalized code the
  // live guard checks (last row wins — the rule the cashEntries restore
  // already uses); nothing else about the rows is touched.
  {
    const byCode = new Map<string, OfflineDBSchema['productCodes']['value']>();
    const blankCode: OfflineDBSchema['productCodes']['value'][] = [];
    for (const r of codeRows) {
      const k = normalizeCode(String(r.code || '')) || String(r.code || '').trim();
      if (k) byCode.set(k, r);
      else blankCode.push(r);
    }
    codeRows.length = 0;
    codeRows.push(...byCode.values(), ...blankCode);
  }
  const adjRows: OfflineDBSchema['adjustments']['value'][] = adjustments
    .filter((r) => typeof r.productId === 'string' && r.productId)
    .map((row) => coerce({
      ...fixDates(row),
      userId,
      productName: typeof row.productName === 'string' ? row.productName : '',
      productBoxNumber: typeof row.productBoxNumber === 'string' ? row.productBoxNumber : '',
      reason: typeof row.reason === 'string' && row.reason.trim() ? row.reason.trim().slice(0, 100) : 'other',
      note: typeof row.note === 'string' ? row.note : '',
      status: row.status === 'approved' || row.status === 'rejected' ? row.status : 'pending',
      requestedBy: typeof row.requestedBy === 'string' ? row.requestedBy : '',
      approvedBy: typeof row.approvedBy === 'string' ? row.approvedBy : '',
      txId: typeof row.txId === 'string' && row.txId ? row.txId : undefined,
      createdAt: isoStr(row.createdAt) || nowIso,
      updatedAt: nowIso,
      _synced: now,
      _dirty: Date.now(),
    }, { previousQty: 'int', adjustedQty: 'int', difference: 'int' }) as unknown as OfflineDBSchema['adjustments']['value']);
  const logRows: OfflineDBSchema['auditLogs']['value'][] = auditLogs.map((row) => ({
    ...fixDates(row),
    userId,
    actor: typeof row.actor === 'string' ? row.actor : '',
    action: typeof row.action === 'string' && row.action ? row.action : 'unknown',
    entityType: typeof row.entityType === 'string' ? row.entityType : '',
    entityId: typeof row.entityId === 'string' ? row.entityId : '',
    ...(typeof row.summary === 'string' && row.summary ? { summary: row.summary.slice(0, 300) } : {}),
    createdAt: isoStr(row.createdAt) || nowIso,
    _synced: now,
    _dirty: Date.now(),
  }) as unknown as OfflineDBSchema['auditLogs']['value']);
  const staffUserRows: OfflineDBSchema['staffUsers']['value'][] = staffUsers
    .filter((r) => typeof r.name === 'string' && r.name.trim() && typeof r.pinHash === 'string' && r.pinHash)
    .map((row) => {
      const perms = (row.permissions && typeof row.permissions === 'object' ? row.permissions : {}) as Record<string, unknown>;
      return {
        ...fixDates(row),
        userId,
        name: String(row.name).trim().slice(0, 100),
        pinHash: String(row.pinHash),
        role: row.role === 'admin' ? 'admin' : 'staff',
        permissions: {
          scan: perms.scan !== false,
          manualSearch: perms.manualSearch !== false,
          stockIn: perms.stockIn !== false,
          stockOut: perms.stockOut !== false,
          adjustmentRequest: perms.adjustmentRequest !== false,
          viewCost: perms.viewCost === true,
          viewProfit: perms.viewProfit === true,
          viewReports: perms.viewReports === true,
        },
        active: row.active !== false,
        createdAt: isoStr(row.createdAt) || nowIso,
        updatedAt: nowIso,
        _synced: now,
        _dirty: Date.now(),
      } as unknown as OfflineDBSchema['staffUsers']['value'];
    });
  // v2.64.0 Master PRD Phase 2 — purchase & receiving rows. Every numeric
  // counter is coerced; status strings are shape-defended so a hand-edited
  // backup can never inject an unknown PO/receipt status.
  const PO_STATUSES = ['draft', 'ordered', 'partially_received', 'received', 'cancelled'];
  const poRows: OfflineDBSchema['purchases']['value'][] = purchases.map(
    (row) => coerce({
      ...fixDates(row),
      userId,
      poNumber: typeof row.poNumber === 'string' ? row.poNumber : '',
      supplier: typeof row.supplier === 'string' ? row.supplier : '',
      status: PO_STATUSES.includes(String(row.status)) ? String(row.status) : 'draft',
      createdAt: isoStr(row.createdAt) || nowIso,
      updatedAt: nowIso,
      _synced: now,
      _dirty: Date.now(),
    }, { totalQty: 'int', totalCost: 'num', receivedQty: 'int', damagedQty: 'int' }) as unknown as OfflineDBSchema['purchases']['value']
  );
  const pitemRows: OfflineDBSchema['purchaseItems']['value'][] = purchaseItems
    .filter((r) => typeof r.purchaseId === 'string' && r.purchaseId)
    .map((row) => coerce({
      ...fixDates(row),
      userId,
      purchaseId: String(row.purchaseId),
      productId: typeof row.productId === 'string' ? row.productId : '',
      productName: typeof row.productName === 'string' ? row.productName : '',
      createdAt: isoStr(row.createdAt) || nowIso,
      updatedAt: nowIso,
      _synced: now,
      _dirty: Date.now(),
    }, { orderedQty: 'int', unitCost: 'num', receivedQty: 'int', damagedQty: 'int' }) as unknown as OfflineDBSchema['purchaseItems']['value']
  );
  const grRows: OfflineDBSchema['goodsReceipts']['value'][] = goodsReceipts
    .filter((r) => typeof r.purchaseId === 'string' && r.purchaseId)
    .map((row) => coerce({
      ...fixDates(row),
      userId,
      purchaseId: String(row.purchaseId),
      receiptNumber: typeof row.receiptNumber === 'string' ? row.receiptNumber : '',
      status: row.status === 'confirmed' ? 'confirmed' : 'draft',
      createdAt: isoStr(row.createdAt) || nowIso,
      updatedAt: nowIso,
      _synced: now,
      _dirty: Date.now(),
    }, { totalReceivedQty: 'int', totalDamagedQty: 'int', totalCost: 'num' }) as unknown as OfflineDBSchema['goodsReceipts']['value']
  );
  const griRows: OfflineDBSchema['goodsReceiptItems']['value'][] = goodsReceiptItems
    .filter((r) => typeof r.receiptId === 'string' && r.receiptId)
    .map((row) => coerce({
      ...fixDates(row),
      userId,
      receiptId: String(row.receiptId),
      purchaseId: typeof row.purchaseId === 'string' ? row.purchaseId : '',
      purchaseItemId: typeof row.purchaseItemId === 'string' ? row.purchaseItemId : '',
      productId: typeof row.productId === 'string' ? row.productId : '',
      productName: typeof row.productName === 'string' ? row.productName : '',
      createdAt: isoStr(row.createdAt) || nowIso,
      updatedAt: nowIso,
      _synced: now,
      _dirty: Date.now(),
    }, { receivedQty: 'int', damagedQty: 'int', unitCost: 'num' }) as unknown as OfflineDBSchema['goodsReceiptItems']['value']
  );
  // v2.65.0 Master PRD Phase 3 — label jobs. Status/size shape-defended;
  // counters coerced so a hand-edited backup can never corrupt the queue.
  const LJ_STATUSES = ['pending', 'printed', 'verified', 'applied'];
  const LJ_SIZES = ['small', 'medium', 'large', 'narrow5025', 'square4030', 'custom'];
  const ljRows: OfflineDBSchema['labelJobs']['value'][] = labelJobs
    .filter((r) => typeof r.productId === 'string' && r.productId)
    .map((row) => coerce({
      ...fixDates(row),
      userId,
      productId: String(row.productId),
      productName: typeof row.productName === 'string' ? row.productName : '',
      status: LJ_STATUSES.includes(String(row.status)) ? String(row.status) : 'pending',
      sizeKey: LJ_SIZES.includes(String(row.sizeKey)) ? String(row.sizeKey) : 'medium',
      sourceType: row.sourceType === 'receiving' ? 'receiving' : 'manual',
      createdAt: isoStr(row.createdAt) || nowIso,
      updatedAt: nowIso,
      _synced: now,
      _dirty: Date.now(),
    }, { quantity: 'int', printedCount: 'int', verifiedCount: 'int', printSessions: 'int' }) as unknown as OfflineDBSchema['labelJobs']['value']
  );
  // v2.66.0 Master PRD Phase 4 — damaged-state ledger. Kind shape-defended;
  // counters coerced (the rows are display/audit records — product mirrors
  // come from the products rows in the same backup, never recomputed).
  const DM_KINDS: DamagedMovementKind[] = ['to_damaged', 'restore', 'writeoff', 'receiving_damaged', 'return_damaged'];
  const dmRows: OfflineDBSchema['damagedMovements']['value'][] = damagedMovements
    .filter((r) => typeof r.productId === 'string' && r.productId)
    .map((row) => coerce({
      ...fixDates(row),
      userId,
      productId: String(row.productId),
      productName: typeof row.productName === 'string' ? row.productName : '',
      kind: DM_KINDS.includes(String(row.kind) as DamagedMovementKind) ? String(row.kind) : 'to_damaged',
      createdAt: isoStr(row.createdAt) || nowIso,
      updatedAt: nowIso,
      _synced: now,
      _dirty: Date.now(),
    }, { quantity: 'int', previousDamaged: 'int', newDamaged: 'int' }) as unknown as OfflineDBSchema['damagedMovements']['value']
  );

  // v2.68.0 Master PRD Phase 6 — serial/IMEI registry + return/exchange
  // credit notes. Identities string-guarded; lifecycle shape-defended;
  // counters coerced. Rows are history — restored exactly as exported.
  const SI_STATUSES: string[] = ['available', 'sold', 'returned'];
  const siRows: OfflineDBSchema['serialItems']['value'][] = serialItems
    .filter((r) => typeof r.productId === 'string' && r.productId && typeof r.imei1 === 'string' && r.imei1.trim() !== '')
    .map((row) => coerce({
      ...fixDates(row),
      userId,
      productId: String(row.productId),
      productName: typeof row.productName === 'string' ? row.productName : '',
      imei1: String(row.imei1).trim(),
      status: SI_STATUSES.includes(String(row.status)) ? String(row.status) : 'available',
      createdAt: isoStr(row.createdAt) || nowIso,
      updatedAt: nowIso,
      _synced: now,
      _dirty: Date.now(),
    }, { warrantyMonths: 'int', purchasePrice: 'num', sellingPrice: 'num' }) as unknown as OfflineDBSchema['serialItems']['value']
  );
  // v2.80.0 audit B11 — the same merged-backup risk for the IMEI registry:
  // duplicate rows for ONE physical unit let a sale flip one row to 'sold'
  // while its twin stayed 'available' (ghost double-sell) and lifecycle
  // writes landed on the wrong row. Dedupe by normalized imei1 (last row
  // wins, mirroring the cashEntries restore rule); the live registry never
  // allows duplicates, so this only restores what the live path would have
  // accepted.
  {
    const byImei = new Map<string, OfflineDBSchema['serialItems']['value']>();
    const imeiless: OfflineDBSchema['serialItems']['value'][] = [];
    for (const r of siRows) {
      const k = String(r.imei1 || '').trim().toLowerCase();
      if (k) byImei.set(k, r);
      else imeiless.push(r);
    }
    siRows.length = 0;
    siRows.push(...byImei.values(), ...imeiless);
  }
  const reRows: OfflineDBSchema['returnExchanges']['value'][] = returnExchanges
    .filter((r) => typeof r.billId === 'string' && r.billId)
    .map((row) => coerce({
      ...fixDates(row),
      userId,
      billId: String(row.billId),
      billNumber: typeof row.billNumber === 'string' ? row.billNumber : '',
      kind: String(row.kind) === 'exchange' ? 'exchange' : 'return',
      refundMethod: PLAIN_REFUND_METHODS.includes(String(row.refundMethod) as ReturnRefundMethod) || String(row.refundMethod) === 'exchange'
        ? String(row.refundMethod)
        : 'cash',
      createdAt: isoStr(row.createdAt) || nowIso,
      updatedAt: nowIso,
      _synced: now,
      _dirty: Date.now(),
    }, { refundTotal: 'num', refundCash: 'num', dueCredit: 'num' }) as unknown as OfflineDBSchema['returnExchanges']['value']
  );

  // 2. One readwrite transaction across ALL stores: wipe this user's rows,
  //    write the imported ones, swap billingSettings — all or nothing.
  const db = await getOfflineDB();
  const tx = db.transaction(
    ['categories', 'products', 'transactions', 'expenses', 'cashEntries', 'serviceTransactions', 'bills', 'staffPayments', 'investments', 'dueEntries', 'extraIncome', 'duePlans', 'productCodes', 'adjustments', 'auditLogs', 'staffUsers', 'purchases', 'purchaseItems', 'goodsReceipts', 'goodsReceiptItems', 'labelJobs', 'damagedMovements', 'serialItems', 'returnExchanges', 'billingSettings'],
    'readwrite'
  );

  for (const store of ['categories', 'products', 'transactions', 'expenses', 'cashEntries', 'serviceTransactions', 'bills', 'staffPayments', 'investments', 'dueEntries', 'extraIncome', 'duePlans', 'productCodes', 'adjustments', 'auditLogs', 'staffUsers', 'purchases', 'purchaseItems', 'goodsReceipts', 'goodsReceiptItems', 'labelJobs', 'damagedMovements', 'serialItems', 'returnExchanges'] as const) {
    const os = tx.objectStore(store);
    const keys = await os.index('by-userId').getAllKeys(userId);
    for (const key of keys) void os.delete(key);
  }

  for (const row of catRows) void tx.objectStore('categories').put(row);
  for (const row of prodRows) void tx.objectStore('products').put(row);
  for (const row of txnRows) void tx.objectStore('transactions').put(row);
  for (const row of expRows) void tx.objectStore('expenses').put(row);
  for (const row of cashRows) void tx.objectStore('cashEntries').put(row);
  for (const row of svcRows) void tx.objectStore('serviceTransactions').put(row);
  for (const row of billRows) void tx.objectStore('bills').put(row);
  for (const row of staffRows) void tx.objectStore('staffPayments').put(row);
  for (const row of invRows) void tx.objectStore('investments').put(row);
  for (const row of dueRows) void tx.objectStore('dueEntries').put(row);
  for (const row of eiRows) void tx.objectStore('extraIncome').put(row);
  for (const row of planRows) void tx.objectStore('duePlans').put(row);
  for (const row of codeRows) void tx.objectStore('productCodes').put(row);
  for (const row of adjRows) void tx.objectStore('adjustments').put(row);
  for (const row of logRows) void tx.objectStore('auditLogs').put(row);
  for (const row of staffUserRows) void tx.objectStore('staffUsers').put(row);
  for (const row of poRows) void tx.objectStore('purchases').put(row);
  for (const row of pitemRows) void tx.objectStore('purchaseItems').put(row);
  for (const row of grRows) void tx.objectStore('goodsReceipts').put(row);
  for (const row of griRows) void tx.objectStore('goodsReceiptItems').put(row);
  for (const row of ljRows) void tx.objectStore('labelJobs').put(row);
  for (const row of dmRows) void tx.objectStore('damagedMovements').put(row);
  for (const row of siRows) void tx.objectStore('serialItems').put(row);
  for (const row of reRows) void tx.objectStore('returnExchanges').put(row);

  if (billingSettings) {
    void tx.objectStore('billingSettings').put({
      ...DEFAULT_BILLING_SETTINGS,
      ...billingSettings,
      userId,
      updatedAt: nowIso,
      // v2.47.0 audit fix: stamp like every other restored store — without
      // _dirty a pull landing between restore and push could silently revert
      // the restored settings to the cloud's pre-restore copy.
      _synced: now,
      _dirty: Date.now(),
    } as OfflineDBSchema['billingSettings']['value']);
  }

  // Commits everything or nothing — any failed request rejects and rolls back.
  await tx.done;

  // v2.47.0 audit fix (restore REPLACE semantics): queued tombstones for rows
  // that the backup RESTORED used to kill those rows on the very next push
  // (pendingDeletes ran before the push candidates, and a tomb whose ver
  // tied/exceeded the import timestamp deleted the just-restored row locally
  // AND in the cloud). The user restored this data on purpose — drop every
  // queued delete that points at a row present in the backup. Deletes for
  // rows ABSENT from the backup stay queued (restore = replace).
  try {
    const restoredPairs = new Set<string>();
    const addPairs = (store: string, rows: { id?: string }[]) => {
      for (const r of rows) if (r && typeof r.id === 'string' && r.id) restoredPairs.add(`${store}:${r.id}`);
    };
    addPairs('categories', catRows);
    addPairs('products', prodRows);
    addPairs('transactions', txnRows);
    addPairs('expenses', expRows);
    addPairs('cashEntries', cashRows);
    addPairs('serviceTransactions', svcRows);
    addPairs('bills', billRows);
    addPairs('staffPayments', staffRows);
    addPairs('investments', invRows);
    addPairs('dueEntries', dueRows);
    addPairs('extraIncome', eiRows);
    addPairs('duePlans', planRows);
    addPairs('productCodes', codeRows);
    addPairs('adjustments', adjRows);
    addPairs('auditLogs', logRows);
    addPairs('staffUsers', staffUserRows);
    addPairs('purchases', poRows);
    addPairs('purchaseItems', pitemRows);
    addPairs('goodsReceipts', grRows);
    addPairs('goodsReceiptItems', griRows);
    addPairs('labelJobs', ljRows);
    addPairs('damagedMovements', dmRows);
    addPairs('serialItems', siRows);
    addPairs('returnExchanges', reRows);
    const pdTx = db.transaction('pendingDeletes', 'readwrite');
    const pending = await pdTx.store.getAll();
    for (const p of pending) {
      if (p.userId === userId && restoredPairs.has(`${p.storeName}:${p.itemId}`)) void pdTx.store.delete(p.id);
    }
    await pdTx.done;
  } catch { /* non-fatal — worst case the row re-deletes on push */ }

  notifyLocalDataChanged(userId);
  return { message: 'Backup imported successfully' };
}

// ============ RESET DATA (Local) ============

export async function resetDataOffline(userId: string) {
  await clearOfflineData(userId);
  // v2.73.0 — a deliberate full reset also un-arms the starter-category seed
  // flag, so a genuinely fresh shop gets the 20 starters again on next boot.
  try { localStorage.removeItem(CAT_SEED_DONE_KEY); } catch { /* private mode */ }
  notifyLocalDataChanged(userId);
  // Wipe the cloud mirror too — otherwise the cloud copy flows straight back
  // in on the next sync and "Reset All Data" looks broken (and wipes the
  // user's data on their OTHER devices as soon as it re-arrives).
  notifyLocalWipe(userId);
  return { message: 'All data reset successfully' };
}

// ============ SMART SCANNER & INVENTORY SERVICES (v2.56.0 PRD) ============
//
// Service-layer additions for the Smart Product Scanner & Inventory module.
// Every write is atomic where it must be (dup-checks and stock math share the
// tx with the write), every row is stamped _dirty for the D1 sync engine, and
// every privileged action lands in the append-only auditLogs store.

// ---- shared helpers ----

const MAX_CODE_LEN = 200;

function normalizeCode(raw: string): string {
  return String(raw ?? '').trim().slice(0, MAX_CODE_LEN);
}

function isValidCodeKind(kind: string): kind is ProductCodeKind {
  return kind === 'barcode' || kind === 'qr' || kind === 'internal';
}

const CODE_FORMATS: readonly string[] = ['EAN13', 'EAN8', 'UPC-A', 'UPC-E', 'CODE128', 'CODE39', 'ITF', 'QR'];

function normalizeCodeFormat(raw: string): ProductCodeFormat | undefined {
  const s = String(raw ?? '').trim().toUpperCase();
  return CODE_FORMATS.includes(s) ? (s as ProductCodeFormat) : undefined;
}

/** Append one privileged-action record. Best-effort: the authoritative state
 *  always lives in the business row itself; the log must never block it. */
async function appendAuditLog(input: {
  userId: string;
  actor?: string;
  action: string;
  entityType: string;
  entityId: string;
  summary?: string;
}): Promise<void> {
  try {
    const now = new Date().toISOString();
    const row = {
      id: generateRecordId(),
      userId: input.userId,
      actor: String(input.actor ?? '').trim().slice(0, 100),
      action: input.action,
      entityType: input.entityType,
      entityId: input.entityId,
      ...(input.summary ? { summary: String(input.summary).slice(0, 300) } : {}),
      createdAt: now,
      _synced: Date.now(),
      _dirty: Date.now(),
    } as OfflineDBSchema['auditLogs']['value'];
    const db = await getOfflineDB();
    await db.put('auditLogs', row);
    notifyLocalDataChanged(input.userId);
  } catch {
    // non-fatal — the log is an audit aid, never a gate
  }
}

// ---- product barcode / QR map ----

/**
 * Registers one code ↔ product mapping (PRD §4 "barcode assignment" / §8).
 * The duplicate check runs INSIDE the write transaction — two concurrent
 * registrations of the same code can never both pass (same guarantee the
 * product-name dup guard got in v2.55.0). When the product has no primary
 * display barcode yet, the first 'barcode' kind code fills Product.barcode.
 */
export async function addProductCodeOffline(input: {
  userId: string;
  productId: string;
  code: string;
  kind: ProductCodeKind | string;
  format?: string;
  label?: string;
}): Promise<{ productCode: ProductCode }> {
  const code = normalizeCode(input.code);
  if (!code) throw new Error('Code is required');
  if (!isValidCodeKind(String(input.kind))) throw new Error('Invalid code kind');
  const kind = input.kind as ProductCodeKind;
  const format = normalizeCodeFormat(String(input.format ?? ''));
  const label = String(input.label ?? '').trim().slice(0, 100) || undefined;

  const db = await getOfflineDB();
  const now = new Date().toISOString();
  const row = {
    id: generateRecordId(),
    userId: input.userId,
    productId: input.productId,
    code,
    kind,
    ...(format ? { format } : {}),
    ...(label ? { label } : {}),
    createdAt: now,
    updatedAt: now,
    _synced: Date.now(),
    _dirty: Date.now(),
  } as OfflineDBSchema['productCodes']['value'];

  const tx = db.transaction(['productCodes', 'products'], 'readwrite');
  const product = await tx.objectStore('products').get(input.productId);
  if (!product || product.userId !== input.userId) {
    tx.abort();
    try { await tx.done; } catch { /* aborted as intended */ }
    throw new Error('Product not found');
  }
  // Duplicate registration guard — scoped to THIS account (a shared device's
  // other account may reuse the same physical code). In-tx: race-proof.
  const sameCode = await tx.objectStore('productCodes').index('by-code').getAll(code);
  const dup = sameCode.find((r) => r.userId === input.userId);
  if (dup) {
    tx.abort();
    try { await tx.done; } catch { /* aborted as intended */ }
    throw new Error(`This code is already registered (product "${String(dup.code || '')}" — id ${dup.productId === input.productId ? 'same product' : 'another product'})`);
  }
  tx.objectStore('productCodes').put(row);
  // First manufacturer barcode becomes the product's primary display code.
  if (kind === 'barcode' && !String(product.barcode ?? '').trim()) {
    tx.objectStore('products').put({
      ...product,
      barcode: code,
      updatedAt: now,
      _synced: Date.now(),
      _dirty: Date.now(),
    } as OfflineDBSchema['products']['value']);
  }
  await tx.done;

  notifyLocalDataChanged(input.userId);
  void appendAuditLog({
    userId: input.userId,
    action: 'product.code.add',
    entityType: 'productCode',
    entityId: row.id,
    summary: `${product.name}: ${kind} ${code}`,
  });
  return { productCode: stripSync<ProductCode>(row) };
}

/**
 * The scanner's lookup: code → product (PRD §4). Multi-code map first, then
 * the product's own barcode/sku/internalCode fields. Returns null = "Product
 * Not Found" (the UI decides the Add-New flow). Scanned values are ONLY ever
 * looked up — never executed/opened (PRD §3.2 QR safety).
 */
export async function findProductByCodeOffline(userId: string, rawCode: string): Promise<Product | null> {
  const code = normalizeCode(rawCode);
  if (!code) return null;
  const db = await getOfflineDB();
  const matches = (await offlineProductCodes.getAllByCode(code)).filter((r) => r.userId === userId);
  if (matches.length > 0) {
    const product = await db.get('products', matches[0].productId);
    if (product && product.userId === userId) return stripSync<Product>(product);
  }
  // Fallback: direct field match (rows created before the code map existed).
  const all = await db.getAllFromIndex('products', 'by-userId', userId);
  const q = code.toLowerCase();
  const hit = all.find((p) =>
    (p.barcode && String(p.barcode).toLowerCase() === q) ||
    (p.sku && String(p.sku).toLowerCase() === q) ||
    (p.internalCode && String(p.internalCode).toLowerCase() === q)
  );
  return hit ? stripSync<Product>(hit) : null;
}

export async function listProductCodesOffline(userId: string, productId?: string): Promise<ProductCode[]> {
  const rows = productId
    ? await offlineProductCodes.getByProduct(userId, productId)
    : await offlineProductCodes.getAll(userId);
  return rows
    .map((r) => stripSync<ProductCode>(r))
    .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
}

// ---- stock adjustment requests (staff → admin) ----

/**
 * Staff submits a stock adjustment REQUEST (PRD §7). NOTHING touches stock
 * here — the product row is only read to snapshot the current quantity.
 */
export async function createStockAdjustmentOffline(input: {
  userId: string;
  productId: string;
  adjustedQty: number;
  reason: string;
  note?: string;
  requestedBy?: string;
}): Promise<{ adjustment: StockAdjustment }> {
  const db = await getOfflineDB();
  const adjustedQty = Math.max(0, Math.floor(Number(input.adjustedQty)) || 0);
  const reason = String(input.reason ?? '').trim().slice(0, 100);
  if (!reason) throw new Error('Reason is required');

  const now = new Date().toISOString();
  const tx = db.transaction(['products', 'adjustments'], 'readwrite');
  const product = await tx.objectStore('products').get(input.productId);
  if (!product || product.userId !== input.userId) {
    tx.abort();
    try { await tx.done; } catch { /* aborted as intended */ }
    throw new Error('Product not found');
  }
  const previousQty = product.quantity || 0;
  const difference = adjustedQty - previousQty;
  if (difference === 0) {
    tx.abort();
    try { await tx.done; } catch { /* aborted as intended */ }
    throw new Error('Adjusted quantity equals current stock — nothing to adjust');
  }
  const row = {
    id: generateRecordId(),
    userId: input.userId,
    productId: input.productId,
    productName: product.name,
    productBoxNumber: product.boxNumber ?? '',
    previousQty,
    adjustedQty,
    difference,
    reason,
    ...(input.note ? { note: String(input.note).trim().slice(0, 300) } : {}),
    status: 'pending' as const,
    requestedBy: String(input.requestedBy ?? '').trim().slice(0, 100),
    requestedAt: now,
    createdAt: now,
    updatedAt: now,
    _synced: Date.now(),
    _dirty: Date.now(),
  } as OfflineDBSchema['adjustments']['value'];
  tx.objectStore('adjustments').put(row);
  await tx.done;

  notifyLocalDataChanged(input.userId);
  void appendAuditLog({
    userId: input.userId,
    actor: row.requestedBy,
    action: 'adjustment.request',
    entityType: 'adjustment',
    entityId: row.id,
    summary: `${product.name}: ${previousQty} → ${adjustedQty} (${reason})`,
  });
  return { adjustment: stripSync<StockAdjustment>(row) };
}

/**
 * Admin approves/rejects an adjustment (PRD §7/§14). Approval NEVER writes
 * stock blind — the product is re-read INSIDE the tx (stock may have moved
 * since the request) and the delta is mirrored as a `correction:true`
 * transaction in the SAME atomic tx, exactly like the product-screen
 * quantity-edit path. Stock can never go negative (target ≥ 0 clamped).
 */
export async function decideStockAdjustmentOffline(input: {
  userId: string;
  adjustmentId: string;
  approve: boolean;
  decidedBy?: string;
}): Promise<{ adjustment: StockAdjustment }> {
  const db = await getOfflineDB();
  const tx = db.transaction(['products', 'transactions', 'adjustments'], 'readwrite');
  const adj = await tx.objectStore('adjustments').get(input.adjustmentId);
  if (!adj || adj.userId !== input.userId) {
    tx.abort();
    try { await tx.done; } catch { /* aborted as intended */ }
    throw new Error('Adjustment not found');
  }
  if (adj.status !== 'pending') {
    tx.abort();
    try { await tx.done; } catch { /* aborted as intended */ }
    throw new Error('Adjustment was already decided');
  }
  const product = await tx.objectStore('products').get(adj.productId);
  if (!product || product.userId !== input.userId) {
    tx.abort();
    try { await tx.done; } catch { /* aborted as intended */ }
    throw new Error('Product no longer exists — cannot apply this adjustment');
  }

  const now = new Date().toISOString();
  const decidedBy = String(input.decidedBy ?? '').trim().slice(0, 100);
  const previousQty = product.quantity || 0;
  let correctionRow: OfflineDBSchema['transactions']['value'] | null = null;

  if (input.approve) {
    // Re-verify against CURRENT stock, not the request-time snapshot.
    const target = Math.max(0, Math.floor(Number(adj.adjustedQty)) || 0);
    const delta = target - previousQty;
    if (delta !== 0) {
      const effectivePurchasePrice = product.purchasePrice || 0;
      correctionRow = {
        id: generateRecordId(),
        productId: product.id,
        type: delta > 0 ? 'STOCK_IN' : 'STOCK_OUT',
        quantity: Math.abs(delta),
        unitPrice: delta > 0 ? effectivePurchasePrice : 0,
        totalAmount: delta > 0 ? effectivePurchasePrice * delta : 0,
        date: localDateStr(new Date(now)),
        userId: input.userId,
        createdAt: now,
        // correction:true ⇒ excluded from every revenue/profit surface
        // (isRevenueSale) — an approval is bookkeeping, not a sale.
        correction: true,
        reason: 'correction',
        note: `Adjustment ${adj.id.slice(0, 8)} (${adj.reason})`,
        previousStock: previousQty,
        newStock: previousQty + delta,
        createdBy: decidedBy,
        product: {
          id: product.id,
          name: product.name,
          purchasePrice: effectivePurchasePrice,
          sellingPrice: product.sellingPrice || 0,
        },
        _synced: Date.now(),
        _dirty: Date.now(),
      };
      tx.objectStore('transactions').put(correctionRow);
      tx.objectStore('products').put({
        ...product,
        quantity: previousQty + delta,
        updatedAt: now,
        _synced: Date.now(),
        _dirty: Date.now(),
      } as OfflineDBSchema['products']['value']);
    }
  }

  const decided = {
    ...adj,
    status: (input.approve ? 'approved' : 'rejected') as 'approved' | 'rejected',
    approvedBy: decidedBy,
    decidedAt: now,
    ...(correctionRow ? { txId: correctionRow.id } : {}),
    updatedAt: now,
    _synced: Date.now(),
    _dirty: Date.now(),
  } as OfflineDBSchema['adjustments']['value'];
  tx.objectStore('adjustments').put(decided);
  await tx.done;

  notifyLocalDataChanged(input.userId);
  void appendAuditLog({
    userId: input.userId,
    actor: decidedBy,
    action: input.approve ? 'adjustment.approve' : 'adjustment.reject',
    entityType: 'adjustment',
    entityId: adj.id,
    summary: `${adj.productName}: ${adj.previousQty} → ${adj.adjustedQty}${correctionRow ? '' : ' (stock already at target)'}`,
  });
  return { adjustment: stripSync<StockAdjustment>(decided) };
}

/**
 * Read API for the adjustment register (PRD Phase 6 UI). Returns every
 * adjustment of the user — the caller filters by status — newest request
 * first. Legacy/cloud rows that somehow miss `requestedAt` sort last
 * (guarded comparator, same pattern as every list read since v2.53).
 */
export async function listStockAdjustmentsOffline(userId: string): Promise<StockAdjustment[]> {
  const rows = await offlineAdjustments.getAll(userId);
  return rows
    .map((r) => stripSync<StockAdjustment>(r))
    .sort((a, b) => String(b.requestedAt || '').localeCompare(String(a.requestedAt || '')));
}

// ---- audit log read API (paginated, PRD §21) ----
// v2.77.0 dead-code audit — the paginated read wrapper was never wired into
// any UI; the appendAuditLog writes and the backup/restore of the store stay.

// ============ PURCHASE MANAGEMENT & GOODS RECEIVING (v2.64.0 — Master PRD Phase 2) ============
//
// Purchase Orders (PO) + Goods Receipts (GRN). Design rules (Master PRD +
// Phase-1 audit Part D):
//   • Draft POs and draft receipts move ZERO stock — only a CONFIRMED receipt
//     mints immutable STOCK_IN transactions (previousStock/newStock audit).
//   • Confirm is an idempotent, atomic, in-tx re-checked operation: the receipt
//     status is re-read INSIDE the transaction, so a double-tap or a second
//     device can never double-count stock (same pattern as confirmDraftBill).
//   • Partial receiving is first-class (multi sessions), excess receiving is
//     allowed and surfaced (ordered vs received counters), damaged qty is
//     RECORDED on the receipt/PO lines but never stocked (Phase-4 decision R4).
//   • History is never deleted: confirmed receipts are permanent; deletes exist
//     for DRAFTS only. Cancelled POs keep their history.
//   • FIFO: receiving cost flows into the standard FIFO consumption chain via
//     the STOCK_IN row's unitPrice (same semantics as the Stock In screen).

/** PO-<DDMMYY>-<NNNN> / GRN-<DDMMYY>-<NNNN> per-day sequence, collision-checked
 *  against every existing row — allocated INSIDE the caller's atomic tx. */
function nextPurchaseNumberFromRows(
  rows: { poNumber?: string }[],
  prefix: string
): string {
  const now = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  const dayKey = `${p(now.getDate())}${p(now.getMonth() + 1)}${String(now.getFullYear()).slice(-2)}`;
  const dayPrefix = `${prefix}-${dayKey}-`;
  let maxSeq = 0;
  const taken = new Set<string>();
  for (const r of rows) {
    const num = typeof r.poNumber === 'string' ? r.poNumber : '';
    if (num.startsWith(dayPrefix)) {
      taken.add(num);
      const seq = parseInt(num.slice(dayPrefix.length), 10);
      if (Number.isFinite(seq) && seq > maxSeq) maxSeq = seq;
    }
  }
  let seq = maxSeq + 1;
  let candidate = `${dayPrefix}${String(seq).padStart(4, '0')}`;
  while (taken.has(candidate)) {
    seq += 1;
    candidate = `${dayPrefix}${String(seq).padStart(4, '0')}`;
  }
  return candidate;
}

function nextReceiptNumberFromRows(
  rows: { receiptNumber?: string }[],
  prefix: string
): string {
  const now = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  const dayKey = `${p(now.getDate())}${p(now.getMonth() + 1)}${String(now.getFullYear()).slice(-2)}`;
  const dayPrefix = `${prefix}-${dayKey}-`;
  let maxSeq = 0;
  const taken = new Set<string>();
  for (const r of rows) {
    const num = typeof r.receiptNumber === 'string' ? r.receiptNumber : '';
    if (num.startsWith(dayPrefix)) {
      taken.add(num);
      const seq = parseInt(num.slice(dayPrefix.length), 10);
      if (Number.isFinite(seq) && seq > maxSeq) maxSeq = seq;
    }
  }
  let seq = maxSeq + 1;
  let candidate = `${dayPrefix}${String(seq).padStart(4, '0')}`;
  while (taken.has(candidate)) {
    seq += 1;
    candidate = `${dayPrefix}${String(seq).padStart(4, '0')}`;
  }
  return candidate;
}

export interface PurchaseLineInput {
  productId: string;
  orderedQty: number;
  unitCost: number;
}

const RECEIVABLE_PO_STATUSES = ['ordered', 'partially_received', 'received'];

function cleanSupplier(v: unknown): string {
  return String(v ?? '').trim().slice(0, 100);
}

function cleanOptionalStr(v: unknown, max: number): string | undefined {
  const s = String(v ?? '').trim().slice(0, max);
  return s ? s : undefined;
}

/**
 * Create a Purchase Order (draft or ordered). The PO number is allocated
 * INSIDE the atomic tx; every product line is validated against the products
 * store in the same tx. Draft POs never touch stock.
 */
export async function createPurchaseOrderOffline(input: {
  userId: string;
  supplier: string;
  supplierPhone?: string;
  expectedDate?: string;
  note?: string;
  items: PurchaseLineInput[];
  status?: 'draft' | 'ordered';
  createdBy?: string;
}): Promise<{ purchase: PurchaseOrder; items: PurchaseItem[] }> {
  const userId = input.userId;
  const supplier = cleanSupplier(input.supplier);
  if (!supplier) throw new Error('Supplier name is required');
  const status = input.status === 'ordered' ? 'ordered' : 'draft';

  // Normalize lines first (dedupe by product — a PO line per product).
  const lineMap = new Map<string, { orderedQty: number; unitCost: number }>();
  for (const raw of Array.isArray(input.items) ? input.items : []) {
    const productId = String(raw?.productId ?? '').trim();
    if (!productId) continue;
    const qty = Math.floor(Number(raw?.orderedQty));
    const cost = Number(raw?.unitCost ?? 0);
    if (!Number.isFinite(qty) || qty <= 0) throw new Error('Ordered quantity must be a positive whole number');
    if (!Number.isFinite(cost) || cost < 0) throw new Error('Unit cost cannot be negative');
    const prev = lineMap.get(productId);
    if (prev) {
      // Same product twice → merge quantities at the LAST entered cost.
      lineMap.set(productId, { orderedQty: prev.orderedQty + qty, unitCost: cost });
    } else {
      lineMap.set(productId, { orderedQty: qty, unitCost: cost });
    }
  }
  if (lineMap.size === 0) throw new Error('Add at least one product to the purchase order');

  const db = await getOfflineDB();
  const now = new Date().toISOString();
  const tx = db.transaction(['purchases', 'purchaseItems', 'products'], 'readwrite');
  const poStore = tx.objectStore('purchases');
  const piStore = tx.objectStore('purchaseItems');
  const prodStore = tx.objectStore('products');

  const existingPos = (await poStore.index('by-userId').getAll(userId)) as OfflineDBSchema['purchases']['value'][];
  const poNumber = nextPurchaseNumberFromRows(existingPos, 'PO');

  const itemId = generateRecordId();
  const totalQty = [...lineMap.values()].reduce((s, l) => s + l.orderedQty, 0);
  const totalCost = round2([...lineMap.values()].reduce((s, l) => s + l.orderedQty * l.unitCost, 0));

  const purchase = {
    id: itemId,
    userId,
    poNumber,
    supplier,
    ...(cleanOptionalStr(input.supplierPhone, 30) ? { supplierPhone: cleanOptionalStr(input.supplierPhone, 30) } : {}),
    ...(cleanOptionalStr(input.expectedDate, 10) ? { expectedDate: cleanOptionalStr(input.expectedDate, 10) } : {}),
    ...(cleanOptionalStr(input.note, 300) ? { note: cleanOptionalStr(input.note, 300) } : {}),
    status,
    totalQty,
    totalCost,
    receivedQty: 0,
    damagedQty: 0,
    ...(String(input.createdBy ?? '').trim() ? { createdBy: String(input.createdBy).trim().slice(0, 100) } : {}),
    createdAt: now,
    updatedAt: now,
    _synced: Date.now(),
    _dirty: Date.now(),
  } as OfflineDBSchema['purchases']['value'];
  poStore.put(purchase);

  const items: OfflineDBSchema['purchaseItems']['value'][] = [];
  for (const [productId, line] of lineMap) {
    const product = await prodStore.get(productId);
    if (!product || product.userId !== userId) {
      tx.abort();
      try { await tx.done; } catch { /* aborted as intended */ }
      throw new Error('One of the ordered products no longer exists');
    }
    items.push({
      id: generateRecordId(),
      userId,
      purchaseId: purchase.id,
      productId,
      productName: product.name,
      orderedQty: line.orderedQty,
      unitCost: line.unitCost,
      receivedQty: 0,
      damagedQty: 0,
      createdAt: now,
      updatedAt: now,
      _synced: Date.now(),
      _dirty: Date.now(),
    } as OfflineDBSchema['purchaseItems']['value']);
  }
  for (const row of items) piStore.put(row);
  await tx.done;

  notifyLocalDataChanged(userId);
  void appendAuditLog({
    userId,
    actor: String(input.createdBy ?? '').trim().slice(0, 100),
    action: 'purchase.create',
    entityType: 'purchase',
    entityId: purchase.id,
    summary: `${poNumber} · ${supplier} · ${items.length} item(s) · qty ${totalQty} (${status})`,
  });
  return {
    purchase: stripSync<PurchaseOrder>(purchase),
    items: items.map((r) => stripSync<PurchaseItem>(r)),
  };
}

/** Edit a DRAFT purchase order (header and/or full line replacement).
 *  Only drafts are editable — an ordered PO is a sent document. */
export async function updatePurchaseDraftOffline(input: {
  userId: string;
  purchaseId: string;
  supplier?: string;
  supplierPhone?: string;
  expectedDate?: string;
  note?: string;
  items?: PurchaseLineInput[];
}): Promise<{ purchase: PurchaseOrder; items: PurchaseItem[] }> {
  const db = await getOfflineDB();
  const now = new Date().toISOString();
  const tx = db.transaction(['purchases', 'purchaseItems', 'products'], 'readwrite');
  const poStore = tx.objectStore('purchases');
  const piStore = tx.objectStore('purchaseItems');

  const po = await poStore.get(input.purchaseId);
  if (!po || po.userId !== input.userId) {
    tx.abort();
    try { await tx.done; } catch { /* aborted as intended */ }
    throw new Error('Purchase order not found');
  }
  if (po.status !== 'draft') {
    tx.abort();
    try { await tx.done; } catch { /* aborted as intended */ }
    throw new Error('Only draft purchase orders can be edited');
  }

  let updated: OfflineDBSchema['purchases']['value'] = {
    ...po,
    updatedAt: now,
    _synced: Date.now(),
    _dirty: Date.now(),
  };
  if (input.supplier !== undefined) {
    const supplier = cleanSupplier(input.supplier);
    if (!supplier) {
      tx.abort();
      try { await tx.done; } catch { /* aborted as intended */ }
      throw new Error('Supplier name is required');
    }
    updated = { ...updated, supplier };
  }
  if (input.supplierPhone !== undefined) {
    const phone = cleanOptionalStr(input.supplierPhone, 30);
    updated = phone ? { ...updated, supplierPhone: phone } : { ...updated, supplierPhone: undefined };
  }
  if (input.expectedDate !== undefined) {
    const d = cleanOptionalStr(input.expectedDate, 10);
    updated = d ? { ...updated, expectedDate: d } : { ...updated, expectedDate: undefined };
  }
  if (input.note !== undefined) {
    const note = cleanOptionalStr(input.note, 300);
    updated = note ? { ...updated, note } : { ...updated, note: undefined };
  }

  let finalItems: OfflineDBSchema['purchaseItems']['value'][];
  if (input.items !== undefined) {
    // Full replacement (drafts have zero receipts, so counters are always 0).
    const lineMap = new Map<string, { orderedQty: number; unitCost: number }>();
    for (const raw of Array.isArray(input.items) ? input.items : []) {
      const productId = String(raw?.productId ?? '').trim();
      if (!productId) continue;
      const qty = Math.floor(Number(raw?.orderedQty));
      const cost = Number(raw?.unitCost ?? 0);
      if (!Number.isFinite(qty) || qty <= 0) {
        tx.abort();
        try { await tx.done; } catch { /* aborted as intended */ }
        throw new Error('Ordered quantity must be a positive whole number');
      }
      if (!Number.isFinite(cost) || cost < 0) {
        tx.abort();
        try { await tx.done; } catch { /* aborted as intended */ }
        throw new Error('Unit cost cannot be negative');
      }
      const prev = lineMap.get(productId);
      lineMap.set(productId, prev ? { orderedQty: prev.orderedQty + qty, unitCost: cost } : { orderedQty: qty, unitCost: cost });
    }
    if (lineMap.size === 0) {
      tx.abort();
      try { await tx.done; } catch { /* aborted as intended */ }
      throw new Error('Add at least one product to the purchase order');
    }
    // Remove old lines, write the new ones.
    const oldKeys = await piStore.index('by-purchaseId').getAllKeys(po.id);
    for (const k of oldKeys) piStore.delete(k);
    finalItems = [];
    for (const [productId, line] of lineMap) {
      const product = await tx.objectStore('products').get(productId);
      if (!product || product.userId !== input.userId) {
        tx.abort();
        try { await tx.done; } catch { /* aborted as intended */ }
        throw new Error('One of the ordered products no longer exists');
      }
      finalItems.push({
        id: generateRecordId(),
        userId: input.userId,
        purchaseId: po.id,
        productId,
        productName: product.name,
        orderedQty: line.orderedQty,
        unitCost: line.unitCost,
        receivedQty: 0,
        damagedQty: 0,
        createdAt: now,
        updatedAt: now,
        _synced: Date.now(),
        _dirty: Date.now(),
      } as OfflineDBSchema['purchaseItems']['value']);
    }
    updated = {
      ...updated,
      totalQty: finalItems.reduce((s, l) => s + l.orderedQty, 0),
      totalCost: round2(finalItems.reduce((s, l) => s + l.orderedQty * l.unitCost, 0)),
    };
    for (const row of finalItems) piStore.put(row);
  } else {
    finalItems = (await piStore.index('by-purchaseId').getAll(po.id)) as OfflineDBSchema['purchaseItems']['value'][];
    finalItems = finalItems.filter((r) => r.userId === input.userId);
  }

  poStore.put(updated);
  await tx.done;
  notifyLocalDataChanged(input.userId);
  return {
    purchase: stripSync<PurchaseOrder>(updated),
    items: finalItems.map((r) => stripSync<PurchaseItem>(r)),
  };
}

/** Draft → ordered ("send the order"). Status re-checked inside the tx so a
 *  double-tap or a stale screen can never re-send a cancelled/received PO. */
export async function sendPurchaseOrderOffline(input: {
  userId: string;
  purchaseId: string;
  sentBy?: string;
}): Promise<{ purchase: PurchaseOrder }> {
  const db = await getOfflineDB();
  const now = new Date().toISOString();
  const tx = db.transaction(['purchases'], 'readwrite');
  const poStore = tx.objectStore('purchases');
  const po = await poStore.get(input.purchaseId);
  if (!po || po.userId !== input.userId) {
    tx.abort();
    try { await tx.done; } catch { /* aborted as intended */ }
    throw new Error('Purchase order not found');
  }
  if (po.status !== 'draft') {
    tx.abort();
    try { await tx.done; } catch { /* aborted as intended */ }
    throw new Error('Only draft purchase orders can be sent');
  }
  const updated = {
    ...po,
    status: 'ordered' as const,
    updatedAt: now,
    _synced: Date.now(),
    _dirty: Date.now(),
  } as OfflineDBSchema['purchases']['value'];
  poStore.put(updated);
  await tx.done;
  notifyLocalDataChanged(input.userId);
  void appendAuditLog({
    userId: input.userId,
    actor: String(input.sentBy ?? '').trim().slice(0, 100),
    action: 'purchase.send',
    entityType: 'purchase',
    entityId: po.id,
    summary: `${po.poNumber} → ordered (${po.supplier})`,
  });
  return { purchase: stripSync<PurchaseOrder>(updated) };
}

/** Cancel a PO (from draft/ordered/partially_received — never from received).
 *  NEVER creates or reverses stock; already-received goods stay received. */
export async function cancelPurchaseOrderOffline(input: {
  userId: string;
  purchaseId: string;
  reason?: string;
  cancelledBy?: string;
}): Promise<{ purchase: PurchaseOrder }> {
  const db = await getOfflineDB();
  const now = new Date().toISOString();
  const tx = db.transaction(['purchases'], 'readwrite');
  const poStore = tx.objectStore('purchases');
  const po = await poStore.get(input.purchaseId);
  if (!po || po.userId !== input.userId) {
    tx.abort();
    try { await tx.done; } catch { /* aborted as intended */ }
    throw new Error('Purchase order not found');
  }
  if (po.status === 'received') {
    tx.abort();
    try { await tx.done; } catch { /* aborted as intended */ }
    throw new Error('A fully received purchase order cannot be cancelled');
  }
  if (po.status === 'cancelled') {
    tx.abort();
    try { await tx.done; } catch { /* aborted as intended */ }
    throw new Error('Purchase order is already cancelled');
  }
  const updated = {
    ...po,
    status: 'cancelled' as const,
    cancelledAt: now,
    ...(cleanOptionalStr(input.reason, 200) ? { cancelReason: cleanOptionalStr(input.reason, 200) } : {}),
    updatedAt: now,
    _synced: Date.now(),
    _dirty: Date.now(),
  } as OfflineDBSchema['purchases']['value'];
  poStore.put(updated);
  await tx.done;
  notifyLocalDataChanged(input.userId);
  void appendAuditLog({
    userId: input.userId,
    actor: String(input.cancelledBy ?? '').trim().slice(0, 100),
    action: 'purchase.cancel',
    entityType: 'purchase',
    entityId: po.id,
    summary: `${po.poNumber} cancelled${input.reason ? ` — ${String(input.reason).slice(0, 80)}` : ''}`,
  });
  return { purchase: stripSync<PurchaseOrder>(updated) };
}

/** Delete a DRAFT purchase order (drafts only — ordered/received POs are
 *  history). Refuses if any receipt references the PO. */
export async function deletePurchaseDraftOffline(input: {
  userId: string;
  purchaseId: string;
}): Promise<{ success: boolean }> {
  const db = await getOfflineDB();
  // v2.77.0 audit — same TOCTOU class as the receipt delete: status + no-
  // receipts guards ran outside any tx and the deletes ran as separate
  // auto-commit transactions, so a sendPurchaseOrderOffline racing the delete
  // could erase an already-ordered PO. One readwrite tx re-reads and re-checks
  // everything in-tx (deleteCategoryOffline v2.55.0 pattern).
  const tx = db.transaction(['purchases', 'purchaseItems', 'goodsReceipts'], 'readwrite');
  const po = await tx.objectStore('purchases').get(input.purchaseId);
  if (!po || po.userId !== input.userId) {
    tx.abort();
    try { await tx.done; } catch { /* aborted as intended */ }
    throw new Error('Purchase order not found');
  }
  if (po.status !== 'draft') {
    tx.abort();
    try { await tx.done; } catch { /* aborted as intended */ }
    throw new Error('Only draft purchase orders can be deleted');
  }
  const receipts = (await tx.objectStore('goodsReceipts').index('by-purchaseId').getAll(input.purchaseId))
    .filter((r) => r.userId === input.userId);
  if (receipts.length > 0) {
    tx.abort();
    try { await tx.done; } catch { /* aborted as intended */ }
    throw new Error('This purchase order has receipts — cancel it instead');
  }
  const items = (await tx.objectStore('purchaseItems').index('by-purchaseId').getAll(input.purchaseId))
    .filter((r) => r.userId === input.userId);
  for (const it of items) {
    void tx.objectStore('purchaseItems').delete(it.id);
  }
  void tx.objectStore('purchases').delete(input.purchaseId);
  await tx.done;

  for (const it of items) {
    await recordPendingDelete('purchaseItems', it.id, input.userId);
  }
  await recordPendingDelete('purchases', input.purchaseId, input.userId);
  notifyLocalDataChanged(input.userId);
  return { success: true };
}

/** Shared confirm core — runs INSIDE the caller's atomic tx. Re-reads the
 *  receipt, PO, items and products, mints one STOCK_IN per stocked line,
 *  updates counters, and resolves the PO status. Idempotency/duplicate
 *  prevention lives here: the receipt MUST be in 'draft' status or the tx
 *  aborts (double-tap / double-device can never double-count stock). */
type PurchaseStores = 'purchases' | 'purchaseItems' | 'goodsReceipts' | 'goodsReceiptItems' | 'products' | 'transactions' | 'labelJobs' | 'damagedMovements';
type PurchaseTx = import('idb').IDBPTransaction<OfflineDBSchema, PurchaseStores[], 'readwrite'>;

async function applyReceiptConfirmInTx(
  tx: PurchaseTx,
  input: { receiptIdRef: string; userId: string; receivedBy?: string }
): Promise<{ receipt: OfflineDBSchema['goodsReceipts']['value']; items: OfflineDBSchema['goodsReceiptItems']['value'][] }> {
  const receiptStore = tx.objectStore('goodsReceipts');
  const receiptItemStore = tx.objectStore('goodsReceiptItems');
  const poStore = tx.objectStore('purchases');
  const piStore = tx.objectStore('purchaseItems');
  const prodStore = tx.objectStore('products');
  const txnStore = tx.objectStore('transactions');
  const ljStore = tx.objectStore('labelJobs');
  const dmStore = tx.objectStore('damagedMovements');

  const receipt = await receiptStore.get(input.receiptIdRef);
  if (!receipt || receipt.userId !== input.userId) {
    tx.abort();
    throw new Error('Receipt not found');
  }
  // DUPLICATE RECEIVING PREVENTION (audit risk R2): only a draft receipt can
  // be confirmed. A second confirm attempt aborts the whole tx — stock was
  // already applied exactly once and can never be applied twice.
  if (receipt.status !== 'draft') {
    tx.abort();
    throw new Error('This receipt was already confirmed — stock was already added');
  }
  const po = await poStore.get(receipt.purchaseId);
  if (!po || po.userId !== input.userId) {
    tx.abort();
    throw new Error('Purchase order not found');
  }
  if (!RECEIVABLE_PO_STATUSES.includes(po.status)) {
    tx.abort();
    throw new Error(
      po.status === 'draft'
        ? 'Send the purchase order (draft → ordered) before receiving goods'
        : 'This purchase order is cancelled — goods cannot be received against it'
    );
  }

  const now = new Date().toISOString();
  const receivedBy = String(input.receivedBy ?? '').trim().slice(0, 100);
  const lineRows = (await receiptItemStore.index('by-receiptId').getAll(receipt.id))
    .filter((r) => r.userId === input.userId);
  if (lineRows.length === 0) {
    tx.abort();
    throw new Error('This receipt has no lines to receive');
  }

  const transactionIds: string[] = [];
  let totalReceived = 0;
  let totalDamaged = 0;
  let totalCost = 0;

  for (const line of lineRows) {
    const pItem = await piStore.get(line.purchaseItemId);
    if (!pItem || pItem.userId !== input.userId || pItem.purchaseId !== receipt.purchaseId) {
      tx.abort();
      throw new Error('A receipt line no longer matches its purchase order');
    }
    const product = await prodStore.get(line.productId);
    if (!product || product.userId !== input.userId) {
      tx.abort();
      throw new Error(`Product "${line.productName}" no longer exists — cannot receive`);
    }
    const receivedQty = Math.max(0, Math.floor(Number(line.receivedQty) || 0));
    const damagedQty = Math.max(0, Math.floor(Number(line.damagedQty) || 0));
    const unitCost = Math.max(0, Number(line.unitCost) || 0);

    if (receivedQty > 0) {
      // Mint ONE immutable STOCK_IN row per stocked line (previousStock →
      // newStock audit trail; supplier/reference/note trace the GRN+PO).
      const txId = generateRecordId();
      const txnRow = {
        id: txId,
        productId: product.id,
        type: 'STOCK_IN' as const,
        quantity: receivedQty,
        unitPrice: unitCost,
        totalAmount: round2(unitCost * receivedQty),
        date: localDateStr(new Date(now)),
        userId: input.userId,
        createdAt: now,
        previousStock: product.quantity || 0,
        newStock: (product.quantity || 0) + receivedQty,
        supplier: po.supplier,
        referenceNo: receipt.invoiceNo || po.poNumber,
        note: `GRN ${receipt.receiptNumber} · PO ${po.poNumber}`,
        purchaseId: po.id,
        receiptId: receipt.id,
        ...(receivedBy ? { createdBy: receivedBy } : {}),
        product: {
          id: product.id,
          name: product.name,
          // Snapshot the RECEIVING cost — FIFO consumes this as the newest lot.
          purchasePrice: unitCost,
          sellingPrice: product.sellingPrice,
        },
        _synced: Date.now(),
        _dirty: Date.now(),
      } as OfflineDBSchema['transactions']['value'];
      txnStore.put(txnRow);
      transactionIds.push(txId);
      totalReceived += receivedQty;
      totalCost += unitCost * receivedQty;

      // Stock + "last purchase price" move exactly like createTransactionOffline.
      await prodStore.put({
        ...product,
        quantity: (product.quantity || 0) + receivedQty,
        purchasePrice: unitCost > 0 ? unitCost : product.purchasePrice,
        updatedAt: now,
        _synced: Date.now(),
        _dirty: Date.now(),
      } as OfflineDBSchema['products']['value']);

      await piStore.put({
        ...pItem,
        receivedQty: (pItem.receivedQty || 0) + receivedQty,
        updatedAt: now,
        _synced: Date.now(),
        _dirty: Date.now(),
      } as OfflineDBSchema['purchaseItems']['value']);
    }

    if (damagedQty > 0) {
      // Damaged units are RECORDED (receipt + PO line) and — v2.66.0 Phase 4
      // (owner decision R4) — land in the TRACKED DAMAGED STATE: the product
      // mirror `damagedQty` grows and ONE append-only damagedMovements row is
      // minted in this same tx. They never enter good stock, so NO
      // transactions row exists for them (the good-stock ledger tracks
      // products.quantity only); this ledger row is the damaged audit trail.
      const freshPi = (await piStore.get(line.purchaseItemId))!;
      await piStore.put({
        ...freshPi,
        damagedQty: (freshPi.damagedQty || 0) + damagedQty,
        updatedAt: now,
        _synced: Date.now(),
        _dirty: Date.now(),
      } as OfflineDBSchema['purchaseItems']['value']);
      const freshProduct = (await prodStore.get(line.productId))!;
      const previousDamaged = Math.max(0, Math.floor(Number(freshProduct.damagedQty) || 0));
      const newDamaged = previousDamaged + damagedQty;
      dmStore.put({
        id: generateRecordId(),
        userId: input.userId,
        productId: product.id,
        productName: line.productName,
        kind: 'receiving_damaged' as const,
        quantity: damagedQty,
        previousDamaged,
        newDamaged,
        purchaseId: po.id,
        receiptId: receipt.id,
        grnNumber: receipt.receiptNumber,
        poNumber: po.poNumber,
        ...(receivedBy ? { createdBy: receivedBy } : {}),
        createdAt: now,
        updatedAt: now,
        _synced: Date.now(),
        _dirty: Date.now(),
      } as OfflineDBSchema['damagedMovements']['value']);
      await prodStore.put({
        ...freshProduct,
        damagedQty: newDamaged,
        updatedAt: now,
        _synced: Date.now(),
        _dirty: Date.now(),
      } as OfflineDBSchema['products']['value']);
      totalDamaged += damagedQty;
    }
  }

  // Refresh the PO from the authoritative item counters (recompute — never
  // trust stale header counters).
  const poItems = (await piStore.index('by-purchaseId').getAll(po.id))
    .filter((r) => r.userId === input.userId);
  const poReceived = poItems.reduce((s, r) => s + (r.receivedQty || 0), 0);
  const poDamaged = poItems.reduce((s, r) => s + (r.damagedQty || 0), 0);
  const allFullyReceived = poItems.every((r) => (r.receivedQty || 0) >= (r.orderedQty || 0));
  const nextStatus: 'received' | 'partially_received' =
    allFullyReceived || po.status === 'received' ? 'received' : 'partially_received';

  const updatedPo = {
    ...po,
    status: nextStatus,
    receivedQty: poReceived,
    damagedQty: poDamaged,
    updatedAt: now,
    _synced: Date.now(),
    _dirty: Date.now(),
  } as OfflineDBSchema['purchases']['value'];
  poStore.put(updatedPo);

  // Master PRD Phase 3 — AUTO LABEL-JOB GENERATION: when the receipt carries
  // autoLabelJobs (the receive form's checkbox), each stocked line mints ONE
  // labelJob (quantity = receivedQty) in the SAME atomic tx. Jobs carry
  // counters, never one row per physical sticker (risk R5). Printing NEVER
  // touches stock — these rows only ever live in the labelJobs queue.
  if (receipt.autoLabelJobs === true) {
    for (const line of lineRows) {
      const receivedQty = Math.max(0, Math.floor(Number(line.receivedQty) || 0));
      if (receivedQty <= 0) continue;
      ljStore.put({
        id: generateRecordId(),
        userId: input.userId,
        productId: line.productId,
        productName: line.productName,
        quantity: receivedQty,
        printedCount: 0,
        verifiedCount: 0,
        status: 'pending' as const,
        // PRD default sticker: narrow 50×25 mm, price + shop on.
        sizeKey: 'narrow5025' as const,
        showPrice: true,
        showShop: true,
        sourceType: 'receiving' as const,
        sourceId: receipt.id,
        grnNumber: receipt.receiptNumber,
        poNumber: po.poNumber,
        printSessions: 0,
        createdAt: now,
        updatedAt: now,
        _synced: Date.now(),
        _dirty: Date.now(),
      } as OfflineDBSchema['labelJobs']['value']);
    }
  }

  const confirmedReceipt = {
    ...receipt,
    status: 'confirmed' as const,
    totalReceivedQty: totalReceived,
    totalDamagedQty: totalDamaged,
    totalCost: round2(totalCost),
    transactionIds,
    ...(receivedBy ? { receivedBy } : {}),
    confirmedAt: now,
    updatedAt: now,
    _synced: Date.now(),
    _dirty: Date.now(),
  } as OfflineDBSchema['goodsReceipts']['value'];
  receiptStore.put(confirmedReceipt);

  return { receipt: confirmedReceipt, items: lineRows };
}

/**
 * Create a Goods Receipt (GRN) against a Purchase Order.
 *  - confirm:false → saves a DRAFT (zero stock effect; confirm later).
 *  - confirm:true  → creates AND confirms in ONE atomic tx (stock applied).
 * Lines with receivedQty=0 AND damagedQty=0 are dropped; at least one
 * non-zero line is required.
 */
export async function createGoodsReceiptOffline(input: {
  userId: string;
  purchaseId: string;
  invoiceNo?: string;
  note?: string;
  receivedBy?: string;
  confirm: boolean;
  /** Master PRD Phase 3 — mint one label job per stocked line on confirm. */
  autoLabelJobs?: boolean;
  lines: { purchaseItemId: string; receivedQty: number; damagedQty?: number; unitCost?: number }[];
}): Promise<{ receipt: GoodsReceipt; items: GoodsReceiptItem[] }> {
  const db = await getOfflineDB();
  const now = new Date().toISOString();

  const prePo = await db.get('purchases', input.purchaseId);
  if (!prePo || prePo.userId !== input.userId) throw new Error('Purchase order not found');
  if (!RECEIVABLE_PO_STATUSES.includes(prePo.status)) {
    throw new Error(
      prePo.status === 'draft'
        ? 'Send the purchase order (draft → ordered) before receiving goods'
        : 'This purchase order is cancelled — goods cannot be received against it'
    );
  }

  const poItems = (await db.getAllFromIndex('purchaseItems', 'by-purchaseId', input.purchaseId))
    .filter((r) => r.userId === input.userId);
  const itemById = new Map(poItems.map((r) => [r.id, r]));

  // Normalize lines: drop zero lines, dedupe by purchase item, default cost.
  const lineMap = new Map<string, { receivedQty: number; damagedQty: number; unitCost: number }>();
  for (const raw of Array.isArray(input.lines) ? input.lines : []) {
    const pid = String(raw?.purchaseItemId ?? '').trim();
    if (!pid) continue;
    const receivedQty = Math.floor(Number(raw?.receivedQty) || 0);
    const damagedQty = Math.floor(Number(raw?.damagedQty) || 0);
    if (!Number.isFinite(receivedQty) || receivedQty < 0 || !Number.isFinite(damagedQty) || damagedQty < 0) {
      throw new Error('Received/damaged quantities must be non-negative whole numbers');
    }
    if (receivedQty === 0 && damagedQty === 0) continue;
    const pItem = itemById.get(pid);
    if (!pItem) throw new Error('A receipt line does not belong to this purchase order');
    const unitCost = raw?.unitCost === undefined || raw?.unitCost === null || Number.isNaN(Number(raw.unitCost))
      ? pItem.unitCost
      : Math.max(0, Number(raw.unitCost));
    if (unitCost < 0) throw new Error('Unit cost cannot be negative');
    const prev = lineMap.get(pid);
    if (prev) {
      lineMap.set(pid, {
        receivedQty: prev.receivedQty + receivedQty,
        damagedQty: prev.damagedQty + damagedQty,
        unitCost,
      });
    } else {
      lineMap.set(pid, { receivedQty, damagedQty, unitCost });
    }
  }
  if (lineMap.size === 0) throw new Error('Enter received or damaged quantity for at least one item');

  const tx = db.transaction(
    ['purchases', 'purchaseItems', 'goodsReceipts', 'goodsReceiptItems', 'products', 'transactions', 'labelJobs', 'damagedMovements'],
    'readwrite'
  ) as unknown as PurchaseTx;
  const grStore = tx.objectStore('goodsReceipts');
  const griStore = tx.objectStore('goodsReceiptItems');

  const existingGrns = (await grStore.index('by-userId').getAll(input.userId)) as OfflineDBSchema['goodsReceipts']['value'][];
  const receiptNumber = nextReceiptNumberFromRows(existingGrns, 'GRN');

  const receiptId = generateRecordId();
  const receipt = {
    id: receiptId,
    userId: input.userId,
    purchaseId: input.purchaseId,
    receiptNumber,
    status: 'draft' as const,
    supplier: prePo.supplier,
    totalReceivedQty: 0,
    totalDamagedQty: 0,
    totalCost: 0,
    ...(cleanOptionalStr(input.invoiceNo, 100) ? { invoiceNo: cleanOptionalStr(input.invoiceNo, 100) } : {}),
    ...(cleanOptionalStr(input.note, 300) ? { note: cleanOptionalStr(input.note, 300) } : {}),
    // Master PRD Phase 3 — auto label jobs flag read by the confirm core.
    ...(input.autoLabelJobs === true ? { autoLabelJobs: true } : {}),
    createdAt: now,
    updatedAt: now,
    _synced: Date.now(),
    _dirty: Date.now(),
  } as OfflineDBSchema['goodsReceipts']['value'];
  grStore.put(receipt);

  const items: OfflineDBSchema['goodsReceiptItems']['value'][] = [];
  for (const [pid, line] of lineMap) {
    const pItem = itemById.get(pid)!;
    items.push({
      id: generateRecordId(),
      userId: input.userId,
      receiptId,
      purchaseId: input.purchaseId,
      purchaseItemId: pid,
      productId: pItem.productId,
      productName: pItem.productName,
      receivedQty: line.receivedQty,
      damagedQty: line.damagedQty,
      unitCost: line.unitCost,
      createdAt: now,
      updatedAt: now,
      _synced: Date.now(),
      _dirty: Date.now(),
    } as OfflineDBSchema['goodsReceiptItems']['value']);
  }
  for (const row of items) griStore.put(row);

  let finalReceipt = receipt;
  if (input.confirm) {
    // Create + confirm in the SAME tx — stock applies or nothing commits.
    const applied = await applyReceiptConfirmInTx(tx, {
      receiptIdRef: receiptId,
      userId: input.userId,
      receivedBy: input.receivedBy,
    });
    finalReceipt = applied.receipt;
  }
  await tx.done;

  notifyLocalDataChanged(input.userId);
  if (input.confirm) {
    void appendAuditLog({
      userId: input.userId,
      actor: String(input.receivedBy ?? '').trim().slice(0, 100),
      action: 'purchase.receive',
      entityType: 'goodsReceipt',
      entityId: receiptId,
      summary: `${receiptNumber} · PO ${prePo.poNumber} · +${finalReceipt.totalReceivedQty} stocked, ${finalReceipt.totalDamagedQty} damaged`,
    });
  }
  return {
    receipt: stripSync<GoodsReceipt>(finalReceipt),
    items: items.map((r) => stripSync<GoodsReceiptItem>(r)),
  };
}

/** Confirm a DRAFT goods receipt → stock applies (idempotent, atomic). */
export async function confirmGoodsReceiptOffline(input: {
  userId: string;
  receiptId: string;
  confirmedBy?: string;
}): Promise<{ receipt: GoodsReceipt; items: GoodsReceiptItem[] }> {
  const db = await getOfflineDB();
  const tx = db.transaction(
    ['purchases', 'purchaseItems', 'goodsReceipts', 'goodsReceiptItems', 'products', 'transactions', 'labelJobs', 'damagedMovements'],
    'readwrite'
  ) as unknown as PurchaseTx;
  const applied = await applyReceiptConfirmInTx(tx, {
    receiptIdRef: input.receiptId,
    userId: input.userId,
    receivedBy: input.confirmedBy,
  });
  await tx.done;

  notifyLocalDataChanged(input.userId);
  void appendAuditLog({
    userId: input.userId,
    actor: String(input.confirmedBy ?? '').trim().slice(0, 100),
    action: 'purchase.receive',
    entityType: 'goodsReceipt',
    entityId: applied.receipt.id,
    summary: `${applied.receipt.receiptNumber} confirmed · +${applied.receipt.totalReceivedQty} stocked, ${applied.receipt.totalDamagedQty} damaged`,
  });
  return {
    receipt: stripSync<GoodsReceipt>(applied.receipt),
    items: applied.items.map((r) => stripSync<GoodsReceiptItem>(r)),
  };
}

/** Delete a DRAFT receipt (no stock effect). Confirmed receipts are permanent. */
export async function deleteGoodsReceiptDraftOffline(input: {
  userId: string;
  receiptId: string;
}): Promise<{ success: boolean }> {
  const db = await getOfflineDB();
  // v2.77.0 audit — the draft-status guard ran OUTSIDE any tx and the deletes
  // ran as separate auto-commit transactions: a concurrent confirm (which
  // re-validates 'draft' inside ITS tx, applies stock and flips the status)
  // landing in that window left stock applied + the confirmed receipt and its
  // lines deleted — permanent financial history destroyed and tombstoned to
  // every device. One readwrite tx re-reads and re-checks the status in-tx
  // (same pattern as deleteCategoryOffline v2.55.0), so a delete and a
  // confirm can never interleave again.
  const tx = db.transaction(['goodsReceipts', 'goodsReceiptItems'], 'readwrite');
  const receipt = await tx.objectStore('goodsReceipts').get(input.receiptId);
  if (!receipt || receipt.userId !== input.userId) {
    tx.abort();
    try { await tx.done; } catch { /* aborted as intended */ }
    throw new Error('Receipt not found');
  }
  if (receipt.status !== 'draft') {
    tx.abort();
    try { await tx.done; } catch { /* aborted as intended */ }
    throw new Error('Confirmed receipts are permanent and cannot be deleted');
  }
  const items = (await tx.objectStore('goodsReceiptItems').index('by-receiptId').getAll(input.receiptId))
    .filter((r) => r.userId === input.userId);
  for (const it of items) {
    void tx.objectStore('goodsReceiptItems').delete(it.id);
  }
  void tx.objectStore('goodsReceipts').delete(input.receiptId);
  await tx.done;

  for (const it of items) {
    await recordPendingDelete('goodsReceiptItems', it.id, input.userId);
  }
  await recordPendingDelete('goodsReceipts', input.receiptId, input.userId);
  notifyLocalDataChanged(input.userId);
  return { success: true };
}

/** All purchase orders for the user, newest first. */
export async function listPurchasesOffline(userId: string): Promise<PurchaseOrder[]> {
  const rows = await offlinePurchases.getAll(userId);
  return rows
    .map((r) => stripSync<PurchaseOrder>(r))
    .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
}

/** Full detail: PO + its items + its receipts (each with its lines). */
export async function getPurchaseDetailOffline(userId: string, purchaseId: string): Promise<{
  purchase: PurchaseOrder;
  items: PurchaseItem[];
  receipts: (GoodsReceipt & { items: GoodsReceiptItem[] })[];
} | null> {
  const po = await db_getPurchase(userId, purchaseId);
  if (!po) return null;
  const items = (await offlinePurchaseItems.getByPurchase(userId, purchaseId))
    .map((r) => stripSync<PurchaseItem>(r));
  const receiptsRaw = (await offlineGoodsReceipts.getByPurchase(userId, purchaseId))
    .map((r) => stripSync<GoodsReceipt>(r))
    .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
  const receipts = [] as (GoodsReceipt & { items: GoodsReceiptItem[] })[];
  for (const r of receiptsRaw) {
    const lines = (await offlineGoodsReceiptItems.getByReceipt(userId, r.id))
      .map((x) => stripSync<GoodsReceiptItem>(x));
    receipts.push({ ...r, items: lines });
  }
  return { purchase: po, items, receipts };
}

async function db_getPurchase(userId: string, purchaseId: string): Promise<PurchaseOrder | null> {
  const row = await offlinePurchases.getById(purchaseId);
  if (!row || row.userId !== userId) return null;
  return stripSync<PurchaseOrder>(row);
}

/** All goods receipts (any PO), newest first — the receiving history. */
export async function listGoodsReceiptsOffline(userId: string): Promise<GoodsReceipt[]> {
  const rows = await offlineGoodsReceipts.getAll(userId);
  return rows
    .map((r) => stripSync<GoodsReceipt>(r))
    .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
}

/** Supplier name suggestions: distinct PO + STOCK_IN suppliers (capped). */
export async function suggestSuppliersOffline(userId: string): Promise<string[]> {
  const names = new Set<string>();
  for (const po of await offlinePurchases.getAll(userId)) {
    const s = String(po.supplier || '').trim();
    if (s) names.add(s);
  }
  const txns = await offlineTransactions.getAll(userId);
  for (const t of txns) {
    if (t.type !== 'STOCK_IN') continue;
    const s = String(t.supplier || '').trim();
    if (s) names.add(s);
  }
  return [...names].sort((a, b) => a.localeCompare(b)).slice(0, 50);
}

// ============ LABEL PRINTING MANAGEMENT (v2.65.0 — Master PRD Phase 3) ============
//
// Print-job queue with the PRD lifecycle pending → printed → verified →
// applied. Jobs are OPERATIONAL work items (not financial history): the
// queue owns its rows, so deletes are allowed (tombstoned like every other
// synced store). PRINTING NEVER TOUCHES STOCK — a print/verify/apply action
// only mutates the job's own counters/status. Counters live on the job, not
// one row per physical sticker (Phase-1 audit risk R5).

const LABEL_JOB_SIZE_KEYS = ['small', 'medium', 'large', 'narrow5025', 'square4030', 'custom'];

/**
 * Create a label print job (pending). Product must exist and belong to the
 * account. quantity = number of stickers this job is for (1..200 — the same
 * hard cap the printer enforces per pass).
 */
export async function createLabelJobOffline(input: {
  userId: string;
  productId: string;
  productName?: string;
  quantity: number;
  sizeKey?: LabelJob['sizeKey'];
  custom?: LabelJob['custom'];
  showPrice?: boolean;
  showShop?: boolean;
  sourceType?: 'manual' | 'receiving';
  sourceId?: string;
  grnNumber?: string;
  poNumber?: string;
  note?: string;
}): Promise<{ job: LabelJob }> {
  const db = await getOfflineDB();
  const now = new Date().toISOString();
  const quantity = Math.floor(Number(input.quantity));
  if (!Number.isFinite(quantity) || quantity <= 0) throw new Error('Label quantity must be a positive whole number');
  if (quantity > 200) throw new Error('Label quantity is capped at 200 per job');
  const sizeKey = LABEL_JOB_SIZE_KEYS.includes(String(input.sizeKey)) ? String(input.sizeKey) as LabelJob['sizeKey'] : 'medium';
  if (sizeKey === 'custom' && !input.custom) throw new Error('Custom size requires custom dimensions');

  const tx = db.transaction(['products', 'labelJobs'], 'readwrite');
  const product = await tx.objectStore('products').get(input.productId);
  if (!product || product.userId !== input.userId) {
    tx.abort();
    try { await tx.done; } catch { /* aborted as intended */ }
    throw new Error('Product not found');
  }
  const row = {
    id: generateRecordId(),
    userId: input.userId,
    productId: product.id,
    productName: String(input.productName ?? product.name ?? '').trim().slice(0, 200) || product.name,
    quantity,
    printedCount: 0,
    verifiedCount: 0,
    status: 'pending' as const,
    sizeKey,
    ...(sizeKey === 'custom' && input.custom ? { custom: input.custom } : {}),
    showPrice: input.showPrice !== false,
    showShop: input.showShop !== false,
    ...(input.sourceType === 'receiving' ? { sourceType: 'receiving' as const } : { sourceType: 'manual' as const }),
    ...(input.sourceId ? { sourceId: String(input.sourceId).slice(0, 100) } : {}),
    ...(input.grnNumber ? { grnNumber: String(input.grnNumber).slice(0, 100) } : {}),
    ...(input.poNumber ? { poNumber: String(input.poNumber).slice(0, 100) } : {}),
    ...(input.note ? { note: String(input.note).trim().slice(0, 300) } : {}),
    printSessions: 0,
    createdAt: now,
    updatedAt: now,
    _synced: Date.now(),
    _dirty: Date.now(),
  } as OfflineDBSchema['labelJobs']['value'];
  tx.objectStore('labelJobs').put(row);
  await tx.done;

  notifyLocalDataChanged(input.userId);
  return { job: stripSync<LabelJob>(row) };
}

/** All label jobs, newest first. */
export async function listLabelJobsOffline(userId: string): Promise<LabelJob[]> {
  const rows = await offlineLabelJobs.getAll(userId);
  return rows
    .map((r) => stripSync<LabelJob>(r))
    .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
}

/**
 * Stamp a print pass on a job (counters + status). Idempotent-safe via an
 * in-tx re-read; count defaults to the REMAINING stickers (quantity −
 * printedCount), clamped to ≥1. Reprints simply add to printedCount — the
 * queue never lies about how many stickers went through the printer.
 */
export async function printLabelJobOffline(input: {
  userId: string;
  jobId: string;
  count?: number;
  printedBy?: string;
}): Promise<{ job: LabelJob; printedNow: number }> {
  const db = await getOfflineDB();
  const now = new Date().toISOString();
  const tx = db.transaction(['labelJobs'], 'readwrite');
  const store = tx.objectStore('labelJobs');
  const job = await store.get(input.jobId);
  if (!job || job.userId !== input.userId) {
    tx.abort();
    try { await tx.done; } catch { /* aborted as intended */ }
    throw new Error('Label job not found');
  }
  const remaining = Math.max(1, job.quantity - job.printedCount);
  let count = input.count === undefined || input.count === null
    ? remaining
    : Math.floor(Number(input.count));
  if (!Number.isFinite(count) || count <= 0) {
    tx.abort();
    try { await tx.done; } catch { /* aborted as intended */ }
    throw new Error('Print count must be a positive whole number');
  }
  if (count > 200) count = 200;

  const updated = {
    ...job,
    printedCount: job.printedCount + count,
    printSessions: (job.printSessions || 0) + 1,
    lastPrintedAt: now,
    // pending → printed on the first pass; verified/applied are never demoted
    // by a reprint (the stickers were already verified/applied before).
    status: job.status === 'pending' ? 'printed' as const : job.status,
    updatedAt: now,
    _synced: Date.now(),
    _dirty: Date.now(),
  } as OfflineDBSchema['labelJobs']['value'];
  store.put(updated);
  await tx.done;
  notifyLocalDataChanged(input.userId);
  void appendAuditLog({
    userId: input.userId,
    actor: String(input.printedBy ?? '').trim().slice(0, 100),
    action: 'label.print',
    entityType: 'labelJob',
    entityId: job.id,
    summary: `${job.productName}: +${count} printed (${updated.printedCount}/${job.quantity})`,
  });
  return { job: stripSync<LabelJob>(updated), printedNow: count };
}

/**
 * Stamp verified stickers on a job (verification counters). count defaults
 * to the remaining unverified stickers; status flips to 'verified' once
 * verifiedCount reaches quantity.
 */
export async function verifyLabelJobOffline(input: {
  userId: string;
  jobId: string;
  count?: number;
  verifiedBy?: string;
}): Promise<{ job: LabelJob; verifiedNow: number }> {
  const db = await getOfflineDB();
  const now = new Date().toISOString();
  const tx = db.transaction(['labelJobs'], 'readwrite');
  const store = tx.objectStore('labelJobs');
  const job = await store.get(input.jobId);
  if (!job || job.userId !== input.userId) {
    tx.abort();
    try { await tx.done; } catch { /* aborted as intended */ }
    throw new Error('Label job not found');
  }
  const remainingToVerify = Math.max(0, job.quantity - job.verifiedCount);
  let count = input.count === undefined || input.count === null
    ? remainingToVerify
    : Math.floor(Number(input.count));
  if (!Number.isFinite(count) || count < 0) {
    tx.abort();
    try { await tx.done; } catch { /* aborted as intended */ }
    throw new Error('Verify count must be non-negative');
  }
  count = Math.min(count, remainingToVerify);
  if (count === 0 && remainingToVerify === 0 && job.status === 'verified') {
    tx.abort();
    try { await tx.done; } catch { /* aborted as intended */ }
    throw new Error('This job is already fully verified');
  }

  const verifiedCount = job.verifiedCount + count;
  const updated = {
    ...job,
    verifiedCount,
    ...(count > 0 ? { verifiedBy: String(input.verifiedBy ?? '').trim().slice(0, 100) || undefined } : {}),
    status: verifiedCount >= job.quantity ? ('verified' as const) : job.status,
    updatedAt: now,
    _synced: Date.now(),
    _dirty: Date.now(),
  } as OfflineDBSchema['labelJobs']['value'];
  store.put(updated);
  await tx.done;
  notifyLocalDataChanged(input.userId);
  void appendAuditLog({
    userId: input.userId,
    actor: String(input.verifiedBy ?? '').trim().slice(0, 100),
    action: 'label.verify',
    entityType: 'labelJob',
    entityId: job.id,
    summary: `${job.productName}: verified ${verifiedCount}/${job.quantity}`,
  });
  return { job: stripSync<LabelJob>(updated), verifiedNow: count };
}

/** Mark a job's stickers as physically APPLIED to the goods. */
export async function applyLabelJobOffline(input: {
  userId: string;
  jobId: string;
  appliedBy?: string;
}): Promise<{ job: LabelJob }> {
  const db = await getOfflineDB();
  const now = new Date().toISOString();
  const tx = db.transaction(['labelJobs'], 'readwrite');
  const store = tx.objectStore('labelJobs');
  const job = await store.get(input.jobId);
  if (!job || job.userId !== input.userId) {
    tx.abort();
    try { await tx.done; } catch { /* aborted as intended */ }
    throw new Error('Label job not found');
  }
  if (job.status === 'applied') {
    tx.abort();
    try { await tx.done; } catch { /* aborted as intended */ }
    throw new Error('This job is already applied');
  }
  const updated = {
    ...job,
    status: 'applied' as const,
    appliedAt: now,
    updatedAt: now,
    _synced: Date.now(),
    _dirty: Date.now(),
  } as OfflineDBSchema['labelJobs']['value'];
  store.put(updated);
  await tx.done;
  notifyLocalDataChanged(input.userId);
  void appendAuditLog({
    userId: input.userId,
    actor: String(input.appliedBy ?? '').trim().slice(0, 100),
    action: 'label.apply',
    entityType: 'labelJob',
    entityId: job.id,
    summary: `${job.productName}: stickers applied (${job.quantity})`,
  });
  return { job: stripSync<LabelJob>(updated) };
}

/**
 * Delete a label job. Jobs are operational work items (not financial
 * history), so deletes are allowed and tombstoned for the cloud mirror —
 * unlike transactions/receipts which are permanent.
 */
export async function deleteLabelJobOffline(input: {
  userId: string;
  jobId: string;
}): Promise<{ success: boolean }> {
  const db = await getOfflineDB();
  const job = await db.get('labelJobs', input.jobId);
  if (!job || job.userId !== input.userId) throw new Error('Label job not found');
  await offlineLabelJobs.delete(input.jobId);
  await recordPendingDelete('labelJobs', input.jobId, input.userId);
  notifyLocalDataChanged(input.userId);
  return { success: true };
}

// ============ DAMAGED-STOCK STATE (v2.66.0 — Master PRD Phase 4, owner decision R4) ============
//
// The PRD wants damaged quantity as a TRACKED INVENTORY STATE (not "units
// vanish on a damaged stock-out"). Owner decision R4 resolved additively:
//  - products.damagedQty  additive mirror — units in the shop, NOT sellable.
//                         Legacy rows lack the field ⇒ 0 (decode untouched).
//  - damagedMovements     NEW append-only ledger store (DB_VERSION 16) —
//                         every state change mints ONE immutable row.
//  - Existing rows/flows are NEVER reclassified: the old "Stock Out →
//    damaged" quick path keeps its exact semantics (units leave inventory),
//    and every pre-2.66 ledger row stays byte-identical. The managed flow
//    below adds the two-step path: good → damaged → (restore | write-off).
//  - Good stock (`quantity`) and damaged stock are NEVER mixed in totals:
//    totalQty/stockValue/FIFO/POS keep counting good stock only.
//
// Ledger ↔ transactions interaction (B4 invariant preserved):
//  to_damaged / restore change products.quantity → they ALSO mint immutable
//  transactions rows (previousStock → newStock) in the SAME atomic tx.
//  writeoff / receiving_damaged never touch products.quantity → no
//  transactions row (the damagedMovements row IS the audit trail).

const DAMAGED_MOVEMENT_KINDS: DamagedMovementKind[] = ['to_damaged', 'restore', 'writeoff', 'receiving_damaged', 'return_damaged'];

function cleanDamageText(v: unknown, max: number): string | undefined {
  const s = String(v ?? '').trim();
  return s ? s.slice(0, max) : undefined;
}

/** Collects the damaged units' serials/IMEIs oldest-first from prior
 *  damaged-movement rows (the units arrived in damaged state in that order).
 *  Used by restore (put them BACK into good stock) and write-off (record
 *  which IMEIs were disposed). Pure read — caller decides. */
type DamagedMovementStore = import('idb').IDBPObjectStore<OfflineDBSchema, string[], 'damagedMovements', 'readwrite'>;
async function collectDamagedSerials(
  dmStore: DamagedMovementStore,
  userId: string,
  productId: string,
  max: number
): Promise<string[]> {
  if (max <= 0) return [];
  const rows = (await dmStore.index('by-productId').getAll(productId))
    .filter((r) => r.userId === userId && (r.kind === 'to_damaged' || r.kind === 'receiving_damaged'))
    .sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')));
  const out: string[] = [];
  for (const r of rows) {
    for (const s of r.serials || []) {
      if (out.length >= max) return out;
      if (!out.some((x) => x.toLowerCase() === s.toLowerCase())) out.push(s);
    }
  }
  return out;
}

/**
 * MARK DAMAGED — good stock → damaged state (PRD Phase 4, R4).
 * ONE atomic tx across products + transactions + damagedMovements:
 *  - validates ownership + good stock INSIDE the tx (fresh re-read, the
 *    established lost-update pattern — concurrent overselling impossible),
 *  - mints ONE immutable STOCK_OUT row (reason 'damaged', ₹0, FIFO cost
 *    snapshot — same semantics as the manual damaged stock-out),
 *  - mints ONE append-only damagedMovements row (kind 'to_damaged'),
 *  - moves quantity-- / damagedQty++ (+ serials ride along for mobile
 *    products, restorable later),
 *  - writes the append-only audit log ('damage.mark').
 */
export async function markDamagedOffline(input: {
  userId: string;
  productId: string;
  quantity: number;
  reason?: string;
  note?: string;
  createdBy?: string;
}): Promise<{ movement: DamagedMovement; transaction: Transaction }> {
  const quantity = Math.floor(Number(input.quantity));
  if (!Number.isFinite(quantity) || quantity <= 0) throw new Error('Quantity must be a positive whole number');

  const db = await getOfflineDB();
  const now = new Date().toISOString();
  const tx = db.transaction(['products', 'transactions', 'damagedMovements'], 'readwrite');
  const prodStore = tx.objectStore('products');
  const txnStore = tx.objectStore('transactions');
  const dmStore = tx.objectStore('damagedMovements');

  const product = await prodStore.get(input.productId);
  if (!product || product.userId !== input.userId) {
    tx.abort();
    try { await tx.done; } catch { /* aborted as intended */ }
    throw new Error('Product not found');
  }
  const goodQty = Math.max(0, Math.floor(Number(product.quantity) || 0));
  if (goodQty < quantity) {
    tx.abort();
    try { await tx.done; } catch { /* aborted as intended */ }
    throw new Error(`Insufficient stock — only ${goodQty} in good stock`);
  }

  // FIFO cost snapshot — identical to the manual stock-out path so profit
  // bookkeeping for this row matches every other damaged stock-out.
  const history = await txnStore.index('by-userId').getAll(input.userId);
  const fifoUnitCost = computeFifoUnitCost(product, history, quantity);

  // Serialized (mobile) units: the damaged units' IMEIs leave good stock
  // WITH the units (restorable later from the movement row).
  const inStockSerials = normalizeSerialList(product.serialNumbers);
  const movedSerials = inStockSerials.length > 0
    ? inStockSerials.slice(0, Math.min(quantity, inStockSerials.length))
    : [];
  const remainingSerials = movedSerials.length
    ? inStockSerials.filter((s) => !movedSerials.some((x) => x.toLowerCase() === s.toLowerCase()))
    : inStockSerials;

  const newGood = goodQty - quantity;
  const previousDamaged = Math.max(0, Math.floor(Number(product.damagedQty) || 0));
  const newDamaged = previousDamaged + quantity;
  const createdBy = cleanDamageText(input.createdBy, 100);
  const note = cleanDamageText(input.note, 500);
  // v2.66.0 audit fix (E2E): the STOCK_OUT row's reason MUST stay inside the
  // canonical non-sale whitelist ('damaged') — isNonSaleStockOut/isRevenueSale
  // whitelist the reason, so a free-text reason would reclassify the row as a
  // REVENUE sale. The free text lives on the note + the damagedMovements row.
  const reason = 'damaged' as const;
  const freeReason = cleanDamageText(input.reason, 60);
  const txNote = [`→ damaged stock`, freeReason, note].filter(Boolean).join(' · ').slice(0, 500);

  const txId = generateRecordId();
  const stockOutRow = {
    id: txId,
    productId: product.id,
    type: 'STOCK_OUT' as const,
    quantity,
    unitPrice: 0,
    totalAmount: 0,
    date: localDateStr(),
    userId: input.userId,
    createdAt: now,
    previousStock: goodQty,
    newStock: newGood,
    reason,
    ...(txNote ? { note: txNote } : {}),
    ...(createdBy ? { createdBy } : {}),
    product: {
      id: product.id,
      name: product.name,
      purchasePrice: fifoUnitCost,
      sellingPrice: product.sellingPrice,
    },
    _synced: Date.now(),
    _dirty: Date.now(),
  } as OfflineDBSchema['transactions']['value'];
  txnStore.put(stockOutRow);

  const movementRow = {
    id: generateRecordId(),
    userId: input.userId,
    productId: product.id,
    productName: product.name,
    kind: 'to_damaged' as const,
    quantity,
    previousDamaged,
    newDamaged,
    previousGood: goodQty,
    newGood,
    txId,
    ...(movedSerials.length ? { serials: movedSerials } : {}),
    ...(freeReason ? { reason: freeReason } : {}),
    ...(note ? { note } : {}),
    ...(createdBy ? { createdBy } : {}),
    createdAt: now,
    updatedAt: now,
    _synced: Date.now(),
    _dirty: Date.now(),
  } as OfflineDBSchema['damagedMovements']['value'];
  dmStore.put(movementRow);

  await prodStore.put({
    ...product,
    quantity: newGood,
    damagedQty: newDamaged,
    ...(movedSerials.length ? { serialNumbers: remainingSerials, serialNumber: remainingSerials[0] ?? '' } : {}),
    updatedAt: now,
    _synced: Date.now(),
    _dirty: Date.now(),
  } as OfflineDBSchema['products']['value']);

  await tx.done;
  notifyLocalDataChanged(input.userId);
  void appendAuditLog({
    userId: input.userId,
    actor: createdBy,
    action: 'damage.mark',
    entityType: 'product',
    entityId: product.id,
    summary: `${product.name}: ${quantity} good → damaged (good ${goodQty}→${newGood}, damaged ${previousDamaged}→${newDamaged})`,
  });
  return { movement: stripSync<DamagedMovement>(movementRow), transaction: stripSync<Transaction>(stockOutRow) };
}

/**
 * RESTORE DAMAGED — damaged state → good stock (repair / re-check passed).
 * ONE atomic tx: validates the damaged mirror INSIDE the tx, mints ONE
 * immutable STOCK_IN row (manual stock-in convention: unit price = current
 * purchase price, so FIFO never meets a ₹0 phantom lot), mints the
 * damagedMovements row (kind 'restore') and re-attaches the units' IMEIs
 * (oldest damaged movement first) when the product is serialized.
 */
export async function restoreDamagedOffline(input: {
  userId: string;
  productId: string;
  quantity: number;
  note?: string;
  createdBy?: string;
}): Promise<{ movement: DamagedMovement; transaction: Transaction }> {
  const quantity = Math.floor(Number(input.quantity));
  if (!Number.isFinite(quantity) || quantity <= 0) throw new Error('Quantity must be a positive whole number');

  const db = await getOfflineDB();
  const now = new Date().toISOString();
  const tx = db.transaction(['products', 'transactions', 'damagedMovements'], 'readwrite');
  const prodStore = tx.objectStore('products');
  const txnStore = tx.objectStore('transactions');
  const dmStore = tx.objectStore('damagedMovements');

  const product = await prodStore.get(input.productId);
  if (!product || product.userId !== input.userId) {
    tx.abort();
    try { await tx.done; } catch { /* aborted as intended */ }
    throw new Error('Product not found');
  }
  const damagedQty = Math.max(0, Math.floor(Number(product.damagedQty) || 0));
  if (damagedQty < quantity) {
    tx.abort();
    try { await tx.done; } catch { /* aborted as intended */ }
    throw new Error(`Only ${damagedQty} damaged unit(s) in stock for this product`);
  }
  const goodQty = Math.max(0, Math.floor(Number(product.quantity) || 0));
  const newGood = goodQty + quantity;
  const newDamaged = damagedQty - quantity;
  const createdBy = cleanDamageText(input.createdBy, 100);
  const note = cleanDamageText(input.note, 500);

  // Manual stock-in convention: the restored unit re-enters FIFO at the
  // product's current purchase price (never a ₹0 lot — profit stays honest).
  const unitPrice = Math.max(0, Number(product.purchasePrice) || 0);

  const restoredSerials = await collectDamagedSerials(dmStore, input.userId, product.id, quantity);

  const txId = generateRecordId();
  const stockInRow = {
    id: txId,
    productId: product.id,
    type: 'STOCK_IN' as const,
    quantity,
    unitPrice,
    totalAmount: round2(unitPrice * quantity),
    date: localDateStr(),
    userId: input.userId,
    createdAt: now,
    previousStock: goodQty,
    newStock: newGood,
    ...(note ? { note: `restored from damaged stock · ${note}`.slice(0, 500) } : { note: 'restored from damaged stock' }),
    ...(createdBy ? { createdBy } : {}),
    product: {
      id: product.id,
      name: product.name,
      purchasePrice: unitPrice,
      sellingPrice: product.sellingPrice,
    },
    _synced: Date.now(),
    _dirty: Date.now(),
  } as OfflineDBSchema['transactions']['value'];
  txnStore.put(stockInRow);

  const movementRow = {
    id: generateRecordId(),
    userId: input.userId,
    productId: product.id,
    productName: product.name,
    kind: 'restore' as const,
    quantity,
    previousDamaged: damagedQty,
    newDamaged,
    previousGood: goodQty,
    newGood,
    txId,
    ...(restoredSerials.length ? { serials: restoredSerials } : {}),
    ...(note ? { note } : {}),
    ...(createdBy ? { createdBy } : {}),
    createdAt: now,
    updatedAt: now,
    _synced: Date.now(),
    _dirty: Date.now(),
  } as OfflineDBSchema['damagedMovements']['value'];
  dmStore.put(movementRow);

  await prodStore.put({
    ...product,
    quantity: newGood,
    damagedQty: newDamaged,
    ...(restoredSerials.length
      ? {
          serialNumbers: [...normalizeSerialList(product.serialNumbers), ...restoredSerials],
          serialNumber: normalizeSerialList(product.serialNumbers)[0] ?? restoredSerials[0] ?? '',
        }
      : {}),
    updatedAt: now,
    _synced: Date.now(),
    _dirty: Date.now(),
  } as OfflineDBSchema['products']['value']);

  await tx.done;
  notifyLocalDataChanged(input.userId);
  void appendAuditLog({
    userId: input.userId,
    actor: createdBy,
    action: 'damage.restore',
    entityType: 'product',
    entityId: product.id,
    summary: `${product.name}: ${quantity} damaged → good (good ${goodQty}→${newGood}, damaged ${damagedQty}→${newDamaged})`,
  });
  return { movement: stripSync<DamagedMovement>(movementRow), transaction: stripSync<Transaction>(stockInRow) };
}

/**
 * WRITE OFF DAMAGED — damaged state → disposed. Good stock (`quantity`) is
 * NOT touched and NO transactions row is minted (the unit was never in good
 * stock) — the append-only damagedMovements row is the permanent audit
 * trail. Serialized units' IMEIs are recorded on the row as disposed.
 */
export async function writeOffDamagedOffline(input: {
  userId: string;
  productId: string;
  quantity: number;
  reason?: string;
  note?: string;
  createdBy?: string;
}): Promise<{ movement: DamagedMovement }> {
  const quantity = Math.floor(Number(input.quantity));
  if (!Number.isFinite(quantity) || quantity <= 0) throw new Error('Quantity must be a positive whole number');

  const db = await getOfflineDB();
  const now = new Date().toISOString();
  const tx = db.transaction(['products', 'damagedMovements'], 'readwrite');
  const prodStore = tx.objectStore('products');
  const dmStore = tx.objectStore('damagedMovements');

  const product = await prodStore.get(input.productId);
  if (!product || product.userId !== input.userId) {
    tx.abort();
    try { await tx.done; } catch { /* aborted as intended */ }
    throw new Error('Product not found');
  }
  const damagedQty = Math.max(0, Math.floor(Number(product.damagedQty) || 0));
  if (damagedQty < quantity) {
    tx.abort();
    try { await tx.done; } catch { /* aborted as intended */ }
    throw new Error(`Only ${damagedQty} damaged unit(s) in stock for this product`);
  }
  const newDamaged = damagedQty - quantity;
  const createdBy = cleanDamageText(input.createdBy, 100);
  const reason = cleanDamageText(input.reason, 60);
  const note = cleanDamageText(input.note, 500);

  const disposedSerials = await collectDamagedSerials(dmStore, input.userId, product.id, quantity);

  const movementRow = {
    id: generateRecordId(),
    userId: input.userId,
    productId: product.id,
    productName: product.name,
    kind: 'writeoff' as const,
    quantity,
    previousDamaged: damagedQty,
    newDamaged,
    ...(disposedSerials.length ? { serials: disposedSerials } : {}),
    ...(reason ? { reason } : {}),
    ...(note ? { note } : {}),
    ...(createdBy ? { createdBy } : {}),
    createdAt: now,
    updatedAt: now,
    _synced: Date.now(),
    _dirty: Date.now(),
  } as OfflineDBSchema['damagedMovements']['value'];
  dmStore.put(movementRow);

  await prodStore.put({
    ...product,
    damagedQty: newDamaged,
    updatedAt: now,
    _synced: Date.now(),
    _dirty: Date.now(),
  } as OfflineDBSchema['products']['value']);

  await tx.done;
  notifyLocalDataChanged(input.userId);
  void appendAuditLog({
    userId: input.userId,
    actor: createdBy,
    action: 'damage.writeoff',
    entityType: 'product',
    entityId: product.id,
    summary: `${product.name}: ${quantity} damaged written off (damaged ${damagedQty}→${newDamaged})${reason ? ` (${reason})` : ''}`,
  });
  return { movement: stripSync<DamagedMovement>(movementRow) };
}

/** All damaged-state movements, newest first (optional product filter). */
export async function listDamagedMovementsOffline(
  userId: string,
  options?: { productId?: string; limit?: number }
): Promise<DamagedMovement[]> {
  const rows = options?.productId
    ? await offlineDamagedMovements.getByProduct(userId, options.productId)
    : await offlineDamagedMovements.getAll(userId);
  const sorted = rows
    .map((r) => stripSync<DamagedMovement>(r))
    .sort((a, b) =>
      String(b.createdAt || '').localeCompare(String(a.createdAt || '')) ||
      (a.id < b.id ? 1 : -1)
    );
  return options?.limit && options.limit > 0 ? sorted.slice(0, options.limit) : sorted;
}

/** Damaged-stock summary — powers the app screen, the admin section and the
 *  dashboard tiles: per-product damaged list (+category name), totals and
 *  the newest movements. Good-stock metrics are never mixed in. */
export interface DamagedStockData {
  totalDamagedQty: number;
  damagedProducts: (Product & { categoryName: string })[];
  damagedValue: number;
  kindCounts: Record<DamagedMovementKind, number>;
  recentMovements: DamagedMovement[];
}

export async function getDamagedStockOffline(userId: string): Promise<DamagedStockData> {
  const [localProducts, localCategories, movements] = await Promise.all([
    offlineProducts.getAll(userId),
    offlineCategories.getAll(userId),
    offlineDamagedMovements.getAll(userId),
  ]);
  const products = localProducts.map((p) => stripSync<Product>(p));
  const catName = new Map(localCategories.map((c) => [stripSync<Category>(c).id, stripSync<Category>(c).name]));
  const damagedQtyOf = (p: Product) => Math.max(0, Math.floor(Number(p.damagedQty) || 0));

  const damagedProducts = products
    .filter((p) => damagedQtyOf(p) > 0)
    .sort((a, b) => damagedQtyOf(b) - damagedQtyOf(a) || String(a.name || '').localeCompare(String(b.name || '')))
    .map((p) => ({ ...p, categoryName: catName.get(p.categoryId) || '' }));

  const kindCounts: Record<DamagedMovementKind, number> = {
    to_damaged: 0,
    restore: 0,
    writeoff: 0,
    receiving_damaged: 0,
    return_damaged: 0,
  };
  for (const m of movements) {
    if (DAMAGED_MOVEMENT_KINDS.includes(m.kind)) kindCounts[m.kind] += 1;
  }

  const recentMovements = movements
    .map((r) => stripSync<DamagedMovement>(r))
    .sort((a, b) =>
      String(b.createdAt || '').localeCompare(String(a.createdAt || '')) ||
      (a.id < b.id ? 1 : -1)
    )
    .slice(0, 20);

  return {
    totalDamagedQty: damagedProducts.reduce((sum, p) => sum + damagedQtyOf(p), 0),
    damagedProducts,
    damagedValue: round2(damagedProducts.reduce((sum, p) => sum + damagedQtyOf(p) * (Number(p.purchasePrice) || 0), 0)),
    kindCounts,
    recentMovements,
  };
}

// ==================== MASTER PRD v2.0 — PHASE 6: SERIAL/IMEI TRACKING, RETURNS & EXCHANGE (v2.68.0) ====================
//
// ADDITIVE-ONLY contract (same rules as Phases 2–5):
//  - TWO new stores (DB_VERSION 17): `serialItems` (per-unit registry) and
//    `returnExchanges` (append-only credit notes). No existing store, index,
//    row or flow is modified in shape; the sell/cancel flows gain registry
//    bookkeeping INSIDE their existing atomic transactions (additive writes
//    only).
//  - History is never rewritten: a return mints NEGATIVE SELL credit rows
//    (quantity < 0) + STOCK_IN restock rows, both linking back via returnId /
//    returnOfBillId. Every canonical revenue/profit/quantity surface
//    (isRevenueSale consumers) becomes return-aware automatically, because a
//    negative SELL row IS a sale row that says what it means.
//  - Good stock (quantity) and damaged stock never mix: good-condition
//    returns re-enter `quantity`; damaged/defective returns land in the
//    tracked damaged state (damagedQty + a `return_damaged` ledger row).
//  - R8: returns are only allowed against CONFIRMED bills that carry the
//    v2.61 billStatus stamp (legacy/draft/cancelled bills are refused).
//  - R6 scan chain: serialItems identities are resolved BEFORE product codes.

// ---- in-transaction registry helpers (hoisted function declarations) ----

type SerialItemsTxStore = import('idb').IDBPObjectStore<OfflineDBSchema, string[], 'serialItems', 'readwrite'>;

/** Calendar-month warranty expiry from a start date (undefined months → undefined). */
function warrantyUntilFrom(months: unknown, fromIso: string | undefined): string | undefined {
  const m = Math.floor(Number(months) || 0);
  const startMs = fromIso ? Date.parse(fromIso) : NaN;
  if (m <= 0 || !Number.isFinite(startMs)) return undefined;
  const d = new Date(startMs);
  d.setMonth(d.getMonth() + m);
  return d.toISOString();
}

const cleanPhase6Text = (v: unknown, max: number): string | undefined => {
  const s = String(v ?? '').trim();
  return s ? s.slice(0, max) : undefined;
};

/**
 * Marks the given serials 'sold' inside the CALLER'S atomic transaction.
 * Missing rows are skipped (a serial that never registered simply has no
 * row — the sync service can backfill it as 'available', never as 'sold').
 * A serial already marked sold for the SAME bill is idempotently re-put
 * (single-sale flow marks sold twice: once txn-side without bill context,
 * once bill-side with it).
 */
async function markSerialItemsSoldInTx(
  siStore: SerialItemsTxStore,
  userId: string,
  serials: string[],
  bill: { billId: string; billNumber: string } | null
): Promise<void> {
  const now = new Date().toISOString();
  for (const raw of serials) {
    const key = String(raw || '').trim().toLowerCase();
    if (!key) continue;
    const rows = await siStore.index('by-imei1').getAll(String(raw).trim());
    const row = rows.find((r) => r.userId === userId);
    if (!row || row.status === 'sold') {
      // already sold: refresh the bill context only when it's missing
      if (row && row.status === 'sold' && bill && !row.billId) {
        await siStore.put({
          ...row,
          billId: bill.billId,
          billNumber: bill.billNumber,
          soldAt: row.soldAt || now,
          warrantyUntil: warrantyUntilFrom(row.warrantyMonths, row.soldAt || now),
          updatedAt: now,
          _synced: Date.now(),
          _dirty: Date.now(),
        });
      }
      continue;
    }
    await siStore.put({
      ...row,
      status: 'sold' as const,
      ...(bill ? { billId: bill.billId, billNumber: bill.billNumber } : {}),
      soldAt: now,
      warrantyUntil: warrantyUntilFrom(row.warrantyMonths, now),
      updatedAt: now,
      _synced: Date.now(),
      _dirty: Date.now(),
    });
  }
}

/** Marks the given serials 'available' again (bill cancel restock). */
async function markSerialItemsAvailableInTx(
  siStore: SerialItemsTxStore,
  userId: string,
  serials: string[]
): Promise<void> {
  const now = new Date().toISOString();
  for (const raw of serials) {
    const key = String(raw || '').trim();
    if (!key) continue;
    const rows = await siStore.index('by-imei1').getAll(key);
    const row = rows.find((r) => r.userId === userId);
    if (!row || row.status === 'available') continue;
    await siStore.put({
      ...row,
      status: 'available' as const,
      billId: undefined,
      billNumber: undefined,
      soldAt: undefined,
      returnId: undefined,
      returnNumber: undefined,
      returnedAt: undefined,
      returnCondition: undefined,
      warrantyUntil: warrantyUntilFrom(row.warrantyMonths, row.warrantyStart || row.purchasedAt),
      updatedAt: now,
      _synced: Date.now(),
      _dirty: Date.now(),
    });
  }
}

/** Marks one registry unit 'returned' (customer return / exchange credit). */
async function markSerialItemsReturnedInTx(
  siStore: SerialItemsTxStore,
  userId: string,
  serial: string,
  ret: { returnId: string; returnNumber: string; condition: ReturnCondition }
): Promise<void> {
  const now = new Date().toISOString();
  const key = String(serial || '').trim();
  if (!key) return;
  const rows = await siStore.index('by-imei1').getAll(key);
  const row = rows.find((r) => r.userId === userId);
  if (!row) return;
  await siStore.put({
    ...row,
    status: 'returned' as const,
    returnId: ret.returnId,
    returnNumber: ret.returnNumber,
    returnedAt: now,
    returnCondition: ret.condition,
    updatedAt: now,
    _synced: Date.now(),
    _dirty: Date.now(),
  });
}

/**
 * Registers serials as 'available' registry rows inside the CALLER'S tx.
 * Duplicate identities (imei1, case-insensitive, same account) are skipped —
 * the registry can never double-track one unit. Missing product context is
 * tolerated (productName snapshot may be empty on exotic callers).
 */
async function registerSerialItemsInTx(
  siStore: SerialItemsTxStore,
  input: {
    userId: string;
    productId: string;
    productName: string;
    serials: string[];
    source: NonNullable<SerialItem['source']>;
    purchasePrice?: number;
    sellingPrice?: number;
    warrantyMonths?: number;
  }
): Promise<void> {
  const now = new Date().toISOString();
  for (const raw of input.serials) {
    const imei = String(raw || '').trim();
    if (!imei) continue;
    const rows = await siStore.index('by-imei1').getAll(imei);
    if (rows.some((r) => r.userId === input.userId)) continue; // duplicate — never re-register
    const warrantyStart = now;
    await siStore.put({
      id: generateRecordId(),
      userId: input.userId,
      productId: input.productId,
      productName: String(input.productName || '').slice(0, 200),
      imei1: imei,
      status: 'available' as const,
      ...(Number.isFinite(input.purchasePrice) ? { purchasePrice: round2(Number(input.purchasePrice)) } : {}),
      ...(Number.isFinite(input.sellingPrice) ? { sellingPrice: round2(Number(input.sellingPrice)) } : {}),
      ...(input.warrantyMonths && Number(input.warrantyMonths) > 0
        ? {
            warrantyMonths: Math.floor(Number(input.warrantyMonths)),
            warrantyStart,
            warrantyUntil: warrantyUntilFrom(input.warrantyMonths, warrantyStart),
          }
        : {}),
      purchasedAt: now,
      source: input.source,
      createdAt: now,
      updatedAt: now,
      _synced: Date.now(),
      _dirty: Date.now(),
    } as OfflineDBSchema['serialItems']['value']);
  }
}

/** Post-commit, non-fatal registration (product form auto-registration). */
async function registerSerialItemsSafe(
  userId: string,
  productId: string,
  productName: string,
  serials: string[],
  source: NonNullable<SerialItem['source']>
): Promise<void> {
  try {
    const db = await getOfflineDB();
    const tx = db.transaction(['serialItems', 'products'], 'readwrite');
    const product = await tx.objectStore('products').get(productId).catch(() => undefined);
    await registerSerialItemsInTx(tx.objectStore('serialItems'), {
      userId,
      productId,
      productName: productName || String(product?.name || ''),
      serials,
      source,
      ...(product && product.userId === userId
        ? { purchasePrice: Number(product.purchasePrice) || 0, sellingPrice: Number(product.sellingPrice) || 0 }
        : {}),
    });
    await tx.done;
    notifyLocalDataChanged(userId);
  } catch {
    // non-fatal — the registry sync service heals any miss
  }
}

/** RET-<DDMMYY>-NNNN / EXC-<DDMMYY>-NNNN — collision-checked, in-tx. */
function nextReturnNumberFromRows(rows: OfflineDBSchema['returnExchanges']['value'][], kind: ReturnExchangeKind): string {
  const now = new Date();
  const dd = String(now.getDate()).padStart(2, '0');
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const yy = String(now.getFullYear()).slice(-2);
  const prefix = `${kind === 'exchange' ? 'EXC' : 'RET'}-${dd}${mm}${yy}-`;
  const taken = new Set<string>();
  let maxSeq = 0;
  for (const r of rows) {
    const num = typeof r.number === 'string' ? r.number : '';
    if (!num.startsWith(prefix)) continue;
    taken.add(num);
    const seq = parseInt(num.slice(prefix.length), 10);
    if (Number.isFinite(seq) && seq > maxSeq) maxSeq = seq;
  }
  let seq = maxSeq + 1;
  let candidate = `${prefix}${String(seq).padStart(4, '0')}`;
  while (taken.has(candidate)) {
    seq += 1;
    candidate = `${prefix}${String(seq).padStart(4, '0')}`;
  }
  return candidate;
}

// ---- serial/IMEI registry services ----

export class SerialRegistryError extends Error {}

/** Guards one identity value (required, sane length, no control chars). */
function normalizeImeiValue(v: unknown, field: string, required: boolean): string | undefined {
  const s = String(v ?? '').trim().replace(/[\u0000-\u001f]/g, '');
  if (!s) {
    if (required) throw new SerialRegistryError(`${field} is required`);
    return undefined;
  }
  if (s.length > 40) throw new SerialRegistryError(`${field} is too long (max 40)`);
  return s;
}

/**
 * Register ONE individually-tracked unit (manual registration). The unit
 * MUST physically be in the product's current serial list — the registry
 * never invents stock. Duplicate identities (imei1/imei2/serial/itemBarcode,
 * case-insensitive, same account) are refused INSIDE the write tx.
 */
export async function registerSerialItemOffline(input: {
  userId: string;
  productId: string;
  imei1: string;
  imei2?: string;
  serial?: string;
  itemBarcode?: string;
  warrantyMonths?: number;
  note?: string;
}): Promise<{ item: SerialItem }> {
  const imei1 = normalizeImeiValue(input.imei1, 'IMEI 1', true) as string;
  const imei2 = normalizeImeiValue(input.imei2, 'IMEI 2', false);
  const serial = normalizeImeiValue(input.serial, 'Serial', false);
  const itemBarcode = normalizeImeiValue(input.itemBarcode, 'Item barcode', false);
  const warrantyMonths = Math.max(0, Math.floor(Number(input.warrantyMonths) || 0));

  const db = await getOfflineDB();
  const now = new Date().toISOString();
  const tx = db.transaction(['serialItems', 'products'], 'readwrite');
  const siStore = tx.objectStore('serialItems');
  const product = await tx.objectStore('products').get(input.productId);
  if (!product || product.userId !== input.userId) {
    tx.abort();
    try { await tx.done; } catch { /* aborted as intended */ }
    throw new SerialRegistryError('Product not found');
  }
  const inStock = normalizeSerialList(product.serialNumbers);
  if (!inStock.some((s) => s.toLowerCase() === imei1.toLowerCase())) {
    tx.abort();
    try { await tx.done; } catch { /* aborted as intended */ }
    throw new SerialRegistryError(`IMEI "${imei1}" is not in this product's current stock — stock it first (or use Sync Registry)`);
  }

  // Duplicate guard INSIDE the tx (race-proof): every identity must be free.
  const identities: Array<[string, string]> = [['imei1', imei1]];
  if (imei2) identities.push(['imei2', imei2]);
  if (serial) identities.push(['serial', serial]);
  if (itemBarcode) identities.push(['itemBarcode', itemBarcode]);
  const all = await siStore.index('by-userId').getAll(input.userId);
  for (const [field, value] of identities) {
    const v = value.toLowerCase();
    const dup = all.find((r) =>
      String(r.imei1 || '').toLowerCase() === v ||
      String(r.imei2 || '').toLowerCase() === v ||
      String(r.serial || '').toLowerCase() === v ||
      String(r.itemBarcode || '').toLowerCase() === v
    );
    if (dup) {
      tx.abort();
      try { await tx.done; } catch { /* aborted as intended */ }
      throw new SerialRegistryError(`${field} "${value}" is already registered (${dup.status} · ${dup.productName || ''})`);
    }
  }

  const warrantyStart = now;
  const row = {
    id: generateRecordId(),
    userId: input.userId,
    productId: product.id,
    productName: String(product.name || '').slice(0, 200),
    imei1,
    ...(imei2 ? { imei2 } : {}),
    ...(serial ? { serial } : {}),
    ...(itemBarcode ? { itemBarcode } : {}),
    status: 'available' as const,
    purchasePrice: round2(Math.max(0, Number(product.purchasePrice) || 0)),
    sellingPrice: round2(Math.max(0, Number(product.sellingPrice) || 0)),
    ...(warrantyMonths > 0
      ? { warrantyMonths, warrantyStart, warrantyUntil: warrantyUntilFrom(warrantyMonths, warrantyStart) }
      : {}),
    purchasedAt: now,
    source: 'manual' as const,
    createdAt: now,
    updatedAt: now,
    _synced: Date.now(),
    _dirty: Date.now(),
  } as OfflineDBSchema['serialItems']['value'];
  await siStore.put(row);
  await tx.done;

  notifyLocalDataChanged(input.userId);
  void appendAuditLog({
    userId: input.userId,
    action: 'serial.register',
    entityType: 'serialItem',
    entityId: row.id,
    summary: `${product.name}: IMEI ${imei1} registered (available${warrantyMonths > 0 ? ` · warranty ${warrantyMonths}m` : ''})`,
  });
  return { item: stripSync<SerialItem>(row) };
}

/**
 * BACKFILL — create 'available' registry rows for EVERY serial currently in
 * the products' stock lists that has no row yet (idempotent; onboards legacy
 * stock without touching a single existing row). Sold/returned rows are
 * never re-created, so a serial whose row exists keeps its lifecycle.
 */
export async function syncSerialRegistryOffline(userId: string): Promise<{
  created: number;
  skipped: number;
  products: number;
}> {
  const [products, existing] = await Promise.all([
    offlineProducts.getAll(userId),
    offlineSerialItems.getAll(userId),
  ]);
  const known = new Set<string>();
  for (const r of existing) {
    known.add(String(r.imei1 || '').toLowerCase());
  }
  const now = new Date().toISOString();
  const newRows: OfflineDBSchema['serialItems']['value'][] = [];
  let skipped = 0;
  let touchedProducts = 0;
  for (const p of products) {
    const serials = normalizeSerialList(p.serialNumbers);
    if (!serials.length) continue;
    let touched = false;
    for (const s of serials) {
      if (known.has(s.toLowerCase())) { skipped += 1; continue; }
      known.add(s.toLowerCase());
      newRows.push({
        id: generateRecordId(),
        userId,
        productId: p.id,
        productName: String(p.name || '').slice(0, 200),
        imei1: s,
        status: 'available',
        purchasePrice: round2(Math.max(0, Number(p.purchasePrice) || 0)),
        sellingPrice: round2(Math.max(0, Number(p.sellingPrice) || 0)),
        purchasedAt: now,
        source: 'sync',
        createdAt: now,
        updatedAt: now,
        _synced: Date.now(),
        _dirty: Date.now(),
      } as OfflineDBSchema['serialItems']['value']);
      touched = true;
    }
    if (touched) touchedProducts += 1;
  }
  if (newRows.length) {
    await offlineSerialItems.putBulk(newRows);
    notifyLocalDataChanged(userId);
    void appendAuditLog({
      userId,
      action: 'serial.sync',
      entityType: 'serialItems',
      entityId: 'bulk',
      summary: `Registry sync: ${newRows.length} unit(s) backfilled from ${touchedProducts} product(s)`,
    });
  }
  return { created: newRows.length, skipped, products: touchedProducts };
}

export async function listSerialItemsOffline(
  userId: string,
  options?: { status?: SerialItemStatus | 'all'; productId?: string; q?: string; limit?: number }
): Promise<(SerialItem & { inStock: boolean })[]> {
  const [rows, products] = await Promise.all([
    offlineSerialItems.getAll(userId),
    offlineProducts.getAll(userId),
  ]);
  const serialSetByProduct = new Map<string, Set<string>>();
  for (const p of products) {
    serialSetByProduct.set(p.id, new Set(normalizeSerialList(p.serialNumbers).map((s) => s.toLowerCase())));
  }
  const q = String(options?.q ?? '').trim().toLowerCase();
  let out = rows.map((r) => {
    const item = stripSync<SerialItem>(r);
    const inStock = item.status === 'available'
      ? (serialSetByProduct.get(item.productId)?.has(item.imei1.toLowerCase()) ?? false)
      : item.status === 'sold';
    return { ...item, inStock };
  });
  if (options?.status && options.status !== 'all') out = out.filter((r) => r.status === options.status);
  if (options?.productId) out = out.filter((r) => r.productId === options.productId);
  if (q) {
    out = out.filter((r) =>
      String(r.imei1 || '').toLowerCase().includes(q) ||
      String(r.imei2 || '').toLowerCase().includes(q) ||
      String(r.serial || '').toLowerCase().includes(q) ||
      String(r.itemBarcode || '').toLowerCase().includes(q) ||
      String(r.productName || '').toLowerCase().includes(q) ||
      String(r.billNumber || '').toLowerCase().includes(q) ||
      String(r.returnNumber || '').toLowerCase().includes(q)
    );
  }
  out.sort((a, b) =>
    String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')) ||
    (a.id < b.id ? 1 : -1)
  );
  return options?.limit && options.limit > 0 ? out.slice(0, options.limit) : out;
}

/** Metadata-only edit (identities + warranty). Statuses never change here —
 *  lifecycle transitions happen only through real movements (sale / return /
 *  cancel-restock). Duplicate identities are refused in-tx. */
export async function updateSerialItemOffline(
  userId: string,
  id: string,
  patch: { imei1?: string; imei2?: string | null; serial?: string | null; itemBarcode?: string | null; warrantyMonths?: number | null }
): Promise<{ item: SerialItem }> {
  const db = await getOfflineDB();
  const now = new Date().toISOString();
  const tx = db.transaction(['serialItems', 'products'], 'readwrite');
  const siStore = tx.objectStore('serialItems');
  const row = await siStore.get(id);
  if (!row || row.userId !== userId) {
    tx.abort();
    try { await tx.done; } catch { /* aborted as intended */ }
    throw new SerialRegistryError('Registry item not found');
  }

  const next = { ...row };
  if (patch.imei1 !== undefined) {
    const v = normalizeImeiValue(patch.imei1, 'IMEI 1', true) as string;
    // when the unit is available, the new IMEI must exist in the product stock list
    if (row.status === 'available') {
      const product = await tx.objectStore('products').get(row.productId);
      const inStock = product && product.userId === userId ? normalizeSerialList(product.serialNumbers) : [];
      if (!inStock.some((s) => s.toLowerCase() === v.toLowerCase())) {
        tx.abort();
        try { await tx.done; } catch { /* aborted as intended */ }
        throw new SerialRegistryError(`IMEI "${v}" is not in this product's current stock`);
      }
    }
    next.imei1 = v;
  }
  if (patch.imei2 !== undefined) next.imei2 = patch.imei2 === null ? undefined : normalizeImeiValue(patch.imei2, 'IMEI 2', false);
  if (patch.serial !== undefined) next.serial = patch.serial === null ? undefined : normalizeImeiValue(patch.serial, 'Serial', false);
  if (patch.itemBarcode !== undefined) next.itemBarcode = patch.itemBarcode === null ? undefined : normalizeImeiValue(patch.itemBarcode, 'Item barcode', false);
  if (patch.warrantyMonths !== undefined) {
    const m = Math.max(0, Math.floor(Number(patch.warrantyMonths) || 0));
    if (m > 0) {
      next.warrantyMonths = m;
      next.warrantyStart = next.warrantyStart || next.soldAt || next.purchasedAt || now;
      next.warrantyUntil = warrantyUntilFrom(m, next.warrantyStart);
    } else {
      next.warrantyMonths = undefined;
      next.warrantyStart = undefined;
      next.warrantyUntil = undefined;
    }
  }

  // duplicate guard over the FINAL identity set
  const all = await siStore.index('by-userId').getAll(userId);
  const values = [next.imei1, next.imei2, next.serial, next.itemBarcode]
    .filter((v): v is string => typeof v === 'string' && v !== '')
    .map((v) => v.toLowerCase());
  const dup = all.find((r) => r.id !== id && (
    values.includes(String(r.imei1 || '').toLowerCase()) ||
    values.includes(String(r.imei2 || '').toLowerCase()) ||
    values.includes(String(r.serial || '').toLowerCase()) ||
    values.includes(String(r.itemBarcode || '').toLowerCase())
  ));
  if (dup) {
    tx.abort();
    try { await tx.done; } catch { /* aborted as intended */ }
    throw new SerialRegistryError(`Identity already registered on another unit (${dup.status} · ${dup.productName || ''})`);
  }

  const saved = { ...next, updatedAt: now, _synced: Date.now(), _dirty: Date.now() } as OfflineDBSchema['serialItems']['value'];
  await siStore.put(saved);
  await tx.done;
  notifyLocalDataChanged(userId);
  void appendAuditLog({
    userId,
    action: 'serial.update',
    entityType: 'serialItem',
    entityId: id,
    summary: `${row.productName}: IMEI ${saved.imei1} updated (${row.status})`,
  });
  return { item: stripSync<SerialItem>(saved) };
}

export async function getSerialRegistrySummaryOffline(userId: string): Promise<SerialRegistrySummary> {
  const rows = await offlineSerialItems.getAll(userId);
  const now = Date.now();
  const in30 = now + 30 * 24 * 60 * 60 * 1000;
  let available = 0, sold = 0, returned = 0, warrantyActive = 0, warrantyExpiring = 0, warrantyExpired = 0;
  for (const r of rows) {
    if (r.status === 'available') available += 1;
    else if (r.status === 'sold') sold += 1;
    else returned += 1;
    const until = r.warrantyUntil ? Date.parse(r.warrantyUntil) : NaN;
    if (Number.isFinite(until)) {
      if (until > in30) warrantyActive += 1;
      else if (until > now) warrantyExpiring += 1;
      else warrantyExpired += 1;
    }
  }
  return { total: rows.length, available, sold, returned, warrantyActive, warrantyExpiring, warrantyExpired };
}

/**
 * The scan resolution chain (audit R6): serialItems identities FIRST
 * (imei1 / imei2 / serial / itemBarcode — exact, case-insensitive), then the
 * existing product chain (productCodes map → product barcode/sku/internal
 * code). A registry hit returns BOTH the unit and its product so the caller
 * can react per context (POS: jump-select the unit; stock-in: warn sold).
 */
export type ScanResolution =
  | { type: 'serialItem'; item: SerialItem; product: Product }
  | { type: 'product'; product: Product };

export async function resolveScanOffline(userId: string, rawCode: string): Promise<ScanResolution | null> {
  const code = normalizeCode(rawCode);
  if (!code) return null;
  const db = await getOfflineDB();
  const q = code.toLowerCase();

  // 1) registry identities first (R6)
  const candidates = new Map<string, SerialItem>();
  for (const row of await offlineSerialItems.getAll(userId)) {
    const item = stripSync<SerialItem>(row);
    candidates.set(item.id, item);
  }
  const hit = [...candidates.values()].find((it) =>
    String(it.imei1 || '').toLowerCase() === q ||
    String(it.imei2 || '').toLowerCase() === q ||
    String(it.serial || '').toLowerCase() === q ||
    String(it.itemBarcode || '').toLowerCase() === q
  );
  if (hit) {
    const product = await db.get('products', hit.productId);
    if (product && product.userId === userId) {
      return { type: 'serialItem', item: hit, product: stripSync<Product>(product) };
    }
  }

  // 2) the existing product chain (multi-code map, then product fields)
  const product = await findProductByCodeOffline(userId, code);
  if (product) return { type: 'product', product };
  return null;
}

// ---- returns & exchange services ----

export class ReturnError extends Error {}

const RETURN_CONDITIONS: ReturnCondition[] = ['good', 'damaged', 'defective'];

/** Refund methods allowed for a plain return. */
const PLAIN_REFUND_METHODS: ReturnRefundMethod[] = ['cash', 'upi', 'card', 'due'];

/**
 * CREATE A RETURN or EXCHANGE (Master PRD Phase 6).
 *
 * ONE atomic transaction across bills + returnExchanges + transactions +
 * products + serialItems + damagedMovements. Per line:
 *  - a NEGATIVE SELL credit row reverses the returned units' revenue and
 *    FIFO profit (every canonical surface becomes return-aware with zero
 *    semantic edits — the row IS a sale row that says what it means);
 *  - condition 'good'     → goods re-enter good stock via an immutable
 *                           STOCK_IN row at the ORIGINAL FIFO cost (serials
 *                           re-enter the stock list → re-sellable);
 *  - condition 'damaged'  → the tracked damaged state (damagedQty++ and ONE
 *                           `return_damaged` ledger row; NOT sellable);
 *  - condition 'defective'→ same damaged state, condition recorded (the
 *                           quarantine semantics — never auto-restored).
 * Money:
 *  - cash/upi/card → the credit is paid back now (cash book cashOut);
 *  - 'due'         → the credit settles the bill's outstanding due first
 *                    (paidAmount += credit via a nonCash ledger record —
 *                    total = paid + due stays intact; the cash book skips
 *                    nonCash records), leftover refunded in cash;
 *  - 'exchange'    → the credit becomes the DISCOUNT on the replacement
 *                    bill (customer pays the difference; a leftover credit
 *                    is refunded in cash).
 * R8: only confirmed v2.61+ bills (billStatus stamp present) can be returned
 * against; draft/cancelled/legacy bills are refused.
 */
export async function createReturnOffline(input: {
  userId: string;
  kind: ReturnExchangeKind;
  billId: string;
  lines: Array<{
    productId: string;
    serialItemId?: string;
    quantity: number;
    condition: ReturnCondition;
    reason?: string;
  }>;
  refundMethod: ReturnRefundMethod;
  note?: string;
  createdBy?: string;
  /** kind='exchange' — replacement items (unitPrice defaults to sellingPrice). */
  exchangeItems?: Array<{ productId: string; quantity: number; unitPrice?: number; serialItemId?: string }>;
  /** kind='exchange' — how the customer settles the difference (cash/upi/card/due). */
  exchangePaymentMethod?: PaymentMethod;
}): Promise<{ record: ReturnExchange; newBill?: Bill }> {
  if (!Array.isArray(input.lines) || input.lines.length === 0) throw new ReturnError('No return lines');
  if (input.kind === 'exchange' && (!Array.isArray(input.exchangeItems) || input.exchangeItems.length === 0)) {
    throw new ReturnError('Exchange needs replacement item(s)');
  }
  if (input.kind === 'return' && !PLAIN_REFUND_METHODS.includes(input.refundMethod)) {
    throw new ReturnError('Choose a refund method (cash / upi / card / due)');
  }
  for (const l of input.lines) {
    if (!RETURN_CONDITIONS.includes(l.condition)) throw new ReturnError('Return condition must be good / damaged / defective');
  }

  const settings = await getBillingSettingsOffline(input.userId);
  const db = await getOfflineDB();
  const now = new Date().toISOString();
  const today = localDateStr();

  // ---- ONE atomic tx over every store the return can touch ----
  const tx = db.transaction(
    ['bills', 'returnExchanges', 'transactions', 'products', 'serialItems', 'damagedMovements'],
    'readwrite'
  );
  const billsOs = tx.objectStore('bills');
  const reStore = tx.objectStore('returnExchanges');
  const txnsOs = tx.objectStore('transactions');
  const prodStore = tx.objectStore('products');
  const siStore = tx.objectStore('serialItems');
  const dmStore = tx.objectStore('damagedMovements');

  const billRow = await billsOs.get(input.billId);
  if (!billRow || billRow.userId !== input.userId) {
    tx.abort();
    try { await tx.done; } catch { /* aborted as intended */ }
    throw new ReturnError('Bill not found');
  }
  // R8 — active confirmed bills only.
  if (!billRow.billStatus) {
    tx.abort();
    try { await tx.done; } catch { /* aborted as intended */ }
    throw new ReturnError('Purano bill e return kora jay na (legacy invoice) — billStatus nai');
  }
  if (billRow.billStatus === 'draft') {
    tx.abort();
    try { await tx.done; } catch { /* aborted as intended */ }
    throw new ReturnError('Draft bill e return kora jay na — age confirm korun');
  }
  if (billRow.billStatus === 'cancelled') {
    tx.abort();
    try { await tx.done; } catch { /* aborted as intended */ }
    throw new ReturnError('Cancelled bill e return kora jay na');
  }

  // FIFO history (read inside the tx — the established pattern).
  const fifoHistory = await txnsOs.index('by-userId').getAll(input.userId);
  const billTxnIds = new Set<string>([
    ...(typeof billRow.transactionId === 'string' && billRow.transactionId ? [billRow.transactionId] : []),
    ...((Array.isArray(billRow.transactionIds) ? billRow.transactionIds : []) as string[]),
  ]);
  // v2.80.0 audit B8 — keep EVERY sale row per product: a cart bill can sell
  // the same product on several lines at different FIFO lots, and costing
  // every credit/restock of that product at the FIRST line's snapshot
  // misstated the reversed profit and the restock value.
  const saleRowsByProduct = new Map<string, OfflineDBSchema['transactions']['value'][]>();
  for (const tid of billTxnIds) {
    const t = await txnsOs.get(tid);
    if (t && t.userId === input.userId && isSaleType(t.type) && !t.correction && !t.billCancelled && !t.billDeleted) {
      const list = saleRowsByProduct.get(t.productId) || [];
      list.push(t);
      saleRowsByProduct.set(t.productId, list);
    }
  }

  // Already-returned quantities per product (source of truth = the records).
  const existingReturns = await reStore.index('by-billId').getAll(input.billId);
  const alreadyReturned = new Map<string, number>();
  for (const r of existingReturns) {
    if (r.userId !== input.userId) continue;
    for (const l of (Array.isArray(r.lines) ? r.lines : []) as ReturnLine[]) {
      alreadyReturned.set(l.productId, (alreadyReturned.get(l.productId) || 0) + Math.max(0, Math.floor(Number(l.quantity) || 0)));
    }
  }

  // ---- resolve + validate every return line ----
  const billItems = Array.isArray(billRow.items) ? billRow.items : [];
  const resolvedLines: ReturnLine[] = [];
  const serialsToMarkReturned: Array<{ serial: string; condition: ReturnCondition; restock: boolean }> = [];
  const productsTouched = new Map<string, OfflineDBSchema['products']['value']>();
  // v2.80.0 audit B2 — lines for the SAME product inside ONE call each passed
  // the capacity check independently (it read only previously PERSISTED
  // records), so [{X,2},{X,2}] against a 2-unit sale booked two credit rows,
  // two restocks and a double cash refund in a single atomic commit.
  const inCallReturned = new Map<string, number>();
  // v2.80.0 audit B1 — bill-level discount ratio for the refund basis below.
  const billSubtotal = round2(Number(billRow.subtotal) || 0);
  const billNet = round2(billSubtotal - round2(Number(billRow.discountAmount) || 0));
  const discountRatio = billSubtotal > 0 && billNet >= 0
    ? clampNumber(billNet / billSubtotal, 0, 1)
    : 1;

  for (const l of input.lines) {
    const qty = Math.floor(Number(l.quantity));
    if (!Number.isFinite(qty) || qty <= 0) {
      tx.abort();
      try { await tx.done; } catch { /* aborted as intended */ }
      throw new ReturnError('Return quantity must be a positive whole number');
    }
    const fresh = await prodStore.get(l.productId);
    if (!fresh || fresh.userId !== input.userId) {
      tx.abort();
      try { await tx.done; } catch { /* aborted as intended */ }
      throw new ReturnError('Product not found');
    }
    const billItem = billItems.find((it) => it.productId === l.productId);
    if (!billItem) {
      tx.abort();
      try { await tx.done; } catch { /* aborted as intended */ }
      throw new ReturnError(`${fresh.name} is not on this invoice`);
    }
    const soldQty = Math.max(0, Math.floor(Number(billItem.quantity) || 0));
    // v2.80.0 audit B2 — count lines accepted earlier in THIS call too.
    const remaining = soldQty
      - (alreadyReturned.get(l.productId) || 0)
      - (inCallReturned.get(l.productId) || 0);
    if (qty > remaining) {
      tx.abort();
      try { await tx.done; } catch { /* aborted as intended */ }
      throw new ReturnError(`${fresh.name}: only ${remaining} of ${soldQty} left to return`);
    }
    inCallReturned.set(l.productId, (inCallReturned.get(l.productId) || 0) + qty);
    // v2.80.0 audit B1 — refund the DISCOUNTED price the customer actually
    // paid. The bill's SELL revenue is restated to the after-discount amount
    // (v2.54.0), but this credit was built from the PRE-discount unitPrice, so
    // returning goods from a discounted bill (a) refunded cash the shop never
    // collected and (b) booked phantom negative profit. Each line scales by
    // the bill's net/subtotal ratio — an undiscounted bill yields exactly 1,
    // so those refunds stay byte-identical.
    const lineGross = round2(Math.max(0, Number(billItem.total) || 0))
      || round2(Math.max(0, Number(billItem.unitPrice) || 0) * soldQty);
    const lineNet = round2(lineGross * discountRatio);
    const refundPerUnit = soldQty > 0
      ? round2(lineNet / soldQty)
      : round2(Math.max(0, Number(billItem.unitPrice) || 0) * discountRatio);

    // Serialized units: one line per registry unit, the unit MUST be the one
    // this invoice sold (registry row status 'sold' + matching billId).
    const billLineSerials = normalizeSerialList(billItem.serialNumbers);
    let serial: string | undefined;
    if (l.serialItemId) {
      const siRow = await siStore.get(l.serialItemId);
      if (!siRow || siRow.userId !== input.userId || siRow.productId !== l.productId) {
        tx.abort();
        try { await tx.done; } catch { /* aborted as intended */ }
        throw new ReturnError('Registry unit not found for this product');
      }
      if (siRow.status !== 'sold') {
        tx.abort();
        try { await tx.done; } catch { /* aborted as intended */ }
        throw new ReturnError(`IMEI ${siRow.imei1} is not marked sold (${siRow.status})`);
      }
      if (siRow.billId !== input.billId) {
        tx.abort();
        try { await tx.done; } catch { /* aborted as intended */ }
        throw new ReturnError(`IMEI ${siRow.imei1} was sold on a different invoice`);
      }
      if (qty !== 1) {
        tx.abort();
        try { await tx.done; } catch { /* aborted as intended */ }
        throw new ReturnError('A serialized unit returns one at a time');
      }
      serial = String(siRow.imei1 || '');
    } else if (billLineSerials.length > 0) {
      tx.abort();
      try { await tx.done; } catch { /* aborted as intended */ }
      throw new ReturnError(`${fresh.name} is IMEI-tracked — pick the exact unit(s) to return`);
    }

    resolvedLines.push({
      productId: l.productId,
      productName: String(fresh.name || ''),
      ...(serial && l.serialItemId ? { serialItemId: l.serialItemId, serial } : {}),
      quantity: qty,
      condition: l.condition,
      refundPerUnit,
      // v2.80.0 audit B1 — a FULL-line return refunds exactly the line's
      // after-discount net (per-unit rounding cannot drift it); a partial
      // return stays proportional.
      refundTotal: qty >= soldQty ? lineNet : round2(refundPerUnit * qty),
      ...(cleanPhase6Text(l.reason, 200) ? { reason: cleanPhase6Text(l.reason, 200) } : {}),
    });
    if (serial && l.serialItemId) {
      serialsToMarkReturned.push({ serial, condition: l.condition, restock: l.condition === 'good' });
    }
    productsTouched.set(l.productId, fresh);
  }

  const refundTotal = round2(resolvedLines.reduce((s, l) => s + l.refundTotal, 0));

  // ---- resolve exchange replacement items (kind='exchange') ----
  const gstEnabled = !!settings.gstEnabled && !!settings.gstNumber.trim() && settings.gstRate > 0;
  const gstMode = normalizeGstMode(settings.gstMode);
  let newItems: ExchangeNewItem[] = [];
  let exchangeBill: OfflineDBSchema['bills']['value'] | null = null;
  let creditApplied = 0;
  let leftover = 0;
  let customerPays = 0;
  let exchangeSerialsToSell: string[] = [];
  const exchangeFifoHistory = fifoHistory;

  if (input.kind === 'exchange') {
    // v2.80.0 audit B3 — replacement items were stock-checked PER LINE but the
    // deduction later sums EVERY line of the same product, so two 4-unit lines
    // passed against 5 units of stock and stored quantity −3 (every later sell
    // then failed on "Insufficient stock — only -3 left"). Validate the
    // COMBINED per-product quantity first — the same grouping rule the cart
    // path already uses.
    const exchangeQtyByProduct = new Map<string, number>();
    for (const it of input.exchangeItems || []) {
      const preQty = Math.floor(Number(it?.quantity));
      if (!Number.isFinite(preQty) || preQty <= 0) {
        tx.abort();
        try { await tx.done; } catch { /* aborted as intended */ }
        throw new ReturnError('Replacement quantity must be a positive whole number');
      }
      exchangeQtyByProduct.set(it.productId, (exchangeQtyByProduct.get(it.productId) || 0) + preQty);
    }
    for (const [prePid, preTotal] of exchangeQtyByProduct) {
      const preFresh = await prodStore.get(prePid);
      if (!preFresh || preFresh.userId !== input.userId) {
        tx.abort();
        try { await tx.done; } catch { /* aborted as intended */ }
        throw new ReturnError('Replacement product not found');
      }
      if ((Number(preFresh.quantity) || 0) < preTotal) {
        tx.abort();
        try { await tx.done; } catch { /* aborted as intended */ }
        throw new ReturnError(`Insufficient stock — ${preFresh.name}: only ${preFresh.quantity} left`);
      }
    }
    const seenExchangeSerial = new Set<string>();
    for (const it of input.exchangeItems || []) {
      const qty = Math.floor(Number(it.quantity));
      if (!Number.isFinite(qty) || qty <= 0) {
        tx.abort();
        try { await tx.done; } catch { /* aborted as intended */ }
        throw new ReturnError('Replacement quantity must be a positive whole number');
      }
      const fresh = await prodStore.get(it.productId);
      if (!fresh || fresh.userId !== input.userId) {
        tx.abort();
        try { await tx.done; } catch { /* aborted as intended */ }
        throw new ReturnError('Replacement product not found');
      }
      if ((Number(fresh.quantity) || 0) < qty) {
        tx.abort();
        try { await tx.done; } catch { /* aborted as intended */ }
        throw new ReturnError(`Insufficient stock — ${fresh.name}: only ${fresh.quantity} left`);
      }
      const unitPrice = it.unitPrice === undefined
        ? Math.max(0, Number(fresh.sellingPrice) || 0)
        : Math.max(0, Number(it.unitPrice) || 0);
      // serialized replacements: pick the exact registry units (oldest first)
      let lineSerials: string[] = [];
      const inStockSerials = normalizeSerialList(fresh.serialNumbers);
      if (it.serialItemId) {
        const siRow = await siStore.get(it.serialItemId);
        if (!siRow || siRow.userId !== input.userId || siRow.productId !== it.productId || siRow.status !== 'available') {
          tx.abort();
          try { await tx.done; } catch { /* aborted as intended */ }
          throw new ReturnError('Replacement registry unit not available');
        }
        lineSerials = [String(siRow.imei1 || '')];
      } else if (inStockSerials.length > 0) {
        lineSerials = inStockSerials.slice(0, Math.min(qty, inStockSerials.length));
      }
      for (const s of lineSerials) {
        const k = s.toLowerCase();
        if (seenExchangeSerial.has(k)) {
          tx.abort();
          try { await tx.done; } catch { /* aborted as intended */ }
          throw new ReturnError(`Serial "${s}" selected more than once`);
        }
        seenExchangeSerial.add(k);
      }
      exchangeSerialsToSell = exchangeSerialsToSell.concat(lineSerials);
      newItems.push({
        productId: it.productId,
        productName: String(fresh.name || ''),
        quantity: qty,
        unitPrice: round2(unitPrice),
        total: round2(qty * unitPrice),
        ...(lineSerials.length ? { serial: lineSerials[0] } : {}),
      });
      productsTouched.set(it.productId, fresh);
    }

    const newSubtotal = round2(newItems.reduce((s, it) => s + it.total, 0));
    creditApplied = round2(Math.min(refundTotal, newSubtotal));
    leftover = round2(refundTotal - creditApplied);
    const afterDiscount = round2(newSubtotal - creditApplied);
    const breakup = gstEnabled
      ? computeGst(afterDiscount, settings.gstRate, gstMode)
      : { taxable: afterDiscount, gstAmount: 0, cgst: 0, sgst: 0, total: afterDiscount };
    const newTotal = breakup.total;
    const payMethod: PaymentMethod = input.exchangePaymentMethod ?? 'cash';

    // ---- mint the replacement bill (mirrors the cart bill shape) ----
    const existingBills = await billsOs.index('by-userId').getAll(input.userId);
    const billPrefix = String(settings.billPrefix || 'PS').trim() || 'PS';
    const newBillNumber = nextBillNumberFromRows(existingBills, billPrefix);
    const invoiceNumber = nextInvoiceNumberFromRows(existingBills, billPrefix, today);
    const orderId = nextOrderIdFromRows(existingBills);
    const createdTxnIds: string[] = [];

    const items: BillItem[] = newItems.map((it) => ({
      productId: it.productId,
      name: it.productName,
      quantity: it.quantity,
      unitPrice: it.unitPrice,
      total: it.total,
      ...(it.serial ? { serialNumbers: [it.serial] } : {}),
    }));

    // SELL rows for the replacement items (FIFO with consumption replay).
    const perProductLines = new Map<string, ExchangeNewItem[]>();
    for (const it of newItems) {
      const list = perProductLines.get(it.productId) || [];
      list.push(it);
      perProductLines.set(it.productId, list);
    }
    const productUpdates = new Map<string, OfflineDBSchema['products']['value']>();
    for (const [productId, lines] of perProductLines) {
      const fresh = productsTouched.get(productId) as OfflineDBSchema['products']['value'];
      let remainingSerials = normalizeSerialList(fresh.serialNumbers);
      for (const l of lines) {
        const fifoUnitCost = computeFifoUnitCost(fresh, exchangeFifoHistory, l.quantity);
        const txnRow: OfflineDBSchema['transactions']['value'] = {
          id: generateRecordId(),
          productId,
          type: 'SELL',
          quantity: l.quantity,
          unitPrice: l.unitPrice,
          totalAmount: l.total,
          date: today,
          userId: input.userId,
          createdAt: now,
          product: {
            id: fresh.id,
            name: String(fresh.name || ''),
            purchasePrice: fifoUnitCost,
            sellingPrice: Number(fresh.sellingPrice) || 0,
          },
          ...(l.serial ? { note: `S/N: ${l.serial} · exchange ${''}` } : {}),
          _synced: Date.now(),
          _dirty: Date.now(),
        };
        void txnsOs.put(txnRow);
        createdTxnIds.push(txnRow.id);
        exchangeFifoHistory.push(txnRow);
      }
      const totalQty = lines.reduce((s, l) => s + l.quantity, 0);
      if (lines.some((l) => l.serial)) {
        remainingSerials = remainingSerials.filter((s) => !lines.some((l) => l.serial?.toLowerCase() === s.toLowerCase()));
      }
      productUpdates.set(productId, {
        ...fresh,
        quantity: (Number(fresh.quantity) || 0) - totalQty,
        ...(remainingSerials.length ? { serialNumbers: remainingSerials, serialNumber: remainingSerials[0] ?? '' } : {}),
        updatedAt: now,
        _synced: Date.now(),
        _dirty: Date.now(),
      } as OfflineDBSchema['products']['value']);
    }

    const paidAmount = payMethod === 'due' ? 0 : newTotal;
    exchangeBill = {
      id: generateRecordId(),
      userId: input.userId,
      billNumber: newBillNumber,
      invoiceNumber,
      orderId,
      customerName: String(billRow.customerName || 'Walk-in Customer'),
      customerMobile: String(billRow.customerMobile || ''),
      items,
      subtotal: newSubtotal,
      discountValue: creditApplied,
      discountType: 'amount',
      discountAmount: creditApplied,
      gstEnabled,
      gstRate: gstEnabled ? settings.gstRate : 0,
      gstAmount: breakup.gstAmount,
      ...(gstEnabled
        ? { gstMode, taxableValue: breakup.taxable, cgstAmount: breakup.cgst, sgstAmount: breakup.sgst }
        : {}),
      total: newTotal,
      paymentMethod: payMethod,
      paidAmount: round2(paidAmount),
      dueAmount: round2(newTotal - paidAmount),
      note: `Exchange — credit ${refundTotal} applied${input.note ? ` · ${input.note}` : ''}`.slice(0, 500),
      transactionId: createdTxnIds[0] || '',
      transactionIds: [...createdTxnIds],
      billStatus: 'confirmed' as const,
      shopSnapshot: billRow.shopSnapshot,
      date: today,
      createdAt: now,
      updatedAt: now,
      _synced: Date.now(),
      _dirty: Date.now(),
    } as OfflineDBSchema['bills']['value'];
    // What the customer hands over NOW: the bill total already nets the
    // credit out (discount), so non-due settlement = the whole newTotal.
    customerPays = payMethod === 'due' ? 0 : round2(newTotal);

    // registry + product writes for the replacement sale
    for (const p of productUpdates.values()) void prodStore.put(p);
    if (exchangeSerialsToSell.length) {
      await markSerialItemsSoldInTx(siStore, input.userId, exchangeSerialsToSell, {
        billId: exchangeBill.id,
        billNumber: newBillNumber,
      });
    }
  }

  // ---- allocate the return number + persist the record ----
  const allReturns = await reStore.index('by-userId').getAll(input.userId);
  const returnNumber = nextReturnNumberFromRows(allReturns, input.kind);
  const dueCreditPlan = input.kind === 'return' && input.refundMethod === 'due'
    ? round2(Math.min(refundTotal, Math.max(0, Number(billRow.dueAmount) || 0)))
    : 0;
  const refundCash = input.kind === 'exchange'
    ? leftover
    : input.refundMethod === 'due'
      ? round2(refundTotal - dueCreditPlan)
      : refundTotal;

  const recordId = generateRecordId();
  const record = {
    id: recordId,
    userId: input.userId,
    number: returnNumber,
    kind: input.kind,
    billId: input.billId,
    billNumber: String(billRow.billNumber || ''),
    customerName: String(billRow.customerName || 'Walk-in Customer'),
    customerMobile: String(billRow.customerMobile || ''),
    lines: resolvedLines,
    refundMethod: input.refundMethod,
    refundTotal,
    refundCash,
    dueCredit: dueCreditPlan,
    ...(input.kind === 'exchange' && exchangeBill
      ? {
          exchangeCredit: creditApplied,
          exchange: {
            newItems,
            newBillId: exchangeBill.id,
            newBillNumber: exchangeBill.billNumber,
            newTotal: round2(Number(exchangeBill.total) || 0),
            creditApplied,
            customerPays,
            refunded: leftover,
          },
        }
      : {}),
    ...(cleanPhase6Text(input.note, 300) ? { note: cleanPhase6Text(input.note, 300) } : {}),
    ...(cleanPhase6Text(input.createdBy, 100) ? { createdBy: cleanPhase6Text(input.createdBy, 100) } : {}),
    createdAt: now,
    updatedAt: now,
    _synced: Date.now(),
    _dirty: Date.now(),
  } as OfflineDBSchema['returnExchanges']['value'];
  void reStore.put(record);

  // ---- ledger rows: per-line credit + restock ----
  const lineCount = resolvedLines.length;
  for (let idx = 0; idx < resolvedLines.length; idx++) {
    const l = resolvedLines[idx];
    // v2.80.0 audit B8 — blend this line's qty across the bill's sale rows for
    // the product (earlier returns consume the earliest lots first), instead
    // of costing everything at the first line's snapshot.
    const fifoCost = allocatedReturnCost(
      saleRowsByProduct.get(l.productId),
      l.quantity,
      alreadyReturned.get(l.productId) || 0,
      Math.max(0, Number(productsTouched.get(l.productId)?.purchasePrice) || 0)
    );
    const isLast = idx === lineCount - 1;
    // cash actually out for THIS line: cash/upi/card refunds pay every line;
    // due/exchange leftovers ride on the LAST line (one payout event).
    let lineCashOut = 0;
    if (input.kind === 'return' && (input.refundMethod === 'cash' || input.refundMethod === 'upi' || input.refundMethod === 'card')) {
      lineCashOut = l.refundTotal;
    } else if ((input.kind === 'return' && input.refundMethod === 'due' && refundCash > 0) || (input.kind === 'exchange' && leftover > 0)) {
      lineCashOut = isLast ? refundCash : 0;
    }

    const creditRow: OfflineDBSchema['transactions']['value'] = {
      id: generateRecordId(),
      productId: l.productId,
      type: 'SELL',
      quantity: -l.quantity,
      unitPrice: l.refundPerUnit,
      totalAmount: -l.refundTotal,
      date: today,
      userId: input.userId,
      createdAt: now,
      product: {
        id: l.productId,
        name: l.productName,
        purchasePrice: round2(fifoCost),
        sellingPrice: Number(productsTouched.get(l.productId)?.sellingPrice) || 0,
      },
      reason: 'customer-return',
      referenceNo: returnNumber,
      note: `Return credit ${returnNumber} · bill ${String(billRow.billNumber || '')}${l.serial ? ` · IMEI ${l.serial}` : ''} · ${l.condition}${l.reason ? ` · ${l.reason}` : ''}`.slice(0, 500),
      returnId: recordId,
      returnOfBillId: input.billId,
      ...(lineCashOut > 0 ? { returnCashOut: lineCashOut } : {}),
      ...(cleanPhase6Text(input.createdBy, 100) ? { createdBy: cleanPhase6Text(input.createdBy, 100) } : {}),
      _synced: Date.now(),
      _dirty: Date.now(),
    };
    void txnsOs.put(creditRow);

    if (l.condition === 'good') {
      // re-read INSIDE the tx — the exchange branch above may already have
      // moved this same product's stock (return-line product == replacement).
      const fresh = (await prodStore.get(l.productId)) as OfflineDBSchema['products']['value'] | undefined;
      const base = fresh && fresh.userId === input.userId ? fresh : (productsTouched.get(l.productId) as OfflineDBSchema['products']['value']);
      const prevGood = Number(base.quantity) || 0;
      const stockInRow: OfflineDBSchema['transactions']['value'] = {
        id: generateRecordId(),
        productId: l.productId,
        type: 'STOCK_IN',
        quantity: l.quantity,
        unitPrice: round2(fifoCost),
        totalAmount: round2(fifoCost * l.quantity),
        date: today,
        userId: input.userId,
        createdAt: now,
        product: {
          id: l.productId,
          name: l.productName,
          purchasePrice: round2(fifoCost),
          sellingPrice: Number(base.sellingPrice) || 0,
        },
        reason: 'customer-return',
        referenceNo: returnNumber,
        note: `Return restock ${returnNumber}${l.serial ? ` · IMEI ${l.serial}` : ''}`.slice(0, 500),
        previousStock: prevGood,
        newStock: prevGood + l.quantity,
        returnId: recordId,
        returnOfBillId: input.billId,
        ...(cleanPhase6Text(input.createdBy, 100) ? { createdBy: cleanPhase6Text(input.createdBy, 100) } : {}),
        _synced: Date.now(),
        _dirty: Date.now(),
      };
      void txnsOs.put(stockInRow);
      // only THIS line's serial re-enters the stock list (per-line restock)
      const nextGood = prevGood + l.quantity;
      const lineRestockSerials = l.serial ? [l.serial] : [];
      const currentSerials = normalizeSerialList(base.serialNumbers);
      const mergedSerials = [...currentSerials];
      for (const s of lineRestockSerials) {
        if (!mergedSerials.some((x) => x.toLowerCase() === s.toLowerCase())) mergedSerials.push(s);
      }
      void prodStore.put({
        ...base,
        quantity: nextGood,
        ...(lineRestockSerials.length ? { serialNumbers: mergedSerials, serialNumber: mergedSerials[0] ?? '' } : {}),
        updatedAt: now,
        _synced: Date.now(),
        _dirty: Date.now(),
      } as OfflineDBSchema['products']['value']);
      productsTouched.set(l.productId, {
        ...base,
        quantity: nextGood,
        ...(lineRestockSerials.length ? { serialNumbers: mergedSerials, serialNumber: mergedSerials[0] ?? '' } : {}),
      } as OfflineDBSchema['products']['value']);
    } else {
      // damaged / defective → the tracked damaged state (never sellable).
      // re-read INSIDE the tx (same stale-overwrite guard as the good branch).
      const freshD = (await prodStore.get(l.productId)) as OfflineDBSchema['products']['value'] | undefined;
      const base = freshD && freshD.userId === input.userId ? freshD : (productsTouched.get(l.productId) as OfflineDBSchema['products']['value']);
      const prevDamaged = Math.max(0, Math.floor(Number(base.damagedQty) || 0));
      const newDamaged = prevDamaged + l.quantity;
      const movementRow = {
        id: generateRecordId(),
        userId: input.userId,
        productId: l.productId,
        productName: l.productName,
        kind: 'return_damaged' as const,
        quantity: l.quantity,
        previousDamaged: prevDamaged,
        newDamaged,
        ...(l.serial ? { serials: [l.serial] } : {}),
        reason: l.condition,
        note: `${returnNumber} · bill ${String(billRow.billNumber || '')}${l.reason ? ` · ${l.reason}` : ''}`.slice(0, 500),
        ...(cleanPhase6Text(input.createdBy, 100) ? { createdBy: cleanPhase6Text(input.createdBy, 100) } : {}),
        createdAt: now,
        updatedAt: now,
        _synced: Date.now(),
        _dirty: Date.now(),
      } as OfflineDBSchema['damagedMovements']['value'];
      void dmStore.put(movementRow);
      void prodStore.put({
        ...base,
        damagedQty: newDamaged,
        updatedAt: now,
        _synced: Date.now(),
        _dirty: Date.now(),
      } as OfflineDBSchema['products']['value']);
      productsTouched.set(l.productId, {
        ...base,
        damagedQty: newDamaged,
      } as OfflineDBSchema['products']['value']);
    }
  }

  // registry lifecycle: returned units flip to 'returned' (good-condition
  // units ALSO re-entered the stock list above — re-sellable, and a later
  // re-sale flips the row back to 'sold' through the normal sell hooks).
  for (const s of serialsToMarkReturned) {
    await markSerialItemsReturnedInTx(siStore, input.userId, s.serial, {
      returnId: recordId,
      returnNumber,
      condition: s.condition,
    });
  }

  // ---- money settlement on the ORIGINAL bill ----
  let updatedBill: OfflineDBSchema['bills']['value'] = billRow;
  if (input.kind === 'return' && input.refundMethod === 'due' && dueCreditPlan > 0) {
    // The credit settles the outstanding due. paidAmount carries it so the
    // bill invariant (total = paid + due) stays intact for every future
    // markBillPaidOffline recompute; the record is stamped nonCash so the
    // cash book never counts credit as collected money.
    const prevPaid = round2(Math.max(0, Number(billRow.paidAmount) || 0));
    const newPaid = round2(Math.min(Number(billRow.total) || 0, prevPaid + dueCreditPlan));
    const paymentRecord: DuePaymentRecord = {
      id: generateRecordId(),
      amount: dueCreditPlan,
      at: now,
      method: 'cash',
      note: `Return credit ${returnNumber}`,
      nonCash: true,
    };
    updatedBill = {
      ...billRow,
      paidAmount: newPaid,
      dueAmount: round2((Number(billRow.total) || 0) - newPaid),
      duePayments: [...(Array.isArray(billRow.duePayments) ? billRow.duePayments : []), paymentRecord],
      updatedAt: now,
      _synced: Date.now(),
      _dirty: Date.now(),
    } as OfflineDBSchema['bills']['value'];
  }
  updatedBill = {
    ...updatedBill,
    returns: [...(Array.isArray(updatedBill.returns) ? updatedBill.returns : []), recordId],
    updatedAt: now,
    _synced: Date.now(),
    _dirty: Date.now(),
  } as OfflineDBSchema['bills']['value'];
  void billsOs.put(updatedBill);

  // the exchange bill (minted above, after the number allocation) persists here
  if (exchangeBill) void billsOs.put(exchangeBill);

  await tx.done;

  notifyLocalDataChanged(input.userId);
  void appendAuditLog({
    userId: input.userId,
    ...(cleanPhase6Text(input.createdBy, 100) ? { actor: cleanPhase6Text(input.createdBy, 100) } : {}),
    action: input.kind === 'exchange' ? 'return.exchange' : 'return.create',
    entityType: 'returnExchange',
    entityId: recordId,
    summary: input.kind === 'exchange'
      ? `${returnNumber}: bill ${String(billRow.billNumber || '')} → exchange ${String(exchangeBill?.billNumber || '')} · credit ₹${refundTotal} · diff ₹${customerPays}${leftover > 0 ? ` · refund ₹${leftover}` : ''}`
      : `${returnNumber}: bill ${String(billRow.billNumber || '')} · ₹${refundTotal} ${input.refundMethod}${dueCreditPlan > 0 ? ` (due credit ₹${dueCreditPlan})` : ''}`,
  });

  return {
    record: stripSync<ReturnExchange>(record),
    ...(exchangeBill ? { newBill: exchangeBill as unknown as Bill } : {}),
  };
}

export async function listReturnExchangesOffline(
  userId: string,
  options?: { kind?: ReturnExchangeKind | 'all'; billId?: string; from?: string; to?: string; limit?: number }
): Promise<ReturnExchange[]> {
  const rows = options?.billId
    ? await offlineReturnExchanges.getByBill(userId, options.billId)
    : await offlineReturnExchanges.getAll(userId);
  let out = rows.map((r) => stripSync<ReturnExchange>(r));
  if (options?.kind && options.kind !== 'all') out = out.filter((r) => r.kind === options.kind);
  if (options?.from) out = out.filter((r) => dayOfIsoLocal(r.createdAt || '') >= options.from!);
  if (options?.to) out = out.filter((r) => dayOfIsoLocal(r.createdAt || '') <= options.to!);
  out.sort((a, b) =>
    String(b.createdAt || '').localeCompare(String(a.createdAt || '')) ||
    (a.id < b.id ? 1 : -1)
  );
  return options?.limit && options.limit > 0 ? out.slice(0, options.limit) : out;
}

export async function getReturnsSummaryOffline(userId: string): Promise<ReturnsSummaryData> {
  const [rows, today] = await Promise.all([
    offlineReturnExchanges.getAll(userId),
    Promise.resolve(localDateStr()),
  ]);
  const conditionCounts = { good: 0, damaged: 0, defective: 0 };
  let refundTotal = 0, refundCashTotal = 0, todayCount = 0, todayRefund = 0;
  let returnCount = 0, exchangeCount = 0;
  for (const r of rows) {
    if (r.kind === 'exchange') exchangeCount += 1;
    else returnCount += 1;
    refundTotal = round2(refundTotal + (Number(r.refundTotal) || 0));
    refundCashTotal = round2(refundCashTotal + (Number(r.refundCash) || 0));
    for (const l of (Array.isArray(r.lines) ? r.lines : []) as ReturnLine[]) {
      if (l.condition && l.condition in conditionCounts) conditionCounts[l.condition] += 1;
    }
    if (dayOfIsoLocal(r.createdAt || '') === today) {
      todayCount += 1;
      todayRefund = round2(todayRefund + (Number(r.refundTotal) || 0));
    }
  }
  const recent = rows
    .map((r) => stripSync<ReturnExchange>(r))
    .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))
    .slice(0, 10);
  return { returnCount, exchangeCount, refundTotal, refundCashTotal, todayCount, todayRefund, conditionCounts, recent };
}

/**
 * v2.78.0 (owner request) — delete ONE return/exchange ENTRY from the admin
 * Returns & Exchange history list. RECORD-ONLY by design: the credit-note
 * record is removed and tombstoned through the normal pendingDeletes
 * pipeline, so the removal syncs to every device + the cloud mirror, and the
 * list, stat cards and returns analytics simply stop counting it. The
 * money/stock effects that were applied when the return was booked are
 * financial history and stay EXACTLY as they are — the ledger credit/restock
 * rows (they reference the record by returnId), product stock, serial-registry
 * states, bill dues and cash payouts are never rewritten here. Because the
 * per-bill already-returned guard is built from these records, deleting an
 * entry re-opens that bill's return capacity (the deliberate escape hatch for
 * booking a corrected return); serialized units stay protected by the
 * registry status check inside createReturnOffline.
 */
export async function deleteReturnExchangeOffline(input: {
  userId: string;
  returnId: string;
  actor?: string;
}): Promise<{ success: boolean }> {
  const db = await getOfflineDB();
  // Single readwrite tx, re-read inside the tx (deleteCategoryOffline
  // v2.55.0 pattern): a concurrent createReturnOffline against the same bill
  // resolves this record inside its own tx, so a delete can never interleave
  // with a booking that is mid-flight on the same rows.
  const tx = db.transaction(['returnExchanges'], 'readwrite');
  const row = await tx.objectStore('returnExchanges').get(input.returnId);
  if (!row || row.userId !== input.userId) {
    tx.abort();
    try { await tx.done; } catch { /* aborted as intended */ }
    throw new Error('Return entry not found');
  }
  void tx.objectStore('returnExchanges').delete(input.returnId);
  await tx.done;

  await recordPendingDelete('returnExchanges', input.returnId, input.userId);
  void appendAuditLog({
    userId: input.userId,
    actor: String(input.actor ?? 'admin').trim().slice(0, 100) || 'admin',
    action: 'return.delete',
    entityType: 'returnExchange',
    entityId: input.returnId,
    summary: `${row.number} (${row.kind}) entry deleted from the returns list — record-only, money/stock untouched`,
  });
  notifyLocalDataChanged(input.userId);
  return { success: true };
}
