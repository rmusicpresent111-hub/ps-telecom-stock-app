'use client';

import { useEffect, lazy, Suspense, useMemo, useSyncExternalStore } from 'react';
import { useAppStore } from '@/store/appStore';
import { AnimatePresence, motion } from 'framer-motion';
import { Screen } from '@/lib/types';
import { LogOut, X } from 'lucide-react';
import BottomNav from '@/components/BottomNav';
import { useBackHandler } from '@/hooks/useBackHandler';
import { startD1Sync } from '@/lib/d1-sync';

// Initialize Capacitor bridge early (registers native back button at system level)
import '@/lib/capacitor-init';

// Lazy load ALL screen components - only loads what's needed
const SplashScreen = lazy(() => import('@/components/screens/SplashScreen'));
const LanguageScreen = lazy(() => import('@/components/screens/LanguageScreen'));
const DashboardScreen = lazy(() => import('@/components/screens/DashboardScreen'));
const CategoryDetailScreen = lazy(() => import('@/components/screens/CategoryDetailScreen'));
const AddProductScreen = lazy(() => import('@/components/screens/AddProductScreen'));
const ProductListScreen = lazy(() => import('@/components/screens/ProductListScreen'));
const ProductDetailScreen = lazy(() => import('@/components/screens/ProductDetailScreen'));
const StockOperationScreen = lazy(() => import('@/components/screens/StockOperationScreen'));
const AddCategoryScreen = lazy(() => import('@/components/screens/AddCategoryScreen'));
const ProfitScreen = lazy(() => import('@/components/screens/ProfitScreen'));
const HistoryScreen = lazy(() => import('@/components/screens/HistoryScreen'));
const ProfileScreen = lazy(() => import('@/components/screens/ProfileScreen'));
const ReportsScreen = lazy(() => import('@/components/screens/ReportsScreen'));
const DailyBookScreen = lazy(() => import('@/components/screens/DailyBookScreen'));
const InvoiceScreen = lazy(() => import('@/components/screens/InvoiceScreen'));
const BillingSettingsScreen = lazy(() => import('@/components/screens/BillingSettingsScreen'));
const WelcomeScreen = lazy(() => import('@/components/screens/WelcomeScreen'));
const TutorialScreen = lazy(() => import('@/components/screens/TutorialScreen'));
const ServiceCategoryScreen = lazy(() => import('@/components/screens/ServiceCategoryScreen'));
const DueBookScreen = lazy(() => import('@/components/screens/DueBookScreen'));
const ExtraIncomeScreen = lazy(() => import('@/components/screens/ExtraIncomeScreen'));
const ScannerScreen = lazy(() => import('@/components/screens/ScannerScreen'));
const AdjustmentsScreen = lazy(() => import('@/components/screens/AdjustmentsScreen'));
const LabelsScreen = lazy(() => import('@/components/screens/LabelsScreen'));
const PurchaseScreen = lazy(() => import('@/components/screens/PurchaseScreen'));
const DamagedStockScreen = lazy(() => import('@/components/screens/DamagedStockScreen'));
const ReturnsScreen = lazy(() => import('@/components/screens/ReturnsScreen'));

const screenComponents: Record<Screen, React.ComponentType> = {
  splash: SplashScreen,
  language: LanguageScreen,
  dashboard: DashboardScreen,
  'category-detail': CategoryDetailScreen,
  'add-product': AddProductScreen,
  'product-list': ProductListScreen,
  'product-detail': ProductDetailScreen,
  'stock-in': StockOperationScreen,
  'stock-out': StockOperationScreen,
  'instant-sell': StockOperationScreen,
  profit: ProfitScreen,
  history: HistoryScreen,
  profile: ProfileScreen,
  reports: ReportsScreen,
  'add-category': AddCategoryScreen,
  'daily-book': DailyBookScreen,
  'due-book': DueBookScreen,
  'extra-income': ExtraIncomeScreen,
  'service-category': ServiceCategoryScreen,
  adjustments: AdjustmentsScreen,
  labels: LabelsScreen,
  invoice: InvoiceScreen,
  'billing-settings': BillingSettingsScreen,
  welcome: WelcomeScreen,
  tutorial: TutorialScreen,
  scanner: ScannerScreen,
  purchase: PurchaseScreen,
  damaged: DamagedStockScreen,
  returns: ReturnsScreen,
};

// ✅ Use Set for O(1) lookup instead of Array.includes()
const showBottomNavSet = new Set<Screen>([
  'dashboard',
  'product-list',
  'profit',
  'history',
  'profile',
]);

// Minimal loading fallback - ultra lightweight
function ScreenLoader() {
  return (
    <div className="min-h-screen flex items-center justify-center bg-[#0B0E18]">
      <div className="w-8 h-8 border-2 border-[#D4A853]/30 border-t-[#D4A853] rounded-full animate-spin" />
    </div>
  );
}

// ✅ Ultra-fast transition config - minimal animation for speed
const fastTransition = { duration: 0.1 };

export default function Home() {
  const currentScreen = useAppStore(s => s.currentScreen);
  const theme = useAppStore(s => s.theme);
  const language = useAppStore(s => s.language);

  // v2.52.0 audit — HYDRATION FIX: appStore persists `theme` and rehydrates
  // synchronously from localStorage on the client, while SSR always renders
  // the default. Rendering the theme class from the store during the first
  // client render produced a React hydration mismatch whenever the user had
  // picked light theme (server HTML: dark wrapper, client HTML: light
  // wrapper). First paint now always uses the neutral wrapper; the theme
  // class lands via the effect below (documentElement) and a post-hydration
  // re-render applies the wrapper class safely.
  const mounted = useSyncExternalStore(
    () => () => {}, // never re-fires — we only need the server/client distinction
    () => true, // client snapshot
    () => false, // server snapshot
  );

  // ✅ Navigation Stack + Back Handler (browser, Capacitor, in-app)
  const { showExitDialog, handleExitConfirm, handleExitCancel, handleBack } = useBackHandler();

  // ✅ Listen for native Capacitor back button (dispatched by capacitor-init.ts)
  // This is the ONLY path for native Android back button → handleBack()
  // useBackHandler.ts does NOT register its own Capacitor listener to avoid double-firing
  useEffect(() => {
    // Cloud sync: Cloudflare D1 engine (auto push/pull, multi-device realtime)
    startD1Sync();
    const handleNativeBack = () => handleBack();
    window.addEventListener('app:back-button', handleNativeBack);
    return () => window.removeEventListener('app:back-button', handleNativeBack);
  }, [handleBack]);

  // Apply theme class to document
  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'light') {
      root.classList.add('light-theme');
      root.classList.remove('dark');
    } else {
      root.classList.remove('light-theme');
      root.classList.add('dark');
    }
  }, [theme]);

  const CurrentScreenComponent = screenComponents[currentScreen] || SplashScreen;
  const showBottomNav = showBottomNavSet.has(currentScreen);

  // ✅ Memoize i18n strings
  const exitTexts = useMemo(() => ({
    title: language === 'bn' ? 'অ্যাপ থেকে বের হবেন?' : language === 'hi' ? 'ऐप से बाहर जाएं?' : 'Exit App?',
    desc: language === 'bn' ? 'আপনি কি নিশ্চিত PS TELECOM থেকে বের হতে চান?' : language === 'hi' ? 'क्या आप PS TELECOM से बाहर जाना चाहते हैं?' : 'Are you sure you want to exit PS TELECOM?',
    exitBtn: language === 'bn' ? 'বের হন' : language === 'hi' ? 'बाहर जाएं' : 'Exit',
    continueBtn: language === 'bn' ? 'চালিয়ে যান' : language === 'hi' ? 'जारी रखें' : 'Continue',
  }), [language]);

  return (
    <div className={`min-h-screen ${mounted && theme === 'light' ? 'light-theme' : ''}`}>
      <Suspense fallback={<ScreenLoader />}>
        <AnimatePresence mode="wait">
          <motion.div
            key={currentScreen}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={fastTransition}
            className="min-h-screen"
          >
            <CurrentScreenComponent />
          </motion.div>
        </AnimatePresence>
      </Suspense>

      {/* Bottom Navigation */}
      {showBottomNav && <BottomNav />}

      {/* Exit Confirmation Dialog */}
      <AnimatePresence>
        {showExitDialog && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[100] flex items-center justify-center p-6"
            onClick={handleExitCancel}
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
                onClick={handleExitCancel}
                className="absolute top-3 right-3 p-1.5 rounded-full hover:bg-white/10 transition-colors"
              >
                <X size={16} className="text-white/40" />
              </button>

              <div className="w-14 h-14 rounded-full bg-red-500/15 flex items-center justify-center mx-auto mb-4">
                <LogOut size={24} className="text-red-400" />
              </div>

              <h3 className="text-lg font-bold text-center mb-2">{exitTexts.title}</h3>
              <p className="text-sm text-white/50 text-center mb-6">{exitTexts.desc}</p>

              <div className="flex gap-3">
                <button
                  onClick={handleExitCancel}
                  className="flex-1 glass-card py-3 text-sm font-semibold text-white/70 rounded-xl hover:bg-white/10 transition-colors"
                >
                  {exitTexts.continueBtn}
                </button>
                <button
                  onClick={handleExitConfirm}
                  className="flex-1 py-3 text-sm font-semibold rounded-xl text-white transition-all"
                  style={{
                    background: 'linear-gradient(135deg, #dc2626, #b91c1c)',
                    border: '1px solid rgba(220,38,38,0.5)',
                  }}
                >
                  {exitTexts.exitBtn}
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
