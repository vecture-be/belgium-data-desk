"""Review-only COCOF metadata evidence. No network or raw-source retention."""
import argparse
import json
import re
from collections import Counter
from datetime import date
from urllib.parse import urlsplit

HOST = "www.parlementfrancophone.brussels"
SESSION = re.compile(r"(\d{4})\s*-\s*(\d{4})")
REFERENCE = re.compile(r"([1-9]\d*)\s*\((\d{4}\s*-\s*\d{4})\)(?:\s*-\s*N[°º]\s*([1-9]\d*))?")
MAX_ROWS = 100
MAX_LINKS = 100

def session(value):
    match = SESSION.fullmatch(value.strip()) if isinstance(value, str) else None
    if not match or int(match[2]) != int(match[1]) + 1:
        raise ValueError("invalid_session")
    return "-".join(match.groups())

def reference(value, expected_session):
    if value is None:
        return None
    match = REFERENCE.fullmatch(value.strip()) if isinstance(value, str) else None
    if not match or session(match[2]) != expected_session:
        raise ValueError("invalid_reference_or_session_mismatch")
    return (int(match[1]), int(match[3]) if match[3] else None)

def locator(value):
    if not isinstance(value, str) or len(value) > 1024:
        raise ValueError("invalid_locator")
    u = urlsplit(value)
    if (u.scheme != "https" or u.netloc != HOST or u.query or u.fragment
            or not re.fullmatch(r"/(?:documents|agenda/convocations)/[a-zA-Z0-9_-]+", u.path)):
        raise ValueError("invalid_locator")
    if u.path == "/documents/documents-parlementaires":
        raise ValueError("collection_not_document")
    return value

def type_label(value):
    if not isinstance(value, str) or not value.strip() or len(value) > 100:
        raise ValueError("invalid_type")
    return " ".join(value.split())

def review_date(value):
    if not isinstance(value, str) or not re.fullmatch(r"\d{4}-\d{2}-\d{2}", value):
        raise ValueError("invalid_review_date")
    return date.fromisoformat(value).isoformat()

def metadata(record):
    return {"session": record["session"], "type": record["type"],
            "reference": record["reference"], "reviewed_on": record["reviewed_on"]}

def normalize(row):
    """Identity is the official page locator, never the number alone."""
    url = locator(row["url"])
    observed_on = review_date(row["reviewed_on"])
    period = session(row["session"])
    kind = type_label(row["type"])
    ref = reference(row.get("number"), period)
    links = row.get("associated", [])
    if not isinstance(links, list) or len(links) > MAX_LINKS:
        raise ValueError("invalid_link_scope")
    occurrences = Counter()
    for link in links:
        target = locator(link["url"])
        if target == url:
            raise ValueError("self_association")
        target_session = session(link["session"])
        target_ref = reference(link.get("number"), target_session)
        occurrences[(target, target_session, type_label(link["type"]), target_ref)] += 1
    return {"source": "cocof", "url": url, "session": period, "type": kind,
            "reference": ref, "reviewed_on": observed_on, "claims": occurrences}

def reconcile(rows):
    """Emit bounded diagnostics, retaining conflicting and unresolved claims."""
    if not isinstance(rows, list) or len(rows) > MAX_ROWS:
        raise ValueError("invalid_review_scope")
    index = {}
    for raw in rows:
        record = normalize(raw)
        if record["url"] in index:
            raise ValueError("duplicate_source_observation")
        index[record["url"]] = record
    claims = []
    for source, record in sorted(index.items()):
        for (target, period, kind, ref), count in sorted(
                record["claims"].items(), key=lambda item: repr(item[0])):
            observed = index.get(target)
            status = "target_unreviewed"
            reciprocal = None
            if observed is not None:
                if (observed["session"], observed["type"], observed["reference"]) != (period, kind, ref):
                    status = "target_metadata_mismatch"
                else:
                    status = "target_metadata_matches"
                    reciprocal = (source, record["session"], record["type"], record["reference"]) in observed["claims"]
            claims.append({"source_url": source, "target_url": target,
                           "relation": "publisher_association", "status": status,
                           "reciprocal": reciprocal, "occurrences": count,
                           "source_observation": metadata(record),
                           "declared_target": {"session": period, "type": kind, "reference": ref},
                           "target_observation": metadata(observed) if observed is not None else None})
    return {"documents": len(index), "claims": claims, "coverage": "reviewed_subset",
            "legal_effect": "not_assessed", "activation": "blocked_pending_rights"}

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("reviewed_json", help="Local reviewer-supplied minimal metadata, not raw HTML")
    args = parser.parse_args()
    with open(args.reviewed_json, "rb") as stream:
        raw = stream.read(1024 * 1024 + 1)
    if len(raw) > 1024 * 1024:
        raise ValueError("review_too_large")
    result = reconcile(json.loads(raw))
    # No document rows or source text in logs.
    print(json.dumps({"documents": result["documents"],
                      "claim_statuses": dict(Counter(c["status"] for c in result["claims"])),
                      "reciprocal_claims": sum(c["reciprocal"] is True for c in result["claims"]),
                      "duplicate_occurrences": sum(c["occurrences"] - 1 for c in result["claims"]),
                      "coverage": result["coverage"], "activation": result["activation"]},
                     sort_keys=True))

if __name__ == "__main__":
    main()
