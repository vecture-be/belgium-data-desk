"""Offline regression and replay of manually reviewed minimal source facts."""
import copy
import importlib.util
import pathlib
import unittest

spec = importlib.util.spec_from_file_location("raad_vgc", pathlib.Path(__file__).with_name("audit-raad-vgc-documents.py"))
audit = importlib.util.module_from_spec(spec)
spec.loader.exec_module(audit)

class SourceEvidenceTests(unittest.TestCase):
    def setUp(self):
        self.documents, self.subjects = audit.controls()

    def report(self):
        return audit.reconcile(self.documents, self.subjects)

    def test_reviewed_controls(self):
        result = self.report()
        self.assertEqual(len(result["documents"]), 10)
        self.assertEqual(sum(r["state"] == "observed" for r in result["subjectLinks"]), 3)
        self.assertFalse(result["sourceRights"]["productionEligible"])
        self.assertFalse(result["rawSourceRetained"])
        self.assertEqual(result["liveMachineReplay"], "not_attempted_rights_gate")
        self.assertTrue(all(r["stableNativeIdentity"] == "not_established" for r in result["documents"]))

    def test_same_heading_distinct_native_documents(self):
        result = {d["nativeLocatorId"]: d for d in self.report()["documents"]}
        for identifier, number, part in [("5336", "5", "2"), ("5335", "9A", "1"), ("5334", "9", "1")]:
            self.assertEqual(result[identifier]["reference"]["number"], number)
            self.assertEqual(result[identifier]["reference"]["part"], part)
            self.assertEqual(result[identifier]["listDate"], "2026-12-01")
        self.assertEqual(result["5335"]["detailKind"], "council_operating_budget")

    def test_invalid_source_session_not_repaired(self):
        result = {d["nativeLocatorId"]: d for d in self.report()["documents"]}
        self.assertEqual(result["5024"]["reference"]["session"], "2025-2025")
        self.assertEqual(result["5024"]["issues"], ["nonconsecutive_session_label"])
        self.assertEqual(result["5024"]["evidenceState"], "unresolved")

    def test_reference_series_and_suffix(self):
        self.assertEqual(audit.parse_reference("IV (2026-2027)- Nr. 3")["number"], None)
        self.assertEqual(audit.parse_reference("Stuk 3A (2025-2026) Nr. 2")["number"], "3A")
        self.assertEqual(audit.parse_reference("BVA (2025-2026) Nr. 1")["series"], "BVA")
        with self.assertRaises(ValueError):
            audit.parse_reference("Stuk 3 (2025-2026)")

    def test_wrong_locator_and_url_shapes(self):
        for url in ["https://example.org/documenten/document/?documentid=5197",
                    audit.detail_url("05197"), audit.detail_url("5197") + "&documentid=5215",
                    audit.detail_url("5197") + "#x", audit.detail_url("5197").replace("https:", "http:")]:
            with self.subTest(url=url), self.assertRaises(ValueError):
                audit.native_id(url)
        self.documents[0]["detailUrl"] = audit.detail_url("5215")
        with self.assertRaisesRegex(ValueError, "locator mismatch"):
            self.report()

    def test_duplicate_identity_rejected(self):
        self.documents.append(copy.deepcopy(self.documents[0]))
        with self.assertRaisesRegex(ValueError, "duplicate native"):
            self.report()

    def test_reference_collision_preserved(self):
        self.documents[1]["reference"] = self.documents[0]["reference"]
        result = self.report()
        for d in result["documents"]:
            if d["nativeLocatorId"] in ("5197", "5215"):
                self.assertIn("ambiguous_scoped_reference", d["issues"])
        self.assertTrue(all(r["state"] == "unresolved" for r in result["subjectLinks"]))

    def test_date_disagreement_blocks_edge(self):
        self.documents[0]["detailDate"] = "2026-06-05"
        edges = self.report()["subjectLinks"]
        self.assertEqual(sum(r["reason"] == "target_identity_unresolved" for r in edges), 2)
        self.assertTrue(all(r["to"] is None for r in edges if r["state"] == "unresolved"))

    def test_missing_and_ambiguous_download_evidence(self):
        self.documents[0]["downloadUrl"] = None
        self.assertEqual(sum(r["reason"] == "download_locator_not_observed" for r in self.report()["subjectLinks"]), 2)
        self.documents, self.subjects = audit.controls()
        self.documents[2]["downloadUrl"] = self.documents[0]["downloadUrl"]
        self.assertEqual(sum(r["reason"] == "ambiguous_download_locator" for r in self.report()["subjectLinks"]), 2)

    def test_source_scope_and_observation_are_required(self):
        self.subjects[0]["observedOn"] = "2026-12-09"
        self.assertEqual(sum(r["reason"] == "parent_scope_or_observation_mismatch" for r in self.report()["subjectLinks"]), 1)

    def test_self_relation_and_duplicate_subject(self):
        self.subjects[0]["parentUrl"] = audit.detail_url("5197")
        self.assertTrue(any(r["reason"] == "self_reference" for r in self.report()["subjectLinks"]))
        self.subjects.append(copy.deepcopy(self.subjects[0]))
        with self.assertRaisesRegex(ValueError, "duplicate subject"):
            self.report()

    def test_exact_link_not_title_or_filename_heuristic(self):
        self.subjects[0]["subjectDownloadUrl"] = self.subjects[0]["subjectDownloadUrl"].replace("2026/06/", "2026/07/")
        self.assertTrue(any(r["reason"] == "download_locator_not_observed" for r in self.report()["subjectLinks"]))
        self.subjects[0]["subjectDownloadUrl"] = "https://example.org/x.pdf"
        with self.assertRaisesRegex(ValueError, "download locator"):
            self.report()

    def test_dates_bounds_and_unknown_fields(self):
        self.documents[0]["listDate"] = "2026-02-30"
        with self.assertRaises(ValueError):
            self.report()
        self.documents, self.subjects = audit.controls()
        self.documents[0]["detailDate"] = "2027-01-01"
        self.assertTrue(any("future_source_date" in d["issues"] for d in self.report()["documents"]))
        self.documents[0]["title"] = "not accepted"
        with self.assertRaisesRegex(ValueError, "document observation"):
            self.report()
        with self.assertRaisesRegex(ValueError, "document bound"):
            audit.reconcile([{}] * 101, [])

    def test_deterministic_order(self):
        a = self.report()
        self.documents.reverse()
        self.subjects.reverse()
        self.assertEqual(a, self.report())

if __name__ == "__main__":
    unittest.main()
