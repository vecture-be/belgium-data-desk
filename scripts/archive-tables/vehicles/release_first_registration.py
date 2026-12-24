"""Step 3 of the cars by year of first registration, province and fuel: one CSV, and JSON for the page.

All cars = table II C (cars) + table II D (station wagons); that sum equals the printed table II A for every year of registration and province.
usage: python release_first_registration.py READINGS.json SOLVED.json PDF_DIR OUT_DIR
"""
import csv, glob, json, sys
from pathlib import Path

VERSION = "2026-12-24.1"; BASE = "https://doc.statbel.fgov.be/publications/S740.A5/"; NAME = "cars-by-first-registration-1974-2005-v1"
FUELS = ["petrol", "diesel", "lpg", "electric", "unknown", "all"]; LABEL = dict(petrol="petrol", diesel="diesel", lpg="LPG", electric="electric", unknown="fuel not stated", all="all fuels")
FL = ["antwerp", "flemish_brabant", "limburg", "east_flanders", "west_flanders"]; WA = ["walloon_brabant", "hainaut", "liege", "luxembourg", "namur"]
COLS = ["brussels", "antwerp", "brabant", "flemish_brabant", "limburg", "east_flanders", "west_flanders", "walloon_brabant", "hainaut", "liege", "luxembourg", "namur", "flanders", "wallonia", "belgium"]
OLD = [c for c in COLS if c not in ("brussels", "flemish_brabant", "walloon_brabant", "flanders", "wallonia")]; NEW = [c for c in COLS if c != "brabant"]
OVER = {1995: (16, 2), 1996: (15, 1)}  # petrol station wagons of one year: Brussels is printed this much too high


def main():
    R, S, pdfs, out = json.load(open(sys.argv[1])), json.load(open(sys.argv[2])), sys.argv[3], Path(sys.argv[4]); out.mkdir(parents=True, exist_ok=True); rows = []
    for y in range(1974, 2006):
        X = S[str(y)]["cells"]; pdf = Path(glob.glob(f"{pdfs}/S740.A5F_*{y}.pdf")[0]).name; cols = OLD if y < 1995 else NEW; r0 = R[str(y)]
        assert len(S[str(y)]["open"]) == (12 if y in OVER else 0), y
        page = {t: [min(q[3] for k, v in r0.items() if k.startswith(f"{t}|{b}|") for q in v if q[1] == "F") for b in range(20) if any(k.startswith(f"{t}|{b}|") for k in r0)] for t in "ACD"}
        for kind in ("all", "station_wagons"):
            for b in range(20):
                first = "all" if b == 19 else "not stated" if b == 18 else f"before {y - 16}" if b == 0 else str(y - 17 + b); age = "total" if b == 19 else "unknown" if b == 18 else "17_plus" if b == 0 else str(17 - b)
                for r, fuel in enumerate(FUELS):
                    v = {c: X[f"D|{b}|{r}|{c}"] + (X[f"C|{b}|{r}|{c}"] if kind == "all" else 0) for c in cols if not (y < 1997 and c in ("flanders", "wallonia"))}; note = ""
                    if 1994 < y < 1997: v["flanders"], v["wallonia"] = sum(v[c] for c in FL), sum(v[c] for c in WA)  # the printed regions include the cars of Brussels, divided over both
                    if kind == "all" and fuel == "all": assert all(v[c] == X[f"A|{b}|5|{c}"] for c in (cols if y < 1995 or y > 1996 else [c for c in cols if c not in ("flanders", "wallonia")])), (y, b)
                    parts = sum(v[c] for c in (OLD[:-1] if y < 1995 else ["brussels", *FL, *WA]))
                    if y in OVER and b in (OVER[y][0], 19) and fuel in ("petrol", "all"):
                        n = OVER[y][1]; assert parts == v["belgium"] + n; note = f"brussels: printed {n} too high here; the provinces add up to {n} more than Belgium"
                    else: assert parts == v["belgium"], (y, kind, b, fuel)
                    t = "D" if kind != "all" else "A" if fuel == "all" else "C"; p = page[t][b - (b > 18 and len(page[t]) == 19)]
                    rows.append([y, first, age, fuel, kind, *(v.get(c, "") for c in COLS), note, pdf, p])
    with open(out / f"{NAME}.csv", "w", newline="", encoding="utf-8") as f:
        w = csv.writer(f, lineterminator="\n"); w.writerow(["year", "first_registration", "age", "fuel", "car_type", *COLS, "note", "source_pdf", "source_page"]); w.writerows(rows)
    for name, cols, a, z in (("1974-1994", OLD, 1974, 1994), ("1995-2005", NEW, 1995, 2005)):
        use = [r for r in rows if a <= r[0] <= z and r[4] == "all"]; src = sorted({r[-2] for r in use}); series = {}
        for r in use: series.setdefault((r[0], r[3]), []).append([r[1].capitalize(), *(r[5 + COLS.index(c)] for c in cols), src.index(r[-2]), r[-1]])
        json.dump({"version": VERSION, "source_base": BASE, "sources": src, "columns": cols, "series": [[f"{y}, {LABEL[f]}", v] for (y, f), v in sorted(series.items(), key=lambda s: (-s[0][0], (FUELS[-1:] + FUELS).index(s[0][1])))]},
                  open(out / f"cars-by-first-registration-{name}-v1.json", "w", encoding="utf-8", newline="\n"), ensure_ascii=False, separators=(",", ":"))
    print(len(rows), "rows", sum(isinstance(x, int) for r in rows for x in r[5:20]), "figures")


if __name__ == "__main__": main()
