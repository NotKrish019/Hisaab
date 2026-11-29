"""End-to-end check with the real OCR models on a bill drawn in memory (no files in the repo)."""

import cv2
import numpy as np
import pytest

rapidocr = pytest.importorskip("rapidocr")

from app.ocr import RapidOcrEngine  # noqa: E402
from app.pipeline import BillReader  # noqa: E402


def draw_bill() -> bytes:
    page = np.full((560, 900, 3), 255, np.uint8)

    def text(value, x, y, scale=0.7, thickness=2):
        cv2.putText(page, value, (x, y), cv2.FONT_HERSHEY_SIMPLEX, scale, (20, 20, 20), thickness, cv2.LINE_AA)

    text("SHREE BALAJI HOSIERY", 230, 50, 1.1, 3)
    text("Bill No: SBH/451", 40, 110)
    text("Date: 26/11/2026", 620, 110)
    for x, label in ((40, "Item"), (480, "Qty"), (600, "Rate"), (760, "Amount")):
        text(label, x, 170)
    rows = (("Rupa Vest 85cm", "24", "102.00", "2448.00"), ("Lux Cozi Brief M", "30", "62.00", "1860.00"))
    for i, (name, qty, rate, amount) in enumerate(rows):
        y = 215 + 40 * i
        text(name, 40, y)
        text(qty, 490, y)
        text(rate, 600, y)
        text(amount, 760, y)
    text("Sub Total", 480, 330)
    text("4308.00", 760, 330)
    text("GST", 480, 370)
    text("215.40", 760, 370)
    text("Round Off", 480, 410)
    text("-0.40", 760, 410)
    text("Grand Total", 480, 450)
    text("4523.00", 760, 450)
    ok, encoded = cv2.imencode(".png", page)
    assert ok
    return encoded.tobytes()


@pytest.mark.slow
def test_real_ocr_reads_a_drawn_bill():
    bill = BillReader(RapidOcrEngine()).read(draw_bill())
    assert bill["billNumber"] == "SBH/451"
    assert bill["billDate"] == "2026-11-26"
    assert bill["total"] == 4523.0
    assert bill["subtotal"] == 4308.0
    assert [item["amount"] for item in bill["items"]] == [2448.0, 1860.0]
