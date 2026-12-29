#!/bin/bash
# Phase 11: test foreignObjectRendering + pure Canvas2D label rendering.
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
  await new Promise((res, rej) => { const s = document.createElement('script'); s.src = '/__e2e/html2canvas.min.js'; s.onload = res; s.onerror = () => rej(new Error('h2c load fail')); document.head.appendChild(s); });
  if (!window.html2canvas) return 'html2canvas missing';

  const PX = 3.7795;
  const st = document.createElement('div');
  st.style.cssText = 'position:fixed;left:-10000px;top:0;z-index:-1;background:#ffffff;';
  const styleEl = document.createElement('style');
  styleEl.textContent = \`
    .ps-label-card { box-sizing: border-box; background: #fff; color: #111; border: 1px dotted #b9b9b9;
      overflow: hidden; display: flex; flex-direction: column;
      font-family: 'Noto Sans Bengali', 'Hind Siliguri', Arial, sans-serif; }
    .ps-label-card .lc-shop { font-size: 9.1px; font-weight: 700; letter-spacing: .2px; color: #374151;
      padding: 3px 5.7px 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .ps-label-card .lc-name { font-size: 10.6px; font-weight: 800; line-height: 1.15; padding: 3px 5.7px 0;
      white-space: nowrap; overflow: hidden; text-overflow: ellipsis; flex: 0 0 auto; }
    .ps-label-card .lc-body { flex: 1 1 auto; display: flex; align-items: center; gap: 3.8px;
      padding: 2.3px 5.7px 3px; min-height: 0; }
    .ps-label-card .lc-img { display: block; max-width: 100%; object-fit: contain; }
    .ps-label-card .lc-bar { height: 100%; width: 72%; }
    .ps-label-card .lc-side { flex: 1 1 auto; min-width: 0; text-align: right; display: flex; flex-direction: column;
      justify-content: center; gap: 2.3px; }
    .ps-label-card .lc-price { font-size: 12.1px; font-weight: 800; white-space: nowrap; }
    .ps-label-card .lc-code { font-family: monospace; font-size: 8.3px; color: #4b5563; white-space: nowrap;
      overflow: hidden; text-overflow: ellipsis; max-width: 100%; }
  \`;
  st.appendChild(styleEl); document.body.appendChild(st);

  const c = document.createElement('canvas'); c.width = 202; c.height = 88;
  const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0,0,202,88); g.fillStyle = '#111';
  let x = 8; let seed = 7;
  for (let i = 0; i < 42; i++) { seed = (seed*31+i*13) % 5 + 1; g.fillRect(x, 6, seed, 60); x += seed + 2; }
  g.font = 'bold 14px monospace'; g.fillText('901234 567890', 40, 82);
  const img = c.toDataURL('image/png');

  const el = document.createElement('div'); el.className = 'ps-label-card';
  el.style.width = Math.round(38*PX) + 'px'; el.style.height = Math.round(19*PX) + 'px';
  el.innerHTML = '<div class=\"lc-shop\">PS TELECOM</div><div class=\"lc-name\">E2E Samsung Charger 25W</div>' +
    '<div class=\"lc-body\"><img class=\"lc-img lc-bar\" src=\"' + img + '\" />' +
    '<div class=\"lc-side\"><div class=\"lc-price\">₹150</div><div class=\"lc-code\">8901234567890</div></div></div>';
  st.appendChild(el);
  await new Promise(r => setTimeout(r, 200));

  const out = [];
  try {
    const cv1 = await window.html2canvas(el, { scale: 3, backgroundColor: '#ffffff', logging: false, foreignObjectRendering: true });
    await fetch('/api/e2e-save', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ name: 't1-foreignobject.png', b64: cv1.toDataURL('image/png').split(',')[1] }) });
    out.push('T1 foreignObject saved ' + cv1.width + 'x' + cv1.height);
  } catch (e) { out.push('T1 FAILED: ' + e.message); }

  // T2: pure Canvas2D label rendering (px units, 3x scale)
  try {
    const S = 3, W = Math.round(38*PX), H = Math.round(19*PX);
    const cv2 = document.createElement('canvas'); cv2.width = W*S; cv2.height = H*S;
    const d = cv2.getContext('2d');
    d.fillStyle = '#ffffff'; d.fillRect(0, 0, cv2.width, cv2.height);
    d.scale(S, S);
    // border (cut line)
    d.strokeStyle = '#b9b9b9'; d.setLineDash([1.5, 1.5]); d.strokeRect(0.5, 0.5, W-1, H-1); d.setLineDash([]);
    let y = 3;
    d.fillStyle = '#374151'; d.font = '700 9.1px Arial'; d.textBaseline = 'top';
    d.fillText('PS TELECOM', 5.7, y); y += 13.6;
    d.fillStyle = '#111111'; d.font = '800 10.6px Arial';
    d.fillText('E2E Samsung Charger 25W', 5.7, y); y += 12.2;
    // body: barcode img 33.5px tall, 72% wide box, contain
    const bodyTop = y + 2.3, bodyH = H - y - 5.3;
    const iw = 0.72 * (W - 11.4), ih = bodyH;
    const scale = Math.min(iw / 202, ih / 88);
    const dw = 202*scale, dh = 88*scale;
    const barcode = new Image(); barcode.src = img;
    await new Promise(r => { barcode.onload = r; if (barcode.complete) r(); });
    d.drawImage(barcode, 5.7, bodyTop + (ih - dh)/2, dw, dh);
    const sideX = W - 5.7, sideTop = bodyTop + (ih - (18.1 + 2.3 + 12.5)) / 2;
    d.fillStyle = '#111111'; d.font = '800 12.1px Arial'; d.textAlign = 'right';
    d.fillText('₹150', sideX, sideTop);
    d.fillStyle = '#4b5563'; d.font = '8.3px monospace';
    d.fillText('8901234567890', sideX, sideTop + 18.1 + 2.3);
    await fetch('/api/e2e-save', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ name: 't2-canvas.png', b64: cv2.toDataURL('image/png').split(',')[1] }) });
    out.push('T2 canvas saved ' + cv2.width + 'x' + cv2.height);
  } catch (e) { out.push('T2 FAILED: ' + e.message); }

  el.remove(); st.remove();
  return out.join('\\n');
})()"

pkill -f "next dev" 2>/dev/null
ls -la /tmp/label-repro/t1-*.png /tmp/label-repro/t2-*.png 2>/dev/null
echo "── PHASE11 DONE ──"
