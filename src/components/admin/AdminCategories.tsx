'use client';

/**
 * Admin Manage Categories — v2.48.0 (owner request: "drower e menage category
 * option add koro ote somosto category menage kora jabe rename kora jabe,
 * remove kora jabe, category name er pase logo add kora jabe").
 *
 * Full category control over the SAME synced categories store the mobile app
 * and the product forms use:
 *  - rename (duplicate-name guarded, products stay linked by id)
 *  - re-icon — preset photo tiles + emoji picker (the `image` field already
 *    powers both on the app side, so nothing new to sync)
 *  - remove — empty categories only (the service blocks a category that
 *    still holds products); the removal propagates via the normal tombstone
 *    pipeline (v2.48.0 retired the "categories are immortal" sync policy)
 *  - quick add (same path as the product form's inline create)
 */

import { useEffect, useMemo, useState } from 'react';
import { Plus, Trash2, Shapes, Pencil, ImagePlus, Search, Package } from 'lucide-react';
import {
  getCategoriesOffline,
  getProductsOffline,
  createCategoryOffline,
  updateCategoryOffline,
  deleteCategoryOffline,
} from '@/lib/offline-service';
import { DEFAULT_USER_ID } from '@/lib/local-auth';
import { useAdminStore } from '@/store/adminStore';
import { taf, ta } from '@/lib/admin-i18n';
import { useAdminDataTick } from './useAdminData';
import {
  AdminCard,
  Badge,
  Btn,
  EmptyState,
  Modal,
  PageHeader,
  TextInput,
  adminToast,
} from './admin-ui';
import type { Category, Product } from '@/lib/types';

/** Same preset tiles the mobile Add Category screen offers. */
const PRESET_ICONS: { name: string; image: string }[] = [
  { name: 'Mobile', image: '/categories/mobile.png' },
  { name: 'Display/Combo', image: '/categories/display.png' },
  { name: 'Tempered Glass', image: '/categories/tempered-glass.png' },
  { name: 'Flip Cover', image: '/categories/flip-cover.png' },
  { name: 'Back Cover', image: '/categories/back-cover.png' },
  { name: 'UV Glass', image: '/categories/uv-glass.png' },
  { name: 'Smart Watch', image: '/categories/smart-watch.png' },
  { name: 'Battery', image: '/categories/battery.png' },
  { name: 'Charger', image: '/categories/charger.png' },
  { name: 'Neck Band', image: '/categories/neckband.png' },
  { name: 'Ear Pods', image: '/categories/earpods.png' },
  { name: 'Selfie Stick', image: '/categories/selfie-stick.png' },
  { name: 'Ring Light', image: '/categories/ring-light.png' },
  { name: 'Mobile Stand', image: '/categories/mobile-stand.png' },
  { name: 'Watch Strap', image: '/categories/watch-strap.png' },
  { name: 'Earphone', image: '/categories/earphone.png' },
  { name: 'Memory Card', image: '/categories/memory-card.png' },
  { name: 'Data Cable', image: '/categories/data-cable.png' },
  { name: 'Home Theater', image: '/categories/home-theater.png' },
  { name: 'Refrigerator', image: '/categories/refrigerator.png' },
];

const EMOJIS = ['📦', '📱', '🖥️', '🛡️', '⌚', '🔋', '🔌', '🎧', '🔧', '💾', '🎮', '📷', '🔊', '📡', '💡', '❄️', '🏷️', '🖲️', '✨', '🎵', '📸', '📐', '🧰', '🖨️'];

/** Anything that must render as an <img>, never as text (v2.50.1 bug fix:
 *  admin-created categories carry `data:image/svg+xml;...` avatars from the
 *  products screen — those used to leak as giant encoded-text walls). */
function isImageSrc(v: string): boolean {
  return (
    v.startsWith('/') ||
    v.startsWith('data:image/') ||
    v.startsWith('blob:') ||
    /^https?:\/\//i.test(v)
  );
}

/** Renders the category's icon — preset photo / data-URI / URL → img,
 *  short emoji → glyph, anything else → letter tile. A non-emoji string can
 *  never render as text again (overflow-hidden + length guard belt & braces). */
function CategoryIcon({ image, name, size = 40 }: { image: string; name: string; size?: number }) {
  const [failed, setFailed] = useState(false);
  const [seenImage, setSeenImage] = useState(image);
  // React-recommended render-time state adjustment on prop change
  // (resets the broken-image fallback when the category swaps its icon)
  if (seenImage !== image) {
    setSeenImage(image);
    setFailed(false);
  }

  const raw = typeof image === 'string' ? image.trim() : '';
  if (raw && isImageSrc(raw) && !failed) {
    return (
      <span
        className="shrink-0 rounded-xl overflow-hidden bg-[var(--psa-soft-slate)] flex items-center justify-center"
        style={{ width: size, height: size }}
        aria-hidden
      >
        <img
          src={raw}
          alt=""
          className="w-full h-full object-cover"
          loading="lazy"
          onError={() => setFailed(true)}
        />
      </span>
    );
  }
  // emoji glyphs only — real emojis are a handful of code points, so any
  // longer string (broken/pasted data) falls back to the letter tile
  const emoji = raw && !isImageSrc(raw) && raw.length <= 8 ? raw : '';
  return (
    <span
      className="shrink-0 rounded-xl overflow-hidden bg-[var(--psa-soft-orange)] flex items-center justify-center font-bold text-[#E8552C] uppercase"
      style={{ width: size, height: size, fontSize: emoji ? size * 0.55 : size * 0.42 }}
      aria-hidden
    >
      {emoji || (name.trim().charAt(0) || '•')}
    </span>
  );
}

export default function AdminCategories() {
  const lang = useAdminStore((s) => s.language);
  const t = (k: string) => ta(k, lang);
  const tick = useAdminDataTick();

  const [cats, setCats] = useState<Category[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [search, setSearch] = useState('');

  const [renaming, setRenaming] = useState<Category | null>(null);
  const [renameValue, setRenameValue] = useState('');

  const [iconing, setIconing] = useState<Category | null>(null);
  const [iconMode, setIconMode] = useState<'image' | 'emoji'>('image');
  const [iconPick, setIconPick] = useState('');

  const [deleting, setDeleting] = useState<Category | null>(null);

  const [addOpen, setAddOpen] = useState(false);
  const [addName, setAddName] = useState('');
  const [addMode, setAddMode] = useState<'image' | 'emoji'>('emoji');
  const [addIcon, setAddIcon] = useState('📦');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    (async () => {
      const [c, p] = await Promise.all([
        getCategoriesOffline(DEFAULT_USER_ID),
        getProductsOffline(DEFAULT_USER_ID),
      ]);
      if (!alive) return;
      setCats(c);
      setProducts(p);
      setLoaded(true);
    })().catch(() => {
      /* transient IndexedDB failure — the next tick retries */
    });
    return () => {
      alive = false;
    };
  }, [tick]);

  const countMap = useMemo(() => {
    const m = new Map<string, number>();
    for (const p of products) m.set(p.categoryId, (m.get(p.categoryId) || 0) + 1);
    return m;
  }, [products]);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    const rows = q ? cats.filter((c) => c.name.toLowerCase().includes(q)) : cats;
    return [...rows].sort((a, b) => a.name.localeCompare(b.name));
  }, [cats, search]);

  const openRename = (c: Category) => {
    setRenaming(c);
    setRenameValue(c.name);
  };

  const openIcon = (c: Category) => {
    setIconing(c);
    const isPhoto = typeof c.image === 'string' && c.image.startsWith('/');
    setIconMode(isPhoto ? 'image' : 'emoji');
    setIconPick(c.image || '📦');
  };

  const openAdd = () => {
    setAddName('');
    setAddMode('emoji');
    setAddIcon('📦');
    setAddOpen(true);
  };

  const errToast = (err: unknown) => {
    const msg = (err as Error)?.message || '';
    if (/already exists/i.test(msg)) adminToast(t('catmg.dupName'), 'err');
    else if (/still use/i.test(msg)) adminToast(t('catmg.blockedGeneric'), 'err');
    else adminToast(msg || t('c.error'), 'err');
  };

  const saveRename = async () => {
    if (!renaming || busy) return;
    const next = renameValue.trim();
    if (!next) {
      adminToast(t('c.required'), 'err');
      return;
    }
    if (next === renaming.name) {
      setRenaming(null);
      return;
    }
    setBusy(true);
    try {
      await updateCategoryOffline(renaming.id, { name: next }, DEFAULT_USER_ID);
      adminToast(t('c.saved'));
      setRenaming(null);
    } catch (err) {
      errToast(err);
    } finally {
      setBusy(false);
    }
  };

  const saveIcon = async () => {
    if (!iconing || busy) return;
    const next = iconPick; // preset photo path OR emoji — the same `image` field
    if (!next) {
      adminToast(t('c.required'), 'err');
      return;
    }
    if (next === iconing.image) {
      setIconing(null);
      return;
    }
    setBusy(true);
    try {
      await updateCategoryOffline(iconing.id, { image: next }, DEFAULT_USER_ID);
      adminToast(t('c.saved'));
      setIconing(null);
    } catch (err) {
      errToast(err);
    } finally {
      setBusy(false);
    }
  };

  const confirmDelete = async () => {
    if (!deleting || busy) return;
    setBusy(true);
    try {
      await deleteCategoryOffline(deleting.id, DEFAULT_USER_ID);
      adminToast(t('c.deleted'));
      setDeleting(null);
    } catch (err) {
      errToast(err);
    } finally {
      setBusy(false);
    }
  };

  const saveAdd = async () => {
    if (busy) return;
    const name = addName.trim();
    if (!name) {
      adminToast(t('c.required'), 'err');
      return;
    }
    setBusy(true);
    try {
      await createCategoryOffline(name, addMode === 'image' ? addIcon || '📦' : addIcon, DEFAULT_USER_ID);
      adminToast(t('c.added'));
      setAddOpen(false);
    } catch (err) {
      errToast(err);
    } finally {
      setBusy(false);
    }
  };

  /** Icon picker shared by add + re-icon modals (controlled from outside). */
  const iconPicker = (
    mode: 'image' | 'emoji',
    setMode: (m: 'image' | 'emoji') => void,
    picked: string,
    setPicked: (v: string) => void
  ) => (
    <div>
      <div className="flex gap-2 mb-3">
        <button
          type="button"
          onClick={() => setMode('image')}
          className={`flex-1 py-2 text-xs font-semibold rounded-xl transition-colors ${mode === 'image' ? 'bg-[var(--psa-soft-orange)] text-[#E8552C]' : 'text-[var(--psa-muted)] bg-[var(--psa-soft-slate)]'}`}
        >
          🖼️ {t('catmg.photoIcon')}
        </button>
        <button
          type="button"
          onClick={() => setMode('emoji')}
          className={`flex-1 py-2 text-xs font-semibold rounded-xl transition-colors ${mode === 'emoji' ? 'bg-[var(--psa-soft-orange)] text-[#E8552C]' : 'text-[var(--psa-muted)] bg-[var(--psa-soft-slate)]'}`}
        >
          😀 {t('catmg.emojiIcon')}
        </button>
      </div>
      <div className="flex items-center gap-3 mb-3">
        <CategoryIcon image={picked} name={picked || '?'} size={48} />
        <span className="text-xs text-[var(--psa-muted)]">{t('catmg.selected')}</span>
      </div>
      {mode === 'image' ? (
        <div className="grid grid-cols-5 gap-2 max-h-56 overflow-y-auto pr-1">
          {PRESET_ICONS.map((p) => (
            <button
              key={p.image}
              type="button"
              onClick={() => setPicked(p.image)}
              className={`flex flex-col items-center gap-1 p-1.5 rounded-xl transition-colors ${picked === p.image ? 'bg-[var(--psa-soft-orange)] ring-1 ring-[#E8552C]' : 'bg-[var(--psa-soft-slate)] hover:bg-[var(--psa-hover)]'}`}
              title={p.name}
            >
              <span className="w-9 h-9 rounded-lg overflow-hidden block" aria-hidden>
                <img src={p.image} alt="" className="w-full h-full object-cover" loading="lazy" />
              </span>
              <span className="text-[8px] text-[var(--psa-muted)] truncate w-full text-center leading-tight">{p.name}</span>
            </button>
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-8 gap-2 max-h-56 overflow-y-auto pr-1">
          {EMOJIS.map((em, i) => (
            <button
              key={`${em}-${i}`}
              type="button"
              onClick={() => setPicked(em)}
              className={`w-9 h-9 rounded-xl flex items-center justify-center text-lg transition-colors ${picked === em ? 'bg-[var(--psa-soft-orange)] ring-1 ring-[#E8552C]' : 'bg-[var(--psa-soft-slate)] hover:bg-[var(--psa-hover)]'}`}
            >
              {em}
            </button>
          ))}
        </div>
      )}
    </div>
  );

  return (
    <div className="space-y-4">
      <PageHeader
        title={t('nav.categories')}
        sub={t('catmg.sub')}
        action={
          <Btn onClick={openAdd}>
            <Plus size={16} /> {t('catmg.add')}
          </Btn>
        }
      />

      <AdminCard
        title={
          <span className="flex items-center gap-2">
            <Shapes size={16} className="text-[#E8552C]" />
            {t('catmg.listTitle')}
          </span>
        }
        action={
          <div className="relative w-44 sm:w-56">
            <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--psa-faint)]" />
            <TextInput
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t('c.search')}
              className="!pl-8 !py-1.5 !text-xs"
              aria-label={t('c.search')}
            />
          </div>
        }
      >
        {!loaded ? (
          <div className="space-y-2 animate-pulse">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="h-12 bg-[var(--psa-soft-slate)] rounded-xl" />
            ))}
          </div>
        ) : visible.length === 0 ? (
          <EmptyState icon={<Shapes size={22} />} title={cats.length === 0 ? t('catmg.empty') : t('c.noData')} />
        ) : (
          <div className="divide-y divide-[var(--psa-line)] max-h-[26rem] overflow-y-auto">
            {visible.map((c) => {
              const n = countMap.get(c.id) || 0;
              return (
                <div key={c.id} className="flex items-center gap-3 py-2.5">
                  <CategoryIcon image={c.image} name={c.name} />
                  <div className="min-w-0 grow">
                    <p className="text-sm font-semibold text-[var(--psa-ink)] truncate">{c.name}</p>
                    <p className="text-[11px] text-[var(--psa-faint)] flex items-center gap-1">
                      <Package size={11} />
                      {n} {t('catmg.products')}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {n === 0 ? (
                      <Badge tone="green">{t('catmg.emptyChip')}</Badge>
                    ) : (
                      <Badge tone="slate">{n}</Badge>
                    )}
                    <button
                      type="button"
                      onClick={() => openIcon(c)}
                      title={t('catmg.changeIcon')}
                      aria-label={`${t('catmg.changeIcon')} — ${c.name}`}
                      className="w-9 h-9 rounded-lg flex items-center justify-center text-[var(--psa-muted)] hover:bg-[var(--psa-hover2)] hover:text-[#E8552C] transition-colors"
                    >
                      <ImagePlus size={16} />
                    </button>
                    <button
                      type="button"
                      onClick={() => openRename(c)}
                      title={t('catmg.rename')}
                      aria-label={`${t('catmg.rename')} — ${c.name}`}
                      className="w-9 h-9 rounded-lg flex items-center justify-center text-[var(--psa-muted)] hover:bg-[var(--psa-hover2)] hover:text-[#E8552C] transition-colors"
                    >
                      <Pencil size={16} />
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeleting(c)}
                      title={t('catmg.remove')}
                      aria-label={`${t('catmg.remove')} — ${c.name}`}
                      className="w-9 h-9 rounded-lg flex items-center justify-center text-[var(--psa-muted)] hover:bg-[var(--psa-hover2)] hover:text-[#DC2626] transition-colors"
                    >
                      <Trash2 size={16} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </AdminCard>

      {/* rename */}
      <Modal
        open={!!renaming}
        onClose={() => setRenaming(null)}
        title={t('catmg.rename')}
        footer={
          <>
            <Btn variant="ghost" onClick={() => setRenaming(null)}>
              {t('c.cancel')}
            </Btn>
            <Btn onClick={saveRename} disabled={busy || !renameValue.trim()}>
              {t('c.save')}
            </Btn>
          </>
        }
      >
        {renaming && (
          <div className="space-y-3">
            <div className="flex items-center gap-3">
              <CategoryIcon image={renaming.image} name={renaming.name} size={44} />
              <span className="text-sm text-[var(--psa-muted)] truncate">{renaming.name}</span>
            </div>
            <TextInput
              value={renameValue}
              onChange={(e) => setRenameValue(e.target.value)}
              placeholder={t('catmg.name')}
              aria-label={t('catmg.name')}
              autoFocus
            />
          </div>
        )}
      </Modal>

      {/* re-icon */}
      <Modal
        open={!!iconing}
        onClose={() => setIconing(null)}
        title={t('catmg.changeIcon')}
        footer={
          <>
            <Btn variant="ghost" onClick={() => setIconing(null)}>
              {t('c.cancel')}
            </Btn>
            <Btn onClick={saveIcon} disabled={busy}>
              {t('c.save')}
            </Btn>
          </>
        }
      >
        {iconing && iconPicker(iconMode, setIconMode, iconPick, setIconPick)}
      </Modal>

      {/* remove */}
      <Modal
        open={!!deleting}
        onClose={() => setDeleting(null)}
        title={t('catmg.removeQ')}
        footer={
          <>
            <Btn variant="ghost" onClick={() => setDeleting(null)}>
              {t('c.cancel')}
            </Btn>
            <Btn
              onClick={confirmDelete}
              disabled={busy || !deleting || (countMap.get(deleting.id) || 0) > 0}
              variant={deleting && (countMap.get(deleting.id) || 0) === 0 ? 'danger' : 'primary'}
            >
              {t('catmg.remove')}
            </Btn>
          </>
        }
      >
        {deleting && (
          <div className="space-y-3">
            <div className="flex items-center gap-3">
              <CategoryIcon image={deleting.image} name={deleting.name} size={44} />
              <span className="text-sm font-semibold text-[var(--psa-ink)]">{deleting.name}</span>
            </div>
            {(countMap.get(deleting.id) || 0) > 0 ? (
              <p className="text-sm text-[#DC2626] font-medium">
                {taf('catmg.blocked', lang, { n: countMap.get(deleting.id) || 0 })}
              </p>
            ) : (
              <p className="text-sm text-[var(--psa-muted)]">{taf('catmg.removeWarn', lang, { name: deleting.name })}</p>
            )}
          </div>
        )}
      </Modal>

      {/* add */}
      <Modal
        open={addOpen}
        onClose={() => setAddOpen(false)}
        title={t('catmg.add')}
        footer={
          <>
            <Btn variant="ghost" onClick={() => setAddOpen(false)}>
              {t('c.cancel')}
            </Btn>
            <Btn onClick={saveAdd} disabled={busy || !addName.trim()}>
              {t('c.save')}
            </Btn>
          </>
        }
      >
        <div className="space-y-4">
          <TextInput
            value={addName}
            onChange={(e) => setAddName(e.target.value)}
            placeholder={t('catmg.name')}
            aria-label={t('catmg.name')}
            autoFocus
          />
          {iconPicker(addMode, setAddMode, addIcon, setAddIcon)}
        </div>
      </Modal>
    </div>
  );
}
