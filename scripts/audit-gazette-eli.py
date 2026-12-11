#!/usr/bin/env python3
"""Bounded opt-in audit of known Belgian ELI coordinates, not a discovery scraper."""
import argparse
import hashlib
import json
import re
from datetime import date, datetime, timezone
from html.parser import HTMLParser
from urllib.error import HTTPError, URLError
from urllib.parse import parse_qs, urlencode, urlsplit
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
    """Collect bounded structural evidence; never emit the raw body."""
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.head = False
        self.fields = {}
        self.head_seen = False
        self.body_seen = False
        self.metadata_keys = set()
        self.body_tokens = []
        self.token_chars = 0
        self.document_links = set()
        self.tail = ""
        self.prefix = ""
        self.hidden = 0

    def handle_starttag(self, tag, attrs):
        if tag in {"script", "style"}:
            self.hidden += 1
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
        if not self.body_seen or self.hidden:
            return
        value = " ".join(data.split())
        if not value:
            return
        self.prefix = (self.prefix + " " + value)[:3000]
        self.tail = (self.tail + " " + value)[-3000:]
        if self.token_chars < 12000:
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
        if tag in {"script", "style"}:
            self.hidden = max(0, self.hidden - 1)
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


# Official article HTML route independently observed for 56K1243.
# It is not the authenticated image of the Gazette issue.
NL_MONTHS = ("januari", "februari", "maart", "april", "mei", "juni",
             "juli", "augustus", "september", "oktober", "november", "december")


def article_url(numac, publication_date):
    publication_date = day(publication_date)
    if not publication_date.startswith("20") or not re.fullmatch(r"[0-9]{4}[0-9A-Z]{6}", numac):
        raise ValueError("unreviewed article locator")
    return ORIGIN + "/cgi/article_body.pl?" + urlencode({
        "caller": "summary", "language": "nl", "numac": numac,
        "pub_date": publication_date[2:]})


def article_coordinate(url):
    p = urlsplit(url)
    if p.scheme != "https" or p.netloc != "www.ejustice.just.fgov.be" or p.path != "/cgi/article_body.pl" or p.fragment:
        raise ValueError("unexpected article origin")
    fields = parse_qs(p.query, strict_parsing=True)
    if set(fields) != {"caller", "language", "numac", "pub_date"} or any(len(x) != 1 for x in fields.values()):
        raise ValueError("unexpected article parameters")
    numac, published = fields["numac"][0], "20" + fields["pub_date"][0]
    canonical = article_url(numac, published)
    if parse_qs(urlsplit(canonical).query) != fields:
        raise ValueError("unexpected article values")
    return {"numac_locator": numac, "publication_date_locator": published, "language": "nl"}


def assess_article(requested_url, final_url, raw, expected_act_date, expected_dossier, charset="utf-8"):
    locator = article_coordinate(requested_url)
    actual = article_coordinate(final_url)
    expected_act_date = day(expected_act_date)
    if not re.fullmatch(r"K[0-9]{2}-[0-9]{4}", expected_dossier):
        raise ValueError("invalid expected dossier")
    p = Evidence()
    p.feed(raw.decode(charset, errors="strict"))
    p.close()
    # Restrict act identity to the opening law heading and native Chamber
    # reference to an explicitly marked parliamentary note near document end.
    heading = re.compile(r"\b([0-9]{1,2}) (" + "|".join(NL_MONTHS) + r") ([0-9]{4})\s*\.\s*[-–]\s*Wet\b", re.I)
    headings = list(heading.finditer(p.prefix[:800]))
    act_dates = set()
    for m in headings:
        try:
            act_dates.add(date(int(m[3]), NL_MONTHS.index(m[2].lower()) + 1, int(m[1])).isoformat())
        except ValueError:
            pass
    notes = re.compile(r"\bNota\s*\(1\)\s*Kamer van volksvertegenwoordigers\s*\(\s*www\.dekamer\.be\s*\)\s*Stukken\s*:\s*(K[0-9]{2}-[0-9]{4})\b", re.I)
    refs = {m.upper() for m in notes.findall(p.tail)}
    problems = []
    if locator != actual:
        problems.append("article_locator_mismatch")
    if len(headings) != 1 or act_dates != {expected_act_date}:
        problems.append("act_heading_not_corroborated")
    if refs != {expected_dossier}:
        problems.append("chamber_note_not_corroborated")
    if not p.head_seen or not p.body_seen:
        problems.append("missing_html_structure")
    if locator["publication_date_locator"] < expected_act_date:
        problems.append("publication_locator_precedes_act")
    return {"status": "publisher_note_and_heading_match" if not problems else "unverified",
            "source": "gazette_html_not_authenticated_pdf",
            "locator": locator, "observed_act_heading_dates": sorted(act_dates),
            "observed_chamber_note_references": sorted(refs), "problems": problems,
            "publication_date_evidence": "publisher_url_locator_only",
            "legal_force": "not_assessed",
            "bytes": len(raw), "sha256": hashlib.sha256(raw).hexdigest()}


def html_charset(raw, declared):
    # Legacy Gazette HTML can declare encoding in its own document header.
    # Honor the HTTP charset first, then an explicit HTML declaration.
    if declared:
        return declared
    header = raw[:4096]
    match = re.search(rb'<meta\b[^>]{0,500}\bcharset\s*=\s*["\']?\s*([A-Za-z0-9._-]+)', header, re.I)
    return match.group(1).decode("ascii") if match else "utf-8"


def probe_article():
    url = article_url("2026005724", "2026-07-29")
    try:
        req = Request(url, headers={"User-Agent": "BelgiumDataDesk-source-audit/1.0", "Accept": "text/html"})
        with build_opener(NoRedirect()).open(req, timeout=15) as response:
            if response.status != 200 or response.headers.get_content_type() != "text/html":
                return {"status": "unverified_response", "http_status": response.status}
            raw = response.read(MAX_BYTES + 1)
            if len(raw) > MAX_BYTES:
                return {"status": "oversized_response"}
            charset = html_charset(raw, response.headers.get_content_charset())
            try:
                result = assess_article(url, response.geturl(), raw, "2026-07-15", "K56-1243", charset)
            except UnicodeError:
                return {"status": "unparseable_response", "reason": "invalid_document_encoding",
                        "charset": charset, "bytes": len(raw), "sha256": hashlib.sha256(raw).hexdigest()}
            except ValueError:
                return {"status": "unparseable_response", "reason": "invalid_article_locator_or_fields",
                        "bytes": len(raw), "sha256": hashlib.sha256(raw).hexdigest()}
            result["charset"] = charset
            return result
    except HTTPError as e:
        return {"status": "http_error", "http_status": e.code}
    except (URLError, TimeoutError, OSError):
        return {"status": "transport_error"}
    except (ValueError, LookupError):
        return {"status": "unparseable_response"}


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--probe-eli", action="store_true", help="Repeat the eight exploratory ELI route controls")
    args = cli.parse_args()
    report = {"observed_at": datetime.now(timezone.utc).isoformat(), "controls": []}
    for label, act, numac, publication in (CONTROLS if args.probe_eli else []):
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
    report["gazette_article_control"] = probe_article()
    report["gazette_article_url"] = article_url("2026005724", "2026-07-29")
    report["eli_controls_requested"] = args.probe_eli
    print(json.dumps(report, ensure_ascii=False, indent=2))
    # Transport success must not be interpreted as source verification.
    return 0 if report["gazette_article_control"]["status"] == "publisher_note_and_heading_match" else 2


if __name__ == "__main__":
    raise SystemExit(main())
