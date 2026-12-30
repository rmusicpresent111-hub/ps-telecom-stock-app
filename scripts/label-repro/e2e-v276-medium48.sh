#!/bin/bash
# e2e-v276-medium48.sh — v2.76.0 owner spec E2E (real browser, real IndexedDB)
# OWNER ORDER: "medium size e dao 52.5×25mm; A4 page e ek line e 4ta, total 48
# barcode per page" — verify BOTH output paths of label-service:
#   A) Download PDF  → 49 copies → 2 pages (48 + 1), A4, 4 per row visually
#   B) Sheet print   → chunked .sheet pages: 48 + 1 cards, cell 52.5×24.75mm
# Data safety: dev server runs with a DEAD sync URL → production D1 untouched;
# the seeded product lives only in the throwaway browser profile.
set -u
cd /home/z/my-project
mkdir -p /tmp/label-repro

# ── artifact receiver (localhost only) ──────────────────────────────
cat > /tmp/label-repro/receiver.mjs <<'EOF'
import http from 'node:http';
import { writeFileSync } from 'node:fs';
http.createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
  if (req.method === 'POST' && req.url === '/save') {
    let b = ''; req.on('data', (c) => { b += c; });
    req.on('end', () => {
      try { const { name, b64 } = JSON.parse(b); writeFileSync('/tmp/label-repro/' + name, Buffer.from(b64, 'base64')); res.end(JSON.stringify({ ok: true })); }
      catch (e) { res.end(JSON.stringify({ ok: false, err: String(e) })); }
    });
    return;
  }
  res.writeHead(404); res.end();
}).listen(8899, '127.0.0.1', () => console.log('receiver ready'));
EOF
node /tmp/label-repro/receiver.mjs & RECEIVER_PID=$!
sleep 1

# ── dev server (DEAD sync URL — production D1 can never be reached) ─
pkill -f "next dev" 2>/dev/null; sleep 1
NEXT_PUBLIC_SYNC_API_URL=http://127.0.0.1:9 nohup npx next dev -p 3000 > /tmp/label-repro/dev.log 2>&1 &
for i in $(seq 1 90); do
  code=$(curl -s -o /dev/null -w "%{http_code}" http://localhost:3000 2>/dev/null)
  if [ "$code" = "200" ]; then echo "dev ready"; break; fi
  sleep 2
done

agent-browser close 2>/dev/null || true
agent-browser open http://localhost:3000/admin
sleep 8
agent-browser wait --load networkidle --timeout 60000 2>/dev/null || sleep 8

# ── seed: one category + one barcode product (profile-local only) ──
agent-browser eval "
(async () => {
  function openDb(){ return new Promise((res,rej)=>{ const r=indexedDB.open('ps-telecom-offline'); r.onsuccess=()=>res(r.result); r.onerror=()=>rej(r.error); }); }
  const db = await openDb();
  const now = new Date().toISOString();
  const cat = { id:'cat-e2e-276', name:'E2E Cat 276', createdAt:now, updatedAt:now, userId:'local-owner' };
  await new Promise((res,rej)=>{ const tx=db.transaction('categories','readwrite'); tx.objectStore('categories').put(cat); tx.oncomplete=()=>res(); tx.onerror=()=>rej(tx.error); });
  const prod = { id:'prod-e2e-276', name:'E2E Medium 48UP Product', categoryId:'cat-e2e-276', quantity:99, boxNumber:'M48-1', purchasePrice:100, sellingPrice:150, lowStockThreshold:5, barcode:'8901234567890', unit:'pcs', status:'active', userId:'local-owner', createdAt:now, updatedAt:now };
  await new Promise((res,rej)=>{ const tx=db.transaction('products','readwrite'); tx.objectStore('products').put(prod); tx.oncomplete=()=>res(); tx.onerror=()=>rej(tx.error); });
  db.close();
  try { const raw = localStorage.getItem('ps-telecom-store'); const obj = raw ? JSON.parse(raw) : { state: {}, version: 0 };
    obj.state = Object.assign({}, obj.state, { hasSeenTutorial: true, language: 'bn', theme: 'dark', shopName: 'PS TELECOM' });
    localStorage.setItem('ps-telecom-store', JSON.stringify(obj)); } catch(e) {}
  return 'seeded';
})()"
agent-browser reload
sleep 10
agent-browser wait --load networkidle --timeout 60000 2>/dev/null || sleep 8

# ── ONE async walk: nav → search → add → medium → copies=49 → PDF ──
agent-browser eval "
(async () => {
  const sleep = (ms) => new Promise(r => setTimeout(r, ms));
  const trace = [];
  // 1. open the Label Printing section
  let nav = null;
  for (let i = 0; i < 10 && !nav; i++) { nav = Array.from(document.querySelectorAll('button, a')).find(b => (b.textContent || '').includes('লেবেল প্রিন্ট')); if (!nav) await sleep(1000); }
  if (!nav) return 'FAIL: no nav'; nav.click(); await sleep(1500); trace.push('nav-ok');
  // 2. type into the LABEL search (aria-label starts নাম / বারকোড)
  const inp = Array.from(document.querySelectorAll('input')).find(i => (i.getAttribute('aria-label') || '').startsWith('নাম / বারকোড'));
  if (!inp) return 'FAIL: no label search input';
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
  setter.call(inp, 'Medium 48UP'); inp.dispatchEvent(new Event('input', { bubbles: true }));
  // 3. wait for the suggestion inside the dropdown
  let sug = null;
  for (let i = 0; i < 10 && !sug; i++) { await sleep(1000); sug = Array.from(document.querySelectorAll('button')).find(b => (b.textContent || '').includes('E2E Medium 48UP Product') && (b.textContent || '').includes('8901234567890')); }
  if (!sug) return 'FAIL: no suggestion; trace=' + trace.join(',');
  sug.click(); await sleep(800); trace.push('added');
  // 4. batch must show · 1 and the copies input must exist
  const batchTitle = (Array.from(document.querySelectorAll('*')).filter(e => e.children.length === 0 && /ব্যাচ ·/.test(e.textContent || '')).map(e => e.textContent.trim())[0] || 'none');
  const copyInp = Array.from(document.querySelectorAll('input')).find(i => /কপি|Copies/.test(i.getAttribute('aria-label') || ''));
  if (!copyInp) return 'FAIL: no copies input; batch=' + batchTitle;
  setter.call(copyInp, '49'); copyInp.dispatchEvent(new Event('input', { bubbles: true })); copyInp.dispatchEvent(new Event('change', { bubbles: true }));
  await sleep(400); trace.push('copies=49 batch=' + batchTitle);
  // 5. medium size + caption check
  const mBtn = Array.from(document.querySelectorAll('button')).find(b => /^(মাঝারি|Medium|मध्यम)/.test((b.textContent || '').trim()));
  if (!mBtn) return 'FAIL: no medium btn'; mBtn.click(); await sleep(300);
  const caption = (mBtn.textContent || '').replace(/\s+/g, ' ').trim(); trace.push('caption=' + caption);
  // 6. capture PDF blob + click Download PDF
  const orig = URL.createObjectURL.bind(URL);
  window.__pdfB64 = ''; window.__pdfDone = false;
  URL.createObjectURL = (blob) => { const u = orig(blob); try { if (blob && blob.size > 500) { const fr = new FileReader(); fr.onload = () => { window.__pdfB64 = String(fr.result).split(',')[1] || ''; window.__pdfDone = true; }; fr.readAsDataURL(blob); } } catch (e) {} return u; };
  const pdfBtn = Array.from(document.querySelectorAll('button')).find(b => /PDF নামাও|Download PDF/.test(b.textContent || ''));
  if (!pdfBtn || pdfBtn.disabled) return 'FAIL: pdf btn; trace=' + trace.join(',');
  pdfBtn.click();
  let w = 0; while (!window.__pdfDone && w < 30000) { await sleep(500); w += 500; }
  if (!window.__pdfB64) return 'FAIL: pdf not captured; trace=' + trace.join(',');
  trace.push('pdf captured bytes=' + window.__pdfB64.length);
  return 'OK ' + trace.join(' | ');
})()"

# ── save artifact via same-origin dev route ─────────────────────────
agent-browser eval "
(async () => {
  if (!window.__pdfB64) return 'NO PDF IN WINDOW';
  const r = await fetch('/api/e2e-save', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'medium-49.pdf', b64: window.__pdfB64 }) });
  return 'saved ok=' + (await r.json()).ok;
})()"

# ── A4 SHEET PRINT path: click it, then inspect the generated iframe ─
agent-browser eval "
(async () => {
  const sleep = (ms) => new Promise(r => setTimeout(r, ms));
  const shBtn = Array.from(document.querySelectorAll('button')).find(b => /শিট প্রিন্ট|Sheet print/.test(b.textContent || ''));
  if (!shBtn || shBtn.disabled) return 'FAIL: sheet btn';
  shBtn.click(); await sleep(2000);
  const frames = Array.from(document.querySelectorAll('iframe')).map(f => { try { return f.contentDocument; } catch { return null; } }).filter(d => d && d.querySelector && d.querySelector('.ps-label-card'));
  if (!frames.length) return 'FAIL: no print iframe';
  const d = frames[0];
  const pages = Array.from(d.querySelectorAll('.sheet'));
  const cards = Array.from(d.querySelectorAll('.ps-label-card'));
  const first = cards[0];
  const r1 = first ? first.getBoundingClientRect() : { width: 0, height: 0 };
  const rows = {};
  for (const c of cards) { const t = Math.round(c.offsetTop / 10); rows[t] = (rows[t] || 0) + 1; }
  const info = { sheets: pages.length, cardsTotal: cards.length, page1: pages[0] ? pages[0].querySelectorAll('.ps-label-card').length : 0, page2: pages[1] ? pages[1].querySelectorAll('.ps-label-card').length : 0, cardPx: [Math.round(r1.width * 10) / 10, Math.round(r1.height * 10) / 10], rowsPerSheet: Object.values(rows).join(','), pageBreaks: pages.filter(p => p.classList.contains('sheet-break')).length };
  return JSON.stringify(info);
})()"
agent-browser errors 2>&1 | head -4

# ── teardown + artifact checks ──────────────────────────────────────
pkill -f "next dev" 2>/dev/null
kill $RECEIVER_PID 2>/dev/null
echo "── PDF info:"; pdfinfo /tmp/label-repro/medium-49.pdf 2>/dev/null | grep -E "Pages|Page size"
rm -rf /tmp/v276-render && mkdir -p /tmp/v276-render
pdftoppm -r 60 -png /tmp/label-repro/medium-49.pdf /tmp/v276-render/page 2>/dev/null
ls /tmp/v276-render/
echo "── E2E DONE ──"
