#!/usr/bin/env python3
"""Build a reviewed, immutable transaction-count snapshot from normalized Statbel editions.

Only the source and normalized hashes in the explicit review lock are accepted.
No production network dependency, no SQL, no arbitrary URL, no imputation.
"""
import argparse
import csv
import hashlib
import io
import json
from collections import Counter
from decimal import Decimal
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
LOCK = ROOT / "research/structured-property/source-lock-v1.json"
FIRST, LAST = 1973, 2018
PERIODS = ("Y", "S1", "S2", "Q1", "Q2", "Q3", "Q4")
SCOPES = {
    "houses": "gewone woonhuizen",
    "apartments": "appartementen, flats, studio's",
    "villas": "villa's bungalows, landhuizen",
    "building_land": "bouwgronden",
}
SIZE = (LAST - FIRST + 1) * len(PERIODS)
REVERSE = {v: k for k, v in SCOPES.items()}


def sha(data):
    return hashlib.sha256(data).hexdigest()


def json_bytes(value):
    return (json.dumps(value, ensure_ascii=False, separators=(",", ":"), sort_keys=True) + "\n").encode()


def build(normalized, out):
    lock = json.loads(LOCK.read_text(encoding="utf-8"))
    report = json.loads((normalized / "normalization.json").read_text(encoding="utf-8"))
    manifest = {"version": lock["version"], "inspected_on": lock["inspected_on"],
                "review_run": lock["review_run"], "first_year": FIRST, "last_year": LAST,
                "periods": PERIODS, "scopes": SCOPES, "measure": "MS_TOTAL_TRANSACTIONS",
                "unit": "transactions", "licence": "CC BY (publisher catalogue)",
                "datasets": {}}
    outputs = {}
    for pair in lock["source_pairs"]:
        name = pair["name"]
        reviewed = next(p for p in report["pairs"] if p["name"] == name)
        tables = {}
        labels = {}
        evidence = {}
        for fmt, src in pair["sources"].items():
            actual = reviewed["sources"][fmt]
            if actual["sha256"] != src["source_sha256"] or actual["url"] != src["url"]:
                raise ValueError(f"{name}/{fmt}: source changed; review and update lock explicitly")
            payload = (normalized / (name + "-" + fmt + ".csv")).read_bytes()
            if sha(payload) != src["normalized_sha256"] or actual["output"]["sha256"] != src["normalized_sha256"]:
                raise ValueError(f"{name}/{fmt}: normalized bytes differ from reviewed snapshot")
            rows = csv.DictReader(io.StringIO(payload.decode("utf-8"), newline=""))
            counts = {}
            period_counts = Counter()
            years = set()
            for row in rows:
                code = row["CD_REFNIS"]
                if len(code) != 5 or not code.isascii() or not code.isdigit():
                    raise ValueError("invalid REFNIS identifier")
                label = [row["CD_REFNIS_NL"], row["CD_REFNIS_FR"]]
                if code in labels and labels[code] != label:
                    raise ValueError(f"inconsistent names for {code}")
                labels[code] = label
                year, period = int(row["CD_YEAR"]), row["CD_PERIOD"]
                if not FIRST <= year <= LAST or period not in PERIODS or row["CD_CLASS_SURFACE"] != "totaal / total":
                    raise ValueError("unexpected period, year or surface class")
                scope = REVERSE[row["CD_TYPE_NL"]]
                value = Decimal(row["MS_TOTAL_TRANSACTIONS"])
                if not value.is_finite() or value < 0 or value != value.to_integral_value() or value > 2**53-1:
                    raise ValueError("invalid transaction count")
                idx = (year - FIRST) * len(PERIODS) + PERIODS.index(period)
                key = (code, scope, idx)
                if key in counts:
                    raise ValueError("duplicate transaction key")
                counts[key] = int(value)
                period_counts[period] += 1
                years.add(year)
            if len(counts) != src["rows"]:
                raise ValueError("reviewed row count mismatch")
            tables[fmt] = counts
            evidence[fmt] = {**src, "observed_first_year": min(years), "observed_last_year": max(years),
                             "period_counts": dict(period_counts)}
        if name == "national" and set(labels) != {"01000"}:
            raise ValueError("unexpected national geography")
        if name == "district" and len(labels) != 43:
            raise ValueError("unexpected district coverage")
        common = tables["xlsx"].keys() & tables["zip"].keys()
        different = sum(tables["xlsx"][k] != tables["zip"][k] for k in common)
        comp = pair["comparison"]
        if (len(common), len(tables["xlsx"].keys() - common), len(tables["zip"].keys() - common), different) != (
            comp["common_keys"], comp["xlsx_only"], comp["zip_only"],
            comp["differences_by_column"].get("MS_TOTAL_TRANSACTIONS", {}).get("different_cells", 0)
        ):
            raise ValueError("reviewed count parity mismatch")
        areas = {}
        for code, label in sorted(labels.items()):
            shard = {"version": lock["version"], "dataset_id": pair["dataset_id"], "area": code, "counts": {}}
            for scope in SCOPES:
                x = [tables["xlsx"].get((code, scope, i)) for i in range(SIZE)]
                z = [tables["zip"].get((code, scope, i)) for i in range(SIZE)]
                overrides = {str(i): v for i, v in enumerate(z) if v != x[i]}
                # Compact lossless representation, not a preferred edition:
                # ZIP value is either its explicit override or the identical XLSX value.
                assert [overrides.get(str(i), x[i]) for i in range(SIZE)] == z
                shard["counts"][scope] = {"xlsx": x, "zip_overrides": overrides}
            path = code + ".json"
            if path in outputs:
                raise ValueError("overlapping geography across dataset partitions")
            outputs[path] = json_bytes(shard)
            areas[code] = {"name_nl": label[0], "name_fr": label[1], "file": path, "sha256": sha(outputs[path])}
        manifest["datasets"][pair["dataset_id"]] = {"name": name, "areas": areas, "sources": evidence,
            "comparison": comp, "counts_differ": different}
    outputs["manifest.json"] = json_bytes(manifest)
    out.mkdir(parents=True, exist_ok=True)
    for name, payload in sorted(outputs.items()):
        (out / name).write_bytes(payload)
    return outputs


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--normalized", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--emit", action="store_true", help="Emit compact reviewed public aggregates for initial snapshot commit")
    args = parser.parse_args()
    outputs = build(args.normalized, args.out)
    if args.emit:
        for name, data in sorted(outputs.items()):
            print("BDD_SNAPSHOT " + name + " " + data.decode().rstrip("\n"))
    print(json.dumps({"files": len(outputs), "bytes": sum(map(len, outputs.values())),
                      "manifest_sha256": sha(outputs["manifest.json"])}))


if __name__ == "__main__":
    main()
