#!/usr/bin/env python3
"""Full-file, aggregate-only relationship audit of FAVV public Dutch exports.

No raw records, names or identifiers are published. All joins are explicit;
a successful key overlap is not by itself proof of a shared business entity.
Uses only Python's standard library. See --self-test for synthetic regressions.
"""
import argparse
import codecs
import csv
import hashlib
import io
import json
import re
import tempfile
from collections import Counter, defaultdict
from datetime import datetime, timezone
from pathlib import Path
from urllib.request import Request, urlopen

SOURCE = "https://www.foodweb.favv-afsca.be/professionelen/praktisch/opendata/"
BASE = "https://www.static.favv.be/bo-documents/"
MAX_BYTES = 160 * 1024 * 1024
SPECS = {
    "operators": ("inter_actieve_actoren_NL.csv",
        ("OP Uniek Nr Id", "LNO Uniek Nr", "PAP Id", "PC Postcode", "GEM Naam",
         "PR Naam", "Datum vandaag", "TYP ERK Erkenning Vorm Code")),
    "pap": ("inter_PAP_omschrijving_nl.csv",
        ("PAP Id", "PAP omschrijving", "Erkenning vorm", "dat vandaag")),
    "smiley": ("inter_lijst_smileys_NL.csv",
        ("Vestiging Uniek nr.", "Vestiging Postcode", "Vestiging Gemeente",
         "Vestiging Provincie", "Vandaag", "Smiley geldig tot")),
}


def utcnow():
    return datetime.now(timezone.utc).isoformat()


def download(name, dest):
    url = BASE + SPECS[name][0]
    h = hashlib.sha256()
    size = 0
    with urlopen(Request(url, headers={"Accept-Encoding": "identity",
                                     "User-Agent": "BelgiumDataDesk-relationship-audit/1.0"}),
                 timeout=90) as response:
        if response.status != 200 or response.headers.get("Content-Encoding", "identity") != "identity":
            raise ValueError(f"{name}: expected an uncompressed full HTTP 200 response")
        if not response.geturl().startswith(BASE):
            raise ValueError(f"{name}: unexpected source URL")
        declared = response.headers.get("Content-Length")
        if declared and int(declared) > MAX_BYTES:
            raise ValueError(f"{name}: file exceeds configured budget")
        with dest.open("wb") as stream:
            while chunk := response.read(1024 * 1024):
                size += len(chunk)
                if size > MAX_BYTES:
                    raise ValueError(f"{name}: file exceeds configured budget")
                h.update(chunk)
                stream.write(chunk)
        if declared and size != int(declared):
            raise ValueError(f"{name}: incomplete body")
        if not size:
            raise ValueError(f"{name}: empty file")
        return {"source_url": url, "downloaded_at": utcnow(), "sha256": h.hexdigest(),
                "bytes": size, "last_modified": response.headers.get("Last-Modified"),
                "etag": response.headers.get("ETag")}


def encoding_for(path):
    # Test the complete file, not an ASCII-only prefix.
    for encoding in ("utf-8-sig", "cp1252"):
        decoder = codecs.getincrementaldecoder(encoding)(errors="strict")
        try:
            with path.open("rb") as f:
                while chunk := f.read(1024 * 1024):
                    decoder.decode(chunk)
                decoder.decode(b"", final=True)
            return encoding
        except UnicodeDecodeError:
            pass
    raise ValueError("CSV encoding could not be established")


def open_table(path, required):
    encoding = encoding_for(path)
    candidates = []
    for delimiter in (";", ",", "\t"):
        try:
            with path.open(encoding=encoding, newline="") as stream:
                header = next(csv.reader(stream, delimiter=delimiter, strict=True), [])
        except csv.Error:
            # A quoted header may be invalid under the wrong delimiter.
            continue
        header = [v.strip() for v in header]
        if set(required).issubset(header) and len(header) == len(set(header)):
            candidates.append((delimiter, header))
    if len(candidates) != 1:
        raise ValueError("Expected columns not found with a unique delimiter/header")
    delimiter, header = candidates[0]
    def rows():
        with path.open(encoding=encoding, newline="") as stream:
            reader = csv.reader(stream, delimiter=delimiter, strict=True)
            next(reader)
            for i, row in enumerate(reader, 2):
                if not row:
                    continue
                if len(row) != len(header):
                    raise ValueError(f"CSV record {i}: inconsistent width")
                yield dict(zip(header, row))
    return rows(), {"encoding": encoding, "delimiter": delimiter, "columns": header}


def nonblank(value):
    return value if value.strip() else None


def cbe_candidate(value, kind):
    """Preserve leading zeros; no numeric coercion or guess/padding of short IDs."""
    s = value.strip()
    if re.fullmatch(r"(?:[0-9]{4}\.[0-9]{3}\.[0-9]{3}|[0-9]\.[0-9]{3}\.[0-9]{3}\.[0-9]{3})", s):
        s = s.replace(".", "")
    if not re.fullmatch(r"[0-9]{10}", s):
        return None
    if s[0] not in ("01" if kind == "enterprise" else "2345678"):
        return None
    return s if int(s[-2:]) == 97 - int(s[:8]) % 97 else None


def dates_summary(counts):
    parsed = Counter()
    unknown = 0
    for value, n in counts.items():
        first = value.strip().split(" ")[0].split("T")[0]
        for fmt in ("%Y/%m/%d", "%d/%m/%Y", "%Y-%m-%d", "%d-%m-%Y", "%d.%m.%Y"):
            try:
                parsed[datetime.strptime(first, fmt).date().isoformat()] += n
                break
            except ValueError:
                continue
        else:
            unknown += n
    return {"dates": dict(sorted(parsed.items())), "unparsed_or_missing_rows": unknown}


def key_summary(counts, rows):
    return {"rows": rows, "nonmissing_rows": sum(counts.values()),
            "missing_rows": rows - sum(counts.values()), "distinct_keys": len(counts),
            "duplicate_key_rows": sum(n - 1 for n in counts.values()),
            "max_multiplicity": max(counts.values(), default=0)}


def join_summary(left, right):
    matched = left.keys() & right.keys()
    left_rows = sum(left[k] for k in matched)
    right_rows = sum(right[k] for k in matched)
    joined = sum(left[k] * right[k] for k in matched)
    return {
        "matched_distinct_keys": len(matched),
        "left_unmatched_distinct_keys": len(left) - len(matched),
        "right_unmatched_distinct_keys": len(right) - len(matched),
        "left_matched_rows": left_rows, "right_matched_rows": right_rows,
        "left_unmatched_nonmissing_rows": sum(left.values()) - left_rows,
        "right_unmatched_nonmissing_rows": sum(right.values()) - right_rows,
        "inner_join_rows": joined,
        "extra_left_rows_from_right_fanout": joined - left_rows,
        "keys_many_to_many": sum(left[k] > 1 and right[k] > 1 for k in matched),
    }


def count_key(counter, value):
    if (v := nonblank(value)) is not None:
        counter[v] += 1


def geography(row, fields):
    # A postcode/municipality label is not an authoritative REFNIS code.
    return tuple(" ".join(row[k].casefold().split()) for k in fields)


def audit(paths):
    operator_pap, pap_id, operator_ids, organisation_ids, smiley_ids = (
        Counter() for _ in range(5))
    op_cbe, org_cbe, smiley_cbe = Counter(), Counter(), Counter()
    op_geo, smiley_geo = defaultdict(set), defaultdict(set)
    dates = {name: Counter() for name in SPECS}
    rows = Counter()
    metadata = {}
    pap_categories = {}
    category_counts = Counter()
    op_activity = set()
    op_enterprise = set()
    licence_presence = Counter()
    for name in ("pap", "operators", "smiley"):
        source, metadata[name] = open_table(paths[name], SPECS[name][1])
        for r in source:
            rows[name] += 1
            if name == "pap":
                key = r["PAP Id"]
                count_key(pap_id, key)
                category = r["Erkenning vorm"]
                pap_categories[key] = category
                category_counts[category] += 1
                dates[name][r["dat vandaag"]] += 1
            elif name == "operators":
                op, org, pap = r["OP Uniek Nr Id"], r["LNO Uniek Nr"], r["PAP Id"]
                count_key(operator_pap, pap)
                count_key(operator_ids, op)
                count_key(organisation_ids, org)
                if nonblank(op) and nonblank(pap):
                    op_activity.add((op, pap))
                if nonblank(op) and nonblank(org):
                    op_enterprise.add((op, org))
                if (key := cbe_candidate(op, "establishment")):
                    op_cbe[key] += 1
                    op_geo[key].add(geography(r, ("PC Postcode", "GEM Naam")))
                if (key := cbe_candidate(org, "enterprise")):
                    org_cbe[key] += 1
                dates[name][r["Datum vandaag"]] += 1
                licence_presence["present" if nonblank(r["TYP ERK Erkenning Vorm Code"]) else "blank"] += 1
            else:
                op = r["Vestiging Uniek nr."]
                count_key(smiley_ids, op)
                if (key := cbe_candidate(op, "establishment")):
                    smiley_cbe[key] += 1
                    smiley_geo[key].add(geography(r, ("Vestiging Postcode", "Vestiging Gemeente")))
                dates[name][r["Vandaag"]] += 1
    if not all(rows[name] for name in SPECS):
        raise ValueError("One or more publisher files contain no data rows")
    profiles = {name: {**metadata[name], "rows": rows[name], "extraction_date_evidence": dates_summary(dates[name])}
                for name in SPECS}
    date_evidence = [profiles[name]["extraction_date_evidence"] for name in SPECS]
    date_aligned = all(len(x["dates"]) == 1 and not x["unparsed_or_missing_rows"] for x in date_evidence) and len({next(iter(x["dates"])) for x in date_evidence}) == 1
    pap_join = join_summary(operator_pap, pap_id)
    pap_unique = len(pap_id) == rows["pap"]
    pap_complete = not pap_join["left_unmatched_nonmissing_rows"] and sum(operator_pap.values()) == rows["operators"]
    # Only use a unique dimension when producing classification totals. The
    # same establishment may appear in multiple activity categories.
    by_category = defaultdict(set)
    if pap_unique:
        for op, pap in op_activity:
            if pap in pap_categories:
                by_category[pap_categories[pap]].add(op)
    # A raw organisation ID is not yet a verified enterprise reference.
    organisations_per_op = Counter(op for op, org in op_enterprise)
    matched_geo = op_geo.keys() & smiley_geo.keys()
    geography_summary = Counter()
    for k in matched_geo:
        if len(op_geo[k]) != 1 or len(smiley_geo[k]) != 1:
            geography_summary["ambiguous"] += 1
        elif any(not v for v in next(iter(op_geo[k]))) or any(not v for v in next(iter(smiley_geo[k]))):
            geography_summary["missing"] += 1
        elif op_geo[k] == smiley_geo[k]:
            geography_summary["exact_normalized_postcode_and_label"] += 1
        else:
            geography_summary["different"] += 1
    return {
        "audit_version": 1, "source_terms": SOURCE,
        "scope": "Full Dutch editions only; current active records, no reconstructed history.",
        "files": profiles, "extraction_dates_aligned": date_aligned,
        "operator_activity": {
            "operator_field": key_summary(operator_ids, rows["operators"]),
            "organisation_field": key_summary(organisation_ids, rows["operators"]),
            "distinct_operator_activity_pairs": len(op_activity),
            "operators_with_multiple_organisation_values": sum(n > 1 for n in organisations_per_op.values()),
            "licence_form_presence": dict(licence_presence),
            "note": "Activity rows are not counts of unique establishments or enterprises. Blank licence fields are not automatically quality defects."},
        "pap_relationship": {
            "publisher_documented": True, "key": "PAP Id",
            "left": key_summary(operator_pap, rows["operators"]),
            "right": key_summary(pap_id, rows["pap"]),
            "observed": pap_join, "dimension_unique": pap_unique,
            "all_operator_rows_matched": pap_complete,
            "category_code_counts": dict(category_counts),
            "distinct_operator_values_by_category": {k: len(v) for k, v in sorted(by_category.items())},
            "note": "Category counts overlap. A unique dimension is needed to interpret an operator activity code; check extraction dates before treating the classification as contemporaneous."},
        "smiley_relationship": {
            "status": "candidate_key_overlap_not_confirmed_identity",
            "left": key_summary(operator_ids, rows["operators"]),
            "right": key_summary(smiley_ids, rows["smiley"]),
            "raw_key_overlap": join_summary(operator_ids, smiley_ids),
            "checksum_valid_establishment_candidate_overlap": join_summary(op_cbe, smiley_cbe),
            "geography_evidence": dict(geography_summary),
            "note": "Do not compute certification uptake until population eligibility and entity equivalence are independently established. Smiley certification is not inspection outcome."},
        "cbe_candidate_evidence": {
            "operator_checksum_valid_establishment_values": key_summary(op_cbe, rows["operators"]),
            "organisation_checksum_valid_enterprise_values": key_summary(org_cbe, rows["operators"]),
            "smiley_checksum_valid_establishment_values": key_summary(smiley_cbe, rows["smiley"]),
            "note": "Checksums and prefixes indicate candidate identifiers only. No CBE master-file match or municipality boundary join has been performed."},
    }


def self_test():
    assert dates_summary(Counter({"2026/12/07 04:14:17": 3, "2026/02/30 00:00:00": 1})) == {"dates": {"2026-12-07": 3}, "unparsed_or_missing_rows": 1}
    assert cbe_candidate("0123.456.749", "enterprise") == "0123456749"
    assert cbe_candidate("123456749", "enterprise") is None
    assert cbe_candidate("0123456748", "enterprise") is None
    assert join_summary(Counter({"a": 2, "b": 1}), Counter({"a": 3, "c": 1})) == {
        "matched_distinct_keys": 1, "left_unmatched_distinct_keys": 1, "right_unmatched_distinct_keys": 1,
        "left_matched_rows": 2, "right_matched_rows": 3, "left_unmatched_nonmissing_rows": 1,
        "right_unmatched_nonmissing_rows": 1, "inner_join_rows": 6,
        "extra_left_rows_from_right_fanout": 4, "keys_many_to_many": 1}
    with tempfile.TemporaryDirectory() as d:
        paths = {name: Path(d) / (name + ".csv") for name in SPECS}
        values = {
            "pap": [["1","Café","Registratie","07/12/2026"],["2","Restaurant","Toelating","07/12/2026"]],
            "operators": [["2000000045","0123456749","1","9000","Gent","Oost-Vlaanderen","07/12/2026",""],
                          ["2000000045","0123456749","2","9000","Gent","Oost-Vlaanderen","07/12/2026","2"],
                          ["2000000099","0123456749","3","9000","Gent","Oost-Vlaanderen","07/12/2026",""]],
            "smiley": [["2000000045","9000","Gent","Oost-Vlaanderen","06/12/2026","07/12/2027"]]}
        for name, path in paths.items():
            with path.open("w", encoding="cp1252", newline="") as f:
                writer = csv.writer(f, delimiter=";", quoting=csv.QUOTE_ALL)
                writer.writerow(SPECS[name][1])
                writer.writerows(values[name])
        a = audit(paths)
        assert a["files"]["pap"]["encoding"] == "cp1252"
        assert not a["extraction_dates_aligned"]
        assert a["pap_relationship"]["dimension_unique"]
        assert not a["pap_relationship"]["all_operator_rows_matched"]
        assert a["pap_relationship"]["observed"]["left_unmatched_nonmissing_rows"] == 1
        assert a["pap_relationship"]["distinct_operator_values_by_category"] == {"Registratie": 1, "Toelating": 1}
        assert a["operator_activity"]["operator_field"]["distinct_keys"] == 2
        assert a["smiley_relationship"]["raw_key_overlap"]["inner_join_rows"] == 2
        # A duplicate dimension key invalidates category aggregation.
        with paths["pap"].open("a", encoding="cp1252", newline="") as f:
            csv.writer(f, delimiter=";").writerow(["1","Duplicate","Erkenning","07/12/2026"])
        a = audit(paths)
        assert not a["pap_relationship"]["dimension_unique"]
        assert a["pap_relationship"]["distinct_operator_values_by_category"] == {}
        assert a["pap_relationship"]["observed"]["extra_left_rows_from_right_fanout"] == 1
        # Malformed rows fail closed instead of silently lowering join coverage.
        with paths["pap"].open("a", encoding="cp1252", newline="") as f:
            f.write("broken;row\n")
        try:
            audit(paths)
        except ValueError:
            pass
        else:
            raise AssertionError("Malformed CSV unexpectedly accepted")
    print("Relationship audit self-tests passed")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--self-test", action="store_true")
    parser.add_argument("--out", type=Path, default=Path(".cache/favv-audit/report.json"))
    args = parser.parse_args()
    if args.self_test:
        self_test()
        return
    with tempfile.TemporaryDirectory(prefix="favv-audit-") as directory:
        paths = {name: Path(directory) / (name + ".csv") for name in SPECS}
        provenance = {name: download(name, path) for name, path in paths.items()}
        result = audit(paths)
        for name, evidence in provenance.items():
            result["files"][name].update(evidence)
        result["audited_at"] = utcnow()
        args.out.parent.mkdir(parents=True, exist_ok=True)
        args.out.write_text(json.dumps(result, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
        # Only aggregate evidence is logged or retained.
        print("FAVV_RELATIONSHIP_EVIDENCE=" + json.dumps(result, ensure_ascii=False, separators=(",", ":")))


if __name__ == "__main__":
    main()
