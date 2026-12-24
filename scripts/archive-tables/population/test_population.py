"""The released population table, checked on its own: sums, year chains, coverage. Reads only the CSV and JSON.
usage: python test_population.py"""
import collections, csv, json
from pathlib import Path
D = Path(__file__).resolve().parents[3] / "public/historical-data/population"
R = list(csv.DictReader(open(D / "population-movement-1971-1987-v1.csv", encoding="utf-8")))
PRINTED = ["population", "population_male", "population_female", "marriages", "divorces"] + [f"{k}_{s}" for k in ("births", "deaths", "arrivals", "departures") for s in ("male", "female")]
v = lambda r, k: None if r[k] == "" else int(r[k])
X = {(r["area_type"], int(r["year"]), r["area_nis"]): r for r in R}
assert len(X) == len(R) and {int(r["year"]) for r in R} == set(range(1971, 1988)) and not any(r["area_nis"] == "" for r in R)

for r in R:  # sums inside a row
    assert r["source_pdf"].startswith("S220.A7") and int(r["source_page"]) > 0
    for k in ("births", "deaths", "arrivals", "departures"):
        m, f = v(r, k + "_male"), v(r, k + "_female"); assert v(r, k) == (None if None in (m, f) else m + f)
    p = [v(r, k) for k in PRINTED[:3]]; assert None in p or p[1] + p[2] == p[0], r

def adds_up(child, parent, group):
    S = collections.defaultdict(list); full = wrong = 0
    for r in R:
        if r["area_type"] == child: S[int(r["year"]), group(r)].append(r)
    for (y, g), rs in S.items():
        for k in PRINTED:
            x = [v(r, k) for r in rs]; t = v(X[parent, y, g], k)
            if None in x or t is None: continue
            full += 1; wrong += sum(x) != t
    return full, wrong

full, wrong = adds_up("municipality", "arrondissement", lambda r: r["area_nis"][:2] + "000"); assert full >= 9467 and wrong == 0, (full, wrong)
assert adds_up("arrondissement", "province", lambda r: r["area_nis"][0] + "0000") == (9 * 17 * 13 - 2, 0)
assert adds_up("province", "country", lambda r: "01000") == (17 * 13 - 6, 0)

fits = breaks = 0  # population of the year before, with births, deaths and moves; not across the mergers of 1977 and the census of 1981
for (kind, y, n), r in X.items():
    b = X.get((kind, y - 1, n))
    if not b or y in (1977, 1982): continue
    for s in ("male", "female"):
        x = [v(b, "population_" + s), v(r, "births_" + s), v(r, "arrivals_" + s), v(r, "deaths_" + s), v(r, "departures_" + s), v(r, "population_" + s)]
        if None in x: continue
        ok = x[0] + x[1] + x[2] - x[3] - x[4] == x[5]; fits += ok; breaks += not ok
assert fits > 31000 and breaks < 120, (fits, breaks)
cells = [r[k] != "" for r in R if r["area_type"] == "municipality" for k in PRINTED]; assert sum(cells) / len(cells) > .995

J = json.load(open(D / "population-movement-1971-1987-v1.json", encoding="utf-8"))
assert sum(len(a[5]) for a in J["areas"]) == len(R)
for a in J["areas"]:
    for q in a[5]: r = X[a[0], q[0], a[1]]; assert [v(r, c) for c in J["columns"]] == q[1:len(J["columns"]) + 1] and J["sources"][q[len(J["columns"]) + 1]] == r["source_pdf"]
print("population ok:", len(R), "rows,", full, "columns add up,", fits, "year chains fit,", breaks, "do not")
