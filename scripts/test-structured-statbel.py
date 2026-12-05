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
reconcile_spec = importlib.util.spec_from_file_location("reconcile", Path(__file__).with_name("reconcile-statbel-property.py"))
reconcile = importlib.util.module_from_spec(reconcile_spec)
reconcile_spec.loader.exec_module(reconcile)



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

    def test_annual_reconciliation(self):
        with tempfile.TemporaryDirectory() as tmp:
            file = Path(tmp) / "national.zip"
            header = "|".join(reconcile.FIELDS)
            def row(year, area, period, count, category="gewone woonhuizen", surface="totaal / total"):
                return "|".join([str(year), category, area, period, surface, str(count)])
            content = "\n".join([header, row(1996, "01000", "Q1", 15000),
                row(1996, "01000", "Y", 69373),
                row(1996, "01000", "Y", 15, category="other"),
                row(1996, "01000", "Y", 100, surface="0-99"),
                row(1997, "01000", "Y", 70000)]) + "\n"
            with zipfile.ZipFile(file, "w") as z:
                z.writestr("immo_national.txt", content)
            values, metadata = reconcile.read_annual(file, "immo_national.txt")
            self.assertEqual(values, {(1996, "01000"): 69373, (1997, "01000"): 70000})
            self.assertEqual(metadata["rows_read"], 5)
            records = [{"scope": "houses", "metric": "sales", "year": y, "value": v}
                       for y, v in [(1996, 69373), (1997, 69999), (1998, 1)]]
            result = reconcile.compare(records, values, "01000")
            self.assertEqual((result["exact_matches"], result["differences"], result["not_in_source"]), (1, 1, 1))
            self.assertEqual(result["different_examples"][0]["difference"], 1)
            with zipfile.ZipFile(file, "w") as z:
                z.writestr("immo_national.txt", content + row(1996, "01000", "Y", 69373) + "\n")
            with self.assertRaisesRegex(ValueError, "duplicate"):
                reconcile.read_annual(file, "immo_national.txt")

    def test_geographic_identity_and_grain(self):
        areas = {
            "02000": {"level": "region", "name_nl": "Vlaams Gewest", "name_fr": "Région flamande"},
            "63000": {"level": "arrondissement", "name_nl": "Arrondissement Verviers", "name_fr": "Arrondissement Verviers"},
            "64000": {"level": "arrondissement", "name_nl": "Arrondissement Borgworm", "name_fr": "Arrondissement Waremme"},
        }
        self.assertEqual(reconcile.rows_for_level([{"area": k} for k in areas], areas, "arrondissement"),
                         [{"area": "63000"}, {"area": "64000"}])
        with tempfile.TemporaryDirectory() as tmp:
            file = Path(tmp) / "district.zip"
            with zipfile.ZipFile(file, "w") as z:
                z.writestr("data.txt", "CD_REFNIS|CD_REFNIS_NL|CD_REFNIS_FR\n63000|ARRONDISSEMENT VERVIERS|ARRONDISSEMENT DE VERVIERS\n64000|ARRONDISSEMENT BORGWORM|ARRONDISSEMENT DE WAREMME\n")
            result = reconcile.validate_district_labels(file, "data.txt", areas)
            self.assertEqual((result["matched"], result["different"], result["missing"]), (2, 0, 0))
            areas["63000"], areas["64000"] = areas["64000"], areas["63000"]
            result = reconcile.validate_district_labels(file, "data.txt", areas)
            self.assertEqual(result["different"], 2)

    def test_approved_host(self):
        self.assertTrue(pilot.approved("https://statbel.fgov.be/file.zip"))
        self.assertFalse(pilot.approved("https://statbel.fgov.be.evil.example/file.zip"))
        self.assertFalse(pilot.approved("https://user@statbel.fgov.be/file.zip"))
        self.assertFalse(pilot.approved("http://statbel.fgov.be/file.zip"))


if __name__ == "__main__":
    unittest.main()
