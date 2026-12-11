"""Offline coverage and canonical normalization/search regressions."""
import importlib.util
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


if __name__ == "__main__":
    unittest.main()
