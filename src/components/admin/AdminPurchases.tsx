'use client';

/**
 * Admin Purchases — Purchase Orders & Goods Receiving (v2.64.0 — Master PRD Phase 2).
 *
 * Full lifecycle in one section: create PO (draft → send), receive against it
 * (draft receipt or direct confirm), progress chips, excess warnings, GRN
 * history. Draft POs/receipts move ZERO stock; only a CONFIRMED receipt mints
 * STOCK_IN rows (atomic + idempotent at the service layer). Confirmed
 * receipts are permanent — history is never rewritten.
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Ban, ClipboardList, Layers, Package, PackageCheck, Pencil, Plus, Search,
  Send, Trash2, TriangleAlert, Truck,
} from 'lucide-react';
import {
  cancelPurchaseOrderOffline, confirmGoodsReceiptOffline, createGoodsReceiptOffline,
  createPurchaseOrderOffline, deleteGoodsReceiptDraftOffline, deletePurchaseDraftOffline,
  getPurchaseDetailOffline, getProductsOffline, listPurchasesOffline,
  sendPurchaseOrderOffline, suggestSuppliersOffline, updatePurchaseDraftOffline,
} from '@/lib/offline-service';
import { DEFAULT_USER_ID, getLocalUser } from '@/lib/local-auth';
import { useAdminStore } from '@/store/adminStore';
import { ta } from '@/lib/admin-i18n';
import { useAdminDataTick } from './useAdminData';
import {
  Badge, Btn, EmptyState, Field, Modal, PageHeader, StatCard, TextInput, Td, Th, adminToast, fmtDate,
} from './admin-ui';
import type { GoodsReceipt, GoodsReceiptItem, Product, PurchaseItem, PurchaseOrder, PurchaseOrderStatus } from '@/lib/types';

type DetailData = { purchase: PurchaseOrder; items: PurchaseItem[]; receipts: (GoodsReceipt & { items: GoodsReceiptItem[] })[] };
type StatusFilter = 'all' | PurchaseOrderStatus;
type FormLine = { productId: string; name: string; orderedQty: string; unitCost: string };
type ReceiveLine = { purchaseItemId: string; name: string; orderedQty: number; alreadyReceived: number; alreadyDamaged: number; receivedQty: string; damagedQty: string; unitCost: string };

const STATUS_FILTERS: StatusFilter[] = ['all', 'draft', 'ordered', 'partially_received', 'received', 'cancelled'];

function statusLabel(s: PurchaseOrderStatus, t: (k: string) => string): string {
  switch (s) {
    case 'draft': return t('po.draft');
    case 'ordered': return t('po.ordered');
    case 'partially_received': return t('po.partial');
    case 'received': return t('po.received');
    case 'cancelled': return t('po.cancelled');
  }
}

function statusTone(s: PurchaseOrderStatus): 'slate' | 'orange' | 'amber' | 'green' | 'red' {
  switch (s) {
    case 'draft': return 'slate';
    case 'ordered': return 'orange';
    case 'partially_received': return 'amber';
    case 'received': return 'green';
    case 'cancelled': return 'red';
  }
}

export default function AdminPurchases() {
  const lang = useAdminStore((s) => s.language);
  const t = (k: string) => ta(k, lang);
  const tick = useAdminDataTick();

  const [pos, setPos] = useState<PurchaseOrder[]>([]);
  const [suppliers, setSuppliers] = useState<string[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [search, setSearch] = useState('');
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);

  // ---- create/edit PO modal ----
  const [poModal, setPoModal] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [fSupplier, setFSupplier] = useState('');
  const [fPhone, setFPhone] = useState('');
  const [fExpected, setFExpected] = useState('');
  const [fNote, setFNote] = useState('');
  const [fLines, setFLines] = useState<FormLine[]>([]);
  const [productQuery, setProductQuery] = useState('');

  // ---- receive modal ----
  const [receiveFor, setReceiveFor] = useState<DetailData | null>(null);
  const [receiveLines, setReceiveLines] = useState<ReceiveLine[]>([]);
  const [rInvoiceNo, setRInvoiceNo] = useState('');
  const [rNote, setRNote] = useState('');
  // Master PRD Phase 3 — auto-create one label job per stocked line on confirm
  const [rAutoJobs, setRAutoJobs] = useState(true);
  const [receiveConfirmOpen, setReceiveConfirmOpen] = useState(false);

  // ---- detail modal ----
  const [detail, setDetail] = useState<DetailData | null>(null);

  // ---- cancel dialog ----
  const [cancelTarget, setCancelTarget] = useState<PurchaseOrder | null>(null);
  const [cancelReason, setCancelReason] = useState('');

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const [rows, sups, prods, user] = await Promise.all([
          listPurchasesOffline(DEFAULT_USER_ID),
          suggestSuppliersOffline(DEFAULT_USER_ID),
          getProductsOffline(DEFAULT_USER_ID),
          getLocalUser(DEFAULT_USER_ID),
        ]);
        if (!alive) return;
        setPos(rows);
        setSuppliers(sups);
        setProducts(prods);
        if (user?.shopName) { /* shopName not needed here; keep hook shape */ }
      } catch {
        // transient IndexedDB hiccup — the tick/focus bump retries
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => { alive = false; };
  }, [tick]);

  const openDetail = async (poId: string) => {
    try {
      const d = await getPurchaseDetailOffline(DEFAULT_USER_ID, poId);
      if (!d) return;
      setDetail(d);
    } catch { /* non-fatal */ }
  };

  const refreshAll = async (poId?: string) => {
    const rows = await listPurchasesOffline(DEFAULT_USER_ID);
    setPos(rows);
    if (poId) {
      const d = await getPurchaseDetailOffline(DEFAULT_USER_ID, poId);
      if (d) setDetail(d);
    }
  };

  // ---- filtering + stats ----
  const counts = useMemo(() => {
    const c: Record<StatusFilter, number> = { all: pos.length, draft: 0, ordered: 0, partially_received: 0, received: 0, cancelled: 0 };
    for (const p of pos) c[p.status] = (c[p.status] || 0) + 1;
    return c;
  }, [pos]);

  const filtered = useMemo(() => {
    let rows = statusFilter === 'all' ? pos : pos.filter((p) => p.status === statusFilter);
    const q = search.trim().toLowerCase();
    if (q) {
      rows = rows.filter((p) =>
        String(p.poNumber || '').toLowerCase().includes(q) ||
        String(p.supplier || '').toLowerCase().includes(q)
      );
    }
    return rows;
  }, [pos, statusFilter, search]);

  const stats = useMemo(() => ({
    open: pos.filter((p) => p.status === 'ordered' || p.status === 'partially_received').length,
    awaiting: pos.filter((p) => p.status === 'ordered' || p.status === 'partially_received')
      .reduce((s, p) => s + Math.max(0, (p.totalQty || 0) - (p.receivedQty || 0)), 0),
    value: pos.filter((p) => p.status !== 'cancelled').reduce((s, p) => s + (p.totalCost || 0), 0),
    received: pos.reduce((s, p) => s + (p.receivedQty || 0), 0),
  }), [pos]);

  const productSuggestions = useMemo(() => {
    const q = productQuery.trim().toLowerCase();
    const pool = products.filter((p) => p.status !== 'archived');
    if (!q) return pool.slice(0, 30);
    const out: Product[] = [];
    for (const p of pool) {
      if (String(p.name || '').toLowerCase().includes(q)) out.push(p);
      if (out.length >= 30) break;
    }
    return out;
  }, [products, productQuery]);

  // ---- PO create/edit ----
  const openNewPo = () => {
    setEditingId(null);
    setFSupplier('');
    setFPhone('');
    setFExpected('');
    setFNote('');
    setFLines([]);
    setProductQuery('');
    setPoModal(true);
  };

  const openEditPo = (d: DetailData) => {
    setEditingId(d.purchase.id);
    setFSupplier(d.purchase.supplier || '');
    setFPhone(d.purchase.supplierPhone || '');
    setFExpected(d.purchase.expectedDate || '');
    setFNote(d.purchase.note || '');
    setFLines(d.items.map((it) => ({
      productId: it.productId,
      name: it.productName,
      orderedQty: String(it.orderedQty),
      unitCost: String(it.unitCost),
    })));
    setPoModal(true);
  };

  const addFormLine = (p: Product) => {
    if (fLines.some((l) => l.productId === p.id)) return;
    setFLines((prev) => [...prev, { productId: p.id, name: p.name, orderedQty: '1', unitCost: String(Number(p.purchasePrice) || 0) }]);
    setProductQuery('');
  };

  const formValid = fSupplier.trim() !== '' && fLines.length > 0
    && fLines.every((l) => (Math.floor(Number(l.orderedQty)) || 0) > 0 && (Number(l.unitCost) || 0) >= 0);
  const formTotalQty = fLines.reduce((s, l) => s + (Math.floor(Number(l.orderedQty)) || 0), 0);
  const formTotalCost = fLines.reduce((s, l) => s + (Math.floor(Number(l.orderedQty)) || 0) * (Number(l.unitCost) || 0), 0);

  const savePo = async (send: boolean) => {
    if (!formValid || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      const items = fLines.map((l) => ({ productId: l.productId, orderedQty: Math.floor(Number(l.orderedQty)), unitCost: Number(l.unitCost) || 0 }));
      if (editingId) {
        await updatePurchaseDraftOffline({ userId: DEFAULT_USER_ID, purchaseId: editingId, supplier: fSupplier, supplierPhone: fPhone, expectedDate: fExpected, note: fNote, items });
        if (send) await sendPurchaseOrderOffline({ userId: DEFAULT_USER_ID, purchaseId: editingId, sentBy: 'admin' });
      } else {
        await createPurchaseOrderOffline({
          userId: DEFAULT_USER_ID, supplier: fSupplier, supplierPhone: fPhone, expectedDate: fExpected,
          note: fNote, items, status: send ? 'ordered' : 'draft', createdBy: 'admin',
        });
      }
      adminToast(send ? t('po.sentToast') : t('po.saved'));
      setPoModal(false);
      await refreshAll();
    } catch (e) {
      adminToast(e instanceof Error ? e.message : 'Error', 'err');
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const handleSend = async (po: PurchaseOrder) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      await sendPurchaseOrderOffline({ userId: DEFAULT_USER_ID, purchaseId: po.id, sentBy: 'admin' });
      adminToast(t('po.sentToast'));
      await refreshAll(po.id);
    } catch (e) {
      adminToast(e instanceof Error ? e.message : 'Error', 'err');
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const handleDeleteDraft = async (po: PurchaseOrder) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      await deletePurchaseDraftOffline({ userId: DEFAULT_USER_ID, purchaseId: po.id });
      adminToast(t('po.deletedToast'));
      setDetail(null);
      await refreshAll();
    } catch (e) {
      adminToast(e instanceof Error ? e.message : 'Error', 'err');
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const handleCancelOrder = async () => {
    if (!cancelTarget || busyRef.current) return;
    const target = cancelTarget;
    setCancelTarget(null);
    busyRef.current = true;
    setBusy(true);
    try {
      await cancelPurchaseOrderOffline({ userId: DEFAULT_USER_ID, purchaseId: target.id, reason: cancelReason, cancelledBy: 'admin' });
      adminToast(t('po.cancelledToast'));
      setCancelReason('');
      await refreshAll(target.id);
    } catch (e) {
      adminToast(e instanceof Error ? e.message : 'Error', 'err');
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  // ---- receiving ----
  const openReceive = (d: DetailData) => {
    setReceiveFor(d);
    setReceiveLines(d.items.map((it) => ({
      purchaseItemId: it.id,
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
    setReceiveConfirmOpen(false);
  };

  const receiveHasAny = receiveLines.some((l) => (Math.floor(Number(l.receivedQty)) || 0) > 0 || (Math.floor(Number(l.damagedQty)) || 0) > 0);
  const receiveExcess = receiveLines.some((l) => {
    const recv = Math.floor(Number(l.receivedQty)) || 0;
    return recv > 0 && (l.alreadyReceived + recv) > l.orderedQty;
  });
  const receiveTotalQty = receiveLines.reduce((s, l) => s + (Math.floor(Number(l.receivedQty)) || 0), 0);
  const receiveTotalCost = receiveLines.reduce((s, l) => s + (Math.floor(Number(l.receivedQty)) || 0) * (Number(l.unitCost) || 0), 0);

  const saveReceive = async (confirm: boolean) => {
    if (!receiveFor || busyRef.current || !receiveHasAny) return;
    if (confirm) setReceiveConfirmOpen(false);
    busyRef.current = true;
    setBusy(true);
    const poId = receiveFor.purchase.id;
    try {
      const lines = receiveLines
        .map((l) => ({
          purchaseItemId: l.purchaseItemId,
          receivedQty: Math.floor(Number(l.receivedQty)) || 0,
          damagedQty: Math.floor(Number(l.damagedQty)) || 0,
          unitCost: Number(l.unitCost) || 0,
        }))
        .filter((l) => l.receivedQty > 0 || l.damagedQty > 0);
      await createGoodsReceiptOffline({
        userId: DEFAULT_USER_ID, purchaseId: poId, invoiceNo: rInvoiceNo, note: rNote,
        receivedBy: 'admin', confirm, lines, autoLabelJobs: rAutoJobs,
      });
      adminToast(confirm ? t('po.receivedToast') : t('po.draftSavedToast'));
      setReceiveFor(null);
      setDetail(null);
      await refreshAll(poId);
    } catch (e) {
      adminToast(e instanceof Error ? e.message : 'Error', 'err');
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const confirmDraftReceipt = async (grnId: string) => {
    if (busyRef.current || !detail) return;
    busyRef.current = true;
    setBusy(true);
    try {
      await confirmGoodsReceiptOffline({ userId: DEFAULT_USER_ID, receiptId: grnId, confirmedBy: 'admin' });
      adminToast(t('po.receivedToast'));
      await refreshAll(detail.purchase.id);
    } catch (e) {
      adminToast(e instanceof Error ? e.message : 'Error', 'err');
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const deleteDraftReceipt = async (grnId: string) => {
    if (busyRef.current || !detail) return;
    busyRef.current = true;
    setBusy(true);
    try {
      await deleteGoodsReceiptDraftOffline({ userId: DEFAULT_USER_ID, receiptId: grnId });
      adminToast(t('po.deletedToast'));
      await refreshAll(detail.purchase.id);
    } catch (e) {
      adminToast(e instanceof Error ? e.message : 'Error', 'err');
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const detailPo = detail?.purchase;
  const canReceive = !!detailPo && (detailPo.status === 'ordered' || detailPo.status === 'partially_received' || detailPo.status === 'received');

  return (
    <div className="space-y-5">
      <PageHeader
        title={t('nav.purchases')}
        sub={t('po.sub')}
        action={
          <Btn onClick={openNewPo}>
            <Plus size={15} /> {t('po.new')}
          </Btn>
        }
      />

      {/* Stats */}
      <div className="grid grid-cols-2 xl:grid-cols-4 gap-3">
        <StatCard icon={<ClipboardList size={18} />} label={t('nav.purchases')} value={pos.length} tone="blue" />
        <StatCard icon={<Truck size={18} />} label={t('po.statOpen')} value={stats.open} tone="amber" />
        <StatCard icon={<Package size={18} />} label={t('po.statAwait')} value={stats.awaiting} tone="orange" />
        <StatCard icon={<PackageCheck size={18} />} label={t('po.statReceived')} value={stats.received} tone="green" sub={t('po.statValue') + ': ' + stats.value.toLocaleString('en-IN')} />
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-2">
        {STATUS_FILTERS.map((s) => (
          <button
            key={s}
            onClick={() => setStatusFilter(s)}
            className={`h-8 px-3 text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 transition-colors ${
              statusFilter === s
                ? 'bg-[#258BFF] text-white'
                : 'bg-[var(--psa-card)] border border-[var(--psa-border)] text-[var(--psa-sub)]'
            }`}
          >
            {s === 'all' ? t('po.all') : statusLabel(s, t)}
            <span className={`text-[9px] px-1.5 py-0.5 rounded-full ${statusFilter === s ? 'bg-white/25' : 'bg-[var(--psa-soft-slate)]'}`}>
              {counts[s]}
            </span>
          </button>
        ))}
        <div className="relative ml-auto min-w-[220px]">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--psa-faint)]" />
          <TextInput value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t('po.search')} className="pl-8" />
        </div>
      </div>

      {/* PO list */}
      {loading ? (
        <div className="text-sm text-[var(--psa-sub)] p-6">{t('po.search')}…</div>
      ) : filtered.length === 0 ? (
        <EmptyState
          icon={<Truck size={40} />}
          title={t('po.empty')}
          body={t('po.new')}
        />
      ) : (
        <div className="bg-[var(--psa-card)] border border-[var(--psa-border)] rounded-2xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-[var(--psa-border)] bg-[var(--psa-soft-slate)]">
                  <Th>PO #</Th>
                  <Th>{t('po.supplier')}</Th>
                  <Th>{t('po.expected')}</Th>
                  <Th className="text-center">{t('po.orderedCol')}</Th>
                  <Th className="text-center">{t('po.receivedCol')}</Th>
                  <Th className="text-center">{t('po.damagedCol')}</Th>
                  <Th className="text-right">{t('po.total')}</Th>
                  <Th>{t('po.progress')}</Th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((po) => {
                  const pct = (po.totalQty || 0) > 0 ? Math.min(100, Math.round(((po.receivedQty || 0) / po.totalQty) * 100)) : 0;
                  return (
                    <tr
                      key={po.id}
                      onClick={() => openDetail(po.id)}
                      className="border-b border-[var(--psa-border)] last:border-0 hover:bg-[var(--psa-soft-slate)] cursor-pointer"
                    >
                      <Td>
                        <span className="font-semibold text-[var(--psa-ink)]">{po.poNumber}</span>
                        <Badge tone={statusTone(po.status)}>{statusLabel(po.status, t)}</Badge>
                      </Td>
                      <Td>{po.supplier}</Td>
                      <Td className="text-[var(--psa-sub)]">{po.expectedDate ? fmtDate(po.expectedDate) : '—'}</Td>
                      <Td className="text-center tabular-nums">{po.totalQty}</Td>
                      <Td className="text-center tabular-nums text-[#10B981] font-semibold">{po.receivedQty}</Td>
                      <Td className="text-center tabular-nums text-[#FF9B35]">{po.damagedQty || '—'}</Td>
                      <Td className="text-right tabular-nums">₹{(po.totalCost || 0).toLocaleString('en-IN')}</Td>
                      <Td>
                        <div className="flex items-center gap-2 min-w-[110px]">
                          <div className="h-2 flex-1 rounded-full bg-[var(--psa-soft-slate)] overflow-hidden">
                            <div
                              className="h-full rounded-full bg-[#10B981] transition-all"
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                          <span className="text-[10px] text-[var(--psa-sub)] tabular-nums w-8">{pct}%</span>
                        </div>
                      </Td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ============ PO create/edit modal ============ */}
      <Modal
        open={poModal}
        onClose={() => setPoModal(false)}
        title={editingId ? t('po.editDraft') : t('po.new')}
        wide
        footer={
          <>
            <Btn variant="ghost" onClick={() => setPoModal(false)}>{t('po.cancelOrder').split(' ')[0]}</Btn>
            <Btn variant="soft" onClick={() => savePo(false)} disabled={busy || !formValid}>
              {editingId ? t('po.saved') : t('po.saveDraft')}
            </Btn>
            {!editingId && (
              <Btn onClick={() => savePo(true)} disabled={busy || !formValid}>
                <Send size={14} /> {t('po.send')}
              </Btn>
            )}
          </>
        }
      >
        <div className="grid sm:grid-cols-2 gap-3">
          <Field label={t('po.supplier')}>
            <TextInput value={fSupplier} onChange={(e) => setFSupplier(e.target.value)} list="po-supplier-datalist" placeholder={t('po.supplier')} />
            <datalist id="po-supplier-datalist">
              {suppliers.map((s) => <option key={s} value={s} />)}
            </datalist>
          </Field>
          <Field label={t('po.phone')}>
            <TextInput value={fPhone} onChange={(e) => setFPhone(e.target.value)} inputMode="tel" />
          </Field>
          <Field label={t('po.expected')}>
            <TextInput type="date" value={fExpected} onChange={(e) => setFExpected(e.target.value)} />
          </Field>
          <Field label={t('po.note')}>
            <TextInput value={fNote} onChange={(e) => setFNote(e.target.value)} />
          </Field>
        </div>

        <div className="mt-4">
          <div className="flex items-center justify-between mb-2">
            <p className="text-sm font-semibold text-[var(--psa-ink)]">{t('po.items')}</p>
          </div>
          <div className="relative">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--psa-faint)]" />
            <TextInput
              value={productQuery}
              onChange={(e) => setProductQuery(e.target.value)}
              placeholder={t('po.pickProduct')}
              className="pl-8"
            />
            {productQuery !== '' && (
              <div className="absolute z-20 mt-1 w-full max-h-56 overflow-y-auto bg-[var(--psa-card)] border border-[var(--psa-border)] rounded-xl shadow-lg">
                {productSuggestions.length === 0 ? (
                  <p className="text-xs text-[var(--psa-sub)] p-3">{t('po.noProducts')}</p>
                ) : (
                  productSuggestions.map((p) => (
                    <button
                      key={p.id}
                      onClick={() => addFormLine(p)}
                      className="w-full text-left px-3 py-2 hover:bg-[var(--psa-soft-slate)] flex items-center justify-between gap-2"
                    >
                      <span className="text-sm text-[var(--psa-ink)] truncate">{p.name}</span>
                      <span className="text-[10px] text-[var(--psa-sub)] whitespace-nowrap">
                        ₹{Number(p.purchasePrice) || 0} · {Number(p.quantity) || 0}
                      </span>
                    </button>
                  ))
                )}
              </div>
            )}
          </div>
        </div>

        {fLines.length > 0 && (
          <div className="mt-3 border border-[var(--psa-border)] rounded-xl overflow-hidden">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-[var(--psa-soft-slate)]">
                  <Th>{t('po.items')}</Th>
                  <Th className="w-24 text-center">{t('po.qty')}</Th>
                  <Th className="w-28 text-center">{t('po.unitCost')}</Th>
                  <Th className="w-28 text-right">{t('po.lineTotal')}</Th>
                  <Th className="w-10" />
                </tr>
              </thead>
              <tbody>
                {fLines.map((l, idx) => (
                  <tr key={l.productId} className="border-t border-[var(--psa-border)]">
                    <Td className="font-medium text-[var(--psa-ink)]">{l.name}</Td>
                    <Td className="text-center">
                      <input
                        type="number" min="1" value={l.orderedQty}
                        onChange={(e) => setFLines((prev) => prev.map((x, i) => (i === idx ? { ...x, orderedQty: e.target.value } : x)))}
                        className="h-8 w-20 rounded-lg border border-[var(--psa-field-border)] bg-[var(--psa-card)] text-center text-sm text-[var(--psa-ink)]"
                      />
                    </Td>
                    <Td className="text-center">
                      <input
                        type="number" min="0" value={l.unitCost}
                        onChange={(e) => setFLines((prev) => prev.map((x, i) => (i === idx ? { ...x, unitCost: e.target.value } : x)))}
                        className="h-8 w-24 rounded-lg border border-[var(--psa-field-border)] bg-[var(--psa-card)] text-center text-sm text-[var(--psa-ink)]"
                      />
                    </Td>
                    <Td className="text-right tabular-nums">
                      ₹{((Math.floor(Number(l.orderedQty)) || 0) * (Number(l.unitCost) || 0)).toLocaleString('en-IN')}
                    </Td>
                    <Td>
                      <button onClick={() => setFLines((prev) => prev.filter((_, i) => i !== idx))} className="text-[#F04458] text-xs">✕</button>
                    </Td>
                  </tr>
                ))}
                <tr className="border-t border-[var(--psa-border)] bg-[var(--psa-soft-slate)]">
                  <Td className="font-semibold">{t('po.total')}</Td>
                  <Td className="text-center font-bold tabular-nums">{formTotalQty}</Td>
                  <Td />
                  <Td className="text-right font-bold tabular-nums">₹{formTotalCost.toLocaleString('en-IN')}</Td>
                  <Td />
                </tr>
              </tbody>
            </table>
          </div>
        )}
      </Modal>

      {/* ============ Detail modal ============ */}
      <Modal
        open={!!detail}
        onClose={() => setDetail(null)}
        title={detail ? `${detail.purchase.poNumber} · ${detail.purchase.supplier}` : ''}
        wide
        footer={
          detail ? (
            <>
              {detail.purchase.status === 'draft' && (
                <>
                  <Btn variant="ghost" onClick={() => handleDeleteDraft(detail.purchase)} disabled={busy}>
                    <Trash2 size={14} /> {t('po.deleteDraft')}
                  </Btn>
                  <Btn variant="soft" onClick={() => openEditPo(detail)} disabled={busy}>
                    <Pencil size={14} /> {t('po.editDraft')}
                  </Btn>
                  <Btn onClick={() => handleSend(detail.purchase)} disabled={busy}>
                    <Send size={14} /> {t('po.send')}
                  </Btn>
                </>
              )}
              {canReceive && (
                <Btn onClick={() => openReceive(detail)} disabled={busy}>
                  <Truck size={14} /> {t('po.receive')}
                </Btn>
              )}
              {(detail.purchase.status === 'ordered' || detail.purchase.status === 'partially_received') && (
                <Btn variant="danger" onClick={() => setCancelTarget(detail.purchase)} disabled={busy}>
                  <Ban size={14} /> {t('po.cancelOrder')}
                </Btn>
              )}
            </>
          ) : null
        }
      >
        {detail && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--psa-sub)]">
              <Badge tone={statusTone(detail.purchase.status)}>{statusLabel(detail.purchase.status, t)}</Badge>
              <span>{fmtDate(detail.purchase.createdAt)}</span>
              {detail.purchase.supplierPhone && <span>· {detail.purchase.supplierPhone}</span>}
              {detail.purchase.expectedDate && <span>· {t('po.expected')}: {fmtDate(detail.purchase.expectedDate)}</span>}
              {detail.purchase.note && <span>· {detail.purchase.note}</span>}
            </div>
            <div className="grid grid-cols-4 gap-2 text-center">
              <div className="rounded-xl border border-[var(--psa-border)] p-2">
                <p className="text-[10px] text-[var(--psa-sub)]">{t('po.orderedCol')}</p>
                <p className="text-lg font-bold text-[var(--psa-ink)] tabular-nums">{detail.purchase.totalQty}</p>
              </div>
              <div className="rounded-xl border border-[var(--psa-border)] p-2">
                <p className="text-[10px] text-[var(--psa-sub)]">{t('po.receivedCol')}</p>
                <p className="text-lg font-bold text-[#10B981] tabular-nums">{detail.purchase.receivedQty}</p>
              </div>
              <div className="rounded-xl border border-[var(--psa-border)] p-2">
                <p className="text-[10px] text-[var(--psa-sub)]">{t('po.damagedCol')}</p>
                <p className="text-lg font-bold text-[#FF9B35] tabular-nums">{detail.purchase.damagedQty || 0}</p>
              </div>
              <div className="rounded-xl border border-[var(--psa-border)] p-2">
                <p className="text-[10px] text-[var(--psa-sub)]">{t('po.total')}</p>
                <p className="text-lg font-bold text-[var(--psa-ink)] tabular-nums">₹{(detail.purchase.totalCost || 0).toLocaleString('en-IN')}</p>
              </div>
            </div>

            {/* Items */}
            <div className="border border-[var(--psa-border)] rounded-xl overflow-hidden">
              <table className="w-full text-sm">
                <thead>
                  <tr className="bg-[var(--psa-soft-slate)]">
                    <Th>{t('po.items')}</Th>
                    <Th className="text-center">{t('po.orderedCol')}</Th>
                    <Th className="text-center">{t('po.receivedCol')}</Th>
                    <Th className="text-center">{t('po.damagedCol')}</Th>
                    <Th className="text-right">{t('po.unitCost')}</Th>
                  </tr>
                </thead>
                <tbody>
                  {detail.items.map((it) => (
                    <tr key={it.id} className="border-t border-[var(--psa-border)]">
                      <Td className="font-medium text-[var(--psa-ink)]">
                        {it.productName}
                        {(it.receivedQty || 0) > it.orderedQty && (
                          <Badge tone="amber">+{(it.receivedQty || 0) - it.orderedQty}</Badge>
                        )}
                      </Td>
                      <Td className="text-center tabular-nums">{it.orderedQty}</Td>
                      <Td className="text-center tabular-nums text-[#10B981] font-semibold">{it.receivedQty || 0}</Td>
                      <Td className="text-center tabular-nums text-[#FF9B35]">{it.damagedQty || '—'}</Td>
                      <Td className="text-right tabular-nums">₹{(it.unitCost || 0).toLocaleString('en-IN')}</Td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Receipts */}
            <div>
              <p className="text-sm font-semibold text-[var(--psa-ink)] mb-2">{t('po.receipts')}</p>
              {detail.receipts.length === 0 ? (
                <p className="text-xs text-[var(--psa-sub)] p-3">{t('po.noReceipts')}</p>
              ) : (
                <div className="space-y-2">
                  {detail.receipts.map((r) => (
                    <div key={r.id} className="border border-[var(--psa-border)] rounded-xl p-3">
                      <div className="flex items-center justify-between mb-1">
                        <span className="font-semibold text-[var(--psa-ink)] text-sm">{r.receiptNumber}</span>
                        <Badge tone={r.status === 'confirmed' ? 'green' : 'slate'}>
                          {r.status === 'confirmed' ? `${t('po.confirmedAt')} ${r.confirmedAt ? fmtDate(r.confirmedAt) : ''}` : t('po.draft')}
                        </Badge>
                      </div>
                      <p className="text-[11px] text-[var(--psa-sub)] mb-1">
                        +{r.totalReceivedQty} · {t('po.damagedCol')} {r.totalDamagedQty} · ₹{(r.totalCost || 0).toLocaleString('en-IN')}
                        {r.invoiceNo ? ` · ${t('po.invoiceNo')}: ${r.invoiceNo}` : ''}
                        {r.receivedBy ? ` · ${t('po.receivedBy')}: ${r.receivedBy}` : ''}
                      </p>
                      <p className="text-[11px] text-[var(--psa-sub)]">
                        {r.items.map((li) => `${li.productName}: +${li.receivedQty}${li.damagedQty ? ` (${t('po.damagedCol')} ${li.damagedQty})` : ''} @ ₹${li.unitCost}`).join(' · ')}
                      </p>
                      {r.status === 'draft' && (
                        <div className="flex gap-2 mt-2">
                          <Btn size="sm" onClick={() => confirmDraftReceipt(r.id)} disabled={busy}>
                            <PackageCheck size={13} /> {t('po.confirmReceive')}
                          </Btn>
                          <Btn size="sm" variant="danger" onClick={() => deleteDraftReceipt(r.id)} disabled={busy}>
                            <Trash2 size={13} /> {t('po.deleteDraft')}
                          </Btn>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </Modal>

      {/* ============ Receive modal ============ */}
      <Modal
        open={!!receiveFor}
        onClose={() => setReceiveFor(null)}
        title={receiveFor ? `${t('po.receive')} — ${receiveFor.purchase.poNumber}` : ''}
        wide
        footer={
          <>
            <Btn variant="ghost" onClick={() => setReceiveFor(null)} disabled={busy}>
              {t('po.cancelOrder').split(' ')[0]}
            </Btn>
            <Btn variant="soft" onClick={() => saveReceive(false)} disabled={busy || !receiveHasAny}>
              {t('po.saveDraft')}
            </Btn>
            <Btn onClick={() => setReceiveConfirmOpen(true)} disabled={busy || !receiveHasAny}>
              <PackageCheck size={14} /> {t('po.confirmReceive')}
            </Btn>
          </>
        }
      >
        {receiveFor && (
          <div className="space-y-3">
            <p className="text-xs text-[var(--psa-sub)]">
              {t('po.receiveSub')} · {t('po.orderedCol')} {receiveFor.purchase.totalQty} · {t('po.receivedCol')} {receiveFor.purchase.receivedQty}
            </p>
            {receiveExcess && (
              <div className="flex items-center gap-2 rounded-xl border border-[#FF9B35]/40 bg-[var(--psa-soft-amber)] px-3 py-2 text-xs font-semibold text-[#FF9B35]">
                <TriangleAlert size={14} /> {t('po.excessWarn')}
              </div>
            )}
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-[var(--psa-soft-slate)]">
                  <Th>{t('po.items')}</Th>
                  <Th className="w-20 text-center">{t('po.goodUnits')}</Th>
                  <Th className="w-20 text-center">{t('po.damagedUnits')}</Th>
                  <Th className="w-24 text-center">{t('po.unitCost')}</Th>
                </tr>
              </thead>
              <tbody>
                {receiveLines.map((l, idx) => {
                  const recv = Math.floor(Number(l.receivedQty)) || 0;
                  const excess = recv > 0 && (l.alreadyReceived + recv) > l.orderedQty;
                  return (
                    <tr key={l.purchaseItemId} className="border-t border-[var(--psa-border)]">
                      <Td>
                        <span className="font-medium text-[var(--psa-ink)]">{l.name}</span>
                        <span className="block text-[10px] text-[var(--psa-sub)]">
                          {t('po.orderedCol')} {l.orderedQty} · {t('po.receivedCol')} {l.alreadyReceived}
                          {excess && (
                            <span className="text-[#FF9B35] font-semibold"> · {t('po.excessWarn').split(':')[0]} +{l.alreadyReceived + recv - l.orderedQty}</span>
                          )}
                        </span>
                      </Td>
                      <Td className="text-center">
                        <input
                          type="number" min="0" value={l.receivedQty}
                          onChange={(e) => setReceiveLines((prev) => prev.map((x, i) => (i === idx ? { ...x, receivedQty: e.target.value } : x)))}
                          className="h-8 w-16 rounded-lg border border-[var(--psa-field-border)] bg-[var(--psa-card)] text-center text-sm text-[var(--psa-ink)]"
                          placeholder="0"
                        />
                      </Td>
                      <Td className="text-center">
                        <input
                          type="number" min="0" value={l.damagedQty}
                          onChange={(e) => setReceiveLines((prev) => prev.map((x, i) => (i === idx ? { ...x, damagedQty: e.target.value } : x)))}
                          className="h-8 w-16 rounded-lg border border-[var(--psa-field-border)] bg-[var(--psa-card)] text-center text-sm text-[var(--psa-ink)]"
                          placeholder="0"
                        />
                      </Td>
                      <Td className="text-center">
                        <input
                          type="number" min="0" value={l.unitCost}
                          onChange={(e) => setReceiveLines((prev) => prev.map((x, i) => (i === idx ? { ...x, unitCost: e.target.value } : x)))}
                          className="h-8 w-20 rounded-lg border border-[var(--psa-field-border)] bg-[var(--psa-card)] text-center text-sm text-[var(--psa-ink)]"
                        />
                      </Td>
                    </tr>
                  );
                })}
                <tr className="border-t border-[var(--psa-border)] bg-[var(--psa-soft-slate)]">
                  <Td className="font-semibold">{t('po.total')}</Td>
                  <Td className="text-center font-bold tabular-nums">{receiveTotalQty}</Td>
                  <Td />
                  <Td className="text-center text-[10px] text-[var(--psa-sub)]">₹{receiveTotalCost.toLocaleString('en-IN')}</Td>
                </tr>
              </tbody>
            </table>
            <div className="grid sm:grid-cols-2 gap-3">
              <Field label={t('po.invoiceNo')}>
                <TextInput value={rInvoiceNo} onChange={(e) => setRInvoiceNo(e.target.value)} />
              </Field>
              <Field label={t('po.note')}>
                <TextInput value={rNote} onChange={(e) => setRNote(e.target.value)} />
              </Field>
            </div>
            {/* Master PRD Phase 3 — auto label jobs on confirm */}
            <button
              onClick={() => setRAutoJobs((v) => !v)}
              aria-pressed={rAutoJobs}
              className={`w-full flex items-center justify-between rounded-xl border px-3 py-2.5 text-left transition-colors ${rAutoJobs ? 'border-[#10B981]/40 bg-[var(--psa-soft-green)]' : 'border-[var(--psa-border)] bg-[var(--psa-card)]'}`}
            >
              <span className="flex min-w-0 items-center gap-2">
                <Layers size={15} className={rAutoJobs ? 'text-[#10B981]' : 'text-[var(--psa-faint)]'} />
                <span className="text-xs leading-snug text-[var(--psa-sub)]">{t('po.autoLabel')}</span>
              </span>
              <span className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-md border ${rAutoJobs ? 'border-[#10B981]/50 bg-[#10B981]/20 text-[#10B981]' : 'border-[var(--psa-border)]'}`}>
                {rAutoJobs ? '✓' : ''}
              </span>
            </button>
          </div>
        )}
      </Modal>

      {/* Receive confirm dialog (stock applies only after this) */}
      <Modal
        open={receiveConfirmOpen}
        onClose={() => setReceiveConfirmOpen(false)}
        title={t('po.confirmReceive')}
      >
        <p className="text-sm text-[var(--psa-sub)]">
          {lang === 'bn'
            ? 'নিশ্চিত করলে গ্রহণকৃত পরিমাণ স্টকে যোগ হবে (STOCK_IN)। ড্যামেজড ইউনিট শুধু রেকর্ড হবে। একবার নিশ্চিত হলে এটি স্থায়ী।'
            : lang === 'hi'
              ? 'पुष्टि करने पर प्राप्त मात्रा स्टॉक में जुड़ेगी (STOCK_IN)। क्षतिग्रस्त यूनिट केवल रिकॉर्ड होंगे। एक बार पुष्टि स्थायी है।'
              : 'Confirming adds the received quantities to stock (STOCK_IN). Damaged units are recorded only. Once confirmed, this is permanent.'}
        </p>
        <div className="flex justify-end gap-2 mt-4">
          <Btn variant="ghost" onClick={() => setReceiveConfirmOpen(false)} disabled={busy}>
            {t('po.cancelOrder').split(' ')[0]}
          </Btn>
          <Btn onClick={() => saveReceive(true)} disabled={busy}>
            <PackageCheck size={14} /> {t('po.confirmReceive')}
          </Btn>
        </div>
      </Modal>

      {/* Cancel order dialog */}
      <Modal
        open={!!cancelTarget}
        onClose={() => setCancelTarget(null)}
        title={t('po.cancelOrder')}
      >
        <p className="text-sm text-[var(--psa-sub)] mb-3">
          {cancelTarget?.poNumber} — {lang === 'bn'
            ? 'বাতিল করলে বাকি মাল আর গ্রহণ করা যাবে না। ইতিহাস অক্ষুণ্ণ থাকবে।'
            : lang === 'hi'
              ? 'रद्द करने पर शेष माल प्राप्त नहीं होगा। इतिहास सुरक्षित रहेगा।'
              : 'Cancelling stops further receiving. History is preserved.'}
        </p>
        <Field label={t('po.cancelReason')}>
          <TextInput value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} />
        </Field>
        <div className="flex justify-end gap-2 mt-4">
          <Btn variant="ghost" onClick={() => setCancelTarget(null)} disabled={busy}>
            {t('po.cancelOrder').split(' ')[0]}
          </Btn>
          <Btn variant="danger" onClick={handleCancelOrder} disabled={busy}>
            <Ban size={14} /> {t('po.cancelOrder')}
          </Btn>
        </div>
      </Modal>
    </div>
  );
}
