#!/usr/bin/env python3
"""Synthetic HTML replay only; no downloaded publisher payload is committed."""
import importlib.util
from pathlib import Path
import unittest

spec = importlib.util.spec_from_file_location("cocof", Path(__file__).with_name("audit-cocof-documents.py"))
a = importlib.util.module_from_spec(spec)
spec.loader.exec_module(a)
URL = a.BASE + "synthetic-control"
TARGET = a.BASE + "synthetic-related"
OTHER = a.BASE + "synthetic-unnumbered"


def html(kind="Proposition", period="2024 - 2025", number="21 (2024 - 2025) - N° 1", edges="", extra=""):
    number_html = f"<dt>Numéro du document</dt><dd>{number}</dd>" if number is not None else ""
    return (f'<html><nav>Type<div>Not the document</div></nav><h1>Synthetic heading</h1>'
            f'<dl><dt>Type</dt><dd>{kind}</dd><dt>Session</dt><dd>{period}</dd>'
            f'{number_html}{extra}</dl><h3>Document(s) associé(s)</h3>{edges}'
            '<footer>Type<div>Footer text</div></footer></html>').encode()


def link(url, label):
    return f'<h4><a href="{url}">{label}</a></h4>'


class TestCOCOF(unittest.TestCase):
    def test_exact_ref_and_association(self):
        row = a.parse_detail(html(edges=link(TARGET, "Proposition - 24 (2024 - 2025) - N° 1")), URL)
        self.assertEqual(row["reference"], {"number": "21", "session": "2024-2025", "part": "1"})
        target = a.parse_detail(html(number="24 (2024 - 2025) - N° 1"), TARGET)
        self.assertEqual(a.corroborate(row, target), "matched")
        self.assertEqual(a.corroborate(target, row), "not_observed")
        self.assertEqual(row["legalForce"], "not_established")
        self.assertEqual(row["rights"], "commercial_reuse_requires_permission")

    def test_conflicting_target_and_type(self):
        row = a.parse_detail(html(edges=link(TARGET, "Proposition - 24 (2024 - 2025) - N° 1")), URL)
        for target in [html(number="25 (2024 - 2025) - N° 1"), html(kind="Projet", number="24 (2024 - 2025) - N° 1")]:
            self.assertEqual(a.corroborate(row, a.parse_detail(target, TARGET)), "conflicting")
        self.assertEqual(a.corroborate(row, a.parse_detail(html(number=None), TARGET)),
                         "target_reference_not_displayed")

    def test_missing_and_cross_session(self):
        row = a.parse_detail(html(kind="Bulletin des Travaux", period="2025 - 2026", number=None,
                                  edges=link(TARGET, "Proposition - 24 (2024 - 2025) - N° 1")), URL)
        self.assertIsNone(row["reference"])
        self.assertEqual(row["referenceState"], "not_displayed")
        self.assertEqual(row["numberedAssociations"][0]["reference"]["session"], "2024-2025")

    def test_session_mismatch_invalid(self):
        for number in ["21 (2023 - 2024) - N° 1", "21/1", "21 (2024 - 2027)"]:
            with self.assertRaises(ValueError):
                a.parse_detail(html(number=number), URL)

    def test_unnumbered_and_nonheading_ignored(self):
        row = a.parse_detail(html(edges=link(OTHER, "Convocation commission (2024 - 2025)") +
                                  f'<a href="{TARGET}">Proposition - 24 (2024 - 2025) - N° 1</a>'), URL)
        self.assertEqual(row["numberedAssociations"], [])
        self.assertEqual(row["unnumberedAssociationOccurrences"], 1)

    def test_url_boundaries(self):
        for url in ["http://www.parlementfrancophone.brussels/documents/x", "https://example.com/documents/x",
                    a.BASE + "x?foo=bar", a.BASE + "x#y", a.BASE + "x/@@download",
                    a.BASE + "documents-parlementaires", "//www.parlementfrancophone.brussels.evil.test/documents/x"]:
            with self.assertRaises(ValueError):
                a.document_url(url)
        row = a.parse_detail(html(edges=link("https://example.com/documents/x",
                                             "Proposition - 24 (2024 - 2025) - N° 1") +
                                  link(URL, "Proposition - 21 (2024 - 2025) - N° 1")), URL)
        self.assertEqual(row["rejectedAssociationOccurrences"], 2)

    def test_duplicate_links_and_conflicts(self):
        edge = link(TARGET, "Proposition - 24 (2024 - 2025) - N° 1")
        repeated = a.parse_detail(html(edges=edge + edge), URL)
        self.assertEqual(len(repeated["numberedAssociations"]), 1)
        self.assertEqual(repeated["numberedAssociations"][0]["occurrences"], 2)
        conflicting = a.parse_detail(html(edges=edge + link(TARGET, "Proposition - 25 (2024 - 2025) - N° 1")), URL)
        self.assertEqual(conflicting["conflictingAssociationTargets"], [TARGET])
        self.assertEqual(a.corroborate(conflicting, a.parse_detail(html(number="24 (2024 - 2025) - N° 1"), TARGET)),
                         "conflicting_claims")
        with self.assertRaises(ValueError):
            a.parse_detail(html(extra="<dt>Session</dt><dd>2025 - 2026</dd>"), URL)

    def test_wrong_content_and_limits(self):
        for body in [b"<h1>Access denied</h1>", b"\xff", b"x" * (a.MAX_BYTES + 1),
                     html().replace(b"<dl>", b"<h1>Unexpected heading</h1><dl>")]:
            with self.assertRaises(ValueError):
                a.parse_detail(body, URL)
        with self.assertRaises(ValueError):
            a.parse_detail(html(edges=link(TARGET, "Proposition - 24 (2024 - 2025) - N° 1") * 101), URL)

    def test_partial_control_verification(self):
        records = {
            a.PROPOSAL_21: a.parse_detail(html(edges=link(a.MINUTES_16,
                "Compte rendu de séance et commission plénière - 16 (2024 - 2025)")), a.PROPOSAL_21),
            a.MINUTES_16: a.parse_detail(html(kind="Compte rendu de séance et commission plénière",
                number="16 (2024 - 2025)", edges=link(a.PROPOSAL_21,
                "Proposition - 21 (2024 - 2025) - N° 1")), a.MINUTES_16),
            a.BULLETIN: a.parse_detail(html(kind="Bulletin des Travaux", period="2025 - 2026", number=None,
                edges=link(a.PROPOSAL_24, "Proposition - 24 (2024 - 2025) - N° 1")), a.BULLETIN),
        }
        result = a.verify(records, planned=a.CONTROL_URLS[:3])
        self.assertEqual((result["detailControls"], result["matchedDirectedAssociations"],
                          result["unobservedTargetAssociations"]), (3, 2, 1))
        self.assertFalse(result["allReviewedControlsVerified"])
        self.assertEqual(result["missingPlannedDetailControls"], 0)
        self.assertEqual(a.verify(records)["missingPlannedDetailControls"], 1)
        records[a.PROPOSAL_24] = a.parse_detail(html(number="24 (2024 - 2025) - N° 1"), a.PROPOSAL_24)
        self.assertTrue(a.verify(records)["allReviewedControlsVerified"])
        self.assertEqual(a.verify(records)["matchedDirectedAssociations"], 3)
        records[a.PROPOSAL_24] = a.parse_detail(html(number="25 (2024 - 2025) - N° 1"), a.PROPOSAL_24)
        with self.assertRaises(ValueError):
            a.verify(records)

    def test_no_personal_or_title_replication(self):
        row = a.parse_detail(html(extra="<dt>Auteurs</dt><dd>Synthetic Person</dd>"), URL)
        self.assertNotIn("Synthetic Person", str(row))
        self.assertNotIn("Synthetic heading", str(row))


if __name__ == "__main__":
    unittest.main()
