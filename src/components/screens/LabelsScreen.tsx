'use client';

/**
 * LabelsScreen (v2.60.0 — PRD Phase 7: Generators)
 *
 * Code128 barcode labels + QR labels + A4 print sheet + bulk PDF download.
 * Batch = products picked by name/box/barcode search, each with a copies
 * stepper; options = label size preset + price/shop toggles; live preview of
 * the first label. Products with NO printable code get a one-tap "generate
 * internal QR" action (mints a `PST-…` payload through the existing
 * addProductCodeOffline service + fills Product.internalCode — audit-logged
 * like every privileged action). ZERO direct store writes here otherwise.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { useAppStore } from '@/store/appStore';
import { t } from '@/lib/i18n';
import { Product, ProductCode } from '@/lib/types';
import {
  getProductsOffline,
  listProductCodesOffline,
  addProductCodeOffline,
  updateProductOffline,
} from '@/lib/offline-service';
import {
  LabelSize,
  LABEL_SIZES,
  labelGrid,
  resolveLabelCodes,
  hasAnyLabelCode,
  newInternalCode,
  barcodeDataUrl,
  qrDataUrl,
  printLabelSheet,
  downloadLabelPdf,
  LabelCardSpec,
  MAX_LABELS_PER_JOB,
  getLabelSizePref,
  setLabelSizePref,
  getLabelShowPrice,
  setLabelShowPrice,
  getLabelShowShop,
  setLabelShowShop,
} from '@/lib/label-service';
import {
  ArrowLeft, Tags, Search, Plus, Minus, X, QrCode, Barcode,
  Printer, FileDown, Loader2, Package, Copy, Eye,
} from 'lucide-react';
import { toast } from 'sonner';

interface BatchItem {
  product: Product;
  copies: number;
}

const MAX_BATCH = 60;

export default function LabelsScreen() {
  const user = useAppStore(s => s.user);
  const language = useAppStore(s => s.language);
  const shopName = useAppStore(s => s.shopName);
  const goBack = useAppStore(s => s.goBack);
  const labelPrefillProductId = useAppStore(s => s.labelPrefillProductId);
  const setLabelPrefillProductId = useAppStore(s => s.setLabelPrefillProductId);
  const setSelectedProductId = useAppStore(s => s.setSelectedProductId);
  const navigateTo = useAppStore(s => s.navigateTo);

  const [products, setProducts] = useState<Product[]>([]);
  const [codes, setCodes] = useState<ProductCode[]>([]);
  const [loading, setLoading] = useState(true);
  const [batch, setBatch] = useState<BatchItem[]>([]);
  const [search, setSearch] = useState('');
  const [size, setSize] = useState<LabelSize>('medium');
  const [showPrice, setShowPrice] = useState(true);
  const [showShop, setShowShop] = useState(true);
  const [busy, setBusy] = useState<'print' | 'pdf' | null>(null);
  const [genBusyId, setGenBusyId] = useState<string | null>(null);
  const [preview, setPreview] = useState<{ name: string; price?: number; code: string; kind: 'barcode' | 'qr'; img: string } | null>(null);

  // Ref mirror so the prefill effect runs once after data loads.
  const prefillConsumedRef = useRef(false);

  const labels = useMemo(() => ({
    title: t('labels', language),
    subtitle: t('labelsDesc', language),
    searchPh: t('labelsSearchPh', language),
    batch: t('labelsBatch', language),
    copies: t('labelsCopies', language),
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
  }), [language]);

  // ---------- data load ----------
  const loadData = useCallback(async () => {
    if (!user?.id) return;
    try {
      const [prods, codeRows] = await Promise.all([
        getProductsOffline(user.id),
        listProductCodesOffline(user.id),
      ]);
      const list = Array.isArray(prods) ? prods : [];
      // Archived products never get stickers (PRD §"productStatus" semantics).
      setProducts(list.filter((p) => (p.status ?? 'active') === 'active'));
      setCodes(Array.isArray(codeRows) ? codeRows : []);
    } catch {
      toast.error(labels.error);
    } finally {
      setLoading(false);
    }
  }, [user?.id, labels.error]);

  useEffect(() => {
    void loadData();
    setSize(getLabelSizePref());
    setShowPrice(getLabelShowPrice());
    setShowShop(getLabelShowShop());
  }, [user?.id]);

  // ---------- prefill (from ProductDetail "Print Label") ----------
  useEffect(() => {
    if (prefillConsumedRef.current || loading) return;
    prefillConsumedRef.current = true;
    if (labelPrefillProductId) {
      setLabelPrefillProductId(null);
      setBatch((prev) => {
        if (prev.some((b) => b.product.id === labelPrefillProductId)) return prev;
        const p = products.find((x) => x.id === labelPrefillProductId);
        return p ? [...prev, { product: p, copies: 1 }] : prev;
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
      return [...prev, { product: p, copies: 1 }];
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
        ? { ...b, copies: Math.max(1, Math.min(99, b.copies + delta)) }
        : b,
    ));
  }, []);

  // ---------- internal QR generation (no-code products) ----------
  const generateQr = useCallback(async (productId: string) => {
    if (!user?.id || genBusyId) return;
    setGenBusyId(productId);
    try {
      const code = newInternalCode();
      await addProductCodeOffline({ userId: user.id, productId, code, kind: 'qr', format: 'QR' });
      await updateProductOffline(productId, { userId: user.id, internalCode: code });
      await loadData();
      setBatch((prev) => prev.map((b) =>
        b.product.id === productId ? { ...b, product: { ...b.product, internalCode: code } } : b,
      ));
      toast.success(labels.qrOk);
    } catch (err) {
      toast.error((err as Error).message || labels.error);
    } finally {
      setGenBusyId(null);
    }
  }, [user?.id, genBusyId, loadData, labels.qrOk, labels.error]);

  // ---------- search suggestions ----------
  const suggestions = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return [];
    return products
      .filter((p) =>
        (p.name || '').toLowerCase().includes(q) ||
        (p.boxNumber || '').toLowerCase().includes(q) ||
        (p.barcode || '').toLowerCase().includes(q) ||
        (p.sku || '').toLowerCase().includes(q))
      .filter((p) => !batch.some((b) => b.product.id === p.id))
      .slice(0, 8);
  }, [search, products, batch]);

  // ---------- code image cache ----------
  const imgCacheRef = useRef(new Map<string, string>());
  const imageFor = useCallback(async (code: string, kind: 'barcode' | 'qr'): Promise<string> => {
    const key = `${kind}:${code}`;
    const hit = imgCacheRef.current.get(key);
    if (hit) return hit;
    const url = kind === 'qr' ? await qrDataUrl(code) : barcodeDataUrl(code);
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
      setPreview({
        name: first.product.name || '-',
        ...(first.product.sellingPrice !== undefined ? { price: Number(first.product.sellingPrice) || 0 } : {}),
        code,
        kind,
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
    () => batch.reduce((sum, b) => sum + Math.max(1, Math.min(99, b.copies)), 0),
    [batch],
  );
  const grid = labelGrid(size);

  // ---------- actions ----------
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
        showPrice,
        showShop,
      });
      if (res.skipped > 0) toast.warning(`${res.skipped} ${labels.skipped}`);
      toast.success(`${res.printed} ${labels.printOk}`);
    } catch (err) {
      toast.error((err as Error).message || labels.error);
    } finally {
      setBusy(null);
    }
  }, [batch, busy, buildCards, language, shopName, size, showPrice, showShop, labels]);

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
        showPrice,
        showShop,
        filename: `labels-${stamp}.pdf`,
      });
      if (res.skipped > 0) toast.warning(`${res.skipped} ${labels.skipped}`);
      toast.success(`${res.labels} ${labels.pdfOk}`);
    } catch (err) {
      toast.error((err as Error).message || labels.error);
    } finally {
      setBusy(null);
    }
  }, [batch, busy, buildCards, language, shopName, size, showPrice, showShop, labels]);

  const handleSizeChange = useCallback((s: LabelSize) => {
    setSize(s);
    setLabelSizePref(s);
  }, []);

  // ---------- render ----------
  const batchReady = batch.filter((b) => hasAnyLabelCode(resolveLabelCodes(b.product, codes)));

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
        <p className="text-xs text-white/40 mb-4 text-center">{labels.subtitle}</p>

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
                    <Plus size={15} className="text-emerald-400 shrink-0" />
                  </button>
                );
              })}
            </div>
          )}
          {search.trim() && suggestions.length === 0 && !loading && (
            <p className="text-xs text-white/40 text-center py-3">{labels.noData}</p>
          )}
        </motion.div>

        {/* Options */}
        <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.1 }} className="glass-card p-4 mb-4">
          <p className="text-xs font-semibold text-white/60 mb-2">{labels.size} · {grid.cols}×{grid.rows} = {grid.perPage}</p>
          <div className="flex gap-2 mb-3">
            {(['small', 'medium', 'large'] as LabelSize[]).map((s) => (
              <button
                key={s}
                onClick={() => handleSizeChange(s)}
                className={`flex-1 py-2 rounded-xl text-xs font-semibold transition-colors ${size === s ? 'neon-btn-solid' : 'glass-card text-white/60'}`}
                aria-pressed={size === s}
              >
                {s === 'small' ? labels.sizeSmall : s === 'medium' ? labels.sizeMedium : labels.sizeLarge}
                <span className="block text-[9px] font-normal opacity-70">
                  {LABEL_SIZES[s].wMm}×{LABEL_SIZES[s].hMm}mm
                </span>
              </button>
            ))}
          </div>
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
            <div className="bg-white rounded-lg p-3 max-w-[240px] mx-auto overflow-hidden" style={{ aspectRatio: `${LABEL_SIZES[size].wMm} / ${LABEL_SIZES[size].hMm}` }}>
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
              {preview.kind === 'qr' ? labels.qr : labels.barcode} · {labels.size} {LABEL_SIZES[size].wMm}×{LABEL_SIZES[size].hMm}mm
            </p>
          </motion.div>
        )}
      </div>

      {/* Sticky action bar */}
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
              className="flex-1 neon-btn py-3 text-sm font-semibold rounded-xl flex items-center justify-center gap-2 disabled:opacity-40"
            >
              {busy === 'pdf' ? <Loader2 size={15} className="animate-spin" /> : <FileDown size={15} />}
              {busy === 'pdf' ? labels.preparing : labels.pdf}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
