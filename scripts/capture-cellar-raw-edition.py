#!/usr/bin/env python3
"""Explicit fixed-scope CELLAR raw capture/replay; no public activation."""
import argparse
import base64
import datetime as dt
import hashlib
import importlib.util
import json
from pathlib import Path
import re
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("staging", ROOT / "scripts/stage-cellar-observed-editions.py")
stage = importlib.util.module_from_spec(spec)
spec.loader.exec_module(stage)
audit = stage.observations.audit
MAX_RAW = 128 * 1024
MAX_TOTAL = 3 * MAX_RAW
FORMAT = "cellar-raw-candidate-v1"
SCHEMA = [
    """CREATE TABLE IF NOT EXISTS legislative_staging_raw_objects (
       raw_sha256 TEXT PRIMARY KEY CHECK(length(raw_sha256)=64 AND raw_sha256 NOT GLOB '*[^0-9a-f]*'),
       byte_count INTEGER NOT NULL CHECK(byte_count>0 AND byte_count<=131072),
       payload_base64 TEXT NOT NULL CHECK(length(payload_base64)<=174764))""",
    """CREATE TABLE IF NOT EXISTS legislative_staging_raw_candidates (
       edition_sha256 TEXT PRIMARY KEY CHECK(length(edition_sha256)=64 AND edition_sha256 NOT GLOB '*[^0-9a-f]*'),
       manifest TEXT NOT NULL CHECK(length(manifest)<=65536 AND json_valid(manifest)),
       activation_eligible INTEGER NOT NULL DEFAULT 0 CHECK(activation_eligible=0))""",
    """CREATE TABLE IF NOT EXISTS legislative_staging_raw_members (
       edition_sha256 TEXT NOT NULL REFERENCES legislative_staging_raw_candidates(edition_sha256),
       celex TEXT NOT NULL,
       raw_sha256 TEXT NOT NULL REFERENCES legislative_staging_raw_objects(raw_sha256),
       PRIMARY KEY(edition_sha256,celex))""",
    """CREATE TRIGGER IF NOT EXISTS legislative_staging_raw_objects_immutable
       BEFORE UPDATE ON legislative_staging_raw_objects
       BEGIN SELECT RAISE(ABORT,'immutable raw object'); END;""",
    """CREATE TRIGGER IF NOT EXISTS legislative_staging_raw_candidates_immutable
       BEFORE UPDATE ON legislative_staging_raw_candidates
       BEGIN SELECT RAISE(ABORT,'immutable raw candidate'); END;""",
    """CREATE TRIGGER IF NOT EXISTS legislative_staging_raw_members_immutable
       BEFORE UPDATE ON legislative_staging_raw_members
       BEGIN SELECT RAISE(ABORT,'immutable raw member'); END;""",
]

def sha(data):
    return hashlib.sha256(data).hexdigest()

def compact(value):
    return stage.observations.compact(value)

def git(*args):
    return subprocess.check_output(["git", "-C", str(ROOT), *args], text=True).strip()

def revision():
    paths = ["scripts/audit-eurlex-cellar.py", "scripts/capture-cellar-raw-edition.py",
             "scripts/stage-cellar-observed-editions.py", "scripts/replay-cellar-observed-editions.py"]
    if git("status", "--porcelain", "--", *paths):
        raise ValueError("capture requires a clean pinned implementation")
    head = git("rev-parse", "HEAD")
    blob = git("hash-object", paths[0])
    if not all(re.fullmatch(r"[a-f0-9]{40}", x) for x in (head, blob)):
        raise ValueError("unsupported revision identity")
    return head, blob

def timestamp(value):
    return stage.observations.timestamp(value)

def validate(celex, raw, record):
    if not 0 < len(raw) <= MAX_RAW:
        raise ValueError("raw candidate exceeds source budget")
    normalized = audit.normalize(celex, json.loads(raw.decode("utf-8", errors="strict")))
    audit.check_control(normalized)
    normalized.update(raw_sha256=sha(raw), observed_at=record["observed_at"])
    if normalized != record:
        raise ValueError("raw replay differs from checked source record")
    timestamp(record["observed_at"])

def capture():
    head, blob = revision()
    records = []
    objects = {}
    total = 0
    start = dt.datetime.now(dt.timezone.utc).isoformat()
    def retain(celex, raw, record):
        nonlocal total
        validate(celex, raw, record)
        total += len(raw)
        if total > MAX_TOTAL:
            raise ValueError("capture total exceeds byte budget")
        digest = sha(raw)
        objects[digest] = raw
        records.append(dict(celex=celex, raw_sha256=digest, raw_bytes=len(raw),
            query_sha256=sha(audit.query(celex).encode()),
            normalized_sha256=sha(compact(dict(sorted(record.items())))),
            observed_at=record["observed_at"]))
    # Exactly three fixed controls; abort on first invalid source response.
    for celex in audit.CONTROLS:
        audit.fetch(celex, on_capture=retain)
    end = dt.datetime.now(dt.timezone.utc).isoformat()
    manifest = dict(format=FORMAT, source_id=stage.SOURCE, endpoint=audit.ENDPOINT,
        scope="three_exact_celex_metadata_controls_only", revision=head, normalizer_blob=blob,
        started_at=start, completed_at=end, rights_policy=stage.POLICY, license="CC0-1.0",
        review_state="candidate_not_independently_reviewed", activation_eligible=False,
        historical_coverage="not_established", records=records)
    return manifest, objects

def install(db):
    db.batch([(sql, ()) for sql in SCHEMA])

def persist(db, manifest, objects):
    eid = sha(compact(manifest))
    statements = [("INSERT INTO legislative_staging_raw_candidates VALUES(?,?,0) "
                   "ON CONFLICT(edition_sha256) DO NOTHING", (eid, compact(manifest).decode()))]
    for record in manifest["records"]:
        digest = record["raw_sha256"]
        raw = objects[digest]
        statements += [
            ("INSERT INTO legislative_staging_raw_objects VALUES(?,?,?) ON CONFLICT(raw_sha256) DO NOTHING",
             (digest, str(len(raw)), base64.b64encode(raw).decode())),
            ("INSERT INTO legislative_staging_raw_members VALUES(?,?,?) ON CONFLICT(edition_sha256,celex) DO NOTHING",
             (eid, record["celex"], digest))]
    db.batch(statements)
    replay(db, eid)
    return eid

def replay(db, eid):
    if not re.fullmatch(r"[a-f0-9]{64}", eid):
        raise ValueError("invalid candidate digest")
    rows = db.query("SELECT * FROM legislative_staging_raw_candidates WHERE edition_sha256=?", (eid,))["results"]
    if len(rows) != 1:
        raise ValueError("missing raw candidate")
    row = rows[0]
    manifest = json.loads(row["manifest"])
    if (sha(row["manifest"].encode()) != eid or row["activation_eligible"] != 0
        or manifest["format"] != FORMAT or manifest["source_id"] != stage.SOURCE
        or manifest["endpoint"] != audit.ENDPOINT or manifest["scope"] != "three_exact_celex_metadata_controls_only"
        or manifest["rights_policy"] != stage.POLICY or manifest["license"] != "CC0-1.0"
        or manifest["review_state"] != "candidate_not_independently_reviewed"
        or manifest["activation_eligible"] is not False):
        raise ValueError("raw manifest identity, rights or digest mismatch")
    _, blob = revision()
    if manifest["normalizer_blob"] != blob:
        raise ValueError("replay requires exact recorded normalizer blob")
    records = manifest["records"]
    if len(records) != 3 or {r["celex"] for r in records} != set(audit.CONTROLS):
        raise ValueError("incomplete candidate scope")
    start, end = timestamp(manifest["started_at"]), timestamp(manifest["completed_at"])
    if start > end:
        raise ValueError("invalid capture interval")
    total = 0
    for record in records:
        celex, digest = record["celex"], record["raw_sha256"]
        if not start <= timestamp(record["observed_at"]) <= end:
            raise ValueError("observation outside capture interval")
        rows = db.query("SELECT o.* FROM legislative_staging_raw_members m "
            "JOIN legislative_staging_raw_objects o ON o.raw_sha256=m.raw_sha256 "
            "WHERE m.edition_sha256=? AND m.celex=?", (eid, celex))["results"]
        if len(rows) != 1:
            raise ValueError("missing raw payload")
        obj = rows[0]
        raw = base64.b64decode(obj["payload_base64"], validate=True)
        total += len(raw)
        if (total > MAX_TOTAL or not 0 < len(raw) <= MAX_RAW or sha(raw) != digest
            or obj["raw_sha256"] != digest or obj["byte_count"] != len(raw) or record["raw_bytes"] != len(raw)
            or record["query_sha256"] != sha(audit.query(celex).encode())):
            raise ValueError("raw digest, scope or budget mismatch")
        normalized = audit.normalize(celex, json.loads(raw.decode("utf-8", errors="strict")))
        audit.check_control(normalized)
        normalized.update(raw_sha256=digest, observed_at=record["observed_at"])
        if sha(compact(dict(sorted(normalized.items())))) != record["normalized_sha256"]:
            raise ValueError("normalized replay digest mismatch")
    return {"edition_sha256": eid, "raw_replay": True, "raw_bytes": total,
            "records": len(records), "activation_eligible": False, "public_activation": False,
            "normalizer_blob": blob}

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--live-verify", action="store_true", help="actual publisher capture and restart replay in ephemeral private SQLite")
    mode.add_argument("--d1-capture", action="store_true", help="explicitly retain CC0 metadata in scoped isolated D1")
    mode.add_argument("--d1-replay", metavar="EDITION_SHA256", help="replay an existing private raw candidate")
    args = parser.parse_args()
    if args.live_verify:
        manifest, objects = capture()
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "raw.sqlite"
            db = stage.Local(path)
            install(db)
            eid = persist(db, manifest, objects)
            db.close()
            db = stage.Local(path)
            result = replay(db, eid)
            db.close()
            result["storage"] = "ephemeral_runner_only"
    elif args.d1_capture:
        # Validate scoped private storage before any publisher request.
        db = stage.D1()
        manifest, objects = capture()
        install(db)
        eid = persist(db, manifest, objects)
        result = replay(db, eid)
        result["storage"] = "isolated_d1"
    else:
        db = stage.D1()
        result = replay(db, args.d1_replay)
        result["storage"] = "isolated_d1"
    print(json.dumps(result, sort_keys=True))
    return 0

if __name__ == "__main__":
    raise SystemExit(main())
