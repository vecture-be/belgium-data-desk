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
