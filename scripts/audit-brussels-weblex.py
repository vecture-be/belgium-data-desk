#!/usr/bin/env python3
"""Bounded Weblex evidence probe, deliberately not a legal-status adapter."""
import argparse
import hashlib
import json
import re
import sys
import subprocess
import tempfile
from pathlib import Path
from urllib.error import HTTPError
from datetime import datetime, timezone
from html.parser import HTMLParser
from urllib.parse import parse_qs, urlencode, urljoin, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

ORIGIN = "https://www.parlement.brussels"
DETAIL = "/weblex-doc-det/"
MAX_BYTES = 2 * 1024 * 1024
MAX_LINKS = 5000
SCOPE = {"1": ("brussels-regional-parliament", "A", "crb"),
         "2": ("joint-community-commission", "B", "arccc")}
# Published independent reference controls; never pass the expected reference as
# montitre, since a reflected request title is not independent page evidence.
CONTROLS = [
    ("1", "PC791", "A-380/1-2020/2021"),
    ("2", "LB961", "B-45/1-2020/2021"),
    ("2", "LB871", "B-145/1-2018/2019"),
    ("1", "QB281", "A-808/1-2023/2024"),
]
REF = re.compile(r"(?<![\w-])([AB])\s*[-–]\s*([1-9][0-9]{0,5})\s*/\s*([1-9][0-9]{0,3})\s*[-–]\s*(20[0-9]{2}|[0-9]{2})\s*[/–-]\s*(20[0-9]{2}|[0-9]{2})(?![\w/])")
DOCUMENT_CONTROLS = [
    ("https://weblex.brussels/data/crb/doc/2024-25/152061/images.pdf", "A-129/1-2024/2025", "A-129/1-2024/2025"),
    ("https://weblex.brussels/data/crb/doc/2024-25/152154/images.pdf", "A-129/2-2024/2025", "A-129/1-2024/2025"),
    ("https://weblex.brussels/data/crb/doc/2024-25/152372/images.pdf", "A-138/4-2024/2025", "A-138/1-2024/2025"),
]
MAX_PDF_BYTES = 8 * 1024 * 1024
MAX_EXTRACT_BYTES = 256 * 1024
PDF = re.compile(r"/data/(crb|arccc)/doc/(20[0-9]{2})-([0-9]{2})/([0-9]{1,12})/images\.pdf", re.I)


def references(text):
    """Only explicit numbered documents with an adjacent academic year."""
    result = set()
    for prefix, number, part, first, last in REF.findall(text):
        start, end = int(first), int(last)
        start = start + 2000 if start < 100 else start
        end = end + 2000 if end < 100 else end
        if end == start + 1:
            result.add(f"{prefix}-{number}/{part}-{start}/{end}")
    return sorted(result)


def detail_url(base, code, lang):
    if base not in SCOPE or not re.fullmatch(r"[A-Z]{2}[0-9]{1,8}", code) or lang not in ("nl", "fr"):
        raise ValueError("invalid bounded dossier selector")
    return ORIGIN + DETAIL + "?" + urlencode({"moncode": code, "base": base, "taal": lang})


def matches_detail(url, base, code, lang=None):
    p = urlsplit(url)
    q = parse_qs(p.query, keep_blank_values=True)
    return (p.scheme == "https" and p.netloc in ("www.parlement.brussels", "parlement.brussels")
            and p.path.rstrip("/") == DETAIL.rstrip("/") and not p.fragment
            and q.get("base") == [base] and q.get("moncode") == [code]
            and not any(q.get("montitre", []))
            and (lang is None or q.get("taal") == [lang]))


class Page(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.hidden = []
        self.text = []
        self.links = []
        self.anchor = None

    def handle_starttag(self, tag, attrs):
        if tag in ("head", "script", "style", "template", "noscript"):
            self.hidden.append(tag)
        if self.hidden:
            return
        if tag == "a":
            hrefs = [v for k, v in attrs if k == "href" and v]
            self.anchor = (hrefs[0], []) if len(hrefs) == 1 else None
        elif tag in ("div", "p", "br", "tr", "li", "td", "th", "h1", "h2", "h3"):
            self.text.append(" ")

    def handle_endtag(self, tag):
        if self.hidden:
            if tag == self.hidden[-1]:
                self.hidden.pop()
            return
        if tag == "a" and self.anchor:
            if len(self.links) >= MAX_LINKS:
                raise ValueError("link budget exceeded")
            self.links.append((self.anchor[0], " ".join(self.anchor[1])))
            self.anchor = None

    def handle_data(self, data):
        if not self.hidden:
            self.text.append(data)
            if self.anchor:
                self.anchor[1].append(data)


def document_link(href, page_url):
    p = urlsplit(urljoin(page_url, href))
    if (p.scheme not in ("https", "http") or p.netloc.lower() not in
            ("weblex.brussels", "www.weblex.brussels", "weblex.irisnet.be", "www.weblex.irisnet.be")
            or p.query or p.fragment):
        return None
    m = PDF.fullmatch(p.path)
    if not m:
        return None
    institution, year, end, native_id = m.groups()
    if int(end) != (int(year) + 1) % 100:
        return None
    return (institution.lower(), year + "-" + end, native_id)


def inspect_html(raw, url, base, code, expected, charset="utf-8"):
    if len(raw) > MAX_BYTES or not matches_detail(url, base, code):
        raise ValueError("response identity or size invalid")
    if charset.lower() not in ("utf-8", "utf8", "iso-8859-1", "windows-1252"):
        raise ValueError("unreviewed response charset")
    page = Page()
    page.feed(raw.decode(charset, errors="strict"))
    page.close()
    refs = references(" ".join(page.text))
    same_scope, other_scope = set(), set()
    explicit_links = set()
    for href, label in page.links:
        identity = document_link(href, url)
        if identity:
            (same_scope if identity[0] == SCOPE[base][2] else other_scope).add(identity)
            for ref in references(label):
                # Co-occurrence in the anchor is an observation, not a verified
                # dossier-document relation. Never assign a title-only match.
                explicit_links.add((identity, ref))
    return {
        "requested_identity": {"institution": SCOPE[base][0], "base": base, "code": code},
        "expected_reference": expected,
        "reference_observed": expected in refs,
        "observed_reference_count": len(refs),
        "other_scope_reference_count": sum(not x.startswith(SCOPE[base][1] + "-") for x in refs),
        "same_scope_document_link_count": len(same_scope),
        "other_scope_document_link_count": len(other_scope),
        "same_scope_document_identities": [list(x) for x in sorted(same_scope)[:50]],
        "document_identities_truncated": len(same_scope) > 50,
        "explicit_anchor_reference_count": len(explicit_links),
        "sha256": hashlib.sha256(raw).hexdigest(),
        "bytes": len(raw),
        "coverage": "bounded_reference_control_only",
        "dossier_identity_verified": False,
        "legal_force": "not_assessed",
    }


class SameDetailRedirect(HTTPRedirectHandler):
    def __init__(self, base, code, lang):
        self.base, self.code, self.lang = base, code, lang

    def redirect_request(self, req, fp, status, msg, headers, newurl):
        if not matches_detail(newurl, self.base, self.code, self.lang):
            raise ValueError("unexpected redirect")
        return super().redirect_request(req, fp, status, msg, headers, newurl)


def probe(base, code, expected, lang):
    url = detail_url(base, code, lang)
    result = {"base": base, "code": code, "language": lang, "url": url,
              "observed_at": datetime.now(timezone.utc).isoformat()}
    try:
        opener = build_opener(SameDetailRedirect(base, code, lang))
        req = Request(url, headers={"Accept": "text/html", "User-Agent": "BelgiumDataDesk-source-audit/1.0"})
        with opener.open(req, timeout=15) as response:
            if response.status != 200 or response.headers.get_content_type() != "text/html":
                raise ValueError("unexpected response type")
            if not matches_detail(response.geturl(), base, code, lang):
                raise ValueError("unexpected final identity or language selector")
            raw = response.read(MAX_BYTES + 1)
            evidence = inspect_html(raw, response.geturl(), base, code, expected,
                                    response.headers.get_content_charset() or "utf-8")
        return {**result, "state": "reference_observed" if evidence["reference_observed"] else "reference_unconfirmed",
                **evidence}
    except Exception as exc:
        # No HTML, exception URLs, personal names or raw payloads are logged.
        return {**result, "state": "source_unverified", "error_type": type(exc).__name__,
                **({"http_status": exc.code} if isinstance(exc, HTTPError) else {})}


def summarize(rows):
    by_key = {(r["base"], r["code"], r["language"]): r for r in rows}
    pairs = []
    for base, code, expected in CONTROLS:
        fr = by_key.get((base, code, "fr"), {})
        nl = by_key.get((base, code, "nl"), {})
        both = fr.get("reference_observed") is True and nl.get("reference_observed") is True
        pairs.append({"base": base, "code": code, "reference": expected,
                      "both_requested_language_views_observed": both,
                      "document_link_sets_equal": (
                          fr["same_scope_document_identities"] == nl["same_scope_document_identities"]
                          if both and fr["same_scope_document_identities"] and nl["same_scope_document_identities"]
                          and not fr["document_identities_truncated"] and not nl["document_identities_truncated"]
                          else None)})
    return {"controls": pairs, "attempts": len(rows),
            "observed": sum(r.get("reference_observed") is True for r in rows),
            "source_identity_promotable": False}



def cover_evidence(text, expected_document, expected_dossier):
    lines = [line.strip() for line in text.splitlines() if line.strip()]
    header_refs = references(" ".join(lines[:10]))
    # Only references following an explicit publisher dossier label on the same
    # physical line are considered. No fuzzy title or number-only linkage.
    label = re.compile(r"Fiche\s+(?:du\s+dossier|van\s+het\s+dossier)\s*:", re.I)
    dossier_refs = set()
    for line in lines:
        matches = list(label.finditer(line))
        for i, match in enumerate(matches):
            end = matches[i + 1].start() if i + 1 < len(matches) else len(line)
            dossier_refs.update(references(line[match.end():end]))
    header_match = header_refs == [expected_document]
    dossier_match = sorted(dossier_refs) == [expected_dossier]
    return {"cover_document_reference_observed": header_match,
            "cover_dossier_reference_observed": dossier_match,
            "header_reference_count": len(header_refs),
            "dossier_reference_count": len(dossier_refs),
            "cover_reference_pair_observed": header_match and dossier_match,
            "legal_force": "not_assessed"}


def annotation_candidates(text, base):
    """First-page URL annotations are candidate links, not proven label targets."""
    found = set()
    for raw_url in re.findall(r"https?://[^\s]+", text):
        p = urlsplit(raw_url)
        if p.netloc not in ("www.parlement.brussels", "parlement.brussels") or p.path.rstrip("/") != DETAIL.rstrip("/"):
            continue
        q = parse_qs(p.query, keep_blank_values=True)
        codes = q.get("moncode", [])
        if (q.get("base") == [base] and len(codes) == 1
                and re.fullmatch(r"[A-Z]{2}[0-9]{1,8}", codes[0])):
            found.add(codes[0])
    return {"same_scope_dossier_annotation_count": len(found),
            "unique_dossier_annotation_code": next(iter(found)) if len(found) == 1 else None}


class SameDocumentRedirect(HTTPRedirectHandler):
    def __init__(self, identity):
        self.identity = identity

    def redirect_request(self, req, fp, status, msg, headers, newurl):
        if urlsplit(newurl).scheme != "https" or document_link(newurl, req.full_url) != self.identity:
            raise ValueError("unexpected document redirect")
        return super().redirect_request(req, fp, status, msg, headers, newurl)


def probe_document(url, expected_document, expected_dossier):
    result = {"url": url, "expected_document": expected_document, "expected_dossier": expected_dossier,
              "observed_at": datetime.now(timezone.utc).isoformat()}
    try:
        identity = document_link(url, url)
        if identity is None or urlsplit(url).scheme != "https":
            raise ValueError("unknown source document path")
        opener = build_opener(SameDocumentRedirect(identity))
        req = Request(url, headers={"Accept": "application/pdf", "User-Agent": "BelgiumDataDesk-source-audit/1.0"})
        with opener.open(req, timeout=20) as response:
            if (response.status != 200 or urlsplit(response.geturl()).scheme != "https"
                    or document_link(response.geturl(), url) != identity
                    or response.headers.get_content_type() not in ("application/pdf", "application/octet-stream")):
                raise ValueError("unexpected source document response")
            raw = response.read(MAX_PDF_BYTES + 1)
        if len(raw) > MAX_PDF_BYTES or not raw.startswith(b"%PDF-"):
            raise ValueError("unexpected PDF bytes")
        with tempfile.TemporaryDirectory() as work:
            pdf = Path(work) / "document.pdf"
            cover = Path(work) / "cover.txt"
            annotations = Path(work) / "annotations.txt"
            pdf.write_bytes(raw)
            subprocess.run(["pdftotext", "-f", "1", "-l", "1", "-layout", str(pdf), str(cover)],
                           check=True, timeout=15, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            with annotations.open("wb") as out:
                subprocess.run(["pdfinfo", "-f", "1", "-l", "1", "-url", str(pdf)],
                               check=True, timeout=15, stdout=out, stderr=subprocess.DEVNULL)
            if cover.stat().st_size > MAX_EXTRACT_BYTES or annotations.stat().st_size > MAX_EXTRACT_BYTES:
                raise ValueError("first-page extraction exceeds budget")
            evidence = cover_evidence(cover.read_text(encoding="utf-8"), expected_document, expected_dossier)
            base = "1" if identity[0] == "crb" else "2"
            links = annotation_candidates(annotations.read_text(encoding="utf-8"), base)
        return {**result, "state": "cover_reference_pair_observed" if evidence["cover_reference_pair_observed"] else "cover_reference_unconfirmed",
                "document_identity": list(identity), "bytes": len(raw), "sha256": hashlib.sha256(raw).hexdigest(),
                **evidence, **links}
    except Exception as exc:
        return {**result, "state": "source_unverified", "error_type": type(exc).__name__,
                **({"http_status": exc.code} if isinstance(exc, HTTPError) else {})}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--live", action="store_true")
    mode.add_argument("--documents", action="store_true")
    args = parser.parse_args()
    if args.documents:
        documents = [probe_document(*control) for control in DOCUMENT_CONTROLS]
        observed = sum(row.get("cover_reference_pair_observed") is True for row in documents)
        print(json.dumps({"documents": documents, "observed": observed, "attempts": len(documents),
                          "dossier_identity_promotable": False}, ensure_ascii=False, indent=2))
        return 0 if observed == len(documents) else 1
    rows = [probe(base, code, expected, lang) for base, code, expected in CONTROLS for lang in ("fr", "nl")]
    summary = summarize(rows)
    print(json.dumps({"results": rows, "summary": summary}, ensure_ascii=False, indent=2))
    # Transport success is not semantic evidence; require all controls.
    return 0 if summary["observed"] == len(rows) else 1


if __name__ == "__main__":
    sys.exit(main())
