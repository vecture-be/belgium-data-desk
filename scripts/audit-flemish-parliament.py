"""Bounded publisher audit; no deployment, raw payload logging or inferred legal status."""
import argparse
import hashlib
import json
from datetime import datetime, timezone
from urllib.request import Request, build_opener, HTTPRedirectHandler

ORIGIN = "https://ws.vlpar.be"
LICENSE = "https://www.vlaamsparlement.be/nl/parlementair-werk/dossiers/dossiers/open-data"
SAMPLES = (
    ("pi", 1907056),  # budget explanation with linked initiatives
    ("pi", 558769),   # historical adopted text
    ("pi", 1806761),  # amendment
    ("pi", 1038513),  # proposal
    ("schv", 2064688), # written question
)
MAX_BYTES = 4 * 1024 * 1024

class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None

def load(kind, native_id):
    if kind not in ("pi", "schv") or type(native_id) is not int or native_id <= 0:
        raise ValueError("Invalid source identity")
    url = f"{ORIGIN}/e/opendata/{kind}/{native_id}"
    with build_opener(NoRedirect()).open(Request(url, headers={
        "Accept": "application/json", "User-Agent": "BelgiumDataDesk-source-audit/1.0"
    }), timeout=20) as response:
        if response.headers.get_content_type() not in ("application/json", "application/hal+json"):
            raise ValueError("Unexpected content type")
        raw = response.read(MAX_BYTES + 1)
    if len(raw) > MAX_BYTES:
        raise ValueError("Source response exceeds bound")
    return decode(raw), {"url": url, "bytes": len(raw), "sha256": hashlib.sha256(raw).hexdigest(),
                         "observed_at": datetime.now(timezone.utc).isoformat()}

def unique_object(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError("Duplicate JSON key")
        result[key] = value
    return result

def decode(raw):
    def invalid_constant(_):
        raise ValueError("Invalid JSON constant")
    obj = json.loads(raw.decode("utf-8", errors="strict"), object_pairs_hook=unique_object,
                     parse_constant=invalid_constant)
    if not isinstance(obj, dict) or not obj:
        raise ValueError("Expected nonempty publisher object")
    return obj

def shape(value, depth=0):
    """Report field names and types, not personal data or document bodies."""
    if depth >= 3:
        return type(value).__name__
    if isinstance(value, dict):
        return {key: shape(val, depth + 1) for key, val in sorted(value.items())[:80]}
    if isinstance(value, list):
        return {"count": len(value), "first": shape(value[0], depth+1) if value else None}
    return type(value).__name__

def audit():
    failed = 0
    for kind, native_id in SAMPLES:
        try:
            obj, evidence = load(kind, native_id)
            # Do not assume request-path identity is the returned entity identity.
            candidates = {key: value for key, value in obj.items()
                          if key.lower() in ("id", "dodid", "piid", "schvid")
                          and type(value) in (str, int) and str(value).isascii()
                          and str(value).isdigit() and len(str(value)) <= 16}
            print(json.dumps({"requested_kind": kind, "requested_id": native_id,
                              "evidence": evidence, "identity_candidates": candidates,
                              "schema": shape(obj), "legal_force": "not_established"},
                             ensure_ascii=False, sort_keys=True))
        except (OSError, ValueError, RecursionError) as err:
            failed += 1
            print(json.dumps({"requested_kind": kind, "requested_id": native_id,
                              "error_type": type(err).__name__}))
    print(json.dumps({"sample_count": len(SAMPLES), "failures": failed,
                      "coverage": "purposeful_sample_only", "publisher": "Vlaams Parlement",
                      "declared_reuse_terms": LICENSE}))
    return bool(failed)

def self_test():
    assert decode(b'{"id":123,"documenten":[]}') == {"id":123,"documenten":[]}
    assert shape({"id":123,"body":"do not emit","items":[{"x":1}]}) == {
        "body":"str","id":"int","items":{"count":1,"first":{"x":"int"}}}
    for raw in (b'{"id":1,"id":2}', b'{"a":NaN}', b'[]', b'{}', b'{"x":"\xff"}'):
        try:
            decode(raw)
        except (ValueError, UnicodeError):
            pass
        else:
            raise AssertionError("Invalid source accepted")
    print("Flemish source audit offline checks passed")

if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--self-test", action="store_true")
    args = parser.parse_args()
    self_test()
    if not args.self_test:
        raise SystemExit(audit())
