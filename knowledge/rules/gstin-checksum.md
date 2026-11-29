---
type: Rule
title: GSTIN checksum
description: A GSTIN is 15 characters with a mod-36 check digit; the checksum verifies a scanned GSTIN and repairs OCR look-alikes.
tags: [bill, gst, verification]
x-hisaab-implemented-in: https://github.com/NotKrish019/Hisaab/blob/main/app/text_rules.py
x-hisaab-tested-by: [tests/python/test_text_rules.py]
sources:
  - id: gstn
    resource: GSTIN format issued by the Goods and Services Tax Network (GSTN), Government of India
    title: GSTIN structure
verified: { by: "process:hisaab-tests", at: "2026-11-29T00:00:00Z" }
---

# Structure

A GSTIN has 15 characters:[^gstn]

| Positions | Meaning | Example (`29ABCDE1234F1ZW`, made up) |
|---|---|---|
| 1–2 | State code (29 = Karnataka) | `29` |
| 3–12 | PAN of the business | `ABCDE1234F` |
| 13 | Registration number for that PAN in the state | `1` |
| 14 | `Z` by default | `Z` |
| 15 | Check character (mod-36 over the first 14) | `W` |

# Use

* A scanned GSTIN whose check character matches is marked verified.
* OCR confuses look-alikes (O↔0, I↔1, Z↔2, S↔5, B↔8, G↔6). Because each position is either a
  digit or a letter, a look-alike in the wrong kind of position is swapped back, and the
  checksum confirms the repair.
* A GSTIN that only appears in the buyer's block is the shop's own, not the supplier's.

[^gstn]: GSTIN structure
