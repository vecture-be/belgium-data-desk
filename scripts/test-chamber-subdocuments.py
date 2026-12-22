"""Deterministic regression checks; no network or personal data."""
import hashlib
import runpy
import unittest
from pathlib import Path

M = runpy.run_path(str(Path(__file__).with_name("audit-chamber-subdocuments.py")))
REFERENCE = "56K1197"
URL = "https://www.dekamer.be/flwb/xml/56/56K1197.xml"


def row(number="002", *, pdf="56K1197002", date="20251208", distribution="20251209"):
    return f"""<SUBDOC><SUBDOCNR>{number}</SUBDOCNR>
      <SUBDOC_TYPE><SUBDOC_TYPE_KODE>01</SUBDOC_TYPE_KODE>
      <SUBDOC_TYPE_KODE_textN>VERSLAG</SUBDOC_TYPE_KODE_textN>
      <SUBDOC_TYPE_KODE_textF>RAPPORT</SUBDOC_TYPE_KODE_textF></SUBDOC_TYPE>
      <SUBDOC_DATE>{date}</SUBDOC_DATE><SUBDOC_DISTRIBUTION_DATE>{distribution}</SUBDOC_DISTRIBUTION_DATE>
      <SUB_PDFDOC><SUB_PDFDOC_DOCLINK>{pdf}</SUB_PDFDOC_DOCLINK><SUB_PDFDOC_DOCDATE>20251210</SUB_PDFDOC_DOCDATE></SUB_PDFDOC>
      <SUBDOC_JOINTDOCS><SUBDOC_JOINTDOC><SUBDOC_JOINTDOC_NRJ>56K9999001</SUBDOC_JOINTDOC_NRJ></SUBDOC_JOINTDOC></SUBDOC_JOINTDOCS>
      <AUTEURS><AUTEURS_FAMNAAM>synthetic excluded field</AUTEURS_FAMNAAM></AUTEURS>
      </SUBDOC>"""


def dossier(rows="", *, container=True, reference=REFERENCE, main="56K1197001", extra=""):
    sub = "<SUBDOCS>" + rows + "</SUBDOCS>" if container else ""
    return (f"<DOSSIER><SDOCNAME>{reference}</SDOCNAME><ID>035999</ID><LEG>56</LEG>"
            f"<BICAM><MAINDOC><DOCNR>{main}</DOCNR>{sub}{extra}</MAINDOC></BICAM></DOSSIER>").encode()


def evidence(body, **overrides):
    return {"url": URL, "sha256": hashlib.sha256(body).hexdigest(),
            "bytes": len(body), "observedAt": "2026-12-11T06:00:00+00:00", **overrides}


def reconstruct(body, **overrides):
    return M["reconstruct"](body, REFERENCE, evidence(body, **overrides))


class Subdocuments(unittest.TestCase):
    def test_exact_native_scope_and_date_roles(self):
        report = reconstruct(dossier(row()))
        self.assertEqual(report["observedRows"], 1)
        self.assertEqual(report["quarantined"], [])
        self.assertEqual(report["legalForce"], "not_established")
        record = report["records"][0]
        self.assertEqual(record["documentId"], "be:chamber:document:56:1197:002")
        self.assertEqual(record["dossierId"], "be:chamber:dossier:56:1197")
        self.assertEqual(record["membership"]["nativeNumberEvidence"]["raw"], "002")
        self.assertEqual(record["pdfIdentityState"], "matched")
        self.assertEqual(record["documentDate"]["date"], "2025-12-08")
        self.assertEqual(record["distributionDate"]["date"], "2025-12-09")
        self.assertEqual(record["pdfDate"]["date"], "2025-12-10")
        self.assertEqual(record["jointDocumentFieldCount"], 1)
        self.assertNotIn("56K9999001", str(record))
        self.assertNotIn("synthetic excluded field", str(report))

    def test_full_and_unpadded_explicit_native_number(self):
        report = reconstruct(dossier(row("56K1197002") + row("3", pdf="56K1197003")))
        self.assertEqual([r["nativeDocumentNumber"] for r in report["records"]],
                         ["56K1197002", "56K1197003"])

    def test_no_inferred_main_or_foreign_number(self):
        report = reconstruct(dossier(row("001") + row("56K9999002") + row("000") + row("ABC")))
        self.assertEqual(len(report["records"]), 0)
        self.assertEqual(len(report["quarantined"]), 4)

    def test_no_first_value_duplicate_selection(self):
        duplicate = row("002").replace("<SUBDOCNR>002</SUBDOCNR>",
                                       "<SUBDOCNR>002</SUBDOCNR><SUBDOCNR>003</SUBDOCNR>")
        report = reconstruct(dossier(row("002") + row("56K1197002") + duplicate))
        self.assertEqual(report["records"], [])
        self.assertEqual(len(report["quarantined"]), 3)

    def test_conflicting_pdf_identifier(self):
        report = reconstruct(dossier(row(pdf="https://www.dekamer.be/flwb/pdf/56/1197/56K1197003.pdf")))
        self.assertEqual(report["quarantined"][0]["reason"], "pdf_identity_conflict")

    def test_exact_pdf_path_and_foreign_origin(self):
        fn = M["pdf_identity"]
        self.assertEqual(fn("/doc/flwb/PDF/56/1197/56k1197002.pdf"), "56K1197002")
        self.assertIsNone(fn("https://example.org/flwb/pdf/56/1197/56K1197002.pdf"))
        self.assertIsNone(fn("/flwb/pdf/55/1197/56K1197002.pdf"))
        self.assertIsNone(fn("/flwb/pdf/56/1197/56K1197002.pdf?other=1"))

    def test_missing_pdf_does_not_invent_locator(self):
        report = reconstruct(dossier(row(pdf="")))
        self.assertEqual(report["records"][0]["pdfIdentityState"], "blank")
        self.assertNotIn("pdfUrl", report["records"][0])

    def test_dates_are_not_interchangeable(self):
        report = reconstruct(dossier(row(date="20260230", distribution="")))
        record = report["records"][0]
        self.assertEqual(record["documentDate"]["state"], "invalid_date")
        self.assertEqual(record["distributionDate"]["state"], "blank")
        self.assertEqual(record["pdfDate"]["date"], "2025-12-10")
        self.assertNotIn("date", record["documentDate"])

    def test_absence_empty_multiple_are_distinct(self):
        self.assertEqual(reconstruct(dossier(container=False))["containerState"], "absent")
        self.assertEqual(reconstruct(dossier())["containerState"], "empty")
        self.assertEqual(reconstruct(dossier(row(), extra="<SUBDOCS/>"))["containerState"], "multiple")
        self.assertEqual(reconstruct(dossier("<UNKNOWN/>"))["containerState"], "unexpected_structure")

    def test_source_binding_and_dossier_scope(self):
        body = dossier(row())
        for kw in ({"sha256": "0"*64}, {"bytes": len(body)+1}, {"url": URL+"?other=1"},
                   {"observedAt": ""}):
            with self.assertRaises(ValueError):
                reconstruct(body, **kw)
        with self.assertRaises(ValueError):
            reconstruct(dossier(row(), reference="56K0001"))

    def test_row_budget(self):
        with self.assertRaises(ValueError):
            reconstruct(dossier(row() * (M["MAX_ROWS"] + 1)))

    def test_control_coverage_is_counted_without_raw_rows(self):
        report = reconstruct(dossier(row()))
        summary = M["summarize"](report, {"002": ("2025-12-08","2025-12-09","VERSLAG"),
                                           "003": ("2025-12-08","2025-12-09","VERSLAG")})
        self.assertEqual(summary["expectedComparisons"], 6)
        self.assertEqual(summary["controlComparisons"], {"matched": 3, "missing_document": 1})
        self.assertNotIn("records", summary)
        self.assertNotIn("synthetic excluded field", str(summary))


    def test_conflicting_main_identity_fails_closed(self):
        for main in ("", "56K9999001", "56K1197000", "001"):
            with self.assertRaises(ValueError):
                reconstruct(dossier(row(), main=main))
        with self.assertRaises(ValueError):
            reconstruct(dossier(row(), extra="<DOCNR>56K1197001</DOCNR>"))

    def test_contested_valid_row_is_not_unique(self):
        ambiguous = row("002").replace("<SUBDOCNR>002</SUBDOCNR>",
                                       "<SUBDOCNR>002</SUBDOCNR><SUBDOCNR>003</SUBDOCNR>")
        report = reconstruct(dossier(row("003", pdf="56K1197003") + ambiguous))
        self.assertEqual(len(report["records"]), 0)
        self.assertEqual(len(report["quarantined"]), 2)

    def test_observation_timestamp_requires_offset(self):
        body = dossier(row())
        for time in ("tomorrow", "2026-12-11", "2026-12-11T00:00:00"):
            with self.assertRaises(ValueError):
                reconstruct(body, observedAt=time)

    def test_audit_success_and_partial_coverage(self):
        requests = []
        def reader(url, host):
            requests.append(url)
            self.assertEqual(host, "www.dekamer.be")
            body = dossier(row())
            return body, evidence(body)
        controls = {REFERENCE: {"002": ("2025-12-08", "2025-12-09", "VERSLAG")}}
        summary = M["audit_reports"](reader, controls, lambda _: None)
        self.assertEqual(summary["status"], "observed")
        self.assertEqual(summary["attemptedDossiers"], 1)
        self.assertEqual(summary["dossiers"][0]["controlComparisons"], {"matched": 3})
        self.assertEqual(requests, [URL])
        self.assertFalse(summary["rightsApproved"])

    def test_audit_stops_on_malformed_response_and_does_not_log_body(self):
        requests = []
        def reader(url, host):
            requests.append(url)
            body = b"<html>publisher refusal example"
            return body, evidence(body, contentType="text/html; charset=utf-8")
        summary = M["audit_reports"](reader, {REFERENCE: {}, "56K1378": {}}, lambda _: None)
        self.assertEqual(summary["status"], "failed")
        self.assertEqual(summary["attemptedDossiers"], 1)
        self.assertEqual(summary["requestedDossiers"], 2)
        self.assertEqual(summary["dossiers"][0]["status"], "response_not_verified")
        self.assertEqual(summary["dossiers"][0]["contentTypeClass"], "text/html")
        self.assertEqual(len(requests), 1)
        self.assertNotIn("publisher refusal example", str(summary))

    def test_audit_stop_on_http_refusal(self):
        from urllib.error import HTTPError
        requests = []
        def reader(url, host):
            requests.append(url)
            raise HTTPError(url, 403, "source refused", {}, None)
        summary = M["audit_reports"](reader, {REFERENCE: {}, "56K1378": {}}, lambda _: None)
        self.assertEqual(summary["status"], "failed")
        self.assertEqual(summary["dossiers"][0]["status"], "transport_unavailable")
        self.assertEqual(summary["dossiers"][0]["httpStatus"], 403)
        self.assertEqual(requests, [URL])

    def test_invalid_batch_rejected_before_fetch(self):
        def reader(*args):
            self.fail("unexpected source request")
        for controls in ({}, {"../invalid": {}}, {f"56K{i:04}": {} for i in range(13)}):
            with self.assertRaises(ValueError):
                M["audit_reports"](reader, controls, lambda _: None)


if __name__ == "__main__":
    unittest.main()
