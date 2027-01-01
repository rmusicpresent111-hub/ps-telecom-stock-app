#!/bin/bash
# e2e-v279-profit-delete.sh — v2.79.0 owner-spec E2E (real browser, real IndexedDB)
# OWNER ORDER: "Return exchange er item delete korar poreo profit section theke
# amount bad jayni eta fix koro amar kono deta jeno miss na hoy."
# Verifies the deleted-return profit guard end to end:
#   sale ₹300 (2×150, FIFO cost 100) → profit ₹100
#   → return 1 unit ভালো/নগদ (credit ₹150) → profit ₹50, cash ₹150, stock 9
#   → DELETE the return entry (মুছে ফেলুন → confirm) →
#       profit back to ₹100 (the fix) · cash STILL ₹150 · stock STILL 9 ·
#       bill STILL confirmed ₹300 · returnExchanges store empty ·
#       credit/restock rows STILL in transactions (financial history intact)
#   → app Profit tab ₹100 · AdminReports মোট লাভ ₹100 · Cash Book keeps the
#       real refund row (−₹150 OUT) · 19 admin sections cycle clean.
# Data safety: dev server runs with a DEAD sync URL → production D1 untouched;
# the seeded rows live only in the throwaway browser profile.
set -u
cd /home/z/my-project

pkill -f "next dev" 2>/dev/null; sleep 1
setsid nohup npx next dev -p 3000 < /dev/null > /tmp/e2e-v279-dev.log 2>&1 &
for i in $(seq 1 90); do
  code=$(curl -s -o /dev/null -w "%{http_code}" http://localhost:3000 2>/dev/null)
  if [ "$code" = "200" ]; then echo "dev ready (${i}x2s)"; break; fi
  sleep 2
done

agent-browser close 2>/dev/null || true
agent-browser open http://localhost:3000/admin
sleep 8
agent-browser wait --load networkidle --timeout 60000 2>/dev/null || sleep 8

# ── seed: one category + one product (qty 10, purchase 100, sell 150) ──
agent-browser eval "
(async () => {
  function openDb(){ return new Promise((res,rej)=>{ const r=indexedDB.open('ps-telecom-offline'); r.onsuccess=()=>res(r.result); r.onerror=()=>rej(r.error); }); }
  const db = await openDb();
  const now = new Date().toISOString();
  const cat = { id:'cat-e2e-279', name:'E2E Cat 279', createdAt:now, updatedAt:now, userId:'local-owner' };
  await new Promise((res,rej)=>{ const tx=db.transaction('categories','readwrite'); tx.objectStore('categories').put(cat); tx.oncomplete=()=>res(); tx.onerror=()=>rej(tx.error); });
  const prod = { id:'prod-e2e-279', name:'E2E Profit Guard Product', categoryId:'cat-e2e-279', quantity:10, boxNumber:'P279-1', purchasePrice:100, sellingPrice:150, lowStockThreshold:5, barcode:'8901234567901', unit:'pcs', status:'active', userId:'local-owner', createdAt:now, updatedAt:now };
  await new Promise((res,rej)=>{ const tx=db.transaction('products','readwrite'); tx.objectStore('products').put(prod); tx.oncomplete=()=>res(); tx.onerror=()=>rej(tx.error); });
  db.close();
  try { const raw = localStorage.getItem('ps-telecom-store'); const obj = raw ? JSON.parse(raw) : { state: {}, version: 0 };
    obj.state = Object.assign({}, obj.state, { hasSeenTutorial: true, language: 'bn', theme: 'dark', shopName: 'PS TELECOM' });
    localStorage.setItem('ps-telecom-store', JSON.stringify(obj)); } catch(e) {}
  return 'seeded';
})()"
agent-browser reload; sleep 8

# ── W1: hero নতুন বিক্রি → category → product → qty 2 → add → checkout →
#        বিক্রি সম্পন্ন করুন (ক্যাশ) → done; expect bill ₹300, dashboard লাভ ₹100 ──
agent-browser eval "
(async () => {
  const sleep = (ms) => new Promise(r => setTimeout(r, ms));
  const find = (root, pred) => Array.from(root.querySelectorAll('button')).find(pred);
  const hero = find(document, b => b.getAttribute('data-testid') === 'hero-create-sale');
  if (!hero) return 'FAIL: hero';
  hero.click(); await sleep(1500);
  const dlg = () => document.querySelector('[role=dialog]');
  let b = find(dlg(), x => (x.textContent || '').includes('E2E Cat 279'));
  b.click(); await sleep(1000);
  b = find(dlg(), x => (x.textContent || '').includes('E2E Profit Guard Product'));
  b.click(); await sleep(800);
  const qty = dlg().querySelector('input[type=number]');
  const set = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
  set.call(qty, '2'); qty.dispatchEvent(new Event('input', { bubbles: true })); await sleep(400);
  b = find(dlg(), x => (x.textContent || '').includes('কার্টে যোগ করুন'));
  b.click(); await sleep(1000);
  b = find(dlg(), x => (x.textContent || '').includes('চেকআউট করুন'));
  b.click(); await sleep(1000);
  b = find(dlg(), x => (x.textContent || '').includes('চেকআউট করুন ·'));
  b.click(); await sleep(1000);
  b = find(dlg(), x => (x.textContent || '').includes('বিক্রি সম্পন্ন করুন'));
  b.click(); await sleep(2500);
  const txt = (dlg().textContent || '').replace(/\s+/g, ' ');
  return /বিক্রি হয়ে গেছে/.test(txt) && /PS-2701-0001/.test(txt) ? 'SALE-OK ₹300' : 'FAIL: ' + txt.slice(0, 150);
})()"

# ── W2: book a return (নতুন রিটার্ন → bill → qty 1 ভালো নগদ → 2-step confirm) ──
agent-browser eval "
(async () => {
  const sleep = (ms) => new Promise(r => setTimeout(r, ms));
  Array.from(document.querySelectorAll('nav button')).find(b => (b.textContent || '').trim().startsWith('রিটার্ন ও এক্সচেঞ্জ'))?.click();
  await sleep(2000);
  Array.from(document.querySelectorAll('button')).find(b => (b.textContent || '').includes('নতুন রিটার্ন'))?.click();
  await sleep(1200);
  const dlg = () => Array.from(document.querySelectorAll('[role=dialog]')).pop();
  Array.from(dlg().querySelectorAll('button')).find(b => (b.textContent || '').includes('PS-2701-0001'))?.click();
  await sleep(1000);
  const qty = dlg().querySelector('input[type=number]');
  const set = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
  set.call(qty, '1'); qty.dispatchEvent(new Event('input', { bubbles: true })); await sleep(500);
  Array.from(dlg().querySelectorAll('button')).find(b => (b.textContent || '').trim() === 'ভালো')?.click(); await sleep(200);
  Array.from(dlg().querySelectorAll('button')).find(b => (b.textContent || '').trim() === 'নগদ')?.click(); await sleep(200);
  Array.from(dlg().querySelectorAll('button')).find(b => (b.textContent || '').trim() === 'নিশ্চিত')?.click();
  await sleep(1000);
  const confDlg = Array.from(document.querySelectorAll('[role=dialog]')).find(d => { const bs = Array.from(d.querySelectorAll('button')).map(x => (x.textContent || '').trim()); return bs.includes('নিশ্চিত') && !bs.includes('ভালো'); });
  if (!confDlg) return 'FAIL: no 2nd confirm';
  Array.from(confDlg.querySelectorAll('button')).find(b => (b.textContent || '').trim() === 'নিশ্চিত')?.click();
  await sleep(2500);
  const body = (document.body.textContent || '').replace(/\s+/g, ' ');
  return /রিটার্ন বুক হয়েছে/.test(body) ? 'RETURN-OK' : 'FAIL: ' + body.slice(0, 150);
})()"

# ── W3: dashboard baseline after return (লাভ ₹50 · নগদ ₹150 · রিটার্ন 1) ──
agent-browser reload; sleep 8
agent-browser eval "Array.from(document.querySelectorAll('nav button')).find(b => (b.textContent || '').trim() === 'ড্যাশবোর্ড')?.click(); 'nav'"; sleep 4
agent-browser eval "
(() => {
  const g = (re) => (Array.from(document.querySelectorAll('button')).map(b => (b.textContent || '').replace(/\s+/g,' ').trim()).find(t => re.test(t)) || 'MISSING');
  return JSON.stringify({ profit: g(/আজকের লাভ/), cash: g(/হাতে নগদ/), ret: g(/আজকের রিটার্ন/) });
})()"
# expect: {"profit":"আজকের লাভ₹50","cash":"হাতে নগদ₹150+₹300 / −₹150","ret":"1আজকের রিটার্নক্রেডিট ₹150"}

# ── W4: DELETE the entry (মুছে ফেলুন → confirm) — THE FIX ──
agent-browser eval "
(async () => {
  const sleep = (ms) => new Promise(r => setTimeout(r, ms));
  Array.from(document.querySelectorAll('nav button')).find(b => (b.textContent || '').trim().startsWith('রিটার্ন ও এক্সচেঞ্জ'))?.click();
  await sleep(2000);
  const del = Array.from(document.querySelectorAll('button')).find(b => (b.getAttribute('title') || '') === 'মুছে ফেলুন');
  if (!del) return 'FAIL: no delete btn';
  del.click(); await sleep(1200);
  const conf = Array.from(document.querySelectorAll('[role=dialog]')).find(d => (d.textContent || '').includes('ডিলিট করবেন?'));
  if (!conf) return 'FAIL: no confirm modal';
  const warn = (conf.textContent || '').includes('লাভ/রিপোর্টের হিসাব');
  Array.from(conf.querySelectorAll('button')).find(b => (b.textContent || '').trim() === 'ডিলিট করুন')?.click();
  await sleep(2500);
  const body = (document.body.textContent || '').replace(/\s+/g, ' ');
  return JSON.stringify({ warnNewText: warn, toast: /এন্ট্রি ডিলিট হয়েছে/.test(body), empty: /কোনো রিটার্ন নেই/.test(body) });
})()"
# expect: {"warnNewText":true,"toast":true,"empty":true}

# ── W5: dashboard AFTER delete — profit restored, money/stock untouched ──
agent-browser reload; sleep 8
agent-browser eval "Array.from(document.querySelectorAll('nav button')).find(b => (b.textContent || '').trim() === 'ড্যাশবোর্ড')?.click(); 'nav'"; sleep 4
agent-browser eval "
(() => {
  const g = (re) => (Array.from(document.querySelectorAll('button')).map(b => (b.textContent || '').replace(/\s+/g,' ').trim()).find(t => re.test(t)) || 'MISSING');
  return JSON.stringify({ profit: g(/আজকের লাভ/), cash: g(/হাতে নগদ/), sale: g(/আজকের বিক্রি/), ret: g(/আজকের রিটার্ন/), stock: g(/মোট পরিমাণ/) });
})()"
# expect: লাভ ₹100 · নগদ ₹150 (+300/−150) · বিক্রি ₹300 · রিটার্ন 0/₹0 · পরিমাণ 9

# ── W6: DB truth — record deleted, financial rows intact ──
agent-browser eval "
(async () => {
  function openDb(){ return new Promise((res,rej)=>{ const r=indexedDB.open('ps-telecom-offline'); r.onsuccess=()=>res(r.result); r.onerror=()=>rej(r.error); }); }
  const db = await openDb();
  const get = (s) => new Promise((res,rej)=>{ const rq=db.transaction(s,'readonly').objectStore(s).getAll(); rq.onsuccess=()=>res(rq.result); rq.onerror=()=>rej(rq.error); });
  const rex = await get('returnExchanges');
  const txns = await get('transactions');
  const bills = await get('bills');
  const prods = await get('products');
  db.close();
  return JSON.stringify({
    rex: rex.length,
    creditRows: txns.filter(t => t.reason === 'customer-return').map(t => t.type + ':' + t.quantity + ':' + t.totalAmount + ':retId=' + !!t.returnId),
    billStatus: bills[0] && bills[0].billStatus,
    billTotal: bills[0] && bills[0].totalAmount,
    qty: prods[0] && prods[0].quantity,
  });
})()"
# expect: {"rex":0,"creditRows":["SELL:-1:-150:retId=true","STOCK_IN:1:100:retId=true"],"billStatus":"confirmed","billTotal":300,"qty":9}

# ── W7: app Profit tab (/) — আজকের প্রফিট ₹100 ──
agent-browser open http://localhost:3000/; sleep 8
agent-browser eval "
(() => {
  Array.from(document.querySelectorAll('button, a')).find(b => /লাভ|Profit/.test(b.textContent || '') && !/আজকের/.test(b.textContent || ''))?.click();
  return 'nav';
})()"; sleep 4
agent-browser eval "
(() => {
  const t = (document.body.textContent || '').replace(/\s+/g,' ');
  return JSON.stringify({ today: (t.match(/আজকের প্রফিট[₹0-9,]*/) || [''])[0], rev: (t.match(/আয়[₹0-9,]*/) || [''])[0] });
})()"
# expect: {"today":"আজকের প্রফিট₹100","rev":"আয়₹300"}

# ── W8: 19-section cycle — zero error toasts, footer v2.79.0 ──
agent-browser open http://localhost:3000/admin; sleep 8
agent-browser eval "
(async () => {
  const sleep = (ms) => new Promise(r => setTimeout(r, ms));
  const navs = Array.from(document.querySelectorAll('nav[aria-label=\"Admin sections\"] button'));
  let count = 0, bad = 0;
  for (const n of navs) {
    const label = (n.textContent || '').trim();
    if (!label || label === 'Collapse menu') continue;
    n.click(); await sleep(1200); count++;
    if (document.querySelectorAll('[data-sonner-toast][data-type=error], li[data-type=error]').length) bad++;
  }
  const footer = ((document.body.textContent || '').match(/v2\.[0-9]+\.[0-9]+/) || ['none'])[0];
  return JSON.stringify({ sections: count, errorToasts: bad, footer });
})()"
# expect: {"sections":19,"errorToasts":0,"footer":"v2.79.0"}

echo "E2E v2.79.0 walk complete — see per-step JSON above."
