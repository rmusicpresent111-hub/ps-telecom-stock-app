#!/bin/bash
# Phase 5: FULL run — inject → labels → add products → all sizes → capture PDFs → jobs.
set -u
cd /home/z/my-project
LOG=/tmp/e2e
mkdir -p $LOG /tmp/label-repro

nohup npx next dev -p 3000 > $LOG/dev.log 2>&1 &
for i in $(seq 1 60); do
  code=$(curl -s -o /dev/null -w "%{http_code}" http://localhost:3000 2>/dev/null)
  if [ "$code" = "200" ]; then echo "dev ready"; break; fi
  sleep 2
done

agent-browser close 2>/dev/null || true
agent-browser open http://localhost:3000
sleep 3
agent-browser wait --load networkidle --timeout 60000 2>/dev/null || sleep 8

echo "── inject + patch + skip tutorial ──"
agent-browser eval "
(async () => {
  function openDb(){ return new Promise((res,rej)=>{ const r=indexedDB.open('ps-telecom-offline'); r.onsuccess=()=>res(r.result); r.onerror=()=>rej(r.error); }); }
  const db = await openDb();
  const cats = await new Promise((res,rej)=>{ const rq=db.transaction('categories').objectStore('categories').getAll(); rq.onsuccess=()=>res(rq.result); rq.onerror=()=>rej(rq.error); });
  const cat = cats && cats[0];
  const now = new Date().toISOString();
  const mk = (id,name,code) => ({ id, name, categoryId: cat? cat.id : 'cat-none', quantity:10, boxNumber:'B-1', purchasePrice:100, sellingPrice:150, lowStockThreshold:5, barcode:code, unit:'pcs', status:'active', userId:'local-owner', createdAt:now, updatedAt:now });
  const prods = [ mk('prod-e2e-1','E2E Samsung Charger 25W','8901234567890'), mk('prod-e2e-2','E2E Redmi Note 12 Pro Cover Long Name Test','PST-MY5IMGCA-3R') ];
  await new Promise((res,rej)=>{ const tx=db.transaction('products','readwrite'); const st=tx.objectStore('products'); prods.forEach(p=>st.put(p)); tx.oncomplete=()=>res(); tx.onerror=()=>rej(tx.error); });
  db.close();
  try {
    const raw = localStorage.getItem('ps-telecom-store');
    const obj = raw ? JSON.parse(raw) : { state: {}, version: 0 };
    obj.state = Object.assign({}, obj.state, { hasSeenTutorial: true, language: 'bn', theme: 'dark', shopName: 'PS TELECOM' });
    localStorage.setItem('ps-telecom-store', JSON.stringify(obj));
  } catch(e) {}
  return 'injected, cat=' + (cat ? (cat.name || cat.id) : 'NONE');
})()"

agent-browser reload
sleep 4
agent-browser wait --load networkidle --timeout 60000 2>/dev/null || sleep 8

agent-browser eval "
(() => {
  window.__errs = [];
  window.addEventListener('error', (e) => window.__errs.push('err: ' + e.message));
  window.addEventListener('unhandledrejection', (e) => window.__errs.push('rej: ' + ((e.reason && e.reason.message) || String(e.reason))));
  const orig = URL.createObjectURL.bind(URL);
  window.__blobs = [];
  URL.createObjectURL = (blob) => { const u = orig(blob); try { window.__blobs.push((blob && blob.size) + ':' + (blob && blob.type)); } catch(e){} return u; };
  return 'patched';
})()"

agent-browser find text "লেবেল" click 2>&1 | head -2
sleep 2

echo "── add both products via DOM eval ──"
agent-browser eval "
(() => { const inp = document.querySelector('input[placeholder*=\"খুঁজুন\"]'); if (!inp) return 'NO INPUT';
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
  setter.call(inp, 'E2E'); inp.dispatchEvent(new Event('input', { bubbles: true })); return 'typed'; })()"
sleep 2
agent-browser eval "
(() => {
  const btns = Array.from(document.querySelectorAll('button'));
  const sug = btns.find(b => (b.textContent || '').includes('E2E Samsung'));
  if (!sug) return 'NO SUGGESTION 1';
  sug.click(); return 'added 1';
})()"
sleep 1
agent-browser eval "
(() => {
  const btns = Array.from(document.querySelectorAll('button'));
  const sug = btns.find(b => (b.textContent || '').includes('E2E Redmi'));
  if (!sug) return 'NO SUGGESTION 2 (search state may need retype)';
  sug.click(); return 'added 2';
})()"
sleep 1

echo "── set size + download + save (per size) ──"
dl() {
  local CHIP="$1" NAME="$2"
  agent-browser eval "
(async () => {
  const btns = Array.from(document.querySelectorAll('button'));
  const chip = btns.find(b => (b.textContent || '').replace(/\s+/g,'').includes('$CHIP'));
  if (!chip) return 'CHIP NOT FOUND: $CHIP';
  chip.click();
  await new Promise(r => setTimeout(r, 800));
  const pdfBtn = Array.from(document.querySelectorAll('button')).find(b => (b.textContent || '').includes('PDF নামাও'));
  if (!pdfBtn) return 'NO PDF BTN';
  if (pdfBtn.disabled) return 'PDF BTN DISABLED';
  pdfBtn.click();
  let waited = 0;
  while (window.__blobs.length === 0 && waited < 15000) { await new Promise(r => setTimeout(r, 500)); waited += 500; }
  if (window.__blobs.length === 0) {
    const toasts = Array.from(document.querySelectorAll('[data-sonner-toast],[role=alert],[aria-live]')).map(e => (e.textContent||'').trim()).filter(Boolean);
    return 'NO BLOB after ' + waited + 'ms toasts=' + JSON.stringify(toasts) + ' errs=' + JSON.stringify(window.__errs.slice(0,3));
  }
  const b64 = window.__pdfB64;
  const r = await fetch('/api/e2e-save', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ name: '$NAME', b64 }) });
  const j = await r.json();
  window.__blobs = []; window.__pdfB64 = '';
  return 'saved $NAME ok=' + j.ok + ' bytes=' + (j.ok ? 'see file' : '?');
})()"
}
# NOTE: window.__pdfB64 set by the FileReader patch from earlier phase is missing here;
# the blob patch above records sizes only. Re-patch with FileReader before downloads.
agent-browser eval "
(() => {
  const orig = URL.createObjectURL.bind(URL);
  URL.createObjectURL = (blob) => {
    const u = orig(blob);
    try { if (blob && blob.size > 500) { const fr = new FileReader(); fr.onload = () => { window.__pdfB64 = String(fr.result).split(',')[1] || ''; window.__pdfSize = blob.size; }; fr.readAsDataURL(blob); } } catch(e){}
    return u;
  };
  return 'fr-patch ok';
})()"

dl "ছোট38×19mm" "real-small.pdf"
dl "মাঝারি50×30mm" "real-medium.pdf"
dl "বড়60×40mm" "real-large.pdf"
dl "ন্যারো50×25mm" "real-narrow.pdf"
dl "স্কয়ার40×30mm" "real-square.pdf"
dl "কাস্টম50×25mm" "real-custom.pdf"

echo "── save as job ──"
agent-browser eval "
(async () => {
  const btns = Array.from(document.querySelectorAll('button'));
  const saveBtn = btns.find(b => (b.textContent || '').includes('জব সেভ করুন'));
  if (!saveBtn) return 'NO SAVE BTN';
  if (saveBtn.disabled) return 'SAVE DISABLED';
  saveBtn.click();
  await new Promise(r => setTimeout(r, 3000));
  return 'job saved';
})()"
sleep 1

echo "── jobs tab: print job 1 → PDF ──"
agent-browser eval "
(() => { const btns = Array.from(document.querySelectorAll('button'));
  const tab = btns.find(b => (b.textContent || '').trim() === 'প্রিন্ট জব');
  if (!tab) return 'NO JOBS TAB'; tab.click(); return 'jobs tab'; })()"
sleep 2
agent-browser snapshot -i -c 2>&1 | head -30

echo "── errors ──"
agent-browser errors 2>&1 | head -6
pkill -f "next dev" 2>/dev/null
ls -la /tmp/label-repro/real-*.pdf 2>/dev/null
echo "── PHASE5 DONE ──"
