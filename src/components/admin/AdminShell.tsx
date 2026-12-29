'use client';

/**
 * Admin Shell — the PS TELECOM web console frame (v2.51.0 Midnight Navy).
 *
 * COMPLETELY different from the mobile app shell:
 *  - #F4F6FF light canvas (dark mode = Midnight Navy #081226) with floating
 *    white cards
 *  - premium #061638 navy sidebar: grouped navigation, purple→blue gradient
 *    active states, icon-rail collapse, admin profile at the bottom
 *  - sticky glass top bar: breadcrumb, GLOBAL SEARCH, notifications (real
 *    low-stock + sync alerts), theme toggle, new-sale cart, sync chip,
 *    profile dropdown
 *  - mobile: hamburger drawer + 5-slot bottom nav
 * Shares ONLY the data layer (IndexedDB + D1 sync engine) with the app.
 *
 * v2.51.0 redesign contract: every section, handler and data flow from the
 * previous shell is preserved 1:1 — the sidebar collapse toggle now shows an
 * icon rail instead of hiding the sidebar, and the search/notifications
 * dropdowns are ADDITIVE (real offline data, no dummy values).
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import {
  LayoutDashboard,
  Package,
  Shapes,
  ReceiptText,
  Wallet,
  Coins,
  Users,
  UserCog,
  BarChart3,
  FileText,
  Cloud,
  Menu,
  X,
  Smartphone,
  Sun,
  Moon,
  ShoppingCart,
  Globe,
  Banknote,
  Sprout,
  PiggyBank,
  PanelLeftClose,
  PanelLeftOpen,
  Bell,
  Search,
  Home,
  ChevronRight,
  Truck,
  PackageOpen,
  QrCode,
  Undo2,
  Tags,
} from 'lucide-react';
import { ensureDefaultUser, DEFAULT_USER_ID } from '@/lib/local-auth';
import { APP_VERSION } from '@/lib/app-version'; // v2.33.0: footer version no longer hardcoded
import { startD1Sync, getD1SyncStatus, subscribeD1Status, type D1SyncStatus } from '@/lib/d1-sync';
import {
  getProductsOffline,
  getCategoriesOffline,
  getDashboardOffline,
} from '@/lib/offline-service';
import type { Product } from '@/lib/types';
import { useAdminStore, type AdminSection } from '@/store/adminStore';
import { ta, type AdminLang } from '@/lib/admin-i18n';
import { AdminToaster, Badge, Btn } from './admin-ui';
import { prefetchAdminData, loadCached } from './adminCache';
import SellCartModal from './SellCartModal';
import AdminDashboard from './AdminDashboard';
import AdminCash from './AdminCash';
import AdminInvest from './AdminInvest';
import AdminProducts from './AdminProducts';
import AdminCategories from './AdminCategories';
import AdminBills from './AdminBills';
import AdminDueBook from './AdminDueBook';
import AdminExpenses from './AdminExpenses';
import AdminExtraIncome from './AdminExtraIncome';
import AdminParties from './AdminParties';
import AdminStaffPayments from './AdminStaffPayments';
import AdminReports from './AdminReports';
import AdminBillSettings from './AdminBillSettings';
import AdminSync from './AdminSync';
import AdminPurchases from './AdminPurchases';
import AdminLabels from './AdminLabels';
import AdminDamaged from './AdminDamaged';
import AdminSerials from './AdminSerials';
import AdminReturns from './AdminReturns';

/**
 * v2.44.0 — Due Entry is no longer a standalone section: it lives INSIDE
 * the Due Book as a tab. Old '#dueentry' deep links normalize to 'due'.
 */
const NAV: { key: AdminSection; icon: React.ComponentType<{ size?: number | string; className?: string }>; navKey: string }[] = [
  { key: 'dashboard', icon: LayoutDashboard, navKey: 'nav.dashboard' },
  { key: 'cash', icon: Banknote, navKey: 'nav.cash' },
  { key: 'invest', icon: Sprout, navKey: 'nav.invest' },
  { key: 'products', icon: Package, navKey: 'nav.products' },
  { key: 'purchases', icon: Truck, navKey: 'nav.purchases' }, // v2.64.0 — Master PRD Phase 2
  { key: 'labels', icon: Tags, navKey: 'nav.labels' }, // v2.71.0 — Master PRD Phase 3 Label Printing Center (owner order)
  { key: 'damaged', icon: PackageOpen, navKey: 'nav.damaged' }, // v2.66.0 — Master PRD Phase 4
  { key: 'serials', icon: QrCode, navKey: 'nav.serials' }, // v2.68.0 — Master PRD Phase 6
  { key: 'returns', icon: Undo2, navKey: 'nav.returns' }, // v2.68.0 — Master PRD Phase 6
  { key: 'categories', icon: Shapes, navKey: 'nav.categories' }, // v2.48.0 — Manage Categories
  { key: 'bills', icon: ReceiptText, navKey: 'nav.bills' },
  { key: 'due', icon: Wallet, navKey: 'nav.due' },
  { key: 'parties', icon: Users, navKey: 'nav.parties' },
  { key: 'expenses', icon: Coins, navKey: 'nav.expenses' },
  { key: 'extraincome', icon: PiggyBank, navKey: 'nav.extraincome' },
  { key: 'staff', icon: UserCog, navKey: 'nav.staff' },
  { key: 'reports', icon: BarChart3, navKey: 'nav.reports' },
  { key: 'billsettings', icon: FileText, navKey: 'nav.billSettings' },
  { key: 'sync', icon: Cloud, navKey: 'nav.sync' },
];

/** v2.51.0 — logical sidebar groups. EVERY one of the 14 sections stays. */
const NAV_GROUPS: { labelKey: string; keys: AdminSection[] }[] = [
  { labelKey: 'grp.overview', keys: ['dashboard'] },
  { labelKey: 'grp.business', keys: ['cash', 'invest', 'products', 'purchases', 'labels', 'damaged', 'serials', 'returns', 'categories'] },
  { labelKey: 'grp.sales', keys: ['bills', 'due', 'parties'] },
  { labelKey: 'grp.finance', keys: ['expenses', 'extraincome', 'staff'] },
  { labelKey: 'grp.system', keys: ['reports', 'billsettings', 'sync'] },
];

const MOBILE_NAV: AdminSection[] = ['dashboard', 'products', 'bills', 'due', 'reports'];

const SECTION_TITLE: Record<AdminSection, string> = {
  dashboard: 'nav.dashboard',
  cash: 'nav.cash',
  invest: 'nav.invest',
  products: 'nav.products',
  purchases: 'nav.purchases', // v2.64.0 — Master PRD Phase 2
  labels: 'nav.labels', // v2.71.0 — Master PRD Phase 3 Label Printing Center
  damaged: 'nav.damaged', // v2.66.0 — Master PRD Phase 4
  serials: 'nav.serials', // v2.68.0 — Master PRD Phase 6
  returns: 'nav.returns', // v2.68.0 — Master PRD Phase 6
  categories: 'nav.categories', // v2.48.0
  bills: 'nav.bills',
  due: 'nav.due',
  dueentry: 'nav.due', // deprecated — never navigated to, mapped for the title lookup
  parties: 'nav.parties',
  expenses: 'nav.expenses',
  extraincome: 'nav.extraincome',
  staff: 'nav.staff',
  reports: 'nav.reports',
  billsettings: 'nav.billSettings',
  sync: 'nav.sync',
};

function SyncChip({ onDark = false }: { onDark?: boolean }) {
  const [status, setStatus] = useState(getD1SyncStatus());
  const lang = useAdminStore((s) => s.language);

  useEffect(() => {
    const off = subscribeD1Status(setStatus);
    return off;
  }, []);

  const color =
    status.state === 'idle'
      ? '#10B981'
      : status.state === 'syncing'
        ? '#FF9B35'
        : status.state === 'error'
          ? '#F04458'
          : '#9CA3AF';
  const label =
    status.state === 'idle'
      ? ta('sync.connected', lang)
      : status.state === 'syncing'
        ? ta('sync.syncing', lang)
        : status.state === 'error'
          ? ta('sync.error', lang)
          : status.state === 'offline'
            ? ta('sync.offline', lang)
            : ta('sync.off', lang);

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full pl-2 pr-3 py-1 text-[11px] font-semibold ${
        onDark ? 'bg-white/10 text-[#C9D6F2]' : 'bg-[var(--psa-hover)] text-[var(--psa-sub)] border border-[var(--psa-border)]'
      }`}
    >
      <span className="relative flex w-2 h-2">
        <span className="absolute inline-flex w-full h-full rounded-full opacity-40 animate-ping" style={{ background: color }} />
        <span className="relative inline-flex w-2 h-2 rounded-full" style={{ background: color }} />
      </span>
      {label}
    </span>
  );
}

function LangSwitch({ compact = false, onDark = false }: { compact?: boolean; onDark?: boolean }) {
  const lang = useAdminStore((s) => s.language);
  const setLanguage = useAdminStore((s) => s.setLanguage);
  const opts: { v: AdminLang; label: string }[] = [
    { v: 'bn', label: 'বাং' },
    { v: 'en', label: 'EN' },
    { v: 'hi', label: 'हिं' },
  ];
  return (
    <div
      className={`inline-flex rounded-full overflow-hidden ${
        onDark ? 'bg-white/10 border border-white/10' : 'bg-[var(--psa-hover)] border border-[var(--psa-border)]'
      } ${compact ? '' : ''}`}
    >
      {opts.map((o) => (
        <button
          key={o.v}
          onClick={() => setLanguage(o.v)}
          className={`px-2.5 py-1 text-[11px] font-bold transition-colors ${
            lang === o.v
              ? 'psa-grad-primary text-white rounded-full'
              : onDark
                ? 'text-[#9FB0D4] hover:bg-white/10'
                : 'text-[var(--psa-muted)] hover:bg-[var(--psa-hover2)]'
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

function NavList({
  onNavigate,
  collapsed = false,
}: {
  onNavigate?: () => void;
  collapsed?: boolean;
}) {
  const section = useAdminStore((s) => s.section);
  const setSection = useAdminStore((s) => s.setSection);
  const lang = useAdminStore((s) => s.language);

  return (
    <nav className={`flex flex-col ${collapsed ? 'gap-1 px-2.5' : 'gap-0.5 px-3'}`} aria-label="Admin sections">
      {NAV_GROUPS.map((group) => {
        const items = NAV.filter((n) => group.keys.includes(n.key));
        return (
          <div key={group.labelKey} className={collapsed ? 'mb-1' : 'mb-1.5'}>
            {!collapsed && (
              <p className="psa-side-group-label text-[9.5px] font-bold uppercase tracking-[0.14em] px-3 pt-2 pb-1">
                {ta(group.labelKey, lang)}
              </p>
            )}
            {collapsed && <div className="h-px bg-white/8 mx-1 mb-1" aria-hidden />}
            {items.map(({ key, icon: Icon, navKey }) => {
              const active = section === key;
              return (
                <button
                  key={key}
                  onClick={() => {
                    setSection(key);
                    onNavigate?.();
                  }}
                  title={collapsed ? ta(navKey, lang) : undefined}
                  data-active={active}
                  className={`psa-side-item flex items-center rounded-xl text-left transition-all ${
                    collapsed
                      ? `mx-auto w-10 h-10 justify-center ${active ? 'psa-glow-blue' : ''}`
                      : 'w-full gap-3 px-3 py-2.5 text-sm font-semibold'
                  } ${active && !collapsed ? 'psa-glow-blue' : ''}`}
                  aria-current={active ? 'page' : undefined}
                >
                  <Icon size={collapsed ? 19 : 18} className="shrink-0" />
                  {!collapsed && <span className="truncate">{ta(navKey, lang)}</span>}
                </button>
              );
            })}
          </div>
        );
      })}
    </nav>
  );
}

function ThemeToggle({ onDark = false }: { onDark?: boolean }) {
  const theme = useAdminStore((s) => s.theme);
  const toggleTheme = useAdminStore((s) => s.toggleTheme);
  const lang = useAdminStore((s) => s.language);
  const dark = theme === 'dark';
  return (
    <button
      onClick={toggleTheme}
      title={dark ? ta('theme.toLight', lang) : ta('theme.toDark', lang)}
      aria-label={dark ? ta('theme.toLight', lang) : ta('theme.toDark', lang)}
      className={`w-9 h-9 rounded-full flex items-center justify-center transition-colors ${
        onDark
          ? 'bg-white/10 text-[#C9D6F2] hover:bg-white/20'
          : 'bg-[var(--psa-hover)] border border-[var(--psa-border)] text-[var(--psa-muted)] hover:text-[#1769FF]'
      }`}
    >
      {dark ? <Sun size={17} /> : <Moon size={17} />}
    </button>
  );
}

function SidebarInner({
  onNavigate,
  onLogoClick,
  collapsed = false,
  shopName,
}: {
  onNavigate?: () => void;
  onLogoClick?: () => void;
  collapsed?: boolean;
  shopName: string;
}) {
  const lang = useAdminStore((s) => s.language);
  return (
    <div className="flex flex-col h-full">
      {/* brand — tapping the logo collapses/expands the rail (desktop) or
          closes the drawer */}
      <div className={`flex items-center ${collapsed ? 'justify-center px-2' : 'gap-3 px-4'} pt-5 pb-3`}>
        <button
          type="button"
          onClick={onLogoClick}
          aria-label={collapsed ? 'Expand menu' : 'Collapse menu'}
          title={collapsed ? '☰ Expand' : '☰ Collapse'}
          className={`w-10 h-10 rounded-xl psa-grad-primary text-white flex items-center justify-center font-black text-sm psa-glow-blue hover:scale-105 active:scale-95 transition-all shrink-0`}
        >
          PS
        </button>
        {!collapsed && (
          <div className="min-w-0">
            <p className="text-[15px] font-black text-white leading-tight tracking-tight">PS TELECOM</p>
            <p className="text-[11px] font-semibold text-[#5EA0FF]">{ta('shell.title', lang)}</p>
          </div>
        )}
      </div>
      {!collapsed && (
        <div className="px-5 pb-2">
          <p className="text-[10px] font-bold uppercase tracking-wider text-[#52648F]">{ta('shell.subtitle', lang)}</p>
        </div>
      )}
      <div className={`grow overflow-y-auto py-2 ${collapsed ? 'pt-3' : ''}`}>
        <NavList onNavigate={onNavigate} collapsed={collapsed} />
      </div>
      {/* footer — admin profile card + language + back to app */}
      <div className={`border-t border-white/8 p-3 space-y-2 ${collapsed ? 'px-2' : ''}`}>
        {collapsed ? (
          <div className="flex flex-col items-center gap-2 pt-1">
            <span
              className="w-9 h-9 rounded-full psa-grad-electric text-white flex items-center justify-center text-[11px] font-black shrink-0"
              title={ta('shell.profile', lang)}
            >
              {(shopName || 'PS').slice(0, 2).toUpperCase()}
            </span>
            <LangSwitch compact onDark />
          </div>
        ) : (
          <>
            <div className="flex items-center gap-2.5 px-2 py-2 rounded-xl bg-white/5 border border-white/8">
              <span className="w-9 h-9 rounded-full psa-grad-electric text-white flex items-center justify-center text-[11px] font-black shrink-0">
                {(shopName || 'PS').slice(0, 2).toUpperCase()}
              </span>
              <span className="min-w-0">
                <span className="block text-xs font-bold text-white truncate">{shopName || ta('shell.adminName', lang)}</span>
                <span className="block text-[10px] text-[#7F93C1] truncate">{ta('shell.owner', lang)}</span>
              </span>
            </div>
            <div className="flex items-center justify-between gap-2 px-1">
              <span className="flex items-center gap-1.5 text-[11px] font-bold text-[#52648F]">
                <Globe size={13} />
                {ta('shell.language', lang)}
              </span>
              <LangSwitch onDark />
            </div>
            <a
              href="./"
              className="flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-sm font-semibold text-[#9FB0D4] hover:bg-white/10 hover:text-white transition-colors"
            >
              <Smartphone size={17} />
              {ta('shell.backToApp', lang)}
            </a>
          </>
        )}
      </div>
    </div>
  );
}

/* ── global search (v2.51.0 — additive, real offline data) ─────── */

type SearchHit =
  | { kind: 'section'; key: AdminSection; label: string }
  | { kind: 'product'; product: Product }
  | { kind: 'category'; id: string; label: string };

function GlobalSearch({ onGoSection, onSell }: { onGoSection: (s: AdminSection) => void; onSell: (p: Product) => void }) {
  const lang = useAdminStore((s) => s.language);
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [products, setProducts] = useState<Product[] | null>(null);
  const [cats, setCats] = useState<{ id: string; name: string }[] | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);

  // load real search sources on EVERY open — IndexedDB reads are cheap and
  // a product/category created since the last open must be findable (v2.51.1)
  useEffect(() => {
    if (!open) return;
    let alive = true;
    (async () => {
      try {
        const [p, c] = await Promise.all([
          getProductsOffline(DEFAULT_USER_ID),
          getCategoriesOffline(DEFAULT_USER_ID),
        ]);
        if (!alive) return;
        setProducts(p as Product[]);
        setCats((c as { id: string; name: string }[]).map((x) => ({ id: x.id, name: x.name })));
      } catch {
        if (alive) {
          setProducts([]);
          setCats([]);
        }
      }
    })();
    return () => {
      alive = false;
    };
  }, [open]);

  // close on outside click
  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [open]);

  const query = q.trim().toLowerCase();
  const hits = useMemo<SearchHit[]>(() => {
    if (!query) return [];
    const out: SearchHit[] = [];
    for (const n of NAV) {
      const label = ta(n.navKey, lang);
      if (label.toLowerCase().includes(query)) out.push({ kind: 'section', key: n.key, label });
      if (out.length >= 4) break;
    }
    for (const p of products || []) {
      if (p.name?.toLowerCase().includes(query)) {
        out.push({ kind: 'product', product: p });
        if (out.filter((h) => h.kind === 'product').length >= 6) break;
      }
    }
    for (const c of cats || []) {
      if (c.name.toLowerCase().includes(query)) {
        out.push({ kind: 'category', id: c.id, label: c.name });
        if (out.filter((h) => h.kind === 'category').length >= 4) break;
      }
    }
    return out;
  }, [query, products, cats, lang]);

  return (
    <div ref={boxRef} className="relative hidden md:block">
      <div className="relative">
        <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--psa-faint)] pointer-events-none" />
        <input
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          placeholder={ta('shell.search', lang)}
          aria-label={ta('shell.searchOpen', lang)}
          className="h-9 w-56 lg:w-72 rounded-xl bg-[var(--psa-hover)] border border-[var(--psa-border)] pl-9 pr-3 text-[13px] text-[var(--psa-ink)] placeholder:text-[var(--psa-faint)] outline-none focus:border-[#258BFF] focus:shadow-[0_0_0_3px_rgba(37,139,255,0.14)] transition-all"
        />
      </div>
      {open && query && (
        <div className="absolute right-0 top-11 w-[min(26rem,calc(100vw-2rem))] bg-[var(--psa-card)] border border-[var(--psa-border)] rounded-2xl psa-shadow-pop overflow-hidden z-40 psa-fade-up">
          {hits.length === 0 ? (
            <p className="px-4 py-5 text-center text-xs text-[var(--psa-muted)]">{ta('shell.searchEmpty', lang)}</p>
          ) : (
            <div className="max-h-[22rem] overflow-y-auto py-1.5">
              {hits.map((h, i) => {
                if (h.kind === 'section') {
                  return (
                    <button
                      key={`s-${h.key}-${i}`}
                      onClick={() => {
                        onGoSection(h.key);
                        setOpen(false);
                        setQ('');
                      }}
                      className="w-full flex items-center gap-2.5 px-4 py-2 text-sm font-semibold text-[var(--psa-ink)] hover:bg-[var(--psa-row-hover)] text-left"
                    >
                      <Home size={14} className="text-[#813CFF] shrink-0" />
                      {h.label}
                      <ChevronRight size={13} className="ml-auto text-[var(--psa-faint)]" />
                    </button>
                  );
                }
                if (h.kind === 'product') {
                  return (
                    <button
                      key={`p-${h.product.id}-${i}`}
                      onClick={() => {
                        onSell(h.product);
                        setOpen(false);
                        setQ('');
                      }}
                      className="w-full flex items-center gap-2.5 px-4 py-2 hover:bg-[var(--psa-row-hover)] text-left"
                    >
                      <span className="min-w-0 grow">
                        <span className="block text-sm font-semibold text-[var(--psa-ink)] truncate">{h.product.name}</span>
                        <span className="block text-[11px] text-[var(--psa-faint)]">
                          {Number(h.product.quantity || 0)} × {Number(h.product.sellingPrice || 0)}
                        </span>
                      </span>
                      <span className="shrink-0 inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-bold psa-grad-primary text-white">
                        <ShoppingCart size={11} />
                        {ta('shell.searchSell', lang)}
                      </span>
                    </button>
                  );
                }
                return (
                  <button
                    key={`c-${h.id}-${i}`}
                    onClick={() => {
                      onGoSection('categories');
                      setOpen(false);
                      setQ('');
                    }}
                    className="w-full flex items-center gap-2.5 px-4 py-2 text-sm font-semibold text-[var(--psa-ink)] hover:bg-[var(--psa-row-hover)] text-left"
                  >
                    <Shapes size={14} className="text-[#12C8D8] shrink-0" />
                    {h.label}
                    <ChevronRight size={13} className="ml-auto text-[var(--psa-faint)]" />
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// (DEFAULT_USER_ID comes from @/lib/local-auth — same identity every section uses)

/* ── notifications (v2.51.0 — real low-stock + sync alerts) ────── */

function Notifications({ onGoSection }: { onGoSection: (s: AdminSection) => void }) {
  const lang = useAdminStore((s) => s.language);
  const [open, setOpen] = useState(false);
  const [lowStock, setLowStock] = useState<{ id: string; name: string; quantity: number }[] | null>(null);
  const [syncState, setSyncState] = useState<D1SyncStatus['state']>(getD1SyncStatus().state);
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const off = subscribeD1Status((s) => setSyncState(s.state));
    return off;
  }, []);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    (async () => {
      try {
        const d = await loadCached('admin:dashboard', () => getDashboardOffline(DEFAULT_USER_ID));
        if (!alive) return;
        setLowStock((d.lowStockProducts || []).map((p) => ({ id: p.id, name: p.name, quantity: Number(p.quantity || 0) })));
      } catch {
        if (alive) setLowStock([]);
      }
    })();
    return () => {
      alive = false;
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [open]);

  const count = (lowStock?.length || 0) + (syncState === 'error' ? 1 : 0);

  return (
    <div ref={boxRef} className="relative">
      <button
        onClick={() => setOpen((v) => !v)}
        aria-label={ta('shell.notif', lang)}
        title={ta('shell.notif', lang)}
        className={`relative w-9 h-9 rounded-full flex items-center justify-center transition-colors ${
          open
            ? 'bg-[var(--psa-hover2)] text-[#1769FF]'
            : 'bg-[var(--psa-hover)] border border-[var(--psa-border)] text-[var(--psa-muted)] hover:text-[#1769FF]'
        }`}
      >
        <Bell size={17} />
        {count > 0 && (
          <span
            className="absolute -top-1 -right-1 min-w-[17px] h-[17px] px-1 rounded-full bg-[#F04458] text-white text-[9px] font-black flex items-center justify-center"
            aria-hidden="true"
          >
            {count > 9 ? '9+' : count}
          </span>
        )}
      </button>
      {open && (
        <div className="absolute right-0 top-11 w-[min(22rem,calc(100vw-2rem))] bg-[var(--psa-card)] border border-[var(--psa-border)] rounded-2xl psa-shadow-pop overflow-hidden z-40 psa-fade-up">
          <div className="px-4 py-2.5 border-b border-[var(--psa-border)]">
            <p className="text-[13px] font-bold text-[var(--psa-ink)]">{ta('shell.notif', lang)}</p>
          </div>
          <div className="max-h-72 overflow-y-auto">
            {syncState === 'error' && (
              <button
                onClick={() => {
                  onGoSection('sync');
                  setOpen(false);
                }}
                className="w-full flex items-start gap-2.5 px-4 py-3 hover:bg-[var(--psa-row-hover)] text-left"
              >
                <span className="w-7 h-7 rounded-lg bg-[var(--psa-soft-red)] text-[#F04458] flex items-center justify-center shrink-0">
                  <Cloud size={14} />
                </span>
                <span className="min-w-0">
                  <span className="block text-[13px] font-semibold text-[var(--psa-ink)]">{ta('notif.syncError', lang)}</span>
                </span>
              </button>
            )}
            {lowStock === null ? (
              <p className="px-4 py-5 text-center text-xs text-[var(--psa-muted)]">…</p>
            ) : lowStock.length === 0 && syncState !== 'error' ? (
              <p className="px-4 py-5 text-center text-xs text-[var(--psa-muted)]">{ta('notif.allGood', lang)}</p>
            ) : (
              lowStock.slice(0, 8).map((p) => (
                <button
                  key={p.id}
                  onClick={() => {
                    onGoSection('products');
                    setOpen(false);
                  }}
                  className="w-full flex items-center gap-2.5 px-4 py-2.5 hover:bg-[var(--psa-row-hover)] text-left"
                >
                  <span className="w-7 h-7 rounded-lg bg-[var(--psa-soft-amber)] text-[#FF9B35] flex items-center justify-center shrink-0">
                    <Package size={14} />
                  </span>
                  <span className="min-w-0 grow text-[13px] font-semibold text-[var(--psa-ink)] truncate">{p.name}</span>
                  <span className="shrink-0 text-[11px] font-bold text-[#FF9B35] tabular-nums">{p.quantity}</span>
                </button>
              ))
            )}
          </div>
          {lowStock && lowStock.length > 0 && (
            <button
              onClick={() => {
                onGoSection('products');
                setOpen(false);
              }}
              className="w-full px-4 py-2.5 border-t border-[var(--psa-border)] text-xs font-bold text-[#1769FF] hover:bg-[var(--psa-row-hover)] text-left"
            >
              {ta('dash.viewAll', lang)} →
            </button>
          )}
        </div>
      )}
    </div>
  );
}

/* ── profile dropdown (top bar) ────────────────────────────────── */

function ProfileMenu({ shopName }: { shopName: string }) {
  const lang = useAdminStore((s) => s.language);
  const theme = useAdminStore((s) => s.theme);
  const [open, setOpen] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [open]);

  return (
    <div ref={boxRef} className="relative">
      <button
        onClick={() => setOpen((v) => !v)}
        aria-label={ta('shell.profile', lang)}
        title={ta('shell.profile', lang)}
        className="flex items-center gap-2 rounded-full pl-1 pr-2.5 py-1 border border-[var(--psa-border)] bg-[var(--psa-hover)] hover:border-[#258BFF]/40 transition-colors"
      >
        <span className="w-7 h-7 rounded-full psa-grad-electric text-white flex items-center justify-center text-[10px] font-black">
          {(shopName || 'PS').slice(0, 2).toUpperCase()}
        </span>
        <span className="hidden sm:block text-xs font-bold text-[var(--psa-ink)] max-w-24 truncate">{shopName || ta('shell.adminName', lang)}</span>
        <ChevronRight size={13} className={`text-[var(--psa-faint)] transition-transform ${open ? 'rotate-90' : ''}`} />
      </button>
      {open && (
        <div className="absolute right-0 top-12 w-60 bg-[var(--psa-card)] border border-[var(--psa-border)] rounded-2xl psa-shadow-pop overflow-hidden z-40 psa-fade-up">
          <div className="flex items-center gap-3 px-4 py-3.5 border-b border-[var(--psa-border)]">
            <span className="w-10 h-10 rounded-full psa-grad-primary text-white flex items-center justify-center text-xs font-black psa-glow-purple">
              {(shopName || 'PS').slice(0, 2).toUpperCase()}
            </span>
            <span className="min-w-0">
              <span className="block text-sm font-bold text-[var(--psa-ink)] truncate">{shopName || ta('shell.adminName', lang)}</span>
              <span className="block text-[11px] text-[var(--psa-muted)]">{ta('shell.owner', lang)}</span>
            </span>
          </div>
          <div className="p-2 space-y-1.5">
            <div className="flex items-center justify-between px-2.5 py-1.5">
              <span className="flex items-center gap-2 text-xs font-bold text-[var(--psa-muted)]">
                <Globe size={13} />
                {ta('shell.language', lang)}
              </span>
              <LangSwitch />
            </div>
            <div className="flex items-center justify-between px-2.5 py-1.5">
              <span className="flex items-center gap-2 text-xs font-bold text-[var(--psa-muted)]">
                {theme === 'dark' ? <Sun size={13} /> : <Moon size={13} />}
                {ta('shell.theme', lang)}
              </span>
              <ThemeToggle />
            </div>
            <a
              href="./"
              className="flex items-center gap-2 px-2.5 py-2 rounded-lg text-sm font-semibold text-[var(--psa-sub)] hover:bg-[var(--psa-hover2)]"
            >
              <Smartphone size={15} />
              {ta('shell.backToApp', lang)}
            </a>
          </div>
        </div>
      )}
    </div>
  );
}

function AdminShellInner() {
  const section = useAdminStore((s) => s.section);
  const setSection = useAdminStore((s) => s.setSection);
  const drawerOpen = useAdminStore((s) => s.drawerOpen);
  const setDrawerOpen = useAdminStore((s) => s.setDrawerOpen);
  const sidebarCollapsed = useAdminStore((s) => s.sidebarCollapsed);
  const toggleSidebar = useAdminStore((s) => s.toggleSidebar);
  const theme = useAdminStore((s) => s.theme);
  const lang = useAdminStore((s) => s.language);
  const [shopName, setShopName] = useState('');
  const [qsOpen, setQsOpen] = useState(false);
  const [qsPrefill, setQsPrefill] = useState<import('@/lib/types').Product | null>(null);
  const [cartCount, setCartCount] = useState(0); // pending (not-yet-sold) cart lines — header badge

  /** Opens the cart flow; with a product → its qty/price sheet opens at once. */
  const openQuickSell = (product: import('@/lib/types').Product | null = null) => {
    setQsPrefill(product);
    setQsOpen(true);
  };

  const closeQuickSell = () => {
    setQsOpen(false);
    setQsPrefill(null); // a stray reopen must not jump back to the old product
  };

  const goSection = (s: AdminSection) => {
    setSection(s);
    if (typeof window !== 'undefined') window.history.replaceState(null, '', `#${s}`);
  };

  // boot: local profile + D1 sync engine (shared with the app) + warm data cache
  useEffect(() => {
    (async () => {
      try {
        const user = await ensureDefaultUser();
        setShopName(user.shopName || 'PS TELECOM');
      } catch {
        /* offline-private mode — shell still renders */
      }
    })();
    startD1Sync();
    prefetchAdminData(); // dashboard + cash book load while the first paint happens
  }, []);

  // deep-link: /admin#bills etc. ('#dueentry' → the merged Due Book)
  useEffect(() => {
    const raw = window.location.hash.replace('#', '') as AdminSection;
    const hash = raw === 'dueentry' ? 'due' : raw;
    // Object.hasOwn — a plain truthy check walks the prototype chain, so a
    // crafted hash like "#constructor" would pass and blank the panel.
    if (Object.hasOwn(SECTION_TITLE, hash)) setSection(hash);
  }, []);

  const title = ta(SECTION_TITLE[section], lang);

  return (
    <div className={`psadmin ${theme === 'dark' ? 'admin-dark' : ''} min-h-screen bg-[var(--psa-canvas)] text-[var(--psa-ink)] flex`}>
      {/* desktop sidebar — Midnight Navy rail; collapse = icon rail */}
      <aside
        className={`hidden lg:flex flex-col fixed inset-y-0 left-0 z-30 psa-sidebar transition-[width,transform] duration-300 ${
          sidebarCollapsed ? 'lg:w-[74px]' : 'lg:w-60'
        }`}
      >
        <SidebarInner onLogoClick={toggleSidebar} collapsed={sidebarCollapsed} shopName={shopName} />
      </aside>
      {/* drawer menu — mobile always; desktop NEVER (the rail is always visible) */}
      {drawerOpen && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <div className="absolute inset-0 bg-[#061638]/60 backdrop-blur-[2px]" onClick={() => setDrawerOpen(false)} />
          <motion.aside
            initial={{ x: '-100%' }}
            animate={{ x: 0 }}
            transition={{ type: 'spring', stiffness: 380, damping: 36 }}
            className="absolute inset-y-0 left-0 w-72 psa-sidebar shadow-[10px_0_30px_rgba(6,22,56,0.45)] flex flex-col"
          >
            <button
              onClick={() => setDrawerOpen(false)}
              aria-label="Close menu"
              className="absolute top-4 right-4 w-8 h-8 rounded-lg flex items-center justify-center text-[#9FB0D4] hover:bg-white/10"
            >
              <X size={16} />
            </button>
            <SidebarInner onNavigate={() => setDrawerOpen(false)} onLogoClick={() => setDrawerOpen(false)} shopName={shopName} />
          </motion.aside>
        </div>
      )}

      {/* main column */}
      <div
        className={`grow flex flex-col min-w-0 transition-[padding] duration-300 ${
          sidebarCollapsed ? 'lg:pl-[74px]' : 'lg:pl-60'
        }`}
      >
        {/* top bar */}
        <header className="sticky top-0 z-20 psa-topbar border-b border-[var(--psa-border)]">
          <div className="flex items-center gap-2.5 px-3 lg:px-6 h-14">
            <button
              onClick={() => setDrawerOpen(true)}
              aria-label={ta('shell.menu', lang)}
              className="lg:hidden w-9 h-9 rounded-lg flex items-center justify-center text-[var(--psa-sub)] hover:bg-[var(--psa-hover2)]"
            >
              <Menu size={19} />
            </button>
            {/* desktop sidebar collapse/expand toggle (icon rail ⇄ full) */}
            <button
              onClick={toggleSidebar}
              aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              title={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              className="hidden lg:flex w-9 h-9 rounded-lg flex items-center justify-center text-[var(--psa-muted)] hover:bg-[var(--psa-hover2)] hover:text-[#1769FF] transition-colors shrink-0"
            >
              {sidebarCollapsed ? <PanelLeftOpen size={18} /> : <PanelLeftClose size={18} />}
            </button>
            {/* breadcrumb — Home › current section */}
            <div className="hidden md:flex items-center gap-1 min-w-0 shrink-0">
              <button
                onClick={() => goSection('dashboard')}
                aria-label={ta('nav.dashboard', lang)}
                className="w-8 h-8 rounded-lg flex items-center justify-center text-[var(--psa-muted)] hover:bg-[var(--psa-hover2)] hover:text-[#1769FF] transition-colors"
              >
                <Home size={15} />
              </button>
              <ChevronRight size={13} className="text-[var(--psa-faint)]" aria-hidden />
            </div>
            <div className="min-w-0 grow">
              <h1 className="text-[15px] font-bold text-[var(--psa-ink)] leading-tight truncate">{title}</h1>
              <p className="text-[11px] text-[var(--psa-faint)] leading-tight truncate">
                {shopName} · {new Date().toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}
              </p>
            </div>
            <GlobalSearch
              onGoSection={(s) => goSection(s)}
              onSell={(p) => openQuickSell(p)}
            />
            <Notifications onGoSection={(s) => goSection(s)} />
            <ThemeToggle />
            {/* cart — the new-sale flow lives here (language moved to the sidebar);
                the badge counts PENDING cart lines — nothing is sold until "Complete Sale" */}
            <button
              onClick={() => openQuickSell()}
              title={ta('shell.newSale', lang)}
              aria-label={`${ta('shell.newSale', lang)}${cartCount ? ` (${cartCount})` : ''}`}
              className="relative w-9 h-9 rounded-full flex items-center justify-center bg-[var(--psa-hover)] border border-[var(--psa-border)] text-[#1769FF] hover:text-[#258BFF] transition-colors shrink-0"
            >
              <ShoppingCart size={17} />
              {cartCount > 0 && (
                <span
                  className="absolute -top-1.5 -right-1.5 min-w-[17px] h-[17px] px-1 rounded-full psa-grad-primary text-white text-[9px] font-black flex items-center justify-center"
                  aria-hidden="true"
                >
                  {cartCount > 99 ? '99+' : cartCount}
                </span>
              )}
            </button>
            <div className="hidden xl:block">
              <SyncChip />
            </div>
            <ProfileMenu shopName={shopName} />
          </div>
        </header>

        {/* content — subtle page transition per section (same remount semantics as before) */}
        <motion.main
          key={section}
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.32, ease: [0.22, 1, 0.36, 1] }}
          className="grow px-4 lg:px-6 py-4 lg:py-6 pb-24 lg:pb-10 w-full max-w-[1280px] mx-auto"
        >
          {section === 'dashboard' && (
            <AdminDashboard
              goSection={(s) => goSection(s)}
              onQuickSell={() => openQuickSell()}
            />
          )}
          {section === 'cash' && <AdminCash />}
          {section === 'invest' && <AdminInvest />}
          {section === 'products' && <AdminProducts onQuickSell={(p) => openQuickSell(p)} />}
          {section === 'purchases' && <AdminPurchases />}
          {section === 'labels' && <AdminLabels />}
          {section === 'damaged' && <AdminDamaged />}
          {section === 'serials' && <AdminSerials />}
          {section === 'returns' && <AdminReturns />}
          {section === 'categories' && <AdminCategories />}
          {section === 'bills' && <AdminBills />}
          {section === 'due' && <AdminDueBook />}
          {section === 'parties' && <AdminParties />}
          {section === 'expenses' && <AdminExpenses />}
          {section === 'extraincome' && <AdminExtraIncome />}
          {section === 'staff' && <AdminStaffPayments />}
          {section === 'reports' && <AdminReports />}
          {section === 'billsettings' && <AdminBillSettings />}
          {section === 'sync' && <AdminSync />}
        </motion.main>

        {/* footer (sticky bottom strip) */}
        <footer className="mt-auto hidden lg:block border-t border-[var(--psa-border)] bg-[var(--psa-card)]">
          <div className="max-w-[1280px] mx-auto px-6 py-3 flex items-center justify-between text-[11px] text-[var(--psa-faint)]">
            <span>PS TELECOM {ta('shell.title', lang)} · v{APP_VERSION}</span>
            <span className="flex items-center gap-2">
              <Badge tone="orange">Web Admin</Badge>
              <Badge tone="green">D1 encrypted</Badge>
            </span>
          </div>
        </footer>
      </div>

      {/* mobile bottom nav */}
      <nav
        className="lg:hidden fixed bottom-0 inset-x-0 z-30 psa-sidebar border-t border-white/8 flex"
        style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
        aria-label="Admin mobile nav"
      >
        {MOBILE_NAV.map((key) => {
          const item = NAV.find((n) => n.key === key)!;
          const Icon = item.icon;
          const active = section === key;
          return (
            <button
              key={key}
              onClick={() => setSection(key)}
              className={`grow flex flex-col items-center gap-0.5 py-2 text-[10px] font-semibold transition-colors min-h-[56px] justify-center ${
                active ? 'text-[#5EA0FF]' : 'text-[#71809B]'
              }`}
            >
              <Icon size={20} />
              <span className="truncate max-w-full px-0.5">{ta(item.navKey, lang)}</span>
            </button>
          );
        })}
        <button
          onClick={() => setDrawerOpen(true)}
          className="grow flex flex-col items-center gap-0.5 py-2 text-[10px] font-semibold text-[#71809B] min-h-[56px] justify-center"
        >
          <Menu size={20} />
          <span>{ta('shell.menu', lang)}</span>
        </button>
      </nav>

      <AdminToaster />

      {/* global Sell Cart dialog (top-bar cart button, dashboard, per-product sell) */}
      <SellCartModal
        open={qsOpen}
        onClose={closeQuickSell}
        prefill={qsPrefill}
        onCartChange={setCartCount}
        onGoBills={() => goSection('bills')}
      />
    </div>
  );
}

/**
 * Exported shell — the console renders directly (v2.29.0: the PIN gate and
 * every other lock were removed at the owner's request; the admin panel opens
 * immediately and D1 sync boot effects run on mount as normal).
 */
export default function AdminShell() {
  return <AdminShellInner />;
}
