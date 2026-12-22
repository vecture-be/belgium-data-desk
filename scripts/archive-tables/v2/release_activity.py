"""Write the public files of the per-industry tables (prodcom_activity.py output).
usage: python release_activity.py ACTIVITY.json OUT_DIR"""
import csv, json, sys
from pathlib import Path

BOOK = ["2000_01", "2001_01", "2002_01", "2003-2004"]
MEASURES = {"production_value": "Production value", "orders": "Orders received", "orders_abroad": "Orders received from abroad", "workers": "Manual workers",
            "employees": "Salaried employees", "persons": "Persons employed", "hours": "Hours worked", "wages": "Gross wages and salaries",
            "turnover": "Turnover", "coverage_rate": "Coverage rate of the survey"}
VERSION = "2026-12-20.1"


def main():
    d, out = json.load(open(sys.argv[1], encoding="utf-8")), Path(sys.argv[2]); out.mkdir(parents=True, exist_ok=True)
    last = lambda by: by[max(by, key=BOOK.index)] if by else ""
    names = {(s, c): [last(x.get("nl")), last(x.get("fr"))] for s, c, x in d["names"]}
    for s, c in list(names):
        if c == "total": names[(s, c)] = ["Totaal", "Total"]
    for r in d["rows"]:  # made confidential in a later book: the figure of the earlier book is not put next to it
        if r["value"] is None: r["provisional_value"] = None
    order = list(MEASURES)
    rows = sorted(d["rows"], key=lambda r: (r["key"][0] != "prodcom", r["key"][1] == "total", r["key"][1], order.index(r["key"][2]), r["key"][3], r["key"][4]))
    with open(out / "industry-activity-v1.csv", "w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow(["survey", "nace_code", "activity_nl", "activity_fr", "measure", "unit", "year", "value", "status", "earlier_value", "source_pdf", "source_page"])
        for r in rows:
            s, c, m, u, y = r["key"]
            w.writerow([s, c, *names[(s, c)], m, u, y, "" if r["value"] is None else r["value"], "confidential" if r["value"] is None else "published",
                        "" if r["provisional_value"] is None else r["provisional_value"], *r["sources"][0]])
    sources = sorted({r["sources"][0][0] for r in rows})
    json.dump({"version": VERSION, "measures": MEASURES, "source_base": "https://doc.statbel.fgov.be/publications/S600.A2/", "sources": sources,
               "names": {f"{s}|{c}": n for (s, c), n in names.items()},
               "rows": [[*r["key"], r["value"], r["provisional_value"], sources.index(r["sources"][0][0]), r["sources"][0][1]] for r in rows]},
              open(out / "industry-activity-v1.json", "w", encoding="utf-8", newline="\n"), ensure_ascii=False, separators=(",", ":"))
    print(len(rows), "rows", sum(r["value"] is None for r in rows), "confidential", {f.name: f.stat().st_size // 1024 for f in out.iterdir()})


if __name__ == "__main__":
    main()
