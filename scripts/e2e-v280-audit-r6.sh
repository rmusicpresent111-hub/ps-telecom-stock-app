#!/bin/bash
# e2e-v280-audit-r6.sh — v2.80.0 audit round-6 E2E (real browser, real IndexedDB)
# OWNER ORDER: "full codebase chake koro bug find and fix dead code find and fix
# luphole find and fix admin panel parfomance fast eigulo koro ager kono fetures
# jena na vange , kono deta jeno missing ba missuse na hoy valo kore kheyal rekho"
#
# Covers this round's fixes end to end:
#   B1  discounted-bill return refunds the DISCOUNTED price (credit −200 on a
#       ₹300/₹100-discount/₹200-paid bill — the old code refunded ₹300)
#   B8  blended FIFO cost on return credit/restock rows
#   B5  cash book keeps a CANCELLED bill's collected cash (marked বাতিল,
#       profit 0) + delete guard refuses money-carrying bills
#   B6  due entry amount edit preserves the collected amount (paidAmount 800
#       stays 800 after editing 1000 → 500)
#   ⑬   v2.79 deleted-return profit guard still works on top of the new engine
#   ⑭   19-section cycle clean + bills search typing + footer v2.80.0
# Data safety: dev server sync URL overridden to a DEAD port via .env.local →
# production D1 untouched; seeded rows live only in the throwaway browser profile.
set -u
cd /home/z/my-project

pkill -f "next dev" 2>/dev/null; sleep 1
setsid nohup npx next dev -p 3000 < /dev/null > /tmp/e2e-v280-dev.log 2>&1 &
for i in $(seq 1 90); do
  code=$(curl -s -o /dev/null -w "%{http_code}" http://localhost:3000 2>/dev/null)
  if [ "$code" = "200" ]; then echo "dev ready (${i}x2s)"; break; fi
  sleep 2
done

agent-browser close 2>/dev/null || true
agent-browser open http://localhost:3000/admin
sleep 8
agent-browser wait --load networkidle --timeout 60000 2>/dev/null || sleep 8

# ── W0: seed — one category + one product + 3 faithful bill fixtures
#        (A discounted ₹300→₹200, B plain ₹300, C plain ₹150) + a due entry
#        (amount 1000, collected 800) ──
agent-browser eval "
(async () => {
  function openDb(){ return new Promise((res,rej)=>{ const r=indexedDB.open('ps-telecom-offline'); r.onsuccess=()=>res(r.result); r.onerror=()=>rej(r.error); }); }
  const db = await openDb();
  const put = (s, v) => new Promise((res,rej)=>{ const tx=db.transaction(s,'readwrite'); tx.objectStore(s).put(v); tx.oncomplete=()=>res(); tx.onerror=()=>rej(tx.error); });
  const now = new Date().toISOString();
  const d = new Date();
  const today = d.getFullYear() + '-' + String(d.getMonth()+1).padStart(2,'0') + '-' + String(d.getDate()).padStart(2,'0');
  const U = 'local-owner';
  await put('categories', { id:'cat-e2e-280', name:'E2E Cat 280', createdAt:now, updatedAt:now, userId:U });
  const prod = { id:'prod-e2e-280', name:'E2E Audit Product', categoryId:'cat-e2e-280', quantity:5, boxNumber:'P280-1', purchasePrice:100, sellingPrice:150, lowStockThreshold:5, barcode:'8901234567999', unit:'pcs', status:'active', userId:U, createdAt:now, updatedAt:now };
  await put('products', prod);
  const mkBill = (id, num, qty, disc) => ({
    id, userId:U, billNumber:num, invoiceNumber:'PS-' + today.slice(2).replaceAll('-','') + '-000' + num.slice(-1), orderId:'880000000' + num.slice(-1),
    customerName:'Walk-in Customer', customerMobile:'',
    items:[{ productId:'prod-e2e-280', name:'E2E Audit Product', quantity:qty, unitPrice:150, total:qty*150 }],
    subtotal:qty*150, discountValue:disc, discountType:'amount', discountAmount:disc, gstEnabled:false, gstRate:0,
    total:qty*150-disc, paymentMethod:'cash', paidAmount:qty*150-disc, dueAmount:0,
    transactionId:'txn-'+id, transactionIds:['txn-'+id], billStatus:'confirmed',
    date:today, createdAt:now, updatedAt:now, _synced:Date.now(), _dirty:Date.now()
  });
  const mkTxn = (id, qty, rev) => ({
    id, productId:'prod-e2e-280', type:'SELL', quantity:qty, unitPrice:150, totalAmount:rev,
    date:today, userId:U, createdAt:now, updatedAt:now,
    product:{ id:'prod-e2e-280', name:'E2E Audit Product', purchasePrice:100, sellingPrice:150 },
    _synced:Date.now(), _dirty:Date.now()
  });
  // A: 2 sold, ₹100 discount → customer paid ₹200 (SELL restated to 200, v2.54)
  await put('bills', mkBill('bill-e2e-a', 'PS-2701-0001', 2, 100));
  await put('transactions', mkTxn('txn-bill-e2e-a', 2, 200));
  // B: 2 sold, no discount → ₹300
  await put('bills', mkBill('bill-e2e-b', 'PS-2701-0002', 2, 0));
  await put('transactions', mkTxn('txn-bill-e2e-b', 2, 300));
  // C: 1 sold, no discount → ₹150 (will be cancelled in W6)
  await put('bills', mkBill('bill-e2e-c', 'PS-2701-0003', 1, 0));
  await put('transactions', mkTxn('txn-bill-e2e-c', 1, 150));
  // B6 fixture: due entry amount 1000, collected 800 (ledger row present)
  await put('dueEntries', { id:'due-e2e-1', userId:U, customerName:'E2E Due Customer', customerMobile:'', customerPhotoDataUrl:'', productName:'E2E Audit Product', productPhotoDataUrl:'', amount:1000, paidAmount:800, duePayments:[{ id:'dp-e2e-1', amount:800, at:now, method:'cash' }], schedule:[], note:'', date:today, createdAt:now, updatedAt:now, _synced:Date.now(), _dirty:Date.now() });
  db.close();
  try { const raw = localStorage.getItem('ps-telecom-store'); const obj = raw ? JSON.parse(raw) : { state: {}, version: 0 };
    obj.state = Object.assign({}, obj.state, { hasSeenTutorial: true, language: 'bn', theme: 'dark', shopName: 'PS TELECOM' });
    localStorage.setItem('ps-telecom-store', JSON.stringify(obj)); } catch(e) {}
  return 'seeded qty=5 bills=3 due=1';
})()"
agent-browser reload; sleep 8

# ── W2 (B1+B8): REAL UI return of BOTH units of the discounted bill A
#      (নতুন রিটার্ন → PS-2701-0001 → qty 2 → ভালো → নগদ → নিশ্চিত ×2)
#      EXPECT credit −200 (discounted basis; old code gave −300), cash −200 ──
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
  set.call(qty, '2'); qty.dispatchEvent(new Event('input', { bubbles: true })); await sleep(500);
  Array.from(dlg().querySelectorAll('button')).find(b => (b.textContent || '').trim() === 'ভালো')?.click(); await sleep(200);
  Array.from(dlg().querySelectorAll('button')).find(b => (b.textContent || '').trim() === 'নগদ')?.click(); await sleep(200);
  Array.from(dlg().querySelectorAll('button')).find(b => (b.textContent || '').trim() === 'নিশ্চিত')?.click();
  await sleep(1000);
  const confDlg = Array.from(document.querySelectorAll('[role=dialog]')).find(d => { const bs = Array.from(d.querySelectorAll('button')).map(x => (x.textContent || '').trim()); return bs.includes('নিশ্চিত') && !bs.includes('ভালো'); });
  if (!confDlg) return 'FAIL: no 2nd confirm';
  Array.from(confDlg.querySelectorAll('button')).find(b => (b.textContent || '').trim() === 'নিশ্চিত')?.click();
  await sleep(2500);
  const body = (document.body.textContent || '').replace(/\s+/g, ' ');
  return /রিটার্ন বুক হয়েছে/.test(body) ? 'RETURN-A-OK' : 'FAIL: ' + body.slice(0, 150);
})()"

agent-browser eval "
(async () => {
  function openDb(){ return new Promise((res,rej)=>{ const r=indexedDB.open('ps-telecom-offline'); r.onsuccess=()=>res(r.result); r.onerror=()=>rej(r.error); }); }
  const db = await openDb();
  const get = (s) => new Promise((res,rej)=>{ const rq=db.transaction(s,'readonly').objectStore(s).getAll(); rq.onsuccess=()=>res(rq.result); rq.onerror=()=>rej(rq.error); });
  const txns = await get('transactions');
  const prods = await get('products');
  const rex = await get('returnExchanges');
  db.close();
  const credit = txns.find(t => t.reason === 'customer-return');
  const restock = txns.find(t => t.type === 'STOCK_IN' && t.referenceNo === (rex[0] || {}).number);
  return JSON.stringify({
    creditAmt: credit && credit.totalAmount,
    creditCashOut: credit && credit.returnCashOut,
    restockAmt: restock && restock.totalAmount,
    rex: rex.length, refundTotal: rex[0] && rex[0].refundTotal,
    qty: prods.find(p => p.id === 'prod-e2e-280').quantity
  });
})()"
# expect: {"creditAmt":-200,"creditCashOut":200,"restockAmt":200,"rex":1,"refundTotal":200,"qty":7}

# ── W3: dashboard baseline after the discounted return ──
agent-browser reload; sleep 8
agent-browser eval "Array.from(document.querySelectorAll('nav button')).find(b => (b.textContent || '').trim() === 'ড্যাশবোর্ড')?.click(); 'nav'"; sleep 4
agent-browser eval "
(() => {
  const g = (re) => (Array.from(document.querySelectorAll('button')).map(b => (b.textContent || '').replace(/\s+/g,' ').trim()).find(t => re.test(t)) || 'MISSING');
  return JSON.stringify({ sale: g(/আজকের বিক্রি/), profit: g(/আজকের লাভ/), cash: g(/হাতে নগদ/), ret: g(/আজকের রিটার্ন/) });
})()"
# expect: বিক্রি ₹450 · লাভ ₹150 · নগদ ₹450 (+650/−200) · রিটার্ন 1/ক্রেডিট ₹200

# ── W4 (⑬ pre-state): REAL UI return of 1 unit of plain bill B → profit 100 ──
agent-browser eval "
(async () => {
  const sleep = (ms) => new Promise(r => setTimeout(r, ms));
  Array.from(document.querySelectorAll('nav button')).find(b => (b.textContent || '').trim().startsWith('রিটার্ন ও এক্সচেঞ্জ'))?.click();
  await sleep(2000);
  Array.from(document.querySelectorAll('button')).find(b => (b.textContent || '').includes('নতুন রিটার্ন'))?.click();
  await sleep(1200);
  const dlg = () => Array.from(document.querySelectorAll('[role=dialog]')).pop();
  Array.from(dlg().querySelectorAll('button')).find(b => (b.textContent || '').includes('PS-2701-0002'))?.click();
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
  return /রিটার্ন বুক হয়েছে/.test((document.body.textContent || '')) ? 'RETURN-B-OK' : 'FAIL';
})()"
agent-browser reload; sleep 8
agent-browser eval "Array.from(document.querySelectorAll('nav button')).find(b => (b.textContent || '').trim() === 'ড্যাশবোর্ড')?.click(); 'nav'"; sleep 4
agent-browser eval "
(() => {
  const g = (re) => (Array.from(document.querySelectorAll('button')).map(b => (b.textContent || '').replace(/\s+/g,' ').trim()).find(t => re.test(t)) || 'MISSING');
  return JSON.stringify({ profit: g(/আজকের লাভ/), cash: g(/হাতে নগদ/) });
})()"
# expect: লাভ ₹100 (150 − 50 credit) · নগদ ₹300 (450 − 150 refund)

# ── W5 (⑬ regression): DELETE return B → profit BACK to 150, cash stays 300 ──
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
  Array.from(conf.querySelectorAll('button')).find(b => (b.textContent || '').trim() === 'ডিলিট করুন')?.click();
  await sleep(2500);
  const body = (document.body.textContent || '').replace(/\s+/g, ' ');
  return JSON.stringify({ toast: /এন্ট্রি ডিলিট হয়েছে/.test(body), oneLeft: /PS-2701-0001/.test(body) });
})()"
agent-browser reload; sleep 8
agent-browser eval "Array.from(document.querySelectorAll('nav button')).find(b => (b.textContent || '').trim() === 'ড্যাশবোর্ড')?.click(); 'nav'"; sleep 4
agent-browser eval "
(() => {
  const g = (re) => (Array.from(document.querySelectorAll('button')).map(b => (b.textContent || '').replace(/\s+/g,' ').trim()).find(t => re.test(t)) || 'MISSING');
  return JSON.stringify({ profit: g(/আজকের লাভ/), cash: g(/হাতে নগদ/), stock: g(/মোট পরিমাণ/) });
})()"
# expect: লাভ ₹150 (restored) · নগদ STILL ₹300 · পরিমাণ STILL 8

# ── W6 (B5a): REAL UI cancel of bill C (collected ₹150) ──
agent-browser eval "
(async () => {
  const sleep = (ms) => new Promise(r => setTimeout(r, ms));
  Array.from(document.querySelectorAll('nav button')).find(b => (b.textContent || '').trim().startsWith('বিল / বিক্রি'))?.click();
  await sleep(2000);
  const row = Array.from(document.querySelectorAll('tr')).find(tr => (tr.textContent || '').includes('PS-2701-0003'));
  if (!row) return 'FAIL: row not found';
  const btn = row.querySelector('button[title=\"বাতিল\"]');
  if (!btn) return 'FAIL: no cancel btn';
  btn.click(); await sleep(1200);
  const dlg = Array.from(document.querySelectorAll('[role=dialog]')).pop();
  if (!dlg || !(dlg.textContent || '').includes('বিল বাতিল')) return 'FAIL: no cancel modal';
  Array.from(dlg.querySelectorAll('button')).find(b => (b.textContent || '').trim() === 'নিশ্চিত')?.click();
  await sleep(2500);
  return /বাতিল হয়েছে|বিল বাতিল/.test((document.body.textContent || '')) ? 'CANCEL-OK' : 'FAIL: no toast';
})()"

# ── W7 (B5a): cash book KEEPS the cancelled bill's ₹150 (বাতিল marker) ──
agent-browser eval "Array.from(document.querySelectorAll('nav button')).find(b => (b.textContent || '').trim() === 'ক্যাশ')?.click(); 'nav'"; sleep 5
agent-browser eval "
(() => {
  const t = (document.body.textContent || '').replace(/\s+/g, ' ');
  return JSON.stringify({
    cancelledMarked: /PS-2701-0003 · Walk-in Customer · বাতিল/.test(t),
    has150: /₹150/.test(t),
    aRow: /PS-2701-0001 · Walk-in Customer/.test(t)
  });
})()"
# expect: {"cancelledMarked":true,"has150":true,"aRow":true}

# ── W8 (B5b): delete guard — money-carrying bill C refuses to delete ──
agent-browser eval "
(async () => {
  const sleep = (ms) => new Promise(r => setTimeout(r, ms));
  Array.from(document.querySelectorAll('nav button')).find(b => (b.textContent || '').trim().startsWith('বিল / বিক্রি'))?.click();
  await sleep(2000);
  const row = Array.from(document.querySelectorAll('tr')).find(tr => (tr.textContent || '').includes('PS-2701-0003'));
  if (!row) return 'FAIL: row not found';
  const btn = row.querySelector('button[title=\"মুছুন\"]');
  if (!btn) return 'FAIL: no delete btn';
  btn.click(); await sleep(1000);
  const dlg = Array.from(document.querySelectorAll('[role=dialog]')).pop();
  Array.from(dlg.querySelectorAll('button')).find(b => (b.textContent || '').trim() === 'মুছুন')?.click();
  await sleep(2000);
  const t = (document.body.textContent || '').replace(/\s+/g, ' ');
  return JSON.stringify({ guardToast: /CANCEL korun/.test(t), toastText: (t.match(/Ei bill e taka[^\"]*oung/) || (t.match(/Ei bill e taka[^|]{0,120}/) || [''])[0]) });
})()"
agent-browser eval "
(async () => {
  function openDb(){ return new Promise((res,rej)=>{ const r=indexedDB.open('ps-telecom-offline'); r.onsuccess=()=>res(r.result); r.onerror=()=>rej(r.error); }); }
  const db = await openDb();
  const bills = await new Promise((res,rej)=>{ const rq=db.transaction('bills','readonly').objectStore('bills').getAll(); rq.onsuccess=()=>res(rq.result); rq.onerror=()=>rej(rq.error); });
  db.close();
  return JSON.stringify({ billCount: bills.length, cStillThere: bills.some(b => b.id === 'bill-e2e-c') });
})()"
# expect: {"billCount":3,"cStillThere":true} + guardToast true

# ── W9 (B6): due entry amount edit 1000 → 500 keeps collected 800 ──
agent-browser eval "
(async () => {
  const sleep = (ms) => new Promise(r => setTimeout(r, ms));
  Array.from(document.querySelectorAll('nav button')).find(b => (b.textContent || '').trim().startsWith('বাকির খাতা'))?.click();
  await sleep(2000);
  // entries render as CARDS (not table rows) - use the card edit button
  const btn = Array.from(document.querySelectorAll('button[aria-label=\"এডিট\"]'))[0];
  if (!btn) return 'FAIL: no edit btn';
  btn.click(); await sleep(1200);
  const dlg = Array.from(document.querySelectorAll('[role=dialog]')).pop();
  if (!dlg) return 'FAIL: no edit modal';
  const amount = Array.from(dlg.querySelectorAll('input')).find(i => (i.type === 'number' || i.inputMode === 'numeric'));
  const set = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
  set.call(amount, '500'); amount.dispatchEvent(new Event('input', { bubbles: true })); await sleep(400);
  Array.from(dlg.querySelectorAll('button')).find(b => (b.textContent || '').trim() === 'সেভ')?.click();
  await sleep(2000);
  return 'DUE-EDIT-DONE';
})()"
agent-browser eval "
(async () => {
  function openDb(){ return new Promise((res,rej)=>{ const r=indexedDB.open('ps-telecom-offline'); r.onsuccess=()=>res(r.result); r.onerror=()=>rej(r.error); }); }
  const db = await openDb();
  const dues = await new Promise((res,rej)=>{ const rq=db.transaction('dueEntries','readonly').objectStore('dueEntries').getAll(); rq.onsuccess=()=>res(rq.result); rq.onerror=()=>rej(rq.error); });
  db.close();
  const e = dues.find(x => x.id === 'due-e2e-1') || {};
  return JSON.stringify({ amount: e.amount, paidAmount: e.paidAmount, ledger: (e.duePayments || []).map(p => p.amount) });
})()"
# expect: {"amount":500,"paidAmount":800,"ledger":[800]}  (old code stored paidAmount 500)

# ── W10: bills search typing still filters (debounced fetch path) ──
agent-browser eval "
(async () => {
  const sleep = (ms) => new Promise(r => setTimeout(r, ms));
  Array.from(document.querySelectorAll('nav button')).find(b => (b.textContent || '').trim().startsWith('বিল / বিক্রি'))?.click();
  await sleep(2000);
  const input = document.querySelector('input[placeholder]');
  const set = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
  const ph = input && input.placeholder;
  set.call(input, '0002'); input.dispatchEvent(new Event('input', { bubbles: true }));
  await sleep(900);
  const t = (document.body.textContent || '').replace(/\s+/g, ' ');
  return JSON.stringify({ placeholder: ph, has0002: /PS-2701-0002/.test(t), has0003: /PS-2701-0003/.test(t) });
})()"
# expect: has0002 true, has0003 false (search filters), no error toast

# ── W11: 19-section cycle — zero error toasts, footer v2.80.0 ──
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
# expect: {"sections":19,"errorToasts":0,"footer":"v2.80.0"}

# ── W12: DB truth — every financial row accounted for ──
agent-browser eval "
(async () => {
  function openDb(){ return new Promise((res,rej)=>{ const r=indexedDB.open('ps-telecom-offline'); r.onsuccess=()=>res(r.result); r.onerror=()=>rej(r.error); }); }
  const db = await openDb();
  const get = (s) => new Promise((res,rej)=>{ const rq=db.transaction(s,'readonly').objectStore(s).getAll(); rq.onsuccess=()=>res(rq.result); rq.onerror=()=>rej(rq.error); });
  const txns = await get('transactions');
  const prods = await get('products');
  const bills = await get('bills');
  const rex = await get('returnExchanges');
  db.close();
  return JSON.stringify({
    credits: txns.filter(t => t.reason === 'customer-return').map(t => t.totalAmount + (t.returnId && !rex.some(r => r.id === t.returnId) ? '(orphaned)' : '')),
    restocks: txns.filter(t => t.type === 'STOCK_IN').map(t => t.totalAmount),
    cStatus: (bills.find(b => b.id === 'bill-e2e-c') || {}).billStatus,
    aPaid: (bills.find(b => b.id === 'bill-e2e-a') || {}).paidAmount,
    rex: rex.length,
    qty: (prods.find(p => p.id === 'prod-e2e-280') || {}).quantity
  });
})()"
# expect: credits ["-200"] (A live), restocks ["200","100"] (A + C cancel),
#         cStatus "cancelled", aPaid 200, rex 1, qty 9

echo "E2E v2.80.0 audit round-6 walk complete — see per-step JSON above."
