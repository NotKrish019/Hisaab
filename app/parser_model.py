"""Shared types, column/totals vocabularies, and small geometry helpers for bill parsing."""

from __future__ import annotations

import re
from dataclasses import dataclass, field

from app.layout import Box

# --- Table header vocabulary -------------------------------------------------
# Which header words mean Qty, Net rate, MRP, Disc % ... comes from the OKF knowledge
# bundle (knowledge/bill-columns/), so a new supplier's headers are added there, not here.
CORE_COLUMNS = {"name", "qty", "rate", "amount"}
NUMERIC_COLUMNS = {"qty", "rate", "net_rate", "mrp", "disc_pct", "sch_pct", "amount"}
NUMERIC_LIKE = re.compile(r"^[\s\d.,:%@()/\-₹]*$")  # serial numbers, HSN codes, "18%"

# --- Totals & footer vocabulary ----------------------------------------------
PREVIOUS = re.compile(r"previous|prev\.?\s*bal|old\s*bal|opening\s*bal|balance\s*b/?f", re.I)
ROUND = re.compile(r"round(ed)?\s*-?\s*off|rounding|\br\s*/\s*off\b|coin\s*adj", re.I)
# Tolerates OCR misreads such as "COST" or "CG5T" for CGST, and dotted "S.G.S.T.".
TAX_PART = re.compile(r"\b(c|s|i|ut)\.?\s?[gq6co]\.?\s?[s5]\.?\s?t\b", re.I)
TAX_TOTAL = re.compile(r"total\s*(tax|gst)|gst\s*amount|tax\s*amount", re.I)
DISCOUNT = re.compile(r"discount|\bdisc\b|\bless\b|scheme", re.I)
SUBTOTAL = re.compile(r"sub\s*-?\s*total|gross\s*(amount|amt|total|value)?|total\s*before\s*tax", re.I)
TAXABLE = re.compile(r"taxable\s*(amount|amt|value)?", re.I)
TOTAL_STRONG = re.compile(
    r"grand\s*total|net\s*(payable|amount|amt|total|value)|amount\s*payable|total\s*payable|"
    r"bill\s*amount|invoice\s*(total|amount|value)|total\s*amount",
    re.I,
)
TOTAL_WEAK = re.compile(r"^\W*total\b", re.I)
# "TOTAL ITEMS : 11", "TOTAL QTY. 8.000": counts, never money.
COUNT_LABEL = re.compile(r"total\s*(items?|qty|quantity|pcs|nos)\b", re.I)
TOTALS_ANY = (PREVIOUS, ROUND, TAX_PART, TAX_TOTAL, SUBTOTAL, TAXABLE, TOTAL_STRONG, TOTAL_WEAK)
FOOTER = re.compile(r"e\s*\.?\s*&\s*o\s*\.?\s*e|authori[sz]ed|signatory|terms|goods once sold", re.I)


@dataclass
class ParsedBill:
    """Structured bill extracted from OCR rows."""

    supplierName: str = ""
    supplierGstin: str = ""
    supplierPhone: str = ""
    gstinVerified: bool = False
    billNumber: str = ""
    billDate: str | None = None
    items: list[dict] = field(default_factory=list)
    subtotal: float | None = None
    discount: float = 0.0
    tax: float = 0.0
    roundOff: float = 0.0
    total: float | None = None
    taxIncluded: bool = False  # GST already inside the item amounts (MRP-based bills)
    # The supplier's own account, printed in the footer of many bills (khata milan).
    previousBalance: float | None = None  # "PREV.BAL": what they say was owed before this bill
    outstanding: float | None = None  # "TOTAL O/S": what they say is owed including this bill
    # The item table as read: header texts and each item's cell texts by column, so the
    # phone can learn this supplier's layout from the shopkeeper's corrections.
    layout: dict | None = None
    learnedFrom: str = ""  # set when a learned supplier layout was used
    notes: list[str] = field(default_factory=list)


@dataclass
class Column:
    """Horizontal span of one table column derived from the header row."""

    kind: str
    left: float
    right: float
    header: str = ""


def join_boxes(boxes: list[Box]) -> Box:
    """Merges adjacent OCR boxes into one bounding box preserving reading order."""
    return Box(
        " ".join(b.text for b in boxes),
        min(b.score for b in boxes),
        min(b.x0 for b in boxes),
        min(b.y0 for b in boxes),
        max(b.x1 for b in boxes),
        max(b.y1 for b in boxes),
    )


def is_footer(text: str) -> bool:
    """Terms, "E.&O.E.", signatures. A line that also carries the grand total is not the
    footer: "...WITHOUT AUTHORISED PRINTED RECEIPT | INVOICE VALUE 3495.00"."""
    return bool(FOOTER.search(text)) and not TOTAL_STRONG.search(text)


def is_totals_row(text: str) -> bool:
    """True when a row looks like a subtotal, GST, discount, round-off, or grand-total line."""
    return any(pattern.search(text) for pattern in TOTALS_ANY) or bool(DISCOUNT.search(text))
