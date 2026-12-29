#!/bin/bash
# Phase 2: search → batch → all 6 sizes PDF capture → save-as-job → job print capture.
set -u
cd /home/z/my-project
LOG=/tmp/e2e
mkdir -p $LOG /tmp/label-repro

echo "── start dev ──"
nohup npx next dev -p 3000 > $LOG/dev.log 2>&1 &
for i in $(seq 1 60); do
  code=$(curl -s -o /dev/null -w "%{http_code}" http://localhost:3000 2>/dev/null)
  if [ "$code" = "200" ]; then echo "dev ready (~$((i*2))s)"; break; fi
  sleep 2
done

agent-browser close 2>/dev/null || true
agent-browser open http://localhost:3000
sleep 3
agent-browser wait --load networkidle --timeout 60000 2>/dev/null || sleep 8

echo "── ensure products + skip tutorial (idempotent) ──"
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
  return 'ok';
})()"
agent-browser reload
sleep 4
agent-browser wait --load networkidle --timeout 60000 2>/dev/null || sleep 8

echo "── patch blob capture ──"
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

echo "── search + add both products ──"
agent-browser find role textbox fill "E2E" 2>/dev/null || agent-browser eval "
(() => { const inp = document.querySelector('input[placeholder*=\"খুঁজুন\"]'); if (!inp) return 'NO INPUT';
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
  setter.call(inp, 'E2E');
  inp.dispatchEvent(new Event('input', { bubbles: true }));
  return 'typed'; })()"
sleep 1.5
agent-browser find text "E2E Samsung Charger 25W" click 2>&1 | head -2
sleep 1
agent-browser eval "
(() => { const inp = document.querySelector('input[placeholder*=\"খুঁজুন\"]'); if (!inp) return 'NO INPUT';
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
  setter.call(inp, 'E2E');
  inp.dispatchEvent(new Event('input', { bubbles: true }));
  return 'typed2'; })()"
sleep 1.5
agent-browser find text "E2E Redmi Note 12 Pro Cover Long Name Test" click 2>&1 | head -2
sleep 1
agent-browser eval "
(() => { const inp = document.querySelector('input[placeholder*=\"খুঁজুন\"]');
  if (inp) { const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set; setter.call(inp, ''); inp.dispatchEvent(new Event('input', { bubbles: true })); }
  return 'batch rows: ' + document.querySelectorAll('img[alt=\"code\"]').length; })()"

echo "── helper: set size + download + save pdf ──"
download_for() {
  local CHIP="$1" NAME="$2"
  agent-browser find text "$CHIP" click >/dev/null 2>&1
  sleep 1
  agent-browser find text "PDF নামাও" click >/dev/null 2>&1
  sleep 5
  agent-browser eval "
(async () => {
  const b64 = window.__pdfB64;
  if (!b64) return 'NO PDF for $NAME (size=' + window.__pdfSize + ')';
  const r = await fetch('/api/e2e-save', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ name: '$NAME', b64 }) });
  const j = await r.json();
  window.__pdfB64 = '';
  return 'saved $NAME bytes=' + window.__pdfSize + ' ok=' + j.ok;
})()"
}

download_for "ছোট 38×19mm" "real-small.pdf"
download_for "মাঝারি 50×30mm" "real-medium.pdf"
download_for "বড় 60×40mm" "real-large.pdf"
download_for "ন্যারো 50×25mm" "real-narrow.pdf"
download_for "স্কয়ার 40×30mm" "real-square.pdf"
download_for "কাস্টম 50×25mm" "real-custom.pdf"

echo "── save as job + jobs-tab print ──"
agent-browser find text "জব সেভ করুন" click 2>&1 | head -2
sleep 2
agent-browser find text "প্রিন্ট জব" click 2>&1 | head -2
sleep 2
agent-browser snapshot -i -c 2>&1 | head -40

echo "── errors ──"
agent-browser errors 2>&1 | head -8
pkill -f "next dev" 2>/dev/null
ls -la /tmp/label-repro/real-*.pdf 2>/dev/null
echo "── PHASE2 DONE ──"
