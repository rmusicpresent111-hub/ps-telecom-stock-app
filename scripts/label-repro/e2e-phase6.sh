#!/bin/bash
# Phase 6: BISECT — fixed-stage capture at scrollY=0 vs 400 vs absolute-stage.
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

echo "── inject + skip tutorial ──"
agent-browser eval "
(async () => {
  function openDb(){ return new Promise((res,rej)=>{ const r=indexedDB.open('ps-telecom-offline'); r.onsuccess=()=>res(r.result); r.onerror=()=>rej(r.error); }); }
  const db = await openDb();
  const cats = await new Promise((res,rej)=>{ const rq=db.transaction('categories').objectStore('categories').getAll(); rq.onsuccess=()=>res(rq.result); rq.onerror=()=>rej(rq.error); });
  const cat = cats && cats[0];
  const now = new Date().toISOString();
  const prod = { id:'prod-e2e-1', name:'E2E Samsung Charger 25W', categoryId: cat? cat.id : 'x', quantity:10, boxNumber:'B-1', purchasePrice:100, sellingPrice:150, lowStockThreshold:5, barcode:'8901234567890', unit:'pcs', status:'active', userId:'local-owner', createdAt:now, updatedAt:now };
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

echo "── run bisect capture ──"
agent-browser eval "
(async () => {
  // load html2canvas from same-origin public dir (CSP-safe)
  await new Promise((res, rej) => { const s = document.createElement('script'); s.src = '/__e2e/html2canvas.min.js'; s.onload = res; s.onerror = () => rej(new Error('h2c load fail')); document.head.appendChild(s); });
  if (!window.html2canvas) return 'html2canvas missing';

  const PX = 3.7795;
  const cardCss = (px) => \`
    .ps-label-card { box-sizing: border-box; background: #ffffff; color: #111111;
      border: 1px dotted #b9b9b9; overflow: hidden; display: flex; flex-direction: column;
      font-family: 'Noto Sans Bengali', 'Hind Siliguri', -apple-system, 'Segoe UI', Roboto, Arial, sans-serif; }
    .ps-label-card .lc-shop { font-size: \${Math.max(7, 2.4*px)}px; font-weight: 700; letter-spacing: .2px;
      color: #374151; padding: \${0.8*px}px \${1.5*px}px 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .ps-label-card .lc-name { font-size: \${Math.max(8, 2.8*px)}px; font-weight: 800; line-height: 1.15;
      padding: \${0.8*px}px \${1.5*px}px 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; flex: 0 0 auto; }
    .ps-label-card .lc-body { flex: 1 1 auto; display: flex; align-items: center; gap: \${1*px}px;
      padding: \${0.6*px}px \${1.5*px}px \${0.8*px}px; min-height: 0; }
    .ps-label-card .lc-img { display: block; max-width: 100%; object-fit: contain; }
    .ps-label-card .lc-bar { height: 100%; width: 72%; }
    .ps-label-card .lc-side { flex: 1 1 auto; min-width: 0; text-align: right; display: flex; flex-direction: column;
      justify-content: center; gap: \${0.6*px}px; }
    .ps-label-card .lc-price { font-size: \${Math.max(9, 3.2*px)}px; font-weight: 800; color: #111111; white-space: nowrap; }
    .ps-label-card .lc-code { font-family: ui-monospace, Menlo, monospace;
      font-size: \${Math.max(7, 2.2*px)}px; color: #4b5563; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 100%; }
  \`;
  // fake barcode PNG (202×88 like JsBarcode EAN13): bars + digits strip
  const mkImg = () => { const c = document.createElement('canvas'); c.width = 202; c.height = 88;
    const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0,0,202,88); g.fillStyle = '#111';
    let x = 8; let seed = 7;
    for (let i = 0; i < 42; i++) { seed = (seed*31+i*13) % 5 + 1; g.fillRect(x, 6, seed, 60); x += seed + 2; }
    g.font = 'bold 14px monospace'; g.fillText('901234 567890', 40, 82);
    return c.toDataURL('image/png'); };
  const img = mkImg();

  const makeStage = (position) => { const st = document.createElement('div');
    st.style.cssText = 'position:' + position + ';left:-10000px;top:0;z-index:-1;background:#ffffff;';
    const style = document.createElement('style'); style.textContent = cardCss(PX); st.appendChild(style);
    document.body.appendChild(st); return st; };
  const makeCard = (st) => { const el = document.createElement('div'); el.className = 'ps-label-card';
    el.style.width = Math.round(38*PX) + 'px'; el.style.height = Math.round(19*PX) + 'px';
    el.innerHTML = '<div class=\"lc-shop\">PS TELECOM</div><div class=\"lc-name\">E2E Samsung Charger 25W</div>' +
      '<div class=\"lc-body\"><img class=\"lc-img lc-bar\" src=\"' + img + '\" />' +
      '<div class=\"lc-side\"><div class=\"lc-price\">₹150</div><div class=\"lc-code\">8901234567890</div></div></div>';
    st.appendChild(el); return el; };
  const snap = async (el, name) => { const c = await window.html2canvas(el, { scale: 3, backgroundColor: '#ffffff', logging: false });
    const b64 = c.toDataURL('image/png').split(',')[1];
    await fetch('/api/e2e-save', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ name, b64 }) });
    return name + ' ok ' + c.width + 'x' + c.height; };

  const out = [];
  // layout metrics first (scrollY = 0)
  const st1 = makeStage('fixed'); const el1 = makeCard(st1);
  out.push('layout: scrollH=' + el1.scrollHeight + ' clientH=' + el1.clientHeight + ' shopRectH=' + el1.querySelector('.lc-shop').getBoundingClientRect().height.toFixed(1) + ' nameRectH=' + el1.querySelector('.lc-name').getBoundingClientRect().height.toFixed(1) + ' bodyRectH=' + el1.querySelector('.lc-body').getBoundingClientRect().height.toFixed(1));
  out.push(await snap(el1, 'diag-fixed-y0.png'));
  el1.remove(); st1.remove();

  // scroll down 400, fixed stage
  window.scrollTo(0, 400); await new Promise(r => setTimeout(r, 300));
  const st2 = makeStage('fixed'); const el2 = makeCard(st2);
  out.push('scrollY=' + window.scrollY + ' fixed stage rect.top=' + st2.getBoundingClientRect().top.toFixed(1) + ' el rect.top=' + el2.getBoundingClientRect().top.toFixed(1));
  out.push(await snap(el2, 'diag-fixed-y400.png'));
  el2.remove(); st2.remove();

  // scroll down 400, absolute stage
  const st3 = makeStage('absolute'); const el3 = makeCard(st3);
  out.push('absolute stage rect.top=' + st3.getBoundingClientRect().top.toFixed(1) + ' el rect.top=' + el3.getBoundingClientRect().top.toFixed(1));
  out.push(await snap(el3, 'diag-abs-y400.png'));
  el3.remove(); st3.remove();
  window.scrollTo(0, 0);
  return out.join('\\n');
})()"

pkill -f "next dev" 2>/dev/null
ls -la /tmp/label-repro/diag-*.png 2>/dev/null
echo "── PHASE6 DONE ──"
