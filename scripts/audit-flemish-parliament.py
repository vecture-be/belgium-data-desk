"""Bounded publisher audit; no deployment, raw payload logging or inferred legal status."""
import argparse
import hashlib
import json
from datetime import datetime, timezone
from urllib.request import Request, build_opener, HTTPRedirectHandler

ORIGIN = "https://ws.vlpar.be"
LICENSE = "https://www.vlaamsparlement.be/nl/parlementair-werk/dossiers/dossiers/open-data"
SAMPLES = (
    ("pi", 1907056),  # budget explanation with linked initiatives
    ("pi", 558769),   # historical adopted text
    ("pi", 1806761),  # amendment
    ("pi", 1038513),  # proposal
    ("schv", 2064688), # written question
)
MAX_BYTES = 4 * 1024 * 1024

class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None

def load(kind, native_id):
    if kind not in ("pi", "schv") or type(native_id) is not int or native_id <= 0:
        raise ValueError("Invalid source identity")
    url = f"{ORIGIN}/e/opendata/{kind}/{native_id}"
    with build_opener(NoRedirect()).open(Request(url, headers={
        "Accept": "application/json", "User-Agent": "BelgiumDataDesk-source-audit/1.0"
    }), timeout=20) as response:
        if response.headers.get_content_type() not in ("application/json", "application/hal+json"):
            raise ValueError("Unexpected content type")
        raw = response.read(MAX_BYTES + 1)
    if len(raw) > MAX_BYTES:
        raise ValueError("Source response exceeds bound")
    return decode(raw), {"url": url, "bytes": len(raw), "sha256": hashlib.sha256(raw).hexdigest(),
                         "observed_at": datetime.now(timezone.utc).isoformat()}

def unique_object(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError("Duplicate JSON key")
        result[key] = value
    return result

def decode(raw):
    def invalid_constant(_):
        raise ValueError("Invalid JSON constant")
    obj = json.loads(raw.decode("utf-8", errors="strict"), object_pairs_hook=unique_object,
                     parse_constant=invalid_constant)
    if not isinstance(obj, dict) or not obj:
        raise ValueError("Expected nonempty publisher object")
    return obj

def shape(value, depth=0):
    """Report field names and types, not personal data or document bodies."""
    if depth >= 3:
        return type(value).__name__
    if isinstance(value, dict):
        return {key: shape(val, depth + 1) for key, val in sorted(value.items())[:80]}
    if isinstance(value, list):
        return {"count": len(value), "first": shape(value[0], depth+1) if value else None}
    return type(value).__name__

def positive_id(value):
    if type(value) is not int or value <= 0:
        raise ValueError("Invalid publisher ID")
    return value

def string_field(obj, key):
    value = obj.get(key)
    if value is not None and not isinstance(value, str):
        raise ValueError("Unexpected string field")
    return value

def rows(obj, key):
    value = obj[key]
    if not isinstance(value, list) or not all(isinstance(row, dict) for row in value):
        raise ValueError("Unexpected source list")
    return value

def reference(obj, kind):
    result = {"session": string_field(obj, "zittingsjaar")}
    if kind == "pi":
        result.update(number=string_field(obj, "nummer"), sequence=string_field(obj, "volgnr"))
    else:
        result["number"] = positive_id(obj["vraagnummer"])
    return result

def normalize(obj, kind, requested_id, evidence):
    """Normalize observed source fields, without assuming dossier or legal-act identity."""
    if kind not in ("pi", "schv") or positive_id(obj.get("id")) != positive_id(requested_id):
        raise ValueError("Returned identity differs from requested identity")
    record = {
        "id": f"vlaams-parlement:{kind}:{requested_id}",
        "source_native_id": requested_id, "source_kind": kind,
        "jurisdiction": "BE-VLG", "publisher": "Vlaams Parlement", "language": "nl",
        "source": evidence, "reuse_terms": LICENSE,
        "reference": reference(obj, kind), "title": string_field(obj, "titel"),
        "subject": string_field(obj, "onderwerp"),
        "legal_force": "not_established", "coverage": "single_source_record",
    }
    # Keep source dates/statuses as observations, not harmonized lifecycle conclusions.
    if "procedureverloop" in obj:
        record["procedure"] = [
            {"source_date": string_field(row, "datum"),
             "source_status": string_field(row, "status"),
             "source_document_type": string_field(row, "documentType")}
            for row in rows(obj, "procedureverloop")]
    if kind == "pi":
        if not isinstance(obj.get("objecttype"), dict):
            raise ValueError("Missing initiative type")
        record["source_type"] = string_field(obj["objecttype"], "naam")
        if "status" in obj:
            record["source_statuses"] = [string_field(row, "status") for row in rows(obj, "status")]
        if "document" in obj:
            doc = obj["document"]
            if not isinstance(doc, dict):
                raise ValueError("Unexpected source document")
            record["document"] = {
                "source_url": string_field(doc, "url"),
                "source_role": string_field(doc, "doel"),
                "source_title": string_field(doc, "titel"),
                "provisional": doc.get("isvoorlopigeversie"),
            }
            if record["document"]["provisional"] is not None and type(record["document"]["provisional"]) is not bool:
                raise ValueError("Unexpected provisional flag")
        relations = []
        def add(row, path, source_role=None):
            target = positive_id(row.get("id"))
            relations.append({"target_id": f"vlaams-parlement:pi:{target}",
                              "target_native_id": target, "source_path": path,
                              "source_role": source_role,
                              "self_reference": target == requested_id,
                              "reference": reference(row, "pi")})
        if "basis-initiatief" in obj:
            if not isinstance(obj["basis-initiatief"], dict):
                raise ValueError("Unexpected basis initiative")
            add(obj["basis-initiatief"], "basis-initiatief")
        if "parlementair-initiatief" in obj:
            for row in rows(obj, "parlementair-initiatief"):
                add(row, "parlementair-initiatief")
        for field in ("is-basis-van", "is-verslag-van"):
            if field in obj:
                if not isinstance(obj[field], dict):
                    raise ValueError("Unexpected relation container")
                if "parlementair-initiatief" in obj[field]:
                    for row in rows(obj[field], "parlementair-initiatief"):
                        add(row, field + "/parlementair-initiatief")
        if "samenhang" in obj:
            for group in rows(obj, "samenhang"):
                if "parlementair-initiatief" in group:
                    for row in rows(group, "parlementair-initiatief"):
                        add(row, "samenhang/parlementair-initiatief", string_field(group, "samenhangtype"))
        record["relations"] = relations
        # No relationship is inferred from shared reference/title or repeated IDs.
        # Source list membership is not necessarily a dossier or procedural outcome.
        record["observed_relation_fields"] = [
            key for key in ("basis-initiatief", "parlementair-initiatief", "is-basis-van",
                            "is-verslag-van", "samenhang") if key in obj]
        for field in ("stemming", "staatsblad"):
            if field in obj:
                record[field + "_entry_count"] = len(rows(obj, field))
    else:
        record["source_type"] = "schriftelijke vraag"
        record["source_answer_type"] = string_field(obj, "soort-antwoord")
        if "bestand-ordered" in obj:
            record["attachments"] = [
                {"source_url": string_field(row, "URL"),
                 "source_role": string_field(row, "doel"),
                 "source_publication_date": string_field(row, "publicatiedatum")}
                for row in rows(obj, "bestand-ordered")]
        # Empty structured answer list is not proof of no answer or no attachment.
        if "antwoord-minister" in obj:
            record["structured_answer_entry_count"] = len(rows(obj, "antwoord-minister"))
    return record

# Independent controls read from the publisher's document pages, not JSON.
CONTROLS = {
    ("pi", 1907056): ("23-AC", "1", "2024-2025"),
    ("pi", 558769): ("592", "3", "1993-1994"),
    ("pi", 1806761): ("1986", "2", "2023-2024"),
    ("pi", 1038513): ("666", "1", "2015-2016"),
    ("schv", 2064688): (1238, None, "2025-2026"),
}

def summary(record):
    ref = record["reference"]
    observed = (ref["number"], ref.get("sequence"), ref["session"])
    expected = CONTROLS[(record["source_kind"], record["source_native_id"])]
    return {"id": record["id"], "reference": ref, "reference_matches_page": observed == expected,
            "source_type": record["source_type"], "source_statuses": record.get("source_statuses"),
            "procedure": record.get("procedure"),
            "relations": [{k: v for k, v in rel.items() if k != "reference"}
                          for rel in record.get("relations", [])],
            "attachment_count": len(record["attachments"]) if "attachments" in record else None,
            "structured_answer_entry_count": record.get("structured_answer_entry_count"),
            "source_answer_type": record.get("source_answer_type"),
            "gazette_entry_count": record.get("staatsblad_entry_count"),
            "vote_entry_count": record.get("stemming_entry_count"),
            "document_present": "document" in record, "legal_force": record["legal_force"]}

MAX_LINKED_TARGETS = 12

def reconcile_relations(records, fetch_target, limit=MAX_LINKED_TARGETS):
    """One-hop check of native identity and supplied reference fields; never recurse."""
    if type(limit) is not int or not 0 <= limit <= MAX_LINKED_TARGETS:
        raise ValueError("Invalid relation audit limit")
    targets = {record["source_native_id"]: record for record in records
               if record["source_kind"] == "pi"}
    linked = sorted({rel["target_native_id"] for record in records
                     for rel in record.get("relations", [])
                     if not rel["self_reference"] and rel["target_native_id"] not in targets})
    failures = {}
    fetched = []
    for target in linked[:limit]:
        try:
            obj, evidence = fetch_target("pi", target)
            targets[target] = normalize(obj, "pi", target, evidence)
            fetched.append({"target_native_id": target, "source": evidence,
                            "reference": targets[target]["reference"],
                            "source_type": targets[target]["source_type"]})
        except (OSError, ValueError, KeyError, RecursionError) as err:
            failures[target] = type(err).__name__
    checks = []
    for record in records:
        for rel in record.get("relations", []):
            target = rel["target_native_id"]
            check = {"source_id": record["id"], "target_id": rel["target_id"],
                     "source_path": rel["source_path"], "source_role": rel["source_role"]}
            if rel["self_reference"]:
                check["state"] = "self_membership_not_edge"
            elif target in failures:
                check.update(state="target_unverified", error_type=failures[target])
            elif target not in targets:
                check["state"] = "not_checked_budget"
            else:
                observed = targets[target]["reference"]
                supplied = rel["reference"]
                compared = [k for k, v in supplied.items()
                            if v not in (None, "") and observed.get(k) not in (None, "")]
                disagreements = [k for k in compared if supplied[k] != observed[k]]
                check.update(state=("reference_conflict" if disagreements else
                                    "reference_confirmed" if len(compared) == 3 else
                                    "identity_confirmed_partial_reference"),
                             compared_fields=compared, disagreements=disagreements)
                if disagreements:
                    check.update(embedded_reference=supplied, target_reference=observed)
            checks.append(check)
    return {"distinct_external_targets": len(linked), "target_fetches": len(linked[:limit]),
            "target_failures": len(failures), "unfetched_budget": max(0, len(linked)-limit),
            "fetched_targets": fetched, "checks": checks,
            "coverage": "one_hop_sample_only", "legal_force": "not_established"}

def audit():
    failed = 0
    records = []
    for kind, native_id in SAMPLES:
        try:
            obj, evidence = load(kind, native_id)
            record = normalize(obj, kind, native_id, evidence)
            records.append(record)
            report = summary(record)
            if not report["reference_matches_page"]:
                failed += 1
            print(json.dumps({"evidence": evidence, "normalized": report},
                             ensure_ascii=False, sort_keys=True))
        except (OSError, ValueError, KeyError, RecursionError) as err:
            failed += 1
            print(json.dumps({"requested_kind": kind, "requested_id": native_id,
                              "error_type": type(err).__name__}))
    relation_report = reconcile_relations(records, load)
    failed += relation_report["target_failures"]
    print(json.dumps({"relation_audit": relation_report}, ensure_ascii=False, sort_keys=True))
    print(json.dumps({"sample_count": len(SAMPLES), "failures": failed,
                      "coverage": "purposeful_sample_only", "publisher": "Vlaams Parlement",
                      "declared_reuse_terms": LICENSE}))
    return bool(failed)

def self_test():
    assert decode(b'{"id":123,"documenten":[]}') == {"id":123,"documenten":[]}
    assert shape({"id":123,"body":"do not emit","items":[{"x":1}]}) == {
        "body":"str","id":"int","items":{"count":1,"first":{"x":"int"}}}
    for raw in (b'{"id":1,"id":2}', b'{"a":NaN}', b'[]', b'{}', b'{"x":"\xff"}'):
        try:
            decode(raw)
        except (ValueError, UnicodeError):
            pass
        else:
            raise AssertionError("Invalid source accepted")
    pi = {"id": 123, "nummer": "592", "volgnr": "3", "zittingsjaar": "1993-1994",
          "objecttype": {"naam": "Tekst aangenomen"}, "titel": "Title",
          "procedureverloop": [{"datum": "1995-04-05", "status": "Aangenomen"}],
          "parlementair-initiatief": [{"id": 123}, {"id": 122}],
          "basis-initiatief": {"id": 122}, "stemming": [], "staatsblad": []}
    normalized = normalize(pi, "pi", 123, {})
    assert normalized["legal_force"] == "not_established"
    assert normalized["relations"][0]["source_path"] == "basis-initiatief"
    assert normalized["relations"][1]["self_reference"]
    assert normalized["relations"][2]["target_native_id"] == 122
    assert normalized["staatsblad_entry_count"] == 0
    assert normalized["procedure"][0]["source_date"] == "1995-04-05"
    question = {"id": 123, "vraagnummer": 1238, "zittingsjaar": "2025-2026",
                "bestand-ordered": [{"URL": "https://example.invalid/q", "doel": "answer"}],
                "antwoord-minister": []}
    q = normalize(question, "schv", 123, {})
    assert q["id"] != normalized["id"]
    assert q["structured_answer_entry_count"] == 0 and len(q["attachments"]) == 1
    assert "procedure" not in q and "relations" not in q
    for bad in ({**pi, "id": True}, {**pi, "id": 999},
                {**pi, "parlementair-initiatief": [{"id": 0}]},
                {**pi, "procedureverloop": "invalid"}):
        try:
            normalize(bad, "pi", 123, {})
        except ValueError:
            pass
        else:
            raise AssertionError("Invalid publisher record accepted")
    # Repeated target evidence must not create repeated upstream requests.
    pi["basis-initiatief"].update(nummer="592", volgnr="1", zittingsjaar="1993-1994")
    calls = []
    def fetch(kind, target):
        calls.append((kind, target))
        return {"id": target, "nummer": "592", "volgnr": "2",
                "zittingsjaar": "1993-1994", "objecttype": {"naam": "Ontwerp"}}, {}
    result = reconcile_relations([normalize(pi, "pi", 123, {})], fetch)
    assert calls == [("pi", 122)]
    assert [c["state"] for c in result["checks"]] == [
        "reference_conflict", "self_membership_not_edge", "identity_confirmed_partial_reference"]
    assert result["checks"][0]["disagreements"] == ["sequence"]
    limited = reconcile_relations([normalize(pi, "pi", 123, {})], fetch, 0)
    assert limited["unfetched_budget"] == 1 and len(calls) == 1
    assert limited["checks"][0]["state"] == "not_checked_budget"
    print("Flemish source audit offline checks passed")

if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--self-test", action="store_true")
    args = parser.parse_args()
    self_test()
    if not args.self_test:
        raise SystemExit(audit())
