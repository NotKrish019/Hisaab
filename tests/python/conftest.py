"""Shared helpers: build fake OCR output so parser tests need no model or image."""

from __future__ import annotations

import math

import pytest

from app.layout import OcrLine


def make_line(
    text: str,
    x: float,
    y: float,
    width: float | None = None,
    height: float = 20,
    angle_deg: float = 0.0,
    score: float = 0.99,
) -> OcrLine:
    """An OCR box at (x, y) top-left, optionally rotated about the page origin."""
    width = width if width is not None else 9 * len(text)
    corners = [(x, y), (x + width, y), (x + width, y + height), (x, y + height)]
    a = math.radians(angle_deg)
    quad = tuple((cx * math.cos(a) - cy * math.sin(a), cx * math.sin(a) + cy * math.cos(a)) for cx, cy in corners)
    return OcrLine(text=text, score=score, quad=quad)


def classic_bill_lines(angle_deg: float = 0.0, drift: float = 0.0) -> list[OcrLine]:
    """A GST tax invoice. `drift` shifts right-hand amounts down, like perspective."""

    def line(text, x, y, **kw):
        return make_line(text, x, y + drift * (x / 900), angle_deg=angle_deg, **kw)

    return [
        line("NEW INDIA COSMETICS", 300, 20, height=34, width=300),
        line("45 Station Road, Lucknow", 330, 60),
        line("GSTIN: 09AAAAA0000A1Z0 Ph: 9338039615", 280, 85, width=380),
        line("TAX INVOICE", 400, 115),
        line("Invoice No: NIC/26-27/493", 40, 145),
        line("Date: 27-Oct-2026", 700, 145),
        line("Bill To: Hisaab Demo Store GSTIN: 09BBBBB1111B1ZL", 40, 170, width=420),
        line("S.No", 45, 200),
        line("Description of Goods", 200, 200),
        line("HSN", 560, 200),
        line("Qty", 650, 200),
        line("Rate", 740, 200),
        line("Amount", 840, 200),
        line("1", 50, 230),
        line("Lakme Eyeconic Kajal", 90, 230),
        line("3304", 560, 230),
        line("12", 660, 230),
        line("141.00", 740, 230),
        line("1,692.00", 830, 230),
        line("2", 50, 260),
        line("Kids T-Shirt Round Neck", 90, 260),
        line("6109", 560, 260),
        line("6", 660, 260),
        line("31.00", 740, 260),
        line("186.00", 840, 260),
        line("Sub Total", 470, 300),
        line("1,878.00", 830, 300),
        line("CGST @ 9%", 470, 325),
        line("169.02", 840, 325),
        line("SGST @ 9%", 470, 350),
        line("169.02", 840, 350),
        line("Round Off", 470, 375),
        line("-0.04", 850, 375),
        line("Grand Total", 470, 400),
        line("2,216.00", 830, 400),
        line("E.&O.E. Goods once sold will not be taken back.", 40, 450, width=400),
        line("For New India Cosmetics", 720, 450),
    ]


@pytest.fixture
def classic_lines() -> list[OcrLine]:
    return classic_bill_lines()
