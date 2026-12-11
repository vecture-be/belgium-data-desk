"""Bounded research audit of PFWB commission metadata; no raw export or promotion."""
import hashlib
import json
import re
import sys
from datetime import datetime, timezone
from urllib.error import URLError
from urllib.parse import urlencode
from urllib.request import HTTPRedirectHandler, Request, build_opener

ORIGIN = "https://back.pfwb.be/opendata/commission/"
DOCS = "https://www.pfwb.be/opendata"
TERMS = "https://www.pfwb.be/mentions-legales"
MAX_BYTES = 512 * 1024
MAX_PAGES = 12


class EvidenceError(ValueError):
    pass


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        raise EvidenceError("unexpected redirect")


def digest(value):
    return hashlib.sha256(json.dumps(value, ensure_ascii=False, sort_keys=True,
                                     separators=(",", ":"), allow_nan=False).encode()).hexdigest()


def unique_object(pairs):
    out = {}
    for key, value in pairs:
        if key in out:
            raise EvidenceError("duplicate JSON key")
        out[key] = value
    return out


def decode(raw):
    if not isinstance(raw, bytes) or len(raw) > MAX_BYTES:
        raise EvidenceError("response exceeds byte budget or invalid type")
    try:
        return json.loads(raw.decode("utf-8"), object_pairs_hook=unique_object,
                          parse_constant=lambda _: (_ for _ in ()).throw(EvidenceError("nonfinite JSON")))
    except (UnicodeError, json.JSONDecodeError, RecursionError):
        raise EvidenceError("invalid UTF-8/JSON") from None


def native_id(value):
    if not isinstance(value, str) or not re.fullmatch(r"[0-9]{1,24}", value) or int(value) == 0:
        raise EvidenceError("invalid publisher identifier")
    return value


def label(value):
    if not isinstance(value, str) or not value.strip() or len(value) > 4000:
        raise EvidenceError("invalid publisher label")
    return value


def normalize(row, active=None):
    if not isinstance(row, dict):
        raise EvidenceError("commission row is not an object")
    identifier = native_id(row.get("id"))
    state = row.get("is_active")
    if not isinstance(state, str) or state.casefold() not in ("oui", "non"):
        # This is a declared status field, not a person/name field.
        # Report only a small bounded token or the JSON value type.
        token = repr(state) if state is None or type(state) is bool or (
            isinstance(state, str) and len(state) <= 16 and re.fullmatch(r"[A-Za-z0-9 _-]*", state)
        ) else type(state).__name__
        raise EvidenceError("unrecognized active-state label: " + token)
    if active is not None and (state.casefold() == "oui") != active:
        raise EvidenceError("publisher active filter disagrees with row")
    types = row.get("type")
    if not isinstance(types, list) or not types or len(types) > 20:
        raise EvidenceError("invalid commission type collection")
    by_id = {}
    for item in types:
        if not isinstance(item, dict):
            raise EvidenceError("invalid commission type")
        key = native_id(item.get("id"))
        if key in by_id:
            raise EvidenceError("duplicate commission type identity")
        by_id[key] = label(item.get("name"))
    # Project only reviewed fields. No membership, contact, or nested detail fields.
    return {"id": "pfwb:commission:" + identifier, "native_id": identifier,
            "name": label(row.get("name")), "source_active": state, "active_label_interpreted": state.casefold() == "oui",
            "types": [{"id": key, "name": by_id[key]} for key in sorted(by_id)],
            "source": ORIGIN + identifier + "?_format=json",
            "institution": "PFWB", "language": "fr"}


def parse_page(raw, active=None):
    rows = decode(raw)
    if not isinstance(rows, list) or len(rows) > 1000:
        raise EvidenceError("unexpected list envelope or row budget")
    records = {}
    for row in rows:
        record = normalize(row, active)
        key = record["id"]
        if key in records:
            raise EvidenceError("duplicate commission identity within page")
        records[key] = record
    return records


def fetch(params):
    # No caller-supplied host/path; never follow redirects.
    url = ORIGIN + "list?" + urlencode({"_format": "json", **params})
    req = Request(url, headers={"Accept": "application/json",
                               "User-Agent": "BelgiumDataDesk-source-audit/1"})
    with build_opener(NoRedirect()).open(req, timeout=15) as response:
        if response.status != 200 or response.headers.get_content_type() != "application/json":
            raise EvidenceError("unexpected HTTP status or content type")
        raw = response.read(MAX_BYTES + 1)
    if len(raw) > MAX_BYTES:
        raise EvidenceError("response exceeds byte budget")
    return raw


def walk(get, active, size, max_pages=MAX_PAGES, *, enforce_filter=True):
    if type(size) is not int or not 1 <= size <= 50 or type(max_pages) is not int or not 1 <= max_pages <= MAX_PAGES:
        raise EvidenceError("invalid page budget")
    if type(active) is not bool:
        raise EvidenceError("invalid filter")
    records = {}
    pages = []
    offset = 0
    for _ in range(max_pages):
        raw = get({"isActive": int(active), "limit": size, "offset": offset})
        try:
            page = parse_page(raw, active if enforce_filter else None)
        except EvidenceError as exc:
            raise EvidenceError(f"filter={int(active)} offset={offset}: {exc}") from None
        pages.append({"offset": offset, "rows": len(page), "sha256": hashlib.sha256(raw).hexdigest()})
        if len(page) > size:
            raise EvidenceError("publisher exceeded requested page limit")
        if records.keys() & page.keys():
            raise EvidenceError("duplicate commission across pages; offset or edition unstable")
        if not page:
            return records, pages, True
        records.update(page)
        # Even a short page is not treated as an end marker.
        offset += len(page)
    return records, pages, False


def audit(get=fetch):
    start = datetime.now(timezone.utc).isoformat()
    raw_before = get({"isActive": 1})
    baseline = parse_page(raw_before, True)
    if not baseline:
        raise EvidenceError("active baseline is unexpectedly empty")
    first, pages1, ended1 = walk(get, True, 4)
    second, pages2, ended2 = walk(get, True, 5)
    # isActive=0 is not trusted: the live endpoint returned an active row.
    # Preserve the sample, but never treat it as an inactive-only result.
    inactive, inactive_pages, inactive_ended = walk(get, False, 5, max_pages=2, enforce_filter=False)
    unfiltered_first = parse_page(get({"limit": 5, "offset": 0}))
    inactive_first = list(inactive.values())[:inactive_pages[0]["rows"]]
    inactive_first_map = {r["id"]: r for r in inactive_first}
    inactive_mismatches = sum(r["active_label_interpreted"] for r in inactive.values())
    inactive_overlap = len(first.keys() & inactive.keys())
    inactive_filter_consistent = bool(inactive) and inactive_mismatches == 0 and inactive_overlap == 0
    raw_after = get({"isActive": 1})
    after = parse_page(raw_after, True)
    if not ended1 or not ended2:
        raise EvidenceError("active pagination budget exhausted before empty page")
    if not baseline == first == second == after:
        raise EvidenceError("active unpaged and paged representations disagree")
    # A title is not an identity; multiple committees may have the same title.
    names = {}
    type_counts = {}
    for record in first.values():
        names[record["name"]] = names.get(record["name"], 0) + 1
        for item in record["types"]:
            type_counts[item["id"]] = type_counts.get(item["id"], 0) + 1
    return {
        "source": ORIGIN + "list?_format=json",
        "documentation": DOCS, "terms": TERMS,
        "reuse_clearance": "not_established",
        "observed_from": start, "observed_until": datetime.now(timezone.utc).isoformat(),
        "active_count_observed": len(first),
        "active_page_replays_agree": True,
        "active_normalized_sha256": digest(first),
        "unpaged_before_sha256": hashlib.sha256(raw_before).hexdigest(),
        "unpaged_after_sha256": hashlib.sha256(raw_after).hexdigest(),
        "active_pages_size_4": pages1, "active_pages_size_5": pages2,
        "is_active_0_sample_count": len(inactive),
        "inactive_sample_count": len(inactive) if inactive_filter_consistent else None,
        "inactive_filter_sample_consistent": inactive_filter_consistent,
        "inactive_filter_active_label_count": inactive_mismatches,
        "inactive_filter_active_id_overlap": inactive_overlap,
        "inactive_filter_first_page_matches_unfiltered": inactive_first_map == unfiltered_first,
        "inactive_source_state_labels": sorted({r["source_active"] for r in inactive.values()}),
        "active_source_state_labels": sorted({r["source_active"] for r in first.values()}),
        "inactive_pages": inactive_pages, "is_active_0_sample_reached_empty_page": inactive_ended,
        "inactive_sample_reached_empty_page": inactive_ended if inactive_filter_consistent else None,
        "active_type_counts": type_counts,
        "duplicate_active_title_groups": sum(count > 1 for count in names.values()),
        "coverage": "observed API representations only; no historical completeness or mandate dates; an inconsistent inactive filter is withheld",
        "promotion": "not_authorized",
    }


if __name__ == "__main__":
    try:
        print(json.dumps(audit(), ensure_ascii=False, indent=2))
    except (EvidenceError, URLError, OSError) as exc:
        # Never echo upstream payload, arbitrary URLs or personal details.
        print("PFWB audit failed: " + (str(exc) if isinstance(exc, EvidenceError) else type(exc).__name__),
              file=sys.stderr)
        sys.exit(1)
