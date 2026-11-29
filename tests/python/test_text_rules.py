import pytest

from app.text_rules import find_date, find_gstin, gstin_checksum, is_number_text, numbers_in, parse_number


@pytest.mark.parametrize(
    ("token", "expected"),
    [
        ("1,768", 1768.0),
        ("1,23,456.50", 123456.5),
        ("Rs.1768", 1768.0),
        ("₹2,479.00", 2479.0),
        ("-0.31", -0.31),
        ("(-)0.40", -0.40),
        ("1.275.00", 1275.0),  # OCR read the comma as a dot
        ("1O5.00", 105.0),  # OCR read zero as the letter O
        ("250/-", 250.0),
    ],
)
def test_parse_number_handles_bill_formats(token, expected):
    assert parse_number(token) == pytest.approx(expected)


@pytest.mark.parametrize("token", ["9%", "abc", "", "SBA/26-27/357", "12-10-2026", "Lakme"])
def test_parse_number_rejects_non_amounts(token):
    assert parse_number(token) is None


def test_numbers_in_skips_percentages():
    assert numbers_in("CGST @ 9% 331.92") == [331.92]
    assert numbers_in("IGST 2.5 % 120.00") == [120.0]
    assert numbers_in("Round Off (-) 0.40") == [-0.40]
    assert numbers_in("Round Off - 0.40") == [-0.40]


def test_is_number_text():
    assert is_number_text("1,692.00")
    assert not is_number_text("Lakme Kajal")


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        ("Date: 27/10/2026", "2026-10-27"),
        ("Dated 08-10-26", "2026-10-08"),
        ("Bill Date : 18.10.2026", "2026-10-18"),
        ("Date 21-Oct-2026", "2026-10-21"),
        ("Date 21-0ct-2026", "2026-10-21"),  # OCR read the O of Oct as zero
        ("5 Nov 2026", "2026-11-05"),
    ],
)
def test_find_date(text, expected):
    assert find_date(text) == expected


@pytest.mark.parametrize("text", ["31/02/2026", "Ph 9338039615", "Invoice 45", "01/01/1999"])
def test_find_date_rejects_invalid(text):
    assert find_date(text) is None


def test_gstin_checksum_matches_the_official_example():
    assert gstin_checksum("27AAPFU0939F1Z") == "V"


def test_find_gstin_verifies_checksum():
    assert find_gstin("GSTIN: 27AAPFU0939F1ZV") == ("27AAPFU0939F1ZV", True)
    assert find_gstin("GSTIN: 27AAPFU0939F1ZA") == ("27AAPFU0939F1ZA", False)


@pytest.mark.parametrize(
    "misread",
    [
        "GSTIN: 27AAPFUO939F1ZV",  # letter O where a digit belongs
        "GSTIN: 27AAPFU0939F12V",  # digit 2 where the fixed Z belongs
        "GSTIN : 27 AAPFU 0939 F1ZV",  # spaces inserted by OCR
    ],
)
def test_find_gstin_repairs_ocr_lookalikes_by_position(misread):
    assert find_gstin(misread) == ("27AAPFU0939F1ZV", True)


def test_find_gstin_ignores_text_without_one():
    assert find_gstin("Ph: 9338039615 Mob 9876543210") is None


def test_find_mobile_reads_letterhead_numbers():
    from app.text_rules import find_mobile

    assert find_mobile("Ph: 98765 43210") == "919876543210"
    assert find_mobile("Mob. +91-98765-43210") == "919876543210"
    assert find_mobile("Ph 98765432l0") == "919876543210"  # OCR read 1 as l
    assert find_mobile("GSTIN 09AABCU9603R1ZM") is None
    assert find_mobile("Phone 0522 2345678") is None  # landline: no WhatsApp
