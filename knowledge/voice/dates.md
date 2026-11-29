---
type: Vocabulary
title: Spoken dates
description: Relative and day-of-month dates in Hindi payment commands; "kal" in a payment means yesterday.
tags: [voice, hindi, dates]
x-hisaab-implemented-in: https://github.com/NotKrish019/Hisaab/blob/main/public/js/intent.js
x-hisaab-tested-by: [tests/js/knowledge.test.js, tests/js/intent.test.js]
verified: { by: "process:hisaab-tests", at: "2026-11-29T00:00:00Z" }
---

# Rules

* *aaj* = today.
* *kal* means both "yesterday" and "tomorrow" in Hindi. A payment already made ("kal diye") is in
  the past, so it is read as **yesterday**.
* *parso* = the day before yesterday.
* "5 tarikh" = the 5th of the current month.
* With no date, the payment is dated today.

# Examples

Read with today = 2026-11-29. The test suite checks that the app reads every row as shown.

| Spoken | Date |
|---|---|
| aaj | 2026-11-29 |
| kal | 2026-11-28 |
| parso | 2026-11-27 |
| 5 tarikh | 2026-11-05 |
