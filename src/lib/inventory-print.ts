/**
 * inventory-print — PRD Phase 6 (v2.59.0) printable + CSV helpers shared by
 * the History screen (stock movement report) and the Adjustments screen
 * (adjustment register).
 *
 * Print documents are ALWAYS light (paper) and carry their own inline CSS,
 * so the app's dark theme never leaks into printouts. Bangla/Hindi render
 * natively through the browser's own font stack (no jsPDF glyph problem).
 * Printed through a hidden iframe — the same proven mechanism the admin
 * console uses (src/components/admin/print.ts) but standalone here so the
 * app bundle never pulls admin code.
 *
 * CSV files carry a UTF-8 BOM (Excel/Sheets open Bangla correctly) and every
 * cell goes through csvEscape (commas/quotes/newlines + the v2.47.0
 * spreadsheet formula-injection guard).
 */

import type { Language } from './types';

// ── small local formatters (standalone — no React imports) ─────

function esc(s: unknown): string {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function money(n: number | undefined | null): string {
  const v = Number(n || 0);
  return '₹' + v.toLocaleString('en-IN', { maximumFractionDigits: 2 });
}

function nowStamp(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getDate())}-${p(d.getMonth() + 1)}-${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/**
 * Print an arbitrary light HTML document through a hidden iframe.
 * (Same mechanics as admin printHtml — kept standalone on purpose.)
 */
function printHtml(html: string): void {
  if (typeof window === 'undefined') return;
  const iframe = document.createElement('iframe');
  iframe.setAttribute('aria-hidden', 'true');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  iframe.style.visibility = 'hidden';
  document.body.appendChild(iframe);

  const win = iframe.contentWindow;
  const doc = iframe.contentDocument;
  if (!win || !doc) {
    iframe.remove();
    return;
  }
  doc.open();
  doc.write(html);
  doc.close();

  const fire = () => {
    try {
      win.focus();
      win.print();
    } catch {
      /* print dialog blocked — the iframe is still removed below */
    }
    window.setTimeout(() => iframe.remove(), 60_000);
  };
  // give the document a beat to lay out tables/fonts before the dialog opens
  window.setTimeout(fire, 300);
}

// ── shared document shell ───────────────────────────────────────

interface ShellOpts {
  shopName: string;
  title: string;
  subtitle?: string;
  footer: string;
}

function pageShell(opts: ShellOpts, bodyHtml: string): string {
  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<title>${esc(opts.title)} — ${esc(opts.shopName)}</title>
<style>
  * { margin: 0; padding: 0; box-sizing: border-box; }
  body { font-family: 'Noto Sans Bengali', 'Noto Sans Devanagari', -apple-system, 'Segoe UI', Roboto, Arial, sans-serif; color: #111827; padding: 28px 32px; }
  .head { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 3px solid #111827; padding-bottom: 14px; margin-bottom: 18px; }
  .brand { font-size: 22px; font-weight: 800; letter-spacing: 0.5px; }
  .brand-sub { font-size: 11px; color: #4b5563; margin-top: 2px; }
  .doc-title { font-size: 16px; font-weight: 700; text-align: right; }
  .doc-sub { font-size: 10px; color: #4b5563; text-align: right; margin-top: 3px; max-width: 340px; }
  table { width: 100%; border-collapse: collapse; margin-top: 8px; }
  th { background: #111827; color: #fff; font-size: 9.5px; text-transform: uppercase; letter-spacing: 0.4px; padding: 7px 8px; text-align: left; }
  td { font-size: 11px; padding: 7px 8px; border-bottom: 1px solid #e5e7eb; vertical-align: top; }
  tr:nth-child(even) td { background: #f9fafb; }
  .num { text-align: right; white-space: nowrap; }
  .tag { display: inline-block; font-size: 9px; font-weight: 700; padding: 2px 7px; border-radius: 999px; border: 1px solid; white-space: nowrap; }
  .tag-in  { color: #15803d; border-color: #86efac; background: #f0fdf4; }
  .tag-out { color: #c2410c; border-color: #fdba74; background: #fff7ed; }
  .tag-sell{ color: #047857; border-color: #6ee7b7; background: #ecfdf5; }
  .tag-pending { color: #a16207; border-color: #fde047; background: #fefce8; }
  .tag-approved{ color: #15803d; border-color: #86efac; background: #f0fdf4; }
  .tag-rejected{ color: #b91c1c; border-color: #fca5a5; background: #fef2f2; }
  .muted { color: #6b7280; font-size: 10px; }
  .totals { margin-top: 16px; display: flex; flex-wrap: wrap; gap: 10px; justify-content: flex-end; }
  .total-chip { border: 1px solid #d1d5db; border-radius: 8px; padding: 8px 14px; font-size: 11px; background: #f9fafb; }
  .total-chip b { display: block; font-size: 14px; margin-top: 2px; }
  .foot { margin-top: 26px; border-top: 1px solid #e5e7eb; padding-top: 8px; display: flex; justify-content: space-between; font-size: 9.5px; color: #6b7280; }
  @page { margin: 14mm; }
</style>
</head>
<body>
  <div class="head">
    <div>
      <div class="brand">${esc(opts.shopName)}</div>
      <div class="brand-sub">${esc(opts.footer)}</div>
    </div>
    <div>
      <div class="doc-title">${esc(opts.title)}</div>
      <div class="doc-sub">${esc(opts.subtitle || '')}<br>${esc(nowStamp())}</div>
    </div>
  </div>
  ${bodyHtml}
  <div class="foot">
    <span>${esc(opts.shopName)}</span>
    <span>${esc(opts.footer)} · ${esc(nowStamp())}</span>
  </div>
</body>
</html>`;
}

// ── stock movement report (History screen) ──────────────────────

export interface PrintTransactionRow {
  date: string;
  time?: string;
  typeLabel: string;
  typeClass: 'in' | 'out' | 'sell' | 'other';
  productName: string;
  boxNumber?: string;
  quantity: number;
  unitPrice: number;
  totalAmount: number;
  reasonLabel?: string;
  supplier?: string;
  referenceNo?: string;
  note?: string;
  staff?: string;
}

export interface TransactionPrintHeaders {
  date: string;
  type: string;
  product: string;
  box: string;
  qty: string;
  unit: string;
  total: string;
  reason: string;
  supplier: string;
  ref: string;
  note: string;
  staff: string;
}

export function printTransactionsReport(opts: {
  shopName: string;
  lang: Language;
  headers: TransactionPrintHeaders;
  rows: PrintTransactionRow[];
  /** Pre-localized chips under the title (active filters summary). */
  filterSummary?: string;
  totals?: { label: string; value: string }[];
}): void {
  const title = opts.lang === 'bn' ? 'স্টক মুভমেন্ট রিপোর্ট'
    : opts.lang === 'hi' ? 'स्टॉक मूवमेंट रिपोर्ट'
    : 'Stock Movement Report';
  const footer = opts.lang === 'bn' ? 'ইনভেন্টরি মুভমেন্ট রিপোর্ট'
    : opts.lang === 'hi' ? 'इन्वेंटरी मूवमेंट रिपोर्ट'
    : 'Inventory movement report';

  const rowsHtml = opts.rows.length === 0
    ? `<tr><td colspan="11" style="text-align:center; padding: 24px; color:#6b7280;">—</td></tr>`
    : opts.rows.map((r) => {
        const meta: string[] = [];
        if (r.supplier) meta.push(`${esc(r.supplier)}`);
        if (r.referenceNo) meta.push(`#${esc(r.referenceNo)}`);
        if (r.note) meta.push(`<span class="muted">“${esc(r.note)}”</span>`);
        return `<tr>
          <td>${esc(r.date)}${r.time ? `<br><span class="muted">${esc(r.time)}</span>` : ''}</td>
          <td><span class="tag tag-${r.typeClass}">${esc(r.typeLabel)}</span>${r.reasonLabel ? `<br><span class="muted">${esc(r.reasonLabel)}</span>` : ''}</td>
          <td>${esc(r.productName)}${r.boxNumber ? `<br><span class="muted">${esc(opts.headers.box)}: ${esc(r.boxNumber)}</span>` : ''}${r.staff ? `<br><span class="muted">${esc(opts.headers.staff)}: ${esc(r.staff)}</span>` : ''}</td>
          <td class="num">${Number(r.quantity) || 0}</td>
          <td class="num">${money(r.unitPrice)}</td>
          <td class="num"><b>${money(r.totalAmount)}</b></td>
          <td>${meta.join('<br>') || '—'}</td>
        </tr>`;
      }).join('');

  const totalsHtml = (opts.totals && opts.totals.length > 0)
    ? `<div class="totals">${opts.totals.map((t) => `<div class="total-chip">${esc(t.label)}<b>${esc(t.value)}</b></div>`).join('')}</div>`
    : '';

  const body = `
    <table>
      <thead>
        <tr>
          <th style="width:70px">${esc(opts.headers.date)}</th>
          <th style="width:80px">${esc(opts.headers.type)}</th>
          <th>${esc(opts.headers.product)}</th>
          <th class="num" style="width:44px">${esc(opts.headers.qty)}</th>
          <th class="num" style="width:70px">${esc(opts.headers.unit)}</th>
          <th class="num" style="width:86px">${esc(opts.headers.total)}</th>
          <th style="width:180px">${esc(opts.headers.reason)} / ${esc(opts.headers.ref)}</th>
        </tr>
      </thead>
      <tbody>${rowsHtml}</tbody>
    </table>
    ${totalsHtml}`;

  printHtml(pageShell({ shopName: opts.shopName, title, subtitle: opts.filterSummary, footer }, body));
}

// ── adjustment register (Adjustments screen) ────────────────────

export interface PrintAdjustmentRow {
  requestedAt: string;
  productName: string;
  boxNumber?: string;
  previousQty: number;
  adjustedQty: number;
  difference: number;
  reason: string;
  note?: string;
  statusLabel: string;
  statusClass: 'pending' | 'approved' | 'rejected';
  requestedBy?: string;
  decidedBy?: string;
}

export function printAdjustmentsRegister(opts: {
  shopName: string;
  lang: Language;
  headers: {
    date: string;
    product: string;
    box: string;
    change: string;
    diff: string;
    reason: string;
    status: string;
    requestedBy: string;
    decidedBy: string;
    note: string;
  };
  rows: PrintAdjustmentRow[];
  filterSummary?: string;
}): void {
  const title = opts.lang === 'bn' ? 'স্টক অ্যাডজাস্টমেন্ট রেজিস্টার'
    : opts.lang === 'hi' ? 'स्टॉक एडजस्टमेंट रजिस्टर'
    : 'Stock Adjustment Register';
  const footer = opts.lang === 'bn' ? 'অ্যাডজাস্টমেন্ট অনুরোধ ও অনুমোদন'
    : opts.lang === 'hi' ? 'एडजस्टमेंट अनुरोध और अनुमोदन'
    : 'Adjustment requests & approvals';

  const rowsHtml = opts.rows.length === 0
    ? `<tr><td colspan="7" style="text-align:center; padding: 24px; color:#6b7280;">—</td></tr>`
    : opts.rows.map((r) => {
        const diff = (Number(r.difference) || 0) > 0 ? `+${r.difference}` : String(r.difference || 0);
        const meta: string[] = [];
        if (r.requestedBy) meta.push(`${esc(opts.headers.requestedBy)}: ${esc(r.requestedBy)}`);
        if (r.decidedBy) meta.push(`${esc(opts.headers.decidedBy)}: ${esc(r.decidedBy)}`);
        if (r.note) meta.push(`<span class="muted">“${esc(r.note)}”</span>`);
        return `<tr>
          <td>${esc(r.requestedAt)}</td>
          <td>${esc(r.productName)}${r.boxNumber ? `<br><span class="muted">${esc(opts.headers.box)}: ${esc(r.boxNumber)}</span>` : ''}</td>
          <td class="num"><b>${Number(r.previousQty) || 0} → ${Number(r.adjustedQty) || 0}</b></td>
          <td class="num">${esc(diff)}</td>
          <td>${esc(r.reason)}${meta.length ? `<br>${meta.join('<br>')}` : ''}</td>
          <td><span class="tag tag-${r.statusClass}">${esc(r.statusLabel)}</span></td>
        </tr>`;
      }).join('');

  const body = `
    <table>
      <thead>
        <tr>
          <th style="width:86px">${esc(opts.headers.date)}</th>
          <th>${esc(opts.headers.product)}</th>
          <th class="num" style="width:74px">${esc(opts.headers.change)}</th>
          <th class="num" style="width:44px">${esc(opts.headers.diff)}</th>
          <th>${esc(opts.headers.reason)} / ${esc(opts.headers.note)}</th>
          <th style="width:86px">${esc(opts.headers.status)}</th>
        </tr>
      </thead>
      <tbody>${rowsHtml}</tbody>
    </table>`;

  printHtml(pageShell({ shopName: opts.shopName, title, subtitle: opts.filterSummary, footer }, body));
}

// ── CSV (shared by both screens) ────────────────────────────────

/** Formula-injection guard (admin csv.ts pattern) + quoting. */
export function csvEscapeCell(v: unknown): string {
  let s = String(v ?? '');
  // v2.80.0 hardening — also catch leading whitespace and the '|' bar char
  // (extended from the v2.47.0 first-char-only guard).
  if (/^\s*[=+@\t\r|/-]/.test(s)) s = `'${s}`;
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function downloadInventoryCsv(filename: string, rows: (string | number)[][]): void {
  const csv = '\uFEFF' + rows.map((r) => r.map(csvEscapeCell).join(',')).join('\r\n') + '\r\n';
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 500);
}
