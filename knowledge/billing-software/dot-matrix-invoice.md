---
type: Billing Software
title: Dot-matrix retail invoice
description: The wide dot-matrix "RETAIL INVOICE" many small distributors print, with RATE+GST beside RATE, SCHEME and DIS.% columns and an INVOICE VALUE total.
tags: [bill, layout, wholesale]
x-hisaab-implemented-in: https://github.com/NotKrish019/Hisaab/blob/main/app/parser.py
x-hisaab-tested-by: [tests/python/test_real_formats.py]
sources:
  - id: real-dot-matrix
    resource: A real dot-matrix retail invoice from a cosmetics distributor, photographed by the shop (kept private; not in this repository)
    title: Supplier invoice photo (dot-matrix)
verified: { by: "process:hisaab-tests", at: "2026-11-29T00:00:00Z" }
---

# Layout

Printed on continuous paper, often photographed sideways.[^real-dot-matrix]

| HSN CODE | PRODUCT NAME & PACKING | QUANTITY | M.R.P. | RATE+GST | RATE | SCHEME | DIS.% | TAX TYPE | AMOUNT |
|---|---|---|---|---|---|---|---|---|---|

Below the table: "TOTAL ITEMS : 11" with the total quantity, then a totals block: TOTAL,
LESS SCHEME, S.G.S.T., C.G.S.T., COIN ADJUSTMENT and **INVOICE VALUE**, and a GST summary line
("GST 18% 2961.61+533.06+0.00").

# How it is read

* **RATE** (before GST) multiplies with the quantity to give the AMOUNT; **RATE+GST** is the same
  rate with GST and is skipped (any header with "GST" in it is
  [not a value column](../bill-columns/not-a-value.md)).
* **SCHEME** is a per-line scheme %, but here it is *not* taken off the line amount: it is summed
  into "LESS SCHEME" below the table. A scheme % is only stored per item when the line's own
  arithmetic confirms it ([discount confirmation](../rules/discount-confirmation.md)).
* **TAX TYPE** ("GST 18%") is a text column to the right of the name; it is never part of the
  item name.
* **FREE** in the AMOUNT column is a free item worth ₹0.
* Totals: `TOTAL − LESS SCHEME + S.G.S.T. + C.G.S.T. + COIN ADJUSTMENT = INVOICE VALUE`. Dotted tax
  labels ("S.G.S.T.") are tax lines, COIN ADJUSTMENT is the round-off, and "TOTAL ITEMS" is a
  count, never money. INVOICE VALUE is often printed on the same line as "do not pay without
  authorised printed receipt": that line is still part of the totals, not the footer.
* The customer block carries the **buyer's** phone number; the supplier's own number is in the
  letterhead, sometimes written with dots ("895.000.1234").

[^real-dot-matrix]: Supplier invoice photo (dot-matrix)
