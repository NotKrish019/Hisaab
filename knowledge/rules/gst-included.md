---
type: Rule
title: GST included in the amounts
description: On MRP-based bills the item amounts already include GST, so the grand total is items plus round-off and GST must not be added again.
tags: [bill, gst, totals]
x-hisaab-implemented-in: https://github.com/NotKrish019/Hisaab/blob/main/app/parser.py
x-hisaab-tested-by: [tests/python/test_parser.py, tests/js/checks.test.js]
sources:
  - id: sample
    resource: /examples/sample-marg-invoice.md
    title: Sample Cosmetics Wholesale invoice (Marg ERP)
verified: { by: "process:hisaab-tests", at: "2026-11-29T00:00:00Z" }
---

# Rule

When the [MRP](../bill-columns/mrp.md) already includes GST and the
[net rate](../bill-columns/net-rate.md) is a discount off it, every
[amount](../bill-columns/amount.md) already includes GST. Then:

```
grand total = sum of item amounts + round-off
```

The GST printed on the bill (SGST + CGST, or IGST) is recorded for the shopkeeper's reference, and
the bill is marked **GST included** so no check adds it on top.

# Worked numbers

On the sample invoice:[^sample]

| Line | Value |
|---|---|
| Sum of item amounts | 5,026.35 |
| Round off | −0.35 |
| **Grand total** | **5,026.00** |
| GST inside (SGST 383.38 + CGST 383.38) | 766.76 |
| "Sub Total" (MRP value before GST, 8,939 ÷ 1.18) | 7,575.42, not used |
| "1st Discount" (MRP total − items, 8,939 − 5,026.35) | 3,912.65, already in the net rates |

Adding the GST again would claim the shop owes ₹766.76 more; taking the discount off again
would claim ₹3,912.65 less. Both are caught by [totals reconciliation](totals-reconciliation.md).

[^sample]: Sample Cosmetics Wholesale invoice (Marg ERP)
