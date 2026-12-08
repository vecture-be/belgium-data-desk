#!/usr/bin/env python3
"""Promote a reviewed immutable FAVV geography artifact, not arbitrary inputs.

Only five municipality-level aggregate measures are published; detailed PAP
breakdowns are excluded pending separate coverage and disclosure review.
"""
import argparse
import hashlib
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
REPORT_SHA = "ce2f3cdf06ffb5bb6db6eb861ebfd6f03cf98cdfca1462f85eead8b949571abe"
RUN = "https://github.com/vecture-be/belgium-data-desk/actions/runs/48174830423"
REF_DATE = "2026-12-07"
FIELDS = ("distinct_raw_operator_ids", "activity_rows_for_resolved_operator_ids",
          "distinct_raw_organisation_ids", "distinct_raw_smiley_ids",
          "raw_smiley_ids_matching_operator_and_municipality")
GEO_LICENCE = "https://statbel.fgov.be/sites/default/files/files/opendata/Licence%20open%20data_FR.pdf"


def require(condition, message):
    if not condition:
        raise ValueError(message)


def promote(report, relationship, places):
    require(report["audit_version"] == 1 and report["reference_date"] == REF_DATE,
            "Unsupported report version/date")
    require(report["refnis_reference"]["boundaries"].startswith("municipalities as on 1 January 2025"),
            "Wrong geographic reference vintage")
    require(len(places) == 565, "Expected 565 REFNIS municipalities")
    g = report["geography_source"]
    require(g["mapped_municipalities"] == len(places) and g["missing_reference_municipalities"] == 0,
            "Incomplete geography reference")
    for k in ("operators", "pap", "smiley"):
        f, r = report["files"][k], relationship["files"][k]
        require(f["source_url"] == r["source_url"] and f["sha256"] == r["sha256"] and
                f["bytes"] == r["bytes"], "FAVV source differs from relationship audit")
        require(report["extraction_date_evidence"][k] == r["extraction_date_evidence"],
                "FAVV extraction evidence differs")
        require(r["extraction_date_evidence"]["dates"] == {REF_DATE: r["rows"]} and
                r["extraction_date_evidence"]["unparsed_or_missing_rows"] == 0,
                "Incomplete extraction evidence")
    require(sum(report["operator_row_resolution"].values()) == relationship["files"]["operators"]["rows"],
            "Operator row totals inconsistent")
    require(sum(report["operator_entity_resolution"].values()) == relationship["operator_activity"]["operator_field"]["distinct_keys"],
            "Operator identifier totals inconsistent")
    require(sum(report["smiley_row_resolution"].values()) == relationship["files"]["smiley"]["rows"],
            "Smiley row totals inconsistent")
    require(sum(report["smiley_entity_resolution"].values()) == relationship["smiley_relationship"]["right"]["distinct_keys"],
            "Smiley identifier totals inconsistent")
    rows = {}
    for nis, measures in report["municipalities"].items():
        require(nis in places, "Unknown municipality in report")
        v = [measures.get(k) for k in FIELDS]
        require(all(x is None or type(x) is int and x >= 0 for x in v), "Invalid count")
        op, activity, org, smiley, matched = v
        require((op is None) == (activity is None), "Inconsistent operator/activity counts")
        require(op is None or activity >= op >= org, "Impossible operator/activity/organisation counts")
        require(matched is None or op is not None and smiley is not None and matched <= min(op, smiley),
                "Impossible Smiley overlap")
        # Absence of resolved IDs is not a population zero. The audit used
        # len(empty set) for organisations in Smiley-only municipalities.
        if op is None:
            v[2] = None
        rows[nis] = v
    sums = [sum(v[i] or 0 for v in rows.values()) for i in range(len(FIELDS))]
    require(sums[0] == report["operator_entity_resolution"]["unique_candidate_municipality"],
            "Municipality operator totals inconsistent")
    require(sums[1] <= relationship["files"]["operators"]["rows"], "Activity count exceeds whole file")
    require(sums[3] == report["smiley_entity_resolution"]["unique_candidate_municipality"],
            "Municipality Smiley totals inconsistent")
    require(sums[4] == report["smiley_operator_geo_overlap"]["same_candidate_municipality"],
            "Municipality Smiley overlap inconsistent")
    return {"version": 1, "reference_date": REF_DATE, "audited_at": report["audited_at"],
            "validation_run": RUN, "report_sha256": REPORT_SHA,
            "sources": {k: {"url": f["source_url"], "sha256": f["sha256"], "rows": relationship["files"][k]["rows"]}
                        for k, f in report["files"].items()},
            "source_terms": report["source_terms"],
            "geography_source": {"url": g["source_url"], "source_page": g["source_page"], "sha256": g["sha256"],
                                 "licence": g["catalogue_licence_label"], "licence_url": GEO_LICENCE,
                                 "attribution": "City of Brussels/Data Management; Statbel; FPS Finance; Bpost"},
            "refnis_reference": {**report["refnis_reference"], "attribution": "Statbel (Statistics Belgium)"},
            "processing": "Vecture BV: exact postcode, current or documented merger municipality label, province consistency, and unanimous location across each raw operator identifier. Candidate mapping, not independently verified CBE or address-level geography.",
            "coverage": {k: report[k] for k in ("operator_row_resolution", "operator_entity_resolution",
                                                 "smiley_row_resolution", "smiley_entity_resolution", "smiley_operator_geo_overlap")},
            "fields": list(FIELDS), "municipalities": rows,
            "note": "Counts are lower-bound observed resolved subsets, not complete municipal populations. Null means no verified count, not zero. Organisation identifiers may occur in multiple municipalities. Smiley is certification, not inspection outcome; do not calculate uptake without an eligible denominator."}


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("report", type=Path)
    p.add_argument("--out", type=Path, default=Path(".cache/favv-geography/municipalities-2026-12-07.json"))
    args = p.parse_args()
    raw = args.report.read_bytes()
    require(hashlib.sha256(raw).hexdigest() == REPORT_SHA, "Report digest mismatch")
    report = json.loads(raw)
    relationship = json.loads((ROOT / "public/relationships/favv-2026-12-07.json").read_bytes())
    ref = (ROOT / "public/statbel/places-v1.json").read_bytes()
    require(hashlib.sha256(ref).hexdigest() == report["refnis_reference"]["sha256"], "REFNIS reference digest mismatch")
    snapshot = promote(report, relationship, json.loads(ref)["places"])
    args.out.parent.mkdir(parents=True, exist_ok=True)
    text = json.dumps(snapshot, ensure_ascii=False, separators=(",", ":"), sort_keys=True)
    args.out.write_text(text + "\n", encoding="utf-8")
    # The report consists solely of public municipality identifiers and counts.
    print("FAVV_MUNICIPAL_SNAPSHOT=" + text)


if __name__ == "__main__":
    main()
