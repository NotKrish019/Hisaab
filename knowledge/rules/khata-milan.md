---
type: Rule
title: Khata milan
description: Compare the balance a supplier prints on their bill (PREV.BAL, TOTAL O/S) with the shop's own khata, and explain any gap.
tags: [ledger, reconciliation, payments]
x-hisaab-implemented-in: https://github.com/NotKrish019/Hisaab/blob/main/public/js/audit.js
x-hisaab-tested-by: [tests/js/audit.test.js, tests/python/test_learning.py]
sources:
  - id: sample
    resource: /examples/sample-marg-invoice.md
    title: Sample Cosmetics Wholesale invoice (Marg ERP)
verified: { by: "process:hisaab-tests", at: "2026-11-29T00:00:00Z" }
---

# Why

Shops and suppliers each keep their own account, and they drift apart: a UPI payment the
supplier never credited, a bill one side never entered, a payment written down twice. Most
wholesale software prints the supplier's figure on every bill, so every bill is a chance to
"milan" (match) the two accounts.[^sample]

# Reading the supplier's figure

* **PREV.BAL / Old balance / Opening balance**: what they say was owed before this bill.
* **TOTAL O/S / Outstanding / Closing balance**: what they say is owed including this bill.
* If only the outstanding is printed, the previous balance is `outstanding − this bill`.
* The bill's own figures should agree: `previous balance + this bill = outstanding`. If they
  don't, the supplier's arithmetic is flagged.

# Comparing

Your khata before the bill = the supplier's earlier bills − your payments up to the bill date.
A payment made the same day may or may not be on the bill, so either reading counts as a match.
Within ₹1:

| Result | Meaning | What Hisaab says |
|---|---|---|
| Same | The accounts agree | ✓ Matches |
| They say more | A payment they have not credited, or a bill missing in Hisaab | Names a payment of exactly that amount if there is one |
| They say less | A bill missing on their side, or one entered twice here | Names a bill of exactly that amount if there is one |
| No earlier entries | History from before the shop used Hisaab | Offers to add it as the opening balance |

# Examples

On the sample invoice, PREV.BAL 4,361 + this bill 5,026 = TOTAL O/S 9,387, so the supplier's own
figures agree. With no earlier entries in Hisaab, the 4,361 is offered as the opening balance.

Nothing in the khata is changed automatically. The shopkeeper is told what to check with the
supplier.

[^sample]: Sample Cosmetics Wholesale invoice (Marg ERP)
