'use client';

import { useEffect, useState, useCallback, useMemo } from 'react';
import { useAppStore } from '@/store/appStore';
import { t } from '@/lib/i18n';
import { Product, Transaction } from '@/lib/types';
import { ArrowLeft, Edit, Trash2, Package, Archive, IndianRupee, Tag, SlidersHorizontal, Tags, PackageX } from 'lucide-react';
import { toast } from 'sonner';
import { deleteProductOffline, getProductByIdOffline, getTransactionsOffline } from '@/lib/offline-service';
import { registerBackModal } from '@/lib/modal-back';
import { motion, AnimatePresence } from 'framer-motion';

export default function ProductDetailScreen() {
  const user = useAppStore(s => s.user);
  const language = useAppStore(s => s.language);
  const goBack = useAppStore(s => s.goBack);
  const navigateTo = useAppStore(s => s.navigateTo);
  const selectedProductId = useAppStore(s => s.selectedProductId);
  const setSelectedProductId = useAppStore(s => s.setSelectedProductId);
  const setStockOperationType = useAppStore(s => s.setStockOperationType);
  const setAdjustmentPrefillProductId = useAppStore(s => s.setAdjustmentPrefillProductId);
  const setLabelPrefillProductId = useAppStore(s => s.setLabelPrefillProductId);
  // v2.66.0 Phase 4 — damaged-stock handoff (ephemeral prefill, same pattern)
  const setDamagedPrefillProductId = useAppStore(s => s.setDamagedPrefillProductId);
  const categories = useAppStore(s => s.categories);

  const [product, setProduct] = useState<Product | null>(null);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [loading, setLoading] = useState(true);
  const [showDeleteDialog, setShowDeleteDialog] = useState(false);
  const [deleting, setDeleting] = useState(false);

  // Memoize category lookup
  const categoryMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of categories) {
      map.set(c.id, c.name);
    }
    return map;
  }, [categories]);

  const fetchProduct = useCallback(async () => {
    if (!user?.id || !selectedProductId) return;
    try {
      setLoading(true);
      // ⚡ Direct O(1) product get — the old path loaded the user's ENTIRE
      // product list just to find one row
      const [prodData, txnData] = await Promise.all([
        getProductByIdOffline(selectedProductId),
        getTransactionsOffline(user.id),
      ]);

      if (prodData) setProduct(prodData);
      setTransactions(txnData?.filter((t: Transaction) => t.productId === selectedProductId) || []);
    } catch {
      toast.error(t('error', language));
    } finally {
      setLoading(false);
    }
  }, [user?.id, selectedProductId, language]);

  useEffect(() => {
    fetchProduct();
  }, [fetchProduct]);

  // Hardware/browser back closes the delete dialog instead of navigating away
  useEffect(() => {
    if (!showDeleteDialog) return;
    return registerBackModal(() => setShowDeleteDialog(false));
  }, [showDeleteDialog]);

  const handleEdit = useCallback(() => {
    navigateTo('add-product');
  }, [navigateTo]);

  const handleDelete = useCallback(async () => {
    if (!selectedProductId || deleting) return;
    // Close the dialog FIRST — prevents a same-frame double-click from
    // firing the delete twice (the `deleting` state would be stale).
    setShowDeleteDialog(false);
    setDeleting(true);
    try {
      await deleteProductOffline(selectedProductId, user?.id || '');
      toast.success(t('deleted', language));
      setSelectedProductId(null);
      goBack();
    } catch (error) {
      toast.error((error as Error).message || t('error', language));
    } finally {
      setDeleting(false);
    }
  }, [selectedProductId, deleting, language, setSelectedProductId, goBack, user?.id]);

  const handleStockOperation = useCallback((type: 'STOCK_IN' | 'STOCK_OUT' | 'SELL') => {
    setStockOperationType(type);
    const screenMap = { STOCK_IN: 'stock-in', STOCK_OUT: 'stock-out', SELL: 'instant-sell' } as const;
    navigateTo(screenMap[type]);
  }, [setStockOperationType, navigateTo]);

  // v2.59.0 PRD Phase 6 — hand this product to the Adjustments screen so the
  // request form opens with it preselected (same pattern as the scanner prefill).
  const handleRequestAdjustment = useCallback(() => {
    if (!product) return;
    setAdjustmentPrefillProductId(product.id);
    navigateTo('adjustments');
  }, [product, setAdjustmentPrefillProductId, navigateTo]);

  // v2.60.0 PRD Phase 7 — hand this product to the Labels screen so the
  // generator opens with it already in the batch (same ephemeral prefill
  // pattern as the scanner/adjustment handoffs).
  const handlePrintLabel = useCallback(() => {
    if (!product) return;
    setLabelPrefillProductId(product.id);
    navigateTo('labels');
  }, [product, setLabelPrefillProductId, navigateTo]);

  // v2.66.0 Master PRD Phase 4 — open the Damaged Stock manager with this
  // product preselected in the mark-damaged form.
  const handleMarkDamaged = useCallback(() => {
    if (!product) return;
    setDamagedPrefillProductId(product.id);
    navigateTo('damaged');
  }, [product, setDamagedPrefillProductId, navigateTo]);

  if (loading) {
    return (
      <div className="animated-bg min-h-screen flex items-center justify-center">
        <div className="w-8 h-8 border-2 border-[#D4A853]/30 border-t-[#D4A853] rounded-full animate-spin" />
      </div>
    );
  }

  if (!product) {
    return (
      <div className="animated-bg min-h-screen flex items-center justify-center">
        <p className="text-white/40">{t('noData', language)}</p>
      </div>
    );
  }

  // v2.54.0 audit — Number||0 guards: legacy products can lack prices/quantity,
  // making profit NaN ("₹NaN") and the low-stock check silently false
  const profit = (Number(product.sellingPrice) || 0) - (Number(product.purchasePrice) || 0);
  const isLow = (Number(product.quantity) || 0) <= (Number(product.lowStockThreshold) || 0);
  // v2.66.0 Phase 4 — tracked damaged units (mirror field; legacy = 0)
  const damagedQty = Math.max(0, Math.floor(Number(product.damagedQty) || 0));

  return (
    <div className="animated-bg min-h-screen pb-24">
      <div className="max-w-md mx-auto px-4 pt-4">
        {/* Header */}
        <div className="flex items-center justify-between mb-6">
          <button onClick={goBack} className="p-2 rounded-full glass-card" aria-label="Back">
            <ArrowLeft size={20} className="text-emerald-400" />
          </button>
          <h1 className="text-lg font-bold truncate max-w-[200px]">{product.name}</h1>
          <div className="flex gap-2">
            <button onClick={handleEdit} className="p-2 rounded-full glass-card" aria-label="Edit">
              <Edit size={18} className="text-emerald-400" />
            </button>
            <button onClick={() => setShowDeleteDialog(true)} className="p-2 rounded-full glass-card" aria-label="Delete">
              <Trash2 size={18} className="text-red-400" />
            </button>
          </div>
        </div>

        {/* Info section */}
        <div className="glass-card-strong p-6 mb-6">
          <div className="grid grid-cols-2 gap-4">
            <div className="flex items-center gap-2">
              <Tag size={14} className="text-white/40" />
              <div>
                <p className="text-[10px] text-white/40">{t('category', language)}</p>
                <p className="text-sm font-medium">{categoryMap.get(product.categoryId) || ''}</p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <Package size={14} className="text-white/40" />
              <div>
                <p className="text-[10px] text-white/40">{t('quantity', language)}</p>
                {/* v2.55.0 audit — legacy rows can lack these fields; the raw
                    displays rendered "undefined"/"₹undefined" (the profit/low
                    math above was guarded in v2.54.0, these displays were not). */}
                <p className={`text-sm font-medium ${isLow ? 'text-orange-400' : 'text-green-400'}`}>
                  {Number(product.quantity) || 0}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <Archive size={14} className="text-white/40" />
              <div>
                <p className="text-[10px] text-white/40">{t('boxNumber', language)}</p>
                <p className="text-sm font-medium">{product.boxNumber || '-'}</p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <IndianRupee size={14} className="text-white/40" />
              <div>
                <p className="text-[10px] text-white/40">{t('purchasePrice', language)}</p>
                <p className="text-sm font-medium">₹{Number(product.purchasePrice) || 0}</p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <IndianRupee size={14} className="text-white/40" />
              <div>
                <p className="text-[10px] text-white/40">{t('sellingPrice', language)}</p>
                <p className="text-sm font-medium text-emerald-400">₹{Number(product.sellingPrice) || 0}</p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <IndianRupee size={14} className="text-white/40" />
              <div>
                <p className="text-[10px] text-white/40">Profit/Unit</p>
                <p className={`text-sm font-bold ${profit >= 0 ? 'text-green-400' : 'text-red-400'}`}>
                  {profit >= 0 ? '+' : ''}₹{profit.toLocaleString()}
                </p>
              </div>
            </div>
          </div>
          <div className="mt-4 pt-3 border-t border-white/10">
            <div className="flex justify-between items-center">
              <span className="text-xs text-white/40">{t('lowStock', language)} Threshold</span>
              <span className="text-xs text-white/60">{Number(product.lowStockThreshold) || 0}</span>
            </div>
            {/* v2.66.0 Phase 4 — tracked damaged state (only when it exists) */}
            {damagedQty > 0 && (
              <div className="flex justify-between items-center mt-2">
                <span className="text-xs text-white/40">{t('dmgDamagedLabel', language)}</span>
                <span className="text-xs font-bold text-red-400">{damagedQty}</span>
              </div>
            )}
          </div>
        </div>

        {/* Action buttons */}
        <div className="flex gap-3 mb-6">
          <button
            onClick={() => handleStockOperation('STOCK_IN')}
            className="flex-1 neon-btn py-3 text-xs font-semibold text-center"
            style={{ borderColor: 'rgba(245, 222, 179, 0.4)', color: '#F5DEB3', background: 'linear-gradient(135deg, rgba(245, 222, 179, 0.15), rgba(57, 200, 120, 0.1))' }}
          >
            {t('stockIn', language)}
          </button>
          <button
            onClick={() => handleStockOperation('STOCK_OUT')}
            className="flex-1 neon-btn py-3 text-xs font-semibold text-center"
            style={{ borderColor: 'rgba(255, 107, 0, 0.4)', color: '#ff6b00', background: 'linear-gradient(135deg, rgba(255, 107, 0, 0.15), rgba(255, 180, 0, 0.1))' }}
          >
            {t('stockOut', language)}
          </button>
          <button
            onClick={() => handleStockOperation('SELL')}
            className="flex-1 neon-btn py-3 text-xs font-semibold text-center"
            style={{ borderColor: 'rgba(160, 124, 62, 0.4)', color: '#A07C3E', background: 'linear-gradient(135deg, rgba(160, 124, 62, 0.15), rgba(140, 105, 50, 0.1))' }}
          >
            {t('instantSell', language)}
          </button>
        </div>

        {/* v2.59.0 Phase 6 — Stock Adjustment request (PRD §7) */}
        <button
          onClick={handleRequestAdjustment}
          className="neon-btn w-full py-2.5 mb-3 text-xs font-semibold flex items-center justify-center gap-2 text-center"
        >
          <SlidersHorizontal size={14} /> {t('adjRequestFor', language)}
        </button>

        {/* v2.66.0 Phase 4 — mark THIS product damaged (tracked state, R4) */}
        <button
          onClick={handleMarkDamaged}
          className="neon-btn w-full py-2.5 mb-3 text-xs font-semibold flex items-center justify-center gap-2 text-center"
        >
          <PackageX size={14} /> {t('dmgMark', language)}
        </button>

        {/* v2.60.0 Phase 7 — Label generator for THIS product (PRD §8) */}
        <button
          onClick={handlePrintLabel}
          className="neon-btn w-full py-2.5 mb-6 text-xs font-semibold flex items-center justify-center gap-2 text-center"
        >
          <Tags size={14} /> {t('labelsPrintFor', language)}
        </button>

        {/* Transaction history */}
        <div>
          <h3 className="text-sm font-semibold mb-3">{t('history', language)}</h3>
          <div className="space-y-2 max-h-60 overflow-y-auto">
            {transactions.length === 0 ? (
              <div className="text-center py-6 text-white/40 text-xs">{t('noData', language)}</div>
            ) : (
              transactions.map((txn) => (
                <div key={txn.id} className="glass-card p-3 flex items-center justify-between">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className={`text-[10px] px-2 py-0.5 rounded-full font-medium ${
                      txn.type === 'STOCK_IN' ? 'bg-green-500/20 text-green-400' :
                      txn.type === 'STOCK_OUT' ? 'bg-orange-500/20 text-orange-400' :
                      'bg-emerald-700/20 text-emerald-600'
                    }`}>
                      {txn.type === 'STOCK_IN' ? t('stockInLabel', language) :
                       txn.type === 'STOCK_OUT' ? t('stockOutLabel', language) :
                       t('sellLabel', language)}
                    </span>
                    <span className="text-xs text-white/60">×{txn.quantity}</span>
                    {/* v2.58.0 Phase 5 — non-sale stock-out reason chip */}
                    {txn.type === 'STOCK_OUT' && typeof txn.reason === 'string' && txn.reason !== 'sale' && (
                      <span className="text-[10px] px-2 py-0.5 rounded-full bg-orange-500/15 border border-orange-500/30 text-orange-400 font-semibold shrink-0">
                        {txn.reason === 'damaged' ? t('reasonDamaged', language) :
                         txn.reason === 'lost' ? t('reasonLost', language) :
                         txn.reason === 'internal-use' ? t('reasonInternalUse', language) :
                         txn.reason === 'return-to-supplier' ? t('reasonReturnSupplier', language) :
                         t('reasonOther', language)}
                      </span>
                    )}
                    {/* v2.58.0 Phase 5 — supplier chip (Stock In) */}
                    {txn.type === 'STOCK_IN' && typeof txn.supplier === 'string' && txn.supplier.trim() && (
                      <span className="text-[10px] px-2 py-0.5 rounded-full bg-white/5 border border-white/10 text-white/50 truncate max-w-[100px]">
                        {txn.supplier.trim()}
                      </span>
                    )}
                  </div>
                  <div className="text-right">
                    <p className="text-xs font-medium">₹{Number(txn.totalAmount) || 0}</p>
                    <p className="text-[10px] text-white/40">{txn.date}</p>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Delete confirmation dialog */}
      <AnimatePresence>
        {showDeleteDialog && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60"
          >
            <motion.div
              initial={{ scale: 0.9, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.9, opacity: 0 }}
              className="glass-card-strong p-6 mx-4 max-w-sm w-full"
            >
              <h3 className="text-lg font-bold mb-2">{t('areYouSure', language)}</h3>
              <p className="text-sm text-white/60 mb-6">{t('thisActionCannot', language)}</p>
              <div className="flex gap-3">
                <button
                  onClick={() => setShowDeleteDialog(false)}
                  className="flex-1 neon-btn py-2 text-sm font-semibold"
                >
                  {t('cancel', language)}
                </button>
                <button
                  onClick={handleDelete}
                  disabled={deleting}
                  className="flex-1 py-2 text-sm font-semibold rounded-xl bg-red-500/20 border border-red-500/30 text-red-400 hover:bg-red-500/30 transition-colors disabled:opacity-50"
                >
                  {deleting ? t('loading', language) : t('delete', language)}
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
