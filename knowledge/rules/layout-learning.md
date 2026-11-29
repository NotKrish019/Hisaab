---
type: Rule
title: Learning a supplier's bill layout
description: When the shopkeeper corrects a scanned bill, learn which printed column holds what for that supplier, and use it on their next bill.
tags: [bill, learning, ocr]
x-hisaab-implemented-in: https://github.com/NotKrish019/Hisaab/blob/main/public/js/layoutLearning.js
x-hisaab-tested-by: [tests/js/layoutLearning.test.js, tests/python/test_learning.py]
verified: { by: "process:hisaab-tests", at: "2026-11-29T00:00:00Z" }
---

# Why

The shared [bill-column vocabulary](../bill-columns/) covers common headers, but every billing
program has quirks: a net rate printed as "N.R.", an amount column headed "Rs.". The shopkeeper
fixes the numbers once; Hisaab should not make the same mistake on that supplier's next bill.

# How it learns

1. With each scanned bill the server reports its item table: the header texts, the column kind
   it gave each header, and each line's cell texts.
2. When the bill is saved, every printed column is compared with the saved items. A column
   whose numbers match the saved quantity, rate, MRP, discount % or amount on at least 80% of
   lines is that field.
3. Only columns the parser got wrong are remembered. A column that fits two fields equally
   (rate = amount when every quantity is 1) teaches nothing, and nothing is learned from a
   one-line bill or when lines were added or removed.
4. The result is stored with the supplier, in the shop's own account: header → column kind,
   e.g. `"n r": net_rate`.

# Saving a new supplier's format

The first time a supplier's bill is saved, Hisaab saves their **whole format** automatically: every
printed header with its column. Columns whose numbers match the saved items are confirmed by them;
the rest keep what the parser read. Nothing is saved unless at least one column is confirmed, and on
a one-line bill a match can only confirm the parser (serial no. 1 = qty 1 is a coincidence, not
evidence). Later bills from a known supplier only add corrections.

# How it is used

Each scan sends the shop's learned layouts. The parser reads the bill's GSTIN and supplier name
first, picks the layout that matches (GSTIN first, then name), and lets it override the shared
vocabulary for that supplier's headers. When none of the bill's headers is in the shared vocabulary, the
saved format also finds the item table (a row where three or more headers are ones this supplier
uses). A header that comes back from the OCR with a slip ("NtRale" for "NtRate") still matches. The review screen says the learned layout was used, and
the supplier page shows it with a "Forget this layout" button.

# Examples

| Printed header | Parser alone | After one correction |
|---|---|---|
| Rate | rate (wrongly the MRP) | MRP |
| N.R. | not used | net rate |

The server validates every learned layout it receives (known column kinds only, size-capped) and
stores nothing.
