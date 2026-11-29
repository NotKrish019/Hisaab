---
type: Rule
title: Oldest bill first
description: A payment to a supplier settles their oldest unpaid bill first, which gives the shop's "paid till" date.
tags: [payments, ledger]
x-hisaab-implemented-in: https://github.com/NotKrish019/Hisaab/blob/main/public/js/ledger.js
x-hisaab-tested-by: [tests/js/ledger.test.js, tests/js/pay.test.js]
verified: { by: "process:hisaab-tests", at: "2026-11-29T00:00:00Z" }
---

# Rule

Shopkeepers pay suppliers rounded lump sums ("₹10,000 this week"), not bill by bill. A payment is
applied to the supplier's bills from the oldest to the newest:

* a bill whose remaining due is covered is **cleared**;
* the next bill is **part-paid**, with the rest still due;
* newer bills **wait**;
* anything beyond the last bill is kept as **advance**.

The date of the newest cleared bill is the supplier's **paid till** date, the number a paper
bahi-khata tracks. All money is handled in whole paise, so there are no rounding errors.

# Examples

Paying ₹2,000 to a supplier with three open bills:

| Bill | Due before | Applied | Result |
|---|---|---|---|
| 20 Nov | 1,768 | 1,768 | cleared |
| 24 Nov | 2,479 | 232 | part-paid, 2,247 still due |
| 27 Nov | 5,691 | 0 | waiting |
