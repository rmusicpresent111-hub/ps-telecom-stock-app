#!/bin/bash
# FULL real-app E2E: boot → inject → labels screen → 3 sizes → capture real PDFs.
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
echo "── open app ──"
agent-browser open http://localhost:3000
sleep 3
agent-browser wait --load networkidle --timeout 60000 2>/dev/null || sleep 8

echo "── inject 2 products + skip tutorial ──"
agent-browser eval "
(async () => {
  function openDb(){ return new Promise((res,rej)=>{ const r=indexedDB.open('ps-telecom-offline'); r.onsuccess=()=>res(r.result); r.onerror=()=>rej(r.error); }); }
  const db = await openDb();
  const cats = await new Promise((res,rej)=>{ const rq=db.transaction('categories').objectStore('categories').getAll(); rq.onsuccess=()=>res(rq.result); rq.onerror=()=>rej(rq.error); });
  const cat = cats && cats[0];
  const now = new Date().toISOString();
  const mk = (id,name,code) => ({
    id, name, categoryId: cat? cat.id : 'cat-none',
    quantity:10, boxNumber:'B-1', purchasePrice:100, sellingPrice:150,
    lowStockThreshold:5, barcode:code, unit:'pcs', status:'active',
    userId:'local-owner', createdAt:now, updatedAt:now,
  });
  const prods = [ mk('prod-e2e-1','E2E Samsung Charger 25W','8901234567890'),
                  mk('prod-e2e-2','E2E Redmi Note 12 Pro Cover Long Name Test','PST-MY5IMGCA-3R') ];
  await new Promise((res,rej)=>{ const tx=db.transaction('products','readwrite'); const st=tx.objectStore('products'); prods.forEach(p=>st.put(p)); tx.oncomplete=()=>res(); tx.onerror=()=>rej(tx.error); });
  db.close();
  try {
    const raw = localStorage.getItem('ps-telecom-store');
    const obj = raw ? JSON.parse(raw) : { state: {}, version: 0 };
    obj.state = Object.assign({}, obj.state, { hasSeenTutorial: true, language: 'bn', theme: 'dark', shopName: 'PS TELECOM' });
    localStorage.setItem('ps-telecom-store', JSON.stringify(obj));
  } catch(e) { return 'LS ERR ' + e; }
  return 'injected 2, cat=' + (cat ? (cat.name || cat.id) : 'NONE');
})()"

echo "── reload to dashboard ──"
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
    try {
      if (blob && blob.size > 500) {
        const fr = new FileReader();
        fr.onload = () => { window.__pdfB64 = String(fr.result).split(',')[1] || ''; window.__pdfSize = blob.size; };
        fr.readAsDataURL(blob);
      }
    } catch(e){}
    return u;
  };
  return 'patched';
})()"

echo "── click labels tile ──"
agent-browser find text "লেবেল" click 2>&1 | head -3
sleep 2

echo "── labels screen (snapshot) ──"
agent-browser snapshot -i -c 2>&1 | head -55

echo "── search product ──"
agent-browser find text "প্রোডাক্ট খুঁজুন (নাম/বক্স/কোড)..." click 2>/dev/null | head -2 || true
agent-browser snapshot -i -c 2>&1 | rg -i "textbox|searchbox" | head -5
