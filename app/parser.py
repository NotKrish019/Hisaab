"""Rule-based extraction of bill fields from OCR rows.

Works on any layout that has an item table with a header row (the norm for
printed Indian bills) and falls back to arithmetic reasoning when it does not.
"""

from __future__ import annotations

import re
from collections.abc import Sequence
from dataclasses import dataclass, field

from app.knowledge import classify_column, tokens
from app.layout import Box, Row
from app.profiles import SupplierProfile, match_profile
from app.text_rules import find_date, find_gstin, find_mobile, is_number_text, numbers_in

# --- Table header vocabulary -------------------------------------------------
# Which header words mean Qty, Net rate, MRP, Disc % ... comes from the OKF knowledge
# bundle (knowledge/bill-columns/), so a new supplier's headers are added there, not here.
_CORE_COLUMNS = {"name", "qty", "rate", "amount"}
_NUMERIC_COLUMNS = {"qty", "rate", "net_rate", "mrp", "disc_pct", "sch_pct", "amount"}
_UNIT_TOKEN = re.compile(r"\b(pcs|pc|nos|no|dz|doz|dozen|box|set|sets|pkt|pkts|pair|prs|kg|gm|ltr|ml)\b\.?", re.I)

# --- Totals vocabulary -------------------------------------------------------
_PREVIOUS = re.compile(r"previous|prev\.?\s*bal|old\s*bal|opening\s*bal|balance\s*b/?f", re.I)
_ROUND = re.compile(r"round(ed)?\s*-?\s*off|rounding|\br\s*/\s*off\b", re.I)
# Tolerates OCR misreads such as "COST" or "CG5T" for CGST.
_TAX_PART = re.compile(r"\b(c|s|i|ut)\s?[gq6co]\s?[s5]\s?t\b", re.I)
_TAX_TOTAL = re.compile(r"total\s*(tax|gst)|gst\s*amount|tax\s*amount", re.I)
_DISCOUNT = re.compile(r"discount|\bdisc\b|\bless\b|scheme", re.I)
_SUBTOTAL = re.compile(r"sub\s*-?\s*total|gross\s*(amount|amt|total|value)?|total\s*before\s*tax", re.I)
_TAXABLE = re.compile(r"taxable\s*(amount|amt|value)?", re.I)
_TOTAL_STRONG = re.compile(
    r"grand\s*total|net\s*(payable|amount|amt|total|value)|amount\s*payable|total\s*payable|"
    r"bill\s*amount|invoice\s*(total|amount)|total\s*amount",
    re.I,
)
_TOTAL_WEAK = re.compile(r"^\W*total\b", re.I)
_TOTALS_ANY = (_PREVIOUS, _ROUND, _TAX_PART, _TAX_TOTAL, _SUBTOTAL, _TAXABLE, _TOTAL_STRONG, _TOTAL_WEAK)
_FOOTER = re.compile(r"e\s*\.?\s*&\s*o\s*\.?\s*e|authori[sz]ed|signatory|terms|goods once sold", re.I)

# --- Header-area vocabulary --------------------------------------------------
_BILL_NUMBER = re.compile(
    r"(?:invoice|inv|b[i1l][l1i]{2}|memo|challan|voucher)\s*(?:no|number|#)\s*[.,]?\s*[:\-#]?\s*([A-Za-z0-9][A-Za-z0-9/\-]*)",
    re.I,
)
_PHONE_LABEL = re.compile(r"\b(ph|phone|mob|mobile|cell|whatsapp|contact|tel)\b", re.I)
_GST_LABEL = re.compile(r"gst\s*i?n|gst\s*no", re.I)
_DATE_LABEL = re.compile(r"\bdated?\b|\bdt\b", re.I)
_BUYER = re.compile(r"bill(ed)?\s*to|buyer|consignee|ship\s*to|customer|party", re.I)
_NOT_A_NAME = re.compile(
    r"invoice|\bbill\b|estimate|memo|cash|gstin|\bgst\b|\bph\b|phone|mob|e-?mail|@|www|date|\bno\b|"
    r"\b(road|rd|bazaa?r|market|nagar|shop|street|gali|plot|floor|state|code|original|duplicate|copy)\b|"
    r"\btax\b|supply|e\.?&|address",
    re.I,
)
_NUMERIC_LIKE = re.compile(r"^[\s\d.,:%@()/\-₹]*$")  # serial numbers, HSN codes, "18%"
_SIGNATURE = re.compile(r"^\s*for\s+(.{3,})$", re.I)


@dataclass
class ParsedBill:
    supplierName: str = ""
    supplierGstin: str = ""
    supplierPhone: str = ""
    gstinVerified: bool = False
    billNumber: str = ""
    billDate: str | None = None
    items: list[dict] = field(default_factory=list)
    subtotal: float | None = None
    discount: float = 0.0
    tax: float = 0.0
    roundOff: float = 0.0
    total: float | None = None
    taxIncluded: bool = False  # GST already inside the item amounts (MRP-based bills)
    # The supplier's own account, printed in the footer of many bills (khata milan).
    previousBalance: float | None = None  # "PREV.BAL": what they say was owed before this bill
    outstanding: float | None = None  # "TOTAL O/S": what they say is owed including this bill
    # The item table as read: header texts and each item's cell texts by column, so the
    # phone can learn this supplier's layout from the shopkeeper's corrections.
    layout: dict | None = None
    learnedFrom: str = ""  # set when a learned supplier layout was used
    notes: list[str] = field(default_factory=list)


def classify_header(text: str) -> str | None:
    """The column a header names; a net rate is the rate the shop pays."""
    column = classify_column(text)
    return "rate" if column == "net_rate" else column


def _header_kinds(header: Row, overrides: dict[str, str] | None = None) -> list[str]:
    """Each header label's column. A layout learned for this supplier wins over the
    shared vocabulary. When a bill has both a "Rate" and a net-rate column, "Rate" is
    the MRP/list price and the net rate is what the shop pays."""
    overrides = overrides or {}
    raw = [overrides.get(header_key(box.text)) or classify_column(box.text) or "ignore" for box in header.boxes]
    if "net_rate" in raw:
        list_price = "mrp" if "mrp" not in raw else "ignore"
        raw = ["rate" if kind == "net_rate" else (list_price if kind == "rate" else kind) for kind in raw]
    return raw


def find_header(rows: list[Row]) -> int | None:
    """Index of the item-table header row: the first row naming 3+ core columns."""
    fallback = None
    for index, row in enumerate(rows):
        columns = {classify_header(box.text) for box in row.boxes}
        core = columns & _CORE_COLUMNS
        if len(core) >= 3:
            return index
        if fallback is None and {"name", "amount"} <= core:
            fallback = index
    return fallback


def header_key(text: str) -> str:
    """How a header is stored in a learned layout: "N.R." -> "n r"."""
    return " ".join(tokens(text))


@dataclass
class Column:
    kind: str
    left: float
    right: float
    header: str = ""


def column_ranges(header: Row, overrides: dict[str, str] | None = None) -> list[Column]:
    """Splits the page width into columns at midpoints between header labels."""
    labelled = list(zip(_header_kinds(header, overrides), header.boxes, strict=True))
    columns = []
    for i, (kind, box) in enumerate(labelled):
        left = -float("inf") if i == 0 else (labelled[i - 1][1].x1 + box.x0) / 2
        right = float("inf") if i == len(labelled) - 1 else (box.x1 + labelled[i + 1][1].x0) / 2
        columns.append(Column(kind, left, right, box.text))
    return columns


def _column_index(box: Box, columns: list[Column]) -> int | None:
    for index, column in enumerate(columns):
        if column.left <= box.cx < column.right:
            return index
    return None


def _column_of(box: Box, columns: list[Column]) -> str:
    index = _column_index(box, columns)
    return "ignore" if index is None else columns[index].kind


def _first_number(texts: list[str]) -> float | None:
    for text in texts:
        values = numbers_in(text)
        if values:
            return values[0]
    return None


def is_totals_row(text: str) -> bool:
    return any(pattern.search(text) for pattern in _TOTALS_ANY) or bool(_DISCOUNT.search(text))


def _infer_qty_rate(numbers: list[float], amount: float) -> tuple[float | None, float | None]:
    """Finds qty and rate among the row's numbers such that qty × rate ≈ amount."""
    for i, qty in enumerate(numbers):
        for j, rate in enumerate(numbers):
            if i != j and qty == int(qty) and abs(qty * rate - amount) <= 1:
                return qty, rate
    if len(numbers) >= 2:
        return numbers[-2], numbers[-1]
    return None, (numbers[-1] if numbers else None)


def parse_items(rows: list[Row], columns: list[Column] | None, layout_lines: list | None = None) -> list[dict]:
    """Reads item rows. With known columns each cell is placed by position;
    without them, arithmetic (qty × rate = amount) decides which number is which.
    `layout_lines` collects each item's cell texts by column, for layout learning."""
    items: list[dict] = []
    previous_was_item = False
    for row in rows:
        extra: dict = {}
        by_column: list[str] = []
        if columns:
            placed = _place_boxes(row, columns)
            cells: dict[str, list[str]] = {}
            texts_by_index: dict[int, list[str]] = {}
            for index, box in placed:
                cells.setdefault("ignore" if index is None else columns[index].kind, []).append(box.text)
                if index is not None:
                    texts_by_index.setdefault(index, []).append(box.text)
            by_column = [" ".join(texts_by_index.get(i, []))[:40] for i in range(len(columns))]
            # Names are often left-aligned under a centred header, spilling into
            # the S.No column; any non-numeric text outside the value columns is name.
            name_parts = [
                box.text
                for box in row.boxes
                if _column_of(box, columns) in ("name", "ignore") and not _NUMERIC_LIKE.match(box.text)
            ]
            amount = _first_number(cells.get("amount", []))
            rate = _first_number(cells.get("rate", []))
            qty_texts = cells.get("qty", [])
            qty = _first_number(qty_texts)
            unit_text = " ".join(cells.get("unit", []) + qty_texts)
            qty, rate = _complete_line(qty, rate, amount)
            extra = _price_details(cells, qty, rate, amount)
        else:
            name_parts = [box.text for box in row.boxes if not is_number_text(box.text)]
            values = [v for box in row.boxes if is_number_text(box.text) for v in numbers_in(box.text)]
            if len(values) < 2:
                values = []  # an item line has at least a rate and an amount
            amount = values[-1] if values else None
            qty, rate = _infer_qty_rate(values[:-1], amount) if amount is not None else (None, None)
            unit_text = row.text

        name = " ".join(part.strip() for part in name_parts).strip(" .:-")
        if name and amount is None and rate is None and qty is None:
            # A wrapped description line continues the previous item.
            if previous_was_item and items and len(name) <= 40:
                items[-1]["name"] = f"{items[-1]['name']} {name}"
            previous_was_item = False
            continue
        if not name or (amount is None and rate is None):
            previous_was_item = False
            continue
        unit_match = _UNIT_TOKEN.search(unit_text)
        items.append(
            {
                "name": name,
                "qty": qty,
                "unit": unit_match.group(1).lower() if unit_match else "",
                "rate": rate,
                "amount": amount,
                **extra,
            }
        )
        if layout_lines is not None and by_column:
            layout_lines.append(by_column)
        previous_was_item = True
    return items


def _place_boxes(row: Row, columns: list[Column]) -> list[tuple[int | None, Box]]:
    """The column index of each box in a row (None: outside every column).

    A number that lands in the description column belongs to a neighbouring
    column: quantities are often right-aligned hard against the description
    ("2 FYC KOREAN BLEACH"), so they sit past the midpoint between headers.
    """
    kinds = [column.kind for column in columns]
    name_index = kinds.index("name") if "name" in kinds else None
    name_text = [b for b in row.boxes if _column_of(b, columns) == "name" and not _NUMERIC_LIKE.match(b.text)]
    placed = []
    for box in row.boxes:
        index = _column_index(box, columns)
        if index == name_index and name_index is not None and is_number_text(box.text) and name_text:
            before = box.cx < min(b.cx for b in name_text)
            neighbour = name_index - 1 if before else name_index + 1
            if 0 <= neighbour < len(kinds) and kinds[neighbour] in _NUMERIC_COLUMNS:
                index = neighbour
        placed.append((index, box))
    return placed


def _whole(value: float) -> bool:
    return value >= 1 and abs(value - round(value)) < 0.02


def _complete_line(qty: float | None, rate: float | None, amount: float | None):
    """Fills a missing qty or rate from the other two (amount = qty × rate)."""
    if amount:
        if qty is None and rate:
            guess = amount / rate
            qty = float(round(guess)) if _whole(guess) else None
        elif rate is None and qty:
            rate = round(amount / qty, 2)
    return qty, rate


def _price_details(cells: dict[str, list[str]], qty, rate, amount) -> dict:
    """MRP and discount % for bills priced as "MRP less discount" (cosmetics, FMCG).

    The discount is kept only when the bill's own arithmetic confirms it is a
    percentage: MRP × (1 − DIS%) × (1 − SCH%) ≈ net rate, so a rupee amount in a
    "Disc" column is never shown as a percent.
    """
    mrp = _first_number(cells.get("mrp", []))
    disc = _first_number(cells.get("disc_pct", [])) or 0.0
    scheme = _first_number(cells.get("sch_pct", [])) or 0.0
    details: dict = {}
    if mrp:
        details["mrp"] = mrp
    if not (disc or scheme) or disc > 100 or scheme > 100:
        return details
    factor = (1 - disc / 100) * (1 - scheme / 100)
    if mrp and rate:
        confirmed = abs(mrp * factor - rate) <= max(0.06, 0.01 * rate)
    elif qty and rate and amount:
        confirmed = abs(qty * rate * factor - amount) <= max(1.0, 0.01 * amount)
    else:
        confirmed = False
    if confirmed:
        details["discountPct"] = round((1 - factor) * 100, 2)
    return details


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
    return is_totals_row(text) and not is_number_text(text)


def _inline_amount(text: str) -> float | None:
    """An amount printed inside a label box ("Total 4,352.00").

    Numbers next to GST labels are rates ("CGST @ 9%", often misread as
    "SGST 0 2.54"), never amounts.
    """
    if _TAX_PART.search(text):
        return None
    values = numbers_in(text)
    return values[-1] if values else None


def totals_pairs(rows: list[Row]) -> list[tuple[str, float]]:
    """Pairs each totals label with its amount.

    In a photo taken at an angle, amounts drift up or down relative to their
    labels, but the ORDER of labels and amounts never changes. So when the
    label column and the amount column have the same length we zip them top to
    bottom; otherwise we fall back to reading amounts on each label's row.
    """
    label_boxes = [box for row in rows for box in row.boxes if _is_totals_label(box.text)]
    labels = [box for box in label_boxes if _inline_amount(box.text) is None]
    if labels:
        label_right = max(box.x1 for box in labels)
        amounts = [box for row in rows for box in row.boxes if is_number_text(box.text) and box.x0 > label_right]
        inline = [(box.text, _inline_amount(box.text)) for box in label_boxes if _inline_amount(box.text) is not None]
        if len(labels) == len(amounts):
            ordered = zip(sorted(labels, key=lambda b: b.cy), sorted(amounts, key=lambda b: b.cy), strict=False)
            return sorted(
                [(label.text, numbers_in(amount.text)[0]) for label, amount in ordered] + inline,
                key=lambda pair: _label_order(rows, pair[0]),
            )
    pairs = []
    for index, row in enumerate(rows):
        value = _row_value(rows, index)
        if value is not None and is_totals_row(row.text):
            pairs.append((_label_for_value(row), value))
    return pairs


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
    return next((i for i, row in enumerate(rows) if text in row.text), len(rows))


def parse_totals(rows: list[Row], bill: ParsedBill) -> None:
    # Only the block before the footer, and never past a previous-balance line.
    end = len(rows)
    for index, row in enumerate(rows):
        if _FOOTER.search(row.text):
            end = index
            break
        if _PREVIOUS.search(row.text):
            bill.notes.append("The bill shows a previous balance; only this bill's amount was taken.")
            end = index
            break

    tax_parts: list[float] = []
    discounts: list[float] = []
    tax_total = subtotal = taxable = strong_total = weak_total = None
    for text, value in totals_pairs(rows[:end]):
        if _ROUND.search(text):
            bill.roundOff = value
        elif _TAX_PART.search(text):
            tax_parts.append(abs(value))
        elif _TAX_TOTAL.search(text):
            tax_total = abs(value)
        elif _DISCOUNT.search(text):
            discounts.append(abs(value))  # "1st Discount", "2nd Discount" add up
        elif _SUBTOTAL.search(text):
            subtotal = value
        elif _TAXABLE.search(text):
            taxable = value
        elif _TOTAL_STRONG.search(text):
            strong_total = value
        elif _TOTAL_WEAK.search(text):
            weak_total = value

    bill.discount = round(sum(discounts), 2)
    bill.tax = round(tax_total if tax_total is not None else sum(tax_parts), 2)
    bill.subtotal = subtotal if subtotal is not None else taxable
    bill.total = strong_total if strong_total is not None else weak_total


def _clean_name(text: str) -> str:
    name = re.sub(r"^\s*m\s*/\s*s\.?\s*", "", text, flags=re.I).strip(" .,:-")
    letters = [ch for ch in name if ch.isalpha()]
    if letters and sum(ch.isupper() for ch in letters) / len(letters) > 0.8:
        name = name.title()
    return name


def _is_name_candidate(box: Box) -> bool:
    text = box.text
    digits = sum(ch.isdigit() for ch in text)
    return len(text) >= 3 and digits <= len(text) * 0.2 and not _NOT_A_NAME.search(text)


def parse_header(top_rows: list[Row], all_rows: list[Row], bill: ParsedBill) -> None:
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

    # The supplier's mobile, printed in the letterhead (never the buyer's block): lets the app
    # open the supplier's WhatsApp chat directly.
    phone_rows = [row for row in top_rows if not _BUYER.search(row.text)]
    labelled = [row for row in phone_rows if _PHONE_LABEL.search(row.text)]
    for row in labelled + phone_rows:
        if phone := find_mobile(row.text):
            bill.supplierPhone = phone
            break

    dated_rows = [row for row in top_rows if _DATE_LABEL.search(row.text)]
    for row in dated_rows + top_rows:
        if found_date := find_date(row.text):
            bill.billDate = found_date
            break

    # The supplier's name is usually the largest text above the table.
    candidates = [
        box for row in top_rows if not _BUYER.search(row.text) for box in row.boxes if _is_name_candidate(box)
    ]
    if candidates:
        largest = max(candidates, key=lambda box: (round(box.height / 4), -box.y0))
        bill.supplierName = _clean_name(largest.text)
    # "For <Supplier>" above the signature confirms or supplies the name.
    for row in reversed(all_rows):
        if match := _SIGNATURE.match(row.text):
            signed = _clean_name(match.group(1))
            if not bill.supplierName:
                bill.supplierName = signed
            break


def parse_bill(rows: list[Row], profiles: Sequence[SupplierProfile] = ()) -> ParsedBill:
    """Reads a bill. `profiles` are bill layouts the shop has taught Hisaab, one per
    supplier; the one matching this bill's GSTIN or name overrides the shared vocabulary."""
    bill = ParsedBill()
    if not rows:
        bill.notes.append("No text was found. Please retake the photo in better light.")
        return bill

    header_index = find_header(rows)
    if header_index is not None:
        top_rows = rows[:header_index]
        parse_header(top_rows, rows, bill)  # first: the supplier decides which learned layout applies
        profile = match_profile(profiles, bill.supplierGstin, bill.supplierName)
        columns = column_ranges(rows[header_index], profile.columns if profile else None)
        if profile and any(header_key(c.header) in profile.columns for c in columns):
            bill.learnedFrom = profile.name
            bill.notes.append(f"Read with the bill layout learned from your earlier {profile.name} bills.")
        body = rows[header_index + 1 :]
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
            if (is_totals_row(row.text) and len(numbers_in(row.text)) <= 2) or _FOOTER.search(row.text)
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


# --- The supplier's own account (khata milan) --------------------------------
_OUTSTANDING = re.compile(r"total\s*o\s*/\s*s|\bo\s*/\s*s\b|outstanding|closing\s*bal", re.I)


def _labelled_amount(boxes: list[Box], index: int) -> float | None:
    """The amount for the label at `index`: printed inside the label box ("TOTAL O/S.: 9387.00")
    or in the next box ("PREV.BAL.: | 4,361.00")."""
    inline = numbers_in(boxes[index].text)
    if inline:
        return inline[-1]
    if index + 1 < len(boxes) and is_number_text(boxes[index + 1].text):
        values = numbers_in(boxes[index + 1].text)
        return values[0] if values else None
    return None


def parse_account(rows: list[Row], bill: ParsedBill) -> None:
    """Reads the supplier's running account printed below the totals.

    Marg ERP and similar print "PREV.BAL." (owed before this bill) and "TOTAL O/S"
    (owed including it). Hisaab compares these with its own khata to catch a payment
    the supplier has not credited, or a bill missing on either side.
    """
    for row in rows:
        for index, box in enumerate(row.boxes):
            if bill.previousBalance is None and _PREVIOUS.search(box.text):
                bill.previousBalance = _labelled_amount(row.boxes, index)
            elif bill.outstanding is None and _OUTSTANDING.search(box.text):
                bill.outstanding = _labelled_amount(row.boxes, index)
    figures = (bill.total, bill.previousBalance, bill.outstanding)
    if None not in figures and not _near(bill.previousBalance + bill.total, bill.outstanding):
        bill.notes.append("The supplier's previous balance plus this bill does not equal the outstanding they printed.")


def _near(a: float, b: float) -> bool:
    return abs(a - b) <= 1.0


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
    if _near(base - bill.discount + bill.tax + bill.roundOff, bill.total):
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
