import importlib.util
import pathlib
import unittest

spec = importlib.util.spec_from_file_location("audit", pathlib.Path(__file__).with_name("audit-flemish-parliament-dossiers.py"))
audit = importlib.util.module_from_spec(spec)
spec.loader.exec_module(audit)

class AuditTests(unittest.TestCase):
    def setUp(self):
        self.identity = 2084504
        self.page = b'<h1>1039 (2026-2027)</h1><a href="https://ws.vlpar.be/e/opendata/pi/2084504">API</a>'
        self.api = b'{"id":2084504,"people":[{"name":"not logged"}],"title":"not logged"}'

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

if __name__ == "__main__":
    unittest.main()
