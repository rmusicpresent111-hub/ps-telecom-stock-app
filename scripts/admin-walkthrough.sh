#!/bin/bash
# Walk through every admin section, capture console errors + check for dev-jargon text.
SECTIONS=("ড্যাশবোর্ড" "ক্যাশ" "ইনভেস্ট" "স্টক / প্রোডাক্ট" "ক্রয় অর্ডার" "লেবেল প্রিন্ট" "নষ্ট স্টক" "IMEI রেজিস্ট্রি" "রিটার্ন ও এক্সচেঞ্জ" "ক্যাটাগরি ম্যানেজ" "বিল / বিক্রি" "বাকির খাতা" "পার্টি ডিটেলস" "খরচ" "এক্সট্রা ইনকাম" "স্টাফ পেমেন্ট" "রিপোর্ট" "বিল সেটিংস" "ক্লাউড সিঙ্ক")
for S in "${SECTIONS[@]}"; do
  agent-browser eval "(() => { const b=[...document.querySelectorAll('nav button')].find(x=>x.textContent.includes('$S')); if(b){b.click(); return 'ok';} return 'nav-not-found'; })()" > /dev/null 2>&1
  sleep 2.5
  ERRS=$(agent-browser console 2>/dev/null | rg -i "error|exception|uncaught" | rg -v "favicon|404" | head -3)
  JARGON=$(agent-browser get text body 2>/dev/null | rg -i "phase ?[0-9]|prd " | head -2)
  echo "=== $S ==="
  [ -n "$ERRS" ] && echo "CONSOLE: $ERRS"
  [ -n "$JARGON" ] && echo "JARGON-TEXT: $JARGON"
  [ -z "$ERRS" ] && [ -z "$JARGON" ] && echo "clean"
done
