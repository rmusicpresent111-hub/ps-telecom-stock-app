(globalThis.TURBOPACK||(globalThis.TURBOPACK=[])).push(["object"==typeof document?document.currentScript:void 0,71689,t=>{"use strict";let e=(0,t.i(75254).default)("arrow-left",[["path",{d:"m12 19-7-7 7-7",key:"1l729n"}],["path",{d:"M19 12H5",key:"x3x0zl"}]]);t.s(["ArrowLeft",()=>e],71689)},78583,t=>{"use strict";let e=(0,t.i(75254).default)("file-text",[["path",{d:"M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z",key:"1rqfz7"}],["path",{d:"M14 2v4a2 2 0 0 0 2 2h4",key:"tnqrlb"}],["path",{d:"M10 9H8",key:"b1mrlr"}],["path",{d:"M16 13H8",key:"t4e002"}],["path",{d:"M16 17H8",key:"z1uh3a"}]]);t.s(["FileText",()=>e],78583)},40160,t=>{"use strict";let e=(0,t.i(75254).default)("download",[["path",{d:"M12 15V3",key:"m9g1x1"}],["path",{d:"M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4",key:"ih7n3h"}],["path",{d:"m7 10 5 5 5-5",key:"brsn70"}]]);t.s(["Download",()=>e],40160)},21849,t=>{"use strict";let e=(0,t.i(75254).default)("indian-rupee",[["path",{d:"M6 3h12",key:"ggurg9"}],["path",{d:"M6 8h12",key:"6g4wlu"}],["path",{d:"m6 13 8.5 8",key:"u1kupk"}],["path",{d:"M6 13h3",key:"wdp6ag"}],["path",{d:"M9 13c6.667 0 6.667-10 0-10",key:"1nkvk2"}]]);t.s(["IndianRupee",()=>e],21849)},64659,t=>{"use strict";let e=(0,t.i(75254).default)("chevron-down",[["path",{d:"m6 9 6 6 6-6",key:"qrunsl"}]]);t.s(["ChevronDown",()=>e],64659)},55900,t=>{"use strict";let e=(0,t.i(75254).default)("chevron-up",[["path",{d:"m18 15-6-6-6 6",key:"153udz"}]]);t.s(["ChevronUp",()=>e],55900)},54520,t=>{"use strict";function e(t){return String(t??"").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;")}function a(t){return"₹"+Number(t||0).toLocaleString("en-IN",{maximumFractionDigits:2})}function d(){let t=new Date,e=t=>String(t).padStart(2,"0");return`${e(t.getDate())}-${e(t.getMonth()+1)}-${t.getFullYear()} ${e(t.getHours())}:${e(t.getMinutes())}`}function r(t){let e=document.createElement("iframe");e.setAttribute("aria-hidden","true"),e.style.position="fixed",e.style.right="0",e.style.bottom="0",e.style.width="0",e.style.height="0",e.style.border="0",e.style.visibility="hidden",document.body.appendChild(e);let a=e.contentWindow,d=e.contentDocument;a&&d?(d.open(),d.write(t),d.close(),window.setTimeout(()=>{try{a.focus(),a.print()}catch{}window.setTimeout(()=>e.remove(),6e4)},300)):e.remove()}function s(t,a){return`<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<title>${e(t.title)} — ${e(t.shopName)}</title>
<style>
  * { margin: 0; padding: 0; box-sizing: border-box; }
  body { font-family: 'Noto Sans Bengali', 'Noto Sans Devanagari', -apple-system, 'Segoe UI', Roboto, Arial, sans-serif; color: #111827; padding: 28px 32px; }
  .head { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 3px solid #111827; padding-bottom: 14px; margin-bottom: 18px; }
  .brand { font-size: 22px; font-weight: 800; letter-spacing: 0.5px; }
  .brand-sub { font-size: 11px; color: #4b5563; margin-top: 2px; }
  .doc-title { font-size: 16px; font-weight: 700; text-align: right; }
  .doc-sub { font-size: 10px; color: #4b5563; text-align: right; margin-top: 3px; max-width: 340px; }
  table { width: 100%; border-collapse: collapse; margin-top: 8px; }
  th { background: #111827; color: #fff; font-size: 9.5px; text-transform: uppercase; letter-spacing: 0.4px; padding: 7px 8px; text-align: left; }
  td { font-size: 11px; padding: 7px 8px; border-bottom: 1px solid #e5e7eb; vertical-align: top; }
  tr:nth-child(even) td { background: #f9fafb; }
  .num { text-align: right; white-space: nowrap; }
  .tag { display: inline-block; font-size: 9px; font-weight: 700; padding: 2px 7px; border-radius: 999px; border: 1px solid; white-space: nowrap; }
  .tag-in  { color: #15803d; border-color: #86efac; background: #f0fdf4; }
  .tag-out { color: #c2410c; border-color: #fdba74; background: #fff7ed; }
  .tag-sell{ color: #047857; border-color: #6ee7b7; background: #ecfdf5; }
  .tag-pending { color: #a16207; border-color: #fde047; background: #fefce8; }
  .tag-approved{ color: #15803d; border-color: #86efac; background: #f0fdf4; }
  .tag-rejected{ color: #b91c1c; border-color: #fca5a5; background: #fef2f2; }
  .muted { color: #6b7280; font-size: 10px; }
  .totals { margin-top: 16px; display: flex; flex-wrap: wrap; gap: 10px; justify-content: flex-end; }
  .total-chip { border: 1px solid #d1d5db; border-radius: 8px; padding: 8px 14px; font-size: 11px; background: #f9fafb; }
  .total-chip b { display: block; font-size: 14px; margin-top: 2px; }
  .foot { margin-top: 26px; border-top: 1px solid #e5e7eb; padding-top: 8px; display: flex; justify-content: space-between; font-size: 9.5px; color: #6b7280; }
  @page { margin: 14mm; }
</style>
</head>
<body>
  <div class="head">
    <div>
      <div class="brand">${e(t.shopName)}</div>
      <div class="brand-sub">${e(t.footer)}</div>
    </div>
    <div>
      <div class="doc-title">${e(t.title)}</div>
      <div class="doc-sub">${e(t.subtitle||"")}<br>${e(d())}</div>
    </div>
  </div>
  ${a}
  <div class="foot">
    <span>${e(t.shopName)}</span>
    <span>${e(t.footer)} \xb7 ${e(d())}</span>
  </div>
</body>
</html>`}function o(t){let d="bn"===t.lang?"স্টক মুভমেন্ট রিপোর্ট":"hi"===t.lang?"स्टॉक मूवमेंट रिपोर्ट":"Stock Movement Report",o="bn"===t.lang?"ইনভেন্টরি মুভমেন্ট রিপোর্ট":"hi"===t.lang?"इन्वेंटरी मूवमेंट रिपोर्ट":"Inventory movement report",n=0===t.rows.length?`<tr><td colspan="11" style="text-align:center; padding: 24px; color:#6b7280;">—</td></tr>`:t.rows.map(d=>{let r=[];return d.supplier&&r.push(`${e(d.supplier)}`),d.referenceNo&&r.push(`#${e(d.referenceNo)}`),d.note&&r.push(`<span class="muted">“${e(d.note)}”</span>`),`<tr>
          <td>${e(d.date)}${d.time?`<br><span class="muted">${e(d.time)}</span>`:""}</td>
          <td><span class="tag tag-${d.typeClass}">${e(d.typeLabel)}</span>${d.reasonLabel?`<br><span class="muted">${e(d.reasonLabel)}</span>`:""}</td>
          <td>${e(d.productName)}${d.boxNumber?`<br><span class="muted">${e(t.headers.box)}: ${e(d.boxNumber)}</span>`:""}${d.staff?`<br><span class="muted">${e(t.headers.staff)}: ${e(d.staff)}</span>`:""}</td>
          <td class="num">${Number(d.quantity)||0}</td>
          <td class="num">${a(d.unitPrice)}</td>
          <td class="num"><b>${a(d.totalAmount)}</b></td>
          <td>${r.join("<br>")||"—"}</td>
        </tr>`}).join(""),i=t.totals&&t.totals.length>0?`<div class="totals">${t.totals.map(t=>`<div class="total-chip">${e(t.label)}<b>${e(t.value)}</b></div>`).join("")}</div>`:"",l=`
    <table>
      <thead>
        <tr>
          <th style="width:70px">${e(t.headers.date)}</th>
          <th style="width:80px">${e(t.headers.type)}</th>
          <th>${e(t.headers.product)}</th>
          <th class="num" style="width:44px">${e(t.headers.qty)}</th>
          <th class="num" style="width:70px">${e(t.headers.unit)}</th>
          <th class="num" style="width:86px">${e(t.headers.total)}</th>
          <th style="width:180px">${e(t.headers.reason)} / ${e(t.headers.ref)}</th>
        </tr>
      </thead>
      <tbody>${n}</tbody>
    </table>
    ${i}`;r(s({shopName:t.shopName,title:d,subtitle:t.filterSummary,footer:o},l))}function n(t){let a="bn"===t.lang?"স্টক অ্যাডজাস্টমেন্ট রেজিস্টার":"hi"===t.lang?"स्टॉक एडजस्टमेंट रजिस्टर":"Stock Adjustment Register",d="bn"===t.lang?"অ্যাডজাস্টমেন্ট অনুরোধ ও অনুমোদন":"hi"===t.lang?"एडजस्टमेंट अनुरोध और अनुमोदन":"Adjustment requests & approvals",o=0===t.rows.length?`<tr><td colspan="7" style="text-align:center; padding: 24px; color:#6b7280;">—</td></tr>`:t.rows.map(a=>{let d=(Number(a.difference)||0)>0?`+${a.difference}`:String(a.difference||0),r=[];return a.requestedBy&&r.push(`${e(t.headers.requestedBy)}: ${e(a.requestedBy)}`),a.decidedBy&&r.push(`${e(t.headers.decidedBy)}: ${e(a.decidedBy)}`),a.note&&r.push(`<span class="muted">“${e(a.note)}”</span>`),`<tr>
          <td>${e(a.requestedAt)}</td>
          <td>${e(a.productName)}${a.boxNumber?`<br><span class="muted">${e(t.headers.box)}: ${e(a.boxNumber)}</span>`:""}</td>
          <td class="num"><b>${Number(a.previousQty)||0} → ${Number(a.adjustedQty)||0}</b></td>
          <td class="num">${e(d)}</td>
          <td>${e(a.reason)}${r.length?`<br>${r.join("<br>")}`:""}</td>
          <td><span class="tag tag-${a.statusClass}">${e(a.statusLabel)}</span></td>
        </tr>`}).join(""),n=`
    <table>
      <thead>
        <tr>
          <th style="width:86px">${e(t.headers.date)}</th>
          <th>${e(t.headers.product)}</th>
          <th class="num" style="width:74px">${e(t.headers.change)}</th>
          <th class="num" style="width:44px">${e(t.headers.diff)}</th>
          <th>${e(t.headers.reason)} / ${e(t.headers.note)}</th>
          <th style="width:86px">${e(t.headers.status)}</th>
        </tr>
      </thead>
      <tbody>${o}</tbody>
    </table>`;r(s({shopName:t.shopName,title:a,subtitle:t.filterSummary,footer:d},n))}function i(t){let e=String(t??"");return/^\s*[=+@\t\r|/-]/.test(e)&&(e=`'${e}`),/[",\n]/.test(e)?`"${e.replace(/"/g,'""')}"`:e}function l(t,e){let a=new Blob(["\uFEFF"+e.map(t=>t.map(i).join(",")).join("\r\n")+"\r\n"],{type:"text/csv;charset=utf-8"}),d=URL.createObjectURL(a),r=document.createElement("a");r.href=d,r.download=t,document.body.appendChild(r),r.click(),r.remove(),setTimeout(()=>URL.revokeObjectURL(d),500)}t.s(["downloadInventoryCsv",()=>l,"printAdjustmentsRegister",()=>n,"printTransactionsReport",()=>o])},9694,t=>{"use strict";var e=t.i(83966),a=t.i(75225),d=t.i(85183),r=t.i(93230),s=t.i(44171),o=(0,e.generateCategoricalChart)({chartName:"BarChart",GraphicalChild:a.Bar,defaultTooltipEventType:"axis",validateTooltipEventTypes:["axis","item"],axisComponents:[{axisType:"xAxis",AxisComp:d.XAxis},{axisType:"yAxis",AxisComp:r.YAxis}],formatAxisMap:s.formatAxisMap});t.s(["BarChart",()=>o])},82458,t=>{"use strict";let e=(0,t.i(75254).default)("triangle-alert",[["path",{d:"m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3",key:"wmoenq"}],["path",{d:"M12 9v4",key:"juzpu7"}],["path",{d:"M12 17h.01",key:"p32p05"}]]);t.s(["default",()=>e])},78894,t=>{"use strict";var e=t.i(82458);t.s(["AlertTriangle",()=>e.default])},17923,28480,35956,t=>{"use strict";var e=t.i(75254);let a=(0,e.default)("chart-column",[["path",{d:"M3 3v16a2 2 0 0 0 2 2h16",key:"c24i48"}],["path",{d:"M18 17V9",key:"2bz60n"}],["path",{d:"M13 17V5",key:"1frdt8"}],["path",{d:"M8 17v-3",key:"17ska0"}]]);t.s(["BarChart3",()=>a],17923);let d=(0,e.default)("arrow-down-to-line",[["path",{d:"M12 17V3",key:"1cwfxf"}],["path",{d:"m6 11 6 6 6-6",key:"12ii2o"}],["path",{d:"M19 21H5",key:"150jfl"}]]);t.s(["ArrowDownToLine",()=>d],28480);let r=(0,e.default)("arrow-up-from-line",[["path",{d:"m18 9-6-6-6 6",key:"kcunyi"}],["path",{d:"M12 3v14",key:"7cf3v8"}],["path",{d:"M5 21h14",key:"11awu3"}]]);t.s(["ArrowUpFromLine",()=>r],35956)},28579,t=>{"use strict";let e=(0,t.i(75254).default)("boxes",[["path",{d:"M2.97 12.92A2 2 0 0 0 2 14.63v3.24a2 2 0 0 0 .97 1.71l3 1.8a2 2 0 0 0 2.06 0L12 19v-5.5l-5-3-4.03 2.42Z",key:"lc1i9w"}],["path",{d:"m7 16.5-4.74-2.85",key:"1o9zyk"}],["path",{d:"m7 16.5 5-3",key:"va8pkn"}],["path",{d:"M7 16.5v5.17",key:"jnp8gn"}],["path",{d:"M12 13.5V19l3.97 2.38a2 2 0 0 0 2.06 0l3-1.8a2 2 0 0 0 .97-1.71v-3.24a2 2 0 0 0-.97-1.71L17 10.5l-5 3Z",key:"8zsnat"}],["path",{d:"m17 16.5-5-3",key:"8arw3v"}],["path",{d:"m17 16.5 4.74-2.85",key:"8rfmw"}],["path",{d:"M17 16.5v5.17",key:"k6z78m"}],["path",{d:"M7.97 4.42A2 2 0 0 0 7 6.13v4.37l5 3 5-3V6.13a2 2 0 0 0-.97-1.71l-3-1.8a2 2 0 0 0-2.06 0l-3 1.8Z",key:"1xygjf"}],["path",{d:"M12 8 7.26 5.15",key:"1vbdud"}],["path",{d:"m12 8 4.74-2.85",key:"3rx089"}],["path",{d:"M12 13.5V8",key:"1io7kd"}]]);t.s(["Boxes",()=>e],28579)}]);