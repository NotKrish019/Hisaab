---
type: Vocabulary
title: Spoken amounts
description: How Indian shopkeepers say rupee amounts in Hindi, Hinglish and Indian English, and what each means.
tags: [voice, hindi, numbers]
x-hisaab-implemented-in: https://github.com/NotKrish019/Hisaab/blob/main/public/js/intent.js
x-hisaab-tested-by: [tests/js/knowledge.test.js, tests/js/intent.test.js]
verified: { by: "process:hisaab-tests", at: "2026-11-29T00:00:00Z" }
---

# Rules

* **Fractions**: *dedh* = 1.5, *dhai* = 2.5 ("dhai hazaar" = 2,500).
* **Modifiers** before a number: *sava* = +¼, *saadhe* = +½, *paune* = −¼
  ("sava do hazaar" = 2,250, "paune do hazaar" = 1,750).
* **Scales**: *hazaar* = 1,000, *lakh* = 1,00,000, *crore* = 1,00,00,000; "5k" = 5,000.
* Devanagari is read too: "दस हज़ार" = 10,000.
* Speech-to-text spells words many ways (hazaar, hazar, hajar), so words are compared by
  sound, not spelling.

# Examples

The test suite checks that the app reads every row of this table as shown.

| Spoken | Amount |
|---|---|
| das hazaar | 10000 |
| दस हज़ार | 10000 |
| dhai hazaar | 2500 |
| dedh hazaar | 1500 |
| sava do hazaar | 2250 |
| saadhe teen hazaar | 3500 |
| paune do hazaar | 1750 |
| pachaas hazaar | 50000 |
| 1.5 lakh | 150000 |
| do lakh | 200000 |
| 5k | 5000 |
| twelve thousand five hundred | 12500 |
