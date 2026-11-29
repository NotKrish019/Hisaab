---
type: Bill Column
title: Unit
description: The unit the quantity is counted in (pcs, box, dozen, kg, ltr).
tags: [bill, item-table]
x-hisaab-column: unit
x-hisaab-priority: 80
x-hisaab-header-aliases: ["Unit", "UOM", "per"]
x-hisaab-implemented-in: https://github.com/NotKrish019/Hisaab/blob/main/app/parser.py
x-hisaab-tested-by: [tests/python/test_knowledge.py]
verified: { by: "process:hisaab-tests", at: "2026-11-29T00:00:00Z" }
---

# Meaning

The counting unit of the [quantity](quantity.md). Tally invoices print it as a "per" column ("pcs"). Many bills print it inside the quantity cell
instead ("12 PCS"), so the parser also looks for unit words there: pcs, pc, nos, dz, doz, dozen,
box, set, pkt, pair, kg, gm, ltr, ml.
