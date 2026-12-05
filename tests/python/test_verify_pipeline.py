from dataclasses import replace

import cv2
import numpy as np
import pytest

from app.parser import ParsedBill
from app.pipeline import MAX_SIDE, BillReader, ImageDecodeError, decode_image, prepare_image
from app.verify import verify
from tests.python.conftest import classic_bill_lines


def good_bill(**changes) -> ParsedBill:
    bill = ParsedBill(
        supplierName="Glamour Cosmetics",
        billNumber="G/1",
        billDate="2026-11-28",
        items=[{"name": "Kajal", "qty": 2, "unit": "", "rate": 155.0, "amount": 310.0}],
        subtotal=310.0,
        tax=55.8,
        roundOff=0.2,
        total=366.0,
    )
    for key, value in changes.items():
        setattr(bill, key, value)
    return bill


def test_consistent_bill_is_high_confidence():
    result = verify(good_bill(), mean_ocr_score=0.98)
    assert result.confidence == "high"
    assert result.totals_reconcile and result.items_match_subtotal
    assert result.notes == []


def test_blurry_photo_lowers_confidence():
    assert verify(good_bill(), mean_ocr_score=0.7).confidence == "medium"


def test_totals_that_do_not_add_up_are_flagged():
    result = verify(good_bill(total=400.0), mean_ocr_score=0.98)
    assert result.totals_reconcile is False
    assert result.confidence == "medium"
    assert any("don't add up" in note for note in result.notes)


def test_overcharged_line_is_flagged_not_corrected():
    items = [{"name": "Kajal", "qty": 2, "unit": "", "rate": 155.0, "amount": 323.0}]
    result = verify(good_bill(items=items, subtotal=323.0, tax=58.14, roundOff=-0.14, total=381.0), 0.98)
    assert result.lines_ok == 0
    assert any("don't multiply out" in note for note in result.notes)


def test_missing_total_is_low_confidence():
    result = verify(good_bill(total=None, supplierName="", billDate=None), 0.98)
    assert result.confidence == "low"
    assert len(result.notes) == 3


def test_unverified_gstin_is_mentioned():
    result = verify(good_bill(supplierGstin="27AAPFU0939F1ZA", gstinVerified=False), 0.98)
    assert any("GSTIN" in note for note in result.notes)


class FakeOcr:
    def __init__(self, lines):
        self.lines = lines
        self.calls = 0

    def __call__(self, image):
        self.calls += 1
        return self.lines


def test_bill_reader_returns_the_app_json_shape():
    image = np.full((600, 900, 3), 255, np.uint8)
    ok, encoded = cv2.imencode(".png", image)
    assert ok
    bill = BillReader(FakeOcr(classic_bill_lines())).read(encoded.tobytes())
    assert set(bill) == {
        "supplierName",
        "supplierGstin",
        "supplierPhone",
        "supplierUpi",
        "billNumber",
        "billDate",
        "items",
        "subtotal",
        "discount",
        "tax",
        "roundOff",
        "total",
        "taxIncluded",
        "previousBalance",
        "outstanding",
        "layout",
        "learnedFrom",
        "confidence",
        "notes",
    }
    assert bill["total"] == 2216.0
    assert bill["confidence"] == "high"


def test_bill_reader_handles_a_blank_photo():
    bill = BillReader(FakeOcr([])).read_image(np.full((50, 50, 3), 255, np.uint8))
    assert bill["confidence"] == "low"
    assert bill["total"] is None


def test_decode_rejects_garbage():
    with pytest.raises(ImageDecodeError):
        decode_image(b"definitely not an image")


def test_prepare_image_limits_size_and_keeps_colour_channels():
    prepared = prepare_image(np.zeros((4000, 3000, 3), np.uint8))
    assert max(prepared.shape[:2]) == MAX_SIDE
    assert prepared.shape[2] == 3
    small = prepare_image(np.zeros((100, 80, 3), np.uint8))
    assert small.shape == (100, 80, 3)


def test_reads_the_upi_qr_printed_on_a_bill():
    from app.pipeline import read_upi_qr

    qr = cv2.QRCodeEncoder.create().encode("upi://pay?pa=RadhaRaman@okaxis&pn=Radha%20Raman&cu=INR")
    page = np.full((900, 800), 255, np.uint8)
    page[500 : 500 + qr.shape[0] * 8, 450 : 450 + qr.shape[1] * 8] = cv2.resize(
        qr, None, fx=8, fy=8, interpolation=cv2.INTER_NEAREST
    )
    assert read_upi_qr(cv2.cvtColor(page, cv2.COLOR_GRAY2BGR)) == "radharaman@okaxis"


def test_ignores_qr_codes_that_are_not_upi():
    from app.pipeline import read_upi_qr

    qr = cv2.QRCodeEncoder.create().encode("https://example.com")
    page = np.full((600, 600), 255, np.uint8)
    page[100 : 100 + qr.shape[0] * 8, 100 : 100 + qr.shape[1] * 8] = cv2.resize(
        qr, None, fx=8, fy=8, interpolation=cv2.INTER_NEAREST
    )
    assert read_upi_qr(page) == ""
    assert read_upi_qr(np.full((50, 50, 3), 255, np.uint8)) == ""


class RotatingOcr:
    """Reads well only when the page is turned the right way (by image shape)."""

    def __init__(self, upright_shape, sideways_boxes):
        self.upright_shape = upright_shape
        self.sideways_boxes = sideways_boxes
        self.seen = []

    def detect(self, image):
        return self.sideways_boxes

    def __call__(self, image):
        self.seen.append(image.shape[:2])
        score = 0.99 if image.shape[:2] == self.upright_shape and len(self.seen) > 1 else 0.4
        return [replace(line, score=score) for line in classic_bill_lines()]


def test_sideways_photo_is_turned_upright_before_reading():
    tall = [((0, 0), (20, 0), (20, 200), (0, 200))] * 8
    ocr = RotatingOcr(upright_shape=(60, 100), sideways_boxes=tall)
    bill = BillReader(ocr).read_image(np.full((100, 60, 3), 255, np.uint8))
    assert ocr.seen == [(60, 100), (60, 100)]  # clockwise read poorly, anticlockwise well
    assert bill["total"] == 2216.0


def test_upright_photo_is_read_once():
    wide = [((0, 0), (200, 0), (200, 20), (0, 20))] * 8
    ocr = FakeOcr(classic_bill_lines())
    ocr.detect = lambda image: wide
    BillReader(ocr).read_image(np.full((100, 60, 3), 255, np.uint8))
    assert ocr.calls == 1


def test_upside_down_photo_is_retried_turned_round():
    ocr = RotatingOcr(upright_shape=(100, 60), sideways_boxes=[])
    BillReader(ocr).read_image(np.full((100, 60, 3), 255, np.uint8))
    assert len(ocr.seen) == 2


class ShakyOcr:
    """First reading puts a wrong quantity on a line (as a tilt can); later readings are right."""

    def __init__(self):
        self.calls = 0

    def __call__(self, image):
        self.calls += 1
        lines = classic_bill_lines()
        if self.calls == 1:
            return [replace(line, text="7") if line.text == "12" else line for line in lines]
        return lines


def test_a_bill_that_does_not_add_up_is_read_again_and_the_better_reading_kept():
    ocr = ShakyOcr()
    bill = BillReader(ocr).read_image(np.full((600, 900, 3), 255, np.uint8))
    assert ocr.calls == 2  # one retry, then the bill adds up
    assert bill["confidence"] == "high"
    assert all(item["qty"] * item["rate"] == pytest.approx(item["amount"], abs=1) for item in bill["items"])


def test_a_bill_that_never_adds_up_is_tried_at_most_three_times():
    class AlwaysWrong(ShakyOcr):
        def __call__(self, image):
            self.calls += 1
            return [replace(line, text="7") if line.text == "12" else line for line in classic_bill_lines()]

    ocr = AlwaysWrong()
    BillReader(ocr).read_image(np.full((600, 900, 3), 255, np.uint8))
    assert ocr.calls == 3


def test_scale_retry_reuses_winning_rotation():
    class SidewaysRetryOcr:
        def __init__(self):
            self.detect_calls = 0
            self.seen_shapes = []

        def detect(self, image):
            self.detect_calls += 1
            return [((0, 0), (20, 0), (20, 200), (0, 200))] * 8

        def __call__(self, image):
            self.seen_shapes.append(image.shape[:2])
            lines = classic_bill_lines()
            if len(self.seen_shapes) == 1:
                return [replace(line, score=0.4) for line in lines]  # clockwise poor
            if len(self.seen_shapes) == 2:
                # anticlockwise upright, but wrong line qty triggers scale retry
                return [
                    replace(line, text="7", score=0.95) if line.text == "12" else replace(line, score=0.95)
                    for line in lines
                ]
            return [replace(line, score=0.95) for line in lines]

    ocr = SidewaysRetryOcr()
    bill = BillReader(ocr).read_image(np.full((100, 60, 3), 255, np.uint8))
    assert ocr.detect_calls == 1  # sideways check runs once, not repeated on scale retries
    assert len(ocr.seen_shapes) == 3
    assert bill["confidence"] == "high"
