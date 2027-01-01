'use client';

import { useEffect, useState, useCallback, useMemo } from 'react';
import { useAppStore } from '@/store/appStore';
import { t } from '@/lib/i18n';
import { Product, Transaction, ServiceTransaction, ExtraIncome } from '@/lib/types';
import { TrendingUp, Calendar, CalendarDays, ChevronDown, Package, IndianRupee, ArrowUpRight, ArrowDownRight, Wrench, ArrowLeftRight, Sparkles } from 'lucide-react';
import { toast } from 'sonner';
import { getTransactionsOffline, getProductsOffline, getServiceTransactionsOffline, getExtraIncomeOffline, getLiveReturnIds, isDeletedReturnCredit, localDateStr, isRevenueSale } from '@/lib/offline-service';
import { motion, AnimatePresence } from 'framer-motion';
import dynamic from 'next/dynamic';

// Lazy load recharts
const LazyBarChart = dynamic(
  () => import('recharts').then(mod => {
    const { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Cell } = mod;
    return function ProfitBarChartComponent({ data }: { data: { name: string; profit: number; revenue: number }[] }) {
      return (
        <ResponsiveContainer width="100%" height={220}>
          <BarChart data={data} margin={{ top: 5, right: 5, left: -15, bottom: 5 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.06)" />
            <XAxis dataKey="name" tickLine={false} axisLine={false} tick={{ fill: 'rgba(255,255,255,0.5)', fontSize: 10 }} />
            <YAxis tickLine={false} axisLine={false} tick={{ fill: 'rgba(255,255,255,0.5)', fontSize: 10 }} tickFormatter={(val: number) => `₹${val >= 1000 ? `${(val/1000).toFixed(0)}k` : val}`} />
            <Tooltip
              contentStyle={{
                background: 'rgba(10, 10, 26, 0.95)',
                border: '1px solid rgba(212, 168, 83, 0.3)',
                borderRadius: '10px',
                fontSize: '12px',
              }}
              formatter={(value: number, name: string) => [`₹${value.toLocaleString()}`, name === 'profit' ? 'Profit' : 'Revenue']}
            />
            <Bar dataKey="revenue" radius={[4, 4, 0, 0]} maxBarSize={20} fill="rgba(212,168,83,0.3)" />
            <Bar dataKey="profit" radius={[4, 4, 0, 0]} maxBarSize={20}>
              {data.map((entry, index) => (
                <Cell
                  key={`cell-${index}`}
                  fill={entry.profit >= 0 ? '#4ade80' : '#f87171'}
                />
              ))}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      );
    };
  }),
  { ssr: false, loading: () => <div className="h-[220px] flex items-center justify-center"><div className="w-6 h-6 border-2 border-[#D4A853]/30 border-t-[#D4A853] rounded-full animate-spin" /></div> }
);

// Product-wise profit detail
interface ProductProfit {
  productId: string;
  productName: string;
  quantitySold: number;
  revenue: number;
  cost: number;
  profit: number;
  margin: number; // percentage
}

// v2.49.0 — one profit SOURCE line inside a day's expanded breakdown
// (every sale bill / service income-expense / extra income entry of that day)
type DaySourceItem =
  | { kind: 'sale'; name: string; qty: number; profit: number }
  | { kind: 'service'; name: string; cat: 'repairing' | 'withdraw-deposit'; income: boolean; amount: number }
  | { kind: 'extra'; name: string; amount: number };

// One date row of the Day-wise Profit list (same canonical profit definition
// as the total card: sale profit + net service + extra income)
interface DayProfitRow {
  date: string;
  saleProfit: number;
  serviceNet: number;
  extra: number;
  total: number;
  items: DaySourceItem[];
}

// Date range preset
type DatePreset = 'today' | 'yesterday' | '7days' | '30days' | 'thisMonth' | 'custom';

const presetLabels: Record<DatePreset, { en: string; bn: string; hi: string }> = {
  today: { en: 'Today', bn: 'আজ', hi: 'आज' },
  yesterday: { en: 'Yesterday', bn: 'গতকাল', hi: 'कल' },
  '7days': { en: '7 Days', bn: '৭ দিন', hi: '7 दिन' },
  '30days': { en: '30 Days', bn: '৩০ দিন', hi: '30 दिन' },
  thisMonth: { en: 'This Month', bn: 'এই মাস', hi: 'इस महीने' },
  custom: { en: 'Custom', bn: 'কাস্টম', hi: 'कस्टम' },
};

function getDateRange(preset: DatePreset, customFrom?: string, customTo?: string): { from: string; to: string } {
  const today = localDateStr();
  switch (preset) {
    case 'today':
      return { from: today, to: today };
    case 'yesterday': {
      const y = new Date();
      y.setDate(y.getDate() - 1);
      const yStr = localDateStr(y);
      return { from: yStr, to: yStr };
    }
    case '7days': {
      const d = new Date();
      d.setDate(d.getDate() - 6);
      return { from: localDateStr(d), to: today };
    }
    case '30days': {
      const d = new Date();
      d.setDate(d.getDate() - 29);
      return { from: localDateStr(d), to: today };
    }
    case 'thisMonth': {
      const now = new Date();
      const firstDay = new Date(now.getFullYear(), now.getMonth(), 1);
      return { from: localDateStr(firstDay), to: today };
    }
    case 'custom': {
      // Guard against inverted custom ranges (from > to) — swap instead of silently showing nothing.
      const from = customFrom || today;
      const to = customTo || today;
      return from <= to ? { from, to } : { from: to, to: from };
    }
    default:
      return { from: today, to: today };
  }
}

export default function ProfitScreen() {
  const user = useAppStore(s => s.user);
  const language = useAppStore(s => s.language);

  const [preset, setPreset] = useState<DatePreset>('today');
  const [customFrom, setCustomFrom] = useState(localDateStr());
  const [customTo, setCustomTo] = useState(localDateStr());
  const [showDatePicker, setShowDatePicker] = useState(false);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [serviceTransactions, setServiceTransactions] = useState<ServiceTransaction[]>([]);
  const [extraIncome, setExtraIncome] = useState<ExtraIncome[]>([]);
  // v2.79.0 — deleted-return profit guard: ids of returnExchanges records that
  // still exist; an erased entry's amount leaves every profit surface here.
  const [liveReturnIds, setLiveReturnIds] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(true);
  const [showAllProducts, setShowAllProducts] = useState(false);
  // v2.49.0 — which day's profit-source breakdown is expanded (one at a time)
  const [expandedDay, setExpandedDay] = useState<string | null>(null);

  const fetchData = useCallback(async () => {
    if (!user?.id) return;
    try {
      setLoading(true);
      const [txns, prods, svcTxns, eiRows, lrIds] = await Promise.all([
        getTransactionsOffline(user.id),
        getProductsOffline(user.id),
        getServiceTransactionsOffline(user.id),
        // v2.38.0: extra income adds DIRECTLY to the profit total
        getExtraIncomeOffline(user.id),
        // v2.79.0 — deleted-return profit guard: live return record ids.
        getLiveReturnIds(user.id),
      ]);
      setTransactions(txns || []);
      setProducts(prods || []);
      setServiceTransactions(svcTxns || []);
      setExtraIncome(eiRows || []);
      setLiveReturnIds(lrIds);
    } catch {
      toast.error(t('error', language));
    } finally {
      setLoading(false);
    }
  }, [user?.id, language]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  // Date range
  const dateRange = useMemo(() => getDateRange(preset, customFrom, customTo), [preset, customFrom, customTo]);

  // Filter SALES within date range — both SELL and STOCK_OUT are sales
  // (everyday selling happens through Stock Out; excluding it made the
  // Profit tab look broken). Date compare uses slice(0,10) so legacy rows
  // stored with a full ISO timestamp still land inside their own day.
  const inRange = useCallback((d: string) => {
    const day = (d || '').slice(0, 10);
    return day >= dateRange.from && day <= dateRange.to;
  }, [dateRange]);

  const sellTransactions = useMemo(() => {
    // v2.47.0 audit: quantity CORRECTIONS (₹0 mirror rows) are not sales —
    // an un-flagged count used to book a phantom loss of qty × purchase price.
    // v2.79.0: orphaned return credits (owner deleted the entry) stop counting —
    // the deleted return's amount leaves the Profit tab entirely.
    return transactions.filter(t => isRevenueSale(t) && !isDeletedReturnCredit(t, liveReturnIds) && inRange(t.date));
  }, [transactions, inRange, liveReturnIds]);

  // Product map for quick lookup
  const productMap = useMemo(() => {
    const map = new Map<string, Product>();
    for (const p of products) {
      map.set(p.id, p);
    }
    return map;
  }, [products]);

  // Cost basis uses the SNAPSHOT captured on the transaction at sale time —
  // editing a product's purchase price today must never rewrite historical profit.
  const costOf = useCallback((t: Transaction): number => {
    const snapshot = t.product?.purchasePrice;
    const current = productMap.get(t.productId)?.purchasePrice;
    return (t.quantity || 0) * (snapshot ?? current ?? 0);
  }, [productMap]);

  // Product-only profit (Revenue − Cost) — consistent with the stat cards below.
  const productProfit = useMemo(() => {
    let profit = 0;
    for (const t of sellTransactions) {
      profit += (t.totalAmount || 0) - costOf(t);
    }
    return profit;
  }, [sellTransactions, costOf]);

  // Calculate total profit for the selected period (product profit + net service income + extra income)
  const totalProfit = useMemo(() => {
    let profit = productProfit;
    // Add service income and subtract service expense
    const filteredServiceTxns = serviceTransactions.filter(
      s => inRange(s.date)
    );
    for (const s of filteredServiceTxns) {
      if (s.transactionType === 'income') {
        profit += s.amount || 0;
      } else {
        profit -= s.amount || 0;
      }
    }
    // v2.38.0: extra income entries in range are added DIRECTLY to profit
    for (const e of extraIncome) {
      if (inRange(e.date)) profit += e.amount || 0;
    }
    return profit;
  }, [productProfit, serviceTransactions, extraIncome, inRange]);

  const totalRevenue = useMemo(() => {
    return sellTransactions.reduce((sum, t) => sum + (t.totalAmount || 0), 0);
  }, [sellTransactions]);

  const totalCost = useMemo(() => {
    let cost = 0;
    for (const t of sellTransactions) {
      cost += costOf(t);
    }
    return cost;
  }, [sellTransactions, costOf]);

  const totalItemsSold = useMemo(() => {
    return sellTransactions.reduce((sum, t) => sum + (t.quantity || 0), 0);
  }, [sellTransactions]);

  // Product-wise profit breakdown
  const productProfits = useMemo(() => {
    const map = new Map<string, ProductProfit>();

    for (const t of sellTransactions) {
      const product = productMap.get(t.productId);
      // Deleted products still count — their sale-time snapshot (t.product) keeps
      // totals consistent with the breakdown.
      const name = product?.name ?? t.product?.name ?? 'Unknown';

      const existing = map.get(t.productId) || {
        productId: t.productId,
        productName: name,
        quantitySold: 0,
        revenue: 0,
        cost: 0,
        profit: 0,
        margin: 0,
      };

      const saleRevenue = t.totalAmount || 0;
      const saleCost = (t.quantity || 0) * (t.product?.purchasePrice ?? product?.purchasePrice ?? 0);

      existing.quantitySold += t.quantity || 0;
      existing.revenue += saleRevenue;
      existing.cost += saleCost;
      existing.profit += saleRevenue - saleCost;
      existing.margin = existing.revenue > 0 ? Math.round((existing.profit / existing.revenue) * 100) : 0;

      map.set(t.productId, existing);
    }

    // Sort by profit descending
    return Array.from(map.values()).sort((a, b) => b.profit - a.profit);
  }, [sellTransactions, productMap]);

  // v2.53.0 — largest single-product profit: the bar scale baseline (bars
  // stay meaningful even when the period's TOTAL profit is negative).
  const maxProductProfit = useMemo(
    () => productProfits.reduce((m, pp) => Math.max(m, Math.abs(pp.profit)), 0),
    [productProfits]
  );

  // Chart data - daily profit breakdown for the selected period
  const chartData = useMemo(() => {
    const dailyMap = new Map<string, { name: string; profit: number; revenue: number }>();

    // Fill all dates in range (local dates — never UTC)
    const [sy, sm, sd] = dateRange.from.split('-').map(Number);
    const [ey, em, ed] = dateRange.to.split('-').map(Number);
    const start = new Date(sy, (sm || 1) - 1, sd || 1);
    const end = new Date(ey, (em || 1) - 1, ed || 1);
    for (let d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) {
      const dateStr = localDateStr(d);
      const dayLabel = d.toLocaleDateString('en-US', { day: '2-digit', month: 'short' });
      dailyMap.set(dateStr, { name: dayLabel, profit: 0, revenue: 0 });
    }

    for (const t of sellTransactions) {
      // Legacy rows can carry a full ISO timestamp — bucket by day, not raw string.
      const existing = dailyMap.get((t.date || '').slice(0, 10));
      if (existing) {
        const cost = (t.quantity || 0) * (t.product?.purchasePrice ?? productMap.get(t.productId)?.purchasePrice ?? 0);
        existing.revenue += t.totalAmount || 0;
        existing.profit += (t.totalAmount || 0) - cost;
      }
    }

    // v2.38.0: extra income lands on its own day's profit bar
    for (const e of extraIncome) {
      const existing = dailyMap.get((e.date || '').slice(0, 10));
      if (existing) existing.profit += e.amount || 0;
    }

    // v2.53.0 audit fix — net SERVICE income (income − expense) was missing
    // from the bars while the total card and the day rows include it, so a
    // day with a service entry showed a bar ≠ its own day total. Fold the
    // same net into the chart (canonical day-profit definition).
    for (const s of serviceTransactions) {
      const existing = dailyMap.get((s.date || '').slice(0, 10));
      if (!existing) continue;
      existing.profit += s.transactionType === 'income' ? (s.amount || 0) : -(s.amount || 0);
    }

    return Array.from(dailyMap.values());
  }, [sellTransactions, dateRange, productMap, extraIncome, serviceTransactions]);

  // v2.49.0 — Day-wise profit rows: every date in range that earned or lost
  // profit, with ALL of that day's profit sources (each sale, each service
  // income/expense, each extra income). Grouping uses the transaction's own
  // LOCAL day — `date` is normalized to YYYY-MM-DD at read time (legacy ISO
  // rows are sliced the same way), so rows always match the total card.
  const dayProfitRows = useMemo<DayProfitRow[]>(() => {
    const map = new Map<string, DayProfitRow>();
    const rowFor = (day: string): DayProfitRow => {
      let r = map.get(day);
      if (!r) {
        r = { date: day, saleProfit: 0, serviceNet: 0, extra: 0, total: 0, items: [] };
        map.set(day, r);
      }
      return r;
    };

    for (const t of sellTransactions) {
      const day = (t.date || '').slice(0, 10);
      if (!day) continue;
      const row = rowFor(day);
      const profit = (t.totalAmount || 0) - costOf(t);
      row.saleProfit += profit;
      row.items.push({
        kind: 'sale',
        name: productMap.get(t.productId)?.name ?? t.product?.name ?? 'Unknown',
        qty: t.quantity || 0,
        profit,
      });
    }

    for (const s of serviceTransactions) {
      if (!inRange(s.date)) continue;
      const day = (s.date || '').slice(0, 10);
      if (!day) continue;
      const row = rowFor(day);
      const income = s.transactionType === 'income';
      const amount = s.amount || 0;
      row.serviceNet += income ? amount : -amount;
      row.items.push({
        kind: 'service',
        name: s.purpose || (s.categoryType === 'repairing' ? 'Repairing' : 'Withdraw/Deposit'),
        cat: s.categoryType,
        income,
        amount,
      });
    }

    for (const e of extraIncome) {
      if (!inRange(e.date)) continue;
      const day = (e.date || '').slice(0, 10);
      if (!day) continue;
      const row = rowFor(day);
      row.extra += e.amount || 0;
      row.items.push({ kind: 'extra', name: e.sourceName || e.note || 'Extra Income', amount: e.amount || 0 });
    }

    const rows = Array.from(map.values());
    for (const r of rows) r.total = r.saleProfit + r.serviceNet + r.extra;
    rows.sort((a, b) => b.date.localeCompare(a.date));
    return rows;
  }, [sellTransactions, serviceTransactions, extraIncome, inRange, costOf, productMap]);

  // Display products - show top 5 by default, expandable
  const displayedProducts = useMemo(() => {
    return showAllProducts ? productProfits : productProfits.slice(0, 5);
  }, [productProfits, showAllProducts]);

  // Margin based on PRODUCT profit vs product revenue (service income would
  // otherwise push margin above 100%).
  const profitMargin = totalRevenue > 0 ? Math.round((productProfit / totalRevenue) * 100) : 0;

  // v2.49.0 — day-wise helpers
  const todayStr = localDateStr();
  const fmtDayLabel = (dateStr: string) => {
    const d = new Date(`${dateStr}T00:00:00`);
    if (Number.isNaN(d.getTime())) return dateStr;
    return d.toLocaleDateString('en-IN', { weekday: 'short', day: '2-digit', month: 'short' });
  };
  const daySrcLabels = {
    sale: language === 'bn' ? 'বিক্রি' : language === 'hi' ? 'बिक्री' : 'Sales',
    service: language === 'bn' ? 'সার্ভিস' : language === 'hi' ? 'सेवा' : 'Service',
    extra: language === 'bn' ? 'এক্সট্রা' : language === 'hi' ? 'अतिरिक्त' : 'Extra',
    sources: language === 'bn' ? 'টি সোর্স' : language === 'hi' ? 'स्रोत' : 'sources',
    today: language === 'bn' ? 'আজ' : language === 'hi' ? 'आज' : 'Today',
    dayTotal: language === 'bn' ? 'দিনের মোট প্রফিট' : language === 'hi' ? 'दिन का कुल लाभ' : "Day's Total Profit",
    productSale: language === 'bn' ? 'প্রোডাক্ট বিক্রি' : language === 'hi' ? 'उत्पाद बिक्री' : 'Product Sale',
    serviceIncome: language === 'bn' ? 'সার্ভিস আয়' : language === 'hi' ? 'सेवा आय' : 'Service Income',
    serviceExpense: language === 'bn' ? 'সার্ভিস খরচ' : language === 'hi' ? 'सेवा व्यय' : 'Service Expense',
    extraIncome: language === 'bn' ? 'এক্সট্রা আয়' : language === 'hi' ? 'अतिरिक्त आय' : 'Extra Income',
  };

  return (
    <div className="animated-bg min-h-screen pb-24">
      <div className="max-w-md mx-auto px-4 pt-4">
        {/* Header */}
        <div className="flex items-center justify-between mb-6">
          <div className="flex items-center gap-2">
            <TrendingUp size={24} className="text-emerald-400" />
            <h1 className="text-lg font-bold neon-glow">{t('profit', language)}</h1>
          </div>
        </div>

        {/* Date Selector */}
        <div className="mb-6">
          <button
            onClick={() => setShowDatePicker(!showDatePicker)}
            className="glass-card w-full p-4 flex items-center justify-between"
          >
            <div className="flex items-center gap-3">
              <Calendar size={18} className="text-emerald-400" />
              <div className="text-left">
                <p className="text-sm font-semibold">
                  {preset === 'custom'
                    ? `${dateRange.from} → ${dateRange.to}`
                    : presetLabels[preset]?.[language === 'bn' ? 'bn' : language === 'hi' ? 'hi' : 'en']
                  }
                </p>
                <p className="text-[10px] text-white/40">
                  {dateRange.from === dateRange.to
                    ? dateRange.from
                    : `${dateRange.from} — ${dateRange.to}`
                  }
                </p>
              </div>
            </div>
            <ChevronDown size={18} className={`text-white/40 transition-transform ${showDatePicker ? 'rotate-180' : ''}`} />
          </button>

          <AnimatePresence>
            {showDatePicker && (
              <motion.div
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto' }}
                exit={{ opacity: 0, height: 0 }}
                transition={{ duration: 0.2 }}
                className="overflow-hidden"
              >
                <div className="glass-card mt-2 p-4 space-y-3">
                  {/* Preset buttons */}
                  <div className="grid grid-cols-3 gap-2">
                    {(Object.keys(presetLabels) as DatePreset[]).map((p) => (
                      <button
                        key={p}
                        onClick={() => {
                          setPreset(p);
                          if (p !== 'custom') setShowDatePicker(false);
                        }}
                        className={`py-2 text-xs font-semibold rounded-xl transition-all ${
                          preset === p
                            ? 'neon-btn-solid'
                            : 'glass-card text-white/60 hover:text-white/80'
                        }`}
                      >
                        {presetLabels[p][language === 'bn' ? 'bn' : language === 'hi' ? 'hi' : 'en']}
                      </button>
                    ))}
                  </div>

                  {/* Custom date inputs */}
                  {preset === 'custom' && (
                    <div className="space-y-3 pt-2">
                      <div>
                        <label className="text-xs text-white/60 mb-1 block">
                          {language === 'bn' ? 'থেকে' : language === 'hi' ? 'से' : 'From'}
                        </label>
                        <input
                          type="date"
                          value={customFrom}
                          onChange={(e) => setCustomFrom(e.target.value)}
                          className="glass-input w-full px-4 py-2.5 text-sm"
                        />
                      </div>
                      <div>
                        <label className="text-xs text-white/60 mb-1 block">
                          {language === 'bn' ? 'পর্যন্ত' : language === 'hi' ? 'तक' : 'To'}
                        </label>
                        <input
                          type="date"
                          value={customTo}
                          onChange={(e) => setCustomTo(e.target.value)}
                          className="glass-input w-full px-4 py-2.5 text-sm"
                        />
                      </div>
                      <button
                        onClick={() => setShowDatePicker(false)}
                        className="neon-btn-solid w-full py-2.5 text-sm font-semibold"
                      >
                        {language === 'bn' ? 'প্রয়োগ করুন' : language === 'hi' ? 'लागू करें' : 'Apply'}
                      </button>
                    </div>
                  )}
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        {/* Total Profit Card */}
        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          className="glass-card-strong p-6 mb-6 text-center"
          style={{
            background: totalProfit >= 0
              ? 'linear-gradient(135deg, rgba(74, 222, 128, 0.08), rgba(212, 168, 83, 0.05))'
              : 'linear-gradient(135deg, rgba(248, 113, 113, 0.08), rgba(212, 168, 83, 0.05))',
            border: `1px solid ${totalProfit >= 0 ? 'rgba(74, 222, 128, 0.2)' : 'rgba(248, 113, 113, 0.2)'}`,
          }}
        >
          <p className="text-xs text-white/60 mb-1">
            {preset === 'today'
              ? (language === 'bn' ? 'আজকের প্রফিট' : language === 'hi' ? 'आज का लाभ' : "Today's Profit")
              : (language === 'bn' ? 'মোট প্রফিট' : language === 'hi' ? 'कुल लाभ' : 'Total Profit')
            }
          </p>
          <p className={`text-4xl font-bold ${totalProfit >= 0 ? 'text-green-400' : 'text-red-400'}`}>
            ₹{totalProfit.toLocaleString()}
          </p>
          <div className="flex items-center justify-center gap-4 mt-2">
            <span className="text-xs text-white/50">
              {language === 'bn' ? 'মার্জিন' : language === 'hi' ? 'मार्जिन' : 'Margin'}: <span className={profitMargin >= 0 ? 'text-green-400' : 'text-red-400'}>{profitMargin}%</span>
            </span>
            <span className="text-xs text-white/50">
              {language === 'bn' ? 'বিক্রি' : language === 'hi' ? 'बिक्री' : 'Sold'}: <span className="text-white/70">{totalItemsSold} pcs</span>
            </span>
          </div>
        </motion.div>

        {/* Stats Cards */}
        <div className="grid grid-cols-3 gap-3 mb-6">
          <div className="stat-card-green rounded-2xl p-4 text-center">
            <IndianRupee size={16} className="text-emerald-400 mx-auto mb-1" />
            <p className="text-[10px] text-white/50">{language === 'bn' ? 'আয়' : language === 'hi' ? 'आय' : 'Revenue'}</p>
            <p className="text-sm font-bold text-emerald-400">₹{totalRevenue.toLocaleString()}</p>
          </div>
          <div className="stat-card-orange rounded-2xl p-4 text-center">
            <Package size={16} className="text-orange-400 mx-auto mb-1" />
            <p className="text-[10px] text-white/50">{language === 'bn' ? 'খরচ' : language === 'hi' ? 'लागत' : 'Cost'}</p>
            <p className="text-sm font-bold text-orange-400">₹{totalCost.toLocaleString()}</p>
          </div>
          <div className="rounded-2xl p-4 text-center" style={{ background: totalProfit >= 0 ? 'rgba(74,222,128,0.08)' : 'rgba(248,113,113,0.08)', border: `1px solid ${totalProfit >= 0 ? 'rgba(74,222,128,0.15)' : 'rgba(248,113,113,0.15)'}` }}>
            <TrendingUp size={16} className={totalProfit >= 0 ? 'text-green-400 mx-auto mb-1' : 'text-red-400 mx-auto mb-1'} />
            <p className="text-[10px] text-white/50">{language === 'bn' ? 'প্রফিট' : language === 'hi' ? 'लाभ' : 'Profit'}</p>
            <p className={`text-sm font-bold ${totalProfit >= 0 ? 'text-green-400' : 'text-red-400'}`}>₹{totalProfit.toLocaleString()}</p>
          </div>
        </div>

        {/* Profit Graph */}
        <div className="glass-card p-4 mb-6">
          <div className="flex items-center gap-2 mb-3">
            <TrendingUp size={16} className="text-emerald-400" />
            <h2 className="text-sm font-bold">
              {language === 'bn' ? 'প্রফিট গ্রাফ' : language === 'hi' ? 'लाभ ग्राफ' : 'Profit Graph'}
            </h2>
          </div>
          {loading ? (
            <div className="h-[220px] flex items-center justify-center text-white/40">
              {t('loading', language)}
            </div>
          ) : chartData.length === 0 || chartData.every(d => d.profit === 0 && d.revenue === 0) ? (
            <div className="h-[220px] flex items-center justify-center text-white/40">
              {t('noData', language)}
            </div>
          ) : (
            <LazyBarChart data={chartData} />
          )}
        </div>

        {/* v2.49.0 — Day-wise Profit: tap any date's profit → ALL profit sources of that day */}
        <div className="mb-6">
          <div className="flex items-center gap-2 mb-3">
            <CalendarDays size={16} className="text-emerald-400" />
            <h2 className="text-sm font-bold">
              {language === 'bn' ? 'দিন অনুযায়ী প্রফিট' : language === 'hi' ? 'दिनवार लाभ' : 'Day-wise Profit'}
            </h2>
          </div>

          {loading ? (
            <div className="text-center py-8 text-white/40">{t('loading', language)}</div>
          ) : dayProfitRows.length === 0 ? (
            <div className="glass-card p-6 text-center text-white/40">{t('noData', language)}</div>
          ) : (
            <div className="space-y-2 max-h-96 overflow-y-auto">
              {dayProfitRows.map((row, idx) => {
                const expanded = expandedDay === row.date;
                const subParts: string[] = [];
                if (row.saleProfit !== 0) subParts.push(`${daySrcLabels.sale} ₹${row.saleProfit.toLocaleString()}`);
                if (row.serviceNet !== 0) subParts.push(`${daySrcLabels.service} ₹${row.serviceNet.toLocaleString()}`);
                if (row.extra !== 0) subParts.push(`${daySrcLabels.extra} ₹${row.extra.toLocaleString()}`);
                return (
                  <motion.div
                    key={row.date}
                    initial={{ opacity: 0, x: -10 }}
                    animate={{ opacity: 1, x: 0 }}
                    transition={{ delay: Math.min(idx * 0.03, 0.3) }}
                    className="glass-card overflow-hidden"
                  >
                    {/* date row — the tap target (date's profit) */}
                    <button
                      onClick={() => setExpandedDay(expanded ? null : row.date)}
                      className="w-full p-4 flex items-center justify-between gap-3 text-left"
                      aria-expanded={expanded}
                      aria-label={`${fmtDayLabel(row.date)} profit ₹${row.total.toLocaleString()}`}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-sm font-semibold">{fmtDayLabel(row.date)}</span>
                          {row.date === todayStr && (
                            <span className="text-[9px] px-1.5 py-0.5 rounded-full bg-[#D4A853]/20 text-[#D4A853] font-semibold">
                              {daySrcLabels.today}
                            </span>
                          )}
                          <span className="text-[9px] px-1.5 py-0.5 rounded-full bg-white/5 text-white/50 font-medium">
                            {row.items.length} {daySrcLabels.sources}
                          </span>
                        </div>
                        <p className="text-[10px] text-white/40 mt-1 truncate">
                          {subParts.length > 0 ? subParts.join(' · ') : `₹${row.total.toLocaleString()}`}
                        </p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className={`text-sm font-bold ${row.total >= 0 ? 'text-green-400' : 'text-red-400'}`}>
                          ₹{row.total.toLocaleString()}
                        </span>
                        <ChevronDown size={16} className={`text-white/40 transition-transform ${expanded ? 'rotate-180' : ''}`} />
                      </div>
                    </button>

                    {/* expanded — EVERY profit source of this day */}
                    <AnimatePresence>
                      {expanded && (
                        <motion.div
                          initial={{ height: 0, opacity: 0 }}
                          animate={{ height: 'auto', opacity: 1 }}
                          exit={{ height: 0, opacity: 0 }}
                          transition={{ duration: 0.2 }}
                          className="overflow-hidden"
                        >
                          <div className="px-4 pb-4 pt-3 border-t border-white/5 bg-white/[0.02] space-y-2.5">
                            {row.items.map((item, i) => {
                              const icon = item.kind === 'sale'
                                ? <Package size={13} className="text-emerald-400" />
                                : item.kind === 'service'
                                  ? (item.cat === 'repairing'
                                    ? <Wrench size={13} className={item.income ? 'text-emerald-400' : 'text-orange-400'} />
                                    : <ArrowLeftRight size={13} className={item.income ? 'text-emerald-400' : 'text-orange-400'} />)
                                  : <Sparkles size={13} className="text-[#D4A853]" />;
                              const kindLabel = item.kind === 'sale'
                                ? daySrcLabels.productSale
                                : item.kind === 'service'
                                  ? (item.income ? daySrcLabels.serviceIncome : daySrcLabels.serviceExpense)
                                  : daySrcLabels.extraIncome;
                              const amountText = item.kind === 'sale'
                                ? `${item.profit >= 0 ? '+' : '-'}₹${Math.abs(item.profit).toLocaleString()}`
                                : item.kind === 'service'
                                  ? `${item.income ? '+' : '-'}₹${Math.abs(item.amount).toLocaleString()}`
                                  : `+₹${Math.abs(item.amount).toLocaleString()}`;
                              const amountClass = item.kind === 'sale'
                                ? (item.profit >= 0 ? 'text-green-400' : 'text-red-400')
                                : item.kind === 'service'
                                  ? (item.income ? 'text-green-400' : 'text-orange-400')
                                  : 'text-green-400';
                              return (
                                <div key={`${row.date}-item-${i}`} className="flex items-center justify-between gap-3">
                                  <div className="flex items-center gap-2.5 min-w-0">
                                    <span className="w-7 h-7 rounded-lg bg-white/5 flex items-center justify-center shrink-0">
                                      {icon}
                                    </span>
                                    <div className="min-w-0">
                                      <p className="text-xs font-medium truncate">
                                        {item.kind === 'sale' && item.qty > 1 ? `${item.name} ×${item.qty}` : item.name}
                                      </p>
                                      <p className="text-[9px] text-white/35">{kindLabel}</p>
                                    </div>
                                  </div>
                                  <span className={`text-xs font-bold shrink-0 ${amountClass}`}>{amountText}</span>
                                </div>
                              );
                            })}
                            {/* day total — equals the tapped profit above */}
                            <div className="flex items-center justify-between pt-2.5 mt-0.5 border-t border-white/5">
                              <span className="text-xs font-semibold text-white/60">{daySrcLabels.dayTotal}</span>
                              <span className={`text-xs font-bold ${row.total >= 0 ? 'text-green-400' : 'text-red-400'}`}>
                                ₹{row.total.toLocaleString()}
                              </span>
                            </div>
                          </div>
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </motion.div>
                );
              })}
            </div>
          )}
        </div>

        {/* Product-wise Profit Breakdown */}
        <div className="mb-6">
          <div className="flex items-center gap-2 mb-3">
            <Package size={16} className="text-emerald-400" />
            <h2 className="text-sm font-bold">
              {language === 'bn' ? 'প্রোডাক্ট অনুযায়ী প্রফিট' : language === 'hi' ? 'उत्पाद अनुसार लाभ' : 'Product-wise Profit'}
            </h2>
          </div>

          {loading ? (
            <div className="text-center py-8 text-white/40">{t('loading', language)}</div>
          ) : productProfits.length === 0 ? (
            <div className="glass-card p-6 text-center text-white/40">
              {t('noData', language)}
            </div>
          ) : (
            <div className="space-y-2">
              {displayedProducts.map((pp, idx) => (
                <motion.div
                  key={pp.productId}
                  initial={{ opacity: 0, x: -10 }}
                  animate={{ opacity: 1, x: 0 }}
                  transition={{ delay: idx * 0.04 }}
                  className="glass-card p-4"
                >
                  <div className="flex items-start justify-between">
                    <div className="flex-1">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-semibold">{pp.productName}</span>
                        <span className={`text-[10px] px-1.5 py-0.5 rounded-full font-medium ${
                          pp.profit >= 0 ? 'bg-green-500/20 text-green-400' : 'bg-red-500/20 text-red-400'
                        }`}>
                          {pp.margin}%
                        </span>
                      </div>
                      <div className="flex items-center gap-3 mt-1.5">
                        <span className="text-[11px] text-white/50">
                          {language === 'bn' ? 'বিক্রি' : language === 'hi' ? 'बिक्री' : 'Sold'}: {pp.quantitySold}
                        </span>
                        <span className="text-[11px] text-white/50">
                          {language === 'bn' ? 'আয়' : language === 'hi' ? 'आय' : 'Rev'}: ₹{pp.revenue.toLocaleString()}
                        </span>
                        <span className="text-[11px] text-white/50">
                          {language === 'bn' ? 'খরচ' : language === 'hi' ? 'लागत' : 'Cost'}: ₹{pp.cost.toLocaleString()}
                        </span>
                      </div>
                    </div>
                    <div className="text-right flex items-center gap-1">
                      {pp.profit >= 0 ? (
                        <ArrowUpRight size={14} className="text-green-400" />
                      ) : (
                        <ArrowDownRight size={14} className="text-red-400" />
                      )}
                      <span className={`text-sm font-bold ${pp.profit >= 0 ? 'text-green-400' : 'text-red-400'}`}>
                        ₹{pp.profit.toLocaleString()}
                      </span>
                    </div>
                  </div>

                  {/* Profit bar visual — v2.53.0: scale against the largest
                      single-product profit so a net-LOSS period (total ≤ 0)
                      still shows meaningful bars instead of collapsing every
                      positive product to 0 width. */}
                  <div className="mt-2 h-1.5 rounded-full bg-white/5 overflow-hidden">
                    <div
                      className="h-full rounded-full transition-all"
                      style={{
                        width: `${Math.min(100, maxProductProfit > 0 ? (Math.abs(pp.profit) / maxProductProfit) * 100 : 0)}%`,
                        background: pp.profit >= 0
                          ? 'linear-gradient(90deg, #4ade80, #22c55e)'
                          : 'linear-gradient(90deg, #f87171, #ef4444)',
                      }}
                    />
                  </div>
                </motion.div>
              ))}

              {/* Show more / less */}
              {productProfits.length > 5 && (
                <button
                  onClick={() => setShowAllProducts(!showAllProducts)}
                  className="w-full py-3 text-xs font-semibold text-emerald-400 hover:text-emerald-300 transition-colors"
                >
                  {showAllProducts
                    ? (language === 'bn' ? 'কম দেখান' : language === 'hi' ? 'कम दिखाएं' : 'Show Less')
                    : (language === 'bn' ? `আরও ${productProfits.length - 5}টি দেখুন` : language === 'hi' ? `और ${productProfits.length - 5} देखें` : `Show ${productProfits.length - 5} more`)
                  }
                </button>
              )}
            </div>
          )}
        </div>

        {/* Service Income Breakdown */}
        {!loading && serviceTransactions.length > 0 && (() => {
          const filteredSvcTxns = serviceTransactions.filter(
            s => inRange(s.date)
          );
          const repairingIncome = filteredSvcTxns
            .filter(s => s.categoryType === 'repairing' && s.transactionType === 'income')
            .reduce((sum, s) => sum + (s.amount || 0), 0);
          const repairingExpense = filteredSvcTxns
            .filter(s => s.categoryType === 'repairing' && s.transactionType === 'expense')
            .reduce((sum, s) => sum + (s.amount || 0), 0);
          const wdIncome = filteredSvcTxns
            .filter(s => s.categoryType === 'withdraw-deposit' && s.transactionType === 'income')
            .reduce((sum, s) => sum + (s.amount || 0), 0);
          const wdExpense = filteredSvcTxns
            .filter(s => s.categoryType === 'withdraw-deposit' && s.transactionType === 'expense')
            .reduce((sum, s) => sum + (s.amount || 0), 0);
          const totalServiceIncome = repairingIncome + wdIncome;
          const totalServiceExpense = repairingExpense + wdExpense;

          if (totalServiceIncome === 0 && totalServiceExpense === 0) return null;

          return (
            <div className="mb-6">
              <div className="flex items-center gap-2 mb-3">
                <TrendingUp size={16} className="text-emerald-400" />
                <h2 className="text-sm font-bold">
                  {language === 'bn' ? 'সার্ভিস আয়' : language === 'hi' ? 'सेवा आय' : 'Service Income'}
                </h2>
              </div>
              <div className="space-y-2">
                {/* Repairing */}
                <motion.div
                  initial={{ opacity: 0, x: -10 }}
                  animate={{ opacity: 1, x: 0 }}
                  className="glass-card p-4"
                >
                  <div className="flex items-start justify-between">
                    <div className="flex-1">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-semibold">🔧 Repairing</span>
                      </div>
                      <div className="flex items-center gap-3 mt-1.5">
                        <span className="text-[11px] text-green-400">
                          {language === 'bn' ? 'আয়' : language === 'hi' ? 'आय' : 'Income'}: ₹{repairingIncome.toLocaleString()}
                        </span>
                        <span className="text-[11px] text-orange-400">
                          {language === 'bn' ? 'খরচ' : language === 'hi' ? 'लागत' : 'Expense'}: ₹{repairingExpense.toLocaleString()}
                        </span>
                      </div>
                    </div>
                    <div className="text-right flex items-center gap-1">
                      {(repairingIncome - repairingExpense) >= 0 ? (
                        <ArrowUpRight size={14} className="text-green-400" />
                      ) : (
                        <ArrowDownRight size={14} className="text-red-400" />
                      )}
                      <span className={`text-sm font-bold ${(repairingIncome - repairingExpense) >= 0 ? 'text-green-400' : 'text-red-400'}`}>
                        ₹{(repairingIncome - repairingExpense).toLocaleString()}
                      </span>
                    </div>
                  </div>
                </motion.div>

                {/* Withdraw/Deposit */}
                <motion.div
                  initial={{ opacity: 0, x: -10 }}
                  animate={{ opacity: 1, x: 0 }}
                  transition={{ delay: 0.05 }}
                  className="glass-card p-4"
                >
                  <div className="flex items-start justify-between">
                    <div className="flex-1">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-semibold">💰 Withdraw/Deposit</span>
                      </div>
                      <div className="flex items-center gap-3 mt-1.5">
                        <span className="text-[11px] text-green-400">
                          {language === 'bn' ? 'আয়' : language === 'hi' ? 'आय' : 'Income'}: ₹{wdIncome.toLocaleString()}
                        </span>
                        <span className="text-[11px] text-orange-400">
                          {language === 'bn' ? 'খরচ' : language === 'hi' ? 'लागत' : 'Expense'}: ₹{wdExpense.toLocaleString()}
                        </span>
                      </div>
                    </div>
                    <div className="text-right flex items-center gap-1">
                      {(wdIncome - wdExpense) >= 0 ? (
                        <ArrowUpRight size={14} className="text-green-400" />
                      ) : (
                        <ArrowDownRight size={14} className="text-red-400" />
                      )}
                      <span className={`text-sm font-bold ${(wdIncome - wdExpense) >= 0 ? 'text-green-400' : 'text-red-400'}`}>
                        ₹{(wdIncome - wdExpense).toLocaleString()}
                      </span>
                    </div>
                  </div>
                </motion.div>
              </div>
            </div>
          );
        })()}

        {/* Summary */}
        {!loading && productProfits.length > 0 && (
          <div className="glass-card-strong p-4 mb-6">
            <div className="grid grid-cols-2 gap-3">
              <div className="text-center">
                <p className="text-[10px] text-white/40 mb-0.5">
                  {language === 'bn' ? 'সবচেয়ে লাভজনক' : language === 'hi' ? 'सबसे लाभदायक' : 'Most Profitable'}
                </p>
                <p className="text-sm font-bold text-green-400 truncate">
                  {productProfits[0]?.productName || '-'}
                </p>
                {/* v2.54.0 audit — sign-aware value: when EVERY product lost
                    money in the period the top (least-loss) product printed
                    as "+₹-1,234". */}
                <p className="text-xs text-green-400/70">
                  {(productProfits[0]?.profit ?? 0) >= 0 ? '+' : '-'}₹{Math.abs(productProfits[0]?.profit ?? 0).toLocaleString()}
                </p>
              </div>
              <div className="text-center">
                <p className="text-[10px] text-white/40 mb-0.5">
                  {language === 'bn' ? 'সর্বোচ্চ মার্জিন' : language === 'hi' ? 'उच्चतम मार्जिन' : 'Highest Margin'}
                </p>
                <p className="text-sm font-bold text-emerald-400 truncate">
                  {productProfits.length > 0
                    ? [...productProfits].sort((a, b) => b.margin - a.margin)[0]?.productName || '-'
                    : '-'
                  }
                </p>
                <p className="text-xs text-emerald-400/70">
                  {[...productProfits].sort((a, b) => b.margin - a.margin)[0]?.margin || 0}%
                </p>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
