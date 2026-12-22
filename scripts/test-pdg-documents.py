"""Focused regressions from reviewed PDG source shapes."""
import importlib.util
from pathlib import Path
import unittest

spec = importlib.util.spec_from_file_location("pdg", Path(__file__).with_name("audit-pdg-documents.py"))
pdg = importlib.util.module_from_spec(spec)
spec.loader.exec_module(pdg)

def link(page, view, native, label):
    return f'<a href="/desktopdefault.aspx/tabid-{page}/{view}_read-{native}/">{label}</a>'

def listing(committee, links):
    return f"<h3>Ausschuss {committee} - Chronik</h3>" + links

class TestPDG(unittest.TestCase):
    def test_real_identity_shape(self):
        title = "Dokument 178 (2026-2027) - Programmdekretentwurf 2026"
        html = listing("I", link(4034, 7319, 77467, title)) + listing("II", link(4034, 7321, 77467, title))
        records, conflicts = pdg.reconcile(pdg.parse_listing(html, 4034))
        self.assertEqual(conflicts, [])
        self.assertEqual(len(records), 1)
        self.assertEqual(records[0]["id"], "pdg:article:77467")
        self.assertEqual([x[1] for x in records[0]["occurrences"]], ["I", "II"])

    def test_parts_and_sessions_not_collapsed(self):
        rows = []
        for native, part, year in [(1, 8, "2026-2027"), (2, 9, "2026-2027"), (3, 8, "2025-2026")]:
            title = f"Dokument 9-HH2025-2027 ({year}) Nr.\n{part} - Budget"
            rows.extend(pdg.parse_listing(listing("I", link(4630, 8156, native, title)), 4630))
        records, conflicts = pdg.reconcile(rows)
        self.assertEqual(len(records), 3)
        self.assertFalse(any(r["reference_ambiguous"] for r in records))
        self.assertEqual(conflicts, [])

    def test_conflicting_native_and_ambiguous_reference(self):
        html = listing("I", link(4034, 1, 8, "Dokument 10 (2026-2027) - A") +
                       link(4034, 1, 8, "Dokument 11 (2026-2027) - B") +
                       link(4034, 1, 9, "Dokument 10 (2026-2027) - A") +
                       link(4034, 1, 10, "Dokument 10 (2026-2027) - A"))
        records, conflicts = pdg.reconcile(pdg.parse_listing(html, 4034))
        self.assertEqual(conflicts, [{"native_id": "8", "reference_count": 2}])
        self.assertEqual(len(records), 2)
        self.assertTrue(all(r["reference_ambiguous"] for r in records))
        self.assertEqual(pdg.reference_buckets(records), [{"reference": ("10", "2026-2027", None),
                                                              "ids": ["pdg:article:10", "pdg:article:9"]}])

    def test_reject_bad_scope_and_empty(self):
        for href in ["https://example.com/desktopdefault.aspx/tabid-4034/1_read-2/",
                     "/desktopdefault.aspx/tabid-4630/1_read-2/"]:
            with self.assertRaises(ValueError):
                pdg.parse_listing(listing("I", f'<a href="{href}">Dokument 2 (2026-2027) - A</a>'), 4034)
        with self.assertRaises(ValueError):
            pdg.parse_listing("<h1>Unavailable</h1>", 4034)

    def test_quarantine_observed_bad_reference_shapes(self):
        html = listing("I", link(4630, 1, 1, "Dokument 37 (2024-20025) - A") +
                       link(4630, 1, 2, "Dokument 9-HH2023-2025 Nr. 9 - B") +
                       link(4630, 1, 3, "Dokument 38 (2024-2025) - C"))
        rejected = []
        rows = pdg.parse_listing(html, 4630, rejected)
        self.assertEqual([r["native_id"] for r in rows], ["3"])
        self.assertEqual([r["native_id"] for r in rejected], ["1", "2"])

    def test_detail_identity_and_same_day_rows(self):
        record = {"reference": ("178", "2026-2027", None), "titles": ["Programmdekretentwurf 2026"]}
        html = """<h1>Dokument 178 (2026-2027) - Programmdekretentwurf 2026</h1>
          <table><tr><th>Datum</th><th>Arbeitsablauf</th></tr>
          <tr><td>16.11.2026</td><td>First</td></tr>
          <tr><td>16.11.2026</td><td>Second</td></tr></table>"""
        self.assertEqual(pdg.parse_detail(html, record), [("2026-11-16", "First"), ("2026-11-16", "Second")])
        undated = html.replace("</table>", "<tr><td>-</td><td>Verabschiedung im Plenum</td></tr></table>")
        self.assertEqual(pdg.parse_detail(undated, record)[-1], (None, "Verabschiedung im Plenum"))
        for bad in [html.replace("178", "179"), html.replace("16.11.2026", "31.11.2026"),
                    html.replace("Arbeitsablauf", "Unknown"),
                    html.replace("Second", ""), html.replace("</table>", ""),
                    html.replace("16.11.2026</td><td>Second", "invalid</td><td>Second")]:
            with self.assertRaises(ValueError):
                pdg.parse_detail(bad, record)

if __name__ == "__main__":
    unittest.main()
