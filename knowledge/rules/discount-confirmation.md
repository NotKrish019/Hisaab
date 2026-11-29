---
type: Rule
title: Discount confirmation
description: A discount column is read as a percentage only when the bill's own arithmetic confirms it.
tags: [bill, verification, discount]
x-hisaab-implemented-in: https://github.com/NotKrish019/Hisaab/blob/main/app/parser.py
x-hisaab-tested-by: [tests/python/test_parser.py]
verified: { by: "process:hisaab-tests", at: "2026-11-29T00:00:00Z" }
---

# Rule

With `factor = (1 − DIS% / 100) × (1 − SCH% / 100)`, the [discount %](../bill-columns/discount-percent.md)
is kept when:

* the bill shows an [MRP](../bill-columns/mrp.md) and a rate: `MRP × factor ≈ rate`
  (within 1% or 6 paise), or
* it shows no MRP: `qty × rate × factor ≈ amount` (within 1% or ₹1).

Otherwise the column holds something else (often a rupee discount) and no percentage is stored.
Values over 100 are never percentages.

# Why

The same header word "Disc" means a percentage on one supplier's bill and rupees on another's.
Showing "25% off" when the bill meant ₹25 would mislead the shopkeeper; the arithmetic tells them
apart without guessing.
