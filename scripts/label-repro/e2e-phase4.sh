#!/bin/bash
# Phase 4: eval-driven click with in-page polling of blobs/toasts/errors.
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
  window.addEventListener('error', (e) => window.__errs.push('err: ' + e.message));
  window.addEventListener('unhandledrejection', (e) => window.__errs.push('rej: ' + ((e.reason && e.reason.message) || String(e.reason))));
  const orig = URL.createObjectURL.bind(URL);
  window.__blobs = [];
  URL.createObjectURL = (blob) => { const u = orig(blob); try { window.__blobs.push(blob && blob.size + ':' + blob && blob.type); } catch(e){} return u; };
  return 'patched';
})()"

echo "── reload for tutorial-skip ──"
agent-browser reload
sleep 4
agent-browser wait --load networkidle --timeout 60000 2>/dev/null || sleep 8
agent-browser eval "
(() => {
  const orig2 = URL.createObjectURL.bind(URL);
  window.__errs = window.__errs || [];
  window.__blobs = [];
  return 'state screen pending';
})()"
agent-browser find text "লেবেল" click 2>&1 | head -2
sleep 2

agent-browser eval "
(() => { const inp = document.querySelector('input[placeholder*=\"খুঁজুন\"]'); if (!inp) return 'NO INPUT';
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
  setter.call(inp, 'E2E'); inp.dispatchEvent(new Event('input', { bubbles: true })); return 'typed'; })()"
sleep 2
agent-browser eval "
(() => {
  const btns = Array.from(document.querySelectorAll('button'));
  const sug = btns.find(b => (b.textContent || '').includes('E2E Samsung'));
  if (!sug) return 'NO SUGGESTION. visible buttons: ' + btns.slice(0, 14).map(b => (b.textContent||'').trim().slice(0,28)).join(' / ');
  sug.click();
  return 'clicked suggestion';
})()"
sleep 1.5

echo "── pre-click state + in-page click + poll ──"
agent-browser eval "
(async () => {
  const out = [];
  const btns = Array.from(document.querySelectorAll('button'));
  const pdfBtn = btns.find(b => (b.textContent || '').includes('PDF নামাও'));
  if (!pdfBtn) return 'NO PDF BUTTON';
  const batchRows = btns.filter(b => (b.textContent || '').includes('ব্যাচ থেকে বাদ')).length;
  out.push('pdfDisabled=' + pdfBtn.disabled + ' batchRows=' + batchRows);
  const toasts = () => Array.from(document.querySelectorAll('[data-sonner-toast], [role=alert], [role=status], [aria-live]')).map(e => (e.textContent||'').trim()).filter(Boolean);
  pdfBtn.click();
  for (let t = 1; t <= 12; t++) {
    await new Promise(r => setTimeout(r, 1000));
    out.push('t+' + t + ' blobs=[' + window.__blobs.join(',') + '] toasts=' + JSON.stringify(toasts()) + ' errs=' + JSON.stringify(window.__errs));
    if (window.__blobs.length) break;
  }
  return out.join('\n');
})()"

echo "── console tail ──"
agent-browser console 2>&1 | tail -12
pkill -f "next dev" 2>/dev/null
echo "── PHASE4 DONE ──"
