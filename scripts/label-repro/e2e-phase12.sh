#!/bin/bash
# Phase 12: verify JOBS-tab PDF (job.sizeKey path) + QR-only product card.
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

agent-browser eval "
(async () => {
  function openDb(){ return new Promise((res,rej)=>{ const r=indexedDB.open('ps-telecom-offline'); r.onsuccess=()=>res(r.result); r.onerror=()=>rej(r.error); }); }
  const db = await openDb();
  const cats = await new Promise((res,rej)=>{ const rq=db.transaction('categories').objectStore('categories').getAll(); rq.onsuccess=()=>res(rq.result); rq.onerror=()=>rej(rq.error); });
  const cat = cats && cats[0];
  const now = new Date().toISOString();
  const prod = { id:'prod-e2e-qr', name:'E2E QR Only Item', categoryId: cat? cat.id : 'x', quantity:5, boxNumber:'Q-1', purchasePrice:100, sellingPrice:250, lowStockThreshold:5, internalCode:'PST-TEST-QR-01', unit:'pcs', status:'active', userId:'local-owner', createdAt:now, updatedAt:now };
  await new Promise((res,rej)=>{ const tx=db.transaction('products','readwrite'); tx.objectStore('products').put(prod); tx.oncomplete=()=>res(); tx.onerror=()=>rej(tx.error); });
  db.close();
  try { const raw = localStorage.getItem('ps-telecom-store'); const obj = raw ? JSON.parse(raw) : { state: {}, version: 0 };
    obj.state = Object.assign({}, obj.state, { hasSeenTutorial: true, language: 'bn', theme: 'dark', shopName: 'PS TELECOM' });
    localStorage.setItem('ps-telecom-store', JSON.stringify(obj)); } catch(e) {}
  return 'qr product injected';
})()"

agent-browser reload
sleep 4
agent-browser wait --load networkidle --timeout 60000 2>/dev/null || sleep 8

agent-browser eval "
(() => {
  const orig = URL.createObjectURL.bind(URL);
  window.__pdfB64=''; window.__pdfSize=0;
  URL.createObjectURL = (blob) => {
    const u = orig(blob);
    try { if (blob && blob.size > 500) { const fr = new FileReader(); fr.onload = () => { window.__pdfB64 = String(fr.result).split(',')[1] || ''; window.__pdfSize = blob.size; }; fr.readAsDataURL(blob); } } catch(e){}
    return u;
  };
  return 'patched';
})()"

agent-browser find text "লেবেল" click 2>&1 | head -2
sleep 2

echo "── add QR-only product (medium size) ──"
agent-browser eval "
(() => { const inp = document.querySelector('input[placeholder*=\"খুঁজুন\"]'); if (!inp) return 'NO INPUT';
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
  setter.call(inp, 'QR Only'); inp.dispatchEvent(new Event('input', { bubbles: true })); return 'typed'; })()"
sleep 2
agent-browser eval "
(() => { const sug = Array.from(document.querySelectorAll('button')).find(b => (b.textContent || '').includes('E2E QR Only Item'));
  if (!sug) return 'NO SUGGESTION'; sug.click(); return 'added'; })()"
sleep 1.5
agent-browser eval "
(async () => {
  const btns = Array.from(document.querySelectorAll('button'));
  const chip = btns.find(b => (b.textContent || '').replace(/\s+/g,'').includes('মাঝারি50×30mm'));
  if (chip) chip.click();
  await new Promise(r => setTimeout(r, 600));
  const pdfBtn = Array.from(document.querySelectorAll('button')).find(b => (b.textContent || '').includes('PDF নামাও'));
  if (!pdfBtn || pdfBtn.disabled) return 'PDF BTN MISSING/DISABLED';
  pdfBtn.click();
  let w = 0; while (!window.__pdfB64 && w < 15000) { await new Promise(r => setTimeout(r, 500)); w += 500; }
  if (!window.__pdfB64) return 'NO QR PDF';
  const r = await fetch('/api/e2e-save', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ name: 'fixed-qr.pdf', b64: window.__pdfB64 }) });
  const j = await r.json(); window.__pdfB64 = '';
  return 'QR pdf saved ok=' + j.ok;
})()"

echo "── save as job + print from JOBS tab ──"
agent-browser eval "
(async () => {
  const btns = Array.from(document.querySelectorAll('button'));
  const saveBtn = btns.find(b => (b.textContent || '').includes('জব সেভ করুন'));
  if (!saveBtn || saveBtn.disabled) return 'SAVE BTN issue: ' + (saveBtn ? 'disabled' : 'missing');
  saveBtn.click();
  await new Promise(r => setTimeout(r, 2500));
  return 'job saved (auto-switches to jobs tab)';
})()"
sleep 2
agent-browser snapshot -i -c 2>&1 | rg "প্রিন্ট|spinbutton" | head -8
agent-browser eval "
(async () => {
  // job row print button (icon printer) — the row-level প্রিন্ট button
  const btns = Array.from(document.querySelectorAll('button'));
  const printBtns = btns.filter(b => (b.getAttribute('aria-label') || b.textContent || '').includes('প্রিন্ট'));
  // prefer the small icon button in the job row (last প্রিন্ট with no count text)
  const row = btns.filter(b => (b.textContent || '').trim() === 'প্রিন্ট');
  const target = row.length ? row[row.length - 1] : printBtns[printBtns.length - 1];
  if (!target) return 'NO JOB PRINT BTN';
  target.click();
  let w = 0; while (!window.__pdfB64 && w < 15000) { await new Promise(r => setTimeout(r, 500)); w += 500; }
  if (!window.__pdfB64) return 'NO JOB PDF — toasts=' + JSON.stringify(Array.from(document.querySelectorAll('[data-sonner-toast],[aria-live]')).map(e => (e.textContent||'').trim()));
  const r = await fetch('/api/e2e-save', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ name: 'fixed-job.pdf', b64: window.__pdfB64 }) });
  const j = await r.json(); window.__pdfB64 = '';
  return 'JOB pdf saved ok=' + j.ok;
})()"

echo "── errors ──"
agent-browser errors 2>&1 | head -5
pkill -f "next dev" 2>/dev/null
ls -la /tmp/label-repro/fixed-*.pdf 2>/dev/null
echo "── PHASE12 DONE ──"
