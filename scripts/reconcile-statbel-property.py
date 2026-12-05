#!/usr/bin/env python3
"""Compare exact annual house-sale counts with the official structured Statbel series.

Mapping is a candidate: ordinary houses (gewone woonhuizen) versus PDF houses.
No substitution, interpolation or publishing. Differences remain evidence to review.
"""
import argparse
import csv
import importlib.util
import io
import json
import tempfile
import zipfile
from collections import Counter
from decimal import Decimal
from pathlib import Path
import re
import unicodedata

HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("inspect_pilot", HERE / "inspect-structured-statbel.py")
pilot = importlib.util.module_from_spec(spec)
spec.loader.exec_module(pilot)
FIELDS = ("CD_YEAR", "CD_TYPE_NL", "CD_REFNIS", "CD_PERIOD", "CD_CLASS_SURFACE", "MS_TOTAL_TRANSACTIONS")
CATEGORY = "gewone woonhuizen"
CATEGORY_MAP = {
    "houses": CATEGORY,
    "villas": "villa's bungalows, landhuizen",
    "apartments": "appartementen, flats, studio's",
    "building_land": "bouwgronden",
}
TOTAL = "totaal / total"


def read_annual(path, member, wanted_category=CATEGORY):
    pilot.validate_archive(path)
    with zipfile.ZipFile(path) as z:
        info = z.getinfo(member)
        if info.file_size > pilot.MAX_MEMBER:
            raise ValueError("text member exceeds bound")
        data = z.read(info)
    try:
        text = data.decode("utf-8-sig")
        encoding = "utf-8-sig"
    except UnicodeDecodeError:
        text = data.decode("cp1252")
        encoding = "cp1252"
    reader = csv.DictReader(io.StringIO(text, newline=""), delimiter="|")
    if len(set(reader.fieldnames or [])) != len(reader.fieldnames or []) or not set(FIELDS).issubset(reader.fieldnames or []):
        raise ValueError("unexpected/duplicate source columns")
    rows = 0
    values = {}
    years = set()
    categories = Counter()
    for row in reader:
        rows += 1
        if rows > 500000:
            raise ValueError("row cap exceeded")
        if None in row or any(row.get(k) is None for k in FIELDS):
            raise ValueError("malformed record")
        if row["CD_PERIOD"] != "Y" or row["CD_CLASS_SURFACE"].strip().lower() != TOTAL:
            continue
        category = row["CD_TYPE_NL"].strip().lower()
        categories[category] += 1
        if category != wanted_category:
            continue
        year = int(row["CD_YEAR"])
        area = row["CD_REFNIS"]
        years.add(year)
        v = row["MS_TOTAL_TRANSACTIONS"].strip()
        if not v:
            continue
        n = Decimal(v)
        if not n.is_finite() or n < 0 or n != n.to_integral_value():
            raise ValueError("non-integer transaction count")
        key = (year, area)
        if key in values:
            raise ValueError(f"duplicate annual category/area key: {key}")
        values[key] = int(n)
    return values, {"member": member, "encoding": encoding, "rows_read": rows,
                    "annual_category_counts": dict(sorted(categories.items())),
                    "category_year_min": min(years) if years else None,
                    "category_year_max": max(years) if years else None,
                    "category_keys": len(values)}


def canonical_label(label):
    """Accent/punctuation-insensitive comparison of geographical names."""
    label = unicodedata.normalize("NFKD", label.lower())
    label = "".join(c for c in label if not unicodedata.combining(c))
    label = re.sub(r"^arrondissement(?:\\s+d['’]\\s*|\\s+de\\s+|\\s+du\\s+|\\s+)", "", label)
    return re.sub(r"[^a-z0-9]", "", label)


def validate_district_labels(path, member, areas):
    """Independent label/code check against the actual publisher archive.
    Report naming discrepancies separately from numerical disagreements."""
    pilot.validate_archive(path)
    with zipfile.ZipFile(path) as z:
        data = z.read(member)
    try:
        text = data.decode("utf-8-sig")
    except UnicodeDecodeError:
        text = data.decode("cp1252")
    reader = csv.DictReader(io.StringIO(text, newline=""), delimiter="|")
    required = {"CD_REFNIS", "CD_REFNIS_NL", "CD_REFNIS_FR"}
    if not required.issubset(reader.fieldnames or []):
        raise ValueError("district source has no identity columns")
    observed = {}
    for i, row in enumerate(reader):
        if i >= 500000:
            raise ValueError("row cap exceeded")
        code = row["CD_REFNIS"]
        observed.setdefault(code, set()).add((row["CD_REFNIS_NL"], row["CD_REFNIS_FR"]))
    discrepancies, missing, matches = [], [], []
    for code, meta in sorted(areas.items()):
        if meta["level"] != "arrondissement":
            continue
        if code not in observed:
            missing.append(code)
            continue
        expected = (canonical_label(meta["name_nl"]), canonical_label(meta["name_fr"]))
        labels = sorted(observed[code])
        if any(tuple(map(canonical_label, labels_pair)) == expected for labels_pair in labels):
            matches.append(code)
        else:
            discrepancies.append({"area": code, "pdf_labels": [meta["name_nl"], meta["name_fr"]],
                                  "structured_labels": labels})
    return {"matched": len(matches), "different": len(discrepancies), "missing": len(missing),
            "different_labels": discrepancies, "missing_codes": missing,
            "note": "Spelling and administrative naming may differ; discrepancies require review, not automatic relabelling."}


def rows_for_level(rows, areas, level):
    """Use declared geographical grain, never infer it from numeric code shape."""
    return [r for r in rows if areas.get(r.get("area"), {}).get("level") == level]


def compare(rows, values, area=None, scope="houses"):
    matched = []
    differences = []
    missing = []
    seen = set()
    for r in rows:
        if r["scope"] != scope or r["metric"] != "sales":
            continue
        a = area or r["area"]
        key = (r["year"], a)
        if key in seen:
            raise ValueError(f"duplicate PDF observation for comparison: {scope} {key}")
        seen.add(key)
        if key not in values:
            missing.append({"year": key[0], "area": key[1]})
            continue
        item = {"year": key[0], "area": key[1], "pdf": r["value"], "structured": values[key],
                "difference": values[key] - r["value"]}
        (matched if item["difference"] == 0 else differences).append(item)
    comparable = len(matched) + len(differences)
    return {"exact_matches": len(matched), "differences": len(differences), "not_in_source": len(missing),
            "pdf_observations": len(seen), "comparable_observations": comparable,
            "exact_match_pct": round(100 * len(matched) / comparable, 2) if comparable else None,
            "within_one_transaction": sum(abs(r["difference"]) <= 1 for r in matched + differences),
            "matching_examples": matched[:10], "different_examples": differences[:15],
            "missing_examples": missing[:10],
            "all_differences": differences}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    base = HERE.parent / "public" / "historical-data"
    national = json.loads((base / "observations-v1.json").read_text(encoding="utf-8"))
    regional = json.loads((base / "observations-regional-v1.json").read_text(encoding="utf-8"))
    # Compare only the district-level NIS areas; the district distribution does
    # not cover the historical regional/provincial aggregate rows.
    areas = regional["datasets"]["property_sales_regional"]["areas"]
    district_rows = rows_for_level(regional["rows"], areas, "arrondissement")
    report = {"dataset_versions": {"national": national["version"], "regional": regional["version"]}, "status": "review_only", "mapping": "Candidate category mappings; annual Y; total surface class. Not yet a verified definition equivalence.", "category_map": CATEGORY_MAP,
              "sources": []}
    with tempfile.TemporaryDirectory() as tmp:
        for key, member, rows, area in [
            ("national-zip", "immo_national.txt", [r for r in national["rows"] if r["dataset"] == "property_sales"], "01000"),
            ("district-zip", "immo__by_district.txt", district_rows, None),
        ]:
            target = Path(tmp) / (key + ".zip")
            _, url = pilot.SOURCES[key]
            result = {"source": key, "url": url, "publication_allowed": False}
            try:
                pilot.download(url, target)
                values, info = read_annual(target, member)
                result.update(info)
                result["sha256"] = pilot.hashlib.sha256(target.read_bytes()).hexdigest()
                result["comparison"] = compare(rows, values, area)
                if key == "district-zip":
                    result["geographic_identity_check"] = validate_district_labels(target, member, areas)
                # Candidate mappings are deliberately kept separate; the historical
                # categories may not coincide exactly with retrospective Statbel data.
                result["comparisons_by_scope"] = {"houses": result["comparison"]}
                for scope, category in CATEGORY_MAP.items():
                    if scope == "houses":
                        continue
                    scoped, scope_info = read_annual(target, member, category)
                    result["comparisons_by_scope"][scope] = {
                        **compare(rows, scoped, area, scope),
                        "source_category": category,
                        "source_keys": scope_info["category_keys"],
                    }

                result["status"] = "compared"
            except (OSError, ValueError, KeyError, zipfile.BadZipFile) as exc:
                result.update({"status": "unavailable", "error": str(exc)[:300]})
            report["sources"].append(result)
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(report, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(json.dumps(report, indent=2, ensure_ascii=False))
    if not any(r["status"] == "compared" for r in report["sources"]):
        raise SystemExit("No comparable source could be read")


if __name__ == "__main__":
    main()
