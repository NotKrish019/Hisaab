---
type: Billing Software
title: Tally invoice layout
description: How a Tally "Tax Invoice" is laid out, where the discount comes off the rate and totals are printed one line below their labels.
tags: [bill, layout, wholesale]
x-hisaab-implemented-in: https://github.com/NotKrish019/Hisaab/blob/main/app/parser.py
x-hisaab-tested-by: [tests/python/test_real_formats.py]
sources:
  - id: real-tally
    resource: A real Tally invoice from a cosmetics wholesaler, photographed by the shop (kept private; not in this repository)
    title: Supplier invoice photo (Tally)
verified: { by: "process:hisaab-tests", at: "2026-11-29T00:00:00Z" }
---

# Layout

1. **Header block**: the supplier's name, address, GSTIN/UIN, State Name, Contact, E-Mail on the
   left; "Invoice No." and "Dated" on the right, **with the values on the line below** the labels.
2. **Buyer (Bill to)** block, then the item table.
3. **Item table**, with a header printed over two lines:

   | Sl No. | Description of Goods | HSN/SAC | GST Rate | MRP/ Marginal | Quantity | Rate | per | Disc. % | Amount |
   |---|---|---|---|---|---|---|---|---|---|

   Cells carry units: MRP "299.00/pcs", Quantity "2 pcs", per "pcs".[^real-tally]
4. **Totals**: the items' sum (unlabelled), then SGST, CGST, "Less: ROUND OFF" and "Total", with
   each amount often printed a line lower than its label.
5. **Tax summary table** (Taxable Value, CGST, SGST, Total Tax Amount), then "for <Supplier>" and
   "Authorised Signatory".

# How it is read

* The **discount comes off the rate**: amount = qty × rate × (1 − Disc %), e.g.
  2 × 139.84 less 2% = 274.09. See [discount confirmation](../rules/discount-confirmation.md) and
  [line arithmetic](../rules/line-arithmetic.md).
* The **rate excludes GST**; the item amounts add up to the taxable value, and GST is added on top.
* A two-line header, a description that wraps onto a second line, totals out of line with their
  labels and a bill number under its label are handled as described in
  [reading real bill photos](../rules/reading-real-photos.md).
* "per" is the [unit](../bill-columns/unit.md) column.

[^real-tally]: Supplier invoice photo (Tally)
