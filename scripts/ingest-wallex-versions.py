#!/usr/bin/env python3
"""Source-scoped Wallex ELI metadata capture. No text storage or activation."""
import argparse
import datetime as dt
import hashlib
import json
import re
import sys
import time
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import urljoin, urlsplit, parse_qsl
from urllib.request import build_opener, HTTPRedirectHandler, Request

ORIGIN = "https://wallex.wallonie.be"
POLICY = ORIGIN + "/contents/djas/1/1043.html"
ELI = re.compile(r"/eli/(loi-decret|arrete)/(\d{4}/\d{2}/\d{2})/(\d{8,10})(?:/(\d{4}/\d{2}/\d{2}))?")
D = r"\d{2}/\d{2}/\d{4}"
INTERVAL = re.compile(r"(?i)\b(?:En vigueur du|Du)\s+(" + D + r")\s+au\s+(" + D + r"|\.{3}|…)")
MAX_BYTES = 4 * 1024 * 1024
MAX_PAGES = 60
SEEDS = [
    ORIGIN + "/eli/loi-decret/2016/05/04/2016009236/2024/01/23",
    ORIGIN + "/eli/loi-decret/2022/11/24/2022207332",
    ORIGIN + "/eli/arrete/2026/01/08/2026000912",
]

def sha(raw):
    return hashlib.sha256(raw).hexdigest()

def canonical(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode()

def day(value):
    return dt.datetime.strptime(value, "%d/%m/%Y").date().isoformat()

def identity(url):
    p = urlsplit(url)
    m = ELI.fullmatch(p.path)
    if p.scheme != "https" or p.netloc != "wallex.wallonie.be" or p.query or p.fragment or not m:
        raise ValueError("not a supported exact Wallex ELI")
    kind, act, numac, version = m.groups()
    for date in (act, version):
        if date:
            dt.date.fromisoformat(date.replace("/", "-"))
    return kind, act, numac, version

class Page(HTMLParser):
    def __init__(self, raw):
        super().__init__(convert_charrefs=True)
        self.parts, self.links, self.href, self.skip = [], [], None, 0
        self.feed(raw.decode("utf-8", errors="strict"))
        self.close()

    def handle_starttag(self, tag, attrs):
        if tag in ("script", "style"):
            self.skip += 1
        if not self.skip and tag == "a":
            self.href = (dict(attrs).get("href", ""), len(self.parts))

    def handle_endtag(self, tag):
        if tag in ("script", "style") and self.skip:
            self.skip -= 1
        if not self.skip and tag == "a" and self.href:
            href, start = self.href
            self.links.append((href, start, len(self.parts), " ".join(self.parts[start:])))
            self.href = None

    def handle_data(self, data):
        if not self.skip:
            value = " ".join(data.split())
            if value:
                self.parts.append(value)

class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None

def read(url):
    if url != POLICY:
        identity(url)
    # No cookies, credentials, proxy workarounds, or retry on refusal.
    opener = build_opener(NoRedirect())
    req = Request(url, headers={"User-Agent": "BelgiumDataDesk/1.0 (bounded legislative metadata audit)", "Accept": "text/html"})
    with opener.open(req, timeout=20) as res:
        if res.status != 200 or res.headers.get_content_type() != "text/html":
            raise ValueError("unexpected publisher response")
        raw = res.read(MAX_BYTES + 1)
        if len(raw) > MAX_BYTES:
            raise ValueError("response cap exceeded")
    return raw

def verify_policy(raw):
    text = " ".join(Page(raw).parts)
    if not all(s in text for s in ("08 décembre 2026", "réutilisées sans condition", "scientifiques ou commerciales", "Sauf mention contraire")):
        raise ValueError("current Wallex policy not corroborated; no capture")
    return {"url": POLICY, "sha256": sha(raw), "noticeDate": "2026-12-08",
            "scope": "wallonia.wallex.text", "itemExceptions": "must_be_reviewed",
            "publisher": "Service public de Wallonie"}

def parse(url, raw):
    kind, act, numac, requested = identity(url)
    page = Page(raw)
    text = " ".join(page.parts)
    # The footer is source metadata, not article prose. Match NUMAC exactly
    # once and only accept the explicit publisher date range that follows it.
    matches = list(re.finditer(r"\(\s*Numac\s*:\s*(\d{8,10})\s*\)", text, re.I))
    if len(matches) != 1 or matches[0].group(1) != numac:
        raise ValueError("missing or conflicting NUMAC footer")
    tail = text[matches[0].end():].split("Mon compte", 1)[0]
    m = INTERVAL.search(tail)
    if not m or not m.group(0).lower().startswith("en vigueur"):
        raise ValueError("missing explicit observed interval")
    start = day(m.group(1))
    end = day(m.group(2)) if m.group(2) not in ("...", "…") else None
    if end is not None and end < start:
        raise ValueError("reversed interval")
    if requested and requested.replace("/", "-") != start:
        raise ValueError("requested and reported version dates differ")
    base = f"{ORIGIN}/eli/{kind}/{act}/{numac}"
    # Dates in the publisher's version navigation are discovery candidates;
    # every candidate must be fetched and its own interval checked.
    nav = re.split(r"Informations utiles|Thème\(s\)|En lien avec", tail, maxsplit=1)[0]
    ranges = {}
    for v in INTERVAL.finditer(nav):
        a = day(v.group(1))
        z = None if v.group(2) in ("...", "…") else day(v.group(2))
        if z is not None and z < a:
            raise ValueError("reversed navigation interval")
        if a in ranges and ranges[a] != z:
            raise ValueError("conflicting navigation interval")
        ranges[a] = z
    candidates = [{"url": base + "/" + a.replace("-", "/"), "start": a, "endInclusive": z}
                  for a, z in sorted(ranges.items())]
    # Explicit related source links only. Old native paths are retained as
    # unresolved references; do not infer their ELI or follow redirects.
    relations = []
    # Compute text offsets once, rather than repeatedly joining the whole act.
    offsets = [0]
    for part in page.parts:
        offsets.append(offsets[-1] + len(part) + 1)
    for href, i, j, label in page.links:
        if offsets[i] < matches[0].end():
            continue
        footer = text[matches[0].end():offsets[i]]
        if "Mon compte" in footer:
            continue
        sections = [(footer.rfind(s), t) for s,t in (
            ("Modifié par", "publisher_modified_by"), ("En lien avec", "publisher_related"),
            ("Documents du Parlement wallon", "publisher_parliament_document"),
            ("Thème(s)", None), ("Informations utiles", None))]
        position, relation = max(sections, key=lambda x:x[0])
        if position < 0 or not relation:
            continue
        target = urljoin(url, href)
        p = urlsplit(target)
        if p.username or p.password or p.fragment or len(target)>500:
            continue
        if p.scheme == "https" and p.netloc == "wallex.wallonie.be" and (ELI.fullmatch(p.path) or re.fullmatch(r"/(?:sites/wallex/)?contents/acts/\d+/\d+(?:/\d+)?\.html",p.path)) and not p.query:
            relations.append({"type": relation, "targetUrl": target})
        elif relation == "publisher_parliament_document" and p.scheme in ("http","https") and p.netloc in ("www.parlement-wallonie.be","parlement-wallonie.be") and p.path.rstrip("/") == "/pwpages":
            try:
                pairs = parse_qsl(p.query, strict_parsing=True)
            except ValueError:
                continue
            q = dict(pairs)
            if len(pairs)==2 and q.get("p")=="doc-recherche-det" and re.fullmatch(r"[1-9]\d*",q.get("iddoc","")):
                relations.append({"type":relation,"targetUrl":"https://www.parlement-wallonie.be/pwpages?iddoc="+q["iddoc"]+"&p=doc-recherche-det","observedHref":target})
    relations = [dict(t) for t in sorted({tuple(sorted(x.items())) for x in relations})]
    publication = re.findall(r"M\.B\.\s+du\s+(" + D + r")", text[:matches[0].start()])
    return {"workId": "be:wallex:" + numac, "versionId": "be:wallex:" + numac + ":" + start,
            "numac": numac, "actDate": act.replace("/", "-"), "kind": kind, "language": "fr",
            "publicationDateReported": day(publication[-1]) if publication else None,
            "startReported": start, "endInclusiveReported": end,
            "citationUrl": url, "observedUrl": url,
            "rawSha256": sha(raw), "navigation": candidates, "relations": relations,
            "legalForce": "not_established", "representation": "unofficial_consolidation_metadata"}

def capture(seeds, reader=read, max_pages=MAX_PAGES, pause=1.0):
    if not 1 <= max_pages <= MAX_PAGES or not seeds or len(seeds)>max_pages:
        raise ValueError("invalid bounded seed set")
    policy = verify_policy(reader(POLICY))
    frontier = list(dict.fromkeys(seeds))
    visited, records, failures = set(), {}, []
    while frontier and len(visited)<max_pages:
        url = frontier.pop(0)
        if url in visited:
            continue
        identity(url)
        visited.add(url)
        if pause:
            time.sleep(pause)
        try:
            row = parse(url, reader(url))
        except Exception as exc:
            # Stop rather than bypass any denial, unexpected transport or schema.
            failures.append({"url": url, "errorType": type(exc).__name__})
            break
        key = row["versionId"]
        if key in records:
            old = records[key]
            if any(old[k]!=row[k] for k in ("kind","actDate","startReported","endInclusiveReported","publicationDateReported","navigation","relations")):
                failures.append({"url":url,"errorType":"ConflictingVersion"})
                break
        else:
            records[key] = row
        for c in row["navigation"]:
            if c["url"] not in visited and c["url"] not in frontier and c["start"] != row["startReported"]:
                frontier.append(c["url"])
    # Coverage is publisher-navigation scoped, never corpus-wide. Validate
    # every stated interval against its separately fetched version.
    unresolved = []
    for row in records.values():
        for c in row["navigation"]:
            target = records.get(row["workId"] + ":" + c["start"])
            if not target or target["endInclusiveReported"] != c["endInclusive"]:
                unresolved.append(c["url"])
    result = {"schemaVersion":1,"source":"wallex","policy":policy,
              "observedOn":dt.datetime.now(dt.timezone.utc).isoformat(),
              "seeds":seeds,"records":sorted(records.values(),key=lambda x:x["versionId"]),
              "frontier":frontier,"failures":failures,"unresolvedVersionUrls":sorted(set(unresolved)),
              "coverage":"bounded_publisher_navigation","activationEligible":False}
    result["digest"] = sha(canonical(result))
    return result

def main():
    p = argparse.ArgumentParser()
    p.add_argument("--seed", action="append")
    p.add_argument("--max-pages", type=int, default=15)
    p.add_argument("--output", type=Path, help="new private metadata file; never raw text")
    args = p.parse_args()
    batch = capture(args.seed or SEEDS,max_pages=args.max_pages)
    if args.output:
        # A single local portable batch, not a second edition store.
        import os
        fd = os.open(args.output, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
        with os.fdopen(fd,"wb") as out:
            out.write(canonical(batch)+b"\n")
            out.flush()
            os.fsync(out.fileno())
    print(json.dumps({"records":len(batch["records"]), "workIds":len({r["workId"] for r in batch["records"]}),
                      "relations":sum(len(r["relations"]) for r in batch["records"]),
                      "failures":batch["failures"],"frontier":len(batch["frontier"]),
                      "unresolved":len(batch["unresolvedVersionUrls"]),"digest":batch["digest"]}))
    if batch["failures"] or batch["frontier"] or batch["unresolvedVersionUrls"]:
        sys.exit(1)

if __name__=="__main__":
    main()
