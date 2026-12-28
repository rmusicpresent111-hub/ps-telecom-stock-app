'use client';

/**
 * Damaged Stock (v2.66.0 — Master PRD Phase 4, owner decision R4).
 *
 * The tracked damaged-state manager: units physically in the shop but NOT
 * sellable. Three real actions, all service-backed (atomic IDB tx +
 * immutable ledger rows + audit trail):
 *  - Mark Damaged   good stock → damaged (mints STOCK_OUT + movement row)
 *  - Restore        damaged → good stock (mints STOCK_IN + movement row)
 *  - Write Off      damaged → disposed (movement row only)
 * Plus the append-only movement history. Good stock and damaged stock are
 * never mixed — every number on this screen comes from getDamagedStockOffline.
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { ArrowLeft, PackageX, Undo2, Trash2, PackagePlus, ChevronDown } from 'lucide-react';
import { toast } from 'sonner';
import { useAppStore } from '@/store/appStore';
import { t } from '@/lib/i18n';
import { getProductsOffline, getDamagedStockOffline, markDamagedOffline, restoreDamagedOffline, writeOffDamagedOffline, listDamagedMovementsOffline, type DamagedStockData } from '@/lib/offline-service';
import { DamagedMovement, Product } from '@/lib/types';
import { registerBackModal } from '@/lib/modal-back';

type ActionKind = 'mark' | 'restore' | 'writeoff';

export default function DamagedStockScreen() {
  const user = useAppStore(s => s.user);
  const language = useAppStore(s => s.language);
  const goBack = useAppStore(s => s.goBack);
  const damagedPrefillProductId = useAppStore(s => s.damagedPrefillProductId);
  const setDamagedPrefillProductId = useAppStore(s => s.setDamagedPrefillProductId);

  const [data, setData] = useState<DamagedStockData | null>(null);
  const [products, setProducts] = useState<Product[]>([]);
  const [movements, setMovements] = useState<DamagedMovement[]>([]);
  const [loading, setLoading] = useState(true);

  // action sheet state
  const [sheetKind, setSheetKind] = useState<ActionKind | null>(null);
  const [sheetProduct, setSheetProduct] = useState<Product | null>(null);
  const [sheetQty, setSheetQty] = useState('');
  const [sheetReason, setSheetReason] = useState('');
  const [sheetNote, setSheetNote] = useState('');
  const [markProductId, setMarkProductId] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);

  const L = useMemo(() => ({
    title: t('damagedStock', language),
    totalUnits: t('dmgTotalUnits', language),
    products: t('dmgProducts', language),
    value: t('dmgValue', language),
    mark: t('dmgMark', language),
    restore: t('dmgRestore', language),
    writeOff: t('dmgWriteOff', language),
    qtyToMove: t('dmgQtyToMove', language),
    reason: t('dmgReason', language),
    note: t('dmgNote', language),
    confirmMark: t('dmgConfirmMark', language),
    confirmRestore: t('dmgConfirmRestore', language),
    confirmWriteOff: t('dmgConfirmWriteOff', language),
    empty: t('dmgEmpty', language),
    emptyHint: t('dmgEmptyHint', language),
    movementsTitle: t('dmgMovements', language),
    kindToDamaged: t('dmgKindToDamaged', language),
    kindRestore: t('dmgKindRestore', language),
    kindWriteOff: t('dmgKindWriteOff', language),
    kindReceiving: t('dmgKindReceiving', language),
    kindReturnDamaged: t('dmgKindReturnDamaged', language),
    markOk: t('dmgMarkOk', language),
    restoreOk: t('dmgRestoreOk', language),
    writeOffOk: t('dmgWriteOffOk', language),
    selectProduct: t('dmgSelectProduct', language),
    goodStock: t('dmgGoodStock', language),
    damaged: t('dmgDamagedLabel', language),
    qty: t('quantity', language),
    cancel: t('cancel', language),
    confirm: t('confirm', language),
    loading: t('loading', language),
    error: t('error', language),
    category: t('category', language),
    purchasePrice: t('purchasePrice', language),
  }), [language]);

  const loadData = useCallback(async () => {
    if (!user?.id) return;
    try {
      const [dmg, prods, moves] = await Promise.all([
        getDamagedStockOffline(user.id),
        getProductsOffline(user.id),
        listDamagedMovementsOffline(user.id, { limit: 30 }),
      ]);
      setData(dmg);
      setProducts(prods);
      setMovements(moves);
    } catch {
      toast.error(L.error);
    } finally {
      setLoading(false);
    }
  }, [user?.id, L.error]);

  useEffect(() => { loadData(); }, [loadData]);

  // Product-detail handoff: open the mark form preselected (ephemeral prefill).
  useEffect(() => {
    if (damagedPrefillProductId) {
      setSheetKind('mark');
      setMarkProductId(damagedPrefillProductId);
      setDamagedPrefillProductId(null);
    }
  }, [damagedPrefillProductId, setDamagedPrefillProductId]);

  // Hardware/browser back closes the confirm dialog / action sheet first.
  useEffect(() => {
    if (!confirmOpen && !sheetKind) return;
    return registerBackModal(() => {
      setConfirmOpen(false);
      setSheetKind(null);
    });
  }, [confirmOpen, sheetKind]);

  const openSheet = (kind: ActionKind, product: Product | null) => {
    setSheetKind(kind);
    setSheetProduct(product);
    setSheetQty('');
    setSheetReason('');
    setSheetNote('');
    if (kind === 'mark') setMarkProductId(product?.id || '');
    setConfirmOpen(false);
  };

  const closeSheet = () => {
    setSheetKind(null);
    setSheetProduct(null);
    setConfirmOpen(false);
  };

  const maxQty = sheetKind === 'mark'
    ? Math.max(0, Number(sheetProduct?.quantity) || 0)
    : Math.max(0, Number(sheetProduct?.damagedQty) || 0);

  const parsedQty = Math.floor(Number(sheetQty) || 0);

  const askConfirm = () => {
    if (!sheetKind) return;
    if (!Number.isInteger(parsedQty) || parsedQty <= 0) {
      toast.error(L.qtyToMove);
      return;
    }
    if (parsedQty > maxQty) {
      toast.error(`Max ${maxQty}`);
      return;
    }
    if (sheetKind === 'mark' && !sheetProduct && !markProductId) {
      toast.error(L.selectProduct);
      return;
    }
    setConfirmOpen(true);
  };

  const runAction = async () => {
    if (!user?.id || !sheetKind || busy) return;
    setBusy(true);
    try {
      const productId = sheetKind === 'mark' ? markProductId : sheetProduct?.id || '';
      if (!productId) throw new Error(L.selectProduct);
      if (sheetKind === 'mark') {
        await markDamagedOffline({ userId: user.id, productId, quantity: parsedQty, reason: sheetReason || undefined, note: sheetNote || undefined });
        toast.success(L.markOk);
      } else if (sheetKind === 'restore') {
        await restoreDamagedOffline({ userId: user.id, productId, quantity: parsedQty, note: sheetNote || undefined });
        toast.success(L.restoreOk);
      } else {
        await writeOffDamagedOffline({ userId: user.id, productId, quantity: parsedQty, reason: sheetReason || undefined, note: sheetNote || undefined });
        toast.success(L.writeOffOk);
      }
      closeSheet();
      await loadData();
    } catch (error) {
      toast.error((error as Error).message || L.error);
    } finally {
      setBusy(false);
    }
  };

  const kindChip = (kind: DamagedMovement['kind']) => {
    switch (kind) {
      case 'to_damaged': return { label: L.kindToDamaged, cls: 'bg-orange-500/20 text-orange-400 border-orange-500/30' };
      case 'restore': return { label: L.kindRestore, cls: 'bg-green-500/20 text-green-400 border-green-500/30' };
      case 'writeoff': return { label: L.kindWriteOff, cls: 'bg-slate-500/20 text-slate-300 border-slate-500/30' };
      case 'receiving_damaged': return { label: L.kindReceiving, cls: 'bg-amber-500/20 text-amber-400 border-amber-500/30' };
      case 'return_damaged': return { label: L.kindReturnDamaged, cls: 'bg-red-500/20 text-red-400 border-red-500/30' };
    }
  };

  const markCandidates = products.filter(p => (Number(p.quantity) || 0) > 0);

  return (
    <div className="animated-bg min-h-screen pb-24">
      <div className="max-w-md mx-auto px-4 pt-4">
        {/* Header */}
        <div className="flex items-center gap-3 mb-5">
          <button onClick={goBack} className="p-2 rounded-full glass-card" aria-label="Back">
            <ArrowLeft size={20} className="text-emerald-400" />
          </button>
          <h1 className="text-lg font-bold">{L.title}</h1>
        </div>

        {/* Summary */}
        <div className="grid grid-cols-3 gap-3 mb-5">
          <div className="glass-card p-3 text-center">
            <p className="text-xl font-bold text-orange-400">{data?.totalDamagedQty ?? 0}</p>
            <p className="text-[10px] text-white/50 mt-1">{L.totalUnits}</p>
          </div>
          <div className="glass-card p-3 text-center">
            <p className="text-xl font-bold">{data?.damagedProducts.length ?? 0}</p>
            <p className="text-[10px] text-white/50 mt-1">{L.products}</p>
          </div>
          <div className="glass-card p-3 text-center">
            <p className="text-xl font-bold text-white/90">₹{(data?.damagedValue ?? 0).toLocaleString('en-IN')}</p>
            <p className="text-[10px] text-white/50 mt-1">{L.value}</p>
          </div>
        </div>

        {/* Mark damaged entry */}
        <button
          onClick={() => openSheet('mark', null)}
          className="neon-btn w-full py-3 mb-5 text-xs font-semibold flex items-center justify-center gap-2"
        >
          <PackagePlus size={16} /> {L.mark}
        </button>

        {/* Damaged products */}
        <div className="space-y-3 mb-6">
          {loading ? (
            <div className="text-center py-8 text-white/40 text-xs">{L.loading}</div>
          ) : (data?.damagedProducts.length ?? 0) === 0 ? (
            <div className="glass-card p-8 text-center">
              <PackageX size={32} className="mx-auto text-white/20 mb-3" />
              <p className="text-sm text-white/60">{L.empty}</p>
              <p className="text-xs text-white/35 mt-1">{L.emptyHint}</p>
            </div>
          ) : (
            data!.damagedProducts.map((p) => (
              <div key={p.id} className="glass-card p-4">
                <div className="flex items-start justify-between gap-3 mb-3">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold truncate">{p.name}</p>
                    <p className="text-[10px] text-white/40">{p.categoryName || ''}</p>
                  </div>
                  <span className="text-xs font-bold px-2.5 py-1 rounded-full bg-red-500/20 border border-red-500/30 text-red-400 shrink-0">
                    {p.damagedQty} {L.damaged}
                  </span>
                </div>
                <div className="flex items-center justify-between text-[11px] text-white/50 mb-3">
                  <span>{L.goodStock}: <b className="text-white/80">{Number(p.quantity) || 0}</b></span>
                  <span>{L.purchasePrice}: ₹{(Number(p.purchasePrice) || 0).toLocaleString('en-IN')}</span>
                </div>
                <div className="flex gap-2">
                  <button
                    onClick={() => openSheet('restore', p)}
                    className="flex-1 neon-btn py-2 text-[11px] font-semibold flex items-center justify-center gap-1.5"
                  >
                    <Undo2 size={13} /> {L.restore}
                  </button>
                  <button
                    onClick={() => openSheet('writeoff', p)}
                    className="flex-1 py-2 text-[11px] font-semibold rounded-xl border border-red-500/30 bg-red-500/10 text-red-400 hover:bg-red-500/20 transition-colors flex items-center justify-center gap-1.5"
                  >
                    <Trash2 size={13} /> {L.writeOff}
                  </button>
                </div>
              </div>
            ))
          )}
        </div>

        {/* Movement history (append-only damaged-state ledger) */}
        <div>
          <h3 className="text-sm font-semibold mb-3">{L.movementsTitle}</h3>
          <div className="space-y-2 max-h-80 overflow-y-auto">
            {movements.length === 0 ? (
              <div className="text-center py-6 text-white/40 text-xs">{L.empty}</div>
            ) : (
              movements.map((m) => {
                const chip = kindChip(m.kind);
                return (
                  <div key={m.id} className="glass-card p-3">
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className={`text-[10px] px-2 py-0.5 rounded-full font-semibold border ${chip.cls}`}>
                          {chip.label}
                        </span>
                        <span className="text-xs text-white/70 truncate">{m.productName}</span>
                      </div>
                      <span className="text-xs font-bold shrink-0">×{m.quantity}</span>
                    </div>
                    <div className="flex items-center justify-between text-[10px] text-white/35">
                      <span className="truncate">
                        {m.grnNumber ? `${m.grnNumber}${m.poNumber ? ` · ${m.poNumber}` : ''}` : m.note || ''}
                        {m.serials?.length ? ` · IMEI ${m.serials.join(', ')}` : ''}
                      </span>
                      <span className="shrink-0">{String(m.createdAt || '').slice(0, 10)}</span>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>

      {/* Action sheet */}
      <AnimatePresence>
        {sheetKind && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[100] flex items-end justify-center bg-black/60"
            onClick={closeSheet}
          >
            <motion.div
              initial={{ y: 60, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: 60, opacity: 0 }}
              transition={{ type: 'spring', damping: 28, stiffness: 320 }}
              onClick={(e) => e.stopPropagation()}
              className="glass-card-strong p-5 w-full max-w-md rounded-t-3xl"
            >
              <div className="flex items-center justify-center gap-1.5 mb-4" onClick={() => setConfirmOpen(false)} role="button" aria-label="drag handle">
                <div className="w-10 h-1 rounded-full bg-white/20" />
              </div>
              <h3 className="text-base font-bold mb-4">
                {sheetKind === 'mark' ? L.mark : sheetKind === 'restore' ? L.restore : L.writeOff}
              </h3>

              {sheetKind === 'mark' ? (
                <div className="mb-3">
                  <label className="text-[11px] text-white/50 block mb-1.5">{L.selectProduct}</label>
                  <div className="relative">
                    <select
                      value={markProductId}
                      onChange={(e) => {
                        setMarkProductId(e.target.value);
                        setSheetProduct(products.find(p => p.id === e.target.value) || null);
                      }}
                      className="w-full appearance-none bg-white/5 border border-white/10 rounded-xl px-3 py-2.5 text-sm text-white/90 focus:outline-none focus:border-emerald-500/50"
                    >
                      <option value="" className="bg-[#141824]">—</option>
                      {markCandidates.map((p) => (
                        <option key={p.id} value={p.id} className="bg-[#141824]">
                          {p.name} ({Number(p.quantity) || 0})
                        </option>
                      ))}
                    </select>
                    <ChevronDown size={14} className="absolute right-3 top-1/2 -translate-y-1/2 text-white/40 pointer-events-none" />
                  </div>
                </div>
              ) : (
                <div className="glass-card p-3 mb-3">
                  <p className="text-sm font-semibold">{sheetProduct?.name}</p>
                  <p className="text-[10px] text-white/40">
                    {L.damaged}: {Number(sheetProduct?.damagedQty) || 0}
                  </p>
                </div>
              )}

              <label className="text-[11px] text-white/50 block mb-1.5">{L.qtyToMove}</label>
              <input
                type="number"
                min={1}
                max={maxQty || undefined}
                value={sheetQty}
                onChange={(e) => setSheetQty(e.target.value)}
                placeholder={maxQty ? `1–${maxQty}` : '0'}
                className="w-full bg-white/5 border border-white/10 rounded-xl px-3 py-2.5 text-sm mb-3 focus:outline-none focus:border-emerald-500/50"
              />

              {sheetKind !== 'restore' && (
                <>
                  <label className="text-[11px] text-white/50 block mb-1.5">{L.reason}</label>
                  <input
                    type="text"
                    value={sheetReason}
                    onChange={(e) => setSheetReason(e.target.value)}
                    maxLength={60}
                    className="w-full bg-white/5 border border-white/10 rounded-xl px-3 py-2.5 text-sm mb-3 focus:outline-none focus:border-emerald-500/50"
                  />
                </>
              )}

              <label className="text-[11px] text-white/50 block mb-1.5">{L.note}</label>
              <input
                type="text"
                value={sheetNote}
                onChange={(e) => setSheetNote(e.target.value)}
                maxLength={300}
                className="w-full bg-white/5 border border-white/10 rounded-xl px-3 py-2.5 text-sm mb-4 focus:outline-none focus:border-emerald-500/50"
              />

              <div className="flex gap-3">
                <button onClick={closeSheet} className="flex-1 neon-btn py-2.5 text-sm font-semibold">
                  {L.cancel}
                </button>
                <button
                  onClick={askConfirm}
                  disabled={busy}
                  className="flex-1 py-2.5 text-sm font-semibold rounded-xl bg-emerald-600/80 hover:bg-emerald-600 text-white transition-colors disabled:opacity-50"
                >
                  {L.confirm}
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Two-step confirm dialog (same double-tap guard pattern as receiving) */}
      <AnimatePresence>
        {confirmOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[110] flex items-center justify-center bg-black/70 p-6"
          >
            <motion.div
              initial={{ scale: 0.9, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.9, opacity: 0 }}
              className="glass-card-strong p-6 max-w-sm w-full"
            >
              <h3 className="text-base font-bold mb-2">
                {sheetKind === 'mark' ? L.mark : sheetKind === 'restore' ? L.restore : L.writeOff}
              </h3>
              <p className="text-sm text-white/60 mb-1">
                {sheetKind === 'mark' ? (products.find(p => p.id === markProductId)?.name || '') : (sheetProduct?.name || '')}
                {' · '}×{parsedQty}
              </p>
              <p className="text-xs text-white/45 mb-5">
                {sheetKind === 'mark' ? L.confirmMark : sheetKind === 'restore' ? L.confirmRestore : L.confirmWriteOff}
              </p>
              <div className="flex gap-3">
                <button onClick={() => setConfirmOpen(false)} className="flex-1 neon-btn py-2 text-sm font-semibold">
                  {L.cancel}
                </button>
                <button
                  onClick={runAction}
                  disabled={busy}
                  className="flex-1 py-2 text-sm font-semibold rounded-xl bg-emerald-600/80 hover:bg-emerald-600 text-white transition-colors disabled:opacity-50"
                >
                  {busy ? L.loading : L.confirm}
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
