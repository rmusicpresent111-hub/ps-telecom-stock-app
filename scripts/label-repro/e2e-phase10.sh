#!/bin/bash
# Phase 10: verify FULL-PAGE stage capture (print.ts technique) is clean in app env.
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
    .a4page { background: #fff; width: 794px; min-height: 1123px; padding: 38px; display: flex; flex-wrap: wrap;
      gap: 8px; align-content: flex-start; }
    .ruler { position: absolute; left: 0; top: 0; width: 4px; background: linear-gradient(#f00 0 2px, transparent 2px 16px); height: 1123px; }
  \`;
  st.appendChild(styleEl); document.body.appendChild(st);

  const c = document.createElement('canvas'); c.width = 202; c.height = 88;
  const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0,0,202,88); g.fillStyle = '#111';
  let x = 8; let seed = 7;
  for (let i = 0; i < 42; i++) { seed = (seed*31+i*13) % 5 + 1; g.fillRect(x, 6, seed, 60); x += seed + 2; }
  g.font = 'bold 14px monospace'; g.fillText('901234 567890', 40, 82);
  const img = c.toDataURL('image/png');

  const mkCard = () => { const el = document.createElement('div'); el.className = 'ps-label-card';
    el.style.width = Math.round(38*PX) + 'px'; el.style.height = Math.round(19*PX) + 'px';
    el.innerHTML = '<div class=\"lc-shop\">PS TELECOM</div><div class=\"lc-name\">E2E Samsung Charger 25W</div>' +
      '<div class=\"lc-body\"><img class=\"lc-img lc-bar\" src=\"' + img + '\" />' +
      '<div class=\"lc-side\"><div class=\"lc-price\">₹150</div><div class=\"lc-code\">8901234567890</div></div></div>';
    return el; };

  // A4 page stage: 24 small cards in flex grid + ruler
  const page = document.createElement('div'); page.className = 'a4page';
  page.style.position = 'relative';
  for (let i = 0; i < 24; i++) page.appendChild(mkCard());
  st.appendChild(page);

  const cv = await window.html2canvas(page, { scale: 2, backgroundColor: '#ffffff', logging: false });
  const b64 = cv.toDataURL('image/png').split(',')[1];
  await fetch('/api/e2e-save', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ name: 'fix-a4-stage.png', b64 }) });

  // ALSO: crop ONE card region from the big canvas → per-card crop test
  const first = page.querySelector('.ps-label-card');
  const r = first.getBoundingClientRect();
  const pageRect = page.getBoundingClientRect();
  const sx = (r.left - pageRect.left) * 2, sy = (r.top - pageRect.top) * 2;
  const crop = document.createElement('canvas');
  crop.width = Math.round(r.width * 2); crop.height = Math.round(r.height * 2);
  crop.getContext('2d').drawImage(cv, sx, sy, crop.width, crop.height, 0, 0, crop.width, crop.height);
  const b64c = crop.toDataURL('image/png').split(',')[1];
  await fetch('/api/e2e-save', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ name: 'fix-a4-crop.png', b64: b64c }) });

  st.remove();
  return 'a4 stage=' + cv.width + 'x' + cv.height + ' cardRectTop=' + (r.top - pageRect.top).toFixed(1) + ' saved both';
})()"

pkill -f "next dev" 2>/dev/null
ls -la /tmp/label-repro/fix-a4-*.png 2>/dev/null
echo "── PHASE10 DONE ──"
