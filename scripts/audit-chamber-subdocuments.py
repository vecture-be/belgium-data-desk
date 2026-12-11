"""Research-only Chamber subdocument reconstruction using the existing XML adapter.

A record is an observed document within a dossier, not an inferred amendment
target, enacted law or complete history. No raw XML or author data is emitted.
"""
import hashlib
import json
import re
import runpy
import sys
import time
from collections import Counter, defaultdict
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlsplit

SOURCE = runpy.run_path(str(Path(__file__).with_name("audit-legislative-sources.py")))
MAX_ROWS = 500
SUB_PATH = "BICAM/MAINDOC/SUBDOCS"
ROW_PATH = "/DOSSIER/" + SUB_PATH + "/SUBDOC"
REF = re.compile(r"[0-9]{2}K[0-9]{4}")
DOC = re.compile(r"[0-9]{2}K[0-9]{7}")

# Reviewed official Dutch dossier display, 2026-12-11. These are selected
# controls, not a declaration of full coverage or a reusable content corpus.
CONTROLS = {
    # Historical bicameral fiches: these are specifically the Chamber rows,
    # not the identically numbered Senate subdocuments.
    "55K2376": {
        "002": ("2021-12-13", "2021-12-14", "AMENDEMENT"),
        "005": ("2021-12-15", "2021-12-16", "VERSLAG"),
        "009": ("2022-01-14", "2022-01-17", "GEWIJZIGD ONTWERP"),
        "012": ("2022-02-07", "2022-02-07", "AANGENOMEN TEKST"),
    },
    "55K3025": {
        "002": ("2022-11-25", "2022-11-28", "AMENDEMENT"),
        "005": ("2022-12-06", "2022-12-06", "VERSLAG"),
        "008": ("2022-12-08", "2022-12-09", "AANGENOMEN TEKST"),
    },
    "56K1243": {
        "002": ("2026-05-20", "2026-05-21", "AMENDEMENT"),
        "005": ("2026-06-16", "2026-06-16", "ARTIKELEN BIJ 1E STEMMING AANGENOMEN"),
        "008": ("2026-07-02", "2026-07-02", "VERSLAG"),
        "011": ("2026-07-09", "2026-07-10", "AANGENOMEN TEKST"),
    },
    "56K1197": {
        "002": ("2025-12-08", "2025-12-08", "VERSLAG"),
        "003": ("2025-12-04", "2025-12-04", "AANGENOMEN TEKST"),
        "004": ("2025-12-04", "2025-12-05", "AMENDEMENT"),
        "005": ("2025-12-10", "2025-12-10", "AANVULLEND VERSLAG"),
        "006": ("2025-12-10", "2025-12-10", "AANGENOMEN TEKST"),
        "007": ("2025-12-11", "2025-12-12", "AANGENOMEN TEKST"),
    },
    "56K1378": {
        "002": ("2026-02-25", "2026-03-02", "AMENDEMENT"),
        "005": ("2026-03-02", "2026-03-02", "BIJLAGE"),
        "009": ("2026-03-10", "2026-03-10", "VERSLAG"),
        "010": ("2026-03-10", "2026-03-10", "ARTIKELEN BIJ 1E STEMMING AANGENOMEN"),
        "028": ("2026-03-24", "2026-03-24", "AANGENOMEN TEKST"),
    },
    "56K1580": {},  # empty control set: inspect observed presence, not assert absence
}


def field(node, path, max_chars=120):
    nodes = node.findall(path)
    if not nodes:
        return {"state": "absent"}
    if len(nodes) != 1:
        return {"state": "multiple", "count": len(nodes)}
    if len(nodes[0]):
        return {"state": "unexpected_structure"}
    value = (nodes[0].text or "").strip()
    if not value:
        return {"state": "blank"}
    if len(value) > max_chars:
        return {"state": "oversized"}
    return {"state": "present", "raw": value}


def date_field(node, path):
    f = field(node, path)
    if f["state"] == "present":
        try:
            if not re.fullmatch(r"[0-9]{8}", f["raw"]):
                raise ValueError()
            f["date"] = datetime.strptime(f["raw"], "%Y%m%d").date().isoformat()
        except ValueError:
            f["state"] = "invalid_date"
            f.pop("raw", None)
    return f


def document_number(reference, value):
    """Only native full number or explicit scoped sequence; never guess a row."""
    if DOC.fullmatch(value):
        if not value.startswith(reference):
            return None
        number = value
    elif re.fullmatch(r"[0-9]{1,3}", value):
        number = reference + value.zfill(3)
    else:
        return None
    return number if number[-3:] != "000" else None


def pdf_identity(value):
    """Classify exact source-declared document IDs or known Chamber PDF locators."""
    if DOC.fullmatch(value):
        return value
    p = urlsplit(value)
    if (p.scheme or p.netloc) and (p.scheme != "https" or p.netloc.lower() != "www.dekamer.be"):
        return None
    if p.query or p.fragment:
        return None
    match = re.fullmatch(
        r"/?(?:doc/)?flwb/pdf/([0-9]{2})/([0-9]{4})/([0-9]{2}k[0-9]{7})\.pdf",
        p.path, re.I,
    )
    if not match:
        return None
    doc = match[3].upper()
    return doc if doc[:2] == match[1] and doc[3:7] == match[2] else None


def checked_source(body, reference, evidence):
    if not REF.fullmatch(reference) or len(body) > SOURCE["MAX_BYTES"] or not body:
        raise ValueError("invalid bounded dossier request")
    allowed = {
        SOURCE["CHAMBER"] + f"/flwb/xml/{reference[:2]}/{reference}.xml",
        SOURCE["CHAMBER"] + f"/doc/flwb/xml/{reference[:2]}/{reference}.xml",
    }
    digest = hashlib.sha256(body).hexdigest()
    # A local archive member is NOT a successful live dossier URL. Bind the
    # member, archive digest and observation method without inventing access.
    archive = evidence.get("observationMethod") == "caller_supplied_archive_capture"
    if archive:
        member = evidence.get("archiveMember")
        member_path = member[2:] if isinstance(member, str) and member.startswith("./") else member
        source_valid = (
            reference[:2] in {"50", "51", "52", "53", "54", "55"}
            and evidence.get("url") == SOURCE["CHAMBER"] + f"/FLWB/xml/FLWB_{reference[:2]}_xml.tgz"
            and isinstance(member_path, str)
            and re.fullmatch(r"(?:[A-Za-z0-9_-]+/){0,4}" + reference + r"\.xml", member_path)
            and isinstance(evidence.get("archiveSha256"), str)
            and re.fullmatch(r"[a-f0-9]{64}", evidence["archiveSha256"])
            and isinstance(evidence.get("reviewReference"), str)
            and re.fullmatch(r"[A-Za-z0-9_.:/#-]{1,160}", evidence["reviewReference"])
        )
    else:
        source_valid = evidence.get("url") in allowed and not any(
            key in evidence for key in ("archiveMember", "archiveSha256", "reviewReference", "observationMethod"))
    if (not source_valid or evidence.get("sha256") != digest
            or evidence.get("bytes") != len(body) or not evidence.get("observedAt")):
        raise ValueError("source evidence does not bind dossier bytes")
    try:
        timestamp = datetime.fromisoformat(evidence["observedAt"])
        if timestamp.utcoffset() is None:
            raise ValueError()
    except (TypeError, ValueError):
        raise ValueError("invalid source observation time") from None
    keys = ("url", "sha256", "bytes", "observedAt")
    if archive:
        keys += ("archiveMember", "archiveSha256", "reviewReference", "observationMethod")
    return {key: evidence[key] for key in keys}


def reconstruct(body, reference, evidence):
    source = checked_source(body, reference, evidence)
    dossier = SOURCE["normalize_chamber"](body, reference, source)
    main_number = dossier["mainDocument"]["number"]
    main_evidence = dossier["fieldEvidence"]["mainDocumentNumber"]
    if (not isinstance(main_number, str) or not DOC.fullmatch(main_number)
            or not main_number.startswith(reference) or main_number[-3:] == "000"
            or main_evidence.get("state") != "present" or main_evidence.get("raw") != main_number):
        raise ValueError("missing or ambiguous main document identity")
    root = SOURCE["parse_dossier"](body)
    containers = root.findall(SUB_PATH)
    report = {
        "dossierId": dossier["id"], "sourceDossierId": dossier["sourceDossierId"],
        "nativeReference": reference, "source": source, "records": [],
        "quarantined": [], "coverage": "observed_xml_fields_not_complete_history",
        "legalForce": "not_established",
    }
    if len(containers) != 1:
        report.update(containerState="absent" if not containers else "multiple",
                      observedRows=None)
        return report
    container = containers[0]
    rows = container.findall("SUBDOC")
    if len(rows) > MAX_ROWS:
        raise ValueError("subdocument row budget exceeded")
    if len(rows) != len(container) or (container.text or "").strip() or any((row.tail or "").strip() for row in rows):
        report.update(containerState="unexpected_structure", observedRows=len(rows))
        return report
    report.update(containerState="present" if rows else "empty", observedRows=len(rows))
    by_number = defaultdict(list)
    contested = set()
    for ordinal, row in enumerate(rows, 1):
        f = field(row, "SUBDOCNR")
        number = document_number(reference, f["raw"]) if f["state"] == "present" else None
        if not number or number == main_number:
            # Even an ambiguous malformed row can contest another valid row.
            for candidate in row.findall("SUBDOCNR"):
                if not len(candidate):
                    possible = document_number(reference, (candidate.text or "").strip())
                    if possible:
                        contested.add(possible)
            report["quarantined"].append({"row": ordinal, "reason": "invalid_subdocument_identity"})
            continue
        by_number[number].append((ordinal, row, f))
    for number, candidates in sorted(by_number.items()):
        if len(candidates) != 1 or number in contested:
            report["quarantined"].extend({"row": ordinal, "reason": "duplicate_subdocument_identity"}
                                         for ordinal, _, _ in candidates)
            continue
        ordinal, row, identity = candidates[0]
        pdf = field(row, "SUB_PDFDOC/SUB_PDFDOC_DOCLINK", 300)
        pdf_number = None
        if pdf["state"] == "present":
            try:
                pdf_number = pdf_identity(pdf["raw"])
            except ValueError:
                pass
            if pdf_number and pdf_number != number:
                report["quarantined"].append({"row": ordinal, "reason": "pdf_identity_conflict"})
                continue
        # Do not log arbitrary link values; expose exact agreement separately.
        pdf_state = ("matched" if pdf_number else "unrecognized") if pdf["state"] == "present" else pdf["state"]
        report["records"].append({
            "documentId": f"be:chamber:document:{reference[:2]}:{reference[3:]}:{number[-3:]}",
            "nativeDocumentNumber": number, "dossierId": dossier["id"],
            "sourceDossierId": dossier["sourceDossierId"],
            "membership": {"state": "explicit_xml_membership", "sourcePath": ROW_PATH,
                           "row": ordinal, "nativeNumberEvidence": identity},
            "typeCode": field(row, "SUBDOC_TYPE/SUBDOC_TYPE_KODE"),
            "typeLabels": {
                "nl": field(row, "SUBDOC_TYPE/SUBDOC_TYPE_KODE_textN"),
                "fr": field(row, "SUBDOC_TYPE/SUBDOC_TYPE_KODE_textF"),
            },
            "documentDate": date_field(row, "SUBDOC_DATE"),
            "distributionDate": date_field(row, "SUBDOC_DISTRIBUTION_DATE"),
            "pdfDate": date_field(row, "SUB_PDFDOC/SUB_PDFDOC_DOCDATE"),
            "pdfIdentityState": pdf_state,
            # Joint-document fields are not yet interpreted: count only.
            "jointDocumentFieldCount": len(row.findall("SUBDOC_JOINTDOCS/SUBDOC_JOINTDOC")),
        })
    return report


def summarize(report, controls):
    records = {r["nativeDocumentNumber"][-3:]: r for r in report["records"]}
    comparisons = Counter()
    for seq, expected in controls.items():
        row = records.get(seq)
        if not row:
            comparisons["missing_document"] += 1
            continue
        actual = (row["documentDate"].get("date"), row["distributionDate"].get("date"),
                  row["typeLabels"]["nl"].get("raw"))
        for got, want in zip(actual, expected):
            comparisons["matched" if got == want else "different"] += 1
    return {
        "reference": report["nativeReference"], "sourceDossierId": report["sourceDossierId"],
        "source": report["source"], "containerState": report["containerState"],
        "observedRows": report["observedRows"], "acceptedRows": len(records),
        "quarantinedRows": len(report["quarantined"]),
        "quarantineReasons": dict(Counter(x["reason"] for x in report["quarantined"])),
        "pdfIdentityStates": dict(Counter(r["pdfIdentityState"] for r in records.values())),
        "typeCodeStates": dict(Counter(r["typeCode"]["state"] for r in records.values())),
        "dateStates": {role: dict(Counter(r[role]["state"] for r in records.values()))
                       for role in ("documentDate", "distributionDate", "pdfDate")},
        "controlComparisons": dict(comparisons), "expectedComparisons": 3 * len(controls),
        "coverage": report["coverage"], "legalForce": report["legalForce"],
    }


def audit_reports(read_source=SOURCE["read"], controls_by_reference=CONTROLS, pause=time.sleep):
    """Stop the batch at the first access refusal or malformed response.

    The caller can supply a rights-cleared in-memory reader for regression or
    existing-source-pipeline integration; the default CLI uses no alternate
    origin or fallback request. Never echo response bodies or error strings.
    """
    if (not isinstance(controls_by_reference, dict) or not 1 <= len(controls_by_reference) <= 12
            or any(not isinstance(ref, str) or not REF.fullmatch(ref) for ref in controls_by_reference)):
        raise ValueError("invalid bounded reference batch")
    summaries = []
    failed = False
    for reference, controls in controls_by_reference.items():
        url = SOURCE["CHAMBER"] + f"/flwb/xml/{reference[:2]}/{reference}.xml"
        try:
            body, evidence = read_source(url, "www.dekamer.be")
        except OSError as error:
            summaries.append({"reference": reference, "status": "transport_unavailable",
                              "errorClass": type(error).__name__,
                              "httpStatus": getattr(error, "code", None)})
            failed = True
            break
        except ValueError:
            summaries.append({"reference": reference, "status": "invalid_transport_response"})
            failed = True
            break
        try:
            report = reconstruct(body, reference, {**evidence, "observedAt": datetime.now(timezone.utc).isoformat()})
            summary = summarize(report, controls)
            summaries.append(summary)
            if (summary["containerState"] not in ("present", "empty")
                    or summary["quarantinedRows"]
                    or summary["controlComparisons"].get("matched", 0) != summary["expectedComparisons"]):
                failed = True
        except (ValueError, SOURCE["ET"].ParseError) as error:
            mime = (evidence.get("contentType") or "").split(";", 1)[0].strip().lower()
            mime = mime if mime in ("text/html", "application/xml", "text/xml", "text/plain", "application/octet-stream") else "other_or_absent"
            summaries.append({"reference": reference, "status": "response_not_verified",
                              "errorClass": type(error).__name__, "contentTypeClass": mime,
                              "bytes": len(body), "sha256": hashlib.sha256(body).hexdigest()})
            failed = True
            break
        pause(0.5)
    return {"status": "failed" if failed else "observed",
            "requestedDossiers": len(controls_by_reference), "attemptedDossiers": len(summaries),
            "dossiers": summaries, "rightsApproved": False, "retentionApproved": False}


def audit():
    report = audit_reports()
    print(json.dumps(report, indent=2))
    return 2 if report["status"] != "observed" else 0


if __name__ == "__main__":
    sys.exit(audit())
