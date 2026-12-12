import runpy
import tempfile
import unittest
from pathlib import Path

m = runpy.run_path(str(Path(__file__).with_name("discover-codex-catalogue.py")))
discover, normalize, write_new = (m[k] for k in ("discover", "normalize", "write_new"))


def fetcher(flags=(True, False, None, True, False)):
    rows = [{"Id": i + 1, "HeeftInhoud": f, "Opschrift": "not retained"}
            for i, f in enumerate(flags)]
    def fetch(skip, take):
        return {"TotaalAantal": len(rows), "ResultatenLijst": rows[skip:skip+take]}, "0" * 64
    return fetch


class CatalogueTest(unittest.TestCase):
    def test_full_and_partial(self):
        full = discover(fetcher(), 2, 3)
        self.assertEqual(full["observed"], 5)
        self.assertEqual(full["contentFlagCounts"], {"True": 2, "False": 2, "None": 1})
        self.assertTrue(full["offsetsExhausted"])
        self.assertFalse(full["snapshotGuaranteed"])
        self.assertFalse(full["activationEligible"])
        self.assertNotIn("Opschrift", str(full))
        partial = discover(fetcher(), 2, 1)
        self.assertEqual(partial["nextSkip"], 2)
        self.assertFalse(partial["offsetsExhausted"])

    def test_duplicate_across_pages(self):
        base = fetcher()
        def bad(skip, take):
            p, h = base(skip, take)
            if skip:
                p["ResultatenLijst"][0] = {"Id": 1}
            return p, h
        with self.assertRaisesRegex(ValueError, "across pages"):
            discover(bad, 2, 2)

    def test_total_drift(self):
        base = fetcher()
        def bad(skip, take):
            p, h = base(skip, take)
            if skip:
                p["TotaalAantal"] += 1
            return p, h
        with self.assertRaisesRegex(ValueError, "total changed"):
            discover(bad, 2, 2)

    def test_boundary_drift(self):
        base, calls = fetcher(), []
        def bad(skip, take):
            p, h = base(skip, take)
            if skip in calls:
                p["ResultatenLijst"][0] = {"Id": 99}
            calls.append(skip)
            return p, h
        with self.assertRaisesRegex(ValueError, "boundary changed"):
            discover(bad, 2, 2)

    def test_invalid_shapes(self):
        for row in ({"Id": True}, {"Id": 0}, {"Id": 1, "HeeftInhoud": "false"}):
            with self.subTest(row=row), self.assertRaises(ValueError):
                normalize({"TotaalAantal": 1, "ResultatenLijst": [row]}, 0, 1)
        with self.assertRaises(ValueError):
            normalize({"TotaalAantal": 2, "ResultatenLijst": []}, 0, 2)
        with self.assertRaises(ValueError):
            normalize({"TotaalAantal": 2, "ResultatenLijst": [{"Id": 1}, {"Id": 1}]}, 0, 2)

    def test_empty_and_immutable(self):
        self.assertTrue(discover(fetcher(()), 2, 1)["offsetsExhausted"])
        with tempfile.TemporaryDirectory() as d:
            p = Path(d) / "manifest.json"
            write_new(p, {"a": 1})
            with self.assertRaises(FileExistsError):
                write_new(p, {"a": 2})
            self.assertEqual(p.read_text(), '{"a":1}\n')


if __name__ == "__main__":
    unittest.main()
