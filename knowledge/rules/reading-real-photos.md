---
type: Rule
title: Reading real bill photos
description: What goes wrong when a real bill is photographed (folds, tilt, two-line headers, neighbouring bills, the buyer's own details) and how each case is handled.
tags: [bill, ocr, photo, layout]
x-hisaab-implemented-in: https://github.com/NotKrish019/Hisaab/blob/main/app/parser.py
x-hisaab-tested-by: [tests/python/test_real_formats.py]
sources:
  - id: real-bills
    resource: Five real supplier invoices photographed in the shop (Marg ERP twice, Tally, a dot-matrix retail invoice and one other), with hand-checked answers; kept private, not in this repository
    title: Real bill test set
verified: { by: "process:hisaab-tests", at: "2026-11-29T00:00:00Z" }
---

# The item table

* **An item split over two rows.** A fold, a tilt or a wrapped description puts an item's name
  and amount on one row and its quantity and rate on the next. Two neighbouring rows are joined
  when neither is a complete item alone (amount plus rate or quantity) and their numbers sit in
  different columns, so two real items are never joined.[^real-bills]
* **A header printed over two lines** ("Amt. / Before Tax", "GST / Rate", "MRP/ / Marginal"):
  a words-only row right under the header continues it, and its words join the header cell above.
  "Amt. Before Tax" is then correctly a skipped column, not a second amount.
* **Header words in the first item row.** On a folded page "Qty" and "MRP" can drop into the
  first item row; they move back into the header, replacing an unknown label they overlap.
* **Units and signs inside cells**: "299.00/pcs", "1.00Pcs.", "2 pcs", "42.00 %" are read as
  numbers in their columns. "FREE" in the amount column is ₹0.
* **Item names** take text only from the name column (and skipped columns to its left, where long
  names spill), never from text columns on the right such as "GST 18%".
* OCR reads the unit "Ml" after a number as "MI"; it is repaired ("100 MI" → "100 Ml").

* **A header split in two by a curved page** ("S. | Qty. | Description" on one row, "HSN | Rate | … |
  Amount" a few pixels lower): two neighbouring rows of header words that sit side by side, not
  stacked, are one header.
* **The halves of an item two rows apart**: a tilt can put another item's row between them; the
  join looks one row ahead, or two when a complete item sits in between.
* **A quantity that picked up a digit from the next row** ("22" for "2"): when qty × rate misses
  the amount but amount ÷ rate is a whole number found in the quantity cell, that number is used.
* A serial number read into the start of a name ("1. IK PRO …") is removed.

# Reading twice when the bill does not add up

On a curved or tilted page, rows can sit only a few pixels apart, so a tiny change in where the
OCR draws its boxes moves a number into the wrong row. When a scan's own arithmetic fails (a line
that does not multiply out, totals that do not reconcile), the photo is read again at 1.25× and
then 0.8× its size, and the reading that passes more of the bill's checks is kept. A bill that
adds up is read once.

# Photo size

Measured on the real bills: at 1,600 px on the long side about a third of the item lines were
misread; from about 2,000 px, with the second reading, every line was right. The app sends
2,400 px JPEGs (about 1 MB), and its camera takes a full-resolution still where the phone allows.

# The totals

* Neighbouring label words are one label ("Less:" + "ROUND OFF").
* A count ("TOTAL ITEMS : 11", "TOTAL QTY. 8.000") is never money.
* A line carrying a grand-total label is not the footer, even if it also says "authorised".
* The supplier's running account (PREV.BAL, CURR.BILL, TOTAL O/S) is skipped. A total printed
  after it is used only if the bill printed no total before it, because it usually includes the
  old balance ("Previous Balance 5,000 / Grand Total 7,400"), except on Marg ERP, where the grand
  total follows the account line.
* GST printed only in a summary table under the total ("… | Total Tax" over a row of values) is
  read from that table.

# The letterhead

* The supplier's details are taken from the **letterhead**, the rows before the buyer's block.
  The buyer's block starts at "Billed to", "Buyer", "Customer", or an "M/S <shop>" line that is
  not the supplier who signs the bill. "Original for Buyer" marks the copy, not the buyer.
* The **supplier's phone** comes only from the letterhead: the shop's own number is printed in
  the buyer's block of most bills, and sending the supplier's WhatsApp note to the shop itself is
  worse than having no number. A number already saved for a *different* supplier is treated as
  the shop's own and not used.
* The **supplier's name** is the largest name-like text in the letterhead, with words split into
  two boxes joined ("PRAKASH" + "AGENCIES"). The seller's "For <Supplier>" signature chooses between
  candidates, or gives the name when the letterhead has none. Text clipped at the photo's edge
  (often from another bill lying next to it) is ignored: its box is far taller than its letters.
* A bill number printed **under** its label (Tally: "Invoice No." over "2000") is found by
  position.

# What still needs a better photo

Text on a sharp fold can be missed by the OCR entirely (in the test set, one supplier's GSTIN and
phone). The review screen then shows those fields empty for the shopkeeper to fill once; the
supplier's saved details fill them on every later bill.

[^real-bills]: Real bill test set
