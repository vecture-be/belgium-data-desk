"""Focused replay of manually reviewed identifiers; no publisher text fixtures."""
import importlib.util
from pathlib import Path
import unittest

spec = importlib.util.spec_from_file_location("cocof", Path(__file__).with_name("audit-cocof-documents.py"))
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)

BASE = "https://www.parlementfrancophone.brussels"
def row(path, period, kind, number=None, links=()):
    return {"url": BASE + path, "session": period, "type": kind, "number": number,
            "reviewed_on": "2026-12-10",
            "associated": list(links)}

# Native reference and explicit URL association controls reviewed 2026-12-10.
BUDGET = row("/documents/projet-038216-du-2026-10-27-a-13-52-22", "2026 - 2027", "Projet", "64 (2026 - 2027) - N° 1")
REGULATION = row("/documents/projet-038218-du-2026-10-27-a-15-40-52", "2026 - 2027", "Projet", "64 (2026 - 2027) - N° 3")
PROPOSAL = row("/documents/proposition-036955-du-2025-05-23-a-09-36-25", "2024 - 2025", "Proposition", "20 (2024 - 2025) - N° 1")
MINUTES = row("/documents/compte-rendu-de-la-seance-pleniere-du-4-juillet-2025", "2024 - 2025", "Compte rendu de séance et commission plénière", "17 (2024 - 2025)")
AGENDA = row("/agenda/convocations/seance-pleniere-ordre-du-jour-du-4-juillet-2025", "2024 - 2025", "Convocation séance plénière")
def linked(source, *targets):
    return {**source, "associated": [{k:v for k,v in target.items() if k != "associated"} for target in targets]}

class EvidenceTests(unittest.TestCase):
    def test_budget_parts(self):
        result = m.reconcile([linked(BUDGET, REGULATION), linked(REGULATION, BUDGET)])
        self.assertEqual(m.normalize(BUDGET)["reference"], (64, 1))
        self.assertEqual(m.normalize(REGULATION)["reference"], (64, 3))
        self.assertEqual(len(result["claims"]), 2)
        self.assertTrue(all(c["reciprocal"] for c in result["claims"]))

    def test_real_agenda_and_minutes(self):
        result = m.reconcile([linked(PROPOSAL, MINUTES, AGENDA), linked(MINUTES, PROPOSAL), linked(AGENDA, PROPOSAL)])
        self.assertEqual(len(result["claims"]), 4)
        self.assertTrue(all(c["reciprocal"] for c in result["claims"]))
        self.assertIsNone(m.normalize(AGENDA)["reference"])
        self.assertEqual(m.normalize(MINUTES)["reference"], (17, None))
        self.assertEqual(result["legal_effect"], "not_assessed")
        self.assertEqual(result["activation"], "blocked_pending_rights")

    def test_unreviewed_and_mismatch(self):
        self.assertEqual(m.reconcile([linked(PROPOSAL, MINUTES)])["claims"][0]["status"], "target_unreviewed")
        wrong = {**MINUTES, "number": "18 (2024 - 2025)"}
        result = m.reconcile([linked(PROPOSAL, wrong), MINUTES])
        self.assertEqual(result["claims"][0]["status"], "target_metadata_mismatch")
        self.assertIsNone(result["claims"][0]["reciprocal"])

    def test_duplicate_occurrences_not_duplicate_edges(self):
        result = m.reconcile([linked(PROPOSAL, MINUTES, MINUTES), MINUTES])
        self.assertEqual(len(result["claims"]), 1)
        self.assertEqual(result["claims"][0]["occurrences"], 2)
        self.assertFalse(result["claims"][0]["reciprocal"])

    def test_invalid_identity_and_period(self):
        for bad in [{**BUDGET, "reviewed_on": "2026-02-30"},
                    {**BUDGET, "reviewed_on": "20261210"},
                    {**BUDGET, "session": "2026 - 2028"},
                    {**BUDGET, "number": "64 (2025 - 2026) - N° 1"},
                    {**BUDGET, "url": "https://www.parlementfrancophone.brussels.example/documents/x"},
                    {**BUDGET, "url": BASE + "/documents/documents-parlementaires"},
                    {**BUDGET, "url": BASE + "/documents/x?ref=2"}]:
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                m.normalize(bad)

    def test_collision_and_bounds(self):
        with self.assertRaises(ValueError):
            m.reconcile([BUDGET, BUDGET])
        with self.assertRaises(ValueError):
            m.reconcile([linked(BUDGET, BUDGET)])
        with self.assertRaises(ValueError):
            m.reconcile([linked(BUDGET, *([REGULATION] * 101))])
        # Number reuse does not merge separate locators.
        other = {**BUDGET, "url": BASE + "/documents/synthetic-other"}
        self.assertEqual(m.reconcile([BUDGET, other])["documents"], 2)

    def test_conflicting_claims_retained_and_order_stable(self):
        wrong = {**REGULATION, "number": "64 (2026 - 2027) - N° 4"}
        first = linked(BUDGET, wrong, REGULATION)
        a = m.reconcile([first, REGULATION])
        b = m.reconcile([REGULATION, linked(BUDGET, REGULATION, wrong)])
        self.assertEqual(a, b)
        self.assertEqual({c["status"] for c in a["claims"]}, {"target_metadata_matches", "target_metadata_mismatch"})
        self.assertEqual({c["declared_target"]["reference"] for c in a["claims"]}, {(64, 3), (64, 4)})
        self.assertTrue(all(c["target_observation"]["reference"] == (64, 3) for c in a["claims"]))
        self.assertTrue(all(c["source_observation"]["reviewed_on"] == "2026-12-10" for c in a["claims"]))

if __name__ == "__main__":
    unittest.main()
