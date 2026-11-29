"""Measures bill-reading accuracy against ground truth.

Usage:
  python -m ml.evaluate ml/data/eval            # synthetic set (truth in *.json)
  python -m ml.evaluate ml/data/eval --show 3   # also print the worst bills

Each image `<name>.jpg` needs `<name>.json` containing {"truth": {...bill...}}.
For real bills, write that JSON by hand once; it becomes the honest test set.
"""

from __future__ import annotations

import argparse
import json
import re
import time
from collections import defaultdict
from pathlib import Path

from app.ocr import RapidOcrEngine
from app.pipeline import BillReader

MONEY_FIELDS = ("total", "subtotal", "tax", "discount", "roundOff")


def _norm(text: str | None) -> str:
    return re.sub(r"[^a-z0-9]", "", (text or "").lower())


def _money_ok(predicted: float | None, expected: float | None) -> bool:
    if expected in (None, 0) and predicted in (None, 0):
        return True
    return predicted is not None and expected is not None and abs(predicted - expected) <= 0.02


def score_bill(predicted: dict, truth: dict) -> dict[str, bool]:
    """Field-by-field correctness for one bill."""
    result = {
        "supplierName": _norm(predicted["supplierName"]) == _norm(truth["supplierName"]),
        "billNumber": _norm(predicted["billNumber"]) == _norm(truth["billNumber"]),
        "billDate": predicted["billDate"] == truth["billDate"],
    }
    if truth.get("supplierGstin"):
        result["supplierGstin"] = predicted["supplierGstin"] == truth["supplierGstin"]
    if truth.get("supplierPhone"):
        result["supplierPhone"] = predicted.get("supplierPhone") == truth["supplierPhone"]
    items_sum = round(sum(item["amount"] or 0 for item in predicted["items"]), 2)
    for name in MONEY_FIELDS:
        value = predicted[name]
        if name == "subtotal" and value is None:
            value = items_sum  # bills without a printed subtotal
        result[name] = _money_ok(value, truth[name])

    expected = {(_norm(i["name"]), round(i["amount"], 2), i["qty"], round(i["rate"], 2)) for i in truth["items"]}
    got = {
        (_norm(i["name"]), round(i["amount"] or 0, 2), i["qty"], round(i["rate"] or 0, 2)) for i in predicted["items"]
    }
    result["items"] = expected == got
    result["_item_hits"] = len(expected & got)
    result["_item_total"] = len(expected)
    result["_item_predicted"] = len(got)
    return result


def evaluate(folder: Path, show: int) -> None:
    reader = BillReader(RapidOcrEngine())
    totals: dict[str, list[bool]] = defaultdict(list)
    by_layout: dict[str, list[bool]] = defaultdict(list)
    confidence_vs_correct: dict[str, list[bool]] = defaultdict(list)
    item_hits = item_total = item_predicted = 0
    failures = []
    seconds = []

    images = [path for path in sorted(folder.iterdir()) if path.suffix.lower() in (".jpg", ".jpeg", ".png", ".webp")]
    for image_path in [path for path in images if path.with_suffix(".json").exists()]:
        meta = json.loads(image_path.with_suffix(".json").read_text(encoding="utf-8"))
        started = time.perf_counter()
        predicted = reader.read(image_path.read_bytes())
        seconds.append(time.perf_counter() - started)
        scores = score_bill(predicted, meta["truth"])
        item_hits += scores.pop("_item_hits")
        item_total += scores.pop("_item_total")
        item_predicted += scores.pop("_item_predicted")
        for name, ok in scores.items():
            totals[name].append(ok)
        perfect = all(scores.values())
        by_layout[meta.get("layout", "real")].append(perfect)
        confidence_vs_correct[predicted["confidence"]].append(perfect)
        if not perfect:
            failures.append((sum(scores.values()), image_path.name, scores, predicted, meta["truth"]))

    count = len(seconds)
    print(f"\nBills evaluated: {count}   avg time: {sum(seconds) / max(count, 1):.2f}s\n")
    print(f"{'field':<15}accuracy")
    for name, values in totals.items():
        print(f"{name:<15}{100 * sum(values) / len(values):6.1f}%")
    precision = item_hits / max(item_predicted, 1)
    recall = item_hits / max(item_total, 1)
    print(f"\nitem lines     precision {100 * precision:.1f}%  recall {100 * recall:.1f}%")
    perfect_count = count - len(failures)
    print(f"fully correct  {100 * perfect_count / max(count, 1):.1f}% of bills")
    print("\nby layout:", {k: f"{sum(v)}/{len(v)}" for k, v in by_layout.items()})
    print("confidence -> fully correct:", {k: f"{sum(v)}/{len(v)}" for k, v in confidence_vs_correct.items()})

    for _, name, scores, predicted, truth in sorted(failures)[:show]:
        print(f"\n--- {name}: wrong fields {[k for k, v in scores.items() if not v]}")
        for key in [k for k, v in scores.items() if not v]:
            print(f"  {key}: predicted={predicted.get(key)!r}\n  {' ' * len(key)}  expected={truth.get(key)!r}")
        print(f"  notes: {predicted['notes']}")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("folder", type=Path)
    parser.add_argument("--show", type=int, default=3, help="print details for the N worst bills")
    args = parser.parse_args()
    evaluate(args.folder, args.show)


if __name__ == "__main__":
    main()
