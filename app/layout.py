"""Turns raw OCR boxes into straightened, ordered rows of text.

Phone photos are tilted, so a table row's item name and its amount can sit at
different heights in the image. We estimate the tilt from the text boxes
themselves, rotate every box back, then group boxes into rows.
"""

from __future__ import annotations

import math
from collections.abc import Sequence
from dataclasses import dataclass
from statistics import median

Point = tuple[float, float]


@dataclass(frozen=True)
class OcrLine:
    """One text box from the OCR engine: corners clockwise from top-left."""

    text: str
    score: float
    quad: tuple[Point, Point, Point, Point]


@dataclass(frozen=True)
class Box:
    """A text box in straightened page coordinates."""

    text: str
    score: float
    x0: float
    y0: float
    x1: float
    y1: float

    @property
    def cx(self) -> float:
        """Horizontal centre."""
        return (self.x0 + self.x1) / 2

    @property
    def cy(self) -> float:
        """Vertical centre."""
        return (self.y0 + self.y1) / 2

    @property
    def height(self) -> float:
        """Box height."""
        return self.y1 - self.y0


@dataclass
class Row:
    """OCR boxes that sit on the same printed line, left to right."""

    boxes: list[Box]

    @property
    def cy(self) -> float:
        """Average vertical centre of the row."""
        return sum(box.cy for box in self.boxes) / len(self.boxes)

    @property
    def text(self) -> str:
        """The row read left to right."""
        return " ".join(box.text for box in self.boxes)


def estimate_skew(lines: Sequence[OcrLine]) -> float:
    """Median angle (radians) of the top edges of wide text boxes."""
    angles = []
    for line in lines:
        (x0, y0), (x1, y1) = line.quad[0], line.quad[1]
        width = math.hypot(x1 - x0, y1 - y0)
        height = math.hypot(line.quad[3][0] - x0, line.quad[3][1] - y0)
        if width > 2.5 * max(height, 1):
            angles.append(math.atan2(y1 - y0, x1 - x0))
    return median(angles) if angles else 0.0


def straighten(lines: Sequence[OcrLine]) -> list[Box]:
    """Rotates every box by the page's skew so rows become horizontal."""
    angle = estimate_skew(lines)
    cos_a, sin_a = math.cos(-angle), math.sin(-angle)
    boxes = []
    for line in lines:
        xs, ys = [], []
        for x, y in line.quad:
            xs.append(x * cos_a - y * sin_a)
            ys.append(x * sin_a + y * cos_a)
        boxes.append(Box(line.text.strip(), line.score, min(xs), min(ys), max(xs), max(ys)))
    return [box for box in boxes if box.text]


MIN_ROW_OVERLAP = 0.4


def _vertical_overlap(a: Box, b: Box) -> float:
    """Shared height as a fraction of the shorter box."""
    shared = min(a.y1, b.y1) - max(a.y0, b.y0)
    return max(0.0, shared) / max(min(a.height, b.height), 1e-6)


def group_rows(boxes: Sequence[Box]) -> list[Row]:
    """Chains boxes left-to-right into rows.

    Each box joins the row whose nearest box to its left overlaps it most
    vertically. Comparing neighbours (not one global height) follows a row
    that drifts across a perspective-distorted photo.
    """
    rows: list[Row] = []
    for box in sorted(boxes, key=lambda b: b.x0):
        best_row, best_overlap = None, MIN_ROW_OVERLAP
        for row in rows:
            last = row.boxes[-1]
            if box.x0 < last.x1 - 0.3 * min(last.x1 - last.x0, box.x1 - box.x0):
                continue  # horizontally overlapping boxes are stacked, not side by side
            overlap = _vertical_overlap(last, box)
            if overlap > best_overlap:
                best_row, best_overlap = row, overlap
        if best_row is None:
            rows.append(Row([box]))
        else:
            best_row.boxes.append(box)
    return sorted(rows, key=lambda row: row.boxes[0].cy)


def build_rows(lines: Sequence[OcrLine]) -> list[Row]:
    """Straightens a tilted page and groups OCR lines into printed rows."""
    return group_rows(straighten(lines))
