#!/usr/bin/env python3
"""Focused offline tests; synthetic HTML based on reviewed Senate display fields."""
import importlib.util
from pathlib import Path
import unittest
import json
import subprocess
import sys
import tempfile

spec = importlib.util.spec_from_file_location("senate", Path(__file__).with_name("audit-senate-dossiers.py"))
senate = importlib.util.module_from_spec(spec)
spec.loader.exec_module(senate)

PDF = "/www/webdriver?MIcolObj=pdf&MInamObj=pdfid&MItabObj=pdf&MItypeObj=application%2Fpdf&MIvalObj=134217908"
def fixture(lang="nl", ref="8-127", chamber="56-1480", doc="8-127/1", date="25/9/2025", href=PDF):
    heading, *columns = senate.HEADINGS[lang]
    header = "".join("<th>" + c + "</th>" for c in columns)
    return f"""<html><body><table><tr><td>S. {ref}</td><td>{heading}</td><td>K. {chamber}</td></tr></table>
    <table><tr>{header}</tr><tr><td><a href="{href.replace('&', '&amp;')}">{doc}</a></td><td>Document type</td><td>{date}</td></tr></table>
    <table><tr><td>25/9/2025</td><td></td><td>Example private name not retained</td><td>Doc. {doc}</td></tr></table>
    </body></html>"""


class SenateTest(unittest.TestCase):
    def parse(self, html, lang="nl"):
        return senate.parse_dossier(html, 8, 127, lang)

    def test_scoped_identity_and_document(self):
        record = self.parse(fixture())
        self.assertEqual(record["reportedChamberReference"], "56-1480")
        self.assertEqual(record["documents"]["senate:8-127/1"]["publisherPdfId"], "134217908")
        self.assertEqual(record["documents"]["senate:8-127/1"]["sourceDate"], "2025-09-25")
        self.assertEqual(record["datedRowsMentioningListedDocuments"], 1)
        self.assertNotIn("private name", str(record))
        self.assertFalse(record["legalForceEstablished"])
        self.assertFalse(record["reuseCleared"])

    def test_wrong_identity_and_malformed_date(self):
        for html in (fixture(ref="8-128"), fixture(doc="8-31/1"),
                     fixture(date="31/2/2025"), fixture().replace("Dossierfiche", "Error")):
            with self.subTest(html=html[:100]), self.assertRaises(ValueError):
                self.parse(html)

    def test_duplicate_reference(self):
        html = fixture().replace("</table>\n    <table><tr><td>25", "<tr><td>8-127/1</td><td>Other</td><td>25/9/2025</td></tr></table>\n    <table><tr><td>25")
        with self.assertRaises(ValueError):
            self.parse(html)

    def test_link_evidence_is_not_guessed(self):
        for href in ("https://example.com" + PDF, PDF + "&MIvalObj=1", "/other?MIvalObj=134217908"):
            self.assertIsNone(self.parse(fixture(href=href))["documents"]["senate:8-127/1"]["publisherPdfId"])

    def test_language_comparison(self):
        a = self.parse(fixture())
        b = self.parse(fixture("fr"), "fr")
        self.assertEqual(senate.compare_languages(a, b)["commonDocumentCount"], 1)
        b = self.parse(fixture("fr", chamber="56-1481", date="26/9/2025", href=PDF.replace("134217908","134217909")), "fr")
        result = senate.compare_languages(a, b)
        self.assertFalse(result["sameReportedChamberReference"])
        self.assertEqual(result["dateConflicts"], ["senate:8-127/1"])
        self.assertEqual(result["pdfIdConflicts"], ["senate:8-127/1"])

    def test_missing_pdf_evidence_is_not_agreement(self):
        a = self.parse(fixture())
        b = self.parse(fixture("fr", href="/unknown"), "fr")
        result = senate.compare_languages(a, b)
        self.assertEqual(result["pdfEvidenceMissing"], ["senate:8-127/1"])
        self.assertEqual(result["pdfEvidenceConfirmed"], [])
        self.assertEqual(result["pdfIdConflicts"], [])
        b = self.parse(fixture("fr"), "fr")
        self.assertEqual(senate.compare_languages(a, b)["pdfEvidenceConfirmed"], ["senate:8-127/1"])

    def test_canonical_redirect_preserves_dossier(self):
        old = senate.dossier_url(8, 127, "nl")
        self.assertTrue(senate.same_dossier_redirect(old, old.replace("www.senate.be", "senate.be").replace("/dossier", "dossier")))
        for new in (old.replace("NR=127", "NR=31"), old.replace("LANG=nl", "LANG=fr"),
                    old.replace("www.senate.be", "example.com"), old.replace("https:", "http:"),
                    old + "&NR=127"):
            self.assertFalse(senate.same_dossier_redirect(old, new))

    def test_private_replay_cli(self):
        with tempfile.TemporaryDirectory() as tmp:
            capture = Path(tmp) / "capture.html"
            capture.write_text(fixture(), encoding="utf-8")
            cmd = [sys.executable, spec.origin, "--file", str(capture), "--reference", "8-127", "--language", "nl"]
            result = subprocess.run(cmd, check=True, capture_output=True, text=True)
            data = json.loads(result.stdout)
            self.assertEqual(data["evidenceMode"], "private_capture_replay")
            self.assertIsNone(data["observedAt"])
            self.assertNotIn("private name", result.stdout)
            self.assertEqual(len(data["rawSha256"]), 64)
            capture.write_bytes(b"x" * (senate.MAX_BYTES + 1))
            result = subprocess.run(cmd, capture_output=True, text=True)
            self.assertNotEqual(result.returncode, 0)
            self.assertNotIn("capture.html", result.stdout)

    def test_document_table_scope_and_reviewed_reference_counts(self):
        # Synthetic rows reproduce independently observed public metadata, not raw HTML.
        for nr, chamber, dates in (
            (31, "", ("2/10/2024", "28/3/2025", "28/3/2025", "28/3/2025", "28/3/2025", "25/4/2025")),
            (127, "56-1480", ("25/9/2025", "17/11/2025", "30/3/2026", "30/3/2026", "30/3/2026", "2/4/2026", "3/4/2026")),
            (223, "56-1679", ("17/7/2026", "5/10/2026", "13/10/2026")),
        ):
            ref = f"8-{nr}"
            rows = "".join(f"<tr><td>{ref}/{i}</td><td>Document type</td><td>{date}</td></tr>" for i, date in enumerate(dates, 1))
            if nr == 223:
                rows = "<tr><td>K. 56-1679/1</td><td>Chamber document</td><td>16/7/2026</td></tr>" + rows
            heading = f"<table><tr><td>S. {ref}</td><td>Dossierfiche</td><td>" + (f"K. {chamber}" if chamber else "") + "</td></tr></table>"
            docs = "<table><tr><th>Nummer</th><th>Titel</th><th>Datum</th></tr>" + rows + "</table>"
            unrelated = f"<table><tr><td>{ref}/99</td><td>Other table</td><td>1/1/2026</td></tr></table>"
            result = senate.parse_dossier(heading + docs + unrelated, 8, nr, "nl")
            self.assertEqual(result["reportedChamberReference"], chamber or None)
            self.assertEqual(len(result["documents"]), len(dates) + (nr == 223))
            self.assertNotIn(f"senate:{ref}/99", result["documents"])

    def test_fixed_sample(self):
        with self.assertRaises(ValueError):
            senate.dossier_url(8, 999, "nl")
        with self.assertRaises(ValueError):
            senate.dossier_url(8, 127, "xx")


if __name__ == "__main__":
    unittest.main()
