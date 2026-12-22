"""Focused regressions for the source-observed reference and chronology shapes."""
import runpy
import unittest
from pathlib import Path
from html import escape

m = runpy.run_path(str(Path(__file__).with_name("audit-pdg-dossiers.py")))
ref, index, chronology = (m[k] for k in ("reference", "index", "chronology"))
BASE = m["BASE"]
def a(n, label):
    return '<a href="' + BASE + '8156_read-' + str(n) + '/">' + escape(label) + '</a>'
def page(*links):
    return ('<h3>Ausschuss I - Chronik</h3>' + ''.join(links)).encode()
NORMAL = "Dokument 146 (2025-2026) - Beispiel"
PART1 = "Dokument 9-HH2025-2027 (2026-2027) Nr. 1 - Beispiel"
PART2 = PART1.replace("Nr. 1", "Nr. 2")
def detail(label, rows):
    return ('<h1>' + escape(label) + '</h1><table><tr><th>Datum</th><th>Arbeitsablauf</th></tr>'
            + rows + '</table>').encode()
class EvidenceTests(unittest.TestCase):
    def test_native_reference(self):
        self.assertEqual(ref(PART1)["number"], "9-HH2025-2027")
        self.assertEqual(ref(PART1)["part"], "1")
        self.assertIsNone(ref("Dokument 1 (2025-2027) - X"))
    def test_duplicate_and_parts(self):
        rows, q = index(page(a(1,NORMAL),a(1,NORMAL),a(2,PART1),a(3,PART2)))
        self.assertEqual(len(rows),3)
        self.assertEqual(q["duplicate_anchors"],1)
        self.assertEqual(q["ambiguous_display_reference_groups"],[])
    def test_observed_cms_root_relative_link(self):
        raw=page('<a href="desktopdefault.aspx/tabid-4630/8156_read-77554/">'+NORMAL+'</a>')
        records,q=index(raw)
        self.assertEqual(records[0]["source_url"], BASE+"8156_read-77554/")
        self.assertEqual(records[0]["native_page_id"],"77554")
        self.assertEqual(q["rejected_anchors"],0)
    def test_conflict_and_ambiguity(self):
        rows,q=index(page(a(1,NORMAL),a(1,PART1),a(2,NORMAL),a(3,NORMAL)))
        self.assertEqual(q["conflicting_page_ids"],["1"])
        self.assertEqual(q["ambiguous_display_reference_groups"],[["2","3"]])
    def test_off_origin_and_unrecognized(self):
        _,q=index(page(a(1,NORMAL),'<a href="https://elsewhere.test/">'+NORMAL+'</a>',
                       a(2,"Dokument 1 (2025-2027) - X")))
        self.assertEqual(q["rejected_anchors"],2)
        self.assertEqual(len(q["rejected_samples"]),2)
        self.assertFalse(q["rejected_samples"][0]["link_parsed"])
        with self.assertRaises(ValueError):
            index(a(1,NORMAL).encode())
    def test_chronology_scope_and_date(self):
        expected=index(page(a(1,NORMAL)))[0][0]
        raw=detail(NORMAL,"<tr><td>22.06.2026</td><td>Verabschiedung im Plenum</td></tr>"
                   "<tr><td>31.02.2026</td><td>Ungültig</td></tr>") + b"<table><tr><td>23.06.2026</td><td>Not chronology</td></tr></table>"
        result=chronology(raw,expected)
        self.assertEqual(result["event_rows"],1)
        self.assertEqual(result["malformed_rows"],1)
        self.assertFalse(result["all_nonempty_rows_parsed"])
        self.assertEqual(result["unparsed_rows"][0]["reason"],"invalid_calendar_day")
        self.assertEqual(result["unparsed_rows"][0]["row"],2)
        self.assertTrue(result["events"][0]["plenary_adoption_phrase"])
        self.assertEqual(result["legal_force"],"not_established")
        self.assertNotIn("Verabschiedung",str(result))
    def test_observed_missing_session_and_source_typo(self):
        for number in ("9-HH2023-2025","9-HH 2023-2025"):
            parsed=ref("Dokument "+number+" Nr. 3 - Beispiel")
            self.assertEqual(parsed["number"],number)
            self.assertIsNone(parsed["session"])
            self.assertEqual(parsed["part"],"3")
        parsed=ref("Dokument 5-3-HH20230(2024-2025) - Beispiel")
        self.assertEqual(parsed["number"],"5-3-HH20230")
        self.assertEqual(parsed["session"],"2024-2025")
    def test_session_evidence_not_inferred_or_overwritten(self):
        no_session="Dokument 9-HH2023-2025 Nr. 3 - Beispiel"
        explicit="Dokument 9-HH2023-2025 (2024-2025) Nr. 3 - Beispiel"
        expected=index(page(a(1,no_session)))[0][0]
        rows="<tr><td>-</td><td>Undated event</td></tr>"
        result=chronology(detail(explicit,rows),expected)
        self.assertEqual(result["session_evidence"],{"index":None,"detail":"2024-2025"})
        self.assertIsNone(expected["session"])
        self.assertEqual(result["event_rows"],0)
        self.assertEqual(len(result["undated_rows"]),1)
        expected=index(page(a(1,explicit)))[0][0]
        with self.assertRaises(m["EvidenceError"]) as err:
            chronology(detail(explicit.replace("2024-2025)","2025-2026)"),rows),expected)
        self.assertEqual(err.exception.reason,"detail_identity_disagreement")
        self.assertEqual(err.exception.evidence["differing_fields"],["session"])
    def test_explicit_undated_marker(self):
        expected=index(page(a(1,NORMAL)))[0][0]
        raw=detail(NORMAL,"<tr><td>22.06.2026</td><td>Event</td></tr>"
                   "<tr><td>-</td><td>Undated event</td></tr>")
        result=chronology(raw,expected)
        self.assertEqual(result["event_rows"],1)
        self.assertEqual(result["malformed_rows"],0)
        self.assertFalse(result["all_rows_have_dates"])
        self.assertTrue(result["all_nonempty_rows_parsed"])
        self.assertIsNone(result["undated_rows"][0]["date"])
        self.assertEqual(result["undated_rows"][0]["source_date_marker"],"-")
    def test_unknown_date_is_not_inherited(self):
        expected=index(page(a(1,NORMAL)))[0][0]
        raw=detail(NORMAL,"<tr><td>22.06.2026</td><td>Event</td></tr>"
                   "<tr><td></td><td>Undated event</td></tr>"
                   "<tr><td>23.06.2026 - 24.06.2026</td><td>Date range</td></tr>")
        result=chronology(raw,expected)
        self.assertEqual(result["event_rows"],1)
        self.assertEqual(result["malformed_rows"],2)
        self.assertEqual([r["row"] for r in result["unparsed_rows"]],[2,3])
        self.assertEqual(result["unparsed_rows"][0]["date_shape"],"")
        self.assertNotIn("Undated event",str(result))
    def test_mismatch_and_missing(self):
        expected=index(page(a(1,NORMAL)))[0][0]
        for raw in (detail(PART1,""),detail(NORMAL,""),b"<h1>Other</h1>"):
            with self.assertRaises(ValueError):
                chronology(raw,expected)
    def test_bad_encoding_and_size(self):
        for raw in (b"\xff",b"",b"x"*(m["MAX_BYTES"]+1)):
            with self.assertRaises(ValueError):
                index(raw)
if __name__=="__main__":
    unittest.main()
