#!/usr/bin/env python3
import importlib.util
import tempfile
import unittest
import zipfile
from pathlib import Path

spec=importlib.util.spec_from_file_location("audit",Path(__file__).with_name("audit-bankruptcy-distributions.py"))
audit=importlib.util.module_from_spec(spec)
spec.loader.exec_module(audit)
reconcile_spec=importlib.util.spec_from_file_location("reconcile",Path(__file__).with_name("reconcile-bankruptcy-facts.py"))
reconcile=importlib.util.module_from_spec(reconcile_spec)
reconcile_spec.loader.exec_module(reconcile)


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
    def test_fact_grain_and_partitions(self):
        header=list(reconcile.KEY+reconcile.PARENTS+reconcile.NACE+reconcile.MEASURES)
        rows=[
            ["2026","10","11002","5610","1","3","5","11000","10000","02000","56.1","56","I","2","3","1","2","6"],
            ["2026","10","21004","5610","1","3","5","21000","","04000","56.1","56","I","1","0","0","1","1"],
        ]
        facts,totals,s=reconcile.read_facts(iter([header,*rows]))
        self.assertEqual(s["monthly_national"]["2026-10"],[3,3,1,3,7])
        self.assertEqual(totals["2026-10","province","10000","ALL"],[2,3,1,2,6])
        self.assertNotIn(("2026-10","province","","ALL"),totals)
        self.assertEqual(totals["2026-10","region","04000","I"],[1,0,0,1,1])
        self.assertEqual(reconcile.compare(facts,facts)["different_measure_rows"],0)
        changed=dict(facts)
        changed[next(iter(changed))]=(3,3,1,2,6)
        self.assertEqual(reconcile.compare(facts,changed)["different_by_measure"]["MS_COUNTOF_BANKRUPTCIES"],1)
        with self.assertRaisesRegex(ValueError,"duplicate fact key"):
            reconcile.read_facts(iter([header,*rows,rows[0]]))
        bad=rows[1].copy()
        bad[8]="10000"
        with self.assertRaisesRegex(ValueError,"province/Brussels"):
            reconcile.read_facts(iter([header,rows[0],bad]))
        bad=rows[0].copy()
        bad[-1]="7"
        _,_,r=reconcile.read_facts(iter([header,bad]))
        self.assertEqual(r["worker_component_differences"],1)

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
