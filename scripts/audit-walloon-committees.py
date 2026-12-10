#!/usr/bin/env python3
"""Read-only, bounded Walloon committee evidence. No member data or legal status."""
import argparse
import collections
import csv
import hashlib
import io
import json
import re
import sys
import unicodedata
import urllib.request
from datetime import datetime, timezone

BASE = "https://www.odwb.be"
DATASET = BASE + "/api/explore/v2.1/catalog/datasets/pw_commissions"
RECORDS = DATASET + "/records?limit=1"
EXPORT = BASE + "/explore/dataset/pw_commissions/download/?format=csv"
PRIMARY = "https://www.parlement-wallonie.be/opendata/commissions_od.php?f=json"
FIELDS = ("com_id", "com_nom", "com_nom_leg", "com_type")
MAX_BYTES = 1024 * 1024
MAX_ROWS = 10000
API_PAGE_SIZE = 100
MAX_API_ROWS = 1000
SOURCE = "walloon-parliament:pw_commissions"

def digest(data):
    return hashlib.sha256(data).hexdigest()

def canonical(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True,
                      separators=(",", ":")).encode("utf-8")

def textkey(value):
    return " ".join(unicodedata.normalize("NFC", value).casefold().split())

class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        raise ValueError("unexpected redirect from fixed source")

def page_url(offset):
    if type(offset) is not int or offset < 0 or offset >= MAX_API_ROWS or offset % API_PAGE_SIZE:
        raise ValueError("unreviewed page offset")
    return DATASET + "/records?limit=100&order_by=com_id&offset=" + str(offset)

def fetch(url):
    if url not in (DATASET, RECORDS, EXPORT, PRIMARY) and url not in {
        page_url(offset) for offset in range(0, MAX_API_ROWS, API_PAGE_SIZE)
    }:
        raise ValueError("unreviewed source")
    request = urllib.request.Request(url, headers={
        "User-Agent": "BelgiumDataDesk/legislative-source-audit",
        "Accept-Encoding": "identity"})
    with urllib.request.build_opener(NoRedirect()).open(request, timeout=20) as res:
        if res.status != 200:
            raise ValueError("unexpected HTTP status")
        raw = res.read(MAX_BYTES + 1)
    if len(raw) > MAX_BYTES:
        raise ValueError("source byte limit exceeded")
    return raw

def source_count(raw):
    obj = json.loads(raw)
    count = obj.get("total_count")
    if type(count) is not int or not 0 <= count <= MAX_ROWS:
        raise ValueError("invalid publisher count")
    return count

def declarations(raw):
    obj = json.loads(raw)
    if obj.get("dataset_id") != "pw_commissions":
        raise ValueError("unexpected metadata identity")
    meta = obj.get("metas", {}).get("default", {})
    return {k: meta.get(k) for k in (
        "publisher", "license", "license_url", "attributions",
        "data_processed", "metadata_processed", "modified", "records_count")}

def normalize(raw):
    if len(raw) > MAX_BYTES:
        raise ValueError("source byte limit exceeded")
    reader = csv.reader(io.StringIO(raw.decode("utf-8-sig"), newline=""),
                        delimiter=";", strict=True)
    header = next(reader, None)
    if header is None or len(header) != len(FIELDS) or set(header) != set(FIELDS):
        raise ValueError("unreviewed committee CSV schema")
    groups = collections.defaultdict(list)
    rejected = 0
    count = 0
    for row in reader:
        count += 1
        if count > MAX_ROWS:
            raise ValueError("source row limit exceeded")
        if len(row) != len(header):
            rejected += 1
            continue
        data = dict(zip(header, row))
        ident = data["com_id"]
        # Keep identifiers as supplied, never coerce to a number or merge names.
        if not re.fullmatch(r"[0-9]{1,32}", ident) or not any(c != "0" for c in ident):
            rejected += 1
            continue
        groups[ident].append({
            "id": SOURCE + ":" + ident, "nativeId": ident,
            "name": data["com_nom"] if data["com_nom"].strip() else None,
            "legislatureLabel": data["com_nom_leg"] if data["com_nom_leg"].strip() else None,
            "sourceType": data["com_type"] if data["com_type"].strip() else None,
        })
    # Even identical duplicate rows invalidate observed unique grain.
    records = [items[0] for _, items in sorted(groups.items()) if len(items) == 1]
    duplicate_rows = sum(len(items) for items in groups.values() if len(items) > 1)
    conflicts = sum(len({canonical(r) for r in items}) > 1 for items in groups.values())
    return records, {"inputRows": count, "acceptedRows": len(records),
                     "rejectedRows": rejected, "quarantinedRows": duplicate_rows,
                     "conflictingIds": conflicts,
                     "duplicateIds": sum(len(items) > 1 for items in groups.values())}

def resolve(records, *, native_id=None, name=None, legislature=None, limit=20):
    if (native_id is None) == (name is None) or type(limit) is not int or not 1 <= limit <= 100:
        raise ValueError("supply exactly one selector and a bounded limit")
    if native_id is not None:
        if not isinstance(native_id, str) or not re.fullmatch(r"[0-9]{1,32}", native_id):
            raise ValueError("invalid native committee ID")
        candidates = [r for r in records if r["nativeId"] == native_id]
    else:
        if not isinstance(name, str) or not name.strip():
            raise ValueError("empty committee name")
        candidates = [r for r in records if r["name"] and textkey(r["name"]) == textkey(name)]
    before = len(candidates)
    if legislature is not None:
        candidates = [r for r in candidates if r["legislatureLabel"] == legislature]
    candidates.sort(key=lambda r: r["nativeId"])
    return {"matchesBeforeScope": before, "total": len(candidates),
            "ambiguous": len(candidates) > 1, "truncated": len(candidates) > limit,
            "records": candidates[:limit], "scope": "observed edition only"}

def api_rows(raw, expected_count, offset):
    obj = json.loads(raw)
    if type(obj.get("total_count")) is not int or obj["total_count"] != expected_count:
        raise ValueError("publisher API count drift")
    rows = obj.get("results")
    if not isinstance(rows, list) or len(rows) != min(API_PAGE_SIZE, expected_count - offset):
        raise ValueError("publisher API page length mismatch")
    return normalize_json_rows(rows)

def normalize_json_rows(rows):
    normalized = []
    for row in rows:
        if not isinstance(row, dict) or not set(FIELDS).issubset(row):
            raise ValueError("unreviewed committee API schema")
        ident = row["com_id"]
        if type(ident) is int:
            ident = str(ident)
        if not isinstance(ident, str) or not re.fullmatch(r"[0-9]{1,32}", ident) or not any(c != "0" for c in ident):
            raise ValueError("invalid API committee identity")
        values = []
        for field in FIELDS[1:]:
            value = row[field]
            if value is not None and not isinstance(value, str):
                raise ValueError("unreviewed API field type")
            values.append(value if value and value.strip() else None)
        normalized.append(dict(id=SOURCE + ":" + ident, nativeId=ident,
                               name=values[0], legislatureLabel=values[1], sourceType=values[2]))
    return normalized

def primary_rows(raw):
    obj = json.loads(raw)
    count = obj.get("commissions_infos", {}).get("nb_com")
    if not isinstance(count, str) or not re.fullmatch(r"[0-9]{1,6}", count):
        raise ValueError("unreviewed primary count schema")
    count = int(count)
    rows = obj.get("commissions")
    if not 0 < count <= MAX_API_ROWS or not isinstance(rows, list) or len(rows) != count:
        raise ValueError("primary count does not corroborate list")
    return normalize_json_rows(rows)

def compare_api(records, pages, *, allow_name_boundary_whitespace=False):
    csv_by_id = {r["nativeId"]: r for r in records}
    api_by_id = {}
    duplicates = set()
    for r in pages:
        ident = r["nativeId"]
        if ident in api_by_id:
            duplicates.add(ident)
        api_by_id[ident] = r
    shared = csv_by_id.keys() & api_by_id.keys()
    mismatches = sorted(k for k in shared if csv_by_id[k] != api_by_id[k])
    representation = []
    conflicts = []
    for k in mismatches:
        left, right = csv_by_id[k], api_by_id[k]
        changed = [field for field in left if left[field] != right[field]]
        if (allow_name_boundary_whitespace and changed == ["name"]
                and isinstance(left["name"], str) and isinstance(right["name"], str)
                and left["name"].strip(" \t\r\n") == right["name"].strip(" \t\r\n")):
            representation.append(k)
        else:
            conflicts.append({"nativeId": k, "fields": changed})
    only_csv = sorted(csv_by_id.keys() - api_by_id.keys())
    only_api = sorted(api_by_id.keys() - csv_by_id.keys())
    return {
        "apiRows": len(pages), "apiUniqueIds": len(api_by_id),
        "matchingIds": len(shared) - len(mismatches),
        "duplicateApiIds": len(duplicates), "onlyCsvIds": len(only_csv),
        "onlyApiIds": len(only_api), "mismatchedFieldsIds": len(mismatches),
        "nameBoundaryWhitespaceIds": len(representation),
        "sampleNameBoundaryWhitespaceIds": representation[:20],
        "conflictingFieldsIds": len(conflicts), "sampleConflictingFields": conflicts[:20],
        "sampleAffectedIds": sorted(set(only_csv + only_api + mismatches) | duplicates)[:20],
        "status": ("review_required" if duplicates or only_csv or only_api or conflicts
                   else "matched_with_name_boundary_whitespace" if representation else "matched"),
    }

def audit_api(expected_count):
    if not 0 < expected_count <= MAX_API_ROWS:
        raise ValueError("publisher API audit count outside bounded range")
    pages = []
    for offset in range(0, expected_count, API_PAGE_SIZE):
        pages.extend(api_rows(fetch(page_url(offset)), expected_count, offset))
    return pages

def report(raw, before, after, metadata_before, metadata_after, pages=None, primary=None):
    records, accounting = normalize(raw)
    names = collections.Counter(textkey(r["name"]) for r in records if r["name"])
    same_scope_names = collections.Counter((textkey(r["name"]), r["legislatureLabel"])
                                           for r in records if r["name"])
    matched = before == after == accounting["inputRows"]
    stable = metadata_before == metadata_after
    metadata_complete = all(
        type(meta.get("records_count")) is int and meta["records_count"] == accounting["inputRows"]
        and all(isinstance(meta.get(k), str) and meta[k].strip()
                for k in ("publisher", "license", "license_url", "data_processed"))
        for meta in (metadata_before, metadata_after)
    )
    api_evidence = compare_api(records, pages) if pages is not None else {"status": "not_checked"}
    primary_evidence = compare_api(records, primary, allow_name_boundary_whitespace=True) if primary is not None else {"status": "not_checked"}
    scope_groups = collections.defaultdict(list)
    for r in records:
        if r["name"]:
            scope_groups[(textkey(r["name"]), r["legislatureLabel"])].append(r)
    ambiguity_examples = [
        {"name": items[0]["name"], "legislatureLabel": items[0]["legislatureLabel"],
         "nativeIds": [r["nativeId"] for r in items[:20]],
         "sourceTypes": sorted({r["sourceType"] or "(missing)" for r in items}),
         "candidateCount": len(items)}
        for items in scope_groups.values() if len(items) > 1
    ][:10]
    clean = accounting["inputRows"] > 0 and accounting["rejectedRows"] == accounting["quarantinedRows"] == 0
    failed_ids = sum(resolve(records, native_id=r["nativeId"])["records"] != [r] for r in records)
    return {
        "source": EXPORT, "observedAt": datetime.now(timezone.utc).isoformat(),
        "rawSha256": digest(raw), "normalizedSha256": digest(canonical(records)),
        "bytes": len(raw), **accounting, "countBefore": before, "countAfter": after,
        "countMatches": matched, "metadataDeclarationsMatch": stable,
        "metadataDeclarationsComplete": metadata_complete, "apiEvidence": api_evidence,
        "primaryEvidence": {"source": PRIMARY, **primary_evidence},
        "declarationsBefore": metadata_before, "declarationsAfter": metadata_after,
        "missingName": sum(r["name"] is None for r in records),
        "missingLegislature": sum(r["legislatureLabel"] is None for r in records),
        "missingType": sum(r["sourceType"] is None for r in records),
        "sourceTypeCounts": dict(collections.Counter(r["sourceType"] or "(missing)" for r in records)),
        "legislatureLabelCounts": dict(collections.Counter(r["legislatureLabel"] or "(missing)" for r in records)),
        "ambiguousNameGroups": sum(n > 1 for n in names.values()),
        "ambiguousNameWithinScopeGroups": sum(n > 1 for n in same_scope_names.values()),
        "sameScopeAmbiguityExamples": ambiguity_examples,
        "nativeIdReplayFailures": failed_ids,
        "integrity": "count_corroborated" if clean and matched and stable and metadata_complete and not failed_ids and api_evidence["status"] in ("matched", "not_checked") and primary_evidence["status"] in ("matched", "matched_with_name_boundary_whitespace", "not_checked") else "review_required",
        "historicalCompleteness": "unverified", "activeMembership": "not established",
        "reuseClearance": "not established", "automaticPromotion": False,
    }

def self_test():
    # Three actual unclipped rows observed via live production preview 2026-12-10.
    raw = ("com_id;com_nom;com_nom_leg;com_type\n"
           "2;Colloque;;Colloque\n"
           "71;Commission des poursuites;2009-2014;Commission\n"
           "81;Commission du Règlement et de Comptabilité;1980-1981;Commission\n").encode()
    records, counts = normalize(raw)
    assert counts["acceptedRows"] == 3 and records[0]["legislatureLabel"] is None
    assert resolve(records, native_id="71")["records"][0]["name"] == "Commission des poursuites"
    # Synthetic historical homonyms and a same-scope ambiguity.
    extra = b"91;Commission des poursuites;2024-2029;Commission\n92;Commission des poursuites;2024-2029;Commission\n"
    variants, _ = normalize(raw + extra)
    assert resolve(variants, name="COMMISSION DES POURSUITES", legislature="2024-2029", limit=1)["total"] == 2
    assert resolve(variants, name="Commission des poursuites", legislature="1980-1981")["matchesBeforeScope"] == 3
    assert resolve(variants, native_id="071")["total"] == 0
    bad, counts = normalize(raw + b"71;Different;2009-2014;Commission\n0;Bad;;Commission\n")
    assert len(bad) == 2 and counts["quarantinedRows"] == 2 and counts["rejectedRows"] == 1 and counts["conflictingIds"] == 1
    meta = {"records_count": 3, "publisher": "synthetic", "license": "A", "license_url": "https://example.org", "data_processed": "synthetic"}
    assert report(raw, 3, 3, meta, meta)["integrity"] == "count_corroborated"
    assert report(raw, 3, 4, meta, meta)["integrity"] == "review_required"
    assert report(raw, 3, 3, meta, dict(meta, license="B"))["integrity"] == "review_required"
    assert report(raw, 3, 3, {}, {})["integrity"] == "review_required"
    api = api_rows(canonical({"total_count": 3, "results": [
        {"com_id": 2, "com_nom": "Colloque", "com_nom_leg": None, "com_type": "Colloque"},
        {"com_id": "71", "com_nom": "Commission des poursuites", "com_nom_leg": "2009-2014", "com_type": "Commission"},
        {"com_id": 81, "com_nom": "Commission du Règlement et de Comptabilité", "com_nom_leg": "1980-1981", "com_type": "Commission"},
    ]}), 3, 0)
    assert report(raw, 3, 3, meta, meta, api)["apiEvidence"]["status"] == "matched"
    primary = primary_rows(canonical({"commissions_infos": {"nb_com": "1"}, "commissions": [
        {"com_id":"2","com_nom":"Colloque","com_nom_leg":None,"com_type":"Colloque"}
    ]}))
    assert compare_api([records[0]], primary)["status"] == "matched"
    assert report(raw, 3, 3, meta, meta, api, primary)["integrity"] == "review_required"
    whitespace = [dict(api[0], name="Colloque\r"), *api[1:]]
    strict = compare_api(records, whitespace)
    assert strict["status"] == "review_required"
    relaxed = compare_api(records, whitespace, allow_name_boundary_whitespace=True)
    assert relaxed["status"] == "matched_with_name_boundary_whitespace"
    assert relaxed["matchingIds"] == 2 and relaxed["mismatchedFieldsIds"] == 1
    assert relaxed["sampleNameBoundaryWhitespaceIds"] == ["2"] and relaxed["conflictingFieldsIds"] == 0
    assert report(raw, 3, 3, meta, meta, api, whitespace)["integrity"] == "count_corroborated"
    for altered in (dict(api[0], name="Col loque"), dict(api[0], name="colloque"),
                    dict(api[0], name="Colloque ", sourceType="Commission"),
                    dict(api[0], legislatureLabel="2024-2029")):
        result = compare_api(records, [altered, *api[1:]], allow_name_boundary_whitespace=True)
        assert result["status"] == "review_required" and result["conflictingFieldsIds"] == 1
    try:
        primary_rows(canonical({"commissions_infos":{"nb_com":"2"},"commissions":[]}))
    except ValueError:
        pass
    else:
        raise AssertionError("incorrect primary count accepted")
    assert report(raw, 3, 3, meta, meta, api[:-1] + [api[0]])["integrity"] == "review_required"
    assert compare_api(records, api[:-1] + [dict(api[-1], name="different")])["mismatchedFieldsIds"] == 1
    try:
        api_rows(canonical({"total_count": 4, "results": []}), 3, 0)
    except ValueError:
        pass
    else:
        raise AssertionError("count drift accepted")
    reordered = raw.splitlines(keepends=True)
    assert report(raw, 3, 3, {}, {})["normalizedSha256"] == report(reordered[0]+b"".join(reversed(reordered[1:])), 3, 3, {}, {})["normalizedSha256"]
    for invalid in (b"com_id;com_id;com_nom_leg;com_type\n", b"\xff", b'com_id;com_nom;com_nom_leg;com_type\n1;"unclosed'):
        try:
            normalize(invalid)
        except (ValueError, UnicodeError, csv.Error):
            pass
        else:
            raise AssertionError("invalid source accepted")
    print("Walloon committee offline regressions passed")

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--self-test", action="store_true")
    args = parser.parse_args()
    if args.self_test:
        self_test()
        return 0
    mb = declarations(fetch(DATASET))
    before = source_count(fetch(RECORDS))
    raw = fetch(EXPORT)
    pages = audit_api(before)
    primary = primary_rows(fetch(PRIMARY))
    after = source_count(fetch(RECORDS))
    ma = declarations(fetch(DATASET))
    result = report(raw, before, after, mb, ma, pages, primary)
    print(json.dumps(result, ensure_ascii=False, indent=2, sort_keys=True))
    return 0 if result["integrity"] == "count_corroborated" else 1

if __name__ == "__main__":
    try:
        sys.exit(main())
    except (ValueError, OSError, csv.Error) as exc:
        print("Committee audit failed: " + type(exc).__name__, file=sys.stderr)
        sys.exit(1)
