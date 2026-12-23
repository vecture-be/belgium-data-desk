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
print("vehicle stock ok", len(rows))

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
print("vehicle stock 1953-1976 ok", len(E))
