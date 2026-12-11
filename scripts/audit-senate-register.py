"""Research-only Senate register reader. No promotion or legal status inference."""
import argparse
from collections import Counter, defaultdict
from datetime import date, datetime, timezone
from hashlib import sha256
from html.parser import HTMLParser
import json
from pathlib import Path
import re
from urllib.parse import urljoin, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener
from urllib.error import HTTPError

URL = "https://www.senate.be/www/?KAMER=S&LANG=nl&LEG=8&MIval=Dossiers%2FDocsVanAlleDosMetOpschrift"
MAX_BYTES = 8 * 1024 * 1024
DOSSIER = re.compile(r"8-([1-9][0-9]{0,5})")
DOCUMENT = re.compile(r"([1-9][0-9]{0,2}-[0-9]{1,6}/[0-9]{1,6})\s*\(([0-9]{1,2})/([0-9]{1,2})/([0-9]{4})\)")
NO_DOCUMENTS = {"geen parlementaire documenten", "pas de documents parlementaires", "aucun document parlementaire"}
def clean(s):
    return " ".join(s.split())

class Tables(HTMLParser):
    """Keep row/cell boundaries, nested tables separate, and source anchor labels."""
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.stack = []
        self.tables = []
    def handle_starttag(self, tag, attrs):
        if tag == "table":
            self.stack.append({"rows": [], "row": None, "cell": None, "anchor": None})
            return
        if not self.stack:
            return
        t = self.stack[-1]
        if tag == "tr":
            t["row"] = []
        elif tag in ("td", "th") and t["row"] is not None:
            t["cell"] = {"text": [], "links": []}
        elif t["cell"] is not None:
            if tag in ("br", "p", "div", "li"):
                t["cell"]["text"].append(" ")
            elif tag == "a":
                t["anchor"] = {"href": dict(attrs).get("href"), "text": []}
    def handle_data(self, data):
        if self.stack and self.stack[-1]["cell"] is not None:
            t = self.stack[-1]
            t["cell"]["text"].append(data)
            if t["anchor"] is not None:
                t["anchor"]["text"].append(data)
    def handle_endtag(self, tag):
        if not self.stack:
            return
        t = self.stack[-1]
        if tag == "a" and t["anchor"] is not None and t["cell"] is not None:
            a = t["anchor"]
            t["cell"]["links"].append((clean("".join(a["text"])), a["href"]))
            t["anchor"] = None
        elif tag in ("td", "th") and t["cell"] is not None and t["row"] is not None:
            t["row"].append((clean("".join(t["cell"]["text"])), t["cell"]["links"]))
            t["cell"] = None
            t["anchor"] = None
        elif tag == "tr" and t["row"] is not None:
            t["rows"].append(t["row"])
            t["row"] = None
        elif tag == "table":
            self.tables.append(self.stack.pop()["rows"])

def links_for(cell, ref):
    links = set()
    for label, href in cell[1]:
        if not href or not (label == ref or label.startswith(ref + " (")):
            continue
        target = urljoin(URL, href)
        p = urlsplit(target)
        if p.scheme in ("https", "http") and p.netloc.lower() in {
            "www.senate.be", "senate.be", "www.senaat.be", "senaat.be",
            "www.dekamer.be", "dekamer.be", "www.lachambre.be", "lachambre.be"
        }:
            links.add(target)
    return sorted(links)

def parse_register(html):
    parser = Tables()
    parser.feed(html)
    parser.close()
    candidates = []
    for table in parser.tables:
        for i, row in enumerate(table):
            if len(row) == 4:
                headers = [x[0].casefold() for x in row]
                if headers[:3] == ["dossier", "opschrift", "intitulé"] and (
                    "document" in headers[3]):
                    candidates.append(table[i+1:])
    if len(candidates) != 1:
        raise ValueError("expected exactly one bilingual register table")
    records = {}
    rejected = Counter()
    seen = set()
    conflicting = set()
    for row in candidates[0]:
        if len(row) != 4 or not DOSSIER.fullmatch(row[0][0]):
            rejected["unexpected_row"] += 1
            continue
        ref, nl, fr, raw = (x[0] for x in row)
        if ref in seen:
            conflicting.add(ref)
            if records.pop(ref, None) is not None:
                rejected["duplicate_dossier"] += 1  # quarantine the earlier accepted row too
            rejected["duplicate_dossier"] += 1
            continue
        seen.add(ref)
        if not nl or not fr:
            rejected["missing_title"] += 1
            continue
        documents = {}
        # A blank cell is not evidence that there were no documents.
        if raw.casefold() in NO_DOCUMENTS:
            state = "publisher_reports_no_documents"
        elif not raw:
            state = "unavailable"
        else:
            state = "listed"
            try:
                offset = 0
                for m in DOCUMENT.finditer(raw):
                    if raw[offset:m.start()].strip():
                        raise ValueError("unexpected document field")
                    offset = m.end()
                    doc, day, month, year = m.groups()
                    when = date(int(year), int(month), int(day)).isoformat()
                    prefix = doc.split("-")[0]
                    item = {"reference": doc, "listed_date": when,
                            "reference_scope": {"8": "senate_term_8", "56": "chamber_term_56"}.get(prefix, "unresolved"),
                            "source_links": links_for(row[3], doc)}
                    if doc in documents:
                        raise ValueError("duplicate document reference")
                    documents[doc] = item
                if not documents or raw[offset:].strip():
                    raise ValueError("unparsed document field")
            except ValueError:
                rejected["invalid_documents"] += 1
                continue
        records[ref] = {"id": "senate:8:" + ref.split("-")[1], "reference": ref,
                        "title_nl": nl, "title_fr": fr, "source_links": links_for(row[0], ref),
                        "document_listing": state, "documents": list(documents.values())}
    for ref in conflicting:
        records.pop(ref, None)
    if not records:
        raise ValueError("no valid dossier records")
    return records, dict(rejected), len(candidates[0])

def summarize(records):
    scopes = Counter()
    states = Counter()
    by_doc = defaultdict(list)
    mixed = 0
    for ref, r in records.items():
        states[r["document_listing"]] += 1
        kinds = set()
        for d in r["documents"]:
            scope = d["reference_scope"]
            scopes[scope] += 1
            kinds.add(scope)
            by_doc[(scope, d["reference"])].append((ref, d["listed_date"]))
        mixed += {"senate_term_8", "chamber_term_56"} <= kinds
    return {"dossiers": len(records), "dossiers_with_source_links": sum(bool(r["source_links"]) for r in records.values()),
            "documents_with_source_links": sum(bool(d["source_links"]) for r in records.values() for d in r["documents"]),
            "document_occurrences_by_scope": dict(scopes),
            "listing_states": dict(states), "mixed_chamber_dossiers": mixed,
            "references_in_multiple_dossiers": sum(len({r for r, _ in v}) > 1 for v in by_doc.values()),
            "references_with_conflicting_dates": sum(len({d for _, d in v}) > 1 for v in by_doc.values())}

def verify_controls(records):
    # References independently observed in the publisher's indexed bilingual table.
    expected = {"8-50": {("8-50/1", "2024-11-19")},
                "8-167": {("56-1065/1", "2025-09-30"), ("8-167/1", "2025-11-21")},
                "8-161": {("8-161/2", "2026-07-06"), ("8-161/4", "2026-07-06")}}
    return {ref: docs <= {(d["reference"], d["listed_date"]) for d in records.get(ref, {}).get("documents", [])}
            for ref, docs in expected.items()}

def resolve_document(records, reference, scope):
    """Exact publisher-listed occurrences; never select a dossier by title."""
    if scope not in {"senate_term_8", "chamber_term_56", "unresolved"}:
        raise ValueError("explicit reference scope required")
    if not re.fullmatch(r"[1-9][0-9]{0,2}-[0-9]{1,6}/[0-9]{1,6}", reference):
        raise ValueError("exact document reference required")
    matches = [{"dossier_reference": ref, "document_reference": reference,
                "listed_date": d["listed_date"]}
               for ref, r in sorted(records.items()) for d in r["documents"]
               if d["reference"] == reference and d["reference_scope"] == scope]
    return {"status": "not_observed" if not matches else "unique_observed" if len(matches) == 1 else "multiple_observed",
            "matches": matches, "coverage": "observed register only"}

class SameOriginRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        p = urlsplit(newurl)
        if p.scheme != "https" or p.netloc not in {"www.senate.be", "senate.be", "www.senaat.be", "senaat.be"}:
            raise ValueError("unexpected redirect origin")
        return super().redirect_request(req, fp, code, msg, headers, newurl)

def read_source():
    # Fixed endpoint; never fetch URLs found in source markup.
    with build_opener(SameOriginRedirect()).open(Request(URL, headers={"User-Agent": "BelgiumDataDesk research audit/1.0", "Accept": "text/html"}), timeout=30) as r:
        p = urlsplit(r.geturl())
        if p.scheme != "https" or p.netloc not in {"www.senate.be", "senate.be", "www.senaat.be", "senaat.be"}:
            raise ValueError("unexpected final source origin")
        if r.headers.get_content_type() != "text/html":
            raise ValueError("unexpected media type")
        raw = r.read(MAX_BYTES + 1)
        return raw, r.headers.get_content_charset() or "utf-8", r.geturl()

def main():
    args = argparse.ArgumentParser(description=__doc__)
    args.add_argument("--file", type=Path, help="local research replay; not live evidence")
    args.add_argument("--encoding", default="utf-8", help="encoding for local replay")
    a = args.parse_args()
    if a.file:
        with a.file.open("rb") as f:
            raw = f.read(MAX_BYTES + 1)
        encoding, final = a.encoding, None
    else:
        try:
            raw, encoding, final = read_source()
        except HTTPError as e:
            print(json.dumps({"source": URL, "mode": "live", "status": "source_unavailable", "http_status": e.code, "reuse_clearance": "not established"}))
            raise SystemExit("publisher request denied or failed; no retry or promotion") from None
    if len(raw) > MAX_BYTES:
        raise ValueError("source exceeds bounded input")
    records, rejected, rows = parse_register(raw.decode(encoding, errors="strict"))
    if rows != len(records) + sum(rejected.values()):
        raise ValueError("row accounting mismatch")
    controls = verify_controls(records)
    result = {"source": URL, "final_url": final, "observed_at": datetime.now(timezone.utc).isoformat(),
              "mode": "local_replay" if a.file else "live", "bytes": len(raw), "sha256": sha256(raw).hexdigest(),
              "encoding": encoding, "table_rows": rows, "rejected": rejected, **summarize(records),
              "reviewed_reference_controls": controls,
              "mixed_reference_control": resolve_document(records, "56-1065/1", "chamber_term_56"), "normalized_sha256": sha256(json.dumps(records, sort_keys=True, ensure_ascii=False).encode()).hexdigest(),
              "coverage": "one observed register representation; historical completeness unverified",
              "reuse_clearance": "not established", "legal_force": "not assessed"}
    print(json.dumps(result, indent=2, ensure_ascii=False))
    if rejected or not all(controls.values()):
        raise SystemExit("register audit requires review; no promotion")

if __name__ == "__main__":
    main()
