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
from app.profiles import SupplierProfile
from app.verify import verify

MAX_SIDE = 2000  # larger photos add time but not accuracy


class ImageDecodeError(ValueError):
    """The upload could not be decoded as an image."""


def decode_image(data: bytes) -> np.ndarray:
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


def read_upi_qr(image: np.ndarray) -> str:
    """The UPI ID from a payment QR printed on the bill ("upi://pay?pa=..."), or "".

    Many wholesalers print their UPI QR on the bill; reading it means the shop
    can pay them by UPI later without typing anything.
    """
    try:
        text, _, _ = cv2.QRCodeDetector().detectAndDecode(image)
    except cv2.error:
        return ""
    if not text or not text.lower().startswith("upi://pay?"):
        return ""
    payee = parse_qs(urlsplit(text).query).get("pa", [""])[0].strip().lower()
    return payee if _UPI_ID.match(payee) else ""


def _mean_score(lines: list[OcrLine]) -> float:
    return fmean(line.score for line in lines) if lines else 0.0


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


class BillReader:
    """Reads a bill photo into the JSON shape the app's review form expects."""

    def __init__(self, ocr: OcrEngine) -> None:
        self._ocr = ocr

    def _read_upright(self, image: np.ndarray) -> list[OcrLine]:
        """OCR lines of the page turned the right way up.

        Shopkeepers often hold a bill sideways (or upside down). A quick
        box-only pass spots a sideways page; we then try each rotation and keep
        the one the recogniser reads most confidently.
        """
        detect = getattr(self._ocr, "detect", None)
        best: list[OcrLine] = []
        if detect is not None and is_sideways(detect(image)):
            tries: tuple[int, ...] = (cv2.ROTATE_90_CLOCKWISE, cv2.ROTATE_90_COUNTERCLOCKWISE)
        else:
            best = self._ocr(image)
            if not best or _mean_score(best) >= GOOD_READ:
                return best
            tries = (cv2.ROTATE_180,)
        for rotation in tries:
            lines = self._ocr(cv2.rotate(image, rotation))
            if _mean_score(lines) > _mean_score(best):
                best = lines
            if _mean_score(best) >= GOOD_READ:
                break
        return best

    def read_image(self, image: np.ndarray, profiles: Sequence[SupplierProfile] = ()) -> dict:
        lines = self._read_upright(prepare_image(image))
        bill = parse_bill(build_rows(lines), profiles)
        check = verify(bill, _mean_score(lines))
        return {
            "supplierName": bill.supplierName,
            "supplierGstin": bill.supplierGstin,
            "supplierPhone": bill.supplierPhone,
            "supplierUpi": read_upi_qr(image),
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
        return self.read_image(decode_image(data), profiles)
