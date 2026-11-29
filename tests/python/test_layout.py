import math

import pytest

from app.layout import build_rows, estimate_skew, group_rows, straighten
from tests.python.conftest import make_line


def test_estimate_skew_reads_the_page_tilt():
    lines = [make_line("Lakme Eyeconic Kajal", 50, y, angle_deg=3) for y in (100, 140, 180)]
    assert math.degrees(estimate_skew(lines)) == pytest.approx(3, abs=0.01)


def test_skew_ignores_short_boxes():
    assert estimate_skew([make_line("12", 0, 0, width=20, height=20, angle_deg=10)]) == 0.0


def test_straighten_levels_a_tilted_row():
    row = [make_line("Lakme Eyeconic Kajal", 50, 200, angle_deg=4), make_line("1,692.00", 800, 200, angle_deg=4)]
    boxes = straighten(row)
    assert abs(boxes[0].cy - boxes[1].cy) < 1


def test_tilted_table_still_forms_rows():
    lines = [
        make_line("Kajal", 50, 100, angle_deg=3),
        make_line("141.00", 800, 100, angle_deg=3),
        make_line("Primer", 50, 130, angle_deg=3),
        make_line("360.00", 800, 130, angle_deg=3),
    ]
    assert [row.text for row in build_rows(lines)] == ["Kajal 141.00", "Primer 360.00"]


def test_rows_follow_gradual_drift():
    # Each box is 6px lower than the one to its left: one global height would split
    # this row, but chaining neighbour to neighbour keeps it together.
    boxes = straighten([make_line(text, 100 * i, 100 + 6 * i, width=60) for i, text in enumerate("ABCDEF")])
    rows = group_rows(boxes)
    assert len(rows) == 1
    assert rows[0].text == "A B C D E F"


def test_stacked_boxes_make_separate_rows_in_reading_order():
    boxes = straighten([make_line("second", 0, 40), make_line("first", 0, 10)])
    assert [row.text for row in group_rows(boxes)] == ["first", "second"]


def test_empty_input():
    assert build_rows([]) == []
