---
type: Bill Column
title: Amount
description: The line total, quantity × net rate.
tags: [bill, item-table]
x-hisaab-column: amount
x-hisaab-priority: 100
x-hisaab-header-aliases: ["Amount", "Amt", "Value", "Total"]
x-hisaab-implemented-in: https://github.com/NotKrish019/Hisaab/blob/main/app/parser.py
x-hisaab-tested-by: [tests/python/test_knowledge.py, tests/python/test_parser.py]
verified: { by: "process:hisaab-tests", at: "2026-11-29T00:00:00Z" }
---

# Meaning

The total for one bill line: [quantity](quantity.md) × [rate](rate.md) (the
[net rate](net-rate.md) when one is printed). The sum of all amounts is the base of the
[totals check](../rules/totals-reconciliation.md).

Whether the amount already includes GST depends on the bill. On MRP-based bills it does.
See [GST included in the amounts](../rules/gst-included.md).
