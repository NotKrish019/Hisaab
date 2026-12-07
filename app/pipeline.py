"""Bill reading pipeline: image bytes → clean-up → OCR → layout → parse → verify."""

from __future__ import annotations

import math
import re
from collections.abc import Sequence
from statistics import fmean
from urllib.parse import parse_qs, urlsplit

import cv2
import numpy as np

from app.layout import OcrLine, build_rows
from app.ocr import OcrEngine
from app.parser import parse_bill
from app.parser_model import ParsedBill
from app.profiles import SupplierProfile
from app.verify import Verification, verify

MAX_SIDE = 2000  # larger photos add time but not accuracy
ORIENTATION_SIDE = 1000  # the sideways check needs box shapes only, so a smaller picture is enough


class ImageDecodeError(ValueError):
    """The upload could not be decoded as an image."""


def decode_image(data: bytes) -> np.ndarray:
    """Decodes uploaded bytes into a BGR image; raises ImageDecodeError."""
    image = cv2.imdecode(np.frombuffer(data, np.uint8), cv2.IMREAD_COLOR)
    if image is None:
        raise ImageDecodeError("The file could not be opened as an image.")
    return image


def prepare_image(image: np.ndarray) -> np.ndarray:
    """Limits size and evens out lighting (shadows from a hand or phone)."""
    height, width = image.shape[:2]
    scale = min(1.0, MAX_SIDE / max(height, width))
    if scale < 1.0:
        image = cv2.resize(image, (round(width * scale), round(height * scale)), interpolation=cv2.INTER_AREA)
    lab = cv2.cvtColor(image, cv2.COLOR_BGR2LAB)
    lightness, a, b = cv2.split(lab)
    lightness = cv2.createCLAHE(clipLimit=2.0, tileGridSize=(8, 8)).apply(lightness)
    return cv2.cvtColor(cv2.merge((lightness, a, b)), cv2.COLOR_LAB2BGR)


_UPI_ID = re.compile(r"^[a-z0-9][a-z0-9._-]{1,255}@[a-z][a-z0-9.-]{1,63}$")
_QR_DETECTOR = cv2.QRCodeDetector()


def read_upi_qr(image: np.ndarray) -> str:
    """The UPI ID from a payment QR printed on the bill ("upi://pay?pa=..."), or "".

    Many wholesalers print their UPI QR on the bill; reading it means the shop
    can pay them by UPI later without typing anything.
    """
    try:
        text, _, _ = _QR_DETECTOR.detectAndDecode(image)
    except cv2.error:
        return ""
    if not text or not text.lower().startswith("upi://pay?"):
        return ""
    payee = parse_qs(urlsplit(text).query).get("pa", [""])[0].strip().lower()
    return payee if _UPI_ID.match(payee) else ""


def _mean_score(lines: list[OcrLine]) -> float:
    return fmean(line.score for line in lines) if lines else 0.0


def _for_orientation_check(image: np.ndarray) -> np.ndarray:
    """A shrunken copy for the box-only sideways check: about a quarter of the detection time."""
    scale = ORIENTATION_SIDE / max(image.shape[:2])
    if scale >= 1.0:
        return image
    return cv2.resize(image, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA)


def is_sideways(quads: list) -> bool:
    """True when most text boxes are taller than wide: the bill was photographed
    in landscape, so its lines of text run up and down the image."""
    tall = wide = 0
    for quad in quads:
        (x0, y0), (x1, y1), _, (x3, y3) = quad
        width = math.hypot(x1 - x0, y1 - y0)
        height = math.hypot(x3 - x0, y3 - y0)
        if height > 1.5 * width:
            tall += 1
        elif width > 1.5 * height:
            wide += 1
    return tall >= 5 and tall > 2 * wide


GOOD_READ = 0.85  # mean OCR confidence of a page read the right way up
RETRY_SCALES = (0.8, 1.25)  # try downscaled first (~64% pixels), upscale only if needed


def trustworthy(bill: ParsedBill, check: Verification) -> bool:
    """Every item line multiplies out and the totals reconcile."""
    every_line_checked = check.lines_checked == len(bill.items) > 0
    return (
        bill.total is not None
        and every_line_checked
        and check.lines_ok == check.lines_checked
        and check.totals_reconcile is not False
        and check.items_match_subtotal is not False
    )


def check_score(bill: ParsedBill, check: Verification) -> float:
    """How much of the bill's own arithmetic holds: used to choose between readings."""
    lines = check.lines_ok / max(len(bill.items), 1)
    return (
        2.0 * lines
        + 2.0 * (check.totals_reconcile is True)
        + 1.0 * (check.items_match_subtotal is not False)
        + 1.0 * (bill.total is not None)
        + 0.5 * bool(bill.supplierName)
        + 0.5 * bool(bill.billDate)
    )


class BillReader:
    """Reads a bill photo into the JSON shape the app's review form expects."""

    def __init__(self, ocr: OcrEngine) -> None:
        self._ocr = ocr

    def _read_upright(self, image: np.ndarray, fixed_rotation: int | None = None) -> tuple[list[OcrLine], int | None]:
        """OCR lines of the page turned the right way up, plus the winning rotation.

        Shopkeepers often hold a bill sideways (or upside down). A quick
        box-only pass spots a sideways page; we then try each rotation and keep
        the one the recogniser reads most confidently.
        """
        if fixed_rotation is not None:
            rotated = image if fixed_rotation == -1 else cv2.rotate(image, fixed_rotation)
            return self._ocr(rotated), fixed_rotation

        detect = getattr(self._ocr, "detect", None)
        best: list[OcrLine] = []
        best_rotation: int | None = None
        if detect is not None and is_sideways(detect(_for_orientation_check(image))):
            tries: tuple[int, ...] = (cv2.ROTATE_90_CLOCKWISE, cv2.ROTATE_90_COUNTERCLOCKWISE)
        else:
            best = self._ocr(image)
            best_rotation = -1
            if not best or _mean_score(best) >= GOOD_READ:
                return best, best_rotation
            tries = (cv2.ROTATE_180,)
        for rotation in tries:
            lines = self._ocr(cv2.rotate(image, rotation))
            if _mean_score(lines) > _mean_score(best):
                best = lines
                best_rotation = rotation
            if _mean_score(best) >= GOOD_READ:
                break
        return best, best_rotation

    def _parse(
        self,
        image: np.ndarray,
        profiles: Sequence[SupplierProfile],
        fixed_rotation: int | None = None,
    ) -> tuple[ParsedBill, Verification, int | None]:
        lines, rotation = self._read_upright(image, fixed_rotation=fixed_rotation)
        bill = parse_bill(build_rows(lines), profiles)
        return bill, verify(bill, _mean_score(lines)), rotation

    def read_image(self, image: np.ndarray, profiles: Sequence[SupplierProfile] = ()) -> dict:
        """Reads a bill. If the bill's own arithmetic does not check out, the photo is read
        again at another scale and the reading that passes more of the checks is kept.

        On a curved or tilted page, rows can sit a few pixels apart, so a tiny change in
        where the OCR draws its boxes moves a number into the wrong row. A second reading
        draws different boxes; the self-check (qty x rate = amount, items vs totals) says
        which reading is right. A bill that already adds up is read only once.
        """
        prepared = prepare_image(image)
        bill, check, rotation = self._parse(prepared, profiles)
        for scale in RETRY_SCALES:
            if trustworthy(bill, check):
                break
            interpolation = cv2.INTER_CUBIC if scale > 1 else cv2.INTER_AREA
            retry = cv2.resize(prepared, None, fx=scale, fy=scale, interpolation=interpolation)
            other, other_check, _ = self._parse(retry, profiles, fixed_rotation=rotation)
            if check_score(other, other_check) > check_score(bill, check):
                bill, check = other, other_check
        return {
            "supplierName": bill.supplierName,
            "supplierGstin": bill.supplierGstin,
            "supplierPhone": bill.supplierPhone,
            "supplierUpi": read_upi_qr(prepared),
            "billNumber": bill.billNumber,
            "billDate": bill.billDate or "",
            "items": bill.items,
            "subtotal": bill.subtotal,
            "discount": bill.discount,
            "tax": bill.tax,
            "roundOff": bill.roundOff,
            "total": bill.total,
            "taxIncluded": bill.taxIncluded,
            "previousBalance": bill.previousBalance,
            "outstanding": bill.outstanding,
            "layout": bill.layout,
            "learnedFrom": bill.learnedFrom,
            "confidence": check.confidence,
            "notes": " ".join(check.notes),
        }

    def read(self, data: bytes, profiles: Sequence[SupplierProfile] = ()) -> dict:
        """Reads a bill from the uploaded photo bytes."""
        return self.read_image(decode_image(data), profiles)
