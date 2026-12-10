#!/usr/bin/env python3
"""Bounded research audit of official Senate dossier pages; no raw HTML retention."""
import argparse
from datetime import datetime, timezone
from hashlib import sha256
from html.parser import HTMLParser
from pathlib import Path
import json
import re
from urllib.parse import parse_qs, urlencode, urljoin, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener
from urllib.error import HTTPError

ORIGIN = "https://www.senate.be"
MAX_BYTES = 2 * 1024 * 1024
CONTROLS = ((8, 31), (8, 127), (8, 223))
LANGUAGES = ("nl", "fr")
HEADINGS = {"nl": ("Dossierfiche", "Nummer", "Titel", "Datum"),
            "fr": ("Fiche du dossier", "Numéro", "Titre", "Date")}
REF = r"[1-9][0-9]{0,2}-[1-9][0-9]{0,6}"
DOC = re.compile(r"(?:(K|Ch|Chambre)\.\s*)?(" + REF + r")/([0-9]{1,6})", re.I)


def clean(value):
    return " ".join(value.split())


def dossier_url(leg, nr, lang):
    if (leg, nr) not in CONTROLS or lang not in LANGUAGES:
        raise ValueError("outside reviewed sample")
    return ORIGIN + "/www/?" + urlencode({"LANG": lang, "LEG": leg, "MIval": "/dossier", "NR": nr}, safe="/")


def same_dossier_redirect(old, new):
    a, b = urlsplit(old), urlsplit(new)
    if b.scheme != "https" or b.netloc not in ("www.senate.be", "senate.be") or b.path != "/www/" or b.fragment:
        return False
    original = parse_qs(a.query, keep_blank_values=True)
    target = parse_qs(b.query, keep_blank_values=True)
    # The publisher exposes both /dossier and dossier. No new query parameters.
    for q in (original, target):
        if q.get("MIval") == ["dossier"]:
            q["MIval"] = ["/dossier"]
    return original == target


class CanonicalRedirect(HTTPRedirectHandler):
    max_redirections = 2
    max_repeats = 1

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        if not same_dossier_redirect(req.full_url, newurl):
            return None
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def download(url):
    with build_opener(CanonicalRedirect()).open(
        Request(url, headers={"User-Agent": "BelgiumDataDesk legislative research/1",
                              "Accept": "text/html", "Accept-Encoding": "identity"}),
        timeout=20,
    ) as response:
        if response.status != 200 or response.headers.get_content_type() != "text/html":
            raise ValueError("unexpected response")
        raw = response.read(MAX_BYTES + 1)
        if not raw or len(raw) > MAX_BYTES:
            raise ValueError("response size outside budget")
        charset = response.headers.get_content_charset()
        if not charset:
            match = re.search(rb'charset\s*=\s*["\']?([a-zA-Z0-9_-]+)', raw[:4096], re.I)
            charset = match[1].decode("ascii") if match else "utf-8"
        if charset.lower() not in ("utf-8", "utf8", "iso-8859-1", "windows-1252"):
            raise ValueError("unreviewed encoding")
        return raw, raw.decode(charset, errors="strict")


class Tables(HTMLParser):
    """Collect leaf table rows, cell text and anchors, not full-page prose."""
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.stack = []
        self.table_stack = []
        self.next_table = 0
        self.rows = []
        self.visible = []
        self.hidden = 0

    def handle_starttag(self, tag, attrs):
        if tag in ("script", "style"):
            self.hidden += 1
        if self.hidden:
            return
        if tag == "table":
            self.next_table += 1
            self.table_stack.append(self.next_table)
        elif tag == "tr":
            if self.stack:
                self.stack[-1]["nested"] = True
            self.stack.append({"cells": [], "cell": None, "anchor": None, "nested": False,
                               "table": self.table_stack[-1] if self.table_stack else None})
        elif self.stack:
            row = self.stack[-1]
            if tag in ("td", "th"):
                cell = {"parts": [], "links": []}
                row["cells"].append(cell)
                row["cell"] = cell
                row["anchor"] = None
            elif tag == "a" and row["cell"] is not None:
                link = {"href": dict(attrs).get("href", ""), "parts": []}
                row["cell"]["links"].append(link)
                row["anchor"] = link
            elif tag == "br" and row["cell"] is not None:
                row["cell"]["parts"].append(" ")

    def handle_endtag(self, tag):
        if tag in ("script", "style") and self.hidden:
            self.hidden -= 1
        if self.hidden:
            return
        if tag == "table" and self.table_stack:
            self.table_stack.pop()
        if not self.stack:
            return
        row = self.stack[-1]
        if tag == "tr":
            self.stack.pop()
            if not row["nested"] and row["cells"]:
                self.rows.append((row["table"], row["cells"]))
        elif tag in ("td", "th"):
            row["cell"] = None
            row["anchor"] = None
        elif tag == "a":
            row["anchor"] = None

    def handle_data(self, data):
        if self.hidden:
            return
        self.visible.append(data)
        if self.stack and self.stack[-1]["cell"] is not None:
            row = self.stack[-1]
            row["cell"]["parts"].append(data)
            if row["anchor"] is not None:
                row["anchor"]["parts"].append(data)


def pdf_identity(href):
    """Accept only the observed first-party PDF identifier shape, never fetch a link."""
    u = urlsplit(urljoin(ORIGIN + "/www/", href))
    if (u.scheme, u.netloc, u.path) not in (
        ("https", "www.senate.be", "/www/webdriver"),
        ("https", "www.senate.be", "/www/"),
        ("https", "senate.be", "/www/webdriver"),
        ("https", "senate.be", "/www/"),
    ) or u.fragment:
        return None
    q = parse_qs(u.query, keep_blank_values=True)
    expected = {"MIcolObj": ["pdf"], "MInamObj": ["pdfid"], "MItabObj": ["pdf"],
                "MItypeObj": ["application/pdf"]}
    if set(q) != set(expected) | {"MIvalObj"} or any(q.get(k) != v for k, v in expected.items()):
        return None
    v = q["MIvalObj"]
    return v[0] if len(v) == 1 and re.fullmatch(r"[1-9][0-9]{0,15}", v[0]) else None


def calendar_date(value):
    if not re.fullmatch(r"[0-9]{1,2}/[0-9]{1,2}/[0-9]{4}", value):
        raise ValueError("unexpected document date")
    return datetime.strptime(value, "%d/%m/%Y").date().isoformat()


def parse_dossier(html, leg, nr, lang):
    url = dossier_url(leg, nr, lang)
    parser = Tables()
    parser.feed(html)
    parser.close()
    ref = f"{leg}-{nr}"
    heading, *columns = HEADINGS[lang]
    text = clean(" ".join(parser.visible))
    pattern = r"(?<!\w)S\.\s*(" + REF + r")\s*" + re.escape(heading) + r"(?:\s*(?:K|Ch)\.\s*(" + REF + r"))?"
    matches = re.findall(pattern, text, re.I)
    if len(matches) != 1 or matches[0][0] != ref:
        raise ValueError("dossier heading identity not corroborated")
    chamber = matches[0][1] or None
    documents = {}
    document_table = None
    for table_id, row in parser.rows:
        cells = [clean("".join(c["parts"])) for c in row]
        if cells == columns:
            if document_table is not None or table_id is None:
                raise ValueError("multiple document headings")
            document_table = table_id
            continue
        if document_table is None or table_id != document_table or len(cells) != 3:
            continue
        m = DOC.fullmatch(cells[0])
        if not m:
            continue
        prefix, parent, suffix = m.groups()
        owner = "chamber" if prefix else "senate"
        if parent != (chamber if prefix else ref):
            raise ValueError("document reference outside heading identity")
        if not cells[1] or len(cells[1]) > 500:
            raise ValueError("unrecognized document label")
        key = owner + ":" + parent + "/" + suffix
        if key in documents:
            raise ValueError("duplicate document reference")
        ids = sorted({v for a in row[0]["links"]
                      if clean("".join(a["parts"])) in (cells[0], parent + "/" + suffix)
                      if (v := pdf_identity(a["href"])) is not None})
        if len(ids) > 1:
            raise ValueError("conflicting publisher PDF identifiers")
        documents[key] = {"reference": parent + "/" + suffix, "institution": owner,
                          "sourceDate": calendar_date(cells[2]),
                          "publisherPdfId": ids[0] if ids else None}
    if document_table is None or not documents or not any(d["institution"] == "senate" for d in documents.values()):
        raise ValueError("document table not corroborated")
    # Count dated rows referencing listed documents. Never expose free-text names,
    # interpret vote outcomes, or infer events from a mere reference.
    linked_rows = 0
    for table_id, row in parser.rows:
        if table_id == document_table:
            continue
        cells = [clean("".join(c["parts"])) for c in row]
        if len(cells) < 4:
            continue
        try:
            calendar_date(cells[0])
        except ValueError:
            continue
        if any(re.search(r"(?<![0-9])" + re.escape(d["reference"]) + r"(?![0-9])",
                         " ".join(cells[1:])) for d in documents.values()):
            linked_rows += 1
    return {"sourceUrl": url, "sourceLanguage": lang, "senateReference": ref,
            "reportedChamberReference": chamber, "documents": documents,
            "datedRowsMentioningListedDocuments": linked_rows,
            "legalForceEstablished": False, "reuseCleared": False}


def compare_languages(nl, fr):
    if nl["senateReference"] != fr["senateReference"]:
        raise ValueError("different dossier identities")
    a, b = nl["documents"], fr["documents"]
    common = a.keys() & b.keys()
    date_conflicts = sorted(k for k in common if a[k]["sourceDate"] != b[k]["sourceDate"])
    pdf_conflicts = sorted(k for k in common if a[k]["publisherPdfId"] and b[k]["publisherPdfId"]
                           and a[k]["publisherPdfId"] != b[k]["publisherPdfId"])
    pdf_missing = sorted(k for k in common if not a[k]["publisherPdfId"] or not b[k]["publisherPdfId"])
    pdf_confirmed = sorted(k for k in common if a[k]["publisherPdfId"] and a[k]["publisherPdfId"] == b[k]["publisherPdfId"])
    return {"pdfEvidenceMissing": pdf_missing, "pdfEvidenceConfirmed": pdf_confirmed,
            "sameReportedChamberReference": nl["reportedChamberReference"] == fr["reportedChamberReference"],
            "onlyNl": sorted(a.keys() - b.keys()), "onlyFr": sorted(b.keys() - a.keys()),
            "dateConflicts": date_conflicts, "pdfIdConflicts": pdf_conflicts,
            "commonDocumentCount": len(common)}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--live", action="store_true")
    mode.add_argument("--file", type=Path, help="Privately held, authorized HTML capture")
    parser.add_argument("--reference", choices=[f"{l}-{n}" for l, n in CONTROLS])
    parser.add_argument("--language", choices=LANGUAGES)
    parser.add_argument("--encoding", choices=("utf-8", "iso-8859-1", "windows-1252"), default="utf-8")
    args = parser.parse_args()
    if args.file:
        if not args.reference or not args.language:
            parser.error("--file requires --reference and --language")
        leg, nr = map(int, args.reference.split("-"))
        try:
            with args.file.open("rb") as stream:
                raw = stream.read(MAX_BYTES + 1)
            if not raw or len(raw) > MAX_BYTES:
                raise ValueError("invalid capture size")
            evidence = parse_dossier(raw.decode(args.encoding, errors="strict"), leg, nr, args.language)
            evidence.update(rawSha256=sha256(raw).hexdigest(), bytes=len(raw),
                            evidenceMode="private_capture_replay", observedAt=None,
                            replayedAt=datetime.now(timezone.utc).isoformat())
            print(json.dumps(evidence, sort_keys=True))
            return 0
        except (OSError, ValueError) as exc:
            print(json.dumps({"evidenceMode": "private_capture_replay", "errorType": type(exc).__name__}))
            return 1
    if args.reference or args.language or args.encoding != "utf-8":
        parser.error("capture options require --file")
    failed = False
    for leg, nr in CONTROLS:
        results = {}
        for lang in LANGUAGES:
            url = dossier_url(leg, nr, lang)
            try:
                raw, html = download(url)
                evidence = parse_dossier(html, leg, nr, lang)
                evidence.update(rawSha256=sha256(raw).hexdigest(), bytes=len(raw),
                                observedAt=datetime.now(timezone.utc).isoformat())
                results[lang] = evidence
                print(json.dumps(evidence, sort_keys=True), flush=True)
            except Exception as exc:
                # Do not echo HTML, response bodies, or unreviewed content.
                error = {"sourceUrl": url, "errorType": type(exc).__name__}
                if isinstance(exc, HTTPError):
                    error["httpStatus"] = exc.code
                elif isinstance(exc, ValueError):
                    error["validationFailure"] = str(exc) if str(exc) in (
                        "dossier heading identity not corroborated", "document table not corroborated",
                        "multiple document headings", "document reference outside heading identity",
                        "duplicate document reference", "conflicting publisher PDF identifiers",
                        "unrecognized encoding", "unexpected response", "response size outside budget",
                        "unexpected document date", "unrecognized document label") else "other validation failure"
                print(json.dumps(error), flush=True)
                # A refusal or rate limit is a source-access gate, not a retry target.
                if isinstance(exc, HTTPError) and exc.code in (401, 403, 429):
                    return 1
                failed = True
        if len(results) == 2:
            comparison = compare_languages(results["nl"], results["fr"])
            print(json.dumps({"senateReference": f"{leg}-{nr}", "comparison": comparison}), flush=True)
            if (not comparison["sameReportedChamberReference"] or any(
                comparison[k] for k in ("onlyNl", "onlyFr", "dateConflicts", "pdfIdConflicts")
            )):
                failed = True
    return 1 if failed else 0


if __name__ == "__main__":
    raise SystemExit(main())
