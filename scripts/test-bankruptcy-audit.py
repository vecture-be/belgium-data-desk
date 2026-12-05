#!/usr/bin/env python3
import importlib.util
import tempfile
import unittest
import zipfile
from pathlib import Path

spec=importlib.util.spec_from_file_location("audit",Path(__file__).with_name("audit-bankruptcy-distributions.py"))
audit=importlib.util.module_from_spec(spec)
spec.loader.exec_module(audit)

class AuditTests(unittest.TestCase):
    def test_profile(self):
        r=audit.profile(iter([["year","month","geo","count"],["2026","10","01000","12"],["2026","10","44000",""],["2026","09","01000","0"]]))
        self.assertEqual(r["rows"],3)
        self.assertEqual(r["column_profiles"]["count"]["missing"],1)
        self.assertIn("0",r["column_profiles"]["count"]["values"])
        self.assertEqual(r["column_profiles"]["geo"]["distinct_lower_bound"],2)
    def test_ragged_duplicate_header(self):
        for rows in [[["a","a"],["1","2"]],[["a","b"],["1"]]]:
            with self.assertRaises(ValueError):
                audit.profile(iter(rows))
    def test_quoted_text_and_encoding(self):
        with tempfile.TemporaryDirectory() as t:
            p=Path(t)/"sample.zip"
            with zipfile.ZipFile(p,"w") as z:
                z.writestr("data.txt",'year|place|count\n2026|"Liège|Belgique"|5\n2026|Gent|0\n'.encode("cp1252"))
            r=audit.inspect_zip(p)
            self.assertEqual(r["encoding"],"cp1252")
            self.assertEqual(r["profile"]["rows"],2)
            self.assertEqual(r["profile"]["sample_rows"][0][1],"Liège|Belgique")
    def test_ambiguous_archive(self):
        with tempfile.TemporaryDirectory() as t:
            p=Path(t)/"sample.zip"
            with zipfile.ZipFile(p,"w") as z:
                z.writestr("a.csv","a,b\n1,2")
                z.writestr("b.csv","a,b\n1,2")
            with self.assertRaisesRegex(ValueError,"expected one"):
                audit.inspect_zip(p)
if __name__=="__main__":
    unittest.main()
