"""Khata milan figures, learned supplier layouts and the profiles the phone sends."""

import pytest
from fastapi.testclient import TestClient

from app.knowledge import tokens
from app.layout import build_rows
from app.main import create_app
from app.parser import header_key, parse_bill
from app.profiles import MAX_COLUMNS, MAX_PROFILES, clean_profiles, match_profile, supplier_key
from app.security import UploadError
from app.settings import Settings
from tests.python.conftest import make_line
from tests.python.test_parser import marg_bill_lines


def parse(lines, profiles=()):
    return parse_bill(build_rows(lines), profiles)


# --- The supplier's own account (khata milan) --------------------------------


def test_marg_bill_reads_the_suppliers_own_account():
    bill = parse(marg_bill_lines())
    assert (bill.previousBalance, bill.outstanding) == (4361.0, 9387.0)  # PREV.BAL and TOTAL O/S
    assert not any("does not equal the outstanding" in note for note in bill.notes)  # 4,361 + 5,026 = 9,387


def test_account_figures_that_do_not_add_up_are_pointed_out():
    lines = [
        make_line("Item", 100, 10),
        make_line("Qty", 400, 10),
        make_line("Rate", 500, 10),
        make_line("Amount", 700, 10),
        make_line("Soap", 100, 40),
        make_line("10", 400, 40),
        make_line("50.00", 500, 40),
        make_line("500.00", 700, 40),
        make_line("Grand Total", 500, 80),
        make_line("500.00", 700, 80),
        make_line("Old Balance", 100, 120),
        make_line("1,000.00", 300, 120),
        make_line("Closing Balance", 500, 120),
        make_line("1,700.00", 700, 120),
    ]
    bill = parse(lines)
    assert (bill.previousBalance, bill.outstanding) == (1000.0, 1700.0)
    assert any("does not equal the outstanding" in note for note in bill.notes)


def test_the_item_table_layout_is_reported_for_learning():
    layout = parse(marg_bill_lines()).layout
    assert layout["headers"][:3] == ["S.", "Qty.", "Description of Goods"]
    assert layout["kinds"][1] == "qty" and layout["kinds"][5] == "rate"  # N.RATE is the rate paid
    assert len(layout["lines"]) == 5
    assert layout["lines"][0][1] == "2"  # the quantity hugging the description is in the Qty column
    assert layout["lines"][0][5] == "274.45"


# --- Learned supplier layouts ----------------------------------------------------


def unknown_header_bill(supplier="Ravi Traders", gstin="07AAKFR4821C1ZE"):
    """A supplier whose software prints the net rate as "N.R.", a header no vocabulary knows."""
    lines = [make_line(supplier.upper(), 300, 0, height=30)]
    if gstin:
        lines.append(make_line(f"GSTIN: {gstin}", 300, 40))
    lines += [
        make_line("Item", 100, 80),
        make_line("Qty", 400, 80),
        make_line("Rate", 500, 80),
        make_line("N.R.", 600, 80),
        make_line("Amount", 700, 80),
    ]
    for i, (name, qty, mrp, net) in enumerate([("Soap 100g", 2, 100, 55), ("Shampoo 200ml", 3, 200, 120)]):
        y = 110 + 30 * i
        lines += [
            make_line(name, 100, y),
            make_line(str(qty), 400, y),
            make_line(f"{mrp}.00", 500, y),
            make_line(f"{net}.00", 600, y),
            make_line(f"{qty * net}.00", 700, y),
        ]
    return [*lines, make_line("Grand Total", 500, 180), make_line("470.00", 700, 180)]


def test_without_a_learned_layout_an_unknown_net_rate_header_is_missed():
    bill = parse(unknown_header_bill())
    assert [item["rate"] for item in bill.items] == [100.0, 200.0]  # the MRP, wrongly
    assert bill.layout["kinds"][3] == "ignore"
    assert not bill.learnedFrom


@pytest.mark.parametrize(
    "profile",
    [
        {"name": "Somebody Else", "gstin": "07AAKFR4821C1ZE", "columns": {"n r": "net_rate"}},  # matched by GSTIN
        {"name": "Ravi Traders", "columns": {"n r": "net_rate"}},  # matched by name
    ],
)
def test_a_learned_layout_reads_that_suppliers_next_bill_right(profile):
    bill = parse(unknown_header_bill(), clean_profiles([profile]))
    assert [(item["rate"], item["mrp"]) for item in bill.items] == [(55.0, 100.0), (120.0, 200.0)]
    assert bill.learnedFrom == profile["name"]
    assert any("learned" in note for note in bill.notes)


def test_another_suppliers_layout_is_not_applied():
    profiles = clean_profiles([{"name": "Glamour Cosmetics", "columns": {"n r": "net_rate"}}])
    bill = parse(unknown_header_bill(gstin=""), profiles)
    assert not bill.learnedFrom
    assert bill.items[0]["rate"] == 100.0


# --- Profiles sent by the phone ------------------------------------------------------


def test_keeps_valid_columns_and_drops_everything_else():
    [profile] = clean_profiles(
        [
            {
                "name": "Ravi Traders",
                "gstin": "07aakfr4821c1ze",
                "columns": {
                    "n r": "net_rate",
                    "rate": "mrp",
                    "<script>": "rate",  # not a header key
                    "qty": "drop table",  # not a column kind
                    "x" * 41: "amount",  # too long
                    "amt": 5,  # not a string
                },
            }
        ]
    )
    assert profile.columns == {"n r": "net_rate", "rate": "mrp"}
    assert profile.gstin == "07AAKFR4821C1ZE"
    assert profile.name_key == "ravi traders"


@pytest.mark.parametrize(
    "item",
    [None, "text", {"columns": {"n r": "rate"}}, {"name": "X", "columns": "n r"}, {"name": "X", "columns": {}}],
)
def test_unusable_entries_are_skipped(item):
    assert clean_profiles([item]) == ()


def test_a_payload_that_is_not_a_list_is_rejected():
    with pytest.raises(UploadError):
        clean_profiles({"name": "X"})
    assert clean_profiles(None) == ()


def test_sizes_are_capped():
    many = [{"name": f"S{i}", "columns": {f"h{j}": "qty" for j in range(50)}} for i in range(500)]
    profiles = clean_profiles(many)
    assert len(profiles) == MAX_PROFILES
    assert all(len(p.columns) <= MAX_COLUMNS for p in profiles)


def test_a_bad_gstin_is_dropped_but_the_layout_kept():
    [profile] = clean_profiles([{"name": "X", "gstin": "not-a-gstin", "columns": {"n r": "rate"}}])
    assert profile.gstin == ""


def test_matches_by_gstin_before_name():
    profiles = clean_profiles(
        [
            {"name": "Ravi Traders", "columns": {"a": "qty"}},
            {"name": "Ravi Traders Pvt Ltd", "gstin": "07AAKFR4821C1ZE", "columns": {"b": "qty"}},
        ]
    )
    assert match_profile(profiles, "07AAKFR4821C1ZE", "Ravi Traders").columns == {"b": "qty"}
    assert match_profile(profiles, "", "M/s. Ravi  Traders").columns == {"a": "qty"}
    assert match_profile(profiles, "", "Someone Else") is None


def test_supplier_key_matches_the_apps_rule():
    assert supplier_key("M/s. Shree Balaji & Sons") == "shree balaji and sons"


@pytest.mark.parametrize(("text", "key"), [("N.R.", "n r"), ("Disc %", "disc %"), ("  Rate (Rs) ", "rate rs")])
def test_header_key_is_the_same_rule_as_the_phone(text, key):
    assert header_key(text) == key == " ".join(tokens(text))


# --- Through the API ------------------------------------------------------------------

JPEG = "/9j/4AAAAAAAAAAAAAAAAAAAAAAAAAAA"


class RecordingReader:
    def __init__(self):
        self.profiles = None

    def read(self, data: bytes, profiles=()) -> dict:
        self.profiles = profiles
        return {"supplierName": "Ravi Traders", "total": 470.0}


def test_learned_layouts_reach_the_reader_validated():
    reader = RecordingReader()
    client = TestClient(create_app(reader, Settings()))
    body = {
        "imageBase64": JPEG,
        "mimeType": "image/jpeg",
        "supplierProfiles": [{"name": "Ravi Traders", "columns": {"n r": "net_rate", "bad key!": "rate"}}],
    }
    assert client.post("/api/bills/extract", json=body).status_code == 200
    assert [p.columns for p in reader.profiles] == [{"n r": "net_rate"}]


def test_malformed_layouts_are_rejected():
    client = TestClient(create_app(RecordingReader(), Settings()))
    body = {"imageBase64": JPEG, "mimeType": "image/jpeg", "supplierProfiles": "everything"}
    assert client.post("/api/bills/extract", json=body).status_code == 400
