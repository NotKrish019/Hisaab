"""Bill formats seen on real supplier bills, rebuilt with made-up names and numbers.

Each layout reproduces what the OCR returned for a real photo (box positions, a fold
that splits a row, a two-line header, totals printed out of line), so the parser is
tested on the difficulties of real bills without committing anyone's bill.
"""

from app.layout import build_rows
from app.parser import find_header, find_header_by_format, parse_bill, saved_kind
from app.profiles import clean_profiles
from app.text_rules import cell_number, find_mobile
from tests.python.conftest import make_line


def parse(lines, profiles=()):
    return parse_bill(build_rows(lines), profiles)


def lines_from(rows):
    return [make_line(text, x, y, height=h) for y, boxes in rows for text, x, h in boxes]


def tally_bill():
    """Tally: two-line header, MRP "299.00/pcs", a "per" column, Disc % taken off the rate,
    "Invoice No." with the number below, the buyer block above the table, a wrapped item
    whose cells land on two rows, and totals printed one line lower than their labels."""
    rows = [
        (10, [("Tax Invoice", 400, 26)]),
        (40, [("MEHRA TRADING COMPANY", 60, 20), ("Invoice No.", 600, 20), ("Dated", 760, 20)]),
        (62, [("12 MALL ROAD, KARNAL", 60, 20), ("2000", 600, 20), ("7-Oct-26", 760, 20)]),
        (84, [("GSTIN/UIN: 06AAMFM1234B1ZS", 60, 20)]),
        (106, [("Contact : 9896412345", 60, 20)]),
        (130, [("Buyer (Bill to)", 60, 20)]),
        (152, [("Golden Shop (Fake Market)", 60, 28)]),
        (
            200,
            [
                ("Sl", 60, 20),
                ("Description of Goods", 120, 20),
                ("HSN/SAC", 420, 20),
                ("GST", 500, 20),
                ("MRP/", 560, 20),
                ("Quantity", 650, 20),
                ("Rate", 760, 20),
                ("per", 840, 20),
                ("Disc. %", 890, 20),
                ("Amount", 980, 20),
            ],
        ),
        (222, [("No.", 60, 20), ("Rate", 500, 20), ("Marginal", 560, 20)]),
    ]
    items = [
        ("PARTY WEAR 200ML", "2 pcs", "299.00/pcs", "139.84", "2 %", "274.09"),
        ("INTENSE GOLD 200ML", "2 pcs", "275.00/pcs", "122.89", "2 %", "240.86"),
        ("Orio Elite 100 MI (799)", "1 pcs", "799.00/pcs", "338.99", "", "338.99"),
    ]
    for i, (name, qty, mrp, rate, disc, amount) in enumerate(items):
        y = 250 + 25 * i
        boxes = [
            (name, 120, 20),
            ("3307", 420, 20),
            ("18 %", 500, 20),
            (mrp, 560, 20),
            (qty, 650, 20),
            (rate, 760, 20),
            ("pcs", 840, 20),
            (amount, 980, 20),
        ]
        rows.append((y, boxes + ([(disc, 890, 20)] if disc else [])))
    rows += [
        (
            325,
            [
                ("Face Serum Vitamin -C 30 Ml", 120, 20),
                ("3304", 420, 20),
                ("18 %", 500, 20),
                ("3 pcs", 650, 20),
                ("177.97", 760, 20),
            ],
        ),
        (347, [("P.R", 120, 20), ("pcs", 840, 20), ("2%", 890, 20), ("523.23", 980, 20)]),
        (380, [("1,377.17", 980, 20)]),
        (400, [("SGST", 400, 20)]),
        (420, [("CGST", 400, 20), ("123.95", 980, 20)]),
        (440, [("Less:", 200, 20), ("ROUND OFF", 400, 20), ("123.95", 980, 20)]),
        (460, [("(-)0.07", 980, 20)]),
        (480, [("Total", 400, 20), ("8 pcs", 650, 20), ("1,625.00", 980, 20)]),
        (500, [("E. & O.E", 900, 20)]),
        (540, [("for MEHRA TRADING COMPANY", 700, 20)]),
    ]
    return lines_from(rows)


def test_tally_invoice():
    bill = parse(tally_bill())
    assert (bill.supplierName, bill.billNumber, bill.billDate) == ("Mehra Trading Company", "2000", "2026-10-07")
    assert (bill.supplierGstin, bill.supplierPhone) == ("06AAMFM1234B1ZS", "919896412345")
    assert [(i["name"], i["qty"], i["rate"], i.get("mrp"), i.get("discountPct"), i["amount"]) for i in bill.items] == [
        ("PARTY WEAR 200ML", 2, 139.84, 299, 2, 274.09),
        ("INTENSE GOLD 200ML", 2, 122.89, 275, 2, 240.86),
        ("Orio Elite 100 Ml (799)", 1, 338.99, 799, None, 338.99),  # "MI" read for "Ml" is repaired
        ("Face Serum Vitamin -C 30 Ml P.R", 3, 177.97, None, 2, 523.23),  # one item across two rows
    ]
    assert (bill.tax, bill.roundOff, bill.total) == (247.9, -0.07, 1625.0)


def dot_matrix_bill():
    """A dot-matrix retail invoice: RATE+GST next to RATE, SCHEME and DIS.% columns, a TAX TYPE
    column, a FREE item, dotted S.G.S.T., COIN ADJUSTMENT, and INVOICE VALUE printed on the same
    line as "...WITHOUT AUTHORISED PRINTED RECEIPT". The buyer's phone is in the customer block."""
    rows = [
        (10, [("GST NO.06AAKFK5678C1Z6", 60, 20), ("PHONE : 895.000.1234", 700, 20)]),
        (40, [("KAPOOR AGENCIES", 300, 30)]),
        (80, [("INV.No.:", 60, 20), ("K-0457", 140, 20), ("MAIN BAZAR, PANIPAT", 300, 20)]),
        (110, [("CUSTOMER", 60, 20), ("GOLDEN SHOP", 170, 20), ("DATE", 700, 20), (":16/10/26", 750, 20)]),
        (135, [("FAKE MARKET", 60, 20), ("PHONE NO. :", 400, 20), ("+91-9800011122", 520, 20)]),
        (
            170,
            [
                ("HSN CODE", 20, 20),
                ("PRODUCT NAME & PACKING", 110, 20),
                ("QUANTITY", 350, 20),
                ("M.R.P.", 440, 20),
                ("RATE+GST", 520, 20),
                ("RATE", 610, 20),
                ("SCHEME", 680, 20),
                ("DIS.%", 750, 20),
                ("TAX TYPE", 810, 20),
                ("AMOUNT", 900, 20),
            ],
        ),
    ]
    items = [
        ("STUD FANCY 100ML", "2", "749.00", "374.50", "317.37", "", "634.74"),
        ("STUD 30ML", "1", "279.00", "0.00", "0.00", "", "FREE"),
        ("DEO SANDY SHORE", "3", "275.00", "143.00", "121.19", "4.00%", "363.57"),
    ]
    for i, (name, qty, mrp, rate_gst, rate, scheme, amount) in enumerate(items):
        y = 200 + 25 * i
        boxes = [
            ("3307", 20, 20),
            (name, 110, 20),
            (qty, 370, 20),
            (mrp, 440, 20),
            (rate_gst, 520, 20),
            (rate, 610, 20),
            ("GST 18%", 810, 20),
            (amount, 900, 20),
        ]
        rows.append((y, boxes + ([(scheme, 680, 20)] if scheme else [])))
    rows += [
        (290, [("TOTAL ITEMS : 3", 60, 20), ("6", 370, 20)]),
        (320, [("TOTAL", 700, 20), ("998.31", 900, 20)]),
        (345, [("LESS SCHEME", 700, 20), ("14.54", 900, 20)]),
        (370, [("DEALS IN : MADE UP BRANDS", 60, 20), ("S.G.S.T.", 700, 20), ("88.54", 900, 20)]),
        (395, [("C.G.S.T.", 700, 20), ("88.54", 900, 20)]),
        (420, [("COIN ADJUSTMENT", 700, 20), ("0.15", 900, 20)]),
        (
            445,
            [
                ("DO NOT PAY WITHOUT AUTHORISED PRINTED RECEIPT", 60, 20),
                ("INVOICE VALUE", 700, 20),
                ("1161.00", 900, 20),
            ],
        ),
        (480, [("E. & O.E.", 60, 20), ("Supplied By", 300, 20), ("Seller's Signature", 700, 20)]),
    ]
    return lines_from(rows)


def test_dot_matrix_retail_invoice():
    bill = parse(dot_matrix_bill())
    assert (bill.supplierName, bill.billNumber, bill.billDate) == ("Kapoor Agencies", "K-0457", "2026-10-16")
    assert bill.supplierPhone == "918950001234"  # the dotted letterhead number, not the customer's
    assert [(i["name"], i["qty"], i["rate"], i.get("mrp"), i["amount"]) for i in bill.items] == [
        ("STUD FANCY 100ML", 2, 317.37, 749, 634.74),  # RATE (before GST), not RATE+GST; no "GST 18%" in the name
        ("STUD 30ML", 1, 0, 279, 0),  # FREE
        ("DEO SANDY SHORE", 3, 121.19, 275, 363.57),
    ]
    assert (bill.subtotal, bill.discount, bill.tax, bill.roundOff, bill.total) == (998.31, 14.54, 177.08, 0.15, 1161.0)


def marg_ntrate_bill():
    """A Marg ERP layout with MRP, a GST-exclusive Rate and NtRate, photographed folded: "Qty"
    and "MRP" fell into the first item row, the item's numbers split over two rows, and the
    account line (CASH RECEIVED / PREV.BAL / CURR.BILL) is one box above the GRAND TOTAL."""
    rows = [
        (20, [("PRAKASH", 300, 30), ("AGENCIES", 400, 30)]),
        (
            70,
            [
                ("M/S GOLDEN SHOP", 60, 20),
                ("Invoice No. :", 600, 20),
                ("PA26-27/0099", 720, 20),
                ("Date : 17-10-2026", 880, 20),
            ],
        ),
        (95, [("PH.NO.: 9800011122", 60, 20)]),
        (
            130,
            [
                ("SNO.", 20, 20),
                ("HSN", 70, 20),
                ("Product", 130, 20),
                ("ACK No.& Dt. :", 420, 20),
                ("Rate", 560, 20),
                ("NtRate", 640, 20),
                ("Dis1", 720, 20),
                ("GST", 780, 20),
                ("Amount", 850, 20),
            ],
        ),
        (
            158,
            [
                ("1. 3304", 20, 20),
                ("LIPSTICK NUDE 02", 130, 20),
                ("Qty", 430, 20),
                ("MRP", 490, 20),
                ("0.00", 720, 20),
                ("18.0", 780, 20),
                ("1000.00", 850, 20),
            ],
        ),
        (180, [("8", 440, 20), ("329", 490, 20), ("105.93", 560, 20), ("125.00", 640, 20)]),
        (220, [("TOTAL QTY.", 300, 20), ("8.000", 420, 20), ("SUB TOTAL", 600, 20), ("847.46", 850, 20)]),
        (245, [("SGST 9 %", 600, 20), ("76.27", 850, 20)]),
        (270, [("CGST 9 %", 600, 20), ("76.27", 850, 20)]),
        (
            295,
            [
                ("CASH RECEIVED: 0.00 PREV. BAL.: 52000.00 CURR. BILL: 1000.00", 60, 20),
                ("TOTAL O/S: 53000.00", 600, 20),
            ],
        ),
        (320, [("Rs. One Thousand only", 60, 20), ("GRAND TOTAL", 600, 20), ("1000.00", 850, 20)]),
        (360, [("Terms & Conditions", 60, 20)]),
        (400, [("For PRAKASH AGENCIES", 700, 20)]),
    ]
    return lines_from(rows)


def test_marg_invoice_with_ntrate_folded():
    bill = parse(marg_ntrate_bill())
    assert (bill.supplierName, bill.billNumber, bill.billDate) == ("Prakash Agencies", "PA26-27/0099", "2026-10-17")
    assert bill.supplierPhone == ""  # the only number is the buyer's (after "M/S GOLDEN SHOP")
    [item] = bill.items
    assert (item["name"], item["qty"], item["rate"], item["mrp"], item["amount"]) == (
        "LIPSTICK NUDE 02",
        8,
        125,
        329,
        1000,
    )
    assert (bill.total, bill.tax, bill.taxIncluded, bill.subtotal) == (1000.0, 152.54, True, 1000.0)
    assert (bill.previousBalance, bill.outstanding) == (52000.0, 53000.0)


def busy_bill():
    """A layout with "Amt. / Before Tax" over two lines, a split item row, "1.00Pcs.", "42.00 %",
    and GST printed only in a summary table under the grand total."""
    rows = [
        (10, [("GSTIN : 06AAPFP4321D1ZG", 60, 20), ("TAX INVOICE", 400, 20)]),
        (35, [("PRIME BEAUTY SHOP", 300, 32)]),
        (75, [("Tel. : 9812100000", 300, 20)]),
        (100, [("Invoice No.", 60, 20), ("2026-27/431", 200, 20)]),
        (122, [("Dated", 60, 20), ("31-07-2026", 200, 20)]),
        (150, [("Billed to", 60, 20), ("Shipped to :", 600, 20)]),
        (172, [("GOLDEN SHOP", 60, 20)]),
        (
            210,
            [
                ("S.N.", 20, 20),
                ("Description of Goods", 70, 20),
                ("HSN Code", 360, 20),
                ("Qty.", 460, 20),
                ("Unit", 520, 20),
                ("Discount", 570, 20),
                ("Price", 680, 20),
                ("Amt.", 760, 20),
                ("Amount()", 860, 20),
            ],
        ),
        (232, [("Before Tax", 760, 20)]),
        (262, [("HAIR STRAIGHTENER BLACK", 70, 20), ("1,073.00", 860, 20)]),
        (
            284,
            [
                ("1.", 20, 20),
                ("85163200", 360, 20),
                ("1.00Pcs.", 460, 20),
                ("42.00 %", 570, 20),
                ("1,073.00", 680, 20),
                ("909.32", 760, 20),
            ],
        ),
        (330, [("Grand Total", 300, 20), ("1.00 Pcs.", 460, 20), ("1,073.00", 860, 20)]),
        (360, [("HSN/SAC Tax Rate", 60, 20), ("Taxable Amt. CGST Amt. SGST Amt.", 300, 20), ("Total Tax", 640, 20)]),
        (
            382,
            [
                ("85163200 18%", 60, 20),
                ("909.32", 300, 20),
                ("81.84", 420, 20),
                ("81.84", 520, 20),
                ("163.68", 640, 20),
            ],
        ),
        (420, [("Terms & Conditions", 60, 20)]),
        (450, [("for PRIME BEAUTY SHOP", 600, 20)]),
    ]
    return lines_from(rows)


def test_two_line_header_split_row_and_tax_summary_table():
    bill = parse(busy_bill())
    assert (bill.supplierName, bill.billNumber, bill.supplierPhone) == (
        "Prime Beauty Shop",
        "2026-27/431",
        "919812100000",
    )
    [item] = bill.items
    assert (item["qty"], item["rate"], item["amount"]) == (1, 1073, 1073)  # "Amt. Before Tax" is not the amount
    assert (bill.total, bill.tax, bill.taxIncluded) == (1073.0, 163.68, True)


# --- A supplier's saved format ---------------------------------------------------


def unknown_headers_bill():
    """A supplier whose headers no vocabulary knows (made-up Hindi column names)."""
    rows = [
        (10, [("SHARMA BROTHERS", 300, 30)]),
        (50, [("GSTIN: 06AABFB8765E1ZI", 300, 20), ("Bill No. SB-12", 700, 20)]),
        (100, [("Saman", 60, 20), ("Nag", 400, 20), ("Bhav", 500, 20), ("Rakam", 650, 20)]),
        (130, [("Soap 100g", 60, 20), ("2", 400, 20), ("55.00", 500, 20), ("110.00", 650, 20)]),
        (155, [("Shampoo 200ml", 60, 20), ("3", 400, 20), ("120.00", 500, 20), ("360.00", 650, 20)]),
        (200, [("Grand Total", 400, 20), ("470.00", 650, 20)]),
    ]
    return lines_from(rows)


def test_a_saved_format_finds_a_table_no_vocabulary_knows():
    assert find_header(build_rows(unknown_headers_bill())) is None
    without = parse(unknown_headers_bill())
    assert any("No item table header" in note for note in without.notes)

    saved = {"saman": "name", "nag": "qty", "bhav": "net_rate", "rakam": "amount"}
    profiles = clean_profiles([{"name": "Sharma Brothers", "gstin": "06AABFB8765E1ZI", "columns": saved}])
    bill = parse(unknown_headers_bill(), profiles)
    assert bill.learnedFrom == "Sharma Brothers"
    assert [(i["name"], i["qty"], i["rate"], i["amount"]) for i in bill.items] == [
        ("Soap 100g", 2, 55, 110),
        ("Shampoo 200ml", 3, 120, 360),
    ]


def test_saved_headers_match_through_small_ocr_slips():
    saved = {"ntrate": "net_rate", "qty": "qty"}
    assert saved_kind(saved, "NtRale") == "net_rate"  # one letter misread
    assert saved_kind(saved, "Qty.") == "qty"
    assert saved_kind(saved, "Amount") is None
    assert find_header_by_format(build_rows(unknown_headers_bill()), {"nag": "qty"}) is None  # needs 3 known headers


def test_table_cells_with_units_and_percent_signs():
    assert [cell_number(t) for t in ("299.00/pcs", "1.00Pcs.", "2 pcs", "1,073.00", "FREE")] == [299, 1, 2, 1073, None]
    assert [cell_number(t, percent=True) for t in ("42.00 %", "2%", "4.00%")] == [42, 2, 4]
    assert cell_number("42.00 %") is None  # outside a percent column, "%" is not a value


def test_dotted_phone_numbers():
    assert find_mobile("PHONE : 895.000.1234") == "918950001234"
    assert find_mobile("Total 1,234.56") is None


def test_a_header_split_by_a_curved_page_is_joined():
    rows = [
        (10, [("SUPPLIER NAME", 300, 30)]),
        (100, [("S.", 20, 20), ("Qty.", 60, 20), ("Description of Goods", 120, 20)]),
        (108, [("HSN", 420, 20), ("Rate", 500, 20), ("N.RATE", 580, 20), ("Amount", 700, 20)]),
        (
            140,
            [
                ("1.", 20, 20),
                ("2", 70, 20),
                ("SOAP 100G", 120, 20),
                ("3401", 420, 20),
                ("100.00", 500, 20),
                ("55.00", 580, 20),
                ("110.00", 700, 20),
            ],
        ),
        (180, [("Grand Total", 500, 20), ("110.00", 700, 20)]),
    ]
    bill = parse(lines_from(rows))
    [item] = bill.items
    assert (item["qty"], item["rate"], item["mrp"], item["amount"]) == (2, 55, 100, 110)


def test_halves_of_an_item_two_rows_apart_are_joined():
    """A tilt put a complete item's row between the two halves of another."""
    rows = [
        (10, [("SUPPLIER NAME", 300, 30)]),
        (100, [("Item", 60, 20), ("Qty", 400, 20), ("Rate", 500, 20), ("Disc %", 600, 20), ("Amount", 700, 20)]),
        (130, [("Face Serum 30 Ml", 60, 20), ("3", 400, 20), ("177.97", 500, 20)]),
        (150, [("Orio Elite 100 Ml", 60, 20), ("1", 400, 20), ("338.99", 500, 20), ("338.99", 700, 20)]),
        (170, [("P.R", 60, 20), ("2%", 600, 20), ("523.23", 700, 20)]),
        (210, [("Total", 500, 20), ("862.22", 700, 20)]),
    ]
    bill = parse(lines_from(rows))
    assert [(i["name"], i["qty"], i["amount"]) for i in bill.items] == [
        ("Face Serum 30 Ml P.R", 3, 523.23),
        ("Orio Elite 100 Ml", 1, 338.99),
    ]


def test_a_quantity_that_picked_up_a_digit_from_the_next_row_is_repaired():
    rows = [
        (10, [("SUPPLIER NAME", 300, 30)]),
        (100, [("S.No", 20, 20), ("Item", 60, 20), ("Qty", 400, 20), ("Rate", 500, 20), ("Amount", 700, 20)]),
        (
            130,
            [("1.", 20, 20), ("FYC BLEACH 270 GM", 60, 20), ("22", 400, 20), ("274.45", 500, 20), ("548.90", 700, 20)],
        ),
        (170, [("Total", 500, 20), ("548.90", 700, 20)]),
    ]
    [item] = parse(lines_from(rows)).items
    assert (item["name"], item["qty"]) == ("FYC BLEACH 270 GM", 2)  # 548.90 / 274.45 = 2, and "2" is in "22"
