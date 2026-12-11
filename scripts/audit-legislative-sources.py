"""Bounded read-only source probes; metadata evidence, no corpus or deployment."""
import hashlib
import subprocess
from pathlib import Path
from datetime import date, datetime, timezone
import json
import re
import urllib.request
import urllib.parse
import xml.etree.ElementTree as ET

MAX_BYTES = 2 * 1024 * 1024
CODEX = "https://codex.opendata.api.vlaanderen.be"
CHAMBER = "https://www.dekamer.be"


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def read(url, allowed_origin):
    """Fixed source, no cross-origin redirects, bounded bytes and timeout."""
    opener = urllib.request.build_opener(NoRedirect())
    for _ in range(3):
        p = urllib.parse.urlsplit(url)
        if p.scheme != "https" or p.netloc != allowed_origin:
            raise ValueError("unexpected source origin")
        req = urllib.request.Request(url, headers={"Accept": "*/*", "User-Agent": "BelgiumDataDesk-source-audit/1.0"})
        try:
            with opener.open(req, timeout=15) as response:
                if response.status != 200:
                    raise ValueError("not a complete response")
                body = response.read(MAX_BYTES + 1)
                if not body or len(body) > MAX_BYTES:
                    raise ValueError("empty or oversized response")
                return body, {"url": url, "bytes": len(body), "sha256": hashlib.sha256(body).hexdigest(),
                              "contentType": response.headers.get("Content-Type")}
        except urllib.error.HTTPError as error:
            if error.code not in (301, 302, 303, 307, 308) or not error.headers.get("Location"):
                raise
            url = urllib.parse.urljoin(url, error.headers["Location"])
    raise ValueError("redirect limit")


def local(tag):
    return tag.rsplit("}", 1)[-1]


# Extract explicit source fields by full XML path. Keep absent, blank and
# conflicting values distinct; do not infer adoption from an empty VOTE or
# Gazette publication from an empty MONITEUR element.
CHAMBER_FIELDS = {
    "dossierReference": "SDOCNAME",
    "nativeDossierId": "ID",
    "legislature": "LEG",
    "situationKTextNl": "SITU/SITUK_textN",
    "situationKTextFr": "SITU/SITUK_textF",
    "situationSTextNl": "SITU/SITUS_textN",
    "situationSTextFr": "SITU/SITUS_textF",
    "mainDocumentReference": "BICAM/MAINDOC/BICAM_SDOCNAME",
    "mainDocumentNumber": "BICAM/MAINDOC/DOCNR",
    "mainDocumentSequence": "BICAM/MAINDOC/MAIN_VOLGNR",
    "mainDocumentLegislature": "BICAM/MAINDOC/LEGISL",
    "mainDocumentSession": "BICAM/MAINDOC/SESSION",
    "mainDocumentType": "BICAM/MAINDOC/MAINDOC_TYPE/MAINDOC_TYPE_KODE",
    "mainDocumentVoteCode": "BICAM/MAINDOC/VOTE/VOTE_TYPE/VOTE_TYPE_KOD",
    "mainDocumentVoteNl": "BICAM/MAINDOC/VOTE/VOTE_TYPE/VOTE_TYPE_NL",
    "mainDocumentVoteFr": "BICAM/MAINDOC/VOTE/VOTE_TYPE/VOTE_TYPE_FR",
    "depositDate": "BICAM/MAINDOC/DEPOTDAT",
    "distributionDate": "BICAM/MAINDOC/DISTRIBUTION_DATE",
    "considerationDate": "BICAM/MAINDOC/CONSID",
    "mainDocumentVoteDate": "BICAM/MAINDOC/VOTE/VOTE_DATE",
    "gazettePublicationDate": "PUBLIC/MONITEUR/MONITEUR_DATE",
    "lawDate": "PUBLIC/MONITEUR/LAWDAT",
    "gazetteNumber": "PUBLIC/MONITEUR/MONITEUR_nr",
}


def chamber_field_evidence(root):
    # The observed dossier XML is non-namespaced. A changed schema should
    # produce absent observations, not guessed matches on local tag names.
    result = {}
    for key, path in CHAMBER_FIELDS.items():
        nodes = root.findall(path)
        observation = {"path": "/DOSSIER/" + path}
        if not nodes:
            observation["state"] = "absent"
        elif len(nodes) != 1:
            observation.update(state="multiple", occurrences=len(nodes))
        elif len(nodes[0]):
            observation["state"] = "unexpected_structure"
        else:
            raw = (nodes[0].text or "").strip()
            if not raw:
                observation["state"] = "blank"
            elif len(raw) > 120:
                observation["state"] = "oversized"
            else:
                observation.update(state="present", raw=raw)
                if key.endswith("Date"):
                    try:
                        if not re.fullmatch(r"\d{8}", raw):
                            raise ValueError("unexpected date encoding")
                        observation["calendarDay"] = date.fromisoformat(
                            raw[:4] + "-" + raw[4:6] + "-" + raw[6:]).isoformat()
                    except ValueError:
                        observation["calendarDay"] = None
        result[key] = observation
    return result


def parse_dossier(body):
    # Reject DTD/entity declarations before parsing, including UTF-16/NUL input.
    if b"\x00" in body or re.search(br"<!\s*(?:DOCTYPE|ENTITY)\b", body, re.I):
        raise ValueError("unsupported XML declarations")
    root = ET.fromstring(body)
    if root.tag != "DOSSIER":
        raise ValueError("unexpected dossier XML root")
    return root


def xml_shape(body):
    root = parse_dossier(body)
    counts = {}
    examples = {}
    # Report short scalar values only for procedural/identifier/date fields;
    # never log arbitrary full text, contact data, names or entire XML.
    def walk(node, path="", depth=0):
        if depth > 16:
            raise ValueError("XML nesting exceeds budget")
        path += "/" + local(node.tag)
        counts[path] = counts.get(path, 0) + 1
        if not len(node) and re.search(r"date|datum|status|statut|etat|staat|nummer|numero|type|phase|stade|vote|stemming|decision|beslissing|adopt|publication|publicatie|numac|id$", local(node.tag), re.I):
            value = (node.text or "").strip()
            if value and len(value) <= 120 and len(examples.setdefault(path, [])) < 8 and value not in examples[path]:
                examples[path].append(value)
        for child in node:
            walk(child, path, depth + 1)
    walk(root)
    return {"root": local(root.tag), "paths": counts, "scalarExamples": examples,
            "fieldEvidence": chamber_field_evidence(root)}


# Exact combinations corroborated against public Chamber HTML and XML controls
# in source audits 48651964963 and 48652224075. Unknown combinations remain unclassified.
CHAMBER_OUTCOMES = {
    ("HANGEND KAMER", "00"): "pending_in_chamber",
    ("INGETROKKEN KAMER", "13"): "withdrawn_in_chamber",
    ("ZONDER VOORWERP KAMER", "14"): "without_object_in_chamber",
    ("VERWORPEN KAMER", "15"): "rejected_by_chamber",
    ("AANGENOMEN KAMER", "16"): "adopted_by_chamber",
}


def chamber_lifecycle(dossier):
    situation = dossier["sourceSituation"]["sourceK"]["nl"]
    outcome = dossier["mainDocument"]["vote"]
    publication = dossier["publicationEvidence"]
    pair = (situation, outcome["code"])
    status = CHAMBER_OUTCOMES.get(pair, "unclassified")
    # VOTE_DATE is used for withdrawal as well as adoption in the observed
    # source. Preserve the legacy field but do not assert that a vote occurred.
    date_role = "publisher_main_document_outcome_date" if outcome["date"] else None
    flags = []
    law, gazette = publication["lawDate"]["date"], publication["gazetteDate"]["date"]
    number = publication["gazetteNumber"]
    zero_number = isinstance(number, str) and bool(re.fullmatch(r"0+", number))
    if law and gazette and gazette < law:
        flags.append("reported_gazette_date_precedes_reported_law_date")
    non_adopted_publication = bool((law or gazette) and status in (
        "withdrawn_in_chamber", "without_object_in_chamber", "rejected_by_chamber"))
    if non_adopted_publication:
        flags.append("publication_dates_with_non_adopted_situation")
    if zero_number:
        flags.append("zero_gazette_number")
    if status == "unclassified" and (situation in {k[0] for k in CHAMBER_OUTCOMES}
                                     or outcome["code"] in {k[1] for k in CHAMBER_OUTCOMES}):
        flags.append("unmatched_reviewed_procedural_pair")
    return {
        "chamberStatus": status,
        "sourceSituationNl": situation,
        "sourceOutcomeCode": outcome["code"],
        "outcomeDate": outcome["date"],
        "outcomeDateRole": date_role,
        "publicationFields": ("chronology_inconsistent" if law and gazette and gazette < law
                              else "procedurally_inconsistent" if non_adopted_publication
                              else "reported" if law and gazette and number and not zero_number
                              else "incomplete_or_unreported"),
        "qualityFlags": flags,
        "legalForce": "not_established",
        "scope": "reviewed_chamber_procedural_pairs_only",
    }


def normalize_chamber(body, expected, evidence):
    """Observed dossier metadata; absence is not evidence of adoption or rejection."""
    root = parse_dossier(body)

    def text(node, path):
        nodes = node.findall(path) if node is not None else []
        # Never choose the first of conflicting scalar fields.
        if len(nodes) != 1 or len(nodes[0]):
            return None
        return (nodes[0].text or "").strip() or None

    def labels(node, nl, fr):
        return {"nl": text(node, nl), "fr": text(node, fr)}

    def dated(node, path):
        raw = text(node, path)
        value = None
        if raw and re.fullmatch(r"\d{8}", raw):
            try:
                value = datetime.strptime(raw, "%Y%m%d").date().isoformat()
            except ValueError:
                pass
        return {"date": value, "raw": raw}

    native = text(root, "SDOCNAME")
    if native != expected or not re.fullmatch(r"\d{2}K\d{4}", expected):
        raise ValueError("dossier identity does not match request")
    native_id = text(root, "ID")
    if not native_id or not re.fullmatch(r"[0-9]{1,20}", native_id):
        raise ValueError("missing, ambiguous or invalid native dossier identity")
    legislature, number = expected.split("K")
    mains = root.findall("BICAM/MAINDOC")
    if len(mains) != 1:
        raise ValueError("missing or ambiguous main document")
    main = mains[0]
    votes = main.findall("VOTE")
    vote = votes[0] if len(votes) == 1 else None
    events = []
    for field, event in (("DEPOTDAT", "deposit"), ("CONSID", "consideration"),
                         ("DISTRIBUTION_DATE", "distribution"), ("ENVOI", "referral")):
        d = dated(main, field)
        if d["raw"]:
            events.append({"kind": event, **d, "sourceField": field})
    committees = []
    for committee in root.findall("COMMISSIES/COMMISSIE"):
        committees.append({
            "nativeId": text(committee, "SLEUTEL"),
            "labels": labels(committee, "COMMISSIE_NAAM/COMMISSIE_NAAM_textN",
                             "COMMISSIE_NAAM/COMMISSIE_NAAM_textF"),
            "calendar": [{"code": text(entry, "KALENDER_kode"),
                          "labels": labels(entry, "KALENDER_textN", "KALENDER_textF"),
                          **dated(entry, "KALENDER_DATUM")} for entry in committee.findall("KALENDER")]
        })
    dossier = {
        "id": f"be:chamber:dossier:{legislature}:{number}",
        "sourceDossierId": native_id,
        "nativeReference": native,
        "jurisdiction": "be-federal",
        "titles": labels(root, "TITLE/TITLE_LONG/TITLE_LONG_textN", "TITLE/TITLE_LONG/TITLE_LONG_textF"),
        "sourceSituation": {
            "sourceK": labels(root, "SITU/SITUK_textN", "SITU/SITUK_textF"),
            "sourceS": labels(root, "SITU/SITUS_textN", "SITU/SITUS_textF")
        },
        "mainDocument": {
            "number": text(main, "DOCNR"), "sequence": text(main, "MAIN_VOLGNR"),
            "typeCode": text(main, "MAINDOC_TYPE/MAINDOC_TYPE_KODE"),
            "typeLabels": labels(main, "MAINDOC_TYPE/MAINDOC_TYPE_KODE_textN", "MAINDOC_TYPE/MAINDOC_TYPE_KODE_textF"),
            "pdfReference": text(main, "MAIN_PDFDOC/DOCLINK"),
            "pdfDate": dated(main, "MAIN_PDFDOC/DOCDATE"),
            "authors": [{"nativeId": text(author, "AUTEURM_SLEUTEL"),
                         "familyName": text(author, "AUTEURM_FAMNAAM"),
                         "givenName": text(author, "AUTEURM_FORNAAM"),
                         "affiliationAsRecorded": text(author, "AUTEURM_PARTY")}
                        for author in main.findall("AUTEURM")],
            "vote": {"code": text(vote, "VOTE_TYPE/VOTE_TYPE_KOD"),
                     "labels": labels(vote, "VOTE_TYPE/VOTE_TYPE_NL", "VOTE_TYPE/VOTE_TYPE_FR"),
                     **dated(vote, "VOTE_DATE")}
        },
        "events": events,
        "committees": committees,
        "publicationEvidence": {
            "gazetteDate": dated(root, "PUBLIC/MONITEUR/MONITEUR_DATE"),
            "lawDate": dated(root, "PUBLIC/MONITEUR/LAWDAT"),
            "gazetteNumber": text(root, "PUBLIC/MONITEUR/MONITEUR_nr")
        },
        "fieldEvidence": chamber_field_evidence(root),
        "legalForce": "not_established",
        "coverage": "observed_dossier_fields_not_complete_history",
        "source": evidence
    }
    dossier["proceduralEvidence"] = chamber_lifecycle(dossier)
    return dossier


def json_shape(value, depth=0):
    if depth > 4:
        return type(value).__name__
    if isinstance(value, list):
        return {"length": len(value), "first": json_shape(value[0], depth+1) if value else None}
    if isinstance(value, dict):
        return {key: json_shape(item, depth+1) for key, item in value.items()}
    return type(value).__name__


DATE_FIELDS = ("StartDatum", "EindDatum", "StartDatumConditie", "EindDatumConditie")
MAX_DETAILS = 6


def version_metadata(value):
    """Preserve null vs absent dates; never echo article text."""
    if not isinstance(value, dict):
        return {}
    result = {}
    for key in ("Id", "WetgevingArtikelId", *DATE_FIELDS):
        if key in value:
            item = value[key]
            if item is None or (type(item) in (str, int) and len(str(item)) <= 100):
                result[key] = item
    for key, item in value.items():
        if isinstance(item, str) and re.search(r"tekst|inhoud|text", key, re.I):
            result[key] = {"characters": len(item), "sha256": hashlib.sha256(item.encode()).hexdigest()}
    return result


def codex_version_list(value):
    """Observed publisher envelope; distinguish partial lists from empty lists."""
    if not isinstance(value, dict):
        raise ValueError("unexpected version-list envelope")
    total = value.get("TotaalAantal")
    rows = value.get("ResultatenLijst")
    if type(total) is not int or total < 0 or not isinstance(rows, list) or len(rows) > total:
        raise ValueError("invalid version-list count or shape")
    ids = set()
    for row in rows:
        if not isinstance(row, dict) or type(row.get("Id")) is not int or row["Id"] <= 0 or row["Id"] in ids:
            raise ValueError("invalid or duplicate version identity")
        ids.add(row["Id"])
    return total, rows


def detail_agreement(row, detail, article):
    if not isinstance(detail, dict) or type(detail.get("Id")) is not int or detail["Id"] != row["Id"]:
        raise ValueError("version detail identity mismatch")
    article_id = detail.get("WetgevingArtikelId")
    if article_id is not None and (type(article_id) is not int or article_id != article):
        raise ValueError("version detail article identity mismatch")
    shared = [key for key in DATE_FIELDS if key in row and key in detail]
    return {"articleIdentity": "matched" if article_id is not None else "not_declared",
            "comparedFields": shared,
            "differentFields": [key for key in shared if row[key] != detail[key]]}


def chamber_lifecycle_structure(body):
    """Report bounded structural evidence for subdocuments and lapse fields.

    Discover source schema without inferring status or logging arbitrary text.
    """
    root = parse_dossier(body)
    result = {}
    for parent_path in ("BICAM/MAINDOC/SUBDOCS", "BICAM/MAINDOC/CADUC",
                        "BICAM/MAINDOC/EXCADUC"):
        parents = root.findall(parent_path)
        counts = {}
        def visit(node, path, depth):
            if depth > 4:
                return
            counts[path] = counts.get(path, 0) + 1
            for child in node:
                visit(child, path + "/" + local(child.tag), depth + 1)
        for parent in parents:
            visit(parent, parent_path, 0)
        result[parent_path] = {"occurrences": len(parents),
                               "paths": dict(sorted(counts.items()))}
    return result


def probe_chamber(reference="56K1580", read_source=read):
    if not re.fullmatch(r"[0-9]{2}K[0-9]{4}", reference):
        raise ValueError("invalid Chamber dossier reference")
    legislature = reference[:2]
    errors = []
    for prefix in ("/flwb/xml", "/doc/flwb/xml"):
        path = f"{prefix}/{legislature}/{reference}.xml"
        try:
            body, evidence = read_source(CHAMBER + path, "www.dekamer.be")
            return {"status": "observed", **evidence,
                    "lifecycleStructure": chamber_lifecycle_structure(body),
                    "dossier": normalize_chamber(body, reference, {**evidence, "observedAt": datetime.now(timezone.utc).isoformat()})}
        except (OSError, ValueError, ET.ParseError) as error:
            errors.append({"path": path, "error": str(error)[:200]})
    return {"status": "unavailable", "attempts": errors}


# Independently reviewed public Chamber HTML fiches, 2026-12-10.
# Control selection deliberately covers proposal/bill, adopted/withdrawn and
# a reported Gazette date preceding the reported law date. No legal inference.
CHAMBER_CONTROLS = {
    "56K1197": {"situation": "AANGENOMEN KAMER", "voteCode": "16", "voteDate": "2025-12-11", "typeCode": "05", "lawDate": "2025-12-16", "gazetteDate": "2026-01-26", "gazetteNumber": "018"},
    "56K1378": {"situation": "AANGENOMEN KAMER", "voteCode": "16", "voteDate": "2026-05-28", "typeCode": "02", "lawDate": "2026-05-30", "gazetteDate": "2026-06-01", "gazetteNumber": "119"},
    "56K0146": {"situation": "VERWORPEN KAMER", "voteCode": "15", "voteDate": "2025-07-10", "typeCode": "05", "lawDate": "2026-06-02", "gazetteDate": "2026-05-25", "gazetteNumber": "120"},
    "56K1492": {"situation": "ZONDER VOORWERP KAMER", "voteCode": "14", "voteDate": "2026-06-25", "typeCode": "06"},
    # Rejection of a non-bill and lapse in a prior legislature: separate
    # source outcome from law/publication and preserve the native reference.
    "56K1351": {"situation": "VERWORPEN KAMER", "voteCode": "15",
                "voteDate": "2026-04-30", "typeCode": "21"},
    "55K3730": {"situation": "VERVALLEN KAMER", "typeCode": "05"},
    "56K0877": {"situation": "INGETROKKEN KAMER", "voteCode": "13",
                "voteDate": "2026-03-30", "typeCode": "05"},
    "56K1240": {"situation": "AANGENOMEN KAMER", "voteCode": "16",
                "voteDate": "2026-04-23", "typeCode": "05",
                "lawDate": "2026-05-13", "gazetteDate": "2026-10-14", "gazetteNumber": "233"},
    "56K1243": {"situation": "AANGENOMEN KAMER", "voteCode": "16",
                "voteDate": "2026-07-09", "typeCode": "02",
                "lawDate": "2026-07-29", "gazetteDate": "2026-07-15", "gazetteNumber": "167"},
}


def compare_chamber_control(report, expected):
    if report.get("status") != "observed":
        return {"status": "source_unavailable"}
    dossier = report["dossier"]
    main = dossier["mainDocument"]
    publication = dossier["publicationEvidence"]
    actual = {
        "situation": dossier["sourceSituation"]["sourceK"]["nl"],
        "voteCode": main["vote"]["code"], "voteDate": main["vote"]["date"],
        "typeCode": main["typeCode"], "lawDate": publication["lawDate"]["date"],
        "gazetteDate": publication["gazetteDate"]["date"], "gazetteNumber": publication["gazetteNumber"],
    }
    comparisons = {key: {"expected": value, "observed": actual.get(key),
                         "status": "matched" if actual.get(key) == value else
                         "missing" if actual.get(key) is None else "different"}
                   for key, value in expected.items()}
    chronology = []
    if actual["lawDate"] and actual["gazetteDate"] and actual["gazetteDate"] < actual["lawDate"]:
        chronology.append("reported_gazette_date_precedes_reported_law_date")
    return {"status": "matched" if all(c["status"] == "matched" for c in comparisons.values()) else "disagreement",
            "sourceDossierId": dossier["sourceDossierId"], "mainDocumentNumber": main["number"],
            "comparisons": comparisons, "chronologyFlags": chronology,
            "proceduralEvidence": dossier["proceduralEvidence"],
            "legalForce": "not_established"}


def probe_chamber_controls(read_source=read):
    result = {}
    for reference, expected in CHAMBER_CONTROLS.items():
        report = probe_chamber(reference, read_source)
        result[reference] = {
            "htmlControlUrl": CHAMBER + f"/flwb/html/{reference[:2]}/N/{reference}.html",
            "htmlControlObservedOn": "2026-12-10",
            "source": {key: value for key, value in report.items() if key != "dossier"},
            **compare_chamber_control(report, expected),
        }
    return result


def replay_codex_adapter(article, envelope, evidence, details):
    """Run the actual JS adapter against the same source payloads in memory."""
    today = datetime.now(timezone.utc).date().isoformat()
    queries = [today]
    if article == 1327027:
        queries += ["2023-09-07", "2024-06-26", "2024-06-27",
                    "2026-01-24", "2026-01-25", "2026-09-07", "2026-09-08"]
    request = {"article": article, "envelope": envelope,
               "listEvidence": {"observedOn": today, "sha256": evidence["sha256"]},
               "details": details, "queries": list(dict.fromkeys(queries))}
    encoded = json.dumps(request, ensure_ascii=False).encode("utf-8")
    if len(encoded) > 16 * 1024 * 1024:
        raise RuntimeError("Codex adapter replay exceeds input budget")
    result = subprocess.run(["node", str(Path(__file__).with_name("audit-codex-adapter.mjs"))],
                            input=encoded, capture_output=True, timeout=30, check=False)
    if result.returncode:
        # Never echo subprocess input or arbitrary source-controlled output.
        raise RuntimeError("Codex adapter replay failed")
    return json.loads(result.stdout)


def probe_codex(article, read_source=read, replay_adapter=False):
    path = "/api/WetgevingArtikel/" + str(article) + "/Versies"
    try:
        body, evidence = read_source(CODEX + path, "codex.opendata.api.vlaanderen.be")
        value = json.loads(body)
        total, rows = codex_version_list(value)
        details = []
        replay_details = []
        for row in rows[:MAX_DETAILS]:
            version = row["Id"]
            try:
                raw, ev = read_source(CODEX + "/api/WetgevingArtikelVersie/" + str(version), "codex.opendata.api.vlaanderen.be")
                detail = json.loads(raw)
                agreement = detail_agreement(row, detail, article)
                if replay_adapter:
                    if not isinstance(detail.get("Tekst"), str):
                        raise RuntimeError("Codex detail has no exact text representation")
                    replay_details.append({"payload": detail,
                        "evidence": {"observedOn": datetime.now(timezone.utc).date().isoformat(),
                                     "sha256": ev["sha256"]},
                        "textSha256": hashlib.sha256(detail["Tekst"].encode("utf-8")).hexdigest()})
                details.append({"status": "observed", "id": version, **ev, "shape": json_shape(detail),
                                "metadata": version_metadata(detail), "agreement": agreement})
            except (OSError, ValueError) as error:
                details.append({"status": "unavailable", "id": version, "error": str(error)[:200]})
        observed = sum(d["status"] == "observed" for d in details)
        adapter = replay_codex_adapter(article, value, evidence, replay_details) if replay_adapter else None
        return {"status": "observed", "adapterReplay": adapter, **evidence, "shape": json_shape(value),
                "coverage": {"reportedTotal": total, "listed": len(rows),
                             "listCountMatched": total == len(rows), "detailBudget": MAX_DETAILS,
                             "detailAttempts": len(details), "detailObserved": observed,
                             "allReportedDetailsObserved": total == len(rows) == observed},
                "versions": [version_metadata(r) for r in rows[:20]], "details": details}
    except (OSError, ValueError) as error:
        return {"status": "unavailable", "path": path, "error": str(error)[:200]}


def classify_codex_dated_response(value, expected_id, expected_detail):
    """The documented dated route returns WetgevingArtikelDetail, not necessarily
    WetgevingArtikelVersieDetail. An article Id is not a version identity."""
    if not isinstance(value, dict):
        raise ValueError("unexpected dated response root")
    metadata = version_metadata(value)
    actual_text = metadata.get("Tekst")
    is_version = all(key in value for key in DATE_FIELDS) and isinstance(value.get("Tekst"), str)
    if not is_version:
        return {"responseRole": "article_or_other_metadata_only", "metadata": metadata,
                "expectedIdMatched": None, "expectedTextHashMatched": None,
                "boundaryEvidence": "not_established"}
    expected_metadata = expected_detail.get("metadata", {}) if expected_detail else {}
    id_matched = metadata.get("Id") == expected_id if expected_id is not None else None
    expected_text = expected_metadata.get("Tekst")
    text_matched = actual_text == expected_text if actual_text and expected_text else None
    dates_matched = (all(key in expected_metadata and metadata.get(key) == expected_metadata[key]
                         for key in DATE_FIELDS) if expected_metadata else None)
    return {"responseRole": "article_version_detail", "metadata": metadata,
            "expectedIdMatched": id_matched, "expectedTextHashMatched": text_matched,
            "expectedDatesMatched": dates_matched,
            "boundaryEvidence": "version_detail_corroborated" if id_matched and text_matched and dates_matched
                                else "not_established"}


def probe_codex_boundaries(report, read_source=read):
    """Bounded read-only comparison. HTTP errors are not evidence of absence."""
    article = 1327027
    expected = {"2023-09-07": None, "2024-06-26": 1483297,
                "2024-06-27": 1507241, "2026-09-08": 1544788}
    details = {d["id"]: d for d in report.get("details", []) if d.get("status") == "observed"}
    results = []
    for day, expected_id in expected.items():
        record = {"day": day, "expectedFromReviewedList": expected_id, "attempts": []}
        # Swagger declares date-time; try ISO UTC first, then date-only if
        # rejected as a bad request. No fallback on other source failures.
        for date_param in (day + "T00:00:00Z", day):
            path = f"/api/WetgevingArtikel/{article}/Versies/" + urllib.parse.quote(date_param, safe="")
            try:
                body, evidence = read_source(CODEX + path, "codex.opendata.api.vlaanderen.be")
                value = json.loads(body)
                classified = classify_codex_dated_response(value, expected_id, details.get(expected_id))
                record.update(status="observed", **evidence, shape=json_shape(value), **classified)
                break
            except urllib.error.HTTPError as error:
                record["attempts"].append({"dateParameter": date_param, "httpStatus": error.code})
                if error.code != 400:
                    break
            except (OSError, ValueError) as error:
                record["attempts"].append({"dateParameter": date_param, "error": str(error)[:200]})
                break
        if "status" not in record:
            record.update(status="unavailable", boundaryEvidence="not_established")
        results.append(record)
    return results


def self_test():
    """Offline replay of the observed envelope shape and explicit failure modes."""
    def check(condition):
        if not condition:
            raise AssertionError("Codex source probe regression")

    chamber = xml_shape(b"""<DOSSIER><ID>000123</ID><BICAM><MAINDOC>
      <DISTRIBUTION_DATE>20260526</DISTRIBUTION_DATE><CONSID>20260230</CONSID>
      <VOTE><VOTE_DATE/><VOTE_TYPE><VOTE_TYPE_KOD>00</VOTE_TYPE_KOD></VOTE_TYPE></VOTE>
      </MAINDOC></BICAM><PUBLIC><MONITEUR><MONITEUR_DATE/><MONITEUR_nr>1</MONITEUR_nr>
      <MONITEUR_nr>2</MONITEUR_nr></MONITEUR></PUBLIC></DOSSIER>""")["fieldEvidence"]
    check(chamber["nativeDossierId"]["raw"] == "000123")
    check(chamber["distributionDate"]["calendarDay"] == "2026-05-26")
    check(chamber["considerationDate"]["calendarDay"] is None)
    check(chamber["mainDocumentVoteCode"]["raw"] == "00" and chamber["mainDocumentVoteDate"]["state"] == "blank")
    check(chamber["gazettePublicationDate"]["state"] == "blank" and chamber["gazetteNumber"]["state"] == "multiple")
    check(chamber["lawDate"]["state"] == "absent")

    row = {"Id": 10, "StartDatum": "2020-01-01", "EindDatum": None,
           "StartDatumConditie": "SpecifiedDate", "EindDatumConditie": "Unspecified"}
    envelope = {"TotaalAantal": 2, "ResultatenLijst": [row]}
    def fake_read(url, origin):
        check(origin == "codex.opendata.api.vlaanderen.be")
        value = envelope if url.endswith("/Versies") else {**row, "WetgevingArtikelId": 1, "Tekst": "synthetic"}
        return json.dumps(value).encode(), {"url": url}

    report = probe_codex(1, fake_read)
    check(report["coverage"]["detailObserved"] == 1 and not report["coverage"]["allReportedDetailsObserved"])
    check(report["versions"][0]["EindDatum"] is None and report["details"][0]["agreement"]["differentFields"] == [])
    check("sha256" in report["details"][0]["metadata"]["Tekst"])
    envelope["TotaalAantal"] = 1
    check(probe_codex(1, fake_read)["coverage"]["allReportedDetailsObserved"])
    envelope["ResultatenLijst"] = [row, row]
    envelope["TotaalAantal"] = 2
    check(probe_codex(1, fake_read)["status"] == "unavailable")
    envelope["ResultatenLijst"] = [row]
    envelope["TotaalAantal"] = 1
    def wrong_detail(url, origin):
        return fake_read(url, origin) if url.endswith("/Versies") else (b'{"Id":11}', {"url":url})
    check(probe_codex(1, wrong_detail)["coverage"]["detailObserved"] == 0)
    check(detail_agreement(row, {**row, "EindDatum": "2026-01-01"}, 1)["differentFields"] == ["EindDatum"])

    # The documented dated response is article metadata. Never compare its ID
    # to version IDs even if the integer happens to coincide.
    metadata_only = classify_codex_dated_response({"Id": 10, "Titel": "synthetic"}, 10, None)
    check(metadata_only["expectedIdMatched"] is None and metadata_only["boundaryEvidence"] == "not_established")
    exact_detail = {**row, "Tekst": "synthetic"}
    corroborated = classify_codex_dated_response(exact_detail, 10, {"metadata": version_metadata(exact_detail)})
    check(corroborated["boundaryEvidence"] == "version_detail_corroborated")
    check(classify_codex_dated_response({**exact_detail, "EindDatum": "2026-01-01"}, 10,
          {"metadata": version_metadata(exact_detail)})["boundaryEvidence"] == "not_established")


    # Synthetic XML regression: preserve leading-zero ID and missing date;
    # reject wrong identity and unsupported XML before interpreting status.
    raw = b"<DOSSIER><SDOCNAME>56K1580</SDOCNAME><ID>000123</ID><BICAM><MAINDOC><CONSID>20260604</CONSID><VOTE><VOTE_DATE>00000000</VOTE_DATE></VOTE></MAINDOC></BICAM></DOSSIER>"
    lifecycle = chamber_lifecycle_structure(raw.replace(b"</MAINDOC>", b"<SUBDOCS><SUBDOC/><SUBDOC/></SUBDOCS><CADUC/></MAINDOC>"))
    check(lifecycle["BICAM/MAINDOC/SUBDOCS"]["paths"]["BICAM/MAINDOC/SUBDOCS/SUBDOC"] == 2)
    check(lifecycle["BICAM/MAINDOC/CADUC"]["occurrences"] == 1)
    check(lifecycle["BICAM/MAINDOC/EXCADUC"]["occurrences"] == 0)
    dossier = normalize_chamber(raw, "56K1580", {})
    check(dossier["sourceDossierId"] == "000123")
    for invalid_id in (b"<ID/>", b"<ID>000123</ID><ID>000124</ID>", b"<ID>not-an-id</ID>"):
        try:
            normalize_chamber(raw.replace(b"<ID>000123</ID>", invalid_id), "56K1580", {})
        except ValueError:
            pass
        else:
            raise AssertionError("Invalid native dossier identity accepted")
    check(dossier["events"][0]["date"] == "2026-06-04")
    check(dossier["mainDocument"]["vote"]["date"] is None and dossier["mainDocument"]["vote"]["raw"] == "00000000")
    check(dossier["legalForce"] == "not_established")
    check(dossier["fieldEvidence"]["nativeDossierId"]["raw"] == "000123")
    control_raw = raw.replace(b"<ID>000123</ID>", b"<ID>000123</ID><PUBLIC><MONITEUR><LAWDAT>20260729</LAWDAT><MONITEUR_DATE>20260715</MONITEUR_DATE></MONITEUR></PUBLIC>")
    control = normalize_chamber(control_raw, "56K1580", {})
    comparison = compare_chamber_control({"status": "observed", "dossier": control},
                                         {"lawDate": "2026-07-29", "gazetteDate": "2026-07-15", "voteCode": "16"})
    check(comparison["status"] == "disagreement" and comparison["comparisons"]["voteCode"]["status"] == "missing")
    check(comparison["chronologyFlags"] == ["reported_gazette_date_precedes_reported_law_date"])
    check(control["proceduralEvidence"]["publicationFields"] == "chronology_inconsistent")
    for (situation, code), status in CHAMBER_OUTCOMES.items():
        control["sourceSituation"]["sourceK"]["nl"] = situation
        control["mainDocument"]["vote"].update(code=code, date="2026-03-30")
        lifecycle = chamber_lifecycle(control)
        check(lifecycle["chamberStatus"] == status and lifecycle["legalForce"] == "not_established")
        check(lifecycle["outcomeDateRole"] == "publisher_main_document_outcome_date")
    control["mainDocument"]["vote"]["code"] = "13"
    control["sourceSituation"]["sourceK"]["nl"] = "AANGENOMEN KAMER"
    check(chamber_lifecycle(control)["chamberStatus"] == "unclassified")
    check("unmatched_reviewed_procedural_pair" in chamber_lifecycle(control)["qualityFlags"])
    control["sourceSituation"]["sourceK"]["nl"] = "VERWORPEN KAMER"
    control["mainDocument"]["vote"]["code"] = "15"
    control["publicationEvidence"]["gazetteDate"]["date"] = "2026-07-30"
    check(chamber_lifecycle(control)["publicationFields"] == "procedurally_inconsistent")
    check("publication_dates_with_non_adopted_situation" in chamber_lifecycle(control)["qualityFlags"])
    check(compare_chamber_control({"status": "unavailable"}, {})["status"] == "source_unavailable")
    check(probe_chamber("56K1580", lambda url, origin: (raw, {"url": url}))["status"] == "observed")
    check(probe_chamber("56K1581", lambda url, origin: (raw, {"url": url}))["status"] == "unavailable")
    conflicting = raw.replace(b"<CONSID>20260604</CONSID>", b"<CONSID>20260604</CONSID><CONSID>20260605</CONSID>")
    ambiguous = normalize_chamber(conflicting, "56K1580", {})
    check(not ambiguous["events"] and ambiguous["fieldEvidence"]["considerationDate"]["state"] == "multiple")
    for bad, expected in ((raw, "56K1581"), (b"<!DOCTYPE DOSSIER><DOSSIER/>", "56K1580")):
        try:
            normalize_chamber(bad, expected, {})
        except ValueError:
            pass
        else:
            raise AssertionError("Invalid dossier accepted")


if __name__ == "__main__":
    self_test()
    reports = {str(a): probe_codex(a, replay_adapter=True) for a in (1327027, 1370373, 1249379)}
    chamber = probe_chamber()
    # Existing source observation, not a second publisher request.
    result = subprocess.run(["node", str(Path(__file__).with_name("audit-chamber-search.mjs"))],
                            input=json.dumps(chamber, ensure_ascii=False).encode("utf-8"),
                            capture_output=True, timeout=30, check=False)
    if result.returncode:
        raise RuntimeError("Chamber search adapter replay failed")
    print(json.dumps({"chamber": chamber, "chamberSearchReplay": json.loads(result.stdout), "chamberControls": probe_chamber_controls(), "codex": reports,
                      "codexBoundaryChecks": probe_codex_boundaries(reports["1327027"])},
                     ensure_ascii=False, indent=2))
