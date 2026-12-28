'use client';

/**
 * Purchase Orders & Goods Receiving (v2.64.0 — Master PRD Phase 2).
 *
 * Views: list → detail → new/edit form → receive (GRN) form.
 * Draft POs / draft receipts move ZERO stock; only a CONFIRMED receipt
 * mints STOCK_IN transactions (previousStock → newStock audit trail).
 * Confirm is two-step in the UI (same safety as Adjustments) and
 * idempotent at the service layer (duplicate receiving can never
 * double-count stock).
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useAppStore } from '@/store/appStore';
import { t } from '@/lib/i18n';
import type { GoodsReceipt, GoodsReceiptItem, Product, PurchaseItem, PurchaseOrder, PurchaseOrderStatus } from '@/lib/types';
import {
  cancelPurchaseOrderOffline, confirmGoodsReceiptOffline, createGoodsReceiptOffline,
  createPurchaseOrderOffline, deleteGoodsReceiptDraftOffline, deletePurchaseDraftOffline,
  getPurchaseDetailOffline, listPurchasesOffline, sendPurchaseOrderOffline,
  suggestSuppliersOffline, updatePurchaseDraftOffline,
} from '@/lib/offline-service';
import { registerBackModal } from '@/lib/modal-back';
import {
  ArrowLeft, BadgeCheck, Ban, ChevronRight, ClipboardList, PackageCheck,
  Pencil, Plus, Search, Send, Tags, Trash2, TriangleAlert, TruckIcon, X,
} from 'lucide-react';
import { toast } from 'sonner';

type DetailData = { purchase: PurchaseOrder; items: PurchaseItem[]; receipts: (GoodsReceipt & { items: GoodsReceiptItem[] })[] };
type StatusFilter = 'all' | PurchaseOrderStatus;
type FormLine = { productId: string; name: string; orderedQty: string; unitCost: string };
type ReceiveLine = { purchaseItemId: string; productId: string; name: string; orderedQty: number; alreadyReceived: number; alreadyDamaged: number; receivedQty: string; damagedQty: string; unitCost: string };

const STATUS_FILTERS: StatusFilter[] = ['all', 'draft', 'ordered', 'partially_received', 'received', 'cancelled'];

function fmtDay(iso: string | undefined): string {
  const s = String(iso ?? '');
  if (!s) return '—';
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return s.slice(0, 10);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getDate())}-${p(d.getMonth() + 1)}-${d.getFullYear()}`;
}

function fmtMoney(n: number): string {
  return `₹${(Number(n) || 0).toLocaleString('en-IN')}`;
}

export default function PurchaseScreen() {
  const user = useAppStore(s => s.user);
  const language = useAppStore(s => s.language);
  const goBack = useAppStore(s => s.goBack);
  const shopName = useAppStore(s => s.shopName);

  const [purchases, setPurchases] = useState<PurchaseOrder[]>([]);
  const [suppliers, setSuppliers] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [search, setSearch] = useState('');

  // ---- view state ----
  const [view, setView] = useState<'list' | 'detail' | 'form' | 'receive'>('list');
  const [detail, setDetail] = useState<DetailData | null>(null);

  // ---- new/edit form ----
  const [editingId, setEditingId] = useState<string | null>(null);
  const [fSupplier, setFSupplier] = useState('');
  const [fPhone, setFPhone] = useState('');
  const [fExpected, setFExpected] = useState('');
  const [fNote, setFNote] = useState('');
  const [fLines, setFLines] = useState<FormLine[]>([]);
  const [productQuery, setProductQuery] = useState('');
  const [showProductPick, setShowProductPick] = useState(false);

  // ---- receive form ----
  const [receiveLines, setReceiveLines] = useState<ReceiveLine[]>([]);
  const [rInvoiceNo, setRInvoiceNo] = useState('');
  const [rNote, setRNote] = useState('');
  // Master PRD Phase 3 — auto-create one label job per stocked line on confirm
  const [rAutoJobs, setRAutoJobs] = useState(true);
  const [showReceiveConfirm, setShowReceiveConfirm] = useState(false);

  // ---- cancel dialog ----
  const [cancelTarget, setCancelTarget] = useState<{ id: string; poNumber: string } | null>(null);
  const [cancelReason, setCancelReason] = useState('');

  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [products, setProducts] = useState<Product[]>([]);

  const reload = useCallback(async () => {
    if (!user?.id) return;
    try {
      const [rows, sups] = await Promise.all([
        listPurchasesOffline(user.id),
        suggestSuppliersOffline(user.id),
      ]);
      setPurchases(Array.isArray(rows) ? rows : []);
      setSuppliers(Array.isArray(sups) ? sups : []);
    } catch {
      toast.error(t('error', language));
    } finally {
      setLoading(false);
    }
  }, [user?.id, language]);

  useEffect(() => { void reload(); }, [reload]);

  // Hardware/browser back closes dialogs, then leaves inner views, then exits
  useEffect(() => {
    if (!showReceiveConfirm && !cancelTarget && view === 'list') return;
    const close = () => {
      if (showReceiveConfirm) setShowReceiveConfirm(false);
      else if (cancelTarget) setCancelTarget(null);
      else if (view !== 'list') { setView('list'); setDetail(null); }
    };
    return registerBackModal(close);
  }, [showReceiveConfirm, cancelTarget, view]);

  const loadProducts = useCallback(async () => {
    if (!user?.id) return;
    try {
      const rows = await import('@/lib/offline-service').then(m => m.getProductsOffline(user.id));
      setProducts(Array.isArray(rows) ? rows : []);
    } catch { /* non-fatal */ }
  }, [user?.id]);

  useEffect(() => { void loadProducts(); }, [loadProducts]);

  const openDetail = useCallback(async (poId: string) => {
    if (!user?.id) return;
    try {
      const d = await getPurchaseDetailOffline(user.id, poId);
      if (!d) { toast.error(t('error', language)); return; }
      setDetail(d);
      setView('detail');
    } catch {
      toast.error(t('error', language));
    }
  }, [user?.id, language]);

  const refreshDetail = useCallback(async (poId: string) => {
    if (!user?.id) return;
    const d = await getPurchaseDetailOffline(user.id, poId);
    if (d) setDetail(d);
  }, [user?.id]);

  const openNewForm = () => {
    setEditingId(null);
    setFSupplier('');
    setFPhone('');
    setFExpected('');
    setFNote('');
    setFLines([]);
    setProductQuery('');
    setShowProductPick(false);
    setView('form');
  };

  const openEditForm = (d: DetailData) => {
    setEditingId(d.purchase.id);
    setFSupplier(d.purchase.supplier || '');
    setFPhone(d.purchase.supplierPhone || '');
    setFExpected(d.purchase.expectedDate || '');
    setFNote(d.purchase.note || '');
    setFLines(d.items.map(it => ({
      productId: it.productId,
      name: it.productName,
      orderedQty: String(it.orderedQty),
      unitCost: String(it.unitCost),
    })));
    setView('form');
  };

  const openReceiveForm = (d: DetailData) => {
    setReceiveLines(d.items.map(it => ({
      purchaseItemId: it.id,
      productId: it.productId,
      name: it.productName,
      orderedQty: it.orderedQty,
      alreadyReceived: it.receivedQty || 0,
      alreadyDamaged: it.damagedQty || 0,
      receivedQty: '',
      damagedQty: '',
      unitCost: String(it.unitCost ?? 0),
    })));
    setRInvoiceNo('');
    setRNote('');
    setRAutoJobs(true);
    setView('receive');
  };

  // ---- list filtering ----
  const statusCounts = useMemo(() => {
    const c: Record<StatusFilter, number> = { all: purchases.length, draft: 0, ordered: 0, partially_received: 0, received: 0, cancelled: 0 };
    for (const p of purchases) c[p.status] = (c[p.status] || 0) + 1;
    return c;
  }, [purchases]);

  const filtered = useMemo(() => {
    let rows = statusFilter === 'all' ? purchases : purchases.filter(p => p.status === statusFilter);
    const q = search.trim().toLowerCase();
    if (q) {
      rows = rows.filter(p =>
        String(p.poNumber || '').toLowerCase().includes(q) ||
        String(p.supplier || '').toLowerCase().includes(q)
      );
    }
    return rows;
  }, [purchases, statusFilter, search]);

  const productSuggestions = useMemo(() => {
    const q = productQuery.trim().toLowerCase();
    const pool = products.filter(p => p.status !== 'archived');
    if (!q) return pool.slice(0, 30);
    const out: Product[] = [];
    for (const p of pool) {
      if (String(p.name || '').toLowerCase().includes(q)) out.push(p);
      if (out.length >= 30) break;
    }
    return out;
  }, [products, productQuery]);

  const addFormLine = (p: Product) => {
    if (fLines.some(l => l.productId === p.id)) {
      toast.error(language === 'bn' ? 'এই পণ্য আগেই যোগ করা হয়েছে' : language === 'hi' ? 'यह उत्पाद पहले से जोड़ा गया है' : 'This product is already added');
      return;
    }
    setFLines(prev => [...prev, {
      productId: p.id,
      name: p.name,
      orderedQty: '1',
      unitCost: String(Number(p.purchasePrice) || 0),
    }]);
    setProductQuery('');
    setShowProductPick(false);
  };

  const formTotalQty = fLines.reduce((s, l) => s + (Math.floor(Number(l.orderedQty)) || 0), 0);
  const formTotalCost = fLines.reduce((s, l) => s + (Math.floor(Number(l.orderedQty)) || 0) * (Number(l.unitCost) || 0), 0);

  const validateForm = (): boolean => {
    if (!fSupplier.trim()) {
      toast.error(language === 'bn' ? 'সাপ্লায়ারের নাম দিন' : language === 'hi' ? 'सप्लायर का नाम दें' : 'Supplier name is required');
      return false;
    }
    if (fLines.length === 0) {
      toast.error(language === 'bn' ? 'অন্তত একটি পণ্য যোগ করুন' : language === 'hi' ? 'कम से कम एक उत्पाद जोड़ें' : 'Add at least one product');
      return false;
    }
    for (const l of fLines) {
      if ((Math.floor(Number(l.orderedQty)) || 0) <= 0) {
        toast.error(`${l.name}: ${t('poQty', language)} > 0`);
        return false;
      }
      if ((Number(l.unitCost) || 0) < 0) {
        toast.error(`${l.name}: ${t('poUnitCost', language)} ≥ 0`);
        return false;
      }
    }
    return true;
  };

  const saveForm = async (send: boolean) => {
    if (!user?.id || busyRef.current || !validateForm()) return;
    busyRef.current = true;
    setBusy(true);
    try {
      const items = fLines.map(l => ({ productId: l.productId, orderedQty: Math.floor(Number(l.orderedQty)), unitCost: Number(l.unitCost) || 0 }));
      if (editingId) {
        await updatePurchaseDraftOffline({ userId: user.id, purchaseId: editingId, supplier: fSupplier, supplierPhone: fPhone, expectedDate: fExpected, note: fNote, items });
        if (send) await sendPurchaseOrderOffline({ userId: user.id, purchaseId: editingId, sentBy: shopName });
      } else {
        const created = await createPurchaseOrderOffline({
          userId: user.id, supplier: fSupplier, supplierPhone: fPhone, expectedDate: fExpected,
          note: fNote, items, status: send ? 'ordered' : 'draft', createdBy: shopName,
        });
        if (send) void created;
      }
      toast.success(send
        ? (language === 'bn' ? 'অর্ডার পাঠানো হয়েছে' : language === 'hi' ? 'ऑर्डर भेज दिया गया' : 'Order sent')
        : (language === 'bn' ? 'ড্রাফট সেভ হয়েছে' : language === 'hi' ? 'ड्राफ्ट सेव हुआ' : 'Draft saved'));
      setView('list');
      setDetail(null);
      await reload();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t('error', language));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const handleSend = async (poId: string) => {
    if (!user?.id || busyRef.current) return;
    busyRef.current = true;
    try {
      await sendPurchaseOrderOffline({ userId: user.id, purchaseId: poId, sentBy: shopName });
      toast.success(language === 'bn' ? 'অর্ডার পাঠানো হয়েছে' : language === 'hi' ? 'ऑर्डर भेज दिया गया' : 'Order sent');
      await refreshDetail(poId);
      await reload();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t('error', language));
    } finally { busyRef.current = false; }
  };

  const handleDeleteDraft = async (poId: string) => {
    if (!user?.id || busyRef.current) return;
    busyRef.current = true;
    try {
      await deletePurchaseDraftOffline({ userId: user.id, purchaseId: poId });
      toast.success(language === 'bn' ? 'ড্রাফট ডিলিট হয়েছে' : language === 'hi' ? 'ड्राफ्ट हटाया गया' : 'Draft deleted');
      setView('list');
      setDetail(null);
      await reload();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t('error', language));
    } finally { busyRef.current = false; }
  };

  const handleCancelOrder = async () => {
    if (!user?.id || !cancelTarget || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    const target = cancelTarget;
    setCancelTarget(null);
    try {
      await cancelPurchaseOrderOffline({ userId: user.id, purchaseId: target.id, reason: cancelReason, cancelledBy: shopName });
      toast.success(language === 'bn' ? 'অর্ডার বাতিল হয়েছে' : language === 'hi' ? 'ऑर्डर रद्द हुआ' : 'Order cancelled');
      setCancelReason('');
      await refreshDetail(target.id);
      await reload();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t('error', language));
    } finally { busyRef.current = false; setBusy(false); }
  };

  const receiveHasAny = receiveLines.some(l => (Math.floor(Number(l.receivedQty)) || 0) > 0 || (Math.floor(Number(l.damagedQty)) || 0) > 0);
  const receiveExcess = receiveLines.some(l => {
    const recv = Math.floor(Number(l.receivedQty)) || 0;
    return recv > 0 && (l.alreadyReceived + recv) > l.orderedQty;
  });

  const validateReceive = (): boolean => {
    if (!receiveHasAny) {
      toast.error(language === 'bn' ? 'অন্তত একটি লাইনে পরিমাণ দিন' : language === 'hi' ? 'कम से कम एक लाइन में मात्रा दें' : 'Enter quantity on at least one line');
      return false;
    }
    for (const l of receiveLines) {
      const recv = Math.floor(Number(l.receivedQty)) || 0;
      const dmg = Math.floor(Number(l.damagedQty)) || 0;
      if (recv < 0 || dmg < 0) return false;
      if ((Number(l.unitCost) || 0) < 0) {
        toast.error(`${l.name}: ${t('poUnitCost', language)} ≥ 0`);
        return false;
      }
    }
    return true;
  };

  const saveReceive = async (confirm: boolean) => {
    if (!user?.id || !detail || busyRef.current || !validateReceive()) return;
    if (confirm) setShowReceiveConfirm(false);
    busyRef.current = true;
    setBusy(true);
    try {
      const lines = receiveLines
        .map(l => ({
          purchaseItemId: l.purchaseItemId,
          receivedQty: Math.floor(Number(l.receivedQty)) || 0,
          damagedQty: Math.floor(Number(l.damagedQty)) || 0,
          unitCost: Number(l.unitCost) || 0,
        }))
        .filter(l => l.receivedQty > 0 || l.damagedQty > 0);
      await createGoodsReceiptOffline({
        userId: user.id, purchaseId: detail.purchase.id,
        invoiceNo: rInvoiceNo, note: rNote, receivedBy: shopName, confirm, lines,
        autoLabelJobs: rAutoJobs,
      });
      toast.success(confirm
        ? (language === 'bn' ? 'মাল গ্রহণ হয়েছে — স্টক আপডেট হয়েছে' : language === 'hi' ? 'माल प्राप्त हुआ — स्टॉक अपडेट हुआ' : 'Goods received — stock updated')
        : (language === 'bn' ? 'গ্রহণ ড্রাফট সেভ হয়েছে' : language === 'hi' ? 'प्राप्ति ड्राफ्ट सेव हुआ' : 'Receipt draft saved'));
      setView('detail');
      await refreshDetail(detail.purchase.id);
      await reload();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t('error', language));
    } finally { busyRef.current = false; setBusy(false); }
  };

  const handleConfirmDraftReceipt = async (grnId: string) => {
    if (!user?.id || !detail || busyRef.current) return;
    busyRef.current = true;
    try {
      await confirmGoodsReceiptOffline({ userId: user.id, receiptId: grnId, confirmedBy: shopName });
      toast.success(language === 'bn' ? 'গ্রহণ নিশ্চিত হয়েছে — স্টক আপডেট হয়েছে' : language === 'hi' ? 'प्राप्ति की पुष्टि — स्टॉक अपडेट' : 'Receipt confirmed — stock updated');
      await refreshDetail(detail.purchase.id);
      await reload();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t('error', language));
    } finally { busyRef.current = false; }
  };

  const handleDeleteReceiptDraft = async (grnId: string) => {
    if (!user?.id || !detail || busyRef.current) return;
    busyRef.current = true;
    try {
      await deleteGoodsReceiptDraftOffline({ userId: user.id, receiptId: grnId });
      toast.success(language === 'bn' ? 'গ্রহণ ড্রাফট ডিলিট হয়েছে' : language === 'hi' ? 'प्राप्ति ड्राफ्ट हटाया' : 'Receipt draft deleted');
      await refreshDetail(detail.purchase.id);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t('error', language));
    } finally { busyRef.current = false; }
  };

  const statusLabel = (s: PurchaseOrderStatus): string =>
    s === 'draft' ? t('poDraft', language)
      : s === 'ordered' ? t('poOrdered', language)
      : s === 'partially_received' ? t('poPartial', language)
      : s === 'received' ? t('poReceived', language)
      : t('poCancelled', language);

  const statusChip = (s: PurchaseOrderStatus): string => {
    switch (s) {
      case 'draft': return 'bg-slate-500/20 border-slate-400/30 text-slate-300';
      case 'ordered': return 'bg-blue-500/20 border-blue-400/30 text-blue-300';
      case 'partially_received': return 'bg-amber-500/20 border-amber-400/30 text-amber-300';
      case 'received': return 'bg-emerald-500/20 border-emerald-400/30 text-emerald-300';
      case 'cancelled': return 'bg-red-500/20 border-red-400/30 text-red-300';
    }
  };

  // ==================== RECEIVE VIEW ====================
  if (view === 'receive' && detail) {
    return (
      <div className="animated-bg min-h-screen pb-24">
        <div className="max-w-md mx-auto px-4 pt-4">
          <div className="flex items-center justify-between mb-4">
            <button onClick={() => setView('detail')} className="p-2 rounded-full glass-card" aria-label="Back">
              <ArrowLeft size={20} className="text-emerald-400" />
            </button>
            <div className="flex items-center gap-2">
              <TruckIcon size={18} className="text-emerald-400" />
              <h1 className="text-base font-bold neon-glow">{t('poReceive', language)}</h1>
            </div>
            <div className="w-9" />
          </div>
          <div className="glass-card p-3 mb-4">
            <p className="text-sm font-bold text-white/90">{detail.purchase.poNumber}</p>
            <p className="text-xs text-white/50">{detail.purchase.supplier} · {t('poOrderedTotal', language)} {detail.purchase.totalQty} · {t('poReceivedTotal', language)} {detail.purchase.receivedQty}</p>
          </div>

          {receiveExcess && (
            <div className="flex items-center gap-2 mb-3 px-3 py-2 rounded-xl bg-amber-500/15 border border-amber-400/30 text-amber-300 text-xs font-semibold">
              <TriangleAlert size={14} /> {t('poExcessWarn', language)}
            </div>
          )}

          <div className="space-y-3 mb-4">
            {receiveLines.map((l, idx) => {
              const recv = Math.floor(Number(l.receivedQty)) || 0;
              const lineExcess = recv > 0 && (l.alreadyReceived + recv) > l.orderedQty;
              const remaining = Math.max(0, l.orderedQty - l.alreadyReceived);
              return (
                <div key={l.purchaseItemId} className="glass-card p-3">
                  <div className="flex items-start justify-between mb-2 gap-2">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-white/90 truncate">{l.name}</p>
                      <p className="text-[10px] text-white/50">
                        {t('poOrderedTotal', language)} {l.orderedQty} · {t('poReceivedTotal', language)} {l.alreadyReceived}
                        {l.alreadyDamaged > 0 && <> · {t('poDamaged', language)} {l.alreadyDamaged}</>}
                        {remaining > 0 && <> · {language === 'bn' ? 'বাকি' : language === 'hi' ? 'शेष' : 'Remaining'} {remaining}</>}
                      </p>
                    </div>
                    {lineExcess && (
                      <span className="text-[9px] px-1.5 py-0.5 rounded-full bg-amber-500/20 border border-amber-400/30 text-amber-300 font-bold whitespace-nowrap">
                        +{l.alreadyReceived + recv - l.orderedQty} {language === 'bn' ? 'অতিরিক্ত' : language === 'hi' ? 'अतिरिक्त' : 'EXTRA'}
                      </span>
                    )}
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    <div>
                      <label className="text-[10px] text-white/50 mb-1 block">{t('poReceivedGood', language)}</label>
                      <input
                        type="number" min="0" inputMode="numeric" value={l.receivedQty}
                        onChange={(e) => setReceiveLines(prev => prev.map((x, i) => i === idx ? { ...x, receivedQty: e.target.value } : x))}
                        className="w-full px-2.5 py-2 rounded-lg bg-white/5 border border-white/10 text-sm text-white text-center"
                        placeholder="0"
                      />
                    </div>
                    <div>
                      <label className="text-[10px] text-white/50 mb-1 block">{t('poDamaged', language)}</label>
                      <input
                        type="number" min="0" inputMode="numeric" value={l.damagedQty}
                        onChange={(e) => setReceiveLines(prev => prev.map((x, i) => i === idx ? { ...x, damagedQty: e.target.value } : x))}
                        className="w-full px-2.5 py-2 rounded-lg bg-white/5 border border-white/10 text-sm text-white text-center"
                        placeholder="0"
                      />
                    </div>
                    <div>
                      <label className="text-[10px] text-white/50 mb-1 block">{t('poUnitCost', language)}</label>
                      <input
                        type="number" min="0" inputMode="decimal" value={l.unitCost}
                        onChange={(e) => setReceiveLines(prev => prev.map((x, i) => i === idx ? { ...x, unitCost: e.target.value } : x))}
                        className="w-full px-2.5 py-2 rounded-lg bg-white/5 border border-white/10 text-sm text-white text-center"
                      />
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="glass-card p-4 space-y-3 mb-4">
            <div>
              <label className="text-xs text-white/60 mb-1 block">{t('poInvoiceNo', language)}</label>
              <input
                value={rInvoiceNo} onChange={(e) => setRInvoiceNo(e.target.value)}
                className="w-full px-3 py-2.5 rounded-xl bg-white/5 border border-white/10 text-sm text-white"
                placeholder="INV-2026-001"
              />
            </div>
            <div>
              <label className="text-xs text-white/60 mb-1 block">{t('poNote', language)}</label>
              <textarea
                value={rNote} onChange={(e) => setRNote(e.target.value)} rows={2}
                className="w-full px-3 py-2.5 rounded-xl bg-white/5 border border-white/10 text-sm text-white resize-none"
              />
            </div>
            {/* Master PRD Phase 3 — auto label jobs on confirm */}
            <button
              onClick={() => setRAutoJobs((v) => !v)}
              aria-pressed={rAutoJobs}
              className={`w-full flex items-center justify-between px-3 py-2.5 rounded-xl border text-left transition-colors ${rAutoJobs ? 'bg-emerald-500/10 border-emerald-400/30' : 'bg-white/5 border-white/10'}`}
            >
              <span className="flex items-center gap-2 min-w-0">
                <Tags size={15} className={rAutoJobs ? 'text-emerald-400' : 'text-white/40'} />
                <span className="text-xs text-white/70 leading-snug">{t('ljAutoLabel', language)}</span>
              </span>
              <span className={`w-5 h-5 rounded-md border flex items-center justify-center shrink-0 ${rAutoJobs ? 'bg-emerald-500/30 border-emerald-400/50' : 'border-white/20'}`}>
                {rAutoJobs && <BadgeCheck size={13} className="text-emerald-300" />}
              </span>
            </button>
          </div>

          <div className="flex gap-3">
            <button
              onClick={() => saveReceive(false)} disabled={busy || !receiveHasAny}
              className="glass-card flex-1 py-3 text-sm font-semibold text-white/80 disabled:opacity-40"
            >
              {t('poSaveDraft', language)}
            </button>
            <button
              onClick={() => setShowReceiveConfirm(true)} disabled={busy || !receiveHasAny}
              className="neon-btn-solid flex-1 py-3 text-sm font-semibold disabled:opacity-40"
            >
              {t('poConfirmReceive', language)}
            </button>
          </div>

          {/* Two-step receive confirmation (stock only changes after this) */}
          {showReceiveConfirm && (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" onClick={() => setShowReceiveConfirm(false)}>
              <div className="glass-card w-full max-w-sm p-5" onClick={(e) => e.stopPropagation()}>
                <div className="flex items-center gap-2 mb-3">
                  <BadgeCheck size={20} className="text-emerald-400" />
                  <h3 className="text-base font-bold text-white/90">{t('poConfirmReceive', language)}</h3>
                </div>
                <p className="text-sm text-white/60 mb-2">
                  {language === 'bn'
                    ? 'নিশ্চিত করলে গ্রহণকৃত পরিমাণ স্টকে যোগ হবে (STOCK_IN)। ড্যামেজড ইউনিট শুধু রেকর্ড হবে।'
                    : language === 'hi'
                      ? 'पुष्टि करने पर प्राप्त मात्रा स्टॉक में जुड़ेगी (STOCK_IN)। क्षतिग्रस्त यूनिट केवल रिकॉर्ड होंगे।'
                      : 'Confirming adds the received quantities to stock (STOCK_IN). Damaged units are recorded only.'}
                </p>
                <p className="text-xs text-white/40 mb-4">
                  {language === 'bn' ? 'একবার নিশ্চিত হলে এটি স্থায়ী হবে।' : language === 'hi' ? 'एक बार पुष्टि होने पर यह स्थायी है।' : 'Once confirmed, this is permanent.'}
                </p>
                <div className="flex gap-3">
                  <button onClick={() => setShowReceiveConfirm(false)} className="glass-card flex-1 py-2.5 text-sm font-semibold text-white/70">
                    {language === 'bn' ? 'না' : language === 'hi' ? 'नहीं' : 'No'}
                  </button>
                  <button onClick={() => saveReceive(true)} disabled={busy} className="neon-btn-solid flex-1 py-2.5 text-sm font-semibold disabled:opacity-40">
                    {language === 'bn' ? 'হ্যাঁ, গ্রহণ করুন' : language === 'hi' ? 'हाँ, प्राप्त करें' : 'Yes, receive'}
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }

  // ==================== FORM VIEW (new / edit draft) ====================
  if (view === 'form') {
    return (
      <div className="animated-bg min-h-screen pb-24">
        <div className="max-w-md mx-auto px-4 pt-4">
          <div className="flex items-center justify-between mb-4">
            <button onClick={() => setView(detail ? 'detail' : 'list')} className="p-2 rounded-full glass-card" aria-label="Back">
              <ArrowLeft size={20} className="text-emerald-400" />
            </button>
            <div className="flex items-center gap-2">
              <ClipboardList size={18} className="text-emerald-400" />
              <h1 className="text-base font-bold neon-glow">{editingId ? t('poEdit', language) : t('poNew', language)}</h1>
            </div>
            <div className="w-9" />
          </div>

          <div className="glass-card p-4 space-y-3 mb-4">
            <div>
              <label className="text-xs text-white/60 mb-1 block">{t('poSupplier', language)} *</label>
              <input
                value={fSupplier} onChange={(e) => setFSupplier(e.target.value)}
                className="w-full px-3 py-2.5 rounded-xl bg-white/5 border border-white/10 text-sm text-white"
                placeholder={t('poSupplier', language)}
                list="po-supplier-list"
              />
              <datalist id="po-supplier-list">
                {suppliers.map((s) => <option key={s} value={s} />)}
              </datalist>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-xs text-white/60 mb-1 block">{t('poSupplierPhone', language)}</label>
                <input
                  value={fPhone} onChange={(e) => setFPhone(e.target.value)} inputMode="tel"
                  className="w-full px-3 py-2.5 rounded-xl bg-white/5 border border-white/10 text-sm text-white"
                />
              </div>
              <div>
                <label className="text-xs text-white/60 mb-1 block">{t('poExpectedDate', language)}</label>
                <input
                  type="date" value={fExpected} onChange={(e) => setFExpected(e.target.value)}
                  className="w-full px-3 py-2.5 rounded-xl bg-white/5 border border-white/10 text-sm text-white"
                />
              </div>
            </div>
            <div>
              <label className="text-xs text-white/60 mb-1 block">{t('poNote', language)}</label>
              <textarea
                value={fNote} onChange={(e) => setFNote(e.target.value)} rows={2}
                className="w-full px-3 py-2.5 rounded-xl bg-white/5 border border-white/10 text-sm text-white resize-none"
              />
            </div>
          </div>

          <div className="flex items-center justify-between mb-2">
            <p className="text-sm font-bold text-white/80">{t('poItems', language)}</p>
            <button
              onClick={() => { setShowProductPick(true); setProductQuery(''); }}
              className="flex items-center gap-1 text-xs font-semibold text-emerald-400"
            >
              <Plus size={14} /> {t('poAddProduct', language)}
            </button>
          </div>

          {fLines.length === 0 && (
            <div className="glass-card p-4 text-center text-xs text-white/40 mb-4">
              {language === 'bn' ? 'পণ্য যোগ করুন — কোয়ান্টিটি ও ইউনিট দাম দিন' : language === 'hi' ? 'उत्पाद जोड़ें — मात्रा और यूनिट दाम दें' : 'Add products — set quantity and unit cost'}
            </div>
          )}

          <div className="space-y-3 mb-4">
            {fLines.map((l, idx) => (
              <div key={l.productId} className="glass-card p-3">
                <div className="flex items-center justify-between mb-2 gap-2">
                  <p className="text-sm font-semibold text-white/90 truncate flex-1">{l.name}</p>
                  <button
                    onClick={() => setFLines(prev => prev.filter((_, i) => i !== idx))}
                    className="p-1.5 rounded-lg bg-red-500/10 border border-red-400/20"
                    aria-label="Remove"
                  >
                    <X size={13} className="text-red-400" />
                  </button>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <label className="text-[10px] text-white/50 mb-1 block">{t('poQty', language)}</label>
                    <input
                      type="number" min="1" inputMode="numeric" value={l.orderedQty}
                      onChange={(e) => setFLines(prev => prev.map((x, i) => i === idx ? { ...x, orderedQty: e.target.value } : x))}
                      className="w-full px-2 py-2 rounded-lg bg-white/5 border border-white/10 text-sm text-white text-center"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] text-white/50 mb-1 block">{t('poUnitCost', language)}</label>
                    <input
                      type="number" min="0" inputMode="decimal" value={l.unitCost}
                      onChange={(e) => setFLines(prev => prev.map((x, i) => i === idx ? { ...x, unitCost: e.target.value } : x))}
                      className="w-full px-2 py-2 rounded-lg bg-white/5 border border-white/10 text-sm text-white text-center"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] text-white/50 mb-1 block">{t('poLineTotal', language)}</label>
                    <div className="w-full px-2 py-2 rounded-lg bg-white/5 border border-white/10 text-sm text-emerald-300 text-center font-semibold">
                      {fmtMoney((Math.floor(Number(l.orderedQty)) || 0) * (Number(l.unitCost) || 0))}
                    </div>
                  </div>
                </div>
              </div>
            ))}
          </div>

          {fLines.length > 0 && (
            <div className="glass-card p-4 mb-4 flex items-center justify-between">
              <div className="text-xs text-white/60">
                {t('poTotal', language)}: <span className="text-white/90 font-bold">{formTotalQty}</span>
              </div>
              <div className="text-sm font-bold text-emerald-300">{fmtMoney(formTotalCost)}</div>
            </div>
          )}

          <div className="flex gap-3">
            <button
              onClick={() => saveForm(false)} disabled={busy}
              className="glass-card flex-1 py-3 text-sm font-semibold text-white/80 disabled:opacity-40"
            >
              {editingId ? (language === 'bn' ? 'সেভ' : language === 'hi' ? 'सेव' : 'Save') : t('poSaveDraft', language)}
            </button>
            {!editingId && (
              <button
                onClick={() => saveForm(true)} disabled={busy}
                className="neon-btn-solid flex-1 py-3 text-sm font-semibold flex items-center justify-center gap-2 disabled:opacity-40"
              >
                <Send size={14} /> {t('poSend', language)}
              </button>
            )}
          </div>

          {/* Product picker sheet */}
          {showProductPick && (
            <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/60" onClick={() => setShowProductPick(false)}>
              <div className="glass-card w-full max-w-md rounded-t-2xl p-4 max-h-[70vh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
                <div className="flex items-center gap-2 mb-3">
                  <Search size={16} className="text-white/40" />
                  <input
                    autoFocus value={productQuery} onChange={(e) => setProductQuery(e.target.value)}
                    className="flex-1 px-3 py-2 rounded-xl bg-white/5 border border-white/10 text-sm text-white"
                    placeholder={t('searchProducts', language)}
                  />
                  <button onClick={() => setShowProductPick(false)} className="p-2" aria-label="Close">
                    <X size={16} className="text-white/50" />
                  </button>
                </div>
                <div className="space-y-2">
                  {productSuggestions.length === 0 && (
                    <p className="text-center text-xs text-white/40 py-4">
                      {language === 'bn' ? 'কোনো পণ্য পাওয়া যায়নি' : language === 'hi' ? 'कोई उत्पाद नहीं मिला' : 'No products found'}
                    </p>
                  )}
                  {productSuggestions.map((p) => (
                    <button
                      key={p.id} onClick={() => addFormLine(p)}
                      className="w-full glass-card p-3 flex items-center justify-between text-left"
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-white/90 truncate">{p.name}</p>
                        <p className="text-[10px] text-white/50">
                          {language === 'bn' ? 'কেনা দাম' : language === 'hi' ? 'खरीद मूल्य' : 'Purchase'} ₹{Number(p.purchasePrice) || 0} · {t('totalQty', language)} {Number(p.quantity) || 0}
                        </p>
                      </div>
                      <Plus size={15} className="text-emerald-400 shrink-0" />
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }

  // ==================== DETAIL VIEW ====================
  if (view === 'detail' && detail) {
    const { purchase: po, items, receipts } = detail;
    const canReceive = po.status === 'ordered' || po.status === 'partially_received' || po.status === 'received';
    return (
      <div className="animated-bg min-h-screen pb-24">
        <div className="max-w-md mx-auto px-4 pt-4">
          <div className="flex items-center justify-between mb-4">
            <button onClick={() => { setView('list'); setDetail(null); }} className="p-2 rounded-full glass-card" aria-label="Back">
              <ArrowLeft size={20} className="text-emerald-400" />
            </button>
            <div className="flex items-center gap-2">
              <ClipboardList size={18} className="text-emerald-400" />
              <h1 className="text-base font-bold neon-glow">{po.poNumber}</h1>
            </div>
            <div className="w-9" />
          </div>

          <div className="glass-card p-4 mb-4">
            <div className="flex items-center justify-between mb-2">
              <span className={`text-[10px] px-2 py-1 rounded-full border font-bold ${statusChip(po.status)}`}>
                {statusLabel(po.status)}
              </span>
              <span className="text-[10px] text-white/40">{fmtDay(po.createdAt)}</span>
            </div>
            <p className="text-sm font-bold text-white/90">{po.supplier}</p>
            {po.supplierPhone && <p className="text-xs text-white/50">📞 {po.supplierPhone}</p>}
            {po.expectedDate && <p className="text-xs text-white/50">{t('poExpectedDate', language)}: {po.expectedDate}</p>}
            {po.note && <p className="text-xs text-white/50 mt-1">{po.note}</p>}
            {po.status === 'cancelled' && po.cancelReason && (
              <p className="text-xs text-red-300 mt-1">{t('poCancelled', language)}: {po.cancelReason}</p>
            )}
            <div className="grid grid-cols-3 gap-2 mt-3">
              <div className="bg-white/5 rounded-lg p-2 text-center">
                <p className="text-[9px] text-white/50">{t('poOrderedTotal', language)}</p>
                <p className="text-sm font-bold text-blue-300">{po.totalQty}</p>
              </div>
              <div className="bg-white/5 rounded-lg p-2 text-center">
                <p className="text-[9px] text-white/50">{t('poReceivedTotal', language)}</p>
                <p className="text-sm font-bold text-emerald-300">{po.receivedQty}</p>
              </div>
              <div className="bg-white/5 rounded-lg p-2 text-center">
                <p className="text-[9px] text-white/50">{t('poDamaged', language)}</p>
                <p className="text-sm font-bold text-amber-300">{po.damagedQty}</p>
              </div>
            </div>
            <p className="text-xs text-white/60 mt-2">{t('poTotal', language)}: <span className="text-emerald-300 font-bold">{fmtMoney(po.totalCost)}</span></p>
          </div>

          {/* Actions */}
          <div className="flex flex-wrap gap-2 mb-4">
            {canReceive && po.status !== 'received' && (
              <button onClick={() => openReceiveForm(detail)} className="neon-btn-solid flex-1 py-2.5 text-xs font-semibold flex items-center justify-center gap-1.5">
                <TruckIcon size={14} /> {t('poReceive', language)}
              </button>
            )}
            {canReceive && po.status === 'received' && (
              <button onClick={() => openReceiveForm(detail)} className="glass-card flex-1 py-2.5 text-xs font-semibold flex items-center justify-center gap-1.5 text-white/70">
                <TruckIcon size={14} /> {t('poReceive', language)} (+)
              </button>
            )}
            {po.status === 'draft' && (
              <>
                <button onClick={() => handleSend(po.id)} disabled={busy} className="neon-btn-solid flex-1 py-2.5 text-xs font-semibold flex items-center justify-center gap-1.5 disabled:opacity-40">
                  <Send size={14} /> {t('poSend', language)}
                </button>
                <button onClick={() => openEditForm(detail)} className="glass-card py-2.5 px-3 text-xs font-semibold text-white/70 flex items-center gap-1">
                  <Pencil size={13} /> {t('poEdit', language)}
                </button>
                <button onClick={() => handleDeleteDraft(po.id)} disabled={busy} className="glass-card py-2.5 px-3 text-xs font-semibold text-red-300 flex items-center gap-1 disabled:opacity-40">
                  <Trash2 size={13} /> {t('poDelete', language)}
                </button>
              </>
            )}
            {(po.status === 'ordered' || po.status === 'partially_received' || po.status === 'draft') && (
              <button onClick={() => setCancelTarget({ id: po.id, poNumber: po.poNumber })} className="glass-card py-2.5 px-3 text-xs font-semibold text-red-300 flex items-center gap-1">
                <Ban size={13} /> {t('poCancelOrder', language)}
              </button>
            )}
          </div>

          {/* Items */}
          <p className="text-sm font-bold text-white/80 mb-2">{t('poItems', language)}</p>
          <div className="space-y-2 mb-4">
            {items.map((it) => {
              const excess = (it.receivedQty || 0) > it.orderedQty;
              const full = (it.receivedQty || 0) >= it.orderedQty && !excess;
              return (
                <div key={it.id} className="glass-card p-3">
                  <div className="flex items-start justify-between gap-2 mb-1.5">
                    <p className="text-sm font-semibold text-white/90 truncate flex-1">{it.productName}</p>
                    {excess && (
                      <span className="text-[9px] px-1.5 py-0.5 rounded-full bg-amber-500/20 border border-amber-400/30 text-amber-300 font-bold whitespace-nowrap">
                        {language === 'bn' ? 'অতিরিক্ত' : language === 'hi' ? 'अतिरिक्त' : 'EXTRA'} +{(it.receivedQty || 0) - it.orderedQty}
                      </span>
                    )}
                    {full && (
                      <span className="text-[9px] px-1.5 py-0.5 rounded-full bg-emerald-500/20 border border-emerald-400/30 text-emerald-300 font-bold whitespace-nowrap">
                        ✓ {t('poReceived', language)}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-3 text-[11px] text-white/60 flex-wrap">
                    <span>{t('poOrderedTotal', language)} <b className="text-white/85">{it.orderedQty}</b></span>
                    <span>{t('poReceivedTotal', language)} <b className="text-emerald-300">{it.receivedQty || 0}</b></span>
                    {(it.damagedQty || 0) > 0 && <span>{t('poDamaged', language)} <b className="text-amber-300">{it.damagedQty}</b></span>}
                    <span>{t('poUnitCost', language)} {fmtMoney(it.unitCost)}</span>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Receipts */}
          <p className="text-sm font-bold text-white/80 mb-2">{t('poReceipts', language)}</p>
          {receipts.length === 0 && (
            <div className="glass-card p-4 text-center text-xs text-white/40 mb-6">
              {language === 'bn' ? 'এখনো কোনো গ্রহণ সেশন হয়নি' : language === 'hi' ? 'अभी कोई प्राप्ति सत्र नहीं' : 'No receiving sessions yet'}
            </div>
          )}
          <div className="space-y-2 mb-6">
            {receipts.map((r) => (
              <div key={r.id} className="glass-card p-3">
                <div className="flex items-center justify-between mb-1">
                  <p className="text-sm font-bold text-white/90">{r.receiptNumber}</p>
                  <span className={`text-[9px] px-1.5 py-0.5 rounded-full border font-bold ${r.status === 'confirmed' ? 'bg-emerald-500/20 border-emerald-400/30 text-emerald-300' : 'bg-slate-500/20 border-slate-400/30 text-slate-300'}`}>
                    {r.status === 'confirmed' ? t('poReceived', language) : t('poDraft', language)}
                  </span>
                </div>
                <p className="text-[10px] text-white/40 mb-1.5">{fmtDay(r.createdAt)}{r.confirmedAt ? ` · ${t('poReceivedTotal', language)} ${r.totalReceivedQty} · ${t('poDamaged', language)} ${r.totalDamagedQty} · ${fmtMoney(r.totalCost)}` : ''}{r.invoiceNo ? ` · ${t('poInvoiceNo', language)} ${r.invoiceNo}` : ''}</p>
                {r.items.length > 0 && (
                  <div className="text-[11px] text-white/60 space-y-0.5">
                    {r.items.map((li) => (
                      <p key={li.id} className="truncate">
                        • {li.productName}: +{li.receivedQty}{li.damagedQty > 0 ? ` · ${t('poDamaged', language)} ${li.damagedQty}` : ''} @ {fmtMoney(li.unitCost)}
                      </p>
                    ))}
                  </div>
                )}
                {r.status === 'draft' && (
                  <div className="flex gap-2 mt-2">
                    <button onClick={() => handleConfirmDraftReceipt(r.id)} disabled={busy} className="neon-btn-solid flex-1 py-2 text-[11px] font-semibold flex items-center justify-center gap-1 disabled:opacity-40">
                      <PackageCheck size={13} /> {t('poConfirmReceive', language)}
                    </button>
                    <button onClick={() => handleDeleteReceiptDraft(r.id)} disabled={busy} className="glass-card py-2 px-3 text-[11px] font-semibold text-red-300 flex items-center gap-1 disabled:opacity-40">
                      <Trash2 size={12} /> {t('poDelete', language)}
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>

          {/* Cancel dialog */}
          {cancelTarget && (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" onClick={() => setCancelTarget(null)}>
              <div className="glass-card w-full max-w-sm p-5" onClick={(e) => e.stopPropagation()}>
                <div className="flex items-center gap-2 mb-3">
                  <Ban size={18} className="text-red-400" />
                  <h3 className="text-base font-bold text-white/90">{t('poCancelOrder', language)}</h3>
                </div>
                <p className="text-sm text-white/60 mb-3">
                  {cancelTarget.poNumber} — {language === 'bn' ? 'বাতিল করলে বাকি মাল আর গ্রহণ করা যাবে না। ইতিহাস অক্ষুণ্ণ থাকবে।' : language === 'hi' ? 'रद्द करने पर शेष माल प्राप्त नहीं होगा। इतिहास सुरक्षित रहेगा।' : 'Cancelling stops further receiving. History is preserved.'}
                </p>
                <input
                  value={cancelReason} onChange={(e) => setCancelReason(e.target.value)}
                  className="w-full px-3 py-2.5 rounded-xl bg-white/5 border border-white/10 text-sm text-white mb-4"
                  placeholder={t('reasonLabel', language)}
                />
                <div className="flex gap-3">
                  <button onClick={() => setCancelTarget(null)} className="glass-card flex-1 py-2.5 text-sm font-semibold text-white/70">
                    {language === 'bn' ? 'না' : language === 'hi' ? 'नहीं' : 'No'}
                  </button>
                  <button onClick={handleCancelOrder} disabled={busy} className="flex-1 py-2.5 text-sm font-semibold rounded-xl bg-red-500/20 border border-red-400/30 text-red-300 disabled:opacity-40">
                    {language === 'bn' ? 'হ্যাঁ, বাতিল' : language === 'hi' ? 'हाँ, रद्द' : 'Yes, cancel'}
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }

  // ==================== LIST VIEW ====================
  const filterChips: { key: StatusFilter; label: string; count: number }[] = [
    { key: 'all', label: t('allFilter', language), count: statusCounts.all },
    { key: 'draft', label: t('poDraft', language), count: statusCounts.draft },
    { key: 'ordered', label: t('poOrdered', language), count: statusCounts.ordered },
    { key: 'partially_received', label: t('poPartial', language), count: statusCounts.partially_received },
    { key: 'received', label: t('poReceived', language), count: statusCounts.received },
    { key: 'cancelled', label: t('poCancelled', language), count: statusCounts.cancelled },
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
            <TruckIcon size={20} className="text-emerald-400" />
            <h1 className="text-lg font-bold neon-glow">{t('purchaseOrders', language)}</h1>
          </div>
          <button onClick={openNewForm} className="p-2 rounded-full glass-card" aria-label={t('poNew', language)}>
            <Plus size={18} className="text-emerald-400" />
          </button>
        </div>

        {/* New PO button */}
        <button
          onClick={openNewForm}
          className="neon-btn-solid w-full py-3 text-sm font-semibold flex items-center justify-center gap-2 mb-4"
        >
          <Plus size={16} /> {t('poNew', language)}
        </button>

        {/* Search */}
        <div className="flex items-center gap-2 glass-card px-3 py-2.5 mb-4">
          <Search size={16} className="text-white/40 shrink-0" />
          <input
            value={search} onChange={(e) => setSearch(e.target.value)}
            className="flex-1 bg-transparent text-sm text-white outline-none"
            placeholder={`${t('poSupplier', language)} / PO#`}
          />
        </div>

        {/* Status filter chips */}
        <div className="flex gap-2 mb-4 overflow-x-auto pb-1">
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

        {/* PO list */}
        {loading ? (
          <div className="glass-card p-6 text-center text-sm text-white/50">{t('loading', language)}</div>
        ) : filtered.length === 0 ? (
          <div className="glass-card p-8 text-center">
            <ClipboardList size={36} className="mx-auto text-white/20 mb-3" />
            <p className="text-sm text-white/50">{t('poNoItems', language)}</p>
          </div>
        ) : (
          <div className="space-y-3">
            {filtered.map((po) => (
              <button
                key={po.id}
                onClick={() => openDetail(po.id)}
                className="glass-card w-full p-4 text-left hover:border-emerald-500/40 transition-colors"
              >
                <div className="flex items-center justify-between mb-1.5">
                  <p className="text-sm font-bold text-white/90">{po.poNumber}</p>
                  <span className={`text-[9px] px-2 py-0.5 rounded-full border font-bold ${statusChip(po.status)}`}>
                    {statusLabel(po.status)}
                  </span>
                </div>
                <p className="text-xs text-white/60 mb-1.5">{po.supplier}</p>
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-3 text-[11px] text-white/50">
                    <span>{t('poOrderedTotal', language)} <b className="text-blue-300">{po.totalQty}</b></span>
                    <span>{t('poReceivedTotal', language)} <b className="text-emerald-300">{po.receivedQty}</b></span>
                    <span>{fmtMoney(po.totalCost)}</span>
                  </div>
                  <ChevronRight size={16} className="text-white/30" />
                </div>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
