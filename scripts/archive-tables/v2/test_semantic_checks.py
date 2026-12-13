import unittest
from semantic_checks import currency_allowed, repeated_month_keys

class SemanticChecks(unittest.TestCase):
    def test_currency_edition(self):
        self.assertFalse(currency_allowed("value_100eur", 1991))
        self.assertFalse(currency_allowed("value_100eur", 2001))
        self.assertTrue(currency_allowed("value_100eur", 2002))
        self.assertTrue(currency_allowed("value_1000bef", 2001))
        self.assertFalse(currency_allowed("value_1000bef", 2004))

    def test_repeated_section(self):
        best, support, sources = {}, {}, {}
        old = set()
        for month, value in [(1, "121721"), (2, "129042"), (5, "257586")]:
            for year, n in [(1971, 1), (1972, 7)]:
                k = ("ordinary", "milk_1000l", f"{year}-{month:02d}")
                best[k], support[k], sources[(k, value)] = value, (n, 0, n), {("scan", 26)}
                if year == 1971:
                    old.add(k)
        self.assertEqual(repeated_month_keys(best, support, sources), old)
        k = ("ordinary", "milk_1000l", "1971-05")
        best.pop(k)
        self.assertEqual(repeated_month_keys(best, support, sources), set())

if __name__ == "__main__":
    unittest.main()
