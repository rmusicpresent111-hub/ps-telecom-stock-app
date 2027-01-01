'use client';

/**
 * Admin Bills — sales register table with search, date filter,
 * lifecycle status tabs (all / active / draft / cancelled), bill detail
 * dialog, mark-paid (full/partial), draft-confirm, bill-cancel and delete.
 *
 * Phase 8 (owner D7.2): fetches the FULL lifecycle ({ status: 'all' }) and
 * filters per tab; drafts and cancelled bills book no money — the StatCards
 * and the sold-products print ALWAYS run over ACTIVE bills (isActiveBill).
 * Cancel is offered only on NEW bills (billStatus present); legacy rows
 * (field undefined) keep the classic mark-paid + delete behavior.
 */

import { useEffect, useMemo, useState } from 'react';
import { Search, Trash2, Eye, BadgeIndianRupee, ReceiptText, Printer, Receipt, Check, Ban } from 'lucide-react';
import {
  getBillsOffline,
  markBillPaidOffline,
  deleteBillOffline,
  confirmDraftBillOffline,
  cancelBillOffline,
  isDraftBill,
  isCancelledBill,
  isActiveBill,
  getBillingSettingsOffline,
  localDateStr,
} from '@/lib/offline-service';
import { DEFAULT_USER_ID } from '@/lib/local-auth';
import { useAdminStore } from '@/store/adminStore';
import { ta, taf } from '@/lib/admin-i18n';
import type { BillingSettings } from '@/lib/types';
import { useAdminDataTick } from './useAdminData';
import {
  buildBillReceiptHtml,
  printBillReceipt,
  printSoldProductsReport,
} from './print';
import A4Preview from './A4SheetPreview';
import ThermalPrintModal from './ThermalPrintModal';
import {
  AdminCard,
  Badge,
  Btn,
  EmptyState,
  Field,
  Modal,
  PageHeader,
  SelectInput,
  StatCard,
  Td,
  TextInput,
  Th,
  adminToast,
  fmtMoney,
  fmtDate,
} from './admin-ui';
import type { Bill } from '@/lib/types';

type DateFilter = '' | 'today' | '7' | '30' | 'custom';
/** Phase 8 lifecycle tab — 'active' is the default so the register looks
 *  exactly like before until the owner goes hunting for drafts/cancelled. */
type BillTab = 'all' | 'active' | 'draft' | 'cancelled';

function rangeForFilter(f: DateFilter, cf: string, ct: string): { from?: string; to?: string } {
  const today = localDateStr();
  if (f === 'today') return { from: today, to: today };
  if (f === '7') {
    const d = new Date();
    d.setDate(d.getDate() - 6);
    return { from: localDateStr(d), to: today };
  }
  if (f === '30') {
    const d = new Date();
    d.setDate(d.getDate() - 29);
    return { from: localDateStr(d), to: today };
  }
  // v2.48.0 audit fix: with BOTH custom inputs cleared, `'' <= ''` was true
  // and the filter became { from: '', to: '' } → falsy → the service treated
  // it as no filter (all time) while the chip showed the custom label. Same
  // "empty now means today" rule AdminReports got in v2.47.
  if (f === 'custom') {
    const from = cf || today;
    const to = ct || today;
    return from <= to ? { from, to } : { from: to, to: from };
  }
  return {};
}

export default function AdminBills() {
  const lang = useAdminStore((s) => s.language);
  const t = (k: string) => ta(k, lang);
  const tf = (k: string, v: Record<string, string | number>) => taf(k, lang, v);
  const tick = useAdminDataTick();

  const [bills, setBills] = useState<Bill[]>([]);
  const [search, setSearch] = useState('');
  const [dueFilter, setDueFilter] = useState('');
  const [dateFilter, setDateFilter] = useState<DateFilter>('');
  const [customFrom, setCustomFrom] = useState(localDateStr(new Date(Date.now() - 29 * 86400000)));
  const [customTo, setCustomTo] = useState(localDateStr());
  const [busy, setBusy] = useState(false);
  const [billSettings, setBillSettings] = useState<BillingSettings | null>(null);
  const [detail, setDetail] = useState<Bill | null>(null);
  const [thermalFor, setThermalFor] = useState<Bill | null>(null);
  const [payModal, setPayModal] = useState<{ bill: Bill; partial: boolean; amount: string } | null>(null);
  const [deleting, setDeleting] = useState<Bill | null>(null);
  const [tab, setTab] = useState<BillTab>('active');
  const [confirming, setConfirming] = useState<Bill | null>(null);
  const [cancelling, setCancelling] = useState<{ bill: Bill; reason: string } | null>(null);

  const range = rangeForFilter(dateFilter, customFrom, customTo);

  // v2.80.0 perf — typing used to re-scan the WHOLE bills store per keystroke
  // (search was a fetch dependency). The fetch now runs on a 250 ms debounced
  // copy while the input itself stays instant.
  const [debouncedSearch, setDebouncedSearch] = useState('');
  useEffect(() => {
    const h = setTimeout(() => setDebouncedSearch(search), 250);
    return () => clearTimeout(h);
  }, [search]);

  useEffect(() => {
    let alive = true;
    (async () => {
      const rows = await getBillsOffline(DEFAULT_USER_ID, {
        search: debouncedSearch.trim() || undefined,
        from: range.from,
        to: range.to,
        // Phase 8 — the register manages the WHOLE lifecycle; the service's
        // 'active' default would hide drafts + cancelled rows entirely.
        status: 'all',
      });
      if (!alive) return;
      setBills(rows);
    })()
      // v2.54.0 audit — transient IndexedDB failure must not become an
      // unhandled rejection; the tick/focus bump retries.
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [tick, debouncedSearch, range.from, range.to]);

  // live bill settings → A4 invoice header / signature / terms
  useEffect(() => {
    let alive = true;
    getBillingSettingsOffline(DEFAULT_USER_ID)
      .then((s) => {
        if (alive) setBillSettings(s);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [tick]);

  const detailHtml = useMemo(
    () => (detail ? buildBillReceiptHtml(detail, lang, billSettings, { draft: isDraftBill(detail) }) : ''),
    [detail, lang, billSettings]
  );

  const tabRows = useMemo(() => {
    if (tab === 'draft') return bills.filter(isDraftBill);
    if (tab === 'cancelled') return bills.filter(isCancelledBill);
    if (tab === 'active') return bills.filter(isActiveBill);
    return bills;
  }, [bills, tab]);

  const tabCounts = useMemo(
    () => ({
      all: bills.length,
      active: bills.filter(isActiveBill).length,
      draft: bills.filter(isDraftBill).length,
      cancelled: bills.filter(isCancelledBill).length,
    }),
    [bills]
  );

  const shown = useMemo(
    () => (dueFilter === 'due' ? tabRows.filter((b) => (b.dueAmount || 0) > 0.009) : tabRows),
    [tabRows, dueFilter]
  );

  const totals = useMemo(() => {
    // Phase 8 — drafts/cancelled book NO money: the chips always describe the
    // active register, whichever lifecycle tab is on screen.
    const active = bills.filter(isActiveBill);
    const sales = active.reduce((s, b) => s + (b.total || 0), 0);
    // v2.55.0 audit — a negative dueAmount (pre-clamp legacy row) silently
    // deflated this chip below the dashboard's To Collect; clamp like
    // getDashboardOffline does so both surfaces agree on the same definition.
    const due = active.reduce((s, b) => s + Math.max(0, Number(b.dueAmount) || 0), 0);
    return { sales, due, count: active.length };
  }, [bills]);

  const methodBadge = (m: string) => {
    const map: Record<string, 'green' | 'orange' | 'amber' | 'red'> = {
      cash: 'green',
      upi: 'orange',
      card: 'amber',
      due: 'red',
    };
    const label = m === 'cash' ? t('c.cash') : m === 'upi' ? 'UPI' : m === 'card' ? t('c.card') : t('c.due');
    return <Badge tone={map[m] || 'slate'}>{label}</Badge>;
  };

  const statusBadge = (b: Bill) =>
    isDraftBill(b) ? (
      <Badge tone="amber">{t('bills.st.draft')}</Badge>
    ) : isCancelledBill(b) ? (
      <Badge tone="red">{t('bills.st.cancelled')}</Badge>
    ) : (
      <Badge tone="green">{t('bills.st.confirmed')}</Badge>
    );

  const doMarkPaid = async () => {
    if (!payModal) return;
    setBusy(true);
    try {
      const amount = payModal.partial ? Number(payModal.amount) : undefined;
      await markBillPaidOffline(payModal.bill.id, DEFAULT_USER_ID, amount);
      adminToast(t('bills.paidDone'));
      setPayModal(null);
    } catch (err) {
      adminToast((err as Error)?.message || t('c.error'), 'err');
    } finally {
      setBusy(false);
    }
  };

  const doDelete = async () => {
    if (!deleting) return;
    setBusy(true);
    try {
      await deleteBillOffline(deleting.id, DEFAULT_USER_ID);
      adminToast(t('c.deleted'));
      setDeleting(null);
    } catch (err) {
      adminToast((err as Error)?.message || t('c.error'), 'err');
    } finally {
      setBusy(false);
    }
  };

  // the offline-service fires notifyLocalDataChanged on success → the
  // useAdminDataTick hook re-fetches, so no manual refresh is needed here
  const doConfirmDraft = async () => {
    if (!confirming) return;
    setBusy(true);
    try {
      await confirmDraftBillOffline(confirming.id, DEFAULT_USER_ID, { actor: 'admin' });
      adminToast(t('bills.confirmedToast'));
      setConfirming(null);
    } catch (err) {
      adminToast((err as Error)?.message || t('c.error'), 'err');
    } finally {
      setBusy(false);
    }
  };

  const doCancelBill = async () => {
    if (!cancelling) return;
    setBusy(true);
    try {
      await cancelBillOffline(cancelling.bill.id, DEFAULT_USER_ID, {
        reason: cancelling.reason.trim() || undefined,
      });
      adminToast(t('bills.cancelledToast'));
      setCancelling(null);
    } catch (err) {
      adminToast((err as Error)?.message || t('c.error'), 'err');
    } finally {
      setBusy(false);
    }
  };

  /** Print / PDF — every sold product in the currently filtered register.
   *  Phase 8: only ACTIVE bills print — drafts book nothing and cancelled
   *  sales were reversed, so neither may appear in a money report. */
  const printSold = () => {
    const active = shown.filter(isActiveBill);
    if (active.length === 0) {
      adminToast(t('bills.noBillsPrint'), 'err');
      return;
    }
    void printSoldProductsReport(active, { from: range.from, to: range.to, lang });
  };

  const TAB_DEFS: Array<{ key: BillTab; label: string }> = [
    { key: 'all', label: t('bills.tab.all') },
    { key: 'active', label: t('bills.tab.active') },
    { key: 'draft', label: t('bills.tab.draft') },
    { key: 'cancelled', label: t('bills.tab.cancelled') },
  ];

  return (
    <div>
      <PageHeader
        title={t('bills.title')}
        action={
          <Btn variant="outline" onClick={printSold}>
            <Printer size={16} /> {t('bills.print')}
          </Btn>
        }
      />

      <div className="grid grid-cols-3 gap-3 mb-4">
        <StatCard icon={<ReceiptText size={18} />} label={t('bills.billNo')} value={totals.count} tone="orange" />
        <StatCard icon={<BadgeIndianRupee size={18} />} label={t('rep.totalSales')} value={fmtMoney(totals.sales)} tone="green" />
        <StatCard icon={<BadgeIndianRupee size={18} />} label={t('bills.due')} value={fmtMoney(totals.due)} tone="red" />
      </div>

      <AdminCard bodyClass="!p-0">
        <div className="flex flex-col sm:flex-row gap-2 p-4 border-b border-[var(--psa-border)]">
          <div className="relative grow">
            <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--psa-faint)]" />
            <TextInput value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t('bills.search')} className="!pl-9" />
          </div>
          <SelectInput value={dateFilter} onChange={(e) => setDateFilter(e.target.value as DateFilter)} className="sm:w-36">
            <option value="">{t('bills.allTime')}</option>
            <option value="today">{t('rep.today')}</option>
            <option value="7">{t('rep.week')}</option>
            <option value="30">{t('rep.month')}</option>
            <option value="custom">{t('rep.custom')}</option>
          </SelectInput>
          {dateFilter === 'custom' && (
            <>
              <TextInput type="date" value={customFrom} onChange={(e) => setCustomFrom(e.target.value)} className="sm:w-36" />
              <TextInput type="date" value={customTo} onChange={(e) => setCustomTo(e.target.value)} className="sm:w-36" />
            </>
          )}
          <SelectInput value={dueFilter} onChange={(e) => setDueFilter(e.target.value)} className="sm:w-44">
            <option value="">{t('bills.allTime')}</option>
            <option value="due">{t('bills.due')} — {t('c.all')}</option>
          </SelectInput>
        </div>

        {/* Phase 8 — lifecycle tabs; date + search + due filters still apply
         *  inside whichever tab is selected. Counts make stray drafts findable. */}
        <div className="flex items-center gap-1.5 px-4 py-2.5 border-b border-[var(--psa-border)] overflow-x-auto">
          {TAB_DEFS.map(({ key, label }) => (
            <button
              key={key}
              type="button"
              onClick={() => setTab(key)}
              className={`h-8 shrink-0 px-3 rounded-full text-xs font-semibold border transition-colors inline-flex items-center gap-1.5 ${
                tab === key
                  ? 'bg-[#1769FF] border-[#1769FF] text-white'
                  : 'border-[var(--psa-field-border)] text-[var(--psa-muted)] hover:bg-[var(--psa-hover)] hover:text-[var(--psa-ink)]'
              }`}
            >
              {label}
              <span className={`tabular-nums ${tab === key ? 'opacity-80' : 'opacity-50'}`}>{tabCounts[key]}</span>
            </button>
          ))}
        </div>

        {shown.length === 0 ? (
          <EmptyState icon={<ReceiptText size={22} />} title={t('bills.noBills')} />
        ) : (
          <div className="overflow-x-auto max-h-[62vh] overflow-y-auto">
            <table className="w-full min-w-[800px]">
              <thead className="bg-[var(--psa-hover)] sticky top-0 z-10">
                <tr>
                  <Th>{t('bills.billNo')}</Th>
                  <Th>{t('exp.date')}</Th>
                  <Th>{t('bills.customer')}</Th>
                  <Th className="text-right">{t('bills.total')}</Th>
                  <Th className="text-right">{t('bills.paid')}</Th>
                  <Th className="text-right">{t('bills.due')}</Th>
                  <Th>{t('bills.method')}</Th>
                  <Th>{t('bills.status')}</Th>
                  <Th className="text-right">{t('c.edit')}</Th>
                </tr>
              </thead>
              <tbody>
                {shown.map((b) => (
                  <tr key={b.id} className="hover:bg-[var(--psa-row-hover)] transition-colors">
                    <Td className="font-semibold">{b.billNumber || '—'}</Td>
                    <Td className="text-[var(--psa-muted)] whitespace-nowrap">{fmtDate(b.date)}</Td>
                    <Td>
                      <div className="font-medium truncate max-w-40">{b.customerName || t('due.walkIn')}</div>
                      {b.customerMobile && <div className="text-[11px] text-[var(--psa-faint)]">{b.customerMobile}</div>}
                    </Td>
                    <Td className="text-right tabular-nums font-semibold">{fmtMoney(b.total)}</Td>
                    <Td className="text-right tabular-nums text-[#10B981]">{fmtMoney(b.paidAmount)}</Td>
                    <Td className="text-right tabular-nums">
                      {(b.dueAmount || 0) > 0.009 ? (
                        <span className="text-[#F04458] font-semibold">{fmtMoney(b.dueAmount)}</span>
                      ) : (
                        <span className="text-[var(--psa-faint)]">—</span>
                      )}
                    </Td>
                    <Td>{methodBadge(b.paymentMethod)}</Td>
                    <Td>{statusBadge(b)}</Td>
                    <Td>
                      <div className="flex items-center justify-end gap-1">
                        <button
                          onClick={() => setDetail(b)}
                          title={t('bills.items')}
                          className="w-8 h-8 rounded-lg flex items-center justify-center text-[var(--psa-muted)] hover:bg-[var(--psa-hover2)]"
                        >
                          <Eye size={15} />
                        </button>
                        {/* mark-paid only for ACTIVE rows — drafts/cancelled are
                         *  rejected by markBillPaidOffline anyway (it throws) */}
                        {(b.dueAmount || 0) > 0.009 && isActiveBill(b) && (
                          <button
                            onClick={() => setPayModal({ bill: b, partial: false, amount: '' })}
                            title={t('bills.markPaid')}
                            className="h-8 px-2.5 rounded-lg flex items-center gap-1 text-xs font-semibold text-[#10B981] hover:bg-[var(--psa-soft-green)]"
                          >
                            <BadgeIndianRupee size={13} /> {t('bills.markPaid')}
                          </button>
                        )}
                        {isDraftBill(b) && (
                          <button
                            onClick={() => setConfirming(b)}
                            title={t('c.confirm')}
                            className="h-8 px-2.5 rounded-lg flex items-center gap-1 text-xs font-semibold text-[#10B981] hover:bg-[var(--psa-soft-green)]"
                          >
                            <Check size={13} /> {t('c.confirm')}
                          </button>
                        )}
                        {/* cancel ONLY on lifecycle-tagged rows: drafts and
                         *  confirmed new bills. Legacy rows (billStatus
                         *  undefined) and cancelled rows never offer it. */}
                        {(isDraftBill(b) || b.billStatus === 'confirmed') && (
                          <button
                            onClick={() => setCancelling({ bill: b, reason: '' })}
                            title={t('c.cancel')}
                            className="w-8 h-8 rounded-lg flex items-center justify-center text-[#FF9B35] hover:bg-[var(--psa-soft-amber)]"
                          >
                            <Ban size={14} />
                          </button>
                        )}
                        <button
                          onClick={() => setDeleting(b)}
                          title={t('c.delete')}
                          className="w-8 h-8 rounded-lg flex items-center justify-center text-[#F04458] hover:bg-[var(--psa-soft-red)]"
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </Td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </AdminCard>

      {/* bill detail */}
      <Modal
        open={!!detail}
        onClose={() => setDetail(null)}
        title={`${detail?.billNumber || ''} · ${detail?.customerName || t('due.walkIn')}`}
        wide
        footer={
          detail && (
            <>
              <Btn variant="outline" onClick={() => setDetail(null)}>
                {t('c.close')}
              </Btn>
              <Btn variant="outline" onClick={() => setThermalFor(detail)}>
                <Receipt size={15} /> {t('bills.thermalPrint')}
              </Btn>
              <Btn
                onClick={() => {
                  if (!detail) return;
                  const draft = isDraftBill(detail);
                  // informational (not an error): the owner must know the
                  // printout carries the DRAFT watermark before it starts
                  if (draft) adminToast(t('bills.draftPrintBlocked'), 'info');
                  // cancelled bills print CLEAN — historical documents
                  void printBillReceipt(detail, lang, { draft });
                }}
              >
                <Printer size={15} /> {t('qsell.printReceipt')}
              </Btn>
            </>
          )
        }
      >
        {detail && detailHtml && (
          <div>
            {isDraftBill(detail) && (
              <div className="mb-3 rounded-lg bg-[var(--psa-soft-amber)] text-[#FF9B35] text-xs font-semibold px-3 py-2.5">
                {t('bills.draftBanner')}
              </div>
            )}
            {isCancelledBill(detail) && (
              <div className="mb-3 rounded-lg bg-[var(--psa-soft-red)] text-[#F04458] text-xs font-semibold px-3 py-2.5">
                {t('bills.cancelledBanner')}
                {detail.cancelReason ? ` · ${detail.cancelReason}` : ''}
              </div>
            )}
            {/* the bill, exactly as it prints on A4 (drafts show the watermark) */}
            <A4Preview html={detailHtml} ariaLabel={detail.billNumber || 'bill'} />
          </div>
        )}
      </Modal>

      {/* thermal print chooser (desktop: USB serial / system dialog) */}
      <ThermalPrintModal
        bill={thermalFor}
        settings={billSettings}
        onClose={() => setThermalFor(null)}
        onSettingsChanged={(s) => setBillSettings(s)}
      />

      {/* mark paid */}
      <Modal
        open={!!payModal}
        onClose={() => setPayModal(null)}
        title={t('bills.markPaid')}
        footer={
          <>
            <Btn variant="outline" onClick={() => setPayModal(null)}>
              {t('c.cancel')}
            </Btn>
            <Btn variant="green" onClick={doMarkPaid} disabled={busy}>
              {t('c.confirm')}
            </Btn>
          </>
        }
      >
        {payModal && (
          <div className="space-y-3.5">
            <p className="text-sm text-[var(--psa-sub)]">
              {payModal.bill.billNumber} · {payModal.bill.customerName || t('due.walkIn')} —{' '}
              <b>{fmtMoney(payModal.bill.dueAmount)}</b>
            </p>
            {!payModal.partial ? (
              <p className="text-xs text-[var(--psa-muted)] bg-[var(--psa-soft-green)] rounded-lg p-3">
                {tf('bills.markPaidFull', { amount: fmtMoney(payModal.bill.dueAmount) })}
              </p>
            ) : (
              <Field label={tf('bills.markPaidPartial', { amount: fmtMoney(payModal.bill.dueAmount) })}>
                <TextInput
                  type="number"
                  min="0"
                  value={payModal.amount}
                  onChange={(e) => setPayModal({ ...payModal, amount: e.target.value })}
                  autoFocus
                />
              </Field>
            )}
            <div className="flex gap-2">
              <Btn
                size="sm"
                variant={payModal.partial ? 'outline' : 'green'}
                onClick={() => setPayModal({ ...payModal, partial: false })}
              >
                {t('c.all')}
              </Btn>
              <Btn
                size="sm"
                variant={payModal.partial ? 'green' : 'outline'}
                onClick={() => setPayModal({ ...payModal, partial: true, amount: '' })}
              >
                {t('bills.partial')}
              </Btn>
            </div>
          </div>
        )}
      </Modal>

      {/* delete confirm */}
      <Modal
        open={!!deleting}
        onClose={() => setDeleting(null)}
        title={t('bills.confirmDelete')}
        footer={
          <>
            <Btn variant="outline" onClick={() => setDeleting(null)}>
              {t('c.cancel')}
            </Btn>
            <Btn variant="danger" onClick={doDelete} disabled={busy}>
              {t('c.delete')}
            </Btn>
          </>
        }
      >
        <p className="text-sm text-[var(--psa-sub)]">
          <b>{deleting?.billNumber}</b> · {deleting?.customerName || t('due.walkIn')} — {fmtMoney(deleting?.total || 0)}
        </p>
      </Modal>

      {/* confirm draft (Phase 8) — the service re-validates stock here */}
      <Modal
        open={!!confirming}
        onClose={() => setConfirming(null)}
        title={t('bills.confirmDraftTitle')}
        footer={
          <>
            <Btn variant="outline" onClick={() => setConfirming(null)}>
              {t('c.cancel')}
            </Btn>
            <Btn variant="green" onClick={doConfirmDraft} disabled={busy}>
              <Check size={15} /> {t('c.confirm')}
            </Btn>
          </>
        }
      >
        <p className="text-sm text-[var(--psa-sub)]">
          <b>{confirming?.billNumber}</b> · {confirming?.customerName || t('due.walkIn')} — {fmtMoney(confirming?.total || 0)}
        </p>
        <p className="text-xs text-[var(--psa-muted)] bg-[var(--psa-soft-green)] rounded-lg p-3 mt-3">
          {t('bills.confirmDraftMsg')}
        </p>
      </Modal>

      {/* cancel bill (Phase 8) — reverses the sale, restocks the goods,
       *  keeps the bill row as history (service refuses legacy rows) */}
      <Modal
        open={!!cancelling}
        onClose={() => setCancelling(null)}
        title={t('bills.cancelTitle')}
        footer={
          <>
            <Btn variant="outline" onClick={() => setCancelling(null)}>
              {t('c.cancel')}
            </Btn>
            <Btn variant="danger" onClick={doCancelBill} disabled={busy}>
              {t('c.confirm')}
            </Btn>
          </>
        }
      >
        {cancelling && (
          <div className="space-y-3">
            <p className="text-sm text-[var(--psa-sub)]">
              <b>{cancelling.bill.billNumber}</b> · {cancelling.bill.customerName || t('due.walkIn')} —{' '}
              {fmtMoney(cancelling.bill.total || 0)}
            </p>
            <p className="text-xs text-[var(--psa-muted)] bg-[var(--psa-soft-red)] rounded-lg p-3">
              {t('bills.cancelMsg')}
            </p>
            <TextInput
              value={cancelling.reason}
              onChange={(e) => setCancelling({ ...cancelling, reason: e.target.value })}
              placeholder={t('bills.cancelReason')}
              autoFocus
            />
          </div>
        )}
      </Modal>
    </div>
  );
}
