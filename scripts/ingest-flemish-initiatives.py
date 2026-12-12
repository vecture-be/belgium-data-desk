"""Private resumable metadata intake; no raw bytes, public activation or legal-effect inference."""
import argparse
import fcntl
import hashlib
import importlib.util
import json
import os
import re
import tempfile
from collections import Counter
from pathlib import Path
from urllib.error import HTTPError
from flemish_parliament_source import ORIGIN, LICENSE, positive_id, decode, fetch, evidence

spec = importlib.util.spec_from_file_location("canonical_audit", Path(__file__).with_name("audit-flemish-parliament.py"))
audit = importlib.util.module_from_spec(spec)
spec.loader.exec_module(audit)
API = ORIGIN + "/e/opendata/pi/"
SEEDS = (1907056, 558769, 1806761, 1038513, 2084504, 2021864, 1987756, 2061362, 2020891)
POLICY = {"scope": "flemish.parliament.api.metadata", "publisher": "Vlaams Parlement",
          "licence": LICENSE, "release_date": None, "release_date_state": "not_established",
          "no_endorsement": True, "activation_eligible": False}
MAX_BYTES = 16 * 1024 * 1024
MAX_BATCH = 50
MAX_BATCHES = 10000

def canonical(x):
    return json.dumps(x, sort_keys=True, ensure_ascii=False, separators=(",", ":"), allow_nan=False).encode()

def sha(x):
    return hashlib.sha256(canonical(x)).hexdigest()

def select(obj, n, source):
    record = audit.normalize(obj, "pi", n, source)
    fields = ("id", "source_native_id", "source_kind", "jurisdiction", "language", "reference",
              "title", "source_type", "procedure", "source_statuses", "relations",
              "observed_relation_fields", "stemming_entry_count", "staatsblad_entry_count", "legal_force")
    metadata = {k: record[k] for k in fields if k in record}
    return {"native_id": n, "metadata": metadata, "metadata_sha256": sha(metadata), "source": source}

def load(n):
    url = API + str(positive_id(n))
    raw = fetch(url, "application/json")
    return select(decode(raw), n, evidence(url, raw))

def validate(row):
    n = positive_id(row["native_id"])
    m, s = row["metadata"], row["source"]
    if m["id"] != f"vlaams-parlement:pi:{n}" or m["source_native_id"] != n or m["source_kind"] != "pi":
        raise ValueError("identity mismatch")
    if s["url"] != API + str(n) or not re.fullmatch(r"[a-f0-9]{64}", s["sha256"]):
        raise ValueError("invalid source evidence")
    if type(s["bytes"]) is not int or s["bytes"] <= 0 or not s["observed_at"]:
        raise ValueError("missing observation evidence")
    if row["metadata_sha256"] != sha(m) or m["legal_force"] != "not_established":
        raise ValueError("invalid version or legal status")
    for rel in m.get("relations", []):
        target = positive_id(rel["target_native_id"])
        if rel["target_id"] != f"vlaams-parlement:pi:{target}" or rel["self_reference"] != (n == target):
            raise ValueError("relation identity mismatch")
    return n

def replay(directory):
    paths = sorted(directory.glob("batch-*.json"))
    if len(paths) > MAX_BATCHES:
        raise ValueError("batch budget exceeded")
    previous = None
    discovered, visited, versions, observations = set(), set(), set(), 0
    latest, failure_counts = {}, Counter()
    for i, path in enumerate(paths, 1):
        if path.name != f"batch-{i:08d}.json" or path.stat().st_size > MAX_BYTES:
            raise ValueError("missing batch or size exceeded")
        item = decode(path.read_bytes())
        p = item["payload"]
        if item["sha256"] != sha(p) or p["previous"] != previous or p["sequence"] != i or p["policy"] != POLICY:
            raise ValueError("batch chain or scope invalid")
        if len(p["records"]) + len(p["failures"]) > MAX_BATCH:
            raise ValueError("invalid batch count")
        discovered.update(map(positive_id, p["seeds"]))
        attempted = set()
        for row in p["records"]:
            n = validate(row)
            if n not in discovered or n in attempted:
                raise ValueError("unrecognized or duplicate request")
            attempted.add(n)
            visited.add(n)
            latest[n] = row
            failure_counts.pop(n, None)
            versions.add((n, row["metadata_sha256"]))
            observations += 1
            discovered.update(rel["target_native_id"] for rel in row["metadata"].get("relations", [])
                              if not rel["self_reference"])
        for row in p["failures"]:
            n = positive_id(row["native_id"])
            if n not in discovered or n in attempted:
                raise ValueError("invalid failed request")
            attempted.add(n)
            failure_counts[n] += 1
        previous = item["sha256"]
    return dict(sequence=len(paths), previous=previous, discovered=discovered,
                visited=visited, versions=versions, observations=observations,
                latest=latest, failure_counts=failure_counts)

def publish(directory, payload):
    item = {"payload": payload, "sha256": sha(payload)}
    data = canonical(item)
    if len(data) > MAX_BYTES:
        raise ValueError("batch too large")
    target = directory / f"batch-{payload['sequence']:08d}.json"
    fd, name = tempfile.mkstemp(prefix=".pending-", dir=directory)
    try:
        with os.fdopen(fd, "wb") as stream:
            stream.write(data)
            stream.flush()
            os.fsync(stream.fileno())
        os.link(name, target)
        fd = os.open(directory, os.O_RDONLY)
        try:
            os.fsync(fd)
        finally:
            os.close(fd)
    finally:
        os.unlink(name)

def stats(s):
    # Compare independently retrieved target metadata using the canonical audit.
    # No extra requests, no title-only matching, no asserted legal effect.
    records = [row["metadata"] for _, row in sorted(s["latest"].items())]
    def no_fetch(*args):
        raise AssertionError("offline replay attempted network access")
    relation_report = audit.reconcile_relations(records, no_fetch, limit=0)
    relation_counts = dict(Counter(check["state"] for check in relation_report["checks"]))
    return {"batches": s["sequence"], "head_sha256": s["previous"], "observations": s["observations"],
            "distinct_initiatives": len(s["visited"]), "distinct_metadata_versions": len(s["versions"]),
            "pending_native_ids": len(s["discovered"] - s["visited"]),
            "relationship_observation_states": relation_counts,
            "coverage": "publisher_declared_frontier_only", "activation_eligible": False}

def ingest(directory, *, seeds=(), refresh=(), limit=20, loader=load):
    if type(limit) is not int or not 1 <= limit <= MAX_BATCH or len(seeds) > 500 or len(refresh) > limit:
        raise ValueError("invalid request budget")
    seeds, refresh = set(map(positive_id, seeds)), set(map(positive_id, refresh))
    directory.mkdir(mode=0o700, parents=True, exist_ok=True)
    if directory.stat().st_mode & 0o077:
        raise ValueError("private directory required (0700)")
    with (directory / ".lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        s = replay(directory)
        if not refresh <= s["visited"]:
            raise ValueError("refresh requires previously observed native ID")
        frontier = (s["discovered"] | seeds) - s["visited"]
        pending = sorted(refresh) + sorted(frontier, key=lambda n: (s["failure_counts"][n], n))
        rows, failures, stopped = [], [], False
        for n in pending[:limit]:
            try:
                row = loader(n)
                if validate(row) != n:
                    raise ValueError("requested record mismatch")
                rows.append(row)
            except HTTPError as exc:
                failures.append({"native_id": n, "reason": f"HTTP_{exc.code}"})
                if exc.code in (401, 403, 429):
                    stopped = True
                    break
            except (OSError, ValueError, KeyError, TypeError, RecursionError) as exc:
                failures.append({"native_id": n, "reason": type(exc).__name__})
        if rows or failures or seeds - s["discovered"]:
            if s["sequence"] >= MAX_BATCHES:
                raise ValueError("batch budget exhausted")
            publish(directory, dict(sequence=s["sequence"]+1, previous=s["previous"], policy=POLICY,
                                    seeds=sorted(seeds), records=rows, failures=failures))
        result = stats(replay(directory))
        result.update(requests=len(rows)+len(failures), successful=len(rows), failed=len(failures),
                      stopped_on_access_restriction=stopped)
        return result

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    parser.add_argument("--seed", action="append", type=int, default=[])
    parser.add_argument("--initial-controls", action="store_true")
    parser.add_argument("--refresh", action="append", type=int, default=[])
    parser.add_argument("--limit", type=int, default=20)
    parser.add_argument("--verify", action="store_true")
    parser.add_argument("--expected-head", help="Trusted external head digest for replay")
    a = parser.parse_args()
    if a.expected_head and not a.verify:
        parser.error("--expected-head requires --verify")
    if a.verify:
        if not a.directory.is_dir() or a.directory.stat().st_mode & 0o077:
            raise ValueError("private directory required")
        with (a.directory / ".lock").open("a") as lock:
            fcntl.flock(lock, fcntl.LOCK_SH)
            result = stats(replay(a.directory))
            if a.expected_head and result["head_sha256"] != a.expected_head:
                raise ValueError("trusted head mismatch")
    else:
        result = ingest(a.directory, seeds=a.seed + (list(SEEDS) if a.initial_controls else []),
                        refresh=a.refresh, limit=a.limit)
    print(json.dumps(result, sort_keys=True))
    return 2 if result.get("failed") else 0

if __name__ == "__main__":
    raise SystemExit(main())
