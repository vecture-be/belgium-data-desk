"""Bounded, research-only multi-dossier replay of the canonical Chamber adapter."""
import argparse
from collections import Counter, defaultdict
import json
from pathlib import Path
import re
import runpy
import subprocess
import urllib.error

SOURCE = runpy.run_path(str(Path(__file__).with_name("audit-legislative-sources.py")))
MAX_REFERENCES = 20
# Manually observed official publisher fiche references, not a contiguous range.
# Historical control: 54K0850; 55K2376 and 55K3025 explicitly bicameral.
REVIEWED_REFERENCES = (
    "54K0850", "55K2376", "55K3012", "55K3025", "55K3436",
    "55K3856", "55K3878", "56K0146", "56K0877", "56K1197",
    "56K1243", "56K1368", "56K1469", "56K1492", "56K1522",
    "56K1526", "56K1580", "56K1613",
)
REFERENCE = re.compile(r"[0-9]{2}K[0-9]{4}\Z")
NATIVE_ID = re.compile(r"[0-9]{1,20}\Z")
DIGEST = re.compile(r"[0-9a-f]{64}\Z")


class PublisherBlocked(RuntimeError):
    """Stop entire replay after explicit publisher refusal or throttling."""


class UnexpectedRepresentation(RuntimeError):
    """Stop when an XML endpoint serves an HTML representation."""


def bounded_read(url, origin):
    try:
        return SOURCE["read"](url, origin)
    except urllib.error.HTTPError as error:
        if error.code in (401, 403, 429):
            # The canonical probe catches OSError and tries a legacy path.
            # Do not let an explicit access refusal trigger that fallback.
            raise PublisherBlocked(str(error.code)) from None
        raise


def validate_references(references):
    refs = tuple(references)
    if (not refs or len(refs) > MAX_REFERENCES or len(set(refs)) != len(refs)
            or any(not isinstance(ref, str) or not REFERENCE.fullmatch(ref)
                   or ref not in REVIEWED_REFERENCES for ref in refs)):
        raise ValueError("invalid, duplicate, excessive or unreviewed dossier references")
    return refs


def canonical_probe(reference):
    attempts = []

    def diagnostic_read(url, origin):
        try:
            result = bounded_read(url, origin)
            body, evidence = result
            content_type = (evidence.get("contentType") or "").split(";", 1)[0].strip().lower()
            # HTML can be a refusal/interstitial or a publisher error page.
            # Do not characterize it as a particular HTTP refusal or retry
            # another endpoint. No response text or headers are logged.
            prefix = body[:512].lstrip(b"\xef\xbb\xbf \r\n\t").lower()
            if content_type == "text/html" or prefix.startswith((b"<!doctype html", b"<html")):
                raise UnexpectedRepresentation("html_at_xml_endpoint")
            attempts.append({"state": "response_received",
                             "contentType": content_type if content_type in (
                                 "application/xml", "text/xml", "application/octet-stream") else "other_or_missing",
                             "bytes": len(body)})
            return result
        except (PublisherBlocked, UnexpectedRepresentation):
            raise
        except urllib.error.HTTPError as error:
            attempts.append({"state": "http_error", "status": error.code})
            raise
        except OSError:
            attempts.append({"state": "transport_error"})
            raise
        except ValueError:
            attempts.append({"state": "response_rejected"})
            raise

    report = SOURCE["probe_chamber"](reference, read_source=diagnostic_read)
    # A received response followed by unavailable indicates the canonical
    # parser did not accept the observation. No raw error string is exposed.
    if report.get("status") != "observed":
        report["transportDiagnostics"] = attempts
    return report


def run_corpus(references=REVIEWED_REFERENCES, probe=canonical_probe):
    """Return sanitized diagnostics and ephemeral normalized observations separately."""
    references = validate_references(references)
    entries, observed = {}, {}
    stop_reason = None
    consecutive_unavailable = 0
    for ref in references:
        if stop_reason:
            entries[ref] = {"state": stop_reason}
            continue
        if consecutive_unavailable >= 3:
            entries[ref] = {"state": "not_attempted_after_unavailability"}
            continue
        try:
            report = probe(ref)
        except PublisherBlocked as error:
            stop_reason = "not_attempted_after_refusal"
            entries[ref] = {"state": "publisher_refused", "httpStatus": str(error)}
            continue
        except UnexpectedRepresentation:
            stop_reason = "not_attempted_after_unexpected_representation"
            entries[ref] = {"state": "unexpected_representation", "representation": "html"}
            continue
        if report.get("status") != "observed":
            entries[ref] = {"state": "unavailable",
                            "transportDiagnostics": report.get("transportDiagnostics", [])}
            consecutive_unavailable += 1
            continue
        consecutive_unavailable = 0
        d = report.get("dossier") or {}
        native_id = d.get("sourceDossierId")
        expected_id = f"be:chamber:dossier:{ref[:2]}:{ref[3:]}"
        digest = report.get("sha256")
        source = d.get("source") or {}
        if (d.get("nativeReference") != ref or d.get("id") != expected_id
                or not isinstance(native_id, str) or not NATIVE_ID.fullmatch(native_id)
                or not isinstance(digest, str) or not DIGEST.fullmatch(digest)
                or source.get("sha256") != digest
                or not source.get("observedAt")):
            entries[ref] = {"state": "invalid_observation"}
            continue
        entries[ref] = {
            "state": "observed", "sourceDossierId": native_id,
            "sha256": digest, "observedAt": source["observedAt"],
            "proceduralStatus": d.get("proceduralEvidence", {}).get("chamberStatus"),
            "qualityFlags": d.get("proceduralEvidence", {}).get("qualityFlags", []),
            "committeeCount": len(d.get("committees", [])),
            "subdocumentContainers": report.get("lifecycleStructure", {}).get(
                "BICAM/MAINDOC/SUBDOCS", {}).get("occurrences"),
        }
        observed[ref] = d

    # Native IDs are compared within their legislature. Cross-legislature
    # reuse is reported, not used to invent a global identity constraint.
    scoped, global_ids = defaultdict(list), defaultdict(list)
    for ref, d in observed.items():
        native_id = d["sourceDossierId"]
        scoped[(ref[:2], native_id)].append(ref)
        global_ids[native_id].append(ref)
    collisions = [sorted(refs) for refs in scoped.values() if len(refs) > 1]
    reused = [sorted(refs) for refs in global_ids.values()
              if len({ref[:2] for ref in refs}) > 1]
    for refs in collisions:
        for ref in refs:
            entries[ref]["state"] = "quarantined_native_identity_collision"
            del observed[ref]
    coverage = dict(Counter(entry["state"] for entry in entries.values()))
    status = "complete_reviewed_sample" if len(observed) == len(references) else "partial_reviewed_sample"
    summary = {
        "status": status, "requested": len(references), "accepted": len(observed),
        "coverage": coverage, "legislatures": sorted({ref[:2] for ref in observed}),
        "proceduralStatuses": dict(Counter(entries[ref]["proceduralStatus"] or "unclassified"
                                           for ref in observed)),
        "nativeIdentityCollisions": sorted(collisions), "crossLegislatureNativeIdReuse": sorted(reused),
        "entries": entries, "scope": "reviewed_references_only",
        "historicalCompleteness": "not_established", "rightsApproval": "not_established",
        "legalForce": "not_established",
    }
    return summary, list(observed.values())


# The canonical search engine, not another index. Pass normalized observations
# over stdin only; output aggregate verification results, never titles or names.
SEARCH_CHECK = """
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {searchChamberDossiers as search} from './lib/chamber-dossier-search.mjs';
const rows=JSON.parse(readFileSync(0,'utf8'));
let exact=0, documents=0, withheld=0, negatives=0;
for(const d of rows){
  const ref=d.nativeReference;
  for(const query of [ref, 'DOC '+ref.slice(0,2)+' '+ref.slice(3),d.id]){
    const h=search(rows,query);
    assert.equal(h.match,'exact_dossier');
    assert.equal(h.total,1);
    assert.equal(h.results[0].id,d.id);
    exact++;
  }
  const doc=d.mainDocument?.number;
  if(typeof doc==='string' && doc.startsWith(ref) && /^[0-9]{3}$/.test(doc.slice(7))){
    const h=search(rows,doc);
    if(h.match==='exact_document'){
      assert.equal(h.total,1);
      assert.equal(h.results[0].id,d.id);
      documents++;
    }else{
      assert.equal(h.match,'none');
      withheld++;
    }
  }else withheld++;
  // Malformed explicit references never become lexical hits.
  assert.equal(search(rows,ref+'INVALID').match,'none');
  negatives++;
}
console.log(JSON.stringify({exactDossierChecks:exact,exactDocumentChecks:documents,
  uncorroboratedMainDocuments:withheld,negativeChecks:negatives}));
"""


def replay_search(dossiers):
    result = subprocess.run(
        ["node", "--input-type=module", "-e", SEARCH_CHECK],
        input=json.dumps(dossiers), text=True, capture_output=True,
        cwd=Path(__file__).resolve().parents[1], timeout=30, check=False,
    )
    if result.returncode:
        # Never echo stderr, which might contain source-derived assertions.
        raise RuntimeError("canonical Chamber search replay failed")
    return json.loads(result.stdout)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--reference", action="append", help="select an already-reviewed reference")
    args = parser.parse_args()
    summary, dossiers = run_corpus(args.reference or REVIEWED_REFERENCES)
    summary["canonicalSearch"] = replay_search(dossiers) if dossiers else None
    print(json.dumps(summary, sort_keys=True))
    return 0 if summary["status"] == "complete_reviewed_sample" else 2


if __name__ == "__main__":
    raise SystemExit(main())
