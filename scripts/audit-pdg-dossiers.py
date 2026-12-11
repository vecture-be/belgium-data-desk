"""Research-only PDG committee chronology audit; no redistribution or promotion."""
import argparse
import hashlib
import json
import re
from collections import defaultdict
from datetime import datetime, timezone
from html.parser import HTMLParser
from urllib.parse import urljoin, urlsplit
from urllib.request import Request, build_opener, HTTPRedirectHandler

BASE = "https://pdg.be/desktopdefault.aspx/tabid-4630/"
MAX_BYTES = 2_000_000
REF = re.compile(r"Dokument ([0-9]+(?:-[A-Z0-9]+)*)(?:\s*\(([0-9]{4})-([0-9]{4})\))(?: Nr\.\s*([0-9]+))? - (.+)", re.ASCII)
# Observed historical budget references omit the session altogether. Preserve
# the publisher's spacing and number; budget years are not session years.
NO_SESSION_REF = re.compile(r"Dokument ([0-9]+-HH ?[0-9]{4}-[0-9]{4}) Nr\.\s*([0-9]+) - (.+)", re.ASCII)
DETAIL = re.compile(r"/(?:de/)?desktopdefault\.aspx/tabid-4630/([0-9]+)_read-([0-9]+)/?", re.ASCII)
DATE = re.compile(r"[0-9]{2}\.[0-9]{2}\.[0-9]{4}", re.ASCII)

def digest(value):
    return hashlib.sha256(value).hexdigest()

def clean(value):
    return " ".join(value.split())

def reference(value):
    m = REF.fullmatch(clean(value))
    if m:
        if int(m[3]) != int(m[2]) + 1:
            return None
        return {"number": m[1], "session": m[2] + "-" + m[3],
                "part": m[4], "title": m[5]}
    m = NO_SESSION_REF.fullmatch(clean(value))
    if m:
        return {"number": m[1], "session": None, "part": m[2], "title": m[3]}
    return None

def detail_url(href):
    # Publisher emits CMS-root paths without a leading slash (observed live).
    # Resolve only the exact reviewed path grammar at the origin root.
    if href.startswith("desktopdefault.aspx/") and DETAIL.fullmatch("/" + href):
        href = "/" + href
    url = urlsplit(urljoin(BASE, href))
    if (url.scheme != "https" or url.netloc not in ("pdg.be", "www.pdg.be")
            or url.query or url.fragment):
        return None
    m = DETAIL.fullmatch(url.path)
    if not m:
        return None
    return "https://pdg.be" + url.path.rstrip("/") + "/", m[2]

class Parser(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.links, self.headings, self.tables = [], [], []
        self.table = None
        self.anchor = self.heading = self.row = self.cell = None
    def handle_starttag(self, tag, attrs):
        if tag == "a":
            self.anchor = [dict(attrs).get("href", ""), []]
        elif tag in ("h1", "h2", "h3"):
            self.heading = [tag, []]
        elif tag == "table":
            self.table = []
        elif tag == "tr" and self.table is not None:
            self.row = []
        elif tag in ("td", "th") and self.row is not None:
            self.cell = []
        elif tag in ("br", "p", "div", "li"):
            self.handle_data(" ")
    def handle_data(self, data):
        for item in (self.anchor, self.heading):
            if item is not None:
                item[1].append(data)
        if self.cell is not None:
            self.cell.append(data)
    def handle_endtag(self, tag):
        if tag == "a" and self.anchor is not None:
            self.links.append((self.anchor[0], clean("".join(self.anchor[1]))))
            self.anchor = None
        elif self.heading is not None and tag == self.heading[0]:
            self.headings.append(clean("".join(self.heading[1])))
            self.heading = None
        elif tag in ("td", "th") and self.cell is not None:
            self.row.append(clean("".join(self.cell)))
            self.cell = None
        elif tag == "tr" and self.row is not None:
            if self.table is not None:
                self.table.append(self.row)
            self.row = self.cell = None
        elif tag == "table" and self.table is not None:
            self.tables.append(self.table)
            self.table = None

def parse(raw):
    if not raw or len(raw) > MAX_BYTES:
        raise ValueError("empty or oversized HTML")
    p = Parser()
    p.feed(raw.decode("utf-8-sig", errors="strict"))
    p.close()
    return p

def index(raw):
    p = parse(raw)
    if not any("Ausschuss I" in h and "Chronik" in h for h in p.headings):
        raise ValueError("missing committee chronology heading")
    groups = defaultdict(list)
    rejected = candidates = 0
    rejected_samples = []
    for href, label in p.links:
        if not label.startswith("Dokument "):
            continue
        candidates += 1
        ref, target = reference(label), detail_url(href)
        if not ref or not target:
            rejected += 1
            if len(rejected_samples) < 12:
                # The reference prefix is structural evidence, not the document title.
                prefix = label.partition(" - ")[0]
                rejected_samples.append({"reference_prefix": prefix[:100] if " - " in label else None,
                                         "label_sha256": digest(label.encode()),
                                         "reference_parsed": ref is not None,
                                         "link_parsed": target is not None})
            continue
        url, native = target
        groups[native].append(dict(ref, source_url=url, native_page_id=native))
    records, conflicts = [], []
    for native, items in sorted(groups.items()):
        # Multiple identical anchor observations are not multiple documents.
        if any(item != items[0] for item in items[1:]):
            conflicts.append(native)
        else:
            records.append(items[0])
    if not records:
        # Diagnostic: expose only bounded link path shapes, never query values or titles.
        diagnostics = [{"path": urlsplit(href).path[:160], "reference_parsed": reference(label) is not None}
                       for href, label in p.links if label.startswith("Dokument ")][:6]
        raise ValueError("no accepted chronology references: " + json.dumps(
            {"candidate_count": candidates, "sample": diagnostics}, ensure_ascii=True))
    buckets = defaultdict(list)
    for r in records:
        buckets[(r["session"], r["number"], r["part"])].append(r["native_page_id"])
    ambiguous = [sorted(v) for v in buckets.values() if len(v) > 1]
    return records, {"candidate_anchors": candidates, "rejected_anchors": rejected,
                     "conflicting_page_ids": conflicts, "unique_pages": len(records),
                     "rejected_samples": rejected_samples,
                     "pages_without_session": sum(r["session"] is None for r in records),
                     "ambiguous_display_reference_groups": sorted(ambiguous),
                     "duplicate_anchors": sum(len(v)-1 for k,v in groups.items() if k not in conflicts)}

class EvidenceError(ValueError):
    def __init__(self, reason, **evidence):
        super().__init__(reason)
        self.reason = reason
        self.evidence = evidence

def chronology(raw, expected):
    p = parse(raw)
    refs = [r for h in p.headings if (r := reference(h))]
    if len(refs) != 1:
        raise EvidenceError("detail_heading_not_unique", parsed_heading_count=len(refs),
                            document_heading_count=sum(h.startswith("Dokument ") for h in p.headings))
    observed = refs[0]
    differences = [key for key in ("number", "part", "title") if observed[key] != expected[key]]
    if observed["session"] and expected["session"] and observed["session"] != expected["session"]:
        differences.append("session")
    if differences:
        raise EvidenceError("detail_identity_disagreement", differing_fields=differences,
                            index_session=expected["session"], detail_session=observed["session"])
    # A missing session in either representation is not a contradiction. Keep the
    # index and detail observations separate; do not rewrite the indexed record.
    session_evidence = {"index": expected["session"], "detail": observed["session"]}
    # Restrict extraction to the identified chronology table, never adjacent tables.
    tables = [t for t in p.tables if ["Datum", "Arbeitsablauf"] in t]
    if len(tables) != 1 or tables[0].count(["Datum", "Arbeitsablauf"]) != 1:
        raise EvidenceError("chronology_table_not_unique", table_count=len(tables))
    table = tables[0]
    events, malformed, unparsed, undated = [], 0, [], []
    for ordinal, row in enumerate(table[table.index(["Datum", "Arbeitsablauf"]) + 1:], 1):
        if len(row) == 2 and row[0] == "-" and row[1]:
            undated.append({"row": ordinal, "date": None, "source_date_marker": "-",
                            "text_sha256": digest(row[1].encode("utf-8"))})
            continue
        if len(row) != 2 or not DATE.fullmatch(row[0]):
            if any(row):
                malformed += 1
                # Preserve the existence and digest of unrecognized evidence, never
                # assume a blank date belongs to the preceding event.
                unparsed.append({"row": ordinal, "cell_count": len(row),
                                 "date_shape": re.sub(r"[^0-9. /,;–—-]", "X", row[0])[:80] if len(row) == 2 else None,
                                 "row_sha256": digest(json.dumps(row, ensure_ascii=False).encode())})
            continue
        try:
            date = datetime.strptime(row[0], "%d.%m.%Y").date().isoformat()
        except ValueError:
            malformed += 1
            unparsed.append({"row": ordinal, "reason": "invalid_calendar_day",
                             "row_sha256": digest(json.dumps(row, ensure_ascii=False).encode())})
            continue
        if not row[1]:
            malformed += 1
            unparsed.append({"row": ordinal, "reason": "missing_event_text",
                             "row_sha256": digest(json.dumps(row, ensure_ascii=False).encode())})
            continue
        events.append({"row": ordinal, "date": date, "text_sha256": digest(row[1].encode("utf-8")),
                       "plenary_adoption_phrase": row[1] == "Verabschiedung im Plenum"})
    if not events and not undated:
        raise EvidenceError("no_recognized_chronology_events")
    return {"native_page_id": expected["native_page_id"], "event_rows": len(events), "session_evidence": session_evidence,
            "malformed_rows": malformed, "unparsed_rows": unparsed, "events": events,
            "undated_rows": undated, "all_rows_have_dates": not undated and malformed == 0,
            "all_nonempty_rows_parsed": malformed == 0,
            "legal_force": "not_established", "raw_sha256": digest(raw)}

class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None

def fetch(url):
    if url != BASE and not detail_url(url):
        raise ValueError("unreviewed URL")
    request = Request(url, headers={"User-Agent": "BelgiumDataDesk research audit/1.0",
                                    "Accept": "text/html", "Accept-Encoding": "identity"})
    with build_opener(NoRedirect()).open(request, timeout=20) as response:
        if response.status != 200 or response.headers.get_content_type() != "text/html":
            raise ValueError("unexpected response")
        raw = response.read(MAX_BYTES + 1)
    if not raw or len(raw) > MAX_BYTES:
        raise ValueError("empty or oversized response")
    return raw

def report(raw, live=False):
    records, quality = index(raw)
    # Purposeful bounded sample: one ordinary and one multipart budget reference,
    # then a recent page and one ambiguous bucket. Never claim representativeness.
    ordinary = [r for r in records if r["number"].isdigit() and r["part"] is None]
    composite = [r for r in records if "-" in r["number"] and r["part"] is not None]
    selected = []
    # Include the newest source page and both sides of one ambiguous reference.
    # This tests identity rather than selecting a winner by title or date.
    latest = sorted(records, key=lambda r: int(r["native_page_id"]), reverse=True)
    ambiguity = quality["ambiguous_display_reference_groups"]
    ambiguous_sample = [r for r in records if ambiguity and r["native_page_id"] in ambiguity[0]][:2]
    for bucket in (ordinary, composite, latest, ambiguous_sample):
        for item in bucket[:(2 if bucket is ambiguous_sample else 1)]:
            if item not in selected:
                selected.append(item)
    result = {"source_url": BASE, "observed_at": datetime.now(timezone.utc).isoformat(),
              "raw_sha256": digest(raw), "quality": quality,
              "reference_digest": digest(json.dumps(records, ensure_ascii=False, sort_keys=True).encode()),
              "coverage": "committee_I_chronology_only", "reuse": "unreviewed",
              "capture": "live" if live else "local_replay", "details": []}
    if live:
        for record in selected:
            try:
                result["details"].append(chronology(fetch(record["source_url"]), record))
            except EvidenceError as exc:
                result["details"].append({"native_page_id": record["native_page_id"],
                                          "error_type": type(exc).__name__, "reason": exc.reason,
                                          "evidence": exc.evidence})
            except (OSError, ValueError) as exc:
                result["details"].append({"native_page_id": record["native_page_id"],
                                          "error_type": type(exc).__name__})
        result["detail_successes"] = sum("events" in d for d in result["details"])
    return result

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--file", help="Explicit local index HTML replay (no network)")
    args = parser.parse_args()
    if args.file:
        with open(args.file, "rb") as f:
            raw = f.read(MAX_BYTES + 1)
    else:
        raw = fetch(BASE)
    result = report(raw, live=not args.file)
    print(json.dumps(result, indent=2, ensure_ascii=False))
    if not args.file and result["detail_successes"] == 0:
        raise SystemExit("no successfully replayed detail")

if __name__ == "__main__":
    main()
