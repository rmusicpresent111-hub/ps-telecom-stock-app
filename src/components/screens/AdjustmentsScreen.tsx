'use client';

import { useEffect, useState, useCallback, useMemo, useRef } from 'react';
import { useAppStore } from '@/store/appStore';
import { t } from '@/lib/i18n';
import { Product, StockAdjustment } from '@/lib/types';
import {
  getProductsOffline, listStockAdjustmentsOffline,
  createStockAdjustmentOffline, decideStockAdjustmentOffline,
} from '@/lib/offline-service';
import { registerBackModal } from '@/lib/modal-back';
import { ArrowLeft, Search, X, SlidersHorizontal, FileDown, Printer, Plus, PackageCheck, PackageX, ClipboardList } from 'lucide-react';
import { toast } from 'sonner';
import { motion, AnimatePresence } from 'framer-motion';
import { printAdjustmentsRegister, downloadInventoryCsv } from '@/lib/inventory-print';

type StatusFilter = 'all' | 'pending' | 'approved' | 'rejected';

const STATUS_FILTERS: StatusFilter[] = ['all', 'pending', 'approved', 'rejected'];

function fmtDay(iso: string | undefined): string {
  const s = String(iso ?? '');
  if (!s) return '—';
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return s.slice(0, 10);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getDate())}-${p(d.getMonth() + 1)}-${d.getFullYear()}`;
}

function fmtTime(iso: string | undefined): string {
  const s = String(iso ?? '');
  if (!s) return '';
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return '';
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getHours())}:${p(d.getMinutes())}`;
}

export default function AdjustmentsScreen() {
  const user = useAppStore(s => s.user);
  const language = useAppStore(s => s.language);
  const goBack = useAppStore(s => s.goBack);
  const shopName = useAppStore(s => s.shopName);
  const adjustmentPrefillProductId = useAppStore(s => s.adjustmentPrefillProductId);
  const setAdjustmentPrefillProductId = useAppStore(s => s.setAdjustmentPrefillProductId);

  const [adjustments, setAdjustments] = useState<StockAdjustment[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');

  // ---- new request form ----
  const [showForm, setShowForm] = useState(false);
  const [productNameQuery, setProductNameQuery] = useState('');
  const [selectedProduct, setSelectedProduct] = useState<Product | null>(null);
  const [newQty, setNewQty] = useState('');
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const [showFormConfirm, setShowFormConfirm] = useState(false);

  // ---- decide (approve/reject) ----
  const [decideTarget, setDecideTarget] = useState<{ adj: StockAdjustment; approve: boolean } | null>(null);

  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const formRef = useRef<HTMLDivElement>(null);

  const reload = useCallback(async () => {
    if (!user?.id) return;
    try {
      const [adjRows, prods] = await Promise.all([
        listStockAdjustmentsOffline(user.id),
        getProductsOffline(user.id),
      ]);
      setAdjustments(Array.isArray(adjRows) ? adjRows : []);
      setProducts(Array.isArray(prods) ? prods : []);
    } catch {
      toast.error(t('error', language));
    } finally {
      setLoading(false);
    }
  }, [user?.id, language]);

  useEffect(() => {
    reload();
  }, [reload]);

  // Product detail "Request Adjustment" handoff — open the form preselected.
  useEffect(() => {
    if (!adjustmentPrefillProductId || products.length === 0) return;
    const pre = products.find(p => p.id === adjustmentPrefillProductId);
    setAdjustmentPrefillProductId(null); // consume immediately — never stale
    if (pre) {
      setSelectedProduct(pre);
      setProductNameQuery(pre.name);
      setNewQty(String(Number(pre.quantity) || 0));
      setReason('');
      setNote('');
      setShowForm(true);
    }
  }, [adjustmentPrefillProductId, products, setAdjustmentPrefillProductId]);

  // Hardware/browser back closes the open dialogs instead of navigating away
  useEffect(() => {
    if (!showFormConfirm && !decideTarget) return;
    const close = () => {
      setShowFormConfirm(false);
      setDecideTarget(null);
    };
    return registerBackModal(close);
  }, [showFormConfirm, decideTarget]);

  // Close product suggestions on outside click
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (formRef.current && !formRef.current.contains(e.target as Node)) {
        // suggestions close with the panel blur — handled by CSS focus loss
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const statusCounts = useMemo(() => {
    const c = { all: adjustments.length, pending: 0, approved: 0, rejected: 0 };
    for (const a of adjustments) {
      if (a.status === 'pending') c.pending++;
      else if (a.status === 'approved') c.approved++;
      else if (a.status === 'rejected') c.rejected++;
    }
    return c;
  }, [adjustments]);

  const filtered = useMemo(() => {
    if (statusFilter === 'all') return adjustments;
    return adjustments.filter(a => a.status === statusFilter);
  }, [adjustments, statusFilter]);

  // Form product suggestions
  const productSuggestions = useMemo(() => {
    const q = productNameQuery.trim().toLowerCase();
    if (!q) return products.slice(0, 30);
    const out: Product[] = [];
    for (const p of products) {
      if (String(p.name || '').toLowerCase().includes(q)) out.push(p);
      if (out.length >= 30) break;
    }
    return out;
  }, [products, productNameQuery]);

  const openForm = () => {
    setSelectedProduct(null);
    setProductNameQuery('');
    setNewQty('');
    setReason('');
    setNote('');
    setShowForm(true);
  };

  const handleSelectProduct = (p: Product) => {
    setSelectedProduct(p);
    setProductNameQuery(p.name);
    setNewQty(String(Number(p.quantity) || 0));
  };

  const prevQty = selectedProduct ? (Number(selectedProduct.quantity) || 0) : 0;
  const targetQty = Math.max(0, Math.floor(Number(newQty)) || 0);
  const diff = selectedProduct ? targetQty - prevQty : 0;

  const handleSubmitClick = () => {
    if (!selectedProduct || !reason.trim() || targetQty === prevQty) return;
    setShowFormConfirm(true);
  };

  const handleSubmit = async () => {
    if (!user?.id || !selectedProduct || busyRef.current) return;
    // Close the dialog FIRST — same-frame double-tap safety (v2.53 pattern)
    setShowFormConfirm(false);
    setShowForm(false);
    busyRef.current = true;
    setBusy(true);
    try {
      await createStockAdjustmentOffline({
        userId: user.id,
        productId: selectedProduct.id,
        adjustedQty: targetQty,
        reason: reason.trim(),
        ...(note.trim() ? { note: note.trim() } : {}),
        requestedBy: String(user.name || 'owner').trim() || 'owner',
      });
      toast.success(t('adjRequestSent', language));
      await reload();
    } catch (error) {
      toast.error((error as Error).message || t('error', language));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const handleDecide = async () => {
    if (!user?.id || !decideTarget || busyRef.current) return;
    const { adj, approve } = decideTarget;
    setDecideTarget(null);
    busyRef.current = true;
    setBusy(true);
    try {
      await decideStockAdjustmentOffline({
        userId: user.id,
        adjustmentId: adj.id,
        approve,
        decidedBy: String(user.name || 'owner').trim() || 'owner',
      });
      toast.success(approve ? t('adjApprovedMsg', language) : t('adjRejectedMsg', language));
      await reload();
    } catch (error) {
      toast.error((error as Error).message || t('error', language));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const statusLabel = (s: string) =>
    s === 'pending' ? t('adjPending', language)
      : s === 'approved' ? t('adjApproved', language)
      : t('adjRejected', language);

  const statusChipClass = (s: string) =>
    s === 'pending' ? 'bg-amber-500/15 border-amber-500/30 text-amber-300'
      : s === 'approved' ? 'bg-green-500/15 border-green-500/30 text-green-400'
      : 'bg-red-500/15 border-red-500/30 text-red-400';

  // ---- CSV export (filtered rows) ----
  const handleCsv = () => {
    const header = [
      t('date', language), t('productName', language), t('boxNumber', language),
      t('adjCurrentStock', language), t('adjNewQty', language), t('adjDiffLabel', language),
      t('reasonLabel', language), t('notesLabel', language), 'Status',
      t('adjRequestedBy', language), 'Requested At', t('adjDecidedBy', language), 'Decided At',
    ];
    const rows = filtered.map(a => [
      fmtDay(a.requestedAt),
      a.productName || '',
      a.productBoxNumber || '',
      a.previousQty, a.adjustedQty, a.difference,
      a.reason || '', a.note || '', statusLabel(a.status),
      a.requestedBy || '', fmtDay(a.requestedAt) + ' ' + fmtTime(a.requestedAt),
      a.approvedBy || '', a.decidedAt ? fmtDay(a.decidedAt) + ' ' + fmtTime(a.decidedAt) : '',
    ]);
    downloadInventoryCsv(`ps-telecom-adjustments-${new Date().toISOString().slice(0, 10)}.csv`, [header, ...rows]);
    toast.success(t('csvDownloaded', language));
  };

  // ---- printable register ----
  const handlePrint = () => {
    printAdjustmentsRegister({
      shopName: shopName || 'PS TELECOM',
      lang: language,
      headers: {
        date: t('date', language),
        product: t('productName', language),
        box: t('boxNumber', language),
        change: t('adjChangeCol', language),
        diff: t('adjDiffLabel', language),
        reason: t('reasonLabel', language),
        status: t('statusLabel', language),
        requestedBy: t('adjRequestedBy', language),
        decidedBy: t('adjDecidedBy', language),
        note: t('notesLabel', language),
      },
      rows: filtered.map(a => ({
        requestedAt: fmtDay(a.requestedAt),
        productName: a.productName || '',
        boxNumber: a.productBoxNumber || '',
        previousQty: a.previousQty,
        adjustedQty: a.adjustedQty,
        difference: a.difference,
        reason: a.reason || '',
        note: a.note || '',
        statusLabel: statusLabel(a.status),
        statusClass: a.status,
        requestedBy: a.requestedBy || '',
        decidedBy: a.approvedBy || '',
      })),
      filterSummary: `${t('statusLabel', language)}: ${statusLabel(statusFilter === 'all' ? 'all' : statusFilter)} · ${filtered.length}`,
    });
  };

  const filterChips: { key: StatusFilter; label: string; count: number }[] = [
    { key: 'all', label: t('adjAll', language), count: statusCounts.all },
    { key: 'pending', label: t('adjPending', language), count: statusCounts.pending },
    { key: 'approved', label: t('adjApproved', language), count: statusCounts.approved },
    { key: 'rejected', label: t('adjRejected', language), count: statusCounts.rejected },
  ];

  return (
    <div className="animated-bg min-h-screen pb-24">
      <div className="max-w-md mx-auto px-4 pt-4">
        {/* Header */}
        <div className="flex items-center justify-between mb-5">
          <button onClick={goBack} className="p-2 rounded-full glass-card" aria-label="Back">
            <ArrowLeft size={20} className="text-emerald-400" />
          </button>
          <div className="flex items-center gap-2">
            <SlidersHorizontal size={20} className="text-emerald-400" />
            <h1 className="text-lg font-bold neon-glow">{t('adjustments', language)}</h1>
          </div>
          <div className="flex gap-2">
            <button onClick={handleCsv} disabled={filtered.length === 0} className="p-2 rounded-full glass-card disabled:opacity-40" aria-label="CSV">
              <FileDown size={17} className="text-emerald-400" />
            </button>
            <button onClick={handlePrint} disabled={filtered.length === 0} className="p-2 rounded-full glass-card disabled:opacity-40" aria-label="Print">
              <Printer size={17} className="text-emerald-400" />
            </button>
          </div>
        </div>

        {/* New request */}
        <button
          onClick={openForm}
          className="neon-btn-solid w-full py-3 text-sm font-semibold flex items-center justify-center gap-2 mb-4"
        >
          <Plus size={16} /> {t('adjNewRequest', language)}
        </button>

        {/* Status filter chips */}
        <div className="flex gap-2 mb-4 overflow-x-auto">
          {filterChips.map((chip) => (
            <button
              key={chip.key}
              onClick={() => setStatusFilter(chip.key)}
              className={`px-3.5 py-2 text-xs font-semibold rounded-xl whitespace-nowrap transition-all flex items-center gap-1.5 ${
                statusFilter === chip.key ? 'neon-btn-solid' : 'glass-card text-white/60'
              }`}
            >
              {chip.label}
              {chip.count > 0 && (
                <span className={`text-[9px] px-1.5 py-0.5 rounded-full ${statusFilter === chip.key ? 'bg-black/30 text-white' : 'bg-white/10 text-white/50'}`}>
                  {chip.count}
                </span>
              )}
            </button>
          ))}
        </div>

        {/* List */}
        <div className="space-y-3 max-h-[calc(100vh-330px)] overflow-y-auto pr-0.5">
          {loading ? (
            <div className="text-center py-8 text-white/40">{t('loading', language)}</div>
          ) : filtered.length === 0 ? (
            <div className="text-center py-12 text-white/40">
              <ClipboardList size={30} className="mx-auto mb-3 opacity-40" />
              {t('adjEmpty', language)}
            </div>
          ) : (
            filtered.map((adj) => (
              <div key={adj.id} className="glass-card p-4">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <p className="text-sm font-medium text-white/90">{adj.productName || '—'}</p>
                      <span className={`text-[10px] px-2 py-0.5 rounded-full border font-semibold ${statusChipClass(adj.status)}`}>
                        {statusLabel(adj.status)}
                      </span>
                    </div>
                    {adj.productBoxNumber && (
                      <p className="text-[10px] text-white/40 mt-0.5">{t('boxNumber', language)}: {adj.productBoxNumber}</p>
                    )}
                    <div className="flex items-center gap-2 mt-2 flex-wrap">
                      <span className="text-xs text-white/60">
                        {Number(adj.previousQty) || 0} → <span className="font-bold text-white/90">{Number(adj.adjustedQty) || 0}</span>
                      </span>
                      <span className={`text-[10px] px-2 py-0.5 rounded-full font-bold ${
                        (adj.difference || 0) > 0 ? 'bg-green-500/15 text-green-400' : 'bg-orange-500/15 text-orange-400'
                      }`}>
                        {(adj.difference || 0) > 0 ? '+' : ''}{adj.difference || 0}
                      </span>
                      <span className="text-[10px] px-2 py-0.5 rounded-full bg-white/5 border border-white/10 text-white/60">
                        {t('reasonLabel', language)}: {adj.reason}
                      </span>
                    </div>
                    {adj.note && (
                      <p className="text-[10px] text-white/40 italic mt-1.5 truncate" title={adj.note}>“{adj.note}”</p>
                    )}
                    <p className="text-[10px] text-white/35 mt-2">
                      {t('adjRequestedBy', language)}: {adj.requestedBy || '—'} · {fmtDay(adj.requestedAt)} {fmtTime(adj.requestedAt)}
                    </p>
                    {adj.status !== 'pending' && (
                      <p className="text-[10px] text-white/35">
                        {t('adjDecidedBy', language)}: {adj.approvedBy || '—'} · {adj.decidedAt ? fmtDay(adj.decidedAt) : ''}
                      </p>
                    )}
                  </div>
                </div>
                {adj.status === 'pending' && (
                  <div className="grid grid-cols-2 gap-2 mt-3 pt-3 border-t border-white/10">
                    <button
                      onClick={() => setDecideTarget({ adj, approve: true })}
                      className="py-2 rounded-lg bg-green-600/20 border border-green-600/30 text-green-400 flex items-center justify-center gap-1.5 text-xs font-semibold hover:bg-green-600/30 transition-colors"
                    >
                      <PackageCheck size={14} /> {t('adjApprove', language)}
                    </button>
                    <button
                      onClick={() => setDecideTarget({ adj, approve: false })}
                      className="py-2 rounded-lg bg-red-500/10 border border-red-500/25 text-red-400 flex items-center justify-center gap-1.5 text-xs font-semibold hover:bg-red-500/20 transition-colors"
                    >
                      <PackageX size={14} /> {t('adjReject', language)}
                    </button>
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      </div>

      {/* ================= New Request Form ================= */}
      <AnimatePresence>
        {showForm && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[100] flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-sm sm:p-6"
            onClick={() => setShowForm(false)}
          >
            <motion.div
              initial={{ y: 60, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: 60, opacity: 0 }}
              transition={{ type: 'spring', damping: 26, stiffness: 320 }}
              onClick={(e) => e.stopPropagation()}
              className="glass-card-strong p-5 w-full max-w-md max-h-[92vh] overflow-y-auto relative z-10 sm:rounded-2xl rounded-t-2xl"
            >
              <button
                onClick={() => setShowForm(false)}
                className="absolute top-3 right-3 p-1.5 rounded-full hover:bg-white/10 transition-colors"
                aria-label={t('cancel', language)}
              >
                <X size={16} className="text-white/40" />
              </button>
              <h3 className="text-base font-bold mb-4 text-emerald-400">{t('adjNewRequest', language)}</h3>

              {/* Product picker */}
              <div className="relative mb-4" ref={formRef}>
                <label className="text-xs text-white/60 mb-1 block">{t('productName', language)}</label>
                <div className="relative">
                  <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-white/40" />
                  <input
                    type="text"
                    value={productNameQuery}
                    onChange={(e) => {
                      setProductNameQuery(e.target.value);
                      if (selectedProduct && e.target.value !== selectedProduct.name) setSelectedProduct(null);
                    }}
                    placeholder={t('searchProducts', language)}
                    className="glass-input w-full pl-10 pr-4 py-3 text-sm"
                  />
                </div>
                {!selectedProduct && productSuggestions.length > 0 && (
                  <div className="absolute z-50 left-0 right-0 top-full mt-1 glass-card-strong max-h-52 overflow-y-auto rounded-xl">
                    {productSuggestions.map((p) => (
                      <button
                        key={p.id}
                        onClick={() => handleSelectProduct(p)}
                        className="w-full px-4 py-2.5 text-left text-sm flex items-center justify-between hover:bg-white/10 transition-colors border-b border-white/5 last:border-b-0"
                      >
                        <span className="text-white/90 truncate">{p.name}</span>
                        <span className={`text-[10px] shrink-0 ml-2 ${(Number(p.quantity) || 0) <= (Number(p.lowStockThreshold) || 0) ? 'text-orange-400' : 'text-green-400'}`}>
                          {t('adjCurrentStock', language)}: {Number(p.quantity) || 0}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {selectedProduct && (
                <div className="space-y-4">
                  <div className="glass-card p-3 flex items-center justify-between">
                    <div>
                      <p className="text-sm font-semibold text-white/90">{selectedProduct.name}</p>
                      <p className="text-[11px] text-white/50">
                        {t('adjCurrentStock', language)}: <span className="text-green-400 font-semibold">{prevQty}</span>
                      </p>
                    </div>
                    <button
                      onClick={() => { setSelectedProduct(null); setNewQty(''); }}
                      className="text-xs text-white/40 hover:text-white/70 px-2 py-1"
                    >
                      ✕ {t('cancel', language)}
                    </button>
                  </div>

                  <div>
                    <label className="text-xs text-white/60 mb-1 block">
                      {t('adjNewQty', language)}
                      {(selectedProduct.unit && selectedProduct.unit !== 'pcs') ? ` (${selectedProduct.unit})` : ''}
                    </label>
                    <input
                      type="number"
                      value={newQty}
                      onChange={(e) => setNewQty(e.target.value)}
                      placeholder="0"
                      className="glass-input w-full px-4 py-3 text-sm"
                      min={0}
                    />
                    {newQty !== '' && targetQty === prevQty && (
                      <p className="text-[11px] text-orange-400/80 mt-1">{t('adjSameQty', language)}</p>
                    )}
                  </div>

                  {newQty !== '' && targetQty !== prevQty && (
                    <div className="pt-2 border-t border-white/10">
                      <div className="flex justify-between items-center">
                        <span className="text-xs text-white/60">{t('adjDiffLabel', language)}</span>
                        <span className={`text-sm font-bold ${diff > 0 ? 'text-green-400' : 'text-orange-400'}`}>
                          {diff > 0 ? '+' : ''}{diff} ({prevQty} → {targetQty})
                        </span>
                      </div>
                    </div>
                  )}

                  <div>
                    <label className="text-xs text-white/60 mb-1 block">{t('reasonLabel', language)} <span className="text-red-400">*</span></label>
                    <input
                      type="text"
                      value={reason}
                      onChange={(e) => setReason(e.target.value)}
                      placeholder={t('adjReasonPh', language)}
                      maxLength={100}
                      className="glass-input w-full px-4 py-3 text-sm"
                    />
                  </div>

                  <div>
                    <label className="text-xs text-white/60 mb-1 block">{t('notesLabel', language)} <span className="text-white/30">({t('optionalLabel', language)})</span></label>
                    <textarea
                      value={note}
                      onChange={(e) => setNote(e.target.value)}
                      placeholder={t('notesLabel', language)}
                      maxLength={300}
                      rows={2}
                      className="glass-input w-full px-4 py-3 text-sm resize-none"
                    />
                  </div>

                  <button
                    onClick={handleSubmitClick}
                    disabled={busy || !selectedProduct || !reason.trim() || targetQty === prevQty}
                    className="neon-btn-solid w-full py-3 font-semibold text-sm disabled:opacity-50"
                  >
                    {busy ? t('loading', language) : t('confirm', language)}
                  </button>
                </div>
              )}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ================= Submit confirm ================= */}
      <AnimatePresence>
        {showFormConfirm && selectedProduct && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[110] flex items-center justify-center bg-black/60"
            onClick={() => setShowFormConfirm(false)}
          >
            <motion.div
              initial={{ scale: 0.9, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.9, opacity: 0 }}
              className="glass-card-strong p-6 mx-4 max-w-sm w-full"
              onClick={(e) => e.stopPropagation()}
            >
              <h3 className="text-lg font-bold mb-3 text-emerald-400">{t('adjNewRequest', language)}</h3>
              <div className="space-y-2 mb-5">
                <div className="flex justify-between items-center py-2 px-3 rounded-lg bg-white/5">
                  <span className="text-xs text-white/50">{t('productName', language)}</span>
                  <span className="text-sm font-medium text-white/90 truncate max-w-[55%]">{selectedProduct.name}</span>
                </div>
                <div className="flex justify-between items-center py-2 px-3 rounded-lg bg-white/5">
                  <span className="text-xs text-white/50">{t('adjDiffLabel', language)}</span>
                  <span className={`text-sm font-bold ${diff > 0 ? 'text-green-400' : 'text-orange-400'}`}>
                    {prevQty} → {targetQty} ({diff > 0 ? '+' : ''}{diff})
                  </span>
                </div>
                <div className="flex justify-between items-center py-2 px-3 rounded-lg bg-white/5">
                  <span className="text-xs text-white/50">{t('reasonLabel', language)}</span>
                  <span className="text-sm font-medium text-white/90 truncate max-w-[55%]">{reason.trim()}</span>
                </div>
              </div>
              <div className="flex gap-3">
                <button onClick={() => setShowFormConfirm(false)} className="flex-1 glass-card py-2.5 text-sm font-semibold text-white/70 rounded-xl">
                  {t('cancel', language)}
                </button>
                <button onClick={handleSubmit} disabled={busy} className="flex-1 neon-btn-solid py-2.5 text-sm font-semibold disabled:opacity-50">
                  {busy ? t('loading', language) : t('confirm', language)}
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ================= Approve / Reject confirm ================= */}
      <AnimatePresence>
        {decideTarget && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[110] flex items-center justify-center bg-black/60"
            onClick={() => setDecideTarget(null)}
          >
            <motion.div
              initial={{ scale: 0.9, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.9, opacity: 0 }}
              className="glass-card-strong p-6 mx-4 max-w-sm w-full"
              onClick={(e) => e.stopPropagation()}
            >
              <div className={`w-14 h-14 rounded-full flex items-center justify-center mx-auto mb-4 border ${
                decideTarget.approve ? 'bg-green-500/15 border-green-500/40' : 'bg-red-500/15 border-red-500/40'
              }`}>
                {decideTarget.approve
                  ? <PackageCheck size={24} className="text-green-400" />
                  : <PackageX size={24} className="text-red-400" />}
              </div>
              <h3 className="text-lg font-bold text-center mb-1">
                {decideTarget.approve ? t('adjApproveQ', language) : t('adjRejectQ', language)}
              </h3>
              <p className="text-xs text-white/50 text-center mb-4">
                {decideTarget.approve ? t('adjApproveDesc', language) : t('adjRejectDesc', language)}
              </p>
              <div className="space-y-2 mb-5">
                <div className="flex justify-between items-center py-2 px-3 rounded-lg bg-white/5">
                  <span className="text-xs text-white/50">{t('productName', language)}</span>
                  <span className="text-sm font-medium text-white/90 truncate max-w-[55%]">{decideTarget.adj.productName}</span>
                </div>
                <div className="flex justify-between items-center py-2 px-3 rounded-lg bg-white/5">
                  <span className="text-xs text-white/50">{t('adjDiffLabel', language)}</span>
                  <span className="text-sm font-bold text-white/90">
                    {Number(decideTarget.adj.previousQty) || 0} → {Number(decideTarget.adj.adjustedQty) || 0}
                  </span>
                </div>
                <div className="flex justify-between items-center py-2 px-3 rounded-lg bg-white/5">
                  <span className="text-xs text-white/50">{t('reasonLabel', language)}</span>
                  <span className="text-sm font-medium text-white/90 truncate max-w-[55%]">{decideTarget.adj.reason}</span>
                </div>
              </div>
              <div className="flex gap-3">
                <button onClick={() => setDecideTarget(null)} className="flex-1 glass-card py-2.5 text-sm font-semibold text-white/70 rounded-xl">
                  {t('cancel', language)}
                </button>
                <button
                  onClick={handleDecide}
                  disabled={busy}
                  className={`flex-1 py-2.5 text-sm font-semibold rounded-xl disabled:opacity-50 transition-colors ${
                    decideTarget.approve
                      ? 'bg-green-600/25 border border-green-500/40 text-green-300 hover:bg-green-600/40'
                      : 'bg-red-500/20 border border-red-500/30 text-red-400 hover:bg-red-500/30'
                  }`}
                >
                  {busy ? t('loading', language) : decideTarget.approve ? t('adjApprove', language) : t('adjReject', language)}
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
