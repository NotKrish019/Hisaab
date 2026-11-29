---
okf_version: "0.3"
title: Hisaab shop knowledge
description: How Indian supplier bills and shopkeepers' payment speech work. Use it to read a bill's columns and totals, or to understand a Hindi/Hinglish payment command.
license: MIT
---

# Hisaab shop knowledge

The domain knowledge behind [Hisaab](https://github.com/NotKrish019/Hisaab), a digital bahi-khata
(supplier ledger) for small shops. Written in the
[Open Knowledge Format](https://github.com/open-knowledge-format/open-knowledge-format) v0.3:
one Markdown file per concept, so people and programs read the same facts.

The bill parser loads its column vocabulary straight from [bill-columns/](bill-columns/).
To teach it a new supplier's column header, add the header to the matching concept's
`x-hisaab-header-aliases`. The test suite checks every alias.

# Sections

* [Bill columns](bill-columns/) - what each column header on an Indian purchase bill means, and the words used for it
* [Billing software](billing-software/) - layouts produced by the software wholesalers use (Marg ERP and others)
* [Rules](rules/) - the arithmetic and checks used to read and trust a bill, and to settle payments
* [Voice](voice/) - how shopkeepers say amounts, payment modes and UPI apps
* [Examples](examples/) - real bills worked through end to end

# Extension keys used in this bundle

| Key | Meaning |
|---|---|
| `x-hisaab-column` | The column kind the parser assigns (`qty`, `rate`, `net_rate`, `mrp`, `disc_pct`, ...). |
| `x-hisaab-header-aliases` | Header texts that name this column. Matching ignores case and punctuation. |
| `x-hisaab-match` | `whole-header`: the header must be exactly an alias. Otherwise the header only has to contain one. |
| `x-hisaab-priority` | Order in which column kinds are tried (lower first). |
| `x-hisaab-implemented-in` | The code that applies the concept. |
| `x-hisaab-tested-by` | The tests that check it. |
