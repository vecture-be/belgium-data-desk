"""PFWB committee detail and event relationship evidence; no directory ingestion."""
import argparse
import hashlib
import json
import re
import sys
import unittest
from collections import Counter
from datetime import datetime, timezone
from urllib.parse import urlencode
from urllib.request import build_opener, HTTPRedirectHandler, Request

BASE = "https://back.pfwb.be/opendata/"
MAX_BYTES = 2 * 1024 * 1024
MAX_REQUESTS = 18


class EvidenceError(ValueError):
    pass


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        raise EvidenceError("redirect_not_allowed")


def require(ok, reason):
    if not ok:
        raise EvidenceError(reason)


def native_id(value):
    require(isinstance(value, str) and re.fullmatch(r"[0-9]{1,24}", value) and int(value) > 0,
            "invalid_native_identifier")
    return value


def label(value):
    require(isinstance(value, str) and 0 < len(value.strip()) <= 4000, "invalid_label")
    return value


def strict_object(pairs):
    result = {}
    for key, value in pairs:
        require(key not in result, "duplicate_json_key")
        result[key] = value
    return result


def types(value):
    require(isinstance(value, list) and 0 < len(value) <= 64, "invalid_type_list")
    result = {}
    for item in value:
        require(isinstance(item, dict), "invalid_type")
        key = native_id(item.get("id"))
        require(key not in result, "duplicate_type_id")
        result[key] = label(item.get("name"))
    return result


def rows(payload, limit):
    require(isinstance(payload, list) and len(payload) <= limit, "unexpected_list_or_limit")
    result = {}
    for row in payload:
        require(isinstance(row, dict), "invalid_row")
        key = native_id(row.get("id"))
        require(key not in result, "duplicate_id")
        result[key] = row
    return result


class Client:
    def __init__(self):
        self.opener = build_opener(NoRedirect())
        self.evidence = []

    def get(self, kind, key=None, **params):
        require(len(self.evidence) < MAX_REQUESTS, "request_budget_exceeded")
        if kind == "committee_list":
            require(key is None and not params, "invalid_committee_list_control")
            path, params = "commission/list", {"isActive": 1}
        elif kind == "committee_detail":
            require(not params, "unexpected_detail_params")
            path = "commission/" + native_id(key)
        elif kind == "event_types":
            require(key is None and not params, "unexpected_type_params")
            path = "event/types"
        elif kind == "event_list":
            require(key is None and set(params) <= {"type", "limit", "commissionId", "year"},
                    "invalid_event_control_params")
            native_id(params.get("type"))
            require(type(params.get("limit")) is int and 1 <= params["limit"] <= 10,
                    "invalid_event_limit")
            if "commissionId" in params:
                native_id(params["commissionId"])
            if "year" in params:
                require(type(params["year"]) is int and 1900 <= params["year"] <= 2100,
                        "invalid_event_year")
            path = "event/list"
        elif kind == "event_detail":
            require(not params, "unexpected_detail_params")
            path = "event/" + native_id(key)
        else:
            raise EvidenceError("unsupported_control")
        url = BASE + path + "?" + urlencode({"_format": "json", **params})
        observation = {"url": url, "observedAt": datetime.now(timezone.utc).isoformat()}
        self.evidence.append(observation)
        with self.opener.open(Request(url, headers={"Accept": "application/json",
                                                   "User-Agent": "BelgiumDataDesk-source-audit/1"}),
                              timeout=15) as response:
            require(response.geturl() == url and response.status == 200, "unexpected_response")
            require(response.headers.get_content_type() == "application/json", "unexpected_content_type")
            data = response.read(MAX_BYTES + 1)
            require(len(data) <= MAX_BYTES, "byte_budget_exceeded")
            observation.update(bytes=len(data), sha256=hashlib.sha256(data).hexdigest(),
                               lastModified=response.headers.get("Last-Modified"))
        return json.loads(data.decode("utf-8", errors="strict"), object_pairs_hook=strict_object,
                          parse_constant=lambda _: (_ for _ in ()).throw(EvidenceError("invalid_json_constant")))


def active_control(row):
    """Minimal comparison fields, not another normalized directory or snapshot."""
    require(isinstance(row, dict) and row.get("is_active") == "Oui", "not_active_control")
    return {"id": native_id(row.get("id")), "name": label(row.get("name")),
            "active": row["is_active"], "types": types(row.get("type"))}


def scalar_evidence(row, key, expected, validator):
    if key not in row:
        return "absent"
    try:
        actual = validator(row[key])
    except EvidenceError:
        return "unverified_shape"
    return "matched" if actual == expected else "disagrees"


def pair_evidence(row, key, expected):
    return scalar_evidence(row, key, expected, types)


def committee_detail_evidence(payload, control, registry):
    if not isinstance(payload, dict):
        return {"identity": "unverified", "reason": "unexpected_detail_envelope"}
    fields = {
        "id": scalar_evidence(payload, "id", control["id"], native_id),
        "name": scalar_evidence(payload, "name", control["name"], label),
        "is_active": scalar_evidence(payload, "is_active", control["active"], label),
    }
    identity = ("disagreement" if "disagrees" in fields.values()
                else "corroborated" if all(value == "matched" for value in fields.values())
                else "unverified")
    return {
        "identity": identity, "fields": fields,
        "listTypeField": pair_evidence(payload, "type", control["types"]),
        "detailEventTypeField": pair_evidence(payload, "event_type", control["types"]),
        "registryTypePairs": "matched" if all(registry.get(key) == value
                                             for key, value in control["types"].items()) else "disagrees",
        "classificationEvidence": "same_publisher_id_label_pairs_only",
    }


def explicit_commissions(row):
    """Only explicit publisher IDs qualify. Titles and filter membership never create links."""
    if "commission" not in row:
        return "absent", None
    relations = row["commission"]
    if not isinstance(relations, list) or len(relations) > 64:
        return "unverified_shape", None
    ids = set()
    for item in relations:
        try:
            require(isinstance(item, dict) and item.get("type") == "commission",
                    "unexpected_relation_kind")
            key = native_id(item.get("id"))
            require(key not in ids, "duplicate_relation")
        except EvidenceError:
            return "unverified_shape", None
        ids.add(key)
    return ("declared" if ids else "explicit_empty"), sorted(ids)


def event_evidence(row, requested_type, requested_committee=None):
    key = native_id(row.get("id"))
    try:
        type_status = "matched" if requested_type in types(row.get("type")) else "disagrees"
    except EvidenceError:
        type_status = "unverified"
    shape, ids = explicit_commissions(row)
    membership = "not_requested"
    if requested_committee is not None:
        membership = ("unverified" if ids is None else
                      "matched" if requested_committee in ids else
                      "disagrees" if ids else "explicit_empty")
    return {"eventId": key, "eventSourceId": "pfwb:event:" + key,
            "typeFilter": type_status, "commissionField": shape,
            "committeeFilter": membership,
            "explicitCommissionIds": ids,
            "explicitCommissionSourceIds": None if ids is None else ["pfwb:commission:" + i for i in ids]}


def summarize_events(payload, requested_type, limit, requested_committee=None):
    observed = [event_evidence(row, requested_type, requested_committee)
                for row in rows(payload, limit).values()]
    return {"rows": len(observed), "scope": "bounded_sample_only",
            "typeFilterCounts": dict(Counter(row["typeFilter"] for row in observed)),
            "committeeFilterCounts": dict(Counter(row["committeeFilter"] for row in observed)),
            "commissionFieldCounts": dict(Counter(row["commissionField"] for row in observed)),
            "events": observed}


def event_detail_evidence(payload, expected):
    if not isinstance(payload, dict):
        return {"identity": "unverified", "relations": "unverified"}
    identity = scalar_evidence(payload, "id", expected["eventId"], native_id)
    _, ids = explicit_commissions(payload)
    previous = expected["explicitCommissionIds"]
    relation = ("unverified" if identity != "matched" or ids is None or previous is None
                else "matched" if ids == previous else "disagrees")
    return {"identity": identity, "relations": relation}


def audit(get):
    # Directory completeness, page stability and inactive semantics belong to PR #427.
    # This one active list is only an identity control for the detail requests.
    controls = {key: active_control(row)
                for key, row in rows(get("committee_list"), 64).items()}
    require(bool(controls), "empty_committee_control")
    registry = types(get("event_types"))
    detail = {}
    selected_types = set()
    for key, record in sorted(controls.items()):
        kinds = set(record["types"])
        if not kinds - selected_types or len(detail) >= 5:
            continue
        detail[key] = committee_detail_evidence(get("committee_detail", key), record, registry)
        selected_types.update(kinds)
    permanent = next((record for record in controls.values() if "186" in record["types"]), None)
    require(permanent is not None, "no_permanent_committee_control")
    # Publisher documentation gives this type-filter example; verify rather than trust.
    type_control = summarize_events(get("event_list", type="186", limit=10), "186", 10)
    # The publisher defines year as web publication year, not meeting year.
    year = datetime.now(timezone.utc).year
    filtered = summarize_events(get("event_list", type="186", limit=5,
                                    commissionId=permanent["id"], year=year),
                                "186", 5, permanent["id"])
    event_details = {}
    for event in filtered["events"]:
        if event["committeeFilter"] == "matched" and len(event_details) < 2:
            event_details[event["eventId"]] = event_detail_evidence(
                get("event_detail", event["eventId"]), event)
    return {
        "activeIdentityControls": len(controls),
        "committeeDetails": detail,
        "eventTypeRegistryRecords": len(registry),
        "typeFilteredEventControl": type_control,
        "committeeFilteredEventControl": {"requestedCommitteeId": permanent["id"],
                                          "websitePublicationYear": year, **filtered},
        "eventDetailControls": event_details,
        "coverage": "bounded source controls only; no meeting completion or historical completeness",
        "reuseClearance": "unverified",
    }


# Fixtures reproduce only reviewed structural fields, not complete source payloads.
def committee_row():
    return {"id": "498001", "name": "commission des Poursuites", "is_active": "Oui",
            "type": [{"id": "188", "name": "Commissions des poursuites"}]}


def event_row(key="6216", kind="186", ids=("498097",)):
    row = {"id": key, "type": [{"id": kind, "name": "source label"}]}
    if ids is not None:
        row["commission"] = [{"id": i, "type": "commission"} for i in ids]
    return row


class Tests(unittest.TestCase):
    def test_detail_identity_and_separate_type_field(self):
        row = committee_row()
        control = active_control(row)
        row["event_type"] = row.pop("type")
        row["members"] = [{"private": "do not log"}]
        observed = committee_detail_evidence(row, control, {"188": "Commissions des poursuites"})
        self.assertEqual(observed["identity"], "corroborated")
        self.assertEqual(observed["listTypeField"], "absent")
        self.assertEqual(observed["detailEventTypeField"], "matched")
        self.assertEqual(observed["registryTypePairs"], "matched")
        self.assertNotIn("do not log", json.dumps(observed))
        self.assertEqual(committee_detail_evidence(dict(row, id="9"), control, {})["identity"],
                         "disagreement")

    def test_filter_membership_does_not_invent_links(self):
        missing = event_evidence(event_row(ids=None), "186", "498097")
        self.assertIsNone(missing["explicitCommissionIds"])
        self.assertEqual(missing["committeeFilter"], "unverified")
        self.assertEqual(event_evidence(event_row(ids=()), "186", "498097")["committeeFilter"],
                         "explicit_empty")
        mismatch = event_evidence(event_row(kind="7", ids=("498098",)), "186", "498097")
        self.assertEqual(mismatch["typeFilter"], "disagrees")
        self.assertEqual(mismatch["committeeFilter"], "disagrees")

    def test_native_relationships(self):
        matched = event_evidence(event_row(ids=("498097", "498098")), "186", "498097")
        self.assertEqual(matched["committeeFilter"], "matched")
        self.assertEqual(matched["explicitCommissionSourceIds"],
                         ["pfwb:commission:498097", "pfwb:commission:498098"])
        bad = event_row(ids=("498097", "498097"))
        self.assertEqual(explicit_commissions(bad), ("unverified_shape", None))
        bad["commission"] = [{"id": "498097", "type": "deputy"}]
        self.assertEqual(explicit_commissions(bad), ("unverified_shape", None))

    def test_detail_requires_exact_identity(self):
        expected = event_evidence(event_row(), "186", "498097")
        self.assertEqual(event_detail_evidence(event_row(), expected),
                         {"identity": "matched", "relations": "matched"})
        self.assertEqual(event_detail_evidence(event_row(key="9"), expected)["relations"], "unverified")
        self.assertEqual(event_detail_evidence(event_row(ids=None), expected)["relations"], "unverified")
        self.assertEqual(event_detail_evidence(event_row(ids=("9",)), expected)["relations"], "disagrees")

    def test_bounded_sample(self):
        result = summarize_events([event_row(), event_row("6221", "7", None)], "186", 2)
        self.assertEqual(result["typeFilterCounts"], {"matched": 1, "disagrees": 1})
        self.assertEqual(result["commissionFieldCounts"], {"declared": 1, "absent": 1})
        with self.assertRaises(EvidenceError):
            summarize_events([event_row(), event_row()], "186", 2)
        with self.assertRaises(EvidenceError):
            summarize_events([event_row(), event_row("2")], "186", 1)
        with self.assertRaises(EvidenceError):
            json.loads('{"id":"1","id":"2"}', object_pairs_hook=strict_object)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--self-test", action="store_true")
    args = parser.parse_args()
    if args.self_test:
        unittest.main(argv=[sys.argv[0]])
    else:
        try:
            client = Client()
            report = audit(client.get)
            report["observations"] = client.evidence
            print(json.dumps(report, ensure_ascii=False, indent=2))
        except EvidenceError as exc:
            print("Audit withheld: " + str(exc), file=sys.stderr)
            sys.exit(1)
        except (OSError, ValueError, RecursionError):
            print("Audit withheld: transport or invalid JSON", file=sys.stderr)
            sys.exit(1)
