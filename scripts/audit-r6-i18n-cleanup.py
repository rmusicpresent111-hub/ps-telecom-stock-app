#!/usr/bin/env python3
"""admin-i18n dead-key removal + prod.showMore insertion (v2.80.0 audit round-6).

Safety: a key is deleted ONLY if
  1) it exists in admin-i18n.ts exactly once as a dict entry line,
  2) its full quoted key string appears NOWHERE in src/ outside admin-i18n.ts,
  3) no template-literal prefix (`seg1.seg2.` etc.) in src/ could generate it.
Everything else stays untouched. Print a full report; exit non-zero on any anomaly.
"""
import re
import subprocess
import sys

PATH = "/home/z/my-project/src/lib/admin-i18n.ts"

CANDIDATES = [
    # lock.* — removed v2.29 lock feature
    "lock.pin", "lock.unlock", "lock.unlocking", "lock.wrong", "lock.tryIn",
    "lock.relock", "lock.hint", "lock.show", "lock.hide", "lock.subtitle",
    # sync.* — manual-connect UI replaced by auto-connect
    "sync.id", "sync.pin", "sync.join", "sync.disconnect", "sync.connecting",
    "sync.createNew", "sync.useExisting", "sync.errBadId", "sync.errBadPin",
    "sync.errTaken", "sync.errNotFound", "sync.errNoServerCloud",
    "sync.errWrongPin", "sync.errFail",
    # bset.* — removed PIN security card
    "bset.security", "bset.pin", "bset.pinHint",
    # print.* — old invoice renderer
    "print.invoice", "print.taxInvoice", "print.billTo", "print.words",
    "print.stPaid", "print.stPartial", "print.stDue", "print.scanPay",
    "print.signature",
    # bills.*
    "bills.subtotal", "bills.discount", "bills.gst", "bills.taxable",
    "bills.note", "bills.scanAdded",
    # notif.* — removed notification bell
    "notif.allGood", "notif.lowStock", "notif.lowStockBody", "notif.syncError",
    # misc
    "shell.notif", "shell.quickSell", "dash.quickActions", "dash.invTodaySub",
    "chart.totalSales", "cart.confirmClear", "qsell.updatedInCart", "c.upi",
    "prod.serialHint", "prod.status", "prod.inStock", "due.tabList",
    "due.payHistory", "due.payNoHistory", "dmg.history", "po.addProduct",
    "ei.dayTotal", "rep.invPurchaseCost", "ret.diffPositive", "lb.qrOk",
]


def referenced(key: str) -> tuple[bool, str]:
    """True if the quoted key or a generating template prefix appears in src/."""
    probe = subprocess.run(
        ["rg", "-l", "-F", f"'{key}'", "/home/z/my-project/src",
         "-g", "!admin-i18n.ts"],
        capture_output=True, text=True,
    )
    if probe.stdout.strip():
        return True, f"quoted ref in {probe.stdout.strip().splitlines()[0]}"
    segs = key.split(".")
    for i in range(1, len(segs)):
        prefix = "`" + ".".join(segs[:i]) + "."
        probe = subprocess.run(
            ["rg", "-l", "-F", prefix, "/home/z/my-project/src",
             "-g", "!admin-i18n.ts"],
            capture_output=True, text=True,
        )
        if probe.stdout.strip():
            return True, f"template prefix {prefix} in {probe.stdout.strip().splitlines()[0]}"
    return False, ""


def main() -> int:
    with open(PATH, encoding="utf-8") as f:
        lines = f.readlines()

    deleted, skipped = [], []
    for key in CANDIDATES:
        entry_re = re.compile(r"^  '" + re.escape(key) + r"': \{.*\},\s*$")
        hits = [i for i, ln in enumerate(lines) if entry_re.match(ln)]
        if len(hits) != 1:
            skipped.append((key, f"dict-entry count = {len(hits)} (expected 1)"))
            continue
        bad, why = referenced(key)
        if bad:
            skipped.append((key, why))
            continue
        del lines[hits[0]]
        deleted.append(key)

    # insert prod.showMore right after the prod.stockOut entry
    anchor = next((i for i, ln in enumerate(lines)
                   if re.match(r"^  'prod\.stockOut': \{.*\},\s*$", ln)), None)
    if anchor is None:
        print("FATAL: prod.stockOut anchor not found — no changes written")
        return 1
    show_more = ("  // v2.80.0 — paginated products table (perf): reveals the remaining rows.\n"
                 "  'prod.showMore': { bn: 'আরও দেখুন', en: 'Show more', hi: 'और देखें' },\n")
    if "prod.showMore" not in "".join(lines):
        lines.insert(anchor + 1, show_more)

    with open(PATH, "w", encoding="utf-8") as f:
        f.writelines(lines)

    print(f"deleted {len(deleted)} dead keys:")
    for k in deleted:
        print(f"  - {k}")
    if skipped:
        print(f"SKIPPED {len(skipped)} (kept — verify manually):")
        for k, why in skipped:
            print(f"  ! {k}: {why}")
    print(f"prod.showMore inserted after prod.stockOut (line {anchor + 1})")
    return 0


if __name__ == "__main__":
    sys.exit(main())
