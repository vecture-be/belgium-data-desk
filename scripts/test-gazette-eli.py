#!/usr/bin/env python3
"""Focused offline checks for the Gazette evidence contract."""
import importlib.util
import pathlib
import unittest

spec = importlib.util.spec_from_file_location("gazette", pathlib.Path(__file__).with_name("audit-gazette-eli.py"))
gazette = importlib.util.module_from_spec(spec)
spec.loader.exec_module(gazette)

URL = gazette.url_for("2026-07-15", "2026005724", "fr", "gazette")


def html(id_local="2026005724", act="2026-07-15", publication="2026-07-29", extra="", body=""):
    return f"""<!doctype html><html><head>
<meta property="eli:id_local" content="{id_local}">
<meta property="eli:date_document" content="{act}">
<meta property="eli:date_publication" content="{publication}">
{extra}</head><body>{body}</body></html>""".encode()


class GazetteTests(unittest.TestCase):
    def test_explicit_metadata_and_reversed_dates(self):
        evidence = gazette.assess(URL, URL, html())
        self.assertEqual(evidence["status"], "explicit_metadata_match")
        outcome = gazette.reconcile("2026-07-29", "2026-07-15", evidence)
        self.assertEqual(outcome["comparison"], "dates_reversed_candidate")
        self.assertEqual(outcome["relationship"], "unverified")
        self.assertEqual(outcome["legal_force"], "not_assessed")

    def test_different_id_and_invalid_calendar(self):
        for raw, flag in [(html(id_local="2026005725"), "mismatch_id_local"),
                          (html(act="2026-02-30"), "invalid_date_document"),
                          (html(publication="2026-07-14"), "publication_precedes_act")]:
            with self.subTest(flag=flag):
                result = gazette.assess(URL, URL, raw)
                self.assertEqual(result["status"], "unverified")
                self.assertIn(flag, result["problems"])

    def test_body_content_not_evidence(self):
        raw = b'<html><head></head><body><meta property="eli:id_local" content="2026005724">Publication 2026-07-29</body></html>'
        evidence = gazette.assess(URL, URL, raw)
        self.assertEqual(evidence["status"], "unverified")
        self.assertEqual(evidence["observed"], {})
        self.assertEqual(gazette.reconcile("2026-07-29", "2026-07-15", evidence)["comparison"], "source_evidence_unverified")

    def test_conflicting_head_metadata_not_chosen(self):
        evidence = gazette.assess(URL, URL, html(extra='<meta property="eli:date_publication" content="2026-08-01">'))
        self.assertIn("conflicting_date_publication", evidence["problems"])
        self.assertNotIn("date_publication", evidence["observed"])

    def test_consolidation_not_publication_proof(self):
        consolidated = gazette.url_for("2026-07-15", "2026005724", "fr", "consolidated")
        evidence = gazette.assess(consolidated, consolidated, html())
        self.assertEqual(evidence["status"], "explicit_metadata_match")
        self.assertEqual(gazette.reconcile("2026-07-15", "2026-07-29", evidence)["comparison"], "source_evidence_unverified")
        self.assertIn("coordinate_mismatch", gazette.assess(URL, consolidated, html())["problems"])

    def test_fixed_origin_and_coordinate_validation(self):
        for invalid in [URL.replace("https:", "http:"), URL + "?foo=bar", URL.replace("loi", "wet"),
                        URL.replace("www.ejustice.just.fgov.be", "example.invalid"),
                        URL.replace("/07/15/", "/02/30/")]:
            with self.subTest(invalid=invalid):
                with self.assertRaises(ValueError):
                    gazette.coordinate(invalid)

    def test_numac_alphanumeric_and_language(self):
        url = gazette.url_for("2024-02-29", "2024A02052", "nl", "gazette")
        self.assertEqual(gazette.coordinate(url)["numac"], "2024A02052")
        self.assertEqual(gazette.coordinate(url)["language"], "nl")

    def test_no_body_echo_and_effective_date_separate(self):
        evidence = gazette.assess(URL, URL, html(extra='<meta property="eli:first_date_entry_in_force" content="2027-01-01">', body="private raw text"))
        self.assertEqual(evidence["observed"]["first_date_entry_in_force"], "2027-01-01")
        self.assertEqual(evidence["legal_force"], "not_assessed")
        self.assertNotIn("private raw text", str(evidence))

    def test_exact_agreement_is_not_dossier_link(self):
        evidence = gazette.assess(URL, URL, html())
        outcome = gazette.reconcile("2026-07-15", "2026-07-29", evidence)
        self.assertEqual(outcome["comparison"], "dates_agree")
        self.assertEqual(outcome["relationship"], "unverified")


    def test_native_note_and_heading_from_gazette_article(self):
        url = gazette.article_url("2026005724", "2026-07-29")
        raw = b"<html><head><title>Belgisch Staatsblad</title></head><body><h2>15 JULI 2026. - Wet tot hervorming van de personenbelasting (1)</h2><p>Article body</p><p>Nota<br>(1) Kamer van volksvertegenwoordigers (www.dekamer.be)<br>Stukken: K56-1243</p></body></html>"
        result = gazette.assess_article(url, url, raw, "2026-07-15", "K56-1243")
        self.assertEqual(result["status"], "publisher_note_and_heading_match")
        self.assertEqual(result["observed_chamber_note_references"], ["K56-1243"])
        self.assertEqual(result["publication_date_evidence"], "publisher_url_locator_only")
        self.assertEqual(result["legal_force"], "not_assessed")
        self.assertNotIn("Article body", str(result))
        for changed, flag in [(raw.replace(b"K56-1243", b"K56-1244"), "chamber_note_not_corroborated"),
                              (raw.replace(b"15 JULI", b"16 JULI"), "act_heading_not_corroborated"),
                              (raw.replace(b"Nota", b"Article"), "chamber_note_not_corroborated")]:
            with self.subTest(flag=flag):
                result = gazette.assess_article(url, url, changed, "2026-07-15", "K56-1243")
                self.assertEqual(result["status"], "unverified")
                self.assertIn(flag, result["problems"])

    def test_explicit_legacy_charset_and_strict_decoding(self):
        raw = b'<html><head><meta charset="windows-1252"></head><body>\x80</body></html>'
        self.assertEqual(gazette.html_charset(raw, None), "windows-1252")
        self.assertEqual(gazette.html_charset(raw, "utf-8"), "utf-8")
        self.assertEqual(gazette.html_charset(b"<html></html>", None), "utf-8")
        with self.assertRaises(UnicodeError):
            gazette.assess(URL, URL, raw, "utf-8")

    def test_article_locator_rejects_repeated_or_mismatched_values(self):
        url = gazette.article_url("2026005724", "2026-07-29")
        for bad in [url + "&numac=2026005725", url.replace("language=nl", "language=fr"),
                    url.replace("26-07-29", "26-02-30"), url.replace("caller=summary", "caller=unknown")]:
            with self.subTest(bad=bad):
                with self.assertRaises(ValueError):
                    gazette.article_coordinate(bad)


if __name__ == "__main__":
    unittest.main()
