---
type: Bill Column
title: MRP
description: Maximum retail price printed on the pack, the most a shop may charge a customer (GST included).
tags: [bill, item-table, pricing]
x-hisaab-column: mrp
x-hisaab-priority: 30
x-hisaab-header-aliases: ["MRP", "M.R.P", "M R P"]
x-hisaab-implemented-in: https://github.com/NotKrish019/Hisaab/blob/main/app/parser.py
x-hisaab-tested-by: [tests/python/test_knowledge.py, tests/python/test_parser.py]
sources:
  - id: legal-metrology
    resource: Legal Metrology (Packaged Commodities) Rules, 2011, Government of India
    title: Legal Metrology (Packaged Commodities) Rules, 2011
  - id: sample
    resource: /examples/sample-marg-invoice.md
    title: Sample Cosmetics Wholesale invoice (Marg ERP)
verified: { by: "process:hisaab-tests", at: "2026-11-29T00:00:00Z" }
---

# Meaning

The maximum retail price, inclusive of all taxes, that must be printed on packaged goods in
India.[^legal-metrology] For the shop it is also the selling price, so knowing it per item
shows the margin: MRP − [net rate](net-rate.md).

# On bills

* Some bills print a separate "MRP" column next to the rate.
* MRP-based wholesale bills print the MRP in the "Rate" column and the price the shop pays as
  N.RATE. See [rate](rate.md).

Hisaab stores the MRP per item when a bill shows it.

[^legal-metrology]: Legal Metrology (Packaged Commodities) Rules
