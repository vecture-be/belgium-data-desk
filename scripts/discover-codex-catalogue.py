#!/usr/bin/env python3
"""Discovery only: official Codex IDs, not an activated legal edition."""
import argparse
import hashlib
import json
import os
import tempfile
import time
from datetime import datetime, timezone
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import build_opener, HTTPRedirectHandler, Request
from urllib.robotparser import RobotFileParser

ROOT = "https://codex.opendata.api.vlaanderen.be"
ENDPOINT = ROOT + "/api/WetgevingDocument"
AGENT = "BelgiumDataDesk-CodexDiscovery"
MAX_BYTES = 8 * 1024 * 1024


def digest(obj):
    return hashlib.sha256(json.dumps(obj, sort_keys=True, separators=(",", ":")).encode()).hexdigest()


def stamp():
    return datetime.now(timezone.utc).isoformat()


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


class Publisher:
    def __init__(self):
        self.opener = build_opener(NoRedirect())
        self.last = 0
        self.interval = 8
        robots = RobotFileParser()
        try:
            raw = self.read(ROOT + "/robots.txt", "text/plain", 128 * 1024)
        except HTTPError as exc:
            if exc.code != 404:
                raise
            robots.parse([])
        else:
            robots.parse(raw.decode("utf-8", errors="strict").splitlines())
        if not robots.can_fetch(AGENT, ENDPOINT):
            raise ValueError("robots disallows catalogue")
        self.interval = max(8, robots.crawl_delay(AGENT) or 0)
        self.robots = robots

    def read(self, url, accept, limit):
        time.sleep(max(0, self.interval - (time.monotonic() - self.last)))
        self.last = time.monotonic()
        with self.opener.open(Request(url, headers={"User-Agent": AGENT, "Accept": accept}), timeout=30) as resp:
            if resp.status != 200 or resp.geturl() != url or resp.headers.get_content_type() != accept:
                raise ValueError("unexpected status, URL or media type")
            raw = resp.read(limit + 1)
            if len(raw) > limit:
                raise ValueError("response exceeds bound")
            return raw

    def __call__(self, skip, take):
        url = f"{ENDPOINT}?skip={skip}&take={take}"
        if not self.robots.can_fetch(AGENT, url):
            raise ValueError("robots disallows page")
        raw = self.read(url, "application/json", MAX_BYTES)
        return json.loads(raw), hashlib.sha256(raw).hexdigest()


def normalize(page, skip, take):
    if not isinstance(page, dict):
        raise ValueError("unexpected page")
    total, rows = page.get("TotaalAantal"), page.get("ResultatenLijst")
    if type(total) is not int or total < 0 or not isinstance(rows, list):
        raise ValueError("invalid catalogue shape")
    if len(rows) != min(take, max(0, total - skip)):
        raise ValueError("unexpected page size")
    result = []
    for row in rows:
        if not isinstance(row, dict):
            raise ValueError("invalid row")
        native, flag = row.get("Id"), row.get("HeeftInhoud")
        if type(native) is not int or native <= 0 or (flag is not None and type(flag) is not bool):
            raise ValueError("invalid native ID or content flag")
        result.append({"documentId": native, "hasPublisherContent": flag})
    if len({r["documentId"] for r in result}) != len(result):
        raise ValueError("duplicate document ID within page")
    return total, result


def discover(fetch, take=1000, max_pages=2):
    if not 1 <= take <= 1000 or not 1 <= max_pages <= 100:
        raise ValueError("invalid request budget")
    pages, seen, expected = [], set(), None
    for _ in range(max_pages):
        skip = len(seen)
        payload, raw_hash = fetch(skip, take)
        total, records = normalize(payload, skip, take)
        if expected is not None and total != expected:
            raise ValueError("publisher total changed during scan")
        expected = total
        ids = {r["documentId"] for r in records}
        if seen & ids:
            raise ValueError("duplicate document ID across pages")
        seen.update(ids)
        pages.append({"skip": skip, "take": take, "observedAt": stamp(),
                      "rawSha256": raw_hash, "recordsSha256": digest(records), "records": records})
        if len(seen) == total:
            break
    # Re-read boundaries to catch obvious offset drift. This does not prove a snapshot.
    for p in (pages if len(pages) == 1 else [pages[0], pages[-1]]):
        payload, _ = fetch(p["skip"], take)
        total, records = normalize(payload, p["skip"], take)
        if total != expected or digest(records) != p["recordsSha256"]:
            raise ValueError("publisher boundary changed during scan")
    records = [r for p in pages for r in p["records"]]
    return {"schema": "codex-document-discovery/v1", "source": ENDPOINT,
            "observedAt": stamp(), "publisherTotal": expected, "observed": len(seen),
            "nextSkip": len(seen), "offsetsExhausted": len(seen) == expected,
            "snapshotGuaranteed": False, "activationEligible": False,
            "contentFlagCounts": {str(v): sum(r["hasPublisherContent"] is v for r in records)
                                  for v in (True, False, None)},
            "recordsSha256": digest(records), "pages": pages}


def write_new(path, obj):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, temporary = tempfile.mkstemp(dir=path.parent)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump(obj, f, sort_keys=True, separators=(",", ":"))
            f.write("\n")
            f.flush()
            os.fsync(f.fileno())
        # Atomic create without replacing an earlier evidence file.
        os.link(temporary, path)
    finally:
        os.unlink(temporary)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--take", type=int, default=1000)
    parser.add_argument("--max-pages", type=int, default=2)
    parser.add_argument("--out", required=True)
    args = parser.parse_args()
    result = discover(Publisher(), args.take, args.max_pages)
    write_new(args.out, result)
    print(json.dumps({k: v for k, v in result.items() if k != "pages"}, sort_keys=True))


if __name__ == "__main__":
    main()
