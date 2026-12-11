"""Offline coverage and canonical normalization/search regressions."""
import importlib.util
import hashlib
import gzip
import io
import tarfile
import tempfile
from pathlib import Path
import unittest
from unittest.mock import patch
import urllib.error

spec = importlib.util.spec_from_file_location("chamber_corpus", Path(__file__).with_name("audit-chamber-corpus.py"))
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)

REFS = ("55K2376", "55K3012", "56K1580")
DIGEST = "a" * 64


def observed(ref, native="001234", sequence="1"):
    xml = f"""<DOSSIER><SDOCNAME>{ref}</SDOCNAME><ID>{native}</ID><LEG>{ref[:2]}</LEG>
<BICAM><MAINDOC><DOCNR>{ref}001</DOCNR><MAIN_VOLGNR>{sequence}</MAIN_VOLGNR>
<LEGISL>{ref[:2]}</LEGISL></MAINDOC></BICAM></DOSSIER>""".encode()
    evidence = {"sha256": DIGEST, "observedAt": "2026-12-11T00:00:00+00:00"}
    d = m.SOURCE["normalize_chamber"](xml, ref, evidence)
    return {"status": "observed", "sha256": DIGEST, "dossier": d,
            "lifecycleStructure": m.SOURCE["chamber_lifecycle_structure"](xml)}


class CorpusTests(unittest.TestCase):
    def test_complete_real_normalizer_and_canonical_search(self):
        summary, rows = m.run_corpus(REFS, lambda ref: observed(ref, str(REFS.index(ref)+1)))
        self.assertEqual(summary["status"], "complete_reviewed_sample")
        self.assertEqual(summary["legislatures"], ["55", "56"])
        self.assertEqual(summary["accepted"], 3)
        self.assertEqual(m.replay_search(rows), {
            "exactDossierChecks": 9, "exactDocumentChecks": 3,
            "uncorroboratedMainDocuments": 0, "negativeChecks": 3})

    def test_partial_and_missing_are_not_absence(self):
        summary, rows = m.run_corpus(REFS, lambda ref:
            {"status": "unavailable", "attempts": [{"error": "raw payload"}]}
            if ref == REFS[1] else observed(ref))
        self.assertEqual(summary["status"], "partial_reviewed_sample")
        self.assertEqual(summary["coverage"], {"observed": 2, "unavailable": 1})
        self.assertNotIn("attempts", summary["entries"][REFS[1]])
        self.assertEqual(len(rows), 2)

    def test_scoped_collision_quarantines_all_not_first_wins(self):
        summary, rows = m.run_corpus(REFS, observed)
        self.assertEqual(summary["nativeIdentityCollisions"], [list(REFS[:2])])
        self.assertEqual(summary["crossLegislatureNativeIdReuse"], [list(REFS)])
        self.assertEqual(summary["accepted"], 1)
        self.assertEqual(rows[0]["nativeReference"], REFS[2])

    def test_cross_legislature_reuse_is_reported_not_collapsed(self):
        refs = (REFS[0], REFS[2])
        summary, rows = m.run_corpus(refs, observed)
        self.assertEqual(summary["crossLegislatureNativeIdReuse"], [list(refs)])
        self.assertEqual(len(rows), 2)

    def test_reference_mismatch_and_digest_mismatch(self):
        bad = observed(REFS[1])
        summary, rows = m.run_corpus((REFS[0],), lambda _: bad)
        self.assertEqual(summary["coverage"], {"invalid_observation": 1})
        self.assertEqual(rows, [])
        bad["dossier"]["nativeReference"] = REFS[0]
        bad["dossier"]["id"] = "be:chamber:dossier:55:2376"
        bad["sha256"] = "b" * 64
        summary, rows = m.run_corpus((REFS[0],), lambda _: bad)
        self.assertEqual(summary["accepted"], 0)

    def test_stop_after_refusal(self):
        calls = []
        def probe(ref):
            calls.append(ref)
            raise m.PublisherBlocked("403")
        summary, rows = m.run_corpus(REFS, probe)
        self.assertEqual(calls, [REFS[0]])
        self.assertEqual(summary["coverage"], {
            "publisher_refused": 1, "not_attempted_after_refusal": 2})
        self.assertEqual(rows, [])

    def test_canonical_probe_cannot_fallback_after_explicit_refusal(self):
        for status in (401, 403, 429):
            with self.subTest(status=status):
                error = urllib.error.HTTPError("https://www.dekamer.be/", status, "", {}, None)
                with patch.dict(m.SOURCE, {"read": lambda *args: (_ for _ in ()).throw(error)}):
                    with self.assertRaises(m.PublisherBlocked):
                        m.canonical_probe(REFS[0])

    def test_bad_main_document_withheld_by_existing_search(self):
        _, rows = m.run_corpus((REFS[0],), lambda ref: observed(ref, sequence="2"))
        self.assertEqual(m.replay_search(rows)["uncorroboratedMainDocuments"], 1)

    def test_input_scope(self):
        for refs in ((), ("56K9999",), (REFS[0], REFS[0]), ("56K1580001",),
                     ("https://www.dekamer.be/",), (REFS[0],)*21):
            with self.subTest(refs=refs), self.assertRaises(ValueError):
                m.run_corpus(refs, lambda _: self.fail("unexpected network call"))

    def test_circuit_breaker_stops_after_three_unavailable(self):
        refs = (*REFS, "56K0877")
        calls = []
        def probe(ref):
            calls.append(ref)
            return {"status": "unavailable", "transportDiagnostics": [{"state": "transport_error"}]}
        summary, rows = m.run_corpus(refs, probe)
        self.assertEqual(calls, list(REFS))
        self.assertEqual(summary["coverage"], {"unavailable": 3, "not_attempted_after_unavailability": 1})
        self.assertEqual(rows, [])

    def test_transport_diagnostics_without_raw_exception(self):
        error = urllib.error.URLError("private exception payload")
        with patch.dict(m.SOURCE, {"read": lambda *args: (_ for _ in ()).throw(error)}):
            result = m.canonical_probe(REFS[0])
        self.assertEqual(result["status"], "unavailable")
        self.assertEqual(result["transportDiagnostics"], [{"state": "transport_error"}]*2)

    def test_html_representation_stops_without_fallback(self):
        calls = []
        def read(*args):
            calls.append(args)
            return b"<!DOCTYPE html><html>example</html>", {"contentType": "text/html"}
        with patch.dict(m.SOURCE, {"read": read}):
            summary, rows = m.run_corpus(REFS)
        self.assertEqual(len(calls), 1)
        self.assertEqual(summary["coverage"], {"unexpected_representation": 1,
            "not_attempted_after_unexpected_representation": 2})
        self.assertEqual(rows, [])

    def test_summary_never_contains_normalized_payload(self):
        summary, _ = m.run_corpus((REFS[0],), observed)
        self.assertNotIn("dossier", summary["entries"][REFS[0]])
        self.assertEqual(summary["rightsApproval"], "not_established")
        self.assertEqual(summary["historicalCompleteness"], "not_established")
        self.assertEqual(summary["legalForce"], "not_established")


def xml_fixture(ref, native="001234"):
    return f"<DOSSIER><SDOCNAME>{ref}</SDOCNAME><ID>{native}</ID><LEG>{ref[:2]}</LEG><BICAM><MAINDOC><DOCNR>{ref}001</DOCNR><MAIN_VOLGNR>1</MAIN_VOLGNR><LEGISL>{ref[:2]}</LEGISL></MAINDOC></BICAM></DOSSIER>".encode()


def archive_fixture(members):
    output = io.BytesIO()
    with tarfile.open(fileobj=output, mode="w:gz") as archive:
        for name, body in members:
            info = tarfile.TarInfo(name)
            if body is None:
                info.type = tarfile.SYMTYPE
                info.linkname = "/etc/passwd"
                archive.addfile(info)
            else:
                info.size = len(body)
                archive.addfile(info, io.BytesIO(body))
    return output.getvalue()


class ArchiveTests(unittest.TestCase):
    def replay(self, data, **overrides):
        args = dict(legislature=55, expected_sha=hashlib.sha256(data).hexdigest(),
                    captured_at="2026-12-10T00:00:00Z", review_reference="test:synthetic")
        args.update(overrides)
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "fixture.tgz"
            path.write_bytes(data)
            # Archive replay must not contact the publisher.
            with patch.dict(m.SOURCE, {"read": lambda *args: self.fail("unexpected network")}):
                result = m.archive_replay(path, **args)
            self.assertEqual(list(Path(directory).iterdir()), [path])
            return result

    def test_multi_dossier_replay_and_search(self):
        data = archive_fixture([("55K2376.xml", xml_fixture("55K2376")),
                                ("55/55K3012.xml", xml_fixture("55K3012", "001235")),
                                ("55K9999.xml", xml_fixture("55K9999", "001236"))])
        summary, rows = self.replay(data)
        self.assertEqual(summary["status"], "complete_archive_replay")
        self.assertEqual(summary["scope"], "supplied_archive_members_only")
        self.assertEqual(summary["accepted"], 3)
        self.assertEqual(summary["historicalCompleteness"], "not_established")
        self.assertEqual(summary["rightsApproval"], "not_established")
        self.assertEqual(summary["archive"]["sha256"], hashlib.sha256(data).hexdigest())
        self.assertEqual(rows[1]["source"]["archiveMember"], "55/55K3012.xml")
        self.assertNotIn("authors", rows[0]["mainDocument"])
        self.assertEqual(m.replay_search(rows)["exactDossierChecks"], 9)

    def test_archive_membership_at_same_capture_boundary(self):
        ref = "55K2376"
        raw = xml_fixture(ref).replace(b"</MAINDOC>", b"<SUBDOCS><SUBDOC><SUBDOCNR>002</SUBDOCNR><SUBDOC_DATE>20230601</SUBDOC_DATE><SUBDOC_DISTRIBUTION_DATE>20230602</SUBDOC_DISTRIBUTION_DATE></SUBDOC><SUBDOC><SUBDOCNR>56K1580002</SUBDOCNR></SUBDOC></SUBDOCS></MAINDOC>")
        data = archive_fixture([(ref + ".xml", raw)])
        summary, rows = self.replay(data)
        self.assertEqual(summary["membershipCounts"]["acceptedRows"], 1)
        self.assertEqual(summary["membershipCounts"]["quarantinedRows"], 1)
        report = rows[0]["subdocumentMembership"]
        self.assertEqual(report["source"]["archiveSha256"], hashlib.sha256(data).hexdigest())
        self.assertEqual(report["source"]["sha256"], hashlib.sha256(raw).hexdigest())
        self.assertEqual(report["source"]["archiveMember"], ref + ".xml")
        self.assertEqual(report["records"][0]["nativeDocumentNumber"], ref + "002")
        self.assertEqual(report["records"][0]["documentDate"]["date"], "2023-06-01")
        self.assertEqual(report["records"][0]["distributionDate"]["date"], "2023-06-02")
        self.assertEqual(report["legalForce"], "not_established")
        self.assertEqual(m.replay_search(rows)["exactDossierChecks"], 3)
        graph = m.replay_relationships(rows)
        self.assertEqual(graph["graph"]["relationships"], 2)
        self.assertEqual(graph["graph"]["statusCounts"]["unresolved"], 2)
        for key, value in (("archiveMember", "55K3012.xml"), ("archiveSha256", "bad"),
                           ("url", "https://www.dekamer.be/flwb/xml/55/55K2376.xml"),
                           ("reviewReference", "")):
            evidence = dict(report["source"], **{key: value})
            with self.subTest(key=key), self.assertRaises(ValueError):
                m.SUBDOCUMENTS["reconstruct"](raw, ref, evidence)
        with patch.object(m, "MAX_MEMBERSHIP_RECORDS", 0), self.assertRaises(m.ArchiveRejected):
            self.replay(data)

    def test_gazette_local_replay_missing_and_size_bound(self):
        import json
        with tempfile.TemporaryDirectory() as directory:
            p = Path(directory) / "gazette.json"
            p.write_text(json.dumps([{"dossier": {"reference": "56K1243"}, "error": "transport_error"}]))
            report = m.replay_gazette([], p)
            self.assertEqual(report, [{"reference": "56K1243", "status": "unverified",
                                       "reason": "dossier_not_observed", "legalForce": "not_established"}])
            p.write_bytes(b" " * 65537)
            with self.assertRaises(m.ArchiveRejected):
                m.replay_gazette([], p)

    def test_digest_and_capture_review_required(self):
        data = archive_fixture([("55K2376.xml", xml_fixture("55K2376"))])
        for overrides in ({"expected_sha": "f"*64}, {"review_reference": ""},
                          {"captured_at": "2026-12-10"}, {"legislature": 56}):
            with self.subTest(overrides=overrides), self.assertRaises(m.ArchiveRejected):
                self.replay(data, **overrides)

    def test_reject_unsafe_paths_links_duplicates_and_wrong_legislature(self):
        for entries in (
            [("../55K2376.xml", xml_fixture("55K2376"))],
            [("/55K2376.xml", xml_fixture("55K2376"))],
            [("55K2376.xml", None)],
            [("56K1580.xml", xml_fixture("56K1580"))],
            [("55K2376.xml", xml_fixture("55K2376")),
             ("55/55K2376.xml", xml_fixture("55K2376"))],
        ):
            with self.subTest(entries=entries), self.assertRaises(m.ArchiveRejected):
                self.replay(archive_fixture(entries))

    def test_quarantine_collision_and_bad_xml(self):
        data = archive_fixture([("55K2376.xml", xml_fixture("55K2376")),
                                ("55K3012.xml", xml_fixture("55K3012")),
                                ("55K9999.xml", xml_fixture("55K9998"))])
        summary, rows = self.replay(data)
        self.assertEqual(summary["status"], "partial_archive_replay")
        self.assertEqual(summary["nativeIdentityCollisions"], [["55K2376", "55K3012"]])
        self.assertEqual(summary["coverage"], {"quarantined_native_identity_collision": 2,
                                               "invalid_observation": 1})
        self.assertEqual(rows, [])

    def test_byte_member_and_truncation_limits(self):
        data = archive_fixture([("55K2376.xml", xml_fixture("55K2376"))])
        for attr, limit in (("MAX_ARCHIVE_BYTES", 10), ("MAX_EXPANDED_BYTES", 512),
                            ("MAX_ARCHIVE_MEMBERS", 0)):
            with self.subTest(attr=attr), patch.object(m, attr, limit), self.assertRaises(m.ArchiveRejected):
                self.replay(data)
        with self.assertRaises(m.ArchiveRejected):
            self.replay(data[:-8])

    def test_corrupt_later_header_and_hidden_trailing_archive(self):
        data = archive_fixture([("55K2376.xml", xml_fixture("55K2376")),
                                ("55K3012.xml", xml_fixture("55K3012", "001235"))])
        raw = gzip.decompress(data)
        # Each short XML fixture occupies one 512-byte data block.
        corrupted = raw[:1024] + b"X" + raw[1025:]
        hidden = raw + gzip.decompress(archive_fixture([("55K9999.xml", xml_fixture("55K9999"))]))
        for candidate in (gzip.compress(corrupted), gzip.compress(hidden),
                          gzip.compress(raw[:2048])):
            with self.subTest(candidate=len(candidate)), self.assertRaises(m.ArchiveRejected):
                self.replay(candidate)

    def test_thousand_dossier_scale_and_bounded_search(self):
        # Synthetic load test only; no fabricated publisher observations.
        data = archive_fixture([(f"55K{i:04}.xml",
                                 xml_fixture(f"55K{i:04}", f"{i:06}"))
                                for i in range(1000, 0, -1)])
        summary, rows = self.replay(data)
        self.assertEqual(summary["accepted"], 1000)
        self.assertEqual(summary["status"], "complete_archive_replay")
        self.assertEqual(rows[0]["nativeReference"], "55K0001")
        self.assertEqual(rows[-1]["nativeReference"], "55K1000")
        self.assertEqual(m.replay_search(rows), {
            "exactDossierChecks": 60, "exactDocumentChecks": 20,
            "uncorroboratedMainDocuments": 0, "negativeChecks": 20})

    def test_reject_empty_and_non_archive(self):
        for data in (archive_fixture([]), b"not a gzip archive"):
            with self.subTest(data=data[:8]), self.assertRaises(m.ArchiveRejected):
                self.replay(data)


if __name__ == "__main__":
    unittest.main()
