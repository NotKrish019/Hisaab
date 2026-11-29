---
type: Bill Column
title: Not a value column
description: Columns that hold codes or tax rates, never an amount (S.No, HSN/SAC, GST %, CGST, SGST, IGST, Disc Amt).
tags: [bill, item-table]
x-hisaab-column: ignore
x-hisaab-priority: 50
x-hisaab-header-aliases: ["S.No", "SNo", "Sr", "Sl", "HSN", "SAC", "Disc", "Discount", "CGST", "SGST", "IGST", "GST", "Tax", "%"]
x-hisaab-implemented-in: https://github.com/NotKrish019/Hisaab/blob/main/app/parser.py
x-hisaab-tested-by: [tests/python/test_knowledge.py, tests/python/test_parser.py]
verified: { by: "process:hisaab-tests", at: "2026-11-29T00:00:00Z" }
---

# Meaning

Columns the parser must not read as a quantity, rate or amount:

* **S.No / Sr / Sl**: the line's serial number.
* **HSN / SAC**: the 4 to 8 digit tax classification code (e.g. 33049990 for cosmetics). It looks
  like a large number but is never money.
* **GST %, CGST, SGST, IGST, Tax**: the tax rate or tax per line.
* **Disc / Discount** inside a longer header such as "Disc Amt": a rupee discount, not the
  [discount %](discount-percent.md).

This rule is tried before [item name](item-name.md), [quantity](quantity.md), [rate](rate.md) and
[amount](amount.md), so a header like "GST Amount" is skipped rather than read as the line amount.
