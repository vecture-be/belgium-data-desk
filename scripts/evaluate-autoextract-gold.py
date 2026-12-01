"""Measure fully automatic table extraction against a verified gold set.

Gold: research/pdf-pilots/property-sales/scan-transcription.csv (164 rows from four
scanned Statbel editions, every row checked by arithmetic, cross-edition and
currency checks; see that folder's README). This script runs the generic
pipeline (scripts/pdf-ocr-tables.py extract_page: native grid, numeric
alignment, gutters; no per-document templates) on the same pages and asks:

  1. Table detection: are the expected tables found on each page?
  2. Cell accuracy: are counts, proceeds, averages and areas read exactly?
  3. Automatic checks: of the rows the machine read, which pass checks that need
     no human (printed average vs totals; printed index columns vs 1975 base;
     agreement with another edition's independent reading)? How many WRONG rows
     pass (false acceptance) and how many correct rows are rejected?

  python scripts/evaluate-autoextract-gold.py --pdf-dir DIR --out result.json
DIR holds S440.A1N_Verkoop_immo_<edition>.pdf; hashes must match the gold sources.
"""
import argparse
import csv
import hashlib
import importlib.util
import json
import re
from collections import Counter, defaultdict
from pathlib import Path

import pdfplumber

ROOT = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("pdf_ocr", ROOT / "pdf-ocr-tables.py")
OCR = importlib.util.module_from_spec(spec)
spec.loader.exec_module(OCR)
fspec = importlib.util.spec_from_file_location("pdf_family", ROOT / "pdf-family-property-sales.py")
FAMILY = importlib.util.module_from_spec(fspec)
fspec.loader.exec_module(FAMILY)

GOLD = ROOT.parent / "research/pdf-pilots/property-sales/scan-transcription.csv"
SHA = {
    1985: "3a27af3888f35e6512ab36c38c0dd50eb5672b14def7d4df1f84c65735940b8e",
    1988: "dcff99dc9853a58ba06e177481a9af32a5aee6dc3795eeee50f87c289263485b",
    1995: "1216de26c1bc7fbf94d0dc9b509d7f88fed82bc9c4ec198147ed4de7e18194bf",
    1998: "c5c651a2e8d59a7ba6b1dc6e6c8db60d79f5e4a88bf3eb56a3553c438fd88f6b",
}
# Tables per page in printed order (top to bottom). None = present but not in gold.
# Column positions of the printed tables, including index columns.
COLS = {
    "building": ["year", "count", "count_index", "proceeds", "value_index", "average", "price_index"],
    "land": ["year", "count", "count_index", "area_are", "area_index", "proceeds", "value_index", "average", "price_index"],
}
FIELDS = {"building": ["count", "proceeds", "average"], "land": ["count", "area_are", "proceeds", "average"]}


def as_int(text):
    if text is None:
        return None
    t = re.sub(r"[\s .]", "", text)
    return int(t) if re.fullmatch(r"\d+", t) else None


def load_gold():
    gold = defaultdict(dict)
    pages = defaultdict(set)
    with GOLD.open(encoding="utf-8") as f:
        for r in csv.DictReader(f):
            e, p, cat, y = int(r["edition"]), int(r["pdf_page"]), r["category"], int(r["year"])
            gold[(e, cat)][y] = {"count": int(r["count"]), "proceeds": int(r["proceeds_1000_bef"]),
                                 "average": int(r["avg_price"]),
                                 **({"area_are": int(r["area_are"])} if r["area_are"] else {})}
            pages[(e, p)].add(cat)
    return gold, pages


def arithmetic_ok(kind, r):
    if any(r.get(k) is None for k in FIELDS[kind]) or not r["count"]:
        return False
    if kind == "land":
        lo = (r["proceeds"] - .5) * 10 / (r["area_are"] + .5) if r["area_are"] else 0
        hi = (r["proceeds"] + .5) * 10 / max(r["area_are"] - .5, 1e-9)
    else:
        lo, hi = (r["proceeds"] - .5) / r["count"], (r["proceeds"] + .5) / r["count"]
    return lo - .5 <= r["average"] <= hi + .5


def index_ok(kind, r, base):
    """Printed indices (1975 = 100) must follow from the row and the 1975 row."""
    if not base or base is r:
        return None  # cannot test the base row itself
    pairs = [("count", "count_index"), ("proceeds", "value_index"), ("average", "price_index")]
    if kind == "land":
        pairs.append(("area_are", "area_index"))
    for field, idx in pairs:
        v, b, i = r.get(field), base.get(field), r.get(idx)
        if None in (v, b, i) or not b or abs(v / b * 100 - i) > 1.01:
            return False
    return True


def assemble(table):
    """Generic repair, no knowledge of this table: rejoin thousands groups.

    numeric-alignment splits "50 131" into two columns when OCR returns two
    words. Columns whose right-edge anchors are closer than ~6 character widths
    are digit groups of one number, not separate columns. Gutter tables keep
    their columns; stray rule marks ('|') are stripped in both cases.
    """
    if table["method"] != "numeric-alignment":
        return [[None if c is None else (re.sub(r"[^\d ]", "", c).strip() or None) for c in r[1:]]
                for r in table["rows"]]
    widths = [(w["x1"] - w["x0"]) / len(w["text"]) for row in table["evidence"] for w in row
              if re.fullmatch(r"\d+", w["text"])]
    char = sorted(widths)[len(widths) // 2] if widths else 5
    anchors = table["column_anchors_pt"]
    groups = [[0]]
    for j in range(1, len(anchors)):
        if anchors[j] - anchors[j - 1] < 6 * char:
            groups[-1].append(j)
        else:
            groups.append([j])
    out = []
    for r in table["rows"]:
        cells = r[1:]
        merged = []
        for g in groups:
            parts = [re.sub(r"\D", "", cells[j] or "") for j in g]
            merged.append("".join(parts) or None)
        out.append(merged)
    return out


def parse_table(kind, table, repair):
    rows = []
    source = assemble(table) if repair else [r[1:] for r in table["rows"]]
    for cells in source:
        if len(cells) != len(COLS[kind]):
            rows.append({"structure_error": f"{len(cells)} cells"})
            continue
        r = {name: as_int(c) for name, c in zip(COLS[kind], cells)}
        rows.append(r)
    return rows


EXTRACTED = {}


def evaluate(pdf_dir, repair):
    gold, pages = load_gold()
    report = {"pages": [], "cells": Counter(), "rows": Counter(), "checks": Counter(), "errors": []}
    machine = defaultdict(dict)  # (category, year) -> {edition: row}
    for (edition, page_no), cats in sorted(pages.items()):
        path = Path(pdf_dir) / f"S440.A1N_Verkoop_immo_{edition}.pdf"
        data = path.read_bytes()
        if hashlib.sha256(data).hexdigest() != SHA[edition]:
            raise SystemExit(f"{path} does not match the gold source hash")
        if (edition, page_no) not in EXTRACTED:
            with pdfplumber.open(path) as pdf:
                EXTRACTED[(edition, page_no)] = OCR.extract_page(pdf.pages[page_no - 1])
        result = EXTRACTED[(edition, page_no)]
        tables = sorted(result["tables"], key=lambda t: t["bbox_pt"][1])
        # Name tables from the printed heading above them (same rule as the family
        # runner). Positional mapping mislabelled tables when one was missed, and a
        # mislabelled table is internally consistent, so row checks cannot see it.
        labelled, previous = [], 0
        for t in tables:
            labelled.append((t, FAMILY.heading_for(t, previous, result["words"])))
            previous = t["bbox_pt"][3]
        page = {"edition": edition, "page": page_no, "mode": result["mode"], "tables_found": len(tables),
                "methods": sorted({t["method"] for t in tables}), "labels": [c for _, c in labelled]}
        report["pages"].append(page)
        page["detection"] = "ok" if all(any(c == cat for _, c in labelled) for cat in cats) else "category missing"
        for cat in sorted(cats):
            table = next((t for t, c in labelled if c == cat), None)
            if table is None:
                for y, g in gold[(edition, cat)].items():
                    report["rows"]["not_found"] += 1
                    report["cells"]["missed"] += len(g)
                continue
            kind = "land" if cat == "building_land" else "building"
            parsed = parse_table(kind, table, repair)
            by_year = {r["year"]: r for r in parsed if r.get("year") and 1960 <= r["year"] <= 2010}
            report["rows"]["structure_error"] += sum("structure_error" in r for r in parsed)
            base = by_year.get(1975)
            for year, g in gold[(edition, cat)].items():
                r = by_year.get(year)
                if r is None:
                    report["rows"]["not_found"] += 1
                    report["cells"]["missed"] += len(g)
                    continue
                wrong = [f for f in g if r.get(f) != g[f]]
                report["cells"]["correct"] += len(g) - len(wrong)
                report["cells"]["wrong"] += len(wrong)
                correct = not wrong
                report["rows"]["exact" if correct else "wrong"] += 1
                a = arithmetic_ok(kind, r)
                i = index_ok(kind, r, base)
                r["_ok"] = a and i is not False
                machine[(cat, year)][edition] = (r, correct)
                key = ("correct" if correct else "wrong") + "_" + ("pass" if r["_ok"] else "fail")
                report["checks"][key] += 1
                if correct and not r["_ok"]:
                    report.setdefault("rejected_correct", []).append(
                        {"edition": edition, "category": cat, "year": year, "arithmetic_ok": a, "index_ok": i})
                if not correct:
                    report["errors"].append({"edition": edition, "category": cat, "year": year,
                                             "fields": {f: [r.get(f), g[f]] for f in wrong},
                                             "arithmetic_ok": a, "index_ok": i})
    # Cross-edition: accept a row only if another edition's independent reading agrees.
    for (cat, year), eds in machine.items():
        for e, (r, correct) in eds.items():
            if not r["_ok"]:
                continue
            fields = FIELDS["land" if cat == "building_land" else "building"]
            others = [o for oe, (o, _) in eds.items() if oe != e and o["_ok"]]
            agreed = any(all(o.get(f) == r.get(f) for f in fields) for o in others)
            single = not others
            tag = ("correct" if correct else "wrong") + "_" + ("agreed" if agreed else "single" if single else "conflict")
            report["checks"]["xed_" + tag] += 1
    report = {k: (dict(v) if isinstance(v, Counter) else v) for k, v in report.items()}
    c = report["cells"]
    total = sum(c.values())
    report["summary"] = {
        "gold_cells": total,
        "cell_accuracy": round(c.get("correct", 0) / total, 4) if total else None,
        "rows_read": sum(v for k, v in report["checks"].items() if not k.startswith("xed_")),
        "false_acceptance_rows": report["checks"].get("wrong_pass", 0),
        "correct_rows_rejected": report["checks"].get("correct_fail", 0),
    }
    return report


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--pdf-dir", required=True)
    ap.add_argument("--out", required=True)
    args = ap.parse_args()
    out = {"pipeline_as_is": evaluate(args.pdf_dir, repair=False),
           "with_thousands_group_repair": evaluate(args.pdf_dir, repair=True)}
    Path(args.out).write_text(json.dumps(out, indent=2) + "\n", encoding="utf-8")
    for name, report in out.items():
        print(name, json.dumps({"summary": report["summary"], "rows": report["rows"], "checks": report["checks"]}))
    print("pages", [(p["edition"], p["page"], p["mode"], p["tables_found"], p["detection"])
                    for p in out["pipeline_as_is"]["pages"]])


if __name__ == "__main__":
    main()
