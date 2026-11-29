---
type: Rule
title: Price watch
description: Find rate rises from the same supplier, the same item cheaper from another supplier, and the margin on MRP-based items.
tags: [pricing, audit]
x-hisaab-implemented-in: https://github.com/NotKrish019/Hisaab/blob/main/public/js/audit.js
x-hisaab-tested-by: [tests/js/audit.test.js]
verified: { by: "process:hisaab-tests", at: "2026-11-29T00:00:00Z" }
---

# Rules

Prices are compared from bills in the last 90 days, by item name, and only when the units agree.
Changes under 0.5% are ignored.

* **Rate rise**: the latest [rate](../bill-columns/rate.md) from a supplier against the previous
  different rate from the same supplier. The cost of the rise is `(new − old) × qty` on the
  latest bill.
* **Cheaper elsewhere**: each supplier's latest rate for an item against the lowest latest rate
  from any other supplier. The possible saving is the difference × what was bought from the
  dearer supplier in the last 30 days.
* **Margin**: `(MRP − net rate) ÷ MRP`, only on bills where
  [GST is included in the amounts](gst-included.md), so that the [MRP](../bill-columns/mrp.md)
  and the [net rate](../bill-columns/net-rate.md) both include GST and compare fairly.

# Money found

The audit page adds up, for the last 30 days, overcharged lines
([line arithmetic](line-arithmetic.md)), rate rises, possible savings from cheaper suppliers and
balance gaps from [khata milan](khata-milan.md). It is shown as "worth checking", not as money
lost: a rise may be a genuine price change, and a cheaper supplier may differ in credit terms.
