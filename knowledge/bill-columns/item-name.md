---
type: Bill Column
title: Item name
description: The product description on a bill line, e.g. "FYC KOREAN GLASS BLEACH 270 GM".
tags: [bill, item-table]
x-hisaab-column: name
x-hisaab-priority: 60
x-hisaab-header-aliases: ["Description", "Particular", "Particulars", "Item", "Items", "Product", "Products", "Goods", "Name", "Article"]
x-hisaab-implemented-in: https://github.com/NotKrish019/Hisaab/blob/main/app/parser.py
x-hisaab-tested-by: [tests/python/test_knowledge.py, tests/python/test_parser.py]
sources:
  - id: synthetic
    resource: https://github.com/NotKrish019/Hisaab/blob/main/ml/synth/generate_bills.py
    title: Synthetic bill generator (4 layouts)
  - id: sample
    resource: /examples/sample-marg-invoice.md
    title: Sample Cosmetics Wholesale invoice (Marg ERP)
verified: { by: "process:hisaab-tests", at: "2026-11-29T00:00:00Z" }
---

# Meaning

What was bought. Headers vary: "Description of Goods" (Marg ERP), "Particulars", "Item Name",
"Product".

# Reading it from a photo

* Names are often left-aligned under a centred header and spill into the serial-number column,
  so any non-numeric text outside the value columns is treated as part of the name.
* A line with a name but no numbers continues the previous item's name (wrapped descriptions).
* Pure numbers inside the name column are not part of the name. See [quantity](quantity.md).
* OCR slips in names ("348" for "34B") are corrected later against items the shop has already
  saved.
