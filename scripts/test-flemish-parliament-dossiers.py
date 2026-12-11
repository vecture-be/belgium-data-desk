import importlib.util
import pathlib
import unittest
import sys
sys.path.insert(0, str(pathlib.Path(__file__).parent))

spec = importlib.util.spec_from_file_location("audit", pathlib.Path(__file__).with_name("audit-flemish-parliament-dossiers.py"))
audit = importlib.util.module_from_spec(spec)
spec.loader.exec_module(audit)

class AuditTests(unittest.TestCase):
    def setUp(self):
        self.identity = 2084504
        self.page = b'<h1>1039 (2026-2027)</h1><a href="https://ws.vlpar.be/e/opendata/pi/2084504">API</a>'
        self.api = b'{"id":2084504,"people":[{"name":"not logged"}],"title":"not logged"}'

    def test_transport_rejects_noncanonical_locators(self):
        from flemish_parliament_source import fetch, positive_id
        for url in ("https://example.invalid/e/opendata/pi/1", "https://ws.vlpar.be/e/opendata/pi/1?x=1", "https://ws.vlpar.be/e/opendata/pi/01", "https://ws.vlpar.be/e/opendata/pi/../1"):
            with self.assertRaises(ValueError):
                fetch(url, "application/json")
        for value in (True, 0, -1, 10**16):
            with self.assertRaises(ValueError):
                positive_id(value)

    def test_pair_and_redaction(self):
        result = audit.audit_pair(self.identity, self.page, self.api)
        self.assertTrue(result["source_link_corroborated"])
        self.assertEqual(result["api"]["matching_root_id_candidates"], ["id"])
        self.assertFalse(result["api"]["identity_confirmed"])
        self.assertFalse(result["promotion_allowed"])
        self.assertNotIn("not logged", str(result))

    def test_nested_identity_not_dossier(self):
        result = audit.inspect_payload(b'{"author":{"id":2084504},"id":10}', self.identity)
        self.assertEqual(result["matching_root_id_candidates"], [])

    def test_link_mismatch_and_hidden_reference(self):
        page = b'<script>1039 (2026-2027)</script><a href="https://ws.vlpar.be/e/opendata/pi/2021864">API</a>'
        result = audit.audit_pair(self.identity, page, self.api)
        self.assertFalse(result["source_link_corroborated"])

    def test_invalid_payloads(self):
        for raw in (b'{"id":1,"id":2}', b'{"id":NaN}', b'[]', b'{}', b'\xff'):
            with self.subTest(raw=raw):
                with self.assertRaises(ValueError):
                    audit.inspect_payload(raw, self.identity)

    def test_unreviewed_control(self):
        with self.assertRaises(ValueError):
            audit.audit_pair(42, self.page, self.api)

    def test_normalization_preserves_grain(self):
        data = {"id": self.identity, "nummer": "1039", "zittingsjaar": "2026-2027", "volgnr": "1",
                "parlementair-initiatief": [{"id": self.identity}, {"id": 123}],
                "procedureverloop": [{"datum": "2026-10-26", "status": "Ingediend"},
                                      {"datum": "2026-10-26", "status": "Verwezen"}],
                "status": [{"status": "In behandeling"}], "staatsblad": [], "stemming": []}
        normalized = audit.normalize_initiative(data, self.identity)
        self.assertEqual(len(normalized["procedure_observations"]), 2)
        self.assertTrue(normalized["related_initiatives"][0]["self_reference"])
        self.assertEqual(normalized["legal_force"], "not_established")
        data["parlementair-initiatief"].append({"id": 123})
        with self.assertRaises(ValueError):
            audit.normalize_initiative(data, self.identity)
        data["parlementair-initiatief"].pop()
        data["zittingsjaar"] = "2025-2026"
        with self.assertRaises(ValueError):
            audit.normalize_initiative(data, self.identity)

    def test_related_detail_reconciliation(self):
        parent = {"related_initiatives": [{"native_id": 123, "self_reference": False,
                   "number": "1039", "session": "2026-2027", "sequence": "2"}]}
        raw = b'{"id":123,"nummer":"1039","zittingsjaar":"2026-2027","volgnr":"2"}'
        self.assertTrue(audit.corroborate_related(parent, raw, 123)["detail_identity_corroborated"])
        self.assertFalse(audit.corroborate_related(parent, raw.replace(b'"2"', b'"1"'), 123)["detail_identity_corroborated"])
        with self.assertRaises(ValueError):
            audit.corroborate_related(parent, raw.replace(b'123', b'124'), 123)
        with self.assertRaises(ValueError):
            audit.corroborate_related(parent, raw, 124)

    def test_lifecycle_reconciliation_and_conflicts(self):
        procedure = [
            {"status": "aangenomen in commissie", "datum": "2026-05-12"},
            {"status": "aangenomen in plenaire vergadering", "datum": "2026-06-03T00:00:00+0200"},
            {"status": "bekrachtigd en afgekondigd", "datum": "2026-06-05T00:00:00+0200"},
            {"status": "bekendgemaakt in Belgisch Staatsblad", "datum": "2026-06-17T00:00:00+0200"},
        ]
        gazette = [{"nummer": "131", "referentieNr": "example", "publicatieDatum": "2026-06-17", "url": "https://example.invalid"}]
        result = audit.assess_lifecycle(procedure, gazette)
        self.assertEqual(result["dates"]["adopted"], "2026-06-03")
        self.assertEqual(result["publication_metadata_state"], "corroborated_in_parliament_feed")
        self.assertEqual(result["legal_force"], "not_established")
        self.assertEqual(audit.assess_lifecycle(procedure, [])["publication_metadata_state"], "not_observed")
        self.assertEqual(audit.assess_lifecycle(procedure, gazette * 2)["publication_metadata_state"], "unresolved_or_conflicting")
        conflicting = procedure + [{"status": "aangenomen in plenaire vergadering", "datum": "2026-06-04"}]
        self.assertIsNone(audit.assess_lifecycle(conflicting, gazette)["dates"]["adopted"])
        reversed_dates = [dict(i) for i in procedure]
        reversed_dates[2]["datum"] = "2026-07-01"
        self.assertFalse(audit.assess_lifecycle(reversed_dates, gazette)["chronology_consistent"])

    def test_publisher_day_keeps_local_day_and_rejects_bad_dates(self):
        self.assertEqual(audit.publisher_day("2026-06-03T00:00:00+0200"), "2026-06-03")
        for value in ("2026-02-30", "2026-06-03T00:00:00", "2026-06-03 garbage", None):
            self.assertIsNone(audit.publisher_day(value))

    def test_independent_gazette_match_requires_identity_and_dates(self):
        control = audit.GAZETTE_CONTROLS[2020891]
        lifecycle = {"dates": {k: control[k] for k in ("adopted", "sanctioned", "published")},
                     "gazette_entries": [{"reference": control["numac"], "publication_day": control["published"]}],
                     "publication_metadata_state": "corroborated_in_parliament_feed"}
        matched = audit.reconcile_reviewed_gazette(lifecycle, control)
        self.assertEqual(matched["state"], "matches_independently_reviewed_gazette")
        self.assertTrue(matched["commencement"]["earlier_dates_per_provision_possible"])
        self.assertEqual(matched["legal_force"], "not_established")
        lifecycle["gazette_entries"][0]["reference"] = "2026000000"
        self.assertIsNone(audit.reconcile_reviewed_gazette(lifecycle, control)["commencement"])
        lifecycle["gazette_entries"] = []
        self.assertEqual(audit.reconcile_reviewed_gazette(lifecycle, control)["state"], "unresolved")

    def test_meeting_probe_rejects_mismatched_identity(self):
        raw = b'{"vergadering":{"id":123,"agenda":[{"parlementair-initiatief":{"id":456},"stemming":[{"stem":"voor"}]}]},"volgende-vergadering":{"id":124,"stemming":[{"stem":"tegen"}]}}'
        result = audit.inspect_meeting(raw, 123, 456)
        self.assertFalse(result["vote_identity_confirmed"])
        self.assertTrue(result["meeting_identity_confirmed"])
        self.assertTrue(any(x["kind"] == "exact_id_candidate" for x in result["candidate_paths"]))
        self.assertTrue(all(x["path"].startswith("$.vergadering.") for x in result["candidate_paths"]))
        mismatch = audit.inspect_meeting(raw, 124, 456)
        self.assertEqual(mismatch["error_type"], "meeting_identity_mismatch")
        self.assertFalse(mismatch["vote_identity_confirmed"])
        self.assertNotIn("candidate_paths", mismatch)

    def test_explicit_agenda_journal_link_requires_both_scopes(self):
        ref = {"id": 456, "nummer": "797", "zittingsjaar": "2025-2026", "volgnr": "1"}
        line = {"parlementair-initiatief": [dict(ref)]}
        meeting = {"agenda-item": [{"agenda-lijn": [line]}],
                   "journaallijn": [{"parlementair-initiatief": [dict(ref)]}]}
        expected = {k: ref[k] for k in ("nummer", "zittingsjaar", "volgnr")}
        result = audit.meeting_initiative_occurrences(meeting, 456, expected)
        self.assertTrue(result["link_corroborated"])
        self.assertFalse(result["vote_link_corroborated"])
        meeting["journaallijn"][0]["parlementair-initiatief"][0]["volgnr"] = "2"
        self.assertFalse(audit.meeting_initiative_occurrences(meeting, 456, expected)["link_corroborated"])
        meeting["journaallijn"] = [{"unrelated": {"id": 456}}]
        self.assertFalse(audit.meeting_initiative_occurrences(meeting, 456, expected)["link_corroborated"])

if __name__ == "__main__":
    unittest.main()
