#!/usr/bin/env python3
"""Bounded, transient COCOF research audit. No source corpus or production integration."""
import argparse
from datetime import datetime, timezone
from hashlib import sha256
from html.parser import HTMLParser
import json
import re
import sys
from urllib.error import HTTPError, URLError
from urllib.parse import urljoin, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

ORIGIN = "https://www.parlementfrancophone.brussels"
MAX_BYTES = 1024 * 1024
MAX_LINKS = 100
TIMEOUT = 15
BASE = ORIGIN + "/documents/"
PROPOSAL_21 = BASE + ("proposition-de-decret-et-ordonnances-conjoints-de-la-region-de-bruxelles-capitale-"
                     "la-commission-communautaire-commune-et-la-commission-communautaire-francaise-"
                     "instaurant-un-droit-a-l2019erreur-dans-les-demarches-administratives-en-region-bruxelloise")
MINUTES_16 = BASE + "compte-rendu-de-la-seance-pleniere-du-20-juin-2025"
BULLETIN = BASE + "commission-interparlementaire"
PROPOSAL_24 = BASE + ("proposition-de-decret-et-ordonnances-conjoints-de-la-region-de-bruxelles-capitale-"
                     "de-la-commission-communautaire-commune-et-de-la-commission-communautaire-francaise-"
                     "relative-a-l2019instauration-d2019un-cadre-legal-ainsi-qu2019a-l2019harmonisation-en")
REFERENCE = re.compile(r"([0-9]{1,6}) \(([0-9]{4})\s*[-–]\s*([0-9]{4})\)(?:\s*[-–]\s*N[°º]\s*([0-9]{1,4}))?")
SESSION = re.compile(r"([0-9]{4})\s*[-–]\s*([0-9]{4})")
LABELS = {"Type", "Session", "Numéro du document", "Auteurs", "Matières",
          "État en commission", "Document(s) associé(s)", "Date de dépôt"}
BLOCKS = {"address", "article", "aside", "blockquote", "dd", "div", "dl", "dt", "fieldset",
          "figcaption", "figure", "footer", "form", "h1", "h2", "h3", "h4", "h5", "h6",
          "header", "label", "li", "main", "nav", "ol", "p", "section", "table", "td", "th", "tr", "ul", "br"}
HEADINGS = {"h2", "h3", "h4", "h5", "h6"}
SKIP = {"script", "style", "noscript", "template"}


def clean(value):
    return " ".join(value.split())


def document_url(value, current=BASE):
    """Only whole-page links in this official document namespace."""
    if not isinstance(value, str) or not value or len(value) > 1024 or any(c.isspace() for c in value):
        raise ValueError("invalid document URL")
    parts = urlsplit(urljoin(current, value))
    if (parts.scheme != "https" or parts.netloc != "www.parlementfrancophone.brussels"
            or parts.query or parts.fragment
            or not re.fullmatch(r"/documents/[a-z0-9][a-z0-9-]{0,500}", parts.path)
            or parts.path == "/documents/documents-parlementaires"):
        raise ValueError("not a COCOF document detail URL")
    return ORIGIN + parts.path


def session(value):
    match = SESSION.fullmatch(value)
    if not match or int(match[2]) != int(match[1]) + 1:
        raise ValueError("invalid source session")
    return match[1] + "-" + match[2]


def reference(value, expected_session=None):
    match = REFERENCE.fullmatch(value)
    if not match:
        raise ValueError("unrecognized document number")
    actual = session(match[2] + "-" + match[3])
    if expected_session and actual != expected_session:
        raise ValueError("document number/session conflict")
    return {"number": match[1], "session": actual, "part": match[4]}


class DetailParser(HTMLParser):
    """Extract only metadata blocks and heading links, not author or narrative text."""
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.runs = []
        self.pending = []
        self.skip = []
        self.in_document = False
        self.title_count = 0
        self.in_title = False
        self.associations = False
        self.finished = False
        self.heading = None
        self.anchor = None
        self.links = []

    def flush(self):
        value = clean("".join(self.pending))
        self.pending = []
        if not value:
            return
        if value == "Document(s) associé(s)":
            self.associations = True
        if value.startswith("Mis à jour le ") or value == "Partager":
            self.finished = True
        if self.in_document and not self.associations and not self.finished:
            self.runs.append(value)
        if len(self.runs) > 500:
            raise ValueError("metadata block limit exceeded")

    def handle_starttag(self, tag, attrs):
        if tag in SKIP:
            self.skip.append(tag)
            return
        if self.skip or self.finished:
            return
        if tag in BLOCKS:
            self.flush()
        if tag == "h1":
            self.title_count += 1
            self.in_title = True
            return
        if not self.in_document:
            return
        if tag == "footer":
            self.finished = True
            return
        if tag in HEADINGS and self.associations:
            self.heading = tag
        if tag == "a" and self.associations:
            href = dict(attrs).get("href")
            if href:
                self.anchor = {"href": href, "text": [], "heading": self.heading is not None}
        if self.anchor is not None and tag in HEADINGS:
            self.anchor["heading"] = True

    def handle_endtag(self, tag):
        if self.skip:
            if tag == self.skip[-1]:
                self.skip.pop()
            return
        if self.finished:
            return
        if tag == "h1":
            self.pending = []
            self.in_title = False
            self.in_document = True
            return
        if tag in BLOCKS:
            self.flush()
        if tag == "a" and self.anchor is not None:
            a = self.anchor
            self.anchor = None
            if a["heading"]:
                self.links.append((a["href"], clean("".join(a["text"]))))
                if len(self.links) > MAX_LINKS:
                    raise ValueError("associated heading link limit exceeded")
        if tag == self.heading:
            self.heading = None

    def handle_data(self, data):
        if not self.skip and self.in_document and not self.in_title and not self.finished:
            self.pending.append(data)
            if self.anchor is not None:
                self.anchor["text"].append(data)


def extract_fields(runs):
    # Labels can be in separate blocks or rendered as "Label: value".
    fields = {}
    active = None
    for value in runs:
        found = next((label for label in LABELS if value == label or value.startswith(label + ":")), None)
        if found:
            active = found
            rest = clean(value[len(found):].lstrip(":"))
            if rest and active in {"Type", "Session", "Numéro du document"}:
                fields.setdefault(active, []).append(rest)
                active = None
            continue
        if active in {"Type", "Session", "Numéro du document"}:
            fields.setdefault(active, []).append(value)
        active = None
    for key, values in fields.items():
        if len(set(values)) != 1:
            raise ValueError("conflicting metadata label: " + key)
    return {key: values[0] for key, values in fields.items()}


def parse_detail(raw, url, *, observed_at=None):
    url = document_url(url)
    if not isinstance(raw, bytes) or len(raw) > MAX_BYTES or not raw:
        raise ValueError("invalid HTML size")
    parser = DetailParser()
    parser.feed(raw.decode("utf-8-sig", errors="strict"))
    parser.close()
    parser.flush()
    if parser.title_count != 1:
        raise ValueError("expected one document heading")
    fields = extract_fields(parser.runs)
    if not fields.get("Type") or not fields.get("Session"):
        raise ValueError("missing document type or session")
    source_session = session(fields["Session"])
    number = fields.get("Numéro du document")
    ref = reference(number, source_session) if number else None
    links = {}
    claims_by_target = {}
    unnumbered = rejected = 0
    for href, label in parser.links:
        try:
            target = document_url(href, url)
        except ValueError:
            rejected += 1
            continue
        if target == url:
            rejected += 1
            continue
        # A heading must explicitly contain a numbered reference; no
        # guess from title, slug, session-only label or related body text.
        match = re.fullmatch(r"(.+?)\s*[-–]\s*(" + REFERENCE.pattern + ")", label)
        if not match:
            unnumbered += 1
            continue
        try:
            target_ref = reference(match[2])
        except ValueError:
            rejected += 1
            continue

        key = (target, match[1], target_ref["session"], target_ref["number"], target_ref["part"])
        if key not in links:
            links[key] = {"url": target, "type": match[1], "reference": target_ref, "occurrences": 0}
            claims_by_target.setdefault(target, set()).add(key)
        links[key]["occurrences"] += 1
    conflicting_targets = [target for target, claims in claims_by_target.items() if len(claims) > 1]
    return {"url": url, "type": fields["Type"], "session": source_session,
            "reference": ref, "referenceState": "observed" if ref else "not_displayed",
            "numberedAssociations": list(links.values()), "conflictingAssociationTargets": conflicting_targets,
            "observedAt": observed_at, "unnumberedAssociationOccurrences": unnumbered,
            "rejectedAssociationOccurrences": rejected, "sha256": sha256(raw).hexdigest(),
            "legalForce": "not_established", "historicalCoverage": "not_established",
            "rights": "commercial_reuse_requires_permission"}


def corroborate(record, target):
    """Compare actual destination reference and type, without inferring an event or legal relation."""
    edges = [edge for edge in record["numberedAssociations"] if edge["url"] == target["url"]]
    if not edges:
        return "not_observed"
    if len(edges) > 1:
        return "conflicting_claims"
    if target["reference"] is None:
        return "target_reference_not_displayed"
    edge = edges[0]
    return "matched" if (edge["reference"] == target["reference"] and
                         edge["type"] == target["type"]) else "conflicting"


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def fetch(url):
    url = document_url(url)
    opener = build_opener(NoRedirect())
    request = Request(url, headers={"User-Agent": "BelgiumDataDesk-ResearchAudit/1.0", "Accept": "text/html"})
    with opener.open(request, timeout=TIMEOUT) as response:
        if response.status != 200 or response.headers.get_content_type() != "text/html":
            raise ValueError("unexpected source response")
        raw = response.read(MAX_BYTES + 1)
    if len(raw) > MAX_BYTES:
        raise ValueError("source body limit exceeded")
    return raw


CONTROL_URLS = (PROPOSAL_21, MINUTES_16, BULLETIN, PROPOSAL_24)
EXPECTED = {
    PROPOSAL_21: ("Proposition", "2024-2025", "21", "1"),
    MINUTES_16: ("Compte rendu de séance et commission plénière", "2024-2025", "16", None),
    BULLETIN: ("Bulletin des Travaux", "2025-2026", None, None),
    PROPOSAL_24: ("Proposition", "2024-2025", "24", "1"),
}
EXPECTED_PAIRS = ((PROPOSAL_21, MINUTES_16), (MINUTES_16, PROPOSAL_21), (BULLETIN, PROPOSAL_24))


def expected_reference(url):
    kind, period, number, part = EXPECTED[url]
    return {"number": number, "session": period, "part": part} if number else None


def verify(records, *, planned=CONTROL_URLS):
    """Distinguish verified controls, unobserved destinations and missing planned pages."""
    if set(planned) - set(CONTROL_URLS) or set(records) - set(planned):
        raise ValueError("unexpected control scope")
    for url, record in records.items():
        kind, period, _, _ = EXPECTED[url]
        if (record["type"] != kind or record["session"] != period or
                record["reference"] != expected_reference(url)):
            raise ValueError("reviewed detail control mismatch")
    matched = unresolved = declarations = 0
    for source, target in EXPECTED_PAIRS:
        if source not in records:
            continue
        observed = records[source]
        candidates = [e for e in observed["numberedAssociations"] if e["url"] == target]
        if (len(candidates) != 1 or candidates[0]["type"] != EXPECTED[target][0] or
                candidates[0]["reference"] != expected_reference(target)):
            raise ValueError("reviewed numbered association declaration mismatch")
        declarations += 1
        if target not in records:
            unresolved += 1
        elif corroborate(observed, records[target]) == "matched":
            matched += 1
        else:
            raise ValueError("reviewed numbered association mismatch")
    return {"detailControls": len(records), "plannedDetailControls": len(planned),
            "allReviewedDetailControls": len(CONTROL_URLS),
            "missingPlannedDetailControls": len(set(planned) - set(records)),
            "declaredDirectedAssociations": declarations,
            "matchedDirectedAssociations": matched, "unobservedTargetAssociations": unresolved,
            "missingNumberControls": int(BULLETIN in records),
            "sourceCoverage": "bounded_reviewed_pages_only",
            "allReviewedControlsVerified": len(records) == len(CONTROL_URLS),
            "sourceDigests": [{"sha256": records[url]["sha256"], "observedAt": records[url]["observedAt"]}
                              for url in CONTROL_URLS if url in records]}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--research-live", action="store_true", required=True,
                        help="Explicit bounded noncommercial research audit; no retention")
    parser.add_argument("--scope", choices=("all-four", "three-page"), default="all-four",
                        help="Explicit bounded scope; three-page excludes the previously unavailable fourth page")
    args = parser.parse_args()
    planned = CONTROL_URLS if args.scope == "all-four" else CONTROL_URLS[:3]
    records = {}
    transport = None
    try:
        for url in planned:
            raw = fetch(url)
            records[url] = parse_detail(raw, url, observed_at=datetime.now(timezone.utc).isoformat())
    except HTTPError as exc:
        transport = {"status": "transport_blocked", "httpStatus": exc.code}
    except (URLError, TimeoutError, OSError):
        transport = {"status": "transport_unavailable"}
    except (ValueError, KeyError) as exc:
        print(json.dumps({"status": "source_shape_or_control_failed",
                          "parsedBeforeFailure": len(records), "errorType": type(exc).__name__}))
        return 1
    try:
        result = verify(records, planned=planned)
    except (ValueError, KeyError) as exc:
        print(json.dumps({"status": "source_shape_or_control_failed",
                          "parsedBeforeFailure": len(records), "errorType": type(exc).__name__}))
        return 1
    status = transport or {"status": "observed" if result["allReviewedControlsVerified"] else "observed_partial"}
    print(json.dumps({**status, **result, "requestedScope": args.scope,
                      "rights": "commercial_reuse_requires_permission", "rawRetained": False}))
    return 2 if transport else 0



if __name__ == "__main__":
    sys.exit(main())
