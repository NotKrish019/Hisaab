---
type: Bill Column
title: Scheme %
description: An extra scheme (promotional) discount in percent, applied after the trade discount (printed as SCH).
tags: [bill, item-table, pricing, discount]
x-hisaab-column: sch_pct
x-hisaab-priority: 20
x-hisaab-match: whole-header
x-hisaab-header-aliases: ["SCH", "SCHM", "Scheme", "SCH %", "Scheme %"]
x-hisaab-implemented-in: https://github.com/NotKrish019/Hisaab/blob/main/app/parser.py
x-hisaab-tested-by: [tests/python/test_knowledge.py]
sources:
  - id: sample
    resource: /examples/sample-marg-invoice.md
    title: Sample Cosmetics Wholesale invoice (Marg ERP)
verified: { by: "process:hisaab-tests", at: "2026-11-29T00:00:00Z" }
---

# Meaning

A brand or distributor scheme, for example during a festival offer. It stacks with the
[discount %](discount-percent.md):

```
net rate = MRP × (1 − DIS%) × (1 − SCH%)
```

On the sample invoice every line shows SCH 0.00.[^sample] Hisaab stores the combined
discount as one percentage per item.

[^sample]: Sample Cosmetics Wholesale invoice (Marg ERP)
