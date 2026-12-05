#!/usr/bin/env python3
"""Bounded local XLSX/ZIP table normalization for reviewed public sources.

No network URL inputs, formulas, archive extraction, or inferred join keys.
CSV output is a review artifact (machine-readable, not spreadsheet-sanitized).
No source is silently substituted for another.
"""
import argparse
import csv
import importlib.util
import io
import json
import tempfile
import zipfile
from decimal import Decimal, InvalidOperation
from pathlib import Path

HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("pilot", HERE / "inspect-structured-statbel.py")
pilot = importlib.util.module_from_spec(spec)
spec.loader.exec_module(pilot)
MAX_ROWS = 100000
MAX_COLUMNS = 128
MAX_CELL = 16384
MAX_CELLS = 2_000_000
KEY_COLUMNS = ("CD_YEAR", "CD_TYPE_NL", "CD_REFNIS", "CD_PERIOD", "CD_CLASS_SURFACE")
EXPECTED_COLUMNS = (
    "CD_YEAR", "CD_TYPE_NL", "CD_TYPE_FR", "CD_REFNIS", "CD_REFNIS_NL",
    "CD_REFNIS_FR", "CD_PERIOD", "CD_CLASS_SURFACE", "MS_TOTAL_TRANSACTIONS",
    "MS_TOTAL_PRICE", "MS_TOTAL_SURFACE", "MS_MEAN_PRICE", "MS_P10",
    "MS_P25", "MS_P50", "MS_P75", "MS_P90",
)
EXACT_NUMERIC = {"MS_TOTAL_TRANSACTIONS"}
NUMERIC = set(EXPECTED_COLUMNS[8:])
PAIRS = {
    "national": ("immo_national", "immo_national.txt", "cp1252"),
    "district": ("immo_by_district", "immo__by_district.txt", "cp1252"),  # full-file decoding, not the ASCII prefix
}


def string_cell(value):
    if value is None:
        return ""
    text = str(value)
    if len(text) > MAX_CELL or any(ord(c) < 32 and c not in "\t\r\n" for c in text):
        raise ValueError("oversized or non-text cell")
    return text


def xlsx_rows(path, sheet):
    from openpyxl import load_workbook
    pilot.validate_archive(path)
    wb = load_workbook(path, read_only=True, data_only=False, keep_links=False)
    try:
        if sheet not in wb.sheetnames:
            raise ValueError("configured worksheet missing")
        ws = wb[sheet]
        # Publisher workbooks may declare 1,048,576 x 703 despite only
        # thousands of actual rows. Parse physical rows instead.
        ws.reset_dimensions()
        for i, row in enumerate(ws.iter_rows(), 1):
            if i > MAX_ROWS + 1:
                raise ValueError("worksheet row bound exceeded")
            if len(row) > MAX_COLUMNS and any(c.value is not None for c in row[MAX_COLUMNS:]):
                raise ValueError("worksheet column bound exceeded")
            if any(getattr(c, "data_type", None) in ("f", "e") for c in row):
                raise ValueError("formula or error cell requires review")
            yield [string_cell(c.value) for c in row[:MAX_COLUMNS]]
    finally:
        wb.close()


def zip_rows(path, member, encoding, delimiter):
    pilot.validate_archive(path)
    with zipfile.ZipFile(path) as z, z.open(member) as raw:
        with io.TextIOWrapper(raw, encoding=encoding, errors="strict", newline="") as text:
            for i, row in enumerate(csv.reader(text, delimiter=delimiter, strict=True), 1):
                if i > MAX_ROWS + 1:
                    raise ValueError("delimited row bound exceeded")
                if len(row) > MAX_COLUMNS:
                    raise ValueError("delimited column bound exceeded")
                yield [string_cell(v) for v in row]


def table(rows, expected_columns, key_columns, *, padded=False):
    """Validate an explicit schema and exact unique key; preserve raw text."""
    rows = iter(rows)
    header = next(rows, None)
    if header is None:
        raise ValueError("missing header")
    if padded:
        while header and header[-1] == "":
            header.pop()
    if tuple(header) != tuple(expected_columns) or len(set(header)) != len(header):
        raise ValueError("header differs from configured schema")
    positions = [header.index(k) for k in key_columns]
    records, scanned, blank = {}, 0, 0
    for row in rows:
        scanned += 1
        if scanned > MAX_ROWS or scanned * len(header) > MAX_CELLS:
            raise ValueError("table size bound exceeded")
        if padded:
            if any(row[len(header):]):
                raise ValueError("nonempty cell outside configured schema")
            row = (row + [""] * len(header))[:len(header)]
        if len(row) != len(header):
            raise ValueError("ragged record")
        if not any(row):
            blank += 1
            continue
        key = tuple(row[i] for i in positions)
        if any(not v for v in key) or key in records:
            raise ValueError("missing or duplicate configured key: " + repr(key))
        records[key] = row
    if not records:
        raise ValueError("no records")
    return header, records, {"physical_records_scanned": scanned, "blank_records_skipped": blank}


def write_csv(path, header, records):
    with path.open("w", encoding="utf-8", newline="") as f:
        writer = csv.writer(f, lineterminator="\n")
        writer.writerow(header)
        for key in sorted(records):
            writer.writerow(records[key])
    return {"bytes": path.stat().st_size, "sha256": pilot.hashlib.sha256(path.read_bytes()).hexdigest()}


def compare_tables(header, left, right, numeric_columns=(), exact_numeric=()):
    """Keys and text must match exactly. Numeric differences are reported,
    including differences that fit a disclosed rounding tolerance."""
    numeric_columns, exact_numeric = set(numeric_columns), set(exact_numeric)
    common = left.keys() & right.keys()
    left_only, right_only = sorted(left.keys() - right.keys()), sorted(right.keys() - left.keys())
    exact_cells = rounded_cells = mismatch_cells = 0
    exact_rows = rounded_rows = mismatch_rows = 0
    examples = []
    by_column = {}
    for key in sorted(common):
        has_rounding = has_mismatch = False
        for col, a, b in zip(header, left[key], right[key]):
            if a == b:
                exact_cells += 1
                continue
            equivalent = False
            rounded = False
            if col in numeric_columns and a and b:
                try:
                    da, db = Decimal(a), Decimal(b)
                    if da.is_finite() and db.is_finite():
                        equivalent = da == db
                        # Excel and text exports serialize floating values at
                        # different precision. Never apply tolerance to counts.
                        rounded = col not in exact_numeric and not equivalent and abs(da-db) <= max(Decimal("0.00001"), max(abs(da),abs(db))*Decimal("1e-12"))
                except InvalidOperation:
                    pass
            if equivalent:
                exact_cells += 1
            elif rounded:
                rounded_cells += 1
                has_rounding = True
            else:
                mismatch_cells += 1
                has_mismatch = True
                stats = by_column.setdefault(col, {"different_cells": 0, "max_absolute_numeric_difference": None})
                stats["different_cells"] += 1
                if col in numeric_columns and a and b:
                    try:
                        delta = abs(Decimal(a) - Decimal(b))
                        if delta.is_finite():
                            old = stats["max_absolute_numeric_difference"]
                            stats["max_absolute_numeric_difference"] = str(max(Decimal(old) if old is not None else Decimal(0), delta))
                    except InvalidOperation:
                        pass
                if len(examples) < 25:
                    examples.append({"key": key, "column": col, "xlsx": a, "zip": b})
        if has_mismatch:
            mismatch_rows += 1
        elif has_rounding:
            rounded_rows += 1
        else:
            exact_rows += 1
    return {"common_keys": len(common), "xlsx_only": len(left_only), "zip_only": len(right_only),
            "exact_rows": exact_rows, "rounding_only_rows": rounded_rows, "different_rows": mismatch_rows,
            "exact_cells": exact_cells, "rounding_only_cells": rounded_cells, "different_cells": mismatch_cells,
            "xlsx_only_examples": left_only[:10], "zip_only_examples": right_only[:10],
            "difference_examples": examples, "differences_by_column": by_column,
            "numeric_tolerance": "max(0.00001, 1e-12 * max(abs(values))); exact transaction counts; exact text/keys",
            "note": "Numeric equivalence is not a claim that different encodings have identical bytes."}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)
    result = {"status": "review_only", "publication_allowed": False, "pairs": []}
    with tempfile.TemporaryDirectory() as tmp:
        for name, (sheet, member, encoding) in PAIRS.items():
            entry = {"dataset_id": pilot.SOURCES[name+"-zip"][0], "name": name, "sources": {}}
            try:
                tables = {}
                for fmt in ("xlsx", "zip"):
                    _, url = pilot.SOURCES[name+"-"+fmt]
                    path = Path(tmp) / (name+"."+fmt)
                    pilot.download(url, path)
                    rows = xlsx_rows(path, sheet) if fmt == "xlsx" else zip_rows(path, member, encoding, "|")
                    header, records, stats = table(rows, EXPECTED_COLUMNS, KEY_COLUMNS, padded=(fmt=="xlsx"))
                    out = args.out / (name+"-"+fmt+".csv")
                    output = write_csv(out, header, records)
                    tables[fmt] = records
                    entry["sources"][fmt] = {"url": url, "sha256": pilot.hashlib.sha256(path.read_bytes()).hexdigest(),
                        "rows": len(records), "columns": header, "key_columns": KEY_COLUMNS, **stats,
                        "worksheet_or_member": sheet if fmt=="xlsx" else member,
                        "encoding": "workbook XML" if fmt=="xlsx" else encoding,
                        "output_file": out.name, "output": output}
                entry["comparison"] = compare_tables(header, tables["xlsx"], tables["zip"], NUMERIC, EXACT_NUMERIC)
                entry["status"] = "compared"
            except (OSError, ValueError, KeyError, zipfile.BadZipFile, csv.Error) as exc:
                entry.update({"status": "unavailable", "error": str(exc)[:300]})
            result["pairs"].append(entry)
    (args.out / "normalization.json").write_text(json.dumps(result, indent=2, ensure_ascii=False)+"\n", encoding="utf-8")
    print(json.dumps(result, indent=2, ensure_ascii=False))
    if not all(p["status"] == "compared" for p in result["pairs"]):
        raise SystemExit("Not all configured source pairs could be normalized; inspect review evidence.")


if __name__ == "__main__":
    main()
