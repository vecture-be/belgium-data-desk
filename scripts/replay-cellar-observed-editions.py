#!/usr/bin/env python3
"""Replay actual CELLAR normalized source observations, never raw or active."""
import argparse
import datetime as dt
import hashlib
import importlib.util
import json
from pathlib import Path
import re
import subprocess
import sys
import unittest

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "research/legislation/cellar-editions/observed-audits-2026-12-10-11.json"
FILE_SHA = "f3c3f16513e664a33357e6fc1c95d382644a675c388f843b5e06240eb72962cb"
NORMALIZER_BLOB = "6cb6845dcdf4b1769ab2ca1a2b41799f3a152a71"
EXPECTED = {
    48654174241: (149537346755, "2783dd90f529ccb85bc7a3b00141f7f82e32423b", "c2deacbc68cfdb4b0ed5f5a4a112d0444b799f9e1cfc02c1251969cffebca722"),
    48737439896: (149821209802, "7ca3f0bdad420852c38e979b7c244fe03035ac22", "1680839f1077a6588174ee2859b311c8553ea10ad99ff3e345c21e2ee7a2573a"),
}
MAX_BYTES = 64 * 1024
spec = importlib.util.spec_from_file_location("cellar_audit", ROOT / "scripts/audit-eurlex-cellar.py")
audit = importlib.util.module_from_spec(spec)
spec.loader.exec_module(audit)

def sha(b):
    return hashlib.sha256(b).hexdigest()

def compact(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":")).encode("utf-8")

def timestamp(value):
    parsed = dt.datetime.fromisoformat(value)
    if parsed.utcoffset() != dt.timedelta(0):
        raise ValueError("non-UTC observation")
    return parsed

def load_editions(raw, expected=FILE_SHA):
    if not 0 < len(raw) <= MAX_BYTES or sha(raw) != expected:
        raise ValueError("normalized observation file digest or byte budget mismatch")
    data = json.loads(raw)
    if (data["format"] != "cellar-observed-normalized-metadata-v1"
        or data["source"] != audit.ENDPOINT
        or data["rights"]["license"] != "CC0-1.0"
        or data["rights"]["policy"] != "https://op.europa.eu/en/web/cellar/legal-notice"
        or data["rights"]["public_activation"] is not False):
        raise ValueError("source rights or scope mismatch")
    editions = data["editions"]
    if len(editions) != 2 or set(e["run"] for e in editions) != set(EXPECTED):
        raise ValueError("unexpected source observation set")
    previous = None
    for edition in editions:
        job, revision, digest = EXPECTED[edition["run"]]
        if (edition["job"] != job or edition["revision"] != revision
            or edition["normalizer_blob"] != NORMALIZER_BLOB
            or sha(compact(edition)) != digest):
            raise ValueError("edition provenance or content digest mismatch")
        records = edition["records"]
        if len(records) != len(audit.CONTROLS) or {r["celex"] for r in records} != set(audit.CONTROLS):
            raise ValueError("unexpected record scope")
        for record in records:
            audit.check_control(record)
            evidence = record["evidence"]
            if (record["source"] != audit.ENDPOINT
                or record["coverage"] != "exact_celex_bounded_observation"
                or record["legal_force"] != "not_assessed"
                or not re.fullmatch(r"[a-f0-9]{64}", record["raw_sha256"])
                or evidence["identity"] != [record["work"]]
                or set(evidence) != set(audit.PATTERNS)
                or record["row_count"] != sum(len(v) for v in evidence.values())
                or not 0 < record["row_count"] <= audit.LIMIT):
                raise ValueError("normalized evidence scope mismatch")
            timestamp(record["observed_at"])
        first = min(timestamp(r["observed_at"]) for r in records)
        last = max(timestamp(r["observed_at"]) for r in records)
        if previous is not None and first <= previous:
            raise ValueError("overlapping or reverse observations")
        previous = last
    return editions

def read_editions():
    with DATA.open("rb") as file:
        return load_editions(file.read(MAX_BYTES + 1))

def query_observation(edition_sha, celex):
    if celex not in audit.CONTROLS:
        raise ValueError("unreviewed CELEX")
    for edition in read_editions():
        if sha(compact(edition)) == edition_sha:
            record = next(r for r in edition["records"] if r["celex"] == celex)
            return {"edition_sha256": edition_sha, "run": edition["run"],
                "source_record": record, "raw_replay": False, "active": False,
                "historical_legal_force": "not_assessed"}
    raise ValueError("unknown normalized observation digest")

def compare(editions):
    a, b = [{r["celex"]: r for r in e["records"]} for e in editions]
    output = []
    for celex in sorted(a):
        left, right = a[celex], b[celex]
        def content(r):
            return {k: v for k, v in r.items() if k not in ("observed_at", "raw_sha256")}
        output.append({"celex": celex,
            "reported_raw_digest_equal": left["raw_sha256"] == right["raw_sha256"],
            "normalized_content_equal": content(left) == content(right),
            "normalized_content_sha256": sha(json.dumps(content(right), sort_keys=True, separators=(",", ":")).encode()),
            "legal_change": "not_established"})
    return output

class ReplayTests(unittest.TestCase):
    def test_actual_records(self):
        editions = read_editions()
        self.assertEqual([sum(r["row_count"] for r in e["records"]) for e in editions], [102, 102])
        self.assertTrue(all(r["reported_raw_digest_equal"] and r["normalized_content_equal"] for r in compare(editions)))

    def test_corruption_and_bound(self):
        raw = DATA.read_bytes()
        for bad in (raw[:-1], raw + b" ", b"x" * (MAX_BYTES + 1)):
            with self.assertRaises(ValueError):
                load_editions(bad)

    def test_pinned_query_after_new_process(self):
        for edition in read_editions():
            digest = sha(compact(edition))
            expected = query_observation(digest, "32024R1689")
            output = subprocess.check_output([sys.executable, __file__, "--edition", digest,
                                              "--celex", "32024R1689"])
            self.assertEqual(expected, json.loads(output))
        with self.assertRaises(ValueError):
            query_observation("0" * 64, "32024R1689")
        with self.assertRaises(ValueError):
            query_observation("0" * 64, "unknown")

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--edition")
    parser.add_argument("--celex")
    parser.add_argument("--self-test", action="store_true")
    args = parser.parse_args()
    if args.self_test:
        return int(not unittest.TextTestRunner(verbosity=2).run(
            unittest.defaultTestLoader.loadTestsFromTestCase(ReplayTests)).wasSuccessful())
    if args.edition or args.celex:
        if not args.edition or not args.celex:
            parser.error("both --edition and --celex required")
        result = query_observation(args.edition, args.celex)
    else:
        editions = read_editions()
        result = {"status": "normalized_observations_only", "raw_replay": False,
            "active": False, "file_sha256": FILE_SHA,
            "editions": [{"sha256": sha(compact(e)), "run": e["run"], "records": len(e["records"])} for e in editions],
            "comparison": compare(editions)}
    print(json.dumps(result, sort_keys=True))
    return 0

if __name__ == "__main__":
    raise SystemExit(main())
