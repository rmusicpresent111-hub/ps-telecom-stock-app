#!/bin/bash
# Phase 13: 12 copies → 1 page (medium 24/page) check + page count via pdfinfo.
set -u
cd /home/z/my-project
LOG=/tmp/e2e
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
  const prod = { id:'prod-e2e-m', name:'E2E Multi Copy Product', categoryId: cat? cat.id : 'x', quantity:50, boxNumber:'M-1', purchasePrice:100, sellingPrice:150, lowStockThreshold:5, barcode:'8901234567890', unit:'pcs', status:'active', userId:'local-owner', createdAt:now, updatedAt:now };
  await new Promise((res,rej)=>{ const tx=db.transaction('products','readwrite'); tx.objectStore('products').put(prod); tx.oncomplete=()=>res(); tx.onerror=()=>rej(tx.error); });
  db.close();
  try { const raw = localStorage.getItem('ps-telecom-store'); const obj = raw ? JSON.parse(raw) : { state: {}, version: 0 };
    obj.state = Object.assign({}, obj.state, { hasSeenTutorial: true, language: 'bn', theme: 'dark', shopName: 'PS TELECOM' });
    localStorage.setItem('ps-telecom-store', JSON.stringify(obj)); } catch(e) {}
  return 'ok';
})()"
agent-browser reload
sleep 4
agent-browser wait --load networkidle --timeout 60000 2>/dev/null || sleep 8
agent-browser eval "
(() => {
  const orig = URL.createObjectURL.bind(URL);
  window.__pdfB64=''; window.__pdfSize=0;
  URL.createObjectURL = (blob) => { const u = orig(blob); try { if (blob && blob.size > 500) { const fr = new FileReader(); fr.onload = () => { window.__pdfB64 = String(fr.result).split(',')[1] || ''; }; fr.readAsDataURL(blob); } } catch(e){} return u; };
  return 'patched';
})()"
agent-browser find text "লেবেল" click 2>&1 | head -2
sleep 2
agent-browser eval "
(() => { const inp = document.querySelector('input[placeholder*=\"খুঁজুন\"]'); const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
  setter.call(inp, 'Multi Copy'); inp.dispatchEvent(new Event('input', { bubbles: true })); return 'typed'; })()"
sleep 2
agent-browser eval "
(() => { const sug = Array.from(document.querySelectorAll('button')).find(b => (b.textContent || '').includes('E2E Multi Copy Product'));
  if (!sug) return 'NO SUGGESTION'; sug.click(); return 'added'; })()"
sleep 1
agent-browser eval "
(async () => {
  // bump copies 1 → 12 via +1 stepper
  const plus = Array.from(document.querySelectorAll('button')).find(b => b.querySelector('svg.lucide-plus'));
  if (!plus) return 'NO PLUS BTN (icons: ' + Array.from(document.querySelectorAll('button svg')).slice(0,8).map(s2 => s2.getAttribute('class')).join('|') + ')';
  for (let i = 0; i < 11; i++) { plus.click(); await new Promise(r => setTimeout(r, 120)); }
  await new Promise(r => setTimeout(r, 400));
  const pdfBtn = Array.from(document.querySelectorAll('button')).find(b => (b.textContent || '').includes('PDF নামাও'));
  if (!pdfBtn || pdfBtn.disabled) return 'PDF BTN MISSING/DISABLED';
  pdfBtn.click();
  let w = 0; while (!window.__pdfB64 && w < 20000) { await new Promise(r => setTimeout(r, 500)); w += 500; }
  if (!window.__pdfB64) return 'NO PDF';
  const r = await fetch('/api/e2e-save', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ name: 'fixed-12copies.pdf', b64: window.__pdfB64 }) });
  return 'saved ok=' + (await r.json()).ok;
})()"
agent-browser errors 2>&1 | head -4
pkill -f "next dev" 2>/dev/null
pdfinfo /tmp/label-repro/fixed-12copies.pdf 2>/dev/null | rg "Pages|Page size"
echo "── PHASE13 DONE ──"
