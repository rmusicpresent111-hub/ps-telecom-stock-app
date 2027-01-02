'use client';

/**
 * Label Printing Center (v2.65.0 — Master PRD Phase 3)
 *
 * Two tabs:
 *  1. GENERATE (v2.60 generator, extended): Code128/EAN-13/EAN-8/UPC-A/QR
 *     labels + A4 print sheet + bulk PDF + NEW size presets (50×25, 40×30)
 *     + custom w/h/margin/gap + thermal-sized single test print + save the
 *     batch as print jobs.
 *  2. PRINT JOBS: the PRD job queue — pending → printed → verified →
 *     applied; print all/selected/single (count input), reprint, verification
 *     counters, mark-applied, delete. Auto-created from goods receiving
 *     (receipt.autoLabelJobs) or saved from the generator.
 *
 * Printing NEVER touches stock — job actions only mutate job counters.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { useAppStore } from '@/store/appStore';
import { t } from '@/lib/i18n';
import { LabelJob, Product, ProductCode } from '@/lib/types';
import {
  getProductsOffline,
  listProductCodesOffline,
  addProductCodeOffline,
  updateProductOffline,
  createLabelJobOffline,
  listLabelJobsOffline,
  printLabelJobOffline,
  verifyLabelJobOffline,
  applyLabelJobOffline,
  deleteLabelJobOffline,
  bumpLabelGeneratedOffline,
} from '@/lib/offline-service';
import {
  LabelSize,
  LABEL_SIZES,
  labelGrid,
  resolveLabelCodes,
  hasAnyLabelCode,
  newInternalCode,
  barcodeDataUrlFmt,
  resolveBarcodeFormat,
  barcodeFormatLabel,
  qrDataUrl,
  printLabelSheet,
  printSingleLabelCard,
  downloadLabelPdf,
  LabelCardSpec,
  MAX_LABELS_PER_JOB,
  getLabelSizePref,
  setLabelSizePref,
  getLabelCustomPref,
  setLabelCustomPref,
  getLabelShowPrice,
  setLabelShowPrice,
  getLabelShowShop,
  setLabelShowShop,
  clampCustomSize,
  type LabelCustomSize,
} from '@/lib/label-service';
import { registerBackModal } from '@/lib/modal-back';
import {
  ArrowLeft, Tags, Search, Plus, Minus, X, QrCode, Barcode,
  Printer, FileDown, Loader2, Package, Copy, Eye, ClipboardList,
  BadgeCheck, Truck, Trash2, CheckCheck, Layers,
} from 'lucide-react';
import { toast } from 'sonner';

interface BatchItem {
  product: Product;
  copies: number;
}

const MAX_BATCH = 60;
// v2.81.0 — incremental label generation: per-item copies cap widened 99→999
// (a high-stock product defaults to its full remaining quantity; the
// Save-as-Job path chunks at the existing 200/job cap). Remaining-to-generate
// = good stock − stickers already generated. Printing counts; stock untouched.
const MAX_ITEM_COPIES = 999;
const remainingOf = (p: Product): number =>
  Math.max(0, Math.floor(p.quantity || 0) - Math.floor(p.labelsGenerated || 0));
const clampCopies = (n: number): number => Math.max(1, Math.min(MAX_ITEM_COPIES, Math.floor(Number(n)) || 1));

type Tab = 'generate' | 'jobs';
type JobFilter = 'all' | LabelJob['status'];

const JOB_FILTERS: JobFilter[] = ['all', 'pending', 'printed', 'verified', 'applied'];

const GEN_SIZES: LabelSize[] = ['narrow5025', 'square4030', 'medium', 'small', 'large', 'custom'];

export default function LabelsScreen() {
  const user = useAppStore(s => s.user);
  const language = useAppStore(s => s.language);
  const shopName = useAppStore(s => s.shopName);
  const goBack = useAppStore(s => s.goBack);
  const labelPrefillProductId = useAppStore(s => s.labelPrefillProductId);
  const setLabelPrefillProductId = useAppStore(s => s.setLabelPrefillProductId);
  const setSelectedProductId = useAppStore(s => s.setSelectedProductId);
  const navigateTo = useAppStore(s => s.navigateTo);

  const [tab, setTab] = useState<Tab>('generate');

  // ---------- shared data ----------
  const [products, setProducts] = useState<Product[]>([]);
  const [codes, setCodes] = useState<ProductCode[]>([]);
  const [loading, setLoading] = useState(true);

  // ---------- generate tab state ----------
  const [batch, setBatch] = useState<BatchItem[]>([]);
  const [search, setSearch] = useState('');
  const [size, setSize] = useState<LabelSize>('medium');
  const [custom, setCustom] = useState<LabelCustomSize>(getLabelCustomPref());
  const [showPrice, setShowPrice] = useState(true);
  const [showShop, setShowShop] = useState(true);
  const [busy, setBusy] = useState<'print' | 'pdf' | 'test' | 'savejob' | null>(null);
  const [genBusyId, setGenBusyId] = useState<string | null>(null);
  const [preview, setPreview] = useState<{ name: string; price?: number; code: string; kind: 'barcode' | 'qr'; fmt: string; img: string } | null>(null);

  // ---------- jobs tab state ----------
  const [jobs, setJobs] = useState<LabelJob[]>([]);
  const [jobFilter, setJobFilter] = useState<JobFilter>('all');
  const [printCounts, setPrintCounts] = useState<Record<string, string>>({});
  const [verifyCounts, setVerifyCounts] = useState<Record<string, string>>({});
  const [jobBusyId, setJobBusyId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<LabelJob | null>(null);

  // Ref mirror so the prefill effect runs once after data loads.
  const prefillConsumedRef = useRef(false);

  const labels = useMemo(() => ({
    title: t('labels', language),
    subtitle: t('labelsDesc', language),
    searchPh: t('labelsSearchPh', language),
    batch: t('labelsBatch', language),
    copies: t('labelsCopies', language),
    stock: t('labelsStock', language),
    remaining: t('labelsRemaining', language),
    printedBefore: t('labelsPrintedBefore', language),
    allDone: t('labelsAllDone', language),
    size: t('labelsSize', language),
    sizeSmall: t('labelsSizeSmall', language),
    sizeMedium: t('labelsSizeMedium', language),
    sizeLarge: t('labelsSizeLarge', language),
    showPrice: t('labelsShowPrice', language),
    showShop: t('labelsShowShop', language),
    print: t('labelsPrint', language),
    pdf: t('labelsPdf', language),
    empty: t('labelsEmpty', language),
    emptyHint: t('labelsEmptyHint', language),
    noCode: t('labelsNoCode', language),
    genQr: t('labelsGenQr', language),
    added: t('labelsAdded', language),
    removed: t('labelsRemoved', language),
    qrOk: t('labelsQrOk', language),
    printOk: t('labelsPrintOk', language),
    pdfOk: t('labelsPdfOk', language),
    preparing: t('labelsPreparing', language),
    barcode: t('labelsCodeBarcode', language),
    qr: t('labelsCodeQr', language),
    total: t('labelsTotal', language),
    tooMany: t('labelsTooMany', language),
    skipped: t('labelsSkipped', language),
    error: t('error', language),
    noData: t('noData', language),
    loading: t('loading', language),
    save: t('save', language),
    // Phase 3
    tabGenerate: t('labelsTabGenerate', language),
    tabJobs: t('labelsTabJobs', language),
    ljNew: t('ljNew', language),
    ljEmpty: t('ljEmpty', language),
    ljEmptyHint: t('ljEmptyHint', language),
    ljQty: t('ljQty', language),
    ljPrinted: t('ljPrinted', language),
    ljVerified: t('ljVerified', language),
    ljPrint: t('ljPrint', language),
    ljReprint: t('ljReprint', language),
    ljVerify: t('ljVerify', language),
    ljMarkApplied: t('ljMarkApplied', language),
    ljApplied: t('ljApplied', language),
    ljDelete: t('ljDelete', language),
    ljAll: t('ljAll', language),
    ljPending: t('ljPending', language),
    ljFromReceiving: t('ljFromReceiving', language),
    ljManual: t('ljManual', language),
    ljPrintOk: t('ljPrintOk', language),
    ljVerifyOk: t('ljVerifyOk', language),
    ljAppliedOk: t('ljAppliedOk', language),
    ljDeleteOk: t('ljDeleteOk', language),
    ljSizeNarrow: t('ljSizeNarrow', language),
    ljSizeSquare: t('ljSizeSquare', language),
    ljSizeCustom: t('ljSizeCustom', language),
    ljCustomW: t('ljCustomW', language),
    ljCustomH: t('ljCustomH', language),
    ljCustomMargin: t('ljCustomMargin', language),
    ljCustomGap: t('ljCustomGap', language),
    ljTestPrint: t('ljTestPrint', language),
    ljTestOk: t('ljTestOk', language),
    ljSaveAsJob: t('ljSaveAsJob', language),
    ljSaveJobOk: t('ljSaveJobOk', language),
    ljFormat: t('ljFormat', language),
  }), [language]);

  // ---------- data load ----------
  const loadData = useCallback(async () => {
    if (!user?.id) return;
    try {
      const [prods, codeRows, jobRows] = await Promise.all([
        getProductsOffline(user.id),
        listProductCodesOffline(user.id),
        listLabelJobsOffline(user.id),
      ]);
      const list = Array.isArray(prods) ? prods : [];
      // Archived products never get stickers (PRD §"productStatus" semantics).
      setProducts(list.filter((p) => (p.status ?? 'active') === 'active'));
      setCodes(Array.isArray(codeRows) ? codeRows : []);
      setJobs(Array.isArray(jobRows) ? jobRows : []);
    } catch {
      toast.error(labels.error);
    } finally {
      setLoading(false);
    }
  }, [user?.id, labels.error]);

  useEffect(() => {
    void loadData();
    setSize(getLabelSizePref());
    setCustom(getLabelCustomPref());
    setShowPrice(getLabelShowPrice());
    setShowShop(getLabelShowShop());
  }, [user?.id]);

  // Hardware/browser back closes the delete dialog instead of navigating away
  useEffect(() => {
    if (!deleteTarget) return;
    const close = () => setDeleteTarget(null);
    return registerBackModal(close);
  }, [deleteTarget]);

  // ---------- prefill (from ProductDetail "Print Label") ----------
  useEffect(() => {
    if (prefillConsumedRef.current || loading) return;
    prefillConsumedRef.current = true;
    if (labelPrefillProductId) {
      setLabelPrefillProductId(null);
      setTab('generate');
      setBatch((prev) => {
        if (prev.some((b) => b.product.id === labelPrefillProductId)) return prev;
        const p = products.find((x) => x.id === labelPrefillProductId);
        return p ? [...prev, { product: p, copies: clampCopies(remainingOf(p)) }] : prev;
      });
    }
    // products intentionally read once here — the effect consumes the handoff
  }, [loading, products, labelPrefillProductId, setLabelPrefillProductId]);

  // ---------- batch ops ----------
  const addToBatch = useCallback((p: Product) => {
    setBatch((prev) => {
      if (prev.some((b) => b.product.id === p.id)) return prev;
      if (prev.length >= MAX_BATCH) {
        toast.error(labels.tooMany);
        return prev;
      }
      return [...prev, { product: p, copies: clampCopies(remainingOf(p)) }];
    });
    toast.success(labels.added);
    setSearch('');
  }, [labels.added, labels.tooMany]);

  const removeFromBatch = useCallback((productId: string) => {
    setBatch((prev) => prev.filter((b) => b.product.id !== productId));
    toast.success(labels.removed);
  }, [labels.removed]);

  const changeCopies = useCallback((productId: string, delta: number) => {
    setBatch((prev) => prev.map((b) =>
      b.product.id === productId
        ? { ...b, copies: clampCopies(b.copies + delta) }
        : b,
    ));
  }, []);

  // v2.81.0 — keep batch cards in sync with freshly loaded products so the
  // stock / already-printed / remaining counters stay truthful after a print
  // bump or a stock edit (the product objects themselves are replaced, the
  // chosen copies never move).
  useEffect(() => {
    setBatch((prev) => {
      if (prev.length === 0) return prev;
      let changed = false;
      const next = prev.map((b) => {
        const fresh = products.find((p) => p.id === b.product.id);
        if (fresh && fresh !== b.product) { changed = true; return { ...b, product: fresh }; }
        return b;
      });
      return changed ? next : prev;
    });
  }, [products]);

  // ---------- internal QR generation (no-code products) ----------
  const generateQr = useCallback(async (productId: string, silent = false) => {
    if (!user?.id) return;
    if (!silent) setGenBusyId(productId);
    try {
      const code = newInternalCode();
      await addProductCodeOffline({ userId: user.id, productId, code, kind: 'qr', format: 'QR' });
      await updateProductOffline(productId, { userId: user.id, internalCode: code });
      await loadData();
      setBatch((prev) => prev.map((b) =>
        b.product.id === productId ? { ...b, product: { ...b.product, internalCode: code } } : b,
      ));
      if (!silent) toast.success(labels.qrOk);
    } catch (err) {
      toast.error((err as Error).message || labels.error);
    } finally {
      if (!silent) setGenBusyId(null);
    }
  }, [user?.id, loadData, labels.qrOk, labels.error]);

  // ---------- search suggestions ----------
  // v2.81.0 — only products with labels REMAINING are offered; fully-labeled
  // matches are counted separately so the picker can explain WHY the list is
  // empty (owner rule: generate once → hidden until new stock arrives).
  const searchLists = useMemo(() => {
    const q = search.trim().toLowerCase();
    const matches = !q ? [] : products.filter((p) =>
      (p.name || '').toLowerCase().includes(q) ||
      (p.boxNumber || '').toLowerCase().includes(q) ||
      (p.barcode || '').toLowerCase().includes(q) ||
      (p.sku || '').toLowerCase().includes(q));
    return {
      suggestions: matches
        .filter((p) => remainingOf(p) > 0)
        .filter((p) => !batch.some((b) => b.product.id === p.id))
        .slice(0, 8),
      doneCount: matches.filter((p) => remainingOf(p) <= 0 && !batch.some((b) => b.product.id === p.id)).length,
    };
  }, [search, products, batch]);
  const suggestions = searchLists.suggestions;

  // ---------- code image cache ----------
  const imgCacheRef = useRef(new Map<string, string>());
  const imageFor = useCallback(async (code: string, kind: 'barcode' | 'qr'): Promise<string> => {
    const key = `${kind}:${code}`;
    const hit = imgCacheRef.current.get(key);
    if (hit) return hit;
    const url = kind === 'qr' ? await qrDataUrl(code) : barcodeDataUrlFmt(code);
    imgCacheRef.current.set(key, url);
    return url;
  }, []);

  // ---------- preview (first batch item) ----------
  const refreshPreview = useCallback(async (items: BatchItem[]) => {
    const first = items[0];
    if (!first) { setPreview(null); return; }
    const r = resolveLabelCodes(first.product, codes);
    const kind: 'barcode' | 'qr' = r.barcode ? 'barcode' : 'qr';
    const code = r.barcode || r.qr || '';
    if (!code) { setPreview(null); return; }
    try {
      const img = await imageFor(code, kind);
      const fmt = kind === 'qr' ? 'QR' : resolveBarcodeFormat(code);
      setPreview({
        name: first.product.name || '-',
        ...(first.product.sellingPrice !== undefined ? { price: Number(first.product.sellingPrice) || 0 } : {}),
        code,
        kind,
        fmt,
        img,
      });
    } catch {
      setPreview(null);
    }
  }, [codes, imageFor]);

  useEffect(() => { void refreshPreview(batch); }, [batch, refreshPreview]);

  // ---------- build card specs for print/PDF ----------
  const buildCards = useCallback(async (): Promise<LabelCardSpec[]> => {
    const specs: LabelCardSpec[] = [];
    for (const item of batch) {
      const r = resolveLabelCodes(item.product, codes);
      const kind: 'barcode' | 'qr' = r.barcode ? 'barcode' : 'qr';
      const code = r.barcode || r.qr || '';
      if (!code) continue; // guarded in UI, defensive here
      const img = await imageFor(code, kind);
      specs.push({
        productName: item.product.name || '-',
        ...(item.product.sellingPrice !== undefined ? { price: Number(item.product.sellingPrice) || 0 } : {}),
        code,
        kind,
        imageDataUrl: img,
        copies: item.copies,
      });
    }
    return specs;
  }, [batch, codes, imageFor]);

  const totalLabels = useMemo(
    () => batch.reduce((sum, b) => sum + clampCopies(b.copies), 0),
    [batch],
  );
  const grid = labelGrid(size, custom);

  // v2.81.0 — every active product fully labeled → gentle explainer chip
  const allLabeled = !loading && products.length > 0 && products.every((p) => remainingOf(p) === 0);

  // Ready batch = products that actually carry a printable code (used by the
  // sticky bar + Save-as-Job — declared BEFORE the callbacks that read it).
  const batchReady = batch.filter((b) => hasAnyLabelCode(resolveLabelCodes(b.product, codes)));

  // ---------- actions: generate tab ----------
  const handlePrint = useCallback(async () => {
    if (batch.length === 0 || busy) return;
    setBusy('print');
    try {
      const cards = await buildCards();
      if (cards.length === 0) { toast.error(labels.noCode); return; }
      const res = printLabelSheet({
        shopName: shopName || 'PS TELECOM',
        lang: language,
        cards,
        size,
        custom,
        showPrice,
        showShop,
      });
      if (res.skipped > 0) toast.warning(`${res.skipped} ${labels.skipped}`);
      toast.success(`${res.printed} ${labels.printOk}`);
      // v2.81.0 — real stickers came out: count them per product (remaining
      // shrinks; fully-labeled products leave the picker until new stock).
      // Non-fatal: the counter is bookkeeping — the labels themselves are out.
      if (user?.id && batchReady.length > 0) {
        await bumpLabelGeneratedOffline(
          user.id,
          batchReady.map((b) => ({ productId: b.product.id, add: clampCopies(b.copies) })),
        ).catch(() => {});
        setBatch([]);
        await loadData();
      }
    } catch (err) {
      toast.error((err as Error).message || labels.error);
    } finally {
      setBusy(null);
    }
  }, [batch, busy, buildCards, language, shopName, size, custom, showPrice, showShop, labels, user?.id, batchReady, loadData]);

  const handlePdf = useCallback(async () => {
    if (batch.length === 0 || busy) return;
    setBusy('pdf');
    try {
      const cards = await buildCards();
      if (cards.length === 0) { toast.error(labels.noCode); return; }
      const stamp = new Date().toISOString().slice(0, 10);
      const res = await downloadLabelPdf({
        shopName: shopName || 'PS TELECOM',
        lang: language,
        cards,
        size,
        custom,
        showPrice,
        showShop,
        filename: `labels-${stamp}.pdf`,
      });
      if (res.skipped > 0) toast.warning(`${res.skipped} ${labels.skipped}`);
      toast.success(`${res.labels} ${labels.pdfOk}`);
      // v2.81.0 — same bump as the sheet print (PDF labels count as generated)
      if (user?.id && batchReady.length > 0) {
        await bumpLabelGeneratedOffline(
          user.id,
          batchReady.map((b) => ({ productId: b.product.id, add: clampCopies(b.copies) })),
        ).catch(() => {});
        setBatch([]);
        await loadData();
      }
    } catch (err) {
      toast.error((err as Error).message || labels.error);
    } finally {
      setBusy(null);
    }
  }, [batch, busy, buildCards, language, shopName, size, custom, showPrice, showShop, labels, user?.id, batchReady, loadData]);

  // Phase 3 — thermal-sized SINGLE test print (no A4 sheet).
  // v2.81.0: deliberately does NOT bump labelsGenerated — a one-sticker test
  // is not batch generation, so the product stays in the picker.
  const handleTestPrint = useCallback(async () => {
    if (batch.length === 0 || busy) return;
    setBusy('test');
    try {
      const cards = await buildCards();
      if (cards.length === 0) { toast.error(labels.noCode); return; }
      printSingleLabelCard({
        shopName: shopName || 'PS TELECOM',
        lang: language,
        cards,
        size,
        custom,
        showPrice,
        showShop,
      });
      toast.success(labels.ljTestOk);
    } catch (err) {
      toast.error((err as Error).message || labels.error);
    } finally {
      setBusy(null);
    }
  }, [batch, busy, buildCards, language, shopName, size, custom, showPrice, showShop, labels]);

  // Phase 3 — save the whole batch as print jobs (one job per product)
  const handleSaveAsJob = useCallback(async () => {
    if (!user?.id || batchReady.length === 0 || busy) return;
    setBusy('savejob');
    try {
      let n = 0;
      for (const b of batchReady) {
        // v2.81.0 — quantities above the 200-per-job cap are split into
        // several queued jobs (same product, sequential chunks) instead of
        // failing; the jobs tab still shows exact per-job counters.
        const total = clampCopies(b.copies);
        for (let done = 0; done < total; done += MAX_LABELS_PER_JOB) {
          await createLabelJobOffline({
            userId: user.id,
            productId: b.product.id,
            quantity: Math.min(MAX_LABELS_PER_JOB, total - done),
            sizeKey: size,
            custom: size === 'custom' ? custom : undefined,
            showPrice,
            showShop,
            sourceType: 'manual',
          });
          n += 1;
        }
      }
      toast.success(`${n} × ${labels.ljSaveJobOk}`);
      await loadData();
      setTab('jobs');
    } catch (err) {
      toast.error((err as Error).message || labels.error);
    } finally {
      setBusy(null);
    }
  }, [user?.id, batchReady, busy, size, custom, showPrice, showShop, labels, loadData]);

  const handleSizeChange = useCallback((s: LabelSize) => {
    setSize(s);
    setLabelSizePref(s);
  }, []);

  const handleCustomChange = useCallback((patch: Partial<LabelCustomSize>) => {
    const next = clampCustomSize({ ...custom, ...patch });
    setCustom(next);
    setLabelCustomPref(next);
  }, [custom]);

  // ---------- actions: jobs tab ----------
  const jobCounts = useMemo(() => {
    const c: Record<JobFilter, number> = { all: jobs.length, pending: 0, printed: 0, verified: 0, applied: 0 };
    for (const j of jobs) c[j.status] = (c[j.status] || 0) + 1;
    return c;
  }, [jobs]);

  const filteredJobs = useMemo(
    () => (jobFilter === 'all' ? jobs : jobs.filter((j) => j.status === jobFilter)),
    [jobs, jobFilter],
  );

  /** Resolve codes for a job's product — auto-mints an internal QR when the
   *  product has no printable code (same audited path as the one-tap button). */
  const ensureJobCodes = useCallback(async (job: LabelJob): Promise<{ product: Product; spec: LabelCardSpec } | null> => {
    const product = products.find((p) => p.id === job.productId);
    if (!product) {
      toast.error(`${job.productName}: ${labels.noData}`);
      return null;
    }
    let r = resolveLabelCodes(product, codes);
    if (!hasAnyLabelCode(r)) {
      await generateQr(product.id, true);
      r = resolveLabelCodes({ ...product, internalCode: product.internalCode }, codes);
    }
    const kind: 'barcode' | 'qr' = r.barcode ? 'barcode' : 'qr';
    const code = r.barcode || r.qr || '';
    if (!code) {
      toast.error(`${job.productName}: ${labels.noCode}`);
      return null;
    }
    const img = await imageFor(code, kind);
    return {
      product,
      spec: {
        productName: job.productName || product.name || '-',
        ...(job.showPrice && product.sellingPrice !== undefined ? { price: Number(product.sellingPrice) || 0 } : {}),
        code,
        kind,
        imageDataUrl: img,
        copies: 1,
      },
    };
  }, [products, codes, generateQr, imageFor, labels.noData, labels.noCode]);

  const handleJobPrint = useCallback(async (job: LabelJob) => {
    if (!user?.id || jobBusyId) return;
    setJobBusyId(job.id);
    try {
      const resolved = await ensureJobCodes(job);
      if (!resolved) return;
      const remaining = Math.max(1, job.quantity - job.printedCount);
      const raw = Number(printCounts[job.id]);
      const count = Number.isFinite(raw) && raw > 0
        ? Math.max(1, Math.min(MAX_LABELS_PER_JOB, Math.floor(raw)))
        : remaining;
      // PDF FIRST — counters only advance for labels that really came out.
      await downloadLabelPdf({
        shopName: shopName || 'PS TELECOM',
        lang: language,
        cards: [{ ...resolved.spec, copies: count }],
        size: job.sizeKey,
        custom: job.custom ?? null,
        showPrice: job.showPrice,
        showShop: job.showShop,
        filename: `label-job-${job.quantity}x-${Date.now()}.pdf`,
      });
      const res = await printLabelJobOffline({ userId: user.id, jobId: job.id, count, printedBy: shopName });
      // v2.81.0 — job stickers physically printed: count them against the
      // product too (same doctrine as sheet/PDF generation; receiving-created
      // jobs included). Non-fatal bookkeeping.
      if (user?.id && res.printedNow > 0) {
        await bumpLabelGeneratedOffline(user.id, [{ productId: job.productId, add: res.printedNow }]).catch(() => {});
      }
      toast.success(`${res.printedNow} × ${labels.ljPrintOk}`);
      await loadData();
    } catch (err) {
      toast.error((err as Error).message || labels.error);
    } finally {
      setJobBusyId(null);
    }
  }, [user?.id, jobBusyId, ensureJobCodes, printCounts, shopName, language, labels, loadData]);

  const handleJobVerify = useCallback(async (job: LabelJob) => {
    if (!user?.id || jobBusyId) return;
    setJobBusyId(job.id);
    try {
      const remaining = Math.max(0, job.quantity - job.verifiedCount);
      const raw = Number(verifyCounts[job.id]);
      const count = Number.isFinite(raw) && raw > 0
        ? Math.floor(raw)
        : (remaining > 0 ? remaining : undefined);
      const res = await verifyLabelJobOffline({ userId: user.id, jobId: job.id, count, verifiedBy: shopName });
      toast.success(`${res.verifiedNow} × ${labels.ljVerifyOk}`);
      await loadData();
    } catch (err) {
      toast.error((err as Error).message || labels.error);
    } finally {
      setJobBusyId(null);
    }
  }, [user?.id, jobBusyId, verifyCounts, shopName, labels, loadData]);

  const handleJobApply = useCallback(async (job: LabelJob) => {
    if (!user?.id || jobBusyId) return;
    setJobBusyId(job.id);
    try {
      await applyLabelJobOffline({ userId: user.id, jobId: job.id, appliedBy: shopName });
      toast.success(labels.ljAppliedOk);
      await loadData();
    } catch (err) {
      toast.error((err as Error).message || labels.error);
    } finally {
      setJobBusyId(null);
    }
  }, [user?.id, jobBusyId, shopName, labels, loadData]);

  const handleJobDelete = useCallback(async () => {
    if (!user?.id || !deleteTarget || jobBusyId) return;
    const target = deleteTarget;
    setDeleteTarget(null);
    setJobBusyId(target.id);
    try {
      await deleteLabelJobOffline({ userId: user.id, jobId: target.id });
      toast.success(labels.ljDeleteOk);
      await loadData();
    } catch (err) {
      toast.error((err as Error).message || labels.error);
    } finally {
      setJobBusyId(null);
    }
  }, [user?.id, deleteTarget, jobBusyId, labels, loadData]);

  // ---------- render ----------
  const pendingCount = jobCounts.pending;

  const jobStatusLabel = (s: LabelJob['status']): string =>
    s === 'pending' ? labels.ljPending : s === 'printed' ? labels.ljPrinted : s === 'verified' ? labels.ljVerified : labels.ljApplied;

  const jobStatusChip = (s: LabelJob['status']): string => {
    switch (s) {
      case 'pending': return 'bg-slate-500/20 border-slate-400/30 text-slate-300';
      case 'printed': return 'bg-blue-500/20 border-blue-400/30 text-blue-300';
      case 'verified': return 'bg-amber-500/20 border-amber-400/30 text-amber-300';
      case 'applied': return 'bg-emerald-500/20 border-emerald-400/30 text-emerald-300';
    }
  };

  const sizeLabel = (key: LabelJob['sizeKey'], customOverride?: LabelCustomSize | null): string => {
    const dims = key === 'custom' && customOverride
      ? `${customOverride.wMm}×${customOverride.hMm}`
      : `${LABEL_SIZES[key].wMm}×${LABEL_SIZES[key].hMm}`;
    const name = key === 'narrow5025' ? labels.ljSizeNarrow
      : key === 'square4030' ? labels.ljSizeSquare
      : key === 'custom' ? labels.ljSizeCustom
      : key === 'small' ? labels.sizeSmall
      : key === 'large' ? labels.sizeLarge
      : labels.sizeMedium;
    return `${name} ${dims}mm`;
  };

  return (
    <div className="animated-bg min-h-screen pb-40">
      <div className="max-w-md mx-auto px-4 pt-4">
        {/* Header */}
        <motion.div initial={{ opacity: 0, y: -20 }} animate={{ opacity: 1, y: 0 }} className="flex items-center justify-between mb-2">
          <button onClick={goBack} className="p-2 rounded-full glass-card" aria-label="Back">
            <ArrowLeft size={20} className="text-emerald-400" />
          </button>
          <h1 className="text-lg font-bold neon-glow">{labels.title}</h1>
          <div className="w-10" />
        </motion.div>
        <p className="text-xs text-white/40 mb-3 text-center">{labels.subtitle}</p>

        {/* Tab bar */}
        <div className="flex gap-2 mb-4">
          <button
            onClick={() => setTab('generate')}
            className={`flex-1 py-2.5 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors ${tab === 'generate' ? 'neon-btn-solid' : 'glass-card text-white/60'}`}
            aria-pressed={tab === 'generate'}
          >
            <Tags size={14} /> {labels.tabGenerate}
          </button>
          <button
            onClick={() => setTab('jobs')}
            className={`flex-1 py-2.5 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors ${tab === 'jobs' ? 'neon-btn-solid' : 'glass-card text-white/60'}`}
            aria-pressed={tab === 'jobs'}
          >
            <ClipboardList size={14} /> {labels.tabJobs}
            {pendingCount > 0 && (
              <span className={`text-[9px] px-1.5 py-0.5 rounded-full font-bold ${tab === 'jobs' ? 'bg-black/30 text-white' : 'bg-amber-500/20 border border-amber-400/30 text-amber-300'}`}>
                {pendingCount}
              </span>
            )}
          </button>
        </div>

        {/* ==================== GENERATE TAB ==================== */}
        {tab === 'generate' && (
          <>
            {/* Search / picker */}
            <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.05 }} className="glass-card p-4 mb-4">
              <div className="relative">
                <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-white/40" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder={labels.searchPh}
                  aria-label={labels.searchPh}
                  className="glass-input w-full pl-9 pr-3 py-2.5 text-sm"
                />
              </div>
              {suggestions.length > 0 && (
                <div className="mt-3 space-y-2 max-h-56 overflow-y-auto">
                  {suggestions.map((p) => {
                    const r = resolveLabelCodes(p, codes);
                    return (
                      <button
                        key={p.id}
                        onClick={() => addToBatch(p)}
                        className="glass-card w-full p-3 flex items-center gap-3 text-left hover:border-emerald-500/40 transition-colors"
                      >
                        <Package size={15} className="text-emerald-400 shrink-0" />
                        <div className="flex-1 min-w-0">
                          <p className="text-sm truncate text-white/90">{p.name || '-'}</p>
                          <p className="text-[10px] text-white/40 truncate font-mono">
                            {r.barcode || r.qr || labels.noCode}
                          </p>
                        </div>
                        {/* v2.81.0 — stock on hand + labels still to generate */}
                        <div className="text-right shrink-0 mr-1">
                          <p className="text-[11px] font-bold text-emerald-400 leading-tight">{remainingOf(p)}</p>
                          <p className="text-[9px] text-white/40 leading-tight">{labels.stock} {p.quantity || 0}</p>
                        </div>
                        <Plus size={15} className="text-emerald-400 shrink-0" />
                      </button>
                    );
                  })}
                </div>
              )}
              {search.trim() && suggestions.length === 0 && !loading && (
                searchLists.doneCount > 0 ? (
                  <p className="text-[11px] text-emerald-400/80 text-center py-3 px-2">{labels.allDone}</p>
                ) : (
                  <p className="text-xs text-white/40 text-center py-3">{labels.noData}</p>
                )
              )}
              {/* v2.81.0 — every active product fully labeled */}
              {!search.trim() && allLabeled && (
                <p className="text-[11px] text-emerald-400/80 text-center py-2 px-2">{labels.allDone}</p>
              )}
            </motion.div>

            {/* Options */}
            <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.1 }} className="glass-card p-4 mb-4">
              <p className="text-xs font-semibold text-white/60 mb-2">{labels.size} · {grid.cols}×{grid.rows} = {grid.perPage}</p>
              <div className="grid grid-cols-3 gap-2 mb-3">
                {GEN_SIZES.map((s) => (
                  <button
                    key={s}
                    onClick={() => handleSizeChange(s)}
                    className={`py-2 rounded-xl text-[10px] font-semibold transition-colors ${size === s ? 'neon-btn-solid' : 'glass-card text-white/60'}`}
                    aria-pressed={size === s}
                  >
                    {s === 'small' ? labels.sizeSmall
                      : s === 'medium' ? labels.sizeMedium
                      : s === 'large' ? labels.sizeLarge
                      : s === 'narrow5025' ? labels.ljSizeNarrow
                      : s === 'square4030' ? labels.ljSizeSquare
                      : labels.ljSizeCustom}
                    <span className="block text-[9px] font-normal opacity-70">
                      {sizeDimsOf(s)}mm
                    </span>
                  </button>
                ))}
              </div>
              {size === 'custom' && (
                <div className="grid grid-cols-4 gap-2 mb-3">
                  <div>
                    <label className="text-[9px] text-white/40 block mb-1">{labels.ljCustomW}</label>
                    <input type="number" min={15} max={210} value={custom.wMm}
                      onChange={(e) => handleCustomChange({ wMm: Number(e.target.value) })}
                      className="w-full px-1.5 py-1.5 rounded-lg bg-white/5 border border-white/10 text-xs text-white text-center" />
                  </div>
                  <div>
                    <label className="text-[9px] text-white/40 block mb-1">{labels.ljCustomH}</label>
                    <input type="number" min={12} max={150} value={custom.hMm}
                      onChange={(e) => handleCustomChange({ hMm: Number(e.target.value) })}
                      className="w-full px-1.5 py-1.5 rounded-lg bg-white/5 border border-white/10 text-xs text-white text-center" />
                  </div>
                  <div>
                    <label className="text-[9px] text-white/40 block mb-1">{labels.ljCustomMargin}</label>
                    <input type="number" min={0} max={20} value={custom.marginMm}
                      onChange={(e) => handleCustomChange({ marginMm: Number(e.target.value) })}
                      className="w-full px-1.5 py-1.5 rounded-lg bg-white/5 border border-white/10 text-xs text-white text-center" />
                  </div>
                  <div>
                    <label className="text-[9px] text-white/40 block mb-1">{labels.ljCustomGap}</label>
                    <input type="number" min={0} max={10} value={custom.gapMm}
                      onChange={(e) => handleCustomChange({ gapMm: Number(e.target.value) })}
                      className="w-full px-1.5 py-1.5 rounded-lg bg-white/5 border border-white/10 text-xs text-white text-center" />
                  </div>
                </div>
              )}
              <div className="flex gap-2">
                <button
                  onClick={() => { const n = !showPrice; setShowPrice(n); setLabelShowPrice(n); }}
                  aria-pressed={showPrice}
                  className={`flex-1 py-2 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 ${showPrice ? 'glass-card text-emerald-400' : 'glass-card text-white/40'}`}
                >
                  <Barcode size={13} /> {labels.showPrice}
                </button>
                <button
                  onClick={() => { const n = !showShop; setShowShop(n); setLabelShowShop(n); }}
                  aria-pressed={showShop}
                  className={`flex-1 py-2 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 ${showShop ? 'glass-card text-emerald-400' : 'glass-card text-white/40'}`}
                >
                  <Tags size={13} /> {labels.showShop}
                </button>
                <button
                  onClick={() => void handleTestPrint()}
                  disabled={batchReady.length === 0 || busy !== null}
                  className={`flex-1 py-2 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 glass-card text-emerald-400 disabled:opacity-40`}
                >
                  <Printer size={13} /> {labels.ljTestPrint}
                </button>
              </div>
            </motion.div>

            {/* Batch */}
            <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.15 }} className="mb-4">
              <p className="text-xs font-semibold text-white/60 mb-2 flex items-center gap-1.5">
                <Copy size={13} /> {labels.batch} ({batch.length})
              </p>
              {batch.length === 0 ? (
                <div className="glass-card p-6 text-center">
                  <Tags size={28} className="text-white/20 mx-auto mb-2" />
                  <p className="text-sm text-white/50 mb-1">{labels.empty}</p>
                  <p className="text-[11px] text-white/30">{labels.emptyHint}</p>
                </div>
              ) : (
                <div className="space-y-2 max-h-96 overflow-y-auto">
                  {batch.map((b) => {
                    const r = resolveLabelCodes(b.product, codes);
                    const ready = hasAnyLabelCode(r);
                    const kind: 'barcode' | 'qr' = r.barcode ? 'barcode' : 'qr';
                    return (
                      <div key={b.product.id} className="glass-card p-3">
                        <div className="flex items-center gap-2">
                          <Package size={15} className="text-emerald-400 shrink-0" />
                          <button
                            onClick={() => { setSelectedProductId(b.product.id); navigateTo('product-detail'); }}
                            className="flex-1 min-w-0 text-left"
                          >
                            <p className="text-sm truncate text-white/90">{b.product.name || '-'}</p>
                            {/* v2.81.0 — stock / already-printed / still-to-print */}
                            <p className="text-[10px] text-white/40 mt-0.5">
                              {labels.stock} <b className="text-white/70">{b.product.quantity || 0}</b>
                              {(b.product.labelsGenerated ?? 0) > 0 && (
                                <> · {labels.printedBefore} <b className="text-white/70">{b.product.labelsGenerated}</b></>
                              )}
                              {' '}· {labels.remaining} <b className="text-emerald-400">{remainingOf(b.product)}</b>
                            </p>
                          </button>
                          <button
                            onClick={() => removeFromBatch(b.product.id)}
                            className="p-1.5 rounded-full hover:bg-white/10 text-red-400"
                            aria-label={labels.removed}
                          >
                            <X size={14} />
                          </button>
                        </div>
                        <div className="flex items-center justify-between mt-2 gap-2">
                          {ready ? (
                            <span className="text-[10px] px-2 py-0.5 rounded-full bg-white/10 text-white/60 font-mono truncate max-w-[55%] flex items-center gap-1">
                              {kind === 'qr' ? <QrCode size={10} /> : <Barcode size={10} />}
                              {r.barcode || r.qr}
                            </span>
                          ) : (
                            <button
                              onClick={() => void generateQr(b.product.id)}
                              disabled={genBusyId === b.product.id}
                              className="text-[10px] px-2.5 py-1 rounded-full bg-orange-500/15 border border-orange-500/30 text-orange-400 font-semibold flex items-center gap-1 disabled:opacity-50"
                            >
                              {genBusyId === b.product.id ? <Loader2 size={10} className="animate-spin" /> : <QrCode size={10} />}
                              {labels.genQr}
                            </button>
                          )}
                          <div className="flex items-center gap-1.5 shrink-0">
                            <span className="text-[10px] text-white/40 mr-1">{labels.copies}</span>
                            <button onClick={() => changeCopies(b.product.id, -1)} className="p-1.5 rounded-full glass-card text-white/70" aria-label="-1">
                              <Minus size={12} />
                            </button>
                            <span className="text-sm font-bold w-7 text-center text-white/90">{b.copies}</span>
                            <button onClick={() => changeCopies(b.product.id, 1)} className="p-1.5 rounded-full glass-card text-emerald-400" aria-label="+1">
                              <Plus size={12} />
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </motion.div>

            {/* Preview */}
            {preview && (
              <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.2 }} className="glass-card p-4 mb-4">
                <p className="text-xs font-semibold text-white/60 mb-2 flex items-center gap-1.5">
                  <Eye size={13} /> {t('labelsPreview', language)}
                </p>
                <div className="bg-white rounded-lg p-3 max-w-[240px] mx-auto overflow-hidden" style={{ aspectRatio: `${(size === 'custom' ? custom.wMm : LABEL_SIZES[size].wMm)} / ${(size === 'custom' ? custom.hMm : LABEL_SIZES[size].hMm)}` }}>
                  <div className="flex flex-col h-full">
                    {showShop && <p className="text-[8px] font-bold text-gray-500 truncate">{shopName || 'PS TELECOM'}</p>}
                    <p className="text-[10px] font-extrabold text-gray-900 truncate">{preview.name}</p>
                    <div className="flex-1 flex items-center gap-1.5 min-h-0">
                      <img src={preview.img} alt={`${preview.kind} preview`} className={preview.kind === 'qr' ? 'h-full w-auto' : 'h-full w-2/3 object-contain'} />
                      <div className="flex-1 text-right min-w-0">
                        {showPrice && preview.price !== undefined && (
                          <p className="text-[11px] font-extrabold text-gray-900 whitespace-nowrap">₹{preview.price.toLocaleString('en-IN')}</p>
                        )}
                        <p className="text-[7px] font-mono text-gray-500 truncate">{preview.code}</p>
                      </div>
                    </div>
                  </div>
                </div>
                <p className="text-[10px] text-white/40 text-center mt-2 flex items-center justify-center gap-1">
                  {preview.kind === 'qr' ? <QrCode size={11} /> : <Barcode size={11} />}
                  {labels.ljFormat}: {preview.kind === 'qr' ? 'QR' : barcodeFormatLabel(preview.fmt as 'EAN13' | 'EAN8' | 'UPC' | 'CODE128')} · {size === 'custom' ? `${custom.wMm}×${custom.hMm}` : `${LABEL_SIZES[size].wMm}×${LABEL_SIZES[size].hMm}`}mm
                </p>
              </motion.div>
            )}
          </>
        )}

        {/* ==================== JOBS TAB ==================== */}
        {tab === 'jobs' && (
          <>
            {/* Status filter chips */}
            <div className="flex gap-2 mb-4 overflow-x-auto pb-1">
              {JOB_FILTERS.map((f) => (
                <button
                  key={f}
                  onClick={() => setJobFilter(f)}
                  className={`px-3.5 py-2 text-xs font-semibold rounded-xl whitespace-nowrap transition-all flex items-center gap-1.5 ${
                    jobFilter === f ? 'neon-btn-solid' : 'glass-card text-white/60'
                  }`}
                >
                  {f === 'all' ? labels.ljAll : jobStatusLabel(f)}
                  {jobCounts[f] > 0 && (
                    <span className={`text-[9px] px-1.5 py-0.5 rounded-full ${jobFilter === f ? 'bg-black/30 text-white' : 'bg-white/10 text-white/50'}`}>
                      {jobCounts[f]}
                    </span>
                  )}
                </button>
              ))}
            </div>

            {/* Job list */}
            {loading ? (
              <div className="glass-card p-6 text-center text-sm text-white/50">{labels.loading}</div>
            ) : filteredJobs.length === 0 ? (
              <div className="glass-card p-8 text-center">
                <ClipboardList size={36} className="mx-auto text-white/20 mb-3" />
                <p className="text-sm text-white/50 mb-1">{labels.ljEmpty}</p>
                <p className="text-[11px] text-white/30">{labels.ljEmptyHint}</p>
              </div>
            ) : (
              <div className="space-y-3">
                {filteredJobs.map((job) => {
                  const pct = job.quantity > 0 ? Math.min(100, Math.round((job.verifiedCount / job.quantity) * 100)) : 0;
                  const printPct = job.quantity > 0 ? Math.min(100, Math.round((job.printedCount / job.quantity) * 100)) : 0;
                  const remainingPrint = Math.max(1, job.quantity - job.printedCount);
                  const remainingVerify = Math.max(0, job.quantity - job.verifiedCount);
                  const jobCustom = job.sizeKey === 'custom' && job.custom ? job.custom : null;
                  return (
                    <div key={job.id} className="glass-card p-4">
                      <div className="flex items-start justify-between gap-2 mb-1.5">
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-bold text-white/90 truncate">{job.productName}</p>
                          <p className="text-[10px] text-white/40">
                            {sizeLabel(job.sizeKey, jobCustom)} · {labels.ljQty} {job.quantity}
                            {job.lastPrintedAt ? ` · ${labels.ljPrinted} ${new Date(job.lastPrintedAt).toLocaleDateString()}` : ''}
                          </p>
                        </div>
                        <span className={`text-[9px] px-2 py-0.5 rounded-full border font-bold whitespace-nowrap ${jobStatusChip(job.status)}`}>
                          {jobStatusLabel(job.status)}
                        </span>
                      </div>

                      {/* Source chips */}
                      <div className="flex items-center gap-1.5 mb-2 flex-wrap">
                        {job.sourceType === 'receiving' ? (
                          <span className="text-[9px] px-2 py-0.5 rounded-full bg-blue-500/15 border border-blue-400/25 text-blue-300 font-semibold flex items-center gap-1">
                            <Truck size={9} /> {labels.ljFromReceiving}{job.grnNumber ? ` · ${job.grnNumber}` : ''}{job.poNumber ? ` · ${job.poNumber}` : ''}
                          </span>
                        ) : (
                          <span className="text-[9px] px-2 py-0.5 rounded-full bg-white/10 text-white/50 font-semibold flex items-center gap-1">
                            <Tags size={9} /> {labels.ljManual}
                          </span>
                        )}
                        {job.note && <span className="text-[9px] text-white/40 truncate max-w-[50%]">{job.note}</span>}
                      </div>

                      {/* Counters + progress */}
                      <div className="flex items-center gap-3 text-[11px] text-white/60 mb-1.5 flex-wrap">
                        <span className="flex items-center gap-1"><Printer size={11} className="text-blue-300" /> {labels.ljPrinted} <b className="text-blue-300">{job.printedCount}</b>/{job.quantity}</span>
                        <span className="flex items-center gap-1"><BadgeCheck size={11} className="text-amber-300" /> {labels.ljVerified} <b className="text-amber-300">{job.verifiedCount}</b>/{job.quantity}</span>
                      </div>
                      <div className="flex items-center gap-2 mb-3">
                        <div className="h-1.5 flex-1 rounded-full bg-white/10 overflow-hidden">
                          <div className="h-full rounded-full bg-blue-400 transition-all" style={{ width: `${printPct}%` }} />
                        </div>
                        <div className="h-1.5 flex-1 rounded-full bg-white/10 overflow-hidden">
                          <div className="h-full rounded-full bg-amber-400 transition-all" style={{ width: `${pct}%` }} />
                        </div>
                      </div>

                      {/* Actions */}
                      <div className="space-y-2">
                        <div className="flex items-center gap-2">
                          <input
                            type="number" min={1} max={200} inputMode="numeric"
                            value={printCounts[job.id] ?? ''}
                            onChange={(e) => setPrintCounts((prev) => ({ ...prev, [job.id]: e.target.value }))}
                            placeholder={String(remainingPrint)}
                            className="w-16 px-2 py-1.5 rounded-lg bg-white/5 border border-white/10 text-xs text-white text-center"
                            aria-label={`${labels.ljQty} — ${job.productName}`}
                          />
                          <button
                            onClick={() => void handleJobPrint(job)}
                            disabled={jobBusyId === job.id}
                            className="flex-1 neon-btn-solid py-2 text-[11px] font-semibold flex items-center justify-center gap-1.5 disabled:opacity-40"
                          >
                            {jobBusyId === job.id ? <Loader2 size={12} className="animate-spin" /> : <Printer size={12} />}
                            {job.printedCount > 0 ? labels.ljReprint : labels.ljPrint}
                          </button>
                        </div>
                        <div className="flex items-center gap-2">
                          {remainingVerify > 0 && (
                            <input
                              type="number" min={0} max={200} inputMode="numeric"
                              value={verifyCounts[job.id] ?? ''}
                              onChange={(e) => setVerifyCounts((prev) => ({ ...prev, [job.id]: e.target.value }))}
                              placeholder={String(remainingVerify)}
                              className="w-16 px-2 py-1.5 rounded-lg bg-white/5 border border-white/10 text-xs text-white text-center"
                              aria-label={`${labels.ljVerified} — ${job.productName}`}
                            />
                          )}
                          {remainingVerify > 0 ? (
                            <button
                              onClick={() => void handleJobVerify(job)}
                              disabled={jobBusyId === job.id}
                              className="flex-1 glass-card py-2 text-[11px] font-semibold text-amber-300 flex items-center justify-center gap-1.5 disabled:opacity-40"
                            >
                              <BadgeCheck size={12} /> {labels.ljVerify}
                            </button>
                          ) : job.status !== 'applied' ? (
                            <button
                              onClick={() => void handleJobApply(job)}
                              disabled={jobBusyId === job.id}
                              className="flex-1 neon-btn py-2 text-[11px] font-semibold text-emerald-300 flex items-center justify-center gap-1.5 disabled:opacity-40"
                            >
                              <CheckCheck size={12} /> {labels.ljMarkApplied}
                            </button>
                          ) : (
                            <div className="flex-1 py-2 text-center text-[11px] font-semibold text-emerald-300 flex items-center justify-center gap-1.5">
                              <CheckCheck size={12} /> {labels.ljApplied}
                            </div>
                          )}
                          <button
                            onClick={() => setDeleteTarget(job)}
                            className="p-2 rounded-lg glass-card text-red-400"
                            aria-label={labels.ljDelete}
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Delete dialog */}
            {deleteTarget && (
              <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" onClick={() => setDeleteTarget(null)}>
                <div className="glass-card w-full max-w-sm p-5" onClick={(e) => e.stopPropagation()}>
                  <div className="flex items-center gap-2 mb-3">
                    <Trash2 size={18} className="text-red-400" />
                    <h3 className="text-base font-bold text-white/90">{labels.ljDelete}</h3>
                  </div>
                  <p className="text-sm text-white/60 mb-4">
                    {deleteTarget.productName} — {labels.ljQty} {deleteTarget.quantity}
                    {language === 'bn' ? '। এই জব কোয়া থেকে মুছে যাবে (স্টক অপরিবর্তিত থাকবে)।'
                      : language === 'hi' ? '। यह जॉब क्यू से हट जाएगा (स्टॉक अपरिवर्तित)।'
                      : '. The job is removed from the queue (stock is untouched).'}
                  </p>
                  <div className="flex gap-3">
                    <button onClick={() => setDeleteTarget(null)} className="glass-card flex-1 py-2.5 text-sm font-semibold text-white/70">
                      {language === 'bn' ? 'না' : language === 'hi' ? 'नहीं' : 'No'}
                    </button>
                    <button onClick={handleJobDelete} disabled={jobBusyId === deleteTarget.id} className="flex-1 py-2.5 text-sm font-semibold rounded-xl bg-red-500/20 border border-red-400/30 text-red-300 disabled:opacity-40">
                      {language === 'bn' ? 'হ্যাঁ, ডিলিট' : language === 'hi' ? 'हाँ, हटाएं' : 'Yes, delete'}
                    </button>
                  </div>
                </div>
              </div>
            )}
          </>
        )}
      </div>

      {/* Sticky action bar (generate tab only) */}
      {tab === 'generate' && (
        <div className="fixed bottom-0 inset-x-0 z-40 border-t border-white/10" style={{ background: 'rgba(11, 14, 24, 0.92)', backdropFilter: 'blur(12px)', paddingBottom: 'env(safe-area-inset-bottom)' }}>
          <div className="max-w-md mx-auto px-4 py-3">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs text-white/50">
                {labels.total}: <b className="text-emerald-400">{Math.min(totalLabels, MAX_LABELS_PER_JOB)}</b>
                {totalLabels > MAX_LABELS_PER_JOB && <span className="text-orange-400"> / {totalLabels}</span>}
              </span>
              <span className="text-[10px] text-white/30">{grid.perPage}/page</span>
            </div>
            <div className="flex gap-2">
              <button
                onClick={() => void handlePrint()}
                disabled={batchReady.length === 0 || busy !== null}
                className="flex-1 neon-btn-solid py-3 text-sm font-semibold rounded-xl flex items-center justify-center gap-2 disabled:opacity-40"
              >
                {busy === 'print' ? <Loader2 size={15} className="animate-spin" /> : <Printer size={15} />}
                {busy === 'print' ? labels.preparing : labels.print}
              </button>
              <button
                onClick={() => void handlePdf()}
                disabled={batchReady.length === 0 || busy !== null}
                className="neon-btn py-3 px-3 text-sm font-semibold rounded-xl flex items-center justify-center gap-2 disabled:opacity-40"
              >
                {busy === 'pdf' ? <Loader2 size={15} className="animate-spin" /> : <FileDown size={15} />}
                {busy === 'pdf' ? labels.preparing : labels.pdf}
              </button>
              <button
                onClick={() => void handleSaveAsJob()}
                disabled={batchReady.length === 0 || busy !== null}
                className="neon-btn py-3 px-3 text-sm font-semibold rounded-xl flex items-center justify-center gap-2 disabled:opacity-40"
                aria-label={labels.ljSaveAsJob}
              >
                {busy === 'savejob' ? <Loader2 size={15} className="animate-spin" /> : <Layers size={15} />}
                {busy === 'savejob' ? labels.preparing : labels.ljSaveAsJob}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );

  /** effective dims label for a size key (custom uses the live pref) */
  function sizeDimsOf(s: LabelSize): string {
    if (s === 'custom') return `${custom.wMm}×${custom.hMm}`;
    return `${LABEL_SIZES[s].wMm}×${LABEL_SIZES[s].hMm}`;
  }
}
