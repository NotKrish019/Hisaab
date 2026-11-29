---
type: Bill Column
title: Rate
description: Price per unit. On bills that also print a net rate, "Rate" is the MRP and the net rate is what the shop pays.
tags: [bill, item-table, pricing]
x-hisaab-column: rate
x-hisaab-priority: 90
x-hisaab-header-aliases: ["Rate", "Price"]
x-hisaab-implemented-in: https://github.com/NotKrish019/Hisaab/blob/main/app/parser.py
x-hisaab-tested-by: [tests/python/test_knowledge.py, tests/python/test_parser.py]
sources:
  - id: sample
    resource: /examples/sample-marg-invoice.md
    title: Sample Cosmetics Wholesale invoice (Marg ERP)
verified: { by: "process:hisaab-tests", at: "2026-11-29T00:00:00Z" }
---

# Meaning

The price per unit that, multiplied by the [quantity](quantity.md), gives the [amount](amount.md).

# When a net rate is also printed

MRP-based wholesale bills print two price columns: "Rate" and "N.RATE". There, "Rate" is the
[MRP](mrp.md) and the [net rate](net-rate.md) is the price the shop pays. The parser then
stores the net rate as the item's rate and keeps "Rate" as the MRP.[^sample]

On the sample invoice: Rate 499.00, N.RATE 274.45, Amount 548.90 for 2 pieces
(2 × 274.45 = 548.90).

[^sample]: Sample Cosmetics Wholesale invoice (Marg ERP)
