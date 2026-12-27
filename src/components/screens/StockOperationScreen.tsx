'use client';

import { useEffect, useState, useCallback, useMemo, useRef } from 'react';
import { useAppStore } from '@/store/appStore';
import { t } from '@/lib/i18n';
import { Product, Transaction, StockOutReason } from '@/lib/types';
import { getProductsOffline, createTransactionOffline } from '@/lib/offline-service';
import { round2 } from '@/lib/gst';
import { registerBackModal } from '@/lib/modal-back';
import { playStockOutSound, playSellSound, playStockInSound } from '@/lib/sound-service';
import { ArrowLeft, Search, X, TrendingUp, TrendingDown, ShoppingBag, ReceiptText, AlertTriangle } from 'lucide-react';
import { toast } from 'sonner';
import { motion, AnimatePresence } from 'framer-motion';

const stockOpMeta: Record<string, { icon: React.ElementType; confirmLabel: string }> = {
  STOCK_IN: { icon: TrendingUp, confirmLabel: 'Stock In' },
  STOCK_OUT: { icon: TrendingDown, confirmLabel: 'Stock Out' },
  SELL: { icon: ShoppingBag, confirmLabel: 'Sell' },
};

// v2.58.0 PRD Phase 5 — stock-out reason taxonomy (PRD §6). 'sale' keeps
// today's exact semantics (price > 0, revenue, e-Bill prompt); the other
// five are bookkeeping moves — service excludes them from revenue/profit.
const STOCK_OUT_REASONS: StockOutReason[] = ['sale', 'damaged', 'lost', 'internal-use', 'return-to-supplier', 'other'];
const REASON_LABEL_KEY: Record<StockOutReason, 'reasonSale' | 'reasonDamaged' | 'reasonLost' | 'reasonInternalUse' | 'reasonReturnSupplier' | 'reasonOther'> = {
  sale: 'reasonSale',
  damaged: 'reasonDamaged',
  lost: 'reasonLost',
  'internal-use': 'reasonInternalUse',
  'return-to-supplier': 'reasonReturnSupplier',
  other: 'reasonOther',
};

export default function StockOperationScreen() {
  const user = useAppStore(s => s.user);
  const language = useAppStore(s => s.language);
  const goBack = useAppStore(s => s.goBack);
  const navigateTo = useAppStore(s => s.navigateTo);
  const setPendingBillData = useAppStore(s => s.setPendingBillData);
  const selectedProductId = useAppStore(s => s.selectedProductId);
  const stockOperationType = useAppStore(s => s.stockOperationType);

  const isSell = stockOperationType === 'SELL';
  const isStockOut = stockOperationType === 'STOCK_OUT';
  const isStockIn = stockOperationType === 'STOCK_IN';

  const [product, setProduct] = useState<Product | null>(null);
  const [productName, setProductName] = useState('');
  const [allProducts, setAllProducts] = useState<Product[]>([]);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [quantity, setQuantity] = useState('');
  const [price, setPrice] = useState('');
  const [loading, setLoading] = useState(false);
  const [fetching, setFetching] = useState(true);
  const [showConfirmDialog, setShowConfirmDialog] = useState(false);
  const [billPrompt, setBillPrompt] = useState<Transaction | null>(null);
  // v2.58.0 PRD Phase 5 — supplier / invoice no / note (Stock In) and the
  // stock-out reason taxonomy (owner-approved Q1: non-sale reasons are
  // bookkeeping — excluded from revenue/profit, no price, no e-Bill).
  const [supplier, setSupplier] = useState('');
  const [referenceNo, setReferenceNo] = useState('');
  const [note, setNote] = useState('');
  const [stockOutReason, setStockOutReason] = useState<StockOutReason>('sale');
  const isNonSaleOut = isStockOut && stockOutReason !== 'sale';
  const suggestionsRef = useRef<HTMLDivElement>(null);
  const lastMatchedIdRef = useRef<string | null>(null);
  const preselectedRef = useRef(false);

  // Always search across ALL products — a stale global category filter used to
  // make stock ops fail with "Product not found" for products of other categories.
  const fetchProducts = useCallback(async () => {
    if (!user?.id) return;
    try {
      setFetching(true);
      const products = await getProductsOffline(user.id);
      setAllProducts(products || []);
      setProductName('');
      // v2.58.0 — Phase 5 fields reset with the product entry
      setSupplier('');
      setReferenceNo('');
      setNote('');
      setStockOutReason('sale');
    } catch {
      toast.error(t('error', language));
    } finally {
      setFetching(false);
    }
  }, [user?.id, language]);

  useEffect(() => {
    fetchProducts();
  }, [fetchProducts]);

  // Preselect the product when arriving from Product/Category detail
  useEffect(() => {
    if (preselectedRef.current || fetching) return;
    if (!selectedProductId || allProducts.length === 0) return;
    const pre = allProducts.find(p => p.id === selectedProductId);
    if (pre) {
      setProduct(pre);
      setProductName(pre.name);
      // v2.55.0 audit — a legacy product without prices put the literal string
      // "undefined" into the price input (save is still validated downstream;
      // display-only fix).
      setPrice(stockOperationType === 'STOCK_IN' ? String(pre.purchasePrice ?? '') : String(pre.sellingPrice ?? ''));
      lastMatchedIdRef.current = pre.id;
    }
    preselectedRef.current = true;
  }, [allProducts, fetching, selectedProductId, stockOperationType]);

  // Close suggestions on outside click
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (suggestionsRef.current && !suggestionsRef.current.contains(e.target as Node)) {
        setShowSuggestions(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Hardware/browser back closes open dialogs instead of navigating beneath them
  useEffect(() => {
    if (!showConfirmDialog) return;
    return registerBackModal(() => setShowConfirmDialog(false));
  }, [showConfirmDialog]);

  useEffect(() => {
    if (!billPrompt) return;
    // The transaction is already saved when the prompt shows — "closing"
    // the prompt means skipping the e-Bill, i.e. leave the screen.
    return registerBackModal(handleBillSkip);
  }, [billPrompt]);

  // For non-SELL: auto-match product by exact name
  useEffect(() => {
    if (isSell) return;
    if (!productName.trim()) {
      setProduct(null);
      lastMatchedIdRef.current = null;
      return;
    }
    const matched = allProducts.find(
      p => String(p.name || '').toLowerCase() === productName.trim().toLowerCase()
    );
    if (matched) {
      setProduct(matched);
      // Only auto-fill the price when the matched product CHANGES —
      // re-running per keystroke used to clobber the user's manual edits.
      // v2.54.0 audit — STOCK_OUT now auto-fills too: a shopkeeper typing the
      // product name used to get an EMPTY price field, and confirming like
      // that recorded a ₹0 sale (profit = −full FIFO cost → the profit
      // calculator showed a phantom loss after every such sellout). The
      // preselect path (line below, from Product detail) already defaulted
      // STOCK_OUT to the selling price — the typed path now behaves the same.
      if (lastMatchedIdRef.current !== matched.id) {
        lastMatchedIdRef.current = matched.id;
        if (stockOperationType === 'STOCK_IN') {
          setPrice(String(matched.purchasePrice ?? ''));
        } else if (stockOperationType === 'STOCK_OUT') {
          setPrice(String(matched.sellingPrice ?? ''));
        }
      }
    } else {
      setProduct(null);
      lastMatchedIdRef.current = null;
    }
  }, [productName, allProducts, stockOperationType, isSell]);

  // SELL: filtered suggestions — memoized + capped at 30 rows.
  // Rendering hundreds of dropdown rows per keystroke was a hidden lag source.
  const MAX_SUGGESTIONS = 30;
  const sellSuggestions = useMemo(() => {
    if (!isSell) return [] as Product[];
    const q = productName.trim().toLowerCase();
    if (!q) return allProducts.slice(0, MAX_SUGGESTIONS);
    const matches: Product[] = [];
    for (const p of allProducts) {
      if (p.name.toLowerCase().includes(q)) {
        matches.push(p);
        if (matches.length >= MAX_SUGGESTIONS) break;
      }
    }
    return matches;
  }, [isSell, allProducts, productName]);

  const handleSelectSuggestion = (p: Product) => {
    setProduct(p);
    setProductName('');
    setShowSuggestions(false);
    setPrice(String(p.sellingPrice));
    setQuantity('');
    // v2.58.0 — a fresh product selection starts the optional fields clean
    setSupplier('');
    setReferenceNo('');
    setNote('');
    setStockOutReason('sale');
  };

  const handleProductNameChange = (val: string) => {
    setProductName(val);
    if (isSell) {
      setShowSuggestions(true);
      if (product) {
        setProduct(null);
        setPrice('');
        setQuantity('');
      }
    }
  };

  const getTitle = () => {
    switch (stockOperationType) {
      case 'STOCK_IN': return t('stockInTitle', language);
      case 'STOCK_OUT': return t('stockOutTitle', language);
      case 'SELL': return t('instantSellTitle', language);
      default: return '';
    }
  };

  const getPriceLabel = () => {
    switch (stockOperationType) {
      case 'SELL': return t('sellingPrice', language);
      case 'STOCK_IN': return t('purchasePrice', language);
      case 'STOCK_OUT': return t('price', language);
      default: return t('price', language);
    }
  };

  const getAccentColor = () => {
    switch (stockOperationType) {
      case 'STOCK_IN': return '#F5DEB3';
      case 'STOCK_OUT': return '#ff6b00';
      case 'SELL': return '#A07C3E';
      default: return '#D4A853';
    }
  };

  const handleConfirmClick = () => {
    if (!product?.id || !user?.id || !stockOperationType || !quantity) {
      toast.error(t('error', language));
      return;
    }
    const qty = Number(quantity);
    if (!Number.isInteger(qty) || qty <= 0) {
      toast.error(t('enterQuantity', language));
      return;
    }
    // v2.58.0 Phase 5 — a NON-SALE stock out (damaged/lost/internal-use/
    // return-to-supplier/other) is bookkeeping: no price involved, service
    // records ₹0 and excludes the row from revenue/profit (owner Q1).
    // Everything else keeps today's validation byte-for-byte.
    if (isNonSaleOut) {
      setShowConfirmDialog(true);
      return;
    }
    const unitPrice = Number(price);
    if (!Number.isFinite(unitPrice) || unitPrice < 0) {
      toast.error(t('error', language), { description: 'Price cannot be negative' });
      return;
    }
    // v2.54.0 audit — STOCK_OUT joins the >0 rule: every Stock Out from this
    // screen is a RECORDED SALE (isRevenueSale counts it on the profit
    // calculator). A ₹0 price used to slip through and book the sale with
    // zero revenue — the profit tab then showed the full FIFO cost as a
    // phantom LOSS. (Pure stock corrections go through the product quantity
    // edit, which is correction-flagged and never touches profit.)
    if (unitPrice <= 0) {
      toast.error(t('error', language), {
        description: stockOperationType === 'SELL'
          ? 'Selling price must be greater than 0'
          : stockOperationType === 'STOCK_IN'
            ? 'Purchase price must be greater than 0'
            : 'Price must be greater than 0',
      });
      return;
    }
    setShowConfirmDialog(true);
  };

  // v2.35.0 audit: same-frame double-tap guard (duplicate transactions)
  const confirmBusyRef = useRef(false);
  const handleConfirmYes = async () => {
    setShowConfirmDialog(false);
    if (!product?.id || !user?.id || !stockOperationType) return;
    if (confirmBusyRef.current) return;
    confirmBusyRef.current = true;

    const qty = Number(quantity);
    const unitPrice = Number(price);
    // v2.53.0 audit — round to paisa: 3 × 1.15 must store 3.45, not
    // 3.4499999999999997 (cart lines were already round2ed; the raw
    // single-sale total drifted sub-paisa between report surfaces).
    const totalAmount = round2(qty * unitPrice);

    setLoading(true);
    try {
      const { transaction } = await createTransactionOffline({
        type: stockOperationType,
        productId: product.id,
        quantity: qty,
        unitPrice: isNonSaleOut ? 0 : unitPrice,
        totalAmount: isNonSaleOut ? 0 : totalAmount,
        userId: user.id,
        // v2.58.0 Phase 5 — new optional fields (stored only when filled;
        // legacy-shaped rows stay byte-identical). A non-sale stock out
        // records the reason so isRevenueSale excludes it from revenue.
        ...(isStockOut ? { reason: stockOutReason } : {}),
        ...(supplier.trim() ? { supplier: supplier.trim() } : {}),
        ...(referenceNo.trim() ? { referenceNo: referenceNo.trim() } : {}),
        ...(note.trim() ? { note: note.trim() } : {}),
      });

      // Play success sound based on operation type
      if (stockOperationType === 'SELL') {
        playSellSound();
      } else if (stockOperationType === 'STOCK_OUT') {
        playStockOutSound();
      } else if (stockOperationType === 'STOCK_IN') {
        playStockInSound();
      }

      toast.success(t('success', language));

      // v2.58.0 — the e-Bill prompt is a SALES feature: a damaged/lost/
      // return/internal-use out has no bill to make. Only revenue moves
      // (SELL, or STOCK_OUT with reason 'sale') open the prompt.
      const isRevenueMove = stockOperationType === 'SELL' || (isStockOut && stockOutReason === 'sale');
      if (isRevenueMove) {
        // Ask for e-Bill BEFORE leaving the screen (user can skip)
        setBillPrompt(transaction);
      } else {
        goBack();
      }
    } catch (error) {
      toast.error((error as Error).message || t('error', language));
    } finally {
      confirmBusyRef.current = false;
      setLoading(false);
    }
  };

  const handleBillSkip = () => {
    // Double-tap guard: billPrompt is cleared synchronously, so a second
    // invocation within the same frame would pop the stack one extra level.
    if (!billPrompt) return;
    setBillPrompt(null);
    goBack();
  };

  const handleBillCreate = () => {
    if (!billPrompt || !product) return;
    setPendingBillData({
      transactionId: billPrompt.id,
      productId: billPrompt.productId,
      productName: billPrompt.product?.name || product.name,
      quantity: billPrompt.quantity,
      unitPrice: billPrompt.unitPrice,
      totalAmount: billPrompt.totalAmount,
      date: billPrompt.date,
    });
    setBillPrompt(null);
    goBack();          // leave the stock screen (stack: [..., prev])
    navigateTo('invoice'); // push e-Bill screen (stack: [..., prev, invoice])
  };

  const handleConfirmCancel = () => {
    setShowConfirmDialog(false);
  };

  const accent = getAccentColor();
  const meta = stockOperationType ? stockOpMeta[stockOperationType] : null;
  const ConfirmIcon = meta?.icon;

  const totalAmount = quantity && price ? (Number(quantity) * Number(price)) : 0;

  return (
    <div className="animated-bg min-h-screen pb-24">
      <div className="max-w-md mx-auto px-4 pt-4">
        {/* Header */}
        <div className="flex items-center justify-between mb-6">
          <button onClick={goBack} className="p-2 rounded-full glass-card" aria-label="Back">
            <ArrowLeft size={20} className="text-emerald-400" />
          </button>
          <h1 className="text-lg font-bold" style={{ color: accent }}>{getTitle()}</h1>
          <div className="w-10" />
        </div>

        {fetching ? (
          <div className="text-center py-12 text-white/40">{t('loading', language)}</div>
        ) : allProducts.length === 0 ? (
          <div className="text-center py-12 text-white/40">{t('noData', language)}</div>
        ) : isSell ? (
          /* ==================== INSTANT SELL LAYOUT ==================== */
          <>
            <div className="glass-card-strong p-6 space-y-4">
              {/* Step 1: Product name with suggestion dropdown */}
              <div className="relative" ref={suggestionsRef}>
                <label className="text-xs text-white/60 mb-1 block">{t('productName', language)}</label>
                <div className="relative">
                  <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-white/40" />
                  <input
                    type="text"
                    value={productName}
                    onChange={(e) => handleProductNameChange(e.target.value)}
                    onFocus={() => setShowSuggestions(true)}
                    placeholder={t('searchProducts', language)}
                    className="glass-input w-full pl-10 pr-4 py-3 text-sm"
                    autoFocus
                  />
                </div>

                {/* Suggestion dropdown */}
                {showSuggestions && sellSuggestions.length > 0 && !product && (
                  <div className="absolute z-50 left-0 right-0 top-full mt-1 glass-card-strong max-h-60 overflow-y-auto rounded-xl">
                    {sellSuggestions.map((p) => (
                      <button
                        key={p.id}
                        onClick={() => handleSelectSuggestion(p)}
                        className="w-full px-4 py-3 text-left text-sm flex items-center justify-between hover:bg-white/10 transition-colors border-b border-white/5 last:border-b-0"
                      >
                        <div className="flex-1">
                          <span className="text-white/90">{p.name}</span>
                          <div className="flex items-center gap-2 mt-0.5">
                            <span className={`text-[10px] ${p.quantity <= p.lowStockThreshold ? 'text-orange-400' : 'text-green-400'}`}>
                              Stock: {p.quantity}
                            </span>
                            <span className="text-[10px] text-emerald-400/60">₹{p.sellingPrice}</span>
                          </div>
                        </div>
                      </button>
                    ))}
                  </div>
                )}

                {/* No results */}
                {showSuggestions && productName.trim() && sellSuggestions.length === 0 && !product && (
                  <div className="absolute z-50 left-0 right-0 top-full mt-1 glass-card-strong rounded-xl p-4 text-center">
                    <span className="text-xs text-white/40">{t('noData', language)}</span>
                  </div>
                )}
              </div>

              {/* Step 2: After product selected */}
              {product && (
                <div className="space-y-4">
                  {/* Selected product info */}
                  <div className="glass-card p-3 flex items-center justify-between">
                    <div>
                      <p className="text-sm font-semibold text-white/90">{product.name}</p>
                      <p className={`text-[11px] ${product.quantity <= product.lowStockThreshold ? 'text-orange-400' : 'text-green-400'}`}>
                        Stock: {product.quantity}
                      </p>
                    </div>
                    <button
                      onClick={() => {
                        setProduct(null);
                        setProductName('');
                        setPrice('');
                        setQuantity('');
                        setShowSuggestions(false);
                      }}
                      className="text-xs text-white/40 hover:text-white/70 px-2 py-1"
                    >
                      ✕ Change
                    </button>
                  </div>

                  {/* Quantity */}
                  <div>
                    <label className="text-xs text-white/60 mb-1 block">{t('quantity', language)}</label>
                    <input
                      type="number"
                      value={quantity}
                      onChange={(e) => setQuantity(e.target.value)}
                      placeholder="0"
                      className="glass-input w-full px-4 py-3 text-sm"
                      autoFocus
                    />
                  </div>

                  {/* Selling Price */}
                  <div>
                    <label className="text-xs text-white/60 mb-1 block">{t('sellingPrice', language)}</label>
                    <input
                      type="number"
                      value={price}
                      onChange={(e) => setPrice(e.target.value)}
                      placeholder="₹0"
                      className="glass-input w-full px-4 py-3 text-sm"
                    />
                  </div>

                  {/* Total preview */}
                  {quantity && price && (
                    <div className="pt-2 border-t border-white/10">
                      <div className="flex justify-between items-center">
                        <span className="text-xs text-white/60">Total Amount</span>
                        <span className="text-lg font-bold" style={{ color: accent }}>
                          ₹{totalAmount.toLocaleString()}
                        </span>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Confirm button */}
            <div className="mt-6">
              <button
                onClick={handleConfirmClick}
                disabled={loading || !quantity || !product}
                className="neon-btn-solid w-full py-3 font-semibold text-sm disabled:opacity-50"
                style={{
                  background: `linear-gradient(135deg, ${accent}44, ${accent}88)`,
                  color: 'white',
                }}
              >
                {loading ? t('loading', language) : t('confirm', language)}
              </button>
            </div>
          </>
        ) : (
          /* ==================== STOCK IN / STOCK OUT LAYOUT ==================== */
          <>
            <div className="glass-card-strong p-6 space-y-4">
              {/* Product name */}
              <div>
                <label className="text-xs text-white/60 mb-1 block">{t('productName', language)}</label>
                <input
                  type="text"
                  value={productName}
                  onChange={(e) => setProductName(e.target.value)}
                  placeholder={t('productName', language)}
                  className="glass-input w-full px-4 py-3 text-sm"
                  autoFocus
                />
                {productName.trim() && (
                  product ? (
                    <p className="text-[11px] text-green-400 mt-1">✓ {product.name} — Stock: {product.quantity}</p>
                  ) : (
                    <p className="text-[11px] text-orange-400/60 mt-1">Product not found</p>
                  )
                )}
              </div>

              {product && (
                <>
                  {/* v2.58.0 Phase 5 — stock-out reason taxonomy (PRD §6).
                      'sale' = today's revenue sale; the rest are bookkeeping
                      moves (owner Q1: excluded from revenue/profit). */}
                  {isStockOut && (
                    <div>
                      <label className="text-xs text-white/60 mb-1.5 block">{t('reasonLabel', language)}</label>
                      <div className="flex flex-wrap gap-2">
                        {STOCK_OUT_REASONS.map((r) => {
                          const active = stockOutReason === r;
                          return (
                            <button
                              key={r}
                              type="button"
                              onClick={() => setStockOutReason(r)}
                              aria-pressed={active}
                              className={`px-3 py-2 rounded-full text-xs font-semibold transition-all border ${active ? 'text-white' : 'glass-card text-white/60 hover:text-white/90'}`}
                              style={active ? {
                                background: `linear-gradient(135deg, ${accent}55, ${accent}aa)`,
                                borderColor: `${accent}88`,
                              } : undefined}
                            >
                              {t(REASON_LABEL_KEY[r], language)}
                            </button>
                          );
                        })}
                      </div>
                      {isNonSaleOut && (
                        <p className="text-[11px] text-orange-400/80 mt-2 flex items-start gap-1.5">
                          <AlertTriangle size={12} className="mt-0.5 shrink-0" />
                          {t('nonSaleInfo', language)}
                        </p>
                      )}
                    </div>
                  )}

                  <div>
                    {/* Phase 5 — unit-aware quantity label (product.unit, default pcs) */}
                    <label className="text-xs text-white/60 mb-1 block">
                      {t('quantity', language)}{(product.unit && product.unit !== 'pcs') ? ` (${product.unit})` : ''}
                    </label>
                    <input
                      type="number"
                      value={quantity}
                      onChange={(e) => setQuantity(e.target.value)}
                      placeholder="0"
                      className="glass-input w-full px-4 py-3 text-sm"
                    />
                  </div>

                  {/* Price — only for money moves: Stock In and SALE stock
                      outs. Non-sale outs (damaged/lost/…) carry ₹0 by design
                      (owner Q1) so the field would only mislead. */}
                  {!isNonSaleOut && (
                    <div>
                      <label className="text-xs text-white/60 mb-1 block">{getPriceLabel()}</label>
                      <input
                        type="number"
                        value={price}
                        onChange={(e) => setPrice(e.target.value)}
                        placeholder="₹0"
                        className="glass-input w-full px-4 py-3 text-sm"
                      />
                    </div>
                  )}

                  {/* v2.58.0 Phase 5 — supplier + invoice no (Stock In, PRD §4) */}
                  {isStockIn && (
                    <>
                      <div>
                        <label className="text-xs text-white/60 mb-1 block">{t('supplier', language)} <span className="text-white/30">({t('optionalLabel', language)})</span></label>
                        <input
                          type="text"
                          value={supplier}
                          onChange={(e) => setSupplier(e.target.value)}
                          placeholder={t('supplier', language)}
                          maxLength={100}
                          className="glass-input w-full px-4 py-3 text-sm"
                        />
                      </div>
                      <div>
                        <label className="text-xs text-white/60 mb-1 block">{t('supplierInvoiceNo', language)} <span className="text-white/30">({t('optionalLabel', language)})</span></label>
                        <input
                          type="text"
                          value={referenceNo}
                          onChange={(e) => setReferenceNo(e.target.value)}
                          placeholder={t('supplierInvoiceNo', language)}
                          maxLength={100}
                          className="glass-input w-full px-4 py-3 text-sm"
                        />
                      </div>
                    </>
                  )}

                  {/* v2.58.0 Phase 5 — reference no for bookkeeping outs */}
                  {isNonSaleOut && (
                    <div>
                      <label className="text-xs text-white/60 mb-1 block">{t('referenceLabel', language)} <span className="text-white/30">({t('optionalLabel', language)})</span></label>
                      <input
                        type="text"
                        value={referenceNo}
                        onChange={(e) => setReferenceNo(e.target.value)}
                        placeholder={t('referenceLabel', language)}
                        maxLength={100}
                        className="glass-input w-full px-4 py-3 text-sm"
                      />
                    </div>
                  )}

                  {/* v2.58.0 Phase 5 — free-form note (Stock In / Stock Out) */}
                  {(isStockIn || isStockOut) && (
                    <div>
                      <label className="text-xs text-white/60 mb-1 block">{t('notesLabel', language)} <span className="text-white/30">({t('optionalLabel', language)})</span></label>
                      <textarea
                        value={note}
                        onChange={(e) => setNote(e.target.value)}
                        placeholder={t('notesLabel', language)}
                        maxLength={500}
                        rows={2}
                        className="glass-input w-full px-4 py-3 text-sm resize-none"
                      />
                    </div>
                  )}

                  {!isNonSaleOut && quantity && price && (
                    <div className="pt-2 border-t border-white/10">
                      <div className="flex justify-between items-center">
                        <span className="text-xs text-white/60">Total Amount</span>
                        <span className="text-lg font-bold" style={{ color: accent }}>
                          ₹{totalAmount.toLocaleString()}
                        </span>
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>

            <div className="mt-6">
              <button
                onClick={handleConfirmClick}
                disabled={loading || !quantity || !product}
                className="neon-btn-solid w-full py-3 font-semibold text-sm disabled:opacity-50"
                style={accent !== '#D4A853' ? {
                  background: `linear-gradient(135deg, ${accent}44, ${accent}88)`,
                  color: 'white',
                } : undefined}
              >
                {loading ? t('loading', language) : t('confirm', language)}
              </button>
            </div>
          </>
        )}
      </div>

      {/* Confirmation Dialog */}
      <AnimatePresence>
        {showConfirmDialog && product && meta && ConfirmIcon && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[100] flex items-center justify-center p-6"
            onClick={handleConfirmCancel}
          >
            <div className="absolute inset-0 bg-black/60" />

            <motion.div
              initial={{ scale: 0.9, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.9, opacity: 0 }}
              transition={{ type: 'spring', damping: 25, stiffness: 300 }}
              onClick={(e) => e.stopPropagation()}
              className="glass-card-strong p-6 w-full max-w-sm relative z-10"
            >
              <button
                onClick={handleConfirmCancel}
                className="absolute top-3 right-3 p-1.5 rounded-full hover:bg-white/10 transition-colors"
              >
                <X size={16} className="text-white/40" />
              </button>

              <div
                className="w-14 h-14 rounded-full flex items-center justify-center mx-auto mb-4"
                style={{ backgroundColor: `${accent}20`, border: `1px solid ${accent}66` }}
              >
                <ConfirmIcon size={24} style={{ color: accent }} />
              </div>

              <h3 className="text-lg font-bold text-center mb-3" style={{ color: accent }}>
                {meta.confirmLabel}?
              </h3>

              <div className="space-y-2 mb-5 max-h-72 overflow-y-auto">
                <div className="flex justify-between items-center py-2 px-3 rounded-lg" style={{ background: 'rgba(255,255,255,0.04)' }}>
                  <span className="text-xs text-white/50">Product</span>
                  <span className="text-sm font-medium text-white/90">{product.name}</span>
                </div>
                <div className="flex justify-between items-center py-2 px-3 rounded-lg" style={{ background: 'rgba(255,255,255,0.04)' }}>
                  <span className="text-xs text-white/50">{t('quantity', language)}</span>
                  {/* v2.58.0 — unit-aware qty display (product.unit, default pcs) */}
                  <span className="text-sm font-medium text-white/90">{quantity} {product.unit || 'pcs'}</span>
                </div>
                {isStockOut && (
                  <div className="flex justify-between items-center py-2 px-3 rounded-lg" style={{ background: 'rgba(255,255,255,0.04)' }}>
                    <span className="text-xs text-white/50">{t('reasonLabel', language)}</span>
                    <span className={`text-sm font-medium ${isNonSaleOut ? 'text-orange-400' : 'text-white/90'}`}>
                      {t(REASON_LABEL_KEY[stockOutReason], language)}
                    </span>
                  </div>
                )}
                {!isNonSaleOut && (
                  <div className="flex justify-between items-center py-2 px-3 rounded-lg" style={{ background: 'rgba(255,255,255,0.04)' }}>
                    <span className="text-xs text-white/50">{getPriceLabel()}</span>
                    <span className="text-sm font-medium text-white/90">₹{parseFloat(price || '0').toLocaleString()}</span>
                  </div>
                )}
                {isStockIn && supplier.trim() && (
                  <div className="flex justify-between items-center py-2 px-3 rounded-lg" style={{ background: 'rgba(255,255,255,0.04)' }}>
                    <span className="text-xs text-white/50">{t('supplier', language)}</span>
                    <span className="text-sm font-medium text-white/90">{supplier.trim()}</span>
                  </div>
                )}
                {referenceNo.trim() && (
                  <div className="flex justify-between items-center py-2 px-3 rounded-lg" style={{ background: 'rgba(255,255,255,0.04)' }}>
                    <span className="text-xs text-white/50">{isStockIn ? t('supplierInvoiceNo', language) : t('referenceLabel', language)}</span>
                    <span className="text-sm font-medium text-white/90">{referenceNo.trim()}</span>
                  </div>
                )}
                {note.trim() && (
                  <div className="flex justify-between items-center py-2 px-3 rounded-lg" style={{ background: 'rgba(255,255,255,0.04)' }}>
                    <span className="text-xs text-white/50">{t('notesLabel', language)}</span>
                    <span className="text-sm font-medium text-white/90 truncate max-w-[55%]" title={note.trim()}>{note.trim()}</span>
                  </div>
                )}
                {!isNonSaleOut && totalAmount > 0 && (
                  <div className="flex justify-between items-center py-2 px-3 rounded-lg" style={{ background: `${accent}10`, border: `1px solid ${accent}30` }}>
                    <span className="text-xs text-white/50">Total</span>
                    <span className="text-sm font-bold" style={{ color: accent }}>₹{totalAmount.toLocaleString()}</span>
                  </div>
                )}
                {isNonSaleOut && (
                  <div className="py-2 px-3 rounded-lg flex items-center gap-2" style={{ background: 'rgba(255,107,0,0.08)', border: '1px solid rgba(255,107,0,0.25)' }}>
                    <AlertTriangle size={13} className="text-orange-400 shrink-0" />
                    <span className="text-[11px] text-orange-400/90">{t('nonSaleInfo', language)}</span>
                  </div>
                )}
              </div>

              <div className="flex gap-3">
                <button
                  onClick={handleConfirmCancel}
                  className="flex-1 glass-card py-3 text-sm font-semibold text-white/70 rounded-xl hover:bg-white/10 transition-colors"
                >
                  {t('cancel', language)}
                </button>
                <button
                  onClick={handleConfirmYes}
                  disabled={loading}
                  className="flex-1 py-3 text-sm font-semibold rounded-xl text-white transition-all disabled:opacity-50"
                  style={{
                    background: `linear-gradient(135deg, ${accent}, ${accent}aa)`,
                    border: `1px solid ${accent}88`,
                  }}
                >
                  {loading ? t('loading', language) : t('confirm', language)}
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* e-Bill Prompt — shown right after a successful STOCK_OUT / SELL */}
      <AnimatePresence>
        {billPrompt && product && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[110] flex items-center justify-center p-6"
          >
            <div className="absolute inset-0 bg-black/70" />

            <motion.div
              initial={{ scale: 0.9, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.9, opacity: 0 }}
              transition={{ type: 'spring', damping: 25, stiffness: 300 }}
              onClick={(e) => e.stopPropagation()}
              className="glass-card-strong p-6 w-full max-w-sm relative z-10"
            >
              <div className="w-14 h-14 rounded-full flex items-center justify-center mx-auto mb-4 bg-amber-500/15 border border-amber-500/40">
                <ReceiptText size={24} className="text-amber-300" />
              </div>

              <h3 className="text-lg font-bold text-center mb-1 text-amber-300">{t('eBill', language)}?</h3>
              <p className="text-xs text-white/50 text-center mb-4">{t('eBillPromptDesc', language)}</p>

              <div className="space-y-2 mb-5">
                <div className="flex justify-between items-center py-2 px-3 rounded-lg" style={{ background: 'rgba(255,255,255,0.04)' }}>
                  <span className="text-xs text-white/50">{t('item', language)}</span>
                  <span className="text-sm font-medium text-white/90">{billPrompt.product?.name || product.name}</span>
                </div>
                <div className="flex justify-between items-center py-2 px-3 rounded-lg" style={{ background: 'rgba(255,255,255,0.04)' }}>
                  <span className="text-xs text-white/50">{t('quantity', language)}</span>
                  <span className="text-sm font-medium text-white/90">{billPrompt.quantity} pcs</span>
                </div>
                <div className="flex justify-between items-center py-2 px-3 rounded-lg" style={{ background: 'rgba(245,222,179,0.08)', border: '1px solid rgba(212,168,83,0.3)' }}>
                  <span className="text-xs text-white/50">Total</span>
                  <span className="text-sm font-bold text-amber-300">₹{billPrompt.totalAmount.toLocaleString()}</span>
                </div>
              </div>

              <div className="flex gap-3">
                <button
                  onClick={handleBillSkip}
                  className="flex-1 glass-card py-3 text-sm font-semibold text-white/70 rounded-xl hover:bg-white/10 transition-colors"
                >
                  {t('skipEBill', language)}
                </button>
                <button
                  onClick={handleBillCreate}
                  className="flex-1 py-3 text-sm font-semibold rounded-xl text-white transition-all flex items-center justify-center gap-1.5"
                  style={{
                    background: 'linear-gradient(135deg, #D4A853, #A07C3E)',
                    border: '1px solid rgba(212,168,83,0.6)',
                  }}
                >
                  <ReceiptText size={15} />
                  {t('createEBill', language)}
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
