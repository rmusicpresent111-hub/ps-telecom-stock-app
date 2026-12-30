'use client';

/**
 * Admin Dashboard — Midnight Navy premium overview (v2.51.0 redesign):
 * gradient hero banner, five real-data summary cards (animated money),
 * sales overview chart with 7D/30D/90D presets, stock-distribution donut,
 * quick-actions grid, category stock bars, low-stock alerts with product
 * thumbnails, recent bills.
 *
 * PRESERVED 1:1 from earlier versions (zero feature loss):
 *  - every card keeps its data source and navigation target
 *  - the Today's Profit card still opens the v2.50.0 day-wise profit
 *    drill-down modal (ProfitDayModal below, untouched)
 *  - Cash in Hand still links to the Cash Book (v2.20.0)
 *  - charts read the same canonical sale/profit definitions — no dummy data
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import { useReducedMotion } from 'framer-motion';
import {
  Boxes,
  TrendingUp,
  Wallet,
  AlertTriangle,
  PackageX,
  PackageOpen,
  ArrowRight,
  ShoppingCart,
  PiggyBank,
  Banknote,
  ArrowLeftRight,
  ArrowDownToLine,
  ArrowUpFromLine,
  ChevronDown,
  Package,
  Sparkles,
  Wrench,
  Plus,
  Users,
  Coins,
  BarChart3,
  Tags,
  Undo2,
  ShoppingBag,
} from 'lucide-react';
import {
  ComposedChart,
  Bar,
  Line,
  XAxis,
  YAxis,
  Tooltip as RTooltip,
  ResponsiveContainer,
  Cell,
  PieChart,
  Pie,
} from 'recharts';
import {
  getDashboardOffline,
  getInventoryDashboardOffline,
  getCashBookOffline,
  getDueEntriesOffline,
  dueEntryOutstanding,
  getTransactionsOffline,
  getProductsOffline,
  getCategoriesOffline,
  getServiceTransactionsOffline,
  getExtraIncomeOffline,
  isRevenueSale,
  localDateStr,
  listLabelJobsOffline,
  getReturnsSummaryOffline,
} from '@/lib/offline-service';
import type { CashBook, InventoryDashboardData } from '@/lib/offline-service';
import type { DueEntry, Transaction, Product, Category, ServiceTransaction, ExtraIncome, LabelJob, ReturnsSummaryData } from '@/lib/types';
import { DEFAULT_USER_ID } from '@/lib/local-auth';
import { useAdminStore, type AdminSection } from '@/store/adminStore';
// v2.75.0 — hero banner: scanner-device detection chip (any USB/Bluetooth
// gun plugged into the PC lights it up on every burst).
import { onDeviceScan } from '@/lib/scanner-service';
import { ta, taf } from '@/lib/admin-i18n';
import { useAdminDataTick } from './useAdminData';
import { loadCached } from './adminCache';
import { AdminCard, StatCard, Badge, Btn, Modal, Spinner, fmtMoney, EmptyState } from './admin-ui';
import type { Bill } from '@/lib/types';

type Dashboard = Awaited<ReturnType<typeof getDashboardOffline>>;

/** Midnight Navy chart palette — blue/purple/cyan family + accents. */
const CHART_COLORS = ['#258BFF', '#813CFF', '#12C8D8', '#FF9B35', '#10B981', '#1769FF', '#F04458'] as const;

type SalesPoint = { label: string; sales: number; profit: number };

/** Animated rupee amount (count-up on mount; honours prefers-reduced-motion). */
function Money({ value, className }: { value: number; className?: string }) {
  const reduce = useReducedMotion();
  const [shown, setShown] = useState(0);
  useEffect(() => {
    let raf = 0;
    const t0 = performance.now();
    const dur = reduce ? 0 : 650;
    const tick = (now: number) => {
      const p = dur === 0 ? 1 : Math.min(1, (now - t0) / dur);
      setShown(value * (1 - Math.pow(1 - p, 3)));
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value, reduce]);
  return <span className={className}>{fmtMoney(shown)}</span>;
}

/** Small product thumbnail (preset photo / data-URI avatar / emoji / letter). */
function ProductThumb({ image, name }: { image?: string; name: string }) {
  const raw = (image || '').trim();
  // v2.53.0 — accept blob: URLs too (parity with isImageSrc in AdminCategories:
  // imported/restored products can carry blob refs; they fell back to the
  // letter tile instead of rendering).
  if (raw.startsWith('/') || raw.startsWith('data:image/') || raw.startsWith('blob:') || /^https?:\/\//i.test(raw)) {
    return (
      <span className="w-9 h-9 rounded-lg overflow-hidden bg-[var(--psa-soft-slate)] flex items-center justify-center shrink-0" aria-hidden>
        <img src={raw} alt="" className="w-full h-full object-cover" loading="lazy" />
      </span>
    );
  }
  if (raw && raw.length <= 8) {
    return (
      <span className="w-9 h-9 rounded-lg bg-[var(--psa-soft-slate)] flex items-center justify-center text-base shrink-0" aria-hidden>
        {raw}
      </span>
    );
  }
  return (
    <span className="w-9 h-9 rounded-lg bg-[var(--psa-soft-slate)] flex items-center justify-center text-xs font-black text-[#1769FF] shrink-0" aria-hidden>
      {name.trim().charAt(0) || '•'}
    </span>
  );
}

/** Quick-action tiles — every action routes to an EXISTING module. */
const QUICK_ACTIONS: {
  labelKey: string;
  icon: React.ComponentType<{ size?: number | string; className?: string }>;
  grad: string;
  go?: AdminSection;
  sell?: boolean;
}[] = [
  { labelKey: 'hero.createSale', icon: ShoppingCart, grad: 'psa-grad-primary', sell: true },
  { labelKey: 'hero.addProduct', icon: Package, grad: 'bg-gradient-to-br from-[#258BFF] to-[#12C8D8]', go: 'products' },
  { labelKey: 'nav.cash', icon: Banknote, grad: 'bg-gradient-to-br from-[#10B981] to-[#12C8D8]', go: 'cash' },
  { labelKey: 'nav.due', icon: Wallet, grad: 'bg-gradient-to-br from-[#FF9B35] to-[#F04458]', go: 'due' },
  { labelKey: 'nav.parties', icon: Users, grad: 'bg-gradient-to-br from-[#813CFF] to-[#258BFF]', go: 'parties' },
  { labelKey: 'nav.expenses', icon: Coins, grad: 'bg-gradient-to-br from-[#F04458] to-[#FF9B35]', go: 'expenses' },
  { labelKey: 'nav.extraincome', icon: PiggyBank, grad: 'bg-gradient-to-br from-[#12C8D8] to-[#1769FF]', go: 'extraincome' },
  { labelKey: 'nav.reports', icon: BarChart3, grad: 'psa-grad-primary', go: 'reports' },
];

/**
 * v2.75.0 — scanner-device detection chip (hero banner, owner order:
 * “webpage jeno scanner detact kore”). The admin shell holds keyboard-wedge
 * capture for the whole session, so ANY USB/Bluetooth scanner attached to
 * the PC is detected everywhere; this chip proves it visually — green pulse
 * for a few seconds after each hardware burst, steady "ready" otherwise.
 */
function ScannerChip() {
  const lang = useAdminStore((s) => s.language);
  const [flash, setFlash] = useState(false);
  const timerRef = useRef<number | null>(null);
  useEffect(() => {
    const off = onDeviceScan(() => {
      setFlash(true);
      if (timerRef.current) window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => setFlash(false), 6000);
    });
    return () => {
      off();
      if (timerRef.current) window.clearTimeout(timerRef.current);
    };
  }, []);
  return (
    <span
      data-testid="hero-scanner-chip"
      title={ta('cart.scannerHint', lang)}
      className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[11px] font-bold border transition-colors ${
        flash
          ? 'bg-[#10B981]/20 border-[#10B981]/50 text-[#5EEAD4]'
          : 'bg-white/10 border-white/15 text-[#BFE0FF]'
      }`}
    >
      <span className="relative flex w-2 h-2">
        {flash && <span className="absolute inline-flex w-full h-full rounded-full bg-[#10B981] opacity-60 animate-ping" />}
        <span className={`relative inline-flex w-2 h-2 rounded-full ${flash ? 'bg-[#10B981]' : 'bg-[#5EA0FF]'}`} />
      </span>
      {flash ? ta('cart.scannerDetected', lang) : ta('cart.scannerReady', lang)}
    </span>
  );
}

export default function AdminDashboard({
  goSection,
  onQuickSell,
  onOpenCart,
  cartCount = 0,
}: {
  goSection: (s: AdminSection) => void;
  onQuickSell: () => void;
  /** v2.75.0 — hero cart button: opens the cart view straight onto checkout. */
  onOpenCart?: () => void;
  /** v2.75.0 — pending cart lines for the hero cart badge. */
  cartCount?: number;
}) {
  const lang = useAdminStore((s) => s.language);
  const dark = useAdminStore((s) => s.theme === 'dark');
  const t = (k: string) => ta(k, lang);
  const tick = useAdminDataTick();

  const [data, setData] = useState<Dashboard | null>(null);
  const [bills, setBills] = useState<Bill[]>([]);
  const [cash, setCash] = useState<CashBook | null>(null);
  // v2.62.0 PRD Phase 9 — Inventory Today aggregate (qty/movement/OOS/activities)
  const [inv, setInv] = useState<InventoryDashboardData | null>(null);
  // v2.44.0 — standalone due entries count into the To Collect total
  const [dueEntries, setDueEntries] = useState<DueEntry[]>([]);
  // v2.48.0 — Today's Profit card taps open a day-wise profit breakdown
  const [profitOpen, setProfitOpen] = useState(false);
  // v2.51.0 — range presets + real rows for the sales chart + donut
  const [range, setRange] = useState<7 | 30 | 90>(7);
  const [products, setProducts] = useState<Product[]>([]);
  const [txns, setTxns] = useState<Transaction[]>([]);
  const [catMap, setCatMap] = useState<Map<string, Category>>(new Map());
  // v2.53.0 — extra income rides into the 30/90D profit line so the chart's
  // definition matches the 7D overview (getDashboardOffline folds extra
  // income into saleOverview[].profit) and the Today's Profit card.
  const [extraByDay, setExtraByDay] = useState<Map<string, number>>(new Map());
  // v2.69.0 Master PRD Phase 7 — today's purchase + label jobs + returns tiles
  const [labelJobs, setLabelJobs] = useState<LabelJob[]>([]);
  const [retSummary, setRetSummary] = useState<ReturnsSummaryData | null>(null);

  useEffect(() => {
    let alive = true;
    (async () => {
      const svc = await import('@/lib/offline-service');
      const [d, b, c, de, p, tx, cats, extras, iv, lj, rs] = await Promise.all([
        loadCached('admin:dashboard', () => svc.getDashboardOffline(DEFAULT_USER_ID)),
        svc.getBillsOffline(DEFAULT_USER_ID),
        loadCached('admin:cashbook', () => svc.getCashBookOffline(DEFAULT_USER_ID)),
        svc.getDueEntriesOffline(DEFAULT_USER_ID),
        svc.getProductsOffline(DEFAULT_USER_ID),
        svc.getTransactionsOffline(DEFAULT_USER_ID),
        svc.getCategoriesOffline(DEFAULT_USER_ID),
        svc.getExtraIncomeOffline(DEFAULT_USER_ID),
        loadCached('admin:invDash', () => svc.getInventoryDashboardOffline(DEFAULT_USER_ID)),
        // v2.69.0 PRD Phase 7 — pending label jobs + today's returns feeds
        svc.listLabelJobsOffline(DEFAULT_USER_ID),
        svc.getReturnsSummaryOffline(DEFAULT_USER_ID),
      ]);
      if (!alive) return;
      setData(d);
      setBills(b);
      setCash(c);
      setDueEntries(de);
      setProducts(p as Product[]);
      setTxns(tx as Transaction[]);
      setCatMap(new Map((cats as Category[]).map((x) => [x.id, x])));
      setInv(iv);
      setLabelJobs(lj);
      setRetSummary(rs);
      const em = new Map<string, number>();
      for (const ex of extras as ExtraIncome[]) {
        const key = String(ex.date || '').slice(0, 10);
        if (!key) continue;
        em.set(key, (em.get(key) || 0) + (Number(ex.amount) || 0));
      }
      setExtraByDay(em);
    })().catch((err) => {
      // v2.35.0 audit: a transient IndexedDB failure must not become an
      // unhandled rejection with a permanent skeleton — the next tick retries.
      if (alive) console.warn('admin dashboard load failed:', (err as Error)?.message);
    });
    return () => {
      alive = false;
    };
  }, [tick]);

  const prodCost = useMemo(() => {
    const m = new Map<string, number>();
    for (const p of products) m.set(p.id, Number(p.purchasePrice || 0));
    return m;
  }, [products]);

  // v2.69.0 PRD Phase 7 — today's PURCHASE money card (the money side of
  // todayIn: Σ today's STOCK_IN rows = GRN receiving + manual stock-in), the
  // canonical purchase feed. Label-job queue + today's returns summaries
  // come straight from their Phase-3/Phase-6 stores.
  const todayPurchase = useMemo(() => {
    const today = localDateStr();
    let entries = 0;
    let qty = 0;
    let value = 0;
    for (const t of txns) {
      if (t.type !== 'STOCK_IN') continue;
      if (String(t.date || '').slice(0, 10) !== today) continue;
      entries += 1;
      qty += Math.max(0, Math.floor(Number(t.quantity) || 0));
      value += Number(t.totalAmount) || 0;
    }
    return { entries, qty, value };
  }, [txns]);

  const labelQueue = useMemo(() => {
    let pending = 0;
    let printed = 0;
    let verified = 0;
    for (const j of labelJobs) {
      if (j.status === 'pending') pending += 1;
      else if (j.status === 'printed') printed += 1;
      else if (j.status === 'verified') verified += 1;
    }
    return { pending, printed, verified };
  }, [labelJobs]);

  /** 30/90-day daily buckets — SAME canonical sale/profit definitions as the
   *  7-day overview (revenue sales only; profit = total − qty × cost + extra
   *  income, matching getDashboardOffline's saleOverview and the profit card). */
  const rangeOverview = useMemo<SalesPoint[]>(() => {
    if (range === 7) return (data?.saleOverview || []) as SalesPoint[];
    const byDay = new Map<string, { sales: number; profit: number }>();
    for (let i = range - 1; i >= 0; i--) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      byDay.set(localDateStr(d), { sales: 0, profit: 0 });
    }
    for (const tx of txns) {
      if (!isRevenueSale(tx)) continue;
      // v2.53.0 audit — tx.date is already a local YYYY-MM-DD string (legacy
      // rows normalized by localTxnsToTransactions); the old Date round-trip
      // parsed it as UTC midnight and shifted the bucket a day back in any
      // UTC-negative timezone (IST unaffected, but wrong elsewhere).
      const key = String(tx.date || '').slice(0, 10);
      const e = byDay.get(key);
      if (!e) continue;
      const amount = Number(tx.totalAmount || 0);
      e.sales += amount;
      e.profit += amount - (tx.quantity || 0) * (tx.product?.purchasePrice ?? prodCost.get(tx.productId) ?? 0);
    }
    // v2.53.0 audit fix — the 30/90D profit line silently OMITTED extra
    // income while the 7D branch (saleOverview) and the profit card include
    // it: flipping the preset changed the same day's profit. Fold it in.
    for (const [key, amt] of extraByDay) {
      const e = byDay.get(key);
      if (e) e.profit += amt;
    }
    return Array.from(byDay.entries()).map(([date, v]) => {
      const d = new Date(`${date}T00:00:00`);
      const label = Number.isNaN(d.getTime())
        ? date
        // v2.52.0 audit — both range branches were identical (dead ternary);
        // every range now collapses to day+month, nothing else changed.
        : d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' });
      return { label, sales: v.sales, profit: v.profit };
    });
  }, [range, data, txns, prodCost, extraByDay]);

  /** Stock distribution (real inventory counts). */
  const stockDist = useMemo(() => {
    let inStock = 0;
    let low = 0;
    let out = 0;
    for (const p of products) {
      const q = Number(p.quantity || 0);
      if (q <= 0) out++;
      else if (q <= Number(p.lowStockThreshold || 0)) low++;
      else inStock++;
    }
    return [
      { key: 'in', label: t('stock.in'), value: inStock, color: '#10B981' },
      { key: 'low', label: t('stock.low'), value: low, color: '#FF9B35' },
      { key: 'out', label: t('stock.out'), value: out, color: '#F04458' },
    ];
  }, [products, lang]);

  if (!data) {
    return (
      <div className="space-y-4">
        <div className="h-36 bg-[var(--psa-card)] rounded-2xl border border-[var(--psa-border)] animate-pulse" />
        <div className="grid grid-cols-2 xl:grid-cols-5 gap-3 animate-pulse">
          {Array.from({ length: 10 }).map((_, i) => (
            <div key={i} className="h-20 bg-[var(--psa-card)] rounded-xl border border-[var(--psa-border)]" />
          ))}
        </div>
      </div>
    );
  }

  const { stats, stockOverview, lowStockProducts, todayProfit, saleOverview } = data;
  const saleToday = saleOverview[6]?.sales || 0;
  const maxCatValue = Math.max(1, ...stockOverview.map((s) => s.value));
  // v2.54.0 audit — legacy/cloud rows can lack `date`; a bare .localeCompare
  // on undefined crashed the whole dashboard render.
  const recentBills = [...bills]
    .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')))
    .slice(0, 8);

  // v2.44.0 — To Collect sub line now splits the combined total: stats.totalDue
  // ALREADY = bill dues + বাকি এন্ট্রি outstanding (v2.37.0), so the value needs
  // no recomputation — adding entries again would double-count.
  const billDueCount = bills.filter((b) => (b.dueAmount || 0) > 0.009).length;
  const openEntryCount = dueEntries.filter((e) => dueEntryOutstanding(e) > 0.009).length;

  const fade = (delay: number): React.CSSProperties => ({ animationDelay: `${delay}s` });

  return (
    <div className="space-y-4">
      {/* ── hero banner (v2.51.0) ── */}
      <div className="psa-hero rounded-3xl px-5 sm:px-7 py-6 sm:py-7 text-white psa-fade-up">
        <div className="relative z-10 flex flex-wrap items-center justify-between gap-4">
          <div className="min-w-0">
            <span className="psa-hero-chip inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-bold text-[#BFE0FF]">
              <Sparkles size={12} />
              {t('hero.todayBadge')} ·{' '}
              {new Date().toLocaleDateString('en-IN', { day: '2-digit', month: 'long', year: 'numeric' })}
            </span>
            <h2 className="text-xl sm:text-2xl font-black mt-3 tracking-tight">
              {t('hero.welcome')} <span className="text-[#8FC3FF]">PS TELECOM</span>
            </h2>
            <p className="text-[13px] text-white/70 mt-1">{t('hero.sub')}</p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            {/* v2.75.0 — BIG shopping-cart button (owner order: “hero banner e ekta
                shopping kart symbol bao size ta ektu boro korbe”). Clicking it opens
                the cart with the scan-added / cart-added products and the checkout →
                sellout flow (nothing else in between). */}
            <button
              type="button"
              onClick={onOpenCart}
              data-testid="hero-cart-btn"
              title={t('cart.title')}
              aria-label={t('cart.title')}
              className="relative w-16 h-16 sm:w-[4.75rem] sm:h-[4.75rem] rounded-2xl psa-grad-primary psa-glow-blue text-white flex flex-col items-center justify-center gap-0.5 hover:brightness-110 hover:scale-105 active:scale-95 transition-all shrink-0"
            >
              <ShoppingCart size={32} strokeWidth={2.2} />
              <span className="text-[9px] font-black uppercase tracking-wider opacity-90">{t('cart.title')}</span>
              {cartCount > 0 && (
                <span
                  data-testid="hero-cart-badge"
                  className="absolute -top-2 -right-2 min-w-[1.5rem] h-6 px-1.5 rounded-full bg-[#FF9B35] text-white text-[11px] font-black flex items-center justify-center shadow-[0_2px_8px_rgba(255,155,53,0.5)] border-2 border-[#0b2a63]"
                >
                  {cartCount}
                </span>
              )}
            </button>
            {/* v2.75.0 — scanner-device detection chip (green pulse on any gun burst) */}
            <ScannerChip />
            <button
              type="button"
              onClick={() => goSection('products')}
              className="inline-flex items-center gap-1.5 h-10 px-4 rounded-xl psa-hero-chip text-sm font-bold text-white hover:bg-white/20 transition-colors"
            >
              <Plus size={15} /> {t('hero.addProduct')}
            </button>
            <button
              type="button"
              onClick={onQuickSell}
              className="inline-flex items-center gap-1.5 h-10 px-4 rounded-xl psa-grad-primary psa-glow-blue text-sm font-bold text-white hover:brightness-110 active:scale-[0.98] transition-all"
            >
              <ShoppingCart size={15} /> {t('hero.createSale')}
            </button>
          </div>
        </div>
      </div>

      {/* ── summary cards (same data + taps as before, new design) ── */}
      <div className="grid grid-cols-2 xl:grid-cols-5 gap-3 psa-fade-up" style={fade(0.06)}>
        <StatCard
          icon={<Banknote size={20} />}
          label={t('dash.cashInHand')}
          value={<Money value={cash?.balance ?? 0} />}
          tone="green"
          sub={cash ? `+${fmtMoney(cash.todayIn)} / −${fmtMoney(cash.todayOut)}` : undefined}
          onClick={() => goSection('cash')}
        />
        <StatCard
          icon={<Boxes size={20} />}
          label={t('dash.stockValue')}
          value={<Money value={stats.stockValue} />}
          tone="blue"
          sub={`${stats.totalItems} ${t('dash.totalItems').toLowerCase()}`}
          onClick={() => goSection('products')}
        />
        <StatCard
          icon={<TrendingUp size={20} />}
          label={t('dash.todaySale')}
          value={<Money value={saleToday} />}
          tone="orange"
          sub={`${stats.todayTransactions} ${t('nav.bills').toLowerCase()}`}
        />
        <StatCard
          icon={<PiggyBank size={20} />}
          label={t('dash.todayProfit')}
          value={<Money value={todayProfit} />}
          tone="amber"
          onClick={() => setProfitOpen(true)}
        />
        <StatCard
          icon={<Wallet size={20} />}
          label={t('dash.toCollect')}
          value={<Money value={stats.totalDue} />}
          tone="red"
          sub={taf('dash.toCollectSub', lang, { bills: billDueCount, entries: openEntryCount })}
          onClick={() => goSection('due')}
        />
      </div>

      {/* ── v2.62.0 PRD Phase 9 — Inventory Today: qty, movement, OOS ── */}
      <AdminCard
        className="psa-fade-up"
        title={
          <span className="flex items-center gap-2">
            <Boxes size={16} className="text-[#12C8D8]" />
            {t('dash.invToday')}
          </span>
        }
        action={
          <button
            onClick={() => goSection('reports')}
            className="text-xs font-semibold text-[#1769FF] hover:underline flex items-center gap-0.5"
          >
            {t('rep.tab.inventory')} <ArrowRight size={12} />
          </button>
        }
      >
        <div className="grid grid-cols-2 xl:grid-cols-4 gap-2.5">
          <button
            type="button"
            onClick={() => goSection('products')}
            className="flex items-center gap-3 rounded-xl border border-[var(--psa-border)] bg-[var(--psa-card)] px-3 py-3 text-left psa-lift"
          >
            <span className="w-9 h-9 rounded-lg bg-gradient-to-br from-[#258BFF] to-[#12C8D8] text-white flex items-center justify-center shrink-0" aria-hidden>
              <Boxes size={16} />
            </span>
            <span className="min-w-0">
              <span className="block text-lg font-black tabular-nums text-[var(--psa-ink)] leading-tight">{inv?.totalQty ?? 0}</span>
              <span className="block text-[11px] font-semibold text-[var(--psa-muted)] truncate">{t('dash.totalQty')}</span>
              <span className="block text-[10px] text-[var(--psa-faint)] truncate">{taf('dash.totalQtySub', lang, { items: inv?.totalItems ?? 0 })}</span>
            </span>
          </button>
          <button
            type="button"
            onClick={() => goSection('reports')}
            className="flex items-center gap-3 rounded-xl border border-[var(--psa-border)] bg-[var(--psa-card)] px-3 py-3 text-left psa-lift"
          >
            <span className="w-9 h-9 rounded-lg bg-gradient-to-br from-[#10B981] to-[#12C8D8] text-white flex items-center justify-center shrink-0" aria-hidden>
              <ArrowDownToLine size={16} />
            </span>
            <span className="min-w-0">
              <span className="block text-lg font-black tabular-nums text-[#10B981] leading-tight">+{inv?.todayIn.qty ?? 0}</span>
              <span className="block text-[11px] font-semibold text-[var(--psa-muted)] truncate">{t('dash.todayIn')}</span>
              <span className="block text-[10px] text-[var(--psa-faint)] truncate">{taf('dash.todayInSub', lang, { n: inv?.todayIn.count ?? 0 })}</span>
            </span>
          </button>
          <button
            type="button"
            onClick={() => goSection('reports')}
            className="flex items-center gap-3 rounded-xl border border-[var(--psa-border)] bg-[var(--psa-card)] px-3 py-3 text-left psa-lift"
          >
            <span className="w-9 h-9 rounded-lg bg-gradient-to-br from-[#FF9B35] to-[#F04458] text-white flex items-center justify-center shrink-0" aria-hidden>
              <ArrowUpFromLine size={16} />
            </span>
            <span className="min-w-0">
              <span className="block text-lg font-black tabular-nums text-[#F04458] leading-tight">−{inv?.todayOut.qty ?? 0}</span>
              <span className="block text-[11px] font-semibold text-[var(--psa-muted)] truncate">{t('dash.todayOut')}</span>
              <span className="block text-[10px] text-[var(--psa-faint)] truncate">
                {taf('dash.todayOutSub', lang, { sale: inv?.todayOut.saleQty ?? 0, other: inv?.todayOut.nonSaleQty ?? 0 })}
              </span>
            </span>
          </button>
          <button
            type="button"
            onClick={() => goSection('products')}
            className="flex items-center gap-3 rounded-xl border border-[var(--psa-border)] bg-[var(--psa-card)] px-3 py-3 text-left psa-lift"
          >
            <span className="w-9 h-9 rounded-lg bg-gradient-to-br from-[#F04458] to-[#813CFF] text-white flex items-center justify-center shrink-0" aria-hidden>
              <PackageX size={16} />
            </span>
            <span className="min-w-0">
              <span className={`block text-lg font-black tabular-nums leading-tight ${(inv?.oosCount ?? 0) > 0 ? 'text-[#F04458]' : 'text-[var(--psa-ink)]'}`}>
                {inv?.oosCount ?? 0}
              </span>
              <span className="block text-[11px] font-semibold text-[var(--psa-muted)] truncate">{t('dash.oosCount')}</span>
              <span className="block text-[10px] text-[var(--psa-faint)] truncate">{taf('dash.oosSub', lang, { low: inv?.lowCount ?? 0 })}</span>
            </span>
          </button>
        </div>
      </AdminCard>

      {/* ── Master PRD Phase 7 (v2.69.0) — today's purchase + pending label
             jobs + today's returns (all real store feeds) ── */}
      <AdminCard
        className="psa-fade-up"
        title={
          <span className="flex items-center gap-2">
            <ShoppingBag size={16} className="text-[#813CFF]" />
            {t('dash.opsTitle')}
          </span>
        }
        action={
          <button
            onClick={() => goSection('reports')}
            className="text-xs font-semibold text-[#1769FF] hover:underline flex items-center gap-0.5"
          >
            {t('rep.tab.purchasewise')} <ArrowRight size={12} />
          </button>
        }
      >
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          <button
            type="button"
            onClick={() => goSection('purchases')}
            className="flex items-center gap-3 rounded-xl border border-[var(--psa-border)] bg-[var(--psa-card)] px-3 py-3 text-left psa-lift"
          >
            <span className="w-9 h-9 rounded-lg bg-gradient-to-br from-[#813CFF] to-[#258BFF] text-white flex items-center justify-center shrink-0" aria-hidden>
              <ArrowDownToLine size={16} />
            </span>
            <span className="min-w-0">
              <span className="block text-lg font-black tabular-nums text-[var(--psa-ink)] leading-tight">{fmtMoney(todayPurchase.value)}</span>
              <span className="block text-[11px] font-semibold text-[var(--psa-muted)] truncate">{t('dash.todayPurchase')}</span>
              <span className="block text-[10px] text-[var(--psa-faint)] truncate">
                {taf('dash.todayPurchaseSub', lang, { entries: todayPurchase.entries, qty: todayPurchase.qty })}
              </span>
            </span>
          </button>
          <button
            type="button"
            onClick={() => goSection('labels')}
            className="flex items-center gap-3 rounded-xl border border-[var(--psa-border)] bg-[var(--psa-card)] px-3 py-3 text-left psa-lift"
          >
            <span className="w-9 h-9 rounded-lg bg-gradient-to-br from-[#FF9B35] to-[#F04458] text-white flex items-center justify-center shrink-0" aria-hidden>
              <Tags size={16} />
            </span>
            <span className="min-w-0">
              <span className={`block text-lg font-black tabular-nums leading-tight ${labelQueue.pending > 0 ? 'text-[#F04458]' : 'text-[var(--psa-ink)]'}`}>
                {labelQueue.pending}
              </span>
              <span className="block text-[11px] font-semibold text-[var(--psa-muted)] truncate">{t('dash.pendingLabelJobs')}</span>
              <span className="block text-[10px] text-[var(--psa-faint)] truncate">
                {taf('dash.labelJobsSub', lang, { printed: labelQueue.printed, verified: labelQueue.verified })}
              </span>
            </span>
          </button>
          <button
            type="button"
            onClick={() => goSection('returns')}
            className="flex items-center gap-3 rounded-xl border border-[var(--psa-border)] bg-[var(--psa-card)] px-3 py-3 text-left psa-lift"
          >
            <span className="w-9 h-9 rounded-lg bg-gradient-to-br from-[#F04458] to-[#813CFF] text-white flex items-center justify-center shrink-0" aria-hidden>
              <Undo2 size={16} />
            </span>
            <span className="min-w-0">
              <span className={`block text-lg font-black tabular-nums leading-tight ${(retSummary?.todayCount ?? 0) > 0 ? 'text-[#F04458]' : 'text-[var(--psa-ink)]'}`}>
                {retSummary?.todayCount ?? 0}
              </span>
              <span className="block text-[11px] font-semibold text-[var(--psa-muted)] truncate">{t('dash.todayReturns')}</span>
              <span className="block text-[10px] text-[var(--psa-faint)] truncate">
                {taf('dash.todayReturnsSub', lang, { credit: fmtMoney(retSummary?.todayRefund ?? 0) })}
              </span>
            </span>
          </button>
        </div>
      </AdminCard>

      {/* ── analytics: sales chart (presets) + stock distribution donut ── */}
      <div className="grid lg:grid-cols-3 gap-4 psa-fade-up" style={fade(0.12)}>
        <AdminCard
          title={t('dash.saleOverview')}
          className="lg:col-span-2"
          action={
            <div className="flex gap-1.5">
              {([7, 30, 90] as const).map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => setRange(r)}
                  className={`h-7 px-2.5 rounded-lg text-[11px] font-bold transition-all ${
                    range === r
                      ? 'psa-grad-primary text-white psa-glow-blue'
                      : 'bg-[var(--psa-hover)] text-[var(--psa-muted)] hover:text-[#1769FF]'
                  }`}
                >
                  {t(r === 7 ? 'chart.range7' : r === 30 ? 'chart.range30' : 'chart.range90')}
                </button>
              ))}
            </div>
          }
        >
          <div className="h-56 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={rangeOverview} margin={{ top: 8, right: 8, left: -14, bottom: 0 }}>
                <XAxis
                  dataKey="label"
                  tick={{ fontSize: 11, fill: dark ? '#566485' : '#71809B' }}
                  axisLine={false}
                  tickLine={false}
                  minTickGap={18}
                />
                <YAxis tick={{ fontSize: 11, fill: dark ? '#566485' : '#71809B' }} axisLine={false} tickLine={false} width={54} />
                <RTooltip
                  formatter={(v: number, name: string) => [
                    fmtMoney(v),
                    name === 'profit' ? t('dash.todayProfit') : t('dash.todaySale'),
                  ]}
                  contentStyle={{
                    borderRadius: 12,
                    border: '1px solid var(--psa-border)',
                    background: 'var(--psa-card)',
                    color: 'var(--psa-ink)',
                    fontSize: 12,
                    boxShadow: '0 12px 32px -14px rgba(6,22,56,0.35)',
                  }}
                />
                <Bar dataKey="sales" radius={[6, 6, 0, 0]} maxBarSize={range === 7 ? 38 : 16}>
                  {rangeOverview.map((entry, i) => (
                    <Cell key={i} fill={i % 2 === 0 ? '#258BFF' : '#1769FF'} />
                  ))}
                </Bar>
                <Line
                  type="monotone"
                  dataKey="profit"
                  stroke="#12C8D8"
                  strokeWidth={2.5}
                  dot={range === 7 ? { r: 3, fill: '#12C8D8', strokeWidth: 0 } : false}
                  activeDot={{ r: 5 }}
                />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </AdminCard>

        {/* stock distribution donut — real in/low/out counts */}
        <AdminCard title={t('stock.dist')}>
          <div className="flex flex-col items-center">
            <div className="h-44 w-full relative">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={stockDist}
                    dataKey="value"
                    nameKey="label"
                    innerRadius="62%"
                    outerRadius="88%"
                    paddingAngle={3}
                    strokeWidth={0}
                    startAngle={90}
                    endAngle={-270}
                  >
                    {stockDist.map((s) => (
                      <Cell key={s.key} fill={s.color} />
                    ))}
                  </Pie>
                  <RTooltip contentStyle={{
                    borderRadius: 12,
                    border: '1px solid var(--psa-border)',
                    background: 'var(--psa-card)',
                    color: 'var(--psa-ink)',
                    fontSize: 12,
                  }} />
                </PieChart>
              </ResponsiveContainer>
              <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
                <span className="text-xl font-black tabular-nums text-[var(--psa-ink)]">{products.length}</span>
                <span className="text-[10px] font-semibold text-[var(--psa-muted)] uppercase tracking-wide">
                  {t('dash.totalItems')}
                </span>
              </div>
            </div>
            <div className="w-full space-y-1.5 mt-2">
              {stockDist.map((s) => (
                <div key={s.key} className="flex items-center justify-between text-xs">
                  <span className="flex items-center gap-2 text-[var(--psa-sub)] font-semibold">
                    <span className="w-2.5 h-2.5 rounded-full" style={{ background: s.color }} aria-hidden />
                    {s.label}
                  </span>
                  <span className="font-bold tabular-nums text-[var(--psa-ink)]">{s.value}</span>
                </div>
              ))}
            </div>
          </div>
        </AdminCard>
      </div>

      {/* ── quick actions (all route to existing modules) ── */}
      <AdminCard title={<span className="flex items-center gap-2">{t('qa.title')}</span>} className="psa-fade-up" bodyClass="!pt-2">
        <div style={fade(0.18)} className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
          {QUICK_ACTIONS.map((qa) => {
            const Icon = qa.icon;
            return (
              <button
                key={qa.labelKey}
                type="button"
                onClick={() => (qa.sell ? onQuickSell() : goSection(qa.go!))}
                className="flex items-center gap-2.5 rounded-xl border border-[var(--psa-border)] bg-[var(--psa-card)] px-3 py-2.5 text-left psa-lift"
              >
                <span className={`w-9 h-9 rounded-lg text-white flex items-center justify-center shrink-0 ${qa.grad}`} aria-hidden>
                  <Icon size={16} />
                </span>
                <span className="min-w-0 text-[13px] font-bold text-[var(--psa-ink)] truncate">{t(qa.labelKey)}</span>
              </button>
            );
          })}
        </div>
      </AdminCard>

      {/* ── v2.66.0 Phase 4 (R4) — damaged-stock strip (only when damage exists) ── */}
      {(inv?.damagedCount ?? 0) > 0 && (
        <AdminCard
          className="psa-fade-up border-[#F04458]/30"
          title={
            <span className="flex items-center gap-2">
              <PackageOpen size={16} className="text-[#F04458]" />
              {t('dash.damaged')}
            </span>
          }
          action={
            <button onClick={() => goSection('damaged')} className="text-xs font-semibold text-[#1769FF] hover:underline flex items-center gap-0.5">
              {t('dash.manageDamaged')} <ArrowRight size={12} />
            </button>
          }
        >
          <div className="flex flex-wrap gap-x-6 gap-y-1 text-xs">
            <span className="text-[var(--psa-sub)]">
              {t('dash.damagedUnits')}: <b className="text-[#F04458] tabular-nums">{inv!.damagedQty}</b>
            </span>
            <span className="text-[var(--psa-sub)]">
              {t('dmg.statProducts')}: <b className="text-[var(--psa-ink)] tabular-nums">{inv!.damagedCount}</b>
            </span>
            <span className="text-[var(--psa-sub)]">
              {t('dmg.statValue')}: <b className="text-[var(--psa-ink)] tabular-nums">{fmtMoney(inv!.damagedValue)}</b>
            </span>
          </div>
          {inv!.damagedProducts.length > 0 && (
            <p className="text-[11px] text-[var(--psa-muted)] mt-1.5 truncate">
              {inv!.damagedProducts.slice(0, 3).map((p) => `${p.name} (${p.damagedQty})`).join(' · ')}
            </p>
          )}
        </AdminCard>
      )}

      {/* ── category stock + low stock ── */}
      <div className="grid lg:grid-cols-2 gap-4 psa-fade-up" style={fade(0.24)}>
        <AdminCard title={t('dash.stockByCategory')}>
          {stockOverview.length === 0 ? (
            <EmptyState icon={<Boxes size={22} />} title={t('c.noData')} />
          ) : (
            <div className="space-y-3 max-h-56 overflow-y-auto pr-1">
              {stockOverview.map((s, i) => (
                <div key={s.category}>
                  <div className="flex justify-between text-xs mb-1">
                    <span className="font-medium text-[var(--psa-sub)] truncate">{s.category}</span>
                    <span className="text-[var(--psa-muted)] tabular-nums shrink-0 ml-2">{fmtMoney(s.value)}</span>
                  </div>
                  <div className="h-2 rounded-full bg-[var(--psa-soft-slate)] overflow-hidden">
                    <div
                      className="h-full rounded-full transition-[width] duration-500"
                      style={{
                        width: `${Math.max(4, (s.value / maxCatValue) * 100)}%`,
                        background: `linear-gradient(90deg, ${CHART_COLORS[i % CHART_COLORS.length]}, ${CHART_COLORS[(i + 2) % CHART_COLORS.length]})`,
                      }}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </AdminCard>

        <AdminCard
          title={
            <span className="flex items-center gap-2">
              <AlertTriangle size={16} className="text-[#FF9B35]" />
              {t('dash.lowStockAlert')}
            </span>
          }
          action={
            <button onClick={() => goSection('products')} className="text-xs font-semibold text-[#1769FF] hover:underline flex items-center gap-0.5">
              {t('dash.viewAll')} <ArrowRight size={12} />
            </button>
          }
        >
          {lowStockProducts.length === 0 ? (
            <EmptyState icon={<PackageX size={22} />} title={t('dash.noLowStock')} />
          ) : (
            <div className="divide-y divide-[var(--psa-line)] max-h-64 overflow-y-auto">
              {lowStockProducts.map((p) => (
                <div key={p.id} className="flex items-center justify-between py-2.5 gap-3">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <ProductThumb image={catMap.get(p.categoryId)?.image} name={p.name} />
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-[var(--psa-ink)] truncate">{p.name}</p>
                      <p className="text-[11px] text-[var(--psa-faint)]">
                        {t('prod.lowThreshold')}: {p.lowStockThreshold}
                      </p>
                    </div>
                  </div>
                  <Badge tone={p.quantity <= 0 ? 'red' : 'amber'}>
                    {p.quantity <= 0 ? t('prod.out') : `${p.quantity} ${t('prod.qty')}`}
                  </Badge>
                </div>
              ))}
            </div>
          )}
        </AdminCard>
      </div>

      {/* ── recent bills + recent stock activities (PRD Phase 9) ── */}
      <div className="grid lg:grid-cols-2 gap-4 psa-fade-up">
        <AdminCard
          title={
            <span className="flex items-center gap-2">
              <ShoppingCart size={16} className="text-[#1769FF]" />
              {t('dash.recentBills')}
            </span>
          }
          action={
            <button onClick={() => goSection('bills')} className="text-xs font-semibold text-[#1769FF] hover:underline flex items-center gap-0.5">
              {t('dash.viewAll')} <ArrowRight size={12} />
            </button>
          }
        >
          {recentBills.length === 0 ? (
            <EmptyState icon={<ShoppingCart size={22} />} title={t('bills.noBills')} />
          ) : (
            <div className="divide-y divide-[var(--psa-line)] max-h-72 overflow-y-auto">
              {recentBills.map((b) => (
                <div key={b.id} className="flex items-center justify-between py-2.5 gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-[var(--psa-ink)] truncate">
                      {b.billNumber || '—'} · {b.customerName || t('due.walkIn')}
                    </p>
                    <p className="text-[11px] text-[var(--psa-faint)]">{b.date}</p>
                  </div>
                  <div className="text-right shrink-0">
                    <p className="text-sm font-bold tabular-nums text-[var(--psa-ink)]">{fmtMoney(b.total)}</p>
                    {(b.dueAmount || 0) > 0 ? (
                      <Badge tone="red">
                        {t('bills.due')} {fmtMoney(b.dueAmount)}
                      </Badge>
                    ) : (
                      <Badge tone="green">{t('bills.paid')}</Badge>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </AdminCard>

        {/* v2.62.0 PRD Phase 9 — recent stock activities (audit-trail rows) */}
        <AdminCard
          title={
            <span className="flex items-center gap-2">
              <ArrowLeftRight size={16} className="text-[#12C8D8]" />
              {t('dash.recentStock')}
            </span>
          }
          action={
            <button onClick={() => goSection('reports')} className="text-xs font-semibold text-[#1769FF] hover:underline flex items-center gap-0.5">
              {t('rep.tab.inventory')} <ArrowRight size={12} />
            </button>
          }
        >
          {(inv?.recentActivities?.length ?? 0) === 0 ? (
            <EmptyState icon={<ArrowLeftRight size={22} />} title={t('dash.noStockActivity')} />
          ) : (
            <div className="divide-y divide-[var(--psa-line)] max-h-72 overflow-y-auto">
              {inv!.recentActivities.map((a) => {
                // Chip semantics: IN = arrival (green), SELL = revenue sale
                // (orange), OUT = non-sale bookkeeping (red), corrections and
                // cancelled-bill lines stay neutral slate.
                const tone = a.type === 'STOCK_IN' ? 'green'
                  : a.type === 'SELL' ? 'orange'
                  : isRevenueSale(a) ? 'orange'
                  : a.correction || a.billCancelled ? 'slate'
                  : 'red';
                const chip = a.type === 'STOCK_IN' ? t('dash.chipIn')
                  : a.type === 'SELL' ? t('dash.chipSell')
                  : isRevenueSale(a) ? t('dash.chipSell')
                  : a.correction ? 'ADJ'
                  : t('dash.chipOut');
                const isIn = a.type === 'STOCK_IN';
                const detail = [
                  Number.isFinite(Number(a.previousStock)) && Number.isFinite(Number(a.newStock))
                    ? `${a.previousStock} → ${a.newStock}`
                    : '',
                  a.reason && a.reason !== 'sale' ? String(a.reason) : '',
                  a.supplier ? String(a.supplier) : '',
                  a.referenceNo ? `#${a.referenceNo}` : '',
                  a.createdBy ? String(a.createdBy) : '',
                ].filter(Boolean).join(' · ');
                return (
                  <div key={a.id} className="flex items-start justify-between py-2.5 gap-3">
                    <div className="flex items-start gap-2.5 min-w-0">
                      <Badge tone={tone as 'green' | 'orange' | 'red' | 'slate'}>{chip}</Badge>
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-[var(--psa-ink)] truncate">{a.product?.name || '—'}</p>
                        {detail && <p className="text-[11px] text-[var(--psa-faint)] truncate">{detail}</p>}
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <p className={`text-sm font-bold tabular-nums ${isIn ? 'text-[#10B981]' : 'text-[#F04458]'}`}>
                        {isIn ? '+' : '−'}{a.quantity || 0}
                      </p>
                      <p className="text-[11px] text-[var(--psa-faint)]">{a.date}</p>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </AdminCard>
      </div>

      {/* v2.48.0 — tap the Today's Profit card → day-wise profit breakdown */}
      <ProfitDayModal open={profitOpen} onClose={() => setProfitOpen(false)} lang={lang} />
    </div>
  );
}

/**
 * v2.48.0 — Day-wise profit breakdown (opens from the Today's Profit card).
 *
 * EXACTLY the same profit definition as the card itself and the mobile Profit
 * tab: revenue-side sale profit (totalAmount − qty × FIFO cost snapshot) +
 * net service income + extra income, grouped by LOCAL calendar day
 * (dayOfIso — never a UTC slice). The today row therefore always equals the
 * card value on the same tick.
 */
/** One profit source line of a day (v2.50.0 drill-down). */
type ProfitSourceItem = {
  kind: 'sale' | 'service' | 'extra';
  /** Product name / service purpose / extra-income source. */
  name: string;
  /** Units sold (kind === 'sale'). */
  qty?: number;
  /** Service direction (kind === 'service'). */
  income?: boolean;
  cat?: 'repairing' | 'withdraw-deposit';
  /** Signed rupee contribution — items sum EXACTLY to the day total. */
  amount: number;
};

type ProfitDayRow = {
  date: string;
  saleProfit: number;
  serviceNet: number;
  extra: number;
  total: number;
  /** v2.50.0 — every profit source of this day. */
  items: ProfitSourceItem[];
};

function dayOfIsoLocal(iso: string): string {
  // v2.54.0 audit — tx/svc/extra `.date` is a LOCAL 'YYYY-MM-DD' string; the
  // old `new Date(iso)` round-trip parsed date-only values as UTC midnight and
  // localDateStr shifted the bucket a day BACK in any UTC-negative timezone
  // (IST unaffected — same bug class fixed in rangeOverview v2.53.0). A plain
  // date stays its own local day; only full ISO timestamps convert via Date.
  const s = String(iso || '');
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? s.slice(0, 10) : localDateStr(d);
}

function ProfitDayModal({
  open,
  onClose,
  lang,
}: {
  open: boolean;
  onClose: () => void;
  lang: 'bn' | 'en' | 'hi';
}) {
  const [rows, setRows] = useState<ProfitDayRow[] | null>(null);
  const [failed, setFailed] = useState(false);
  // v2.50.0 — the date whose profit sources are expanded
  const [expandedDay, setExpandedDay] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    setRows(null);
    setFailed(false);
    setExpandedDay(null);
    (async () => {
      const svc = await import('@/lib/offline-service');
      const [txns, products, svcTxns, extra] = await Promise.all([
        svc.getTransactionsOffline(DEFAULT_USER_ID),
        svc.getProductsOffline(DEFAULT_USER_ID),
        svc.getServiceTransactionsOffline(DEFAULT_USER_ID),
        svc.getExtraIncomeOffline(DEFAULT_USER_ID),
      ]);
      if (!alive) return;

      const prodMap = new Map<string, Product>((products as Product[]).map((p) => [p.id, p]));
      const dayMap = new Map<string, ProfitDayRow>();
      const rowFor = (day: string): ProfitDayRow => {
        let r = dayMap.get(day);
        if (!r) {
          r = { date: day, saleProfit: 0, serviceNet: 0, extra: 0, total: 0, items: [] };
          dayMap.set(day, r);
        }
        return r;
      };

      for (const tx of txns as Transaction[]) {
        if (!isRevenueSale(tx)) continue;
        const day = dayOfIsoLocal(tx.date || '');
        const cost =
          (tx.quantity || 0) *
          (tx.product?.purchasePrice ?? prodMap.get(tx.productId)?.purchasePrice ?? 0);
        // v2.50.0 — every sale is also listed as its own drill-down source;
        // the SAME cost formula feeds both the bucket and the item, so the
        // source list sums EXACTLY to the day row the user tapped.
        const profit = (tx.totalAmount || 0) - cost;
        const row = rowFor(day);
        row.saleProfit += profit;
        row.items.push({
          kind: 'sale',
          name: prodMap.get(tx.productId)?.name ?? tx.product?.name ?? 'Unknown',
          qty: tx.quantity || 0,
          amount: profit,
        });
      }
      for (const s of svcTxns as ServiceTransaction[]) {
        const day = dayOfIsoLocal(s.date || '');
        const income = s.transactionType === 'income';
        const amount = s.amount || 0;
        const row = rowFor(day);
        row.serviceNet += income ? amount : -amount;
        row.items.push({
          kind: 'service',
          name: s.purpose || (s.categoryType === 'repairing' ? 'Repairing' : 'Withdraw/Deposit'),
          income,
          cat: s.categoryType,
          amount: income ? amount : -amount,
        });
      }
      for (const e of extra as ExtraIncome[]) {
        if (!e || typeof e.date !== 'string') continue;
        const amount = Number(e.amount) || 0;
        const row = rowFor(dayOfIsoLocal(e.date));
        row.extra += amount;
        row.items.push({ kind: 'extra', name: e.sourceName || e.note || 'Extra Income', amount });
      }

      const out = Array.from(dayMap.values()).map((r) => ({
        ...r,
        saleProfit: r.saleProfit,
        serviceNet: r.serviceNet,
        extra: r.extra,
        total: r.saleProfit + r.serviceNet + r.extra,
      }));
      out.sort((a, b) => b.date.localeCompare(a.date));
      if (alive) setRows(out);
    })().catch(() => {
      if (alive) setFailed(true);
    });
    return () => {
      alive = false;
    };
  }, [open]);

  const t = (k: string) => ta(k, lang);
  const today = localDateStr();
  const grand = (rows || []).reduce((s, r) => s + r.total, 0);

  const fmtDay = (dateStr: string) => {
    const d = new Date(`${dateStr}T00:00:00`);
    if (Number.isNaN(d.getTime())) return dateStr;
    return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
  };

  return (
    <Modal open={open} onClose={onClose} title={t('dash.dayWiseProfit')} wide>
      {rows === null && !failed && (
        <div className="flex items-center justify-center py-10">
          <Spinner />
        </div>
      )}
      {failed && (
        <EmptyState
          icon={<AlertTriangle size={22} />}
          title={t('c.error')}
        />
      )}
      {rows !== null && rows.length === 0 && (
        <EmptyState icon={<PiggyBank size={22} />} title={t('c.noData')} />
      )}
      {rows !== null && rows.length > 0 && (
        <div className="space-y-3">
          {/* summary chips */}
          <div className="grid grid-cols-3 gap-2">
            <div className="rounded-xl psa-neu-in-sm p-2.5 text-center">
              <p className="text-[10px] font-bold uppercase tracking-wide text-[var(--psa-faint)]">{t('dash.profitSale')}</p>
              <p className="text-sm font-bold tabular-nums text-[var(--psa-ink)] mt-0.5">
                {fmtMoney(rows.reduce((s, r) => s + r.saleProfit, 0))}
              </p>
            </div>
            <div className="rounded-xl psa-neu-in-sm p-2.5 text-center">
              <p className="text-[10px] font-bold uppercase tracking-wide text-[var(--psa-faint)]">{t('dash.profitService')}</p>
              <p className="text-sm font-bold tabular-nums text-[var(--psa-ink)] mt-0.5">
                {fmtMoney(rows.reduce((s, r) => s + r.serviceNet, 0))}
              </p>
            </div>
            <div className="rounded-xl psa-neu-in-sm p-2.5 text-center">
              <p className="text-[10px] font-bold uppercase tracking-wide text-[var(--psa-faint)]">{t('dash.profitExtra')}</p>
              <p className="text-sm font-bold tabular-nums text-[var(--psa-ink)] mt-0.5">
                {fmtMoney(rows.reduce((s, r) => s + r.extra, 0))}
              </p>
            </div>
          </div>

          {/* day rows — v2.50.0: tap any date's profit to expand EVERY source
              of that day (each sale with qty+profit, each service income /
              expense with purpose, each extra income with its source). */}
          <div className="divide-y divide-[var(--psa-line)] max-h-96 overflow-y-auto">
            {rows.map((r) => {
              const expanded = expandedDay === r.date;
              return (
                <div
                  key={r.date}
                  className={r.date === today ? 'bg-[var(--psa-soft-orange)]/40 -mx-2 px-2 rounded-lg' : ''}
                >
                  <button
                    type="button"
                    onClick={() => setExpandedDay(expanded ? null : r.date)}
                    aria-expanded={expanded}
                    className="w-full flex items-center justify-between py-2.5 gap-3 text-left cursor-pointer rounded-lg hover:bg-[var(--psa-hover2)] transition-colors"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-[var(--psa-ink)] flex items-center gap-1.5 flex-wrap">
                        {fmtDay(r.date)}
                        {r.date === today && (
                          <Badge tone="orange">{t('dash.todayChip')}</Badge>
                        )}
                        <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-[var(--psa-soft-slate)] text-[var(--psa-muted)]">
                          {r.items.length} {t('dash.profitSources')}
                        </span>
                      </p>
                      <p className="text-[11px] text-[var(--psa-faint)] truncate">
                        {t('dash.profitSale')}: {fmtMoney(r.saleProfit)} · {t('dash.profitService')}: {fmtMoney(r.serviceNet)} ·{' '}
                        {t('dash.profitExtra')}: {fmtMoney(r.extra)}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <p
                        className={`text-sm font-bold tabular-nums ${r.total >= 0 ? 'text-[#10B981]' : 'text-[#F04458]'}`}
                      >
                        {fmtMoney(r.total)}
                      </p>
                      <ChevronDown
                        size={15}
                        className={`text-[var(--psa-muted)] transition-transform ${expanded ? 'rotate-180' : ''}`}
                      />
                    </div>
                  </button>

                  {/* expanded — EVERY profit source of this day */}
                  {expanded && (
                    <div className="px-3 pb-3 pt-2 mb-2 space-y-2 rounded-xl bg-[var(--psa-soft-slate)]/50">
                      {r.items.map((item, i) => (
                        <div key={`${r.date}-src-${i}`} className="flex items-center justify-between gap-3">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <span className="w-7 h-7 rounded-lg psa-neu-in-sm bg-[var(--psa-card)] flex items-center justify-center shrink-0">
                              {item.kind === 'sale' ? (
                                <Package size={13} className="text-[#10B981]" />
                              ) : item.kind === 'service' ? (
                                item.cat === 'repairing' ? (
                                  <Wrench size={13} className={item.income ? 'text-[#10B981]' : 'text-[#FF9B35]'} />
                                ) : (
                                  <ArrowLeftRight size={13} className={item.income ? 'text-[#10B981]' : 'text-[#FF9B35]'} />
                                )
                              ) : (
                                <Sparkles size={13} className="text-[#258BFF]" />
                              )}
                            </span>
                            <div className="min-w-0">
                              <p className="text-xs font-medium text-[var(--psa-ink)] truncate">
                                {item.kind === 'sale' && (item.qty ?? 0) > 1 ? `${item.name} ×${item.qty}` : item.name}
                              </p>
                              <p className="text-[10px] text-[var(--psa-faint)]">
                                {item.kind === 'sale'
                                  ? t('dash.profitSrcSale')
                                  : item.kind === 'service'
                                    ? (item.income ? t('dash.profitSrcSvcIn') : t('dash.profitSrcSvcOut'))
                                    : t('dash.profitSrcExtra')}
                              </p>
                            </div>
                          </div>
                          <span
                            className={`text-xs font-bold tabular-nums shrink-0 ${item.amount >= 0 ? 'text-[#10B981]' : 'text-[#F04458]'}`}
                          >
                            {item.amount >= 0 ? '+' : '-'}
                            {fmtMoney(Math.abs(item.amount))}
                          </span>
                        </div>
                      ))}
                      {/* day total — equals the tapped profit above */}
                      <div className="flex items-center justify-between pt-2 border-t border-[var(--psa-line)]">
                        <span className="text-xs font-semibold text-[var(--psa-sub)]">{t('dash.profitDayTotal')}</span>
                        <span className={`text-xs font-bold tabular-nums ${r.total >= 0 ? 'text-[#10B981]' : 'text-[#F04458]'}`}>
                          {fmtMoney(r.total)}
                        </span>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* grand total */}
          <div className="flex items-center justify-between rounded-xl psa-neu-in-sm px-4 py-3 border border-[var(--psa-border)]">
            <span className="text-sm font-bold text-[var(--psa-ink)]">{t('dash.profitGrandTotal')}</span>
            <span className={`text-base font-black tabular-nums ${grand >= 0 ? 'text-[#10B981]' : 'text-[#F04458]'}`}>
              {fmtMoney(grand)}
            </span>
          </div>
        </div>
      )}
    </Modal>
  );
}
