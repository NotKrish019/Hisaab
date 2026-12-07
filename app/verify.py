"""Self-verification: the bill's own arithmetic checks the OCR.

A correctly read bill adds up - lines (qty × rate = amount), items (sum =
subtotal) and totals (subtotal − discount + tax + round-off = total). How much
of that holds decides the confidence we report, without any labelled data.
A mismatch can also be a genuine supplier error, so notes ask the shopkeeper
to compare with the paper bill rather than "correcting" anything.
"""

from __future__ import annotations

from dataclasses import dataclass

from app.parser import ParsedBill

TOLERANCE = 1.0  # rupees of rounding slack


@dataclass(frozen=True)
class Verification:
    """How far the bill's numbers agree with each other."""

    lines_checked: int
    lines_ok: int
    items_match_subtotal: bool | None
    totals_reconcile: bool | None
    confidence: str
    notes: list[str]


def _close(a: float, b: float) -> bool:
    return abs(a - b) <= TOLERANCE


def line_adds_up(item: dict) -> bool:
    """qty × rate = amount, or qty × rate less the line's discount % (Tally-style bills)."""
    gross = item["qty"] * item["rate"]
    if _close(gross, item["amount"]):
        return True
    discount = item.get("discountPct") or 0
    return discount != 0 and _close(gross * (1 - discount / 100), item["amount"])


def _missing_field_notes(bill: ParsedBill) -> list[str]:
    """What the scan could not find on the bill, in the order a shopkeeper would check it."""
    missing = [
        (bill.total is None, "Could not find the bill total. Please type it in."),
        (not bill.supplierName, "Could not read the supplier name."),
        (not bill.billDate, "Could not read the bill date."),
        (not bill.items, "No item lines were read; totals can still be saved."),
    ]
    return [message for is_missing, message in missing if is_missing]


def verify(bill: ParsedBill, mean_ocr_score: float) -> Verification:
    """Checks line maths and totals, and sets the confidence shown to the shopkeeper."""
    notes = list(bill.notes)

    checked = [item for item in bill.items if None not in (item["qty"], item["rate"], item["amount"])]
    lines_ok = sum(line_adds_up(item) for item in checked)

    priced = [item["amount"] for item in bill.items if item["amount"] is not None]
    items_sum = round(sum(priced), 2) if priced and len(priced) == len(bill.items) else None
    items_match = _close(items_sum, bill.subtotal) if items_sum is not None and bill.subtotal is not None else None

    base = bill.subtotal if bill.subtotal is not None else items_sum
    reconcile = None
    if base is not None and bill.total is not None:
        added_tax = 0.0 if bill.taxIncluded else bill.tax
        reconcile = _close(base - bill.discount + added_tax + bill.roundOff, bill.total)

    notes.extend(_missing_field_notes(bill))
    if checked and lines_ok < len(checked):
        notes.append(f"{len(checked) - lines_ok} item line(s) don't multiply out. Compare them with the paper bill.")
    if reconcile is False:
        notes.append("The totals don't add up. Check the total, GST and discount against the paper bill.")
    if bill.supplierGstin and not bill.gstinVerified:
        notes.append("The GSTIN failed its checksum, so it may be misread.")

    signals = [
        bill.total is not None,
        bool(bill.supplierName),
        bool(bill.billDate),
        bool(bill.items),
        reconcile is not False,
        items_match is not False,
        not checked or lines_ok == len(checked),
    ]
    if all(signals) and mean_ocr_score >= 0.9 and (reconcile or items_match):
        confidence = "high"
    elif bill.total is not None and sum(signals) >= 5:
        confidence = "medium"
    else:
        confidence = "low"

    return Verification(len(checked), lines_ok, items_match, reconcile, confidence, notes)
