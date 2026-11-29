---
type: Bill Column
title: Net rate
description: What the shop actually pays per unit after discounts (printed as N.RATE).
tags: [bill, item-table, pricing]
x-hisaab-column: net_rate
x-hisaab-priority: 40
x-hisaab-header-aliases: ["N.RATE", "N RATE", "NRATE", "N/RATE", "Net Rate", "NETRATE", "N.RT", "NRT", "Net Rt", "NETRT", "NtRate", "Nt Rate", "NT.RATE", "Nett Rate"]
x-hisaab-implemented-in: https://github.com/NotKrish019/Hisaab/blob/main/app/parser.py
x-hisaab-tested-by: [tests/python/test_knowledge.py, tests/python/test_parser.py]
sources:
  - id: sample
    resource: /examples/sample-marg-invoice.md
    title: Sample Cosmetics Wholesale invoice (Marg ERP)
verified: { by: "process:hisaab-tests", at: "2026-11-29T00:00:00Z" }
---

# Meaning

The price per unit the shop pays, after the trade discount and any scheme:

```
net rate = MRP × (1 − DIS% / 100) × (1 − SCH% / 100)
```

It is the rate that multiplies with the [quantity](quantity.md) to give the
[amount](amount.md), so the parser records it as the item's rate whenever it is printed. The
"Rate" column is then the [MRP](mrp.md).[^sample]

# Examples

| MRP | DIS % | SCH % | Net rate |
|---|---|---|---|
| 499.00 | 45 | 0 | 274.45 |
| 1099.00 | 40 | 0 | 659.40 |
| 2995.00 | 45 | 0 | 1647.25, printed as 1647.3 |

Marg ERP may print the net rate rounded to one decimal, so a check allows about 1% slack.

Some Marg ERP setups print it as **NtRate** next to an MRP column and a GST-exclusive "Rate":
MRP 329, Rate 105.93, NtRate 125.00 (= 105.93 × 1.18), Amount 1,000.00 for 8 pieces. The net
rate is still what multiplies with the quantity.

[^sample]: Sample Cosmetics Wholesale invoice (Marg ERP)
