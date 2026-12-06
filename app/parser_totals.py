"""Summary totals, GST summary tables, running supplier balance (khata milan), and reconciliation."""

from __future__ import annotations

import re

from app.layout import Box, Row
from app.parser_model import (
    COUNT_LABEL,
    DISCOUNT,
    PREVIOUS,
    ROUND,
    SUBTOTAL,
    TAX_PART,
    TAX_TOTAL,
    TAXABLE,
    TOTAL_STRONG,
    TOTAL_WEAK,
    ParsedBill,
    is_footer,
    is_totals_row,
    join_boxes,
)
from app.text_rules import is_number_text, numbers_in

# The supplier's running account (read separately for khata milan), never this bill's totals.
_ACCOUNT_LINE = re.compile(r"curr\.?\s*bill|cash\s*received", re.I)
_OUTSTANDING = re.compile(r"total\s*o\s*/\s*s|\bo\s*/\s*s\b|outstanding|closing\s*bal", re.I)


def _row_value(rows: list[Row], index: int) -> float | None:
    """The amount on a totals row: its rightmost number, or the next row's lone number."""
    values = numbers_in(rows[index].text)
    if values:
        return values[-1]
    if index + 1 < len(rows):
        following = rows[index + 1].text
        next_values = numbers_in(following)
        if len(next_values) == 1 and not is_totals_row(following):
            return next_values[0]
    return None


def _is_totals_label(text: str) -> bool:
    return is_totals_row(text) and not is_number_text(text) and not COUNT_LABEL.search(text)


def _inline_amount(text: str) -> float | None:
    """An amount printed inside a label box ("Total 4,352.00").

    Numbers next to GST labels are rates ("CGST @ 9%", often misread as
    "SGST 0 2.54"), never amounts.
    """
    if TAX_PART.search(text):
        return None
    values = numbers_in(text)
    return values[-1] if values else None


def _label_boxes(row: Row) -> list[Box]:
    """A row's totals labels, with neighbouring label words joined: "Less:" + "ROUND OFF"."""
    labels: list[Box] = []
    run: list[Box] = []
    for box in [*row.boxes, None]:
        if box is not None and _is_totals_label(box.text):
            run.append(box)
            continue
        if run:
            labels.append(run[0] if len(run) == 1 else join_boxes(run))
            run = []
    return labels


def _count_values(rows: list[Row]) -> set[int]:
    """The number printed right after a count label ("TOTAL QTY. 8.000"): never money."""
    skip = set()
    for row in rows:
        for index, box in enumerate(row.boxes[:-1]):
            if COUNT_LABEL.search(box.text) and is_number_text(row.boxes[index + 1].text):
                skip.add(id(row.boxes[index + 1]))
    return skip


def _label_for_value(row: Row) -> str:
    """The label printed just left of a row's last amount.

    Marg-style bills print a GST summary grid (CLASS | TOTAL | DISC | SGST ...)
    on the same lines as the totals block, so "CGST PAYBLE 383.38" can share a
    row with grid cells. The words nearest the amount are its label.
    """
    boxes = row.boxes
    last_number = max((i for i, box in enumerate(boxes) if numbers_in(box.text)), default=None)
    if last_number is None:
        return row.text
    if not is_number_text(boxes[last_number].text) and is_totals_row(boxes[last_number].text):
        return boxes[last_number].text  # "Total 4,352.00" in one box
    for box in reversed(boxes[:last_number]):
        if not is_number_text(box.text):
            return box.text if is_totals_row(box.text) else row.text
    return row.text


def _label_order(rows: list[Row], text: str) -> int:
    first_word = text.split(" ")[0]
    return next((i for i, row in enumerate(rows) if text in row.text or first_word in row.text), len(rows))


def totals_pairs(rows: list[Row]) -> list[tuple[str, float]]:
    """Pairs each totals label with its amount.

    In a photo taken at an angle, amounts drift up or down relative to their
    labels, but the ORDER of labels and amounts never changes. So when the
    label column and the amount column have the same length we zip them top to
    bottom; otherwise we fall back to reading amounts on each label's row.
    """
    label_boxes = [box for row in rows for box in _label_boxes(row)]
    labels = [box for box in label_boxes if _inline_amount(box.text) is None]
    if labels:
        label_right = max(box.x1 for box in labels)
        skip = _count_values(rows)
        amounts = [
            box
            for row in rows
            for box in row.boxes
            if is_number_text(box.text) and box.x0 > label_right and id(box) not in skip
        ]
        inline = [(box.text, amount) for box in label_boxes if (amount := _inline_amount(box.text)) is not None]
        if len(labels) == len(amounts):
            ordered = zip(sorted(labels, key=lambda b: b.cy), sorted(amounts, key=lambda b: b.cy), strict=False)
            paired = [(label.text, numbers_in(amount.text)[0]) for label, amount in ordered]
            return sorted(
                paired + inline,
                key=lambda pair: _label_order(rows, pair[0]),
            )
    pairs = []
    for index, row in enumerate(rows):
        value = _row_value(rows, index)
        label = _label_for_value(row)
        if value is not None and is_totals_row(row.text) and not COUNT_LABEL.search(label):
            pairs.append((label, value))
    return pairs


def _is_account_row(text: str) -> bool:
    return bool(PREVIOUS.search(text) or _OUTSTANDING.search(text) or _ACCOUNT_LINE.search(text))


def _read_totals(rows: list[Row]) -> dict:
    """Classifies each totals label and its amount."""
    found: dict = {"tax_parts": [], "discounts": []}
    for text, value in totals_pairs(rows):
        if ROUND.search(text):
            found["round"] = value
        elif TAX_PART.search(text):
            found["tax_parts"].append(abs(value))
        elif TAX_TOTAL.search(text):
            found["tax_total"] = abs(value)
        elif DISCOUNT.search(text):
            found["discounts"].append(abs(value))  # "1st Discount", "2nd Discount" add up
        elif SUBTOTAL.search(text):
            found["subtotal"] = value
        elif TAXABLE.search(text):
            found["taxable"] = value
        elif TOTAL_STRONG.search(text):
            found["strong"] = value
        elif TOTAL_WEAK.search(text):
            found["weak"] = value
    return found


def _tax_summary_total(rows: list[Row]) -> float | None:
    """GST printed only in a summary table under the total:
    "HSN/SAC | Tax Rate | Taxable Amt. | CGST Amt. | SGST Amt. | Total Tax" over a row of values."""
    for index, row in enumerate(rows[:-1]):
        for label in row.boxes:
            if not (TAX_TOTAL.search(label.text) and not numbers_in(label.text)):
                continue
            below = [b for b in rows[index + 1].boxes if is_number_text(b.text)]
            under = [b for b in below if min(b.x1, label.x1) - max(b.x0, label.x0) > 0]
            if under:
                return abs(numbers_in(under[0].text)[0])
    return None


def parse_totals(rows: list[Row], bill: ParsedBill) -> None:
    """Reads the totals block, up to the footer.

    The supplier's running account (PREV.BAL, CURR.BILL, TOTAL O/S) is never this
    bill's money. A total printed after it usually includes the old balance
    ("Previous Balance 5,000 / Grand Total 7,400"), so it is used only when the
    bill printed no total before it, as Marg ERP does ("... TOTAL O/S | GRAND TOTAL 1000").
    """
    end = next((index for index, row in enumerate(rows) if is_footer(row.text)), len(rows))
    split = next((index for index, row in enumerate(rows[:end]) if _is_account_row(row.text)), end)
    before = _read_totals(rows[:split])
    after = _read_totals([row for row in rows[split:end] if not _is_account_row(row.text)])
    if split < end:
        bill.notes.append("The bill shows a previous balance; only this bill's amount was taken.")

    has_total_before = "strong" in before or "weak" in before
    found = before if has_total_before else {**after, **{k: v for k, v in before.items() if v not in (None, [])}}
    if not has_total_before:
        found["tax_parts"] = before["tax_parts"] or after["tax_parts"]
        found["discounts"] = before["discounts"] or after["discounts"]

    bill.roundOff = found.get("round", 0.0)
    bill.discount = round(sum(found["discounts"]), 2)
    tax_total = found.get("tax_total")
    if tax_total is None and not found["tax_parts"]:
        tax_total = _tax_summary_total(rows[:end])
    bill.tax = round(tax_total if tax_total is not None else sum(found["tax_parts"]), 2)
    bill.subtotal = found.get("subtotal", found.get("taxable"))
    strong, weak = found.get("strong"), found.get("weak")
    if strong is not None:
        bill.total = strong
        if bill.subtotal is None and weak is not None and weak < strong:
            bill.subtotal = weak  # "TOTAL 3011.86" above "INVOICE VALUE 3495.00"
    else:
        bill.total = weak


def _labelled_amount(boxes: list[Box], index: int, label: re.Pattern) -> float | None:
    """The amount for the label in box `index`: the first number after the label inside the
    box ("PREV. BAL.: 67141.00 CURR. BILL: 1000.00" -> 67141.00), else the next box's number."""
    text = boxes[index].text
    match = label.search(text)
    inline = numbers_in(text[match.end() :]) if match else []
    if inline:
        return inline[0]
    if index + 1 < len(boxes) and is_number_text(boxes[index + 1].text):
        values = numbers_in(boxes[index + 1].text)
        return values[0] if values else None
    return None


def _near(a: float, b: float) -> bool:
    return abs(a - b) <= 1.0


def parse_account(rows: list[Row], bill: ParsedBill) -> None:
    """Reads the supplier's running account printed below the totals.

    Marg ERP and similar print "PREV.BAL." (owed before this bill) and "TOTAL O/S"
    (owed including it). Hisaab compares these with its own khata to catch a payment
    the supplier has not credited, or a bill missing on either side.
    """
    for row in rows:
        for index, box in enumerate(row.boxes):
            if bill.previousBalance is None and PREVIOUS.search(box.text):
                bill.previousBalance = _labelled_amount(row.boxes, index, PREVIOUS)
            if bill.outstanding is None and _OUTSTANDING.search(box.text):
                bill.outstanding = _labelled_amount(row.boxes, index, _OUTSTANDING)
    if (
        bill.total is not None
        and bill.previousBalance is not None
        and bill.outstanding is not None
        and not _near(bill.previousBalance + bill.total, bill.outstanding)
    ):
        bill.notes.append("The supplier's previous balance plus this bill does not equal the outstanding they printed.")


def reconcile_totals(bill: ParsedBill) -> None:
    """Picks the reading of the totals block under which the bill adds up.

    Bills disagree on what "Sub Total" and "Discount" mean. On MRP-based
    wholesale bills (Marg ERP and similar) the item amounts already include GST
    and the discount: Sub Total is the pre-GST value at MRP, "1st Discount" is
    the MRP discount, and the grand total is simply the items plus round-off.
    Adding GST or taking the discount off again would double-count both.
    """
    if bill.total is None or not bill.items or any(item["amount"] is None for item in bill.items):
        return
    items_sum = round(sum(item["amount"] for item in bill.items), 2)
    base = bill.subtotal if bill.subtotal is not None else items_sum
    printed_ok = _near(base - bill.discount + bill.tax + bill.roundOff, bill.total)
    if printed_ok and bill.tax and _near(items_sum + bill.roundOff, bill.total) and not _near(items_sum, base):
        # "SUB TOTAL 847.46 + GST 152.54 = 1000" but the items already add up to 1000:
        # the item amounts include GST and the subtotal is the pre-GST value.
        bill.taxIncluded = True
        bill.subtotal = items_sum
        bill.notes.append(f"GST of ₹{bill.tax:,.2f} is already included in the item amounts.")
        return
    if printed_ok:
        return  # adds up as printed
    if _near(items_sum - bill.discount + bill.tax + bill.roundOff, bill.total):
        bill.subtotal = items_sum
        return
    for discount in dict.fromkeys((bill.discount, 0.0)):
        if _near(items_sum - discount + bill.roundOff, bill.total):
            if bill.tax:
                bill.taxIncluded = True
                bill.notes.append(f"GST of ₹{bill.tax:,.2f} is already included in the item amounts.")
            if discount != bill.discount:
                bill.notes.append(f"The ₹{bill.discount:,.2f} discount is already taken off in the item rates.")
            bill.subtotal = items_sum
            bill.discount = discount
            return
