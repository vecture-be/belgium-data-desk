"""Focused replay: observed public IDs/dates, synthetic HTML structure."""
import importlib.util
import pathlib
import unittest

spec = importlib.util.spec_from_file_location("senate", pathlib.Path(__file__).with_name("audit-senate-dossiers.py"))
senate = importlib.util.module_from_spec(spec)
spec.loader.exec_module(senate)


def page(language, records, dossier="8-148", chamber="56-1481"):
    label, *columns, marker = senate.LABELS[language]
    reference = f"{marker} {chamber}" if chamber else ""
    rows = "".join(f"<tr><td><a>{doc}</a></td><td>Document</td><td>{date}</td></tr>" for doc, date in records)
    return (f"<html><body><table><tr><td>S. {dossier}</td><td>{label}</td><td>{reference}</td></tr></table>"
            "<table><tr><td>" + "</td><td>".join(columns) + "</td></tr>" + rows +
            "<tr><td>&nbsp;</td><td></td><td></td></tr></table>"
            "<table><tr><td>Chronologie</td></tr><tr><td>8-148/1</td><td>Other section</td>"
            "<td>1/1/2000</td></tr></table></body></html>")


OBSERVED = [("8-148/1", "25/9/2025"), ("8-148/2", "17/11/2025"),
            ("8-148/3", "4/12/2025"), ("8-148/4", "5/2/2026"),
            ("8-148/5", "30/3/2026"), ("8-148/6", "30/3/2026"),
            ("8-148/7", "2/4/2026"), ("8-148/8", "3/4/2026")]


class SenateTests(unittest.TestCase):
    def parse(self, language="nl", records=OBSERVED, **kwargs):
        return senate.normalize(page(language, records, **kwargs), 8, 148, language)

    def test_observed_bilingual_control(self):
        nl, fr = self.parse(), self.parse("fr")
        result = senate.reconcile(nl, fr)
        self.assertTrue(result["mirror_agreement"])
        self.assertEqual(len(result["matching_document_ids"]), 8)
        self.assertEqual(result["publisher_chamber_reference"], "56-1481")
        self.assertEqual(nl["documents"]["8-148/8"], "2026-04-03")
        self.assertEqual(result["legal_force"], "not_assessed")

    def test_mirror_conflicts_not_silently_merged(self):
        fr = self.parse("fr", OBSERVED[1:-1] + [("8-148/8", "4/4/2026")], chamber="56-1482")
        result = senate.reconcile(self.parse(), fr)
        self.assertFalse(result["mirror_agreement"])
        self.assertEqual(result["only_nl"], ["8-148/1"])
        self.assertEqual(result["date_conflicts"], ["8-148/8"])
        self.assertIsNone(result["publisher_chamber_reference"])

    def test_invalid_or_foreign_rows_fail_closed(self):
        for records in [[], OBSERVED + [OBSERVED[0]],
                        [("7-148/1", "25/9/2025")], [("8-148/1", "31/2/2025")]]:
            with self.subTest(records=records), self.assertRaises(ValueError):
                self.parse(records=records)
        with self.assertRaises(ValueError):
            self.parse(dossier="8-149")

    def test_non_numeric_source_order_is_not_missing_coverage(self):
        records = [("7-280/2", "14/3/2022"), ("7-280/3", "14/3/2022"),
                   ("7-280/1", "23/5/2022"), ("7-280/4", "23/5/2022")]
        parsed = senate.normalize(page("fr", records, dossier="7-280", chamber="55-2602"), 7, 280, "fr")
        self.assertEqual(list(parsed["documents"]), [x[0] for x in records])
        self.assertEqual(parsed["coverage"], "observed_document_table_only")

    def test_missing_cross_reference_is_not_a_link(self):
        result = senate.reconcile(self.parse(chamber=None), self.parse("fr", chamber=None))
        self.assertTrue(result["mirror_agreement"])
        self.assertIsNone(result["publisher_chamber_reference"])

    def test_only_reviewed_urls(self):
        with self.assertRaises(ValueError):
            senate.source_url(8, 999, "nl")
        self.assertTrue(senate.source_url(8, 148, "nl").startswith(senate.ORIGIN))


if __name__ == "__main__":
    unittest.main()
