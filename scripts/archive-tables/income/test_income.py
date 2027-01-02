"""The released income table, checked on its own: sums, averages, medians, coverage. Reads only the CSV and JSON.
usage: python test_income.py"""
import collections, csv, json
from pathlib import Path
D = Path(__file__).resolve().parents[3] / "public/historical-data"; NAME = "income/taxable-income-1969-2004-v1"
R = list(csv.DictReader(open(D / f"{NAME}.csv", encoding="utf-8")))
C = ["declarations", "total_income", "average_per_declaration", "median", "average_per_inhabitant", "interquartile_difference", "interquartile_coefficient"]
v = lambda r, k: None if r[k] == "" else float(r[k]) if k == C[6] else int(r[k])
old = lambda r: r["municipal_map"].startswith("before")
key = lambda r: (r["area_type"], int(r["income_year"]), old(r), r["area_nis"] or r["area_nl"] + "|" + r["arrondissement"])
X = {key(r): r for r in R}; assert len(X) == len(R)

# every municipality of every volume, with returns, income and average: a lost place or year shows here
towns = collections.Counter((int(r["income_year"]), old(r)) for r in R if r["area_type"] == "municipality")
want = {(1969, True): 2585, **{(y, True): 2359 for y in (1971, 1973, 1975)}, **{(y, False): 595 for y in range(1975, 1982)}, **{(y, False): 588 for y in range(1982, 2000) if y != 1998}, **{(y, False): 589 for y in range(2000, 2005)}}
assert dict(towns) == want, towns
empty = collections.Counter()
for r in R:
    y = int(r["income_year"]); n, i, a, m, h, d, c = (v(r, k) for k in C); euro = y > 1999
    assert r["currency"] == ("EUR" if euro else "BEF") and n > 0 and i > 0 and a
    assert abs(i / n - a) <= (1 if euro else 50 + 50000 / n + 1) or "Herstappe" in r["note"] and r["area_nis"] in ("73083", "73000") and abs(i / n / a - 1) < .01, r  # the printed average is the income divided by the returns
    if r["area_type"] == "municipality": assert (m is None) == (d is None) == (c is None) and (c is None or 15 < c < 300), r  # a spread ten times too large passes the division
    if m and d and c is not None: assert abs(100 * d / m - c) <= .06 + (100 if not euro else 1) * (100 / m) * 1.5, r
    if m: assert .3 * a < m < 1.3 * a, r
    if r["area_type"] == "municipality":
        assert r["source_pdf"].startswith("S321.A1") and int(r["source_page"]) > 0
        empty[y, old(r), "median"] += m is None; empty[y, old(r), "head"] += h is None
    else: assert bool(r["source_pdf"]) == bool(r["source_page"]) and (r["source_pdf"] or "sum" in r["basis"])
assert sum(x for (_, _, k), x in empty.items() if k == "median") == 17
assert empty[1969, True, "head"] == 2585 and all(x <= 80 for (y, _, k), x in empty.items() if k == "head" and y > 1969), empty

def adds_up(child, parent, group):
    S = collections.defaultdict(list); off = []
    for r in R:
        if r["area_type"] == child: S[int(r["income_year"]), old(r), group(r)].append(r)
    for (y, o, g), rs in S.items():
        t = X.get((parent, y, o, g))
        for k in C[:2]:
            slack = 0 if k == C[0] or y > 1999 or child == "region" else 100_000 * (1.2 * len(rs) ** .5 + .5)  # incomes are printed rounded to 100,000 francs
            if t and abs(x := sum(v(r, k) for r in rs) - v(t, k)) > slack: off.append((y, o, g, k, x, t["note"]))
    return len(S), off
arr = {(r["area_nl"]): r["area_nis"] for r in R if r["area_type"] == "arrondissement"}
n, off = adds_up("municipality", "arrondissement", lambda r: r["area_nis"][:2] + "000" if r["area_nis"] else arr.get(r["arrondissement"], ""))
assert n >= 43 * 33, n
herstappe = [x for x in off if x[2] == "73000" and (x[3] == "total_income" and -40_000_000 < x[4] < 0 or x[0] > 1999 and x[3] == "declarations" and 30 < x[4] < 60) and "Herstappe" in X["municipality", x[0], x[1], "73083"]["note"]]
loose = [x for x in off if not x[5] and x not in herstappe]; assert len(loose) == 1 and all(x[3] == "declarations" and x[:3] == (1975, True, "85000") and abs(x[4]) == 2 for x in loose), loose[:5]  # Virton 1975: as printed
assert all(abs(x[4]) <= (60 if x[3] == "declarations" else 90_000_000 if x[5] else 40_000_000) for x in off), [x for x in off if abs(x[4]) > 40_000_000][:5]  # only what a note explains: Herstappe, and a few returns more in the total
_, off = adds_up("region", "country", lambda r: "01000"); assert all(x[3] == "total_income" and abs(x[4]) <= 100_000 and x[0] < 2000 for x in off), off  # one printed unit

POP = {(int(r["year"]), r["area_nis"]): int(r["population"]) for r in csv.DictReader(open(D / "population/population-movement-1966-1991-v1.csv", encoding="utf-8")) if r["population"]}
far = [r["area_nl"] + r["income_year"] for r in R if r["area_type"] == "municipality" and r["average_per_inhabitant"] and (p := POP.get((int(r["income_year"]), r["area_nis"]))) and int(r["income_year"]) > 1976 and abs(v(r, C[1]) / v(r, C[4]) / p - 1) > .07]
assert len(far) <= 2, far  # Antwerp and Kapellen in 1982, already on the map of 1983

g = lambda kind, y, o, n, k: v(X[kind, y, o, n], k)
assert g("municipality", 1985, False, "44021", "average_per_declaration") == 625300 and g("municipality", 1971, True, "46021", "declarations") == 17396
assert g("country", 1975, False, "01000", "declarations") == 3452123 and g("country", 1985, False, "01000", "declarations") == 3918638 and g("country", 2004, False, "01000", "median") == 18139

J = json.load(open(D / f"{NAME}.json", encoding="utf-8")); assert J["columns"] == C and sum(len(a[5]) for a in J["areas"]) == len(R)
for a in J["areas"]:
    for q in a[5]:
        r = X[a[0], q[0], bool(q[10]), a[1] or a[2] + "|" + a[4]]; assert [v(r, c) for c in C] == q[1:8] and (q[8] is None and r["source_pdf"] == "" or J["sources"][q[8]] == r["source_pdf"] and q[9] == int(r["source_page"])), (a[:4], q)
print("income ok:", len(R), "rows,", n, "arrondissement years,", len(loose), "sum off as printed,", len(herstappe), "sums off by Herstappe, per inhabitant far from population:", far)
