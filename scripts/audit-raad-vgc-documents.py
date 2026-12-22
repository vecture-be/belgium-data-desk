"""Research-only validation of manually reviewed Raad VGC source observations.

No network, raw source storage, corpus extraction, title matching, or permission grants.
Only exact public locators and minimal identity/date facts are used.
"""
import json
import re
from collections import defaultdict
from datetime import date
from urllib.parse import urlsplit

ORIGIN = "https://www.raadvgc.be"
ARCHIVE = ORIGIN + "/documenten/resultaat/"
RECENT = ORIGIN + "/documenten/"
POLICY = ORIGIN + "/disclaimer/"
COMMITTEE = ORIGIN + "/parlementair-werk/commissie-voor-reglement/"
OBSERVED_ON = "2026-12-10"
MAX_DOCUMENTS = 100
MAX_ASSOCIATIONS = 200
PREFIX = "be:raad-vgc:document:"
REF = re.compile(r"(STUK ([1-9][0-9]{0,5}[A-Z]?)|IV|BVA) \(([0-9]{4})-([0-9]{4})\)\s*-?\s*NR\.\s*([1-9][0-9]{0,4})", re.ASCII | re.IGNORECASE)
LOCATOR = re.compile(r"https://www\.raadvgc\.be/documenten/document/\?documentid=([1-9][0-9]{0,9})", re.ASCII)
DOWNLOAD = re.compile(r"https://www\.raadvgc\.be/(?:docs/)?wp-content/uploads/[0-9]{4}/(?:0[1-9]|1[0-2])/[A-Za-z0-9_.-]+\.pdf", re.ASCII)

def require(condition, message):
    if not condition:
        raise ValueError(message)

def date_value(value):
    require(isinstance(value, str) and re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", value), "invalid observation date")
    return date.fromisoformat(value).isoformat()

def native_id(url):
    m = LOCATOR.fullmatch(url) if isinstance(url, str) else None
    require(m is not None, "invalid Raad VGC document locator")
    return m.group(1)

def parse_reference(raw):
    require(isinstance(raw, str) and len(raw) <= 100, "invalid reference")
    m = REF.fullmatch(raw.strip())
    require(m is not None, "unsupported reference shape")
    series, number, start, end, part = m.groups()
    series = "STUK" if number else series.upper()
    number = number.upper() if number else None
    return {"series": series, "number": number, "session": start + "-" + end,
            "part": part, "sessionState": "consecutive_years" if int(end) == int(start) + 1 else "nonconsecutive_years"}

def reference_key(ref):
    return (ref["series"], ref["number"] or "", ref["session"], ref["part"])

def download_locator(url):
    require(isinstance(url, str) and len(url) <= 500 and DOWNLOAD.fullmatch(url) is not None, "unsupported download locator")
    require(".." not in urlsplit(url).path, "invalid download locator")
    return url

def detail_url(identifier):
    return ORIGIN + "/documenten/document/?documentid=" + identifier

def reviewed_document(identifier, ref, observed_date, detail_date, kind, listing, own_download=None):
    """Minimal manually reviewed control; no original title or personal information."""
    return {"listUrl": listing, "listDocumentUrl": detail_url(identifier),
            "detailUrl": detail_url(identifier), "reference": ref, "listDate": observed_date,
            "detailDate": detail_date, "detailKind": kind, "downloadUrl": own_download,
            "observedOn": OBSERVED_ON}

def controls():
    # Facts manually checked in the official archive/list and detail pages on 10 Dec 2026.
    proposal = ORIGIN + "/docs/wp-content/uploads/2026/06/Stuk3A_nr1_2025_2026.pdf"
    amendment = ORIGIN + "/docs/wp-content/uploads/2026/07/Stuk3A_nr2_2025_2026.pdf"
    docs = [
        reviewed_document("5197", "Stuk 3A (2025-2026) - Nr. 1", "2026-06-04", "2026-06-04", "procedure_change_proposal", ARCHIVE, proposal),
        reviewed_document("5215", "Stuk 3A (2025-2026) Nr. 2", "2026-07-07", "2026-07-07", "amendment", ARCHIVE, amendment),
        reviewed_document("5216", "Stuk 3A (2025-2026) Nr. 3", "2026-07-07", "2026-07-07", "committee_report", ARCHIVE),
        reviewed_document("5082", "Stuk 861 (2025-2026) - Nr. 1", "2025-12-19", "2025-12-19", "resolution_proposal", ARCHIVE),
        reviewed_document("5024", "Stuk 9 (2025-2025) - Nr.1", "2025-12-16", "2025-12-16", "committee_report", ARCHIVE),
        reviewed_document("5330", "Stuk 5 (2026-2027) - Nr. 1", "2026-11-20", "2026-11-20", "ordinance_draft", RECENT),
        reviewed_document("5336", "Stuk 5 (2026-2027) - Nr. 2", "2026-12-01", "2026-12-01", "committee_report", RECENT),
        reviewed_document("5335", "Stuk 9A (2026-2027) - Nr. 1", "2026-12-01", "2026-12-01", "council_operating_budget", RECENT),
        reviewed_document("5334", "Stuk 9 (2026-2027) - Nr. 1", "2026-12-01", "2026-12-01", "council_operating_budget", RECENT),
        reviewed_document("5314", "IV (2026-2027)- Nr. 3", "2026-10-30", "2026-10-30", "verbatim_report", RECENT),
    ]
    subjects = [
        {"parentUrl": detail_url("5216"), "subjectDownloadUrl": proposal, "listUrl": ARCHIVE, "observedOn": OBSERVED_ON},
        {"parentUrl": detail_url("5216"), "subjectDownloadUrl": amendment, "listUrl": ARCHIVE, "observedOn": OBSERVED_ON},
        {"parentUrl": detail_url("5215"), "subjectDownloadUrl": proposal, "listUrl": ARCHIVE, "observedOn": OBSERVED_ON},
    ]
    return docs, subjects

KINDS = {"procedure_change_proposal", "amendment", "committee_report", "resolution_proposal",
         "ordinance_draft", "council_operating_budget", "verbatim_report", "bulletin"}
DOC_FIELDS = {"listUrl", "listDocumentUrl", "detailUrl", "reference", "listDate", "detailDate", "detailKind", "downloadUrl", "observedOn"}
SUBJECT_FIELDS = {"parentUrl", "subjectDownloadUrl", "listUrl", "observedOn"}

def reconcile(documents, subjects):
    require(isinstance(documents, list) and 0 < len(documents) <= MAX_DOCUMENTS, "document bound")
    require(isinstance(subjects, list) and len(subjects) <= MAX_ASSOCIATIONS, "association bound")
    by_id, by_ref, by_download = {}, defaultdict(list), defaultdict(list)
    for doc in documents:
        require(isinstance(doc, dict) and set(doc) == DOC_FIELDS, "invalid document observation")
        require(doc["listUrl"] in (ARCHIVE, RECENT), "unexpected listing scope")
        identifier = native_id(doc["listDocumentUrl"])
        require(identifier == native_id(doc["detailUrl"]), "listing/detail locator mismatch")
        require(identifier not in by_id, "duplicate native locator")
        ref = parse_reference(doc["reference"])
        observed = date_value(doc["observedOn"])
        list_date = date_value(doc["listDate"])
        detail_date = date_value(doc["detailDate"])
        require(doc["detailKind"] in KINDS, "unsupported reviewed kind")
        if doc["downloadUrl"] is not None:
            by_download[(doc["listUrl"], observed, download_locator(doc["downloadUrl"]))].append(identifier)
        states = []
        if list_date != detail_date:
            states.append("listing_detail_date_disagreement")
        if max(list_date, detail_date) > observed:
            states.append("future_source_date")
        if ref["sessionState"] != "consecutive_years":
            states.append("nonconsecutive_session_label")
        if states:
            state = "unresolved"
        else:
            state = "listing_locator_and_date_match"
        # Session/number/part belong to listing evidence, not independent detail proof.
        record = {"id": PREFIX + identifier, "nativeLocatorId": identifier, "detailUrl": doc["detailUrl"],
                  "listUrl": doc["listUrl"], "reference": ref, "literalReference": doc["reference"],
                  "listDate": list_date, "detailDate": detail_date, "detailKind": doc["detailKind"],
                  "observedOn": observed, "evidenceState": state, "issues": states,
                  "stableNativeIdentity": "not_established", "detailReferenceVerification": "not_established",
                  "legalForce": "not_established"}
        by_id[identifier] = record
        by_ref[reference_key(ref)].append(identifier)
    # A scoped reference collision is not a license to merge records or pick a winner.
    for identifiers in by_ref.values():
        if len(identifiers) > 1:
            for identifier in identifiers:
                by_id[identifier]["issues"].append("ambiguous_scoped_reference")
                by_id[identifier]["evidenceState"] = "unresolved"
    edges, seen = [], set()
    for subject in subjects:
        require(isinstance(subject, dict) and set(subject) == SUBJECT_FIELDS, "invalid subject observation")
        parent = native_id(subject["parentUrl"])
        require(parent in by_id, "unknown subject parent")
        observed = date_value(subject["observedOn"])
        require(subject["listUrl"] in (ARCHIVE, RECENT), "unexpected subject scope")
        locator = download_locator(subject["subjectDownloadUrl"])
        key = (parent, subject["listUrl"], observed, locator)
        require(key not in seen, "duplicate subject observation")
        seen.add(key)
        record = by_id[parent]
        candidates = sorted(by_download.get((subject["listUrl"], observed, locator), []))
        state = "unresolved"
        reason = "download_locator_not_observed"
        target = None
        if subject["listUrl"] != record["listUrl"] or observed != record["observedOn"]:
            reason = "parent_scope_or_observation_mismatch"
        elif record["evidenceState"] != "listing_locator_and_date_match":
            reason = "parent_identity_unresolved"
        elif len(candidates) > 1:
            reason = "ambiguous_download_locator"
        elif len(candidates) == 1:
            candidate = candidates[0]
            if candidate == parent:
                reason = "self_reference"
            elif by_id[candidate]["evidenceState"] != "listing_locator_and_date_match":
                reason = "target_identity_unresolved"
            else:
                state, reason, target = "observed", "same_exact_listing_download_locator", PREFIX + candidate
        edges.append({"from": PREFIX + parent, "to": target, "candidates": [PREFIX + x for x in candidates],
                      "relation": "publisher_lists_subject_download", "sourceUrl": subject["listUrl"],
                      "observedOn": observed, "state": state, "reason": reason,
                      "downloadLocator": locator, "legalEffect": "not_established"})
    records = sorted(by_id.values(), key=lambda r: r["nativeLocatorId"])
    edges.sort(key=lambda e: (e["from"], e["sourceUrl"], e["observedOn"], e["downloadLocator"]))
    return {"institution": "Raad van de Vlaamse Gemeenschapscommissie", "sourceLanguage": "nl",
            "documents": records, "subjectLinks": edges, "coverage": "bounded_reviewed_controls_only",
            "sourceRights": {"policyUrl": POLICY, "observedOn": OBSERVED_ON,
                             "reuse": "restricted_by_publisher_notice", "productionEligible": False,
                             "commercialRedistribution": "not_cleared", "automatedCapture": "blocked_pending_review"},
            "rawSourceRetained": False, "liveMachineReplay": "not_attempted_rights_gate"}

def main():
    report = reconcile(*controls())
    # Output minimal reviewed evidence diagnostics, not the documents or source text.
    print(json.dumps({"institution": report["institution"], "coverage": report["coverage"],
        "documentControls": len(report["documents"]),
        "locatorDateMatches": sum(x["evidenceState"] == "listing_locator_and_date_match" for x in report["documents"]),
        "unresolvedIds": [x["nativeLocatorId"] for x in report["documents"] if x["issues"]],
        "observedSubjectLinks": sum(x["state"] == "observed" for x in report["subjectLinks"]),
        "sourceRights": report["sourceRights"], "rawSourceRetained": False,
        "liveMachineReplay": report["liveMachineReplay"]}, sort_keys=True, indent=2))
    return 0

if __name__ == "__main__":
    raise SystemExit(main())
