"""Item-table header detection, split-header repair, learned column matching, and column geometry."""

from __future__ import annotations

from difflib import SequenceMatcher

from app.knowledge import classify_column, tokens
from app.layout import Box, Row
from app.parser_model import CORE_COLUMNS, NUMERIC_COLUMNS, Column, join_boxes
from app.text_rules import numbers_in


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
    return {kind for box in row.boxes if (kind := classify_header(box.text))} & CORE_COLUMNS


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
        core = columns & CORE_COLUMNS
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
        if len(known) >= 3 and any(kind in NUMERIC_COLUMNS for kind in known):
            return index
    return None


def column_ranges(header: Row, overrides: dict[str, str] | None = None) -> list[Column]:
    """Splits the page width into columns at midpoints between header labels."""
    labelled = list(zip(_header_kinds(header, overrides), header.boxes, strict=True))
    columns = []
    for i, (kind, box) in enumerate(labelled):
        left = -float("inf") if i == 0 else (labelled[i - 1][1].x1 + box.x0) / 2
        right = float("inf") if i == len(labelled) - 1 else (box.x1 + labelled[i + 1][1].x0) / 2
        columns.append(Column(kind, left, right, box.text))
    return columns


def column_index(box: Box, columns: list[Column]) -> int | None:
    """Returns the column index whose horizontal bounds contain `box.cx`."""
    for index, column in enumerate(columns):
        if column.left <= box.cx < column.right:
            return index
    return None


def column_of(box: Box, columns: list[Column]) -> str:
    """Returns the column kind containing `box.cx`, or `'ignore'`."""
    index = column_index(box, columns)
    return "ignore" if index is None else columns[index].kind


def _overlaps(a: Box, b: Box) -> bool:
    return min(a.x1, b.x1) - max(a.x0, b.x0) > 0


def _best_overlap(box: Box, boxes: list[Box]) -> int | None:
    best, best_width = None, 0.0
    for index, other in enumerate(boxes):
        width = min(box.x1, other.x1) - max(box.x0, other.x0)
        if width > best_width:
            best, best_width = index, width
    return best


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
        targets = [i for i in overlaps if i is not None]
        if gap < 1.2 * height and len(first.boxes) <= len(boxes) and len(targets) == len(overlaps):
            for box, target in zip(first.boxes, targets, strict=True):
                boxes[target] = join_boxes([boxes[target], box])
            body = body[1:]
    known = {classify_column(b.text) for b in boxes}
    for position, row in enumerate(body[:2]):
        moved = [
            b
            for b in row.boxes
            if not any(ch.isdigit() for ch in b.text)
            and classify_column(b.text) in NUMERIC_COLUMNS - known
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
