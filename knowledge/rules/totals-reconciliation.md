---
type: Rule
title: Totals reconciliation
description: Choose the reading of the totals block under which the bill adds up, and report confidence from it.
tags: [bill, verification, totals]
x-hisaab-implemented-in: https://github.com/NotKrish019/Hisaab/blob/main/app/parser.py
x-hisaab-tested-by: [tests/python/test_parser.py, tests/python/test_verify_pipeline.py, tests/js/checks.test.js]
verified: { by: "process:hisaab-tests", at: "2026-11-29T00:00:00Z" }
---

# Rule

Bills disagree on what "Sub Total" and "Discount" mean, so the parser tries readings in this
order and keeps the first that adds up (within ₹1):

1. `subtotal − discount + tax + round-off = grand total`: the bill as printed.
2. `items − discount + tax + round-off = grand total`: the printed subtotal means something else;
   the items become the subtotal.
3. `items − discount + round-off = grand total`: GST is already inside the amounts.
4. `items + round-off = grand total`: GST and the discount are both already inside.
   See [GST included in the amounts](gst-included.md).

"1st Discount" and "2nd Discount" lines add up to one discount. A "previous balance" line ends
the totals block: an old balance is never added to this bill.

# Confidence

The result feeds the confidence shown on the review screen. A bill whose lines, items and totals
all add up, read with clear OCR, is "high". A bill that does not add up is never hidden: the
shopkeeper is told which check failed and asked to compare with the paper bill.
