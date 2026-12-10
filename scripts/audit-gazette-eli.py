#!/usr/bin/env python3
"""Bounded opt-in audit of known Belgian ELI coordinates, not a discovery scraper."""
import hashlib
import json
import re
from datetime import date, datetime, timezone
from html.parser import HTMLParser
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

ORIGIN = "https://www.ejustice.just.fgov.be"
MAX_BYTES = 8 * 1024 * 1024
COORDINATE = re.compile(r"/eli/(loi|wet)/(\d{4})/(\d{2})/(\d{2})/([0-9]{4}[0-9A-Z]{6})/(moniteur|staatsblad|justel)")
DATE = re.compile(r"\d{4}-\d{2}-\d{2}")
# The 2016 example is documented by the EU ELI register; the newer coordinate
# is a candidate from published professional commentary, not a verified match.
CONTROLS = [
    ("eli-register-control", "2016-04-22", "2016003166", None),
    ("56K1243-candidate", "2026-07-15", "2026005724", "2026-07-29"),
]


def day(value):
    if not isinstance(value, str) or not DATE.fullmatch(value):
        raise ValueError("invalid ISO date")
    return date.fromisoformat(value).isoformat()


def coordinate(url):
    p = urlsplit(url)
    if p.scheme != "https" or p.netloc != "www.ejustice.just.fgov.be" or p.query or p.fragment:
        raise ValueError("unexpected ELI origin")
    m = COORDINATE.fullmatch(p.path)
    if not m:
        raise ValueError("unsupported ELI coordinate")
    kind, y, month, d, numac, edition = m.groups()
    if (kind, edition) in {("loi", "staatsblad"), ("wet", "moniteur")}:
        raise ValueError("inconsistent language and edition")
    return {"numac": numac, "act_date": day(f"{y}-{month}-{d}"),
            "language": "fr" if kind == "loi" else "nl",
            "edition": "consolidated" if edition == "justel" else "gazette"}


def url_for(act_date, numac, language, edition):
    act_date = day(act_date)
    if language not in {"fr", "nl"} or edition not in {"gazette", "consolidated"}:
        raise ValueError("unsupported language or edition")
    kind = {"fr": "loi", "nl": "wet"}[language]
    suffix = "justel" if edition == "consolidated" else {"fr": "moniteur", "nl": "staatsblad"}[language]
    url = f"{ORIGIN}/eli/{kind}/{act_date.replace('-', '/')}/{numac}/{suffix}"
    coordinate(url)
    return url


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


class Evidence(HTMLParser):
    """Only explicit head metadata is interpreted; body data is not logged."""
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.head = False
        self.fields = {}
        self.head_seen = False
        self.body_seen = False
        self.metadata_keys = set()
        self.body_tokens = []
        self.token_chars = 0
        self.structural_labels = set()
        self.document_links = set()

    def handle_starttag(self, tag, attrs):
        if tag == "head":
            self.head = True
            self.head_seen = True
        if tag == "body":
            self.body_seen = True
            self.head = False
        if self.body_seen and tag == "a":
            href = dict(attrs).get("href") or ""
            # Report only recognized official link *types*, never arbitrary links.
            for part in ("moniteur", "staatsblad", "article_body.pl", "pdf"):
                if part in href.lower():
                    self.document_links.add(part)
        if not self.head or tag not in {"meta", "link"}:
            return
        a = dict(attrs)
        key = a.get("property") or a.get("name") or ""
        if key.startswith("eli:") or key.startswith("http://data.europa.eu/eli/ontology#"):
            key = key.split("#")[-1].removeprefix("eli:")
            if len(key) <= 80:
                self.metadata_keys.add(key)
            if key in {"id_local", "date_document", "date_publication", "first_date_entry_in_force"}:
                value = a.get("content")
                if value is not None:
                    self.fields.setdefault(key, set()).add(value.strip())

    def handle_data(self, data):
        if not self.body_seen or self.token_chars >= 12000:
            return
        value = " ".join(data.split())
        if not value:
            return
        self.token_chars += len(value)
        self.body_tokens.append(value[:300])

    def diagnostics(self):
        # Shape discovery only. Do not treat generic labels or text as evidence.
        # Log known label names and adjacent numeric/date tokens, not raw text.
        labels = re.compile(r"\b(numac|publication|publicatie|promulgation|afkondiging|datum|date|inwerkingtreding|entrée en vigueur)\b", re.I)
        numeric = re.compile(r"\b(?:[0-9]{4}[0-9A-Z]{6}|[0-9]{4}-[0-9]{2}-[0-9]{2}|[0-9]{1,2}[/.-][0-9]{1,2}[/.-][0-9]{4})\b")
        results = []
        for i, token in enumerate(self.body_tokens):
            if len(token) > 160:
                continue
            names = sorted({m.lower() for m in labels.findall(token)})
            if names:
                values = numeric.findall(" ".join(self.body_tokens[i:i+3]))
                item = {"labels": names, "nearby_numeric_tokens": list(dict.fromkeys(values))}
                if item not in results:
                    results.append(item)
                if len(results) >= 20:
                    break
        return {"body_label_patterns": results, "document_link_types": sorted(self.document_links)}

    def handle_endtag(self, tag):
        if tag == "head":
            self.head = False


def assess(requested_url, final_url, raw, charset="utf-8"):
    requested = coordinate(requested_url)
    final = coordinate(final_url)
    parser = Evidence()
    parser.feed(raw.decode(charset, errors="strict"))
    parser.close()
    out = {"requested": requested, "final": final,
           "sha256": hashlib.sha256(raw).hexdigest(), "bytes": len(raw),
           "metadata_keys": sorted(parser.metadata_keys),
           "shape_diagnostics": parser.diagnostics(),
           "html_structure": parser.head_seen and parser.body_seen,
           "observed": {}, "problems": [], "legal_force": "not_assessed"}
    if requested != final:
        out["problems"].append("coordinate_mismatch")
    for key, values in sorted(parser.fields.items()):
        if len(values) != 1:
            out["problems"].append(f"conflicting_{key}")
            continue
        value = next(iter(values))
        try:
            if key == "id_local":
                if not re.fullmatch(r"[0-9]{4}[0-9A-Z]{6}", value):
                    raise ValueError("unrecognized NUMAC")
            else:
                value = day(value)
        except ValueError:
            out["problems"].append(f"invalid_{key}")
            continue
        out["observed"][key] = value
    obs = out["observed"]
    for key, expected in (("id_local", requested["numac"]), ("date_document", requested["act_date"])):
        if key not in obs:
            out["problems"].append(f"missing_{key}")
        elif obs[key] != expected:
            out["problems"].append(f"mismatch_{key}")
    if "date_publication" not in obs:
        out["problems"].append("missing_date_publication")
    elif obs["date_publication"] < requested["act_date"]:
        out["problems"].append("publication_precedes_act")
    if not out["html_structure"]:
        out["problems"].append("missing_html_structure")
    out["status"] = "explicit_metadata_match" if not out["problems"] else "unverified"
    # This is HTML metadata corroboration, not inspection of the official PDF.
    return out


def reconcile(chamber_act, chamber_publication, evidence):
    """Compare separately reviewed candidate coordinates; never create a dossier link."""
    chamber_act, chamber_publication = day(chamber_act), day(chamber_publication)
    result = {"chamber_act_date": chamber_act, "chamber_publication_date": chamber_publication,
              "relationship": "unverified", "legal_force": "not_assessed"}
    if chamber_publication < chamber_act:
        result["chamber_chronology_conflict"] = True
    if evidence.get("status") != "explicit_metadata_match" or evidence.get("requested", {}).get("edition") != "gazette":
        result["comparison"] = "source_evidence_unverified"
        return result
    observed = evidence["observed"]
    result["gazette_act_date"] = observed["date_document"]
    result["gazette_publication_date"] = observed["date_publication"]
    if (chamber_act, chamber_publication) == (observed["date_document"], observed["date_publication"]):
        result["comparison"] = "dates_agree"
    elif (chamber_act, chamber_publication) == (observed["date_publication"], observed["date_document"]):
        result["comparison"] = "dates_reversed_candidate"
    else:
        result["comparison"] = "dates_disagree"
    return result


def probe(url):
    # Fixed origin, no redirects, no arbitrary URL inputs, bounded raw response.
    coordinate(url)
    try:
        req = Request(url, headers={"User-Agent": "BelgiumDataDesk-source-audit/1.0", "Accept": "text/html"})
        with build_opener(NoRedirect()).open(req, timeout=15) as response:
            if response.status != 200 or response.headers.get_content_type() != "text/html":
                return {"status": "unverified_response", "http_status": response.status}
            raw = response.read(MAX_BYTES + 1)
            if len(raw) > MAX_BYTES:
                return {"status": "oversized_response"}
            return assess(url, response.geturl(), raw, response.headers.get_content_charset() or "utf-8")
    except HTTPError as e:
        return {"status": "http_error", "http_status": e.code}
    except (URLError, TimeoutError, OSError):
        return {"status": "transport_error"}
    except (ValueError, LookupError):
        return {"status": "unparseable_response"}


def main():
    report = {"observed_at": datetime.now(timezone.utc).isoformat(), "controls": []}
    for label, act, numac, publication in CONTROLS:
        for language in ("fr", "nl"):
            for edition in ("gazette", "consolidated"):
                url = url_for(act, numac, language, edition)
                evidence = probe(url)
                row = {"control": label, "url": url, "evidence": evidence}
                if label == "56K1243-candidate":
                    row["chamber_comparison"] = reconcile("2026-07-29", "2026-07-15", evidence)
                    row["external_expected_publication_date"] = publication
                report["controls"].append(row)
    report["explicit_metadata_matches"] = sum(x["evidence"]["status"] == "explicit_metadata_match" for x in report["controls"])
    print(json.dumps(report, ensure_ascii=False, indent=2))
    # Transport success must not be interpreted as source verification.
    return 0 if report["explicit_metadata_matches"] else 2


if __name__ == "__main__":
    raise SystemExit(main())
