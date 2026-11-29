import pytest

from app.layout import build_rows
from app.parser import classify_header, parse_bill, totals_pairs
from tests.python.conftest import classic_bill_lines, make_line


def parse(lines):
    return parse_bill(build_rows(lines))


def test_reads_a_complete_gst_invoice(classic_lines):
    bill = parse(classic_lines)
    assert bill.supplierName == "New India Cosmetics"
    assert bill.supplierGstin == "09AAAAA0000A1Z0"
    assert bill.supplierPhone == "919338039615"  # letterhead number, not the buyer block
    assert bill.gstinVerified
    assert bill.billNumber == "NIC/26-27/493"
    assert bill.billDate == "2026-10-27"
    assert bill.items == [
        {"name": "Lakme Eyeconic Kajal", "qty": 12, "unit": "", "rate": 141.0, "amount": 1692.0},
        {"name": "Kids T-Shirt Round Neck", "qty": 6, "unit": "", "rate": 31.0, "amount": 186.0},
    ]
    assert (bill.subtotal, bill.tax, bill.roundOff, bill.total) == (1878.0, 338.04, -0.04, 2216.0)


@pytest.mark.parametrize("angle", [-3, 2.5])
def test_tilted_photo_reads_the_same(angle):
    bill = parse(classic_bill_lines(angle_deg=angle))
    assert bill.total == 2216.0
    assert len(bill.items) == 2
    assert bill.tax == pytest.approx(338.04)


def test_perspective_drift_does_not_shift_totals():
    # Amounts on the right sit 14px lower than their labels (more than half a line).
    bill = parse(classic_bill_lines(drift=14))
    assert (bill.subtotal, bill.tax, bill.roundOff, bill.total) == (1878.0, 338.04, -0.04, 2216.0)


def test_buyer_gstin_is_not_taken_as_supplier():
    lines = [line for line in classic_bill_lines() if not line.text.startswith("GSTIN: 09AAAAA")]
    assert parse(lines).supplierGstin == ""


def test_item_named_round_neck_does_not_end_the_table(classic_lines):
    assert "Kids T-Shirt Round Neck" in [item["name"] for item in parse(classic_lines).items]


def test_ocr_misread_tax_labels_are_understood():
    lines = [
        make_line("Item", 50, 10),
        make_line("Qty", 400, 10),
        make_line("Rate", 500, 10),
        make_line("Amount", 600, 10),
        make_line("Ladies Nighty", 50, 40),
        make_line("10", 400, 40),
        make_line("200.00", 500, 40),
        make_line("2,000.00", 600, 40),
        make_line("Sub Total", 300, 80),
        make_line("2,000.00", 600, 80),
        make_line("COST 0 2.5%", 300, 105),
        make_line("50.00", 600, 105),  # "CGST @ 2.5%"
        make_line("SGST 0 2.54", 300, 130),
        make_line("50.00", 600, 130),  # % misread as 4
        make_line("Net Payable", 300, 155),
        make_line("2,100.00", 600, 155),
    ]
    bill = parse(lines)
    assert bill.tax == 100.0
    assert bill.total == 2100.0


def test_previous_balance_is_not_added_to_the_bill():
    lines = [
        make_line("Particulars", 50, 10),
        make_line("Qty", 400, 10),
        make_line("Rate", 500, 10),
        make_line("Amt", 600, 10),
        make_line("Cotton Leggings", 50, 40),
        make_line("20", 400, 40),
        make_line("120.00", 500, 40),
        make_line("2,400.00", 600, 40),
        make_line("Total", 300, 80),
        make_line("2,400.00", 600, 80),
        make_line("Previous Balance", 300, 105),
        make_line("5,000.00", 600, 105),
        make_line("Grand Total", 300, 130),
        make_line("7,400.00", 600, 130),
    ]
    bill = parse(lines)
    assert bill.total == 2400.0
    assert any("previous balance" in note for note in bill.notes)


def test_left_aligned_names_under_a_centred_header():
    lines = [
        make_line("Sr", 90, 10),
        make_line("Product Name", 280, 10),
        make_line("Qty", 600, 10),
        make_line("Rate", 700, 10),
        make_line("Amount", 820, 10),
        make_line("1", 90, 40),
        make_line("Veet", 120, 40),
        make_line("Hair Removal Cream 50g", 170, 40),
        make_line("1", 610, 40),
        make_line("97.00", 700, 40),
        make_line("97.00", 830, 40),
        make_line("Total", 600, 80),
        make_line("97.00", 830, 80),
    ]
    assert parse(lines).items[0]["name"] == "Veet Hair Removal Cream 50g"


def test_without_a_header_arithmetic_picks_qty_and_rate():
    lines = [
        make_line("Sharma Hosiery", 100, 10, height=34),
        make_line("Memo No. 77", 50, 60),
        make_line("Ladies Nighty Printed", 50, 120),
        make_line("12", 400, 120),
        make_line("190", 500, 120),
        make_line("2280", 600, 120),
        make_line("Socks Pack of 3", 50, 150),
        make_line("6", 400, 150),
        make_line("95", 500, 150),
        make_line("570", 600, 150),
        make_line("Total", 300, 200),
        make_line("2850", 600, 200),
    ]
    bill = parse(lines)
    assert [(i["qty"], i["rate"], i["amount"]) for i in bill.items] == [(12, 190, 2280), (6, 95, 570)]
    assert bill.total == 2850
    assert any("No item table header" in note for note in bill.notes)


def test_wrapped_description_joins_the_previous_item():
    lines = [
        make_line("Description", 50, 10),
        make_line("Qty", 400, 10),
        make_line("Rate", 500, 10),
        make_line("Amount", 600, 10),
        make_line("Thermal Inner Set", 50, 40),
        make_line("2", 400, 40),
        make_line("350.00", 500, 40),
        make_line("700.00", 600, 40),
        make_line("(Size M)", 50, 62),
        make_line("Total", 300, 100),
        make_line("700.00", 600, 100),
    ]
    assert parse(lines).items[0]["name"] == "Thermal Inner Set (Size M)"


def test_signature_line_supplies_a_missing_name():
    lines = [
        make_line("TAX INVOICE", 300, 10, height=34),
        make_line("Item", 50, 60),
        make_line("Qty", 400, 60),
        make_line("Rate", 500, 60),
        make_line("Amount", 600, 60),
        make_line("Socks", 50, 90),
        make_line("6", 400, 90),
        make_line("95.00", 500, 90),
        make_line("570.00", 600, 90),
        make_line("Total", 300, 130),
        make_line("570.00", 600, 130),
        make_line("For Jai Ambe Hosiery", 500, 200),
    ]
    assert parse(lines).supplierName == "Jai Ambe Hosiery"


def test_empty_page():
    bill = parse([])
    assert bill.total is None
    assert bill.notes


@pytest.mark.parametrize(
    ("text", "kind"),
    [
        ("Description of Goods", "name"),
        ("Particulars", "name"),
        ("Qty", "qty"),
        ("aty", "qty"),
        ("Rate", "rate"),
        ("Amount", "amount"),
        ("Amt", "amount"),
        ("HSN", "ignore"),
        ("MRP", "mrp"),
        ("N.RATE", "rate"),
        ("DIS", "disc_pct"),
        ("Disc %", "disc_pct"),
        ("SCH", "sch_pct"),
        ("Disc Amt", "ignore"),
        ("S.No", "ignore"),
        ("GST %", "ignore"),
        ("Unit", "unit"),
        ("Hello", None),
    ],
)
def test_classify_header(text, kind):
    assert classify_header(text) == kind


def test_totals_pairs_falls_back_to_rows_when_counts_differ():
    lines = [make_line("Grand Total", 300, 10), make_line("500.00", 600, 10), make_line("120.00", 600, 40)]
    assert totals_pairs(build_rows(lines)) == [("Grand Total", 500.0)]


def marg_bill_lines():
    """A Marg ERP wholesale bill (Sample Cosmetics Wholesale), boxes placed as OCR found them on the photo.

    Rate is the MRP, DIS the discount %, N.RATE the net rate the shop pays,
    and GST is already inside Amount. The GST summary grid shares rows with
    the totals block.
    """
    rows = [
        (0, [("SAMPLE COSMETICS WHOLESALE", 400, 300, 34)]),
        (60, [("Phone : 9876501234 , 9876505678", 380, 340, 20)]),
        (100, [("NEW STYLE COSMETICS", 200, 200, 20), ("GSTIN : 29ABCDE1234F1ZW", 600, 220, 20)]),
        (130, [("Invoice No.", 830, 90, 20), ("SC-004517", 1000, 90, 20)]),
        (160, [("PH.NO.: 9800011122", 200, 170, 20), ("Date", 830, 40, 20), ("14/10/2026", 1000, 100, 20)]),
    ]
    header = [
        ("S.", 199, 33),
        ("Qty.", 254, 53),
        ("Description of Goods", 353, 221),
        ("HSN", 845, 51),
        ("Rate", 919, 51),
        ("N.RATE", 983, 78),
        ("DIS", 1066, 47),
        ("SCH", 1116, 49),
        ("GST", 1163, 45),
        ("Amount", 1215, 83),
    ]
    rows.append((200, [(text, x, w, 20) for text, x, w in header]))
    items = [
        ("2", "FYC KOREAN GLASS BLEACH 270 GM", "499.00", "274.45", "45.00", "548.90"),
        ("2", "FYC HYDRA BOOST BLEACH 270GM", "499.00", "274.45", "45.00", "548.90"),
        ("2", "FYC R GLOW POP BOBA CREAM 50GM", "1099.00", "659.40", "40.00", "1318.80"),
        ("1", "FYC RED WINE KIT SMALL - 50 GM - 1495", "1750.00", "962.50", "45.00", "962.50"),
        ("1", "FYC WEDDING GLOW POUCH KIT", "2995.00", "1647.3", "45.00", "1647.25"),
    ]
    for i, (qty, name, rate, net, dis, amount) in enumerate(items):
        rows.append(
            (
                230 + 25 * i,
                [
                    (f"{i + 1}.", 214, 18, 18),
                    (qty, 337, 13, 18),
                    (name, 354, 300, 18),
                    ("33049990", 826, 76, 18),
                    (rate, 919, 55, 18),
                    (net, 1006, 56, 18),
                    (dis, 1067, 48, 18),
                    ("0.00", 1128, 37, 18),
                    ("18.00", 1170, 47, 18),
                    (amount, 1260, 62, 18),
                ],
            )
        )
    grid = ["CLASS", "TOTAL", "SCH", "DISC.", "SGST", "CGST", "TOT GST"]
    rows.append(
        (
            400,
            [(t, 200 + 90 * i, 60, 20) for i, t in enumerate(grid)]
            + [("SUB TOTAL", 1000, 110, 20), ("7575.42", 1240, 80, 20)],
        )
    )
    rows.append((425, [("1st Discount", 1000, 120, 20), ("3912.65", 1240, 80, 20)]))
    gst_rows = [
        ("GST 12.00", ["0.00"] * 6, "2nd Discount", "0.00"),
        ("GST 18.00", ["8939.00", "0.00", "3912.65", "383.38", "383.38", "766.76"], "SGST PAYBLE", "383.38"),
        ("GST 28.00", ["0.00"] * 6, "CGST PAYBLE", "383.38"),
        ("TOTAL", ["8939.00", "0.00", "3912.65", "383.38", "383.38", "766.76"], "ROUND OFF +/-", "-0.35"),
    ]
    for j, (label, cells, right_label, right_value) in enumerate(gst_rows):
        boxes = [(label, 200, 70, 20)] + [(c, 290 + 90 * k, 70, 20) for k, c in enumerate(cells)]
        rows.append((450 + 25 * j, [*boxes, (right_label, 1000, 130, 20), (right_value, 1240, 80, 20)]))
    rows.append((560, [("Total Qty : 8", 700, 120, 24), ("GRAND TOTAL :", 1000, 160, 24), ("5026.00", 1240, 90, 24)]))
    rows.append((600, [("Terms & Conditions :-", 200, 200, 20)]))
    rows.append((640, [("PREV.BAL.:", 500, 90, 20), ("4,361.00", 600, 80, 20), ("TOTAL O/S.: 9387.00", 900, 180, 20)]))
    return [make_line(text, x, y, width=w, height=h) for y, boxes in rows for text, x, w, h in boxes]


def test_marg_wholesale_bill_reads_net_rate_mrp_and_discount():
    bill = parse(marg_bill_lines())
    assert [(i["qty"], i["rate"], i["mrp"], i["discountPct"], i["amount"]) for i in bill.items] == [
        (2, 274.45, 499.0, 45.0, 548.90),
        (2, 274.45, 499.0, 45.0, 548.90),
        (2, 659.40, 1099.0, 40.0, 1318.80),
        (1, 962.50, 1750.0, 45.0, 962.50),
        (1, 1647.3, 2995.0, 45.0, 1647.25),
    ]
    assert bill.items[0]["name"] == "FYC KOREAN GLASS BLEACH 270 GM"


def test_marg_totals_keep_gst_inside_and_do_not_take_the_discount_twice():
    bill = parse(marg_bill_lines())
    assert bill.total == 5026.0
    assert bill.roundOff == -0.35
    assert bill.tax == 766.76  # SGST + CGST payable, not the GST summary grid
    assert bill.taxIncluded is True
    assert bill.subtotal == 5026.35  # the items; "Sub Total" 7575.42 is the pre-GST MRP value
    assert bill.discount == 0.0  # already taken off in N.RATE
    assert (bill.supplierName, bill.billNumber, bill.billDate) == (
        "Sample Cosmetics Wholesale",
        "SC-004517",
        "2026-10-14",
    )
    assert any("already included" in note for note in bill.notes)


def test_a_rupee_discount_column_is_not_shown_as_a_percent():
    lines = [
        make_line("Item", 100, 10),
        make_line("Qty", 400, 10),
        make_line("Rate", 500, 10),
        make_line("Disc", 600, 10),
        make_line("Amount", 700, 10),
        make_line("Soap 100g", 100, 40),
        make_line("10", 400, 40),
        make_line("50.00", 500, 40),
        make_line("25.00", 600, 40),
        make_line("475.00", 700, 40),
        make_line("Total", 500, 80),
        make_line("475.00", 700, 80),
    ]
    [item] = parse(lines).items
    assert "discountPct" not in item
    assert item["qty"] == 10


def test_quantity_is_worked_out_when_its_box_is_missed():
    lines = [
        make_line("Item", 100, 10),
        make_line("Qty", 400, 10),
        make_line("Rate", 500, 10),
        make_line("Amount", 700, 10),
        make_line("Soap 100g", 100, 40),
        make_line("45.00", 500, 40),
        make_line("135.00", 700, 40),
        make_line("Total", 500, 80),
        make_line("135.00", 700, 80),
    ]
    assert parse(lines).items[0]["qty"] == 3
