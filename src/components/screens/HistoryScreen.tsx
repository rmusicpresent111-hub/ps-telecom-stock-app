'use client';

import { useEffect, useState, useMemo, useCallback, memo, useRef } from 'react';
import { useAppStore } from '@/store/appStore';
import { t } from '@/lib/i18n';
import { Transaction, Bill, BillingSettings, Product, ProductCode } from '@/lib/types';
import {
  getTransactionsOffline, getBillsOffline, deleteBillOffline, getBillingSettingsOffline, isRevenueSale,
  getProductsOffline, listProductCodesOffline,
} from '@/lib/offline-service';
import { registerBackModal } from '@/lib/modal-back';
import { Clock, Search, FileText, MessageCircle, Share2, Trash2, Download, Loader2, SlidersHorizontal, FileDown, Printer, X } from 'lucide-react';
import { toast } from 'sonner';
import { motion, AnimatePresence } from 'framer-motion';
import {
  generateBillPdf, downloadBlob, sendBillViaWhatsapp, formatMoney, formatDate,
} from '@/lib/bill-pdf';
import { toastWhatsappResult } from '@/lib/share-toasts';
import { printTransactionsReport, downloadInventoryCsv } from '@/lib/inventory-print';

type FilterType = 'ALL' | 'STOCK_IN' | 'STOCK_OUT' | 'SELL';
type ViewType = 'transactions' | 'bills';

// v2.59.0 PRD Phase 6 — non-sale stock-out reason → i18n key (also used by
// the CSV/print exports so every surface spells reasons identically).
const REASON_KEY: Record<string, 'reasonDamaged' | 'reasonLost' | 'reasonInternalUse' | 'reasonReturnSupplier' | 'reasonOther'> = {
  damaged: 'reasonDamaged',
  lost: 'reasonLost',
  'internal-use': 'reasonInternalUse',
  'return-to-supplier': 'reasonReturnSupplier',
  other: 'reasonOther',
};

function txnReasonLabel(txn: Transaction, lang: 'bn' | 'en' | 'hi'): string {
  // 'correction' is handled by the correction branch below — it must not fall
  // through to the reason map (E2E-found: it rendered as "Other").
  if (txn.type === 'STOCK_OUT' && typeof txn.reason === 'string'
      && txn.reason !== 'sale' && txn.reason !== 'correction') {
    return t(REASON_KEY[txn.reason] || 'reasonOther', lang);
  }
  if (txn.correction) return t('adjCorrection', lang);
  return '';
}

function txnTypeLabel(type: string, lang: 'bn' | 'en' | 'hi'): string {
  switch (type) {
    case 'STOCK_IN': return t('stockInLabel', lang);
    case 'STOCK_OUT': return t('stockOutLabel', lang);
    case 'SELL': return t('sellLabel', lang);
    default: return type;
  }
}

// ============ Date grouping helpers ============

interface DayGroup<T> {
  date: string;
  label: string;
  rows: T[];
  salesTotal: number;
  count: number;
  secondaryTotal: number; // stock-in total for txns / due total for bills
}

function todayStr(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function yesterdayStr(): string {
  const d = new Date();
  d.setDate(d.getDate() - 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function prettyDate(date: string, lang: 'bn' | 'en' | 'hi'): string {
  if (date === todayStr()) return t('today', lang);
  if (date === yesterdayStr()) return t('yesterday', lang);
  const d = new Date(`${date}T00:00:00`);
  if (Number.isNaN(d.getTime())) return date;
  return d.toLocaleDateString('en-GB', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' });
}

function groupByDate<T extends { date: string }>(
  rows: T[],
  lang: 'bn' | 'en' | 'hi',
  computeTotals: (rows: T[]) => { salesTotal: number; secondaryTotal: number }
): DayGroup<T>[] {
  const map = new Map<string, T[]>();
  for (const row of rows) {
    // v2.54.0 audit — legacy/cloud rows can lack `date`; using it raw as a Map
    // key made `undefined` a key and crashed the sort below on
    // `undefined.localeCompare`. Coerce to string so grouping can never throw.
    const key = String(row.date ?? '');
    const list = map.get(key) || [];
    list.push(row);
    map.set(key, list);
  }
  return Array.from(map.entries())
    .sort((a, b) => (b[0] || '').localeCompare(a[0] || ''))
    .map(([date, list]) => {
      const totals = computeTotals(list);
      return { date, label: prettyDate(date, lang), rows: list, count: list.length, ...totals };
    });
}

// ============ Components ============

const TransactionItem = memo(function TransactionItem({ txn, typeColor, typeLabel, language, canBill, onMakeBill }: {
  txn: Transaction;
  typeColor: { bg: string; text: string };
  typeLabel: string;
  language: 'bn' | 'en' | 'hi';
  canBill: boolean;
  onMakeBill: (txn: Transaction) => void;
}) {
  // v2.58.0 PRD Phase 5 — display the new optional fields: stock-out reason
  // (non-sale reasons are bookkeeping — flagged in orange), supplier,
  // reference no and the free-form note. Legacy rows lack them → chips
  // simply don't render.
  // v2.59.0 Phase 6 — correction rows (adjustment approvals / reversals) now
  // carry a distinct chip too, via the shared txnReasonLabel helper.
  const nonSaleReason = txn.type === 'STOCK_OUT'
    && typeof txn.reason === 'string'
    && txn.reason !== 'sale'
    && txn.reason !== 'correction'
    ? txn.reason : null;
  const isCorrection = !nonSaleReason && Boolean(txn.correction);
  const noteText = typeof txn.note === 'string' ? txn.note.trim() : '';
  const refText = typeof txn.referenceNo === 'string' ? txn.referenceNo.trim() : '';
  const supplierText = typeof txn.supplier === 'string' ? txn.supplier.trim() : '';
  const hasMeta = Boolean(nonSaleReason || isCorrection || supplierText || refText || noteText);
  return (
    <div className="glass-card p-4">
      <div className="flex items-start justify-between">
        <div className="flex items-start gap-3 flex-1">
          <span className={`text-[10px] px-2 py-1 rounded-full font-semibold ${typeColor.bg} ${typeColor.text}`}>
            {typeLabel}
          </span>
          <div className="flex-1">
            <p className="text-sm font-medium">
              {txn.product?.name || 'Unknown Product'}
            </p>
            <div className="flex items-center gap-2 mt-1">
              <span className="text-xs text-white/50">×{txn.quantity}</span>
              <span className="text-xs text-white/50">₹{txn.unitPrice}/unit</span>
            </div>
            {/* v2.58.0 Phase 5 — reason / supplier / reference / note chips */}
            {hasMeta && (
              <div className="flex flex-wrap items-center gap-1.5 mt-2">
                {nonSaleReason && (
                  <span className="text-[10px] px-2 py-0.5 rounded-full bg-orange-500/15 border border-orange-500/30 text-orange-400 font-semibold">
                    {t(REASON_KEY[nonSaleReason] || 'reasonOther', language)}
                  </span>
                )}
                {isCorrection && (
                  <span className="text-[10px] px-2 py-0.5 rounded-full bg-violet-500/15 border border-violet-500/30 text-violet-300 font-semibold">
                    {t('adjCorrection', language)}
                  </span>
                )}
                {supplierText && (
                  <span className="text-[10px] px-2 py-0.5 rounded-full bg-white/5 border border-white/10 text-white/60">
                    {t('supplier', language)}: {supplierText}
                  </span>
                )}
                {refText && (
                  <span className="text-[10px] px-2 py-0.5 rounded-full bg-white/5 border border-white/10 text-white/60">
                    #{refText}
                  </span>
                )}
                {noteText && (
                  <span className="text-[10px] text-white/40 italic w-full truncate" title={noteText}>
                    “{noteText}”
                  </span>
                )}
              </div>
            )}
          </div>
        </div>
        <div className="text-right ml-3">
          {/* v2.54.0 audit — legacy rows may lack totalAmount; raw .toLocaleString crashed */}
          <p className={`text-sm font-bold ${typeColor.text}`}>₹{(Number(txn.totalAmount) || 0).toLocaleString()}</p>
          <p className="text-[10px] text-white/40">
            {new Date(txn.createdAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}
          </p>
        </div>
      </div>
      {canBill && (
        <button
          onClick={() => onMakeBill(txn)}
          className="mt-3 w-full py-2 text-xs font-semibold rounded-lg bg-amber-500/15 border border-amber-500/30 text-amber-300 flex items-center justify-center gap-1.5 hover:bg-amber-500/25 transition-colors"
        >
          <FileText size={13} /> {t('makeBill', language)}
        </button>
      )}
    </div>
  );
});

export default function HistoryScreen() {
  const user = useAppStore(s => s.user);
  const language = useAppStore(s => s.language);
  const historyView = useAppStore(s => s.historyView);
  const setHistoryView = useAppStore(s => s.setHistoryView);
  const setPendingBillData = useAppStore(s => s.setPendingBillData);
  const setSelectedBillId = useAppStore(s => s.setSelectedBillId);
  const navigateTo = useAppStore(s => s.navigateTo);

  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [bills, setBills] = useState<Bill[]>([]);
  const [billingSettings, setBillingSettings] = useState<BillingSettings | null>(null);
  const [filter, setFilter] = useState<FilterType>('ALL');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [busyBillId, setBusyBillId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Bill | null>(null);
  // v2.59.0 PRD Phase 6 — advanced filters (date range / staff / reference)
  // + code/sku resolution data (products + productCodes → productId map).
  const [products, setProducts] = useState<Product[]>([]);
  const [productCodes, setProductCodes] = useState<ProductCode[]>([]);
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [staffFilter, setStaffFilter] = useState('');
  const [refFilter, setRefFilter] = useState('');
  const [showFilters, setShowFilters] = useState(false);
  const shopName = useAppStore(s => s.shopName);

  // Hardware/browser back closes the delete dialog instead of navigating away
  useEffect(() => {
    if (!deleteTarget) return;
    return registerBackModal(() => setDeleteTarget(null));
  }, [deleteTarget]);

  // Load BOTH lists in parallel once — local IndexedDB is instant.
  // v2.59.0 Phase 6 — products + productCodes ride along (code/sku search).
  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!user?.id) return;
      setLoading(true);
      try {
        const [txns, billRows, settings, prodRows, codeRows] = await Promise.all([
          getTransactionsOffline(user.id),
          getBillsOffline(user.id),
          getBillingSettingsOffline(user.id),
          getProductsOffline(user.id),
          listProductCodesOffline(user.id),
        ]);
        if (cancelled) return;
        setTransactions(txns || []);
        setBills(billRows || []);
        setBillingSettings(settings);
        setProducts(Array.isArray(prodRows) ? prodRows : []);
        setProductCodes(Array.isArray(codeRows) ? codeRows : []);
      } catch {
        if (!cancelled) toast.error(t('error', language));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [user?.id, language]);

  // v2.48.0 audit fix: cart bills carry ONE txn id per cart line —
  // `transactionIds[]` — and only [0] is mirrored into `transactionId`.
  // Checking only `transactionId` let sibling cart lines still show
  // "Make Bill", minting a SECOND full bill for the same goods (money and
  // dues double-counted). The set now covers both fields, exactly like the
  // cash-book exclusion set (offline-service billTxnIds).
  const billedTxnIds = useMemo(() => {
    const s = new Set<string>();
    for (const b of bills) {
      if (b.transactionId) s.add(b.transactionId);
      if (Array.isArray(b.transactionIds)) {
        for (const x of b.transactionIds) if (typeof x === 'string' && x !== '') s.add(x);
      }
    }
    return s;
  }, [bills]);

  // v2.59.0 Phase 6 — code/sku/barcode → productId resolution map. The search
  // box then matches transactions whose product carries that code (PRD §2:
  // search by code/SKU). Partial matches match (substring, case-insensitive).
  const codeToProductIds = useMemo(() => {
    const m = new Map<string, Set<string>>();
    const add = (code: unknown, pid: string) => {
      const k = String(code ?? '').trim().toLowerCase();
      if (!k) return;
      let s = m.get(k);
      if (!s) { s = new Set(); m.set(k, s); }
      s.add(pid);
    };
    for (const p of products) {
      add(p.sku, p.id);
      add(p.barcode, p.id);
      add(p.internalCode, p.id);
    }
    for (const c of productCodes) add(c.code, c.productId);
    return m;
  }, [products, productCodes]);

  const matchedProductIds = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return null;
    const ids = new Set<string>();
    for (const [code, set] of codeToProductIds) {
      if (code.includes(q)) for (const id of set) ids.add(id);
    }
    return ids.size > 0 ? ids : null;
  }, [codeToProductIds, search]);

  // Client-side filtering — instant, no refetch.
  // v2.59.0 Phase 6: date range + staff + reference filters, and the search
  // box now also matches supplier / reference / note / staff / code-SKU.
  const filteredTxns = useMemo(() => {
    let rows = filter === 'ALL' ? transactions : transactions.filter(x => x.type === filter);
    if (fromDate) rows = rows.filter(x => String(x.date || '') >= fromDate);
    if (toDate) rows = rows.filter(x => String(x.date || '') <= toDate);
    const staffQ = staffFilter.trim().toLowerCase();
    if (staffQ) rows = rows.filter(x => String(x.createdBy || '').toLowerCase().includes(staffQ));
    const refQ = refFilter.trim().toLowerCase();
    if (refQ) rows = rows.filter(x => String(x.referenceNo || '').toLowerCase().includes(refQ));
    const q = search.trim().toLowerCase();
    if (q) {
      rows = rows.filter(x =>
        (x.product?.name || '').toLowerCase().includes(q) ||
        String(x.unitPrice).includes(q) ||
        String(x.referenceNo || '').toLowerCase().includes(q) ||
        String(x.supplier || '').toLowerCase().includes(q) ||
        String(x.note || '').toLowerCase().includes(q) ||
        String(x.createdBy || '').toLowerCase().includes(q) ||
        (matchedProductIds?.has(x.productId) ?? false)
      );
    }
    return rows;
  }, [transactions, filter, search, fromDate, toDate, staffFilter, refFilter, matchedProductIds]);

  const activeFilterCount = (fromDate ? 1 : 0) + (toDate ? 1 : 0) + (staffFilter.trim() ? 1 : 0) + (refFilter.trim() ? 1 : 0);

  const clearFilters = () => {
    setFromDate('');
    setToDate('');
    setStaffFilter('');
    setRefFilter('');
  };

  const filteredBills = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return bills;
    // v2.53.0 audit: mirror the service-level guard — cloud-synced/imported
    // rows can lack these fields, and one malformed row must not crash the
    // whole bills search.
    return bills.filter(b =>
      String(b.customerName ?? '').toLowerCase().includes(q) ||
      String(b.customerMobile ?? '').includes(q) ||
      String(b.billNumber ?? '').toLowerCase().includes(q) ||
      (Array.isArray(b.items) ? b.items : []).some(i => String(i?.name ?? '').toLowerCase().includes(q))
    );
  }, [bills, search]);

  const txnGroups = useMemo(
    () => groupByDate(filteredTxns, language, (rows) => ({
      // v2.54.0 audit — Number||0 guards stop NaN totals from legacy rows
      salesTotal: rows.filter(r => isRevenueSale(r)).reduce((s, r) => s + (Number(r.totalAmount) || 0), 0),
      secondaryTotal: rows.filter(r => r.type === 'STOCK_IN').reduce((s, r) => s + (Number(r.totalAmount) || 0), 0),
    })),
    [filteredTxns, language]
  );

  const billGroups = useMemo(
    () => groupByDate(filteredBills, language, (rows) => ({
      // v2.54.0 audit — Number||0 guards stop NaN totals from legacy rows
      salesTotal: rows.reduce((s, b) => s + (Number(b.total) || 0), 0),
      secondaryTotal: rows.reduce((s, b) => s + (Number(b.dueAmount) || 0), 0),
    })),
    [filteredBills, language]
  );

  // ---- Bill actions ----
  // v2.35.0 audit: same-frame double-tap guard (two native share sheets)
  const withPdfBusyRef = useRef(false);
  const withPdf = useCallback(async (bill: Bill, action: 'whatsapp' | 'share' | 'download' | 'view') => {
    if (!user?.id) return;
    if (withPdfBusyRef.current) return;
    withPdfBusyRef.current = true;
    setBusyBillId(bill.id);
    try {
      const pdf = await generateBillPdf(bill, {
        signatureDataUrl: billingSettings?.signatureDataUrl,
        qrCodeDataUrl: billingSettings?.qrCodeDataUrl,
        upiId: billingSettings?.upiId,
        thankYouNote: billingSettings?.thankYouNote,
        termsText: billingSettings?.termsText,
        proprietorName: billingSettings?.proprietorName,
      });
      if (action === 'download') {
        downloadBlob(pdf.blob, pdf.fileName);
        toast.success(t('downloadPdf', language) + ' ✓');
        return;
      }
      if (action === 'view') {
        const url = URL.createObjectURL(pdf.blob);
        window.open(url, '_blank');
        setTimeout(() => URL.revokeObjectURL(url), 60000);
        return;
      }
      if (action === 'whatsapp') {
        // Native share sheet WITH the PDF attached → WhatsApp; fallback: download + wa.me
        const result = await sendBillViaWhatsapp(bill, pdf);
        toastWhatsappResult(result, language);
        return;
      }
      // share — same engine, without the "PDF attached" note
      const result = await sendBillViaWhatsapp(bill, pdf, { pdfNote: false });
      toastWhatsappResult(result, language);
    } catch (error) {
      toast.error((error as Error).message || t('error', language));
    } finally {
      withPdfBusyRef.current = false;
      setBusyBillId(null);
    }
  }, [user?.id, language, billingSettings]);

  const handleDeleteBill = useCallback(async () => {
    if (!user?.id || !deleteTarget) return;
    try {
      await deleteBillOffline(deleteTarget.id, user.id);
      setBills(prev => prev.filter(b => b.id !== deleteTarget.id));
      // v2.53.0 audit: the deleted bill's sale lines just got stamped
      // `billDeleted` — refetch transactions so the list reflects the voided
      // lines immediately (and "Make Bill" disappears for them).
      try {
        setTransactions(await getTransactionsOffline(user.id));
      } catch { /* keep the current list */ }
      toast.success(t('billDeleted', language));
    } catch {
      toast.error(t('error', language));
    } finally {
      setDeleteTarget(null);
    }
  }, [user?.id, deleteTarget, language]);

  const handleMakeBillFromTxn = useCallback((txn: Transaction) => {
    setPendingBillData({
      transactionId: txn.id,
      productId: txn.productId,
      productName: txn.product?.name || 'Product',
      quantity: txn.quantity,
      unitPrice: txn.unitPrice,
      totalAmount: txn.totalAmount,
      date: txn.date,
    });
    navigateTo('invoice');
  }, [setPendingBillData, navigateTo]);

  // ---- v2.59.0 Phase 6 — CSV export of the FILTERED transactions ----
  const handleCsv = useCallback(() => {
    const header = [
      t('date', language), 'Time', t('typeLabel', language), t('productName', language),
      t('quantity', language), t('price', language), 'Total', t('reasonLabel', language),
      t('supplier', language), t('referenceLabel', language), t('notesLabel', language),
      t('staffLabel', language),
    ];
    const rows = filteredTxns.map(x => {
      const d = new Date(x.createdAt);
      const time = Number.isNaN(d.getTime()) ? '' :
        `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
      return [
        String(x.date || ''), time, txnTypeLabel(x.type, language),
        x.product?.name || '', x.quantity, x.unitPrice, Number(x.totalAmount) || 0,
        txnReasonLabel(x, language), x.supplier || '', x.referenceNo || '',
        x.note || '', x.createdBy || '',
      ];
    });
    downloadInventoryCsv(`ps-telecom-transactions-${new Date().toISOString().slice(0, 10)}.csv`, [header, ...rows]);
    toast.success(t('csvDownloaded', language));
  }, [filteredTxns, language]);

  // ---- v2.59.0 Phase 6 — printable stock movement report ----
  const handlePrint = useCallback(() => {
    const filterLabel = filter === 'ALL' ? 'All' : txnTypeLabel(filter, language);
    const parts: string[] = [filterLabel];
    if (fromDate) parts.push(`${t('dateFrom', language)}: ${fromDate}`);
    if (toDate) parts.push(`${t('dateTo', language)}: ${toDate}`);
    if (staffFilter.trim()) parts.push(`${t('staffLabel', language)}: ${staffFilter.trim()}`);
    if (refFilter.trim()) parts.push(`${t('referenceLabel', language)}: ${refFilter.trim()}`);
    if (search.trim()) parts.push(`"${search.trim()}"`);
    const revenueTotal = filteredTxns.filter(r => isRevenueSale(r)).reduce((s, r) => s + (Number(r.totalAmount) || 0), 0);
    const inTotal = filteredTxns.filter(r => r.type === 'STOCK_IN').reduce((s, r) => s + (Number(r.totalAmount) || 0), 0);
    printTransactionsReport({
      shopName: shopName || 'PS TELECOM',
      lang: language,
      headers: {
        date: t('date', language),
        type: t('typeLabel', language),
        product: t('productName', language),
        box: t('boxNumber', language),
        qty: t('quantity', language),
        unit: t('price', language),
        total: 'Total',
        reason: t('reasonLabel', language),
        supplier: t('supplier', language),
        ref: t('referenceLabel', language),
        note: t('notesLabel', language),
        staff: t('staffLabel', language),
      },
      rows: filteredTxns.map(x => {
        const d = new Date(x.createdAt);
        const time = Number.isNaN(d.getTime()) ? undefined :
          `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
        const typeClass = x.type === 'STOCK_IN' ? 'in' : x.type === 'SELL' ? 'sell' : x.type === 'STOCK_OUT' ? 'out' : 'other';
        return {
          date: String(x.date || ''),
          time,
          typeLabel: txnTypeLabel(x.type, language),
          typeClass,
          productName: x.product?.name || '—',
          boxNumber: undefined,
          quantity: Number(x.quantity) || 0,
          unitPrice: Number(x.unitPrice) || 0,
          totalAmount: Number(x.totalAmount) || 0,
          reasonLabel: txnReasonLabel(x, language),
          supplier: x.supplier || '',
          referenceNo: x.referenceNo || '',
          note: x.note || '',
          staff: x.createdBy || '',
        };
      }),
      filterSummary: parts.join(' · '),
      totals: [
        { label: t('soldAmount', language), value: formatMoney(revenueTotal) },
        { label: t('stockInLabel', language), value: formatMoney(inTotal) },
        { label: t('totalItems', language), value: String(filteredTxns.length) },
      ],
    });
  }, [filteredTxns, filter, fromDate, toDate, staffFilter, refFilter, search, language, shopName]);

  const filterTabs: { key: FilterType; label: string }[] = [
    { key: 'ALL', label: 'All' },
    { key: 'STOCK_IN', label: t('stockInLabel', language) },
    { key: 'STOCK_OUT', label: t('stockOutLabel', language) },
    { key: 'SELL', label: t('sellLabel', language) },
  ];

  const getTypeColor = (type: string) => {
    switch (type) {
      case 'STOCK_IN': return { bg: 'bg-green-500/20', text: 'text-green-400' };
      case 'STOCK_OUT': return { bg: 'bg-orange-500/20', text: 'text-orange-400' };
      case 'SELL': return { bg: 'bg-emerald-700/20', text: 'text-emerald-600' };
      default: return { bg: 'bg-emerald-500/20', text: 'text-emerald-400' };
    }
  };

  const getTypeLabel = (type: string) => {
    switch (type) {
      case 'STOCK_IN': return t('stockInLabel', language);
      case 'STOCK_OUT': return t('stockOutLabel', language);
      case 'SELL': return t('sellLabel', language);
      default: return type;
    }
  };

  const paymentLabel = (pm: string) => t((['cash', 'upi', 'card', 'due'].includes(pm) ? pm : 'cash') as 'cash', language);

  return (
    <div className="animated-bg min-h-screen pb-24">
      <div className="max-w-md mx-auto px-4 pt-4">
        {/* Header */}
        <div className="flex items-center justify-center mb-4">
          <div className="flex items-center gap-2">
            <Clock size={24} className="text-emerald-400" />
            <h1 className="text-lg font-bold neon-glow">{t('history', language)}</h1>
          </div>
        </div>

        {/* View switch: Transactions | Bills */}
        <div className="grid grid-cols-2 gap-2 p-1 glass-card rounded-xl mb-3">
          <button
            onClick={() => setHistoryView('transactions')}
            className={`py-2 text-xs font-semibold rounded-lg transition-all ${historyView === 'transactions' ? 'neon-btn-solid' : 'text-white/60'}`}
          >
            {t('transactionsLabel', language)}
          </button>
          <button
            onClick={() => setHistoryView('bills')}
            className={`py-2 text-xs font-semibold rounded-lg transition-all relative ${historyView === 'bills' ? 'neon-btn-solid' : 'text-white/60'}`}
          >
            <span className="inline-flex items-center gap-1.5">
              <FileText size={13} />
              {t('bills', language)}
              {bills.length > 0 && (
                <span className="text-[9px] bg-amber-500/30 text-amber-200 px-1.5 py-0.5 rounded-full">{bills.length}</span>
              )}
            </span>
          </button>
        </div>

        {/* Search (both views) */}
        <div className="relative mb-3">
          <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-white/40" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={historyView === 'bills'
              ? `${t('bills', language)} / ${t('customerName', language)} / ${t('search', language)}...`
              : `${t('searchProducts', language)}`}
            className="glass-input w-full pl-10 pr-4 py-2.5 text-sm"
          />
        </div>

        {/* Type filter + Phase 6 actions (transactions view only) */}
        {historyView === 'transactions' && (
          <>
            <div className="flex gap-2 mb-2 overflow-x-auto">
              {filterTabs.map((tab) => (
                <button
                  key={tab.key}
                  onClick={() => setFilter(tab.key)}
                  className={`px-4 py-2 text-xs font-semibold rounded-xl whitespace-nowrap transition-all ${
                    filter === tab.key ? 'neon-btn-solid' : 'glass-card text-white/60'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {/* v2.59.0 Phase 6 — advanced filters + CSV + print actions */}
            <div className="flex items-center gap-2 mb-3">
              <button
                onClick={() => setShowFilters(v => !v)}
                className={`flex-1 py-2 text-xs font-semibold rounded-xl flex items-center justify-center gap-1.5 transition-all ${
                  showFilters || activeFilterCount > 0 ? 'neon-btn-solid' : 'glass-card text-white/60'
                }`}
                aria-expanded={showFilters}
              >
                <SlidersHorizontal size={13} />
                {t('filtersLabel', language)}
                {activeFilterCount > 0 && (
                  <span className="text-[9px] bg-black/30 text-white px-1.5 py-0.5 rounded-full">{activeFilterCount}</span>
                )}
              </button>
              <button
                onClick={handleCsv}
                disabled={filteredTxns.length === 0}
                className="p-2.5 rounded-xl glass-card text-white/60 hover:text-emerald-400 transition-colors disabled:opacity-40"
                aria-label={t('csvLabel', language)}
                title={t('csvLabel', language)}
              >
                <FileDown size={16} />
              </button>
              <button
                onClick={handlePrint}
                disabled={filteredTxns.length === 0}
                className="p-2.5 rounded-xl glass-card text-white/60 hover:text-emerald-400 transition-colors disabled:opacity-40"
                aria-label={t('printLabel', language)}
                title={t('printLabel', language)}
              >
                <Printer size={16} />
              </button>
            </div>

            {showFilters && (
              <motion.div
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto' }}
                exit={{ opacity: 0, height: 0 }}
                className="glass-card p-4 mb-4 overflow-hidden"
              >
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="text-[10px] text-white/50 mb-1 block">{t('dateFrom', language)}</label>
                    <input
                      type="date"
                      value={fromDate}
                      onChange={(e) => setFromDate(e.target.value)}
                      className="glass-input w-full px-3 py-2 text-xs"
                      aria-label={t('dateFrom', language)}
                    />
                  </div>
                  <div>
                    <label className="text-[10px] text-white/50 mb-1 block">{t('dateTo', language)}</label>
                    <input
                      type="date"
                      value={toDate}
                      onChange={(e) => setToDate(e.target.value)}
                      className="glass-input w-full px-3 py-2 text-xs"
                      aria-label={t('dateTo', language)}
                    />
                  </div>
                  <div>
                    <label className="text-[10px] text-white/50 mb-1 block">{t('staffLabel', language)}</label>
                    <input
                      type="text"
                      value={staffFilter}
                      onChange={(e) => setStaffFilter(e.target.value)}
                      placeholder={t('staffLabel', language)}
                      maxLength={100}
                      className="glass-input w-full px-3 py-2 text-xs"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] text-white/50 mb-1 block">{t('referenceLabel', language)}</label>
                    <input
                      type="text"
                      value={refFilter}
                      onChange={(e) => setRefFilter(e.target.value)}
                      placeholder={t('referenceLabel', language)}
                      maxLength={100}
                      className="glass-input w-full px-3 py-2 text-xs"
                    />
                  </div>
                </div>
                {activeFilterCount > 0 && (
                  <button
                    onClick={clearFilters}
                    className="mt-3 w-full py-2 text-[11px] font-semibold rounded-lg bg-red-500/10 border border-red-500/25 text-red-400 flex items-center justify-center gap-1.5 hover:bg-red-500/20 transition-colors"
                  >
                    <X size={12} /> {t('clearFilters', language)}
                  </button>
                )}
              </motion.div>
            )}
          </>
        )}

        {/* ================= TRANSACTIONS ================= */}
        {historyView === 'transactions' && (
          <div className="space-y-5 max-h-[calc(100vh-260px)] overflow-y-auto pr-0.5">
            {loading ? (
              <div className="text-center py-8 text-white/40">{t('loading', language)}</div>
            ) : txnGroups.length === 0 ? (
              <div className="text-center py-12 text-white/40">{t('noData', language)}</div>
            ) : (
              txnGroups.map((group) => (
                <div key={group.date}>
                  {/* date header */}
                  <div className="sticky top-0 z-10 -mx-1 px-1 py-1.5 mb-2 backdrop-blur-md bg-[#0B0E18]/70">
                    <div className="flex justify-between items-center">
                      <span className="text-xs font-bold text-amber-300">{group.label}</span>
                      <span className="text-[10px] text-white/40">
                        {group.count} {t('transactionsLabel', language).toLowerCase()}
                        {group.salesTotal > 0 && <> • <span className="text-emerald-400 font-semibold">{t('soldAmount', language)} ₹{formatMoney(group.salesTotal)}</span></>}
                      </span>
                    </div>
                  </div>
                  <div className="space-y-3">
                    {group.rows.map((txn) => (
                      <TransactionItem
                        key={txn.id}
                        txn={txn}
                        typeColor={getTypeColor(txn.type)}
                        typeLabel={getTypeLabel(txn.type)}
                        language={language}
                        // v2.53.0 audit: a voided (billDeleted) line must never
                        // re-bill — its sale is permanently excluded from revenue,
                        // so a second bill would take real money and diverge the books.
                        // Correction mirror rows (quantity edits) are not real sales
                        // either — a bill against one would be a phantom ₹0 invoice.
                        // v2.58.0 Phase 5: a NON-SALE stock out (damaged/lost/
                        // internal-use/return-to-supplier/other) is bookkeeping, not a
                        // sale — isRevenueSale is already false for it (v2.56 Q1),
                        // so no e-Bill can be made (same predicate the revenue
                        // surfaces already trust).
                        canBill={isRevenueSale(txn) && !billedTxnIds.has(txn.id)}
                        onMakeBill={handleMakeBillFromTxn}
                      />
                    ))}
                  </div>
                </div>
              ))
            )}
          </div>
        )}

        {/* ================= BILLS ================= */}
        {historyView === 'bills' && (
          <div className="space-y-5 max-h-[calc(100vh-220px)] overflow-y-auto pr-0.5">
            {loading ? (
              <div className="text-center py-8 text-white/40">{t('loading', language)}</div>
            ) : billGroups.length === 0 ? (
              <div className="text-center py-12 text-white/40">
                <FileText size={30} className="mx-auto mb-3 opacity-40" />
                {t('noData', language)}
                <p className="text-[11px] text-white/30 mt-2">{t('eBillPromptDesc', language)}</p>
              </div>
            ) : (
              billGroups.map((group) => (
                <div key={group.date}>
                  <div className="sticky top-0 z-10 -mx-1 px-1 py-1.5 mb-2 backdrop-blur-md bg-[#0B0E18]/70">
                    <div className="flex justify-between items-center">
                      <span className="text-xs font-bold text-amber-300">{group.label}</span>
                      <span className="text-[10px] text-white/40">
                        {group.count} {t('bills', language).toLowerCase()}
                        <> • <span className="text-emerald-400 font-semibold">₹{formatMoney(group.salesTotal)}</span></>
                        {group.secondaryTotal > 0 && <> • <span className="text-red-400">{t('dueAmount', language)} ₹{formatMoney(group.secondaryTotal)}</span></>}
                      </span>
                    </div>
                  </div>
                  <div className="space-y-3">
                    {group.rows.map((bill) => (
                      <BillCard
                        key={bill.id}
                        bill={bill}
                        busy={busyBillId === bill.id}
                        language={language}
                        paymentLabel={paymentLabel}
                        onView={() => { setSelectedBillId(bill.id); navigateTo('invoice'); }}
                        onWhatsapp={() => withPdf(bill, 'whatsapp')}
                        onShare={() => withPdf(bill, 'share')}
                        onDownload={() => withPdf(bill, 'download')}
                        onDelete={() => setDeleteTarget(bill)}
                      />
                    ))}
                  </div>
                </div>
              ))
            )}
          </div>
        )}
      </div>

      {/* Delete confirmation */}
      <AnimatePresence>
        {deleteTarget && (
          <motion.div
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 backdrop-blur-sm"
            onClick={() => setDeleteTarget(null)}
          >
            <motion.div
              initial={{ scale: 0.9, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0.9, opacity: 0 }}
              className="glass-card-strong p-6 mx-4 max-w-sm w-full"
              onClick={(e) => e.stopPropagation()}
            >
              <h3 className="text-lg font-bold mb-2 text-red-400">{t('deleteBill', language)}</h3>
              <p className="text-sm text-white/60 mb-1">{deleteTarget.billNumber} — {deleteTarget.customerName}</p>
              <p className="text-sm text-white/60 mb-6">{t('thisActionCannot', language)}</p>
              <div className="flex gap-3">
                <button onClick={() => setDeleteTarget(null)} className="flex-1 neon-btn py-2 text-sm font-semibold">{t('cancel', language)}</button>
                <button onClick={handleDeleteBill} className="flex-1 py-2 text-sm font-semibold rounded-xl bg-red-500/20 border border-red-500/30 text-red-400">{t('delete', language)}</button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

// ============ Bill Card ============

const BillCard = memo(function BillCard({ bill, busy, language, paymentLabel, onView, onWhatsapp, onShare, onDownload, onDelete }: {
  bill: Bill;
  busy: boolean;
  language: 'bn' | 'en' | 'hi';
  paymentLabel: (pm: string) => string;
  onView: () => void;
  onWhatsapp: () => void;
  onShare: () => void;
  onDownload: () => void;
  onDelete: () => void;
}) {
  return (
    <div className="glass-card p-4">
      <button onClick={onView} className="w-full text-left">
        <div className="flex items-start justify-between">
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2">
              <FileText size={14} className="text-amber-300 shrink-0" />
              <span className="text-xs font-bold text-amber-200">{bill.billNumber}</span>
              {bill.dueAmount > 0 && (
                <span className="text-[9px] px-1.5 py-0.5 rounded-full bg-red-500/20 text-red-400 font-semibold">{t('dueAmount', language)} ₹{formatMoney(bill.dueAmount)}</span>
              )}
            </div>
            <p className="text-sm font-medium text-white/90 mt-1.5 truncate">{bill.customerName}</p>
            <p className="text-[11px] text-white/50 truncate">
              {/* v2.54.0 audit — cloud-synced bills can lack items[]; .map crashed */}
              {(Array.isArray(bill.items) ? bill.items : []).map(i => `${i?.name ?? ''} ×${i?.quantity ?? 0}`).join(', ')}
            </p>
            <div className="flex items-center gap-2 mt-1">
              <span className="text-[10px] text-white/40">{bill.customerMobile}</span>
              <span className="text-[10px] px-1.5 py-0.5 rounded bg-white/5 text-white/40">{paymentLabel(bill.paymentMethod)}</span>
            </div>
          </div>
          <div className="text-right ml-3 shrink-0">
            <p className="text-sm font-bold text-emerald-400">₹{formatMoney(bill.total)}</p>
            {/* v2.54.0 audit — formatDate does iso.slice internally; a legacy bill
                without `date` crashed. Empty string falls through to its NaN guard. */}
            <p className="text-[10px] text-white/40">{formatDate(bill.date || '')}</p>
          </div>
        </div>
      </button>

      {/* actions */}
      <div className="grid grid-cols-4 gap-1.5 mt-3 pt-3 border-t border-white/10">
        <button onClick={onWhatsapp} disabled={busy} className="py-2 rounded-lg bg-green-600/20 border border-green-600/30 text-green-400 flex flex-col items-center gap-1 disabled:opacity-40" aria-label={t('whatsappSend', language)}>
          {busy ? <Loader2 size={14} className="animate-spin" /> : <MessageCircle size={14} />}
          <span className="text-[9px] font-semibold">WhatsApp</span>
        </button>
        <button onClick={onShare} disabled={busy} className="py-2 rounded-lg bg-white/5 border border-white/10 text-white/70 flex flex-col items-center gap-1 disabled:opacity-40" aria-label={t('sharePdf', language)}>
          <Share2 size={14} />
          <span className="text-[9px] font-semibold">{t('sharePdf', language)}</span>
        </button>
        <button onClick={onDownload} disabled={busy} className="py-2 rounded-lg bg-white/5 border border-white/10 text-white/70 flex flex-col items-center gap-1 disabled:opacity-40" aria-label={t('downloadPdf', language)}>
          <Download size={14} />
          <span className="text-[9px] font-semibold">{t('downloadPdf', language)}</span>
        </button>
        <button onClick={onDelete} className="py-2 rounded-lg bg-red-500/10 border border-red-500/25 text-red-400 flex flex-col items-center gap-1" aria-label={t('deleteBill', language)}>
          <Trash2 size={14} />
          <span className="text-[9px] font-semibold">{t('delete', language)}</span>
        </button>
      </div>
    </div>
  );
});
