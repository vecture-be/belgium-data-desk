"""Checks on the published vehicle stock file."""
import collections, csv
from pathlib import Path
ROOT = Path(__file__).resolve().parents[3]
C = ["passenger_cars", "buses_coaches", "goods_vehicles", "road_tractors", "agricultural_tractors", "special_vehicles", "motorcycles", "total"]
rows = list(csv.DictReader(open(ROOT / "public/historical-data/vehicles/vehicle-stock-v1.csv", encoding="utf-8")))
val = {(r["year"], r["area_type"], r["area_nis"] or r["area_nl"]): [int(r[c]) for c in C] for r in rows}
assert len(val) == len(rows)
assert all(sum(v[:7]) == v[7] > 0 for v in val.values())
# rows marked closed really add up to their arrondissement
closed = collections.defaultdict(lambda: [0] * 8)
for r in rows:
    if r["area_type"] == "municipality" and r["basis"] == "closed":
        k = (r["year"], (r["area_nis"][:2] or "11") + "000"); closed[k] = [a + int(r[c]) for a, c in zip(closed[k], C)]
assert len(closed) > 1100 and all(val[(y, "arrondissement", a)] == v for (y, a), v in closed.items())
# Statbel's own series (vehicle stock workbook 2026, sheet HIST) and the overview printed in the 1999 volume
for y, v in {"1980": [3158737, 19560, 267669, 31415, 127449, 35858, 113057], "1990": [3864159, 15644, 343241, 37138, 152696, 42006, 139174], "2000": [4678376, 14722, 502979, 45452, 162123, 53544, 277838]}.items():
    assert val[(y, "country", "01000")][:7] == v, y
for y, cars in {"1982": 3230951, "1984": 3300248, "1987": 3497818, "1988": 3613571, "1991": 3970317, "1992": 4020933, "1993": 4109601, "1994": 4210197, "1995": 4273451, "1996": 4339231, "1997": 4415343, "1999": 4583615}.items():
    assert val[(y, "country", "01000")][0] == cars, y
# read on the scans
for y, name, v in [("1988", "Wezembeek-Oppem", [5032, 4, 150, 8, 23, 5, 189, 5411]), ("1977", "La Bruyère", [1752, 2, 103, 34, 213, 52, 119, 2275]), ("1982", "Kortrijk", [25172, 137, 2424, 235, 453, 265, 502, 29188]), ("1994", "Tessenderlo", [6728, 5, 589, 130, 160, 72, 363, 8047])]:
    assert any(r["year"] == y and r["area_nl"] == name and [int(r[c]) for c in C] == v for r in rows), name
# 1977: the summary's Gent and Eeklo are arrondissements, not the towns
assert int(next((r["passenger_cars"] for r in rows if r["year"] == "1977" and r["area_nl"] == "Gent" and r["area_type"] == "municipality"), 0)) < 100000
STOCK = rows; print("vehicle stock ok", len(rows))

# 1953-1976: figures that could not be confirmed are empty
E = list(csv.DictReader(open(ROOT / "public/historical-data/vehicles/vehicle-stock-1953-1976-v1.csv", encoding="utf-8")))
K = C[:7] + ["motorcycles_250cc_and_over", "motorcycles_under_250cc", "total"]
n = lambda r, c: int(r[c]) if r[c] else None
key = [(r["year"], r["area_type"], r["area_nis"] or r["area_nl"] + r["arrondissement"]) for r in E]
assert len(set(key)) == len(key) > 34000 and {r["year"] for r in E} == {str(y) for y in (*range(1954, 1970, 2), 1953, *range(1970, 1977))}
assert all(any(r[c] for c in K) for r in E)
towns = [r for r in E if r["area_type"] == "municipality"]
assert all(sum(n(r, c) or 0 for c in C[:7]) == n(r, "total") for r in towns if r["total"])
assert not any(r["total"] for r in E if r["year"] in ("1953", "1954", "1964", "1966")) and not any(r["motorcycles"] for r in E if r["year"] in ("1970", "1971", "1972", "1973"))
arr = {(r["year"], r["area_nl"]): r for r in E if r["area_type"] == "arrondissement"}
assert not any((a := arr.get((r["year"], r["arrondissement"]))) and r["passenger_cars"] and n(r, "passenger_cars") == n(a, "passenger_cars") for r in towns)
per = {}
for r in towns:
    for c in K: per[r["year"], r["arrondissement"], c] = per.get((r["year"], r["arrondissement"], c), 0) + (n(r, c) or 0)
assert not [(k, c) for k, a in arr.items() for c in K if a[c] and per.get((*k, c), 0) > n(a, c)]  # towns never exceed their arrondissement
# read on the scans
for y, name, v in [("1956", "Bouillon", [208, 3, 58, None, None, None, 115, 384]), ("1958", "Egem", [110, 0, 31, None, None, None, 15, 156]), ("1968", "Breendonk", [594, 17, 140, 8, 25, 8, 54, 846]),
                   ("1972", "Asper", [606, 0, 63, 3, 14, 3, None, 689]), ("1975", "Brasschaat", [8871, 32, 430, 21, 22, 44, 154, 9574]), ("1964", "Liers", [212, 0, 24, None, None, None, 43, None])]:
    assert any(r["year"] == y and r["area_nl"] == name and [n(r, c) for c in C] == v for r in towns), name
for y, a, v in [("1975", "64000", [15908, 91, 1294, 454, 1884, 526, 1053, 21210]), ("1976", "85000", [11593, 126, 1114, 353, 1072, 244, 881, 15383])]:  # read on the scans; the province was here once
    assert [int(r[c]) for r in E if (r["year"], r["area_nis"]) == (y, a) for c in C] == v, a
# lines read by a person: published as read, or withheld when their column does not add up; never something else
LINES = {1953: [0, 1, 6, 2], 1954: [0, 1, 2, 6], 1964: [0, 1, 2, 7, 8], 1966: [0, 1, 2, 3, 4, 6, 5], 1971: [0, 1, 2, 3, 4, 5, 9]}
def as_read(rows, layouts, series, columns):
    shown = 0
    for e in csv.DictReader(open(Path(__file__).with_name("read-by-eye.csv"), encoding="utf-8")):
        if e["series"] != series: continue
        r = [r for r in rows if r["year"] == e["year"] and r["area_type"] == ("arrondissement" if e["nis"].endswith("000") else "municipality") and r["area_nl"].split(" (")[0] == e["name"] and r["area_nis"] in ("", e["nis"])]
        if e["action"] != "set": assert not r, e; continue
        assert len(r) == 1, e; v = e["values"].split(); assert len(v) == len(layouts[int(e["year"])])
        for x, k in zip(v, layouts[int(e["year"])]):
            if x.isdigit() and r[0][columns[k]]: assert r[0][columns[k]] == x, (e, columns[k]); shown += 1
    return shown
assert as_read(E, LINES, "stock", K) > 100 and as_read(STOCK, {y: range(8) for y in range(1977, 2006)}, "stock-1977-2005", C) == 218 * 8
for y, a, k in (("1983", "52", 14), ("1983", "85", 10), ("1984", "37", 9), ("1992", "25", 27)): assert len([r for r in STOCK if r["year"] == y and r["area_nis"][:2] == a and r["basis"] == "closed"]) == k + 1, (y, a)
# Dinant 1964, every line read by a person, adds up to the printed totals
assert per["1964", "Dinant", "goods_vehicles"] == 1981 and per["1964", "Dinant", "motorcycles_under_250cc"] == 2106 and per["1964", "Dinant", "passenger_cars"] == 11002
print("vehicle stock 1953-1976 ok", len(E))

# new registrations 1955-2006
reg = [r for n in ("1955-1976", "1977-2006") for r in csv.DictReader(open(ROOT / f"public/historical-data/vehicles/registrations/registrations-{n}-v1.csv", encoding="utf-8"))]
key = [(r["year"], r["area_type"], r["area_nis"] or r["area_nl"] + r["arrondissement"]) for r in reg]
assert len(set(key)) == len(key) and {int(r["year"]) for r in reg} == set(range(1955, 2007))
assert all(r["passenger_cars"] and sum(n(r, c) or 0 for c in C[:7]) == n(r, "total") > 0 for r in reg)
assert not any(r["motorcycles"] for r in reg if r["year"] < "2005")
arr = {(r["year"], r["area_nl"]): r for r in reg if r["area_type"] == "arrondissement"}; per = collections.Counter()
for r in reg:
    if r["area_type"] == "municipality":
        for c in C: per[r["year"], r["arrondissement"], c] += n(r, c) or 0
assert not [(k, c) for k, a in arr.items() for c in C if a[c] and per[(*k, c)] > n(a, c)]
# cars, as printed in other tables of the volumes
nat = {r["year"]: r for r in reg if r["area_type"] == "country"}
for y, cars in {"1983": 356537, "1984": 369977, "1985": 378239, "1989": 461196, "1990": 498698, "1991": 489359, "1992": 485697, "1993": 392530, "1995": 370165, "1996": 408285, "1999": 504203, "2001": 499779, "2002": 472830, "2005": 484317, "2006": 530296}.items():
    assert n(nat[y], "passenger_cars") == cars, y
# read on the scans
for y, name, v in [("1964", "Gent", [4042, 16, 387, 17, 2, None, None, 4464]), ("1970", "Deerlijk", [264, 3, 40, 3, 4, 0, None, 314]), ("1972", "Grivegnée", [959, 2, 30, 7, 0, 1, None, 999]), ("1988", "Dendermonde", [1443, 1, 95, 9, 9, 1, None, 1558]), ("2001", "Brussel", [20850, 10, 7111, 643, 31, 163, None, 28808])]:
    assert any(r["year"] == y and r["area_nl"] == name and [n(r, c) for c in C] == v for r in reg), name
# "Forest" near Ath is not Forest in Brussels
assert not any(r["year"] == "1972" and r["area_nis"] == "21007" and r["arrondissement"] == "Aat" for r in reg)
assert as_read(reg, {1965: [0, 1, 2, 3, 4, 9], 1971: [0, 1, 2, 3, 4, 5, 9]}, "registrations", K) == 61 and as_read(reg, {y: [0, 1, 2, 3, 4, 5, 7] for y in range(1977, 2007)}, "registrations-1977-2006", C) == 282 * 7
# towns printed under an older name, or without a name, are not missing; with them their arrondissements add up
for c in ("11057", "23105", "24137", "72041", "92142"): assert {int(r["year"]) for r in reg if r["area_nis"] == c} == set(range(1977, 2007)) and {int(r["year"]) for r in STOCK if r["area_nis"] == c} == {int(r["year"]) for r in STOCK}, c
for y, a in (("1978", "Antwerpen"), ("1979", "Halle-Vilvoorde"), ("1980", "Leuven"), ("1983", "Maaseik"), ("1985", "Maaseik")): assert all(per[y, a, c] == n(arr[y, a], c) for c in C if c != "motorcycles"), (y, a)
# a town printed on two lines: with both, the arrondissement adds up
assert all(per["1987", "Maaseik", c] == n(arr["1987", "Maaseik"], c) for c in C if c != "motorcycles") and per["1987", "Maaseik", "total"] == 7476
# from 1977 on nothing is missing: every municipality, 43 arrondissements (Mouscron is one of its own) and the country, in every year, and every row closed
for T, last in ((STOCK, 2006), (reg, 2007)):
    for y in range(1977, last):
        t = [r for r in T if r["year"] == str(y)]; towns = 596 if y < 1983 or T is STOCK and y == 1983 else 589  # the stock of August 1983 still lists Antwerp's seven
        assert collections.Counter(r["area_type"] for r in t) == {"municipality": towns, "arrondissement": 43, "country": 1} and all(r["basis"] in ("closed", "digital") for r in t if r["area_type"] == "municipality"), y
assert {r["arrondissement"] for r in reg if r["area_nis"] in ("54007", "54010") and r["year"] >= "1977"} == {"Moeskroen"}
assert next(r for r in reg if r["year"] == "1977" and r["area_nis"] == "38025")["passenger_cars"] == "414"  # 1775 is the arrondissement
print("new registrations ok", len(reg))

# new registrations by make
M, L = (list(csv.DictReader(open(ROOT / f"public/historical-data/vehicles/makes/registrations-by-make-{n}-v1.csv", encoding="utf-8"))) for n in ("1955-2002", "1996-2006"))
V = ["passenger_cars", "buses_coaches", "goods_vehicles", "road_tractors", "agricultural_tractors", "total"]
key = [(r["year"], r["country"], r["row_type"], r["make"]) for r in M]
assert len(set(key)) == len(key) and {int(r["year"]) for r in M} == set(range(1955, 2003)) and not any("?" in r["make"] or "#" in r["make"] for r in M)
assert all(int(r["figures_withheld"] or 0) == sum(r[c] == "" for c in V) for r in M)
whole = [r for r in M if all(r[c] for c in V)]; off = [(r, d) for r in whole if (d := abs(sum(n(r, c) for c in V[:5]) - n(r, "total")))]
assert len(off) < 60 and all(d <= (4 if r["country"].startswith("Other") else 3) and r["year"] > "1987" for r, d in off), off  # small slips in the print
made = collections.defaultdict(list); land = collections.defaultdict(list)
for r in M:
    for c in V:
        if r["row_type"] == "make": made[r["year"], r["country"], c].append(n(r, c))
        elif r["row_type"] == "country": land[r["year"], c].append(n(r, c))
T = {(r["year"], r["country"]): r for r in M if r["row_type"] == "country"}
for (y, k, c), v in made.items():  # makes never exceed their country, and equal it when none is withheld
    if (y, k) in T and T[y, k][c]: assert (sum(v) == n(T[y, k], c)) if None not in v else sum(x or 0 for x in v) <= n(T[y, k], c), (y, k, c)
N = {r["year"]: r for r in M if r["row_type"] == "national"}; checked = 0
for (y, c), v in land.items():
    if y in N and N[y][c] and None not in v: checked += 1; assert sum(v) == n(N[y], c), (y, c)
assert checked > 190, checked
same = [(y, c) for y in N if y in nat for c in V if c not in ("goods_vehicles", "total") and N[y][c]]  # the municipal tables are other pages of the volumes; they list cranes apart
assert len(same) > 50 and all(n(N[y], c) == n(nat[y], c) for y, c in same)
W = [*V[:5], "special_vehicles", "motorcycles"]; key = [(r["year"], r["row_type"], r["make"]) for r in L]; assert len(set(key)) == len(key)
for y in range(1996, 2007):
    for c in W if y < 2005 else W[:1]: assert sum(n(r, c) for r in L if r["year"] == str(y) and r["row_type"] == "make") == n(next(r for r in L if r["year"] == str(y) and r["row_type"] == "national"), c) > 0, (y, c)
# read on the scans
for y, k, m, c, v in [("1963", "United States", "Ford", 2, 691), ("1970", "United States", "Chrysler", 0, 401), ("1980", "Germany", "Audi", 0, 10324), ("1984", "Germany", "Opel", 0, 43676), ("1996", "United States", "Jeep", 0, 597), ("1973", "United States", "Chevrolet", 0, 884), ("1984", "Germany", "Volkswagen", 2, 1959)]:
    assert any((r["year"], r["country"], r["make"]) == (y, k, m) and n(r, V[c]) == v for r in M), (y, k, m)
assert any(r["year"] == "2004" and r["make"] == "AUDI" and r["passenger_cars"] == "21448" for r in L)
assert [next(r["passenger_cars"] for r in L if (r["year"], r["make"]) == ("1996", m)) for m in ("SEAT", "PROTON", "SUBARU")] == ["6379", "1500", "1322"]
print("new registrations by make ok", len(M), len(L), "national checks", checked, len(same))

# new registrations by fuel and region
E = list(csv.DictReader(open(ROOT / "public/historical-data/vehicles/registrations/registrations-by-fuel-2005-2006-v1.csv", encoding="utf-8"))); e = {(r["year"], r["area_nis"], r["fuel"]): [int(r[c]) for c in C] for r in E}
assert len(e) == len(E) == 48 and all(sum(v[:7]) == v[7] for v in e.values())
for y in ("2005", "2006"):
    for k in ("petrol", "diesel", "lpg", "electric", "unknown", "all"): assert [sum(x) for x in zip(*(e[y, a, k] for a in ("02000", "03000", "04000")))] == e[y, "01000", k]
    for a in ("01000", "02000", "03000", "04000"): assert [sum(x) for x in zip(*(e[y, a, k] for k in ("petrol", "diesel", "lpg", "electric", "unknown")))] == e[y, a, "all"]
with open(ROOT / "public/historical-data/vehicles/registrations/registrations-1977-2006-v1.csv", encoding="utf-8") as f: land = {r["year"]: [int(r[c]) for c in C] for r in csv.DictReader(f) if r["area_type"] == "country" and r["year"] in ("2005", "2006")}
assert [[p - q for p, q in zip(land[y], e[y, "01000", "all"])] for y in ("2005", "2006")] == [[0, 0, 0, 0, 0, 129, 1, 130], [0] * 8]
print("new registrations by fuel ok", len(E))

# vehicles on the road by fuel, age and engine size
D = ROOT / "public/historical-data/vehicles/fuel-and-age"; table = lambda f: list(csv.DictReader(open(D / f, encoding="utf-8")))
Q, H, J = table("vehicles-by-fuel-1974-2005-v1.csv"), table("vehicles-by-age-1970-2005-v1.csv"), table("cars-by-fuel-and-engine-size-1975-2002-v1.csv"); empty = 0
for rows, years in ((Q, range(1974, 2006)), (J, [y for y in range(1975, 2003) if y != 1980])):
    cols = list(rows[0])[2:10]
    for y in map(str, years):
        g = {r["fuel"]: [int(r[c]) if r[c] else None for c in cols] for r in rows if r["year"] == y}; assert len(g) >= 6
        for f, v in g.items():
            hole = [j for j in range(8) if v[j] is None]; empty += len(hole)
            if not hole: assert sum(v[:7]) == v[7], (y, f); continue
            j, = hole; x = v[7] - sum(q for k, q in enumerate(v[:7]) if k != j); note = next(r["note"] for r in rows if (r["year"], r["fuel"]) == (y, f)); assert note.endswith(f"give {x}"); v[j] = x  # line and column give the same
        assert [sum(v[j] for f, v in g.items() if f != "all") for j in range(8)] == g["all"], y
assert empty == 4 and len(Q) == len({(r["year"], r["fuel"]) for r in Q}) and len(J) == 27 * 6
cars = {(r["year"], c): int(r[c]) for r in Q if r["fuel"] == "all" for c in C}
assert all(sum(int(v) for k, v in r.items() if k.startswith("age_")) == int(r["total"]) == cars.get((r["year"], r["vehicle_type"]), int(r["total"])) for r in H) and len(H) == 22 * 7
with open(ROOT / "public/historical-data/vehicles/vehicle-stock-v1.csv", encoding="utf-8") as f: stock = {r["year"]: [int(r[c]) for c in C] for r in csv.DictReader(f) if r["area_type"] == "country"}
assert len(stock) == 29 and all(stock[y] == [cars[y, c] for c in C] for y in stock if y != "2005") and [a - cars["2005", c] for a, c in zip(stock["2005"], C)] == [75, 2, 12, 1, 33, 0, 3, 126]
print("vehicles by fuel and age ok", len(Q), len(H), len(J))

# second-hand registrations
S, P, K, F = (list(csv.DictReader(open(ROOT / f"public/historical-data/vehicles/second-hand/second-hand-{n}-v1.csv", encoding="utf-8"))) for n in ("by-municipality-2005-2006", "by-province-1994-2006", "cars-by-make-2005-2006", "by-fuel-2005-2006"))
add = lambda rows, cols: [sum(int(r[c]) for r in rows) for c in cols]
G = [*V[:2], "goods_and_special_vehicles", *V[3:5], "total"]; p = {(r["year"], r["area_nis"]): r for r in P}; assert len(p) == len(P) == 6 + 7 * 14
assert all(sum(int(r[c]) for c in G[:5]) == int(r["total"]) for r in P) and {r["year"] for r in P} == {str(y) for y in range(1994, 2007)}
for y in map(str, range(2000, 2007)):
    for whole, parts in (("02000", ("10000", "20001", "30000", "40000", "70000")), ("03000", ("20002", "50000", "60000", "80000", "90000")), ("01000", ("02000", "03000", "04000"))):
        assert add([p[y, a] for a in parts], G) == add([p[y, whole]], G), (y, whole)
assert [int(p[y, "01000"]["passenger_cars"]) for y in ("1994", "1999", "2004")] == [650117, 699374, 678731] and add([p["2004", "30000"]], G) == [66350, 128, 10075, 752, 1004, 78309]  # read on the scans
for y in ("2005", "2006"):
    t = {k: [r for r in S if r["year"] == y and r["area_type"] == k] for k in ("country", "arrondissement", "municipality")}; assert [len(x) for x in t.values()] == [1, 43, 589]
    assert add(t["country"], C) == add(t["arrondissement"], C) == add(t["municipality"], C); b = t["country"][0]
    assert int(b["goods_vehicles"]) + int(b["special_vehicles"]) == int(p[y, "01000"]["goods_and_special_vehicles"]) and int(b["total"]) - int(b["motorcycles"]) == int(p[y, "01000"]["total"])
    m = [r for r in K if r["year"] == y]; Q = list(K[0])[2:15]; assert len({r["make"] for r in m}) == len(m) and all(sum(int(r[c]) for c in Q[:12]) == int(r["whole_year"]) for r in m)
    assert add([r for r in m if r["make"] == "All makes"], Q) == add([r for r in m if r["make"] != "All makes"], Q)
    f = [r for r in F if r["year"] == y]; regions = [r for r in f if r["area_type"] == "region"]; land = [r for r in f if r["area_type"] == "country"]
    for g in {r["fuel"] for r in f}: assert add([r for r in regions if r["fuel"] == g], C) == add([r for r in land if r["fuel"] == g], C)
    for a in {r["area_nis"] for r in f}: assert add([r for r in f if r["area_nis"] == a and r["fuel"] == "all"], C) == add([r for r in f if r["area_nis"] == a and r["fuel"] != "all"], C)
assert all(sum(int(r[c]) for c in C[:7]) == int(r["total"]) for r in S + F)
A = "brussels antwerp flemish_brabant limburg east_flanders west_flanders flanders walloon_brabant hainaut liege luxembourg namur wallonia belgium".split()
N = "04000 10000 20001 70000 40000 30000 02000 20002 50000 60000 80000 90000 03000 01000".split()
B, Z = (list(csv.DictReader(open(ROOT / f"public/historical-data/vehicles/second-hand/second-hand-{n}-v1.csv", encoding="utf-8"))) for n in ("by-make-and-province-2000-2004", "car-models-by-province-2000-2002"))
REST = "Other or unknown make"; holes = [r for r in B if "" in [r[c] for c in A]]
assert len(holes) == 5 and all(r["year"] == "2003" and r["make"] == REST and [r[c] == "" for c in A] == [True] * 7 + [False] * 7 for r in holes)
for r in B + Z:
    v = [int(r[c] or 0) for c in A]
    if r not in holes: assert sum(v[1:6]) == v[6] and sum(v[7:12]) == v[12] and v[0] + v[6] + v[12] == v[13] > 0, r
for y in map(str, range(2000, 2005)):
    for t, g in (("cars", G[0]), ("buses and coaches", G[1]), ("goods vehicles", G[2]), ("road tractors", G[3]), ("farm tractors", G[4])):
        b = [r for r in B if (r["year"], r["vehicle_type"]) == (y, t)]; q = A[7:] if y == "2003" else A; assert len({r["make"] for r in b}) == len(b)
        assert add([r for r in b if r["make"] == "All makes"], q) == add([r for r in b if r["make"] != "All makes"], q), (y, t)
        assert add([r for r in b if r["make"] == "All makes"], A) == [int(p[y, a][g]) for a in N], (y, t)
for y in ("2000", "2001", "2002"):
    z = [r for r in Z if r["year"] == y]; assert len({(r["make"], r["model"]) for r in z}) == len(z)
    for r in B:
        if (r["year"], r["vehicle_type"]) == (y, "cars") and r["make"] not in ("All makes", REST): assert add([x for x in z if x["make"] == r["make"]], A) == add([r], A), (y, r["make"])
one = {(r["year"], r["make"], r["model"]): [int(r[c]) for c in A] for r in Z}  # read on the scans
assert one["2000", "Ford", "ESCORT"][:7] == [1771, 3345, 1875, 2673, 2521, 2388, 12802] and one["2000", "BMW", "Z 3"][:7] == [46, 92, 53, 50, 86, 69, 350]
assert [int(next(r for r in B if (r["year"], r["vehicle_type"], r["make"]) == ("2003", "cars", "Opel"))[c]) for c in A[7:]] == [2106, 10660, 7156, 2011, 3317, 25250, 71217]
print("second-hand registrations ok", len(S), len(P), len(K), len(F), len(B), len(Z))
# cars by year of first registration, fuel and province
Q = list(csv.DictReader(open(ROOT / "public/historical-data/vehicles/first-registration/cars-by-first-registration-1974-2005-v1.csv", encoding="utf-8")))
X = {(r["year"], r["age"], r["fuel"], r["car_type"]): r for r in Q}; assert len(X) == len(Q) == 32 * 20 * 6 * 2
OLD = "antwerp brabant limburg east_flanders west_flanders hainaut liege luxembourg namur belgium".split()
ages = [*map(str, range(17)), "17_plus", "unknown"]; fuels = "petrol diesel lpg electric unknown".split(); noted = 0
for (y, a, f, k), r in X.items():
    cols = OLD if int(y) < 1995 else A; v = [int(r[c]) for c in cols]; assert min(v) >= 0 and all(r[c] == "" for c in {*OLD, *A} - {*cols})
    if f == "all": assert add([X[y, a, g, k] for g in fuels], cols) == v, (y, a, k)
    if a == "total": assert add([X[y, b, f, k] for b in ages], cols) == v, (y, f, k)
    if k != "all": assert all(x <= int(X[y, a, f, "all"][c]) for x, c in zip(v, cols))
    if int(y) > 1994: assert v[6] == sum(v[1:6]) and v[12] == sum(v[7:12])
    over = (sum(v[:-1]) if int(y) < 1995 else v[0] + v[6] + v[12]) - v[-1]; noted += over > 0
    assert over == (0 if not r["note"] else {"1995": 2, "1996": 1}[y]), (y, a, f)
assert noted == 16
nat = {(r["year"], r["fuel"]): r for r in csv.DictReader(open(ROOT / "public/historical-data/vehicles/fuel-and-age/vehicles-by-fuel-1974-2005-v1.csv", encoding="utf-8"))}
for y in range(1975, 2005):  # the national table by fuel, read from other pages
    for f in ("petrol", "diesel", "lpg", "electric", "all"): assert int(X[str(y), "total", f, "all"]["belgium"]) == int(nat[str(y), f]["passenger_cars"]), (y, f)
print("cars by first registration ok", len(Q))
