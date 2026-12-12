import importlib.util
import json
import tempfile
import unittest
from pathlib import Path
from urllib.error import HTTPError

spec = importlib.util.spec_from_file_location("intake", Path(__file__).with_name("ingest-flemish-initiatives.py"))
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)

def fixture(n, title="Example"):
    obj = {"id": n, "nummer": "12", "volgnr": "1", "zittingsjaar": "2025-2026",
           "titel": title, "onderwerp": "excluded", "objecttype": {"naam": "Voorstel"},
           "parlementair-initiatief": [{"id": n}, {"id": n+1}],
           "document": {"titel": "excluded attachment", "url": "https://example.invalid"},
           "auteurs": [{"naam": "excluded"}]}
    return m.select(obj, n, {"url": m.API + str(n), "sha256": "a"*64, "bytes": 50,
                             "observed_at": "2026-12-11T00:00:00Z"})

class IntakeTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.path = Path(self.temp.name) / "spool"
    def tearDown(self):
        self.temp.cleanup()
    def test_resume_refresh_and_versions(self):
        first = m.ingest(self.path, seeds=[1], limit=1, loader=fixture)
        self.assertEqual((first["distinct_initiatives"], first["pending_native_ids"]), (1, 1))
        second = m.ingest(self.path, limit=1, loader=fixture)
        self.assertEqual(second["distinct_initiatives"], 2)
        same = m.ingest(self.path, refresh=[1], limit=1, loader=fixture)
        self.assertEqual((same["observations"], same["distinct_metadata_versions"]), (3, 2))
        changed = m.ingest(self.path, refresh=[1], limit=1, loader=lambda n: fixture(n, "Changed"))
        self.assertEqual((changed["observations"], changed["distinct_metadata_versions"]), (4, 3))
        self.assertEqual(m.stats(m.replay(self.path))["batches"], 4)
    def test_offline_relationship_reconciliation(self):
        def linked(n):
            row = fixture(n)
            rel = row["metadata"]["relations"][1]
            rel["reference"] = {"number": "12", "sequence": "1", "session": "2025-2026"}
            row["metadata_sha256"] = m.sha(row["metadata"])
            return row
        first = m.ingest(self.path, seeds=[1], limit=1, loader=linked)
        self.assertEqual(first["relationship_observation_states"]["not_checked_budget"], 1)
        second = m.ingest(self.path, limit=1, loader=linked)
        self.assertEqual(second["relationship_observation_states"]["reference_confirmed"], 1)
        self.assertEqual(second["relationship_observation_states"]["self_membership_not_edge"], 2)

    def test_failed_frontier_does_not_starve_new_ids(self):
        def fail(n):
            raise ValueError("unavailable")
        m.ingest(self.path, seeds=[1, 2], limit=1, loader=fail)
        calls = []
        def capture(n):
            calls.append(n)
            return fixture(n)
        m.ingest(self.path, limit=1, loader=capture)
        self.assertEqual(calls, [2])

    def test_minimal_projection(self):
        row = fixture(1)
        self.assertNotIn("excluded", json.dumps(row))
        self.assertNotIn("document", row["metadata"])
        self.assertEqual(row["metadata"]["legal_force"], "not_established")
    def test_refusal_stops_and_resume(self):
        calls = []
        def denied(n):
            calls.append(n)
            raise HTTPError(m.API + str(n), 429, "limited", {}, None)
        first = m.ingest(self.path, seeds=[1, 2], loader=denied)
        self.assertEqual(calls, [1])
        self.assertTrue(first["stopped_on_access_restriction"])
        self.assertEqual(first["pending_native_ids"], 2)
        resumed = m.ingest(self.path, limit=1, loader=fixture)
        self.assertEqual(resumed["distinct_initiatives"], 1)
    def test_corruption_and_gap(self):
        m.ingest(self.path, seeds=[1], loader=fixture)
        m.ingest(self.path, limit=1, loader=fixture)
        first = self.path / "batch-00000001.json"
        original = first.read_bytes()
        first.write_bytes(original.replace(b'Example', b'Changed'))
        with self.assertRaises(ValueError):
            m.replay(self.path)
        first.write_bytes(original)
        first.unlink()
        with self.assertRaises(ValueError):
            m.replay(self.path)
    def test_interrupted_and_no_overwrite(self):
        m.ingest(self.path, seeds=[1], loader=fixture)
        (self.path / ".pending-interrupted").write_text("bad")
        state = m.replay(self.path)
        self.assertEqual(state["sequence"], 1)
        payload = json.loads((self.path / "batch-00000001.json").read_text())["payload"]
        with self.assertRaises(FileExistsError):
            m.publish(self.path, payload)
        self.assertEqual(m.replay(self.path)["previous"], state["previous"])
    def test_unobserved_refresh_and_identity(self):
        with self.assertRaises(ValueError):
            m.ingest(self.path, refresh=[1], loader=fixture)
        res = m.ingest(self.path, seeds=[1], loader=lambda n: fixture(n+1))
        self.assertEqual((res["failed"], res["distinct_initiatives"]), (1, 0))

if __name__ == "__main__":
    unittest.main()
