---
type: Worked Example
title: Sample Cosmetics Wholesale invoice SC-004517
description: A real Marg ERP wholesale invoice (cosmetics, 5 lines, GST included), read end to end.
tags: [bill, marg-erp, real-bill]
x-hisaab-tested-by: [tests/python/test_parser.py]
sources:
  - id: photo
    resource: A phone photo of a real supplier invoice from a cosmetics shop (kept private; not in this repository)
    title: Supplier invoice photo
verified: { by: "process:hisaab-tests", at: "2026-11-29T00:00:00Z" }
---

# The bill

A [Marg ERP](../billing-software/marg-erp.md) GST invoice from a cosmetics wholesaler to a retail
shop. The photo was taken with the bill held sideways, over a laptop keyboard. The buyer's details
are left out here.

| Field | Value |
|---|---|
| Supplier | Sample Cosmetics Wholesale (name changed) |
| GSTIN | 29ABCDE1234F1ZW (made up, but checksum-valid; see [GSTIN checksum](../rules/gstin-checksum.md)) |
| Invoice no. | SC-004517 |
| Date | 14/10/2026 |

# Item table as printed

| Qty | Description | Rate | N.RATE | DIS | SCH | GST | Amount |
|---|---|---|---|---|---|---|---|
| 2 | FYC KOREAN GLASS BLEACH 270 GM | 499.00 | 274.45 | 45.00 | 0.00 | 18.00 | 548.90 |
| 2 | FYC HYDRA BOOST BLEACH 270GM | 499.00 | 274.45 | 45.00 | 0.00 | 18.00 | 548.90 |
| 2 | FYC R GLOW POP BOBA CREAM 50GM | 1099.00 | 659.40 | 40.00 | 0.00 | 18.00 | 1318.80 |
| 1 | FYC RED WINE KIT SMALL - 50 GM - 1495 | 1750.00 | 962.50 | 45.00 | 0.00 | 18.00 | 962.50 |
| 1 | FYC WEDDING GLOW POUCH KIT | 2995.00 | 1647.3 | 45.00 | 0.00 | 18.00 | 1647.25 |

# How each part is read

* "Rate" is the [MRP](../bill-columns/mrp.md); "N.RATE" is the [net rate](../bill-columns/net-rate.md)
  the shop pays; "DIS" is the [discount %](../bill-columns/discount-percent.md):
  499 × (1 − 45%) = 274.45.
* Each [amount](../bill-columns/amount.md) is qty × net rate
  ([line arithmetic](../rules/line-arithmetic.md)): 2 × 274.45 = 548.90.
* The quantities sit hard against the descriptions (see [quantity](../bill-columns/quantity.md)).
* Totals: items 5,026.35 + round-off −0.35 = **grand total 5,026.00**, with GST 766.76 already
  included ([GST included in the amounts](../rules/gst-included.md)).
* The photo was sideways ([photo orientation](../rules/photo-orientation.md)).

# Result

Hisaab reads every field above correctly, marks the bill "GST included", and reports **high**
confidence. The layout of this invoice is reproduced in the parser tests.
