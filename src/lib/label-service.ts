/**
 * Label Service (v2.60.0 — PRD Phase 7: Generators)
 *
 * Code128 barcode labels + QR labels + printable A4 sheets + bulk PDF:
 *  - BARCODE: JsBarcode renders the product's primary code (Product.barcode /
 *    first 'barcode' productCodes row / sku) as a CODE128 PNG data URL.
 *    CODE128 is chosen deliberately: it accepts ANY charset (manufacturer
 *    EANs, internal codes, mixed alphanumerics) with no checksum rules —
 *    PRD §8 "generate Code128 label".
 *  - QR: the `qrcode` package renders the internal QR (Product.internalCode /
 *    first 'qr' productCodes row) — PRD §8 "generate QR label".
 *  - PRINT: a light, paper-safe A4 sheet of label cards through the proven
 *    hidden-iframe printer (same mechanics as inventory-print.ts) — Bangla/
 *    Hindi product names render natively in the print dialog.
 *  - PDF: each label card is rendered on an off-screen stage and rasterized
 *    with html2canvas (Bangla-safe, same technique as admin/print.ts), then
 *    placed on real jsPDF A4 pages at exact millimetre grid positions — a
 *    downloadable sticker sheet, no print dialog needed (Android WebView).
 *
 * ZERO data/schema change — this module only READS products/codes handed to
 * it and produces images. It never mutates stores (the QR-generation flow
 * lives in the screen via the existing addProductCodeOffline service).
 */

import JsBarcode from 'jsbarcode';
import type { Language, Product, ProductCode } from './types';

// ── label size presets (millimetres) ────────────────────────────

export type LabelSize = 'small' | 'medium' | 'large';

export const LABEL_SIZES: Record<LabelSize, { wMm: number; hMm: number }> = {
  small: { wMm: 38, hMm: 19 },
  medium: { wMm: 50, hMm: 30 },
  large: { wMm: 60, hMm: 40 },
};

/** A4 portrait + margins + gaps → how many cards fit per page (per size). */
export function labelGrid(size: LabelSize): { cols: number; rows: number; perPage: number } {
  const { wMm, hMm } = LABEL_SIZES[size];
  const pageW = 210, pageH = 297, margin = 10, gap = 2;
  const cols = Math.max(1, Math.floor((pageW - 2 * margin + gap) / (wMm + gap)));
  const rows = Math.max(1, Math.floor((pageH - 2 * margin + gap) / (hMm + gap)));
  return { cols, rows, perPage: cols * rows };
}

/** Hard safety cap — a runaway batch must never freeze the WebView. */
export const MAX_LABELS_PER_JOB = 200;

// ── code resolution (what goes ON the label) ────────────────────

export interface ResolvedLabelCodes {
  /** Primary scannable barcode string (CODE128 will encode this). */
  barcode?: string;
  /** Internal QR payload string. */
  qr?: string;
}

/**
 * What the label generator can use for a product, in PRD §8 priority:
 * barcode = Product.barcode → this product's first 'barcode'-kind code row → sku;
 * qr = Product.internalCode → this product's first 'qr'-kind code row.
 * `codes` may be the WHOLE account's code list — rows are scoped to
 * `product.id` here so a product can never print another product's code.
 */
export function resolveLabelCodes(product: Product, codes?: ProductCode[]): ResolvedLabelCodes {
  const own = (codes || []).filter((c) => c.productId === product.id);
  const barcodeRows = own.filter((c) => c.kind === 'barcode' && c.code);
  const qrRows = own.filter((c) => c.kind === 'qr' && c.code);
  const barcode =
    (typeof product.barcode === 'string' && product.barcode.trim()) ||
    (barcodeRows[0]?.code ?? '') ||
    (typeof product.sku === 'string' && product.sku.trim()) ||
    '';
  const qr =
    (typeof product.internalCode === 'string' && product.internalCode.trim()) ||
    (qrRows[0]?.code ?? '');
  return {
    ...(barcode ? { barcode } : {}),
    ...(qr ? { qr } : {}),
  };
}

/** True when the product carries at least one printable code. */
export function hasAnyLabelCode(r: ResolvedLabelCodes): boolean {
  return Boolean(r.barcode || r.qr);
}

/** Fresh internal QR payload — `PST-<base36 time>-<rand>`, short + unique-ish. */
export function newInternalCode(): string {
  const t = Date.now().toString(36).toUpperCase();
  const r = Math.floor(Math.random() * 1296).toString(36).toUpperCase().padStart(2, '0');
  return `PST-${t}-${r}`;
}

// ── code image generation ───────────────────────────────────────

/**
 * CODE128 barcode as a white-background PNG data URL. Encodes ANY string
 * JsBarcode accepts; throws on empty input so the caller can fall back.
 */
export function barcodeDataUrl(code: string, opts?: { width?: number; height?: number }): string {
  const canvas = document.createElement('canvas');
  JsBarcode(canvas, code, {
    format: 'CODE128',
    width: opts?.width ?? 2,
    height: opts?.height ?? 60,
    displayValue: true,
    fontSize: 14,
    fontOptions: 'bold',
    textMargin: 2,
    margin: 6,
    background: '#ffffff',
    lineColor: '#111111',
  });
  return canvas.toDataURL('image/png');
}

/** QR code PNG data URL (quiet zone included). */
export async function qrDataUrl(text: string): Promise<string> {
  const QR = await import('qrcode');
  return QR.toDataURL(text, {
    errorCorrectionLevel: 'M',
    margin: 1,
    width: 256,
    color: { dark: '#111111', light: '#ffffff' },
  });
}

/**
 * Generate the image for one label code. Picks barcode first (manufacturer
 * code preferred on stickers), QR as the fallback — exactly the inverse of
 * what `resolveLabelCodes` preserves.
 */
export async function labelImageDataUrl(code: string, kind: 'barcode' | 'qr'): Promise<string> {
  return kind === 'qr' ? qrDataUrl(code) : barcodeDataUrl(code);
}

// ── shared card markup (one source of truth for print + PDF) ────

export interface LabelCardSpec {
  productName: string;
  /** Amount printed when showPrice (₹). */
  price?: number;
  code: string;
  kind: 'barcode' | 'qr';
  /** Pre-rendered PNG data URL of the code image. */
  imageDataUrl: string;
  copies: number;
}

function escHtml(s: unknown): string {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function moneyStr(n: number | undefined): string {
  const v = Number(n || 0);
  return '₹' + v.toLocaleString('en-IN', { maximumFractionDigits: 2 });
}

/** The inner HTML of ONE label card (no outer sizing — wrapper decides). */
function cardInnerHtml(card: LabelCardSpec, opts: { showPrice: boolean; showShop: boolean; shopName?: string }): string {
  const shop = opts.showShop && opts.shopName
    ? `<div class="lc-shop">${escHtml(opts.shopName)}</div>`
    : '';
  const price = opts.showPrice && card.price !== undefined
    ? `<div class="lc-price">${escHtml(moneyStr(card.price))}</div>`
    : '';
  // Long CODE128 values shrink the bars — cap the code text so cards stay clean.
  const codeText = card.code.length > 28 ? `${card.code.slice(0, 27)}…` : card.code;
  return `
    ${shop}
    <div class="lc-name" title="${escHtml(card.productName)}">${escHtml(card.productName)}</div>
    <div class="lc-body">
      <img class="lc-img ${card.kind === 'qr' ? 'lc-qr' : 'lc-bar'}" src="${escHtml(card.imageDataUrl)}" alt="code" />
      <div class="lc-side">${price}<div class="lc-code">${escHtml(codeText)}</div></div>
    </div>`;
}

/** Card CSS, parameterised by the px scale used for the html2canvas stage. */
function cardCss(pxPerMm: number): string {
  return `
    .ps-label-card { box-sizing: border-box; background: #ffffff; color: #111111;
      border: 1px dotted #b9b9b9; overflow: hidden; display: flex; flex-direction: column;
      font-family: 'Noto Sans Bengali', 'Hind Siliguri', -apple-system, 'Segoe UI', Roboto, Arial, sans-serif; }
    .ps-label-card .lc-shop { font-size: ${Math.max(7, 2.4 * pxPerMm)}px; font-weight: 700; letter-spacing: .2px;
      color: #374151; padding: ${0.8 * pxPerMm}px ${1.5 * pxPerMm}px 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .ps-label-card .lc-name { font-size: ${Math.max(8, 2.8 * pxPerMm)}px; font-weight: 800; line-height: 1.15;
      padding: ${0.8 * pxPerMm}px ${1.5 * pxPerMm}px 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; flex: 0 0 auto; }
    .ps-label-card .lc-body { flex: 1 1 auto; display: flex; align-items: center; gap: ${1 * pxPerMm}px;
      padding: ${0.6 * pxPerMm}px ${1.5 * pxPerMm}px ${0.8 * pxPerMm}px; min-height: 0; }
    .ps-label-card .lc-img { display: block; max-width: 100%; object-fit: contain; }
    .ps-label-card .lc-bar { height: 100%; width: 72%; }
    .ps-label-card .lc-qr { height: 100%; width: auto; }
    .ps-label-card .lc-side { flex: 1 1 auto; min-width: 0; text-align: right; display: flex; flex-direction: column;
      justify-content: center; gap: ${0.6 * pxPerMm}px; }
    .ps-label-card .lc-price { font-size: ${Math.max(9, 3.2 * pxPerMm)}px; font-weight: 800; color: #111111; white-space: nowrap; }
    .ps-label-card .lc-code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: ${Math.max(7, 2.2 * pxPerMm)}px; color: #4b5563; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 100%; }
  `;
}

// ── print sheet (hidden iframe — native Bangla text) ────────────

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
      /* print dialog blocked — iframe still removed below */
    }
    window.setTimeout(() => iframe.remove(), 60_000);
  };
  window.setTimeout(fire, 350);
}

/** Expand card specs by their `copies` (UNCAPPED — callers apply the cap). */
function expandCards(cards: LabelCardSpec[]): LabelCardSpec[] {
  const out: LabelCardSpec[] = [];
  for (const c of cards) {
    const n = Math.max(1, Math.min(99, Math.floor(Number(c.copies) || 1)));
    for (let i = 0; i < n; i++) out.push(c);
  }
  return out;
}

/** Expand + apply the hard safety cap. */
function expandCapped(cards: LabelCardSpec[]): { expanded: LabelCardSpec[]; skipped: number } {
  const all = expandCards(cards);
  const expanded = all.slice(0, MAX_LABELS_PER_JOB);
  return { expanded, skipped: all.length - expanded.length };
}

export interface LabelSheetOpts {
  shopName: string;
  lang: Language;
  cards: LabelCardSpec[];
  size: LabelSize;
  showPrice: boolean;
  showShop: boolean;
}

/** Build the full A4 sheet document (used by the print path). */
function buildSheetHtml(opts: LabelSheetOpts): { html: string; expanded: LabelCardSpec[]; skipped: number } {
  const { wMm, hMm } = LABEL_SIZES[opts.size];
  const { expanded, skipped } = expandCapped(opts.cards);

  const cardsHtml = expanded
    .map((c) => `<div class="ps-label-card" style="width:${wMm}mm;height:${hMm}mm">${cardInnerHtml(c, opts)}</div>`)
    .join('');

  const title = opts.lang === 'bn' ? 'লেবেল শিট' : opts.lang === 'hi' ? 'लेबल शीट' : 'Label Sheet';

  const html = `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<title>${escHtml(title)} — ${escHtml(opts.shopName)}</title>
<style>
  @page { size: A4; margin: 10mm; }
  * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  body { margin: 0; background: #fff; }
  .sheet { display: flex; flex-wrap: wrap; gap: 2mm; align-content: flex-start; }
  ${cardCss(3.7795)}
</style>
</head>
<body>
  <div class="sheet">${cardsHtml}</div>
</body>
</html>`;
  return { html, expanded, skipped };
}

/** Print the label sheet through the hidden iframe (browser print dialog). */
export function printLabelSheet(opts: LabelSheetOpts): { printed: number; skipped: number } {
  const { html, expanded, skipped } = buildSheetHtml(opts);
  printHtml(html);
  return { printed: expanded.length, skipped };
}

// ── PDF download (jsPDF — real .pdf, Android WebView friendly) ──

/**
 * Download the label sheet as a REAL A4 PDF: every card is rasterized
 * individually (Bangla-safe via html2canvas) and placed at exact millimetre
 * grid coordinates — a ready-to-print sticker sheet.
 */
export async function downloadLabelPdf(opts: LabelSheetOpts & { filename: string }): Promise<{ pages: number; labels: number; skipped: number }> {
  if (typeof window === 'undefined') throw new Error('PDF only works in the app');
  const [{ default: html2canvas }, { jsPDF }] = await Promise.all([
    import('html2canvas'),
    import('jspdf'),
  ]);

  const { wMm, hMm } = LABEL_SIZES[opts.size];
  const { expanded, skipped } = expandCapped(opts.cards);
  if (expanded.length === 0) throw new Error('No labels to print');

  const PX = 3.7795; // 96dpi mm→px
  const stage = document.createElement('div');
  stage.setAttribute('aria-hidden', 'true');
  stage.style.cssText = 'position:fixed;left:-10000px;top:0;z-index:-1;background:#ffffff;';
  const style = document.createElement('style');
  style.textContent = cardCss(PX);
  stage.appendChild(style);
  document.body.appendChild(stage);

  try {
    try { await document.fonts.ready; } catch { /* font API unavailable */ }
    await new Promise((r) => setTimeout(r, 120)); // images/layout settle

    const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4', compress: true });
    const grid = labelGrid(opts.size);
    const margin = 10, gap = 2;
    const pageW = pdf.internal.pageSize.getWidth();
    const pageH = pdf.internal.pageSize.getHeight();
    const usableW = Math.min(pageW, 210) - 2 * margin;
    const effectiveGap = usableW - grid.cols * wMm > 0 ? gap : 0;

    let pages = 0;
    for (let i = 0; i < expanded.length; i++) {
      const idxInPage = i % grid.perPage;
      if (idxInPage === 0) {
        if (pages > 0) pdf.addPage();
        pages += 1;
      }
      const col = idxInPage % grid.cols;
      const row = Math.floor(idxInPage / grid.cols);
      const x = margin + col * (wMm + effectiveGap);
      const y = margin + row * (hMm + gap);

      const card = expanded[i];
      const el = document.createElement('div');
      el.className = 'ps-label-card';
      el.style.width = `${Math.round(wMm * PX)}px`;
      el.style.height = `${Math.round(hMm * PX)}px`;
      el.innerHTML = cardInnerHtml(card, opts);
      stage.appendChild(el);

      const canvas = await html2canvas(el, { scale: 3, backgroundColor: '#ffffff', logging: false });
      const data = canvas.toDataURL('image/jpeg', 0.95);
      pdf.addImage(data, 'JPEG', x, y, wMm, hMm, undefined, 'FAST');
      el.remove();
    }

    pdf.save(opts.filename);
    return { pages, labels: expanded.length, skipped };
  } finally {
    stage.remove();
  }
}

// ── screen helpers ──────────────────────────────────────────────

const LS_SIZE = 'ps-label-size';
const LS_PRICE = 'ps-label-price';
const LS_SHOP = 'ps-label-shop';

export function getLabelSizePref(): LabelSize {
  try {
    const v = localStorage.getItem(LS_SIZE);
    return v === 'small' || v === 'large' ? v : 'medium';
  } catch { return 'medium'; }
}
export function setLabelSizePref(s: LabelSize): void {
  try { localStorage.setItem(LS_SIZE, s); } catch { /* private mode */ }
}
export function getLabelShowPrice(): boolean {
  try { return localStorage.getItem(LS_PRICE) !== '0'; } catch { return true; }
}
export function setLabelShowPrice(on: boolean): void {
  try { localStorage.setItem(LS_PRICE, on ? '1' : '0'); } catch { /* private mode */ }
}
export function getLabelShowShop(): boolean {
  try { return localStorage.getItem(LS_SHOP) !== '0'; } catch { return true; }
}
export function setLabelShowShop(on: boolean): void {
  try { localStorage.setItem(LS_SHOP, on ? '1' : '0'); } catch { /* private mode */ }
}
