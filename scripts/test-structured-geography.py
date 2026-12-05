#!/usr/bin/env python3
import importlib.util
import unittest
from pathlib import Path
spec=importlib.util.spec_from_file_location("review",Path(__file__).with_name("review-structured-geography.py"))
m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
class Tests(unittest.TestCase):
    def test_overlap_does_not_mix_geography_or_time(self):
        old={("2024-12","country","01000","ALL"):[10,0,0,0,0],("2024-12","municipality","11001","ALL"):[2,0,0,0,0],("2024-12","municipality","11002","ALL"):[8,0,0,0,0]}
        new={("2024-12","country","01000","ALL"):[10,0,0,0,0],("2024-12","municipality","11002","ALL"):[10,0,0,0,0],("2025-01","country","01000","ALL"):[9,0,0,0,0]}
        r=m.compare_overlap(old,new)
        self.assertEqual(r["overlap_months"],1)
        self.assertEqual(r["levels"]["country"]["different_measure_rows"],0)
        self.assertEqual(r["levels"]["municipality"]["old_only"],1)
        self.assertEqual(r["levels"]["municipality"]["bankruptcy_count_differences"],1)
        self.assertEqual(r["levels"]["municipality"]["new_only"],0)
        self.assertEqual(r["levels"]["municipality"]["different_by_measure"]["MS_COUNTOF_BANKRUPTCIES"],1)
        self.assertEqual(r["national_annual_all_sectors"]["2024"]["old"],[10,0,0,0,0])
    def test_property_counts_are_not_floats(self):
        h=list(m.normal.EXPECTED_COLUMNS)
        row=["1996","gewone woonhuizen","maisons","01000","BELGIE","BELGIQUE","Y","totaal / total","5"]+[""]*8
        k=("1996","gewone woonhuizen","01000","Y","totaal / total")
        c,s=m.property_facts(h,{k:row})
        self.assertEqual(c[k],5);self.assertEqual(s["geographies"],1)
        for value in ("NaN","-1","1.5"):
            bad=row.copy();bad[8]=value
            with self.assertRaises(ValueError):m.property_facts(h,{k:bad})
    def test_ambiguous_sheet_or_archive(self):
        with self.assertRaises(ValueError):m.select_single(["a","b"],"worksheet")
if __name__=="__main__":unittest.main()
