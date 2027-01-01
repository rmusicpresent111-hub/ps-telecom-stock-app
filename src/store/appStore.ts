import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { Screen, Language, ThemeMode, User, Category, Product, Transaction, Bill } from '@/lib/types';

interface AppState {
  // Hydration
  _hasHydrated: boolean;
  setHasHydrated: (val: boolean) => void;

  // Navigation
  currentScreen: Screen;
  previousScreens: Screen[];
  navigateTo: (screen: Screen) => void;
  navigateToTab: (screen: Screen) => void;
  resetNavigation: (screen: Screen) => void;
  goBack: () => void;

  // User profile (device-local; created automatically on first boot —
  // the app has no login system, see src/lib/local-auth.ts)
  user: User | null;
  setUser: (user: User | null) => void;

  // App State
  language: Language;
  setLanguage: (lang: Language) => void;
  theme: ThemeMode;
  setTheme: (theme: ThemeMode) => void;
  shopName: string;
  setShopName: (name: string) => void;

  // Tutorial (welcome + tutorial flow - first time only)
  hasSeenTutorial: boolean;
  setHasSeenTutorial: (val: boolean) => void;

  // Selected Category
  selectedCategoryId: string | null;
  setSelectedCategoryId: (id: string | null) => void;

  // Selected Product
  selectedProductId: string | null;
  setSelectedProductId: (id: string | null) => void;

  // Stock operation context
  stockOperationType: 'STOCK_IN' | 'STOCK_OUT' | 'SELL' | null;
  setStockOperationType: (type: 'STOCK_IN' | 'STOCK_OUT' | 'SELL' | null) => void;

  // Selected Service Category
  selectedServiceCategory: string | null;
  setSelectedServiceCategory: (cat: string | null) => void;

  // Data (cached from API)
  categories: Category[];
  setCategories: (cats: Category[]) => void;
  products: Product[];
  setProducts: (prods: Product[]) => void;
  transactions: Transaction[];
  setTransactions: (txns: Transaction[]) => void;

  // Search
  searchQuery: string;
  setSearchQuery: (q: string) => void;

  // Billing (e-Bill)
  pendingBillData: PendingBillData | null;
  setPendingBillData: (data: PendingBillData | null) => void;
  selectedBillId: string | null;
  setSelectedBillId: (id: string | null) => void;
  selectedBill: Bill | null;
  setSelectedBill: (bill: Bill | null) => void;

  // History view (transactions | bills)
  historyView: 'transactions' | 'bills';
  setHistoryView: (view: 'transactions' | 'bills') => void;

  // Scanner (v2.57.0 PRD Phase 4) — a scanned "Not Found" code handed to the
  // Add-Product screen so the new product is born with that barcode attached.
  // Ephemeral (NOT persisted) — a stale prefill must never outlive the flow.
  scannerPrefillCode: string | null;
  setScannerPrefillCode: (code: string | null) => void;

  // Stock adjustments (v2.59.0 PRD Phase 6) — product handed to the
  // Adjustments screen so "Request Adjustment" from a product detail page
  // opens the form with that product already selected. Ephemeral (NOT
  // persisted) — same no-stale-prefill rule as scannerPrefillCode.
  adjustmentPrefillProductId: string | null;
  setAdjustmentPrefillProductId: (id: string | null) => void;

  // Label generator (v2.60.0 PRD Phase 7) — product handed to the Labels
  // screen so "Print Label" from a product detail page opens the generator
  // with that product already in the batch. Ephemeral (NOT persisted) —
  // same no-stale-prefill rule as scannerPrefillCode.
  labelPrefillProductId: string | null;
  setLabelPrefillProductId: (id: string | null) => void;

  // v2.66.0 Master PRD Phase 4 — damaged stock: product handed to the
  // Damaged Stock screen so "Mark Damaged" from a product detail page opens
  // the mark-damaged form with that product already selected. Ephemeral.
  damagedPrefillProductId: string | null;
  setDamagedPrefillProductId: (id: string | null) => void;
}

export interface PendingBillData {
  transactionId: string;
  productId: string;
  productName: string;
  quantity: number;
  unitPrice: number;
  totalAmount: number;
  date?: string;
}

export const useAppStore = create<AppState>()(
  persist(
    (set, _get) => ({
      // Hydration tracking
      _hasHydrated: false,
      setHasHydrated: (val) => set({ _hasHydrated: val }),

      // Navigation
      currentScreen: 'splash',
      previousScreens: [],
      navigateTo: (screen) =>
        set((state) => {
          // No-op guard: navigating to the current screen would push a duplicate
          // stack entry, making the next back-press feel "dead".
          if (state.currentScreen === screen) return state;
          // Cap stack depth (drop oldest entries) so memory stays bounded.
          const prev =
            state.previousScreens.length >= 25
              ? state.previousScreens.slice(-24)
              : state.previousScreens;
          return {
            previousScreens: [...prev, state.currentScreen],
            currentScreen: screen,
          };
        }),
      // Navigate to a main tab screen (BottomNav) - clears history so back always goes to dashboard
      navigateToTab: (screen) =>
        set({
          previousScreens: [],
          currentScreen: screen,
        }),
      // Reset navigation without pushing to history (for splash/auth redirects)
      resetNavigation: (screen) =>
        set({
          previousScreens: [],
          currentScreen: screen,
        }),
      goBack: () =>
        set((state) => {
          const prev = [...state.previousScreens];
          const last = prev.pop();
          return {
            previousScreens: prev,
            currentScreen: last || 'dashboard',
          };
        }),

      // User profile (no auth — auto-created on boot by SplashScreen)
      user: null,
      setUser: (user) => set({ user }),

      // App State
      language: 'en',
      setLanguage: (lang) => set({ language: lang }),
      theme: 'dark',
      setTheme: (theme) => set({ theme }),
      shopName: 'PS TELECOM',
      setShopName: (name) => set({ shopName: name }),

      // Tutorial - first time users see Welcome + Tutorial
      hasSeenTutorial: false,
      setHasSeenTutorial: (val) => set({ hasSeenTutorial: val }),

      // Selected items
      selectedCategoryId: null,
      setSelectedCategoryId: (id) => set({ selectedCategoryId: id }),
      selectedProductId: null,
      setSelectedProductId: (id) => set({ selectedProductId: id }),

      // Stock operation
      stockOperationType: null,
      setStockOperationType: (type) => set({ stockOperationType: type }),

      // Selected Service Category
      selectedServiceCategory: null,
      setSelectedServiceCategory: (cat) => set({ selectedServiceCategory: cat }),

      // Data
      categories: [],
      // v2.54.0 audit — Array.isArray guards: a cloud/API payload of undefined
      // (or a non-array) would poison every `.map`/`.filter` consumer with a crash
      setCategories: (cats) => set({ categories: Array.isArray(cats) ? cats : [] }),
      products: [],
      setProducts: (prods: Product[]) => set({ products: Array.isArray(prods) ? prods : [] }),
      transactions: [],
      setTransactions: (txns: Transaction[]) => set({ transactions: Array.isArray(txns) ? txns : [] }),

      // Search
      searchQuery: '',
      setSearchQuery: (q) => set({ searchQuery: q }),

      // Billing (e-Bill)
      pendingBillData: null,
      setPendingBillData: (data) => set({ pendingBillData: data }),
      selectedBillId: null,
      setSelectedBillId: (id) => set({ selectedBillId: id }),
      selectedBill: null,
      setSelectedBill: (bill) => set({ selectedBill: bill }),

      // History view
      historyView: 'transactions' as const,
      setHistoryView: (view) => set({ historyView: view }),

      // Scanner prefill (ephemeral — see interface note)
      scannerPrefillCode: null,
      setScannerPrefillCode: (code) => set({ scannerPrefillCode: code }),

      // Adjustment prefill (ephemeral — see interface note)
      adjustmentPrefillProductId: null,
      setAdjustmentPrefillProductId: (id) => set({ adjustmentPrefillProductId: id }),

      // Label prefill (ephemeral — see interface note)
      labelPrefillProductId: null,
      setLabelPrefillProductId: (id) => set({ labelPrefillProductId: id }),

      // v2.66.0 Master PRD Phase 4 — damaged-stock prefill (ephemeral).
      damagedPrefillProductId: null,
      setDamagedPrefillProductId: (id) => set({ damagedPrefillProductId: id }),
    }),
    {
      name: 'ps-telecom-store',
      partialize: (state) => ({
        language: state.language,
        theme: state.theme,
        hasSeenTutorial: state.hasSeenTutorial,
        user: state.user,
        shopName: state.shopName,
      }),
      onRehydrateStorage: () => {
        return (state, error) => {
          // v2.80.0 audit L1 — a CORRUPT "ps-telecom-store" JSON (interrupted
          // write / WebView storage glitch) throws inside zustand's
          // JSON.parse; the callback then receives (undefined, error) and the
          // old `state?.setHasHydrated(true)` no-op'd, leaving _hasHydrated
          // false FOREVER — the app stuck on the splash screen at 100% until
          // someone cleared site data by hand. Boot must always proceed: on
          // error the store keeps its in-code defaults (language, theme,
          // tutorial flag) and the SplashScreen force-boot below is the
          // second belt-and-braces layer. The corrupt localStorage key is
          // deliberately left untouched (owner rule: never reset
          // ps-telecom-store).
          if (error || !state) {
            // Deferred one tick — this callback can fire synchronously during
            // store creation, before the useAppStore binding exists.
            setTimeout(() => {
              try { useAppStore.getState().setHasHydrated(true); } catch { /* store not ready */ }
            }, 0);
            return;
          }
          state.setHasHydrated(true);
        };
      },
    }
  )
);
