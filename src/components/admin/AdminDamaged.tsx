'use client';

/**
 * Admin Damaged Stock — tracked damaged-state manager (v2.66.0 — Master PRD
 * Phase 4, owner decision R4). Mirrors the app's Damaged Stock screen:
 *  - Mark Damaged:  good stock → damaged (STOCK_OUT ledger row + movement)
 *  - Restore:       damaged → good stock (STOCK_IN ledger row + movement)
 *  - Write Off:     damaged → disposed (movement row only, good stock intact)
 * All actions call the same service layer (atomic IDB tx, immutable ledger
 * rows, append-only audit trail). Good stock and damaged stock are never
 * mixed — every figure comes from getDamagedStockOffline.
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import { History, PackageOpen, Search, Undo2 } from 'lucide-react';
import {
  getDamagedStockOffline, getProductsOffline, listDamagedMovementsOffline,
  markDamagedOffline, restoreDamagedOffline, writeOffDamagedOffline,
  type DamagedStockData,
} from '@/lib/offline-service';
import { DEFAULT_USER_ID } from '@/lib/local-auth';
import { useAdminStore } from '@/store/adminStore';
import { ta } from '@/lib/admin-i18n';
import { useAdminDataTick } from './useAdminData';
import {
  Badge, Btn, EmptyState, Field, Modal, PageHeader, SelectInput, StatCard, TextArea, TextInput, Td, Th, adminToast, fmtDate, fmtDateTime,
} from './admin-ui';
import type { DamagedMovement, DamagedMovementKind, Product } from '@/lib/types';

type ActionKind = 'mark' | 'restore' | 'writeoff';
type KindFilter = 'all' | DamagedMovementKind;

const KIND_FILTERS: KindFilter[] = ['all', 'to_damaged', 'receiving_damaged', 'return_damaged', 'restore', 'writeoff'];

function kindLabel(k: DamagedMovementKind, t: (key: string) => string): string {
  switch (k) {
    case 'to_damaged': return t('dmg.kindToDamaged');
    case 'receiving_damaged': return t('dmg.kindReceiving');
    case 'restore': return t('dmg.kindRestore');
    case 'writeoff': return t('dmg.kindWriteOff');
    case 'return_damaged': return t('dmg.kindReturnDamaged');
  }
}

function kindTone(k: DamagedMovementKind): 'orange' | 'amber' | 'green' | 'slate' | 'red' {
  switch (k) {
    case 'to_damaged': return 'orange';
    case 'receiving_damaged': return 'amber';
    case 'restore': return 'green';
    case 'writeoff': return 'slate';
    case 'return_damaged': return 'red';
  }
}

export default function AdminDamaged() {
  const lang = useAdminStore((s) => s.language);
  const t = (k: string) => ta(k, lang);
  const tick = useAdminDataTick();

  const [data, setData] = useState<DamagedStockData | null>(null);
  const [products, setProducts] = useState<Product[]>([]);
  const [movements, setMovements] = useState<DamagedMovement[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [kindFilter, setKindFilter] = useState<KindFilter>('all');
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);

  // action modal state
  const [action, setAction] = useState<ActionKind | null>(null);
  const [actionProduct, setActionProduct] = useState<Product | null>(null);
  const [markProductId, setMarkProductId] = useState('');
  const [qty, setQty] = useState('');
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const [confirmOpen, setConfirmOpen] = useState(false);

  // history modal
  const [historyFor, setHistoryFor] = useState<{ product: Product; rows: DamagedMovement[] } | null>(null);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const [dmg, prods, moves] = await Promise.all([
          getDamagedStockOffline(DEFAULT_USER_ID),
          getProductsOffline(DEFAULT_USER_ID),
          listDamagedMovementsOffline(DEFAULT_USER_ID),
        ]);
        if (!alive) return;
        setData(dmg);
        setProducts(prods);
        setMovements(moves);
      } catch {
        // transient IndexedDB hiccup — the tick/focus bump retries
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => { alive = false; };
  }, [tick]);

  const lastMoveByProduct = useMemo(() => {
    const m = new Map<string, string>();
    for (const mv of movements) {
      const prev = m.get(mv.productId);
      if (!prev || String(mv.createdAt || '') > prev) m.set(mv.productId, String(mv.createdAt || ''));
    }
    return m;
  }, [movements]);

  const filteredProducts = useMemo(() => {
    const rows = data?.damagedProducts || [];
    const q = search.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((p) =>
      String(p.name || '').toLowerCase().includes(q) ||
      String(p.categoryName || '').toLowerCase().includes(q)
    );
  }, [data, search]);

  const filteredMovements = useMemo(() => {
    const rows = movements.slice(0, 50);
    if (kindFilter === 'all') return rows;
    return rows.filter((m) => m.kind === kindFilter);
  }, [movements, kindFilter]);

  // v2.80.0 perf — the candidates list used to rebuild on EVERY render.
  const markCandidates = useMemo(() => products.filter((p) => (Number(p.quantity) || 0) > 0), [products]);

  const parsedQty = Math.floor(Number(qty) || 0);
  const maxQty = action === 'mark'
    ? Math.max(0, Number(actionProduct?.quantity ?? products.find((p) => p.id === markProductId)?.quantity) || 0)
    : Math.max(0, Number(actionProduct?.damagedQty) || 0);

  const openAction = (kind: ActionKind, product: Product | null) => {
    setAction(kind);
    setActionProduct(kind === 'mark' ? null : product);
    setMarkProductId(kind === 'mark' ? '' : product?.id || '');
    setQty('');
    setReason('');
    setNote('');
    setConfirmOpen(false);
  };

  const askConfirm = () => {
    if (!action) return;
    if (!Number.isInteger(parsedQty) || parsedQty <= 0) return adminToast(t('dmg.qty'), 'err');
    if (parsedQty > maxQty) return adminToast(`${t('dmg.qty')}: max ${maxQty}`, 'err');
    if (action === 'mark' && !markProductId) return adminToast(t('dmg.selectProduct'), 'err');
    setConfirmOpen(true);
  };

  const runAction = async () => {
    if (!action || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setConfirmOpen(false);
    try {
      const productId = action === 'mark' ? markProductId : actionProduct?.id || '';
      if (action === 'mark') {
        await markDamagedOffline({ userId: DEFAULT_USER_ID, productId, quantity: parsedQty, reason: reason || undefined, note: note || undefined, createdBy: 'admin' });
        adminToast(t('dmg.markOk'));
      } else if (action === 'restore') {
        await restoreDamagedOffline({ userId: DEFAULT_USER_ID, productId, quantity: parsedQty, note: note || undefined, createdBy: 'admin' });
        adminToast(t('dmg.restoreOk'));
      } else {
        await writeOffDamagedOffline({ userId: DEFAULT_USER_ID, productId, quantity: parsedQty, reason: reason || undefined, note: note || undefined, createdBy: 'admin' });
        adminToast(t('dmg.writeOffOk'));
      }
      setAction(null);
      setActionProduct(null);
      const [dmg, moves] = await Promise.all([
        getDamagedStockOffline(DEFAULT_USER_ID),
        listDamagedMovementsOffline(DEFAULT_USER_ID),
      ]);
      setData(dmg);
      setMovements(moves);
      setProducts(await getProductsOffline(DEFAULT_USER_ID));
    } catch (e) {
      adminToast(e instanceof Error ? e.message : 'Error', 'err');
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const openHistory = (p: (Product & { categoryName: string })) => {
    const rows = movements.filter((m) => m.productId === p.id);
    setHistoryFor({ product: p, rows });
  };

  const actionTitle = action === 'mark' ? t('dmg.markModal') : action === 'restore' ? t('dmg.restoreModal') : t('dmg.writeoffModal');
  const actionConfirmText = action === 'mark' ? t('dmg.confirmMark') : action === 'restore' ? t('dmg.confirmRestore') : t('dmg.confirmWriteOff');

  return (
    <div className="space-y-5">
      <PageHeader
        title={t('nav.damaged')}
        sub={t('dmg.sub')}
        action={
          <Btn onClick={() => openAction('mark', null)}>
            <PackageOpen size={15} /> {t('dmg.mark')}
          </Btn>
        }
      />

      {/* Stats */}
      <div className="grid grid-cols-2 xl:grid-cols-4 gap-3">
        <StatCard icon={<PackageOpen size={18} />} label={t('dmg.statUnits')} value={data?.totalDamagedQty ?? 0} tone="orange" />
        <StatCard icon={<PackageOpen size={18} />} label={t('dmg.statProducts')} value={data?.damagedProducts.length ?? 0} tone="amber" />
        <StatCard
          icon={<PackageOpen size={18} />}
          label={t('dmg.statValue')}
          value={`₹${(data?.damagedValue ?? 0).toLocaleString('en-IN')}`}
          tone="red"
        />
        <StatCard icon={<History size={18} />} label={t('dmg.statWriteOffs')} value={data?.kindCounts.writeoff ?? 0} tone="slate" />
      </div>

      {/* Damaged products */}
      <div className="flex items-center gap-2">
        <div className="relative w-full max-w-xs">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--psa-faint)]" />
          <TextInput value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t('dmg.selectProduct')} className="pl-8" />
        </div>
      </div>

      {loading ? (
        <div className="text-sm text-[var(--psa-sub)] p-6">{t('dmg.selectProduct')}…</div>
      ) : filteredProducts.length === 0 ? (
        <EmptyState
          icon={<PackageOpen size={40} />}
          title={t('dmg.empty')}
          body={t('dmg.emptyHint')}
        />
      ) : (
        <div className="bg-[var(--psa-card)] border border-[var(--psa-border)] rounded-2xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-[var(--psa-border)] bg-[var(--psa-soft-slate)]">
                  <Th>{t('dmg.colProduct')}</Th>
                  <Th className="text-center">{t('dmg.colGood')}</Th>
                  <Th className="text-center">{t('dmg.colDamaged')}</Th>
                  <Th className="text-right">{t('dmg.colValue')}</Th>
                  <Th>{t('dmg.colLastMove')}</Th>
                  <Th className="text-right">{t('dmg.colActions')}</Th>
                </tr>
              </thead>
              <tbody>
                {filteredProducts.map((p) => (
                  <tr key={p.id} className="border-b border-[var(--psa-border)] last:border-0 hover:bg-[var(--psa-soft-slate)]">
                    <Td>
                      <p className="font-semibold text-[var(--psa-ink)]">{p.name}</p>
                      <p className="text-[11px] text-[var(--psa-faint)]">{p.categoryName || '—'}</p>
                    </Td>
                    <Td className="text-center tabular-nums">{Number(p.quantity) || 0}</Td>
                    <Td className="text-center">
                      <Badge tone="red">{p.damagedQty}</Badge>
                    </Td>
                    <Td className="text-right tabular-nums">
                      ₹{((Number(p.damagedQty) || 0) * (Number(p.purchasePrice) || 0)).toLocaleString('en-IN')}
                    </Td>
                    <Td className="text-[var(--psa-sub)]">
                      {lastMoveByProduct.get(p.id) ? fmtDate(lastMoveByProduct.get(p.id)!) : '—'}
                    </Td>
                    <Td>
                      <div className="flex justify-end gap-1.5">
                        <Btn size="sm" variant="green" onClick={() => openAction('restore', p)}>
                          <Undo2 size={12} /> {t('dmg.restore')}
                        </Btn>
                        <Btn size="sm" variant="danger" onClick={() => openAction('writeoff', p)}>
                          {t('dmg.writeoff')}
                        </Btn>
                        <Btn size="sm" variant="outline" onClick={() => openHistory(p)}>
                          <History size={12} />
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

      {/* Movements ledger */}
      <div className="bg-[var(--psa-card)] border border-[var(--psa-border)] rounded-2xl p-4">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <h3 className="text-sm font-bold text-[var(--psa-ink)]">{t('dmg.movementsTitle')}</h3>
          <div className="flex flex-wrap gap-1.5">
            {KIND_FILTERS.map((k) => (
              <button
                key={k}
                onClick={() => setKindFilter(k)}
                className={`h-7 px-2.5 text-[11px] font-semibold rounded-lg transition-colors ${
                  kindFilter === k
                    ? 'bg-[#258BFF] text-white'
                    : 'bg-[var(--psa-soft-slate)] text-[var(--psa-sub)]'
                }`}
              >
                {k === 'all' ? t('dmg.kindAll') : kindLabel(k, t)}
              </button>
            ))}
          </div>
        </div>
        {filteredMovements.length === 0 ? (
          <p className="text-xs text-[var(--psa-muted)] py-4 text-center">{t('dmg.empty')}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-[var(--psa-border)]">
                  <Th>{t('dmg.colProduct')}</Th>
                  <Th className="text-center">Qty</Th>
                  <Th className="text-center">{t('dmg.prevNew')}</Th>
                  <Th>Ref / Note</Th>
                  <Th>{t('dmg.by')}</Th>
                  <Th className="text-right">{t('dmg.colLastMove')}</Th>
                </tr>
              </thead>
              <tbody>
                {filteredMovements.map((m) => (
                  <tr key={m.id} className="border-b border-[var(--psa-border)] last:border-0">
                    <Td>
                      <div className="flex items-center gap-2">
                        <Badge tone={kindTone(m.kind)}>{kindLabel(m.kind, t)}</Badge>
                        <span className="text-[var(--psa-ink)]">{m.productName}</span>
                      </div>
                    </Td>
                    <Td className="text-center tabular-nums font-semibold">{m.quantity}</Td>
                    <Td className="text-center tabular-nums text-[var(--psa-sub)]">
                      {m.previousDamaged} → {m.newDamaged}
                      {m.previousGood !== undefined && m.newGood !== undefined ? (
                        <span className="text-[10px] text-[var(--psa-faint)]"> · {m.previousGood}→{m.newGood}</span>
                      ) : null}
                    </Td>
                    <Td className="text-[var(--psa-sub)] text-xs max-w-[220px] truncate">
                      {m.grnNumber ? `${m.grnNumber}${m.poNumber ? ` · ${m.poNumber}` : ''}` : ''}
                      {m.note ? `${m.grnNumber ? ' · ' : ''}${m.note}` : ''}
                      {m.serials?.length ? ` · IMEI: ${m.serials.join(', ')}` : ''}
                      {m.reason ? ` · ${m.reason}` : ''}
                      {!m.grnNumber && !m.note && !m.serials?.length && !m.reason ? '—' : ''}
                    </Td>
                    <Td className="text-[var(--psa-sub)]">{m.createdBy || '—'}</Td>
                    <Td className="text-right text-[var(--psa-sub)] text-xs">{fmtDateTime(m.createdAt)}</Td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* ============ Action modal (mark / restore / write-off) ============ */}
      <Modal
        open={!!action}
        onClose={() => setAction(null)}
        title={actionTitle}
        footer={
          <div className="flex justify-end gap-2">
            <Btn variant="outline" onClick={() => setAction(null)}>{t('dmg.cancel')}</Btn>
            <Btn
              variant={action === 'writeoff' ? 'danger' : action === 'restore' ? 'green' : 'primary'}
              onClick={askConfirm}
              disabled={busy}
            >
              {action === 'writeoff' ? t('dmg.writeoff') : action === 'restore' ? t('dmg.restore') : t('dmg.mark')}
            </Btn>
          </div>
        }
      >
        <div className="space-y-3">
          {action === 'mark' ? (
            <Field label={t('dmg.selectProduct')}>
              <SelectInput value={markProductId} onChange={(e) => setMarkProductId(e.target.value)}>
                <option value="">—</option>
                {markCandidates.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({t('dmg.colGood')}: {Number(p.quantity) || 0})
                  </option>
                ))}
              </SelectInput>
              {markCandidates.length === 0 && (
                <p className="text-xs text-[var(--psa-muted)] mt-1">{t('dmg.noGoodStock')}</p>
              )}
            </Field>
          ) : (
            <div className="rounded-xl border border-[var(--psa-border)] bg-[var(--psa-soft-slate)] px-3 py-2.5">
              <p className="text-sm font-semibold text-[var(--psa-ink)]">{actionProduct?.name}</p>
              <p className="text-xs text-[var(--psa-muted)]">
                {t('dmg.colDamaged')}: {Number(actionProduct?.damagedQty) || 0} · {t('dmg.colGood')}: {Number(actionProduct?.quantity) || 0}
              </p>
            </div>
          )}
          <Field label={`${t('dmg.qty')} (max ${maxQty})`}>
            <TextInput
              type="number"
              min={1}
              max={maxQty || undefined}
              value={qty}
              onChange={(e) => setQty(e.target.value)}
              placeholder="1"
            />
          </Field>
          {action !== 'restore' && (
            <Field label={t('dmg.reason')}>
              <TextInput value={reason} onChange={(e) => setReason(e.target.value)} maxLength={60} />
            </Field>
          )}
          <Field label={t('dmg.note')}>
            <TextArea value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} />
          </Field>
        </div>
      </Modal>

      {/* Two-step confirm */}
      <Modal
        open={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        title={actionTitle}
        footer={
          <div className="flex justify-end gap-2">
            <Btn variant="outline" onClick={() => setConfirmOpen(false)}>{t('dmg.cancel')}</Btn>
            <Btn
              variant={action === 'writeoff' ? 'danger' : action === 'restore' ? 'green' : 'primary'}
              onClick={runAction}
              disabled={busy}
            >
              {action === 'writeoff' ? t('dmg.writeoff') : action === 'restore' ? t('dmg.restore') : t('dmg.mark')}
            </Btn>
          </div>
        }
      >
        <p className="text-sm text-[var(--psa-sub)]">
          {action === 'mark' ? (products.find((p) => p.id === markProductId)?.name || '') : (actionProduct?.name || '')}
          {' · '}×{parsedQty}
        </p>
        <p className="text-xs text-[var(--psa-muted)] mt-2">{actionConfirmText}</p>
      </Modal>

      {/* Per-product history */}
      <Modal open={!!historyFor} onClose={() => setHistoryFor(null)} title={historyFor?.product.name || ''} wide>
        {historyFor && historyFor.rows.length === 0 ? (
          <p className="text-sm text-[var(--psa-muted)] py-6 text-center">{t('dmg.empty')}</p>
        ) : (
          <div className="divide-y divide-[var(--psa-border)] max-h-[60vh] overflow-y-auto">
            {historyFor?.rows.map((m) => (
              <div key={m.id} className="flex items-start justify-between gap-3 py-2.5">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <Badge tone={kindTone(m.kind)}>{kindLabel(m.kind, t)}</Badge>
                    <span className="text-sm font-semibold text-[var(--psa-ink)]">×{m.quantity}</span>
                  </div>
                  <p className="text-[11px] text-[var(--psa-muted)] mt-0.5">
                    {t('dmg.prevNew')}: {m.previousDamaged} → {m.newDamaged}
                    {m.grnNumber ? ` · ${m.grnNumber}` : ''}
                    {m.note ? ` · ${m.note}` : ''}
                  </p>
                </div>
                <span className="text-[11px] text-[var(--psa-faint)] shrink-0">{fmtDateTime(m.createdAt)}</span>
              </div>
            ))}
          </div>
        )}
      </Modal>
    </div>
  );
}
