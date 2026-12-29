#!/bin/bash
# Phase 9: onclone position diff (ROOT CAUSE) + fix strategies S1/S2.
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

  const mkCard = () => { const el = document.createElement('div'); el.className = 'ps-label-card';
    el.style.width = Math.round(38*PX) + 'px'; el.style.height = Math.round(19*PX) + 'px';
    el.innerHTML = '<div class=\"lc-shop\">PS TELECOM</div><div class=\"lc-name\">E2E Samsung Charger 25W</div>' +
      '<div class=\"lc-body\"><img class=\"lc-img lc-bar\" src=\"' + img + '\" />' +
      '<div class=\"lc-side\"><div class=\"lc-price\">₹150</div><div class=\"lc-code\">8901234567890</div></div></div>';
    st.appendChild(el); return el; };

  const out = [];

  // ── S4: onclone diff ──
  const el1 = mkCard();
  const origRect = el1.getBoundingClientRect();
  let cloneRect = null, cloneBodyMargin = null, cloneStagePos = null, cloneHtmlCL = null;
  await window.html2canvas(el1, { scale: 3, backgroundColor: '#ffffff', logging: false,
    onclone: (doc) => {
      const cel = doc.querySelector('.ps-label-card');
      const cst = doc.querySelector('div[style*=\"-10000\"]');
      cloneRect = cel.getBoundingClientRect();
      cloneBodyMargin = getComputedStyle(doc.body).margin;
      cloneStagePos = cst ? getComputedStyle(cst).position + '@' + cst.getBoundingClientRect().top : 'NO STAGE';
      cloneHtmlCL = doc.documentElement.clientWidth;
      // where does the clone think the content starts?
      return true;
    } });
  out.push('ORIG rect: top=' + origRect.top.toFixed(2) + ' left=' + origRect.left.toFixed(2) + ' w=' + origRect.width + ' h=' + origRect.height);
  out.push('CLONE rect: top=' + cloneRect.top.toFixed(2) + ' left=' + cloneRect.left.toFixed(2) + ' w=' + cloneRect.width + ' h=' + cloneRect.height);
  out.push('CLONE bodyMargin=' + cloneBodyMargin + ' stagePos=' + cloneStagePos + ' htmlClientW=' + cloneHtmlCL + ' (orig ' + document.documentElement.clientWidth + ')');
  el1.remove();

  // ── S1: capture the WHOLE STAGE then crop the card region ──
  const el2 = mkCard();
  const big = document.createElement('div');
  big.style.cssText = 'width:' + Math.round(38*PX) + 'px;height:' + Math.round(19*PX) + 'px;position:relative;';
  st.appendChild(big); big.appendChild(el2);
  const stageCanvas = await window.html2canvas(big, { scale: 3, backgroundColor: '#ffffff', logging: false });
  const b64stage = stageCanvas.toDataURL('image/png').split(',')[1];
  await fetch('/api/e2e-save', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ name: 'fix-s1-stage-wrap.png', b64: b64stage }) });
  out.push('S1 stage-wrap canvas=' + stageCanvas.width + 'x' + stageCanvas.height + ' saved');
  big.remove(); el2.remove();

  // ── S2: explicit x/y/scrollX/scrollY options ──
  const el3 = mkCard();
  const r3 = el3.getBoundingClientRect();
  const cv3 = await window.html2canvas(el3, { scale: 3, backgroundColor: '#ffffff', logging: false,
    x: r3.left, y: r3.top + window.scrollY, scrollX: 0, scrollY: 0, width: r3.width, height: r3.height, windowWidth: document.documentElement.clientWidth, windowHeight: document.documentElement.clientHeight });
  const b64s2 = cv3.toDataURL('image/png').split(',')[1];
  await fetch('/api/e2e-save', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ name: 'fix-s2-explicit.png', b64: b64s2 }) });
  out.push('S2 explicit saved');
  el3.remove();

  st.remove();
  return out.join('\\n');
})()"

pkill -f "next dev" 2>/dev/null
ls -la /tmp/label-repro/fix-*.png 2>/dev/null
echo "── PHASE9 DONE ──"
