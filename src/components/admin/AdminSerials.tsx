'use client';

/**
 * Admin Serial/IMEI Registry (v2.68.0 — Master PRD Phase 6).
 *
 * The per-unit registry: every individually-tracked unit (IMEI1 + optional
 * IMEI2 / serial / item barcode + warranty) with its lifecycle
 * available → sold → returned. Register manually, backfill legacy stock via
 * Sync Registry, search any identity, edit metadata. Rows are inventory
 * history — never deleted here.
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import { QrCode, RefreshCw, Search, ScanLine, Smartphone } from 'lucide-react';
import {
  getSerialRegistrySummaryOffline, listSerialItemsOffline, listReturnExchangesOffline,
  registerSerialItemOffline, syncSerialRegistryOffline, updateSerialItemOffline,
  getProductsOffline,
} from '@/lib/offline-service';
import { DEFAULT_USER_ID } from '@/lib/local-auth';
import { useAdminStore } from '@/store/adminStore';
import { ta } from '@/lib/admin-i18n';
import { useAdminDataTick } from './useAdminData';
import {
  Badge, Btn, EmptyState, Field, Modal, PageHeader, SelectInput, StatCard, TextInput, Td, Th, adminToast, fmtDate, fmtDateTime,
} from './admin-ui';
import type { SerialItem } from '@/lib/types';

type StatusFilter = 'all' | 'available' | 'sold' | 'returned';

export default function AdminSerials() {
  const lang = useAdminStore((s) => s.language);
  const t = (k: string) => ta(k, lang);
  const tick = useAdminDataTick();

  const [rows, setRows] = useState<(SerialItem & { inStock: boolean })[]>([]);
  const [summary, setSummary] = useState<{ total: number; available: number; sold: number; returned: number; warrantyActive: number; warrantyExpiring: number; warrantyExpired: number } | null>(null);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);

  // register modal
  const [regOpen, setRegOpen] = useState(false);
  const [regProductId, setRegProductId] = useState('');
  const [regImei1, setRegImei1] = useState('');
  const [regImei2, setRegImei2] = useState('');
  const [regSerial, setRegSerial] = useState('');
  const [regBarcode, setRegBarcode] = useState('');
  const [regWarranty, setRegWarranty] = useState('');

  // edit modal
  const [editItem, setEditItem] = useState<(SerialItem & { inStock: boolean }) | null>(null);
  const [editImei1, setEditImei1] = useState('');
  const [editImei2, setEditImei2] = useState('');
  const [editSerial, setEditSerial] = useState('');
  const [editBarcode, setEditBarcode] = useState('');
  const [editWarranty, setEditWarranty] = useState('');

  // lifecycle history
  const [historyFor, setHistoryFor] = useState<{ item: SerialItem; rows: Awaited<ReturnType<typeof listReturnExchangesOffline>> } | null>(null);

  const [products, setProducts] = useState<Array<{ id: string; name: string; serialCount: number }>>([]);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const [list, sum, prods] = await Promise.all([
          listSerialItemsOffline(DEFAULT_USER_ID, { status: statusFilter }),
          getSerialRegistrySummaryOffline(DEFAULT_USER_ID),
          getProductsOffline(DEFAULT_USER_ID),
        ]);
        if (!alive) return;
        setRows(list);
        setSummary(sum);
        setProducts(prods
          .filter((p) => (Array.isArray(p.serialNumbers) && p.serialNumbers.length > 0))
          .map((p) => ({ id: p.id, name: String(p.name || ''), serialCount: (p.serialNumbers || []).length })));
      } catch {
        // transient IndexedDB hiccup — the tick bump retries
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => { alive = false; };
  }, [tick, statusFilter]);

  async function openHistory(item: SerialItem & { inStock: boolean }) {
    const rets = await listReturnExchangesOffline(DEFAULT_USER_ID, { limit: 300 });
    setHistoryFor({ item, rows: rets.filter((r) => (r.lines || []).some((l) => l.serialItemId === item.id || (l.serial && l.serial.toLowerCase() === item.imei1.toLowerCase()))) });
  }

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((r) =>
      String(r.imei1 || '').toLowerCase().includes(q) ||
      String(r.imei2 || '').toLowerCase().includes(q) ||
      String(r.serial || '').toLowerCase().includes(q) ||
      String(r.itemBarcode || '').toLowerCase().includes(q) ||
      String(r.productName || '').toLowerCase().includes(q) ||
      String(r.billNumber || '').toLowerCase().includes(q) ||
      String(r.returnNumber || '').toLowerCase().includes(q)
    );
  }, [rows, search]);

  const statusBadge = (s: SerialItem['status']) => (
    s === 'available' ? <Badge tone="green">{t('si.statusAvailable')}</Badge>
      : s === 'sold' ? <Badge tone="orange">{t('si.statusSold')}</Badge>
        : <Badge tone="amber">{t('si.statusReturned')}</Badge>
  );

  const warrantyCell = (r: SerialItem) => {
    if (!r.warrantyUntil) return <span className="text-[var(--psa-faint)]">—</span>;
    const until = Date.parse(r.warrantyUntil);
    const now = Date.now();
    const tone = until > now + 30 * 864e5 ? 'green' : until > now ? 'amber' : 'slate';
    return <Badge tone={tone as 'green' | 'amber' | 'slate'}>{fmtDate(r.warrantyUntil)}</Badge>;
  };

  const runSync = async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      const res = await syncSerialRegistryOffline(DEFAULT_USER_ID);
      adminToast(`${t('si.syncOk')}: +${res.created} · ${res.skipped} ${t('si.syncSkipped')}`);
    } catch (e) {
      adminToast(e instanceof Error ? e.message : 'Error', 'err');
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const openRegister = () => {
    setRegProductId(products[0]?.id || '');
    setRegImei1('');
    setRegImei2('');
    setRegSerial('');
    setRegBarcode('');
    setRegWarranty('');
    setRegOpen(true);
  };

  const submitRegister = async () => {
    if (busyRef.current) return;
    if (!regProductId) return adminToast(t('si.needProduct'), 'err');
    if (!regImei1.trim()) return adminToast(t('si.needImei'), 'err');
    busyRef.current = true;
    setBusy(true);
    try {
      await registerSerialItemOffline({
        userId: DEFAULT_USER_ID,
        productId: regProductId,
        imei1: regImei1.trim(),
        ...(regImei2.trim() ? { imei2: regImei2.trim() } : {}),
        ...(regSerial.trim() ? { serial: regSerial.trim() } : {}),
        ...(regBarcode.trim() ? { itemBarcode: regBarcode.trim() } : {}),
        ...(regWarranty ? { warrantyMonths: Number(regWarranty) } : {}),
      });
      adminToast(t('si.registerOk'));
      setRegOpen(false);
    } catch (e) {
      adminToast(e instanceof Error ? e.message : 'Error', 'err');
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const openEdit = (r: SerialItem & { inStock: boolean }) => {
    setEditItem(r);
    setEditImei1(r.imei1);
    setEditImei2(r.imei2 || '');
    setEditSerial(r.serial || '');
    setEditBarcode(r.itemBarcode || '');
    setEditWarranty(r.warrantyMonths ? String(r.warrantyMonths) : '');
  };

  const submitEdit = async () => {
    if (!editItem || busyRef.current) return;
    if (!editImei1.trim()) return adminToast(t('si.needImei'), 'err');
    busyRef.current = true;
    setBusy(true);
    try {
      await updateSerialItemOffline(DEFAULT_USER_ID, editItem.id, {
        imei1: editImei1.trim(),
        imei2: editImei2.trim() ? editImei2.trim() : null,
        serial: editSerial.trim() ? editSerial.trim() : null,
        itemBarcode: editBarcode.trim() ? editBarcode.trim() : null,
        ...(editWarranty !== '' ? { warrantyMonths: Number(editWarranty) } : {}),
      });
      adminToast(t('si.editOk'));
      setEditItem(null);
    } catch (e) {
      adminToast(e instanceof Error ? e.message : 'Error', 'err');
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title={t('nav.serials')}
        sub={t('si.sub')}
        action={
          <div className="flex gap-2">
            <Btn variant="outline" onClick={runSync} disabled={busy}>
              <RefreshCw size={15} className={busy ? 'animate-spin' : ''} /> {t('si.sync')}
            </Btn>
            <Btn onClick={openRegister}>
              <QrCode size={15} /> {t('si.register')}
            </Btn>
          </div>
        }
      />

      {/* Stats */}
      <div className="grid grid-cols-2 xl:grid-cols-4 gap-3">
        <StatCard icon={<Smartphone size={18} />} label={t('si.statTotal')} value={summary?.total ?? 0} tone="blue" />
        <StatCard icon={<Smartphone size={18} />} label={t('si.statAvailable')} value={summary?.available ?? 0} tone="green" />
        <StatCard icon={<Smartphone size={18} />} label={t('si.statSold')} value={summary?.sold ?? 0} tone="orange" />
        <StatCard
          icon={<ScanLine size={18} />}
          label={t('si.statWarranty')}
          value={`${summary?.warrantyActive ?? 0}${summary?.warrantyExpiring ? ` · ⚠${summary.warrantyExpiring}` : ''}`}
          tone="amber"
        />
      </div>

      {/* Search + status chips */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-full max-w-xs">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--psa-faint)]" />
          <TextInput value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t('si.searchHint')} className="pl-8" />
        </div>
        <div className="flex flex-wrap gap-1.5">
          {(['all', 'available', 'sold', 'returned'] as StatusFilter[]).map((s) => (
            <button
              key={s}
              onClick={() => setStatusFilter(s)}
              className={`h-7 px-2.5 text-[11px] font-semibold rounded-lg transition-colors ${
                statusFilter === s ? 'bg-[#258BFF] text-white' : 'bg-[var(--psa-soft-slate)] text-[var(--psa-sub)]'
              }`}
            >
              {s === 'all' ? t('si.statusAll') : s === 'available' ? t('si.statusAvailable') : s === 'sold' ? t('si.statusSold') : t('si.statusReturned')}
            </button>
          ))}
        </div>
      </div>

      {loading ? (
        <div className="text-sm text-[var(--psa-sub)] p-6">{t('si.loading')}…</div>
      ) : filtered.length === 0 ? (
        <EmptyState
          icon={<QrCode size={40} />}
          title={t('si.empty')}
          body={t('si.emptyHint')}
        />
      ) : (
        <div className="bg-[var(--psa-card)] border border-[var(--psa-border)] rounded-2xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-[var(--psa-border)] bg-[var(--psa-soft-slate)]">
                  <Th>{t('si.colProduct')}</Th>
                  <Th>IMEI</Th>
                  <Th>{t('si.colIdentity')}</Th>
                  <Th className="text-center">{t('si.colStatus')}</Th>
                  <Th>{t('si.colLink')}</Th>
                  <Th className="text-center">{t('si.colWarranty')}</Th>
                  <Th className="text-right">{t('si.colActions')}</Th>
                </tr>
              </thead>
              <tbody>
                {filtered.slice(0, 100).map((r) => (
                  <tr key={r.id} className="border-b border-[var(--psa-border)] last:border-0 hover:bg-[var(--psa-soft-slate)]">
                    <Td>
                      <p className="font-semibold text-[var(--psa-ink)]">{r.productName || '—'}</p>
                      <p className="text-[11px] text-[var(--psa-faint)]">
                        {r.source || '—'} · {fmtDate(r.purchasedAt)}
                        {r.status === 'available' && !r.inStock ? ' · ⚠ out-of-stock drift' : ''}
                      </p>
                    </Td>
                    <Td className="font-mono text-xs">{r.imei1}{r.imei2 ? <span className="text-[var(--psa-faint)]"> / {r.imei2}</span> : null}</Td>
                    <Td className="font-mono text-[11px] text-[var(--psa-sub)]">
                      {r.itemBarcode || r.serial || '—'}
                    </Td>
                    <Td className="text-center">{statusBadge(r.status)}</Td>
                    <Td className="text-xs text-[var(--psa-sub)]">
                      {r.billNumber ? `🧾 ${r.billNumber}` : ''}
                      {r.returnNumber ? `${r.billNumber ? ' · ' : ''}↩ ${r.returnNumber}` : ''}
                      {!r.billNumber && !r.returnNumber ? '—' : ''}
                    </Td>
                    <Td className="text-center">{warrantyCell(r)}</Td>
                    <Td>
                      <div className="flex justify-end gap-1.5">
                        <Btn size="sm" variant="outline" onClick={() => openHistory(r)}>
                          <ScanLine size={12} />
                        </Btn>
                        <Btn size="sm" variant="outline" onClick={() => openEdit(r)}>
                          {t('si.edit')}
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

      {/* Register modal */}
      <Modal
        open={regOpen}
        onClose={() => setRegOpen(false)}
        title={t('si.registerTitle')}
        footer={
          <div className="flex justify-end gap-2">
            <Btn variant="outline" onClick={() => setRegOpen(false)}>{t('si.cancel')}</Btn>
            <Btn onClick={submitRegister} disabled={busy}>{t('si.register')}</Btn>
          </div>
        }
      >
        <div className="space-y-3">
          <Field label={t('si.needProduct')}>
            <SelectInput value={regProductId} onChange={(e) => setRegProductId(e.target.value)}>
              <option value="">—</option>
              {products.map((p) => (
                <option key={p.id} value={p.id}>{p.name} ({p.serialCount})</option>
              ))}
            </SelectInput>
          </Field>
          <Field label="IMEI 1 *">
            <TextInput value={regImei1} onChange={(e) => setRegImei1(e.target.value)} placeholder="15-digit IMEI" />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="IMEI 2">
              <TextInput value={regImei2} onChange={(e) => setRegImei2(e.target.value)} />
            </Field>
            <Field label={t('si.colSerial')}>
              <TextInput value={regSerial} onChange={(e) => setRegSerial(e.target.value)} />
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('si.barcode')}>
              <TextInput value={regBarcode} onChange={(e) => setRegBarcode(e.target.value)} />
            </Field>
            <Field label={t('si.warranty')}>
              <TextInput type="number" min={0} value={regWarranty} onChange={(e) => setRegWarranty(e.target.value)} placeholder="12" />
            </Field>
          </div>
          <p className="text-xs text-[var(--psa-muted)]">{t('si.registerHint')}</p>
        </div>
      </Modal>

      {/* Edit modal */}
      <Modal
        open={!!editItem}
        onClose={() => setEditItem(null)}
        title={t('si.editTitle')}
        footer={
          <div className="flex justify-end gap-2">
            <Btn variant="outline" onClick={() => setEditItem(null)}>{t('si.cancel')}</Btn>
            <Btn onClick={submitEdit} disabled={busy}>{t('si.save')}</Btn>
          </div>
        }
      >
        <div className="space-y-3">
          <div className="rounded-xl border border-[var(--psa-border)] bg-[var(--psa-soft-slate)] px-3 py-2.5 flex items-center justify-between">
            <p className="text-sm font-semibold text-[var(--psa-ink)]">{editItem?.productName}</p>
            {editItem ? statusBadge(editItem.status) : null}
          </div>
          <Field label="IMEI 1 *">
            <TextInput value={editImei1} onChange={(e) => setEditImei1(e.target.value)} />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="IMEI 2">
              <TextInput value={editImei2} onChange={(e) => setEditImei2(e.target.value)} />
            </Field>
            <Field label={t('si.colSerial')}>
              <TextInput value={editSerial} onChange={(e) => setEditSerial(e.target.value)} />
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('si.barcode')}>
              <TextInput value={editBarcode} onChange={(e) => setEditBarcode(e.target.value)} />
            </Field>
            <Field label={t('si.warranty')}>
              <TextInput type="number" min={0} value={editWarranty} onChange={(e) => setEditWarranty(e.target.value)} />
            </Field>
          </div>
          <p className="text-xs text-[var(--psa-muted)]">{t('si.editHint')}</p>
        </div>
      </Modal>

      {/* Lifecycle history */}
      <Modal open={!!historyFor} onClose={() => setHistoryFor(null)} title={historyFor ? `IMEI ${historyFor.item.imei1}` : ''} wide>
        {historyFor && historyFor.rows.length === 0 ? (
          <p className="text-sm text-[var(--psa-muted)] py-6 text-center">{t('si.noHistory')}</p>
        ) : (
          <div className="divide-y divide-[var(--psa-border)] max-h-[60vh] overflow-y-auto">
            {historyFor?.rows.map((r) => (
              <div key={r.id} className="flex items-start justify-between gap-3 py-2.5">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <Badge tone={r.kind === 'exchange' ? 'orange' : 'amber'}>{r.number}</Badge>
                    <span className="text-sm font-semibold text-[var(--psa-ink)]">₹{Number(r.refundTotal || 0).toLocaleString('en-IN')}</span>
                  </div>
                  <p className="text-[11px] text-[var(--psa-muted)] mt-0.5">
                    {r.billNumber} · {(r.lines || []).map((l) => `${l.productName} ×${l.quantity} (${l.condition})`).join(', ')}
                  </p>
                </div>
                <span className="text-[11px] text-[var(--psa-faint)] shrink-0">{fmtDateTime(r.createdAt)}</span>
              </div>
            ))}
          </div>
        )}
      </Modal>
    </div>
  );
}
