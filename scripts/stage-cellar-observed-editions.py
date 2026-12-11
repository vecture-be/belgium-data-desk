#!/usr/bin/env python3
"""Stage and replay bounded real CELLAR observations in SQLite or isolated D1.

This is a storage adapter for normalized audit evidence, not the public query
facade, a raw capture, an independent source normalizer or activation authority.
"""
import argparse
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import re
import sqlite3
import tempfile
import unittest
import urllib.error
import urllib.request

ROOT = Path(__file__).resolve().parents[1]
SQL = ROOT / "research/legislation/cellar-editions/staging-d1.sql"
NAME = "belgium-data-desk-legislation-staging"
SOURCE = "eu-cellar-metadata"
POLICY = "https://op.europa.eu/en/web/cellar/legal-notice"
CHANNEL = "verification-only"
spec = importlib.util.spec_from_file_location("observations", ROOT / "scripts/replay-cellar-observed-editions.py")
observations = importlib.util.module_from_spec(spec)
spec.loader.exec_module(observations)
NOW = "strftime('%Y-%m-%dT%H:%M:%fZ','now')"

def digest(value):
    return observations.sha(observations.compact(value))

def schema():
    # Preserve trigger bodies; sqlite3.complete_statement recognizes END;.
    out, pending = [], ""
    for line in SQL.read_text().splitlines(keepends=True):
        pending += line
        if sqlite3.complete_statement(pending):
            out.append((pending, ()))
            pending = ""
    if pending.strip():
        raise ValueError("incomplete schema statement")
    return out

class Local:
    def __init__(self, path):
        self.db = sqlite3.connect(path)
        self.db.row_factory = sqlite3.Row
        self.db.execute("PRAGMA foreign_keys=ON")

    def batch(self, statements):
        with self.db:
            return [self._execute(sql, params) for sql, params in statements]

    def _execute(self, sql, params):
        before = self.db.total_changes
        cursor = self.db.execute(sql, params)
        return {"results": [dict(row) for row in cursor.fetchall()],
                "changes": self.db.total_changes-before}

    def query(self, sql, params=()):
        return self.batch([(sql, params)])[0]

    def close(self):
        self.db.close()

class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None

class D1:
    def __init__(self):
        account = os.environ.get("BDD_LEGISLATION_STAGING_ACCOUNT_ID", "")
        database = os.environ.get("BDD_LEGISLATION_STAGING_DATABASE_ID", "")
        self.token = os.environ.get("BDD_LEGISLATION_STAGING_D1_TOKEN", "")
        if not re.fullmatch(r"[a-f0-9]{32}", account) or not re.fullmatch(
                r"[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}", database) or not self.token:
            raise ValueError("missing explicit scoped staging D1 configuration")
        self.base = f"https://api.cloudflare.com/client/v4/accounts/{account}/d1/database/{database}"
        info = self.request()
        if info.get("name") != NAME or info.get("jurisdiction") != "eu":
            raise ValueError("not the isolated EU legislative staging database")

    def request(self, body=None):
        data = None if body is None else json.dumps(body).encode()
        url = self.base if body is None else self.base + "/query"
        req = urllib.request.Request(url, data=data, headers={
            "Authorization": "Bearer " + self.token,
            "Content-Type": "application/json", "Accept": "application/json"})
        try:
            with urllib.request.build_opener(NoRedirect()).open(req, timeout=30) as resp:
                raw = resp.read(512 * 1024 + 1)
        except urllib.error.HTTPError as error:
            # Never log credentials, request bodies or raw upstream response.
            raise RuntimeError(f"D1 HTTP {error.code}") from None
        if len(raw) > 512 * 1024:
            raise ValueError("D1 response exceeds pilot budget")
        result = json.loads(raw)
        if not result.get("success"):
            raise RuntimeError("D1 request failed")
        return result["result"]

    def batch(self, statements):
        if not 0 < len(statements) <= 64:
            raise ValueError("D1 statement budget exceeded")
        result = self.request({"batch": [{"sql": sql, "params": list(params)}
                                         for sql, params in statements]})
        if len(result) != len(statements) or not all(item.get("success") for item in result):
            raise RuntimeError("D1 batch failed")
        return [{"results": item.get("results", []),
                 "changes": item.get("meta", {}).get("changes")} for item in result]

    def query(self, sql, params=()):
        return self.batch([(sql, params)])[0]

    def close(self):
        pass

def install(db):
    db.batch(schema())

def ingest(db, editions):
    # The source adapter has already verified the exact pinned file, audit
    # identities, provenance, source scope, rights and canonical controls.
    statements = []
    for edition in editions:
        eid = digest(edition)
        times = sorted(r["observed_at"] for r in edition["records"])
        statements.append(("INSERT INTO legislative_staging_editions "
            "(edition_sha256,source_id,capture_kind,revision,normalizer_blob,run_id,job_id,record_count,"
            "observed_start,observed_end,rights_policy,license) VALUES (?,?,?,?,?,?,?,?,?,?,?,?) "
            "ON CONFLICT(edition_sha256) DO NOTHING",
            (eid, SOURCE, "normalized_audit_log", edition["revision"], edition["normalizer_blob"],
             str(edition["run"]), str(edition["job"]), str(len(edition["records"])),
             times[0], times[-1], POLICY, "CC0-1.0")))
        for ordinal, record in enumerate(edition["records"]):
            content = {k: v for k, v in record.items() if k not in ("observed_at", "raw_sha256")}
            cid = digest(content)
            statements += [
                ("INSERT INTO legislative_staging_content VALUES (?,?,?,?) "
                 "ON CONFLICT(content_sha256) DO NOTHING",
                 (cid, SOURCE, record["celex"], observations.compact(content).decode())),
                ("INSERT INTO legislative_staging_members VALUES (?,?,?,?,?,?) "
                 "ON CONFLICT(edition_sha256,ordinal) DO NOTHING",
                 (eid, str(ordinal), record["celex"], cid, record["raw_sha256"], record["observed_at"]))]
    results = db.batch(statements)
    for edition in editions:
        if replay(db, digest(edition)) != edition:
            raise ValueError("stored edition differs from verified input")
    return sum(r["changes"] for r in results)

def replay(db, eid):
    if not re.fullmatch(r"[a-f0-9]{64}", eid):
        raise ValueError("invalid digest")
    rows = db.query("SELECT * FROM legislative_staging_editions WHERE edition_sha256=?", (eid,))["results"]
    if len(rows) != 1:
        raise ValueError("missing candidate")
    row = rows[0]
    if (row["source_id"] != SOURCE or row["capture_kind"] != "normalized_audit_log"
        or row["activation_eligible"] != 0 or row["rights_policy"] != POLICY or row["license"] != "CC0-1.0"):
        raise ValueError("scope mismatch")
    members = db.query("SELECT m.*,c.payload,c.source_id,c.celex AS content_celex "
        "FROM legislative_staging_members m JOIN legislative_staging_content c ON c.content_sha256=m.content_sha256 "
        "WHERE edition_sha256=? ORDER BY ordinal", (eid,))["results"]
    if len(members) != row["record_count"] or len(members) != 3:
        raise ValueError("incomplete edition")
    records = []
    for ordinal, member in enumerate(members):
        raw = member["payload"].encode()
        record = json.loads(raw)
        if (hashlib.sha256(raw).hexdigest() != member["content_sha256"]
            or member["ordinal"] != ordinal or record["celex"] != member["celex"]
            or member["content_celex"] != member["celex"] or member["source_id"] != SOURCE
            or not re.fullmatch(r"[a-f0-9]{64}", member["raw_sha256"])):
            raise ValueError("content digest or identity mismatch")
        record.update(raw_sha256=member["raw_sha256"], observed_at=member["observed_at"])
        records.append(dict(sorted(record.items())))
        observations.audit.check_control(record)
    times = sorted(r["observed_at"] for r in records)
    if times[0] != row["observed_start"] or times[-1] != row["observed_end"]:
        raise ValueError("observation bounds mismatch")
    edition = dict(revision=row["revision"], run=row["run_id"], job=row["job_id"],
                   normalizer_blob=row["normalizer_blob"], records=records)
    if digest(edition) != eid:
        raise ValueError("edition digest mismatch")
    return edition

def selection(db):
    rows = db.query("SELECT * FROM legislative_staging_selection WHERE channel=?", (CHANNEL,))["results"]
    return rows[0] if rows else None

def select(db, eid, expected, operation):
    # Replay immutable input before selection; SQL trigger validates membership,
    # quarantine, order and prior history, then writes the event atomically.
    replay(db, eid)
    if expected is None:
        if operation != "initial":
            raise ValueError("explicit initial selection required")
        sql = "INSERT INTO legislative_staging_selection VALUES(?,?,1,'initial'," + NOW + ") ON CONFLICT(channel) DO NOTHING"
        params = (CHANNEL, eid)
    else:
        if operation not in ("refresh", "rollback"):
            raise ValueError("invalid selection operation")
        sql = ("UPDATE legislative_staging_selection SET edition_sha256=?,generation=generation+1,operation=?,selected_at="
               + NOW + " WHERE channel=? AND generation=? AND edition_sha256=?")
        params = (eid, operation, CHANNEL, str(expected["generation"]), expected["edition_sha256"])
    result = db.query(sql, params)
    if result["changes"] == 0:
        raise ValueError("expected-current selection conflict")
    return selection(db)

def quarantine(db, eid, reason):
    if not re.fullmatch(r"[a-f0-9]{64}", eid):
        raise ValueError("invalid quarantine identity")
    db.query("INSERT INTO legislative_staging_quarantine VALUES(?,?,?," + NOW + ") "
             "ON CONFLICT(channel,edition_sha256) DO NOTHING", (CHANNEL, eid, reason))

def report(db, editions):
    return {"status": "normalized_staging_only", "public_activation": False,
        "raw_replay": False, "selection": selection(db),
        "editions": [{"digest": digest(e), "exact_replay": replay(db, digest(e)) == e} for e in editions],
        "counts": db.query("SELECT count(*) AS content_records,sum(length(payload)) AS content_bytes "
                           "FROM legislative_staging_content")["results"][0]}

class StagingTests(unittest.TestCase):
    def test_real_observation_persistence_and_recovery(self):
        editions = observations.read_editions()
        old, new = map(digest, editions)
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "staging.sqlite"
            db = Local(path)
            install(db)
            self.assertEqual(ingest(db, editions), 11)
            self.assertEqual(ingest(db, editions), 0)
            a = select(db, old, None, "initial")
            b = select(db, new, a, "refresh")
            with self.assertRaises(ValueError):
                select(db, old, a, "rollback")
            with self.assertRaises(ValueError):
                select(db, "0"*64, b, "refresh")
            quarantine(db, "0"*64, "missing_candidate")
            self.assertEqual(selection(db), b)
            with self.assertRaises(sqlite3.IntegrityError):
                db.query("UPDATE legislative_staging_editions SET activation_eligible=0 WHERE edition_sha256=?", (old,))
            db.close()
            db = Local(path)
            self.assertEqual(selection(db), b)
            self.assertEqual(replay(db, old), editions[0])
            self.assertEqual(replay(db, new), editions[1])
            rolled = select(db, old, b, "rollback")
            self.assertEqual(rolled["generation"], 3)
            final = select(db, new, rolled, "refresh")
            self.assertEqual(final["generation"], 4)
            self.assertEqual(report(db, editions)["counts"]["content_records"], 3)
            self.assertEqual(db.query("SELECT count(*) AS n FROM legislative_staging_selection_events")["results"][0]["n"], 4)
            db.close()

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--self-test", action="store_true")
    parser.add_argument("--d1", action="store_true")
    parser.add_argument("--apply", action="store_true", help="explicitly ingest into the isolated D1 staging database")
    args = parser.parse_args()
    if args.self_test:
        return int(not unittest.TextTestRunner(verbosity=2).run(
            unittest.defaultTestLoader.loadTestsFromTestCase(StagingTests)).wasSuccessful())
    if not args.d1:
        parser.error("use --self-test or --d1")
    editions = observations.read_editions()
    db = D1()
    if args.apply:
        install(db)
        ingest(db, editions)
    print(json.dumps(report(db, editions), sort_keys=True))
    return 0

if __name__ == "__main__":
    raise SystemExit(main())
