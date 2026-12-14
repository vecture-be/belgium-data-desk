"""Regression tests for semantic labels, table boundaries and final-release audits."""
import importlib.util
from pathlib import Path
import sys
import unittest

HERE = Path(__file__).parent
sys.path.insert(0, str(HERE))
import prodcom
import slaughter
from audit_release import Audit
import source_adjudications as adjudications

class Regression(unittest.TestCase):
    def test_numeric_only_page_cannot_supply_product_codes(self):
        lines = [(10, [("05/1996", 100, 4, 140, 16), ("06/1996", 200, 4, 240, 16),
                       ("1996", 300, 4, 340, 16)])]
        self.assertIsNone(prodcom.code_header(lines))
        cols, y = prodcom.continuation_columns(lines)
        self.assertEqual([p for _, p in cols], ["1996:5", "1996:6", "1996:Y"])

    def test_facing_pages(self):
        left = [(y, {"code": str(n)}) for n, y in enumerate((100, 130, 180, 220), 1)]
        right = [(y, {"1996:10": str(n)}) for n, y in enumerate((104, 134, 184, 224), 1)]
        self.assertEqual(len(prodcom.pair_continuation(left, right, 8, 8)), 4)
        self.assertIsNone(prodcom.pair_continuation(left, right[:-1], 8, 8))
        right[1] = (150, right[1][1])
        self.assertIsNone(prodcom.pair_continuation(left, right, 8, 8))

    def test_new_species_block_does_not_inherit(self):
        old = ("steers", "bulls")
        new = ("cows", "heifers")
        self.assertEqual(slaughter.resolve_template([], 2, old, None, False)[0], old)
        self.assertIsNone(slaughter.resolve_template([], 2, old, None, True)[0])
        self.assertEqual(slaughter.resolve_template([], 2, old, [old, new], True)[0], new)
        self.assertEqual(slaughter.resolve_template([("cows", 100)], 2, old, [old,new], True)[0], new)

    def test_source_rows_close(self):
        self.assertEqual(sum(adjudications.PRODCOM_VALUES), adjudications.PRODCOM_ANNUAL)
        for col in (1,2,3):
            self.assertEqual(sum(r[col] for r in adjudications.SLAUGHTER[1:]), adjudications.SLAUGHTER[0][col])
        wrong = dict(pdf=adjudications.PRODCOM_SOURCES[0][0],page=119,table="value",
                     code="243",period="1996:1",value="321235")
        rows = adjudications.prodcom_readings([wrong])
        self.assertFalse(any(r["code"] == "243" for r in rows))
        october = next(r for r in rows if r["period"] == "1996:10")
        self.assertEqual((october["code"],october["value"],october["code_page"],october["page"]),
                         ("24513230","321235",118,119))

    def test_final_release_reconciliation(self):
        a = Audit()
        rows = [dict(value=v, source="scan.pdf", page=60, key=k) for k,v in
                [("year",102437),("q1",14777),("q2",18416),("q3",18025),("q4",16763)]]
        index = a.index("slaughter", rows, lambda r: (r["key"],))
        a.identity("slaughter","annual_quarters",index,("year",),[(f"q{i}",) for i in range(1,5)])
        self.assertEqual(a.issues[0]["residual"], "34456")
        self.assertEqual(a.issues[0]["severity"], "review")

if __name__ == "__main__":
    unittest.main()
