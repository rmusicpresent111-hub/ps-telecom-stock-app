#!/bin/bash
# Phase 7: measure font boosting — computed font sizes of card rows in the app env.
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
  const PX = 3.7795;
  const css = (px) => \`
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
  const st = document.createElement('div');
  st.style.cssText = 'position:fixed;left:-10000px;top:0;z-index:-1;background:#ffffff;';
  const style = document.createElement('style'); style.textContent = css(PX); st.appendChild(style);
  document.body.appendChild(st);
  const el = document.createElement('div'); el.className = 'ps-label-card';
  el.style.width = Math.round(38*PX) + 'px'; el.style.height = Math.round(19*PX) + 'px';
  el.innerHTML = '<div class=\"lc-shop\">PS TELECOM</div><div class=\"lc-name\">E2E Samsung Charger 25W</div><div class=\"lc-body\"><div style=\"width:90px;height:35px;background:#333\"></div><div class=\"lc-side\"><div class=\"lc-price\">₹150</div><div class=\"lc-code\">8901234567890</div></div></div>';
  st.appendChild(el);
  const cs = (sel, props) => { const n = el.querySelector(sel); const s = getComputedStyle(n);
    return sel + ' { ' + props.map(p => p + ':' + s.getPropertyValue(p)).join(' ') + ' } rectH=' + n.getBoundingClientRect().height.toFixed(1); };
  const viewportMeta = document.querySelector('meta[name=viewport]');
  const out = [];
  out.push('viewport=' + window.innerWidth + 'x' + window.innerHeight + ' dpr=' + window.devicePixelRatio);
  out.push('viewportMeta=' + (viewportMeta ? viewportMeta.content : 'NONE'));
  out.push('html style: fontSize=' + getComputedStyle(document.documentElement).fontSize + ' lineHeight=' + getComputedStyle(document.documentElement).lineHeight + ' textSizeAdjust=' + getComputedStyle(document.documentElement).webkitTextSizeAdjust);
  out.push('body: fontSize=' + getComputedStyle(document.body).fontSize + ' lineHeight=' + getComputedStyle(document.body).lineHeight);
  out.push('card: w=' + el.offsetWidth + ' h=' + el.offsetHeight + ' scrollH=' + el.scrollHeight);
  out.push(cs('.lc-shop', ['fontSize', 'lineHeight']));
  out.push(cs('.lc-name', ['fontSize', 'lineHeight']));
  out.push(cs('.lc-body', ['fontSize']));
  out.push(cs('.lc-price', ['fontSize', 'lineHeight']));
  out.push(cs('.lc-code', ['fontSize', 'lineHeight']));
  el.remove(); st.remove();
  return out.join('\\n');
})()"

pkill -f "next dev" 2>/dev/null
echo "── PHASE7 DONE ──"
