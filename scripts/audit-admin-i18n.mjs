/**
 * Admin panel audit:
 *  A) every t()/ta()/taf() key used in src/components/admin/** + nameKey/labelKey
 *     props must exist in ADMIN_I18N (admin-i18n.ts) — a missing key renders
 *     the raw key string in the UI.
 *  B) every visible string value (bn/en/hi) in admin-i18n.ts must not contain
 *     dev-jargon "Phase"/"PRD" text.
 *  C) report duplicate admin i18n keys (later definition silently wins).
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = '/home/z/my-project/src';

// ---- load ADMIN_I18N keys by evaluating the exported dict safely ----
const i18nSrc = readFileSync(join(ROOT, 'lib/admin-i18n.ts'), 'utf8');
const m = i18nSrc.match(/const D:\s*Record<string,\s*Entry>\s*=\s*(\{[\s\S]*?\n\});/);
if (!m) { console.error('cannot locate ADMIN_I18N export'); process.exit(2); }
let dict;
try { dict = eval('(' + m[1] + ')'); } catch (e) { console.error('dict eval failed', e.message); process.exit(2); }
const defined = new Set(Object.keys(dict));

// duplicate keys
const dupRe = /(^|\n)\s{2}'([^']+)':\s*\{/g;
const seen = new Map(); const dups = [];
for (const match of i18nSrc.matchAll(/'([a-zA-Z0-9_.]+)':\s*\{\s*bn:/g)) {
  const k = match[1];
  if (seen.has(k)) dups.push(k); else seen.set(k, 1);
}

// ---- walk admin components ----
function walk(dir) {
  const out = [];
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else if (/\.(tsx|ts)$/.test(f) && !f.endsWith('.d.ts')) out.push(p);
  }
  return out;
}
const files = walk(join(ROOT, 'components/admin'));

const used = new Map(); // key -> [file:line]
const keyUseRe = /\b(?:t|ta|taf)\(\s*['"`]([a-zA-Z0-9_.]+)['"`]/g;
const propKeyRe = /(?:nameKey|labelKey|navKey|subKey|titleKey|descKey)\s*[:=]\s*['"`]([a-zA-Z0-9_.]+)['"`]/g;
const tmplRe = /\bt\(\s*[`'"]([^`'"]*\$\{)/g; // template keys (dynamic) — listed separately

for (const f of files) {
  const src = readFileSync(f, 'utf8');
  const lines = src.split('\n');
  lines.forEach((line, i) => {
    if (/^\s*(\/\/|\*|\/\*)/.test(line)) return; // skip comment lines
    for (const mm of line.matchAll(keyUseRe)) {
      const k = mm[1];
      if (!used.has(k)) used.set(k, []);
      used.get(k).push(`${f.replace(ROOT + '/', '')}:${i + 1}`);
    }
    for (const mm of line.matchAll(propKeyRe)) {
      const k = mm[1];
      if (!used.has(k)) used.set(k, []);
      used.get(k).push(`${f.replace(ROOT + '/', '')}:${i + 1} (prop)`);
    }
  });
}

// keys referenced with dynamic template strings (manual check)
const dynamic = [];
for (const f of files) {
  const src = readFileSync(f, 'utf8');
  src.split('\n').forEach((line, i) => {
    if (/\b(?:t|ta|taf)\(\s*[`]/.test(line) && !/^\s*(\/\/|\*)/.test(line)) {
      dynamic.push(`${f.replace(ROOT + '/', '')}:${i + 1} ${line.trim().slice(0, 120)}`);
    }
  });
}

// ---- report ----
console.log('=== A) MISSING KEYS (used but not defined) ===');
let missing = 0;
for (const [k, locs] of [...used.entries()].sort()) {
  if (!defined.has(k)) { missing++; console.log(`MISS ${k}  ←  ${locs.slice(0, 3).join(', ')}`); }
}
if (!missing) console.log('none');

console.log(`\n=== B) DEV-JARGON in visible i18n values (bn/en/hi) ===`);
let jargon = 0;
for (const [k, v] of Object.entries(dict)) {
  for (const lang of ['bn', 'en', 'hi']) {
    const s = String(v?.[lang] ?? '');
    if (/phase\s*\d|prd\b/i.test(s)) { jargon++; console.log(`JARGON ${k} [${lang}]: ${s}`); }
  }
}
if (!jargon) console.log('none');

console.log(`\n=== C) DUPLICATE ADMIN_I18N KEYS ===`);
console.log(dups.length ? [...new Set(dups)].join(', ') : 'none');

console.log(`\n=== D) DYNAMIC (template-literal) KEY CALLS — verify manually ===`);
console.log(dynamic.length ? dynamic.join('\n') : 'none');

console.log(`\nStats: ${defined.size} defined, ${used.size} used, ${missing} missing, ${jargon} jargon, ${dups.length} dups`);
