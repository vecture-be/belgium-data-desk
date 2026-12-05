#!/usr/bin/env python3
"""Offline controls for the bounded structured-data inspection pilot."""
import importlib.util
import tempfile
import unittest
import zipfile
from pathlib import Path
from openpyxl import Workbook

spec = importlib.util.spec_from_file_location("pilot", Path(__file__).with_name("inspect-structured-statbel.py"))
pilot = importlib.util.module_from_spec(spec)
spec.loader.exec_module(pilot)


class TestStructuredInspection(unittest.TestCase):
    def test_xlsx(self):
        with tempfile.TemporaryDirectory() as tmp:
            file = Path(tmp) / "sample.xlsx"
            wb = Workbook()
            ws = wb.active
            ws.title = "Sales"
            ws.append(["year", "scope", "sales"])
            ws.append([1996, "houses", 69373])
            wb.save(file)
            wb.close()
            result = pilot.inspect(file)
            self.assertEqual(result["actual_format"], "XLSX")
            self.assertEqual(result["sheets"][0]["first_rows"][1], [1996, "houses", 69373])
            self.assertEqual(len(result["sha256"]), 64)

    def test_zip_delimited(self):
        with tempfile.TemporaryDirectory() as tmp:
            file = Path(tmp) / "sample.zip"
            with zipfile.ZipFile(file, "w") as z:
                z.writestr("data.txt", "year;scope;sales\n1996;houses;69373\n")
            result = pilot.inspect(file)
            self.assertEqual(result["actual_format"], "ZIP")
            self.assertEqual(result["tabular_samples"][0]["delimiter"], ";")
            self.assertEqual(result["tabular_samples"][0]["first_rows"][1], ["1996", "houses", "69373"])

    def test_reject_unsafe_archive(self):
        with tempfile.TemporaryDirectory() as tmp:
            file = Path(tmp) / "bad.zip"
            with zipfile.ZipFile(file, "w") as z:
                z.writestr("../outside.csv", "a,b\n1,2\n")
            with self.assertRaisesRegex(ValueError, "unsafe"):
                pilot.validate_archive(file)

    def test_approved_host(self):
        self.assertTrue(pilot.approved("https://statbel.fgov.be/file.zip"))
        self.assertFalse(pilot.approved("https://statbel.fgov.be.evil.example/file.zip"))
        self.assertFalse(pilot.approved("https://user@statbel.fgov.be/file.zip"))
        self.assertFalse(pilot.approved("http://statbel.fgov.be/file.zip"))


if __name__ == "__main__":
    unittest.main()
