"""Narrow federal Chamber dossier evidence parser; research only.

Preserve publisher roles and raw values. A blank date or an XML vote-type label
does not establish adoption, publication, repeal, or legal force.
"""
import datetime
import hashlib
import re
import xml.etree.ElementTree as ET

MAX_BYTES = 2 * 1024 * 1024


def dossier_evidence(raw, expected_reference):
    if not isinstance(raw, bytes) or not raw or len(raw) > MAX_BYTES:
        raise ValueError("invalid dossier byte budget")
    if b"\x00" in raw or re.search(br"<!\s*(?:DOCTYPE|ENTITY)\b", raw, re.I):
        raise ValueError("unsupported XML declarations")
    root = ET.fromstring(raw)
    if root.tag != "DOSSIER":
        raise ValueError("unexpected dossier root")

    def scalar(parent, path):
        nodes = parent.findall(path)
        if len(nodes) > 1:
            raise ValueError("ambiguous scalar: " + path)
        if not nodes or nodes[0].text is None:
            return None
        if len(nodes[0]):
            raise ValueError("unexpected non-scalar: " + path)
        return nodes[0].text.strip() or None

    reference = scalar(root, "SDOCNAME")
    native_id = scalar(root, "ID")
    if reference != expected_reference or not native_id or not re.fullmatch(r"[0-9]{1,20}", native_id):
        raise ValueError("dossier identity not corroborated")
    main_docs = root.findall("BICAM/MAINDOC")
    if not main_docs:
        raise ValueError("missing main document")

    def date(parent, path):
        value = scalar(parent, path)
        if value is None:
            return {"raw": None, "date": None, "state": "not_declared"}
        try:
            if not re.fullmatch(r"[0-9]{8}", value):
                raise ValueError("unexpected format")
            parsed = datetime.datetime.strptime(value, "%Y%m%d").date().isoformat()
            return {"raw": value, "date": parsed, "state": "declared_date"}
        except ValueError:
            return {"raw": value, "date": None, "state": "uninterpreted"}

    def bilingual(parent, nl, fr):
        return {"nl": scalar(parent, nl), "fr": scalar(parent, fr)}

    docs = []
    for doc in main_docs:
        docs.append({
            "reference": scalar(doc, "BICAM_SDOCNAME"),
            "number": scalar(doc, "DOCNR"),
            "sequence": scalar(doc, "MAIN_VOLGNR"),
            "legislature": scalar(doc, "LEGISL"),
            "session": scalar(doc, "SESSION"),
            "documentType": {"code": scalar(doc, "MAINDOC_TYPE/MAINDOC_TYPE_KODE"),
                             **bilingual(doc, "MAINDOC_TYPE/MAINDOC_TYPE_KODE_textN", "MAINDOC_TYPE/MAINDOC_TYPE_KODE_textF")},
            "dates": {role: date(doc, path) for role, path in (
                ("DEPOTDAT", "DEPOTDAT"), ("CONSID", "CONSID"),
                ("DISTRIBUTION_DATE", "DISTRIBUTION_DATE"),
                ("VOTE_DATE", "VOTE/VOTE_DATE"), ("DOCDATE", "MAIN_PDFDOC/DOCDATE"))},
            "voteType": {"code": scalar(doc, "VOTE/VOTE_TYPE/VOTE_TYPE_KOD"),
                         **bilingual(doc, "VOTE/VOTE_TYPE/VOTE_TYPE_NL", "VOTE/VOTE_TYPE/VOTE_TYPE_FR")},
        })
    committees = []
    for committee in root.findall("COMMISSIES/COMMISSIE"):
        committees.append({
            "nativeId": scalar(committee, "SLEUTEL"),
            "name": bilingual(committee, "COMMISSIE_NAAM/COMMISSIE_NAAM_textN", "COMMISSIE_NAAM/COMMISSIE_NAAM_textF"),
            "calendar": [{"code": scalar(event, "KALENDER_kode"),
                          **bilingual(event, "KALENDER_textN", "KALENDER_textF"),
                          "dateEvidence": date(event, "KALENDER_DATUM")}
                         for event in committee.findall("KALENDER")]
        })
    return {
        "reference": reference, "nativeId": native_id,
        "title": bilingual(root, "TITLE/TITLE_LONG/TITLE_LONG_textN", "TITLE/TITLE_LONG/TITLE_LONG_textF"),
        "situation": {"short": bilingual(root, "SITU/SITUK_textN", "SITU/SITUK_textF"),
                      "long": bilingual(root, "SITU/SITUS_textN", "SITU/SITUS_textF")},
        "mainDocuments": docs, "committees": committees,
        "publicationEvidence": {"gazetteDate": date(root, "PUBLIC/MONITEUR/MONITEUR_DATE"),
                                "lawDate": date(root, "PUBLIC/MONITEUR/LAWDAT"),
                                "gazetteNumber": scalar(root, "PUBLIC/MONITEUR/MONITEUR_nr")},
        "legalForce": "not_established", "coverage": "single_source_dossier",
        "rawSha256": hashlib.sha256(raw).hexdigest(),
    }
