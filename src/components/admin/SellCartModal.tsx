'use client';

/**
 * Sell Cart (v2.25) — the cart-based selling flow, built exactly the way
 * the shop bills a customer:
 *
 *   1. shop step    → pick a CATEGORY (required), then tap a PRODUCT —
 *                     a qty/price sheet opens with the price pre-filled
 *                     from the product (still editable) + serial picker
 *                     for phone S/N units.
 *   2. "Add to Cart" → the line lands in the cart; the picker stays on the
 *                     same category so as many products as needed can be
 *                     added one after another.
 *   3. cart step    → every line (qty × rate), editable + removable, with
 *                     the live SUBTOTAL / GST / GRAND TOTAL.
 *   4. checkout     → customer name, mobile, address (all optional) +
 *                     payment method (Cash / Card / UPI) + optional note.
 *   5. "Complete Sale" → ONE atomic multi-item bill → done screen with
 *                     receipt print, new sale, view bills.
 *
 * PRD Phase 8 additions:
 *   - SCAN INTO INVOICE: the Scan button, a hardware scanner gun (keyboard
 *     wedge, ON for the modal's open lifetime) or the camera resolves a
 *     code → product and opens the same qty/price sheet prefilled. A
 *     zero-stock hit still opens — checkout's atomic validation gates.
 *   - SAVE AS DRAFT: checkout can park the cart as a DRAFT bill — number
 *     reserved, stock/money untouched, no receipt; confirm later in Bills.
 *
 * The cart survives closing/reopening the dialog (so a stray tap never
 * wipes a half-built bill); it is cleared only after a successful sale or
 * an explicit "clear cart". Checkout re-validates stock + serials inside
 * one atomic IndexedDB transaction — no partial sells, ever.
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ShoppingCart,
  Search,
  ScanLine,
  Save,
  CheckCircle2,
  Printer,
  RotateCcw,
  ReceiptText,
  AlertTriangle,
  FolderOpen,
  ArrowLeft,
  Check,
  Hash,
  Trash2,
  Pencil,
  Plus,
  PackageOpen,
  Zap,
} from 'lucide-react';
import {
  getProductsOffline,
  getCategoriesOffline,
  createCartBillOffline,
  createDraftBillOffline,
  resolveScanOffline,
  getBillingSettingsOffline,
  getBillsOffline,
  getDueEntriesOffline,
  dueEntryOutstanding,
} from '@/lib/offline-service';
import { DEFAULT_USER_ID } from '@/lib/local-auth';
import { computeGst, normalizeGstMode, round2, halfRate } from '@/lib/gst';
import {
  onDeviceScan,
  playScanHitFeedback,
  playScanNotFoundFeedback,
  setWedgeCapture,
  startCameraScan,
} from '@/lib/scanner-service';
import type { CameraScanHandle, ScanHit } from '@/lib/scanner-service';
import { useAdminStore } from '@/store/adminStore';
import { ta, taf } from '@/lib/admin-i18n';
import { Badge, Btn, Field, Modal, TextInput, adminToast, fmtMoney } from './admin-ui';
import { printBillReceipt } from './print';
import { loadCached } from './adminCache';
import type { Bill, BillingSettings, Category, DueEntry, PaymentMethod, Product } from '@/lib/types';

/** Payment choices of the cart flow — Cash / UPI / Card / বাকি (Due Book). */
const METHODS: PaymentMethod[] = ['cash', 'upi', 'card', 'due'];

/** One line of the cart — a snapshot of what was added (revalidated at checkout). */
interface CartLine {
  productId: string;
  name: string;
  categoryName: string;
  unitPrice: number;
  quantity: number;
  serials: string[];
  stock: number;
  availableSerials: string[];
}

/** The qty/price sheet currently open (editIndex ≥ 0 → editing a cart line). */
interface Editing {
  product: Product;
  qty: string;
  rate: string;
  serials: string[];
  editIndex: number;
}

type Step = 'shop' | 'cart' | 'checkout' | 'done';

/** Per-unit serials of a product (serialNumbers array, legacy single fallback). */
function serialsOf(p: Product): string[] {
  return (p.serialNumbers?.length ? p.serialNumbers : p.serialNumber ? [p.serialNumber] : [])
    .map((s) => String(s).trim())
    .filter(Boolean);
}

export default function SellCartModal({
  open,
  onClose,
  prefill,
  onGoBills,
  onCartChange,
  initialStep,
  injectScan,
}: {
  open: boolean;
  onClose: () => void;
  /** When set (Products-page sell button), the qty/price sheet opens at once. */
  prefill: Product | null;
  onGoBills: () => void;
  /** Reports the pending cart item count + VALUE (Σ line totals, the same
   *  figure the cart bar shows before GST/discount) — v2.77.0: the value
   *  rides with the count so the hero Create Sale button can show it. */
  onCartChange?: (count: number, value: number) => void;
  /** v2.75.0 — hero-cart entry point: open straight onto the cart view. */
  initialStep?: 'shop' | 'cart';
  /** v2.75.0 — scan-anywhere routing: a device burst caught by the shell
   *  while this modal was CLOSED is replayed through the normal scan
   *  handler on open (dedupe/duplicate/serial rules all apply as usual). */
  injectScan?: { code: string; nonce: number } | null;
}) {
  const lang = useAdminStore((s) => s.language);
  const t = (k: string) => ta(k, lang);

  const [products, setProducts] = useState<Product[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [loading, setLoading] = useState(false);
  const [billSettings, setBillSettings] = useState<BillingSettings | null>(null);

  // shop step state — kept across open/close so the seller can continue
  const [step, setStep] = useState<Step>('shop');
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const [catSearch, setCatSearch] = useState('');
  const [search, setSearch] = useState('');

  // qty/price sheet
  const [editing, setEditing] = useState<Editing | null>(null);

  // the cart itself
  const [cart, setCart] = useState<CartLine[]>([]);
  const [confirmClear, setConfirmClear] = useState(false);

  // PRD Phase 5 — FAST SCAN (5.4): a scan = the item lands in the cart +1
  // immediately, a repeat scan of the same SKU increments the line with NO
  // extra confirm. Serialized/unique items keep the serial-picker sheet as
  // the duplicate-guard. OFF → the legacy qty/price sheet confirm (owner
  // decision R7 keeps it as the fallback). The shop's choice sticks in
  // localStorage — default ON per the PRD.
  const [fastScan, setFastScan] = useState(true);
  useEffect(() => {
    try {
      setFastScan(localStorage.getItem('ps-admin-fast-scan') !== '0');
    } catch {
      /* storage blocked — PRD default stays ON */
    }
  }, []);
  const toggleFastScan = () => {
    setFastScan((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('ps-admin-fast-scan', next ? '1' : '0');
      } catch {
        /* private mode — session-only toggle */
      }
      return next;
    });
  };

  // PRD Phase 5 — quick-scan focus field: an always-present scan input on the
  // shop + cart steps. A scanner-gun burst is consumed by the global wedge
  // listener for the modal's whole lifetime; this field keeps a visible,
  // ready box for typed codes (Enter submits) so the counter never hunts for
  // a focused field.
  const [quickScan, setQuickScan] = useState('');
  const submitQuickScan = () => {
    const code = quickScan.trim();
    if (!code) return;
    void scanHitRef.current({ code, source: 'manual', at: Date.now() });
    setQuickScan('');
  };

  // v2.75.0 — hardware-scanner flash for the scan bar's status pill: ANY
  // device burst (wedge) flips the pill to “detected” for a few seconds.
  const [devScanFlash, setDevScanFlash] = useState(false);
  const devScanTimerRef = useRef<number | null>(null);

  // checkout state
  const [customerName, setCustomerName] = useState('');
  const [customerMobile, setCustomerMobile] = useState('');
  const [customerAddress, setCustomerAddress] = useState('');
  const [method, setMethod] = useState<PaymentMethod>('cash');
  /** Partial payment at checkout — '' = pay the full total now. */
  const [paidNow, setPaidNow] = useState('');
  const [note, setNote] = useState('');

  const [busy, setBusy] = useState(false);
  /** True while a Save-as-Draft is in flight (its own button spinner). */
  const [draftBusy, setDraftBusy] = useState(false);
  const [done, setDone] = useState<Bill | null>(null);

  // open dues (bills + বাকি এন্ট্রি) — powers the "this customer owes" card
  const [openDues, setOpenDues] = useState<{ bills: Bill[]; entries: DueEntry[] }>({ bills: [], entries: [] });

  // PRD Phase 8 — scan-into-invoice: dialog + camera/wedge plumbing
  const [scanOpen, setScanOpen] = useState(false);
  const [scanCode, setScanCode] = useState('');
  const [scanCamOn, setScanCamOn] = useState(false);
  const [scanCamStarting, setScanCamStarting] = useState(false);
  const scanVideoRef = useRef<HTMLVideoElement | null>(null);
  const scanCamHandleRef = useRef<CameraScanHandle | null>(null);
  /** Bumped on every stop — a camera open that lands late gets killed. */
  const scanCamEpochRef = useRef(0);
  /** Last accepted hit — the same code twice inside 1.5s is one intent. */
  const scanLastRef = useRef<{ code: string; at: number } | null>(null);
  const scanLookupBusyRef = useRef(false);
  /** Always-latest scan handler — wedge/camera/manual all route through it. */
  const scanHitRef = useRef<(hit: ScanHit) => void>(() => undefined);

  // report the pending cart count + value upward (header cart badge → now
  // also the hero Create Sale value chip) — ref keeps the effect stable even
  // though the parent passes a fresh callback each render. Inline Σ so the
  // effect stays dependency-light (same rounding as the cart bar's lineTotal).
  const onCartChangeRef = useRef(onCartChange);
  onCartChangeRef.current = onCartChange;
  useEffect(() => {
    const value = round2(cart.reduce((s, l) => s + round2(l.unitPrice * l.quantity), 0));
    onCartChangeRef.current?.(cart.length, value);
  }, [cart]);

  // ── load data every time the dialog opens ────────────────────
  useEffect(() => {
    if (!open) return;
    let alive = true;
    setLoading(true);
    // v2.80.0 perf — the POS dialog used to re-read 4 FULL stores on every
    // open (products/cats always, bills/dueEntries only for the checkout
    // dues panel). All four ride the shared admin cache now — invalidated on
    // every write and finished sync, so a sale made in between always
    // reloads fresh.
    Promise.all([
      loadCached('admin:products', () => getProductsOffline(DEFAULT_USER_ID)),
      loadCached('admin:categories', () => getCategoriesOffline(DEFAULT_USER_ID)),
    ])
      .then(([ps, cs]) => {
        if (alive) {
          setProducts(ps);
          setCategories(cs);
        }
      })
      .catch(() => undefined)
      .finally(() => {
        if (alive) setLoading(false);
      });
    getBillingSettingsOffline(DEFAULT_USER_ID)
      .then((s) => {
        if (alive) setBillSettings(s);
      })
      .catch(() => undefined);
    // v2.37.0: load the Due Book so checkout can show the customer's
    // previous dues right while billing ("bill korar somoy due book dekha jay")
    Promise.all([
      loadCached('admin:bills', () => getBillsOffline(DEFAULT_USER_ID)),
      loadCached('admin:dueEntries', () => getDueEntriesOffline(DEFAULT_USER_ID)),
    ])
      .then(([bs, es]) => {
        if (alive) setOpenDues({ bills: bs, entries: es });
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [open]);

  // ── a completed sale closes everything; closing after done resets ──
  useEffect(() => {
    if (!open || !done) return;
    // nothing to do here — reset happens on close (see close())
  }, [open, done]);

  // ── Products-page prefill: open the qty/price sheet directly ──
  useEffect(() => {
    if (!open || !prefill) return;
    setStep('shop');
    setCategoryId(prefill.categoryId);
    setEditing({
      product: prefill,
      qty: '1',
      rate: String(prefill.sellingPrice || ''),
      serials: [],
      editIndex: -1,
    });
  }, [open, prefill]);

  // ── v2.75.0 — hero-cart entry: open straight onto the cart view so the
  // scan-added / cart-added lines and the checkout button are right there
  // (the owner: cart click → checkout → sellout, nothing else in between).
  const initialStepRef = useRef(initialStep);
  initialStepRef.current = initialStep;
  useEffect(() => {
    if (!open || prefill) return;
    if (initialStepRef.current === 'cart') setStep('cart');
  }, [open, prefill]);

  // ── v2.75.0 — scan-anywhere replay: a device burst the shell caught while
  // this modal was CLOSED lands here once (nonce-guarded) and flows through
  // the SAME handleScanHit rules as an in-modal scan.
  const lastInjectNonceRef = useRef<number | null>(null);
  useEffect(() => {
    if (!open || !injectScan) return;
    if (lastInjectNonceRef.current === injectScan.nonce) return;
    lastInjectNonceRef.current = injectScan.nonce;
    void scanHitRef.current({ code: injectScan.code, source: 'device', at: Date.now() });
  }, [open, injectScan]);

  // ── PRD Phase 8 · scan-into-invoice ──────────────────────────
  // ONE handler for every source (hardware wedge, camera, manual). The
  // wedge subscription below is bound ONCE for the modal's open lifetime —
  // the scan dialog never re-binds it, so a gun burst can only ever route
  // through here exactly once.
  const stopScanCamera = () => {
    scanCamEpochRef.current += 1;
    scanCamHandleRef.current?.stop();
    scanCamHandleRef.current = null;
    setScanCamOn(false);
    setScanCamStarting(false);
  };

  const startScanCamera = async () => {
    const video = scanVideoRef.current;
    if (!video || scanCamHandleRef.current) return;
    const epoch = ++scanCamEpochRef.current;
    setScanCamStarting(true);
    try {
      const handle = await startCameraScan(video, (hit) => {
        void scanHitRef.current(hit);
      });
      if (epoch !== scanCamEpochRef.current) {
        // the dialog/modal closed while the camera was still opening
        handle.stop();
        return;
      }
      scanCamHandleRef.current = handle;
      setScanCamOn(true);
    } catch (err) {
      // permission denial (or no camera) — graceful toast; an AbortError is
      // our own stop() winning the race, never the user's fault
      if (epoch === scanCamEpochRef.current && (err as DOMException)?.name !== 'AbortError') {
        adminToast(t('bills.camPerm'), 'err');
      }
    } finally {
      if (epoch === scanCamEpochRef.current) setScanCamStarting(false);
    }
  };

  const openScanDialog = () => {
    setScanCode('');
    setScanOpen(true);
  };

  const closeScanDialog = () => {
    setScanOpen(false);
    setScanCode('');
    stopScanCamera();
  };

  const submitScanCode = () => {
    const code = scanCode.trim();
    if (!code) return;
    void scanHitRef.current({ code, source: 'manual', at: Date.now() });
  };

  const handleScanHit = async (hit: ScanHit) => {
    const code = String(hit.code || '').trim();
    if (!code) return;
    const now = Date.now();
    const last = scanLastRef.current;
    // duplicate-scan dedupe: the same code inside 1.5s is ONE intent
    // (camera bounce, gun double-fire, manual double-tap)
    if (last && last.code === code && now - last.at < 1500) return;
    scanLastRef.current = { code, at: now };
    // FAST SCAN keeps the dialog closed — a gun burst must never flash a
    // modal; the toast + the growing cart ARE the feedback. The legacy sheet
    // path still opens it exactly like before (camera/manual start inside).
    if (!fastScan) setScanOpen(true);
    if (scanLookupBusyRef.current) return;
    scanLookupBusyRef.current = true;
    try {
      // v2.68.0 Phase 6 (audit R6) — the scan chain resolves registry units
      // FIRST: serialItems imei1/imei2/serial/itemBarcode → product codes →
      // product fields. A registry hit selects the unit's product and (when
      // the unit is available) pre-picks its IMEI in the sheet — the sheet
      // stays open (the duplicate-guard is not bypassed by a scan).
      const resolved = await resolveScanOffline(DEFAULT_USER_ID, code);
      if (!resolved) {
        playScanNotFoundFeedback();
        adminToast(t('bills.scanNotFound'), 'err');
        return;
      }
      const product = resolved.product;
      // A registry hit pre-picks its IMEI when the unit is physically
      // sellable: 'available', or 'returned' with the unit already back in
      // the product's stock list (a re-sell — the return flow re-listed it).
      // A 'sold' hit (or a returned unit not in stock) never pre-picks.
      const inStockList = (product.serialNumbers || []).map((s) => String(s).toLowerCase());
      const registryPrefill = resolved.type === 'serialItem' &&
        (resolved.item.status === 'available' ||
          (resolved.item.status === 'returned' && inStockList.includes(String(resolved.item.imei1).toLowerCase())))
        ? [resolved.item.imei1]
        : [];
      // ── v2.75.0 OWNER RULE — “ekta barcode ekbar add hobe” ──────────
      // A registry unit whose IMEI/serial is ALREADY sitting on a cart line
      // is a DUPLICATE: the same physical barcode is rejected with an error
      // buzz + toast and never added twice. (After a successful sellout the
      // unit leaves stock, so the same barcode becomes scannable again on a
      // fresh cart.)
      if (resolved.type === 'serialItem' && registryPrefill.length > 0) {
        const imei = String(resolved.item.imei1);
        const imeiLc = imei.toLowerCase();
        const alreadyOnCart = cart.some((l) =>
          l.serials.some((s) => String(s).toLowerCase() === imeiLc)
        );
        if (alreadyOnCart) {
          playScanNotFoundFeedback();
          closeScanDialog();
          adminToast(taf('cart.scanDuplicateSn', lang, { imei }), 'err');
          return;
        }
      }
      playScanHitFeedback();
      closeScanDialog();
      if (resolved.type === 'serialItem') {
        if (registryPrefill.length > 0) {
          // available OR a re-sellable returned unit — the IMEI is pre-picked
          adminToast(`${t('cart.registryScan')} · IMEI ${resolved.item.imei1}`, 'info');
        } else {
          adminToast(taf('cart.registrySold', lang, {
            imei: resolved.item.imei1,
            status: resolved.item.status === 'sold' ? t('si.statusSold') : t('si.statusReturned'),
          }), 'info');
        }
      }

      // ── PRD Phase 5 · FAST-ADD path ─────────────────────────
      // Conditions: fast scan ON · no qty/price sheet open (swapping a sheet
      // beneath a mid-edit seller would be surprising) · SKU product (no
      // per-unit serials — a serialized unit must NEVER be blind-added, the
      // serial-picker sheet below IS the duplicate-guard) · not the done
      // screen (a stray scan there would silently start a new cart).
      const pSerials = serialsOf(product);
      if (fastScan && !editing && step !== 'done' && pSerials.length === 0) {
        if (product.quantity <= 0) {
          // nothing on the shelf — the sheet (stock + price visible) is the
          // honest answer; checkout's atomic validation stays the real gate
          adminToast(t('bills.scanZero'), 'info');
          setStep('shop');
          setCategoryId(product.categoryId);
          setEditing({
            product,
            qty: '1',
            rate: String(product.sellingPrice || ''),
            serials: [],
            editIndex: -1,
          });
          return;
        }
        const idx = cart.findIndex((l) => l.productId === product.id);
        if (idx >= 0) {
          // ── v2.75.0 OWNER RULE — “second time same barcode add korle
          // duplicate bolbe ar add hobena”: the same product barcode scanned
          // (or typed) again is a DUPLICATE — error feedback + toast, the
          // line is NEVER auto-incremented. Qty can still be corrected
          // manually via the line's edit sheet; checkout's atomic validation
          // stays the real stock gate.
          playScanNotFoundFeedback();
          adminToast(taf('cart.scanDuplicate', lang, { name: product.name }), 'err');
          return;
        }
        const line: CartLine = {
          productId: product.id,
          name: product.name,
          categoryName: catNameOf(product.categoryId),
          unitPrice: product.sellingPrice || 0,
          quantity: 1,
          serials: [],
          stock: product.quantity,
          availableSerials: [],
        };
        setCart((prev) => [...prev, line]);
        adminToast(taf('cart.scanAdded', lang, { name: product.name, n: 1 }));
        return;
      }

      // ── legacy sheet-confirm path (R7 fallback + unique items) ──
      if (fastScan && pSerials.length > 0 && step !== 'done' && registryPrefill.length === 0) {
        // serialized item scanned in fast mode — say WHY the sheet opened
        // (a registry-prefilled scan already announced itself above)
        adminToast(t('cart.serialScan'), 'info');
      }
      // zero stock still opens the sheet — checkout's atomic validation is the real gate
      if (product.quantity <= 0) adminToast(t('bills.scanZero'), 'info');
      // prefill EXACTLY like the Products-page prefill effect above — a
      // registry hit additionally pre-picks the scanned unit's IMEI
      setStep('shop');
      setCategoryId(product.categoryId);
      setEditing({
        product,
        qty: '1',
        rate: String(product.sellingPrice || ''),
        serials: registryPrefill,
        editIndex: -1,
      });
    } catch (err) {
      playScanNotFoundFeedback();
      adminToast((err as Error)?.message || t('c.error'), 'err');
    } finally {
      scanLookupBusyRef.current = false;
    }
  };
  // always-latest handler — the wedge/camera callbacks capture this ref, not
  // a stale closure (same pattern as onCartChangeRef above)
  scanHitRef.current = handleScanHit;

  // hardware scanner gun — wedge capture ON for the whole open lifetime of
  // this modal, ONE subscription (closed/unmounted → capture OFF). The same
  // subscription also drives the scan bar's "scanner detected" pill flash.
  useEffect(() => {
    if (!open) return;
    setWedgeCapture(true);
    const off = onDeviceScan((hit) => {
      setDevScanFlash(true);
      if (devScanTimerRef.current) window.clearTimeout(devScanTimerRef.current);
      devScanTimerRef.current = window.setTimeout(() => setDevScanFlash(false), 6000);
      void scanHitRef.current(hit);
    });
    return () => {
      off();
      setWedgeCapture(false);
      if (devScanTimerRef.current) window.clearTimeout(devScanTimerRef.current);
    };
  }, [open]);

  // modal closed → dialog gone + camera stream dead (never leak)
  useEffect(() => {
    if (open) return;
    stopScanCamera();
    setScanOpen(false);
  }, [open]);
  // unmount (defensive) → the stream dies with the component
  useEffect(() => () => stopScanCamera(), []);

  const catNameOf = (id: string) => categories.find((c) => c.id === id)?.name || '';

  // ── step 1 lists ─────────────────────────────────────────────
  const catFiltered = useMemo(() => {
    const q = catSearch.trim().toLowerCase();
    const counts = new Map<string, number>();
    for (const p of products) counts.set(p.categoryId, (counts.get(p.categoryId) || 0) + 1);
    return categories
      .filter((c) => !q || c.name.toLowerCase().includes(q))
      .map((c) => ({ id: c.id, name: c.name, count: counts.get(c.id) || 0 }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [categories, products, catSearch]);

  const filtered = useMemo(() => {
    if (!categoryId) return [];
    const q = search.trim().toLowerCase();
    const inCat = products.filter((p) => p.categoryId === categoryId);
    // search matches the model name, box number AND any per-unit serial —
    // typing an IMEI finds the phone that carries it
    const list = q
      ? inCat.filter(
          (p) =>
            p.name.toLowerCase().includes(q) ||
            (p.boxNumber || '').toLowerCase().includes(q) ||
            (p.serialNumbers || []).some((s) => s.toLowerCase().includes(q)) ||
            (p.serialNumber || '').toLowerCase().includes(q)
        )
      : inCat;
    return [...list].sort((a, b) => {
      const ao = a.quantity <= 0 ? 1 : 0;
      const bo = b.quantity <= 0 ? 1 : 0;
      if (ao !== bo) return ao - bo;
      return a.name.localeCompare(b.name);
    });
  }, [products, search, categoryId]);

  const activeCat = categories.find((c) => c.id === categoryId) || null;

  // ── the qty/price sheet math ─────────────────────────────────
  const editProduct = editing?.product ?? null;
  const editQtyNum = Math.max(0, Math.floor(Number(editing?.qty) || 0));
  const editRateNum = Math.max(0, Number(editing?.rate) || 0);
  const editTotal = round2(editQtyNum * editRateNum);
  const editAvailableSerials = useMemo(() => (editProduct ? serialsOf(editProduct) : []), [editProduct]);
  const editSerialsNeeded = Math.min(editQtyNum, editAvailableSerials.length);
  const editOverStock = !!editProduct && editQtyNum > editProduct.quantity;
  /** Serials already committed to OTHER lines of the same product must not be re-picked. */
  const editTakenSerials = useMemo(() => {
    if (!editProduct) return new Set<string>();
    const taken = new Set<string>();
    cart.forEach((l, i) => {
      if (l.productId === editProduct.id && i !== editing?.editIndex) {
        l.serials.forEach((s) => taken.add(s.toLowerCase()));
      }
    });
    return taken;
  }, [cart, editProduct, editing?.editIndex]);

  const lineTotal = (l: CartLine) => round2(l.unitPrice * l.quantity);

  // ── cart totals — mirrors createCartBillOffline exactly ─────
  const cartSubtotal = round2(cart.reduce((s, l) => s + lineTotal(l), 0));
  const cartQty = cart.reduce((s, l) => s + l.quantity, 0);
  const gstOn = !!billSettings?.gstEnabled && !!billSettings?.gstNumber.trim() && (billSettings?.gstRate || 0) > 0;
  const gstMode = normalizeGstMode(billSettings?.gstMode);
  const breakup = gstOn && cartSubtotal > 0 ? computeGst(cartSubtotal, billSettings?.gstRate || 0, gstMode) : null;
  const grand = breakup ? breakup.total : cartSubtotal;

  // PRD Phase 5 (5.5) — per-line GST column (display): the same computeGst
  // applied to the line total. The BILL's money stays breakup-based at cart
  // level (createCartBillOffline computes the grand split from the subtotal),
  // so these chips can never drift the booked amounts — they only make the
  // CGST/SGST carve-out visible per line while the cashier builds the cart.
  const lineGst = (l: CartLine) =>
    gstOn && breakup ? computeGst(lineTotal(l), billSettings?.gstRate || 0, gstMode) : null;

  // ── checkout: paid-now preview + what stays in the Due Book ──
  const paidPreview = method === 'due' ? 0 : paidNow.trim() === '' ? grand : Math.min(Math.max(0, Number(paidNow) || 0), grand);
  const duePreview = round2(grand - paidPreview);

  // ── the customer's PREVIOUS dues (bills + বাকি এন্ট্রি) ──────
  // mobile number wins (exact digits); name match is the fallback when no
  // mobile is typed — so billing always shows the Due Book side-by-side.
  const cmDigits = customerMobile.replace(/\D/g, '');
  const cnKey = customerName.trim().toLowerCase();
  const pastDues = useMemo(() => {
    if (!cmDigits && !cnKey) return [];
    const hits: { tag: 'bill' | 'entry'; label: string; due: number }[] = [];
    for (const b of openDues.bills) {
      if ((Number(b.dueAmount) || 0) <= 0.009) continue;
      const bMob = (b.customerMobile || '').replace(/\D/g, '');
      const hit = cmDigits ? bMob === cmDigits : (b.customerName || '').trim().toLowerCase() === cnKey;
      if (hit) hits.push({ tag: 'bill', label: b.billNumber || '—', due: Number(b.dueAmount) || 0 });
    }
    for (const e of openDues.entries) {
      const out = dueEntryOutstanding(e);
      if (out <= 0.009) continue;
      const eMob = (e.customerMobile || '').replace(/\D/g, '');
      const hit = cmDigits ? eMob === cmDigits : (e.customerName || '').trim().toLowerCase() === cnKey;
      if (hit) hits.push({ tag: 'entry', label: e.productName, due: out });
    }
    return hits.sort((a, b) => b.due - a.due);
  }, [openDues, cmDigits, cnKey]);
  const pastDueTotal = round2(pastDues.reduce((s, h) => s + h.due, 0));

  // ── cart actions ─────────────────────────────────────────────
  const openForProduct = (p: Product) => {
    const existingIdx = cart.findIndex((l) => l.productId === p.id);
    setEditing({
      product: p,
      qty: existingIdx >= 0 ? String(cart[existingIdx].quantity) : '1',
      rate: String(existingIdx >= 0 ? cart[existingIdx].unitPrice : p.sellingPrice || ''),
      serials: existingIdx >= 0 ? [...cart[existingIdx].serials] : [],
      editIndex: existingIdx, // same product again → edits its own line
    });
  };

  const openForLine = (idx: number) => {
    const l = cart[idx];
    if (!l) return;
    const p = products.find((x) => x.id === l.productId);
    setEditing({
      product: p || ({ id: l.productId, name: l.name, quantity: l.stock, sellingPrice: l.unitPrice } as Product),
      qty: String(l.quantity),
      rate: String(l.unitPrice),
      serials: [...l.serials],
      editIndex: idx,
    });
  };

  /** Add / update a cart line from the qty-price sheet. */
  const addToCart = () => {
    if (!editing || !editProduct) return;
    if (editQtyNum <= 0) {
      adminToast(t('c.required'), 'err');
      return;
    }
    if (editOverStock) {
      adminToast(`${t('qsell.errStock')} (${editProduct.quantity})`, 'err');
      return;
    }
    if (editAvailableSerials.length > 0 && editing.serials.length !== editSerialsNeeded) {
      adminToast(t('qsell.pickSerial'), 'err');
      return;
    }
    const line: CartLine = {
      productId: editProduct.id,
      name: editProduct.name,
      categoryName: catNameOf(editProduct.categoryId),
      unitPrice: editRateNum,
      quantity: editQtyNum,
      serials: [...editing.serials],
      stock: editProduct.quantity,
      availableSerials: editAvailableSerials,
    };
    setCart((prev) => {
      if (editing.editIndex >= 0) {
        const next = [...prev];
        if (editing.editIndex < next.length) next[editing.editIndex] = line;
        return next;
      }
      const idx = prev.findIndex((l) => l.productId === editProduct.id);
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = line;
        return next;
      }
      return [...prev, line];
    });
    adminToast(t(editing.editIndex >= 0 ? 'cart.updated' : 'cart.added'));
    setEditing(null);
    // stay inside the same category — more products can be added at once
    if (editing.editIndex >= 0) setStep('cart');
  };

  const removeLine = (idx: number) => {
    setCart((prev) => prev.filter((_, i) => i !== idx));
    adminToast(t('cart.removed'));
  };

  const clearCart = () => {
    setCart([]);
    setConfirmClear(false);
    adminToast(t('cart.cleared'));
  };

  // ── checkout ─────────────────────────────────────────────────
  // ONE payload collector shared by Complete Sale AND Save as Draft (PRD
  // Phase 8) — the draft carries exactly the same entries/serials/customer/
  // payment data the confirm flow books, so the two paths never drift.
  const checkoutPayload = () => ({
    userId: DEFAULT_USER_ID,
    entries: cart.map((l) => ({
      productId: l.productId,
      quantity: l.quantity,
      unitPrice: l.unitPrice,
      soldSerials: l.serials,
    })),
    customerName,
    customerMobile,
    customerAddress,
    paymentMethod: method,
    paidAmount: method === 'due' ? 0 : paidNow.trim() === '' ? undefined : Math.max(0, Number(paidNow) || 0),
    note,
    // v2.69.0 PRD Phase 7 — sales attribution (same convention as the other
    // admin money flows: AdminReturns/AdminPurchases/AdminDamaged use 'admin').
    createdBy: 'admin',
  });

  // v2.35.0 audit: same-frame double-tap guard — two clicks before setBusy
  // commits used to create TWO bills and deduct stock twice.
  const completeSaleBusyRef = useRef(false);
  const completeSale = async () => {
    if (completeSaleBusyRef.current || busy) return; // busy also covers a draft save in flight
    if (cart.length === 0) {
      adminToast(t('qsell.cartEmptyErr'), 'err');
      return;
    }
    completeSaleBusyRef.current = true;
    setBusy(true);
    try {
      const { bill } = await createCartBillOffline(checkoutPayload());
      setDone(bill);
      setCart([]);
      setConfirmClear(false);
      setStep('done');
      setCustomerName('');
      setCustomerMobile('');
      setCustomerAddress('');
      setMethod('cash');
      setPaidNow('');
      setNote('');
      adminToast(`${t('qsell.done')} · ${bill.billNumber}`);
    } catch (err) {
      adminToast((err as Error)?.message || t('c.error'), 'err');
    } finally {
      completeSaleBusyRef.current = false;
      setBusy(false);
    }
  };

  // PRD Phase 8 — park the cart as a DRAFT bill: number reserved, NO stock
  // moved, NO money booked, no receipt. Same guards + same payload as the
  // confirm flow; createDraftBillOffline fires notifyLocalDataChanged →
  // every admin page's useAdminDataTick reloads (the same data-tick refresh
  // path a completed sale uses).
  const saveDraftBusyRef = useRef(false);
  const saveDraft = async () => {
    if (saveDraftBusyRef.current || busy) return;
    if (cart.length === 0) {
      adminToast(t('qsell.cartEmptyErr'), 'err');
      return;
    }
    saveDraftBusyRef.current = true;
    setDraftBusy(true);
    setBusy(true);
    try {
      await createDraftBillOffline(checkoutPayload());
      // post-success reset — the confirm flow's reset minus the done screen/
      // print (a draft has no receipt): clear cart + checkout fields, then
      // the same startNewSale reset lands back on the shop step
      setCart([]);
      setConfirmClear(false);
      setCustomerName('');
      setCustomerMobile('');
      setCustomerAddress('');
      setMethod('cash');
      setPaidNow('');
      setNote('');
      startNewSale();
      onCartChangeRef.current?.(0, 0);
      adminToast(t('bills.draftSaved'));
    } catch (err) {
      adminToast((err as Error)?.message || t('c.error'), 'err');
    } finally {
      saveDraftBusyRef.current = false;
      setDraftBusy(false);
      setBusy(false);
    }
  };

  const startNewSale = () => {
    setDone(null);
    setStep('shop');
    setCategoryId(null);
    setSearch('');
    setCatSearch('');
    setEditing(null);
  };

  const close = () => {
    onClose();
    // after a completed sale the whole flow resets (after the animation frame)
    if (done) window.setTimeout(startNewSale, 50);
  };

  // ── the scan dialog (PRD Phase 8) — rendered as a sibling of EVERY step
  // view below, so a hardware scan works from anywhere in the flow ──
  const scanDialog = (
    <Modal
      open={scanOpen}
      onClose={closeScanDialog}
      title={
        <span className="flex items-center gap-2">
          <ScanLine size={17} className="text-[#258BFF]" /> {t('bills.scanTitle')}
        </span>
      }
      footer={
        <Btn variant="outline" onClick={closeScanDialog}>
          {t('c.close')}
        </Btn>
      }
    >
      <div className="space-y-3.5">
        <p className="flex items-start gap-1.5 rounded-lg bg-[var(--psa-hover)] px-3 py-2 text-[11px] leading-snug text-[var(--psa-muted)]">
          <ScanLine size={12} className="mt-0.5 shrink-0 text-[#1769FF]" />
          {t('bills.scanHint')}
        </p>

        {/* manual entry — a scanner gun burst never lands here (the wedge
            listener consumes it), so human typing stays untouched */}
        <Field label={t('bills.scanManual')}>
          <div className="flex items-center gap-2">
            <TextInput
              value={scanCode}
              onChange={(e) => setScanCode(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') submitScanCode();
              }}
              autoFocus
            />
            <Btn onClick={submitScanCode} disabled={!scanCode.trim()} className="shrink-0">
              {t('c.confirm')}
            </Btn>
          </div>
        </Field>

        {/* camera area — started/stopped explicitly; the stream dies with the
            dialog close, the modal close and the unmount (never leaks) */}
        <div>
          <span className="block text-xs font-semibold text-[var(--psa-sub)] mb-1.5">{t('bills.scanCamera')}</span>
          <div className="relative overflow-hidden rounded-xl border border-[var(--psa-border)] bg-[#061638] aspect-[4/3]">
            <video ref={scanVideoRef} muted playsInline aria-hidden="true" className={`h-full w-full object-cover ${scanCamOn ? '' : 'opacity-0'}`} />
            {!scanCamOn && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-2">
                {scanCamStarting ? (
                  <>
                    <span className="inline-block w-5 h-5 rounded-full border-2 border-white/25 border-t-white animate-spin" />
                    <span className="text-xs font-semibold text-white/80">{t('bills.startingCam')}</span>
                  </>
                ) : (
                  <ScanLine size={26} className="text-white/30" />
                )}
              </div>
            )}
          </div>
          <div className="mt-2">
            {scanCamOn ? (
              <Btn variant="outline" size="sm" onClick={stopScanCamera}>
                {t('bills.stopCam')}
              </Btn>
            ) : (
              <Btn variant="soft" size="sm" onClick={() => void startScanCamera()} disabled={scanCamStarting}>
                {t('bills.scanCamera')}
              </Btn>
            )}
          </div>
        </div>
      </div>
    </Modal>
  );

  const cartBar = cart.length > 0 && (
    <button
      type="button"
      onClick={() => setStep('cart')}
      className="w-full flex items-center justify-between gap-3 rounded-xl bg-gradient-to-r from-[#258BFF] to-[#1769FF] px-4 py-3 text-left text-white shadow-[0_4px_12px_rgba(37,139,255,0.35)] transition-transform hover:scale-[1.01] active:scale-[0.99]"
    >
      <span className="flex items-center gap-2.5 min-w-0">
        <ShoppingCart size={18} className="shrink-0" />
        <span className="text-sm font-bold truncate">
          {cartQty} {t('cart.items')} · {t('cart.inCart')} {fmtMoney(cartSubtotal)}
        </span>
      </span>
      <span className="text-xs font-bold shrink-0 uppercase tracking-wide">{t('cart.checkout')} →</span>
    </button>
  );

  // PRD Phase 5 — the POS scan bar: quick-scan focus field + fast-scan
  // toggle + scanner-status pill, rendered at the top of the shop AND cart
  // steps so a scan is always one keystroke away and the mode is always
  // visible. v2.75.0: the pill proves the scanner device is detected — it
  // lights up on every hardware burst (USB / Bluetooth keyboard-wedge gun).
  const posScanBar = (
    <div className="flex items-center gap-2 rounded-xl border border-[var(--psa-border)] bg-[var(--psa-card)] px-3 py-2" data-testid="pos-scan-bar">
      <ScanLine size={15} className="text-[#258BFF] shrink-0" />
      <TextInput
        value={quickScan}
        onChange={(e) => setQuickScan(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') submitQuickScan();
        }}
        placeholder={t('cart.quickScan')}
        className="!px-0 !border-0 !bg-transparent grow min-w-0 text-[13px]"
        data-testid="pos-quick-scan"
      />
      <kbd className="shrink-0 rounded border border-[var(--psa-border)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--psa-faint)] hidden sm:block">Enter</kbd>
      {/* v2.75.0 — scanner device detection pill (green pulse on any burst) */}
      <span
        data-testid="pos-scanner-pill"
        title={t('cart.scannerHint')}
        className={`shrink-0 inline-flex items-center gap-1 rounded-lg border px-2 py-1.5 text-[10px] font-bold transition-colors ${
          devScanFlash
            ? 'bg-[var(--psa-soft-green)] border-[#10B981]/40 text-[#10B981]'
            : 'bg-[var(--psa-hover)] border-[var(--psa-border)] text-[var(--psa-muted)]'
        }`}
      >
        <span className="relative flex w-1.5 h-1.5">
          {devScanFlash && <span className="absolute inline-flex w-full h-full rounded-full bg-[#10B981] opacity-60 animate-ping" />}
          <span className={`relative inline-flex w-1.5 h-1.5 rounded-full ${devScanFlash ? 'bg-[#10B981]' : 'bg-[var(--psa-faint)]'}`} />
        </span>
        {devScanFlash ? t('cart.scannerDetected') : t('cart.scannerReady')}
      </span>
      <button
        type="button"
        onClick={toggleFastScan}
        title={fastScan ? t('cart.fastScanOn') : t('cart.fastScanOff')}
        aria-label={fastScan ? t('cart.fastScanOn') : t('cart.fastScanOff')}
        data-testid="pos-fast-scan"
        className={`shrink-0 flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-bold transition-colors ${
          fastScan
            ? 'bg-[var(--psa-soft-green)] border-[#10B981]/30 text-[#10B981]'
            : 'bg-[var(--psa-hover)] border-[var(--psa-border)] text-[var(--psa-muted)]'
        }`}
      >
        <Zap size={12} className={fastScan ? '' : 'opacity-50'} />
        {t('cart.fastScan')}
        <span className={`ml-0.5 rounded px-1 py-px text-[9px] font-black ${fastScan ? 'bg-[#10B981] text-white' : 'bg-[var(--psa-faint)]/40 text-[var(--psa-muted)]'}`}>
          {fastScan ? 'ON' : 'OFF'}
        </span>
      </button>
    </div>
  );

  // ══════════════════════════════════════════════════════════════
  // DONE — sale completed
  // ══════════════════════════════════════════════════════════════
  if (step === 'done' && done) {
    const b = done;
    // fragment: the scan dialog rides along as a sibling of every step view
    return (
      <>
      <Modal
        open={open}
        onClose={close}
        title={
          <span className="flex items-center gap-2 text-[#10B981]">
            <CheckCircle2 size={18} /> {t('qsell.done')}
          </span>
        }
        footer={
          <>
            <Btn variant="outline" onClick={close}>
              {t('c.close')}
            </Btn>
            <Btn variant="soft" onClick={() => void printBillReceipt(b, lang)}>
              <Printer size={15} /> {t('qsell.printReceipt')}
            </Btn>
            <Btn variant="green" onClick={startNewSale}>
              <RotateCcw size={15} /> {t('qsell.sellAgain')}
            </Btn>
          </>
        }
      >
        <div className="text-center py-2">
          <div className="mx-auto w-14 h-14 rounded-full bg-[var(--psa-soft-green)] flex items-center justify-center mb-3">
            <CheckCircle2 size={28} className="text-[#10B981]" />
          </div>
          <p className="text-lg font-bold text-[var(--psa-ink)]">
            {b.items.length} {t('cart.items')}
          </p>
          <p className="text-2xl font-black text-[#1769FF] tabular-nums mt-1">{fmtMoney(b.total)}</p>
          <div className="flex items-center justify-center gap-2 mt-2 flex-wrap">
            <Badge tone="slate">
              {t('bills.billNo')}: {b.billNumber}
            </Badge>
            <Badge tone="green">{b.items.reduce((s, i) => s + (i.quantity || 0), 0)} {t('cart.items')}</Badge>
            {b.customerName && b.customerName !== 'Walk-in Customer' && <Badge tone="orange">{b.customerName}</Badge>}
          </div>
          {/* bought items — name × qty, category beneath */}
          <div className="mt-3 rounded-xl border border-[var(--psa-border)] divide-y divide-[var(--psa-line)] text-left max-h-44 overflow-y-auto">
            {b.items.map((it, i) => (
              <div key={i} className="flex items-center justify-between gap-3 px-3.5 py-2">
                <span className="min-w-0">
                  <span className="block text-[13px] font-semibold text-[var(--psa-ink)] truncate">{it.name}</span>
                  {it.categoryName && (
                    <span className="block text-[10px] font-semibold text-[#1769FF]">
                      <FolderOpen size={9} className="inline -mt-0.5 mr-1" />
                      {it.categoryName}
                    </span>
                  )}
                </span>
                <span className="text-[11px] text-[var(--psa-muted)] tabular-nums shrink-0">
                  {it.quantity} × {fmtMoney(it.unitPrice)}
                </span>
              </div>
            ))}
          </div>
          <p className="text-xs text-[var(--psa-muted)] mt-3">{t('qsell.doneDesc')}</p>
          <Btn size="sm" variant="ghost" className="mt-2" onClick={() => { close(); onGoBills(); }}>
            <ReceiptText size={14} /> {t('qsell.viewBills')}
          </Btn>
        </div>
      </Modal>
      {scanDialog}
      </>
    );
  }

  // ══════════════════════════════════════════════════════════════
  // QTY / PRICE SHEET — opened by tapping a product
  // ══════════════════════════════════════════════════════════════
  if (editing && editProduct) {
    const isNew = editing.editIndex < 0;
    return (
      <>
      <Modal
        open={open}
        onClose={close}
        title={
          <span className="flex items-center gap-2">
            <ShoppingCart size={17} className="text-[#258BFF]" /> {t('qsell.saleDetails')}
          </span>
        }
        footer={
          <>
            <Btn
              variant="outline"
              onClick={() => {
                setEditing(null);
                // coming from the cart view → go back to the cart
                if (!isNew) setStep('cart');
              }}
            >
              {t('c.cancel')}
            </Btn>
            <Btn onClick={addToCart} disabled={editQtyNum <= 0 || editOverStock || (editAvailableSerials.length > 0 && editing.serials.length !== editSerialsNeeded)}>
              {isNew ? <Plus size={15} /> : <Check size={15} />}
              {isNew ? t('cart.add') : t('cart.update')} · {fmtMoney(editTotal)}
            </Btn>
          </>
        }
      >
        <div className="space-y-3.5">
          {/* product summary */}
          <div className="flex items-center justify-between gap-3 bg-[var(--psa-soft-orange)] rounded-xl p-3">
            <div className="min-w-0">
              <p className="text-sm font-bold text-[var(--psa-ink)] truncate">{editProduct.name}</p>
              <p className="text-[11px] text-[var(--psa-muted)]">
                {editProduct.categoryId && catNameOf(editProduct.categoryId) && (
                  <span className="font-semibold text-[#1769FF] mr-2">{catNameOf(editProduct.categoryId)}</span>
                )}
                {t('qsell.stockLeft')}: <b className="text-[var(--psa-ink)]">{editProduct.quantity}</b>
              </p>
            </div>
            <Badge tone={editOverStock ? 'red' : 'orange'}>{editOverStock ? t('qsell.errStock') : fmtMoney(editTotal)}</Badge>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <Field label={t('prod.qty')} hint={editOverStock ? `${t('qsell.errStock')} (${editProduct.quantity})` : undefined}>
              <TextInput
                type="number"
                min="1"
                max={editProduct.quantity}
                value={editing.qty}
                onChange={(e) => {
                  const v = e.target.value;
                  setEditing((prev) => {
                    if (!prev) return prev;
                    const n = Math.max(0, Math.floor(Number(v) || 0));
                    return { ...prev, qty: v, serials: prev.serials.slice(0, Math.min(n, editAvailableSerials.length)) };
                  });
                }}
                autoFocus
              />
            </Field>
            <Field label={t('prod.rate') + ' — ' + t('prod.sellingPrice')}>
              <TextInput
                type="number"
                min="0"
                value={editing.rate}
                onChange={(e) => setEditing((prev) => (prev ? { ...prev, rate: e.target.value } : prev))}
              />
            </Field>
          </div>

          {/* serial picker — the customer's exact unit(s) */}
          {editAvailableSerials.length > 0 && (
            <Field
              label={`${t('qsell.pickSerial')} — ${editing.serials.length}/${editSerialsNeeded}`}
              hint={t('qsell.pickSerialHint')}
            >
              <div className="max-h-44 overflow-y-auto rounded-xl border border-[var(--psa-border)] divide-y divide-[var(--psa-line)]">
                {editAvailableSerials.map((sn) => {
                  const takenElsewhere = editTakenSerials.has(sn.toLowerCase());
                  const picked = editing.serials.some((x) => x.toLowerCase() === sn.toLowerCase());
                  const disabled = takenElsewhere && !picked;
                  return (
                    <button
                      key={sn}
                      type="button"
                      disabled={disabled}
                      onClick={() =>
                        setEditing((prev) => {
                          if (!prev) return prev;
                          const has = prev.serials.some((x) => x.toLowerCase() === sn.toLowerCase());
                          if (has) return { ...prev, serials: prev.serials.filter((x) => x.toLowerCase() !== sn.toLowerCase()) };
                          if (prev.serials.length < editSerialsNeeded) return { ...prev, serials: [...prev.serials, sn] };
                          return prev;
                        })
                      }
                      className={`w-full flex items-center justify-between gap-2 px-3.5 py-2 text-left text-sm transition-colors ${
                        picked ? 'bg-[var(--psa-soft-orange)]' : disabled ? 'opacity-40' : 'hover:bg-[var(--psa-row-hover)]'
                      }`}
                    >
                      <span className="font-mono text-[13px] text-[var(--psa-ink)] truncate">{sn}</span>
                      {picked ? <Check size={14} className="text-[#1769FF] shrink-0" /> : takenElsewhere ? <Hash size={12} className="text-[var(--psa-faint)] shrink-0" /> : null}
                    </button>
                  );
                })}
              </div>
            </Field>
          )}

          {/* live line total */}
          <div className="flex items-center justify-between border-t border-[var(--psa-border)] pt-3">
            <span className="text-sm font-semibold text-[var(--psa-muted)]">
              {editQtyNum} × {fmtMoney(editRateNum)}
            </span>
            <span className="text-xl font-black text-[#1769FF] tabular-nums">{fmtMoney(editTotal)}</span>
          </div>
        </div>
      </Modal>
      {scanDialog}
      </>
    );
  }

  // ══════════════════════════════════════════════════════════════
  // CART — all lines + totals
  // ══════════════════════════════════════════════════════════════
  if (step === 'cart') {
    return (
      <>
      <Modal
        open={open}
        onClose={close}
        title={
          <span className="flex items-center gap-2">
            <ShoppingCart size={17} className="text-[#258BFF]" /> {t('cart.title')}
            <Badge tone="orange">{cart.length}</Badge>
          </span>
        }
        footer={
          confirmClear ? (
            <>
              <Btn variant="outline" onClick={() => setConfirmClear(false)}>
                {t('c.cancel')}
              </Btn>
              <Btn variant="danger" onClick={clearCart}>
                <Trash2 size={15} /> {t('cart.clear')}
              </Btn>
            </>
          ) : (
            <>
              <Btn variant="outline" onClick={() => setStep('shop')}>
                <Plus size={15} /> {t('cart.addMore')}
              </Btn>
              <Btn variant="green" onClick={() => setStep('checkout')} disabled={cart.length === 0}>
                <ShoppingCart size={15} /> {t('cart.checkout')} · {fmtMoney(grand)}
              </Btn>
            </>
          )
        }
      >
        {cart.length === 0 ? (
          <div className="py-8 text-center">
            <PackageOpen size={34} className="mx-auto text-[var(--psa-faint)] mb-3" />
            <p className="text-sm text-[var(--psa-muted)]">{t('cart.empty')}</p>
            {/* v2.75.0 — the scan-anywhere promise, visible where the seller looks */}
            <p className="mt-2 flex items-center justify-center gap-1.5 text-[11px] font-semibold text-[#1769FF]">
              <ScanLine size={12} /> {t('cart.emptyScan')}
            </p>
            <Btn size="sm" className="mt-4" onClick={() => setStep('shop')}>
              <Plus size={14} /> {t('cart.addMore')}
            </Btn>
          </div>
        ) : (
          <div className="space-y-3">
            {/* v2.75.0 — the scan bar rides along in the cart: a scan adds its
                barcode ONCE (repeat scan of the same code = duplicate, never
                auto-incremented) without leaving the view */}
            {posScanBar}
            {/* lines */}
            <div className="rounded-xl border border-[var(--psa-border)] divide-y divide-[var(--psa-line)]">
              {cart.map((l, idx) => {
                const lg = lineGst(l);
                return (
                <div key={`${l.productId}-${idx}`} className="flex items-start justify-between gap-2 px-3.5 py-3">
                  <div className="min-w-0 grow">
                    <p className="text-sm font-bold text-[var(--psa-ink)] truncate">{l.name}</p>
                    <div className="flex items-center gap-1.5 flex-wrap mt-0.5">
                      {l.categoryName && (
                        <span className="inline-flex items-center gap-1 rounded-md bg-[var(--psa-hover)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--psa-muted)]">
                          <FolderOpen size={9} className="text-[#1769FF]" /> {l.categoryName}
                        </span>
                      )}
                      <span className="text-[11px] text-[var(--psa-muted)] tabular-nums">
                        {l.quantity} × {fmtMoney(l.unitPrice)}
                      </span>
                    </div>
                    {/* PRD Phase 5 (5.5) — the line's CGST/SGST carve-out, visible while billing */}
                    {lg && (
                      <span
                        data-testid={`cart-line-gst-${idx}`}
                        className="mt-1 inline-flex items-center gap-1 rounded-md bg-[var(--psa-hover)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--psa-muted)] tabular-nums"
                      >
                        {gstMode === 'inclusive' ? 'incl. ' : '+ '}CGST {fmtMoney(lg.cgst)} · SGST {fmtMoney(lg.sgst)}
                      </span>
                    )}
                    {l.serials.length > 0 && (
                      <div className="mt-1 flex items-center gap-1 flex-wrap">
                        {l.serials.map((sn) => (
                          <span key={sn} className="inline-flex items-center gap-1 rounded-md bg-[var(--psa-hover)] border border-[var(--psa-border)] px-1.5 py-0.5 text-[10px] font-mono text-[var(--psa-ink)]">
                            <Hash size={9} className="text-[#1769FF]" /> {sn}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                  <div className="flex flex-col items-end gap-1 shrink-0">
                    <span className="text-sm font-black text-[var(--psa-ink)] tabular-nums">{fmtMoney(lineTotal(l))}</span>
                    <div className="flex items-center gap-0.5">
                      <button
                        type="button"
                        onClick={() => openForLine(idx)}
                        title={t('cart.edit')}
                        aria-label={t('cart.edit')}
                        className="w-7 h-7 rounded-lg flex items-center justify-center text-[var(--psa-muted)] hover:bg-[var(--psa-hover2)] hover:text-[#1769FF] transition-colors"
                      >
                        <Pencil size={13} />
                      </button>
                      <button
                        type="button"
                        onClick={() => removeLine(idx)}
                        title={t('cart.remove')}
                        aria-label={t('cart.remove')}
                        className="w-7 h-7 rounded-lg flex items-center justify-center text-[#F04458] hover:bg-[var(--psa-soft-red)] transition-colors"
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </div>
                </div>
                );
              })}
            </div>

            {/* totals */}
            <div className="rounded-xl bg-[var(--psa-hover)] px-4 py-3 space-y-1.5">
              <div className="flex items-center justify-between text-[13px]">
                <span className="text-[var(--psa-muted)] font-semibold">
                  {t('cart.subtotal')} ({cartQty} {t('cart.items')})
                </span>
                <span className="font-bold text-[var(--psa-ink)] tabular-nums">{fmtMoney(cartSubtotal)}</span>
              </div>
              {gstOn && breakup && (
                gstMode === 'inclusive' ? (
                  // inclusive — the tax is carved OUT of the subtotal:
                  // TAXABLE + CGST + SGST must read back exactly the plate
                  <>
                    <div className="flex items-center justify-between text-[11px] text-[var(--psa-muted)]">
                      <span>TAXABLE</span>
                      <span className="tabular-nums" data-testid="cart-gst-taxable">{fmtMoney(breakup.taxable)}</span>
                    </div>
                    <div className="flex items-center justify-between text-[11px] text-[var(--psa-muted)]">
                      <span>CGST @ {halfRate(billSettings?.gstRate || 0)}%</span>
                      <span className="tabular-nums" data-testid="cart-gst-cgst">{fmtMoney(breakup.cgst)}</span>
                    </div>
                    <div className="flex items-center justify-between text-[11px] text-[var(--psa-muted)]">
                      <span>SGST @ {halfRate(billSettings?.gstRate || 0)}%</span>
                      <span className="tabular-nums" data-testid="cart-gst-sgst">{fmtMoney(breakup.sgst)}</span>
                    </div>
                  </>
                ) : (
                  <>
                    <div className="flex items-center justify-between text-[11px] text-[var(--psa-muted)]">
                      <span>CGST @ {halfRate(billSettings?.gstRate || 0)}%</span>
                      <span className="tabular-nums" data-testid="cart-gst-cgst">{fmtMoney(breakup.cgst)}</span>
                    </div>
                    <div className="flex items-center justify-between text-[11px] text-[var(--psa-muted)]">
                      <span>SGST @ {halfRate(billSettings?.gstRate || 0)}%</span>
                      <span className="tabular-nums" data-testid="cart-gst-sgst">{fmtMoney(breakup.sgst)}</span>
                    </div>
                  </>
                )
              )}
              <div className="flex items-center justify-between border-t border-[var(--psa-border)] pt-2">
                <span className="text-sm font-bold text-[var(--psa-ink)]">{t('bills.grandTotal')}</span>
                <span className="text-xl font-black text-[#1769FF] tabular-nums">{fmtMoney(grand)}</span>
              </div>
            </div>

            {/* the cart is NOT a sale yet — stock & history move only on Complete Sale */}
            <p className="flex items-start gap-1.5 rounded-lg bg-[var(--psa-hover)] px-3 py-2 text-[11px] leading-snug text-[var(--psa-muted)]">
              <AlertTriangle size={12} className="mt-0.5 shrink-0 text-[#1769FF]" />
              {t('cart.pendingNote')}
            </p>

            {!confirmClear && (
              <button
                type="button"
                onClick={() => setConfirmClear(true)}
                className="w-full flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-semibold text-[#F04458] hover:bg-[var(--psa-soft-red)] transition-colors"
              >
                <Trash2 size={12} /> {t('cart.clear')}
              </button>
            )}
          </div>
        )}
      </Modal>
      {scanDialog}
      </>
    );
  }

  // ══════════════════════════════════════════════════════════════
  // CHECKOUT — customer + payment
  // ══════════════════════════════════════════════════════════════
  if (step === 'checkout') {
    return (
      <>
      <Modal
        open={open}
        onClose={close}
        title={
          <span className="flex items-center gap-2">
            <ShoppingCart size={17} className="text-[#258BFF]" /> {t('cart.checkout')}
          </span>
        }
        footer={
          <>
            <Btn variant="outline" onClick={() => setStep('cart')} disabled={busy}>
              <ArrowLeft size={15} /> {t('qsell.changeCategory')}
            </Btn>
            {/* PRD Phase 8 — the cart parks as a DRAFT: no stock, no money */}
            <Btn variant="soft" onClick={saveDraft} disabled={busy || cart.length === 0}>
              {draftBusy ? <span className="inline-block w-4 h-4 rounded-full border-2 border-[#1769FF]/30 border-t-[#1769FF] animate-spin" /> : <Save size={15} />}
              {t('bills.saveDraft')}
            </Btn>
            <Btn variant="green" onClick={completeSale} disabled={busy || cart.length === 0}>
              {busy ? <span className="inline-block w-4 h-4 rounded-full border-2 border-white/40 border-t-white animate-spin" /> : <CheckCircle2 size={15} />}
              {t('qsell.complete')} · {fmtMoney(grand)}
            </Btn>
          </>
        }
      >
        <div className="space-y-3.5">
          {/* compact cart recap */}
          <button
            type="button"
            onClick={() => setStep('cart')}
            className="w-full flex items-center justify-between gap-3 rounded-xl bg-[var(--psa-soft-orange)] px-3.5 py-2.5 text-left transition-colors hover:bg-[var(--psa-hover)]"
          >
            <span className="flex items-center gap-2 min-w-0">
              <ShoppingCart size={14} className="text-[#1769FF] shrink-0" />
              <span className="text-sm font-semibold text-[var(--psa-ink)] truncate">
                {cart.length} {t('cart.items')} · {cartQty} pcs
              </span>
            </span>
            <span className="text-base font-black text-[#1769FF] tabular-nums shrink-0">{fmtMoney(grand)}</span>
          </button>

          <div className="grid grid-cols-2 gap-3">
            <Field label={t('qsell.customer')}>
              <TextInput value={customerName} onChange={(e) => setCustomerName(e.target.value)} placeholder={t('due.walkIn')} />
            </Field>
            <Field label={t('qsell.mobile')}>
              <TextInput value={customerMobile} onChange={(e) => setCustomerMobile(e.target.value)} inputMode="tel" />
            </Field>
          </div>

          {/* v2.37.0 — the Due Book, visible WHILE billing: matches the typed
              mobile (exact digits) or name and lists every open due */}
          {pastDues.length > 0 && (
            <div className="rounded-xl border border-[#F04458]/25 bg-[var(--psa-soft-red)] px-3.5 py-3 space-y-1.5" data-testid="cart-past-due">
              <p className="flex items-center justify-between gap-2 text-xs font-bold text-[#F04458]">
                <span className="truncate">{t('cart.pastDue')}</span>
                <span className="tabular-nums shrink-0">{fmtMoney(pastDueTotal)}</span>
              </p>
              <div className="space-y-0.5 max-h-24 overflow-y-auto">
                {pastDues.slice(0, 6).map((h, i) => (
                  <p key={`${h.tag}-${h.label}-${i}`} className="flex items-center justify-between gap-2 text-[11px] text-[var(--psa-sub)]">
                    <span className="truncate">
                      {h.tag === 'bill' ? `${t('cart.pastDueBillTag')} ${h.label}` : `${t('cart.pastDueEntryTag')} · ${h.label}`}
                    </span>
                    <span className="tabular-nums shrink-0 pl-2">{fmtMoney(h.due)}</span>
                  </p>
                ))}
                {pastDues.length > 6 && (
                  <p className="text-[10px] text-[var(--psa-faint)]">
                    +{pastDues.length - 6} {t('cart.pastDueMore')}
                  </p>
                )}
              </div>
            </div>
          )}

          <Field label={t('qsell.address')}>
            <TextInput value={customerAddress} onChange={(e) => setCustomerAddress(e.target.value)} />
          </Field>

          <Field label={t('bills.method')}>
            <div className="flex flex-wrap gap-1.5 pt-0.5">
              {METHODS.map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => {
                    setMethod(m);
                    if (m === 'due') setPaidNow('');
                  }}
                  className={`px-3.5 py-2 rounded-lg text-xs font-semibold border transition-colors ${
                    method === m
                      ? 'bg-[var(--psa-soft-orange)] border-[#258BFF] text-[#1769FF]'
                      : 'bg-[var(--psa-card)] border-[var(--psa-field-border)] text-[var(--psa-muted)] hover:border-[#258BFF]/50'
                  }`}
                >
                  {m === 'cash' ? t('c.cash') : m === 'card' ? t('c.card') : m === 'upi' ? 'UPI' : t('c.due')}
                </button>
              ))}
            </div>
          </Field>

          {/* বাকি → the bill lands in the Due Book; otherwise optional part-payment */}
          {method === 'due' ? (
            <p className="text-xs text-[var(--psa-amber-ink)] bg-[var(--psa-soft-amber)] rounded-lg p-2.5">{t('qsell.dueNote')}</p>
          ) : (
            <Field label={t('cart.paidNow')}>
              <TextInput
                type="number"
                min="0"
                inputMode="decimal"
                value={paidNow}
                onChange={(e) => setPaidNow(e.target.value)}
                placeholder={`0 – ${fmtMoney(grand)}`}
              />
            </Field>
          )}

          <Field label={t('qsell.note')}>
            <TextInput value={note} onChange={(e) => setNote(e.target.value)} />
          </Field>

          {/* final amount */}
          <div className="rounded-xl bg-[var(--psa-hover)] px-4 py-3 space-y-1.5">
            <div className="flex items-center justify-between text-[13px]">
              <span className="text-[var(--psa-muted)] font-semibold">{t('cart.subtotal')}</span>
              <span className="font-bold text-[var(--psa-ink)] tabular-nums">{fmtMoney(cartSubtotal)}</span>
            </div>
            {gstOn && breakup && (
              gstMode === 'inclusive' ? (
                // v2.52.0 audit — inclusive plate on the checkout summary:
                // the tax is carved OUT of the total, so show taxable + CGST/SGST
                // instead of a misleading "+ GST" row above the grand total.
                // PRD Phase 5 (5.5) — CGST and SGST now split onto their own rows.
                <>
                  <div className="flex items-center justify-between text-[11px] text-[var(--psa-muted)]">
                    <span>TAXABLE</span>
                    <span className="tabular-nums" data-testid="checkout-gst-taxable">{fmtMoney(breakup.taxable)}</span>
                  </div>
                  <div className="flex items-center justify-between text-[11px] text-[var(--psa-muted)]">
                    <span>CGST @ {halfRate(billSettings?.gstRate || 0)}%</span>
                    <span className="tabular-nums" data-testid="checkout-gst-cgst">{fmtMoney(breakup.cgst)}</span>
                  </div>
                  <div className="flex items-center justify-between text-[11px] text-[var(--psa-muted)]">
                    <span>SGST @ {halfRate(billSettings?.gstRate || 0)}%</span>
                    <span className="tabular-nums" data-testid="checkout-gst-sgst">{fmtMoney(breakup.sgst)}</span>
                  </div>
                </>
              ) : (
                <>
                  <div className="flex items-center justify-between text-[11px] text-[var(--psa-muted)]">
                    <span>CGST @ {halfRate(billSettings?.gstRate || 0)}%</span>
                    <span className="tabular-nums" data-testid="checkout-gst-cgst">{fmtMoney(breakup.cgst)}</span>
                  </div>
                  <div className="flex items-center justify-between text-[11px] text-[var(--psa-muted)]">
                    <span>SGST @ {halfRate(billSettings?.gstRate || 0)}%</span>
                    <span className="tabular-nums" data-testid="checkout-gst-sgst">{fmtMoney(breakup.sgst)}</span>
                  </div>
                </>
              )
            )}
            <div className="flex items-center justify-between border-t border-[var(--psa-border)] pt-2">
              <span className="text-sm font-bold text-[var(--psa-ink)]">{t('bills.grandTotal')}</span>
              <span className="text-xl font-black text-[#1769FF] tabular-nums">{fmtMoney(grand)}</span>
            </div>
            {duePreview > 0 && (
              <div className="flex items-center justify-between pt-0.5" data-testid="cart-due-remain">
                <span className="text-[12px] font-semibold text-[#F04458]">{t('cart.dueRemain')}</span>
                <span className="text-sm font-bold text-[#F04458] tabular-nums">{fmtMoney(duePreview)}</span>
              </div>
            )}
            {gstOn && breakup && cartSubtotal > 0 && (
              <p className="text-[11px] text-[var(--psa-muted)]">
                {gstMode === 'inclusive'
                  ? taf('qsell.gstNoteIn', lang, {
                      rate: billSettings?.gstRate || 0,
                      half: halfRate(billSettings?.gstRate || 0),
                      taxable: fmtMoney(breakup.taxable),
                      cgst: fmtMoney(breakup.cgst),
                      sgst: fmtMoney(breakup.sgst),
                      grand: fmtMoney(grand),
                    })
                  : taf('qsell.gstNote', lang, { rate: billSettings?.gstRate || 0, gst: fmtMoney(breakup.gstAmount), grand: fmtMoney(grand) })}
              </p>
            )}
          </div>

          {/* the cart is NOT a sale yet — stock & history move only on Complete Sale */}
          <p className="flex items-start gap-1.5 rounded-lg bg-[var(--psa-hover)] px-3 py-2 text-[11px] leading-snug text-[var(--psa-muted)]">
            <AlertTriangle size={12} className="mt-0.5 shrink-0 text-[#1769FF]" />
            {t('cart.pendingNote')}
          </p>
        </div>
      </Modal>
      {scanDialog}
      </>
    );
  }

  // ══════════════════════════════════════════════════════════════
  // SHOP — category → product (the default view)
  // ══════════════════════════════════════════════════════════════
  return (
    <>
    <Modal
      open={open}
      onClose={close}
      title={
        <span className="flex items-center gap-2">
          <ShoppingCart size={17} className="text-[#258BFF]" /> {t('shell.newSale')}
        </span>
      }
      footer={cartBar || <Btn variant="outline" onClick={close}>{t('c.close')}</Btn>}
    >
      {/* PRD Phase 5 — quick-scan focus field + fast-scan toggle stay ready at
          the top of the shop step (category AND product views) */}
      {posScanBar}
      <div className="mt-3">
      {!activeCat ? (
        <>
          <Field label={t('qsell.pickCategory')}>
            <div className="relative">
              <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--psa-faint)]" />
              <TextInput
                value={catSearch}
                onChange={(e) => setCatSearch(e.target.value)}
                placeholder={t('qsell.searchCategory')}
                className="!pl-9"
                autoFocus
              />
            </div>
          </Field>

          <div className="mt-3 max-h-80 overflow-y-auto rounded-xl border border-[var(--psa-border)] divide-y divide-[var(--psa-line)]">
            {loading ? (
              <p className="text-sm text-[var(--psa-muted)] text-center py-6">{t('c.loading')}</p>
            ) : catFiltered.length === 0 ? (
              <p className="text-sm text-[var(--psa-muted)] text-center py-6">{t('qsell.noCategory')}</p>
            ) : (
              catFiltered.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => {
                    setCategoryId(c.id);
                    setSearch('');
                  }}
                  className="w-full flex items-center justify-between gap-3 px-4 py-3 text-left hover:bg-[var(--psa-row-hover)] transition-colors"
                >
                  <span className="min-w-0 flex items-center gap-2.5">
                    <span className="shrink-0 w-8 h-8 rounded-lg bg-[var(--psa-soft-orange)] flex items-center justify-center">
                      <FolderOpen size={15} className="text-[#1769FF]" />
                    </span>
                    <span className="block text-sm font-semibold text-[var(--psa-ink)] truncate">{c.name}</span>
                  </span>
                  <Badge tone={c.count > 0 ? 'slate' : 'amber'}>{taf('qsell.catItems', lang, { n: c.count })}</Badge>
                </button>
              ))
            )}
          </div>
        </>
      ) : (
        <>
          {/* chosen-category chip — tap to go back and change it */}
          <button
            type="button"
            onClick={() => {
              setCategoryId(null);
              setSearch('');
            }}
            className="w-full flex items-center gap-2 rounded-xl bg-[var(--psa-soft-orange)] px-3 py-2.5 text-left transition-colors hover:bg-[var(--psa-hover)]"
          >
            <ArrowLeft size={14} className="text-[#1769FF] shrink-0" />
            <FolderOpen size={14} className="text-[#1769FF] shrink-0" />
            <span className="text-sm font-semibold text-[var(--psa-ink)] truncate flex-1">{activeCat.name}</span>
            <span className="text-[11px] font-semibold text-[#1769FF] shrink-0">{t('qsell.changeCategory')}</span>
          </button>

          <Field label={t('qsell.pickProduct')}>
            <div className="flex items-center gap-2">
              <div className="relative grow">
                <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--psa-faint)]" />
                <TextInput value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t('qsell.searchProduct')} className="!pl-9" autoFocus />
              </div>
              <Btn variant="soft" onClick={openScanDialog} title={t('bills.scan')} aria-label={t('bills.scan')} className="!px-3 shrink-0">
                <ScanLine size={17} />
              </Btn>
            </div>
          </Field>

          <div className="mt-3 max-h-80 overflow-y-auto rounded-xl border border-[var(--psa-border)] divide-y divide-[var(--psa-line)]">
            {loading ? (
              <p className="text-sm text-[var(--psa-muted)] text-center py-6">{t('c.loading')}</p>
            ) : filtered.length === 0 ? (
              <p className="text-sm text-[var(--psa-muted)] text-center py-6">{t('qsell.noProduct')}</p>
            ) : (
              filtered.map((p) => {
                const out = p.quantity <= 0;
                const pSerials = serialsOf(p);
                const inCart = cart.find((l) => l.productId === p.id);
                return (
                  <button
                    key={p.id}
                    type="button"
                    disabled={out}
                    onClick={() => openForProduct(p)}
                    className={`w-full flex items-center justify-between gap-3 px-4 py-3 text-left transition-colors ${
                      out ? 'opacity-50 cursor-not-allowed' : 'hover:bg-[var(--psa-row-hover)]'
                    }`}
                  >
                    <span className="min-w-0">
                      <span className="block text-sm font-semibold text-[var(--psa-ink)] truncate">{p.name}</span>
                      <span className="block text-[11px] text-[var(--psa-faint)]">
                        {out ? (
                          <span className="inline-flex items-center gap-1 text-[#F04458] font-semibold">
                            <AlertTriangle size={11} /> {t('qsell.outOfStock')}
                          </span>
                        ) : (
                          `${t('qsell.stockLeft')}: ${p.quantity}`
                        )}
                      </span>
                      {pSerials.length > 0 && !out && (
                        <span className="mt-0.5 flex items-center gap-1 text-[11px] font-semibold text-[#1769FF]">
                          <Hash size={11} /> S/N: {pSerials.length}
                        </span>
                      )}
                      {inCart && (
                        <span className="mt-1 inline-flex items-center gap-1 rounded-md bg-[var(--psa-soft-green)] px-1.5 py-0.5 text-[10px] font-bold text-[#10B981]">
                          <ShoppingCart size={9} /> {t('cart.inCart')} {inCart.quantity} · {t('cart.remaining')} {Math.max(0, p.quantity - inCart.quantity)}
                        </span>
                      )}
                    </span>
                    <span className="text-sm font-bold text-[var(--psa-ink)] tabular-nums shrink-0">{fmtMoney(p.sellingPrice)}</span>
                  </button>
                );
              })
            )}
          </div>
        </>
      )}
      </div>
    </Modal>
    {scanDialog}
    </>
  );
}
