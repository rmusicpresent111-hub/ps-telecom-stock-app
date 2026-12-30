#!/bin/bash
# e2e-v276-sheet-wide.sh — measure the PRINT sheet at true A4 viewport width.
# The hidden print iframe is 0x0 on screen; the real print engine lays out at
# 210mm. We clone the generated print HTML into a 794px (210mm@96dpi) iframe
# and measure rows/cards there — hard evidence the print path is 4×12.
set -u
cd /home/z/my-project

pkill -f "next dev" 2>/dev/null; sleep 1
NEXT_PUBLIC_SYNC_API_URL=http://127.0.0.1:9 nohup npx next dev -p 3000 > /tmp/label-repro/dev3.log 2>&1 &
for i in $(seq 1 60); do
  code=$(curl -s -o /dev/null -w "%{http_code}" http://localhost:3000 2>/dev/null)
  if [ "$code" = "200" ]; then echo "dev ready"; break; fi
  sleep 2
done
agent-browser close 2>/dev/null || true
agent-browser open http://localhost:3000/admin >/dev/null 2>&1
sleep 8

# seed (idempotent — the profile may be wiped between sessions)
agent-browser eval "
(async () => {
  function openDb(){ return new Promise((res,rej)=>{ const r=indexedDB.open('ps-telecom-offline'); r.onsuccess=()=>res(r.result); r.onerror=()=>rej(r.error); }); }
  const db = await openDb();
  const now = new Date().toISOString();
  const cat = { id:'cat-e2e-276', name:'E2E Cat 276', createdAt:now, updatedAt:now, userId:'local-owner' };
  await new Promise((res,rej)=>{ const tx=db.transaction('categories','readwrite'); tx.objectStore('categories').put(cat); tx.oncomplete=()=>res(); tx.onerror=()=>rej(tx.error); });
  const prod = { id:'prod-e2e-276', name:'E2E Medium 48UP Product', categoryId:'cat-e2e-276', quantity:99, boxNumber:'M48-1', purchasePrice:100, sellingPrice:150, lowStockThreshold:5, barcode:'8901234567890', unit:'pcs', status:'active', userId:'local-owner', createdAt:now, updatedAt:now };
  await new Promise((res,rej)=>{ const tx=db.transaction('products','readwrite'); tx.objectStore('products').put(prod); tx.oncomplete=()=>res(); tx.onerror=()=>rej(tx.error); });
  db.close();
  return 'seeded';
})()"
agent-browser reload
sleep 9

agent-browser eval "
(async () => {
  const sleep = (ms) => new Promise(r => setTimeout(r, ms));
  let nav = null;
  for (let i = 0; i < 10 && !nav; i++) { nav = Array.from(document.querySelectorAll('button, a')).find(b => (b.textContent || '').includes('লেবেল প্রিন্ট')); if (!nav) await sleep(1000); }
  if (!nav) return 'FAIL: no nav'; nav.click(); await sleep(1500);
  const inp = Array.from(document.querySelectorAll('input')).find(i => (i.getAttribute('aria-label') || '').startsWith('নাম / বারকোড'));
  if (!inp) return 'FAIL: no label search';
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
  setter.call(inp, 'Medium 48UP'); inp.dispatchEvent(new Event('input', { bubbles: true }));
  let sug = null;
  for (let i = 0; i < 10 && !sug; i++) { await sleep(1000); sug = Array.from(document.querySelectorAll('button')).find(b => (b.textContent || '').includes('E2E Medium 48UP Product') && (b.textContent || '').includes('8901234567890')); }
  if (!sug) return 'FAIL: no suggestion';
  sug.click(); await sleep(800);
  const copyInp = Array.from(document.querySelectorAll('input')).find(i => /কপি|Copies/.test(i.getAttribute('aria-label') || ''));
  if (!copyInp) return 'FAIL: no copies input';
  setter.call(copyInp, '48'); copyInp.dispatchEvent(new Event('input', { bubbles: true })); copyInp.dispatchEvent(new Event('change', { bubbles: true }));
  await sleep(400);
  const mBtn = Array.from(document.querySelectorAll('button')).find(b => /^(মাঝারি|Medium)/.test((b.textContent || '').trim()));
  if (mBtn) { mBtn.click(); await sleep(300); }
  const shBtn = Array.from(document.querySelectorAll('button')).find(b => /শিট প্রিন্ট|Sheet print/.test(b.textContent || ''));
  if (!shBtn || shBtn.disabled) return 'FAIL: sheet btn';
  shBtn.click(); await sleep(2500);
  const frames = Array.from(document.querySelectorAll('iframe')).map(f => { try { return f.contentDocument; } catch { return null; } }).filter(d => d && d.querySelector && d.querySelector('.ps-label-card'));
  if (!frames.length) return 'FAIL: no print iframe';
  const html = frames[0].documentElement.outerHTML;
  // clone into a TRUE A4-width viewport (794px = 210mm @ 96dpi)
  const probe = document.createElement('iframe');
  probe.style.cssText = 'position:fixed;left:-9999px;top:0;width:794px;height:1200px;border:0';
  document.body.appendChild(probe);
  probe.srcdoc = html;
  await sleep(1200);
  const d = probe.contentDocument;
  const pages = Array.from(d.querySelectorAll('.sheet'));
  const cards = Array.from(d.querySelectorAll('.ps-label-card'));
  const r1 = cards[0].getBoundingClientRect();
  const rows = {};
  for (const c of cards) { const t = Math.round(c.offsetTop / 10); rows[t] = (rows[t] || 0) + 1; }
  const out = JSON.stringify({ probePages: pages.length, cards: cards.length, cardPx: [Math.round(r1.width * 10) / 10, Math.round(r1.height * 10) / 10], rowCounts: Object.values(rows).join(','), row56mm: (r1.width / 3.7795).toFixed(2) + 'mm×' + (r1.height / 3.7795).toFixed(2) + 'mm' });
  probe.remove();
  return out;
})()"
pkill -f "next dev" 2>/dev/null
echo "── SHEET PROBE DONE ──"
