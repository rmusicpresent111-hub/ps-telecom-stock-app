#!/bin/bash
# Phase 8: variant matrix — which CSS interaction breaks the html2canvas capture?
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
  // one shared page-level <style> per variant, cards tagged v1..v9
  const mkCss = (tag, mod) => {
    let c = \`
      .card-\${tag} { box-sizing: border-box; background: #ffffff; color: #111111;
        border: 1px dotted #b9b9b9; overflow: hidden; display: flex; flex-direction: column;
        font-family: 'Noto Sans Bengali', 'Hind Siliguri', -apple-system, 'Segoe UI', Roboto, Arial, sans-serif; }
      .card-\${tag} .lc-shop { font-size: \${Math.max(7, 2.4*PX)}px; font-weight: 700; letter-spacing: .2px;
        color: #374151; padding: \${0.8*PX}px \${1.5*PX}px 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .card-\${tag} .lc-name { font-size: \${Math.max(8, 2.8*PX)}px; font-weight: 800; line-height: 1.15;
        padding: \${0.8*PX}px \${1.5*PX}px 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; flex: 0 0 auto; }
      .card-\${tag} .lc-body { flex: 1 1 auto; display: flex; align-items: center; gap: \${1*PX}px;
        padding: \${0.6*PX}px \${1.5*PX}px \${0.8*PX}px; min-height: 0; }
      .card-\${tag} .lc-img { display: block; max-width: 100%; object-fit: contain; }
      .card-\${tag} .lc-bar { height: 100%; width: 72%; }
      .card-\${tag} .lc-side { flex: 1 1 auto; min-width: 0; text-align: right; display: flex; flex-direction: column;
        justify-content: center; gap: \${0.6*PX}px; }
      .card-\${tag} .lc-price { font-size: \${Math.max(9, 3.2*PX)}px; font-weight: 800; color: #111111; white-space: nowrap; }
      .card-\${tag} .lc-code { font-family: ui-monospace, Menlo, monospace;
        font-size: \${Math.max(7, 2.2*PX)}px; color: #4b5563; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 100%; }
    \`;
    return c + (mod || '');
  };
  const mods = {
    v1: '.card-v1 .lc-shop, .card-v1 .lc-code, .card-v1 .lc-price, .card-v1 .lc-side { line-height: 1.15; }',
    v2: '.card-v2 .lc-shop, .card-v2 .lc-name, .card-v2 .lc-code { text-overflow: clip; }',
    v3: '.card-v3 .lc-shop { letter-spacing: 0; }',
    v4: '.card-v4 { display: block; } .card-v4 .lc-body { display: table; width: 100%; height: calc(100% - 31px); } .card-v4 .lc-bar, .card-v4 .lc-side { display: table-cell; vertical-align: middle; }',
    v5: '.card-v5 { font-family: Arial, sans-serif; }',
    v6: '.card-v6 { border: none; }',
    v7: '.card-v7 { border: 1px solid #b9b9b9; }',
    v8: '.card-v8 { overflow: visible; }',
    v9: '.card-v9 { line-height: normal; }',
  };
  const st = document.createElement('div');
  st.style.cssText = 'position:fixed;left:-10000px;top:0;z-index:-1;background:#ffffff;';
  document.body.appendChild(st);

  // fake barcode img
  const c = document.createElement('canvas'); c.width = 202; c.height = 88;
  const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0,0,202,88); g.fillStyle = '#111';
  let x = 8; let seed = 7;
  for (let i = 0; i < 42; i++) { seed = (seed*31+i*13) % 5 + 1; g.fillRect(x, 6, seed, 60); x += seed + 2; }
  g.font = 'bold 14px monospace'; g.fillText('901234 567890', 40, 82);
  const img = c.toDataURL('image/png');

  const out = [];
  const styleEl = document.createElement('style'); st.appendChild(styleEl);
  for (const tag of ['v0','v1','v2','v3','v4','v5','v6','v7','v8','v9']) {
    styleEl.textContent = mkCss(tag, mods[tag] || '');
    const el = document.createElement('div'); el.className = 'ps-label-card card-' + tag;
    el.style.width = Math.round(38*PX) + 'px'; el.style.height = Math.round(19*PX) + 'px';
    el.innerHTML = '<div class=\"lc-shop\">PS TELECOM</div><div class=\"lc-name\">E2E Samsung Charger 25W</div>' +
      '<div class=\"lc-body\"><img class=\"lc-img lc-bar\" src=\"' + img + '\" />' +
      '<div class=\"lc-side\"><div class=\"lc-price\">₹150</div><div class=\"lc-code\">8901234567890</div></div></div>';
    st.appendChild(el);
    const cv = await window.html2canvas(el, { scale: 3, backgroundColor: '#ffffff', logging: false });
    const b64 = cv.toDataURL('image/png').split(',')[1];
    await fetch('/api/e2e-save', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ name: 'var-' + tag + '.png', b64 }) });
    el.remove();
    out.push(tag + ' done');
  }
  st.remove();
  return out.join(', ');
})()"

pkill -f "next dev" 2>/dev/null
ls -la /tmp/label-repro/var-*.png 2>/dev/null | head
echo "── PHASE8 DONE ──"
