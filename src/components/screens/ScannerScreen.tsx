'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { useAppStore } from '@/store/appStore';
import { t } from '@/lib/i18n';
import { Product } from '@/lib/types';
import {
  findProductByCodeOffline,
  addProductCodeOffline,
  getProductsOffline,
} from '@/lib/offline-service';
import {
  ScanHit,
  setWedgeCapture,
  onDeviceScan,
  startCameraScan,
  listCameras,
  CameraScanHandle,
  playScanHitFeedback,
  playScanNotFoundFeedback,
  isScanSoundOn,
  setScanSoundOn,
  isScanVibrateOn,
  setScanVibrateOn,
  getDeviceLastSeen,
} from '@/lib/scanner-service';
import {
  ArrowLeft, ScanLine, Camera, CameraOff, Flashlight, RefreshCcw,
  Keyboard, Package, PackagePlus, Link2, Search, Volume2, VolumeX,
  Smartphone, Loader2, ChevronRight,
} from 'lucide-react';
import { toast } from 'sonner';

interface SessionEntry {
  code: string;
  format?: string;
  source: ScanHit['source'];
  at: number;
  productId?: string;
  productName?: string;
}

interface LookupResult {
  hit: ScanHit;
  product: Product | null;
}

/** zxing format → which kind of ProductCode row to mint when attaching. */
function kindForFormat(format?: string): 'barcode' | 'qr' {
  return format === 'QR' ? 'qr' : 'barcode';
}

function fmtTime(at: number): string {
  try {
    return new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch { return ''; }
}

export default function ScannerScreen() {
  const user = useAppStore(s => s.user);
  const language = useAppStore(s => s.language);
  const categories = useAppStore(s => s.categories);
  const navigateTo = useAppStore(s => s.navigateTo);
  const goBack = useAppStore(s => s.goBack);
  const setSelectedProductId = useAppStore(s => s.setSelectedProductId);
  const setStockOperationType = useAppStore(s => s.setStockOperationType);
  const setScannerPrefillCode = useAppStore(s => s.setScannerPrefillCode);

  // ---- capture state ----
  const [result, setResult] = useState<LookupResult | null>(null);
  const [queryCode, setQueryCode] = useState('');
  const [searching, setSearching] = useState(false);
  const [manual, setManual] = useState('');
  const [session, setSession] = useState<SessionEntry[]>([]);
  const [soundOn, setSoundOn] = useState(true);
  const [vibrateOn, setVibrateOn] = useState(true);
  const [deviceLastSeen, setDeviceLastSeen] = useState(0);

  // ---- camera state ----
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const camHandleRef = useRef<CameraScanHandle | null>(null);
  const [camOn, setCamOn] = useState(false);
  const [camStarting, setCamStarting] = useState(false);
  const [camError, setCamError] = useState<string | null>(null);
  const [torchOn, setTorchOn] = useState(false);
  const [cameras, setCameras] = useState<{ deviceId: string; label: string }[]>([]);
  const [camIdx, setCamIdx] = useState(0);

  // ---- attach-to-existing-product flow ----
  const [attachOpen, setAttachOpen] = useState(false);
  const [attachQuery, setAttachQuery] = useState('');
  const [attachCandidates, setAttachCandidates] = useState<Product[] | null>(null);
  const [attachBusy, setAttachBusy] = useState(false);

  // Ref mirror so camera callback / wedge subscription never go stale.
  const handleScanRef = useRef<(hit: ScanHit) => void>(() => {});
  const lastScanRef = useRef<{ code: string; at: number } | null>(null);

  const categoryMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of categories) map.set(c.id, (c.name || ''));
    return map;
  }, [categories]);

  const labels = useMemo(() => ({
    scanner: t('scanner', language),
    subtitle: t('scannerSubtitle', language),
    camera: t('scannerCamera', language),
    device: t('scannerDevice', language),
    startCam: t('scannerStartCam', language),
    stopCam: t('scannerStopCam', language),
    starting: t('scannerStarting', language),
    camPerm: t('scannerCamPerm', language),
    noCamera: t('scannerNoCamera', language),
    torch: t('scannerTorch', language),
    flip: t('scannerFlipCam', language),
    manual: t('scannerManual', language),
    manualPh: t('scannerManualPh', language),
    found: t('scannerFound', language),
    notFound: t('scannerNotFound', language),
    sell: t('scannerSell', language),
    details: t('scannerDetails', language),
    addWithCode: t('scannerAddWithCode', language),
    attach: t('scannerAttach', language),
    attachPh: t('scannerAttachPh', language),
    attachBtn: t('scannerAttachBtn', language),
    attachOk: t('scannerAttachOk', language),
    session: t('scannerSession', language),
    sessionEmpty: t('scannerSessionEmpty', language),
    deviceTest: t('scannerDeviceTest', language),
    deviceOk: t('scannerDeviceOk', language),
    deviceHint: t('scannerDeviceHint', language),
    searching: t('scannerSearching', language),
    stockIn: t('stockIn', language),
    error: t('error', language),
  }), [language]);

  useEffect(() => {
    setSoundOn(isScanSoundOn());
    setVibrateOn(isScanVibrateOn());
    setDeviceLastSeen(getDeviceLastSeen());
  }, []);

  // ---------- central scan handler ----------
  const handleScan = useCallback(async (hit: ScanHit) => {
    const code = String(hit.code || '').trim();
    if (!code) return;
    const now = Date.now();
    const last = lastScanRef.current;
    // Duplicate-scan guard (PRD Phase 4): same code within 900ms = one intent.
    if (last && last.code === code && now - last.at < 900) return;
    lastScanRef.current = { code, at: now };

    playScanHitFeedback();
    setQueryCode(code);
    setAttachOpen(false);
    setAttachQuery('');
    setAttachCandidates(null);
    setSearching(true);
    try {
      const product = user?.id ? await findProductByCodeOffline(user.id, code) : null;
      setResult({ hit, product });
      setSession((prev) =>
        [{
          code, format: hit.format, source: hit.source, at: now,
          ...(product ? { productId: product.id, productName: product.name } : {}),
        }, ...prev].slice(0, 50),
      );
      if (!product) playScanNotFoundFeedback();
    } catch {
      playScanNotFoundFeedback();
      toast.error(labels.error);
    } finally {
      setSearching(false);
    }
  }, [user?.id, labels.error]);

  useEffect(() => { handleScanRef.current = handleScan; }, [handleScan]);

  // ---------- hardware device (keyboard wedge) lifecycle ----------
  useEffect(() => {
    setWedgeCapture(true);
    const off = onDeviceScan((hit) => {
      setDeviceLastSeen(hit.at);
      handleScanRef.current(hit);
    });
    return () => {
      off();
      setWedgeCapture(false);
    };
  }, []);

  // ---------- camera lifecycle ----------
  const stopCamera = useCallback(() => {
    camHandleRef.current?.stop();
    camHandleRef.current = null;
    setCamOn(false);
    setTorchOn(false);
    setCamStarting(false);
  }, []);

  const startCamera = useCallback(async (deviceId?: string) => {
    if (!videoRef.current || camStarting) return;
    // A camera already running → stop it first (flip = restart on next device).
    camHandleRef.current?.stop();
    camHandleRef.current = null;
    setCamError(null);
    setTorchOn(false);
    setCamStarting(true);
    try {
      const handle = await startCameraScan(videoRef.current, (hit) => handleScanRef.current(hit), {
        ...(deviceId ? { deviceId } : {}),
      });
      camHandleRef.current = handle;
      setCamOn(true);
      const devs = await listCameras();
      setCameras(devs);
      const idx = deviceId ? devs.findIndex((d) => d.deviceId === deviceId) : -1;
      setCamIdx(idx >= 0 ? idx : Math.max(0, devs.length ? 0 : 0));
    } catch (err) {
      setCamOn(false);
      const name = (err as DOMException | null)?.name || '';
      if (name === 'NotAllowedError') setCamError(labels.camPerm);
      else if (name === 'NotFoundError' || name === 'OverconstrainedError') setCamError(labels.noCamera);
      else setCamError(labels.camPerm);
    } finally {
      setCamStarting(false);
    }
  }, [camStarting, labels.camPerm, labels.noCamera]);

  // Full cleanup when the screen closes.
  useEffect(() => () => { camHandleRef.current?.stop(); }, []);

  const flipCamera = useCallback(() => {
    const n = cameras.length;
    if (!n) return;
    const next = (camIdx + 1) % n;
    setCamIdx(next);
    void startCamera(cameras[next]?.deviceId);
  }, [cameras, camIdx, startCamera]);

  const toggleTorch = useCallback(async () => {
    const next = !torchOn;
    const ok = await camHandleRef.current?.setTorch(next);
    if (ok) setTorchOn(next);
    else toast.error(labels.torch);
  }, [torchOn, labels.torch]);

  const handleManualSubmit = useCallback(() => {
    const code = manual.trim();
    if (!code) return;
    void handleScan({ code, source: 'manual', at: Date.now() });
    setManual('');
  }, [manual, handleScan]);

  // ---------- result actions ----------
  const openProduct = useCallback((productId: string) => {
    setSelectedProductId(productId);
    navigateTo('product-detail');
  }, [setSelectedProductId, navigateTo]);

  const handleStockAction = useCallback((type: 'STOCK_IN' | 'SELL', productId: string) => {
    setStockOperationType(type);
    setSelectedProductId(productId);
    navigateTo(type === 'STOCK_IN' ? 'stock-in' : 'instant-sell');
  }, [setStockOperationType, setSelectedProductId, navigateTo]);

  const handleAddWithCode = useCallback((code: string) => {
    setScannerPrefillCode(code);
    setSelectedProductId(null);
    navigateTo('add-product');
  }, [setScannerPrefillCode, setSelectedProductId, navigateTo]);

  const openAttach = useCallback(() => {
    setAttachOpen(true);
    if (!attachCandidates && user?.id) {
      getProductsOffline(user.id)
        .then((prods) => setAttachCandidates(Array.isArray(prods) ? prods : []))
        .catch(() => setAttachCandidates([]));
    }
  }, [attachCandidates, user?.id]);

  const attachMatches = useMemo(() => {
    if (!attachCandidates) return [];
    const q = attachQuery.trim().toLowerCase();
    if (!q) return [];
    return attachCandidates
      .filter((p) => (p.name || '').toLowerCase().includes(q))
      .slice(0, 8);
  }, [attachCandidates, attachQuery]);

  const handleAttach = useCallback(async (productId: string) => {
    if (!user?.id || !result || attachBusy) return;
    setAttachBusy(true);
    try {
      await addProductCodeOffline({
        userId: user.id,
        productId,
        code: queryCode,
        kind: kindForFormat(result.hit.format),
        ...(result.hit.format ? { format: result.hit.format } : {}),
        ...(result.hit.source ? { label: result.hit.source } : {}),
      });
      toast.success(labels.attachOk);
      const product = await findProductByCodeOffline(user.id, queryCode);
      setResult({ hit: result.hit, product });
      setSession((prev) => prev.map((e, i) =>
        i === 0 && e.code === queryCode && product
          ? { ...e, productId: product.id, productName: product.name }
          : e,
      ));
      setAttachOpen(false);
      setAttachQuery('');
    } catch (err) {
      toast.error((err as Error).message || labels.error);
    } finally {
      setAttachBusy(false);
    }
  }, [user?.id, result, attachBusy, queryCode, labels.attachOk, labels.error]);

  // ---------- render helpers ----------
  const deviceConnected = deviceLastSeen > 0 && Date.now() - deviceLastSeen < 12 * 60 * 60 * 1000;

  const renderResult = () => {
    if (searching) {
      return (
        <div className="glass-card p-4 flex items-center gap-3 text-white/60 text-sm">
          <Loader2 size={16} className="animate-spin text-emerald-400" />
          {labels.searching}
        </div>
      );
    }
    if (!result || !queryCode) return null;

    const p = result.product;
    return (
      <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="space-y-3">
        <div className="glass-card-strong p-4">
          <div className="flex items-center gap-2 mb-3">
            {p ? <Package size={16} className="text-emerald-400" /> : <ScanLine size={16} className="text-orange-400" />}
            <span className={`text-xs font-semibold uppercase tracking-wide ${p ? 'text-emerald-400' : 'text-orange-400'}`}>
              {p ? labels.found : labels.notFound}
            </span>
            <span className="ml-auto text-[10px] px-2 py-0.5 rounded-full bg-white/10 text-white/50">
              {result.hit.source === 'device' ? labels.device : result.hit.source === 'camera' ? labels.camera : labels.manual}
            </span>
          </div>

          <p className="text-[11px] text-white/40 font-mono break-all mb-2">{queryCode}</p>

          {p ? (
            <>
              <h3 className="text-base font-bold leading-snug">{p.name || '-'}</h3>
              <div className="flex flex-wrap items-center gap-2 mt-2 text-xs">
                {categoryMap.get(p.categoryId) && (
                  <span className="px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-400">{categoryMap.get(p.categoryId)}</span>
                )}
                <span className={`px-2 py-0.5 rounded-full ${(Number(p.quantity) || 0) <= (Number(p.lowStockThreshold) || 0) ? 'bg-orange-500/20 text-orange-400' : 'bg-green-500/20 text-green-400'}`}>
                  Qty: {Number(p.quantity) || 0} {p.unit || 'pcs'}
                </span>
                <span className="px-2 py-0.5 rounded-full bg-white/10 text-white/60">Buy: ₹{Number(p.purchasePrice) || 0}</span>
                <span className="px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-400">Sell: ₹{Number(p.sellingPrice) || 0}</span>
              </div>
              <div className="grid grid-cols-3 gap-2 mt-4">
                <button onClick={() => handleStockAction('STOCK_IN', p.id)} className="neon-btn py-2.5 text-xs font-semibold rounded-xl">
                  {labels.stockIn}
                </button>
                <button onClick={() => handleStockAction('SELL', p.id)} className="neon-btn-solid py-2.5 text-xs font-semibold rounded-xl">
                  {labels.sell}
                </button>
                <button onClick={() => openProduct(p.id)} className="glass-card py-2.5 text-xs font-semibold rounded-xl flex items-center justify-center gap-1">
                  {labels.details} <ChevronRight size={13} />
                </button>
              </div>
            </>
          ) : (
            <>
              <div className="space-y-2 mt-1">
                <button onClick={() => handleAddWithCode(queryCode)} className="neon-btn-solid w-full py-2.5 text-sm font-semibold rounded-xl flex items-center justify-center gap-2">
                  <PackagePlus size={16} /> {labels.addWithCode}
                </button>
                {!attachOpen && (
                  <button onClick={openAttach} className="neon-btn w-full py-2.5 text-sm font-semibold rounded-xl flex items-center justify-center gap-2">
                    <Link2 size={16} /> {labels.attach}
                  </button>
                )}
              </div>
              {attachOpen && (
                <div className="mt-3 space-y-2">
                  <div className="relative">
                    <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-white/40" />
                    <input
                      type="text"
                      value={attachQuery}
                      onChange={(e) => setAttachQuery(e.target.value)}
                      placeholder={labels.attachPh}
                      aria-label={labels.attachPh}
                      className="glass-input w-full pl-9 pr-3 py-2.5 text-sm"
                    />
                  </div>
                  <div className="max-h-48 overflow-y-auto space-y-2">
                    {attachMatches.map((m) => (
                      <button
                        key={m.id}
                        onClick={() => handleAttach(m.id)}
                        disabled={attachBusy}
                        className="glass-card w-full p-3 text-left flex items-center justify-between disabled:opacity-50"
                      >
                        <span className="text-sm truncate pr-2">{m.name || '-'}</span>
                        <span className="text-[10px] text-white/40 shrink-0">Qty: {Number(m.quantity) || 0}</span>
                      </button>
                    ))}
                    {attachQuery.trim() && attachMatches.length === 0 && (
                      <p className="text-xs text-white/40 text-center py-2">{t('noData', language)}</p>
                    )}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </motion.div>
    );
  };

  return (
    <div className="animated-bg min-h-screen pb-24">
      <div className="max-w-md mx-auto px-4 pt-4">
        {/* Header */}
        <motion.div initial={{ opacity: 0, y: -20 }} animate={{ opacity: 1, y: 0 }} className="flex items-center justify-between mb-4">
          <button onClick={goBack} className="p-2 rounded-full glass-card" aria-label="Back">
            <ArrowLeft size={20} className="text-emerald-400" />
          </button>
          <h1 className="text-lg font-bold neon-glow">{labels.scanner}</h1>
          <div className="w-10" />
        </motion.div>
        <p className="text-xs text-white/40 mb-4 -mt-2 text-center">{labels.subtitle}</p>

        {/* Camera card */}
        <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.05 }} className="glass-card-strong overflow-hidden mb-4">
          <div className="relative bg-black/60 aspect-[4/3]">
            <video
              ref={videoRef}
              className="w-full h-full object-cover"
              muted
              playsInline
              aria-label={labels.camera}
            />
            {!camOn && !camStarting && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-3">
                <ScanLine size={40} className="text-white/25" />
                <button onClick={() => void startCamera()} className="neon-btn-solid px-5 py-2.5 text-sm font-semibold rounded-xl flex items-center gap-2">
                  <Camera size={16} /> {labels.startCam}
                </button>
              </div>
            )}
            {camStarting && (
              <div className="absolute inset-0 flex items-center justify-center">
                <Loader2 size={28} className="animate-spin text-emerald-400" />
              </div>
            )}
            {camOn && (
              <div className="absolute inset-4 border-2 border-emerald-400/60 rounded-xl pointer-events-none">
                <div className="absolute inset-x-0 top-1/2 h-0.5 bg-emerald-400/70 scanline" />
              </div>
            )}
          </div>
          <div className="p-3 flex items-center justify-between gap-2">
            <span className="text-xs text-white/50 flex items-center gap-1.5">
              <Camera size={14} className={camOn ? 'text-emerald-400' : 'text-white/30'} />
              {camStarting ? labels.starting : camOn ? labels.camera : labels.stopCam}
            </span>
            <div className="flex items-center gap-2">
              {camOn && (
                <>
                  <button onClick={() => void toggleTorch()} aria-label={labels.torch}
                    className={`p-2 rounded-full glass-card ${torchOn ? 'text-emerald-400' : 'text-white/50'}`}>
                    <Flashlight size={16} />
                  </button>
                  {cameras.length > 1 && (
                    <button onClick={flipCamera} aria-label={labels.flip} className="p-2 rounded-full glass-card text-white/50">
                      <RefreshCcw size={16} />
                    </button>
                  )}
                  <button onClick={stopCamera} aria-label={labels.stopCam} className="p-2 rounded-full glass-card text-red-400">
                    <CameraOff size={16} />
                  </button>
                </>
              )}
            </div>
          </div>
        </motion.div>
        {camError && (
          <div className="glass-card p-3 mb-4 flex items-start gap-2 text-xs text-orange-400">
            <CameraOff size={14} className="mt-0.5 shrink-0" /> {camError}
          </div>
        )}

        {/* Result card */}
        {renderResult()}

        {/* Manual entry (fallback) */}
        <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.1 }} className="glass-card p-4 mt-4">
          <p className="text-xs font-semibold text-white/60 mb-2 flex items-center gap-1.5">
            <Keyboard size={14} /> {labels.manual}
          </p>
          <div className="flex gap-2">
            <input
              type="text"
              value={manual}
              onChange={(e) => setManual(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && handleManualSubmit()}
              placeholder={labels.manualPh}
              aria-label={labels.manual}
              className="glass-input flex-1 px-3 py-2.5 text-sm"
            />
            <button onClick={handleManualSubmit} className="neon-btn-solid px-4 py-2.5 text-sm font-semibold rounded-xl flex items-center gap-1.5">
              <Search size={15} /> {t('save', language)}
            </button>
          </div>
        </motion.div>

        {/* Device test */}
        <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.15 }} className="glass-card p-4 mt-4">
          <div className="flex items-center justify-between mb-2">
            <p className="text-xs font-semibold text-white/60 flex items-center gap-1.5">
              <Smartphone size={14} /> {labels.deviceTest}
            </p>
            <span className={`text-[10px] px-2 py-1 rounded-full font-semibold ${deviceConnected ? 'bg-green-500/20 text-green-400' : 'bg-white/10 text-white/50'}`}>
              {deviceConnected ? labels.deviceOk : (deviceLastSeen ? `${fmtTime(deviceLastSeen)}` : '—')}
            </span>
          </div>
          <p className="text-[11px] text-white/40 leading-relaxed">{labels.deviceHint}</p>
          <div className="flex gap-2 mt-3">
            <button
              onClick={() => { const next = !soundOn; setSoundOn(next); setScanSoundOn(next); }}
              aria-label={labels.scanner}
              className={`flex-1 py-2 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 ${soundOn ? 'glass-card text-emerald-400' : 'glass-card text-white/40'}`}
            >
              {soundOn ? <Volume2 size={14} /> : <VolumeX size={14} />} Beep
            </button>
            <button
              onClick={() => { const next = !vibrateOn; setVibrateOn(next); setScanVibrateOn(next); }}
              aria-label="Vibrate"
              className={`flex-1 py-2 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 ${vibrateOn ? 'glass-card text-emerald-400' : 'glass-card text-white/40'}`}
            >
              <Smartphone size={14} /> Vibrate
            </button>
          </div>
        </motion.div>

        {/* Session list */}
        <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.2 }} className="mt-4">
          <p className="text-xs font-semibold text-white/60 mb-2">{labels.session}</p>
          {session.length === 0 ? (
            <p className="text-xs text-white/30 text-center py-4">{labels.sessionEmpty}</p>
          ) : (
            <div className="space-y-2 max-h-72 overflow-y-auto">
              {session.map((e, i) => (
                <button
                  key={`${e.at}-${i}`}
                  onClick={() => { if (e.productId) { openProduct(e.productId); } else { void handleScan({ code: e.code, format: e.format, source: e.source, at: e.at }); } }}
                  className="glass-card w-full p-3 flex items-center gap-3 text-left"
                >
                  <ScanLine size={15} className={e.productId ? 'text-emerald-400 shrink-0' : 'text-orange-400 shrink-0'} />
                  <div className="flex-1 min-w-0">
                    <p className={`text-sm truncate ${e.productId ? 'text-white/90 font-medium' : 'text-white/40'}`}>
                      {e.productId ? (e.productName || '-') : e.code}
                    </p>
                    {!e.productId && <p className="text-[10px] text-white/30 font-mono truncate">{e.code}</p>}
                  </div>
                  <div className="text-right shrink-0">
                    <p className="text-[10px] text-white/40">{fmtTime(e.at)}</p>
                    <span className={`text-[9px] px-1.5 py-0.5 rounded-full ${e.productId ? 'bg-emerald-500/15 text-emerald-400' : 'bg-orange-500/15 text-orange-400'}`}>
                      {e.productId ? labels.found : labels.notFound}
                    </span>
                  </div>
                </button>
              ))}
            </div>
          )}
        </motion.div>
      </div>
    </div>
  );
}
