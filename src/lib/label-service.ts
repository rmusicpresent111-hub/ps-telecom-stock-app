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
import type { LabelCustomSize, LabelSizeKey } from './types';

// ── label size presets (millimetres) ────────────────────────────

// v2.60 legacy keys preserved (small/medium/large); v2.65 adds the Master
// PRD Phase-3 presets (narrow 50×25, square 40×30) + full custom geometry.
// v2.76.0 OWNER SPEC: medium is now 52.5×25mm and maps to the standard 48-up
// A4 sticker sheet (see labelGrid) — old saved 'medium' jobs re-render at the
// new size, which is exactly what the owner asked for.
export type LabelSize = 'small' | 'medium' | 'large' | 'narrow5025' | 'square4030' | 'custom';
export type { LabelSizeKey, LabelCustomSize } from './types';

export const LABEL_SIZES: Record<LabelSize, { wMm: number; hMm: number }> = {
  small: { wMm: 38, hMm: 19 },
  medium: { wMm: 52.5, hMm: 25 },   // v2.76.0 owner spec — 48-up A4 sheet
  large: { wMm: 60, hMm: 40 },
  narrow5025: { wMm: 50, hMm: 25 }, // Master PRD Phase 3
  square4030: { wMm: 40, hMm: 30 }, // Master PRD Phase 3
  custom: { wMm: 50, hMm: 25 },     // overridden by a CustomSize config
};

/**
 * The A4 sheet map of the MEDIUM size (v2.76.0 owner spec): "medium size e dao
 * 52.5×25mm, print korar somoy ei map diye page e barcode sajabe, ekta A4 size
 * page e ek line e 4ta, total 48 ta barcode". 4 columns × 12 rows = 48 per A4
 * page, laid EDGE-TO-EDGE like a real pre-cut sticker sheet:
 *  - width divides exactly: 4 × 52.5mm = 210mm (A4 width, zero side margin);
 *  - 12 raw 25mm rows would need 300mm on a 297mm page, so the row pitch is
 *    297/12 = 24.75mm — the standard 48-up geometry — while every sticker's
 *    CONTENT is designed for 52.5×25mm and inset ~1.5mm, so nothing clips.
 */
export const MEDIUM_A4_SHEET = { cols: 4, rows: 12, perPage: 48, cellW: 210 / 4, cellH: 297 / 12 } as const;

/** Sanity clamps for custom geometry — a typo must never explode the sheet. */
export const CUSTOM_SIZE_LIMITS = { w: [15, 210] as const, h: [12, 150] as const, margin: [0, 20] as const, gap: [0, 10] as const };

export function clampCustomSize(c: Partial<LabelCustomSize> | undefined): LabelCustomSize {
  const num = (v: unknown, lo: number, hi: number, dflt: number) => {
    const n = Number(v);
    if (!Number.isFinite(n)) return dflt;
    return Math.min(hi, Math.max(lo, n));
  };
  return {
    wMm: num(c?.wMm, CUSTOM_SIZE_LIMITS.w[0], CUSTOM_SIZE_LIMITS.w[1], 50),
    hMm: num(c?.hMm, CUSTOM_SIZE_LIMITS.h[0], CUSTOM_SIZE_LIMITS.h[1], 25),
    marginMm: num(c?.marginMm, CUSTOM_SIZE_LIMITS.margin[0], CUSTOM_SIZE_LIMITS.margin[1], 3),
    gapMm: num(c?.gapMm, CUSTOM_SIZE_LIMITS.gap[0], CUSTOM_SIZE_LIMITS.gap[1], 2),
  };
}

/** Effective millimetre geometry for a size (custom config wins on 'custom'). */
export function sizeDims(size: LabelSize, custom?: LabelCustomSize | null): { wMm: number; hMm: number } {
  if (size === 'custom' && custom) {
    const c = clampCustomSize(custom);
    return { wMm: c.wMm, hMm: c.hMm };
  }
  return LABEL_SIZES[size];
}

/** A4 portrait + margins + gaps → how many cards fit per page (per size).
 *  cellW/cellH are the effective DRAWN cell (position pitch) — usually the
 *  preset dims, but the medium 48-up sheet squeezes the row pitch to 24.75mm
 *  (see MEDIUM_A4_SHEET) so the print/PDF paths must place cards by cell, not
 *  by preset height. */
export interface LabelGridInfo { cols: number; rows: number; perPage: number; margin: number; gap: number; cellW: number; cellH: number; }

export function labelGrid(size: LabelSize, custom?: LabelCustomSize | null): LabelGridInfo {
  const { wMm, hMm } = sizeDims(size, custom);
  const c = size === 'custom' && custom ? clampCustomSize(custom) : null;
  const margin = c ? c.marginMm : 10;
  const gap = c ? c.gapMm : 2;
  const pageW = 210, pageH = 297;
  // v2.76.0 owner spec — medium rides the fixed 48-up A4 sticker map.
  if (size === 'medium') {
    return { cols: MEDIUM_A4_SHEET.cols, rows: MEDIUM_A4_SHEET.rows, perPage: MEDIUM_A4_SHEET.perPage, margin: 0, gap: 0, cellW: MEDIUM_A4_SHEET.cellW, cellH: MEDIUM_A4_SHEET.cellH };
  }
  const cols = Math.max(1, Math.floor((pageW - 2 * margin + gap) / (wMm + gap)));
  const rows = Math.max(1, Math.floor((pageH - 2 * margin + gap) / (hMm + gap)));
  return { cols, rows, perPage: cols * rows, margin, gap, cellW: wMm, cellH: hMm };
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

/** EAN-13 check digit — used to decide whether a 13-digit code renders as a
 *  REAL EAN-13 (manufacturer barcode) or falls back to CODE128. */
function validEan13(code: string): boolean {
  if (!/^\d{13}$/.test(code)) return false;
  let sum = 0;
  for (let i = 0; i < 12; i++) sum += Number(code[i]) * (i % 2 === 0 ? 1 : 3);
  return (10 - (sum % 10)) % 10 === Number(code[12]);
}

/**
 * Resolve the best JsBarcode format for a code (Master PRD Phase 3:
 * "EAN-13/EAN-8/UPC-A rendering"). Digit patterns map to retail formats;
 * anything else stays CODE128 (any charset, no checksum rules).
 */
export function resolveBarcodeFormat(code: string): 'EAN13' | 'EAN8' | 'UPC' | 'CODE128' {
  const c = String(code || '').trim();
  if (/^\d{13}$/.test(c) && validEan13(c)) return 'EAN13';
  if (/^\d{12}$/.test(c)) return 'UPC';     // UPC-A data → JsBarcode computes the check digit
  if (/^\d{8}$/.test(c) || /^\d{7}$/.test(c)) return 'EAN8';
  return 'CODE128';
}

/** Human name for the resolved format (preview captions). */
export function barcodeFormatLabel(fmt: 'EAN13' | 'EAN8' | 'UPC' | 'CODE128' | 'QR'): string {
  return fmt === 'EAN13' ? 'EAN-13' : fmt === 'EAN8' ? 'EAN-8' : fmt === 'UPC' ? 'UPC-A' : fmt === 'QR' ? 'QR' : 'CODE128';
}

/**
 * Barcode PNG data URL in the RESOLVED format — EAN13/EAN8/UPC render real
 * retail bars when the digits qualify; JsBarcode checksum failures fall
 * back to CODE128 so a malformed manufacturer code can never block printing.
 */
export function barcodeDataUrlFmt(code: string, opts?: { width?: number; height?: number }): string {
  const fmt = resolveBarcodeFormat(code);
  if (fmt !== 'CODE128') {
    try {
      const canvas = document.createElement('canvas');
      JsBarcode(canvas, code, {
        format: fmt,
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
    } catch {
      // checksum/shape failure → fall through to CODE128
    }
  }
  return barcodeDataUrl(code, opts);
}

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
 * what `resolveLabelCodes` preserves. Barcode images render in the RESOLVED
 * format (EAN-13/EAN-8/UPC-A when the digits qualify — Phase 3).
 */
export async function labelImageDataUrl(code: string, kind: 'barcode' | 'qr'): Promise<string> {
  return kind === 'qr' ? qrDataUrl(code) : barcodeDataUrlFmt(code);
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
  /** Master PRD Phase 3 — geometry override when size === 'custom'. */
  custom?: LabelCustomSize | null;
}

/** Build the full A4 sheet document (used by the print path).
 *  v2.76.0: cards are drawn at the GRID cell (cellW×cellH — the medium 48-up
 *  map's 24.75mm row pitch), and the batch is chunked into one explicit
 *  `.sheet` page per `perPage` cards with a hard page break after each —
 *  pagination can never drift a row when the grid is edge-to-edge. */
function buildSheetHtml(opts: LabelSheetOpts): { html: string; expanded: LabelCardSpec[]; skipped: number } {
  const { expanded, skipped } = expandCapped(opts.cards);
  const grid = labelGrid(opts.size, opts.custom);

  const cardHtml = (c: LabelCardSpec) =>
    `<div class="ps-label-card" style="width:${grid.cellW}mm;height:${grid.cellH}mm">${cardInnerHtml(c, opts)}</div>`;

  const pages: string[] = [];
  for (let i = 0; i < expanded.length; i += grid.perPage) {
    pages.push(expanded.slice(i, i + grid.perPage).map(cardHtml).join(''));
  }
  const sheetsHtml = pages
    .map((p, n) => `<div class="sheet${n < pages.length - 1 ? ' sheet-break' : ''}">${p}</div>`)
    .join('\n');

  const title = opts.lang === 'bn' ? 'লেবেল শিট' : opts.lang === 'hi' ? 'लेबल शीट' : 'Label Sheet';

  const html = `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<title>${escHtml(title)} — ${escHtml(opts.shopName)}</title>
<style>
  @page { size: A4; margin: ${grid.margin}mm; }
  * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  body { margin: 0; background: #fff; }
  .sheet { display: flex; flex-wrap: wrap; gap: ${grid.gap}mm; align-content: flex-start; }
  .sheet-break { break-after: page; page-break-after: always; }
  ${cardCss(3.7795)}
</style>
</head>
<body>
${sheetsHtml}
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

// ── thermal / single-label test print (Master PRD Phase 3) ──────

/**
 * Print ONE label card on a page sized EXACTLY to the label — the
 * thermal-printer path (no A4 sheet, no cut lines). Also serves as the
 * Phase-3 "test print": pick any size, print a single sample.
 */
export function printSingleLabelCard(opts: LabelSheetOpts & { filenameTitle?: string }): { printed: number } {
  const { wMm, hMm } = sizeDims(opts.size, opts.custom);
  const expanded = expandCards(opts.cards);
  if (expanded.length === 0) return { printed: 0 };
  const card = expanded[0];

  const title = opts.filenameTitle
    || (opts.lang === 'bn' ? 'লেবেল টেস্ট প্রিন্ট' : opts.lang === 'hi' ? 'लेबल टेस्ट प्रिंट' : 'Label Test Print');

  const html = `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<title>${escHtml(title)} — ${escHtml(opts.shopName)}</title>
<style>
  @page { size: ${wMm}mm ${hMm}mm; margin: 0; }
  * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  body { margin: 0; background: #fff; }
  ${cardCss(3.7795)}
</style>
</head>
<body>
  <div class="ps-label-card" style="width:${wMm}mm;height:${hMm}mm;border:none">${cardInnerHtml(card, opts)}</div>
</body>
</html>`;
  printHtml(html);
  return { printed: 1 };
}

// ── canvas card raster (v2.74.0 — html2canvas-free PDF path) ─────

/**
 * v2.74.0 OWNER FIX ("label pdf download korle label er uporer number kete
 * jachhe, label size gulo kaj korchena"): the old PDF path rasterized each
 * card with html2canvas. Inside the app environment html2canvas mis-positions
 * TEXT vertically (its own layout painter shifts text rows ~9px up relative
 * to the card box) — every downloaded label came out with the shop name /
 * product name cut in half at the TOP edge, on EVERY size preset. The same
 * card markup renders perfectly in the browser and in the print dialog, so
 * the DOM/CSS was never the problem — the rasterizer was.
 *
 * The PDF path now paints each card DIRECTLY on a Canvas2D (deterministic
 * x/y — nothing can shift), keeping the exact same card look as the DOM
 * card: shop row, name row, code image (contain-fit), price + code column
 * and the dotted cut border. Bangla/Hindi names are drawn by the browser's
 * native canvas text shaper (complex-script safe). NO html2canvas, NO DOM
 * stage — sizes now render mm-exact on every preset.
 */

const CARD_FONT_STACK = "'Noto Sans Bengali', 'Hind Siliguri', Arial, sans-serif";
const CARD_MONO_STACK = `ui-monospace, SFMono-Regular, Menlo, monospace`;

/** Decode a data-URL code image (never rejects — a bad image just skips). */
function loadCardImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

/** Draw `text` right-/left-aligned, ellipsising when wider than maxW. */
function fitText(ctx: CanvasRenderingContext2D, text: string, maxW: number): string {
  if (ctx.measureText(text).width <= maxW) return text;
  let lo = text;
  while (lo.length > 1) {
    lo = lo.slice(0, -1);
    const t = `${lo}…`;
    if (ctx.measureText(t).width <= maxW) return t;
  }
  return '';
}

/**
 * Paint ONE label card on a fresh canvas — the PDF raster of one sticker.
 * Layout mirrors the DOM card (cardCss/cardInnerHtml) so the PDF matches the
 * on-screen preview and the A4 print sheet.
 */
async function renderLabelCardCanvas(
  card: LabelCardSpec,
  opts: LabelSheetOpts,
  wMm: number,
  hMm: number,
  scale: number,
): Promise<HTMLCanvasElement | null> {
  if (typeof document === 'undefined') return null;
  const PX = 3.7795; // 96dpi mm→px — same unit the DOM card CSS uses
  const W = Math.round(wMm * PX);
  const H = Math.round(hMm * PX);
  if (W < 8 || H < 8) return null;

  const canvas = document.createElement('canvas');
  canvas.width = Math.round(W * scale);
  canvas.height = Math.round(H * scale);
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.scale(scale, scale);

  // paper + dotted cut border (same look as the DOM card)
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = '#b9b9b9';
  ctx.lineWidth = 1;
  ctx.setLineDash([2, 2]);
  ctx.strokeRect(0.5, 0.5, W - 1, H - 1);
  ctx.setLineDash([]);

  const padX = 1.5 * PX;
  const padTop = 0.8 * PX;
  const shopFs = Math.max(7, 2.4 * PX);
  const nameFs = Math.max(8, 2.8 * PX);
  const priceFs = Math.max(9, 3.2 * PX);
  const codeFs = Math.max(7, 2.2 * PX);
  const colGap = 1 * PX;
  const sideGap = 0.6 * PX;
  const availW = W - 2 - 2 * padX; // inside the 1px border

  let y = 1 + padTop;
  ctx.textBaseline = 'top';
  try { (ctx as CanvasRenderingContext2D & { letterSpacing?: string }).letterSpacing = '0.2px'; } catch { /* older engines */ }

  // shop row
  if (opts.showShop && opts.shopName) {
    ctx.fillStyle = '#374151';
    ctx.font = `700 ${shopFs}px ${CARD_FONT_STACK}`;
    ctx.textAlign = 'left';
    ctx.fillText(fitText(ctx, opts.shopName, availW), 1 + padX, y);
    y += shopFs * 1.3;
  }

  // product name row
  ctx.fillStyle = '#111111';
  ctx.font = `800 ${nameFs}px ${CARD_FONT_STACK}`;
  ctx.textAlign = 'left';
  ctx.fillText(fitText(ctx, card.productName, availW), 1 + padX, y);
  y += nameFs * 1.15;

  // body = code image + (price / code) column
  const bodyTop = y + 0.6 * PX;
  const bodyH = Math.max(8, H - 1 - 0.8 * PX - bodyTop);
  const bodyW = availW;

  const showPrice = opts.showPrice && card.price !== undefined;
  const priceText = showPrice ? moneyStr(card.price) : '';
  const codeText = card.code.length > 28 ? `${card.code.slice(0, 27)}…` : card.code;

  ctx.font = `800 ${priceFs}px ${CARD_FONT_STACK}`;
  const priceW = showPrice ? ctx.measureText(priceText).width : 0;
  ctx.font = `${codeFs}px ${CARD_MONO_STACK}`;
  const codeW = ctx.measureText(codeText).width;
  const sideW = Math.max(priceW, codeW);

  // image box: barcode 72% of body width (DOM rule) unless the side column
  // needs more room; QR is square and sized to the body height.
  let imgBoxW = Math.min(card.kind === 'qr' ? bodyW * 0.5 : bodyW * 0.72, bodyW - sideW - colGap);
  if (imgBoxW < 10) { imgBoxW = bodyW; }

  const img = await loadCardImage(card.imageDataUrl);
  if (img && img.naturalWidth > 0 && img.naturalHeight > 0) {
    const fit = Math.min(imgBoxW / img.naturalWidth, bodyH / img.naturalHeight);
    const dw = img.naturalWidth * fit;
    const dh = img.naturalHeight * fit;
    ctx.drawImage(img, 1 + padX, bodyTop + (bodyH - dh) / 2, dw, dh);
  }

  // side column — right-aligned, vertically centred against the image
  if (sideW < bodyW - 10) {
    const sideX = W - 1 - padX;
    const sideH = (showPrice ? priceFs * 1.2 : 0) + (showPrice ? sideGap : 0) + codeFs * 1.2;
    let sy = bodyTop + Math.max(0, (bodyH - sideH) / 2);
    if (showPrice) {
      ctx.fillStyle = '#111111';
      ctx.font = `800 ${priceFs}px ${CARD_FONT_STACK}`;
      ctx.textAlign = 'right';
      ctx.fillText(fitText(ctx, priceText, availW - imgBoxW - colGap), sideX, sy);
      sy += priceFs * 1.2 + sideGap;
    }
    ctx.fillStyle = '#4b5563';
    ctx.font = `${codeFs}px ${CARD_MONO_STACK}`;
    ctx.textAlign = 'right';
    ctx.fillText(fitText(ctx, codeText, availW - imgBoxW - colGap), sideX, sy);
  }

  try { (ctx as CanvasRenderingContext2D & { letterSpacing?: string }).letterSpacing = '0px'; } catch { /* ignore */ }
  return canvas;
}

// ── PDF download (jsPDF — real .pdf, Android WebView friendly) ──

/**
 * Download the label sheet as a REAL A4 PDF: every card is rasterized on its
 * own Canvas2D (v2.74.0 — deterministic, Bangla-safe via the native canvas
 * text shaper) and placed at exact millimetre grid coordinates — a
 * ready-to-print sticker sheet.
 */
export async function downloadLabelPdf(opts: LabelSheetOpts & { filename: string }): Promise<{ pages: number; labels: number; skipped: number }> {
  if (typeof window === 'undefined') throw new Error('PDF only works in the app');
  const { jsPDF } = await import('jspdf');

  const { wMm, hMm } = sizeDims(opts.size, opts.custom);
  const { expanded, skipped } = expandCapped(opts.cards);
  if (expanded.length === 0) throw new Error('No labels to print');

  try { await document.fonts.ready; } catch { /* font API unavailable */ }
  await new Promise((r) => setTimeout(r, 60)); // let webfonts settle

  const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4', compress: true });
  const grid = labelGrid(opts.size, opts.custom);

  let pages = 0;
  for (let i = 0; i < expanded.length; i++) {
    const idxInPage = i % grid.perPage;
    if (idxInPage === 0) {
      if (pages > 0) pdf.addPage();
      pages += 1;
    }
    const col = idxInPage % grid.cols;
    const row = Math.floor(idxInPage / grid.cols);
    // v2.76.0 — cards sit on the GRID cell pitch (medium 48-up: x = col·52.5,
    // y = row·24.75 → exactly 4 per line, 48 per A4 page, edge-to-edge).
    const x = grid.margin + col * (grid.cellW + grid.gap);
    const y = grid.margin + row * (grid.cellH + grid.gap);

    const canvas = await renderLabelCardCanvas(expanded[i], opts, grid.cellW, grid.cellH, 3);
    if (!canvas) continue;
    const data = canvas.toDataURL('image/jpeg', 0.95);
    pdf.addImage(data, 'JPEG', x, y, grid.cellW, grid.cellH, undefined, 'FAST');
  }

  pdf.save(opts.filename);
  return { pages, labels: expanded.length, skipped };
}

// ── screen helpers ──────────────────────────────────────────────

const LS_SIZE = 'ps-label-size';
const LS_PRICE = 'ps-label-price';
const LS_SHOP = 'ps-label-shop';
const LS_CUSTOM = 'ps-label-custom';

export function getLabelSizePref(): LabelSize {
  try {
    const v = localStorage.getItem(LS_SIZE);
    return v === 'small' || v === 'large' || v === 'narrow5025' || v === 'square4030' || v === 'custom' ? v : 'medium';
  } catch { return 'medium'; }
}
export function setLabelSizePref(s: LabelSize): void {
  try { localStorage.setItem(LS_SIZE, s); } catch { /* private mode */ }
}
export function getLabelCustomPref(): LabelCustomSize {
  try {
    const raw = localStorage.getItem(LS_CUSTOM);
    return clampCustomSize(raw ? JSON.parse(raw) : undefined);
  } catch { return clampCustomSize(undefined); }
}
export function setLabelCustomPref(c: LabelCustomSize): void {
  try { localStorage.setItem(LS_CUSTOM, JSON.stringify(clampCustomSize(c))); } catch { /* private mode */ }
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
