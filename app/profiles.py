"""Supplier bill layouts that a shop has taught Hisaab.

When the shopkeeper corrects a scanned bill, the phone works out which printed
column really held the quantity, net rate, MRP or amount, and saves that as the
supplier's layout in the shop's own account. Each later scan sends those layouts
along; the parser uses the one whose GSTIN or name matches the bill. The server
stores nothing: the layouts live with the shop's data.

Everything here arrives from the client, so it is validated and size-capped.
"""

from __future__ import annotations

import re
from collections.abc import Sequence
from dataclasses import dataclass, field

from app.security import UploadError

MAX_PROFILES = 100
MAX_COLUMNS = 20
MAX_KEY_LENGTH = 40
KINDS = frozenset({"qty", "name", "unit", "rate", "net_rate", "mrp", "disc_pct", "sch_pct", "amount", "ignore"})
_GSTIN = re.compile(r"^[0-9]{2}[A-Z0-9]{13}$")
_HEADER_KEY = re.compile(r"^[a-z0-9%]+( [a-z0-9%]+)*$")
_CONTROL = re.compile(r"[\x00-\x1f\x7f]")


@dataclass(frozen=True)
class SupplierProfile:
    """What Hisaab knows about a supplier's bill: name, GSTIN and learned column layout."""

    name: str
    name_key: str
    gstin: str = ""
    columns: dict[str, str] = field(default_factory=dict)  # header key ("n r") -> column kind


def supplier_key(name: str) -> str:
    """Same rule as the app's supplierKey: "M/s. Shree Balaji Hosiery" -> "shree balaji hosiery"."""
    text = re.sub(r"^m\s*/\s*s\.?\s*", "", str(name).lower())
    return re.sub(r"[\W_]+", " ", text.replace("&", " and ")).strip()


def clean_profiles(raw: object) -> tuple[SupplierProfile, ...]:
    """Validates `supplierProfiles` from a scan request. Bad entries are dropped;
    a payload that is not a list at all is rejected."""
    if raw is None:
        return ()
    if not isinstance(raw, list):
        raise UploadError(400, "supplierProfiles must be a list.")
    profiles = []
    for item in raw[:MAX_PROFILES]:
        if not isinstance(item, dict):
            continue
        name = _CONTROL.sub(" ", str(item.get("name") or "")).strip()[:120]
        gstin = str(item.get("gstin") or "").strip().upper()
        columns = item.get("columns")
        if not name or not isinstance(columns, dict):
            continue
        kept = {
            key: kind
            for key, kind in list(columns.items())[:MAX_COLUMNS]
            if isinstance(key, str) and len(key) <= MAX_KEY_LENGTH and _HEADER_KEY.match(key) and kind in KINDS
        }
        if kept:
            profiles.append(SupplierProfile(name, supplier_key(name), gstin if _GSTIN.match(gstin) else "", kept))
    return tuple(profiles)


def match_profile(profiles: Sequence[SupplierProfile], gstin: str, name: str) -> SupplierProfile | None:
    """The layout for this bill's supplier: by GSTIN first (exact), then by name."""
    if gstin:
        for profile in profiles:
            if profile.gstin and profile.gstin == gstin:
                return profile
    key = supplier_key(name)
    if key:
        for profile in profiles:
            if profile.name_key == key:
                return profile
    return None
