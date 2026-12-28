'use client';

/**
 * Returns & Exchange (v2.68.0 — Master PRD Phase 6).
 *
 * Per-item customer returns against the ORIGINAL invoice (R8: confirmed
 * bills only) + exchange invoices with price difference/refund. All real
 * service-backed writes: one atomic tx mints the credit-note SELL rows, the
 * condition-routed restock (good → good stock, damaged/defective → the
 * tracked damaged state), the registry lifecycle updates and the
 * append-only returnExchanges record.
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowLeft, Undo2, Search, Repeat, ReceiptText } from 'lucide-react';
import { toast } from 'sonner';
import { useAppStore } from '@/store/appStore';
import { t } from '@/lib/i18n';
import {
  getBillsOffline, getProductsOffline, createReturnOffline,
  listReturnExchangesOffline,
} from '@/lib/offline-service';
import type { Bill, Product, ReturnCondition, ReturnRefundMethod, ReturnsSummaryData } from '@/lib/types';
import { registerBackModal } from '@/lib/modal-back';

type Mode = 'return' | 'exchange';

type LineState = {
  productId: string;
  name: string;
  unitPrice: number;
  soldQty: number;
  alreadyReturned: number;
  serials: string[];
  qty: number;
  condition: ReturnCondition;
  reason: string;
  /** picked IMEI (display) */
  serial: string;
  /** registry row id resolved from the IMEI (submitted to the service) */
  serialItemId: string;
};

const CONDITIONS: ReturnCondition[] = ['good', 'damaged', 'defective'];

export default function ReturnsScreen() {
  const user = useAppStore(s => s.user);
  const language = useAppStore(s => s.language);
  const goBack = useAppStore(s => s.goBack);
  const navigateTo = useAppStore(s => s.navigateTo);

  const [bills, setBills] = useState<Bill[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [recent, setRecent] = useState<ReturnsSummaryData | null>(null);
  const [loading, setLoading] = useState(true);

  const [query, setQuery] = useState('');
  const [selectedBill, setSelectedBill] = useState<Bill | null>(null);
  const [lines, setLines] = useState<LineState[]>([]);
  const [mode, setMode] = useState<Mode>('return');
  const [refundMethod, setRefundMethod] = useState<ReturnRefundMethod>('cash');
  const [note, setNote] = useState('');
  // exchange replacement
  const [exProductId, setExProductId] = useState('');
  const [exQty, setExQty] = useState('1');
  const [exPrice, setExPrice] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  /** bill's sold units: IMEI → registry row id (resolved once per bill) */
  const [billSerialMap, setBillSerialMap] = useState<Record<string, string>>({});

  const L = useMemo(() => ({
    title: t('retTitle', language),
    sub: t('retSub', language),
    findBill: t('retFindBill', language),
    searchHint: t('retSearchHint', language),
    noBill: t('retNoBill', language),
    selectBill: t('retSelectBill', language),
    change: t('retChange', language),
    customer: t('retCustomer', language),
    items: t('retItems', language),
    returnQty: t('retReturnQty', language),
    left: t('retLeft', language),
    condition: t('retCondition', language),
    condGood: t('retCondGood', language),
    condDamaged: t('retCondDamaged', language),
    condDefective: t('retCondDefective', language),
    reason: t('retReason', language),
    pickUnit: t('retPickUnit', language),
    modeReturn: t('retModeReturn', language),
    modeExchange: t('retModeExchange', language),
    refundMethod: t('retRefundMethod', language),
    mCash: t('retMCash', language),
    mUpi: t('retMUpi', language),
    mCard: t('retMCard', language),
    mDue: t('retMDue', language),
    replacement: t('retReplacement', language),
    pickProduct: t('retPickProduct', language),
    price: t('retPrice', language),
    credit: t('retCredit', language),
    newTotal: t('retNewTotal', language),
    customerPays: t('retCustomerPays', language),
    shopRefunds: t('retShopRefunds', language),
    note: t('retNote', language),
    confirm: t('retConfirm', language),
    confirmTitle: t('retConfirmTitle', language),
    confirmReturn: t('retConfirmReturn', language),
    confirmExchange: t('retConfirmExchange', language),
    cancel: t('cancel', language),
    recent: t('retRecent', language),
    noRecent: t('retNoRecent', language),
    okReturn: t('retOkReturn', language),
    okExchange: t('retOkExchange', language),
    nothing: t('retNothing', language),
    loading: t('loading', language),
    error: t('error', language),
    exchangeNeedsProduct: t('retExchangeNeedsProduct', language),
  }), [language]);

  const loadData = useCallback(async () => {
    if (!user?.id) return;
    try {
      const [bl, prods, recentData] = await Promise.all([
        getBillsOffline(user.id, { status: 'active' }),
        getProductsOffline(user.id),
        import('@/lib/offline-service').then(m => m.getReturnsSummaryOffline(user.id)),
      ]);
      setBills(bl);
      setProducts(prods.filter(p => p.status !== 'archived'));
      setRecent(recentData);
    } catch {
      toast.error(L.error);
    } finally {
      setLoading(false);
    }
  }, [user?.id, language]);

  useEffect(() => { loadData(); }, [loadData]);
  // Hardware/browser back closes the confirm sheet first (same pattern as the
  // damaged-stock screen).
  useEffect(() => {
    if (!confirmOpen) return;
    return registerBackModal(() => setConfirmOpen(false));
  }, [confirmOpen]);

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    const pool = bills.filter(b => b.billStatus === 'confirmed');
    if (!q) return pool.slice(0, 8);
    return pool.filter(b =>
      String(b.billNumber || '').toLowerCase().includes(q) ||
      String(b.invoiceNumber || '').toLowerCase().includes(q) ||
      String(b.customerMobile || '').includes(q) ||
      String(b.customerName || '').toLowerCase().includes(q)
    ).slice(0, 8);
  }, [bills, query]);

  const selectBill = (b: Bill) => {
    setSelectedBill(b);
    setMode('return');
    setRefundMethod('cash');
    setNote('');
    setExProductId('');
    setExQty('1');
    setExPrice('');
    setBillSerialMap({});
    const ls: LineState[] = (b.items || []).map(it => ({
      productId: it.productId,
      name: it.name,
      unitPrice: Number(it.unitPrice) || 0,
      soldQty: Math.max(0, Math.floor(Number(it.quantity) || 0)),
      alreadyReturned: 0,
      serials: Array.isArray(it.serialNumbers) ? it.serialNumbers : [],
      qty: 0,
      condition: 'good',
      reason: '',
      serial: '',
      serialItemId: '',
    }));
    setLines(ls);
    // surface already-returned quantities + resolve the sold units' registry
    // ids so the exact IMEI (not a free string) is submitted for returns
    void (async () => {
      if (!user?.id) return;
      try {
        const m = await import('@/lib/offline-service');
        const [records, registry] = await Promise.all([
          m.listReturnExchangesOffline(user.id, { billId: b.id }),
          m.listSerialItemsOffline(user.id, { status: 'sold' }),
        ]);
        const imap: Record<string, string> = {};
        for (const r of registry) {
          if (r.billId === b.id) imap[r.imei1.toLowerCase()] = r.id;
        }
        setBillSerialMap(imap);
        setLines(prev => prev.map(line => {
          const ret = records.reduce((s, r) => s + (r.lines || [])
            .filter(l => l.productId === line.productId)
            .reduce((x, l) => x + (Number(l.quantity) || 0), 0), 0);
          return { ...line, alreadyReturned: ret };
        }));
      } catch { /* non-fatal */ }
    })();
  };

  const patchLine = (idx: number, patch: Partial<LineState>) => {
    setLines(prev => prev.map((l, i) => (i === idx ? { ...l, ...patch } : l)));
  };

  const credit = useMemo(() => round2(lines.reduce((s, l) => s + l.unitPrice * Math.max(0, Math.floor(l.qty || 0)), 0)), [lines]);
  const exProduct = products.find(p => p.id === exProductId) || null;
  const exUnit = exPrice === '' ? Number(exProduct?.sellingPrice) || 0 : Number(exPrice) || 0;
  const exQtyNum = Math.max(0, Math.floor(Number(exQty) || 0));
  const exTotal = round2(exUnit * exQtyNum);
  const diff = round2(exTotal - credit);
  const hasReturnLines = lines.some(l => Math.floor(l.qty || 0) > 0);

  const canSubmit = !!selectedBill && hasReturnLines && !busy && (
    mode === 'return' || (exQtyNum > 0 && exProduct && (Number(exProduct.quantity) || 0) >= exQtyNum)
  );

  const askConfirm = () => {
    if (!canSubmit) return;
    setConfirmOpen(true);
  };

  const runSubmit = async () => {
    if (!user?.id || !selectedBill || busy) return;
    setBusy(true);
    setConfirmOpen(false);
    try {
      const m = await import('@/lib/offline-service');
      const payloadLines = lines
        .filter(l => Math.floor(l.qty || 0) > 0)
        .map(l => ({
          productId: l.productId,
          quantity: Math.floor(l.qty),
          condition: l.condition,
          ...(l.serial && l.serialItemId ? { serialItemId: l.serialItemId } : {}),
          ...(l.reason.trim() ? { reason: l.reason.trim() } : {}),
        }));
      await m.createReturnOffline({
        userId: user.id,
        kind: mode,
        billId: selectedBill.id,
        lines: payloadLines,
        refundMethod: mode === 'exchange' ? 'exchange' : refundMethod,
        ...(note.trim() ? { note: note.trim() } : {}),
        createdBy: 'owner',
        ...(mode === 'exchange'
          ? {
              exchangeItems: [{
                productId: exProductId,
                quantity: exQtyNum,
                ...(exPrice === '' ? {} : { unitPrice: exUnit }),
              }],
              exchangePaymentMethod: 'cash' as const,
            }
          : {}),
      });
      toast.success(mode === 'exchange' ? L.okExchange : L.okReturn);
      setSelectedBill(null);
      setLines([]);
      await loadData();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : L.error);
    } finally {
      setBusy(false);
    }
  };

  const condLabel = (c: ReturnCondition) => (c === 'good' ? L.condGood : c === 'damaged' ? L.condDamaged : L.condDefective);

  return (
    <div className="animated-bg min-h-screen pb-24">
      <div className="max-w-md mx-auto px-4 pt-4">
        {/* Header */}
        <div className="flex items-center gap-3 mb-4">
          <button onClick={goBack} className="p-2 rounded-full glass-card" aria-label="Back">
            <ArrowLeft size={20} className="text-emerald-400" />
          </button>
          <div className="min-w-0">
            <h1 className="text-lg font-bold text-white truncate">{L.title}</h1>
            <p className="text-[11px] text-white/40 truncate">{L.sub}</p>
          </div>
        </div>

        {!selectedBill ? (
          <>
            {/* Find the invoice */}
            <div className="glass-card p-3 mb-3">
              <p className="text-xs font-semibold text-white/70 mb-2">{L.findBill}</p>
              <div className="relative">
                <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-white/30" />
                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={L.searchHint}
                  className="w-full h-10 pl-9 pr-3 rounded-xl bg-white/5 border border-white/10 text-sm text-white placeholder-white/25 outline-none focus:border-emerald-500/40"
                />
              </div>
            </div>
            <div className="space-y-2">
              {loading ? (
                <p className="text-xs text-white/30 text-center py-6">{L.loading}…</p>
              ) : matches.length === 0 ? (
                <p className="text-xs text-white/30 text-center py-6">{L.noBill}</p>
              ) : matches.map(b => (
                <button key={b.id} onClick={() => selectBill(b)} className="w-full glass-card p-3 text-left active:scale-[0.99] transition-transform">
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-white truncate flex items-center gap-1.5">
                        <ReceiptText size={13} className="text-emerald-400 shrink-0" />
                        {b.billNumber}
                      </p>
                      <p className="text-[11px] text-white/40 truncate">{L.customer}: {b.customerName || 'Walk-in'}{b.customerMobile ? ` · ${b.customerMobile}` : ''}</p>
                    </div>
                    <span className="text-sm font-bold text-emerald-400 shrink-0">₹{Number(b.total || 0).toLocaleString('en-IN')}</span>
                  </div>
                  <p className="text-[10px] text-white/25 mt-1">{L.selectBill} · {b.date}</p>
                </button>
              ))}
            </div>

            {/* Recent returns */}
            <div className="glass-card p-3 mt-4">
              <p className="text-xs font-semibold text-white/70 mb-2">{L.recent}</p>
              {!recent || recent.recent.length === 0 ? (
                <p className="text-[11px] text-white/30 py-3 text-center">{L.noRecent}</p>
              ) : (
                <div className="divide-y divide-white/5">
                  {recent.recent.slice(0, 5).map(r => (
                    <div key={r.id} className="flex items-center justify-between gap-2 py-2">
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-white truncate">
                          <span className={`text-[9px] px-1.5 py-0.5 rounded-full mr-1.5 font-bold ${r.kind === 'exchange' ? 'bg-sky-500/20 text-sky-400' : 'bg-amber-500/20 text-amber-400'}`}>
                            {r.kind === 'exchange' ? 'EXC' : 'RET'}
                          </span>
                          {r.number}
                        </p>
                        <p className="text-[10px] text-white/30 truncate">{r.billNumber} · {String(r.createdAt || '').slice(0, 10)}</p>
                      </div>
                      <span className="text-xs font-bold text-white/70 shrink-0">₹{Number(r.refundTotal || 0).toLocaleString('en-IN')}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </>
        ) : (
          <>
            {/* Selected bill header */}
            <div className="glass-card p-3 mb-3">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-sm font-bold text-white truncate">{selectedBill.billNumber}</p>
                  <p className="text-[11px] text-white/40 truncate">{L.customer}: {selectedBill.customerName || 'Walk-in'}</p>
                </div>
                <button onClick={() => { setSelectedBill(null); setLines([]); }} className="text-[11px] px-2.5 py-1.5 rounded-lg bg-white/10 text-white/70 font-semibold shrink-0">
                  {L.change}
                </button>
              </div>
            </div>

            {/* Mode toggle */}
            <div className="grid grid-cols-2 gap-2 mb-3">
              <button onClick={() => setMode('return')}
                className={`h-10 rounded-xl text-sm font-bold flex items-center justify-center gap-1.5 transition-colors ${mode === 'return' ? 'bg-amber-500 text-black' : 'glass-card text-white/60'}`}>
                <Undo2 size={14} /> {L.modeReturn}
              </button>
              <button onClick={() => setMode('exchange')}
                className={`h-10 rounded-xl text-sm font-bold flex items-center justify-center gap-1.5 transition-colors ${mode === 'exchange' ? 'bg-sky-500 text-black' : 'glass-card text-white/60'}`}>
                <Repeat size={14} /> {L.modeExchange}
              </button>
            </div>

            {/* Return lines */}
            <div className="space-y-2 mb-3">
              {lines.map((l, idx) => {
                const left = l.soldQty - l.alreadyReturned;
                return (
                  <div key={`${l.productId}-${idx}`} className="glass-card p-3">
                    <div className="flex items-start justify-between gap-2 mb-2">
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-white truncate">{l.name}</p>
                        <p className="text-[10px] text-white/35">
                          ₹{l.unitPrice.toLocaleString('en-IN')} · {L.left}: {left}/{l.soldQty}
                          {l.alreadyReturned > 0 ? ` (${l.alreadyReturned} ↑)` : ''}
                        </p>
                      </div>
                      <input
                        type="number" min={0} max={left} value={l.qty || ''}
                        onChange={(e) => patchLine(idx, { qty: Math.min(Math.max(0, Math.floor(Number(e.target.value) || 0)), left) })}
                        placeholder="0"
                        className="w-16 h-9 text-center rounded-lg bg-white/5 border border-white/10 text-sm text-white outline-none focus:border-emerald-500/40"
                        aria-label={L.returnQty}
                      />
                    </div>
                    {(l.qty || 0) > 0 && (
                      <>
                        {/* condition chips */}
                        <div className="flex flex-wrap gap-1.5 mb-2">
                          {CONDITIONS.map(c => (
                            <button key={c} onClick={() => patchLine(idx, { condition: c })}
                              className={`text-[10px] px-2 py-1 rounded-full font-semibold border transition-colors ${
                                l.condition === c
                                  ? c === 'good' ? 'bg-emerald-500/25 text-emerald-300 border-emerald-500/40'
                                    : c === 'damaged' ? 'bg-orange-500/25 text-orange-300 border-orange-500/40'
                                      : 'bg-red-500/25 text-red-300 border-red-500/40'
                                  : 'bg-white/5 text-white/40 border-white/10'
                              }`}>
                              {condLabel(c)}
                            </button>
                          ))}
                        </div>
                        {/* serialized unit pick */}
                        {l.serials.length > 0 && (l.qty || 0) > 0 && (
                          <select
                            value={l.serial}
                            onChange={(e) => patchLine(idx, { serial: e.target.value, serialItemId: billSerialMap[e.target.value.toLowerCase()] || '' })}
                            className="w-full h-9 px-2 rounded-lg bg-white/5 border border-white/10 text-xs text-white outline-none focus:border-emerald-500/40 mb-2"
                            aria-label={L.pickUnit}
                          >
                            <option value="">{L.pickUnit}…</option>
                            {l.serials.slice(0, Math.max(0, left)).map(s => (
                              <option key={s} value={s}>IMEI {s}</option>
                            ))}
                          </select>
                        )}
                        <input
                          value={l.reason}
                          onChange={(e) => patchLine(idx, { reason: e.target.value })}
                          placeholder={L.reason}
                          maxLength={100}
                          className="w-full h-9 px-3 rounded-lg bg-white/5 border border-white/10 text-xs text-white placeholder-white/25 outline-none focus:border-emerald-500/40"
                        />
                      </>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Exchange replacement picker */}
            {mode === 'exchange' && (
              <div className="glass-card p-3 mb-3">
                <p className="text-xs font-semibold text-white/70 mb-2 flex items-center gap-1.5">
                  <Repeat size={13} className="text-sky-400" /> {L.replacement}
                </p>
                <select
                  value={exProductId}
                  onChange={(e) => { setExProductId(e.target.value); setExPrice(''); }}
                  className="w-full h-10 px-2 rounded-xl bg-white/5 border border-white/10 text-sm text-white outline-none focus:border-sky-500/40 mb-2"
                  aria-label={L.pickProduct}
                >
                  <option value="">{L.pickProduct}…</option>
                  {products.filter(p => (Number(p.quantity) || 0) > 0).map(p => (
                    <option key={p.id} value={p.id}>{p.name} ({Number(p.quantity) || 0})</option>
                  ))}
                </select>
                {exProduct && (
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="number" min={1} value={exQty}
                      onChange={(e) => setExQty(e.target.value)}
                      placeholder="1"
                      className="h-9 px-3 rounded-lg bg-white/5 border border-white/10 text-sm text-white outline-none focus:border-sky-500/40"
                      aria-label="qty"
                    />
                    <input
                      type="number" min={0} value={exPrice}
                      onChange={(e) => setExPrice(e.target.value)}
                      placeholder={String(Number(exProduct.sellingPrice) || 0)}
                      className="h-9 px-3 rounded-lg bg-white/5 border border-white/10 text-sm text-white placeholder-white/25 outline-none focus:border-sky-500/40"
                      aria-label={L.price}
                    />
                  </div>
                )}
              </div>
            )}

            {/* Refund method (plain returns) */}
            {mode === 'return' && (
              <div className="glass-card p-3 mb-3">
                <p className="text-xs font-semibold text-white/70 mb-2">{L.refundMethod}</p>
                <div className="grid grid-cols-4 gap-1.5">
                  {(['cash', 'upi', 'card', 'due'] as ReturnRefundMethod[]).map(m => (
                    <button key={m} onClick={() => setRefundMethod(m)}
                      className={`h-9 rounded-lg text-[11px] font-bold transition-colors ${refundMethod === m ? 'bg-emerald-500 text-black' : 'bg-white/5 text-white/50 border border-white/10'}`}>
                      {m === 'cash' ? L.mCash : m === 'upi' ? L.mUpi : m === 'card' ? L.mCard : L.mDue}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Note */}
            <div className="glass-card p-3 mb-3">
              <input
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder={L.note}
                maxLength={200}
                className="w-full h-9 px-3 rounded-lg bg-white/5 border border-white/10 text-xs text-white placeholder-white/25 outline-none focus:border-emerald-500/40"
              />
            </div>

            {/* Money summary */}
            <div className="glass-card p-3 mb-3 space-y-1.5">
              <div className="flex justify-between text-xs">
                <span className="text-white/40">{L.credit}</span>
                <span className="text-amber-300 font-bold">₹{credit.toLocaleString('en-IN')}</span>
              </div>
              {mode === 'exchange' && (
                <>
                  <div className="flex justify-between text-xs">
                    <span className="text-white/40">{L.newTotal}</span>
                    <span className="text-sky-300 font-bold">₹{exTotal.toLocaleString('en-IN')}</span>
                  </div>
                  <div className="flex justify-between text-sm border-t border-white/10 pt-1.5">
                    <span className="text-white/60 font-semibold">{diff >= 0 ? L.customerPays : L.shopRefunds}</span>
                    <span className={`font-bold ${diff >= 0 ? 'text-emerald-400' : 'text-orange-300'}`}>
                      ₹{Math.abs(diff).toLocaleString('en-IN')}
                    </span>
                  </div>
                </>
              )}
            </div>

            {/* Confirm */}
            <button
              onClick={askConfirm}
              disabled={!canSubmit}
              className={`w-full h-12 rounded-2xl font-bold text-sm transition-all ${
                canSubmit
                  ? mode === 'exchange' ? 'bg-sky-500 text-black active:scale-[0.98]' : 'bg-amber-500 text-black active:scale-[0.98]'
                  : 'bg-white/5 text-white/25'
              }`}
            >
              {L.confirm}
            </button>
          </>
        )}
      </div>

      {/* Two-step confirm */}
      {confirmOpen && (
        <div className="fixed inset-0 z-[70] flex items-end justify-center bg-black/70" onClick={() => setConfirmOpen(false)}>
          <div className="w-full max-w-md bg-[#12151F] rounded-t-3xl p-5 pb-8" onClick={(e) => e.stopPropagation()}>
            <p className="text-sm font-bold text-white mb-2">{L.confirmTitle}</p>
            <p className="text-xs text-white/50 mb-4">
              {mode === 'exchange' ? L.confirmExchange : L.confirmReturn} — ₹{credit.toLocaleString('en-IN')}
              {mode === 'exchange' ? ` · ${exProduct?.name || ''} ×${exQtyNum}` : ''}
            </p>
            <div className="grid grid-cols-2 gap-2">
              <button onClick={() => setConfirmOpen(false)} className="h-11 rounded-xl bg-white/10 text-white/70 text-sm font-bold">{L.cancel}</button>
              <button
                onClick={runSubmit}
                disabled={busy}
                className={`h-11 rounded-xl text-sm font-bold ${mode === 'exchange' ? 'bg-sky-500 text-black' : 'bg-amber-500 text-black'}`}
              >
                {busy ? '…' : L.confirm}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}
