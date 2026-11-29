---
type: Vocabulary
title: UPI apps by name
description: The UPI apps shopkeepers name ("Paytm se bhejo") and how speech-to-text tends to spell them.
tags: [voice, payments, upi]
x-hisaab-implemented-in: https://github.com/NotKrish019/Hisaab/blob/main/public/js/intent.js
x-hisaab-tested-by: [tests/js/knowledge.test.js, tests/js/pay.test.js]
verified: { by: "process:hisaab-tests", at: "2026-11-29T00:00:00Z" }
---

# Rules

Naming an app also means the [payment mode](payment-modes.md) is UPI, and the pay screen opens
that app directly:

| App | Opened with |
|---|---|
| PhonePe | `phonepe://pay` |
| Google Pay | `tez://upi/pay` |
| Paytm | `paytmmp://pay` |
| Any other | `upi://pay` (the phone lists every UPI app) |

Whisper writes "Paytm" as **PTM** surprisingly often, so PTM, P TM and similar count as Paytm.
Google Pay's old name **Tez** is still said.

# Examples

The test suite checks that the app reads every row of this table as shown.

| Spoken | App |
|---|---|
| PhonePe se | phonepe |
| Paytm se | paytm |
| PTM se | paytm |
| Google Pay se | gpay |
| gpay | gpay |
| BHIM se | bhim |
