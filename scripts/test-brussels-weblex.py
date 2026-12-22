#!/usr/bin/env python3
"""Focused offline tests of the isolated Weblex evidence gate."""
import importlib.util
import pathlib
import unittest

spec = importlib.util.spec_from_file_location("weblex", pathlib.Path(__file__).with_name("audit-brussels-weblex.py"))
w = importlib.util.module_from_spec(spec)
spec.loader.exec_module(w)

EXPECTED = "A-380/1-2020/2021"
URL = w.detail_url("1", "PC791", "fr")


def inspect(html, url=URL):
    return w.inspect_html(html.encode(), url, "1", "PC791", EXPECTED)


class WeblexEvidenceTests(unittest.TestCase):
    def test_reference_scope_and_year(self):
        self.assertEqual(w.references("A-380/1-20/21 A-380/1 – 2020/2021 B-45/1-2020/2021 A-2/1-20/22"),
                         [EXPECTED, "B-45/1-2020/2021"])
        self.assertEqual(w.references("A-380/1-2020/20211 A-380/1 A-380/1-20/21/2"), [])

    def test_visible_reference_not_query_or_script(self):
        r = inspect('<head><title>A-380/1-20/21</title></head><script>A-380/1-20/21</script>'
                    '<a href="?montitre=A-380/1-20/21">Navigation</a>')
        self.assertFalse(r["reference_observed"])
        self.assertFalse(r["dossier_identity_verified"])
        self.assertEqual(r["legal_force"], "not_assessed")

    def test_document_grain_and_cross_institution(self):
        # Actual publisher PDF URL shape from A-129/1, A-129/2 and A-138/4;
        # HTML wrapping and the other-scope link below are synthetic.
        r = inspect('<h1>A-380/1 – 2020/2021</h1>'
                    '<a href="https://weblex.brussels/data/crb/doc/2024-25/152061/images.pdf">A-129/1-24/25</a>'
                    '<a href="http://www.weblex.irisnet.be/data/crb/doc/2024-25/152061/images.pdf">duplicate</a>'
                    '<a href="https://weblex.brussels/data/crb/doc/2024-25/152154/images.pdf">A-129/2-24/25</a>'
                    '<a href="https://weblex.brussels/data/arccc/doc/2024-25/001/images.pdf">B-1/1-24/25</a>'
                    '<a href="https://weblex.brussels.example/data/crb/doc/2024-25/152372/images.pdf">wrong host</a>'
                    '<a href="https://weblex.brussels/data/crb/doc/2024-27/152372/images.pdf">bad year</a>')
        self.assertTrue(r["reference_observed"])
        self.assertEqual(r["same_scope_document_link_count"], 2)
        self.assertEqual(r["other_scope_document_link_count"], 1)
        self.assertEqual(r["explicit_anchor_reference_count"], 3)
        self.assertEqual(r["other_scope_reference_count"], 1)
        self.assertFalse(r["dossier_identity_verified"])

    def test_response_identity_and_size(self):
        for url in (URL.replace("PC791", "LB961"), URL.replace("base=1", "base=2"),
                    URL + "&base=1", URL + "&montitre=A-380/1-20/21", URL.replace("https:", "http:"),
                    URL.replace("www.parlement.brussels", "www.parlement.brussels.example")):
            with self.subTest(url=url), self.assertRaises(ValueError):
                inspect("<h1>A-380/1-20/21</h1>", url)
        with self.assertRaises(ValueError):
            w.inspect_html(b"x" * (w.MAX_BYTES + 1), URL, "1", "PC791", EXPECTED)
        with self.assertRaises(UnicodeDecodeError):
            w.inspect_html(b"\xff", URL, "1", "PC791", EXPECTED)

    def test_bilingual_pair_does_not_infer_missing(self):
        fr = {"base": "1", "code": "PC791", "language": "fr", **inspect("<h1>A-380/1-20/21</h1>")}
        nl = {**fr, "language": "nl"}
        s = w.summarize([fr])
        self.assertIsNone(s["controls"][0]["document_link_sets_equal"])
        s = w.summarize([fr, nl])
        self.assertTrue(s["controls"][0]["both_requested_language_views_observed"])
        self.assertIsNone(s["controls"][0]["document_link_sets_equal"])
        link = [["crb", "2024-25", "152061"]]
        fr = {**fr, "same_scope_document_identities": link}
        nl = {**nl, "same_scope_document_identities": link}
        self.assertTrue(w.summarize([fr, nl])["controls"][0]["document_link_sets_equal"])
        self.assertFalse(w.matches_detail(URL, "1", "PC791", "nl"))
        self.assertFalse(s["source_identity_promotable"])
        s = w.summarize([fr, {**nl, "document_identities_truncated": True}])
        self.assertIsNone(s["controls"][0]["document_link_sets_equal"])

    def test_selector_validation(self):
        for base, code, lang in (("3", "PC791", "fr"), ("1", "PC791&base=2", "fr"), ("1", "PC791", "en")):
            with self.assertRaises(ValueError):
                w.detail_url(base, code, lang)
        self.assertNotIn("montitre", URL)


    def test_publisher_cover_pair(self):
        # Reviewed reference pair from A-129/2 (document) and A-129/1
        # (publisher dossier label); abbreviated synthetic layout.
        doc, dossier = "A-129/2-2024/2025", "A-129/1-2024/2025"
        text = "A-129/2 – 2024/2025    A-129/2 – 2024/2025\n" + "\n".join(["body"]*12) + "\nFiche van het dossier: A-129/1 – 2024/2025   Fiche du dossier : A-129/1 – 2024/2025"
        self.assertTrue(w.cover_evidence(text, doc, dossier)["cover_reference_pair_observed"])
        self.assertFalse(w.cover_evidence(text.replace("Fiche du dossier : A-129/1", "Fiche du dossier : A-130/1"), doc, dossier)["cover_reference_pair_observed"])
        self.assertFalse(w.cover_evidence(text.replace("Fiche van het dossier:", "Text").replace("Fiche du dossier :", "Text"), doc, dossier)["cover_reference_pair_observed"])
        self.assertFalse(w.cover_evidence(text, dossier, dossier)["cover_reference_pair_observed"])

    def test_annotation_scope(self):
        url = "https://www.parlement.brussels/weblex-doc-det/?moncode=PC791&base=1"
        text = url + "\n" + url + "&taal=nl\n" + url.replace("base=1", "base=2") + "\n" + url.replace("parlement.brussels", "parlement.brussels.example")
        self.assertEqual(w.annotation_candidates(text, "1"), {"same_scope_dossier_annotation_count": 1, "unique_dossier_annotation_code": "PC791"})
        self.assertIsNone(w.annotation_candidates(text + "\n" + url.replace("PC791", "QB281"), "1")["unique_dossier_annotation_code"])


if __name__ == "__main__":
    unittest.main()
