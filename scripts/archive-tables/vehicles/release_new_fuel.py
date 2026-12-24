"""New vehicles by region and fuel in 2005 and 2006, from the two digital volumes of S740.A6.

fuel() checks every sum; the French and the Dutch volume must give the same table.
usage: python release_new_fuel.py PDF_DIR OUT_DIR
"""
import csv, glob, sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
from release_second_hand import ALL, AREAS, COUNTRY, fuel


def main():
    pdfs, out = sys.argv[1], Path(sys.argv[2]); info = {a[1]: a[:4] for a in AREAS} | {"01000": COUNTRY}
    with open(out / "registrations-by-fuel-2005-2006-v1.csv", "w", newline="", encoding="utf-8") as f:
        w = csv.writer(f, lineterminator="\n"); w.writerow(["year", "area_type", "area_nis", "area_nl", "area_fr", "fuel", *ALL, "source_pdf", "source_page"])
        for y in (2005, 2006):
            fr, nl = (glob.glob(f"{pdfs}/S740.A6{l}_*{y}.pdf")[0] for l in "FN"); rows, page = fuel(fr, True); assert rows == fuel(nl, True)[0], y
            w.writerows([y, *info[a], k, *g, Path(fr).name, page] for a, k, g in rows)


if __name__ == "__main__":
    main()
