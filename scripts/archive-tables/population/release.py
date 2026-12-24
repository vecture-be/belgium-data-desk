"""Release gate and public files: population, births, deaths, moves, marriages and divorces per municipality, 1971-1987.

A figure of a municipality is published only when it is proven by
  column      the municipalities of its arrondissement add up to the printed total
  year_chain  population of the year before + births + arrivals - deaths - departures = printed population, for men and women apart
  men_women   men + women = printed population
Anything else is left empty. Arrondissements are published when their municipalities add up or when they add up to the printed province,
provinces and Belgium when the arrondissements add up to the line printed in the recapitulation.
Both sexes together is the sum of the two printed figures (only the population is printed as a total); nothing else is computed.
usage: python release.py ROWS.json SOLVED.json OUT_DIR
"""
import collections, csv, json, sys
from pathlib import Path
HERE = Path(__file__).parent; sys.path.insert(0, str(HERE)); sys.path.insert(0, str(HERE.parent / "vehicles"))
from link import MUN, YEAR
from read_stock import ARR

VERSION = "2026-12-24.1"; BASE = "https://doc.statbel.fgov.be/publications/S220.A7/"; NAME = "population-movement-1971-1987-v1"
KEYS = ["births_male", "births_female", "arrivals_male", "arrivals_female", "deaths_male", "deaths_female", "departures_male", "departures_female", "population_male", "population_female", "population", "marriages", "divorces"]
BOTH = ["births", "deaths", "arrivals", "departures"]
OUT = ["population", "population_male", "population_female", *(k + s for k in BOTH for s in ("", "_male", "_female")), "marriages", "divorces"]
PROV = {"1": ("10000", "Antwerpen", "Anvers"), "2": ("20000", "Brabant", "Brabant"), "3": ("30000", "West-Vlaanderen", "Flandre occidentale"), "4": ("40000", "Oost-Vlaanderen", "Flandre orientale"), "5": ("50000", "Henegouwen", "Hainaut"),
        "6": ("60000", "Luik", "Liège"), "7": ("70000", "Limburg", "Limbourg"), "8": ("80000", "Luxemburg", "Luxembourg"), "9": ("90000", "Namen", "Namur")}
WORD = {"k": "column", "c": "year_chain", "r": "men_women"}


def recapitulation(rows, S):
    """(year, digit or B) -> sums of the printed arrondissement totals, the columns the recapitulation prints alike, what it prints elsewhere, volume and page"""
    group = collections.defaultdict(list); lines = collections.defaultdict(list); out = {}
    for t in S["totals"]:
        for g in (t["arr"][0], "B"): group[t["year"], g].append(t["x"])
    for pdf, rs in rows.items():
        year = next(y for k, y in YEAR.items() if k in pdf)
        for page, _, _, vals in rs:
            c = collections.defaultdict(collections.Counter)
            for k, v, _ in vals: c[k][v] += 1
            lines[year].append((pdf, page, c))
    for (y, g), xs in group.items():
        assert not any(v is None for x in xs for v in x), (y, g); s = [sum(c) for c in zip(*xs)]
        pdf, page, c = max(lines[y], key=lambda l: (sum(s[k] in l[2].get(k, ()) for k in range(13)), "A7F" in l[0]))
        ok = {k for k in range(13) if s[k] in c.get(k, ())}
        if {8, 10} <= ok and s[8] + s[9] == s[10]: ok.add(9)
        # three digits of a figure can be cut off by a ruled line: the end of the printed figure, for a sum every province confirms
        ok |= {k for k in range(13) if k not in ok and any(str(s[k]).endswith(str(v)) and len(str(v)) >= len(str(s[k])) - 1 for v in c.get(k, ()))}
        assert len(ok) >= 11, (y, g, ok)
        out[y, g] = s, ok, {k: c[k].most_common(1)[0][0] for k in range(13) if k not in ok}, pdf, page
    return out


def main():
    rows, S, out = json.load(open(sys.argv[1], encoding="utf-8")), json.load(open(sys.argv[2])), Path(sys.argv[3]); out.mkdir(parents=True, exist_ok=True)
    info = {r["nis"]: r for r in MUN}; now = {r["nis"]: r for r in csv.DictReader(open(HERE.parent / "vehicles" / "municipalities.csv", encoding="utf-8"))}; recap = recapitulation(rows, S); table = []; st = collections.defaultdict(collections.Counter)
    def put(y, kind, nis, nl, fr, arr, x, basis, src, page, notes=()):
        v = dict(zip(KEYS, x))
        for k in BOTH: m, f = v[k + "_male"], v[k + "_female"]; v[k] = None if None in (m, f) else m + f
        if any(i is not None for i in x): table.append([y, kind, nis, nl, fr, arr, *("" if v[k] is None else v[k] for k in OUT), basis, "; ".join(notes), src, page])
    for (y, g), (s, ok, printed, pdf, page) in recap.items():
        nis, nl, fr = PROV.get(g, ("01000", "België", "Belgique")); parts = "provinces" if g == "B" else "arrondissements"
        put(y, "country" if g == "B" else "province", nis, nl, fr, "", [v if k in ok else None for k, v in enumerate(s)], "recapitulation", pdf, page,
            [f"{KEYS[k]}: printed {v} here, but the {parts} add up to {s[k]}" for k, v in sorted(printed.items())]); st[y]["withheld totals"] += len(printed)
    for t in S["totals"]:
        nl, fr = (ARR[t["arr"]].replace("Liege", "Liège").replace("Neufchateau", "Neufchâteau").split("|") * 2)[:2]; ok = recap[t["year"], t["arr"][0]][1]; src = t["src"].get("F") or next(iter(t["src"].values()))
        x = [v if t["closed"][k] or k in ok else None for k, v in enumerate(t["x"])]
        put(t["year"], "arrondissement", t["arr"] + "000", nl, fr, nl, x, "column" if all(t["closed"]) else "column+recapitulation", src[0], src[1])
    for r in S["rows"]:
        y, n = r["year"], r["nis"]
        if not r["src"]: continue
        x = [v if r["proof"][k][0] else None for k, v in enumerate(r["x"])]; how = {("k" if "k" in p else p[0]) for p, _ in r["proof"] if p}
        i = info[n] if y < 1977 or n not in now else now[n]; src = r["src"].get("F") or next(iter(r["src"].values()))
        put(y, "municipality", "" if info.get(n, {}).get("code") else n, i["nl"], i["fr"], ARR[n[:2]].replace("Neufchateau", "Neufchâteau").split("|")[0], x, "+".join(WORD[h] for h in "kcr" if h in how), src[0], src[1])
        st[y]["municipalities"] += 1; st[y]["published"] += sum(v is not None for v in x); st[y]["withheld"] += sum(v is None for v in x)
    order = ["country", "province", "arrondissement", "municipality"]; table.sort(key=lambda r: (r[0], order.index(r[1]), r[2] or "99999", r[3]))
    assert len({(r[0], r[2] or r[3] + r[5]) for r in table}) == len(table)
    # what is published adds up again, read back from the table itself
    at = {k: 6 + j for j, k in enumerate(OUT)}; by = collections.defaultdict(list)
    for r in table:
        if r[1] == "municipality": by[r[0], r[5]].append(r)
    closed = {(t["year"], ARR[t["arr"]].replace("Neufchateau", "Neufchâteau").split("|")[0]): t["closed"] for t in S["totals"]}; checked = 0
    for a in table:
        if a[1] == "arrondissement":
            for k, key in enumerate(KEYS):
                if closed[a[0], a[3]][k]: checked += 1; assert sum(r[at[key]] for r in by[a[0], a[3]]) == a[at[key]], (a[:4], key)
    with open(out / f"{NAME}.csv", "w", newline="", encoding="utf-8") as f:
        w = csv.writer(f, lineterminator="\n"); w.writerow(["year", "area_type", "area_nis", "area_nl", "area_fr", "arrondissement", *OUT, "basis", "note", "source_pdf", "source_page"]); w.writerows(table)
    show = ["population", "population_male", "population_female", *BOTH, "marriages", "divorces"]; src = sorted({r[-2] for r in table}); areas = {}
    for r in table: areas.setdefault((r[1], r[2], r[5] if not r[2] else "", r[3] if not r[2] else ""), []).append(r)
    json.dump({"version": VERSION, "source_base": BASE, "sources": src, "columns": show, "areas": [[k[0], k[1], v[-1][3], v[-1][4], v[-1][5] if k[0] == "municipality" else "", [[r[0], *(None if r[at[c]] == "" else r[at[c]] for c in show), src.index(r[-2]), r[-1], *([r[-3]] if r[-3] else [])] for r in v]] for k, v in areas.items()]},
              open(out / f"{NAME}.json", "w", encoding="utf-8", newline="\n"), ensure_ascii=False, separators=(",", ":"))
    for y, c in sorted(st.items()): print(y, dict(c))
    n = sum(c["published"] for c in st.values()); m = sum(c["withheld"] for c in st.values())
    print("rows", len(table), "columns that add up", checked, "of", 13 * len(S["totals"]), "| municipality figures", n, f"withheld {m} ({m / (n + m):.2%})")


if __name__ == "__main__": main()
