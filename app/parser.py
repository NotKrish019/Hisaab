"""Rule-based extraction of bill fields from OCR rows.

Works on any layout that has an item table with a header row (the norm for
printed Indian bills) and falls back to arithmetic reasoning when it does not.
Submodules hold header detection (`parser_headers`), line items (`parser_items`),
and totals/account reconciliation (`parser_totals`), while this module extracts
letterhead metadata and orchestrates `parse_bill`.
"""

from __future__ import annotations

import re
from collections.abc import Sequence
from difflib import SequenceMatcher

from app.layout import Box, Row
from app.parser_headers import (
    classify_header,
    column_ranges,
    complete_header,
    find_header,
    find_header_by_format,
    header_key,
    join_split_header,
    saved_kind,
)
from app.parser_items import merge_split_rows, parse_items
from app.parser_model import Column, ParsedBill, is_footer, is_totals_row, join_boxes
from app.parser_totals import parse_account, parse_totals, reconcile_totals, totals_pairs
from app.profiles import SupplierProfile, match_profile, supplier_key
from app.text_rules import find_date, find_gstin, find_mobile, is_number_text, numbers_in

__all__ = [
    "Column",
    "ParsedBill",
    "classify_header",
    "column_ranges",
    "complete_header",
    "find_header",
    "find_header_by_format",
    "header_key",
    "is_footer",
    "is_totals_row",
    "join_split_header",
    "merge_split_rows",
    "parse_account",
    "parse_bill",
    "parse_header",
    "parse_items",
    "parse_totals",
    "reconcile_totals",
    "saved_kind",
    "totals_pairs",
]

# --- Header-area vocabulary --------------------------------------------------
_BILL_NUMBER = re.compile(
    r"(?:invoice|inv|b[i1l][l1i]{2}|memo|challan|voucher)\s*\.?\s*(?:no|number|#)\s*[.,]?\s*[:\-#]?\s*([A-Za-z0-9][A-Za-z0-9/\-]*)",
    re.I,
)
_PHONE_LABEL = re.compile(r"\b(ph|phone|mob|mobile|cell|whatsapp|contact|tel)\b", re.I)
_GST_LABEL = re.compile(r"gst\s*i?n|gst\s*no", re.I)
_DATE_LABEL = re.compile(r"\bdated?\b|\bdt\b", re.I)
_BUYER = re.compile(r"bill(ed)?\s*to|buyer|consignee|ship\s*to|customer|party", re.I)
_NOT_A_NAME = re.compile(
    r"invoice|\bbill\b|estimate|memo|cash|gstin|\bgst\b|\bph\b|phone|mob|e-?mail|@|www|date|\bno\b|"
    r"\b(road|rd|bazaa?r|market|nagar|shop\s*no|street|gali|plot|floor|state|code|original|duplicate|copy)\b|"
    r"\btax\b|supply|e\.?&|address|fssai",
    re.I,
)
_SIGNATURE = re.compile(r"^\s*for\s*[:,]?\s+(.{3,})$", re.I)
_LABEL_ONLY_NUMBER = re.compile(r"(?:invoice|inv|bill)\s*\.?\s*(?:no|number)\b\.?\s*:?\s*$", re.I)
_MS_LINE = re.compile(r"^\s*m\s*/\s*s\.?\s*(.+)", re.I)
_COPY_MARK = re.compile(r"(original|duplicate|triplicate)\s*(copy)?\s*for\b", re.I)


def _clean_name(text: str) -> str:
    name = re.sub(r"^\s*m\s*/\s*s\.?\s*", "", text, flags=re.I).strip(" .,:-")
    letters = [ch for ch in name if ch.isalpha()]
    if letters and sum(ch.isupper() for ch in letters) / len(letters) > 0.8:
        name = name.title()
    return name


def _is_name_candidate(box: Box) -> bool:
    text = box.text
    digits = sum(ch.isdigit() for ch in text)
    letters = sum(ch.isalpha() for ch in text)
    # A box much taller than its letters are wide is clipped or rotated text, often from
    # another bill at the photo's edge ("GOLD"), not a letterhead.
    shape_ok = box.height > 0 and (box.x1 - box.x0) / max(len(text), 1) >= 0.2 * box.height
    return letters >= 5 and digits <= len(text) * 0.2 and shape_ok and not _NOT_A_NAME.search(text)


def _joined_names(row: Row) -> list[Box]:
    """A row's words with neighbouring same-size words joined: "PRAKASH" + "AGENCIES"."""
    joined: list[Box] = []
    for box in row.boxes:
        last = joined[-1] if joined else None
        if (
            last is not None
            and abs(last.height - box.height) <= 0.45 * max(last.height, box.height)  # a fold skews heights
            and box.x0 - last.x1 < 1.5 * min(last.height, box.height)
            and not _NOT_A_NAME.search(box.text)
            and not _NOT_A_NAME.search(last.text)
        ):
            joined[-1] = join_boxes([last, box])
        else:
            joined.append(box)
    return joined


def _bill_number_below(rows: list[Row]) -> str:
    """Tally prints "Invoice No." with the number on the line below, in the same column."""
    for index, row in enumerate(rows):
        for label in row.boxes:
            if not _LABEL_ONLY_NUMBER.search(label.text):
                continue
            for below in rows[index + 1 : index + 3]:
                for box in below.boxes:
                    overlaps = min(box.x1, label.x1) - max(box.x0, label.x0) > 0
                    if overlaps and any(ch.isdigit() for ch in box.text) and not find_date(box.text):
                        return box.text.strip(" :")
    return ""


def _is_buyer_row(text: str, supplier: str) -> bool:
    if _BUYER.search(text):
        return not _COPY_MARK.search(text)  # "Original for Buyer" marks the copy, not the buyer's block
    match = _MS_LINE.match(text)
    return bool(match and supplier and supplier_key(supplier) not in supplier_key(match.group(1)))


def _signed_name(rows: list[Row]) -> str:
    """The seller signs as "For <Supplier>": the most reliable name on many bills."""
    for row in reversed(rows):
        for text in [row.text, *(box.text for box in row.boxes)]:
            if match := _SIGNATURE.match(text):
                name = _clean_name(match.group(1))
                if sum(ch.isalpha() for ch in name) >= 3 and not _NOT_A_NAME.search(name):
                    return name
    return ""


def _resembles(a: str, b: str) -> bool:
    return SequenceMatcher(None, supplier_key(a), supplier_key(b)).ratio() >= 0.75


def parse_header(top_rows: list[Row], all_rows: list[Row], bill: ParsedBill) -> None:
    """Extracts supplier identity, bill number, bill date, GSTIN, and mobile from top rows."""
    for row in top_rows:
        text = row.text
        match = None if bill.billNumber else _BILL_NUMBER.search(text)
        if match and any(ch.isdigit() for ch in match.group(1)):
            bill.billNumber = match.group(1)
        found = None if bill.supplierGstin or _BUYER.search(text) else find_gstin(text)
        # Trust a repaired match only if its checksum holds or it is labelled as a GSTIN;
        # otherwise a phone number can masquerade as one.
        if found and (found[1] or _GST_LABEL.search(text)):
            bill.supplierGstin, bill.gstinVerified = found
    if not bill.billNumber:
        bill.billNumber = _bill_number_below(top_rows)

    # The letterhead comes before the buyer's block ("Billed to", "Buyer", "Customer", or an
    # "M/S <shop>" line naming someone other than the supplier who signs the bill).
    signed = _signed_name(all_rows)
    buyer_at = next((i for i, row in enumerate(top_rows) if _is_buyer_row(row.text, signed)), len(top_rows))
    letterhead = top_rows[:buyer_at]
    outside_buyer = [row for row in top_rows if not _BUYER.search(row.text)]

    # The supplier's mobile, from the letterhead only: the buyer's own number is printed on
    # most bills, and sending the supplier's WhatsApp note to the shop itself is worse than none.
    labelled = [row for row in letterhead if _PHONE_LABEL.search(row.text)]
    bill.supplierPhone = next((p for row in labelled + letterhead if (p := find_mobile(row.text))), "")

    dated_rows = [row for row in top_rows if _DATE_LABEL.search(row.text)]
    for row in dated_rows + top_rows:
        if found_date := find_date(row.text):
            bill.billDate = found_date
            break

    # The largest name-like text in the letterhead. The seller's "For <Supplier>" signature picks
    # between candidates (it is printed small, so its own spelling is less reliable), or is the
    # name when the letterhead has none.
    for rows in (letterhead, outside_buyer):
        candidates = [box for row in rows for box in _joined_names(row) if _is_name_candidate(box)]
        if candidates:
            matching = [box for box in candidates if signed and _resembles(box.text, signed)]
            chosen = max(matching or candidates, key=lambda box: (round(box.height / 4), -box.y0))
            bill.supplierName = _clean_name(chosen.text)
            return
    bill.supplierName = signed


def parse_bill(rows: list[Row], profiles: Sequence[SupplierProfile] = ()) -> ParsedBill:
    """Reads a bill. `profiles` are bill layouts the shop has taught Hisaab, one per
    supplier; the one matching this bill's GSTIN or name overrides the shared vocabulary."""
    bill = ParsedBill()
    if not rows:
        bill.notes.append("No text was found. Please retake the photo in better light.")
        return bill

    rows = join_split_header(rows)
    header_index = find_header(rows)
    if header_index is None and profiles:
        # Headers no vocabulary knows: find the table with this supplier's saved format.
        guess = ParsedBill()
        parse_header(rows[: max(3, len(rows) // 2)], rows, guess)
        known = match_profile(profiles, guess.supplierGstin, guess.supplierName)
        header_index = find_header_by_format(rows, known.columns) if known else None
    if header_index is not None:
        top_rows = rows[:header_index]
        parse_header(top_rows, rows, bill)  # first: the supplier decides which learned layout applies
        profile = match_profile(profiles, bill.supplierGstin, bill.supplierName)
        header_row, body = complete_header(rows[header_index], rows[header_index + 1 :])
        columns = column_ranges(header_row, profile.columns if profile else None)
        if profile and any(saved_kind(profile.columns, c.header) for c in columns):
            bill.learnedFrom = profile.name
            bill.notes.append(f"Read with the bill layout learned from your earlier {profile.name} bills.")
    else:
        # The header area ends at the first line shaped like an item: text plus 2+ amounts.
        first_item = next(
            (
                i
                for i, row in enumerate(rows)
                if len([b for b in row.boxes if is_number_text(b.text)]) >= 2 and not is_totals_row(row.text)
            ),
            max(3, len(rows) // 3),
        )
        top_rows = rows[:first_item]
        columns = None
        body = rows[first_item:]
        bill.notes.append("No item table header found; items were read by arithmetic and need checking.")

    # A totals line carries one amount; an item line has qty, rate and amount,
    # so an item called "Round Neck T-Shirt" or "Total Care" does not end the table.
    table_end = next(
        (
            i
            for i, row in enumerate(body)
            if (is_totals_row(row.text) and len(numbers_in(row.text)) <= 2) or is_footer(row.text)
        ),
        len(body),
    )
    layout_lines: list[list[str]] = []
    bill.items = parse_items(body[:table_end], columns, layout_lines)
    if columns:
        bill.layout = {
            "headers": [column.header[:40] for column in columns],
            "kinds": [column.kind for column in columns],
            "lines": layout_lines[:60],
        }
    parse_totals(body[table_end:], bill)
    parse_account(body[table_end:], bill)
    if header_index is None:
        parse_header(top_rows, rows, bill)
    reconcile_totals(bill)
    return bill
