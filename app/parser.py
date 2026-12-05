"""Rule-based extraction of bill fields from OCR rows.

Works on any layout that has an item table with a header row (the norm for
printed Indian bills) and falls back to arithmetic reasoning when it does not.
"""

from __future__ import annotations

import re
from collections.abc import Sequence
from dataclasses import dataclass, field
from difflib import SequenceMatcher

from app.knowledge import classify_column, tokens
from app.layout import Box, Row
from app.profiles import SupplierProfile, match_profile, supplier_key
from app.text_rules import cell_number, find_date, find_gstin, find_mobile, is_number_text, numbers_in

# --- Table header vocabulary -------------------------------------------------
# Which header words mean Qty, Net rate, MRP, Disc % ... comes from the OKF knowledge
# bundle (knowledge/bill-columns/), so a new supplier's headers are added there, not here.
_CORE_COLUMNS = {"name", "qty", "rate", "amount"}
_NUMERIC_COLUMNS = {"qty", "rate", "net_rate", "mrp", "disc_pct", "sch_pct", "amount"}
_UNIT_TOKEN = re.compile(r"\b(pcs|pc|nos|no|dz|doz|dozen|box|set|sets|pkt|pkts|pair|prs|kg|gm|ltr|ml)\b\.?", re.I)

# --- Totals vocabulary -------------------------------------------------------
_PREVIOUS = re.compile(r"previous|prev\.?\s*bal|old\s*bal|opening\s*bal|balance\s*b/?f", re.I)
_ROUND = re.compile(r"round(ed)?\s*-?\s*off|rounding|\br\s*/\s*off\b|coin\s*adj", re.I)
# Tolerates OCR misreads such as "COST" or "CG5T" for CGST, and dotted "S.G.S.T.".
_TAX_PART = re.compile(r"\b(c|s|i|ut)\.?\s?[gq6co]\.?\s?[s5]\.?\s?t\b", re.I)
_TAX_TOTAL = re.compile(r"total\s*(tax|gst)|gst\s*amount|tax\s*amount", re.I)
_DISCOUNT = re.compile(r"discount|\bdisc\b|\bless\b|scheme", re.I)
_SUBTOTAL = re.compile(r"sub\s*-?\s*total|gross\s*(amount|amt|total|value)?|total\s*before\s*tax", re.I)
_TAXABLE = re.compile(r"taxable\s*(amount|amt|value)?", re.I)
_TOTAL_STRONG = re.compile(
    r"grand\s*total|net\s*(payable|amount|amt|total|value)|amount\s*payable|total\s*payable|"
    r"bill\s*amount|invoice\s*(total|amount|value)|total\s*amount",
    re.I,
)
_TOTAL_WEAK = re.compile(r"^\W*total\b", re.I)
# "TOTAL ITEMS : 11", "TOTAL QTY. 8.000": counts, never money.
_COUNT = re.compile(r"total\s*(items?|qty|quantity|pcs|nos)\b", re.I)
_TOTALS_ANY = (_PREVIOUS, _ROUND, _TAX_PART, _TAX_TOTAL, _SUBTOTAL, _TAXABLE, _TOTAL_STRONG, _TOTAL_WEAK)
_FOOTER = re.compile(r"e\s*\.?\s*&\s*o\s*\.?\s*e|authori[sz]ed|signatory|terms|goods once sold", re.I)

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
_NUMERIC_LIKE = re.compile(r"^[\s\d.,:%@()/\-₹]*$")  # serial numbers, HSN codes, "18%"
_SIGNATURE = re.compile(r"^\s*for\s*[:,]?\s+(.{3,})$", re.I)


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
    raw = [saved_kind(overrides, box.text) or classify_column(box.text) or "ignore" for box in header.boxes]
    if "net_rate" in raw:
        list_price = "mrp" if "mrp" not in raw else "ignore"
        raw = ["rate" if kind == "net_rate" else (list_price if kind == "rate" else kind) for kind in raw]
    return raw


def _core_columns(row: Row) -> set[str]:
    return {classify_header(box.text) for box in row.boxes} & _CORE_COLUMNS


def join_split_header(rows: list[Row]) -> list[Row]:
    """A curved page can split the table header into two rows: "S. | Qty. | Description"
    on one and "HSN | Rate | N.RATE | ... | Amount" a few pixels lower. Two neighbouring
    rows of header words, side by side rather than stacked, are one header."""
    for index in range(len(rows) - 1):
        first, second = rows[index], rows[index + 1]
        if len(_core_columns(first)) >= 3 or len(_core_columns(second)) >= 3:
            return rows  # a whole header row exists: nothing to join
        both = first.boxes + second.boxes
        if any(numbers_in(b.text) for b in both) or not (_core_columns(first) and _core_columns(second)):
            continue
        side_by_side = max(b.x1 for b in first.boxes) <= min(b.x0 for b in second.boxes) or max(
            b.x1 for b in second.boxes
        ) <= min(b.x0 for b in first.boxes)
        height = max(1.0, sorted(b.height for b in both)[len(both) // 2])
        gap = min(b.y0 for b in second.boxes) - max(b.y1 for b in first.boxes)
        if side_by_side and gap < 1.5 * height and len(_core_columns(first) | _core_columns(second)) >= 3:
            joined = Row(sorted(both, key=lambda b: b.x0))
            return [*rows[:index], joined, *rows[index + 2 :]]
    return rows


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


def saved_kind(columns: dict[str, str], text: str) -> str | None:
    """The column a supplier's saved format gives this header. The same printed header can
    come back from the OCR with a slip ("NtRale" for "NtRate"), so a close match counts too."""
    key = header_key(text)
    if not key or not columns:
        return None
    if key in columns:
        return columns[key]
    if len(key) < 4:
        return None
    best = max(columns, key=lambda saved: SequenceMatcher(None, saved, key).ratio())
    return columns[best] if SequenceMatcher(None, best, key).ratio() >= 0.8 else None


def find_header_by_format(rows: list[Row], columns: dict[str, str]) -> int | None:
    """The item-table header, found with a supplier's saved format: the first row where at
    least three printed headers are ones this supplier's bills use, one of them a value column."""
    for index, row in enumerate(rows):
        kinds = [saved_kind(columns, box.text) for box in row.boxes]
        known = [kind for kind in kinds if kind]
        if len(known) >= 3 and any(kind in _NUMERIC_COLUMNS for kind in known):
            return index
    return None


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


def _first_number(texts: list[str], percent: bool = False) -> float | None:
    for text in texts:
        value = cell_number(text, percent)
        if value is not None:
            return value
    return None


def is_footer(text: str) -> bool:
    """Terms, "E.&O.E.", signatures. A line that also carries the grand total is not the
    footer: "...WITHOUT AUTHORISED PRINTED RECEIPT | INVOICE VALUE 3495.00"."""
    return bool(_FOOTER.search(text)) and not _TOTAL_STRONG.search(text)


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
    if columns:
        rows = merge_split_rows(rows, columns)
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
            # Names are often left-aligned under a centred header, spilling into the
            # S.No column; non-numeric text in a skipped column LEFT of the name is name too.
            # (Text in skipped columns to the right, such as "GST 18%" under TAX TYPE, is not.)
            name_index = next((i for i, c in enumerate(columns) if c.kind == "name"), len(columns))
            name_parts = [
                box.text
                for index, box in placed
                if not _NUMERIC_LIKE.match(box.text) and _name_cell(index, columns, name_index)
            ]
            amount = _first_number(cells.get("amount", []))
            if amount is None and any(_FREE.search(text) for text in cells.get("amount", [])):
                amount = 0.0  # a free item ("FREE" in the amount column)
            rate = _first_number(cells.get("rate", []))
            qty_texts = cells.get("qty", [])
            qty = _first_number(qty_texts)
            unit_text = " ".join(cells.get("unit", []) + qty_texts)
            qty = _repair_qty(qty, rate, amount, qty_texts)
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

        name = _ML_SLIP.sub(r"\1Ml", " ".join(part.strip() for part in name_parts)).strip(" .:-")
        name = _SERIAL_PREFIX.sub("", name)  # "1. IK PRO HAIR ...": the S.No. read into the name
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


_SERIAL_PREFIX = re.compile(r"^\d{1,3}[.)]\s+(?=[A-Za-z])")
# OCR reads the unit "Ml" after a number as "MI" ("Orio Elite 100 MI").
_ML_SLIP = re.compile(r"(?<=\d)(\s?)MI\b")
_FREE = re.compile(r"\bfree\b", re.I)


def _name_cell(index: int | None, columns: list[Column], name_index: int) -> bool:
    if index is None:
        return True
    kind = columns[index].kind
    return kind == "name" or (kind == "ignore" and index < name_index)


def _line_fields(row: Row, columns: list[Column]) -> tuple[set[str], bool]:
    """Which value columns a row fills, and whether it has name text."""
    kinds = set()
    has_name = False
    for index, box in _place_boxes(row, columns):
        kind = "ignore" if index is None else columns[index].kind
        if kind in _NUMERIC_COLUMNS and (cell_number(box.text, percent=True) is not None or _FREE.search(box.text)):
            kinds.add(kind)
        elif kind == "name" and not _NUMERIC_LIKE.match(box.text):
            has_name = True
    return kinds, has_name


def _complete(kinds: set[str]) -> bool:
    return "amount" in kinds and bool(kinds & {"rate", "qty"})


def merge_split_rows(rows: list[Row], columns: list[Column]) -> list[Row]:
    """Joins one item printed across two rows.

    A fold, a tilt or a two-line description can split an item's cells: the
    name and amount on one row, the quantity and rate on the next. Two
    neighbouring rows are joined when neither is a complete item on its own and
    their numbers sit in different columns, so two real items are never joined.
    """
    merged: list[Row] = []
    used: set[int] = set()
    for index, row in enumerate(rows):
        if index in used:
            continue
        kinds, has_name = _line_fields(row, columns)
        partner = None
        if kinds and not _complete(kinds):
            # Look one row ahead, or two when a complete item sits in between (a tilt can
            # put another item's row between the halves).
            for ahead in (index + 1, index + 2):
                if ahead >= len(rows) or ahead in used:
                    break
                other = rows[ahead]
                other_kinds, other_has_name = _line_fields(other, columns)
                if (
                    other_kinds
                    and _close_rows(row, other, ahead - index)
                    and not kinds & other_kinds
                    and not _complete(other_kinds)
                    and (has_name or other_has_name)
                    and _complete(kinds | other_kinds)
                ):
                    partner = ahead
                    break
                if not _complete(other_kinds):
                    break  # only skip over a complete item
        if partner is None:
            merged.append(row)
            continue
        used.add(partner)
        merged.append(Row(sorted(row.boxes + rows[partner].boxes, key=lambda b: b.x0)))
    return merged


def _close_rows(row: Row, other: Row, distance: int) -> bool:
    height = max(1.0, sorted(b.height for b in row.boxes)[len(row.boxes) // 2])
    gap = min(b.y0 for b in other.boxes) - max(b.y1 for b in row.boxes)
    return gap < (1.5 + 1.5 * (distance - 1)) * height


def complete_header(header: Row, body: list[Row]) -> tuple[Row, list[Row]]:
    """Repairs a header that the photo split across rows.

    * A words-only row right under the header continues it ("Amt." / "Before Tax",
      "GST" / "Rate", "MRP/" / "Marginal"): its words join the header cell above.
    * Header words that drifted into the first item row on a folded page ("Qty",
      "MRP") move back into the header, replacing any unknown label they overlap.
    """
    boxes = list(header.boxes)
    height = max(1.0, sorted(b.height for b in boxes)[len(boxes) // 2])
    if body and not any(numbers_in(b.text) for b in body[0].boxes):
        first = body[0]
        gap = min(b.y0 for b in first.boxes) - max(b.y1 for b in boxes)
        overlaps = [_best_overlap(b, boxes) for b in first.boxes]
        if gap < 1.2 * height and len(first.boxes) <= len(boxes) and all(i is not None for i in overlaps):
            for box, target in zip(first.boxes, overlaps, strict=True):
                boxes[target] = _join([boxes[target], box])
            body = body[1:]
    known = {classify_column(b.text) for b in boxes}
    for position, row in enumerate(body[:2]):
        moved = [
            b
            for b in row.boxes
            if not any(ch.isdigit() for ch in b.text)
            and classify_column(b.text) in _NUMERIC_COLUMNS - known
            and len(b.text) <= 12
        ]
        if not moved:
            continue
        for box in moved:
            boxes = [b for b in boxes if classify_column(b.text) or not _overlaps(b, box)]
            boxes.append(box)
        body = [*body[:position], Row([b for b in row.boxes if b not in moved]), *body[position + 1 :]]
        break
    return Row(sorted(boxes, key=lambda b: b.x0)), [row for row in body if row.boxes]


def _overlaps(a: Box, b: Box) -> bool:
    return min(a.x1, b.x1) - max(a.x0, b.x0) > 0


def _best_overlap(box: Box, boxes: list[Box]) -> int | None:
    best, best_width = None, 0.0
    for index, other in enumerate(boxes):
        width = min(box.x1, other.x1) - max(box.x0, other.x0)
        if width > best_width:
            best, best_width = index, width
    return best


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


def _repair_qty(qty: float | None, rate: float | None, amount: float | None, texts: list[str]) -> float | None:
    """When qty × rate misses the amount but amount ÷ rate is a whole number that appears in
    the quantity cell, the cell picked up a digit from the next row ("22" for "2")."""
    if qty is None or not rate or not amount or abs(qty * rate - amount) <= 1:
        return qty
    guess = amount / rate
    digits = re.sub(r"\D", "", " ".join(texts))
    if _whole(guess) and str(round(guess)) in digits:
        return float(round(guess))
    return qty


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
    disc = _first_number(cells.get("disc_pct", []), percent=True) or 0.0
    scheme = _first_number(cells.get("sch_pct", []), percent=True) or 0.0
    details: dict = {}
    if mrp:
        details["mrp"] = mrp
    if not (disc or scheme) or disc > 100 or scheme > 100:
        return details
    factor = (1 - disc / 100) * (1 - scheme / 100)
    # Either the discount turns the MRP into the rate (Marg: 499 less 45% = 274.45), or it
    # comes off the rate in the amount (Tally: 2 × 139.84 less 2% = 274.09).
    off_mrp = bool(mrp and rate) and abs(mrp * factor - rate) <= max(0.06, 0.01 * rate)
    off_rate = bool(qty and rate and amount) and abs(qty * rate * factor - amount) <= max(1.0, 0.005 * amount)
    confirmed = off_mrp or off_rate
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
    return is_totals_row(text) and not is_number_text(text) and not _COUNT.search(text)


def _inline_amount(text: str) -> float | None:
    """An amount printed inside a label box ("Total 4,352.00").

    Numbers next to GST labels are rates ("CGST @ 9%", often misread as
    "SGST 0 2.54"), never amounts.
    """
    if _TAX_PART.search(text):
        return None
    values = numbers_in(text)
    return values[-1] if values else None


def _join(boxes: list[Box]) -> Box:
    return Box(
        " ".join(b.text for b in boxes),
        min(b.score for b in boxes),
        min(b.x0 for b in boxes),
        min(b.y0 for b in boxes),
        max(b.x1 for b in boxes),
        max(b.y1 for b in boxes),
    )


def _label_boxes(row: Row) -> list[Box]:
    """A row's totals labels, with neighbouring label words joined: "Less:" + "ROUND OFF"."""
    labels: list[Box] = []
    run: list[Box] = []
    for box in [*row.boxes, None]:
        if box is not None and _is_totals_label(box.text):
            run.append(box)
            continue
        if run:
            labels.append(run[0] if len(run) == 1 else _join(run))
            run = []
    return labels


def _count_values(rows: list[Row]) -> set[int]:
    """The number printed right after a count label ("TOTAL QTY. 8.000"): never money."""
    skip = set()
    for row in rows:
        for index, box in enumerate(row.boxes[:-1]):
            if _COUNT.search(box.text) and is_number_text(row.boxes[index + 1].text):
                skip.add(id(row.boxes[index + 1]))
    return skip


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
        label = _label_for_value(row)
        if value is not None and is_totals_row(row.text) and not _COUNT.search(label):
            pairs.append((label, value))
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
    first_word = text.split(" ")[0]
    return next((i for i, row in enumerate(rows) if text in row.text or first_word in row.text), len(rows))


# The supplier's running account (read separately for khata milan), never this bill's totals.
_ACCOUNT_LINE = re.compile(r"curr\.?\s*bill|cash\s*received", re.I)


def _is_account_row(text: str) -> bool:
    return bool(_PREVIOUS.search(text) or _OUTSTANDING.search(text) or _ACCOUNT_LINE.search(text))


def _read_totals(rows: list[Row]) -> dict:
    """Classifies each totals label and its amount."""
    found: dict = {"tax_parts": [], "discounts": []}
    for text, value in totals_pairs(rows):
        if _ROUND.search(text):
            found["round"] = value
        elif _TAX_PART.search(text):
            found["tax_parts"].append(abs(value))
        elif _TAX_TOTAL.search(text):
            found["tax_total"] = abs(value)
        elif _DISCOUNT.search(text):
            found["discounts"].append(abs(value))  # "1st Discount", "2nd Discount" add up
        elif _SUBTOTAL.search(text):
            found["subtotal"] = value
        elif _TAXABLE.search(text):
            found["taxable"] = value
        elif _TOTAL_STRONG.search(text):
            found["strong"] = value
        elif _TOTAL_WEAK.search(text):
            found["weak"] = value
    return found


def _tax_summary_total(rows: list[Row]) -> float | None:
    """GST printed only in a summary table under the total:
    "HSN/SAC | Tax Rate | Taxable Amt. | CGST Amt. | SGST Amt. | Total Tax" over a row of values."""
    for index, row in enumerate(rows[:-1]):
        for label in row.boxes:
            if not (_TAX_TOTAL.search(label.text) and not numbers_in(label.text)):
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
            joined[-1] = _join([last, box])
        else:
            joined.append(box)
    return joined


_LABEL_ONLY_NUMBER = re.compile(r"(?:invoice|inv|bill)\s*\.?\s*(?:no|number)\b\.?\s*:?\s*$", re.I)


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


_MS_LINE = re.compile(r"^\s*m\s*/\s*s\.?\s*(.+)", re.I)


_COPY_MARK = re.compile(r"(original|duplicate|triplicate)\s*(copy)?\s*for\b", re.I)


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


def _resembles(a: str, b: str) -> bool:
    return SequenceMatcher(None, supplier_key(a), supplier_key(b)).ratio() >= 0.75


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


# --- The supplier's own account (khata milan) --------------------------------
_OUTSTANDING = re.compile(r"total\s*o\s*/\s*s|\bo\s*/\s*s\b|outstanding|closing\s*bal", re.I)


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


def parse_account(rows: list[Row], bill: ParsedBill) -> None:
    """Reads the supplier's running account printed below the totals.

    Marg ERP and similar print "PREV.BAL." (owed before this bill) and "TOTAL O/S"
    (owed including it). Hisaab compares these with its own khata to catch a payment
    the supplier has not credited, or a bill missing on either side.
    """
    for row in rows:
        for index, box in enumerate(row.boxes):
            if bill.previousBalance is None and _PREVIOUS.search(box.text):
                bill.previousBalance = _labelled_amount(row.boxes, index, _PREVIOUS)
            if bill.outstanding is None and _OUTSTANDING.search(box.text):
                bill.outstanding = _labelled_amount(row.boxes, index, _OUTSTANDING)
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
