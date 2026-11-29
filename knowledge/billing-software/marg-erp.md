---
type: Billing Software
title: Marg ERP invoice layout
description: How a Marg ERP wholesale GST invoice is laid out, and how to read its item table and totals correctly.
resource: https://margcompusoft.com
tags: [bill, layout, wholesale]
x-hisaab-implemented-in: https://github.com/NotKrish019/Hisaab/blob/main/app/parser.py
x-hisaab-tested-by: [tests/python/test_parser.py]
sources:
  - id: sample
    resource: /examples/sample-marg-invoice.md
    title: Sample Cosmetics Wholesale invoice (Marg ERP)
verified: { by: "process:hisaab-tests", at: "2026-11-29T00:00:00Z" }
---

# Layout

Marg ERP is widely used by Indian wholesalers and distributors. Its GST invoice has, from top to
bottom:[^sample]

1. **Letterhead**: supplier name, address, phone numbers, e-mail, "GST INVOICE", GSTIN.
2. **Buyer block** (left) and **invoice details** (right): invoice no. (e.g. `SC-004517`), date,
   e-way bill, vehicle no., user.
3. **Item table** with the columns:

   | S. | Qty. | Description of Goods | HSN | Rate | N.RATE | DIS | SCH | GST | Amount |
   |---|---|---|---|---|---|---|---|---|---|

   Read as: [quantity](../bill-columns/quantity.md), [item name](../bill-columns/item-name.md),
   HSN code ([skipped](../bill-columns/not-a-value.md)), [MRP](../bill-columns/mrp.md) (printed as
   "Rate"), [net rate](../bill-columns/net-rate.md), [discount %](../bill-columns/discount-percent.md),
   [scheme %](../bill-columns/scheme-percent.md), GST rate %, [amount](../bill-columns/amount.md).

4. **GST summary grid** (bottom left): rows per GST class (5, 12, 18, 28%) with columns TOTAL,
   SCH, DISC., SGST, CGST, TOT GST.
5. **Totals block** (bottom right): SUB TOTAL, 1st Discount, 2nd Discount, SGST PAYBLE,
   CGST PAYBLE, CR/DR NOTE, ROUND OFF +/-, GRAND TOTAL.
6. **Footer**: amount in words, Total Qty, terms, CASH RECEIVED, PREV.BAL., CURR BILL,
   TOTAL O/S, bank details, signature.

# Pitfalls

* The GST summary grid shares lines with the totals block. Each totals amount must be paired
  with the label printed just to its left, or grid cells get read as totals.
* Item amounts already include GST, and "Sub Total" / "1st Discount" describe the MRP value
  before discount. See [GST included in the amounts](../rules/gst-included.md).
* "PREV.BAL." and "TOTAL O/S" are the running account with the supplier, not this bill. Only
  the grand total is this bill's amount; the two account figures are read separately for
  [khata milan](../rules/khata-milan.md).
* Quantities are right-aligned against the description. See [quantity](../bill-columns/quantity.md).
* Another Marg ERP setup prints **SNO | HSN | Product | Qty | MRP | Rate | NtRate | Dis1 | GST |
  Amount**, where Rate is before GST and NtRate includes it (105.93 × 1.18 = 125.00). NtRate is the
  [net rate](../bill-columns/net-rate.md), the item amounts include GST, and the grand total comes
  after the "CASH RECEIVED / PREV.BAL / CURR.BILL / TOTAL O/S" line.

[^sample]: Sample Cosmetics Wholesale invoice (Marg ERP)
