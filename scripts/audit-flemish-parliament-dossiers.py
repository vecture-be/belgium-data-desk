"""Bounded Flemish Parliament research audit; no raw payload logging or promotion."""
import argparse
import datetime as dt
import hashlib
import json
import re
import sys
import urllib.request
import urllib.error
from html.parser import HTMLParser
from pathlib import Path

API = "https://ws.vlpar.be/e/opendata/pi/"
PAGE = "https://www.vlaamsparlement.be/nl/parlementaire-documenten/parlementaire-initiatieven/"
LICENSE = "https://www.vlaamsparlement.be/nl/parlementair-werk/dossiers/dossiers/open-data"
CONTROLS = {
    2084504: "1039 (2026-2027)",
    2021864: "804 (2025-2026)",
    1987756: "674 (2025-2026)",
}
MAX_BYTES = 2 * 1024 * 1024

class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None

def fetch(url, accept):
    opener = urllib.request.build_opener(NoRedirect())
    req = urllib.request.Request(url, headers={"Accept": accept, "User-Agent": "BelgiumDataDesk research audit"})
    with opener.open(req, timeout=20) as res:
        raw = res.read(MAX_BYTES + 1)
        if res.status != 200 or len(raw) > MAX_BYTES:
            raise ValueError("invalid response status or size")
        media = res.headers.get_content_type()
        if media != accept and not (accept == "application/json" and media.endswith("+json")):
            raise ValueError("unexpected content type")
        return raw

def digest(raw):
    return hashlib.sha256(raw).hexdigest()

class PageEvidence(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.links = set()
        self.text = []
        self.hidden = 0

    def handle_starttag(self, tag, attrs):
        if tag in ("script", "style"):
            self.hidden += 1
        if tag == "a":
            href = dict(attrs).get("href")
            if href:
                self.links.add(href)

    def handle_endtag(self, tag):
        if tag in ("script", "style") and self.hidden:
            self.hidden -= 1

    def handle_data(self, data):
        if not self.hidden:
            self.text.append(data)

def page_evidence(raw, identity):
    parser = PageEvidence()
    parser.feed(raw.decode("utf-8", errors="strict"))
    parser.close()
    visible = " ".join(" ".join(parser.text).split())
    expected_ref = CONTROLS[identity]
    return {
        "source_url": PAGE + str(identity),
        "sha256": digest(raw),
        "api_link_matches": API + str(identity) in parser.links,
        "reviewed_reference_present": expected_ref in visible,
        "reference": expected_ref,
        "document_link_count": len({u for u in parser.links if u.startswith("https://docs.vlaamsparlement.be/")}),
    }

def unique_object(pairs):
    out = {}
    for key, value in pairs:
        if key in out:
            raise ValueError("duplicate JSON member")
        out[key] = value
    return out

def reject_constant(_):
    raise ValueError("nonfinite JSON value")

def inspect_payload(raw, identity):
    """Report shape and exact native ID candidates, not a guessed schema."""
    data = json.loads(raw.decode("utf-8", errors="strict"),
                      object_pairs_hook=unique_object, parse_constant=reject_constant)
    if not isinstance(data, dict) or not data:
        raise ValueError("expected nonempty JSON object")
    # Only root scalar identifiers; nested authors/document IDs are not dossier identity.
    keys = sorted(data)
    id_fields = [k for k in keys if re.search(r"id$|^id", k, re.I)]
    candidates = [k for k in id_fields if type(data[k]) in (int, str) and str(data[k]) == str(identity)]
    # Shape is intentionally not a field mapping; do not print raw person or text values.
    shapes = {}
    for key in keys[:80]:
        value = data[key]
        entry = {"type": type(value).__name__}
        if isinstance(value, list):
            entry["count"] = len(value)
            objects = [v for v in value[:5] if isinstance(v, dict)]
            entry["sample_item_keys"] = sorted({k for v in objects for k in v})[:60]
        elif isinstance(value, dict):
            entry["keys"] = sorted(value)[:60]
        shapes[key] = entry
    return {
        "source_url": API + str(identity), "sha256": digest(raw),
        "bytes": len(raw), "root_key_count": len(keys), "root_shape": shapes,
        "matching_root_id_candidates": candidates,
        "identity_confirmed": False,
    }

def audit_pair(identity, page_raw, api_raw):
    if identity not in CONTROLS:
        raise ValueError("unreviewed control")
    page = page_evidence(page_raw, identity)
    api = inspect_payload(api_raw, identity)
    return {
        "native_id_requested": identity, "page": page, "api": api,
        "source_link_corroborated": page["api_link_matches"] and page["reviewed_reference_present"],
        "promotion_allowed": False,
    }

def bounded_file(path):
    with path.open("rb") as f:
        raw = f.read(MAX_BYTES + 1)
    if len(raw) > MAX_BYTES:
        raise ValueError("replay exceeds size limit")
    return raw

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--replay-dir", type=Path, help="Local private <id>.html and <id>.json pairs")
    args = parser.parse_args()
    reports = []
    for identity in CONTROLS:
        report = {"native_id_requested": identity, "promotion_allowed": False}
        for kind, url, accept, extension, inspect in (
            ("page", PAGE + str(identity), "text/html", "html", page_evidence),
            ("api", API + str(identity), "application/json", "json", inspect_payload),
        ):
            try:
                raw = bounded_file(args.replay_dir / f"{identity}.{extension}") if args.replay_dir else fetch(url, accept)
                report[kind] = inspect(raw, identity)
            except urllib.error.HTTPError as exc:
                report[kind] = {"error_type": "HTTPError", "status": exc.code}
            except (OSError, ValueError, RecursionError) as exc:
                report[kind] = {"error_type": type(exc).__name__}
        report["source_link_corroborated"] = bool(report["page"].get("api_link_matches") and report["page"].get("reviewed_reference_present"))
        reports.append(report)
    ok = all(r.get("source_link_corroborated") and r["api"].get("matching_root_id_candidates") for r in reports)
    print(json.dumps({"observed_at": dt.datetime.now(dt.timezone.utc).isoformat(),
                      "mode": "private_replay" if args.replay_dir else "live",
                      "publisher": "Vlaams Parlement", "licence_source": LICENSE,
                      "licence_declared": "Modellicentie voor Gratis Hergebruik Vlaanderen v1.0",
                      "coverage": "three reviewed controls, no enumeration",
                      "all_controls_corroborated": bool(ok), "results": reports},
                     ensure_ascii=False, sort_keys=True))
    return 0 if ok else 1

if __name__ == "__main__":
    sys.exit(main())
