/**
 * Admin Panel store — PS TELECOM Web Admin.
 *
 * Fully separate from the mobile app's zustand store (ps-telecom-store):
 * the admin panel is its own surface with its own persisted state.
 * Business DATA is shared through IndexedDB + the D1 cloud sync engine,
 * but UI state (section, language) is admin-private.
 */

import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { AdminLang } from '@/lib/admin-i18n';

export type AdminSection =
  | 'dashboard'
  | 'cash'
  | 'invest'
  | 'products'
  | 'purchases' // v2.64.0 — Master PRD Phase 2: Purchase Orders & Goods Receiving
  | 'labels'    // v2.71.0 — Master PRD Phase 3 Label Printing Center (owner order)
  | 'damaged'   // v2.66.0 — Master PRD Phase 4 (R4): Damaged Stock manager
  | 'serials'   // v2.68.0 — Master PRD Phase 6: Serial/IMEI registry
  | 'returns'   // v2.68.0 — Master PRD Phase 6: Returns & Exchange
  | 'categories' // v2.48.0 — Manage Categories (drawer + desktop sidebar)
  | 'bills'
  | 'due'
  /** @deprecated v2.44.0 — merged into 'due' (kept only so migrate can map stale persisted values). */
  | 'dueentry'
  | 'expenses'
  | 'extraincome'
  | 'parties'
  | 'staff'
  | 'reports'
  | 'billsettings'
  | 'sync';

export type AdminTheme = 'light' | 'dark';

interface AdminState {
  section: AdminSection;
  setSection: (s: AdminSection) => void;
  language: AdminLang;
  setLanguage: (l: AdminLang) => void;
  theme: AdminTheme;
  setTheme: (t: AdminTheme) => void;
  toggleTheme: () => void;
  drawerOpen: boolean;
  setDrawerOpen: (v: boolean) => void;
  /** v2.20.0 — desktop sidebar collapse (logo tap toggles it, drawer-style). */
  sidebarCollapsed: boolean;
  toggleSidebar: () => void;
}

export const useAdminStore = create<AdminState>()(
  persist(
    (set) => ({
      section: 'dashboard',
      setSection: (section) => set({ section, drawerOpen: false }),
      language: 'bn',
      setLanguage: (language) => set({ language }),
      theme: 'light',
      setTheme: (theme) => set({ theme }),
      toggleTheme: () => set((s) => ({ theme: s.theme === 'light' ? 'dark' : 'light' })),
      drawerOpen: false,
      setDrawerOpen: (drawerOpen) => set({ drawerOpen }),
      sidebarCollapsed: false,
      toggleSidebar: () => set((s) => ({ sidebarCollapsed: !s.sidebarCollapsed })),
    }),
    {
      name: 'ps-admin-store-v1',
      // v2.45.1 audit fix: this MUST differ from previously-persisted states
      // or zustand never calls `migrate` (it only runs on a version mismatch).
      // The v2.44.0 'dueentry' mapping below was dead at version 1 — stale
      // 'dueentry' sections hydrated unmapped and rendered a blank panel.
      version: 2,
      // v2.16.0 removed the Database View section; v2.20.0 added 'cash' and
      // 'invest' — a stale persisted value (or anything unknown) must fall
      // back to the dashboard instead of rendering a blank content area.
      migrate: (persisted) => {
        const p = (persisted ?? {}) as Partial<AdminState>;
        // v2.44.0 merged Due Entry INTO the Due Book — the standalone
        // 'dueentry' section no longer exists; a stale persisted value maps
        // to 'due' so nobody lands on a dead section. Anything else unknown
        // falls back to the dashboard (no blank content area).
        const valid: AdminSection[] = [
          'dashboard',
          'cash',
          'invest',
          'products',
          'labels', // v2.71.0 — added v2.71.0; a stale value must not bounce off Label Printing
          'damaged', // v2.66.0 — added v2.66.0; a stale value must not bounce off Damaged Stock
          'categories', // v2.53.0 — added v2.48.0; a stale value must not bounce off Manage Categories
          'bills',
          'due',
          'expenses',
          'extraincome', // v2.53.0 — added v2.39.0; same drift guard
          'parties',
          'staff',
          'reports',
          'billsettings',
          'sync',
        ];
        const section =
          p.section === 'dueentry'
            ? 'due'
            : valid.includes(p.section as AdminSection)
              ? (p.section as AdminSection)
              : 'dashboard';
        return {
          ...p,
          section,
        } as AdminState;
      },
      partialize: (state) => ({ language: state.language, section: state.section, theme: state.theme }),
    }
  )
);
