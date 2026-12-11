"""Bounded PDG document-list and detail evidence; no legal-status inference."""
import argparse
import datetime as dt
import hashlib
import json
import re
from collections import defaultdict
from html.parser import HTMLParser
from urllib.parse import urljoin, urlsplit
from urllib.request import build_opener, HTTPRedirectHandler, Request

ORIGIN = "https://pdg.be"
PAGES = {4034: "current", 4630: "chronicle", 4631: "chronicle",
         4632: "chronicle", 4633: "chronicle"}
PAGE_PATH = r"/desktopdefault\.aspx/tabid-(\d+)/?"
DETAIL_PATH = r"/desktopdefault\.aspx/tabid-(\d+)/(\d+)_read-(\d+)/?"
REF = re.compile(r"Dokument ([0-9]+(?:-[A-Z0-9]+)*) \(([0-9]{4})-([0-9]{4})\)(?: Nr\.\s*([0-9]+))? - (.+)")
COMMITTEE = re.compile(r"^Ausschuss (IV|III|II|I)(?:\s|$)")
MAX_BYTES = 2_000_000


def clean(text):
    return " ".join(text.split())


def digest(data):
    return hashlib.sha256(data).hexdigest()


def detail_url(base, href):
    url = urlsplit(urljoin(base, href))
    if href.startswith("desktopdefault.aspx/"):
        url = urlsplit(urljoin(ORIGIN + "/", href))
    match = re.fullmatch(DETAIL_PATH, url.path)
    if (url.scheme != "https" or url.netloc != "pdg.be" or url.query
            or url.fragment or not match or int(match[1]) not in PAGES):
        raise ValueError(f"unrecognized PDG detail URL: host={url.hostname!r}, path={url.path[:180]!r}, query_present={bool(url.query)}, fragment_present={bool(url.fragment)}")
    return url.geturl(), match[3]


def reference(text):
    m = REF.fullmatch(clean(text))
    if not m or int(m[3]) != int(m[2]) + 1:
        raise ValueError("unrecognized PDG document reference")
    return (m[1], f"{m[2]}-{m[3]}", m[4]), m[5]


class Markup(HTMLParser):
    """Extract headings, linked text, and table rows without executing markup."""
    def __init__(self, html):
        super().__init__(convert_charrefs=True)
        self.items = []
        self.heading = self.anchor = self.cell = self.row = None
        self.feed(html)
        self.close()

    def handle_starttag(self, tag, attrs):
        if tag in ("h1", "h2", "h3", "h4", "h5", "h6"):
            self.heading = (tag, [])
        elif tag == "a":
            self.anchor = (dict(attrs).get("href", ""), [])
        elif tag == "table":
            self.items.append(("table_start", "", ""))
        elif tag == "tr":
            self.row = []
        elif tag in ("td", "th") and self.row is not None:
            self.cell = []
        elif tag == "br":
            self.handle_data(" ")

    def handle_data(self, data):
        if self.heading is not None:
            self.heading[1].append(data)
        if self.anchor is not None:
            self.anchor[1].append(data)
        if self.cell is not None:
            self.cell.append(data)

    def handle_endtag(self, tag):
        if self.heading is not None and tag == self.heading[0]:
            self.items.append(("heading", tag, clean("".join(self.heading[1]))))
            self.heading = None
        elif tag == "a" and self.anchor is not None:
            self.items.append(("anchor", self.anchor[0], clean("".join(self.anchor[1]))))
            self.anchor = None
        elif tag in ("td", "th") and self.cell is not None:
            self.row.append(clean("".join(self.cell)))
            self.cell = None
        elif tag == "tr" and self.row is not None:
            self.items.append(("row", "", self.row))
            self.row = None
        elif tag == "table":
            self.items.append(("table_end", "", ""))


def parse_listing(html, page, rejected=None):
    """Keep distinct source occurrences, including duplicate committee views."""
    page_url = f"{ORIGIN}/desktopdefault.aspx/tabid-{page}/"
    committee = None
    records = []
    for kind, attr, value in Markup(html).items:
        if kind == "heading":
            m = COMMITTEE.match(value)
            if m:
                committee = m[1]
            elif value.startswith("Ausschuss "):
                committee = None
        if kind != "anchor" or not value.startswith("Dokument "):
            continue
        url, native_id = detail_url(page_url, attr)
        try:
            key, title = reference(value)
        except ValueError:
            if rejected is None:
                raise
            rejected.append({"native_id": native_id, "page": page,
                             "reference_prefix": value.split(" - ", 1)[0][:100]})
            continue
        if not committee:
            raise ValueError("document outside recognized committee")
        if int(re.fullmatch(DETAIL_PATH, urlsplit(url).path)[1]) != page:
            raise ValueError("unexpected document link page scope")
        records.append(dict(native_id=native_id, reference=key, title=title,
                            committee=committee, listing=PAGES[page],
                            listing_url=page_url, url=url))
    if not records:
        raise ValueError("no recognized document links; cannot infer empty source")
    return records


def reconcile(records):
    """Require one consistent reference per publisher article ID; no ref-only merge."""
    by_id, by_ref = defaultdict(list), defaultdict(set)
    for record in records:
        by_id[record["native_id"]].append(record)
        by_ref[tuple(record["reference"])].add(record["native_id"])
    accepted, conflicts = [], []
    for native, rows in sorted(by_id.items()):
        refs = {tuple(r["reference"]) for r in rows}
        if len(refs) != 1:
            conflicts.append({"native_id": native, "reference_count": len(refs)})
            continue
        key = next(iter(refs))
        accepted.append(dict(id=f"pdg:article:{native}", native_id=native,
                             reference=key, titles=sorted({r["title"] for r in rows}),
                             reference_ambiguous=len(by_ref[key]) > 1,
                             occurrences=sorted({(r["listing"], r["committee"],
                                                  r["listing_url"], r["url"]) for r in rows})))
    return accepted, conflicts


def reference_buckets(records):
    """Exact references remain multi-valued; report complete ambiguous buckets."""
    buckets = defaultdict(list)
    for r in records:
        buckets[tuple(r["reference"])].append(r["id"])
    return [dict(reference=key, ids=sorted(ids)) for key, ids in
            sorted(buckets.items(), key=lambda item: tuple(x or "" for x in item[0]))
            if len(ids) > 1]


def parse_detail(html, record):
    """Reconcile the detail heading and preserve dated workflow rows as observations."""
    items = Markup(html).items
    headings = [v for k, a, v in items if k == "heading" and a == "h1"
                and v.startswith("Dokument ")]
    if len(headings) != 1:
        raise ValueError("missing or ambiguous detail heading")
    key, title = reference(headings[0])
    if key != tuple(record["reference"]) or title not in record["titles"]:
        raise ValueError("detail heading disagrees with listing")
    rows = []
    in_workflow = False
    completed = False
    for kind, _, value in items:
        if kind == "table_end" and in_workflow:
            completed = True
            break
        if kind != "row":
            continue
        if value == ["Datum", "Arbeitsablauf"]:
            in_workflow = True
            continue
        if not in_workflow:
            continue
        if len(value) != 2:
            raise ValueError("unexpected workflow row")
        if value[0] == "-":
            date = None  # publisher undated placeholder; not an event outcome
        elif re.fullmatch(r"\d{2}\.\d{2}\.\d{4}", value[0]):
            date = dt.datetime.strptime(value[0], "%d.%m.%Y").date().isoformat()
        else:
            raise ValueError("unexpected workflow row date")
        if not value[1]:
            raise ValueError("empty workflow description")
        rows.append((date, value[1]))
    if not rows or not completed:
        raise ValueError("workflow table missing, empty or unclosed")
    return rows


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        raise ValueError("unexpected source redirect")


def retrieve(url):
    parsed = urlsplit(url)
    if (parsed.scheme != "https" or parsed.netloc != "pdg.be"
            or parsed.query or parsed.fragment
            or not (re.fullmatch(PAGE_PATH, parsed.path)
                    or re.fullmatch(DETAIL_PATH, parsed.path))):
        raise ValueError("unexpected source URL")
    with build_opener(NoRedirect()).open(
        Request(url, headers={"User-Agent": "BelgiumDataDesk-source-audit/1.0",
                              "Accept": "text/html"}), timeout=20
    ) as response:
        if response.headers.get_content_type() != "text/html":
            raise ValueError("unexpected source media type")
        raw = response.read(MAX_BYTES + 1)
        if len(raw) > MAX_BYTES:
            raise ValueError("source size limit exceeded")
        text = raw.decode(response.headers.get_content_charset() or "utf-8", errors="strict")
    return text, {"url": url, "bytes": len(raw), "sha256": digest(raw),
                  "observed_at": dt.datetime.now(dt.timezone.utc).isoformat()}


def audit():
    all_rows, pages, rejected = [], [], []
    for page in PAGES:
        html, evidence = retrieve(f"{ORIGIN}/desktopdefault.aspx/tabid-{page}/")
        before = len(rejected)
        records = parse_listing(html, page, rejected)
        pages.append(dict(evidence, occurrence_count=len(records),
                          rejected_reference_count=len(rejected) - before))
        all_rows.extend(records)
    rejected_ids = {r['native_id'] for r in rejected}
    eligible = [r for r in all_rows if r['native_id'] not in rejected_ids]
    accepted, conflicts = reconcile(eligible)
    # Bounded deterministic controls: prefer multiple committee views, then budget
    # parts and simple references; no uncontrolled crawl or PDF download.
    multi = [r for r in accepted if len({x[1] for x in r["occurrences"]}) > 1]
    parts = [r for r in accepted if r["reference"][2] is not None]
    plain = [r for r in accepted if r["reference"][2] is None]
    current_multi = [r for r in multi if any(x[0] == "current" for x in r["occurrences"])]
    selected = list({r["id"]: r for r in (current_multi or multi)[:1] + parts[:1] + plain[:1]}.values())
    details = []
    for record in selected:
        observed = []
        # Prefer separate committees over duplicate current/chronicle links.
        views = {}
        for occurrence in sorted(record["occurrences"], key=lambda x: (x[0] != "current", x)):
            views.setdefault(occurrence[1], occurrence[3])
        urls = list(views.values())
        for url in urls[:2]:
            html, evidence = retrieve(url)
            try:
                rows = parse_detail(html, record)
            except ValueError as exc:
                observed.append(dict(evidence, error=str(exc)))
                continue
            observed.append(dict(evidence, workflow_count=len(rows),
                                 dates=sorted({row[0] for row in rows if row[0] is not None}),
                                 undated_workflow_count=sum(row[0] is None for row in rows),
                                 workflow_sha256=digest(json.dumps(rows, ensure_ascii=False).encode())))
        details.append(dict(id=record["id"], reference=record["reference"],
                            views=observed, workflow_views_agree=(
                                len({x["workflow_sha256"] for x in observed}) == 1
                            ) if len(observed) > 1 and all("workflow_sha256" in x for x in observed) else None))
    report = dict(pages=pages, listing_occurrences=len(all_rows) + len(rejected), accepted=len(accepted),
                  rejected_references=rejected, quarantined_valid_occurrences=len(all_rows)-len(eligible),
                  identity_coverage='partial' if rejected or conflicts else 'all recognized listing links',
                  conflicting_ids=conflicts, ambiguous_reference_ids=sum(r["reference_ambiguous"] for r in accepted),
                  ambiguous_reference_buckets=reference_buckets(accepted),
                  rejected_native_id_count=len(rejected_ids),
                  multi_committee_ids=len(multi), detail_controls=details,
                  historical_coverage="unknown", legal_force="not_assessed",
                  reuse_clearance="not_assessed")
    print(json.dumps(report, ensure_ascii=False, indent=2))
    if conflicts or not any("workflow_sha256" in v for d in details for v in d["views"]):
        raise SystemExit("unresolved identity conflicts or no successful detail controls")


if __name__ == "__main__":
    argparse.ArgumentParser(description=__doc__).parse_args()
    audit()
