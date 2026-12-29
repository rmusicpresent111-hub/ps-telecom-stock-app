#!/bin/bash
# Phase 3: precise diagnostics — one download, capture toasts/console/errors/blob-poll.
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
(() => {
  try {
    const raw = localStorage.getItem('ps-telecom-store');
    const obj = raw ? JSON.parse(raw) : { state: {}, version: 0 };
    obj.state = Object.assign({}, obj.state, { hasSeenTutorial: true, language: 'bn', theme: 'dark', shopName: 'PS TELECOM' });
    localStorage.setItem('ps-telecom-store', JSON.stringify(obj));
  } catch(e) {}
  window.__errs = [];
  window.addEventListener('error', (e) => window.__errs.push('err: ' + e.message + ' @' + (e.filename||'') + ':' + e.lineno));
  window.addEventListener('unhandledrejection', (e) => window.__errs.push('rej: ' + ((e.reason && e.reason.message) || String(e.reason))));
  const orig = URL.createObjectURL.bind(URL);
  window.__blobs = [];
  URL.createObjectURL = (blob) => {
    const u = orig(blob);
    try { window.__blobs.push({ size: blob && blob.size, type: blob && blob.type, t: Date.now() }); } catch(e){}
    return u;
  };
  return 'patched';
})()"

agent-browser find text "লেবেল" click 2>&1 | head -2
sleep 2

echo "── add Samsung to batch (refs) ──"
agent-browser eval "
(() => { const inp = document.querySelector('input[placeholder*=\"খুঁজুন\"]'); if (!inp) return 'NO INPUT';
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
  setter.call(inp, 'E2E');
  inp.dispatchEvent(new Event('input', { bubbles: true }));
  return 'typed'; })()"
sleep 2
agent-browser find text "E2E Samsung Charger 25W" click 2>&1 | head -2
sleep 1.5

echo "── click SMALL size, then PDF, poll ──"
agent-browser find text "ছোট 38×19mm" click >/dev/null 2>&1
sleep 1
agent-browser find text "PDF নামাও" click 2>&1 | head -2
for i in 1 2 3 4 5 6 7 8 9 10 11 12; do
  sleep 1
  RES=$(agent-browser eval "JSON.stringify({ pdfB64: window.__pdfB64 ? window.__pdfB64.length : 0, blobs: window.__blobs, errs: window.__errs.slice(0,5) })" 2>&1)
  echo "t=${i}s $RES"
  if echo "$RES" | rg -q '"blobs":\[{'; then break; fi
done

echo "── toasts visible ──"
agent-browser eval "Array.from(document.querySelectorAll('[role=alert], [role=status], [data-sonner-toast], .sonner-toast')).map(e => e.textContent).join(' | ') || 'none'"
echo "── console ──"
agent-browser console 2>&1 | tail -15
echo "── page errors cmd ──"
agent-browser errors 2>&1 | tail -8
pkill -f "next dev" 2>/dev/null
echo "── PHASE3 DONE ──"
