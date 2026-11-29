---
type: Bill Column
title: Discount %
description: Trade discount off the MRP, as a percentage (printed as DIS or Disc %).
tags: [bill, item-table, pricing, discount]
x-hisaab-column: disc_pct
x-hisaab-priority: 10
x-hisaab-match: whole-header
x-hisaab-header-aliases: ["DIS", "DISC", "Discount", "D", "DIS %", "Disc %", "Discount %", "D %", "Dis1", "Disc1", "Dis 1", "Disc 1", "Dis2"]
x-hisaab-implemented-in: https://github.com/NotKrish019/Hisaab/blob/main/app/parser.py
x-hisaab-tested-by: [tests/python/test_knowledge.py, tests/python/test_parser.py]
sources:
  - id: sample
    resource: /examples/sample-marg-invoice.md
    title: Sample Cosmetics Wholesale invoice (Marg ERP)
verified: { by: "process:hisaab-tests", at: "2026-11-29T00:00:00Z" }
---

# Meaning

The wholesaler's discount off the [MRP](mrp.md), in percent. It is how the
[net rate](net-rate.md) is reached: 499 × (1 − 45%) = 274.45.[^sample]

# Whole header only

This column is recognised only when the header is exactly one of the aliases. A header such as
"Disc Amt" is a rupee amount, not a percentage, and is skipped as
[not a value column](not-a-value.md).

# Only kept when the arithmetic agrees

A "Disc" column can hold rupees on some bills. The percentage is kept only when the bill's own
numbers confirm it. See [discount confirmation](../rules/discount-confirmation.md).

[^sample]: Sample Cosmetics Wholesale invoice (Marg ERP)
