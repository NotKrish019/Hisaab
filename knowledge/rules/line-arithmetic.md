---
type: Rule
title: Line arithmetic
description: Each bill line obeys qty × rate ≈ amount (₹1 slack); this checks the OCR and fills a missed quantity or rate.
tags: [bill, verification]
x-hisaab-implemented-in: https://github.com/NotKrish019/Hisaab/blob/main/app/parser.py
x-hisaab-tested-by: [tests/python/test_parser.py, tests/js/checks.test.js]
verified: { by: "process:hisaab-tests", at: "2026-11-29T00:00:00Z" }
---

# Rule

For every item line, `qty × rate` equals the [amount](../bill-columns/amount.md) within ₹1
(printed rates are rounded). The [rate](../bill-columns/rate.md) here is the
[net rate](../bill-columns/net-rate.md) when one is printed.

# Uses

* **Checking the OCR**: a line that does not multiply out is flagged for the shopkeeper to compare
  with the paper bill. It may also be a real supplier error, so nothing is "corrected" silently.
* **Filling gaps**: a missed quantity is `amount ÷ rate` when that is a whole number (within 0.02);
  a missed rate is `amount ÷ qty`.
* **Without a table header**: the parser finds which numbers on a line are qty and rate by
  searching for a pair whose product is the amount.

# Examples

| Qty | Net rate | Amount | Holds |
|---|---|---|---|
| 2 | 274.45 | 548.90 | yes |
| 1 | 1647.30 | 1647.25 | yes, 5 paise of rounding |
