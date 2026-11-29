"""Synthetic Indian supplier-bill generator.

Creates realistic cosmetics and hosiery/garment purchase bills in several layouts,
renders them with headless Chrome, and applies phone-camera effects. Every image
comes with a ground-truth JSON, so the same data serves as:
  * an evaluation set for the OCR + parser pipeline, and
  * training data for fine-tuning a document model (Donut).

Usage:
  python -m ml.synth.generate_bills --count 60 --out ml/data/eval --seed 7
"""

from __future__ import annotations

import argparse
import html
import json
import random
import shutil
import subprocess
import tempfile
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from datetime import date, timedelta
from pathlib import Path

import cv2
import numpy as np

from app.text_rules import gstin_checksum
from ml.synth.catalog import CITIES, COSMETICS, HOSIERY, STREETS, SUPPLIERS

LAYOUTS = ("gst_classic", "distributor", "estimate", "discount")
FONTS = ("Arial", "Verdana", "Tahoma", "Courier New", "Times New Roman", "Segoe UI", "Calibri")
MONTHS = ("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec")
CHROME_CANDIDATES = (
    r"C:\Program Files\Google\Chrome\Application\chrome.exe",
    r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
    "google-chrome",
    "chromium",
)


@dataclass
class RenderStyle:
    font: str
    font_size: int
    width: int


def money(value: float) -> str:
    """Formats like Indian bills: 1,23,456.00."""
    whole, frac = f"{value:.2f}".split(".")
    sign = "-" if whole.startswith("-") else ""
    whole = whole.lstrip("-")
    if len(whole) > 3:
        head, tail = whole[:-3], whole[-3:]
        groups = []
        while len(head) > 2:
            groups.insert(0, head[-2:])
            head = head[:-2]
        if head:
            groups.insert(0, head)
        whole = ",".join(groups) + "," + tail
    return f"{sign}{whole}.{frac}"


def format_date(d: date, rng: random.Random) -> str:
    style = rng.randrange(4)
    if style == 0:
        return d.strftime("%d/%m/%Y")
    if style == 1:
        return d.strftime("%d-%m-%y")
    if style == 2:
        return d.strftime("%d.%m.%Y")
    return f"{d.day:02d}-{MONTHS[d.month - 1]}-{d.year}"


def make_gstin(state_code: str, rng: random.Random) -> str:
    letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ"
    pan = "".join(rng.choice(letters) for _ in range(5)) + f"{rng.randrange(10000):04d}" + rng.choice(letters)
    first14 = f"{state_code}{pan}{rng.randrange(1, 10)}Z"
    return first14 + gstin_checksum(first14)


def make_bill(rng: random.Random, layout: str) -> dict:
    """Builds a self-consistent bill and its ground truth."""
    trade = rng.choice(("cosmetics", "hosiery"))
    catalog = COSMETICS if trade == "cosmetics" else HOSIERY
    supplier = rng.choice(SUPPLIERS[trade])
    city, state = rng.choice(CITIES)
    bill_date = date(2026, 11, 28) - timedelta(days=rng.randrange(0, 90))

    prefix = "".join(word[0] for word in supplier.split()[:3]).upper()
    bill_number = rng.choice(
        (
            f"{prefix}/{rng.randrange(100, 3000)}",
            f"{rng.randrange(1, 999)}",
            f"INV-{rng.randrange(1000, 9999)}",
            f"{prefix}/26-27/{rng.randrange(10, 999)}",
        )
    )

    items = []
    for name, hsn, (low, high) in rng.sample(catalog, k=rng.randint(2, min(9, len(catalog)))):
        qty = rng.choice((6, 12, 12, 24, 30, 36)) if trade == "hosiery" else rng.choice((1, 2, 3, 6, 6, 12, 12, 24))
        rate = round(rng.uniform(low, high) * 2) / 2  # rates usually end in .00 or .50
        items.append(
            {
                "name": name,
                "hsn": hsn,
                "qty": qty,
                "unit": "pcs",
                "rate": rate,
                "mrp": round(rate * rng.uniform(1.25, 1.45)),
                "amount": round(qty * rate, 2),
            }
        )

    subtotal = round(sum(item["amount"] for item in items), 2)
    discount = round(subtotal * rng.choice((0.02, 0.03, 0.05)), 2) if layout == "discount" else 0.0
    taxable = round(subtotal - discount, 2)
    gst_rate = 0.0 if layout == "estimate" else 0.18 if trade == "cosmetics" else 0.05
    tax = round(taxable * gst_rate, 2)
    raw_total = round(taxable + tax, 2)
    total = float(round(raw_total))
    round_off = round(total - raw_total, 2)

    street = rng.choice(STREETS)
    phone = f"9{rng.randrange(100000000, 999999999)}"  # same draw order as before
    return {
        "layout": layout,
        "trade": trade,
        "inter_state": layout == "distributor",
        "gst_rate": gst_rate,
        "city": city,
        "address": f"{street}, {city}",
        "phone": phone,
        "date_text": format_date(bill_date, rng),
        "truth": {
            "supplierName": supplier,
            "supplierGstin": make_gstin(state, rng) if gst_rate else "",
            "supplierPhone": f"91{phone}",
            "billNumber": bill_number,
            "billDate": bill_date.isoformat(),
            "items": [{k: item[k] for k in ("name", "qty", "unit", "rate", "amount")} for item in items],
            "subtotal": subtotal,
            "discount": discount,
            "tax": tax,
            "roundOff": round_off,
            "total": total,
        },
        "_items_full": items,
        "buyer_gstin": make_gstin(state, rng),
    }


def _row(cells: list[str], aligns: str) -> str:
    tds = "".join(
        f'<td class="{"r" if a == "r" else ""}">{html.escape(str(c))}</td>' for c, a in zip(cells, aligns, strict=False)
    )
    return f"<tr>{tds}</tr>"


def render_html(bill: dict, style: RenderStyle) -> str:
    """Produces the bill as HTML for one of the layouts."""
    t = bill["truth"]
    items = bill["_items_full"]
    layout = bill["layout"]
    esc = html.escape
    half = bill["gst_rate"] * 50  # percent for CGST/SGST each

    if layout == "gst_classic":
        header = (
            f'<div class="c big">{esc(t["supplierName"].upper())}</div>'
            f'<div class="c">{esc(bill["address"])}</div>'
            f'<div class="c">GSTIN: {t["supplierGstin"]} &nbsp; Ph: {bill["phone"]}</div>'
            f'<div class="c bar">TAX INVOICE</div>'
            f'<table class="meta"><tr><td>Invoice No: {esc(t["billNumber"])}</td>'
            f'<td class="r">Date: {bill["date_text"]}</td></tr></table>'
            f"<div>Bill To: Hisaab Demo Store, {esc(bill['city'])} &nbsp; GSTIN: {bill['buyer_gstin']}</div>"
        )
        head = ["S.No", "Description of Goods", "HSN", "Qty", "Rate", "Amount"]
        aligns = "llrrrr"
        rows = [
            [i + 1, it["name"], it["hsn"], it["qty"], money(it["rate"]), money(it["amount"])]
            for i, it in enumerate(items)
        ]
        totals = [
            ("Sub Total", t["subtotal"]),
            (f"CGST @ {half:g}%", t["tax"] / 2),
            (f"SGST @ {half:g}%", t["tax"] / 2),
            ("Round Off", t["roundOff"]),
            ("Grand Total", t["total"]),
        ]
    elif layout == "distributor":
        header = (
            f'<table class="meta"><tr><td><div class="big">{esc(t["supplierName"])}</div>'
            f"<div>{esc(bill['address'])}</div><div>GSTIN: {t['supplierGstin']}</div></td>"
            f'<td class="r box">Bill No. {esc(t["billNumber"])}<br>Dated {bill["date_text"]}</td></tr></table>'
        )
        head = ["Sr", "Product Name", "MRP", "Qty", "Rate", "Amount"]
        aligns = "llrrrr"
        rows = [
            [i + 1, it["name"], money(it["mrp"]), it["qty"], money(it["rate"]), money(it["amount"])]
            for i, it in enumerate(items)
        ]
        totals = [
            ("Taxable Amount", t["subtotal"]),
            (f"IGST {bill['gst_rate'] * 100:g}%", t["tax"]),
            ("Rounding", t["roundOff"]),
            ("Net Amount", t["total"]),
        ]
    elif layout == "estimate":
        header = (
            f'<div class="c bar">ESTIMATE</div><div class="c big">{esc(t["supplierName"])}</div>'
            f'<div class="c">{esc(bill["address"])} Mob: {bill["phone"]}</div>'
            f'<table class="meta"><tr><td>Memo No. {esc(t["billNumber"])}</td>'
            f'<td class="r">Date {bill["date_text"]}</td></tr></table>'
        )
        head = ["Particulars", "Qty", "Rate", "Amt"]
        aligns = "lrrr"
        rows = [[it["name"], it["qty"], money(it["rate"]), money(it["amount"])] for it in items]
        totals = [("Total", t["total"])]
        if t["roundOff"]:
            totals = [("Sub Total", t["subtotal"]), ("Round Off", t["roundOff"]), ("Total", t["total"])]
    else:  # discount
        header = (
            f'<div class="c big">{esc(t["supplierName"])}</div><div class="c">{esc(bill["address"])}</div>'
            f'<div class="c">GSTIN : {t["supplierGstin"]}</div><div class="c bar">BILL OF SUPPLY / TAX INVOICE</div>'
            f'<table class="meta"><tr><td>Bill No : {esc(t["billNumber"])}</td>'
            f'<td class="r">Bill Date : {bill["date_text"]}</td></tr></table>'
        )
        head = ["Item", "Qty", "Unit", "Rate", "Amount"]
        aligns = "lrlrr"
        rows = [[it["name"], it["qty"], it["unit"], money(it["rate"]), money(it["amount"])] for it in items]
        totals = [
            ("Gross Amount", t["subtotal"]),
            ("Less: Trade Discount", t["discount"]),
            ("Taxable Value", t["subtotal"] - t["discount"]),
            (f"CGST {half:g}%", t["tax"] / 2),
            (f"SGST {half:g}%", t["tax"] / 2),
            ("Round Off", t["roundOff"]),
            ("Net Payable", t["total"]),
        ]

    head_html = "".join(
        f'<th class="{"r" if a == "r" else ""}">{esc(h)}</th>' for h, a in zip(head, aligns, strict=False)
    )
    body_html = "".join(_row([str(c) for c in r], aligns) for r in rows)
    # Taxes split in two can produce half-paise; print them rounded like real bills.
    totals_html = "".join(
        f'<tr><td>{esc(label)}</td><td class="r">{money(round(value, 2))}</td></tr>' for label, value in totals
    )

    return f"""<!doctype html><html><head><meta charset="utf-8"><style>
body {{ margin:0; background:#fff; color:#111; font-family:'{style.font}',sans-serif; font-size:{style.font_size}px; }}
.page {{ width:{style.width}px; padding:28px; }}
.c {{ text-align:center; }} .r {{ text-align:right; }} .big {{ font-size:1.6em; font-weight:bold; }}
.bar {{ border-top:1px solid #000; border-bottom:1px solid #000; margin:8px 0; font-weight:bold; letter-spacing:2px; }}
.box {{ border:1px solid #000; padding:6px; }}
table {{ width:100%; border-collapse:collapse; }} .meta td {{ padding:4px 0; }}
.items th, .items td {{ border:1px solid #444; padding:5px 6px; }} .items th {{ background:#eee; }}
.totals {{ width:55%; margin-left:auto; margin-top:8px; }} .totals td {{ padding:3px 6px; }}
.totals tr:last-child td {{ font-weight:bold; border-top:1px solid #000; }}
.foot {{ margin-top:24px; display:flex; justify-content:space-between; font-size:.85em; }}
</style></head><body><div class="page">{header}
<table class="items"><thead><tr>{head_html}</tr></thead><tbody>{body_html}</tbody></table>
<table class="totals">{totals_html}</table>
<div class="foot"><span>E.&amp;O.E. Goods once sold will not be taken back.</span>
<span>For {esc(t["supplierName"])}<br><br>Authorised Signatory</span></div>
</div></body></html>"""


def find_chrome() -> str:
    for candidate in CHROME_CANDIDATES:
        path = shutil.which(candidate) or (candidate if Path(candidate).exists() else None)
        if path:
            return path
    raise SystemExit("Chrome or Edge is required to render bills.")


def render_png(chrome: str, html_path: Path, png_path: Path, width: int) -> None:
    subprocess.run(
        [
            chrome,
            "--headless=new",
            "--disable-gpu",
            "--hide-scrollbars",
            "--force-device-scale-factor=1",
            f"--window-size={width + 56},2400",
            f"--screenshot={png_path}",
            html_path.resolve().as_uri(),
        ],
        check=True,
        capture_output=True,
        timeout=60,
    )


def crop_to_content(image: np.ndarray, margin: int = 24) -> np.ndarray:
    gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY)
    ys, xs = np.where(gray < 245)
    if len(xs) == 0:
        return image
    y0, y1 = max(ys.min() - margin, 0), min(ys.max() + margin, image.shape[0])
    x0, x1 = max(xs.min() - margin, 0), min(xs.max() + margin, image.shape[1])
    return image[y0:y1, x0:x1]


def phone_photo_effects(image: np.ndarray, rng: random.Random, strength: float) -> np.ndarray:
    """Simulates a shopkeeper's phone photo: tilt, perspective, shadow, blur, noise, JPEG."""
    h, w = image.shape[:2]
    pad = int(0.06 * max(h, w))
    background = np.full((h + 2 * pad, w + 2 * pad, 3), rng.randint(90, 160), np.uint8)
    paper_tint = np.array([rng.randint(225, 250), rng.randint(232, 252), rng.randint(235, 255)], np.float32)
    tinted = (image.astype(np.float32) / 255.0 * paper_tint).astype(np.uint8)
    background[pad : pad + h, pad : pad + w] = tinted

    jitter = lambda: rng.uniform(-1, 1) * strength * 0.04 * w  # noqa: E731
    src = np.float32([[pad, pad], [pad + w, pad], [pad + w, pad + h], [pad, pad + h]])
    dst = np.float32([[x + jitter(), y + jitter()] for x, y in src])
    warped = cv2.warpPerspective(
        background,
        cv2.getPerspectiveTransform(src, dst),
        (background.shape[1], background.shape[0]),
        borderMode=cv2.BORDER_REPLICATE,
    )

    angle = rng.uniform(-3, 3) * strength
    center = (warped.shape[1] / 2, warped.shape[0] / 2)
    warped = cv2.warpAffine(
        warped,
        cv2.getRotationMatrix2D(center, angle, 1.0),
        (warped.shape[1], warped.shape[0]),
        borderMode=cv2.BORDER_REPLICATE,
    )

    # Soft shadow gradient from one side, like a hand or phone over the bill.
    gradient = np.linspace(1.0 - 0.35 * strength * rng.random(), 1.0, warped.shape[1], dtype=np.float32)
    if rng.random() < 0.5:
        gradient = gradient[::-1]
    warped = np.clip(warped.astype(np.float32) * gradient[None, :, None], 0, 255)

    noise = np.random.default_rng(rng.randrange(1 << 30)).normal(0, 6 * strength, warped.shape)
    warped = np.clip(warped + noise, 0, 255).astype(np.uint8)
    if rng.random() < 0.6:
        warped = cv2.GaussianBlur(warped, (3, 3), 0.6 + strength)
    quality = int(85 - 30 * strength)
    _, encoded = cv2.imencode(".jpg", warped, [cv2.IMWRITE_JPEG_QUALITY, quality])
    return cv2.imdecode(encoded, cv2.IMREAD_COLOR)


def generate(count: int, out_dir: Path, seed: int, strength: float, workers: int) -> None:
    rng = random.Random(seed)
    chrome = find_chrome()
    out_dir.mkdir(parents=True, exist_ok=True)
    # Decide every bill up front so output is identical however many workers run.
    jobs = []
    for index in range(count):
        layout = LAYOUTS[index % len(LAYOUTS)]
        bill = make_bill(rng, layout)
        style = RenderStyle(font=rng.choice(FONTS), font_size=rng.randint(14, 17), width=rng.randint(760, 900))
        jobs.append((index, bill, style, random.Random(rng.randrange(1 << 30))))

    with tempfile.TemporaryDirectory() as tmp:

        def render_one(job: tuple) -> None:
            index, bill, style, job_rng = job
            html_path = Path(tmp) / f"bill_{index}.html"
            png_path = Path(tmp) / f"bill_{index}.png"
            html_path.write_text(render_html(bill, style), encoding="utf-8")
            render_png(chrome, html_path, png_path, style.width)
            image = crop_to_content(cv2.imread(str(png_path)))
            if strength > 0:
                image = phone_photo_effects(image, job_rng, strength)
            stem = f"{index:04d}_{bill['layout']}"
            cv2.imwrite(str(out_dir / f"{stem}.jpg"), image, [cv2.IMWRITE_JPEG_QUALITY, 90])
            meta = {"layout": bill["layout"], "trade": bill["trade"], "font": style.font, "truth": bill["truth"]}
            (out_dir / f"{stem}.json").write_text(json.dumps(meta, indent=2), encoding="utf-8")
            print(f"rendered {stem}", flush=True)

        with ThreadPoolExecutor(max_workers=workers) as pool:
            list(pool.map(render_one, jobs))


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--count", type=int, default=40)
    parser.add_argument("--out", type=Path, default=Path("ml/data/eval"))
    parser.add_argument("--seed", type=int, default=7)
    parser.add_argument("--strength", type=float, default=0.6, help="0 = clean scans, 1 = rough phone photos")
    parser.add_argument("--workers", type=int, default=6)
    args = parser.parse_args()
    generate(args.count, args.out, args.seed, args.strength, args.workers)


if __name__ == "__main__":
    main()
