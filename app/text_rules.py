"""Domain rules for reading numbers, dates and GSTINs from OCR text on Indian bills."""

from __future__ import annotations

import re
from datetime import date

MONTHS = {
    m: i
    for i, m in enumerate(("jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"), start=1)
}

# Characters OCR commonly confuses inside numbers.
_DIGIT_FIXES = str.maketrans({"O": "0", "o": "0", "D": "0", "l": "1", "I": "1", "|": "1", "S": "5", "B": "8"})
_NUMBER_TOKEN = re.compile(r"^\(?-?\)?\d[\d,]*(?:\.\d{1,2})?$")
_CURRENCY = re.compile(r"₹|\brs\.?|\binr\b|/-$", re.IGNORECASE)


def parse_number(token: str) -> float | None:
    """Parses one token such as '1,23,456.50', 'Rs.1768', '(-)0.40' or '-0.31'.

    Percentages ('9%') are not amounts and return None.
    """
    text = _CURRENCY.sub("", token.strip()).strip(":=").strip()
    if not text or text.endswith("%"):
        return None
    negative = text.startswith(("-", "(-)", "(-"))
    text = text.replace("(-)", "").replace("(", "").replace(")", "").lstrip("-+")
    # Only repair look-alike letters when the token is otherwise numeric.
    if sum(ch.isdigit() for ch in text) >= max(1, len(text) // 2):
        text = text.translate(_DIGIT_FIXES)
    # OCR often reads the comma in "1,275.00" as a dot: only the last dot is decimal.
    if text.count(".") > 1:
        head, _, tail = text.rpartition(".")
        text = f"{head.replace('.', ',')}.{tail}"
    if not _NUMBER_TOKEN.match(text):
        return None
    try:
        value = float(text.replace(",", ""))
    except ValueError:
        return None
    return -value if negative else value


def numbers_in(text: str) -> list[float]:
    """All amounts in a piece of text, ignoring percentages like '9%' or '@ 2.5 %'."""
    # Glue "(-) 0.40" and "- 0.40" together before splitting.
    text = re.sub(r"\(-\)\s+", "(-)", text)
    text = re.sub(r"(?<!\S)-\s+(?=\d)", "-", text)
    tokens = text.replace("@", " ").split()
    values = []
    for index, token in enumerate(tokens):
        if index + 1 < len(tokens) and tokens[index + 1] == "%":
            continue
        value = parse_number(token)
        if value is not None:
            values.append(value)
    return values


_UNIT_SUFFIX = re.compile(r"(?<=\d)\s*/?\s*(pcs|pc|nos|no|box|set|sets|pkt|dz|doz|kg|gm|g|ltr|ml|pair|prs)\.?$", re.I)
_PERCENT_SUFFIX = re.compile(r"(?<=\d)\s*%$")


def cell_number(text: str, percent: bool = False) -> float | None:
    """The number in one table cell, allowing a unit ("299.00/pcs", "1.00Pcs.", "2 pcs")
    and, for percentage columns, a trailing "%" ("42.00 %")."""
    cleaned = _UNIT_SUFFIX.sub("", text.strip())
    if percent:
        cleaned = _PERCENT_SUFFIX.sub("", cleaned)
    values = numbers_in(cleaned)
    return values[0] if values else None


def is_number_text(text: str) -> bool:
    """True when the whole OCR box is a single amount (a table cell)."""
    return parse_number(text.replace(" ", "")) is not None


_DATE_PATTERNS = (
    re.compile(r"\b(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{4}|\d{2})\b"),
    # Month names; OCR may read the "O" of "Oct"/"Nov" as a zero.
    re.compile(r"\b(\d{1,2})[\s\-/.]*([A-Za-z0][A-Za-z]{2})[A-Za-z]*[\s\-/.,]*(\d{4}|\d{2})\b"),
)


def find_date(text: str) -> str | None:
    """Finds a day-first date (as written on Indian bills) and returns it as YYYY-MM-DD."""
    for pattern in _DATE_PATTERNS:
        for match in pattern.finditer(text):
            day_text, month_text, year_text = match.groups()
            month = int(month_text) if month_text.isdigit() else MONTHS.get(month_text[:3].lower().replace("0", "o"))
            if not month:
                continue
            year = int(year_text) + (2000 if len(year_text) == 2 else 0)
            try:
                parsed = date(year, month, int(day_text))
            except ValueError:
                continue
            if 2000 <= parsed.year <= 2100:
                return parsed.isoformat()
    return None


# GSTIN: 2-digit state, 10-char PAN (5 letters, 4 digits, 1 letter), entity code, 'Z', checksum.
_GSTIN_ALPHABET = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ"
_TO_DIGIT = str.maketrans({"O": "0", "D": "0", "Q": "0", "I": "1", "L": "1", "Z": "2", "S": "5", "B": "8", "G": "6"})
_TO_LETTER = str.maketrans({"0": "O", "1": "I", "2": "Z", "5": "S", "8": "B", "6": "G"})
_DIGIT_POSITIONS = (0, 1, 7, 8, 9, 10)
_LETTER_POSITIONS = (2, 3, 4, 5, 6, 11)
_GSTIN_SHAPE = re.compile(r"^\d{2}[A-Z]{5}\d{4}[A-Z][0-9A-Z]Z[0-9A-Z]$")


def gstin_checksum(first14: str) -> str:
    """Official GSTIN check character (mod-36 Luhn variant)."""
    total = 0
    for index, char in enumerate(first14):
        product = _GSTIN_ALPHABET.index(char) * (2 if index % 2 else 1)
        total += product // 36 + product % 36
    return _GSTIN_ALPHABET[(36 - total % 36) % 36]


def _repair_gstin(candidate: str) -> str:
    chars = list(candidate)
    for i in _DIGIT_POSITIONS:
        chars[i] = chars[i].translate(_TO_DIGIT)
    for i in _LETTER_POSITIONS:
        chars[i] = chars[i].translate(_TO_LETTER)
    if chars[13] == "2":
        chars[13] = "Z"
    return "".join(chars)


# Digits may be grouped with spaces, dashes or dots ("895.000.1234"); a decimal amount never
# matches because the 10 digits must not be followed by more digits.
_MOBILE = re.compile(r"(?<![\dA-Za-z.])(?:\+?91[\s-]*|0)?([6-9](?:[\s.-]?\d){9})(?![\d])")


def find_mobile(text: str) -> str | None:
    """An Indian mobile number in WhatsApp form ("919876543210"), or None.

    OCR often reads "O" for "0" inside numbers; letters next to digits (a GSTIN) never match.
    """
    fixed = re.sub(r"(?<=\d)[Oo](?=\d)", "0", text)
    fixed = re.sub(r"(?<=\d)[lI|](?=\d)", "1", fixed)
    match = _MOBILE.search(fixed)
    return "91" + re.sub(r"\D", "", match.group(1)) if match else None


def find_gstin(text: str) -> tuple[str, bool] | None:
    """Finds a GSTIN, fixing OCR look-alikes by position. Returns (gstin, checksum_ok)."""
    compact = re.sub(r"[^0-9A-Za-z]", "", text).upper()
    shaped = [
        candidate
        for start in range(0, max(0, len(compact) - 14))
        if _GSTIN_SHAPE.match(candidate := _repair_gstin(compact[start : start + 15]))
    ]
    # Prefer a window whose checksum verifies; repairs can create false shapes.
    for candidate in shaped:
        if gstin_checksum(candidate[:14]) == candidate[14]:
            return candidate, True
    return (shaped[0], False) if shaped else None
