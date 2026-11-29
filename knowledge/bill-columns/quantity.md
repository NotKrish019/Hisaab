---
type: Bill Column
title: Quantity
description: How many units of an item were bought on this bill line.
tags: [bill, item-table]
x-hisaab-column: qty
x-hisaab-priority: 70
x-hisaab-header-aliases: ["Qty", "Quantity", "Pcs", "Nos", "aty", "oty", "qly"]
x-hisaab-implemented-in: https://github.com/NotKrish019/Hisaab/blob/main/app/parser.py
x-hisaab-tested-by: [tests/python/test_knowledge.py, tests/python/test_parser.py]
sources:
  - id: sample
    resource: /examples/sample-marg-invoice.md
    title: Sample Cosmetics Wholesale invoice (Marg ERP)
  - id: synthetic
    resource: https://github.com/NotKrish019/Hisaab/blob/main/ml/synth/generate_bills.py
    title: Synthetic bill generator (4 layouts)
verified: { by: "process:hisaab-tests", at: "2026-11-29T00:00:00Z" }
---

# Meaning

The number of units on the line. With the [rate](rate.md) it gives the [amount](amount.md):
`qty × rate ≈ amount` (within ₹1 for rounding).

# Reading it from a photo

* OCR often misreads the header "Qty" as `aty`, `oty` or `qly`, so those count as aliases.
* On [Marg ERP bills](../billing-software/marg-erp.md) the quantity is printed right-aligned, hard
  against the description, so its box falls past the midpoint between the Qty and Description
  headers. A number found at the start of the description column belongs to Qty.[^sample]
* If the quantity box is missed entirely, it is worked out as `amount ÷ rate` when that comes
  to a whole number. See [line arithmetic](../rules/line-arithmetic.md).

[^sample]: Sample Cosmetics Wholesale invoice (Marg ERP)
