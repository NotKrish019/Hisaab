"""Line-item extraction, split-row merging, arithmetic repair, and MRP/discount extraction."""

from __future__ import annotations

import re

from app.layout import Box, Row
from app.parser_headers import column_index, column_of
from app.parser_model import NUMERIC_COLUMNS, NUMERIC_LIKE, Column
from app.text_rules import cell_number, is_number_text, numbers_in

_UNIT_TOKEN = re.compile(r"\b(pcs|pc|nos|no|dz|doz|dozen|box|set|sets|pkt|pkts|pair|prs|kg|gm|ltr|ml)\b\.?", re.I)
_SERIAL_PREFIX = re.compile(r"^\d{1,3}[.)]\s+(?=[A-Za-z])")
# OCR reads the unit "Ml" after a number as "MI" ("Orio Elite 100 MI").
_ML_SLIP = re.compile(r"(?<=\d)(\s?)MI\b")
_FREE = re.compile(r"\bfree\b", re.I)


def _first_number(texts: list[str], percent: bool = False) -> float | None:
    for text in texts:
        value = cell_number(text, percent)
        if value is not None:
            return value
    return None


def _infer_qty_rate(numbers: list[float], amount: float) -> tuple[float | None, float | None]:
    """Finds qty and rate among the row's numbers such that qty × rate ≈ amount."""
    for i, qty in enumerate(numbers):
        for j, rate in enumerate(numbers):
            if i != j and qty == int(qty) and abs(qty * rate - amount) <= 1:
                return qty, rate
    if len(numbers) >= 2:
        return numbers[-2], numbers[-1]
    return None, (numbers[-1] if numbers else None)


def _name_cell(index: int | None, columns: list[Column], name_index: int) -> bool:
    if index is None:
        return True
    kind = columns[index].kind
    return kind == "name" or (kind == "ignore" and index < name_index)


def _place_boxes(row: Row, columns: list[Column]) -> list[tuple[int | None, Box]]:
    """The column index of each box in a row (None: outside every column).

    A number that lands in the description column belongs to a neighbouring
    column: quantities are often right-aligned hard against the description
    ("2 FYC KOREAN BLEACH"), so they sit past the midpoint between headers.
    """
    kinds = [column.kind for column in columns]
    name_index = kinds.index("name") if "name" in kinds else None
    name_text = [b for b in row.boxes if column_of(b, columns) == "name" and not NUMERIC_LIKE.match(b.text)]
    placed = []
    for box in row.boxes:
        index = column_index(box, columns)
        if index == name_index and name_index is not None and is_number_text(box.text) and name_text:
            before = box.cx < min(b.cx for b in name_text)
            neighbour = name_index - 1 if before else name_index + 1
            if 0 <= neighbour < len(kinds) and kinds[neighbour] in NUMERIC_COLUMNS:
                index = neighbour
        placed.append((index, box))
    return placed


def _line_fields(row: Row, columns: list[Column]) -> tuple[set[str], bool]:
    """Which value columns a row fills, and whether it has name text."""
    kinds = set()
    has_name = False
    for index, box in _place_boxes(row, columns):
        kind = "ignore" if index is None else columns[index].kind
        if kind in NUMERIC_COLUMNS and (cell_number(box.text, percent=True) is not None or _FREE.search(box.text)):
            kinds.add(kind)
        elif kind == "name" and not NUMERIC_LIKE.match(box.text):
            has_name = True
    return kinds, has_name


def _complete(kinds: set[str]) -> bool:
    return "amount" in kinds and bool(kinds & {"rate", "qty"})


def _close_rows(row: Row, other: Row, distance: int) -> bool:
    height = max(1.0, sorted(b.height for b in row.boxes)[len(row.boxes) // 2])
    gap = min(b.y0 for b in other.boxes) - max(b.y1 for b in row.boxes)
    return gap < (1.5 + 1.5 * (distance - 1)) * height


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


def _complete_line(qty: float | None, rate: float | None, amount: float | None) -> tuple[float | None, float | None]:
    """Fills a missing qty or rate from the other two (amount = qty × rate)."""
    if amount:
        if qty is None and rate:
            guess = amount / rate
            qty = float(round(guess)) if _whole(guess) else None
        elif rate is None and qty:
            rate = round(amount / qty, 2)
    return qty, rate


def _price_details(cells: dict[str, list[str]], qty: float | None, rate: float | None, amount: float | None) -> dict:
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
    off_mrp = bool(mrp and rate and abs(mrp * factor - rate) <= max(0.06, 0.01 * rate))
    off_rate = bool(qty and rate and amount and abs(qty * rate * factor - amount) <= max(1.0, 0.005 * amount))
    if off_mrp or off_rate:
        details["discountPct"] = round((1 - factor) * 100, 2)
    return details


def _parse_positioned_row(
    row: Row, columns: list[Column]
) -> tuple[list[str], float | None, float | None, float | None, str, dict, list[str]]:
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
        box.text for index, box in placed if not NUMERIC_LIKE.match(box.text) and _name_cell(index, columns, name_index)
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
    return name_parts, qty, rate, amount, unit_text, extra, by_column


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
            name_parts, qty, rate, amount, unit_text, extra, by_column = _parse_positioned_row(row, columns)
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
