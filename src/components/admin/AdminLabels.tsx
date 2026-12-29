'use client';

/**
 * Admin Label Printing Center (v2.71.0 — owner order: bring the Master PRD
 * Phase-3 label management INTO the admin panel).
 *
 * The phone app already had this (LabelsScreen, v2.65.0); the admin console
 * could only mint jobs indirectly (the receiving auto-label toggle in
 * AdminPurchases) but could not SEE or manage the queue. This section closes
 * that gap with the same two-tab layout and the same real services:
 *
 *  TAB 1 GENERATE   — product search → batch (copies per product), 6 size
 *                     presets + full custom geometry (clamped, localStorage-
 *                     persisted — SHARED with the app's screen), show-price /
 *                     show-shop toggles, live preview with the resolved code
 *                     format caption, thermal Test Print, A4 Sheet Print,
 *                     Download PDF, Save-as-Job (one job per product line,
 *                     quantity = copies, source manual).
 *
 *  OWNER RULE (v2.72.0): admin labels are BARCODE-FIRST — the generator must
 *  never render or mint a QR. A product with no printable barcode gets a
 *  CODE128 internal barcode minted (or its existing internal code is
 *  promoted to the primary barcode, so old QR stickers keep scanning).
 *  TAB 2 PRINT JOBS — the real `labelJobs` queue: status filter chips with
 *                     counts, per-job print (PDF FIRST — counters advance
 *                     only for labels that really came out), verify with
 *                     count, mark-applied, delete (jobs are operational work
 *                     items, tombstoned — never financial history), source
 *                     chips (From receiving · GRN · PO / Manual).
 *
 * ZERO schema change — DB_VERSION stays 17, every store row is produced by
 * the existing additive offline-service functions (label.print/verify/apply
 * keep their append-only audit trail). Printing never touches stock.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Tags, Printer, FileDown, CheckCircle2, ClipboardCheck, Trash2,
  Layers, Clock, ScanLine, X, Barcode, Plus, FlaskConical,
} from 'lucide-react';
import {
  listLabelJobsOffline, createLabelJobOffline, printLabelJobOffline,
  verifyLabelJobOffline, applyLabelJobOffline, deleteLabelJobOffline,
  getProductsOffline, getCategoriesOffline, listProductCodesOffline, addProductCodeOffline,
  updateProductOffline,
} from '@/lib/offline-service';
import {
  MAX_LABELS_PER_JOB, resolveLabelCodes, resolveBarcodeFormat, barcodeFormatLabel,
  barcodeDataUrlFmt, qrDataUrl, newInternalCode,
  getLabelCustomPref, setLabelCustomPref, getLabelShowPrice, setLabelShowPrice,
  getLabelShowShop, setLabelShowShop, printSingleLabelCard, printLabelSheet,
  downloadLabelPdf, sizeDims, LABEL_SIZES, type LabelCardSpec, type LabelSize,
} from '@/lib/label-service';
import { DEFAULT_USER_ID, getLocalUser } from '@/lib/local-auth';
import { useAdminStore } from '@/store/adminStore';
import { taf } from '@/lib/admin-i18n';
import { useAdminDataTick } from './useAdminData';
import {
  AdminCard, StatCard, PageHeader, Btn, TextInput, Field, Badge, Modal,
  EmptyState, Spinner, Toggle, adminToast, Th, Td, fmtDateTime, SelectInput,
} from './admin-ui';
import type { LabelCustomSize, LabelJob, Product, ProductCode, Category } from '@/lib/types';

type Tab = 'generate' | 'jobs';
type JobFilter = 'all' | 'pending' | 'printed' | 'verified' | 'applied';

/** Same batch cap as the app screen (v2.60 generator). */
const MAX_BATCH = 60;

interface BatchItem { product: Product; copies: number }

const SIZE_PRESETS: { key: LabelSize; nameKey: string }[] = [
  { key: 'small', nameKey: 'lb.sizeSmall' },
  { key: 'medium', nameKey: 'lb.sizeMedium' },
  { key: 'large', nameKey: 'lb.sizeLarge' },
  { key: 'narrow5025', nameKey: 'lb.sizeNarrow' },
  { key: 'square4030', nameKey: 'lb.sizeSquare' },
  { key: 'custom', nameKey: 'lb.sizeCustom' },
];

export default function AdminLabels() {
  const lang = useAdminStore((s) => s.language);
  const t = (k: string) => taf(k, lang, {});
  const tick = useAdminDataTick();

  // ── data ──
  const [products, setProducts] = useState<Product[]>([]);
  const [codes, setCodes] = useState<ProductCode[]>([]);
  const [jobs, setJobs] = useState<LabelJob[]>([]);
  const [shopName, setShopName] = useState('');
  const [loading, setLoading] = useState(true);

  // ── ui ──
  const [tab, setTab] = useState<Tab>('generate');

  // ── generator state ──
  const [search, setSearch] = useState('');
  const [batch, setBatch] = useState<BatchItem[]>([]);
  // v2.73.0 (owner order) — category-wise product add: '' = all categories
  const [cats, setCats] = useState<Category[]>([]);
  const [catSel, setCatSel] = useState('');
  const [size, setSize] = useState<LabelSize>('medium');
  const [custom, setCustom] = useState<LabelCustomSize>(getLabelCustomPref());
  const [showPrice, setShowPrice] = useState(getLabelShowPrice());
  const [showShop, setShowShop] = useState(getLabelShowShop());
  const [preview, setPreview] = useState<{ name: string; price?: number; code: string; kind: 'barcode' | 'qr'; fmt: string; img: string } | null>(null);
  const [genBusy, setGenBusy] = useState<'' | 'test' | 'sheet' | 'pdf' | 'save'>('');

  // ── jobs state ──
  const [jobFilter, setJobFilter] = useState<JobFilter>('all');
  const [jobSearch, setJobSearch] = useState('');
  const [printCounts, setPrintCounts] = useState<Record<string, string>>({});
  const [verifyCounts, setVerifyCounts] = useState<Record<string, string>>({});
  const [jobBusyId, setJobBusyId] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<LabelJob | null>(null);

  const imgCacheRef = useRef(new Map<string, string>());

  // ── load (same refresh contract as every admin section) ──
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const [prods, codeRows, jobRows, user, catRows] = await Promise.all([
          getProductsOffline(DEFAULT_USER_ID),
          listProductCodesOffline(DEFAULT_USER_ID),
          listLabelJobsOffline(DEFAULT_USER_ID),
          getLocalUser(DEFAULT_USER_ID),
          getCategoriesOffline(DEFAULT_USER_ID),
        ]);
        if (!alive) return;
        setProducts(prods);
        setCodes(codeRows);
        setJobs(jobRows);
        setShopName(user?.shopName || 'PS TELECOM');
        setCats(catRows);
      } catch {
        // transient IndexedDB hiccup — the tick bump retries
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => { alive = false; };
  }, [tick]);

  // ── code image cache ──
  const imageFor = useCallback(async (code: string, kind: 'barcode' | 'qr'): Promise<string> => {
    const key = `${kind}:${code}`;
    const hit = imgCacheRef.current.get(key);
    if (hit) return hit;
    const url = kind === 'qr' ? await qrDataUrl(code) : barcodeDataUrlFmt(code);
    imgCacheRef.current.set(key, url);
    return url;
  }, []);

  /**
   * Give a barcode-less product a printable BARCODE (owner rule v2.72.0 —
   * the admin generator never mints QR):
   *  - product already carries an internal code (old QR sticker) → that same
   *    value is promoted to the primary barcode (Product.barcode) — the old
   *    stickers keep scanning (code map + field match both still resolve);
   *  - otherwise a fresh internal code is minted straight into a 'barcode'
   *    ProductCode row (format CODE128) — addProductCodeOffline auto-fills
   *    the empty Product.barcode in the SAME transaction.
   *  The minted result is pushed back into `products` AND `batch` — a stale
   *  batch row used to re-mint a new code on every later action (duplicate
   *  code rows per product); that bug is closed here.
   */
  const mintInternalBarcode = useCallback(async (product: Product): Promise<Product> => {
    const promoted = (typeof product.internalCode === 'string' && product.internalCode.trim()) || '';
    let updated: Product;
    if (promoted) {
      await updateProductOffline(product.id, { userId: DEFAULT_USER_ID, barcode: promoted });
      updated = { ...product, barcode: promoted };
      adminToast(t('lb.barPromoted'));
    } else {
      const code = newInternalCode();
      await addProductCodeOffline({ userId: DEFAULT_USER_ID, productId: product.id, code, kind: 'barcode', format: 'CODE128' });
      updated = { ...product, barcode: code };
      adminToast(t('lb.barOk'));
    }
    setProducts((prev) => prev.map((p) => (p.id === product.id ? updated : p)));
    setBatch((prev) => prev.map((b) => (b.product.id === product.id ? { ...b, product: updated } : b)));
    return updated;
  }, [t]);

  /** Resolve the printable spec for a product — BARCODE-FIRST (owner rule):
   *  auto-mints a barcode when the product has none; QR is never rendered. */
  const ensureSpec = useCallback(async (product: Product, overrides?: { showPrice?: boolean; showShop?: boolean }): Promise<LabelCardSpec | null> => {
    let r = resolveLabelCodes(product, codes);
    if (!r.barcode) {
      product = await mintInternalBarcode(product);
      r = resolveLabelCodes(product, codes);
    }
    const code = r.barcode || '';
    if (!code) {
      adminToast(`${product.name || '-'}: ${t('lb.noCode')}`, 'err');
      return null;
    }
    const img = await imageFor(code, 'barcode');
    return {
      productName: product.name || '-',
      ...(overrides?.showPrice !== false && product.sellingPrice !== undefined ? { price: Number(product.sellingPrice) || 0 } : {}),
      code,
      kind: 'barcode',
      imageDataUrl: img,
      copies: 1,
    };
  }, [codes, imageFor, mintInternalBarcode, t]);

  // ── batch ops ──
  /**
   * v2.73.0 OWNER RULE ("eki product jeno bar bar label generate na hoy"):
   * a product that already has an OPEN label job (pending / printed /
   * verified — applied and deleted jobs do not block) is never generated
   * again. Every add path funnels through this guard, so the queue can never
   * stack duplicate job rows for the same product.
   */
  const hasOpenJob = useCallback(
    (productId: string) => jobs.some((j) => j.productId === productId && j.status !== 'applied'),
    [jobs]
  );

  const suggestions = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return [];
    return products
      .filter((p) =>
        (p.name || '').toLowerCase().includes(q) ||
        (p.boxNumber || '').toLowerCase().includes(q) ||
        (p.barcode || '').toLowerCase().includes(q) ||
        (p.sku || '').toLowerCase().includes(q))
      .filter((p) => !catSel || p.categoryId === catSel) // v2.73.0 — search respects the chosen category
      .filter((p) => !batch.some((b) => b.product.id === p.id))
      .filter((p) => !hasOpenJob(p.id)) // v2.73.0 — queued products never reappear as suggestions
      .slice(0, 8);
  }, [search, products, batch, catSel, hasOpenJob]);

  /** Products of the category picked in the category-wise add list. */
  const catProducts = useMemo(() => {
    if (!catSel) return [];
    return products.filter((p) => p.categoryId === catSel);
  }, [products, catSel]);

  const addToBatch = useCallback((p: Product) => {
    const queued = hasOpenJob(p.id);
    if (queued) {
      adminToast(taf('lb.alreadyQueued', lang, { name: p.name || '-' }), 'err');
      return;
    }
    setBatch((prev) => {
      if (prev.some((b) => b.product.id === p.id)) return prev;
      if (prev.length >= MAX_BATCH) {
        adminToast(t('lb.tooMany'), 'err');
        return prev;
      }
      return [...prev, { product: p, copies: 1 }];
    });
    adminToast(t('lb.added'));
    setSearch('');
  }, [t, lang, hasOpenJob]);

  const changeCopies = useCallback((productId: string, copies: number) => {
    const n = Math.max(1, Math.min(MAX_LABELS_PER_JOB, Math.floor(Number(copies) || 1)));
    setBatch((prev) => prev.map((b) => (b.product.id === productId ? { ...b, copies: n } : b)));
  }, []);

  // ── preview (first batch item — BARCODE-FIRST, owner rule) ──
  useEffect(() => {
    let alive = true;
    (async () => {
      const first = batch[0];
      if (!first) { setPreview(null); return; }
      const r = resolveLabelCodes(first.product, codes);
      const code = r.barcode || r.qr || '';
      if (!code) { setPreview(null); return; }
      try {
        const img = await imageFor(code, 'barcode');
        if (!alive) return;
        setPreview({
          name: first.product.name || '-',
          ...(first.product.sellingPrice !== undefined ? { price: Number(first.product.sellingPrice) || 0 } : {}),
          code,
          kind: 'barcode',
          fmt: barcodeFormatLabel(resolveBarcodeFormat(code)),
          img,
        });
      } catch { if (alive) setPreview(null); }
    })();
    return () => { alive = false; };
  }, [batch, codes, imageFor]);

  // ── size persistence (shared with the app screen via localStorage) ──
  const applySize = (s: LabelSize) => {
    setSize(s);
    try { localStorage.setItem('ps-label-size', s); } catch { /* private mode */ }
  };
  const applyCustom = (c: LabelCustomSize) => {
    setCustom(c);
    setLabelCustomPref(c);
  };

  const sheetOpts = () => ({
    shopName: shopName || 'PS TELECOM',
    lang,
    size,
    custom,
    showPrice,
    showShop,
  });

  const buildCards = useCallback(async (showPriceOpt: boolean, items?: BatchItem[]): Promise<LabelCardSpec[]> => {
    const list = items ?? batch;
    const specs: LabelCardSpec[] = [];
    for (const item of list) {
      const spec = await ensureSpec(item.product, { showPrice: showPriceOpt });
      if (!spec) return [];
      specs.push({ ...spec, copies: item.copies });
    }
    return specs;
  }, [batch, ensureSpec]);

  // ── generator actions ──
  const handleTestPrint = async () => {
    if (genBusy || batch.length === 0) return;
    setGenBusy('test');
    try {
      const cards = await buildCards(showPrice);
      if (cards.length === 0) return;
      printSingleLabelCard({ ...sheetOpts(), cards, filenameTitle: t('lb.testPrint') });
      adminToast(t('lb.testOk'));
    } catch (e) {
      adminToast((e as Error).message || t('lb.err'), 'err');
    } finally {
      setGenBusy('');
    }
  };

  const handleSheetPrint = async () => {
    if (genBusy || batch.length === 0) return;
    setGenBusy('sheet');
    try {
      const cards = await buildCards(showPrice);
      if (cards.length === 0) return;
      const res = printLabelSheet({ ...sheetOpts(), cards });
      adminToast(taf('lb.printQueued', lang, { n: res.printed }));
      if (res.skipped > 0) adminToast(taf('lb.pdfSkipped', lang, { n: res.skipped }), 'info');
    } catch (e) {
      adminToast((e as Error).message || t('lb.err'), 'err');
    } finally {
      setGenBusy('');
    }
  };

  const handleDownloadPdf = async () => {
    if (genBusy || batch.length === 0) return;
    setGenBusy('pdf');
    try {
      const cards = await buildCards(showPrice);
      if (cards.length === 0) return;
      const res = await downloadLabelPdf({ ...sheetOpts(), cards, filename: `labels-${batch.length}p-${Date.now()}.pdf` });
      adminToast(taf('lb.pdfOk', lang, { n: res.labels }));
      if (res.skipped > 0) adminToast(taf('lb.pdfSkipped', lang, { n: res.skipped }), 'info');
    } catch (e) {
      adminToast((e as Error).message || t('lb.err'), 'err');
    } finally {
      setGenBusy('');
    }
  };

  const handleSaveAsJob = async () => {
    if (genBusy || batch.length === 0) return;
    setGenBusy('save');
    try {
      // v2.73.0 OWNER DEDUPE RULE — final gate at save time: the queue may
      // have gained a job for one of these products since it was added to
      // the batch (receiving auto-jobs, another device). Queued products are
      // skipped, never saved twice.
      const saveItems = batch.filter((item) => !hasOpenJob(item.product.id));
      if (saveItems.length === 0) {
        adminToast(taf('lb.alreadyQueued', lang, { name: batch[0].product.name || '-' }), 'err');
        return;
      }
      if (saveItems.length < batch.length) {
        adminToast(taf('lb.alreadyQueued', lang, { name: batch[batch.length - 1].product.name || '-' }), 'err');
      }
      const cards = await buildCards(showPrice, saveItems);
      if (cards.length === 0) return;
      let saved = 0;
      for (const item of saveItems) {
        await createLabelJobOffline({
          userId: DEFAULT_USER_ID,
          productId: item.product.id,
          productName: item.product.name,
          quantity: item.copies,
          sizeKey: size,
          ...(size === 'custom' ? { custom } : {}),
          showPrice,
          showShop,
          sourceType: 'manual',
        });
        saved += 1;
      }
      adminToast(taf('lb.saveJobOk', lang, { n: saved }));
      setBatch([]);
      setTab('jobs');
      setJobFilter('all');
    } catch (e) {
      adminToast((e as Error).message || t('lb.err'), 'err');
    } finally {
      setGenBusy('');
    }
  };

  // ── job queue actions (PDF first — counters only for real output) ──
  const jobCounts = useMemo(() => {
    const c: Record<JobFilter, number> = { all: jobs.length, pending: 0, printed: 0, verified: 0, applied: 0 };
    for (const j of jobs) c[j.status] += 1;
    return c;
  }, [jobs]);

  const filteredJobs = useMemo(() => {
    const q = jobSearch.trim().toLowerCase();
    return jobs
      .filter((j) => (jobFilter === 'all' ? true : j.status === jobFilter))
      .filter((j) => !q ||
        String(j.productName || '').toLowerCase().includes(q) ||
        String(j.grnNumber || '').toLowerCase().includes(q) ||
        String(j.poNumber || '').toLowerCase().includes(q));
  }, [jobs, jobFilter, jobSearch]);

  const productFor = (job: LabelJob) => products.find((p) => p.id === job.productId);

  const handleJobPrint = async (job: LabelJob) => {
    if (jobBusyId) return;
    setJobBusyId(job.id);
    try {
      const product = productFor(job);
      if (!product) {
        adminToast(`${job.productName}: ${t('lb.noData')}`, 'err');
        return;
      }
      const spec = await ensureSpec(product, { showPrice: job.showPrice, showShop: job.showShop });
      if (!spec) return;
      const remaining = Math.max(1, job.quantity - job.printedCount);
      const raw = Number(printCounts[job.id]);
      const count = Number.isFinite(raw) && raw > 0
        ? Math.max(1, Math.min(MAX_LABELS_PER_JOB, Math.floor(raw)))
        : remaining;
      // PDF FIRST — the counter advances only for labels that really came out.
      await downloadLabelPdf({
        shopName: shopName || 'PS TELECOM',
        lang,
        cards: [{ ...spec, copies: count }],
        size: job.sizeKey,
        custom: job.custom ?? null,
        showPrice: job.showPrice,
        showShop: job.showShop,
        filename: `label-job-${job.quantity}x-${Date.now()}.pdf`,
      });
      const res = await printLabelJobOffline({ userId: DEFAULT_USER_ID, jobId: job.id, count, printedBy: shopName || 'admin' });
      adminToast(taf('lb.printOk', lang, { n: res.printedNow }));
    } catch (e) {
      adminToast((e as Error).message || t('lb.err'), 'err');
    } finally {
      setJobBusyId('');
    }
  };

  const handleJobVerify = async (job: LabelJob) => {
    if (jobBusyId) return;
    setJobBusyId(job.id);
    try {
      const remaining = Math.max(0, job.quantity - job.verifiedCount);
      const raw = Number(verifyCounts[job.id]);
      const count = Number.isFinite(raw) && raw > 0
        ? Math.floor(raw)
        : (remaining > 0 ? remaining : undefined);
      const res = await verifyLabelJobOffline({ userId: DEFAULT_USER_ID, jobId: job.id, count, verifiedBy: shopName || 'admin' });
      adminToast(taf('lb.verifyOk', lang, { n: res.verifiedNow }));
    } catch (e) {
      adminToast((e as Error).message || t('lb.err'), 'err');
    } finally {
      setJobBusyId('');
    }
  };

  const handleJobApply = async (job: LabelJob) => {
    if (jobBusyId) return;
    setJobBusyId(job.id);
    try {
      await applyLabelJobOffline({ userId: DEFAULT_USER_ID, jobId: job.id, appliedBy: shopName || 'admin' });
      adminToast(t('lb.appliedOk'));
    } catch (e) {
      adminToast((e as Error).message || t('lb.err'), 'err');
    } finally {
      setJobBusyId('');
    }
  };

  const handleJobDelete = async () => {
    if (!deleteTarget || jobBusyId) return;
    const target = deleteTarget;
    setDeleteTarget(null);
    setJobBusyId(target.id);
    try {
      await deleteLabelJobOffline({ userId: DEFAULT_USER_ID, jobId: target.id });
      adminToast(t('lb.deleteOk'));
    } catch (e) {
      adminToast((e as Error).message || t('lb.err'), 'err');
    } finally {
      setJobBusyId('');
    }
  };

  // ── render helpers ──
  const statusBadge = (s: LabelJob['status']) => (
    s === 'pending' ? <Badge tone="amber">{t('lb.statusPending')}</Badge>
      : s === 'printed' ? <Badge tone="orange">{t('lb.statusPrinted')}</Badge>
        : s === 'verified' ? <Badge tone="slate">{t('lb.statusVerified')}</Badge>
          : <Badge tone="green">{t('lb.statusApplied')}</Badge>
  );

  const sizeLabel = (j: LabelJob) => {
    if (j.sizeKey === 'custom' && j.custom) return `${t('lb.sizeCustom')} ${j.custom.wMm}×${j.custom.hMm}mm`;
    const d = LABEL_SIZES[j.sizeKey];
    return `${t(sizeLabelKey(j.sizeKey))} ${d.wMm}×${d.hMm}mm`;
  };

  const pendingCount = jobCounts.pending;
  const dims = sizeDims(size, custom);

  // ── render ──
  return (
    <div className="space-y-4">
      <PageHeader title={t('nav.labels')} sub={t('lb.sub')} />

      {/* stat strip */}
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-2.5 psa-fade-up">
        <StatCard icon={<Layers size={18} />} label={t('lb.statTotal')} value={jobCounts.all} tone="blue" onClick={() => { setTab('jobs'); setJobFilter('all'); }} />
        <StatCard icon={<Clock size={18} />} label={t('lb.statPending')} value={jobCounts.pending} tone="orange" onClick={() => { setTab('jobs'); setJobFilter('pending'); }} />
        <StatCard icon={<Printer size={18} />} label={t('lb.statPrinted')} value={jobCounts.printed} tone="amber" onClick={() => { setTab('jobs'); setJobFilter('printed'); }} />
        <StatCard icon={<ScanLine size={18} />} label={t('lb.statVerified')} value={jobCounts.verified} tone="green" onClick={() => { setTab('jobs'); setJobFilter('verified'); }} />
        <StatCard icon={<CheckCircle2 size={18} />} label={t('lb.statApplied')} value={jobCounts.applied} tone="slate" onClick={() => { setTab('jobs'); setJobFilter('applied'); }} />
      </div>

      {/* tabs */}
      <div className="flex items-center gap-2">
        <Btn variant={tab === 'generate' ? 'primary' : 'outline'} size="sm" onClick={() => setTab('generate')}>
          <Barcode size={14} /> {t('lb.tabGenerate')}
        </Btn>
        <Btn variant={tab === 'jobs' ? 'primary' : 'outline'} size="sm" onClick={() => setTab('jobs')}>
          <Tags size={14} /> {t('lb.tabJobs')}
          {pendingCount > 0 && (
            <span className="ml-1 inline-flex min-w-5 h-5 px-1 items-center justify-center rounded-full bg-[#F04458] text-white text-[10px] font-bold">{pendingCount}</span>
          )}
        </Btn>
      </div>

      {loading ? (
        <div className="py-10 flex justify-center"><Spinner /></div>
      ) : tab === 'generate' ? (
        /* ================= GENERATE TAB ================= */
        <div className="grid lg:grid-cols-2 gap-4 psa-fade-up">
          {/* product picker + batch */}
          <div className="space-y-4">
            <AdminCard title={t('lb.addProduct')}>
              <div className="relative">
                <TextInput
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder={t('lb.searchPh')}
                  aria-label={t('lb.searchPh')}
                />
                {suggestions.length > 0 && (
                  <div className="absolute z-20 mt-1 w-full rounded-xl border border-[var(--psa-border)] bg-[var(--psa-card)] shadow-lg overflow-hidden max-h-60 overflow-y-auto">
                    {suggestions.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => addToBatch(p)}
                        className="w-full flex items-center justify-between gap-3 px-3.5 py-2.5 text-left hover:bg-[var(--psa-hover2)]"
                      >
                        <span className="min-w-0">
                          <span className="block text-sm font-semibold text-[var(--psa-ink)] truncate">{p.name || '-'}</span>
                          <span className="block text-[11px] text-[var(--psa-faint)] truncate">
                            {[p.barcode, p.sku, p.boxNumber ? `Box ${p.boxNumber}` : ''].filter(Boolean).join(' · ') || '—'}
                          </span>
                        </span>
                        <Plus size={15} className="text-[#1769FF] shrink-0" />
                      </button>
                    ))}
                  </div>
                )}
              </div>
              {/* v2.73.0 (owner order) — category-wise product add: pick a
                  category, tap products straight from its list. Queued
                  products show "কিউতে আছে" and cannot be added again. */}
              <div className="mt-3 pt-3 border-t border-[var(--psa-line)]">
                <Field label={t('lb.pickCategory')}>
                  <SelectInput
                    value={catSel}
                    onChange={(e) => setCatSel(e.target.value)}
                    aria-label={t('lb.pickCategory')}
                  >
                    <option value="">{t('lb.catAll')}</option>
                    {cats.map((c) => (
                      <option key={c.id} value={c.id}>{c.name}</option>
                    ))}
                  </SelectInput>
                </Field>
                {catSel && (
                  <div className="mt-2.5 max-h-60 overflow-y-auto rounded-xl border border-[var(--psa-border)] divide-y divide-[var(--psa-line)]">
                    {catProducts.length === 0 ? (
                      <p className="px-3.5 py-4 text-center text-xs text-[var(--psa-muted)]">{t('lb.catNoProduct')}</p>
                    ) : (
                      catProducts.map((p) => {
                        const queued = hasOpenJob(p.id);
                        const inBatch = batch.some((b) => b.product.id === p.id);
                        return (
                          <button
                            key={p.id}
                            type="button"
                            disabled={queued || inBatch}
                            onClick={() => addToBatch(p)}
                            className="w-full flex items-center justify-between gap-3 px-3.5 py-2.5 text-left hover:bg-[var(--psa-hover2)] disabled:opacity-60 disabled:cursor-not-allowed"
                          >
                            <span className="min-w-0">
                              <span className="block text-sm font-semibold text-[var(--psa-ink)] truncate">{p.name || '-'}</span>
                              <span className="block text-[11px] text-[var(--psa-faint)] truncate">
                                {[p.barcode, p.sku, p.boxNumber ? `Box ${p.boxNumber}` : ''].filter(Boolean).join(' · ') || '—'}
                              </span>
                            </span>
                            {queued ? (
                              <Badge tone="amber">{t('lb.inQueue')}</Badge>
                            ) : inBatch ? (
                              <Badge tone="green">{t('lb.added')}</Badge>
                            ) : (
                              <Plus size={15} className="text-[#1769FF] shrink-0" />
                            )}
                          </button>
                        );
                      })
                    )}
                  </div>
                )}
              </div>
            </AdminCard>

            <AdminCard title={`${t('lb.batch')} · ${batch.length}`} action={<span className="text-[11px] text-[var(--psa-faint)]">{t('lb.copies')} → {t('lb.saveJob')}</span>}>
              {batch.length === 0 ? (
                <EmptyState icon={<Tags size={22} />} title={t('lb.empty')} />
              ) : (
                <div className="space-y-2">
                  {batch.map((b) => (
                    <div key={b.product.id} className="flex items-center gap-3 rounded-xl border border-[var(--psa-line)] px-3 py-2">
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-semibold text-[var(--psa-ink)] truncate">{b.product.name || '-'}</p>
                        <p className="text-[11px] text-[var(--psa-faint)] truncate">
                          {b.product.sellingPrice !== undefined ? `₹${Number(b.product.sellingPrice).toLocaleString('en-IN')}` : '—'}
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button type="button" aria-label="-1" onClick={() => changeCopies(b.product.id, b.copies - 1)}
                          className="w-7 h-7 rounded-lg border border-[var(--psa-field-border)] text-[var(--psa-sub)] font-bold hover:text-[#1769FF]">−</button>
                        <input
                          value={b.copies}
                          onChange={(e) => changeCopies(b.product.id, Number(e.target.value))}
                          inputMode="numeric"
                          aria-label={t('lb.copies')}
                          className="w-12 h-7 text-center text-sm font-bold rounded-lg border border-[var(--psa-field-border)] bg-[var(--psa-card)] text-[var(--psa-ink)] outline-none focus:border-[#258BFF]"
                        />
                        <button type="button" aria-label="+1" onClick={() => changeCopies(b.product.id, b.copies + 1)}
                          className="w-7 h-7 rounded-lg border border-[var(--psa-field-border)] text-[var(--psa-sub)] font-bold hover:text-[#1769FF]">+</button>
                      </div>
                      <button type="button" aria-label={t('lb.removed')} onClick={() => setBatch((prev) => prev.filter((x) => x.product.id !== b.product.id))}
                        className="w-7 h-7 rounded-lg text-[var(--psa-faint)] hover:text-[#F04458] hover:bg-[var(--psa-hover2)] flex items-center justify-center shrink-0">
                        <X size={15} />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </AdminCard>
          </div>

          {/* size + preview + actions */}
          <div className="space-y-4">
            <AdminCard title={t('lb.size')}>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {SIZE_PRESETS.map((s) => {
                  const d = LABEL_SIZES[s.key];
                  const active = size === s.key;
                  return (
                    <button
                      key={s.key}
                      type="button"
                      onClick={() => applySize(s.key)}
                      className={`rounded-xl border px-3 py-2.5 text-left transition-all ${active ? 'border-[#258BFF] bg-[var(--psa-soft-orange)]' : 'border-[var(--psa-field-border)] hover:border-[#258BFF]/40'}`}
                    >
                      <span className={`block text-xs font-bold ${active ? 'text-[#1769FF]' : 'text-[var(--psa-ink)]'}`}>{t(s.nameKey)}</span>
                      <span className="block text-[10px] text-[var(--psa-faint)] tabular-nums">
                        {s.key === 'custom' ? `${custom.wMm}×${custom.hMm}` : `${d.wMm}×${d.hMm}`}mm
                      </span>
                    </button>
                  );
                })}
              </div>
              {size === 'custom' && (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 mt-3 pt-3 border-t border-[var(--psa-line)]">
                  <Field label={t('lb.customW')}>
                    <TextInput type="number" min={15} max={210} value={custom.wMm}
                      onChange={(e) => applyCustom({ ...custom, wMm: Number(e.target.value) })} />
                  </Field>
                  <Field label={t('lb.customH')}>
                    <TextInput type="number" min={12} max={150} value={custom.hMm}
                      onChange={(e) => applyCustom({ ...custom, hMm: Number(e.target.value) })} />
                  </Field>
                  <Field label={t('lb.customMargin')}>
                    <TextInput type="number" min={0} max={20} value={custom.marginMm}
                      onChange={(e) => applyCustom({ ...custom, marginMm: Number(e.target.value) })} />
                  </Field>
                  <Field label={t('lb.customGap')}>
                    <TextInput type="number" min={0} max={10} value={custom.gapMm}
                      onChange={(e) => applyCustom({ ...custom, gapMm: Number(e.target.value) })} />
                  </Field>
                </div>
              )}
              <div className="flex flex-wrap items-center gap-5 mt-3 pt-3 border-t border-[var(--psa-line)]">
                <Toggle checked={showPrice} onChange={(v) => { setShowPrice(v); setLabelShowPrice(v); }} label={t('lb.showPrice')} />
                <Toggle checked={showShop} onChange={(v) => { setShowShop(v); setLabelShowShop(v); }} label={t('lb.showShop')} />
              </div>
            </AdminCard>

            <AdminCard title={t('lb.preview')}>
              {preview ? (
                <div className="flex flex-col sm:flex-row items-start gap-4">
                  <div className="bg-white border border-dotted border-gray-300 rounded-lg p-2 shrink-0" style={{ width: 190 }}>
                    {showShop && <p className="text-[8px] font-bold text-gray-500 truncate">{shopName || 'PS TELECOM'}</p>}
                    <p className="text-[10px] font-extrabold text-gray-900 truncate">{preview.name}</p>
                    <div className="flex items-center gap-1.5 mt-1">
                      <img src={preview.img} alt="label code" className={preview.kind === 'qr' ? 'h-12 w-auto' : 'h-12 w-2/3 object-contain'} />
                      <div className="text-right min-w-0 flex-1">
                        {showPrice && preview.price !== undefined && <p className="text-[11px] font-extrabold text-gray-900">₹{Number(preview.price).toLocaleString('en-IN')}</p>}
                        <p className="text-[8px] text-gray-500 truncate">{preview.code}</p>
                      </div>
                    </div>
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs text-[var(--psa-muted)]">{t('lb.format')}: <span className="font-bold text-[var(--psa-ink)]">{preview.fmt}</span></p>
                    <p className="text-xs text-[var(--psa-muted)] mt-1">
                      {t('lb.size')}: <span className="font-bold text-[var(--psa-ink)] tabular-nums">{dims.wMm}×{dims.hMm}mm</span>
                    </p>
                  </div>
                </div>
              ) : batch.length > 0 ? (
                <EmptyState icon={<Barcode size={22} />} title={t('lb.previewNoCode')} />
              ) : (
                <EmptyState icon={<Barcode size={22} />} title={t('lb.previewEmpty')} body={t('lb.empty')} />
              )}
            </AdminCard>

            <AdminCard>
              <div className="flex flex-wrap items-center gap-2">
                <Btn variant="soft" size="sm" disabled={!batch.length || !!genBusy} onClick={handleTestPrint}>
                  <FlaskConical size={14} /> {t('lb.testPrint')}
                </Btn>
                <Btn variant="outline" size="sm" disabled={!batch.length || !!genBusy} onClick={handleSheetPrint}>
                  <Printer size={14} /> {t('lb.sheetPrint')}
                </Btn>
                <Btn variant="outline" size="sm" disabled={!batch.length || !!genBusy} onClick={handleDownloadPdf}>
                  <FileDown size={14} /> {t('lb.pdf')}
                </Btn>
                <Btn variant="primary" size="sm" disabled={!batch.length || !!genBusy} onClick={handleSaveAsJob}>
                  <Tags size={14} /> {t('lb.saveJob')}
                </Btn>
                {genBusy && <Spinner className="!w-4 !h-4" />}
              </div>
            </AdminCard>
          </div>
        </div>
      ) : (
        /* ================= PRINT JOBS TAB ================= */
        <div className="space-y-3 psa-fade-up">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative grow max-w-xs">
              <TextInput value={jobSearch} onChange={(e) => setJobSearch(e.target.value)} placeholder={t('lb.searchJobs')} aria-label={t('lb.searchJobs')} />
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {(['all', 'pending', 'printed', 'verified', 'applied'] as JobFilter[]).map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => setJobFilter(f)}
                  className={`h-8 px-3 rounded-lg text-xs font-bold border transition-colors ${jobFilter === f ? 'border-[#258BFF] bg-[var(--psa-soft-orange)] text-[#1769FF]' : 'border-[var(--psa-field-border)] text-[var(--psa-sub)] hover:text-[#1769FF]'}`}
                >
                  {t(f === 'all' ? 'lb.filterAll' : `lb.status${f.charAt(0).toUpperCase()}${f.slice(1)}`)}
                  <span className="ml-1 tabular-nums">{jobCounts[f]}</span>
                </button>
              ))}
            </div>
          </div>

          <AdminCard bodyClass="!p-0 overflow-x-auto">
            {filteredJobs.length === 0 ? (
              <EmptyState icon={<Tags size={22} />} title={t('lb.jobsEmpty')} body={t('lb.jobsEmptyHint')} />
            ) : (
              <table className="w-full min-w-[900px]">
                <thead>
                  <tr>
                    <Th>{t('lb.colProduct')}</Th>
                    <Th>{t('lb.colSize')}</Th>
                    <Th>{t('lb.colQty')}</Th>
                    <Th>{t('lb.colProgress')}</Th>
                    <Th>{t('lb.colStatus')}</Th>
                    <Th>{t('lb.colLastPrint')}</Th>
                    <Th>{t('lb.colActions')}</Th>
                  </tr>
                </thead>
                <tbody>
                  {filteredJobs.map((j) => {
                    const remaining = Math.max(1, j.quantity - j.printedCount);
                    const printPct = Math.min(100, Math.round((j.printedCount / Math.max(1, j.quantity)) * 100));
                    const verifyPct = Math.min(100, Math.round((j.verifiedCount / Math.max(1, j.quantity)) * 100));
                    const busy = jobBusyId === j.id;
                    return (
                      <tr key={j.id} className={busy ? 'opacity-50' : ''}>
                        <Td>
                          <p className="font-semibold truncate max-w-[220px]">{j.productName}</p>
                          <p className="mt-0.5 flex items-center gap-1.5">
                            {j.sourceType === 'receiving' ? (
                              <>
                                <Badge tone="green">{t('lb.sourceReceiving')}</Badge>
                                <span className="text-[10px] text-[var(--psa-faint)] truncate max-w-[150px]">
                                  {[j.grnNumber, j.poNumber].filter(Boolean).join(' · ')}
                                </span>
                              </>
                            ) : (
                              <Badge tone="slate">{t('lb.sourceManual')}</Badge>
                            )}
                          </p>
                        </Td>
                        <Td><span className="text-xs tabular-nums whitespace-nowrap">{sizeLabel(j)}</span></Td>
                        <Td><span className="font-bold tabular-nums">{j.quantity}</span></Td>
                        <Td>
                          <div className="min-w-[130px] space-y-1">
                            <div className="flex items-center justify-between text-[10px] text-[var(--psa-muted)]">
                              <span>{t('lb.printed')}: {j.printedCount}/{j.quantity}</span>
                              <span>{t('lb.verified')}: {j.verifiedCount}/{j.quantity}</span>
                            </div>
                            <div className="h-1.5 rounded-full bg-[var(--psa-soft-slate)] overflow-hidden">
                              <div className="h-full rounded-full bg-[#258BFF]" style={{ width: `${printPct}%` }} />
                            </div>
                            <div className="h-1.5 rounded-full bg-[var(--psa-soft-slate)] overflow-hidden">
                              <div className="h-full rounded-full bg-[#10B981]" style={{ width: `${verifyPct}%` }} />
                            </div>
                          </div>
                        </Td>
                        <Td>{statusBadge(j.status)}</Td>
                        <Td><span className="text-xs text-[var(--psa-muted)] whitespace-nowrap">{j.lastPrintedAt ? fmtDateTime(j.lastPrintedAt) : '—'}</span></Td>
                        <Td>
                          <div className="flex flex-wrap items-center gap-1.5 min-w-[300px]">
                            <input
                              value={printCounts[j.id] ?? ''}
                              onChange={(e) => setPrintCounts((prev) => ({ ...prev, [j.id]: e.target.value }))}
                              placeholder={String(remaining)}
                              inputMode="numeric"
                              aria-label={t('lb.printN')}
                              className="w-14 h-8 text-center text-xs rounded-lg border border-[var(--psa-field-border)] bg-[var(--psa-card)] text-[var(--psa-ink)] outline-none focus:border-[#258BFF]"
                            />
                            <Btn variant="soft" size="sm" disabled={busy} onClick={() => void handleJobPrint(j)}>
                              <Printer size={13} /> {j.printedCount > 0 ? t('lb.reprint') : t('lb.print')}
                            </Btn>
                            <input
                              value={verifyCounts[j.id] ?? ''}
                              onChange={(e) => setVerifyCounts((prev) => ({ ...prev, [j.id]: e.target.value }))}
                              placeholder={String(Math.max(0, j.quantity - j.verifiedCount))}
                              inputMode="numeric"
                              aria-label={t('lb.verifyN')}
                              className="w-14 h-8 text-center text-xs rounded-lg border border-[var(--psa-field-border)] bg-[var(--psa-card)] text-[var(--psa-ink)] outline-none focus:border-[#258BFF]"
                            />
                            <Btn variant="outline" size="sm" disabled={busy || j.verifiedCount >= j.quantity} onClick={() => void handleJobVerify(j)}>
                              <ClipboardCheck size={13} /> {t('lb.verify')}
                            </Btn>
                            {j.status !== 'applied' && (
                              <Btn variant="green" size="sm" disabled={busy} onClick={() => void handleJobApply(j)}>
                                <CheckCircle2 size={13} /> {t('lb.markApplied')}
                              </Btn>
                            )}
                            <button
                              type="button"
                              aria-label={t('lb.delete')}
                              disabled={busy}
                              onClick={() => setDeleteTarget(j)}
                              className="w-8 h-8 rounded-lg text-[var(--psa-faint)] hover:text-[#F04458] hover:bg-[var(--psa-hover2)] flex items-center justify-center"
                            >
                              <Trash2 size={14} />
                            </button>
                          </div>
                        </Td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </AdminCard>
        </div>
      )}

      {/* delete confirm */}
      <Modal
        open={!!deleteTarget}
        onClose={() => setDeleteTarget(null)}
        title={t('lb.deleteQ')}
        footer={
          <>
            <Btn variant="outline" onClick={() => setDeleteTarget(null)}>{t('lb.cancel')}</Btn>
            <Btn variant="danger" onClick={() => void handleJobDelete()}>{t('lb.delete')}</Btn>
          </>
        }
      >
        <p className="text-sm text-[var(--psa-sub)]">
          {deleteTarget ? taf('lb.deleteWarn', lang, { name: deleteTarget.productName }) : ''}
        </p>
      </Modal>
    </div>
  );
}

/** Bengali/English/Hindi label for a size preset key (admin i18n). */
function sizeLabelKey(k: LabelJob['sizeKey']): string {
  switch (k) {
    case 'small': return 'lb.sizeSmall';
    case 'medium': return 'lb.sizeMedium';
    case 'large': return 'lb.sizeLarge';
    case 'narrow5025': return 'lb.sizeNarrow';
    case 'square4030': return 'lb.sizeSquare';
    default: return 'lb.sizeCustom';
  }
}
