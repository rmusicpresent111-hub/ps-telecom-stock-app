'use client';

/**
 * Admin Dashboard — Vyapar-style overview:
 * stat cards (incl. Cash in Hand), colorful 7-day sales chart with a profit
 * line, colorful category stock bars, low-stock alerts, recent bills.
 *
 * v2.20.0: charts are COLORFUL (per-day / per-category palette + profit line)
 * and a Cash-in-Hand card links straight to the new Cash Book section.
 */

import { useEffect, useState } from 'react';
import {
  Boxes,
  TrendingUp,
  Wallet,
  AlertTriangle,
  PackageX,
  ArrowRight,
  ShoppingCart,
  PiggyBank,
  Banknote,
  ArrowLeftRight,
  ChevronDown,
  Package,
  Sparkles,
  Wrench,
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
} from 'recharts';
import {
  getDashboardOffline,
  getCashBookOffline,
  getDueEntriesOffline,
  dueEntryOutstanding,
  getTransactionsOffline,
  getProductsOffline,
  getServiceTransactionsOffline,
  getExtraIncomeOffline,
  isRevenueSale,
  localDateStr,
} from '@/lib/offline-service';
import type { CashBook } from '@/lib/offline-service';
import type { DueEntry, Transaction, Product, ServiceTransaction, ExtraIncome } from '@/lib/types';
import { DEFAULT_USER_ID } from '@/lib/local-auth';
import { useAdminStore } from '@/store/adminStore';
import { ta, taf } from '@/lib/admin-i18n';
import { useAdminDataTick } from './useAdminData';
import { loadCached } from './adminCache';
import { AdminCard, StatCard, Badge, Btn, Modal, Spinner, fmtMoney, EmptyState } from './admin-ui';
import type { Bill } from '@/lib/types';

type Dashboard = Awaited<ReturnType<typeof getDashboardOffline>>;

/** Vibrant (blue-free) palette — one color per chart column/category. */
const CHART_COLORS = ['#FA6E41', '#F59E0B', '#EAB308', '#22C55E', '#14B8A6', '#A855F7', '#EC4899'] as const;

export default function AdminDashboard({
  goSection,
  onQuickSell,
}: {
  goSection: (s: 'products' | 'bills' | 'due' | 'cash' | 'invest') => void;
  onQuickSell: () => void;
}) {
  const lang = useAdminStore((s) => s.language);
  const dark = useAdminStore((s) => s.theme === 'dark');
  const t = (k: string) => ta(k, lang);
  const tick = useAdminDataTick();

  const [data, setData] = useState<Dashboard | null>(null);
  const [bills, setBills] = useState<Bill[]>([]);
  const [cash, setCash] = useState<CashBook | null>(null);
  // v2.44.0 — standalone due entries count into the To Collect total
  const [dueEntries, setDueEntries] = useState<DueEntry[]>([]);
  // v2.48.0 — Today's Profit card taps open a day-wise profit breakdown
  const [profitOpen, setProfitOpen] = useState(false);

  useEffect(() => {
    let alive = true;
    (async () => {
      const svc = await import('@/lib/offline-service');
      const [d, b, c, de] = await Promise.all([
        loadCached('admin:dashboard', () => svc.getDashboardOffline(DEFAULT_USER_ID)),
        svc.getBillsOffline(DEFAULT_USER_ID),
        loadCached('admin:cashbook', () => svc.getCashBookOffline(DEFAULT_USER_ID)),
        svc.getDueEntriesOffline(DEFAULT_USER_ID),
      ]);
      if (!alive) return;
      setData(d);
      setBills(b);
      setCash(c);
      setDueEntries(de);
    })().catch((err) => {
      // v2.35.0 audit: a transient IndexedDB failure must not become an
      // unhandled rejection with a permanent skeleton — the next tick retries.
      if (alive) console.warn('admin dashboard load failed:', (err as Error)?.message);
    });
    return () => {
      alive = false;
    };
  }, [tick]);

  if (!data) {
    return (
      <div className="grid grid-cols-2 xl:grid-cols-5 gap-3 animate-pulse">
        {Array.from({ length: 10 }).map((_, i) => (
          <div key={i} className="h-20 bg-[var(--psa-card)] rounded-xl border border-[var(--psa-border)]" />
        ))}
      </div>
    );
  }

  const { stats, saleOverview, stockOverview, lowStockProducts, todayProfit } = data;
  const maxCatValue = Math.max(1, ...stockOverview.map((s) => s.value));
  const recentBills = [...bills].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 6);

  // v2.44.0 — To Collect sub line now splits the combined total: stats.totalDue
  // ALREADY = bill dues + বাকি এন্ট্রি outstanding (v2.37.0), so the value needs
  // no recomputation — adding entries again would double-count.
  const billDueCount = bills.filter((b) => (b.dueAmount || 0) > 0.009).length;
  const openEntryCount = dueEntries.filter((e) => dueEntryOutstanding(e) > 0.009).length;

  return (
    <div className="space-y-4">
      {/* quick actions row */}
      <div className="flex items-center justify-end">
        <Btn onClick={onQuickSell}>
          <ShoppingCart size={16} /> {t('shell.newSale')}
        </Btn>
      </div>

      {/* stat cards */}
      <div className="grid grid-cols-2 xl:grid-cols-5 gap-3">
        <StatCard
          icon={<Banknote size={20} />}
          label={t('dash.cashInHand')}
          value={fmtMoney(cash?.balance ?? 0)}
          tone="green"
          sub={cash ? `+${fmtMoney(cash.todayIn)} / −${fmtMoney(cash.todayOut)}` : undefined}
          onClick={() => goSection('cash')}
        />
        <StatCard
          icon={<Boxes size={20} />}
          label={t('dash.stockValue')}
          value={fmtMoney(stats.stockValue)}
          tone="orange"
          sub={`${stats.totalItems} ${t('dash.totalItems').toLowerCase()}`}
          onClick={() => goSection('products')}
        />
        <StatCard
          icon={<TrendingUp size={20} />}
          label={t('dash.todaySale')}
          value={fmtMoney(saleOverview[6]?.sales || 0)}
          tone="amber"
          sub={`${stats.todayTransactions} ${t('nav.bills').toLowerCase()}`}
        />
        <StatCard
          icon={<PiggyBank size={20} />}
          label={t('dash.todayProfit')}
          value={fmtMoney(todayProfit)}
          tone="green"
          onClick={() => setProfitOpen(true)}
        />
        <StatCard
          icon={<Wallet size={20} />}
          label={t('dash.toCollect')}
          value={fmtMoney(stats.totalDue)}
          tone="red"
          sub={taf('dash.toCollectSub', lang, { bills: billDueCount, entries: openEntryCount })}
          onClick={() => goSection('due')}
        />
      </div>

      <div className="grid lg:grid-cols-3 gap-4">
        {/* 7-day sales chart — colorful bars + profit line */}
        <AdminCard title={t('dash.saleOverview')} className="lg:col-span-2">
          <div className="h-56 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={saleOverview} margin={{ top: 8, right: 8, left: -14, bottom: 0 }}>
                <XAxis dataKey="label" tick={{ fontSize: 11, fill: dark ? '#8E9AAB' : '#6B7280' }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fontSize: 11, fill: dark ? '#8E9AAB' : '#6B7280' }} axisLine={false} tickLine={false} width={54} />
                <RTooltip
                  formatter={(v: number, name: string) => [
                    fmtMoney(v),
                    name === 'profit' ? t('dash.todayProfit') : t('dash.todaySale'),
                  ]}
                  contentStyle={{
                    borderRadius: 10,
                    border: '1px solid var(--psa-border)',
                    background: 'var(--psa-card)',
                    color: 'var(--psa-ink)',
                    fontSize: 12,
                  }}
                />
                <Bar dataKey="sales" radius={[6, 6, 0, 0]} maxBarSize={38}>
                  {saleOverview.map((entry, i) => (
                    <Cell key={i} fill={CHART_COLORS[i % CHART_COLORS.length]} />
                  ))}
                </Bar>
                <Line
                  type="monotone"
                  dataKey="profit"
                  stroke="#EC4899"
                  strokeWidth={2.5}
                  dot={{ r: 3, fill: '#EC4899', strokeWidth: 0 }}
                  activeDot={{ r: 5 }}
                />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </AdminCard>

        {/* stock by category — colorful per-category bars */}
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
      </div>

      <div className="grid lg:grid-cols-2 gap-4">
        {/* low stock */}
        <AdminCard
          title={
            <span className="flex items-center gap-2">
              <AlertTriangle size={16} className="text-[#D97706]" />
              {t('dash.lowStockAlert')}
            </span>
          }
          action={
            <button onClick={() => goSection('products')} className="text-xs font-semibold text-[#E8552C] hover:underline flex items-center gap-0.5">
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
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-[var(--psa-ink)] truncate">{p.name}</p>
                    <p className="text-[11px] text-[var(--psa-faint)]">
                      {t('prod.lowThreshold')}: {p.lowStockThreshold}
                    </p>
                  </div>
                  <Badge tone={p.quantity <= 0 ? 'red' : 'amber'}>
                    {p.quantity <= 0 ? t('prod.out') : `${p.quantity} ${t('prod.qty')}`}
                  </Badge>
                </div>
              ))}
            </div>
          )}
        </AdminCard>

        {/* recent bills */}
        <AdminCard
          title={
            <span className="flex items-center gap-2">
              <ShoppingCart size={16} className="text-[#E8552C]" />
              {t('dash.recentBills')}
            </span>
          }
          action={
            <button onClick={() => goSection('bills')} className="text-xs font-semibold text-[#E8552C] hover:underline flex items-center gap-0.5">
              {t('dash.viewAll')} <ArrowRight size={12} />
            </button>
          }
        >
          {recentBills.length === 0 ? (
            <EmptyState icon={<ShoppingCart size={22} />} title={t('bills.noBills')} />
          ) : (
            <div className="divide-y divide-[var(--psa-line)] max-h-64 overflow-y-auto">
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
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? String(iso).slice(0, 10) : localDateStr(d);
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
                        className={`text-sm font-bold tabular-nums ${r.total >= 0 ? 'text-[#16A34A]' : 'text-[#DC2626]'}`}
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
                                <Package size={13} className="text-[#16A34A]" />
                              ) : item.kind === 'service' ? (
                                item.cat === 'repairing' ? (
                                  <Wrench size={13} className={item.income ? 'text-[#16A34A]' : 'text-[#D97706]'} />
                                ) : (
                                  <ArrowLeftRight size={13} className={item.income ? 'text-[#16A34A]' : 'text-[#D97706]'} />
                                )
                              ) : (
                                <Sparkles size={13} className="text-[#FA6E41]" />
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
                            className={`text-xs font-bold tabular-nums shrink-0 ${item.amount >= 0 ? 'text-[#16A34A]' : 'text-[#DC2626]'}`}
                          >
                            {item.amount >= 0 ? '+' : '-'}
                            {fmtMoney(Math.abs(item.amount))}
                          </span>
                        </div>
                      ))}
                      {/* day total — equals the tapped profit above */}
                      <div className="flex items-center justify-between pt-2 border-t border-[var(--psa-line)]">
                        <span className="text-xs font-semibold text-[var(--psa-sub)]">{t('dash.profitDayTotal')}</span>
                        <span className={`text-xs font-bold tabular-nums ${r.total >= 0 ? 'text-[#16A34A]' : 'text-[#DC2626]'}`}>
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
            <span className={`text-base font-black tabular-nums ${grand >= 0 ? 'text-[#16A34A]' : 'text-[#DC2626]'}`}>
              {fmtMoney(grand)}
            </span>
          </div>
        </div>
      )}
    </Modal>
  );
}
