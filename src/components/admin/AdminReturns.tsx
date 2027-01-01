'use client';

/**
 * Admin Returns & Exchange (v2.68.0 — Master PRD Phase 6).
 *
 * Book per-item returns against a confirmed invoice (condition-routed:
 * good → good stock · damaged/defective → the tracked damaged state) and
 * exchanges (credit applied as the replacement bill's discount, difference
 * settled). Every booking is ONE atomic service tx: credit-note SELL rows +
 * restock rows + registry lifecycle + the append-only record. v2.78.0: the
 * owner can delete an ENTRY from the history list — record-only (the
 * money/stock effects stay); see deleteReturnExchangeOffline.
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import { Repeat, Search, Trash2, Undo2 } from 'lucide-react';
import {
  createReturnOffline, deleteReturnExchangeOffline, getProductsOffline, listReturnExchangesOffline,
} from '@/lib/offline-service';
import { DEFAULT_USER_ID } from '@/lib/local-auth';
import { useAdminStore } from '@/store/adminStore';
import { ta } from '@/lib/admin-i18n';
import { useAdminDataTick } from './useAdminData';
import {
  Badge, Btn, EmptyState, Field, Modal, PageHeader, SelectInput, StatCard, TextArea, TextInput, Td, Th, adminToast, fmtDate, fmtDateTime,
} from './admin-ui';
import type { Bill, Product, ReturnCondition, ReturnExchange, ReturnLine, ReturnRefundMethod, ReturnsSummaryData } from '@/lib/types';

type Tab = 'return' | 'exchange';
type Mode = 'idle' | 'return' | 'exchange';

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
  serialItemId: string;
};

const CONDITIONS: ReturnCondition[] = ['good', 'damaged', 'defective'];
const PLAIN_METHODS: ReturnRefundMethod[] = ['cash', 'upi', 'card', 'due'];

const round2 = (n: number): number => Math.round((n + Number.EPSILON) * 100) / 100;

export default function AdminReturns() {
  const lang = useAdminStore((s) => s.language);
  const t = (k: string) => ta(k, lang);
  const tick = useAdminDataTick();

  const [records, setRecords] = useState<ReturnExchange[]>([]);
  const [summary, setSummary] = useState<ReturnsSummaryData | null>(null);
  const [bills, setBills] = useState<Bill[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [kindFilter, setKindFilter] = useState<'all' | 'return' | 'exchange'>('all');
  const [search, setSearch] = useState('');
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);

  // booking modal state
  const [mode, setMode] = useState<Mode>('idle');
  const [tab, setTab] = useState<Tab>('return');
  const [billQuery, setBillQuery] = useState('');
  const [selectedBill, setSelectedBill] = useState<Bill | null>(null);
  const [lines, setLines] = useState<LineState[]>([]);
  const [refundMethod, setRefundMethod] = useState<ReturnRefundMethod>('cash');
  const [exProductId, setExProductId] = useState('');
  const [exQty, setExQty] = useState('1');
  const [exPrice, setExPrice] = useState('');
  const [note, setNote] = useState('');
  const [confirmOpen, setConfirmOpen] = useState(false);

  // detail modal
  const [detail, setDetail] = useState<ReturnExchange | null>(null);

  // v2.78.0 — per-entry delete (record-only; money/stock untouched)
  const [delTarget, setDelTarget] = useState<ReturnExchange | null>(null);
  const [delBusy, setDelBusy] = useState(false);
  const delBusyRef = useRef(false);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const [recs, sum, bl, prods] = await Promise.all([
          listReturnExchangesOffline(DEFAULT_USER_ID, { limit: 200 }),
          import('@/lib/offline-service').then((m) => m.getReturnsSummaryOffline(DEFAULT_USER_ID)),
          import('@/lib/offline-service').then((m) => m.getBillsOffline(DEFAULT_USER_ID, { status: 'active' })),
          getProductsOffline(DEFAULT_USER_ID),
        ]);
        if (!alive) return;
        setRecords(recs);
        setSummary(sum);
        setBills(bl.filter((b) => b.billStatus === 'confirmed'));
        setProducts(prods.filter((p) => p.status !== 'archived'));
      } catch {
        // transient — tick bump retries
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => { alive = false; };
  }, [tick]);

  const filtered = useMemo(() => {
    let out = records;
    if (kindFilter !== 'all') out = out.filter((r) => r.kind === kindFilter);
    const q = search.trim().toLowerCase();
    if (q) {
      out = out.filter((r) =>
        String(r.number || '').toLowerCase().includes(q) ||
        String(r.billNumber || '').toLowerCase().includes(q) ||
        String(r.customerName || '').toLowerCase().includes(q) ||
        String(r.customerMobile || '').includes(q)
      );
    }
    return out;
  }, [records, kindFilter, search]);

  const billMatches = useMemo(() => {
    const q = billQuery.trim().toLowerCase();
    const pool = bills.filter((b) => b.billStatus === 'confirmed');
    if (!q) return pool.slice(0, 6);
    return pool.filter((b) =>
      String(b.billNumber || '').toLowerCase().includes(q) ||
      String(b.customerMobile || '').includes(q) ||
      String(b.customerName || '').toLowerCase().includes(q)
    ).slice(0, 6);
  }, [bills, billQuery]);

  const selectBill = async (b: Bill) => {
    setSelectedBill(b);
    const m = await import('@/lib/offline-service');
    const [recs, registry] = await Promise.all([
      listReturnExchangesOffline(DEFAULT_USER_ID, { billId: b.id }),
      m.listSerialItemsOffline(DEFAULT_USER_ID, { status: 'sold' }),
    ]);
    const imap: Record<string, string> = {};
    for (const r of registry) if (r.billId === b.id) imap[r.imei1.toLowerCase()] = r.id;
    setSelectedSerialMap(imap);
    setLines((b.items || []).map((it) => ({
      productId: it.productId,
      name: it.name,
      unitPrice: Number(it.unitPrice) || 0,
      soldQty: Math.max(0, Math.floor(Number(it.quantity) || 0)),
      alreadyReturned: (recs || []).reduce((s, r) => s + (r.lines || [])
        .filter((l) => l.productId === it.productId)
        .reduce((x, l) => x + (Number(l.quantity) || 0), 0), 0),
      serials: Array.isArray(it.serialNumbers) ? it.serialNumbers : [],
      qty: 0,
      condition: 'good' as ReturnCondition,
      reason: '',
      serialItemId: '',
    })));
  };

  const [selectedSerialMap, setSelectedSerialMap] = useState<Record<string, string>>({});

  const patchLine = (idx: number, patch: Partial<LineState>) => {
    setLines((prev) => prev.map((l, i) => (i === idx ? { ...l, ...patch } : l)));
  };

  const credit = round2(lines.reduce((s, l) => s + l.unitPrice * Math.max(0, Math.floor(l.qty || 0)), 0));
  const exProduct = products.find((p) => p.id === exProductId) || null;
  const exUnit = exPrice === '' ? Number(exProduct?.sellingPrice) || 0 : Number(exPrice) || 0;
  const exQtyNum = Math.max(0, Math.floor(Number(exQty) || 0));
  const exTotal = round2(exUnit * exQtyNum);
  const diff = round2(exTotal - credit);
  const hasReturnLines = lines.some((l) => Math.floor(l.qty || 0) > 0);

  const openBooking = (m: Tab) => {
    setMode(m);
    setTab(m);
    setBillQuery('');
    setSelectedBill(null);
    setLines([]);
    setRefundMethod('cash');
    setExProductId('');
    setExQty('1');
    setExPrice('');
    setNote('');
    setConfirmOpen(false);
  };

  const canSubmit = !!selectedBill && hasReturnLines && (
    tab === 'return' || (exQtyNum > 0 && exProduct && (Number(exProduct.quantity) || 0) >= exQtyNum)
  );

  const askConfirm = () => {
    if (!canSubmit) return adminToast(t('ret.needQty'), 'err');
    if (lines.some((l) => Math.floor(l.qty || 0) > 0 && l.serials.length > 0 && !l.serialItemId)) {
      return adminToast(t('ret.needImei'), 'err');
    }
    // NOTE: the exchange difference settles in the service — customer pays
    // the shortfall (bill total after the credit discount) or the shop
    // refunds a leftover credit; both are legitimate, no UI gate needed.
    setConfirmOpen(true);
  };

  const runSubmit = async () => {
    if (!selectedBill || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setConfirmOpen(false);
    try {
      await createReturnOffline({
        userId: DEFAULT_USER_ID,
        kind: tab,
        billId: selectedBill.id,
        lines: lines
          .filter((l) => Math.floor(l.qty || 0) > 0)
          .map((l) => ({
            productId: l.productId,
            quantity: Math.floor(l.qty),
            condition: l.condition,
            ...(l.serialItemId ? { serialItemId: l.serialItemId } : {}),
            ...(l.reason.trim() ? { reason: l.reason.trim() } : {}),
          })),
        refundMethod: tab === 'exchange' ? 'exchange' : refundMethod,
        ...(note.trim() ? { note: note.trim() } : {}),
        createdBy: 'admin',
        ...(tab === 'exchange'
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
      adminToast(tab === 'exchange' ? t('ret.okExchange') : t('ret.okReturn'));
      setMode('idle');
      setSelectedBill(null);
    } catch (e) {
      adminToast(e instanceof Error ? e.message : 'Error', 'err');
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const runDelete = async () => {
    if (!delTarget || delBusyRef.current) return;
    delBusyRef.current = true;
    setDelBusy(true);
    try {
      await deleteReturnExchangeOffline({
        userId: DEFAULT_USER_ID,
        returnId: delTarget.id,
        actor: 'admin',
      });
      adminToast(t('ret.delDone'));
      setDelTarget(null);
    } catch (e) {
      adminToast(e instanceof Error ? e.message : 'Error', 'err');
    } finally {
      delBusyRef.current = false;
      setDelBusy(false);
    }
  };

  const kindBadge = (r: ReturnExchange) => (
    r.kind === 'exchange'
      ? <Badge tone="orange">{t('ret.kindExchange')}</Badge>
      : <Badge tone="amber">{t('ret.kindReturn')}</Badge>
  );

  return (
    <div className="space-y-5">
      <PageHeader
        title={t('nav.returns')}
        sub={t('ret.sub')}
        action={
          <div className="flex gap-2">
            <Btn onClick={() => openBooking('return')}><Undo2 size={15} /> {t('ret.newReturn')}</Btn>
            <Btn variant="outline" onClick={() => openBooking('exchange')}><Repeat size={15} /> {t('ret.newExchange')}</Btn>
          </div>
        }
      />

      {/* Stats */}
      <div className="grid grid-cols-2 xl:grid-cols-4 gap-3">
        <StatCard icon={<Undo2 size={18} />} label={t('ret.statReturns')} value={summary?.returnCount ?? 0} tone="amber" />
        <StatCard icon={<Repeat size={18} />} label={t('ret.statExchanges')} value={summary?.exchangeCount ?? 0} tone="blue" />
        <StatCard icon={<Undo2 size={18} />} label={t('ret.statCredit')} value={`₹${(summary?.refundTotal ?? 0).toLocaleString('en-IN')}`} tone="orange" />
        <StatCard icon={<Undo2 size={18} />} label={t('ret.statRefundCash')} value={`₹${(summary?.refundCashTotal ?? 0).toLocaleString('en-IN')}`} tone="red" />
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-full max-w-xs">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--psa-faint)]" />
          <TextInput value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t('ret.searchHint')} className="pl-8" />
        </div>
        <div className="flex flex-wrap gap-1.5">
          {(['all', 'return', 'exchange'] as const).map((k) => (
            <button
              key={k}
              onClick={() => setKindFilter(k)}
              className={`h-7 px-2.5 text-[11px] font-semibold rounded-lg transition-colors ${
                kindFilter === k ? 'bg-[#258BFF] text-white' : 'bg-[var(--psa-soft-slate)] text-[var(--psa-sub)]'
              }`}
            >
              {k === 'all' ? t('ret.filterAll') : k === 'return' ? t('ret.kindReturn') : t('ret.kindExchange')}
            </button>
          ))}
        </div>
      </div>

      {loading ? (
        <div className="text-sm text-[var(--psa-sub)] p-6">{t('ret.loading')}…</div>
      ) : filtered.length === 0 ? (
        <EmptyState icon={<Undo2 size={40} />} title={t('ret.empty')} body={t('ret.emptyHint')} />
      ) : (
        <div className="bg-[var(--psa-card)] border border-[var(--psa-border)] rounded-2xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-[var(--psa-border)] bg-[var(--psa-soft-slate)]">
                  <Th>{t('ret.colNumber')}</Th>
                  <Th>{t('ret.colBill')}</Th>
                  <Th>{t('ret.colLines')}</Th>
                  <Th className="text-center">{t('ret.colMethod')}</Th>
                  <Th className="text-right">{t('ret.colCredit')}</Th>
                  <Th className="text-right">{t('ret.colCash')}</Th>
                  <Th className="text-right">{t('ret.colActions')}</Th>
                </tr>
              </thead>
              <tbody>
                {filtered.slice(0, 100).map((r) => (
                  <tr key={r.id} className="border-b border-[var(--psa-border)] last:border-0 hover:bg-[var(--psa-soft-slate)]">
                    <Td>
                      <div className="flex items-center gap-2">
                        {kindBadge(r)}
                        <span className="font-semibold text-[var(--psa-ink)]">{r.number}</span>
                      </div>
                      <p className="text-[11px] text-[var(--psa-faint)]">{fmtDate(r.createdAt)}{r.createdBy ? ` · ${r.createdBy}` : ''}</p>
                    </Td>
                    <Td>
                      <p className="text-[var(--psa-ink)]">{r.billNumber}</p>
                      <p className="text-[11px] text-[var(--psa-faint)]">{r.customerName || 'Walk-in'}</p>
                    </Td>
                    <Td className="text-xs text-[var(--psa-sub)] max-w-[240px] truncate">
                      {(r.lines || []).map((l) => `${l.productName} ×${l.quantity} (${l.condition})`).join(', ')}
                      {r.exchange ? ` → ${r.exchange.newItems.map((n) => `${n.productName} ×${n.quantity}`).join(', ')}` : ''}
                    </Td>
                    <Td className="text-center text-xs">{r.refundMethod}</Td>
                    <Td className="text-right tabular-nums font-semibold">₹{Number(r.refundTotal || 0).toLocaleString('en-IN')}</Td>
                    <Td className="text-right tabular-nums text-[var(--psa-sub)]">₹{Number(r.refundCash || 0).toLocaleString('en-IN')}</Td>
                    <Td>
                      <div className="flex justify-end gap-1.5">
                        <Btn size="sm" variant="outline" onClick={() => setDetail(r)}>{t('ret.detail')}</Btn>
                        <Btn size="sm" variant="danger" onClick={() => setDelTarget(r)} title={t('ret.del')}>
                          <Trash2 size={13} />
                        </Btn>
                      </div>
                    </Td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ============ Booking modal ============ */}
      <Modal
        open={mode !== 'idle'}
        onClose={() => setMode('idle')}
        title={tab === 'exchange' ? t('ret.newExchangeTitle') : t('ret.newReturnTitle')}
        wide
        footer={
          <div className="flex justify-end gap-2">
            <Btn variant="outline" onClick={() => setMode('idle')}>{t('ret.cancel')}</Btn>
            <Btn
              variant={tab === 'exchange' ? 'primary' : 'primary'}
              onClick={askConfirm}
              disabled={busy || !canSubmit}
            >
              {t('ret.confirm')}
            </Btn>
          </div>
        }
      >
        <div className="space-y-3">
          {/* bill picker */}
          {!selectedBill ? (
            <>
              <Field label={t('ret.findBill')}>
                <TextInput value={billQuery} onChange={(e) => setBillQuery(e.target.value)} placeholder={t('ret.searchHint')} />
              </Field>
              <div className="space-y-1.5 max-h-48 overflow-y-auto">
                {billMatches.length === 0 ? (
                  <p className="text-xs text-[var(--psa-muted)] py-3 text-center">{t('ret.noBill')}</p>
                ) : billMatches.map((b) => (
                  <button key={b.id} onClick={() => void selectBill(b)}
                    className="w-full text-left rounded-xl border border-[var(--psa-border)] bg-[var(--psa-soft-slate)] px-3 py-2 hover:border-[#258BFF]/50">
                    <div className="flex justify-between gap-2">
                      <span className="text-sm font-semibold text-[var(--psa-ink)]">{b.billNumber}</span>
                      <span className="text-sm font-bold text-[var(--psa-ink)]">₹{Number(b.total || 0).toLocaleString('en-IN')}</span>
                    </div>
                    <p className="text-[11px] text-[var(--psa-muted)]">{b.customerName || 'Walk-in'}{b.customerMobile ? ` · ${b.customerMobile}` : ''} · {b.date}</p>
                  </button>
                ))}
              </div>
            </>
          ) : (
            <>
              <div className="rounded-xl border border-[var(--psa-border)] bg-[var(--psa-soft-slate)] px-3 py-2.5 flex items-center justify-between">
                <div>
                  <p className="text-sm font-semibold text-[var(--psa-ink)]">{selectedBill.billNumber}</p>
                  <p className="text-[11px] text-[var(--psa-muted)]">{selectedBill.customerName || 'Walk-in'} · {selectedBill.date}</p>
                </div>
                <Btn size="sm" variant="outline" onClick={() => { setSelectedBill(null); setLines([]); }}>{t('ret.change')}</Btn>
              </div>

              {/* return lines */}
              <div className="space-y-2">
                {lines.map((l, idx) => {
                  const left = l.soldQty - l.alreadyReturned;
                  return (
                    <div key={`${l.productId}-${idx}`} className="rounded-xl border border-[var(--psa-border)] p-3">
                      <div className="flex items-start justify-between gap-2 mb-2">
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-[var(--psa-ink)] truncate">{l.name}</p>
                          <p className="text-[11px] text-[var(--psa-muted)]">
                            ₹{l.unitPrice.toLocaleString('en-IN')} · {t('ret.left')}: {left}/{l.soldQty}
                            {l.alreadyReturned > 0 ? ` (${l.alreadyReturned} ↩)` : ''}
                          </p>
                        </div>
                        <TextInput
                          type="number" min={0} max={left} value={l.qty || ''}
                          onChange={(e) => patchLine(idx, { qty: Math.min(Math.max(0, Math.floor(Number(e.target.value) || 0)), left) })}
                          className="w-20 text-center"
                        />
                      </div>
                      {(l.qty || 0) > 0 && (
                        <>
                          <div className="flex flex-wrap gap-1.5 mb-2">
                            {CONDITIONS.map((c) => (
                              <button key={c} onClick={() => patchLine(idx, { condition: c })}
                                className={`text-[10px] px-2 py-1 rounded-full font-semibold border transition-colors ${
                                  l.condition === c
                                    ? c === 'good' ? 'bg-emerald-500/20 text-emerald-400 border-emerald-500/40'
                                      : c === 'damaged' ? 'bg-orange-500/20 text-orange-400 border-orange-500/40'
                                        : 'bg-red-500/20 text-red-400 border-red-500/40'
                                    : 'bg-[var(--psa-soft-slate)] text-[var(--psa-sub)] border-[var(--psa-border)]'
                                }`}>
                                {c === 'good' ? t('ret.condGood') : c === 'damaged' ? t('ret.condDamaged') : t('ret.condDefective')}
                              </button>
                            ))}
                          </div>
                          {l.serials.length > 0 && (
                            <SelectInput
                              value={l.serialItemId}
                              onChange={(e) => patchLine(idx, { serialItemId: e.target.value })}
                              className="mb-2"
                            >
                              <option value="">{t('ret.pickUnit')}…</option>
                              {l.serials.slice(0, Math.max(0, left)).map((s) => (
                                <option key={s} value={selectedSerialMap[s.toLowerCase()] || ''}>
                                  IMEI {s}{!selectedSerialMap[s.toLowerCase()] ? ' (⚠ registry nai)' : ''}
                                </option>
                              ))}
                            </SelectInput>
                          )}
                          <TextInput
                            value={l.reason}
                            onChange={(e) => patchLine(idx, { reason: e.target.value })}
                            placeholder={t('ret.reason')}
                            maxLength={100}
                          />
                        </>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* exchange replacement */}
              {tab === 'exchange' && (
                <div className="rounded-xl border border-[#258BFF]/30 bg-[#258BFF]/5 p-3 space-y-2">
                  <p className="text-xs font-bold text-[var(--psa-ink)]">{t('ret.replacement')}</p>
                  <SelectInput value={exProductId} onChange={(e) => { setExProductId(e.target.value); setExPrice(''); }}>
                    <option value="">{t('ret.pickProduct')}…</option>
                    {products.filter((p) => (Number(p.quantity) || 0) > 0).map((p) => (
                      <option key={p.id} value={p.id}>{p.name} ({Number(p.quantity) || 0})</option>
                    ))}
                  </SelectInput>
                  {exProduct && (
                    <div className="grid grid-cols-2 gap-2">
                      <TextInput type="number" min={1} value={exQty} onChange={(e) => setExQty(e.target.value)} placeholder="1" />
                      <TextInput type="number" min={0} value={exPrice} onChange={(e) => setExPrice(e.target.value)} placeholder={String(Number(exProduct.sellingPrice) || 0)} />
                    </div>
                  )}
                </div>
              )}

              {/* refund method */}
              {tab === 'return' && (
                <Field label={t('ret.refundMethod')}>
                  <div className="grid grid-cols-4 gap-1.5">
                    {PLAIN_METHODS.map((m) => (
                      <button key={m} onClick={() => setRefundMethod(m)}
                        className={`h-9 rounded-lg text-[11px] font-bold transition-colors ${
                          refundMethod === m ? 'bg-[#258BFF] text-white' : 'bg-[var(--psa-soft-slate)] text-[var(--psa-sub)] border border-[var(--psa-border)]'
                        }`}>
                        {m === 'cash' ? t('ret.mCash') : m === 'upi' ? t('ret.mUpi') : m === 'card' ? t('ret.mCard') : t('ret.mDue')}
                      </button>
                    ))}
                  </div>
                </Field>
              )}

              <Field label={t('ret.note')}>
                <TextArea value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} />
              </Field>

              {/* money summary */}
              <div className="rounded-xl border border-[var(--psa-border)] bg-[var(--psa-soft-slate)] p-3 space-y-1.5">
                <div className="flex justify-between text-xs">
                  <span className="text-[var(--psa-sub)]">{t('ret.credit')}</span>
                  <span className="font-bold text-amber-400">₹{credit.toLocaleString('en-IN')}</span>
                </div>
                {tab === 'exchange' && (
                  <>
                    <div className="flex justify-between text-xs">
                      <span className="text-[var(--psa-sub)]">{t('ret.newTotal')}</span>
                      <span className="font-bold text-[#258BFF]">₹{exTotal.toLocaleString('en-IN')}</span>
                    </div>
                    <div className="flex justify-between text-sm border-t border-[var(--psa-border)] pt-1.5">
                      <span className="font-semibold text-[var(--psa-ink)]">{diff >= 0 ? t('ret.customerPays') : t('ret.shopRefunds')}</span>
                      <span className={`font-bold ${diff >= 0 ? 'text-emerald-400' : 'text-orange-400'}`}>₹{Math.abs(diff).toLocaleString('en-IN')}</span>
                    </div>
                  </>
                )}
              </div>
            </>
          )}
        </div>
      </Modal>

      {/* Two-step confirm */}
      <Modal
        open={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        title={tab === 'exchange' ? t('ret.newExchangeTitle') : t('ret.newReturnTitle')}
        footer={
          <div className="flex justify-end gap-2">
            <Btn variant="outline" onClick={() => setConfirmOpen(false)}>{t('ret.cancel')}</Btn>
            <Btn onClick={runSubmit} disabled={busy}>{t('ret.confirm')}</Btn>
          </div>
        }
      >
        <p className="text-sm text-[var(--psa-sub)]">
          {selectedBill?.billNumber} · ₹{credit.toLocaleString('en-IN')}
          {tab === 'exchange' ? ` → ${exProduct?.name || ''} ×${exQtyNum}` : ''}
        </p>
        <p className="text-xs text-[var(--psa-muted)] mt-2">
          {tab === 'exchange' ? t('ret.confirmExchange') : t('ret.confirmReturn')}
        </p>
      </Modal>

      {/* v2.78.0 — per-entry delete confirm (record-only) */}
      <Modal
        open={!!delTarget}
        onClose={() => { if (!delBusy) setDelTarget(null); }}
        title={t('ret.delTitle')}
        footer={
          <div className="flex justify-end gap-2">
            <Btn variant="outline" onClick={() => setDelTarget(null)} disabled={delBusy}>{t('ret.cancel')}</Btn>
            <Btn variant="danger" onClick={runDelete} disabled={delBusy}>
              <Trash2 size={14} /> {t('ret.delOk')}
            </Btn>
          </div>
        }
      >
        {delTarget && (
          <div className="space-y-2">
            <div className="rounded-xl border border-[var(--psa-border)] bg-[var(--psa-soft-slate)] px-3 py-2 text-sm">
              <div className="flex items-center gap-2">
                {kindBadge(delTarget)}
                <span className="font-semibold text-[var(--psa-ink)]">{delTarget.number}</span>
              </div>
              <p className="text-xs text-[var(--psa-muted)] mt-1">{delTarget.billNumber} · {delTarget.customerName || 'Walk-in'} · ₹{Number(delTarget.refundTotal || 0).toLocaleString('en-IN')}</p>
            </div>
            <p className="text-xs text-[var(--psa-muted)]">{t('ret.delWarn')}</p>
          </div>
        )}
      </Modal>

      {/* Detail modal */}
      <Modal open={!!detail} onClose={() => setDetail(null)} title={detail ? `${detail.number}` : ''} wide>
        {detail && (
          <div className="space-y-3 text-sm">
            <div className="flex items-center justify-between">
              {kindBadge(detail)}
              <span className="text-[var(--psa-muted)] text-xs">{fmtDateTime(detail.createdAt)}</span>
            </div>
            <div className="rounded-xl border border-[var(--psa-border)] bg-[var(--psa-soft-slate)] px-3 py-2">
              <p className="font-semibold text-[var(--psa-ink)]">{detail.billNumber}</p>
              <p className="text-xs text-[var(--psa-muted)]">{detail.customerName || 'Walk-in'}{detail.customerMobile ? ` · ${detail.customerMobile}` : ''}</p>
            </div>
            <div>
              <p className="text-xs font-bold text-[var(--psa-sub)] mb-1">{t('ret.colLines')}</p>
              <div className="divide-y divide-[var(--psa-border)]">
                {(detail.lines as ReturnLine[]).map((l, i) => (
                  <div key={i} className="flex justify-between gap-2 py-2">
                    <span className="text-[var(--psa-ink)]">
                      {l.productName} ×{l.quantity}
                      {l.serial ? <span className="font-mono text-[11px] text-[var(--psa-faint)]"> · {l.serial}</span> : null}
                      <Badge tone={l.condition === 'good' ? 'green' : l.condition === 'damaged' ? 'orange' : 'red'}>
                        {l.condition}
                      </Badge>
                    </span>
                    <span className="tabular-nums text-[var(--psa-sub)]">₹{Number(l.refundTotal || 0).toLocaleString('en-IN')}</span>
                  </div>
                ))}
              </div>
            </div>
            {detail.exchange && (
              <div className="rounded-xl border border-[#258BFF]/30 bg-[#258BFF]/5 p-3 space-y-1 text-xs">
                <p className="font-bold text-[var(--psa-ink)]">{t('ret.exchangeDetail')}: {detail.exchange.newBillNumber || '—'}</p>
                {detail.exchange.newItems.map((n, i) => (
                  <p key={i} className="text-[var(--psa-sub)]">{n.productName} ×{n.quantity} @ ₹{n.unitPrice.toLocaleString('en-IN')}</p>
                ))}
                <div className="flex justify-between"><span className="text-[var(--psa-sub)]">{t('ret.newTotal')}</span><span>₹{Number(detail.exchange.newTotal || 0).toLocaleString('en-IN')}</span></div>
                <div className="flex justify-between"><span className="text-[var(--psa-sub)]">{t('ret.credit')}</span><span>−₹{Number(detail.exchange.creditApplied || 0).toLocaleString('en-IN')}</span></div>
                <div className="flex justify-between font-bold"><span>{t('ret.customerPays')}</span><span>₹{Number(detail.exchange.customerPays || 0).toLocaleString('en-IN')}</span></div>
                {Number(detail.exchange.refunded || 0) > 0 && (
                  <div className="flex justify-between font-bold text-orange-400"><span>{t('ret.shopRefunds')}</span><span>₹{Number(detail.exchange.refunded).toLocaleString('en-IN')}</span></div>
                )}
              </div>
            )}
            <div className="flex justify-between border-t border-[var(--psa-border)] pt-2">
              <span className="text-[var(--psa-sub)]">{t('ret.colCredit')} · {detail.refundMethod}</span>
              <span className="font-bold text-[var(--psa-ink)]">₹{Number(detail.refundTotal || 0).toLocaleString('en-IN')}</span>
            </div>
            {Number(detail.dueCredit || 0) > 0 && (
              <p className="text-xs text-[var(--psa-muted)]">{t('ret.dueCredit')}: ₹{Number(detail.dueCredit).toLocaleString('en-IN')}</p>
            )}
            {detail.note ? <p className="text-xs text-[var(--psa-muted)]">{detail.note}</p> : null}
          </div>
        )}
      </Modal>
    </div>
  );
}
