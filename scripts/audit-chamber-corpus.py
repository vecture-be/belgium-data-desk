"""Bounded, research-only multi-dossier replay of the canonical Chamber adapter."""
import argparse
from datetime import datetime, timezone
import gzip
import hashlib
import tarfile
import xml.etree.ElementTree as ET
from collections import Counter, defaultdict
import json
from pathlib import Path
import re
import runpy
import subprocess
import time
import urllib.error

SOURCE = runpy.run_path(str(Path(__file__).with_name("audit-legislative-sources.py")))
MAX_REFERENCES = 20
# Manually observed official publisher fiche references, not a contiguous range.
# Historical control: 54K0850; 55K2376 and 55K3025 explicitly bicameral.
REVIEWED_REFERENCES = (
    "54K0850", "55K2376", "55K3012", "55K3025", "55K3436",
    "55K3856", "55K3878", "56K0146", "56K0877", "56K1197",
    "56K1243", "56K1368", "56K1469", "56K1492", "56K1522",
    "56K1526", "56K1580", "56K1613", "56K1378", "56K1240",
)
REFERENCE = re.compile(r"[0-9]{2}K[0-9]{4}\Z")
NATIVE_ID = re.compile(r"[0-9]{1,20}\Z")
DIGEST = re.compile(r"[0-9a-f]{64}\Z")
ARCHIVE_LEGISLATURES = frozenset(range(50, 56))
MAX_ARCHIVE_BYTES = 16 * 1024 * 1024
MAX_EXPANDED_BYTES = 256 * 1024 * 1024
MAX_ARCHIVE_MEMBERS = 6000
MAX_SEARCH_BYTES = 64 * 1024 * 1024
MAX_MEMBERSHIP_RECORDS = 50000
SUBDOCUMENTS = runpy.run_path(str(Path(__file__).with_name("audit-chamber-subdocuments.py")))


def membership_projection(body, reference, evidence):
    """Reuse the canonical subdocument reconstructor at the capture boundary."""
    try:
        report = SUBDOCUMENTS["reconstruct"](body, reference, evidence)
    except (ValueError, ET.ParseError):
        return None, {"status": "membership_unverified"}
    controls = SUBDOCUMENTS["CONTROLS"].get(reference, {})
    summary = SUBDOCUMENTS["summarize"](report, controls)
    # Do not log full normalized rows or imply exhaustive historical coverage.
    return report, {key: summary[key] for key in (
        "containerState", "observedRows", "acceptedRows", "quarantinedRows",
        "quarantineReasons", "pdfIdentityStates", "typeCodeStates", "dateStates",
        "controlComparisons", "expectedComparisons", "coverage", "legalForce")}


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
    captured = []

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
            captured[:] = [body]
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
    elif captured:
        membership, summary = membership_projection(captured[0], reference, report["dossier"]["source"])
        report["membershipSummary"] = summary
        if membership is not None:
            report["dossier"]["subdocumentMembership"] = membership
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
        if "membershipSummary" in report:
            entries[ref]["membership"] = report["membershipSummary"]
        observed[ref] = d

    return reconcile_corpus(entries, observed, "reviewed_references_only")


def reconcile_corpus(entries, observed, scope):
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
    complete = bool(entries) and len(observed) == len(entries)
    status = ("complete_reviewed_sample" if complete else "partial_reviewed_sample") if scope == "reviewed_references_only" else ("complete_archive_replay" if complete else "partial_archive_replay")
    membership_states = Counter()
    membership_counts = Counter()
    for ref in observed:
        entry = entries[ref].get("membership", {})
        membership_states[entry.get("containerState", entry.get("status", "not_observed"))] += 1
        for key in ("observedRows", "acceptedRows", "quarantinedRows", "expectedComparisons"):
            membership_counts[key] += entry.get(key) or 0
        for key, count in entry.get("controlComparisons", {}).items():
            membership_counts["control_" + key] += count
    summary = {
        "membershipStates": dict(membership_states), "membershipCounts": dict(membership_counts),
        "status": status, "requested": len(entries), "accepted": len(observed),
        "coverage": coverage, "legislatures": sorted({ref[:2] for ref in observed}),
        "proceduralStatuses": dict(Counter(entries[ref]["proceduralStatus"] or "unclassified"
                                           for ref in observed)),
        "nativeIdentityCollisions": sorted(collisions), "crossLegislatureNativeIdReuse": sorted(reused),
        "entries": entries, "scope": scope,
        "historicalCompleteness": "not_established", "rightsApproval": "not_established",
        "legalForce": "not_established",
    }
    return summary, [observed[ref] for ref in sorted(observed)]



class ArchiveRejected(ValueError):
    """No normalized records returned after a structural or integrity failure."""


class StrictArchiveInfo(tarfile.TarInfo):
    @classmethod
    def frombuf(cls, buf, encoding, errors):
        try:
            member = super().frombuf(buf, encoding, errors)
        except tarfile.EOFHeaderError:
            raise
        except tarfile.HeaderError:
            # tarfile normally treats some corrupt later headers as EOF.
            raise ArchiveRejected("invalid_tar_header") from None
        # Reject extensions before tarfile interprets their payloads. Real
        # publisher layout must be reviewed before expanding allowed types.
        if member.type not in (tarfile.REGTYPE, tarfile.AREGTYPE, tarfile.DIRTYPE):
            raise ArchiveRejected("unsupported_member_type")
        if not 0 <= member.size <= SOURCE["MAX_BYTES"]:
            raise ArchiveRejected("member_byte_limit")
        return member


class BoundedExpandedStream:
    def __init__(self, stream):
        self.stream = stream
        self.consumed = 0

    def read(self, size):
        if size < 0:
            raise ArchiveRejected("unbounded_read")
        data = self.stream.read(min(size, MAX_EXPANDED_BYTES - self.consumed + 1))
        self.consumed += len(data)
        if self.consumed > MAX_EXPANDED_BYTES:
            raise ArchiveRejected("expanded_byte_limit")
        return data


def archive_member_reference(name, legislature):
    # No extraction. Accept only conservative relative dossier paths;
    # actual publisher member layout remains a source-verification gate.
    if name.startswith("./"):
        name = name[2:]
    if not re.fullmatch(r"(?:[A-Za-z0-9_-]+/){0,4}[0-9]{2}K[0-9]{4}\.xml", name):
        raise ArchiveRejected("unrecognized_member_path")
    ref = name.rsplit("/", 1)[-1][:-4]
    if ref[:2] != str(legislature):
        raise ArchiveRejected("member_legislature_mismatch")
    return ref


def archive_replay(path, legislature, expected_sha, captured_at, review_reference):
    """Replay caller-supplied, separately authorized archive bytes, never fetch.
    
    The review reference is an attestation supplied by the caller, not rights
    validation or permission. No original files are extracted or written.
    """
    if type(legislature) is not int or legislature not in ARCHIVE_LEGISLATURES:
        raise ArchiveRejected("unsupported_archive_legislature")
    if not isinstance(expected_sha, str) or not DIGEST.fullmatch(expected_sha):
        raise ArchiveRejected("invalid_expected_digest")
    if not isinstance(review_reference, str) or not re.fullmatch(r"[A-Za-z0-9_.:/#-]{1,160}", review_reference):
        raise ArchiveRejected("missing_or_invalid_review_reference")
    try:
        captured = datetime.fromisoformat(captured_at)
        if captured.utcoffset() is None:
            raise ValueError()
    except (TypeError, ValueError):
        raise ArchiveRejected("invalid_capture_timestamp") from None
    entries, observed = {}, {}
    archive_url = f"https://www.dekamer.be/FLWB/xml/FLWB_{legislature}_xml.tgz"
    # Bound and hash the exact immutable bytes used by the parser, not a second
    # read of the caller's path (which could have changed since validation).
    with open(path, "rb") as source:
        compressed = source.read(MAX_ARCHIVE_BYTES + 1)
    if not compressed or len(compressed) > MAX_ARCHIVE_BYTES:
        raise ArchiveRejected("compressed_byte_limit")
    if hashlib.sha256(compressed).hexdigest() != expected_sha:
        raise ArchiveRejected("archive_digest_mismatch")
    import io
    member_count = 0
    membership_record_count = 0
    try:
        with gzip.GzipFile(fileobj=io.BytesIO(compressed), mode="rb") as expanded:
            bounded = BoundedExpandedStream(expanded)
            with tarfile.open(fileobj=bounded, mode="r|", errorlevel=2, tarinfo=StrictArchiveInfo) as archive:
                for member in archive:
                    member_count += 1
                    if member_count > MAX_ARCHIVE_MEMBERS:
                        raise ArchiveRejected("member_count_limit")
                    if member.isdir():
                        # Directory markers are inert, but unsafe paths are
                        # rejected consistently even though no extraction occurs.
                        if not re.fullmatch(r"(?:\./)?(?:[A-Za-z0-9_-]+/)*[A-Za-z0-9_-]+/?|\./?", member.name):
                            raise ArchiveRejected("unsafe_directory_path")
                        if member.size != 0:
                            raise ArchiveRejected("unexpected_directory_size")
                        continue
                    if not member.isfile() or member.issparse():
                        raise ArchiveRejected("unsupported_member_type")
                    ref = archive_member_reference(member.name, legislature)
                    if ref in entries:
                        raise ArchiveRejected("duplicate_member_reference")
                    if not 0 < member.size <= SOURCE["MAX_BYTES"]:
                        raise ArchiveRejected("member_byte_limit")
                    payload = archive.extractfile(member)
                    if payload is None:
                        raise ArchiveRejected("unreadable_member")
                    body = payload.read(member.size + 1)
                    if len(body) != member.size:
                        raise ArchiveRejected("incomplete_member")
                    digest = hashlib.sha256(body).hexdigest()
                    evidence = {"url": archive_url, "archiveSha256": expected_sha,
                                "archiveMember": member.name, "sha256": digest,
                                "bytes": len(body), "observedAt": captured.isoformat(),
                                "reviewReference": review_reference,
                                "observationMethod": "caller_supplied_archive_capture"}
                    try:
                        dossier = SOURCE["normalize_chamber"](body, ref, evidence)
                        structure = SOURCE["chamber_lifecycle_structure"](body)
                    except (ValueError, ET.ParseError):
                        entries[ref] = {"state": "invalid_observation", "sha256": digest}
                        continue
                    entries[ref] = {
                        "state": "observed", "sourceDossierId": dossier["sourceDossierId"],
                        "sha256": digest, "observedAt": captured.isoformat(),
                        "proceduralStatus": dossier["proceduralEvidence"]["chamberStatus"],
                        "qualityFlags": dossier["proceduralEvidence"]["qualityFlags"],
                        "committeeCount": len(dossier["committees"]),
                        "subdocumentContainers": structure["BICAM/MAINDOC/SUBDOCS"]["occurrences"],
                    }
                    membership, member_summary = membership_projection(body, ref, evidence)
                    entries[ref]["membership"] = member_summary
                    if membership is not None:
                        membership_record_count += len(membership["records"])
                        if membership_record_count > MAX_MEMBERSHIP_RECORDS:
                            raise ArchiveRejected("membership_record_limit")
                    # Keep only canonical search input fields; no authors,
                    # committee labels or unrelated normalized source payload.
                    observed[ref] = {key: dossier[key] for key in
                        ("id", "nativeReference", "sourceDossierId", "jurisdiction",
                         "titles", "fieldEvidence", "source", "publicationEvidence", "proceduralEvidence")}
                    if membership is not None:
                        observed[ref]["subdocumentMembership"] = membership
                    observed[ref]["mainDocument"] = {key: dossier["mainDocument"][key]
                        for key in ("number", "typeLabels")}
                # tarfile consumes the first zero terminator. Require a second
                # and reject trailing nonzero content, including buffered bytes.
                if archive.fileobj.read(512) != bytes(512):
                    raise ArchiveRejected("missing_second_tar_terminator")
                while True:
                    padding = archive.fileobj.read(65536)
                    if not padding:
                        break
                    if any(padding):
                        raise ArchiveRejected("nonzero_archive_trailing_data")
            # Reading through EOF also validates the gzip trailer.
    except (tarfile.TarError, gzip.BadGzipFile, EOFError, OSError) as error:
        raise ArchiveRejected("invalid_or_truncated_archive") from None
    if not entries:
        raise ArchiveRejected("empty_dossier_archive")
    summary, rows = reconcile_corpus(entries, observed, "supplied_archive_members_only")
    summary["archive"] = {"url": archive_url, "sha256": expected_sha, "capturedAt": captured.isoformat(),
                          "reviewReference": review_reference, "memberCount": member_count,
                          "compressedBytes": len(compressed), "expandedBytes": bounded.consumed,
                          "verification": "local_bytes_match_caller_digest_not_publisher_authentication"}
    return summary, rows


# The canonical search engine, not another index. Pass normalized observations
# over stdin only; output aggregate verification results, never titles or names.
SEARCH_CHECK = """
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {searchChamberDossiers as search} from './lib/chamber-dossier-search.mjs';
const rows=JSON.parse(readFileSync(0,'utf8'));
let exact=0, documents=0, withheld=0, negatives=0;
// Validate all supplied identities once, then bound quadratic replay cost.
search(rows,'be:chamber:dossier:00:0000');
const selected=rows.length<=20?rows:Array.from({length:20},(_,i)=>rows[Math.floor(i*(rows.length-1)/19)]);
for(const d of selected){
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
    # Membership and Gazette fields are independent projections, not a second
    # search engine. Existing exact search only consumes its own input fields.
    payload = json.dumps([{key: row[key] for key in (
        "id", "nativeReference", "sourceDossierId", "jurisdiction", "titles",
        "fieldEvidence", "source", "mainDocument")} for row in dossiers])
    if len(payload.encode("utf-8")) > MAX_SEARCH_BYTES:
        raise ArchiveRejected("canonical_search_input_limit")
    result = subprocess.run(
        ["node", "--input-type=module", "-e", SEARCH_CHECK],
        input=payload, text=True, capture_output=True,
        cwd=Path(__file__).resolve().parents[1], timeout=30, check=False,
    )
    if result.returncode:
        # Never echo stderr, which might contain source-derived assertions.
        raise RuntimeError("canonical Chamber search replay failed")
    return json.loads(result.stdout)


GAZETTE_CHECK = """
import {readFileSync} from 'node:fs';
import {federalCorpusRelationshipClaims} from './lib/federal-corpus-graph-binding.mjs';
import {buildLegislativeRelationshipIndex} from './lib/legislative-relationship-index.mjs';
const {dossiers,rows,recordedAt}=JSON.parse(readFileSync(0,'utf8'));
const projected=federalCorpusRelationshipClaims(dossiers,rows,{recordedAt});
console.log(JSON.stringify({gazette:projected.gazette,graph:buildLegislativeRelationshipIndex(projected.claims).summary(),
  graphDiagnostics:projected.diagnostics}));
"""


def replay_relationships(dossiers, path=None):
    rows = []
    # Caller-provided audit metadata only, never URL, raw Gazette HTML or PDF.
    if path is not None:
        with open(path, "rb") as source:
            raw = source.read(65537)
        if not raw or len(raw) > 65536:
            raise ArchiveRejected("gazette_audit_byte_limit")
        try:
            rows = json.loads(raw)
        except (ValueError, UnicodeDecodeError):
            raise ArchiveRejected("invalid_gazette_audit_json") from None
        if not isinstance(rows, list) or len(rows) > 64 or any(not isinstance(row, dict) for row in rows):
            raise ArchiveRejected("invalid_gazette_audit_batch")
    # Include every observed identity for collision checks, but only fields
    # consumed by the existing Gazette reconciler and canonical exact search.
    fields = ("id", "nativeReference", "sourceDossierId", "jurisdiction", "titles",
              "fieldEvidence", "source", "mainDocument", "publicationEvidence", "proceduralEvidence")
    observations = []
    for d in dossiers:
        row = {key: d[key] for key in fields}
        row["mainDocument"] = {key: d["mainDocument"].get(key) for key in ("number", "typeLabels")}
        if "subdocumentMembership" in d:
            row["subdocumentMembership"] = d["subdocumentMembership"]
        observations.append(row)
    payload = json.dumps({"dossiers": observations, "rows": rows,
                          "recordedAt": datetime.now(timezone.utc).isoformat()})
    if len(payload.encode("utf-8")) > MAX_SEARCH_BYTES:
        raise ArchiveRejected("gazette_replay_input_limit")
    result = subprocess.run(
        ["node", "--input-type=module", "-e", GAZETTE_CHECK],
        input=payload, text=True, capture_output=True,
        cwd=Path(__file__).resolve().parents[1], timeout=30, check=False,
    )
    if result.returncode:
        raise ArchiveRejected("federal_relationship_replay_failed")
    return json.loads(result.stdout)


def replay_gazette(dossiers, path):
    return replay_relationships(dossiers, path)["gazette"]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--reference", action="append", help="select an already-reviewed reference")
    parser.add_argument("--archive", help="authorized local .tgz, never a URL")
    parser.add_argument("--legislature", type=int)
    parser.add_argument("--archive-sha256")
    parser.add_argument("--captured-at")
    parser.add_argument("--review-reference")
    parser.add_argument("--gazette-audit", help="local reviewed audit metadata JSON; no network acquisition")
    args = parser.parse_args()
    try:
        started = time.perf_counter()
        if args.archive:
            if args.reference:
                parser.error("--archive and --reference are mutually exclusive")
            summary, dossiers = archive_replay(args.archive, args.legislature,
                args.archive_sha256, args.captured_at, args.review_reference)
        else:
            if any(value is not None for value in (args.legislature, args.archive_sha256,
                    args.captured_at, args.review_reference)):
                parser.error("archive arguments require --archive")
            summary, dossiers = run_corpus(args.reference or REVIEWED_REFERENCES)
        normalized_at = time.perf_counter()
        summary["canonicalSearch"] = replay_search(dossiers) if dossiers else None
        search_at = time.perf_counter()
        summary["timingMs"] = {"captureAndNormalization": round((normalized_at-started)*1000, 3),
                               "canonicalSearch": round((search_at-normalized_at)*1000, 3)}
        summary.update(replay_relationships(dossiers, args.gazette_audit))
        summary["timingMs"]["canonicalRelationshipReplay"] = round((time.perf_counter()-search_at)*1000, 3)
        print(json.dumps(summary, sort_keys=True))
        return 0 if summary["status"] in ("complete_reviewed_sample", "complete_archive_replay") else 2
    except ArchiveRejected as error:
        print(json.dumps({"status": "archive_rejected", "reason": str(error)}))
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
