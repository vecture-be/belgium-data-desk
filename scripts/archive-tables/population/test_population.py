"""The released population table, checked on its own: sums, year chains, coverage. Reads only the CSV and JSON.
usage: python test_population.py"""
import collections, csv, json
from pathlib import Path
D = Path(__file__).resolve().parents[3] / "public/historical-data/population"; NAME = "population-movement-1966-1991-v1"
R = list(csv.DictReader(open(D / f"{NAME}.csv", encoding="utf-8")))
FLOWS = ("births", "deaths", "arrivals", "departures"); SEXES = ("male", "female"); PRINTED = ["population", "population_male", "population_female", "marriages", "divorces"] + [f"{k}_{s}" for k in FLOWS for s in SEXES]
v = lambda r, k: None if r[k] == "" else int(r[k])
printed = lambda y: PRINTED[:3] + list(FLOWS) if y > 1987 else [k for k in PRINTED if y > 1967 or k != "divorces"]  # what the volume of that year has
X = {(r["area_type"], int(r["year"]), r["area_nis"]): r for r in R}
assert len(X) == len(R) and {int(r["year"]) for r in R} == set(range(1966, 1992)) and not any(r["area_nis"] == "" for r in R)

for r in R:  # sums inside a row
    assert r["source_pdf"].startswith("S220.A7") and int(r["source_page"]) > 0; y = int(r["year"])
    assert all(r[k] == "" for k in PRINTED + list(FLOWS) if k not in printed(y) and not (y < 1988 and k in FLOWS))
    for k in FLOWS:
        m, f = v(r, k + "_male"), v(r, k + "_female"); assert y > 1987 or v(r, k) == (None if None in (m, f) else m + f)
    p = [v(r, k) for k in PRINTED[:3]]; assert None in p or p[1] + p[2] == p[0], r

def adds_up(child, parent, group):
    S = collections.defaultdict(list); full = collections.Counter(); wrong = 0
    for r in R:
        if r["area_type"] == child: S[int(r["year"]), group(r)].append(r)
    for (y, g), rs in S.items():
        for k in printed(y):
            x = [v(r, k) for r in rs]; t = v(X[parent, y, g], k)
            if None in x or t is None: continue
            full[y] += 1; wrong += sum(x) != t
    return full, wrong

full, wrong = adds_up("municipality", "arrondissement", lambda r: r["area_nis"][:2] + "000"); assert wrong == 0, wrong
assert sum(full[y] for y in range(1971, 1988)) >= 9467 and all(full[y] == 43 * 7 for y in range(1988, 1992)) and all(full[y] >= 500 for y in range(1966, 1971)), full
a, wrong = adds_up("arrondissement", "province", lambda r: r["area_nis"][0] + "0000"); assert wrong == 0 and sum(a[y] for y in range(1971, 1988)) == 9 * 17 * 13 - 2 and all(a[y] >= 105 for y in range(1966, 1971)), a
c, wrong = adds_up("province", "country", lambda r: "01000"); assert wrong == 0 and sum(c[y] for y in range(1971, 1988)) == 17 * 13 - 6 and all(c[y] >= 10 for y in range(1966, 1971)), c

fits = 0; breaks = []  # population of the year before, with births, deaths and moves; not across the mergers of 1977 and the new census bases
for (kind, y, n), r in X.items():
    b = X.get((kind, y - 1, n))
    if not b or y in (1971, 1977, 1982) or y > 1987: continue
    for s in SEXES:
        x = [v(b, "population_" + s), v(r, "births_" + s), v(r, "arrivals_" + s), v(r, "deaths_" + s), v(r, "departures_" + s), v(r, "population_" + s)]
        if None in x: continue
        ok = x[0] + x[1] + x[2] - x[3] - x[4] == x[5]; fits += ok
        if not ok and kind == "municipality": breaks.append((y, n, s, x[5] - (x[0] + x[1] + x[2] - x[3] - x[4])))
# what is left are mergers: a town that grew by its neighbours, for men and women alike. Two misread cells that cancel out would show here
towns = {(y, n) for y, n, _, _ in breaks}
assert fits > 51000 and towns <= {(1967, "85027"), (1967, "85032"), (1967, "93082"), (1967, "93084"), (1969, "62037"), (1972, "24020"), (1972, "42006"), (1972, "53053"), (1972, "73083"), (1983, "11002"), (1983, "11023")}, (fits, breaks)

share = collections.defaultdict(list)
for r in R:
    if r["area_type"] == "municipality": share[int(r["year"])] += [r[k] != "" for k in printed(int(r["year"]))]
share = {y: sum(x) / len(x) for y, x in share.items()}; low = {1966: .992, 1969: .977, 1970: .961}
assert all(q >= low.get(y, .99) for y, q in share.items()), share
belgium = {y: v(X["country", y, "01000"], "population") for y in range(1966, 1992)}; assert belgium[1970] == 9690991 and belgium[1991] == 10021997  # the last one is also Statbel's figure for 1 January 1992

J = json.load(open(D / f"{NAME}.json", encoding="utf-8"))
assert sum(len(a[5]) for a in J["areas"]) == len(R)
for a in J["areas"]:
    for q in a[5]: r = X[a[0], q[0], a[1]]; assert [v(r, c) for c in J["columns"]] == q[1:len(J["columns"]) + 1] and J["sources"][q[len(J["columns"]) + 1]] == r["source_pdf"]
old = [r for r in csv.reader(open(D / "population-movement-1971-1987-v1.csv", encoding="utf-8"))][1:]; assert old == [list(r.values()) for r in R if 1970 < int(r["year"]) < 1988]  # the first release stays equal
print("population ok:", len(R), "rows,", sum(full.values()), "columns add up,", fits, "year chains fit,", len(breaks), "do not")
