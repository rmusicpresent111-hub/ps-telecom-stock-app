'use client';

/**
 * Admin UI kit — PS TELECOM Web Admin (Midnight Navy design system, v2.51.0).
 *
 * A deliberately SEPARATE design system from the mobile app:
 *  - light #F4F6FF canvas + floating white cards (dark mode = Midnight Navy)
 *  - Electric/Primary Blue primary with Purple→Blue gradient actions,
 *    Cyan/Orange/Purple chart accents, green = money-in, red = money-out
 *  - business tables, dialogs and toasts (no shadcn theme coupling —
 *    the app's dark/gold theme variables must never leak into the admin)
 */

import { useEffect, useRef, useState, type ReactNode } from 'react';

// ── design tokens ─────────────────────────────────────
export const ADMIN_COLORS = {
  primary: '#1769FF',
  electric: '#258BFF',
  purple: '#813CFF',
  cyan: '#12C8D8',
  orange: '#FF9B35',
  green: '#10B981',
  red: '#F04458',
  navy: '#061638',
  navy2: '#0B1F45',
  ink: '#101D3A',
  muted: '#71809B',
  border: '#E6EBF5',
  canvas: '#F4F6FF',
} as const;

export function fmtMoney(n: number | undefined | null): string {
  const v = Number(n || 0);
  // v2.55.0 audit — negative amounts (loss rows) used to render "₹-5,000";
  // the sign now sits before the symbol ("-₹5,000"). Positive output identical.
  const s = Math.abs(v).toLocaleString('en-IN', { maximumFractionDigits: 2 });
  return v < 0 ? '-₹' + s : '₹' + s;
}

const MONTHS_EN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function fmtDate(dateStr: string | undefined): string {
  if (!dateStr) return '—';
  const d = dateStr.length > 10 ? new Date(dateStr) : new Date(dateStr + 'T00:00:00');
  if (Number.isNaN(d.getTime())) return dateStr;
  return `${String(d.getDate()).padStart(2, '0')} ${MONTHS_EN[d.getMonth()]} ${d.getFullYear()}`;
}

export function fmtDateTime(iso: string | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return `${fmtDate(iso)} · ${d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}`;
}


// ── cards ───────────────────────────────────────────────────────

export function AdminCard({
  title,
  action,
  children,
  className = '',
  bodyClass = '',
}: {
  title?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClass?: string;
}) {
  return (
    <div
      className={`bg-[var(--psa-card)] border border-[var(--psa-border)] rounded-2xl psa-neu ${className}`}
    >
      {(title || action) && (
        <div className="flex items-center justify-between gap-3 px-4 sm:px-5 pt-4 pb-1">
          {title && <h3 className="text-[15px] font-semibold text-[var(--psa-ink)]">{title}</h3>}
          {action}
        </div>
      )}
      <div className={`p-4 sm:p-5 ${bodyClass}`}>{children}</div>
    </div>
  );
}

const STAT_TONES = {
  orange: { bg: 'var(--psa-soft-amber)', fg: '#FF9B35' },
  green: { bg: 'var(--psa-soft-green)', fg: '#10B981' },
  red: { bg: 'var(--psa-soft-red)', fg: '#F04458' },
  amber: { bg: '#F0E9FF', fg: '#813CFF' },
  slate: { bg: 'var(--psa-soft-slate)', fg: 'var(--psa-sub)' },
  blue: { bg: 'var(--psa-soft-orange)', fg: '#1769FF' },
} as const;

export type StatTone = keyof typeof STAT_TONES;

export function StatCard({
  icon,
  label,
  value,
  tone = 'blue',
  sub,
  onClick,
}: {
  icon: ReactNode;
  label: string;
  value: ReactNode;
  tone?: StatTone;
  sub?: ReactNode;
  onClick?: () => void;
}) {
  const t = STAT_TONES[tone];
  return (
    <button
      type="button"
      onClick={onClick}
      className={`text-left bg-[var(--psa-card)] border border-[var(--psa-border)] rounded-2xl psa-neu p-4 flex items-start gap-3 transition-all psa-lift ${onClick ? 'cursor-pointer active:scale-[0.98]' : 'cursor-default'}`}
    >
      <span
        aria-hidden
        className="shrink-0 w-10 h-10 rounded-xl flex items-center justify-center"
        style={{ background: t.bg, color: t.fg }}
      >
        {icon}
      </span>
      <span className="min-w-0">
        <span className="block text-xs font-medium text-[var(--psa-muted)] truncate">{label}</span>
        <span className="block text-lg sm:text-xl font-bold text-[var(--psa-ink)] tabular-nums leading-tight mt-0.5">
          {value}
        </span>
        {sub && <span className="block text-[11px] text-[var(--psa-muted)] mt-0.5 truncate">{sub}</span>}
      </span>
    </button>
  );
}

export function PageHeader({ title, sub, action }: { title: string; sub?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
      <div>
        <h2 className="text-xl font-bold text-[var(--psa-ink)]">{title}</h2>
        {sub && <p className="text-sm text-[var(--psa-muted)] mt-0.5">{sub}</p>}
      </div>
      {action && <div className="flex items-center gap-2">{action}</div>}
    </div>
  );
}

// ── buttons ─────────────────────────────────────────────────────

type BtnVariant = 'primary' | 'soft' | 'outline' | 'danger' | 'ghost' | 'green';

const BTN_STYLES: Record<BtnVariant, string> = {
  primary: 'psa-grad-primary text-white psa-glow-blue hover:brightness-110 disabled:opacity-50',
  soft: 'bg-[var(--psa-soft-orange)] hover:bg-[var(--psa-soft-orange-h)] text-[#1769FF] psa-btn-neu',
  outline: 'border border-[var(--psa-field-border)] bg-[var(--psa-card)] psa-btn-neu text-[var(--psa-sub)] hover:text-[#1769FF] hover:border-[#258BFF]/40',
  danger: 'bg-[#F04458] hover:bg-[#D63850] text-white shadow-[0_6px_16px_-6px_rgba(240,68,88,0.55)]',
  ghost: 'text-[var(--psa-muted)] hover:bg-[var(--psa-hover2)] hover:text-[var(--psa-ink)]',
  green: 'bg-[#10B981] hover:bg-[#0B8F6E] text-white shadow-[0_6px_16px_-6px_rgba(16,185,129,0.55)]',
};

export function Btn({
  children,
  variant = 'primary',
  size = 'md',
  className = '',
  ...rest
}: {
  variant?: BtnVariant;
  size?: 'sm' | 'md';
} & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  const sz =
    size === 'sm'
      ? 'h-8 px-3 text-xs rounded-lg gap-1.5'
      : 'h-10 px-4 text-sm rounded-lg gap-2';
  return (
    <button
      {...rest}
      className={`inline-flex items-center justify-center font-semibold transition-colors disabled:opacity-50 disabled:pointer-events-none ${sz} ${BTN_STYLES[variant]} ${className}`}
    >
      {children}
    </button>
  );
}

// ── form controls ───────────────────────────────────────────────

const FIELD_BASE =
  'w-full h-10 rounded-lg border border-[var(--psa-field-border)] bg-[var(--psa-card)] px-3 text-sm text-[var(--psa-ink)] placeholder:text-[var(--psa-faint)] outline-none focus:border-[#258BFF] focus:shadow-[0_0_0_3px_rgba(37,139,255,0.16)] transition-shadow';

export function TextInput(props: React.InputHTMLAttributes<HTMLInputElement>) {
  const { className = '', ...rest } = props;
  return <input {...rest} className={`${FIELD_BASE} ${className}`} />;
}

export function SelectInput(props: React.SelectHTMLAttributes<HTMLSelectElement>) {
  const { className = '', children, ...rest } = props;
  return (
    <select
      {...rest}
      className={`${FIELD_BASE} pr-8 appearance-none bg-[url("data:image/svg+xml;charset=utf-8,%3Csvg xmlns='http://www.w3.org/2000/svg' width='16' height='16' viewBox='0 0 24 24' fill='none' stroke='%236B7280' stroke-width='2'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E")] bg-[right_0.6rem_center] bg-no-repeat ${className}`}
    >
      {children}
    </select>
  );
}

export function TextArea(props: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  const { className = '', ...rest } = props;
  return (
    <textarea
      {...rest}
      className={`${FIELD_BASE} h-auto min-h-20 py-2 leading-relaxed resize-y ${className}`}
    />
  );
}

export function Toggle({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label?: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className="inline-flex items-center gap-2.5 select-none"
    >
      <span
        className={`w-10 h-[22px] rounded-full p-0.5 transition-colors shrink-0 psa-neu-in-sm ${
          checked ? 'bg-[#10B981]' : 'bg-[var(--psa-soft-slate)]'
        }`}
      >
        <span
          className={`block w-[18px] h-[18px] rounded-full bg-white shadow transition-transform ${
            checked ? 'translate-x-[18px]' : ''
          }`}
        />
      </span>
      {label && <span className="text-sm font-semibold text-[var(--psa-ink)]">{label}</span>}
    </button>
  );
}

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <label className="block">
      <span className="block text-xs font-semibold text-[var(--psa-sub)] mb-1.5">{label}</span>
      {children}
      {hint && <span className="block text-[11px] text-[var(--psa-faint)] mt-1">{hint}</span>}
    </label>
  );
}

// ── badges ──────────────────────────────────────────────────────

type BadgeTone = 'green' | 'red' | 'amber' | 'slate' | 'orange';

const BADGE_STYLES: Record<BadgeTone, string> = {
  green: 'bg-[var(--psa-soft-green)] text-[#10B981]',
  red: 'bg-[var(--psa-soft-red)] text-[#F04458]',
  amber: 'bg-[var(--psa-soft-amber)] text-[#FF9B35]',
  slate: 'bg-[var(--psa-soft-slate)] text-[var(--psa-sub)]',
  orange: 'bg-[var(--psa-soft-orange)] text-[#1769FF]',
};

export function Badge({ tone = 'slate', children }: { tone?: BadgeTone; children: ReactNode }) {
  return (
    <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold ${BADGE_STYLES[tone]}`}>
      {children}
    </span>
  );
}

// ── modal ───────────────────────────────────────────────────────

// v2.52.0 audit — TOPMOST-MODAL STACK. Every Modal used to register its own
// window keydown listener, so with stacked dialogs (bill detail → record
// payment / thermal print, due entry details → payment/delete confirm) ONE
// Escape press closed BOTH the top dialog and the parent detail view. Only
// the last-mounted (topmost) instance may react to Escape — the same
// contract the app side enforces via src/lib/modal-back.ts.
const adminModalStack: symbol[] = [];

export function Modal({
  open,
  onClose,
  title,
  children,
  footer,
  wide = false,
}: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
}) {
  // v2.55.0 audit — the effect re-ran on EVERY owner re-render because the
  // inline onClose arrow changed identity each time, popping and re-pushing
  // every mounted modal in JSX tree order: stacked dialogs (payment opened
  // on top of details) had their Escape-stack order scrambled relative to
  // what was visually on top. Hold onClose in a ref — push/pop now happens
  // strictly on open/close transitions and the stack can never scramble.
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    // keep the latest onClose without re-registering the key listener
    onCloseRef.current = onClose;
  });
  useEffect(() => {
    if (!open) return;
    const key = Symbol('admin-modal');
    adminModalStack.push(key);
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (adminModalStack[adminModalStack.length - 1] !== key) return; // a dialog sits above us — it closes first
      onCloseRef.current();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      const i = adminModalStack.indexOf(key);
      if (i >= 0) adminModalStack.splice(i, 1);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  if (!open) return null;
  return (
    <div className="fixed inset-0 z-[80] flex items-end sm:items-center justify-center p-0 sm:p-4" role="dialog" aria-modal="true">
      <div className="absolute inset-0 bg-[#0F172A]/45 backdrop-blur-[2px]" onClick={onClose} />
      <div
        className={`relative bg-[var(--psa-card)] w-full ${wide ? 'sm:max-w-2xl' : 'sm:max-w-md'} rounded-t-2xl sm:rounded-2xl psa-shadow-pop max-h-[92vh] flex flex-col border border-[var(--psa-border)]`}
      >
        <div className="flex items-center justify-between px-5 py-4 border-b border-[var(--psa-border)] shrink-0">
          <h3 className="text-base font-bold text-[var(--psa-ink)]">{title}</h3>
          <button
            onClick={onClose}
            aria-label="Close"
            className="w-8 h-8 rounded-lg flex items-center justify-center text-[var(--psa-muted)] hover:bg-[var(--psa-hover2)]"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
              <path d="M18 6 6 18M6 6l12 12" />
            </svg>
          </button>
        </div>
        <div className="overflow-y-auto px-5 py-4 grow">{children}</div>
        {footer && <div className="flex justify-end gap-2 px-5 py-3.5 border-t border-[var(--psa-border)] shrink-0">{footer}</div>}
      </div>
    </div>
  );
}

// ── misc ────────────────────────────────────────────────────────

export function Spinner({ className = '' }: { className?: string }) {
  return (
    <span
      className={`inline-block w-5 h-5 rounded-full border-2 border-[#258BFF]/25 border-t-[#258BFF] animate-spin ${className}`}
      role="status"
      aria-label="loading"
    />
  );
}

export function EmptyState({ icon, title, body }: { icon: ReactNode; title: string; body?: string }) {
  return (
    <div className="py-10 text-center">
      <div className="mx-auto w-12 h-12 rounded-2xl bg-[var(--psa-soft-orange)] text-[#1769FF] flex items-center justify-center mb-3">
        {icon}
      </div>
      <p className="text-sm font-semibold text-[var(--psa-sub)]">{title}</p>
      {body && <p className="text-xs text-[var(--psa-faint)] mt-1">{body}</p>}
    </div>
  );
}

// ── toast (admin-private, light Vyapar styling) ─────────────────

type AdminToast = { id: number; msg: string; tone: 'ok' | 'err' | 'info' };
type ToastListener = (t: AdminToast) => void;

const toastListeners = new Set<ToastListener>();
let toastSeq = 0;

export function adminToast(msg: string, tone: AdminToast['tone'] = 'ok'): void {
  const t: AdminToast = { id: ++toastSeq, msg, tone };
  toastListeners.forEach((fn) => fn(t));
}

export function AdminToaster() {
  const [items, setItems] = useState<AdminToast[]>([]);

  useEffect(() => {
    const fn: ToastListener = (t) => {
      setItems((prev) => [...prev.slice(-2), t]);
      setTimeout(() => setItems((prev) => prev.filter((x) => x.id !== t.id)), 3200);
    };
    toastListeners.add(fn);
    return () => {
      toastListeners.delete(fn);
    };
  }, []);

  return (
    <div className="fixed z-[90] bottom-20 sm:bottom-6 left-1/2 -translate-x-1/2 sm:left-auto sm:right-6 sm:translate-x-0 flex flex-col gap-2 pointer-events-none">
      {items.map((t) => (
        <div
          key={t.id}
          role="status"
          className="flex items-center gap-2.5 bg-[var(--psa-card)] border border-[var(--psa-border)] psa-neu rounded-xl px-4 py-2.5 text-sm font-medium text-[var(--psa-ink)] psa-fade-up"
        >
          <span
            aria-hidden
            className="w-2 h-2 rounded-full shrink-0"
            style={{
              background:
                t.tone === 'ok' ? ADMIN_COLORS.green : t.tone === 'err' ? ADMIN_COLORS.red : ADMIN_COLORS.electric,
            }}
          />
          {t.msg}
        </div>
      ))}
    </div>
  );
}

// ── table helpers ───────────────────────────────────────────────

export function Th({ children, className = '' }: { children?: ReactNode; className?: string }) {
  return (
    <th
      className={`text-left text-[11px] font-bold uppercase tracking-wide text-[var(--psa-muted)] px-4 py-2.5 border-b border-[var(--psa-border)] whitespace-nowrap ${className}`}
    >
      {children}
    </th>
  );
}

export function Td({ children, className = '' }: { children?: ReactNode; className?: string }) {
  return (
    <td className={`px-4 py-3 text-sm text-[var(--psa-ink)] border-b border-[var(--psa-line)] align-middle ${className}`}>{children}</td>
  );
}
