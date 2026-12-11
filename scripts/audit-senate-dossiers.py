"""Bounded research audit of official Senate dossier metadata; no legal-force inference."""
import hashlib
import json
import re
import sys
import time
from datetime import datetime, timezone
from html.parser import HTMLParser
from urllib.parse import urlencode, urlsplit
from urllib.error import HTTPError, URLError
from urllib.request import Request, build_opener, HTTPRedirectHandler

ORIGIN = "https://www.senate.be/www/"
MAX_BYTES = 2 * 1024 * 1024
SAMPLES = ((8, 148), (8, 160), (7, 280))
LABELS = {"nl": ("Dossierfiche", "Nummer", "Titel", "Datum", "K."),
          "fr": ("Fiche du dossier", "Numéro", "Titre", "Date", "Ch.")}


def clean(value):
    return " ".join(value.split())


class Rows(HTMLParser):
    """Keep leaf table rows and visible text, not navigation/script markup."""
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.tables = []
        self.rows = []
        self.stack = []
        self.visible = []
        self.table_count = 0
        self.hidden = 0

    def handle_starttag(self, tag, attrs):
        if tag in ("script", "style"):
            self.hidden += 1
        if self.hidden:
            return
        if tag == "table":
            self.table_count += 1
            self.tables.append(self.table_count)
            if self.stack:
                self.stack[-1]["nested"] = True
        elif tag == "tr":
            self.stack.append({"table": self.tables[-1] if self.tables else None,
                               "cells": [], "cell": None, "nested": False})
        elif tag in ("td", "th") and self.stack:
            row = self.stack[-1]
            row["cell"] = []
            row["cells"].append(row["cell"])
        elif tag == "br" and self.stack and self.stack[-1]["cell"] is not None:
            self.stack[-1]["cell"].append(" ")

    def handle_endtag(self, tag):
        if tag in ("script", "style"):
            self.hidden = max(0, self.hidden - 1)
            return
        if self.hidden:
            return
        if tag in ("td", "th") and self.stack:
            self.stack[-1]["cell"] = None
        elif tag == "tr" and self.stack:
            row = self.stack.pop()
            if not row["nested"]:
                self.rows.append((row["table"], [clean("".join(c)) for c in row["cells"]]))
        elif tag == "table" and self.tables:
            self.tables.pop()

    def handle_data(self, data):
        if self.hidden:
            return
        self.visible.append(data)
        if self.stack and self.stack[-1]["cell"] is not None:
            self.stack[-1]["cell"].append(data)


def source_url(leg, number, language):
    if (leg, number) not in SAMPLES or language not in LABELS:
        raise ValueError("outside reviewed sample")
    return ORIGIN + "?" + urlencode({"LANG": language, "LEG": leg,
                                     "MIval": "dossier", "NR": number})


def normalize(raw, leg, number, language):
    if language not in LABELS or len(raw) > MAX_BYTES:
        raise ValueError("unsupported source shape")
    # The transport supplies the declared charset; strict decode is performed there.
    parser = Rows()
    parser.feed(raw)
    parser.close()
    label, *columns, chamber = LABELS[language]
    text = clean(" ".join(parser.visible))
    identity = re.compile(r"\bS\.\s*(\d+)-(\d+)\s*" + re.escape(label) +
                          r"(?:\s*" + re.escape(chamber) + r"\s*(\d+-\d+))?")
    headers = list(identity.finditer(text))
    if len(headers) != 1 or tuple(map(int, headers[0].groups()[:2])) != (leg, number):
        raise ValueError("missing, ambiguous or mismatched dossier heading")
    chamber_id = headers[0].group(3)
    starts = [i for i, (_, cells) in enumerate(parser.rows) if cells == columns]
    if len(starts) != 1:
        raise ValueError("missing or ambiguous document table")
    start = starts[0]
    table = parser.rows[start][0]
    records = {}
    pattern = re.compile(r"(\d+)-(\d+)/(\d+)")
    for current, cells in parser.rows[start + 1:]:
        if current != table:
            break
        if not any(cells):
            continue
        if cells[0] in ("Chronologie",):
            break
        match = pattern.fullmatch(cells[0])
        if not match or len(cells) != 3 or not cells[1]:
            raise ValueError("unrecognized document row")
        a, b, sub = map(int, match.groups())
        if ((a, b) != (leg, number) or sub <= 0 or
                cells[0] != f"{a}-{b}/{sub}" or cells[0] in records):
            raise ValueError("foreign or duplicate document identity")
        try:
            date = datetime.strptime(cells[2], "%d/%m/%Y").date().isoformat()
        except ValueError:
            raise ValueError("unrecognized document date") from None
        records[cells[0]] = date
    if not records:
        raise ValueError("no verified document rows")
    return {"dossier": f"{leg}-{number}", "language": language,
            "chamber_reference": chamber_id, "documents": records,
            "coverage": "observed_document_table_only", "legal_force": "not_assessed"}


def reconcile(nl, fr):
    if nl["dossier"] != fr["dossier"] or (nl["language"], fr["language"]) != ("nl", "fr"):
        raise ValueError("incompatible mirrors")
    a, b = nl["documents"], fr["documents"]
    common = a.keys() & b.keys()
    conflicts = sorted(k for k in common if a[k] != b[k])
    only_nl, only_fr = sorted(a.keys() - b.keys()), sorted(b.keys() - a.keys())
    chamber_match = nl["chamber_reference"] == fr["chamber_reference"]
    match = not (conflicts or only_nl or only_fr) and chamber_match
    return {"dossier": nl["dossier"], "mirror_agreement": match,
            "matching_document_ids": sorted(common - set(conflicts)),
            "matching_documents": {k: a[k] for k in sorted(common - set(conflicts))},
            "date_conflicts": conflicts, "only_nl": only_nl, "only_fr": only_fr,
            "publisher_chamber_reference": nl["chamber_reference"] if match else None,
            "chamber_reference_agreement": chamber_match,
            "legal_force": "not_assessed", "historical_completeness": "not_established"}



def corroborate_chamber(mirrors, cover):
    """Check a reviewed cover observation, not an automatically parsed PDF.

    A dossier cross-reference alone does not establish a document relation.
    Cover observations must explicitly distinguish joint document and transmission.
    No assumption about corresponding suffixes or legal effect.
    """
    senate = cover["senate_document"]
    chamber = cover["chamber_document"]
    relation = cover["relationship"]
    match = re.fullmatch(r"(\d+)K(\d{4})(\d{3})", chamber)
    url = urlsplit(cover["source_url"])
    if not match or relation not in ("joint_document", "transmitted_to_chamber"):
        raise ValueError("invalid reviewed cover evidence")
    leg, number, suffix = match.groups()
    path = re.fullmatch(r"/(?:doc/)?flwb/pdf/(\d+)/(\d+)/([0-9]+K[0-9]+)\.pdf",
                        url.path, re.IGNORECASE)
    if (url.scheme != "https" or url.netloc != "www.dekamer.be" or
            url.query or url.fragment or not path or
            path.groups()[:2] != (leg, number) or path.group(3).upper() != chamber or
            cover["page"] != 1 or int(number) == 0 or int(suffix) == 0):
        raise ValueError("unscoped cover citation")
    expected = f"{int(leg)}-{int(number)}"
    if (not mirrors["mirror_agreement"] or mirrors["publisher_chamber_reference"] != expected or
            mirrors["matching_documents"].get(senate) != cover["date"] or
            senate.rsplit("/", 1)[0] != mirrors["dossier"]):
        return {"state": "not_corroborated", "legal_force": "not_assessed"}
    return {"state": "reviewed_cover_corroborated",
            "senate_document": senate, "chamber_document": chamber,
            "relationship": relation, "source_url": cover["source_url"], "page": 1,
            "date": cover["date"], "legal_force": "not_assessed",
            "text_equivalence": "not_assessed"}


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def fetch(leg, number, language):
    url = source_url(leg, number, language)
    opener = build_opener(NoRedirect())
    with opener.open(Request(url, headers={"User-Agent": "BelgiumDataDesk research audit/1.0",
                                          "Accept": "text/html"}), timeout=12) as response:
        if response.status != 200 or response.headers.get_content_type() != "text/html":
            raise ValueError("unexpected response type")
        raw = response.read(MAX_BYTES + 1)
        if len(raw) > MAX_BYTES:
            raise ValueError("response exceeds bound")
        charset = response.headers.get_content_charset() or "utf-8"
    normalized = normalize(raw.decode(charset, errors="strict"), leg, number, language)
    return normalized, {"url": url, "sha256": hashlib.sha256(raw).hexdigest(),
                        "bytes": len(raw), "charset": charset,
                        "observed_at": datetime.now(timezone.utc).isoformat()}


def main():
    report = []
    failed = False
    blocked = False
    for leg, number in SAMPLES:
        mirrors = {}
        evidence = {}
        errors = {}
        for language in LABELS:
            if blocked:
                errors[language] = {"kind": "skipped_after_access_refusal"}
                continue
            try:
                mirrors[language], evidence[language] = fetch(leg, number, language)
            except HTTPError as error:
                errors[language] = {"kind": "http", "status": error.code}
                error.close()
                # Do not retry refusals or throttling against the same publisher.
                blocked = error.code in (401, 403, 429)
                failed = True
            except URLError:
                errors[language] = {"kind": "transport"}
                failed = True
            except (ValueError, UnicodeError, LookupError) as error:
                # Only locally authored validation errors are safe to log.
                errors[language] = {"kind": "validation", "type": type(error).__name__}
                failed = True
            except (OSError, TimeoutError):
                errors[language] = {"kind": "transport"}
                failed = True
            time.sleep(0.5)
        entry = {"dossier": f"{leg}-{number}", "sources": evidence, "errors": errors,
                 "observed": mirrors, "rights": "not_reviewed"}
        if len(mirrors) == 2:
            entry["reconciliation"] = reconcile(mirrors["nl"], mirrors["fr"])
            failed |= not entry["reconciliation"]["mirror_agreement"]
        report.append(entry)
    print(json.dumps({"sample_only": True, "dossiers": report}, ensure_ascii=False))
    return int(failed)


if __name__ == "__main__":
    sys.exit(main())
