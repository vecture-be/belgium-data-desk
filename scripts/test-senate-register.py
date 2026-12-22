"""Offline structural and semantic controls; sample references from official listing."""
import importlib.util
from pathlib import Path
import unittest

spec = importlib.util.spec_from_file_location("senate", Path(__file__).with_name("audit-senate-register.py"))
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)

def table(rows):
    return "<table><tr><th>Dossier</th><th>Opschrift</th><th>Intitulé</th><th>Parl. documenten<br>Documents parl.</th></tr>" + rows + "</table>"

def row(ref, docs, nl="Nederlands", fr="Français"):
    return f"<tr><td>{ref}</td><td>{nl}</td><td>{fr}</td><td>{docs}</td></tr>"

class RegisterTests(unittest.TestCase):
    def test_source_controls(self):
        html = table(row("8-50", "8-50/1 (19/11/2024)") +
                     row("8-167", '<a href="https://www.dekamer.be/example">56-1065/1</a> (30/9/2025)<br>8-167/1 (21/11/2025)') +
                     row("8-161", "8-161/2 (6/7/2026)<br>8-161/4 (6/7/2026)"))
        records, bad, count = m.parse_register(html)
        self.assertEqual((bad, count), ({}, 3))
        self.assertTrue(all(m.verify_controls(records).values()))
        self.assertEqual(m.summarize(records)["mixed_chamber_dossiers"], 1)
        self.assertEqual(records["8-167"]["documents"][0]["reference_scope"], "chamber_term_56")
        self.assertEqual(records["8-167"]["documents"][0]["listed_date"], "2025-09-30")
    def test_empty_and_unknown(self):
        records, _, _ = m.parse_register(table(row("8-1", "Geen parlementaire documenten") + row("8-2", "") + row("8-3", "7-9/1 (1/1/2025)")))
        self.assertEqual(records["8-1"]["document_listing"], "publisher_reports_no_documents")
        self.assertEqual(records["8-2"]["document_listing"], "unavailable")
        self.assertEqual(records["8-3"]["documents"][0]["reference_scope"], "unresolved")
    def test_quarantine(self):
        records, bad, _ = m.parse_register(table(row("8-1", "8-1/1 (1/1/2025)") +
            row("8-1", "8-1/2 (1/1/2025)") + row("8-2", "8-2/1 (31/2/2025)") +
            row("8-3", "8-3/1 (1/1/2025) extra") + row("8-4", "8-4/1 (1/1/2025)") +
            row("8-5", "8-5/1 (1/1/2025) 8-5/1 (1/1/2025)") + row("8-6", "", nl="")))
        self.assertEqual(list(records), ["8-4"])
        self.assertEqual(bad, {"duplicate_dossier": 2, "invalid_documents": 3, "missing_title": 1})
    def test_ambiguity_not_deduplication(self):
        records, _, _ = m.parse_register(table(row("8-1", "56-1/1 (1/1/2025)") + row("8-2", "56-1/1 (2/1/2025)")))
        s = m.summarize(records)
        self.assertEqual(s["references_in_multiple_dossiers"], 1)
        self.assertEqual(s["references_with_conflicting_dates"], 1)
        self.assertEqual(m.resolve_document(records, "56-1/1", "chamber_term_56")["status"], "multiple_observed")
        self.assertEqual(m.resolve_document(records, "56-1/1", "senate_term_8")["status"], "not_observed")
        with self.assertRaises(ValueError):
            m.resolve_document(records, "56-1/1", "")
    def test_link_evidence(self):
        records, _, _ = m.parse_register(table(row("8-1", '<a href="https://example.org/">8-1/1</a> (1/1/2025)')))
        self.assertEqual(records["8-1"]["documents"][0]["source_links"], [])
    def test_controls_require_dates(self):
        records, _, _ = m.parse_register(table(row("8-50", "8-50/1 (20/11/2024)")))
        self.assertFalse(m.verify_controls(records)["8-50"])
    def test_row_accounting(self):
        records, bad, rows = m.parse_register(table(row("8-1", "8-1/1 (1/1/2025)") +
            row("8-1", "") + row("8-2", "") + row("8-3", "wrong")))
        self.assertEqual(rows, len(records) + sum(bad.values()))
    def test_schema_drift(self):
        for html in ["<html>login</html>", table("") + table(""), table(row("8-1", "unknown"))]:
            with self.assertRaises(ValueError):
                m.parse_register(html)

if __name__ == "__main__":
    unittest.main()
