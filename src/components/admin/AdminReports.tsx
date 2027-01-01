'use client';

/**
 * Admin Reports — report hub with 13 report types:
 *  1. Sales & Profit (chart + top products, as before)
 *  2. Inventory Movement Report (daily/weekly/monthly buckets, v2.62.0)
 *  3. Purchase Analytics (v2.69.0 PRD Phase 7 — supplier/product/date-wise
 *     over the period + all-time PO-wise & receiving-session-wise tables)
 *  4. Sales by Staff (v2.69.0 PRD Phase 7 — sales attribution via createdBy)
 *  5. Returns Analytics (v2.69.0 PRD Phase 7 — credit/refund/condition/
 *     reason breakdown over the periodExchanges credit notes)
 *  6. Damaged/Quarantine Report (v2.69.0 PRD Phase 7 — tracked damaged state,
 *     movement-kind breakdown, recent ledger rows)
 *  7. Category Report (stock overview per category)
 *  8. Category-wise Quantity (stock vs purchased vs sold per category)
 *  9. Category-wise Profit (revenue / cost / profit per category)
 * 10. Low Stock Summary (out-of-stock + below threshold products)
 *     v2.33.0: category-wise low stock breakdown — expandable per-category
 *     summary (out / low / restock-needed) + CSV download for summary & details
 * 11. Recent Purchases (latest stock-in transactions)
 * 12. Expense Report (list + by-category, period filtered)
 * 13. Staff Payment Report (list + per-staff totals, period filtered)
 * Every table is printable / PDF-able through the generic report printer.
 */

import { Fragment, useEffect, useMemo, useState } from 'react';
import {
  TrendingUp,
  PiggyBank,
  Wallet,
  Award,
  Printer,
  FileDown,
  Loader2,
  Layers,
  Hash,
  AlertTriangle,
  ShoppingCart,
  ReceiptText,
  UserCog,
  BarChart3,
  ChevronDown,
  ChevronRight,
  Download,
  Boxes,
  ArrowDownToLine,
  ArrowUpFromLine,
  PackageSearch,
  UserCheck,
  Undo2,
  PackageOpen,
  ArrowLeftRight,
} from 'lucide-react';
import {
  ComposedChart,
  Bar,
  Line,
  XAxis,
  YAxis,
  Tooltip as RTooltip,
  ResponsiveContainer,
  Legend,
} from 'recharts';
import {
  getTransactionsOffline,
  getExpensesOffline,
  getProductsOffline,
  getCategoriesOffline,
  getStaffPaymentsOffline,
  localDateStr,
  dayOfIsoLocal,
  isRevenueSale,
  getLiveReturnIds,
  isDeletedReturnCredit,
  buildInventoryReport,
  buildPurchaseAnalytics,
  buildStaffSalesReport,
  buildReturnAnalytics,
  listPurchasesOffline,
  listGoodsReceiptsOffline,
  listReturnExchangesOffline,
  getDamagedStockOffline,
} from '@/lib/offline-service';
import type { DamagedStockData } from '@/lib/offline-service';
import { DEFAULT_USER_ID } from '@/lib/local-auth';
import { useAdminStore } from '@/store/adminStore';
import { ta } from '@/lib/admin-i18n';
import { useAdminDataTick } from './useAdminData';
import { printGenericReport, escHtml } from './print';
import type { GenericReportOpts } from './print';
import { downloadCsvFile } from './csv';
import { loadCached } from './adminCache';
import {
  AdminCard,
  Badge,
  Btn,
  EmptyState,
  Field,
  PageHeader,
  StatCard,
  Td,
  Th,
  TextInput,
  adminToast,
  fmtMoney,
  fmtDate,
  ADMIN_COLORS,
} from './admin-ui';
import type { Transaction, Product, Category, Expense, StaffPayment, PurchaseOrder, GoodsReceipt, ReturnExchange, PurchaseOrderStatus, ReturnRefundMethod, DamagedMovementKind } from '@/lib/types';

type Period = 'today' | 'week' | 'month' | 'custom';

type ReportTab =
  | 'sales'
  | 'inventory'
  | 'purchasewise'
  | 'staffsales'
  | 'returns'
  | 'damagedrep'
  | 'category'
  | 'catqty'
  | 'catprofit'
  | 'lowstock'
  | 'purchases'
  | 'expense'
  | 'staff';

type InvGran = 'daily' | 'weekly' | 'monthly';

const TABS: { key: ReportTab; icon: React.ComponentType<{ size?: number | string }>; labelKey: string }[] = [
  { key: 'sales', icon: TrendingUp, labelKey: 'rep.tab.sales' },
  { key: 'inventory', icon: Boxes, labelKey: 'rep.tab.inventory' },
  // Master PRD Phase 7 (v2.69.0) — business analytics tabs
  { key: 'purchasewise', icon: PackageSearch, labelKey: 'rep.tab.purchasewise' },
  { key: 'staffsales', icon: UserCheck, labelKey: 'rep.tab.staffsales' },
  { key: 'returns', icon: Undo2, labelKey: 'rep.tab.returns' },
  { key: 'damagedrep', icon: PackageOpen, labelKey: 'rep.tab.damagedrep' },
  { key: 'category', icon: Layers, labelKey: 'rep.tab.category' },
  { key: 'catqty', icon: Hash, labelKey: 'rep.tab.catqty' },
  { key: 'catprofit', icon: PiggyBank, labelKey: 'rep.tab.catprofit' },
  { key: 'lowstock', icon: AlertTriangle, labelKey: 'rep.tab.lowstock' },
  { key: 'purchases', icon: ShoppingCart, labelKey: 'rep.tab.purchases' },
  { key: 'expense', icon: ReceiptText, labelKey: 'rep.tab.expense' },
  { key: 'staff', icon: UserCog, labelKey: 'rep.tab.staff' },
];

/** Tabs that ignore the period selector (they show current/recent state).
 *  'inventory' renders its OWN period+grouping selector (PRD Phase 9).
 *  'damagedrep' is a current-state report (v2.69.0) — as-on-today stamp.
 *  NOTE: inside 'purchasewise' the PO/GRN breakdown tables are all-time
 *  (labelled as such); the supplier/product/date analytics stay period-aware. */
const PERIODLESS: ReportTab[] = ['inventory', 'lowstock', 'purchases', 'catqty', 'damagedrep'];

/** PO status → Badge tone (mirrors AdminPurchases). */
function poStatusTone(s: PurchaseOrderStatus): 'slate' | 'orange' | 'amber' | 'green' | 'red' {
  switch (s) {
    case 'draft': return 'slate';
    case 'ordered': return 'orange';
    case 'partially_received': return 'amber';
    case 'received': return 'green';
    case 'cancelled': return 'red';
  }
}

function poStatusLabel(s: PurchaseOrderStatus, t: (k: string) => string): string {
  if (s === 'draft') return t('po.draft');
  if (s === 'ordered') return t('po.ordered');
  if (s === 'partially_received') return t('po.partial');
  if (s === 'received') return t('po.received');
  return t('po.cancelled');
}

function refundMethodLabel(m: ReturnRefundMethod, t: (k: string) => string): string {
  if (m === 'cash') return t('rep.mCash');
  if (m === 'upi') return t('rep.mUpi');
  if (m === 'card') return t('rep.mCard');
  if (m === 'due') return t('rep.mDue');
  return t('rep.mExchange');
}

function dmgKindLabel(k: DamagedMovementKind, t: (k: string) => string): string {
  if (k === 'to_damaged') return t('dmg.kindToDamaged');
  if (k === 'restore') return t('dmg.kindRestore');
  if (k === 'writeoff') return t('dmg.kindWriteOff');
  if (k === 'receiving_damaged') return t('dmg.kindReceiving');
  return t('dmg.kindReturnDamaged');
}

function rangeFor(period: Period, customFrom: string, customTo: string): { from: string; to: string } {
  const today = localDateStr();
  if (period === 'today') return { from: today, to: today };
  if (period === 'week') {
    const d = new Date();
    d.setDate(d.getDate() - 6);
    return { from: localDateStr(d), to: today };
  }
  if (period === 'month') {
    const d = new Date();
    d.setDate(d.getDate() - 29);
    return { from: localDateStr(d), to: today };
  }
  // v2.47.0 audit fix: an empty From used to become `''` → falsy → the
  // service treated it as "no filter" and the report silently rendered
  // ALL-TIME data while the header showed "→ {to}". Empty now means today.
  const from = customFrom || today;
  const to = customTo || today;
  return from <= to ? { from, to } : { from: to, to: from };
}

function dayLabel(dateStr: string): string {
  const d = new Date(dateStr + 'T00:00:00');
  return `${d.getDate()}/${d.getMonth() + 1}`;
}

export default function AdminReports() {
  const lang = useAdminStore((s) => s.language);
  const dark = useAdminStore((s) => s.theme === 'dark');
  const t = (k: string) => ta(k, lang);
  const tick = useAdminDataTick();

  const [tab, setTab] = useState<ReportTab>('sales');
  const [period, setPeriod] = useState<Period>('week');
  const [customFrom, setCustomFrom] = useState(localDateStr(new Date(Date.now() - 29 * 86400000)));
  const [customTo, setCustomTo] = useState(localDateStr());
  // v2.62.0 PRD Phase 9 — inventory report selector (own period + grouping,
  // separate from the shared tab selector so the two never fight).
  const [invPeriod, setInvPeriod] = useState<Period>('week');
  const [invGran, setInvGran] = useState<InvGran>('daily');
  const [invFrom, setInvFrom] = useState(localDateStr(new Date(Date.now() - 6 * 86400000)));
  const [invTo, setInvTo] = useState(localDateStr());
  const [txns, setTxns] = useState<Transaction[]>([]);
  const [allTxns, setAllTxns] = useState<Transaction[]>([]);
  // v2.79.0 — ids of returnExchanges records that still exist (deleted-return
  // profit guard: an erased entry's amount leaves every profit surface).
  const [liveReturnIds, setLiveReturnIds] = useState<Set<string>>(new Set());
  const [products, setProducts] = useState<Product[]>([]);
  // ⚡ v2.80.0 perf — O(1) cost lookup for the salesStats + category loops
  // (was a products.find() scan per transaction on every render/tick).
  const prodCost = useMemo(() => {
    const m = new Map<string, number>();
    for (const p of products) m.set(p.id, Number(p.purchasePrice) || 0);
    return m;
  }, [products]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [staffPayments, setStaffPayments] = useState<StaffPayment[]>([]);
  const [expenseTotal, setExpenseTotal] = useState(0);
  const [lowCatOpen, setLowCatOpen] = useState<string | null>(null); // expanded category row (low-stock summary)
  const [pdfBusy, setPdfBusy] = useState(false); // PDF download in progress
  const [catPdfBusy, setCatPdfBusy] = useState<string | null>(null); // per-category PDF download in progress

  const range = rangeFor(period, customFrom, customTo);
  // v2.62.0 PRD Phase 9 — inventory range + movement report (pure builder
  // over the ALREADY-LOADED allTxns: no extra IndexedDB pass).
  const invRange = rangeFor(invPeriod, invFrom, invTo);
  const invReport = useMemo(
    () =>
      buildInventoryReport(
        allTxns.filter((x) => {
          const d = String(x.date || '').slice(0, 10);
          return d >= invRange.from && d <= invRange.to;
        }),
        products,
        { granularity: invGran, from: invRange.from, to: invRange.to },
        // v2.79.0 — deleted-return profit guard.
        liveReturnIds,
      ),
    [allTxns, products, invGran, invRange.from, invRange.to, liveReturnIds],
  );

  useEffect(() => {
    let alive = true;
    (async () => {
      // v2.80.0 perf — the range-independent sources ride the shared admin
      // cache; the ranged txns slice now derives from the SAME all-txns load
      // instead of scanning the whole store a second time per tick.
      const [ats, prods, cats, ex, sp, lrIds] = await Promise.all([
        loadCached('admin:txns', () => getTransactionsOffline(DEFAULT_USER_ID)),
        loadCached('admin:products', () => getProductsOffline(DEFAULT_USER_ID)),
        loadCached('admin:categories', () => getCategoriesOffline(DEFAULT_USER_ID)),
        getExpensesOffline(DEFAULT_USER_ID, { from: range.from, to: range.to }),
        getStaffPaymentsOffline(DEFAULT_USER_ID, { from: range.from, to: range.to }),
        // v2.79.0 — deleted-return profit guard: live return record ids.
        loadCached('admin:liveReturnIds', () => getLiveReturnIds(DEFAULT_USER_ID)),
      ]);
      if (!alive) return;
      // v2.80.0 perf — pure date filter over the already-normalized, sorted
      // rows (same shape the ranged service call returned).
      const ranged = ats.filter((x) => {
        const d = String(x.date || '').slice(0, 10);
        return d >= range.from && d <= range.to;
      });
      setTxns(ranged);
      setAllTxns(ats);
      setLiveReturnIds(lrIds);
      setProducts(prods);
      setCategories(cats);
      setExpenses(ex.expenses);
      setExpenseTotal(ex.summary.totalExpense);
      setStaffPayments(sp.staffPayments);
    })()
      // v2.54.0 audit — a transient IndexedDB failure must not surface as an
      // unhandled rejection; the 20s tick / focus bump retries for real.
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [tick, range.from, range.to]);

  // ── Master PRD Phase 7 (v2.69.0) — analytics feeds, loaded ONLY when their
  // tab is active (no extra IndexedDB pass for the other nine tabs) ──
  const [poRows, setPoRows] = useState<PurchaseOrder[]>([]);
  const [grnRows, setGrnRows] = useState<GoodsReceipt[]>([]);
  const [reRecords, setReRecords] = useState<ReturnExchange[]>([]);
  const [dmgRep, setDmgRep] = useState<DamagedStockData | null>(null);

  useEffect(() => {
    if (tab !== 'purchasewise' && tab !== 'returns' && tab !== 'damagedrep') return;
    let alive = true;
    (async () => {
      const jobs: Promise<void>[] = [];
      if (tab === 'purchasewise') {
        jobs.push(
          listPurchasesOffline(DEFAULT_USER_ID).then((v) => {
            if (alive) setPoRows(v);
          }),
          listGoodsReceiptsOffline(DEFAULT_USER_ID).then((v) => {
            if (alive) setGrnRows(v);
          }),
        );
      }
      if (tab === 'returns') {
        jobs.push(
          listReturnExchangesOffline(DEFAULT_USER_ID, { kind: 'all' }).then((v) => {
            if (alive) setReRecords(v);
          }),
        );
      }
      if (tab === 'damagedrep') {
        jobs.push(
          getDamagedStockOffline(DEFAULT_USER_ID).then((v) => {
            if (alive) setDmgRep(v);
          }),
        );
      }
      await Promise.all(jobs);
    })()
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [tick, tab]);

  const catName = useMemo(() => {
    const m = new Map<string, string>();
    for (const c of categories) m.set(c.id, c.name);
    return m;
  }, [categories]);
  const prodCat = useMemo(() => {
    const m = new Map<string, string>();
    for (const p of products) m.set(p.id, catName.get(p.categoryId) || '');
    return m;
  }, [products, catName]);

  // ── shared sales math (per-transaction profit via FIFO cost snapshot) ──
  const salesStats = useMemo(() => {
    // v2.79.0: orphaned return credits (owner deleted the entry) stop counting.
    const sales = txns.filter((x) => isRevenueSale(x) && !isDeletedReturnCredit(x, liveReturnIds));
    let totalSales = 0;
    let totalProfit = 0;
    const dayMap = new Map<string, { day: string; sales: number; profit: number }>();
    const prodMap = new Map<string, { name: string; qty: number; revenue: number }>();

    for (const x of sales) {
      // v2.36.0 audit: for a deleted product the row's snapshot is gone —
      // fall back to the current product's purchasePrice (same as mobile
      // ProfitScreen) instead of 0, which overstated profit.
      const cost = (x.quantity || 0) * (x.product?.purchasePrice ?? prodCost.get(x.productId) ?? 0);
      const profit = (x.totalAmount || 0) - cost;
      totalSales += x.totalAmount || 0;
      totalProfit += profit;

      const d = dayMap.get(x.date) || { day: dayLabel(x.date), sales: 0, profit: 0 };
      d.sales += x.totalAmount || 0;
      d.profit += profit;
      dayMap.set(x.date, d);

      const key = x.productId;
      const p = prodMap.get(key) || { name: x.product?.name || '—', qty: 0, revenue: 0 };
      p.qty += x.quantity || 0;
      p.revenue += x.totalAmount || 0;
      prodMap.set(key, p);
    }

    const byDay = [...dayMap.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([, v]) => v);
    const topProducts = [...prodMap.values()].sort((a, b) => b.revenue - a.revenue).slice(0, 8);
    const maxRevenue = Math.max(1, ...topProducts.map((p) => p.revenue));
    return { totalSales, totalProfit, byDay, topProducts, maxRevenue };
    // v2.48.0 audit fix: `products` was missing from the deps — the cost
    // fallback reads it, so a products refresh without a txns refresh kept
    // stale prices in the FIFO fallback.
  }, [txns, products, liveReturnIds]);

  // ── Master PRD Phase 7 (v2.69.0) — pure analytics over already-loaded rows
  // (same no-extra-IDB-pass pattern as the v2.62.0 inventory report) ──

  /** Period's STOCK_IN rows — the canonical purchase feed. */
  const purchaseTxns = useMemo(
    () =>
      allTxns.filter((x) => {
        if (x.type !== 'STOCK_IN') return false;
        const d = String(x.date || '').slice(0, 10);
        return d >= range.from && d <= range.to;
      }),
    [allTxns, range.from, range.to],
  );
  const purchaseAnalytics = useMemo(() => buildPurchaseAnalytics(purchaseTxns), [purchaseTxns]);

  /** Sales attribution (createdBy) over the period's revenue sales. */
  const staffSales = useMemo(() => buildStaffSalesReport(txns, products, liveReturnIds), [txns, products, liveReturnIds]);

  /** Period's return/exchange records (createdAt-based filter, newest first). */
  const periodReturns = useMemo(
    () =>
      reRecords.filter((r) => {
        // v2.77.0 audit — createdAt is a full UTC ISO string; the old UTC slice
        // pushed 00:00–05:30 IST returns into the previous local day.
        const d = dayOfIsoLocal(r.createdAt || '');
        return d >= range.from && d <= range.to;
      }),
    [reRecords, range.from, range.to],
  );
  const returnAnalytics = useMemo(() => buildReturnAnalytics(periodReturns), [periodReturns]);

  // ── category aggregation (stock + period sold/purchased + profit) ──
  const catAgg = useMemo(() => {
    interface CatRow {
      name: string;
      products: number;
      stockQty: number;
      buyValue: number;
      saleValue: number;
      inQty: number;
      soldQty: number;
      revenue: number;
      cost: number;
      profit: number;
    }
    const rows = new Map<string, CatRow>();
    const ensure = (name: string): CatRow => {
      let row = rows.get(name);
      if (!row) {
        row = {
          name,
          products: 0,
          stockQty: 0,
          buyValue: 0,
          saleValue: 0,
          inQty: 0,
          soldQty: 0,
          revenue: 0,
          cost: 0,
          profit: 0,
        };
        rows.set(name, row);
      }
      return row;
    };

    const unknown = ensure(t('rep.unknownCat'));
    for (const p of products) {
      const name = prodCat.get(p.id) || '';
      const row = name ? ensure(name) : unknown;
      row.products += 1;
      row.stockQty += p.quantity || 0;
      row.buyValue += (p.quantity || 0) * (p.purchasePrice || 0);
      row.saleValue += (p.quantity || 0) * (p.sellingPrice || 0);
    }

    for (const x of allTxns) {
      if (x.type === 'STOCK_IN') {
        const name = prodCat.get(x.productId) || '';
        const row = name ? ensure(name) : unknown;
        row.inQty += x.quantity || 0;
      }
    }
    for (const x of txns) {
      // v2.79.0: orphaned return credits stop feeding revenue/cost/profit.
      if (!isRevenueSale(x) || isDeletedReturnCredit(x, liveReturnIds)) continue;
      const name = prodCat.get(x.productId) || '';
      const row = name ? ensure(name) : unknown;
      const revenue = x.totalAmount || 0;
      const cost = (x.quantity || 0) * (x.product?.purchasePrice ?? prodCost.get(x.productId) ?? 0);
      row.soldQty += x.quantity || 0;
      row.revenue += revenue;
      row.cost += cost;
      row.profit += revenue - cost;
    }

    const list = [...rows.values()].filter((r) => r.products > 0 || r.soldQty > 0 || r.inQty > 0);
    list.sort((a, b) => b.revenue - a.revenue || b.stockQty - a.stockQty || a.name.localeCompare(b.name));
    return list;
  }, [products, prodCat, allTxns, txns, t, liveReturnIds]);

  // v2.48.0 audit fix — ALL-TIME category quantities for the catqty tab.
  // catAgg's soldQty/revenue/cost/profit come from `txns` (the period-filtered
  // set) which is CORRECT for the period-aware catprofit tab — but catqty is
  // PERIODLESS (its selector is hidden), so its "Sold" column silently
  // reflected whatever period was last selected. stockQty/inQty here read the
  // same all-time bases as catAgg; soldQty now reads allTxns.
  const catQtyRows = useMemo(() => {
    const sold = new Map<string, number>();
    for (const x of allTxns) {
      if (!isRevenueSale(x)) continue;
      const name = prodCat.get(x.productId) || t('rep.unknownCat');
      sold.set(name, (sold.get(name) || 0) + (x.quantity || 0));
    }
    const agg = new Map<string, { name: string; stockQty: number; inQty: number; soldQty: number }>();
    for (const p of products) {
      const name = prodCat.get(p.id) || t('rep.unknownCat');
      const row = agg.get(name) || { name, stockQty: 0, inQty: 0, soldQty: 0 };
      row.stockQty += p.quantity || 0;
      agg.set(name, row);
    }
    for (const x of allTxns) {
      if (x.type !== 'STOCK_IN') continue;
      const name = prodCat.get(x.productId) || t('rep.unknownCat');
      const row = agg.get(name) || { name, stockQty: 0, inQty: 0, soldQty: 0 };
      row.inQty += x.quantity || 0;
      agg.set(name, row);
    }
    for (const [name, qty] of sold) {
      const row = agg.get(name) || { name, stockQty: 0, inQty: 0, soldQty: 0 };
      row.soldQty += qty;
      agg.set(name, row);
    }
    const list = [...agg.values()].filter((r) => r.stockQty > 0 || r.soldQty > 0 || r.inQty > 0);
    list.sort((a, b) => b.soldQty - a.soldQty || b.stockQty - a.stockQty || a.name.localeCompare(b.name));
    return list;
  }, [products, prodCat, allTxns, t]);

  // ── category-wise LOW STOCK aggregation (v2.33.0) ───────────────
  /** All low/out-of-stock products, most critical first. */
  const lowProducts = useMemo(
    () =>
      products
        .filter((p) => (p.quantity || 0) <= (p.lowStockThreshold ?? 0))
        .slice()
        .sort((a, b) => (a.quantity || 0) - (b.quantity || 0) || a.name.localeCompare(b.name)),
    [products],
  );
  /** Low products grouped by category name (uncategorised → rep.unknownCat). */
  const lowByCat = useMemo(() => {
    const m = new Map<string, Product[]>();
    for (const p of lowProducts) {
      const name = prodCat.get(p.id) || t('rep.unknownCat');
      const arr = m.get(name);
      if (arr) arr.push(p);
      else m.set(name, [p]);
    }
    return m;
  }, [lowProducts, prodCat, t]);
  /** One row per affected category: totals + restock deficit (threshold − qty). */
  const lowStockAgg = useMemo(() => {
    const totalByCat = new Map<string, number>();
    for (const p of products) {
      const name = prodCat.get(p.id) || t('rep.unknownCat');
      totalByCat.set(name, (totalByCat.get(name) || 0) + 1);
    }
    const rows = [...lowByCat.entries()].map(([name, items]) => ({
      name,
      products: totalByCat.get(name) || items.length,
      out: items.filter((p) => (p.quantity || 0) === 0).length,
      low: items.filter((p) => (p.quantity || 0) > 0).length,
      restock: items.reduce((s, p) => s + Math.max(0, (p.lowStockThreshold ?? 0) - (p.quantity || 0)), 0),
    }));
    rows.sort((a, b) => b.out + b.low - (a.out + a.low) || b.out - a.out || a.name.localeCompare(b.name));
    return rows;
  }, [products, lowByCat, prodCat, t]);

  // v2.47.0 audit fix: this used to FILTER THE DATA POINTS (every odd day
  // dropped) — in the month view ~15 days of sales/profit silently vanished
  // from the chart while the stat cards above kept the full totals. The
  // chart now gets ALL days; only the tick labels thin out (XAxis interval).
  const chartData = salesStats.byDay;
  const chartTickInterval = chartData.length > 15 ? Math.ceil(chartData.length / 10) - 1 : 0;

  const periodLabel = `${fmtDate(range.from)} → ${fmtDate(range.to)}`;

  // ── low-stock CSV downloads (v2.33.0) ───────────────────────────
  const lowTotals = useMemo(
    () => ({
      out: lowStockAgg.reduce((s, r) => s + r.out, 0),
      low: lowStockAgg.reduce((s, r) => s + r.low, 0),
      restock: lowStockAgg.reduce((s, r) => s + r.restock, 0),
    }),
    [lowStockAgg],
  );

  /** Category-wise low stock summary CSV (Excel/Sheets-ready, BOM included). */
  const downloadLowCatCsv = () => {
    downloadCsvFile(`ps-low-stock-category-summary-${localDateStr()}.csv`, [
      [t('prod.category'), t('prod.products'), t('rep.outOfStock'), t('rep.lowStock'), t('rep.restockQty')],
      ...lowStockAgg.map((r) => [r.name, r.products, r.out, r.low, r.restock]),
      [t('bills.grandTotal'), products.length, lowTotals.out, lowTotals.low, lowTotals.restock],
    ]);
    adminToast(t('sync.csvDone'));
  };

  /** Product-level low stock CSV (every affected product with its category). */
  const downloadLowProductsCsv = () => {
    downloadCsvFile(`ps-low-stock-products-${localDateStr()}.csv`, [
      ['#', t('prod.name'), t('prod.category'), t('prod.qty'), t('rep.threshold'), t('rep.status')],
      ...lowProducts.map((p, i) => [
        i + 1,
        p.name,
        prodCat.get(p.id) || '—',
        p.quantity || 0,
        p.lowStockThreshold ?? 0,
        (p.quantity || 0) === 0 ? t('rep.outOfStock') : t('rep.lowStock'),
      ]),
    ]);
    adminToast(t('sync.csvDone'));
  };

  /** v2.62.0 PRD Phase 9 — inventory movement CSV (daily/weekly/monthly buckets). */
  const invRowLabel = (r: { key: string; from: string; to: string }) =>
    invGran === 'monthly' ? r.key : invGran === 'weekly' ? `${fmtDate(r.from)} → ${fmtDate(r.to)}` : fmtDate(r.key);

  const downloadInventoryCsv = () => {
    downloadCsvFile(`ps-inventory-${invGran}-${localDateStr()}.csv`, [
      [
        t('rep.period'),
        t('rep.invInQty'),
        t('rep.invSoldQty'),
        t('rep.invOtherOut'),
        t('rep.invNet'),
        t('rep.txns'),
        t('rep.revenue'),
        t('rep.totalCost'),
        t('rep.totalProfit'),
      ],
      ...invReport.rows.map((r) => [
        invRowLabel(r),
        r.inQty,
        r.saleQty,
        r.nonSaleQty,
        r.netQty,
        r.txCount,
        r.revenue,
        r.cost,
        r.profit,
      ]),
      [
        t('bills.grandTotal'),
        invReport.totals.inQty,
        invReport.totals.saleQty,
        invReport.totals.nonSaleQty,
        invReport.totals.netQty,
        invReport.totals.txCount,
        invReport.totals.revenue,
        invReport.totals.cost,
        invReport.totals.profit,
      ],
    ]);
    adminToast(t('sync.csvDone'));
  };

  // ── Master PRD Phase 7 (v2.69.0) — analytics CSV downloads ──

  /** Supplier / product / date-wise purchase analytics in ONE Excel-ready
   *  file (three stacked sections). PO/GRN stay in the print/PDF view. */
  const downloadPurchaseCsv = () => {
    downloadCsvFile(`ps-purchase-analytics-${localDateStr()}.csv`, [
      [t('rep.supplierWise')],
      [t('po.supplier'), t('rep.entriesCol'), t('prod.qty'), t('rep.totalPurchase'), t('rep.lastPurchase'), t('rep.productCount')],
      ...purchaseAnalytics.supplierRows.map((r) => [r.supplier || t('rep.noSupplier'), r.entries, r.qty, r.value, r.lastDate, r.products]),
      [t('bills.grandTotal'), purchaseAnalytics.totals.entries, purchaseAnalytics.totals.qty, purchaseAnalytics.totals.value, '', purchaseAnalytics.totals.products],
      [],
      [t('rep.productWise')],
      [t('prod.name'), t('prod.qty'), t('rep.totalPurchase'), t('rep.supplierCount')],
      ...purchaseAnalytics.productRows.map((r) => [r.name, r.qty, r.value, r.suppliers]),
      [],
      [t('rep.dayWise')],
      [t('exp.date'), t('rep.entriesCol'), t('prod.qty'), t('rep.totalPurchase')],
      ...purchaseAnalytics.dayRows.map((r) => [r.date, r.entries, r.qty, r.value]),
      [t('bills.grandTotal'), purchaseAnalytics.totals.entries, purchaseAnalytics.totals.qty, purchaseAnalytics.totals.value],
    ]);
    adminToast(t('sync.csvDone'));
  };

  /** Sales attribution CSV (per-staff revenue/profit + grand total). */
  const downloadStaffSalesCsv = () => {
    downloadCsvFile(`ps-sales-by-staff-${localDateStr()}.csv`, [
      [t('staff.name'), t('rep.salesCount'), t('prod.qty'), t('rep.revenue'), t('rep.totalCost'), t('rep.totalProfit')],
      ...staffSales.rows.map((r) => [r.name || '—', r.salesCount, r.qty, r.revenue, r.cost, r.profit]),
      [t('bills.grandTotal'), staffSales.totals.salesCount, staffSales.totals.qty, staffSales.totals.revenue, staffSales.totals.cost, staffSales.totals.profit],
    ]);
    adminToast(t('sync.csvDone'));
  };

  /** Return/exchange analytics CSV (methods + conditions + top products + reasons). */
  const downloadReturnsCsv = () => {
    downloadCsvFile(`ps-returns-analytics-${localDateStr()}.csv`, [
      [t('rep.byMethod')],
      [t('ret.colMethod'), t('rep.recordsCol'), t('ret.statCredit'), t('ret.statRefundCash'), t('rep.dueSettled'), t('rep.exchangeApplied')],
      ...returnAnalytics.methodRows.map((m) => [refundMethodLabel(m.method, t), m.count, m.credit, m.cashBack, m.dueCredit, m.exchangeCredit]),
      [],
      [t('rep.topReturned')],
      [t('prod.name'), t('prod.qty'), t('ret.statCredit')],
      ...returnAnalytics.productRows.map((r) => [r.name, r.qty, r.credit]),
      [],
      [t('rep.byReason')],
      [t('dmg.reason'), t('rep.recordsCol'), t('prod.qty'), t('ret.statCredit')],
      ...returnAnalytics.reasonRows.map((r) => [r.reason, r.count, r.qty, r.credit]),
    ]);
    adminToast(t('sync.csvDone'));
  };

  /** Damaged/quarantine report CSV (current tracked state + movement kinds). */
  const downloadDamagedCsv = () => {
    const kinds: DamagedMovementKind[] = ['to_damaged', 'restore', 'writeoff', 'receiving_damaged', 'return_damaged'];
    downloadCsvFile(`ps-damaged-report-${localDateStr()}.csv`, [
      [t('rep.tab.damagedrep')],
      [t('dmg.statUnits'), t('dmg.statProducts'), t('dmg.statValue')],
      [dmgRep?.totalDamagedQty ?? 0, dmgRep?.damagedProducts.length ?? 0, dmgRep?.damagedValue ?? 0],
      [],
      [t('rep.byKind')],
      [t('rep.status'), t('rep.movementsCol')],
      ...kinds.map((k) => [dmgKindLabel(k, t), dmgRep?.kindCounts?.[k] ?? 0]),
      [],
      [t('dmg.colProduct')],
      [t('prod.name'), t('prod.category'), t('dmg.colGood'), t('dmg.colDamaged'), t('dmg.colValue')],
      ...(dmgRep?.damagedProducts || []).map((p) => [p.name, p.categoryName || '—', p.quantity || 0, p.damagedQty || 0, (p.damagedQty || 0) * (p.purchasePrice || 0)]),
    ]);
    adminToast(t('sync.csvDone'));
  };

  // ── per-tab print / PDF builders ───────────────────────────────
  /** Print the current tab through the browser print dialog (mode='print')
   *  or download it as a real .pdf FILE (mode='pdf' — no dialog needed). */
  const printTab = (mode: 'print' | 'pdf' = 'print') => {
    const tabLabel = t(TABS.find((x) => x.key === tab)?.labelKey || 'rep.title');
    const emit = (o: Omit<GenericReportOpts, 'settings'>) => {
      const pdfName = `ps-${tab === 'lowstock' ? 'low-stock-summary' : tab}-report-${localDateStr()}`;
      printGenericReport({ ...o, pdfName }, mode)
        .then(() => {
          if (mode === 'pdf') {
            setPdfBusy(false);
            adminToast(t('sync.pdfDone'));
          }
        })
        .catch(() => {
          if (mode === 'pdf') {
            setPdfBusy(false);
            adminToast(t('rep.pdfFail'), 'err');
          }
        });
    };
    if (tab === 'inventory') {
      emit({
        title: tabLabel,
        periodLabel: `${t('rep.period')}: ${fmtDate(invRange.from)} → ${fmtDate(invRange.to)} · ${t(`rep.gran.${invGran}`)}`,
        lang,
        chips: [
          { k: t('rep.invTotalIn'), v: String(invReport.totals.inQty) },
          { k: t('rep.invTotalOut'), v: String(invReport.totals.outQty) },
          { k: t('rep.invTotalSold'), v: String(invReport.totals.saleQty) },
          { k: t('rep.invNet'), v: String(invReport.totals.netQty) },
        ],
        tables: [
          {
            columns: [
              { label: '#', width: '34px' },
              { label: t('rep.period') },
              { label: t('rep.invInQty'), right: true },
              { label: t('rep.invSoldQty'), right: true },
              { label: t('rep.invOtherOut'), right: true },
              { label: t('rep.invNet'), right: true },
              { label: t('rep.txns'), right: true },
              { label: t('rep.revenue'), right: true },
              { label: t('rep.totalProfit'), right: true },
            ],
            rows: invReport.rows.map((r, i) => [
              String(i + 1),
              escHtml(invRowLabel(r)),
              String(r.inQty),
              String(r.saleQty),
              String(r.nonSaleQty),
              String(r.netQty),
              String(r.txCount),
              fmtMoney(r.revenue),
              fmtMoney(r.profit),
            ]),
            totalRow: [
              t('bills.grandTotal'),
              '',
              String(invReport.totals.inQty),
              String(invReport.totals.saleQty),
              String(invReport.totals.nonSaleQty),
              String(invReport.totals.netQty),
              String(invReport.totals.txCount),
              fmtMoney(invReport.totals.revenue),
              fmtMoney(invReport.totals.profit),
            ],
          },
        ],
      });
      return;
    }
    if (tab === 'category') {
      const totalBuy = catAgg.reduce((s, r) => s + r.buyValue, 0);
      const totalSale = catAgg.reduce((s, r) => s + r.saleValue, 0);
      emit({
        title: `${tabLabel} — ${t('rep.tab.categorySub')}`,
        periodLabel: `${t('rep.asOn')}: ${fmtDate(localDateStr())}`,
        lang,
        chips: [
          { k: t('rep.categories'), v: String(catAgg.length) },
          { k: t('prod.products'), v: String(products.length) },
          { k: t('rep.stockValueBuy'), v: fmtMoney(totalBuy) },
          { k: t('rep.stockValueSale'), v: fmtMoney(totalSale) },
        ],
        tables: [
          {
            columns: [
              { label: '#', width: '34px' },
              { label: t('prod.category') },
              { label: t('prod.products'), right: true },
              { label: t('prod.qty'), right: true },
              { label: t('rep.stockValueBuy'), right: true },
              { label: t('rep.stockValueSale'), right: true },
            ],
            rows: catAgg.map((r, i) => [
              String(i + 1),
              escHtml(r.name),
              String(r.products),
              String(r.stockQty),
              fmtMoney(r.buyValue),
              fmtMoney(r.saleValue),
            ]),
            totalRow: [t('bills.grandTotal'), '', String(products.length), String(catAgg.reduce((s, r) => s + r.stockQty, 0)), fmtMoney(totalBuy), fmtMoney(totalSale)],
          },
        ],
      });
      return;
    }
    if (tab === 'catqty') {
      emit({
        title: tabLabel,
        // v2.53.0 audit — catqty is PERIODLESS (all-time sold/in quantities):
        // printing the hidden period selector's range claimed a date window
        // the data never used. Stamp "as on today" like the lowstock tab.
        periodLabel: `${t('rep.asOn')}: ${fmtDate(localDateStr())}`,
        lang,
        chips: [
          { k: t('rep.categories'), v: String(catQtyRows.length) },
          { k: t('rep.soldQty'), v: String(catQtyRows.reduce((s, r) => s + r.soldQty, 0)) },
          { k: t('rep.inQty'), v: String(catQtyRows.reduce((s, r) => s + r.inQty, 0)) },
        ],
        tables: [
          {
            columns: [
              { label: '#', width: '34px' },
              { label: t('prod.category') },
              { label: t('rep.stockQty'), right: true },
              { label: t('rep.inQty'), right: true },
              { label: t('rep.soldQty'), right: true },
            ],
            rows: catQtyRows.map((r, i) => [String(i + 1), escHtml(r.name), String(r.stockQty), String(r.inQty), String(r.soldQty)]),
            totalRow: [t('bills.grandTotal'), '', String(catQtyRows.reduce((s, r) => s + r.stockQty, 0)), String(catQtyRows.reduce((s, r) => s + r.inQty, 0)), String(catQtyRows.reduce((s, r) => s + r.soldQty, 0))],
          },
        ],
      });
      return;
    }
    if (tab === 'catprofit') {
      const totalRevenue = catAgg.reduce((s, r) => s + r.revenue, 0);
      const totalCost = catAgg.reduce((s, r) => s + r.cost, 0);
      emit({
        title: tabLabel,
        periodLabel,
        lang,
        chips: [
          { k: t('rep.totalSales'), v: fmtMoney(totalRevenue) },
          { k: t('rep.totalCost'), v: fmtMoney(totalCost) },
          { k: t('rep.totalProfit'), v: fmtMoney(totalRevenue - totalCost) },
        ],
        tables: [
          {
            columns: [
              { label: '#', width: '34px' },
              { label: t('prod.category') },
              { label: t('rep.soldQty'), right: true },
              { label: t('rep.revenue'), right: true },
              { label: t('rep.totalCost'), right: true },
              { label: t('rep.totalProfit'), right: true },
            ],
            rows: catAgg
              .filter((r) => r.revenue > 0 || r.cost > 0)
              .map((r, i) => [String(i + 1), escHtml(r.name), String(r.soldQty), fmtMoney(r.revenue), fmtMoney(r.cost), fmtMoney(r.profit)]),
            totalRow: [t('bills.grandTotal'), '', String(catAgg.reduce((s, r) => s + r.soldQty, 0)), fmtMoney(totalRevenue), fmtMoney(totalCost), fmtMoney(totalRevenue - totalCost)],
          },
        ],
      });
      return;
    }
    if (tab === 'lowstock') {
      const out = lowProducts.filter((p) => (p.quantity || 0) === 0);
      emit({
        title: tabLabel,
        periodLabel: `${t('rep.asOn')}: ${fmtDate(localDateStr())}`,
        lang,
        chips: [
          { k: t('rep.outOfStock'), v: String(out.length) },
          { k: t('rep.lowStock'), v: String(lowProducts.length - out.length) },
          { k: t('rep.categoriesAffected'), v: String(lowStockAgg.length) },
          { k: t('rep.restockQty'), v: String(lowTotals.restock) },
        ],
        tables: [
          {
            sectionTitle: t('rep.catWiseLow'),
            columns: [
              { label: '#', width: '34px' },
              { label: t('prod.category') },
              { label: t('prod.products'), right: true },
              { label: t('rep.outOfStock'), right: true },
              { label: t('rep.lowStock'), right: true },
              { label: t('rep.restockQty'), right: true },
            ],
            rows: lowStockAgg.map((r, i) => [
              String(i + 1),
              escHtml(r.name),
              String(r.products),
              String(r.out),
              String(r.low),
              String(r.restock),
            ]),
            totalRow: [
              t('bills.grandTotal'),
              '',
              String(products.length),
              String(lowTotals.out),
              String(lowTotals.low),
              String(lowTotals.restock),
            ],
          },
          {
            sectionTitle: t('rep.detailList2'),
            columns: [
              { label: '#', width: '34px' },
              { label: t('prod.name') },
              { label: t('prod.category') },
              { label: t('prod.qty'), right: true },
              { label: t('rep.threshold'), right: true },
              { label: t('rep.status') },
            ],
            rows: lowProducts.map((p, i) => [
              String(i + 1),
              escHtml(p.name),
              escHtml(prodCat.get(p.id) || '—'),
              String(p.quantity || 0),
              String(p.lowStockThreshold ?? 0),
              escHtml((p.quantity || 0) === 0 ? t('rep.outOfStock') : t('rep.lowStock')),
            ]),
          },
        ],
      });
      return;
    }
    if (tab === 'purchases') {
      const ins = allTxns
        .filter((x) => x.type === 'STOCK_IN')
        // v2.55.0 audit — a transaction without `date` crashed the Purchases
        // tab render / report print (String guard, mirrors v2.54.0 pattern).
        .sort((a, b) => (a.date === b.date ? String(b.createdAt).localeCompare(String(a.createdAt)) : String(b.date || '').localeCompare(String(a.date || ''))))
        .slice(0, 50);
      const total = ins.reduce((s, x) => s + (x.totalAmount || 0), 0);
      emit({
        title: tabLabel,
        periodLabel: t('rep.recentN'),
        lang,
        chips: [
          { k: t('rep.purchases'), v: String(ins.length) },
          { k: t('rep.totalPurchase'), v: fmtMoney(total) },
        ],
        tables: [
          {
            columns: [
              { label: '#', width: '34px' },
              { label: t('exp.date') },
              { label: t('prod.name') },
              { label: t('prod.qty'), right: true },
              { label: t('prod.rate'), right: true },
              { label: t('bills.total'), right: true },
            ],
            rows: ins.map((x, i) => [
              String(i + 1),
              fmtDate(x.date),
              escHtml(x.product?.name || '—'),
              String(x.quantity || 0),
              fmtMoney(x.unitPrice || 0),
              fmtMoney(x.totalAmount || 0),
            ]),
            totalRow: [t('bills.grandTotal'), '', '', '', '', fmtMoney(total)],
          },
        ],
      });
      return;
    }
    if (tab === 'expense') {
      const byCat = new Map<string, number>();
      for (const e of expenses) byCat.set(e.category || '—', (byCat.get(e.category || '—') || 0) + (e.amount || 0));
      emit({
        title: tabLabel,
        periodLabel,
        lang,
        chips: [
          { k: t('rep.expenseTotal'), v: fmtMoney(expenseTotal) },
          { k: t('staff.paidCount'), v: String(expenses.length) },
        ],
        tables: [
          {
            sectionTitle: t('rep.byCategory'),
            columns: [
              { label: '#', width: '34px' },
              { label: t('exp.category') },
              { label: t('exp.amount'), right: true },
            ],
            rows: [...byCat.entries()]
              .sort((a, b) => b[1] - a[1])
              .map(([c, v], i) => [String(i + 1), escHtml(c), fmtMoney(v)]),
            totalRow: [t('bills.grandTotal'), '', fmtMoney(expenseTotal)],
          },
          {
            sectionTitle: t('rep.detailList2'),
            columns: [
              { label: '#', width: '34px' },
              { label: t('exp.date') },
              { label: t('exp.category') },
              { label: t('exp.description') },
              { label: t('exp.amount'), right: true },
            ],
            rows: expenses.map((e, i) => [
              String(i + 1),
              fmtDate(e.date),
              escHtml(e.category || '—'),
              escHtml(e.description || '—'),
              fmtMoney(e.amount),
            ]),
            totalRow: [t('bills.grandTotal'), '', '', '', fmtMoney(expenseTotal)],
          },
        ],
      });
      return;
    }
    if (tab === 'staff') {
      const byStaff = new Map<string, number>();
      for (const p of staffPayments) byStaff.set(p.staffName, (byStaff.get(p.staffName) || 0) + (p.amount || 0));
      const total = staffPayments.reduce((s, p) => s + (p.amount || 0), 0);
      emit({
        title: tabLabel,
        periodLabel,
        lang,
        chips: [
          { k: t('staff.total'), v: fmtMoney(total) },
          { k: t('staff.paidCount'), v: String(staffPayments.length) },
          { k: t('staff.staffCount'), v: String(byStaff.size) },
        ],
        tables: [
          {
            sectionTitle: t('staff.byStaff'),
            columns: [
              { label: '#', width: '34px' },
              { label: t('staff.name') },
              { label: t('staff.total'), right: true },
            ],
            rows: [...byStaff.entries()]
              .sort((a, b) => b[1] - a[1])
              .map(([n, v], i) => [String(i + 1), escHtml(n), fmtMoney(v)]),
            totalRow: [t('bills.grandTotal'), '', fmtMoney(total)],
          },
          {
            sectionTitle: t('rep.detailList2'),
            columns: [
              { label: '#', width: '34px' },
              { label: t('exp.date') },
              { label: t('staff.name') },
              { label: t('staff.kind') },
              { label: t('exp.description') },
              { label: t('exp.amount'), right: true },
            ],
            rows: staffPayments.map((p, i) => [
              String(i + 1),
              fmtDate(p.date),
              escHtml(p.staffName),
              escHtml(t(`staff.kind.${p.kind}`)),
              escHtml(p.note || '—'),
              fmtMoney(p.amount),
            ]),
            totalRow: [t('bills.grandTotal'), '', '', '', '', fmtMoney(total)],
          },
        ],
      });
      return;
    }
    if (tab === 'purchasewise') {
      const pa = purchaseAnalytics;
      emit({
        title: tabLabel,
        periodLabel: `${t('rep.period')}: ${periodLabel}`,
        lang,
        chips: [
          { k: t('rep.totalPurchase'), v: fmtMoney(pa.totals.value) },
          { k: t('rep.inQty'), v: String(pa.totals.qty) },
          { k: t('rep.entriesCol'), v: String(pa.totals.entries) },
          { k: t('rep.supplierCount'), v: String(pa.totals.suppliers) },
        ],
        tables: [
          {
            sectionTitle: t('rep.supplierWise'),
            columns: [
              { label: '#', width: '34px' },
              { label: t('po.supplier') },
              { label: t('rep.entriesCol'), right: true },
              { label: t('prod.qty'), right: true },
              { label: t('rep.totalPurchase'), right: true },
              { label: t('rep.lastPurchase') },
              { label: t('rep.productCount'), right: true },
            ],
            rows: pa.supplierRows.map((r, i) => [
              String(i + 1),
              escHtml(r.supplier || t('rep.noSupplier')),
              String(r.entries),
              String(r.qty),
              fmtMoney(r.value),
              r.lastDate ? fmtDate(r.lastDate) : '—',
              String(r.products),
            ]),
            totalRow: [t('bills.grandTotal'), '', String(pa.totals.entries), String(pa.totals.qty), fmtMoney(pa.totals.value), '', String(pa.totals.products)],
          },
          {
            sectionTitle: t('rep.productWise'),
            columns: [
              { label: '#', width: '34px' },
              { label: t('prod.name') },
              { label: t('prod.qty'), right: true },
              { label: t('rep.totalPurchase'), right: true },
              { label: t('rep.supplierCount'), right: true },
            ],
            rows: pa.productRows.slice(0, 20).map((r, i) => [
              String(i + 1),
              escHtml(r.name),
              String(r.qty),
              fmtMoney(r.value),
              String(r.suppliers),
            ]),
          },
          {
            sectionTitle: t('rep.dayWise'),
            columns: [
              { label: '#', width: '34px' },
              { label: t('exp.date') },
              { label: t('rep.entriesCol'), right: true },
              { label: t('prod.qty'), right: true },
              { label: t('rep.totalPurchase'), right: true },
            ],
            rows: pa.dayRows.map((r, i) => [
              String(i + 1),
              fmtDate(r.date),
              String(r.entries),
              String(r.qty),
              fmtMoney(r.value),
            ]),
          },
          {
            sectionTitle: `${t('rep.poWise')} (${t('rep.allTime')})`,
            columns: [
              { label: '#', width: '34px' },
              { label: t('rep.poNo') },
              { label: t('po.supplier') },
              { label: t('rep.status') },
              { label: t('po.orderedCol'), right: true },
              { label: t('po.receivedCol'), right: true },
              { label: t('po.damagedCol'), right: true },
              { label: t('po.statValue'), right: true },
            ],
            rows: poRows.slice(0, 30).map((po, i) => [
              String(i + 1),
              escHtml(po.poNumber),
              escHtml(po.supplier || '—'),
              escHtml(poStatusLabel(po.status, t)),
              String(po.totalQty || 0),
              String(po.receivedQty || 0),
              String(po.damagedQty || 0),
              fmtMoney(po.totalCost || 0),
            ]),
          },
          {
            sectionTitle: `${t('rep.grnWise')} (${t('rep.allTime')})`,
            columns: [
              { label: '#', width: '34px' },
              { label: t('rep.grnNo') },
              { label: t('exp.date') },
              { label: t('po.supplier') },
              { label: t('rep.status') },
              { label: t('po.receivedCol'), right: true },
              { label: t('po.damagedCol'), right: true },
              { label: t('rep.receivedValue'), right: true },
              { label: t('rep.invoiceNo') },
            ],
            rows: grnRows.slice(0, 30).map((g, i) => [
              String(i + 1),
              escHtml(g.receiptNumber),
              fmtDate(dayOfIsoLocal(g.createdAt || '')),
              escHtml(g.supplier || '—'),
              escHtml(g.status === 'confirmed' ? t('po.received') : t('po.draft')),
              String(g.totalReceivedQty || 0),
              String(g.totalDamagedQty || 0),
              fmtMoney(g.totalCost || 0),
              escHtml(g.invoiceNo || '—'),
            ]),
          },
        ],
      });
      return;
    }
    if (tab === 'staffsales') {
      emit({
        title: tabLabel,
        periodLabel,
        lang,
        chips: [
          { k: t('rep.revenue'), v: fmtMoney(staffSales.totals.revenue) },
          { k: t('rep.totalProfit'), v: fmtMoney(staffSales.totals.profit) },
          { k: t('prod.qty'), v: String(staffSales.totals.qty) },
          { k: t('staff.staffCount'), v: String(staffSales.totals.staff) },
        ],
        tables: [
          {
            columns: [
              { label: '#', width: '34px' },
              { label: t('staff.name') },
              { label: t('rep.salesCount'), right: true },
              { label: t('prod.qty'), right: true },
              { label: t('rep.revenue'), right: true },
              { label: t('rep.totalCost'), right: true },
              { label: t('rep.totalProfit'), right: true },
            ],
            rows: staffSales.rows.map((r, i) => [
              String(i + 1),
              escHtml(r.name || '—'),
              String(r.salesCount),
              String(r.qty),
              fmtMoney(r.revenue),
              fmtMoney(r.cost),
              fmtMoney(r.profit),
            ]),
            totalRow: [
              t('bills.grandTotal'),
              '',
              String(staffSales.totals.salesCount),
              String(staffSales.totals.qty),
              fmtMoney(staffSales.totals.revenue),
              fmtMoney(staffSales.totals.cost),
              fmtMoney(staffSales.totals.profit),
            ],
          },
        ],
      });
      return;
    }
    if (tab === 'returns') {
      const ra = returnAnalytics;
      const condTotal = ra.conditionCounts.good + ra.conditionCounts.damaged + ra.conditionCounts.defective;
      emit({
        title: tabLabel,
        periodLabel,
        lang,
        chips: [
          { k: t('ret.statCredit'), v: fmtMoney(ra.creditTotal) },
          { k: t('ret.statRefundCash'), v: fmtMoney(ra.refundCashTotal) },
          { k: t('ret.statReturns'), v: String(ra.kindCounts.return) },
          { k: t('ret.statExchanges'), v: String(ra.kindCounts.exchange) },
        ],
        tables: [
          {
            sectionTitle: t('rep.byMethod'),
            columns: [
              { label: '#', width: '34px' },
              { label: t('ret.colMethod') },
              { label: t('rep.recordsCol'), right: true },
              { label: t('ret.statCredit'), right: true },
              { label: t('ret.statRefundCash'), right: true },
              { label: t('rep.dueSettled'), right: true },
              { label: t('rep.exchangeApplied'), right: true },
            ],
            rows: ra.methodRows.map((m, i) => [
              String(i + 1),
              escHtml(refundMethodLabel(m.method, t)),
              String(m.count),
              fmtMoney(m.credit),
              fmtMoney(m.cashBack),
              fmtMoney(m.dueCredit),
              fmtMoney(m.exchangeCredit),
            ]),
          },
          {
            sectionTitle: t('rep.byCondition'),
            columns: [
              { label: t('ret.condGood'), right: true },
              { label: t('ret.condDamaged'), right: true },
              { label: t('ret.condDefective'), right: true },
              { label: t('bills.total'), right: true },
            ],
            rows: [[
              String(ra.conditionCounts.good),
              String(ra.conditionCounts.damaged),
              String(ra.conditionCounts.defective),
              String(condTotal),
            ]],
          },
          {
            sectionTitle: t('rep.topReturned'),
            columns: [
              { label: '#', width: '34px' },
              { label: t('prod.name') },
              { label: t('prod.qty'), right: true },
              { label: t('ret.statCredit'), right: true },
            ],
            rows: ra.productRows.map((r, i) => [String(i + 1), escHtml(r.name), String(r.qty), fmtMoney(r.credit)]),
          },
          {
            sectionTitle: t('rep.byReason'),
            columns: [
              { label: '#', width: '34px' },
              { label: t('dmg.reason') },
              { label: t('rep.recordsCol'), right: true },
              { label: t('prod.qty'), right: true },
              { label: t('ret.statCredit'), right: true },
            ],
            rows: ra.reasonRows.map((r, i) => [String(i + 1), escHtml(r.reason), String(r.count), String(r.qty), fmtMoney(r.credit)]),
          },
          {
            sectionTitle: t('rep.recentRecords'),
            columns: [
              { label: '#', width: '34px' },
              { label: t('ret.colNumber') },
              { label: t('exp.date') },
              { label: t('rep.kindCol') },
              { label: t('ret.colBill') },
              { label: t('ret.colCredit'), right: true },
              { label: t('ret.colCash'), right: true },
            ],
            rows: periodReturns.slice(0, 20).map((r, i) => [
              String(i + 1),
              escHtml(r.number),
              fmtDate(dayOfIsoLocal(r.createdAt || '')),
              escHtml(r.kind === 'exchange' ? t('ret.kindExchange') : t('ret.kindReturn')),
              escHtml(r.billNumber || '—'),
              fmtMoney(r.refundTotal || 0),
              fmtMoney(r.refundCash || 0),
            ]),
          },
        ],
      });
      return;
    }
    if (tab === 'damagedrep') {
      const kinds: DamagedMovementKind[] = ['to_damaged', 'restore', 'writeoff', 'receiving_damaged', 'return_damaged'];
      const dp = dmgRep?.damagedProducts || [];
      emit({
        title: tabLabel,
        periodLabel: `${t('rep.asOn')}: ${fmtDate(localDateStr())}`,
        lang,
        chips: [
          { k: t('dmg.statUnits'), v: String(dmgRep?.totalDamagedQty ?? 0) },
          { k: t('dmg.statProducts'), v: String(dp.length) },
          { k: t('dmg.statValue'), v: fmtMoney(dmgRep?.damagedValue ?? 0) },
          { k: t('dmg.statWriteOffs'), v: String(dmgRep?.kindCounts?.writeoff ?? 0) },
        ],
        tables: [
          {
            sectionTitle: t('rep.byKind'),
            columns: [
              { label: '#', width: '34px' },
              { label: t('rep.status') },
              { label: t('rep.movementsCol'), right: true },
            ],
            rows: kinds.map((k, i) => [String(i + 1), escHtml(dmgKindLabel(k, t)), String(dmgRep?.kindCounts?.[k] ?? 0)]),
          },
          {
            sectionTitle: t('dmg.colProduct'),
            columns: [
              { label: '#', width: '34px' },
              { label: t('prod.name') },
              { label: t('prod.category') },
              { label: t('dmg.colGood'), right: true },
              { label: t('dmg.colDamaged'), right: true },
              { label: t('dmg.colValue'), right: true },
            ],
            rows: dp.map((p, i) => [
              String(i + 1),
              escHtml(p.name),
              escHtml(p.categoryName || '—'),
              String(p.quantity || 0),
              String(p.damagedQty || 0),
              fmtMoney((p.damagedQty || 0) * (p.purchasePrice || 0)),
            ]),
          },
          {
            sectionTitle: t('dmg.movementsTitle'),
            columns: [
              { label: '#', width: '34px' },
              { label: t('exp.date') },
              { label: t('prod.name') },
              { label: t('rep.status') },
              { label: t('prod.qty'), right: true },
              { label: t('dmg.prevNew') },
            ],
            rows: (dmgRep?.recentMovements || []).slice(0, 20).map((m, i) => [
              String(i + 1),
              fmtDate(String(m.createdAt || '').slice(0, 10)),
              escHtml(m.productName || '—'),
              escHtml(dmgKindLabel(m.kind, t)),
              String(m.quantity || 0),
              escHtml(`${m.previousDamaged}→${m.newDamaged}`),
            ]),
          },
        ],
      });
      return;
    }
    // sales tab
    emit({
      title: t('bills.soldReport'),
      periodLabel,
      lang,
      chips: [
        { k: t('rep.totalSales'), v: fmtMoney(salesStats.totalSales) },
        { k: t('rep.totalProfit'), v: fmtMoney(salesStats.totalProfit) },
        { k: t('rep.expenseTotal'), v: fmtMoney(expenseTotal) },
        { k: t('rep.netProfit'), v: fmtMoney(salesStats.totalProfit - expenseTotal) },
      ],
      tables: [
        {
          sectionTitle: t('rep.topProducts'),
          columns: [
            { label: '#', width: '34px' },
            { label: t('prod.name') },
            { label: t('bills.qtySold'), right: true },
            { label: t('bills.total'), right: true },
          ],
          rows: salesStats.topProducts.map((p, i) => [String(i + 1), escHtml(p.name), String(p.qty), fmtMoney(p.revenue)]),
        },
      ],
    });
  };

  const showPeriod = !PERIODLESS.includes(tab);

  /** One-click PDF download of the current report tab (no print dialog). */
  const downloadPdf = () => {
    if (pdfBusy) return;
    setPdfBusy(true);
    printTab('pdf');
  };

  /** Per-category PDF (v2.35.0): downloads ONLY the low/out-of-stock products of
   *  ONE category — the button lives on every category row of the summary table. */
  const downloadCategoryPdf = (catName: string) => {
    if (catPdfBusy) return;
    const items = lowByCat.get(catName);
    if (!items || items.length === 0) return;
    setCatPdfBusy(catName);
    const out = items.filter((p) => (p.quantity || 0) === 0).length;
    const restock = items.reduce((s, p) => s + Math.max(0, (p.lowStockThreshold ?? 0) - (p.quantity || 0)), 0);
    const idx = lowStockAgg.findIndex((x) => x.name === catName);
    // file name must stay ASCII — Bangla category names fall back to cat<N>
    const ascii =
      catName
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '') || `cat${idx + 1}`;
    printGenericReport(
      {
        title: `${t('rep.tab.lowstock')} — ${catName}`,
        periodLabel: `${t('rep.asOn')}: ${fmtDate(localDateStr())}`,
        lang,
        chips: [
          { k: t('prod.products'), v: String(items.length) },
          { k: t('rep.outOfStock'), v: String(out) },
          { k: t('rep.lowStock'), v: String(items.length - out) },
          { k: t('rep.restockQty'), v: String(restock) },
        ],
        tables: [
          {
            columns: [
              { label: '#', width: '34px' },
              { label: t('prod.name') },
              { label: t('prod.qty'), right: true },
              { label: t('rep.threshold'), right: true },
              { label: t('rep.status') },
            ],
            rows: items.map((p, j) => [
              String(j + 1),
              escHtml(p.name),
              String(p.quantity || 0),
              String(p.lowStockThreshold ?? 0),
              escHtml((p.quantity || 0) === 0 ? t('rep.outOfStock') : t('rep.lowStock')),
            ]),
          },
        ],
        pdfName: `ps-low-stock-${ascii}-${localDateStr()}`,
      },
      'pdf',
    )
      .then(() => {
        setCatPdfBusy(null);
        adminToast(t('sync.pdfDone'));
      })
      .catch(() => {
        setCatPdfBusy(null);
        adminToast(t('rep.pdfFail'), 'err');
      });
  };

  return (
    <div>
      <PageHeader
        title={t('rep.title')}
        sub={t('rep.sub')}
        action={
          <div className="flex gap-2">
            <Btn variant="outline" onClick={downloadPdf} disabled={pdfBusy} title={t('rep.downloadPdf')}>
              {pdfBusy ? <Loader2 size={16} className="animate-spin" /> : <FileDown size={16} />}
              <span className="hidden sm:inline">{t('rep.downloadPdf')}</span>
            </Btn>
            <Btn variant="outline" onClick={() => printTab('print')}>
              <Printer size={16} /> <span className="hidden sm:inline">{t('bills.print')}</span>
            </Btn>
          </div>
        }
      />

      {/* report type tabs */}
      <div className="flex gap-1.5 overflow-x-auto pb-1 mb-4 -mx-1 px-1">
        {TABS.map(({ key, icon: Icon, labelKey }) => (
          <button
            key={key}
            type="button"
            onClick={() => setTab(key)}
            className={`inline-flex shrink-0 items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold border transition-colors ${
              tab === key
                ? 'bg-[var(--psa-soft-orange)] border-[#258BFF] text-[#1769FF]'
                : 'bg-[var(--psa-card)] border-[var(--psa-field-border)] text-[var(--psa-muted)] hover:border-[#258BFF]/50'
            }`}
          >
            <Icon size={14} /> {t(labelKey)}
          </button>
        ))}
      </div>

      {/* period selector */}
      {showPeriod && (
        <AdminCard className="mb-4">
          <div className="flex flex-col sm:flex-row gap-3 sm:items-end">
            <div className="grow">
              <Field label={t('rep.period')}>
                <div className="flex flex-wrap gap-1.5 pt-0.5">
                  {(['today', 'week', 'month', 'custom'] as Period[]).map((p) => (
                    <button
                      key={p}
                      type="button"
                      onClick={() => setPeriod(p)}
                      className={`px-3.5 py-2 rounded-lg text-xs font-semibold border transition-colors ${
                        period === p
                          ? 'bg-[var(--psa-soft-orange)] border-[#258BFF] text-[#1769FF]'
                          : 'bg-[var(--psa-card)] border-[var(--psa-field-border)] text-[var(--psa-muted)] hover:border-[#258BFF]/50'
                      }`}
                    >
                      {t(p === 'today' ? 'rep.today' : p === 'week' ? 'rep.week' : p === 'month' ? 'rep.month' : 'rep.custom')}
                    </button>
                  ))}
                </div>
              </Field>
            </div>
            {period === 'custom' && (
              <>
                <Field label={t('rep.from')}>
                  <TextInput type="date" value={customFrom} onChange={(e) => setCustomFrom(e.target.value)} />
                </Field>
                <Field label={t('rep.to')}>
                  <TextInput type="date" value={customTo} onChange={(e) => setCustomTo(e.target.value)} />
                </Field>
              </>
            )}
          </div>
          <p className="text-xs text-[var(--psa-faint)] mt-2">
            {range.from} → {range.to}
          </p>
        </AdminCard>
      )}

      {/* ── SALES & PROFIT (original view) ── */}
      {tab === 'sales' && (
        <>
          <div className="grid grid-cols-2 xl:grid-cols-4 gap-3 mb-4">
            <StatCard icon={<TrendingUp size={18} />} label={t('rep.totalSales')} value={fmtMoney(salesStats.totalSales)} tone="orange" />
            <StatCard icon={<PiggyBank size={18} />} label={t('rep.totalProfit')} value={fmtMoney(salesStats.totalProfit)} tone="green" />
            <StatCard icon={<Wallet size={18} />} label={t('rep.expenseTotal')} value={fmtMoney(expenseTotal)} tone="red" />
            <StatCard
              icon={<Award size={18} />}
              label={t('rep.netProfit')}
              value={fmtMoney(salesStats.totalProfit - expenseTotal)}
              tone={salesStats.totalProfit - expenseTotal >= 0 ? 'green' : 'red'}
            />
          </div>

          <div className="grid lg:grid-cols-3 gap-4">
            <AdminCard title={t('rep.salesProfit')} className="lg:col-span-2">
              {salesStats.byDay.length === 0 ? (
                <EmptyState icon={<TrendingUp size={22} />} title={t('rep.noData')} />
              ) : (
                <div className="h-64 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <ComposedChart data={chartData} margin={{ top: 8, right: 8, left: -10, bottom: 0 }}>
                      <XAxis dataKey="day" interval={chartTickInterval} tick={{ fontSize: 11, fill: dark ? '#8E9AAB' : '#6B7280' }} axisLine={false} tickLine={false} />
                      <YAxis tick={{ fontSize: 11, fill: dark ? '#8E9AAB' : '#6B7280' }} axisLine={false} tickLine={false} width={58} />
                      <RTooltip
                        formatter={(v: number, name: string) => [
                          fmtMoney(v),
                          name === 'sales' ? t('rep.totalSales') : t('rep.totalProfit'),
                        ]}
                        contentStyle={{
                          borderRadius: 10,
                          border: '1px solid var(--psa-border)',
                          background: 'var(--psa-card)',
                          color: 'var(--psa-ink)',
                          fontSize: 12,
                        }}
                      />
                      <Legend
                        formatter={(v: string) => (
                          <span className="text-xs text-[var(--psa-muted)]">{v === 'sales' ? t('rep.totalSales') : t('rep.totalProfit')}</span>
                        )}
                      />
                      <Bar dataKey="sales" fill={ADMIN_COLORS.orange} radius={[5, 5, 0, 0]} maxBarSize={26} />
                      <Line type="monotone" dataKey="profit" stroke={ADMIN_COLORS.green} strokeWidth={2.2} dot={false} />
                    </ComposedChart>
                  </ResponsiveContainer>
                </div>
              )}
            </AdminCard>

            <AdminCard title={t('rep.topProducts')}>
              {salesStats.topProducts.length === 0 ? (
                <EmptyState icon={<Award size={22} />} title={t('rep.noData')} />
              ) : (
                <div className="space-y-3 max-h-64 overflow-y-auto pr-1">
                  {salesStats.topProducts.map((p, i) => (
                    <div key={i}>
                      <div className="flex justify-between text-xs mb-1 gap-2">
                        <span className="font-medium text-[var(--psa-sub)] truncate">
                          {i + 1}. {p.name}
                        </span>
                        <span className="text-[var(--psa-muted)] tabular-nums shrink-0">{fmtMoney(p.revenue)}</span>
                      </div>
                      <div className="h-2 rounded-full bg-[var(--psa-soft-slate)] overflow-hidden">
                        <div
                          className="h-full rounded-full bg-[#258BFF]"
                          style={{ width: `${Math.max(4, (p.revenue / salesStats.maxRevenue) * 100)}%` }}
                        />
                      </div>
                      <p className="text-[10px] text-[var(--psa-faint)] mt-0.5">
                        {p.qty} {t('rep.sold')}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </AdminCard>
          </div>
        </>
      )}

      {/* ── INVENTORY MOVEMENT REPORT (PRD Phase 9, v2.62.0) ── */}
      {tab === 'inventory' && (
        <>
          <AdminCard className="mb-4">
            <div className="flex flex-col sm:flex-row gap-3 sm:items-end">
              <div className="grow">
                <Field label={t('rep.invPeriod')}>
                  <div className="flex flex-wrap gap-1.5 pt-0.5">
                    {(['today', 'week', 'month', 'custom'] as Period[]).map((p) => (
                      <button
                        key={p}
                        type="button"
                        onClick={() => setInvPeriod(p)}
                        className={`px-3.5 py-2 rounded-lg text-xs font-semibold border transition-colors ${
                          invPeriod === p
                            ? 'bg-[var(--psa-soft-orange)] border-[#258BFF] text-[#1769FF]'
                            : 'bg-[var(--psa-card)] border-[var(--psa-field-border)] text-[var(--psa-muted)] hover:border-[#258BFF]/50'
                        }`}
                      >
                        {t(p === 'today' ? 'rep.today' : p === 'week' ? 'rep.week' : p === 'month' ? 'rep.month' : 'rep.custom')}
                      </button>
                    ))}
                  </div>
                </Field>
              </div>
              <div className="grow">
                <Field label={t('rep.granularity')}>
                  <div className="flex flex-wrap gap-1.5 pt-0.5">
                    {(['daily', 'weekly', 'monthly'] as InvGran[]).map((g) => (
                      <button
                        key={g}
                        type="button"
                        onClick={() => setInvGran(g)}
                        className={`px-3.5 py-2 rounded-lg text-xs font-semibold border transition-colors ${
                          invGran === g
                            ? 'bg-[var(--psa-soft-orange)] border-[#258BFF] text-[#1769FF]'
                            : 'bg-[var(--psa-card)] border-[var(--psa-field-border)] text-[var(--psa-muted)] hover:border-[#258BFF]/50'
                        }`}
                      >
                        {t(`rep.gran.${g}`)}
                      </button>
                    ))}
                  </div>
                </Field>
              </div>
              {invPeriod === 'custom' && (
                <>
                  <Field label={t('rep.from')}>
                    <TextInput type="date" value={invFrom} onChange={(e) => setInvFrom(e.target.value)} />
                  </Field>
                  <Field label={t('rep.to')}>
                    <TextInput type="date" value={invTo} onChange={(e) => setInvTo(e.target.value)} />
                  </Field>
                </>
              )}
            </div>
            <p className="text-xs text-[var(--psa-faint)] mt-2">
              {invRange.from} → {invRange.to} · {t(`rep.gran.${invGran}`)}
            </p>
          </AdminCard>

          <div className="grid grid-cols-2 xl:grid-cols-4 gap-3 mb-4">
            <StatCard icon={<ArrowDownToLine size={18} />} label={t('rep.invTotalIn')} value={String(invReport.totals.inQty)} tone="green" />
            <StatCard icon={<ArrowUpFromLine size={18} />} label={t('rep.invTotalOut')} value={String(invReport.totals.outQty)} tone="red" />
            <StatCard icon={<ShoppingCart size={18} />} label={t('rep.invTotalSold')} value={String(invReport.totals.saleQty)} tone="blue" />
            <StatCard
              icon={<BarChart3 size={18} />}
              label={t('rep.invNet')}
              value={`${invReport.totals.netQty >= 0 ? '+' : ''}${invReport.totals.netQty}`}
              tone={invReport.totals.netQty >= 0 ? 'green' : 'red'}
            />
          </div>

          <AdminCard
            title={
              <span>
                {t('rep.tab.inventory')}
                <span className="block text-[11px] font-normal text-[var(--psa-muted)] mt-0.5">{t('rep.invSub')}</span>
              </span>
            }
            bodyClass="!p-0"
            action={
              invReport.rows.length > 0 ? (
                <Btn variant="outline" size="sm" onClick={downloadInventoryCsv} title={t('rep.downloadCsv')}>
                  <Download size={14} />
                  <span className="hidden sm:inline">{t('rep.downloadCsv')}</span>
                </Btn>
              ) : undefined
            }
          >
            {invReport.rows.length === 0 ? (
              <div className="p-6">
                <EmptyState icon={<Boxes size={22} />} title={t('rep.noData')} />
              </div>
            ) : (
              <div className="overflow-x-auto max-h-[62vh] overflow-y-auto">
                <table className="w-full min-w-[780px]">
                  <thead className="bg-[var(--psa-hover)] sticky top-0 z-10">
                    <tr>
                      <Th>#</Th>
                      <Th>{t('rep.period')}</Th>
                      <Th className="text-right">{t('rep.invInQty')}</Th>
                      <Th className="text-right">{t('rep.invSoldQty')}</Th>
                      <Th className="text-right">{t('rep.invOtherOut')}</Th>
                      <Th className="text-right">{t('rep.invNet')}</Th>
                      <Th className="text-right">{t('rep.txns')}</Th>
                      <Th className="text-right">{t('rep.revenue')}</Th>
                      <Th className="text-right">{t('rep.totalProfit')}</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {invReport.rows.map((r, i) => {
                      const label =
                        invGran === 'monthly'
                          ? r.key
                          : invGran === 'weekly'
                            ? `${fmtDate(r.from)} → ${fmtDate(r.to)}`
                            : fmtDate(r.key);
                      return (
                        <tr key={r.key} className="hover:bg-[var(--psa-row-hover)] transition-colors">
                          <Td className="text-[var(--psa-faint)]">{i + 1}</Td>
                          <Td className="font-semibold text-[var(--psa-sub)] whitespace-nowrap">{label}</Td>
                          <Td className="text-right tabular-nums font-semibold text-[#10B981]">{r.inQty}</Td>
                          <Td className="text-right tabular-nums font-semibold text-[#1769FF]">{r.saleQty}</Td>
                          <Td className={`text-right tabular-nums ${r.nonSaleQty > 0 ? 'text-[#B45309]' : 'text-[var(--psa-faint)]'}`}>{r.nonSaleQty}</Td>
                          <Td className={`text-right tabular-nums font-bold ${r.netQty >= 0 ? 'text-[#10B981]' : 'text-[#F04458]'}`}>
                            {r.netQty >= 0 ? '+' : ''}
                            {r.netQty}
                          </Td>
                          <Td className="text-right tabular-nums text-[var(--psa-muted)]">{r.txCount}</Td>
                          <Td className="text-right tabular-nums text-[var(--psa-muted)]">{fmtMoney(r.revenue)}</Td>
                          <Td className={`text-right tabular-nums font-semibold ${r.profit >= 0 ? 'text-[#10B981]' : 'text-[#F04458]'}`}>{fmtMoney(r.profit)}</Td>
                        </tr>
                      );
                    })}
                    <tr className="bg-[var(--psa-hover)] font-semibold">
                      <Td />
                      <Td className="font-bold text-[var(--psa-sub)]">{t('bills.grandTotal')}</Td>
                      <Td className="text-right tabular-nums font-bold text-[#10B981]">{invReport.totals.inQty}</Td>
                      <Td className="text-right tabular-nums font-bold text-[#1769FF]">{invReport.totals.saleQty}</Td>
                      <Td className="text-right tabular-nums font-bold text-[#B45309]">{invReport.totals.nonSaleQty}</Td>
                      <Td className={`text-right tabular-nums font-bold ${invReport.totals.netQty >= 0 ? 'text-[#10B981]' : 'text-[#F04458]'}`}>
                        {invReport.totals.netQty >= 0 ? '+' : ''}
                        {invReport.totals.netQty}
                      </Td>
                      <Td className="text-right tabular-nums font-bold">{invReport.totals.txCount}</Td>
                      <Td className="text-right tabular-nums font-bold">{fmtMoney(invReport.totals.revenue)}</Td>
                      <Td className={`text-right tabular-nums font-bold ${invReport.totals.profit >= 0 ? 'text-[#10B981]' : 'text-[#F04458]'}`}>
                        {fmtMoney(invReport.totals.profit)}
                      </Td>
                    </tr>
                  </tbody>
                </table>
              </div>
            )}
          </AdminCard>
        </>
      )}

      {/* ── CATEGORY REPORT (stock overview) ── */}
      {tab === 'category' && (
        <AdminCard title={t('rep.tab.categorySub')} bodyClass="!p-0">
          {catAgg.length === 0 ? (
            <div className="p-6">
              <EmptyState icon={<Layers size={22} />} title={t('rep.noData')} />
            </div>
          ) : (
            <div className="overflow-x-auto max-h-[62vh] overflow-y-auto">
              <table className="w-full min-w-[640px]">
                <thead className="bg-[var(--psa-hover)] sticky top-0 z-10">
                  <tr>
                    <Th>#</Th>
                    <Th>{t('prod.category')}</Th>
                    <Th className="text-right">{t('prod.products')}</Th>
                    <Th className="text-right">{t('prod.qty')}</Th>
                    <Th className="text-right">{t('rep.stockValueBuy')}</Th>
                    <Th className="text-right">{t('rep.stockValueSale')}</Th>
                  </tr>
                </thead>
                <tbody>
                  {catAgg.map((r, i) => (
                    <tr key={r.name} className="hover:bg-[var(--psa-row-hover)] transition-colors">
                      <Td className="text-[var(--psa-faint)]">{i + 1}</Td>
                      <Td className="font-semibold text-[var(--psa-sub)]">{r.name}</Td>
                      <Td className="text-right tabular-nums">{r.products}</Td>
                      <Td className="text-right tabular-nums">{r.stockQty}</Td>
                      <Td className="text-right tabular-nums text-[var(--psa-muted)]">{fmtMoney(r.buyValue)}</Td>
                      <Td className="text-right tabular-nums font-semibold text-[#10B981]">{fmtMoney(r.saleValue)}</Td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </AdminCard>
      )}

      {/* ── CATEGORY-WISE QUANTITY ── */}
      {tab === 'catqty' && (
        <AdminCard title={t('rep.tab.catqty')} bodyClass="!p-0">
          {catQtyRows.length === 0 ? (
            <div className="p-6">
              <EmptyState icon={<Hash size={22} />} title={t('rep.noData')} />
            </div>
          ) : (
            <div className="overflow-x-auto max-h-[62vh] overflow-y-auto">
              <table className="w-full min-w-[560px]">
                <thead className="bg-[var(--psa-hover)] sticky top-0 z-10">
                  <tr>
                    <Th>#</Th>
                    <Th>{t('prod.category')}</Th>
                    <Th className="text-right">{t('rep.stockQty')}</Th>
                    <Th className="text-right">{t('rep.inQty')}</Th>
                    <Th className="text-right">{t('rep.soldQty')}</Th>
                  </tr>
                </thead>
                <tbody>
                  {catQtyRows.map((r, i) => (
                    <tr key={r.name} className="hover:bg-[var(--psa-row-hover)] transition-colors">
                      <Td className="text-[var(--psa-faint)]">{i + 1}</Td>
                      <Td className="font-semibold text-[var(--psa-sub)]">{r.name}</Td>
                      <Td className="text-right tabular-nums">{r.stockQty}</Td>
                      <Td className="text-right tabular-nums text-[var(--psa-muted)]">{r.inQty}</Td>
                      <Td className="text-right tabular-nums font-semibold text-[#1769FF]">{r.soldQty}</Td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </AdminCard>
      )}

      {/* ── CATEGORY-WISE PROFIT ── */}
      {tab === 'catprofit' && (
        <AdminCard title={t('rep.tab.catprofit')} bodyClass="!p-0">
          {catAgg.filter((r) => r.revenue > 0 || r.cost > 0).length === 0 ? (
            <div className="p-6">
              <EmptyState icon={<PiggyBank size={22} />} title={t('rep.noData')} />
            </div>
          ) : (
            <div className="overflow-x-auto max-h-[62vh] overflow-y-auto">
              <table className="w-full min-w-[640px]">
                <thead className="bg-[var(--psa-hover)] sticky top-0 z-10">
                  <tr>
                    <Th>#</Th>
                    <Th>{t('prod.category')}</Th>
                    <Th className="text-right">{t('rep.soldQty')}</Th>
                    <Th className="text-right">{t('rep.revenue')}</Th>
                    <Th className="text-right">{t('rep.totalCost')}</Th>
                    <Th className="text-right">{t('rep.totalProfit')}</Th>
                    <Th className="text-right">%</Th>
                  </tr>
                </thead>
                <tbody>
                  {catAgg
                    .filter((r) => r.revenue > 0 || r.cost > 0)
                    .map((r, i) => {
                      const margin = r.revenue > 0 ? (r.profit / r.revenue) * 100 : 0;
                      return (
                        <tr key={r.name} className="hover:bg-[var(--psa-row-hover)] transition-colors">
                          <Td className="text-[var(--psa-faint)]">{i + 1}</Td>
                          <Td className="font-semibold text-[var(--psa-sub)]">{r.name}</Td>
                          <Td className="text-right tabular-nums">{r.soldQty}</Td>
                          <Td className="text-right tabular-nums text-[var(--psa-muted)]">{fmtMoney(r.revenue)}</Td>
                          <Td className="text-right tabular-nums text-[var(--psa-muted)]">{fmtMoney(r.cost)}</Td>
                          <Td className={`text-right tabular-nums font-semibold ${r.profit >= 0 ? 'text-[#10B981]' : 'text-[#F04458]'}`}>
                            {fmtMoney(r.profit)}
                          </Td>
                          <Td className={`text-right tabular-nums ${margin >= 0 ? 'text-[var(--psa-muted)]' : 'text-[#F04458]'}`}>
                            {margin.toFixed(1)}%
                          </Td>
                        </tr>
                      );
                    })}
                </tbody>
              </table>
            </div>
          )}
        </AdminCard>
      )}

      {/* ── LOW STOCK SUMMARY ── */}
      {tab === 'lowstock' && (
        <>
          <div className="grid grid-cols-2 xl:grid-cols-4 gap-3 mb-4">
            <StatCard
              icon={<AlertTriangle size={18} />}
              label={t('rep.outOfStock')}
              value={String(lowTotals.out)}
              tone="red"
            />
            <StatCard
              icon={<AlertTriangle size={18} />}
              label={t('rep.lowStock')}
              value={String(lowTotals.low)}
              tone="amber"
            />
            <StatCard icon={<BarChart3 size={18} />} label={t('prod.products')} value={String(products.length)} tone="slate" />
            <StatCard
              icon={<Layers size={18} />}
              label={t('rep.categoriesAffected')}
              value={String(lowStockAgg.length)}
              tone="orange"
            />
          </div>

          {/* category-wise low stock breakdown (v2.33.0) — click a row to
              expand that category's affected products; CSV export included */}
          <AdminCard
            className="mb-4"
            bodyClass="!p-0"
            title={
              <span>
                {t('rep.catWiseLow')}
                <span className="block text-[11px] font-normal text-[var(--psa-muted)] mt-0.5">{t('rep.catWiseLowSub')}</span>
              </span>
            }
            action={
              lowStockAgg.length > 0 ? (
                <div className="flex gap-1.5">
                  <Btn variant="outline" size="sm" onClick={downloadPdf} disabled={pdfBusy} title={t('rep.downloadPdf')}>
                    {pdfBusy ? <Loader2 size={14} className="animate-spin" /> : <FileDown size={14} />}
                    <span className="hidden sm:inline">PDF</span>
                  </Btn>
                  <Btn variant="outline" size="sm" onClick={downloadLowCatCsv} title={t('rep.downloadCsv')}>
                    <Download size={14} />
                    <span className="hidden sm:inline">{t('rep.downloadCsv')}</span>
                  </Btn>
                </div>
              ) : undefined
            }
          >
            {lowStockAgg.length === 0 ? (
              <div className="p-6">
                <EmptyState icon={<Award size={22} />} title={t('rep.stockHealthy')} />
              </div>
            ) : (
              <div className="overflow-x-auto max-h-[52vh] overflow-y-auto">
                <table className="w-full min-w-[720px]">
                  <thead className="bg-[var(--psa-hover)] sticky top-0 z-10">
                    <tr>
                      <Th className="w-9" />
                      <Th>#</Th>
                      <Th>{t('prod.category')}</Th>
                      <Th className="text-right">{t('prod.products')}</Th>
                      <Th className="text-right">{t('rep.outOfStock')}</Th>
                      <Th className="text-right">{t('rep.lowStock')}</Th>
                      <Th className="text-right">{t('rep.restockQty')}</Th>
                      <Th className="w-10 text-center">PDF</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {lowStockAgg.map((r, i) => {
                      const items = lowByCat.get(r.name) || [];
                      const open = lowCatOpen === r.name && items.length > 0;
                      return (
                        <Fragment key={r.name}>
                          <tr
                            onClick={() => setLowCatOpen(open ? null : r.name)}
                            className={`cursor-pointer transition-colors ${open ? 'bg-[var(--psa-soft-orange)]' : 'hover:bg-[var(--psa-row-hover)]'}`}
                            title={t('rep.catWiseLowSub')}
                          >
                            <Td className="text-[var(--psa-muted)] w-9">
                              {open ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
                            </Td>
                            <Td className="text-[var(--psa-faint)]">{i + 1}</Td>
                            <Td className="font-semibold text-[var(--psa-sub)]">{r.name}</Td>
                            <Td className="text-right tabular-nums">{r.products}</Td>
                            <Td className={`text-right tabular-nums font-bold ${r.out > 0 ? 'text-[#F04458]' : 'text-[var(--psa-faint)]'}`}>
                              {r.out}
                            </Td>
                            <Td className={`text-right tabular-nums font-bold ${r.low > 0 ? 'text-[#B45309]' : 'text-[var(--psa-faint)]'}`}>
                              {r.low}
                            </Td>
                            <Td className="text-right tabular-nums text-[var(--psa-sub)]">{r.restock}</Td>
                            <Td className="w-10 text-center">
                              <button
                                type="button"
                                aria-label={`${t('rep.downloadCatPdf')} — ${r.name}`}
                                title={t('rep.downloadCatPdf')}
                                disabled={catPdfBusy !== null}
                                onClick={(e) => {
                                  e.stopPropagation(); // a row click expands — the PDF button must not
                                  downloadCategoryPdf(r.name);
                                }}
                                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--psa-border)] bg-[var(--psa-card)] text-[var(--psa-sub)] transition-colors hover:border-[#258BFF]/60 hover:bg-[var(--psa-hover)] hover:text-[#1769FF] disabled:pointer-events-none disabled:opacity-50"
                              >
                                {catPdfBusy === r.name ? <Loader2 size={14} className="animate-spin" /> : <FileDown size={14} />}
                              </button>
                            </Td>
                          </tr>
                          {open && (
                            <tr>
                              <td colSpan={8} className="px-4 sm:px-8 py-3 bg-[var(--psa-hover)]/60 border-b border-[var(--psa-line)]">
                                <p className="text-[11px] font-bold uppercase tracking-wide text-[var(--psa-faint)] mb-2">
                                  {t('rep.lowStockItems')} — {r.name} ({items.length})
                                </p>
                                <div className="overflow-x-auto rounded-lg border border-[var(--psa-border)] bg-[var(--psa-card)]">
                                  <table className="w-full min-w-[460px]">
                                    <thead>
                                      <tr className="text-[11px] uppercase tracking-wide text-[var(--psa-muted)] border-b border-[var(--psa-border)] bg-[var(--psa-hover)]">
                                        <th className="text-left font-bold px-3 py-2">{t('prod.name')}</th>
                                        <th className="text-right font-bold px-3 py-2">{t('prod.qty')}</th>
                                        <th className="text-right font-bold px-3 py-2">{t('rep.threshold')}</th>
                                        <th className="text-right font-bold px-3 py-2">{t('rep.status')}</th>
                                      </tr>
                                    </thead>
                                    <tbody>
                                      {items.map((p) => {
                                        const o = (p.quantity || 0) === 0;
                                        return (
                                          <tr key={p.id} className="border-b border-[var(--psa-line)] last:border-0">
                                            <td className="px-3 py-2 text-sm font-medium text-[var(--psa-sub)]">{p.name}</td>
                                            <td className={`px-3 py-2 text-sm text-right tabular-nums font-bold ${o ? 'text-[#F04458]' : 'text-[#B45309]'}`}>
                                              {p.quantity || 0}
                                            </td>
                                            <td className="px-3 py-2 text-sm text-right tabular-nums text-[var(--psa-muted)]">
                                              {p.lowStockThreshold ?? 0}
                                            </td>
                                            <td className="px-3 py-2 text-right">
                                              <Badge tone={o ? 'red' : 'amber'}>{o ? t('rep.outOfStock') : t('rep.lowStock')}</Badge>
                                            </td>
                                          </tr>
                                        );
                                      })}
                                    </tbody>
                                  </table>
                                </div>
                              </td>
                            </tr>
                          )}
                        </Fragment>
                      );
                    })}
                    {/* grand total row */}
                    <tr className="bg-[var(--psa-hover)] font-semibold">
                      <Td />
                      <Td />
                      <Td className="font-bold text-[var(--psa-sub)]">{t('bills.grandTotal')}</Td>
                      <Td className="text-right tabular-nums font-bold">{products.length}</Td>
                      <Td className="text-right tabular-nums font-bold text-[#F04458]">{lowTotals.out}</Td>
                      <Td className="text-right tabular-nums font-bold text-[#B45309]">{lowTotals.low}</Td>
                      <Td className="text-right tabular-nums font-bold">{lowTotals.restock}</Td>
                      <Td />
                    </tr>
                  </tbody>
                </table>
              </div>
            )}
          </AdminCard>

          <AdminCard
            title={t('rep.detailList2')}
            bodyClass="!p-0"
            action={
              lowProducts.length > 0 ? (
                <Btn variant="outline" size="sm" onClick={downloadLowProductsCsv} title={t('rep.downloadCsv')}>
                  <Download size={14} />
                  <span className="hidden sm:inline">{t('rep.downloadCsv')}</span>
                </Btn>
              ) : undefined
            }
          >
            {lowProducts.length === 0 ? (
              <div className="p-6">
                <EmptyState icon={<Award size={22} />} title={t('rep.stockHealthy')} />
              </div>
            ) : (
              <div className="overflow-x-auto max-h-[62vh] overflow-y-auto">
                <table className="w-full min-w-[600px]">
                  <thead className="bg-[var(--psa-hover)] sticky top-0 z-10">
                    <tr>
                      <Th>#</Th>
                      <Th>{t('prod.name')}</Th>
                      <Th>{t('prod.category')}</Th>
                      <Th className="text-right">{t('prod.qty')}</Th>
                      <Th className="text-right">{t('rep.threshold')}</Th>
                      <Th className="text-right">{t('rep.status')}</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {lowProducts.map((p, i) => {
                      const out = (p.quantity || 0) === 0;
                      return (
                        <tr key={p.id} className="hover:bg-[var(--psa-row-hover)] transition-colors">
                          <Td className="text-[var(--psa-faint)]">{i + 1}</Td>
                          <Td className="font-semibold text-[var(--psa-sub)]">{p.name}</Td>
                          <Td className="text-[var(--psa-muted)]">{prodCat.get(p.id) || '—'}</Td>
                          <Td className={`text-right tabular-nums font-bold ${out ? 'text-[#F04458]' : 'text-[#B45309]'}`}>
                            {p.quantity || 0}
                          </Td>
                          <Td className="text-right tabular-nums text-[var(--psa-muted)]">{p.lowStockThreshold ?? 0}</Td>
                          <Td className="text-right">
                            <Badge tone={out ? 'red' : 'amber'}>{out ? t('rep.outOfStock') : t('rep.lowStock')}</Badge>
                          </Td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </AdminCard>
        </>
      )}

      {/* ── RECENT PURCHASES ── */}
      {tab === 'purchases' && (
        <AdminCard title={t('rep.tab.purchases')} bodyClass="!p-0">
          {(() => {
            const ins = allTxns
              .filter((x) => x.type === 'STOCK_IN')
              .sort((a, b) => (a.date === b.date ? String(b.createdAt).localeCompare(String(a.createdAt)) : String(b.date || '').localeCompare(String(a.date || ''))))
              .slice(0, 50);
            if (ins.length === 0)
              return (
                <div className="p-6">
                  <EmptyState icon={<ShoppingCart size={22} />} title={t('rep.noData')} />
                </div>
              );
            return (
              <div className="overflow-x-auto max-h-[62vh] overflow-y-auto">
                <table className="w-full min-w-[620px]">
                  <thead className="bg-[var(--psa-hover)] sticky top-0 z-10">
                    <tr>
                      <Th>#</Th>
                      <Th>{t('exp.date')}</Th>
                      <Th>{t('prod.name')}</Th>
                      <Th className="text-right">{t('prod.qty')}</Th>
                      <Th className="text-right">{t('prod.rate')}</Th>
                      <Th className="text-right">{t('bills.total')}</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {ins.map((x, i) => (
                      <tr key={x.id} className="hover:bg-[var(--psa-row-hover)] transition-colors">
                        <Td className="text-[var(--psa-faint)]">{i + 1}</Td>
                        <Td className="text-[var(--psa-muted)] whitespace-nowrap">{fmtDate(x.date)}</Td>
                        <Td className="font-semibold text-[var(--psa-sub)]">{x.product?.name || '—'}</Td>
                        <Td className="text-right tabular-nums">{x.quantity || 0}</Td>
                        <Td className="text-right tabular-nums text-[var(--psa-muted)]">{fmtMoney(x.unitPrice)}</Td>
                        <Td className="text-right tabular-nums font-semibold text-[var(--psa-sub)]">{fmtMoney(x.totalAmount)}</Td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );
          })()}
        </AdminCard>
      )}

      {/* ── EXPENSE REPORT ── */}
      {tab === 'expense' && (
        <>
          <div className="grid grid-cols-2 xl:grid-cols-4 gap-3 mb-4">
            <StatCard icon={<Wallet size={18} />} label={t('rep.expenseTotal')} value={fmtMoney(expenseTotal)} tone="red" />
            <StatCard icon={<ReceiptText size={18} />} label={t('staff.paidCount')} value={String(expenses.length)} tone="slate" />
            <StatCard icon={<PiggyBank size={18} />} label={t('rep.totalProfit')} value={fmtMoney(salesStats.totalProfit - expenseTotal)} tone={salesStats.totalProfit - expenseTotal >= 0 ? 'green' : 'red'} />
            <StatCard icon={<TrendingUp size={18} />} label={t('rep.totalSales')} value={fmtMoney(salesStats.totalSales)} tone="orange" />
          </div>
          <div className="grid lg:grid-cols-3 gap-4 items-start">
            <AdminCard title={t('rep.byCategory')}>
              {(() => {
                const byCat = new Map<string, number>();
                for (const e of expenses) byCat.set(e.category || '—', (byCat.get(e.category || '—') || 0) + (e.amount || 0));
                const list = [...byCat.entries()].sort((a, b) => b[1] - a[1]);
                if (!list.length) return <EmptyState icon={<Wallet size={22} />} title={t('rep.noData')} />;
                const max = Math.max(1, ...list.map(([, v]) => v));
                return (
                  <div className="space-y-3">
                    {list.map(([c, v]) => (
                      <div key={c}>
                        <div className="flex justify-between text-xs mb-1 gap-2">
                          <span className="font-medium text-[var(--psa-sub)] truncate">{c}</span>
                          <span className="text-[var(--psa-muted)] tabular-nums shrink-0">{fmtMoney(v)}</span>
                        </div>
                        <div className="h-2 rounded-full bg-[var(--psa-soft-slate)] overflow-hidden">
                          <div className="h-full rounded-full bg-[#F04458]" style={{ width: `${Math.max(4, (v / max) * 100)}%` }} />
                        </div>
                      </div>
                    ))}
                  </div>
                );
              })()}
            </AdminCard>
            <AdminCard title={t('rep.detailList2')} className="lg:col-span-2" bodyClass="!p-0">
              {expenses.length === 0 ? (
                <div className="p-6">
                  <EmptyState icon={<ReceiptText size={22} />} title={t('rep.noData')} />
                </div>
              ) : (
                <div className="overflow-x-auto max-h-[56vh] overflow-y-auto">
                  <table className="w-full min-w-[520px]">
                    <thead className="bg-[var(--psa-hover)] sticky top-0 z-10">
                      <tr>
                        <Th>{t('exp.date')}</Th>
                        <Th>{t('exp.category')}</Th>
                        <Th>{t('exp.description')}</Th>
                        <Th className="text-right">{t('exp.amount')}</Th>
                      </tr>
                    </thead>
                    <tbody>
                      {expenses.map((e) => (
                        <tr key={e.id} className="hover:bg-[var(--psa-row-hover)] transition-colors">
                          <Td className="text-[var(--psa-muted)] whitespace-nowrap">{fmtDate(e.date)}</Td>
                          <Td>
                            <Badge tone="orange">{e.category || '—'}</Badge>
                          </Td>
                          <Td className="text-[var(--psa-sub)] max-w-60 truncate">{e.description || '—'}</Td>
                          <Td className="text-right tabular-nums font-semibold text-[#F04458]">− {fmtMoney(e.amount)}</Td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </AdminCard>
          </div>
        </>
      )}

      {/* ── STAFF PAYMENT REPORT ── */}
      {tab === 'staff' && (
        <>
          <div className="grid grid-cols-2 xl:grid-cols-4 gap-3 mb-4">
            <StatCard icon={<Wallet size={18} />} label={t('staff.total')} value={fmtMoney(staffPayments.reduce((s, p) => s + (p.amount || 0), 0))} tone="red" />
            <StatCard icon={<UserCog size={18} />} label={t('staff.staffCount')} value={String(new Set(staffPayments.map((p) => p.staffName)).size)} tone="slate" />
            <StatCard icon={<ReceiptText size={18} />} label={t('staff.paidCount')} value={String(staffPayments.length)} tone="amber" />
            <StatCard icon={<PiggyBank size={18} />} label={t('rep.totalProfit')} value={fmtMoney(salesStats.totalProfit - expenseTotal)} tone={salesStats.totalProfit - expenseTotal >= 0 ? 'green' : 'red'} />
          </div>
          <AdminCard title={t('rep.detailList2')} bodyClass="!p-0">
            {staffPayments.length === 0 ? (
              <div className="p-6">
                <EmptyState icon={<UserCog size={22} />} title={t('rep.noData')} />
              </div>
            ) : (
              <div className="overflow-x-auto max-h-[62vh] overflow-y-auto">
                <table className="w-full min-w-[560px]">
                  <thead className="bg-[var(--psa-hover)] sticky top-0 z-10">
                    <tr>
                      <Th>{t('exp.date')}</Th>
                      <Th>{t('staff.name')}</Th>
                      <Th>{t('staff.kind')}</Th>
                      <Th>{t('exp.description')}</Th>
                      <Th className="text-right">{t('exp.amount')}</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {staffPayments.map((p) => (
                      <tr key={p.id} className="hover:bg-[var(--psa-row-hover)] transition-colors">
                        <Td className="text-[var(--psa-muted)] whitespace-nowrap">{fmtDate(p.date)}</Td>
                        <Td className="font-semibold text-[var(--psa-sub)]">{p.staffName}</Td>
                        <Td>
                          <Badge tone="slate">{t(`staff.kind.${p.kind}`)}</Badge>
                        </Td>
                        <Td className="text-[var(--psa-muted)] max-w-60 truncate">{p.note || '—'}</Td>
                        <Td className="text-right tabular-nums font-semibold text-[#F04458]">− {fmtMoney(p.amount)}</Td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </AdminCard>
        </>
      )}

      {/* ── PURCHASE ANALYTICS (Master PRD Phase 7, v2.69.0) ── */}
      {tab === 'purchasewise' && (
        <>
          <div className="grid grid-cols-2 xl:grid-cols-5 gap-3 mb-4">
            <StatCard icon={<ShoppingCart size={18} />} label={t('rep.totalPurchase')} value={fmtMoney(purchaseAnalytics.totals.value)} tone="orange" />
            <StatCard icon={<ArrowDownToLine size={18} />} label={t('rep.inQty')} value={String(purchaseAnalytics.totals.qty)} tone="green" />
            <StatCard icon={<ReceiptText size={18} />} label={t('rep.entriesCol')} value={String(purchaseAnalytics.totals.entries)} tone="slate" />
            <StatCard icon={<UserCheck size={18} />} label={t('rep.supplierCount')} value={String(purchaseAnalytics.totals.suppliers)} tone="blue" />
            <StatCard icon={<Boxes size={18} />} label={t('rep.productCount')} value={String(purchaseAnalytics.totals.products)} tone="amber" />
          </div>

          <div className="grid lg:grid-cols-2 gap-4 items-start">
            <AdminCard
              title={
                <span>
                  {t('rep.supplierWise')}
                  <span className="block text-[11px] font-normal text-[var(--psa-muted)] mt-0.5">{t('rep.pwSub')}</span>
                </span>
              }
              bodyClass="!p-0"
              action={
                purchaseAnalytics.supplierRows.length > 0 ? (
                  <Btn variant="outline" size="sm" onClick={downloadPurchaseCsv} title={t('rep.downloadCsv')}>
                    <Download size={14} />
                    <span className="hidden sm:inline">{t('rep.downloadCsv')}</span>
                  </Btn>
                ) : undefined
              }
            >
              {purchaseAnalytics.supplierRows.length === 0 ? (
                <div className="p-6">
                  <EmptyState icon={<PackageSearch size={22} />} title={t('rep.noData')} />
                </div>
              ) : (
                <div className="overflow-x-auto max-h-[46vh] overflow-y-auto">
                  <table className="w-full min-w-[560px]">
                    <thead className="bg-[var(--psa-hover)] sticky top-0 z-10">
                      <tr>
                        <Th>#</Th>
                        <Th>{t('po.supplier')}</Th>
                        <Th className="text-right">{t('rep.entriesCol')}</Th>
                        <Th className="text-right">{t('prod.qty')}</Th>
                        <Th className="text-right">{t('rep.totalPurchase')}</Th>
                        <Th>{t('rep.lastPurchase')}</Th>
                        <Th className="text-right">{t('rep.productCount')}</Th>
                      </tr>
                    </thead>
                    <tbody>
                      {purchaseAnalytics.supplierRows.map((r, i) => (
                        <tr key={`${r.supplier}-${i}`} className="hover:bg-[var(--psa-row-hover)] transition-colors">
                          <Td className="text-[var(--psa-faint)]">{i + 1}</Td>
                          <Td className="font-semibold text-[var(--psa-sub)]">{r.supplier || t('rep.noSupplier')}</Td>
                          <Td className="text-right tabular-nums text-[var(--psa-muted)]">{r.entries}</Td>
                          <Td className="text-right tabular-nums font-semibold text-[#10B981]">{r.qty}</Td>
                          <Td className="text-right tabular-nums font-semibold text-[var(--psa-ink)]">{fmtMoney(r.value)}</Td>
                          <Td className="text-[var(--psa-muted)] whitespace-nowrap">{r.lastDate ? fmtDate(r.lastDate) : '—'}</Td>
                          <Td className="text-right tabular-nums text-[var(--psa-muted)]">{r.products}</Td>
                        </tr>
                      ))}
                      <tr className="bg-[var(--psa-hover)] font-semibold">
                        <Td />
                        <Td className="font-bold text-[var(--psa-sub)]">{t('bills.grandTotal')}</Td>
                        <Td className="text-right tabular-nums font-bold">{purchaseAnalytics.totals.entries}</Td>
                        <Td className="text-right tabular-nums font-bold text-[#10B981]">{purchaseAnalytics.totals.qty}</Td>
                        <Td className="text-right tabular-nums font-bold">{fmtMoney(purchaseAnalytics.totals.value)}</Td>
                        <Td />
                        <Td className="text-right tabular-nums font-bold">{purchaseAnalytics.totals.products}</Td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              )}
            </AdminCard>

            <AdminCard title={t('rep.productWise')} bodyClass="!p-0">
              {purchaseAnalytics.productRows.length === 0 ? (
                <div className="p-6">
                  <EmptyState icon={<Boxes size={22} />} title={t('rep.noData')} />
                </div>
              ) : (
                <div className="overflow-x-auto max-h-[46vh] overflow-y-auto">
                  <table className="w-full min-w-[420px]">
                    <thead className="bg-[var(--psa-hover)] sticky top-0 z-10">
                      <tr>
                        <Th>#</Th>
                        <Th>{t('prod.name')}</Th>
                        <Th className="text-right">{t('prod.qty')}</Th>
                        <Th className="text-right">{t('rep.totalPurchase')}</Th>
                        <Th className="text-right">{t('rep.supplierCount')}</Th>
                      </tr>
                    </thead>
                    <tbody>
                      {purchaseAnalytics.productRows.slice(0, 20).map((r, i) => (
                        <tr key={r.productId} className="hover:bg-[var(--psa-row-hover)] transition-colors">
                          <Td className="text-[var(--psa-faint)]">{i + 1}</Td>
                          <Td className="font-semibold text-[var(--psa-sub)] max-w-52 truncate">{r.name}</Td>
                          <Td className="text-right tabular-nums font-semibold text-[#10B981]">{r.qty}</Td>
                          <Td className="text-right tabular-nums font-semibold text-[var(--psa-ink)]">{fmtMoney(r.value)}</Td>
                          <Td className="text-right tabular-nums text-[var(--psa-muted)]">{r.suppliers}</Td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </AdminCard>
          </div>

          <div className="grid lg:grid-cols-2 gap-4 items-start">
            <AdminCard title={t('rep.dayWise')} bodyClass="!p-0">
              {purchaseAnalytics.dayRows.length === 0 ? (
                <div className="p-6">
                  <EmptyState icon={<ReceiptText size={22} />} title={t('rep.noData')} />
                </div>
              ) : (
                <div className="overflow-x-auto max-h-[40vh] overflow-y-auto">
                  <table className="w-full min-w-[380px]">
                    <thead className="bg-[var(--psa-hover)] sticky top-0 z-10">
                      <tr>
                        <Th>#</Th>
                        <Th>{t('exp.date')}</Th>
                        <Th className="text-right">{t('rep.entriesCol')}</Th>
                        <Th className="text-right">{t('prod.qty')}</Th>
                        <Th className="text-right">{t('rep.totalPurchase')}</Th>
                      </tr>
                    </thead>
                    <tbody>
                      {purchaseAnalytics.dayRows.map((r, i) => (
                        <tr key={r.date} className="hover:bg-[var(--psa-row-hover)] transition-colors">
                          <Td className="text-[var(--psa-faint)]">{i + 1}</Td>
                          <Td className="font-semibold text-[var(--psa-sub)] whitespace-nowrap">{fmtDate(r.date)}</Td>
                          <Td className="text-right tabular-nums text-[var(--psa-muted)]">{r.entries}</Td>
                          <Td className="text-right tabular-nums font-semibold text-[#10B981]">{r.qty}</Td>
                          <Td className="text-right tabular-nums font-semibold text-[var(--psa-ink)]">{fmtMoney(r.value)}</Td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </AdminCard>

            <AdminCard
              title={
                <span>
                  {t('rep.poWise')}
                  <span className="block text-[11px] font-normal text-[var(--psa-muted)] mt-0.5">{t('rep.allTime')}</span>
                </span>
              }
              bodyClass="!p-0"
            >
              {poRows.length === 0 ? (
                <div className="p-6">
                  <EmptyState icon={<PackageSearch size={22} />} title={t('rep.noData')} />
                </div>
              ) : (
                <div className="overflow-x-auto max-h-[40vh] overflow-y-auto">
                  <table className="w-full min-w-[560px]">
                    <thead className="bg-[var(--psa-hover)] sticky top-0 z-10">
                      <tr>
                        <Th>#</Th>
                        <Th>{t('rep.poNo')}</Th>
                        <Th>{t('po.supplier')}</Th>
                        <Th>{t('rep.status')}</Th>
                        <Th className="text-right">{t('po.orderedCol')}</Th>
                        <Th className="text-right">{t('po.receivedCol')}</Th>
                        <Th className="text-right">{t('po.damagedCol')}</Th>
                        <Th className="text-right">{t('po.statValue')}</Th>
                      </tr>
                    </thead>
                    <tbody>
                      {poRows.slice(0, 30).map((po, i) => (
                        <tr key={po.id} className="hover:bg-[var(--psa-row-hover)] transition-colors">
                          <Td className="text-[var(--psa-faint)]">{i + 1}</Td>
                          <Td className="font-semibold text-[var(--psa-sub)] whitespace-nowrap">{po.poNumber}</Td>
                          <Td className="text-[var(--psa-muted)] max-w-36 truncate">{po.supplier || '—'}</Td>
                          <Td>
                            <Badge tone={poStatusTone(po.status)}>{poStatusLabel(po.status, t)}</Badge>
                          </Td>
                          <Td className="text-right tabular-nums text-[var(--psa-muted)]">{po.totalQty || 0}</Td>
                          <Td className="text-right tabular-nums font-semibold text-[#10B981]">{po.receivedQty || 0}</Td>
                          <Td className={`text-right tabular-nums ${(po.damagedQty || 0) > 0 ? 'font-semibold text-[#F04458]' : 'text-[var(--psa-faint)]'}`}>{po.damagedQty || 0}</Td>
                          <Td className="text-right tabular-nums text-[var(--psa-muted)]">{fmtMoney(po.totalCost || 0)}</Td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </AdminCard>
          </div>

          <AdminCard
            title={
              <span>
                {t('rep.grnWise')}
                <span className="block text-[11px] font-normal text-[var(--psa-muted)] mt-0.5">{t('rep.allTime')}</span>
              </span>
            }
            bodyClass="!p-0"
          >
            {grnRows.length === 0 ? (
              <div className="p-6">
                <EmptyState icon={<PackageSearch size={22} />} title={t('rep.noData')} />
              </div>
            ) : (
              <div className="overflow-x-auto max-h-[46vh] overflow-y-auto">
                <table className="w-full min-w-[680px]">
                  <thead className="bg-[var(--psa-hover)] sticky top-0 z-10">
                    <tr>
                      <Th>#</Th>
                      <Th>{t('rep.grnNo')}</Th>
                      <Th>{t('exp.date')}</Th>
                      <Th>{t('po.supplier')}</Th>
                      <Th>{t('rep.status')}</Th>
                      <Th className="text-right">{t('po.receivedCol')}</Th>
                      <Th className="text-right">{t('po.damagedCol')}</Th>
                      <Th className="text-right">{t('rep.receivedValue')}</Th>
                      <Th>{t('rep.invoiceNo')}</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {grnRows.slice(0, 30).map((g, i) => (
                      <tr key={g.id} className="hover:bg-[var(--psa-row-hover)] transition-colors">
                        <Td className="text-[var(--psa-faint)]">{i + 1}</Td>
                        <Td className="font-semibold text-[var(--psa-sub)] whitespace-nowrap">{g.receiptNumber}</Td>
                        <Td className="text-[var(--psa-muted)] whitespace-nowrap">{fmtDate(String(g.createdAt || '').slice(0, 10))}</Td>
                        <Td className="text-[var(--psa-muted)] max-w-36 truncate">{g.supplier || '—'}</Td>
                        <Td>
                          <Badge tone={g.status === 'confirmed' ? 'green' : 'slate'}>{g.status === 'confirmed' ? t('po.received') : t('po.draft')}</Badge>
                        </Td>
                        <Td className="text-right tabular-nums font-semibold text-[#10B981]">{g.totalReceivedQty || 0}</Td>
                        <Td className={`text-right tabular-nums ${(g.totalDamagedQty || 0) > 0 ? 'font-semibold text-[#F04458]' : 'text-[var(--psa-faint)]'}`}>{g.totalDamagedQty || 0}</Td>
                        <Td className="text-right tabular-nums font-semibold text-[var(--psa-ink)]">{fmtMoney(g.totalCost || 0)}</Td>
                        <Td className="text-[var(--psa-muted)] whitespace-nowrap">{g.invoiceNo || '—'}</Td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </AdminCard>
        </>
      )}

      {/* ── SALES BY STAFF (Master PRD Phase 7, v2.69.0 — createdBy attribution) ── */}
      {tab === 'staffsales' && (
        <>
          <div className="grid grid-cols-2 xl:grid-cols-4 gap-3 mb-4">
            <StatCard icon={<TrendingUp size={18} />} label={t('rep.revenue')} value={fmtMoney(staffSales.totals.revenue)} tone="orange" />
            <StatCard icon={<PiggyBank size={18} />} label={t('rep.totalProfit')} value={fmtMoney(staffSales.totals.profit)} tone={staffSales.totals.profit >= 0 ? 'green' : 'red'} />
            <StatCard icon={<Boxes size={18} />} label={t('prod.qty')} value={String(staffSales.totals.qty)} tone="blue" />
            <StatCard icon={<UserCheck size={18} />} label={t('staff.staffCount')} value={String(staffSales.totals.staff)} tone="slate" />
          </div>
          <AdminCard
            title={
              <span>
                {t('rep.tab.staffsales')}
                <span className="block text-[11px] font-normal text-[var(--psa-muted)] mt-0.5">{t('rep.ssSub')}</span>
              </span>
            }
            bodyClass="!p-0"
            action={
              staffSales.rows.length > 0 ? (
                <Btn variant="outline" size="sm" onClick={downloadStaffSalesCsv} title={t('rep.downloadCsv')}>
                  <Download size={14} />
                  <span className="hidden sm:inline">{t('rep.downloadCsv')}</span>
                </Btn>
              ) : undefined
            }
          >
            {staffSales.rows.length === 0 ? (
              <div className="p-6">
                <EmptyState icon={<UserCheck size={22} />} title={t('rep.noData')} />
              </div>
            ) : (
              <div className="overflow-x-auto max-h-[62vh] overflow-y-auto">
                <table className="w-full min-w-[560px]">
                  <thead className="bg-[var(--psa-hover)] sticky top-0 z-10">
                    <tr>
                      <Th>#</Th>
                      <Th>{t('staff.name')}</Th>
                      <Th className="text-right">{t('rep.salesCount')}</Th>
                      <Th className="text-right">{t('prod.qty')}</Th>
                      <Th className="text-right">{t('rep.revenue')}</Th>
                      <Th className="text-right">{t('rep.totalCost')}</Th>
                      <Th className="text-right">{t('rep.totalProfit')}</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {staffSales.rows.map((r, i) => (
                      <tr key={`${r.name}-${i}`} className="hover:bg-[var(--psa-row-hover)] transition-colors">
                        <Td className="text-[var(--psa-faint)]">{i + 1}</Td>
                        <Td className="font-semibold text-[var(--psa-sub)]">{r.name || '—'}</Td>
                        <Td className="text-right tabular-nums text-[var(--psa-muted)]">{r.salesCount}</Td>
                        <Td className="text-right tabular-nums font-semibold text-[#10B981]">{r.qty}</Td>
                        <Td className="text-right tabular-nums font-semibold text-[var(--psa-ink)]">{fmtMoney(r.revenue)}</Td>
                        <Td className="text-right tabular-nums text-[var(--psa-muted)]">{fmtMoney(r.cost)}</Td>
                        <Td className={`text-right tabular-nums font-semibold ${r.profit >= 0 ? 'text-[#10B981]' : 'text-[#F04458]'}`}>{fmtMoney(r.profit)}</Td>
                      </tr>
                    ))}
                    <tr className="bg-[var(--psa-hover)] font-semibold">
                      <Td />
                      <Td className="font-bold text-[var(--psa-sub)]">{t('bills.grandTotal')}</Td>
                      <Td className="text-right tabular-nums font-bold">{staffSales.totals.salesCount}</Td>
                      <Td className="text-right tabular-nums font-bold text-[#10B981]">{staffSales.totals.qty}</Td>
                      <Td className="text-right tabular-nums font-bold">{fmtMoney(staffSales.totals.revenue)}</Td>
                      <Td className="text-right tabular-nums font-bold">{fmtMoney(staffSales.totals.cost)}</Td>
                      <Td className={`text-right tabular-nums font-bold ${staffSales.totals.profit >= 0 ? 'text-[#10B981]' : 'text-[#F04458]'}`}>{fmtMoney(staffSales.totals.profit)}</Td>
                    </tr>
                  </tbody>
                </table>
              </div>
            )}
          </AdminCard>
        </>
      )}

      {/* ── RETURNS & EXCHANGE ANALYTICS (Master PRD Phase 7, v2.69.0) ── */}
      {tab === 'returns' && (
        <>
          <div className="grid grid-cols-2 xl:grid-cols-4 gap-3 mb-4">
            <StatCard icon={<Undo2 size={18} />} label={t('ret.statCredit')} value={fmtMoney(returnAnalytics.creditTotal)} tone="red" sub={`${t('ret.statReturns')} ${returnAnalytics.kindCounts.return} · ${t('ret.statExchanges')} ${returnAnalytics.kindCounts.exchange}`} />
            <StatCard icon={<Wallet size={18} />} label={t('ret.statRefundCash')} value={fmtMoney(returnAnalytics.refundCashTotal)} tone="amber" />
            <StatCard icon={<ArrowDownToLine size={18} />} label={t('rep.dueSettled')} value={fmtMoney(returnAnalytics.dueCreditTotal)} tone="blue" />
            <StatCard icon={<ArrowLeftRight size={18} />} label={t('rep.exchangeApplied')} value={fmtMoney(returnAnalytics.exchangeCreditTotal)} tone="green" />
          </div>

          <div className="grid lg:grid-cols-2 gap-4 items-start">
            <AdminCard
              title={
                <span>
                  {t('rep.byMethod')}
                  <span className="block text-[11px] font-normal text-[var(--psa-muted)] mt-0.5">{t('rep.retSub')}</span>
                </span>
              }
              bodyClass="!p-0"
              action={
                returnAnalytics.methodRows.length > 0 ? (
                  <Btn variant="outline" size="sm" onClick={downloadReturnsCsv} title={t('rep.downloadCsv')}>
                    <Download size={14} />
                    <span className="hidden sm:inline">{t('rep.downloadCsv')}</span>
                  </Btn>
                ) : undefined
              }
            >
              {returnAnalytics.methodRows.length === 0 ? (
                <div className="p-6">
                  <EmptyState icon={<Undo2 size={22} />} title={t('rep.noData')} />
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[480px]">
                    <thead className="bg-[var(--psa-hover)]">
                      <tr>
                        <Th>#</Th>
                        <Th>{t('ret.colMethod')}</Th>
                        <Th className="text-right">{t('rep.recordsCol')}</Th>
                        <Th className="text-right">{t('ret.statCredit')}</Th>
                        <Th className="text-right">{t('ret.statRefundCash')}</Th>
                        <Th className="text-right">{t('rep.dueSettled')}</Th>
                        <Th className="text-right">{t('rep.exchangeApplied')}</Th>
                      </tr>
                    </thead>
                    <tbody>
                      {returnAnalytics.methodRows.map((m, i) => (
                        <tr key={m.method} className="hover:bg-[var(--psa-row-hover)] transition-colors">
                          <Td className="text-[var(--psa-faint)]">{i + 1}</Td>
                          <Td className="font-semibold text-[var(--psa-sub)]">{refundMethodLabel(m.method, t)}</Td>
                          <Td className="text-right tabular-nums text-[var(--psa-muted)]">{m.count}</Td>
                          <Td className="text-right tabular-nums font-semibold text-[#F04458]">{fmtMoney(m.credit)}</Td>
                          <Td className="text-right tabular-nums font-semibold text-[#B45309]">{fmtMoney(m.cashBack)}</Td>
                          <Td className="text-right tabular-nums text-[var(--psa-muted)]">{fmtMoney(m.dueCredit)}</Td>
                          <Td className="text-right tabular-nums text-[var(--psa-muted)]">{fmtMoney(m.exchangeCredit)}</Td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              {periodReturns.length > 0 && (
                <div className="flex flex-wrap gap-1.5 px-4 pb-4 pt-3">
                  <Badge tone="slate">{t('ret.condGood')}: {returnAnalytics.conditionCounts.good}</Badge>
                  <Badge tone="orange">{t('ret.condDamaged')}: {returnAnalytics.conditionCounts.damaged}</Badge>
                  <Badge tone="amber">{t('ret.condDefective')}: {returnAnalytics.conditionCounts.defective}</Badge>
                </div>
              )}
            </AdminCard>

            <AdminCard title={t('rep.topReturned')} bodyClass="!p-0">
              {returnAnalytics.productRows.length === 0 ? (
                <div className="p-6">
                  <EmptyState icon={<Boxes size={22} />} title={t('rep.noData')} />
                </div>
              ) : (
                <div className="overflow-x-auto max-h-[46vh] overflow-y-auto">
                  <table className="w-full min-w-[380px]">
                    <thead className="bg-[var(--psa-hover)] sticky top-0 z-10">
                      <tr>
                        <Th>#</Th>
                        <Th>{t('prod.name')}</Th>
                        <Th className="text-right">{t('prod.qty')}</Th>
                        <Th className="text-right">{t('ret.statCredit')}</Th>
                      </tr>
                    </thead>
                    <tbody>
                      {returnAnalytics.productRows.map((r, i) => (
                        <tr key={r.productId} className="hover:bg-[var(--psa-row-hover)] transition-colors">
                          <Td className="text-[var(--psa-faint)]">{i + 1}</Td>
                          <Td className="font-semibold text-[var(--psa-sub)] max-w-52 truncate">{r.name}</Td>
                          <Td className="text-right tabular-nums font-semibold text-[#F04458]">{r.qty}</Td>
                          <Td className="text-right tabular-nums text-[var(--psa-muted)]">{fmtMoney(r.credit)}</Td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </AdminCard>
          </div>

          <div className="grid lg:grid-cols-2 gap-4 items-start">
            <AdminCard title={t('rep.byReason')} bodyClass="!p-0">
              {returnAnalytics.reasonRows.length === 0 ? (
                <div className="p-6">
                  <EmptyState icon={<ReceiptText size={22} />} title={t('rep.noData')} />
                </div>
              ) : (
                <div className="overflow-x-auto max-h-[40vh] overflow-y-auto">
                  <table className="w-full min-w-[380px]">
                    <thead className="bg-[var(--psa-hover)] sticky top-0 z-10">
                      <tr>
                        <Th>#</Th>
                        <Th>{t('dmg.reason')}</Th>
                        <Th className="text-right">{t('rep.recordsCol')}</Th>
                        <Th className="text-right">{t('prod.qty')}</Th>
                        <Th className="text-right">{t('ret.statCredit')}</Th>
                      </tr>
                    </thead>
                    <tbody>
                      {returnAnalytics.reasonRows.map((r, i) => (
                        <tr key={`${r.reason}-${i}`} className="hover:bg-[var(--psa-row-hover)] transition-colors">
                          <Td className="text-[var(--psa-faint)]">{i + 1}</Td>
                          <Td className="font-semibold text-[var(--psa-sub)] max-w-52 truncate">{r.reason}</Td>
                          <Td className="text-right tabular-nums text-[var(--psa-muted)]">{r.count}</Td>
                          <Td className="text-right tabular-nums text-[#F04458] font-semibold">{r.qty}</Td>
                          <Td className="text-right tabular-nums text-[var(--psa-muted)]">{fmtMoney(r.credit)}</Td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </AdminCard>

            <AdminCard title={t('rep.recentRecords')} bodyClass="!p-0">
              {periodReturns.length === 0 ? (
                <div className="p-6">
                  <EmptyState icon={<Undo2 size={22} />} title={t('rep.noData')} />
                </div>
              ) : (
                <div className="overflow-x-auto max-h-[40vh] overflow-y-auto">
                  <table className="w-full min-w-[560px]">
                    <thead className="bg-[var(--psa-hover)] sticky top-0 z-10">
                      <tr>
                        <Th>{t('ret.colNumber')}</Th>
                        <Th>{t('exp.date')}</Th>
                        <Th>{t('rep.kindCol')}</Th>
                        <Th>{t('ret.colBill')}</Th>
                        <Th className="text-right">{t('ret.colCredit')}</Th>
                        <Th className="text-right">{t('ret.colCash')}</Th>
                      </tr>
                    </thead>
                    <tbody>
                      {periodReturns.slice(0, 20).map((r) => (
                        <tr key={r.id} className="hover:bg-[var(--psa-row-hover)] transition-colors">
                          <Td className="font-semibold text-[var(--psa-sub)] whitespace-nowrap">{r.number}</Td>
                          <Td className="text-[var(--psa-muted)] whitespace-nowrap">{fmtDate(dayOfIsoLocal(r.createdAt || ''))}</Td>
                          <Td>
                            <Badge tone={r.kind === 'exchange' ? 'amber' : 'orange'}>{r.kind === 'exchange' ? t('ret.kindExchange') : t('ret.kindReturn')}</Badge>
                          </Td>
                          <Td className="text-[var(--psa-muted)] whitespace-nowrap">{r.billNumber || '—'}</Td>
                          <Td className="text-right tabular-nums font-semibold text-[#F04458]">{fmtMoney(r.refundTotal || 0)}</Td>
                          <Td className="text-right tabular-nums text-[#B45309]">{fmtMoney(r.refundCash || 0)}</Td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </AdminCard>
          </div>
        </>
      )}

      {/* ── DAMAGED / QUARANTINE REPORT (Master PRD Phase 7, v2.69.0 — R4 state) ── */}
      {tab === 'damagedrep' && (
        <>
          <div className="grid grid-cols-2 xl:grid-cols-4 gap-3 mb-4">
            <StatCard icon={<PackageOpen size={18} />} label={t('dmg.statUnits')} value={String(dmgRep?.totalDamagedQty ?? 0)} tone="red" />
            <StatCard icon={<Boxes size={18} />} label={t('dmg.statProducts')} value={String(dmgRep?.damagedProducts.length ?? 0)} tone="amber" />
            <StatCard icon={<Wallet size={18} />} label={t('dmg.statValue')} value={fmtMoney(dmgRep?.damagedValue ?? 0)} tone="orange" />
            <StatCard icon={<ReceiptText size={18} />} label={t('dmg.statWriteOffs')} value={String(dmgRep?.kindCounts?.writeoff ?? 0)} tone="slate" />
          </div>

          <div className="grid lg:grid-cols-3 gap-4 items-start">
            <AdminCard
              title={t('rep.byKind')}
              bodyClass="!p-0"
              action={
                (dmgRep?.totalDamagedQty ?? 0) > 0 || (dmgRep?.recentMovements.length ?? 0) > 0 ? (
                  <Btn variant="outline" size="sm" onClick={downloadDamagedCsv} title={t('rep.downloadCsv')}>
                    <Download size={14} />
                    <span className="hidden sm:inline">{t('rep.downloadCsv')}</span>
                  </Btn>
                ) : undefined
              }
            >
              {(() => {
                const kinds: DamagedMovementKind[] = ['to_damaged', 'restore', 'writeoff', 'receiving_damaged', 'return_damaged'];
                const total = kinds.reduce((s, k) => s + (dmgRep?.kindCounts?.[k] ?? 0), 0);
                if (total === 0) {
                  return (
                    <div className="p-6">
                      <EmptyState icon={<PackageOpen size={22} />} title={t('dmg.empty')} />
                    </div>
                  );
                }
                return (
                  <table className="w-full">
                    <tbody>
                      {kinds.map((k) => (
                        <tr key={k} className="hover:bg-[var(--psa-row-hover)] transition-colors">
                          <Td className="font-semibold text-[var(--psa-sub)]">{dmgKindLabel(k, t)}</Td>
                          <Td className="text-right tabular-nums font-bold text-[var(--psa-ink)]">{dmgRep?.kindCounts?.[k] ?? 0}</Td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                );
              })()}
            </AdminCard>

            <AdminCard title={t('dmg.colProduct')} className="lg:col-span-2" bodyClass="!p-0">
              {(dmgRep?.damagedProducts.length ?? 0) === 0 ? (
                <div className="p-6">
                  <EmptyState icon={<PackageOpen size={22} />} title={t('dmg.empty')} body={t('dmg.emptyHint')} />
                </div>
              ) : (
                <div className="overflow-x-auto max-h-[46vh] overflow-y-auto">
                  <table className="w-full min-w-[520px]">
                    <thead className="bg-[var(--psa-hover)] sticky top-0 z-10">
                      <tr>
                        <Th>#</Th>
                        <Th>{t('prod.name')}</Th>
                        <Th>{t('prod.category')}</Th>
                        <Th className="text-right">{t('dmg.colGood')}</Th>
                        <Th className="text-right">{t('dmg.colDamaged')}</Th>
                        <Th className="text-right">{t('dmg.colValue')}</Th>
                      </tr>
                    </thead>
                    <tbody>
                      {(dmgRep?.damagedProducts || []).map((p, i) => (
                        <tr key={p.id} className="hover:bg-[var(--psa-row-hover)] transition-colors">
                          <Td className="text-[var(--psa-faint)]">{i + 1}</Td>
                          <Td className="font-semibold text-[var(--psa-sub)] max-w-48 truncate">{p.name}</Td>
                          <Td className="text-[var(--psa-muted)]">{p.categoryName || '—'}</Td>
                          <Td className="text-right tabular-nums text-[#10B981]">{p.quantity || 0}</Td>
                          <Td className="text-right tabular-nums font-bold text-[#F04458]">{p.damagedQty || 0}</Td>
                          <Td className="text-right tabular-nums text-[var(--psa-muted)]">{fmtMoney((p.damagedQty || 0) * (p.purchasePrice || 0))}</Td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </AdminCard>
          </div>

          <AdminCard title={t('dmg.movementsTitle')} bodyClass="!p-0">
            {(dmgRep?.recentMovements.length ?? 0) === 0 ? (
              <div className="p-6">
                <EmptyState icon={<PackageOpen size={22} />} title={t('dmg.empty')} />
              </div>
            ) : (
              <div className="overflow-x-auto max-h-[46vh] overflow-y-auto">
                <table className="w-full min-w-[560px]">
                  <thead className="bg-[var(--psa-hover)] sticky top-0 z-10">
                    <tr>
                      <Th>{t('exp.date')}</Th>
                      <Th>{t('prod.name')}</Th>
                      <Th>{t('rep.kindCol')}</Th>
                      <Th className="text-right">{t('prod.qty')}</Th>
                      <Th>{t('dmg.prevNew')}</Th>
                      <Th>{t('dmg.reason')}</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {(dmgRep?.recentMovements || []).map((m) => (
                      <tr key={m.id} className="hover:bg-[var(--psa-row-hover)] transition-colors">
                        <Td className="text-[var(--psa-muted)] whitespace-nowrap">{fmtDate(String(m.createdAt || '').slice(0, 10))}</Td>
                        <Td className="font-semibold text-[var(--psa-sub)] max-w-44 truncate">{m.productName || '—'}</Td>
                        <Td>
                          <Badge tone={m.kind === 'restore' ? 'green' : m.kind === 'writeoff' ? 'red' : 'amber'}>{dmgKindLabel(m.kind, t)}</Badge>
                        </Td>
                        <Td className="text-right tabular-nums font-semibold">{m.quantity || 0}</Td>
                        <Td className="text-[var(--psa-muted)] tabular-nums whitespace-nowrap">{m.previousDamaged}→{m.newDamaged}</Td>
                        <Td className="text-[var(--psa-muted)] max-w-40 truncate">{m.reason || m.note || '—'}</Td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </AdminCard>
        </>
      )}
    </div>
  );
}
