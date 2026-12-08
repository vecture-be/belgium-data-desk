#!/usr/bin/env python3
"""Audit FAVV geography against a reviewed postcode crosswalk and 2025 REFNIS.

No raw operator identifiers, addresses, geometries or personal records are emitted.
Report only candidate mapped counts, never infer an address from a postcode.
Use exact postcode + official municipality name (NL/FR) or documented merger alias.
Unknown, conflicting and ambiguous rows are retained in coverage totals.
"""
import argparse
import csv
import hashlib
import json
import re
import runpy
import tempfile
import unicodedata
from collections import Counter, defaultdict
from pathlib import Path
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parents[1]
FAVV = runpy.run_path(str(ROOT / "scripts/audit-favv-relationships.py"))
GEO_URL = "https://bruxellesdata.opendatasoft.com/explore/dataset/codes-ins-nis-postaux-belgique/download/?format=csv"
GEO_PAGE = "https://opendata.brussels.be/explore/assets/codes-ins-nis-postaux-belgique/"
REFNIS_PAGE = "https://statbel.fgov.be/nl/over-statbel/methodologie/classificaties/geografie"
GEO_FIELDS = ("postal_code", "refnis_code", "nom_commune", "gemeentenaam")
MAX_GEO_BYTES = 64 * 1024 * 1024
csv.field_size_limit(8 * 1024 * 1024)


def norm(value):
    text = unicodedata.normalize("NFKD", str(value)).casefold()
    return " ".join("".join(c if c.isalnum() else " " for c in text
                            if not unicodedata.combining(c)).split())


def names(place):
    return {norm(place.get(k, "")) for k in ("nl", "fr")} - {""}


def province_names(place):
    values = {norm(place.get(k, "")) for k in ("prov_nl", "prov_fr")} - {""}
    values |= {re.sub(r"^(?:provincie |province de |province d )", "", v) for v in values}
    if place.get("region") == "04000":
        values |= {"brussel", "bruxelles", "brussels", "bruxelles capitale"}
    return values - {""}


def crosswalk(rows, places):
    by_postcode = defaultdict(set)
    counts = Counter()
    seen_codes = set()
    for row in rows:
        counts["rows"] += 1
        postcode = row["postal_code"].strip()
        nis = row["refnis_code"].strip()
        if not re.fullmatch(r"[0-9]{4}", postcode) or nis not in places:
            counts["invalid_or_unknown_key"] += 1
            continue
        if not {norm(row["nom_commune"]), norm(row["gemeentenaam"])} & names(places[nis]):
            counts["reference_name_disagreement"] += 1
            continue
        if nis in by_postcode[postcode]:
            counts["duplicate_pairs"] += 1
        by_postcode[postcode].add(nis)
        seen_codes.add(nis)
    counts["mapped_municipalities"] = len(seen_codes)
    counts["reference_municipalities"] = len(places)
    counts["mapped_postcodes"] = len(by_postcode)
    counts["ambiguous_postcodes"] = sum(len(v) > 1 for v in by_postcode.values())
    counts["missing_reference_municipalities"] = len(set(places) - seen_codes)
    # A partially valid crosswalk would conceal possible alternate NIS candidates.
    if counts["invalid_or_unknown_key"] or counts["reference_name_disagreement"] or counts["missing_reference_municipalities"]:
        raise ValueError(f"Crosswalk validation failed: {dict(counts)}")
    return by_postcode, dict(counts)


def resolver(by_postcode, places, mergers):
    current = {nis: names(p) for nis, p in places.items()}
    old = defaultdict(set)
    for item in mergers.values():
        if item.get("to") in places:
            old[item["to"]].update(names(item))
    provinces = {nis: province_names(p) for nis, p in places.items()}
    def resolve(postcode, municipality, province):
        pc, label, prov = postcode.strip(), norm(municipality), norm(province)
        if not re.fullmatch(r"[0-9]{4}", pc) or not label:
            return None, "missing_or_invalid_location"
        candidates = by_postcode.get(pc, set())
        if not candidates:
            return None, "postcode_not_in_crosswalk"
        exact = {n for n in candidates if label in current[n]}
        legacy = {n for n in candidates if label in old[n]}
        matched = exact | legacy
        if not matched:
            return None, "municipality_name_not_confirmed"
        # Province is a consistency check, not a way to guess a location.
        matched = {n for n in matched if prov and prov in provinces[n]}
        if not matched:
            return None, "province_not_confirmed"
        if len(matched) != 1:
            return None, "ambiguous_location"
        nis = next(iter(matched))
        return nis, "current_name" if nis in exact else "documented_merger_alias"
    return resolve


def unique_locations(locations):
    """Unknown row or multiple codes disqualifies entity-level location."""
    resolved, counts = {}, Counter()
    for entity, codes in locations.items():
        if None in codes:
            counts["has_unresolved_row"] += 1
        elif len(codes) != 1:
            counts["multiple_municipalities"] += 1
        else:
            resolved[entity] = next(iter(codes))
            counts["unique_candidate_municipality"] += 1
    return resolved, dict(counts)


def summarise(ops, smileys, pap, resolve):
    locations, orgs, activities = defaultdict(set), defaultdict(set), defaultdict(set)
    operator_rows = Counter()
    row_status, smiley_status = Counter(), Counter()
    extraction = {k: Counter() for k in ("operators", "pap", "smiley")}
    classifications = {}
    for r in pap:
        extraction["pap"][r["dat vandaag"]] += 1
        k = r["PAP Id"]
        if not k.strip() or k in classifications:
            raise ValueError("PAP dimension has missing/duplicate key")
        classifications[k] = r["Erkenning vorm"]
    for r in ops:
        k, org, p = r["OP Uniek Nr Id"], r["LNO Uniek Nr"], r["PAP Id"]
        extraction["operators"][r["Datum vandaag"]] += 1
        nis, status = resolve(r["PC Postcode"], r["GEM Naam"], r["PR Naam"])
        row_status[status] += 1
        if not k.strip():
            row_status["missing_operator_id_subset"] += 1
            continue
        locations[k].add(nis)
        if org.strip():
            orgs[k].add(org)
        activities[k].add(p)
        operator_rows[k] += 1
    op_geo, entity_status = unique_locations(locations)
    smiley_locations = defaultdict(set)
    for r in smileys:
        extraction["smiley"][r["Vandaag"]] += 1
        k = r["Vestiging Uniek nr."]
        nis, status = resolve(r["Vestiging Postcode"], r["Vestiging Gemeente"], r["Vestiging Provincie"])
        smiley_status[status] += 1
        if k.strip():
            smiley_locations[k].add(nis)
    smiley_geo, smiley_entity_status = unique_locations(smiley_locations)
    totals, by_pap, by_class, unique_orgs = defaultdict(Counter), Counter(), Counter(), defaultdict(set)
    for k, nis in op_geo.items():
        totals[nis]["distinct_raw_operator_ids"] += 1
        totals[nis]["activity_rows_for_resolved_operator_ids"] += operator_rows[k]
        if len(orgs[k]) == 1:
            unique_orgs[nis].update(orgs[k])
        else:
            totals[nis]["operator_ids_without_unique_organisation_id"] += 1
        classes = set()
        for p in activities[k]:
            if p in classifications:
                by_pap[nis, p] += 1
                classes.add(classifications[p])
            else:
                classes.add("unclassified")
        for category in classes:
            by_class[nis, category] += 1
    joined = Counter()
    for k, nis in smiley_geo.items():
        totals[nis]["distinct_raw_smiley_ids"] += 1
        if k not in op_geo:
            joined["operator_location_not_established"] += 1
        elif op_geo[k] != nis:
            joined["municipality_disagreement"] += 1
        else:
            joined["same_candidate_municipality"] += 1
            totals[nis]["raw_smiley_ids_matching_operator_and_municipality"] += 1
    municipalities = {nis: {**v, "distinct_raw_organisation_ids": len(unique_orgs[nis])}
                      for nis, v in sorted(totals.items())}
    date_evidence = {k: FAVV["dates_summary"](v) for k, v in extraction.items()}
    date_sets = [set(d["dates"]) for d in date_evidence.values()]
    aligned = all(len(s) == 1 for s in date_sets) and all(s == date_sets[0] for s in date_sets) and all(not d["unparsed_or_missing_rows"] for d in date_evidence.values())
    if not aligned:
        raise ValueError("FAVV extraction days not aligned across complete files")
    return {
        "reference_date": next(iter(date_sets[0])), "extraction_date_evidence": date_evidence,
        "operator_row_resolution": dict(row_status), "operator_entity_resolution": entity_status,
        "smiley_row_resolution": dict(smiley_status), "smiley_entity_resolution": smiley_entity_status,
        "smiley_operator_geo_overlap": dict(joined),
        "municipalities": municipalities,
        "pap_counts": [[nis, p, count] for (nis, p), count in sorted(by_pap.items())],
        "authorisation_category_counts": [[nis, cat, count] for (nis, cat), count in sorted(by_class.items())],
        "note": "Candidate municipality matches require postcode, official current/merger name and province agreement. No address-level or CBE identity verified. All rows of a raw operator ID must resolve to one municipality. Distinct organisation counts may overlap between municipalities; PAP/category populations overlap. Absence of a municipality/measure is not a verified zero. Smiley coverage is not an eligibility or inspection rate.",
    }


def download_geography(dest):
    digest, size = hashlib.sha256(), 0
    with urlopen(Request(GEO_URL, headers={"Accept-Encoding": "identity", "User-Agent": "BelgiumDataDesk-geography-audit/1.0"}), timeout=90) as r:
        if r.status != 200 or r.geturl() != GEO_URL or r.headers.get("Content-Encoding", "identity") != "identity":
            raise ValueError("Unexpected geography distribution response")
        declared = r.headers.get("Content-Length")
        if declared and int(declared) > MAX_GEO_BYTES:
            raise ValueError("Geography file exceeds budget")
        with dest.open("wb") as stream:
            while chunk := r.read(1024 * 1024):
                size += len(chunk)
                if size > MAX_GEO_BYTES:
                    raise ValueError("Geography file exceeds budget")
                digest.update(chunk)
                stream.write(chunk)
        if not size or (declared and size != int(declared)):
            raise ValueError("Incomplete geography file")
        return {"source_url": GEO_URL, "source_page": GEO_PAGE,
                "catalogue_licence_label": "Statbel Open Data", "sha256": digest.hexdigest(),
                "bytes": size, "downloaded_at": FAVV["utcnow"]()}


def self_test():
    places = {"11111": {"nl": "A", "fr": "A", "prov_nl": "Provincie X"},
              "22222": {"nl": "B", "fr": "B", "prov_nl": "Provincie X"}}
    by_pc, proof = crosswalk([
        {"postal_code": "1000", "refnis_code": "11111", "nom_commune": "A", "gemeentenaam": "A"},
        {"postal_code": "1000", "refnis_code": "22222", "nom_commune": "B", "gemeentenaam": "B"},
    ], places)
    assert proof["ambiguous_postcodes"] == 1
    resolve = resolver(by_pc, places, {"00001": {"to": "11111", "nl": "Old A"}})
    assert resolve("1000", "B", "X") == ("22222", "current_name")
    assert resolve("1000", "Old A", "X") == ("11111", "documented_merger_alias")
    assert resolve("1000", "B", "Y")[0] is None
    assert resolve("1000", "unknown", "X")[0] is None
    assert resolve("1001", "A", "X")[0] is None
    assert unique_locations({"a": {"11111"}, "b": {"11111", None}, "c": {"11111", "22222"}})[0] == {"a": "11111"}
    # A partial map is never accepted as complete.
    try:
        crosswalk([{"postal_code": "1000", "refnis_code": "11111", "nom_commune": "A", "gemeentenaam": "A"}], places)
    except ValueError:
        pass
    else:
        raise AssertionError("Incomplete map accepted")
    print("Geography regressions passed")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--self-test", action="store_true")
    parser.add_argument("--out", type=Path, default=Path(".cache/favv-geography/report.json"))
    args = parser.parse_args()
    if args.self_test:
        self_test()
        return
    ref = ROOT / "public/statbel/places-v1.json"
    reference = json.loads(ref.read_bytes())
    places = reference["places"]
    if len(places) != 565 or "1 January 2025" not in reference["meta"]["boundaries"]:
        raise ValueError("Unexpected REFNIS reference vintage or coverage")
    with tempfile.TemporaryDirectory(prefix="favv-geography-") as directory:
        paths = {k: Path(directory) / (k + ".csv") for k in FAVV["SPECS"]}
        geo = Path(directory) / "geography.csv"
        proof = {k: FAVV["download"](k, p) for k, p in paths.items()}
        geo_proof = download_geography(geo)
        crosswalk_rows, schema = FAVV["open_table"](geo, GEO_FIELDS)
        by_pc, crosswalk_proof = crosswalk(crosswalk_rows, places)
        tables = {k: FAVV["open_table"](p, FAVV["SPECS"][k][1]) for k, p in paths.items()}
        for k, (_, meta) in tables.items():
            proof[k].update(meta)
        result = summarise(tables["operators"][0], tables["smiley"][0], tables["pap"][0],
                           resolver(by_pc, places, reference["meta"].get("mergers_2025", {})))
        output = {"audit_version": 1, "audited_at": FAVV["utcnow"](),
                  "source_terms": FAVV["SOURCE"], "files": proof,
                  "geography_source": {**geo_proof, **schema, **crosswalk_proof},
                  "refnis_reference": {"source_page": REFNIS_PAGE,
                                       "sha256": hashlib.sha256(ref.read_bytes()).hexdigest(),
                                       "boundaries": reference["meta"]["boundaries"]}, **result}
        args.out.parent.mkdir(parents=True, exist_ok=True)
        args.out.write_text(json.dumps(output, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
        summary = {k: output[k] for k in ("reference_date", "operator_row_resolution", "operator_entity_resolution", "smiley_row_resolution", "smiley_entity_resolution", "smiley_operator_geo_overlap")}
        summary["geography_source"] = crosswalk_proof
        summary["municipalities_with_candidate_counts"] = len(result["municipalities"])
        print("FAVV_GEOGRAPHY_SUMMARY=" + json.dumps(summary, separators=(",", ":"), ensure_ascii=False))


if __name__ == "__main__":
    main()
