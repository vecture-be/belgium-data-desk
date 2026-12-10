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
# Observed in live audit 48653788002, not guessed from document numbers.
RELATED_CONTROLS = {2084504: 2099991, 2021864: 2084650, 1987756: 1998448}
MAX_BYTES = 2 * 1024 * 1024

class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None

def fetch(url, accept, *, max_bytes=MAX_BYTES):
    opener = urllib.request.build_opener(NoRedirect())
    req = urllib.request.Request(url, headers={"Accept": accept, "User-Agent": "BelgiumDataDesk research audit"})
    with opener.open(req, timeout=20) as res:
        raw = res.read(max_bytes + 1)
        if res.status != 200:
            raise ValueError("invalid response status")
        if len(raw) > max_bytes:
            raise ValueError("response exceeds size limit")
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

def source_scalar(value):
    # Source labels and date representations, not inferred dates or outcome codes.
    return value if isinstance(value, str) and len(value) <= 200 else None

def normalize_initiative(data, identity):
    if type(data.get("id")) is not int or data["id"] != identity:
        raise ValueError("native initiative identity mismatch")
    number, year = data.get("nummer"), data.get("zittingsjaar")
    if type(number) is not str or type(year) is not str or f"{number} ({year})" != CONTROLS[identity]:
        raise ValueError("initiative reference mismatch")
    for key in ("parlementair-initiatief", "procedureverloop", "status", "staatsblad", "stemming"):
        if not isinstance(data.get(key), list) or any(not isinstance(item, dict) for item in data[key]):
            raise ValueError("initiative collection shape mismatch")
    related = []
    seen = set()
    for item in data["parlementair-initiatief"]:
        native = item.get("id")
        if type(native) is not int or native <= 0 or native in seen:
            raise ValueError("invalid or duplicate related initiative identity")
        seen.add(native)
        related.append({"native_id": native, "number": source_scalar(item.get("nummer")),
                        "session": source_scalar(item.get("zittingsjaar")),
                        "sequence": source_scalar(item.get("volgnr")),
                        "publisher_status": source_scalar(item.get("bodh-status")),
                        "publisher_date": source_scalar(item.get("bodh-datum")),
                        "self_reference": native == identity})
    return {"native_id": identity, "reference": CONTROLS[identity],
            "sequence": source_scalar(data.get("volgnr")),
            "related_initiatives": related,
            "procedure_observations": [
                {"source_position": i, "publisher_date": source_scalar(item.get("datum")),
                 "publisher_status": source_scalar(item.get("status")),
                 "status_value_type": type(item.get("status")).__name__,
                 "document_type": source_scalar(item.get("documentType"))}
                for i, item in enumerate(data["procedureverloop"])
            ],
            "publisher_status_observations": [
                {"label": source_scalar(item.get("status")), "value_type": type(item.get("status")).__name__}
                for item in data["status"]
            ],
            "gazette_entries": len(data["staatsblad"]), "vote_entries": len(data["stemming"]),
            "legal_force": "not_established"}

def decode_object(raw):
    data = json.loads(raw.decode("utf-8", errors="strict"),
                      object_pairs_hook=unique_object, parse_constant=reject_constant)
    if not isinstance(data, dict) or not data:
        raise ValueError("expected nonempty JSON object")
    return data

def corroborate_related(parent, raw, expected_id):
    """Compare the explicit embedded record to its independent API detail."""
    matches = [item for item in parent["related_initiatives"]
               if item["native_id"] == expected_id and not item["self_reference"]]
    if len(matches) != 1:
        raise ValueError("reviewed relation missing from parent")
    embedded = matches[0]
    detail = decode_object(raw)
    if type(detail.get("id")) is not int or detail["id"] != expected_id:
        raise ValueError("related detail identity mismatch")
    fields = {"number": "nummer", "session": "zittingsjaar", "sequence": "volgnr"}
    agreement = {field: isinstance(embedded[field], str) and bool(embedded[field])
                 and embedded[field] == detail.get(native)
                 for field, native in fields.items()}
    return {"native_id": expected_id, "source_url": API + str(expected_id),
            "sha256": digest(raw), "field_agreement": agreement,
            "detail_identity_corroborated": all(agreement.values()),
            "document_type": source_scalar(detail.get("objecttype", {}).get("naam"))
                if isinstance(detail.get("objecttype"), dict) else None}

def inspect_payload(raw, identity):
    """Report observed shape plus schema-specific evidence for reviewed controls."""
    data = decode_object(raw)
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
    normalized = normalize_initiative(data, identity) if "nummer" in data and identity in CONTROLS else None
    return {
        "source_url": API + str(identity), "sha256": digest(raw),
        "bytes": len(raw), "root_key_count": len(keys), "root_shape": shapes,
        "matching_root_id_candidates": candidates,
        "identity_confirmed": normalized is not None,
        "normalized": normalized,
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

def bounded_file(path, *, max_bytes=MAX_BYTES):
    with path.open("rb") as f:
        raw = f.read(max_bytes + 1)
    if len(raw) > max_bytes:
        raise ValueError("replay exceeds size limit")
    return raw

# Independently reviewed public initiative pages, not search-derived status guesses.
LIFECYCLE_CONTROLS = {
    2061362: {"number": "943", "sequence": "1", "adopted": "2026-07-15", "sanctioned": "2026-07-17", "published": "2026-07-29", "gazette_number": "167", "reviewed_vote_scopes": {"community": [114, 0, 1], "region": [109, 0, 1]}},
    2020891: {"number": "797", "sequence": "1", "adopted": "2026-06-03", "sanctioned": "2026-06-05", "published": "2026-06-17", "gazette_number": "131", "reviewed_vote_scopes": {"unlabelled": [63, 1, 40]}},
}
MEETING_CONTROLS = {2061362: 2054504, 2020891: 2033648}
MEETING_API = "https://ws.vlpar.be/e/opendata/verg/"
MEETING_MAX_BYTES = 8 * 1024 * 1024
# Reviewed Gazette text, 2026-12-10; scoped immutable observation, not an as-of legal-status assertion.
GAZETTE_CONTROLS = {
    2061362: {"numac": "2026005703", "published": "2026-07-29", "sanctioned": "2026-07-17", "adopted": "2026-07-15", "number": "943", "commencement": {"article": 4, "stated_date": "2026-08-01", "earlier_dates_per_provision_possible": False}},
    2020891: {"numac": "2026004430", "published": "2026-06-17", "sanctioned": "2026-06-05", "adopted": "2026-06-03", "number": "797", "commencement": {"article": 6, "stated_date": "2027-12-31", "earlier_dates_per_provision_possible": True}},
}
LIFECYCLE_LABELS = {
    "aangenomen in plenaire vergadering": "adopted",
    "bekrachtigd en afgekondigd": "sanctioned",
    "bekendgemaakt in Belgisch Staatsblad": "published",
}

def publisher_day(value):
    # Source timestamps retain offsets; use the stated local calendar date, not UTC.
    if not isinstance(value, str):
        return None
    try:
        if re.fullmatch(r"\d{4}-\d{2}-\d{2}", value):
            return dt.date.fromisoformat(value).isoformat()
        if not re.fullmatch(r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:Z|[+-]\d{2}:?\d{2})", value):
            return None
        timestamp = dt.datetime.fromisoformat(value)
        return timestamp.date().isoformat() if timestamp.tzinfo else None
    except ValueError:
        return None

def assess_lifecycle(procedure, gazette):
    dates = {stage: [] for stage in LIFECYCLE_LABELS.values()}
    for item in procedure:
        stage = LIFECYCLE_LABELS.get(item.get("status"))
        if stage:
            dates[stage].append(publisher_day(item.get("datum")))
    # Repeated identical dated observations are not conflicting; distinct or missing dates are.
    unique = {stage: values[0] if values and values[0] is not None and len(set(values)) == 1 else None
              for stage, values in dates.items()}
    conflicting = [stage for stage, values in dates.items() if values and (None in values or len(set(values)) > 1)]
    chronology = None
    if all(unique.values()):
        chronology = unique["adopted"] <= unique["sanctioned"] <= unique["published"]
    entries = []
    for item in gazette:
        raw_date = source_scalar(item.get("publicatieDatum"))
        entries.append({"number": source_scalar(item.get("nummer")),
                        "reference": source_scalar(item.get("referentieNr")),
                        "publication_date_raw": raw_date,
                        "publication_day": publisher_day(raw_date),
                        "url": source_scalar(item.get("url"))})
    # This is corroboration within the Parliament feed only, not independent Gazette verification.
    matching = [e for e in entries if unique["published"] and e["publication_day"] == unique["published"]]
    return {"dates": unique, "conflicting_stages": conflicting, "chronology_consistent": chronology,
            "gazette_entries": entries, "publication_metadata_state": (
                "not_observed" if not entries else
                "corroborated_in_parliament_feed" if len(entries) == 1 and len(matching) == 1
                and matching[0]["number"] and matching[0]["reference"] and chronology is True
                else "unresolved_or_conflicting"),
            "legal_force": "not_established"}

def reconcile_reviewed_gazette(lifecycle, control):
    entries = lifecycle["gazette_entries"]
    if len(entries) != 1:
        return {"state": "unresolved", "commencement": None}
    entry = entries[0]
    agreement = {"numac": entry["reference"] == control["numac"],
                 "publication_day": entry["publication_day"] == control["published"],
                 **{stage: lifecycle["dates"][stage] == control[stage]
                    for stage in ("adopted", "sanctioned", "published")}}
    matched = all(agreement.values()) and lifecycle["publication_metadata_state"] == "corroborated_in_parliament_feed"
    return {"state": "matches_independently_reviewed_gazette" if matched else "conflicting_or_incomplete",
            "field_agreement": agreement,
            "source_url": "https://www.ejustice.just.fgov.be/cgi/api2.pl?lg=nl&numac=" + control["numac"] + "&pd=" + control["published"],
            "reviewed_on": "2026-12-10",
            "commencement": dict(control["commencement"]) if matched else None,
            "legal_force": "not_established"}

def inspect_lifecycle(raw, identity):
    data = decode_object(raw)
    control = LIFECYCLE_CONTROLS[identity]
    if type(data.get("id")) is not int or data["id"] != identity or any(data.get(k) != v for k, v in (("nummer", control["number"]), ("volgnr", control["sequence"]), ("zittingsjaar", "2025-2026"))):
        raise ValueError("lifecycle control identity mismatch")
    result = {"native_id": identity, "source_url": API + str(identity), "sha256": digest(raw),
              "reference": control["number"] + " (2025-2026)", "legal_force": "not_established"}
    for key in ("procedureverloop", "status", "staatsblad", "stemming"):
        items = data.get(key)
        if not isinstance(items, list) or any(not isinstance(item, dict) for item in items):
            raise ValueError("lifecycle collection shape mismatch")
        if key in ("procedureverloop", "status"):
            result[key] = [{"status": source_scalar(item.get("status")), "datum": source_scalar(item.get("datum"))} for item in items]
        else:
            # Only schema and explicitly reviewed numeric/date fields. Never log individual voters.
            result[key] = [{"keys": sorted(item), "fields": {
                k: {"type": type(v).__name__, **({"count": len(v)} if isinstance(v, list) else {"keys": sorted(v)} if isinstance(v, dict) else {})}
                for k, v in item.items()}} for item in items]
    result["lifecycle"] = assess_lifecycle(data["procedureverloop"], data["staatsblad"])
    result["html_control_agreement"] = {stage: result["lifecycle"]["dates"][stage] == control[stage]
                                        for stage in LIFECYCLE_LABELS.values()}
    result["html_control_agreement"]["gazette_number"] = any(
        entry["number"] == control["gazette_number"] for entry in result["lifecycle"]["gazette_entries"])
    result["root_vote_evidence"] = "not_observed" if not data["stemming"] else "unmapped"
    result["reviewed_gazette"] = reconcile_reviewed_gazette(result["lifecycle"], GAZETTE_CONTROLS[identity])
    # Identify the grain of explicit meeting/agenda objects without exposing personal data.
    result["procedure_link_shape"] = [
        {"position": i, "fields": {k: {"type": type(v).__name__, "keys": sorted(v) if isinstance(v, dict) else []}
                                    for k, v in item.items() if k in ("vergadering", "agendalijn")}}
        for i, item in enumerate(data["procedureverloop"]) if "vergadering" in item or "agendalijn" in item]
    result["meeting_ids"] = sorted({item["vergadering"]["id"] for item in data["procedureverloop"]
                                    if isinstance(item.get("vergadering"), dict)
                                    and type(item["vergadering"].get("id")) is int})
    return result

def meeting_initiative_occurrences(meeting, initiative, expected_reference):
    """Only publisher-declared initiative arrays, not arbitrary matching integer IDs."""
    def rows(parent, field):
        value = parent.get(field)
        if not isinstance(value, list) or any(not isinstance(item, dict) for item in value):
            raise ValueError("meeting collection shape mismatch")
        return value

    matches = []
    def visit(line, source, position):
        for ref in rows(line, "parlementair-initiatief") if "parlementair-initiatief" in line else []:
            if type(ref.get("id")) is int and ref["id"] == initiative:
                agreement = {field: ref.get(field) == value for field, value in expected_reference.items()}
                matches.append({"source": source, "position": position, "field_agreement": agreement})
    for i, item in enumerate(rows(meeting, "agenda-item")):
        for j, line in enumerate(rows(item, "agenda-lijn")):
            visit(line, "agenda", [i, j])
    for i, line in enumerate(rows(meeting, "journaallijn")):
        visit(line, "journal", [i])
    sources = {m["source"] for m in matches if all(m["field_agreement"].values())}
    return {"occurrences": matches, "sources": sorted(sources),
            "link_corroborated": sources == {"agenda", "journal"} and all(all(m["field_agreement"].values()) for m in matches),
            "vote_link_corroborated": False}

def inspect_meeting(raw, expected_meeting, initiative):
    envelope = decode_object(raw)
    data = envelope.get("vergadering")
    if not isinstance(data, dict):
        data = {}
    if type(data.get("id")) is not int or data["id"] != expected_meeting:
        return {"meeting_id": expected_meeting, "source_url": MEETING_API + str(expected_meeting),
                "sha256": digest(raw), "root_keys": sorted(envelope),
                "root_id_type": type(data.get("id")).__name__,
                "root_id": data.get("id") if type(data.get("id")) is int else None,
                "nested_root_shapes": {k: {"keys": sorted(v), "id_type": type(v.get("id")).__name__,
                                            "id_matches": type(v.get("id")) is int and v["id"] == expected_meeting}
                                       for k, v in envelope.items() if isinstance(v, dict)},
                "vote_identity_confirmed": False, "error_type": "meeting_identity_mismatch"}
    # Bounded schema diagnostics on only paths containing the exact initiative ID
    # or explicitly named voting containers; never echo member-level values.
    paths = []
    stack = [(data, "$.vergadering", 0)]
    visited = 0
    while stack:
        node, path, depth = stack.pop()
        visited += 1
        if visited > 100000 or depth > 24:
            raise ValueError("meeting structure exceeds audit limit")
        if isinstance(node, dict):
            if type(node.get("id")) is int and node["id"] == initiative:
                paths.append({"path": path, "kind": "exact_id_candidate", "keys": sorted(node)})
            for key, value in node.items():
                child = path + "." + key
                if "stem" in key.lower() and isinstance(value, (list, dict)) and value:
                    paths.append({"path": child, "kind": "vote_container",
                                  "count": len(value), "keys": sorted(value) if isinstance(value, dict)
                                  else sorted({k for item in value[:3] if isinstance(item, dict) for k in item})})
                if isinstance(value, (dict, list)):
                    stack.append((value, child, depth + 1))
        elif isinstance(node, list):
            stack.extend((v, path + "[" + str(i) + "]", depth + 1)
                         for i, v in enumerate(node) if isinstance(v, (dict, list)))
    control = LIFECYCLE_CONTROLS.get(initiative)
    relation = meeting_initiative_occurrences(data, initiative, {"nummer": control["number"], "zittingsjaar": "2025-2026", "volgnr": control["sequence"]}) if control else None
    return {"meeting_id": expected_meeting, "source_url": MEETING_API + str(expected_meeting),
            "sha256": digest(raw), "root_keys": sorted(envelope), "meeting_identity_confirmed": True, "candidate_paths": paths[:80],
            "initiative_relationship": relation,
            "candidate_path_count": len(paths), "vote_identity_confirmed": False}

def audit_lifecycle(replay_dir):
    results = []
    for identity in LIFECYCLE_CONTROLS:
        try:
            raw = bounded_file(replay_dir / f"{identity}.json") if replay_dir else fetch(API + str(identity), "application/json")
            result = inspect_lifecycle(raw, identity)
            meeting = MEETING_CONTROLS[identity]
            if meeting not in result["meeting_ids"]:
                result["meeting_probe"] = {"error_type": "meeting_not_linked"}
            else:
                try:
                    meeting_raw = bounded_file(replay_dir / f"meeting-{meeting}.json", max_bytes=MEETING_MAX_BYTES) if replay_dir else fetch(MEETING_API + str(meeting), "application/json", max_bytes=MEETING_MAX_BYTES)
                    result["meeting_probe"] = inspect_meeting(meeting_raw, meeting, identity)
                except urllib.error.HTTPError as exc:
                    result["meeting_probe"] = {"error_type": "HTTPError", "status": exc.code}
                except (OSError, ValueError, RecursionError) as exc:
                    result["meeting_probe"] = {"error_type": type(exc).__name__, "reason": str(exc) if type(exc) is ValueError and str(exc) in ("response exceeds size limit", "invalid response status", "unexpected content type", "meeting identity mismatch", "meeting structure exceeds audit limit", "replay exceeds size limit") else "unclassified"}
            results.append(result)
        except urllib.error.HTTPError as exc:
            results.append({"native_id": identity, "error_type": "HTTPError", "status": exc.code})
        except (OSError, ValueError, RecursionError) as exc:
            results.append({"native_id": identity, "error_type": type(exc).__name__})
    ok = all("sha256" in r and all(r["html_control_agreement"].values()) and r["lifecycle"]["publication_metadata_state"] == "corroborated_in_parliament_feed" and r["reviewed_gazette"]["state"] == "matches_independently_reviewed_gazette" for r in results)
    meeting_ok = all((r.get("meeting_probe", {}).get("initiative_relationship") or {}).get("link_corroborated") is True for r in results)
    print(json.dumps({"observed_at": dt.datetime.now(dt.timezone.utc).isoformat(),
                      "mode": "private_replay" if replay_dir else "live",
                      "lifecycle_controls_retrieved": ok, "meeting_controls_corroborated": meeting_ok, "promotion_allowed": False,
                      "results": results}, ensure_ascii=False, sort_keys=True))
    return 0 if ok and meeting_ok else 1

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--replay-dir", type=Path, help="Local private <id>.html and <id>.json pairs")
    parser.add_argument("--lifecycle", action="store_true", help="Audit adopted and published initiative controls")
    args = parser.parse_args()
    if args.lifecycle:
        return audit_lifecycle(args.replay_dir)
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
        parent = report["api"].get("normalized")
        related_id = RELATED_CONTROLS[identity]
        if parent:
            try:
                raw = bounded_file(args.replay_dir / f"{related_id}.json") if args.replay_dir else fetch(API + str(related_id), "application/json")
                report["related_detail"] = corroborate_related(parent, raw, related_id)
            except urllib.error.HTTPError as exc:
                report["related_detail"] = {"error_type": "HTTPError", "status": exc.code}
            except (OSError, ValueError, RecursionError) as exc:
                report["related_detail"] = {"error_type": type(exc).__name__}
        reports.append(report)
    related_ok = all(r.get("related_detail", {}).get("detail_identity_corroborated") for r in reports)
    api_ok = all(r["api"].get("normalized") for r in reports)
    ok = all(r.get("source_link_corroborated") and r["api"].get("normalized") for r in reports)
    print(json.dumps({"observed_at": dt.datetime.now(dt.timezone.utc).isoformat(),
                      "mode": "private_replay" if args.replay_dir else "live",
                      "publisher": "Vlaams Parlement", "licence_source": LICENSE,
                      "licence_declared": "Modellicentie voor Gratis Hergebruik Vlaanderen v1.0",
                      "coverage": "three reviewed controls, no enumeration",
                      "all_controls_corroborated": bool(ok), "all_api_controls_validated": bool(api_ok),
                      "all_related_details_corroborated": bool(related_ok), "results": reports},
                     ensure_ascii=False, sort_keys=True))
    return 0 if api_ok and related_ok else 1

if __name__ == "__main__":
    sys.exit(main())
