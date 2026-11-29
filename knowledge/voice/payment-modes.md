---
type: Vocabulary
title: Spoken payment modes
description: How a shopkeeper says whether a supplier was paid in cash, by UPI, by cheque or by bank transfer.
tags: [voice, hindi, payments]
x-hisaab-implemented-in: https://github.com/NotKrish019/Hisaab/blob/main/public/js/intent.js
x-hisaab-tested-by: [tests/js/knowledge.test.js, tests/js/intent.test.js]
verified: { by: "process:hisaab-tests", at: "2026-11-29T00:00:00Z" }
---

# Rules

* **Cash**: cash, *nakad* (and spellings nakd, nagad, naqad), *haath mein* (by hand).
* **UPI**: UPI, QR, scan, online, or the name of a [UPI app](upi-apps.md).
* **Cheque**: cheque, check.
* **Bank transfer**: NEFT, RTGS, IMPS, bank, transfer, *khate mein* (into the account).

When no mode is said, a recorded payment asks; the pay screen shows the choices.

# Examples

The test suite checks that the app reads every row of this table as shown.

| Spoken | Mode |
|---|---|
| UPI se | upi |
| PhonePe se | upi |
| nakad | cash |
| cash | cash |
| haath mein diye | cash |
| cheque se | cheque |
| NEFT kiya | bank |
