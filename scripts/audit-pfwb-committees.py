"""Research-only, bounded PFWB committee directory audit; no raw payload retention."""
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

BASE = "https://back.pfwb.be/opendata/commission/"
MAX_BYTES = 2 * 1024 * 1024
MAX_REQUESTS = 24
PAGE_SIZE = 4
MAX_PAGES = 12


class EvidenceError(ValueError):
    pass


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        raise EvidenceError("redirect_not_allowed")


def require(ok, reason):
    if not ok:
        raise EvidenceError(reason)


def identifier(value):
    require(isinstance(value, str) and re.fullmatch(r"[0-9]{1,20}", value),
            "invalid_native_identifier")
    return value


def label(value):
    require(isinstance(value, str) and 0 < len(value.strip()) <= 2000,
            "invalid_label")
    return value


def strict_object(pairs):
    result = {}
    for key, value in pairs:
        require(key not in result, "duplicate_json_key")
        result[key] = value
    return result


def digest(value):
    return hashlib.sha256(json.dumps(value, ensure_ascii=False,
                                     sort_keys=True, separators=(",", ":")).encode()).hexdigest()


def normalize(row):
    require(isinstance(row, dict), "invalid_committee_row")
    native_id = identifier(row.get("id"))
    active = row.get("is_active")
    require(active in ("Oui", "Non"), "unknown_active_label")
    kinds = row.get("type")
    require(isinstance(kinds, list) and 0 < len(kinds) <= 32, "invalid_type_list")
    types = {}
    for kind in kinds:
        require(isinstance(kind, dict), "invalid_type")
        key = identifier(kind.get("id"))
        require(key not in types, "duplicate_type_id")
        types[key] = label(kind.get("name"))
    return {
        "sourceId": "pfwb:committee:" + native_id,
        "nativeId": native_id,
        "institution": "PFWB",
        "jurisdiction": "Belgian French Community",
        "name": label(row.get("name")),
        "publisherActiveLabel": active,
        "types": [{"id": key, "name": types[key]} for key in sorted(types)],
        "sourceUrl": BASE + native_id + "?_format=json",
    }


def normalize_list(payload, expected_active=None):
    require(isinstance(payload, list), "unexpected_list_envelope")
    require(len(payload) <= PAGE_SIZE * MAX_PAGES, "row_budget_exceeded")
    result = {}
    for row in payload:
        record = normalize(row)
        key = record["nativeId"]
        require(key not in result, "duplicate_committee_id")
        require(expected_active is None or record["publisherActiveLabel"] == expected_active,
                "active_filter_disagreement")
        result[key] = record
    return result


class Client:
    def __init__(self):
        self.opener = build_opener(NoRedirect())
        self.evidence = []

    def fetch(self, native_id=None, **params):
        require(len(self.evidence) < MAX_REQUESTS, "request_budget_exceeded")
        path = "list" if native_id is None else identifier(native_id)
        require(set(params) <= {"isActive", "limit", "offset"}, "unsupported_parameter")
        url = BASE + path + "?" + urlencode({"_format": "json", **params})
        observation = {"url": url, "observedAt": datetime.now(timezone.utc).isoformat()}
        self.evidence.append(observation)
        with self.opener.open(Request(url, headers={"Accept": "application/json",
                                                   "User-Agent": "BelgiumDataDesk-source-audit/1"}),
                              timeout=15) as response:
            require(response.geturl() == url, "unexpected_response_url")
            require(response.headers.get_content_type() == "application/json", "unexpected_content_type")
            data = response.read(MAX_BYTES + 1)
            require(len(data) <= MAX_BYTES, "byte_budget_exceeded")
            observation.update(bytes=len(data), sha256=hashlib.sha256(data).hexdigest(),
                               lastModified=response.headers.get("Last-Modified"))
        return json.loads(data.decode("utf-8", errors="strict"), object_pairs_hook=strict_object,
                          parse_constant=lambda _: (_ for _ in ()).throw(EvidenceError("invalid_json_constant")))


def scan_active(fetch):
    """Prove agreement between independently obtained active representations, not full historical coverage."""
    before = normalize_list(fetch(isActive=1), "Oui")
    require(bool(before), "empty_active_control")
    paged = {}
    terminal = False
    for page in range(MAX_PAGES):
        rows = normalize_list(fetch(isActive=1, limit=PAGE_SIZE, offset=page * PAGE_SIZE), "Oui")
        require(len(rows) <= PAGE_SIZE, "limit_not_respected")
        require(not (set(paged) & set(rows)), "overlapping_pages")
        if not rows:
            terminal = True
            break
        paged.update(rows)
        if len(rows) < PAGE_SIZE:
            # Verify the next offset explicitly, rather than assuming a short page terminates.
            tail = normalize_list(fetch(isActive=1, limit=PAGE_SIZE,
                                        offset=page * PAGE_SIZE + len(rows)), "Oui")
            require(not tail, "nonempty_after_short_page")
            terminal = True
            break
    require(terminal, "page_budget_exhausted")
    after = normalize_list(fetch(isActive=1), "Oui")
    require(before == after, "active_directory_changed_during_audit")
    require(before == paged, "paged_and_unpaged_disagree")
    return before


def detail_check(fetch, record):
    """Withhold corroboration if the detail schema differs; never dump nested member data."""
    payload = fetch(native_id=record["nativeId"])
    if isinstance(payload, list) and len(payload) == 1:
        payload = payload[0]
    if not isinstance(payload, dict):
        return "unexpected_detail_envelope"
    # The detail shape was not browser-verifiable; test only the same explicitly named fields.
    try:
        detail = normalize(payload)
    except EvidenceError:
        return "detail_schema_unverified"
    return "matched" if detail == record else "detail_disagreement"


def inactive_probe(payload, active_ids):
    """Filter membership is observed, not equivalent to verified inactive status."""
    require(isinstance(payload, list) and len(payload) <= PAGE_SIZE, "invalid_inactive_sample")
    ids = set()
    labels = Counter()
    for row in payload:
        require(isinstance(row, dict), "invalid_inactive_row")
        key = identifier(row.get("id"))
        require(key not in ids, "duplicate_inactive_id")
        ids.add(key)
        value = row.get("is_active")
        if "is_active" not in row:
            observed = "absent"
        elif value is None:
            observed = "null"
        elif isinstance(value, str) and value in ("Oui", "Non", "", "0", "1"):
            observed = "string:" + repr(value)
        elif isinstance(value, bool):
            observed = "boolean:" + str(value)
        elif type(value) is int and value in (0, 1):
            observed = "integer:" + str(value)
        else:
            observed = "other:" + type(value).__name__
        labels[observed] += 1
    require(not (set(active_ids) & ids), "active_inactive_identity_overlap")
    require("string:'Oui'" not in labels, "inactive_filter_returned_active_label")
    return {"records": len(ids), "publisherActiveLabels": dict(labels),
            "coverage": "bounded_sample_only", "statusInterpretation": "unverified"}


def audit():
    client = Client()
    try:
        active = scan_active(client.fetch)
    except EvidenceError as exc:
        raise EvidenceError("active_replay:" + str(exc)) from exc
    # Inactive field semantics were not observed in the initial browser sample.
    # Preserve the shape and identity evidence separately, without coercing unknown labels.
    inactive = inactive_probe(client.fetch(isActive=0, limit=PAGE_SIZE, offset=0), active)
    controls = {}
    # Compare one representative of each observed type, bounded to four detail requests.
    selected_types = set()
    for key, record in sorted(active.items()):
        kinds = {kind["id"] for kind in record["types"]}
        if not kinds - selected_types:
            continue
        if len(controls) >= 4:
            break
        try:
            controls[key] = detail_check(client.fetch, record)
        except (OSError, ValueError):
            controls[key] = "detail_unavailable"
        selected_types.update(kinds)
    types = Counter(kind["id"] for record in active.values() for kind in record["types"])
    return {
        "activeRecords": len(active),
        "activeIdentityReplay": "paged_unpaged_bracket_agreement",
        "activeIds": sorted(active),
        "activeMetadataSha256": digest(active),
        "typeCounts": dict(sorted(types.items())),
        "inactiveSampleRecords": inactive["records"],
        "inactiveEvidence": inactive,
        "inactiveCoverage": "bounded_sample_only",
        "detailControls": controls,
        "detailCoverage": "bounded_sample_only",
        "publisherHistoryCoverage": "unverified",
        "reuseClearance": "unverified",
        "observations": client.evidence,
    }


def sample(key="498001", active="Oui"):
    # Shape observed in official active JSON on 2026-12-10; other IDs are synthetic.
    return {"id": key, "name": "commission des Poursuites", "is_active": active,
            "type": [{"id": "188", "name": "Commissions des poursuites"}]}


class Tests(unittest.TestCase):
    def test_native_scope_and_unknown_members_ignored(self):
        row = sample()
        row["members"] = [{"ignored": "not retained"}]
        rec = normalize(row)
        self.assertEqual(rec["sourceId"], "pfwb:committee:498001")
        self.assertNotIn("members", rec)
        self.assertEqual(normalize(sample("0001"))["nativeId"], "0001")

    def test_bad_rows(self):
        for row in [dict(sample(), id=12), dict(sample(), id="../12"),
                    dict(sample(), is_active="unknown"), dict(sample(), type=[]),
                    dict(sample(), type=sample()["type"] * 2)]:
            with self.subTest(row=row), self.assertRaises(EvidenceError):
                normalize(row)
        with self.assertRaises(EvidenceError):
            normalize_list([sample(), sample()])
        with self.assertRaises(EvidenceError):
            normalize_list([sample(active="Non")], "Oui")
        with self.assertRaises(EvidenceError):
            json.loads('{"id":"1","id":"2"}', object_pairs_hook=strict_object)

    def test_paged_replay(self):
        rows = [sample(str(i)) for i in range(1, 10)]
        def fetch(**params):
            offset = params.get("offset", 0)
            return rows[offset:offset + params.get("limit", len(rows))]
        self.assertEqual(len(scan_active(fetch)), 9)

    def test_limit_ignored(self):
        rows = [sample(str(i)) for i in range(1, 10)]
        with self.assertRaisesRegex(EvidenceError, "limit_not_respected"):
            scan_active(lambda **_: rows)

    def test_overlap(self):
        rows = [sample(str(i)) for i in range(1, 9)]
        with self.assertRaisesRegex(EvidenceError, "overlapping_pages"):
            scan_active(lambda **p: rows[:4] if "offset" in p else rows)

    def test_edition_changes(self):
        rows = [sample(str(i)) for i in range(1, 3)]
        calls = 0
        def fetch(**p):
            nonlocal calls
            if "offset" in p:
                return rows[p["offset"]:p["offset"] + p["limit"]]
            calls += 1
            return rows if calls == 1 else [dict(rows[0], name="changed"), rows[1]]
        with self.assertRaisesRegex(EvidenceError, "changed_during_audit"):
            scan_active(fetch)

    def test_inactive_control_does_not_invent_status(self):
        rows = [dict(sample("9"), is_active=None), dict(sample("10"), is_active="")]
        observed = inactive_probe(rows, {"1"})
        self.assertEqual(observed["publisherActiveLabels"], {"null": 1, "string:''": 1})
        self.assertEqual(observed["statusInterpretation"], "unverified")
        with self.assertRaisesRegex(EvidenceError, "identity_overlap"):
            inactive_probe(rows, {"9"})
        with self.assertRaisesRegex(EvidenceError, "returned_active_label"):
            inactive_probe([sample("9")], {"1"})

    def test_detail_evidence(self):
        rec = normalize(sample())
        self.assertEqual(detail_check(lambda **_: [sample()], rec), "matched")
        self.assertEqual(detail_check(lambda **_: sample("9"), rec), "detail_disagreement")
        self.assertEqual(detail_check(lambda **_: {"id": "498001"}, rec), "detail_schema_unverified")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--self-test", action="store_true")
    args = parser.parse_args()
    if args.self_test:
        unittest.main(argv=[sys.argv[0]])
    else:
        try:
            print(json.dumps(audit(), ensure_ascii=False, indent=2))
        except EvidenceError as exc:
            print("Audit withheld: " + str(exc), file=sys.stderr)
            sys.exit(1)
        except (OSError, ValueError):
            print("Audit withheld: transport or invalid JSON", file=sys.stderr)
            sys.exit(1)
