"""Step 3 of the tables by fuel and age: CSV files, and JSON for the page. Each line names the first French volume that prints the year.
usage: python release_fuel_age.py READINGS.json SOLVED.json PDF_DIR OUT_DIR
"""
import csv, glob, json, sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
from fuel_age_solve import FUELS, MISPRINT, TYPES

VERSION = "2026-12-24.1"; BASE = "https://doc.statbel.fgov.be/publications/S740.A5/"
ENGINE = ["cc_0_899", "cc_900_1099", "cc_1100_1299", "cc_1300_1599", "cc_1600_1999", "cc_2000_plus", "engine_unknown", "total"]; AGE = [*(f"age_{i}" for i in range(17)), "age_17_plus", "age_unknown", "total"]
NAME = dict(passenger_cars="Cars", buses_coaches="Buses and coaches", goods_vehicles="Goods vehicles", road_tractors="Road tractors", agricultural_tractors="Farm tractors", special_vehicles="Special vehicles", motorcycles="Motorcycles",
            petrol="Petrol", diesel="Diesel", lpg="LPG", electric="Electric", unknown="Not stated", trade_plates="Dealer plates", test_plates="Test plates", all="All fuels")


def write(out, name, first, rows, columns):
    """rows: [(year, key, figures, note, pdf, page)]"""
    with open(out / f"{name}.csv", "w", newline="", encoding="utf-8") as f:
        w = csv.writer(f, lineterminator="\n"); w.writerow(["year", first, *columns, "note", "source_pdf", "source_page"]); w.writerows([y, k, *v, note, pdf, page] for y, k, v, note, pdf, page in rows)
    src = sorted({r[4] for r in rows}); series = {}
    for y, k, v, _, pdf, page in rows: series.setdefault(NAME[k], []).append([y, *v, src.index(pdf), page])
    json.dump({"version": VERSION, "source_base": BASE, "sources": src, "columns": columns, "series": list(series.items())}, open(out / f"{name}.json", "w", encoding="utf-8", newline="\n"), ensure_ascii=False, separators=(",", ":"))
    print(name, len(rows), "rows", len(series), "series")


def main():
    R, S, pdfs, out = json.load(open(sys.argv[1])), json.load(open(sys.argv[2])), sys.argv[3], Path(sys.argv[4]); out.mkdir(parents=True, exist_ok=True); assert not S["open"]

    def source(table, key):
        y, page = min((y, q) for _, y, l, q in R[table][key] if l == "F"); return Path(glob.glob(f"{pdfs}/S740.A5F_*{y}.pdf")[0]).name, page
    for table, name, columns in (("fuel", "vehicles-by-fuel-1974-2005-v1", TYPES), ("engine", "cars-by-fuel-and-engine-size-1975-2002-v1", ENGINE)):
        rows = []
        for f in ["all", *FUELS[:-1]]:
            for y in sorted(S[table]):
                if f not in S[table][y]: continue
                v = list(S[table][y][f]); note = ""
                for j in range(8):
                    if (table, y, f, j) in MISPRINT: p, s = MISPRINT[table, y, f, j]; assert v[j] == s; v[j] = None; note = f"{columns[j]}: printed {p}, but line and column give {s}"
                rows.append((int(y), f, v, note, *source(table, f"{y}|{f}|7")))
        write(out, name, "fuel", rows, columns)
    rows = [(int(y), t, S["age"][f"{y}|{t}"], "total printed as 4820868, the total of 2003; the ages and the fuel table give 4874426" if (y, t) == ("2004", TYPES[0]) else "", *source("age", f"{y}|{t}|all")) for t in TYPES[:7] for y in sorted({k.split("|")[0] for k in S["age"]})]
    write(out, "vehicles-by-age-1970-2005-v1", "vehicle_type", rows, AGE)


if __name__ == "__main__":
    main()
