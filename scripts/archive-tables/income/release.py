"""Release gate and public files: taxable income per municipality, income years 1969-2004.

A figure of a municipality is published only when the print itself proves it:
  column    the municipalities of the arrondissement add up to its printed total (declarations exactly, income within the rounding)
  average   total income / declarations = the printed average
  spread    interquartile difference / median = the printed coefficient, which proves the median
The average per inhabitant has no such proof: it is published when the reading fits the income and the population of the town.
From 2000 on the volumes have a text layer; there the same sums are checked and the average per inhabitant is income / printed inhabitants.
usage: python release.py SOLVED.json ROWS_DIR MODERN.json OUT_DIR
"""
import collections, csv, json, re, statistics, sys
from pathlib import Path
HERE = Path(__file__).resolve().parent; sys.path.insert(0, str(HERE.parent / "population")); sys.path.insert(0, str(HERE.parent / "vehicles"))
from link import ALSO, MUN, fold, names
from read_stock import ARR
sys.path.insert(0, str(HERE))
from prove import LEFT, RIGHT, average, best, spread

VERSION = "2027-01-02.1"; BASE = "https://doc.statbel.fgov.be/publications/S321.A1/"; NAME = "taxable-income-1969-2004-v1"
OUT = ["declarations", "total_income", "average_per_declaration", "median", "average_per_inhabitant", "interquartile_difference", "interquartile_coefficient"]
NOW = {r["nis"]: r for r in csv.DictReader(open(HERE.parent / "vehicles" / "municipalities.csv", encoding="utf-8"))}; OLD = {r["nis"]: r for r in MUN}
POP = {(int(r["year"]), r["area_nis"]): int(r["population"]) for r in csv.DictReader(open(HERE.parents[2] / "public/historical-data/population/population-movement-1966-1991-v1.csv", encoding="utf-8")) if r["area_type"] == "municipality" and r["population"] and r["area_nis"]}
GROUP = [("country", "01000", "België", "Belgique", lambda a: True), ("region", "02000", "Vlaams Gewest", "Région flamande", lambda a: a[0] in "1347" or a in ("23", "24", "2B")), ("region", "03000", "Waals Gewest", "Région wallonne", lambda a: a[0] in "5689" or a == "25"),
         ("region", "04000", "Brussels Hoofdstedelijk Gewest", "Région de Bruxelles-Capitale", lambda a: a == "21"), ("province", "10000", "Antwerpen", "Anvers", lambda a: a[0] == "1"), ("province", "20000", "Brabant", "Brabant", lambda a: a[0] == "2"),
         ("province", "20001", "Vlaams-Brabant", "Brabant flamand", lambda a: a in ("23", "24", "2B")), ("province", "20002", "Waals-Brabant", "Brabant wallon", lambda a: a == "25"), ("province", "30000", "West-Vlaanderen", "Flandre occidentale", lambda a: a[0] == "3"),
         ("province", "40000", "Oost-Vlaanderen", "Flandre orientale", lambda a: a[0] == "4"), ("province", "50000", "Henegouwen", "Hainaut", lambda a: a[0] == "5"), ("province", "60000", "Luik", "Liège", lambda a: a[0] == "6"),
         ("province", "70000", "Limburg", "Limbourg", lambda a: a[0] == "7"), ("province", "80000", "Luxemburg", "Luxembourg", lambda a: a[0] == "8"), ("province", "90000", "Namen", "Namur", lambda a: a[0] == "9")]
TONGEREN = "the printed income leaves out that of Herstappe, whose declarations are counted with Tongeren"
EXTRA = "the printed total holds {} declarations more than its municipalities"


def arrname(a): return (ARR[a].replace("Liege", "Liège").replace("Neufchateau", "Neufchâteau").split("|") * 2)[:2]


def scans(S, rowsdir, put, st):
    year = lambda e: int(e[:4]); by = collections.defaultdict(list); T = {}; used = collections.defaultdict(set)
    for r in S:
        if r["kind"] == "town": by[r["edition"]].append(r)
        else: T[r["edition"], r["area"]] = r
        for s in r["src"].values(): used[r["edition"]].add(s[0])
    heads = {}; last = {}  # average per inhabitant: the reading that fits; after 1991 the town's own earlier figures give the population
    for e in sorted(by, key=lambda e: (year(e), e)):
        y = year(e); want = {r["area"]: POP.get((1977 if e in ("1975m", "1976") else y, r["area"])) or (last.get(r["area"]) if y > 1976 else None) for r in by[e]}
        got = [r["x"]["inc"] * 1000 / r["head"][0][0] / want[r["area"]] for r in by[e] if want[r["area"]] and r.get("head") and r["head"][0][0] and r["x"]["inc"]]; drift = statistics.median(got)
        if e == "1969": continue  # a digit of this column is damaged in many lines and nothing in the print proves it: 1 in 30 was wrong in a sample
        for r in by[e]:
            p = want[r["area"]]; i = r["x"]["inc"]
            if not p or not i: continue
            off = lambda v: abs(i * 1000 / v / p / drift - 1); fit = [(v, w) for v, w in r.get("head", []) if v and off(v) <= .08]  # wide, so that the value read most often decides and not the one that fits best
            if fit and fit[0][1] >= 3 and (len(fit) == 1 or fit[0][1] >= 1.8 * fit[1][1]) and off(fit[0][0]) <= (.06 if e in ("1975m", "1976") else .05) + .5 / i: heads[e, r["area"]] = fit[0][0]; last[r["area"]] = i * 1000 / fit[0][0]
    for e in by:
        y = year(e); old = e in ("1969", "1971", "1973", "1975"); edition = "before the mergers of 1977" if old else "since the mergers of 1977"
        for r in by[e]:
            x, n = r["x"], r["area"]; a = "average" in r["ok"]; c = r["closed"]; s = "spread" in r["ok"]; herst = n == "73083" and y > 1974 and "inc" in c and not old
            v = {"declarations": x["n"] if "n" in c or a else None, "total_income": x["inc"] and x["inc"] * 100000 if "inc" in c and (a or herst) else None, "average_per_declaration": x["avg"] * 100 if a or herst else None,
                 "median": x["med"] * 100 if s else None, "average_per_inhabitant": heads.get((e, n), 0) * 100 or None, "interquartile_difference": x["dif"] * 100 if s else None, "interquartile_coefficient": f"{x['coef'] / 10:.1f}" if s else None}
            if v["total_income"] is None: v["average_per_inhabitant"] = None
            i = OLD[n] if old or n not in NOW else NOW[n]; src = r["src"].get("FR") or r["src"].get("NR") or next(iter(r["src"].values()))
            basis = "+".join(w for w, ok in (("column", "n" in c and "inc" in c), ("average", a), ("spread", s)) if ok)
            put(y, edition, "municipality", "" if OLD.get(n, {}).get("code") else n, i["nl"], i["fr"], arrname("23" if r["arr"] == "2B" else r["arr"])[0], "BEF", v, basis, [TONGEREN] if herst else [], src[0], src[1])
            st[y, old]["published"] += sum(v[k] is not None for k in OUT); st[y, old]["withheld"] += sum(v[k] is None for k in OUT); st[y, old]["no average per inhabitant"] += v["average_per_inhabitant"] is None; st[y, old]["towns"] += 1
        lines = []
        for p in used[e]:
            for r in json.load(open(Path(rowsdir) / f"{p}.json", encoding="utf-8"))["rows"]:
                c = collections.defaultdict(collections.Counter)
                for k, z, _ in r[3]: c[k][z] += 1
                lines.append((p, r[0], c))
        def line(n, i):
            """what is printed on the line of a larger area: found by its own sums, so a wrong line cannot match"""
            right = [l for l in lines if any(l[2][0].get(i + d) for d in range(-9, 10))]; left = [l for l in lines if l[2][6].get(n)]; C = collections.defaultdict(collections.Counter)
            for l in right:
                for k, name in enumerate(RIGHT): C[name].update(l[2][k])
            avg = i * 1000 / n; near = [v for v, w in C["inc"].most_common() if abs(v - i) <= 9]
            b = best(C, ("med", "dif", "coef"), lambda m, d, q: spread(m, d, q) and avg * .5 < m < avg * 1.1) if C["med"] else None
            return bool(left), near[0] if near else None, b, (sorted(right, key=lambda l: "A1F" not in l[0]) or sorted(left, key=lambda l: "A1F" not in l[0]) or [None])[0]
        for (q, a), t in T.items():
            if q != e or a == "2B": continue
            xs = [t] + ([T[e, "2B"]] if a == "23" and (e, "2B") in T else []); n, i = (sum(q["x"][k] for q in xs) for k in ("n", "inc")); x = t["x"]; s = len(xs) == 1 and "spread" in t["ok"] and i * 500 / n < x["med"] < i * 1100 / n; nl, fr = arrname(a)
            src = t["src"].get("FR") or next(iter(t["src"].values())); d = t.get("extra")
            put(y, edition, "arrondissement", a + "000", nl, fr, nl, "BEF", {"declarations": n, "total_income": i * 100000, "average_per_declaration": round(i * 1000 / n) * 100, "median": x["med"] * 100 if s else None, "average_per_inhabitant": None, "interquartile_difference": x["dif"] * 100 if s else None, "interquartile_coefficient": f"{x['coef'] / 10:.1f}" if s else None},
                "column+average" + "+spread" * s, ([EXTRA.format(d[0])] if d else []) + (["with the six municipalities around Brussels that were an arrondissement of their own until 1970"] if len(xs) > 1 else []), src[0], src[1])
        if e == "1975": continue  # the larger areas of 1975 come from the edition on the new map
        for kind, nis, nl, fr, test in GROUP:
            if nis == "20000" and y > 1993: continue
            xs = [t["x"] for (q, a), t in T.items() if q == e and test(a)]; n, i = sum(x["n"] for x in xs), sum(x["inc"] for x in xs); left, printed, b, src = line(n, i)
            if printed: i = printed
            if src is None or not (left and printed): src = ("", "")  # a sum has no page of its own
            how = "printed total" if left and printed else "sum of the arrondissements"; st[y, old][how] += 1
            put(y, edition, kind, nis, nl, fr, "", "BEF", {"declarations": n, "total_income": i * 100000, "average_per_declaration": round(i * 1000 / n) * 100, "median": b and b[0] * 100, "average_per_inhabitant": None, "interquartile_difference": b and b[1] * 100, "interquartile_coefficient": b and f"{b[2] / 10:.1f}"}, how, [], src[0], src[1])


def modern(O, put, st):
    ix = collections.defaultdict(set)
    for r in NOW.values():
        for n in names(r) | set(ALSO.get(r["nis"], [])): ix[n].add(r["nis"])
    for y in range(2000, 2005):
        seen = {}
        for lang in "FN":
            pdf = next(p for p in O if p.startswith(f"S321.A1{lang}") and f"_{y}_A" in p); order = []; arr = None
            for page, name, a, b, _ in O[pdf]:
                if a[0] == 1 or b is None: continue
                assert abs(a[8] / a[0] - b[0]) <= .51, (y, name)
                f = fold(name); c = ix.get(f) or ix.get(fold(re.sub(r"\(.*", "", name))); agg = re.match(r"(?i)(arr|prov|r[ée]g|gew|belg|communaut|duits|vlaams|waals|het rijk|royaume)", name.strip()) and not ix.get(f)
                order.append((page, name, a, b, None if agg else c))
            assert sum(c is not None for *_, c in order) >= 589, (y, lang)
            # a name that exists twice (Saint-Nicolas, Nijvel's Perwez ...) belongs to the arrondissement of the lines around it
            for k, (page, name, a, b, c) in enumerate(order):
                if c is None: key = ("larger", int(a[0]), int(a[8]))
                else:
                    if len(c) > 1:
                        around = collections.Counter(next(iter(q[4]))[:2] for q in order[max(0, k - 4):k + 5] if q[4] and len(q[4]) == 1); c = {n for n in c if n[:2] == around.most_common(1)[0][0]}
                    assert len(c) == 1, (y, name, c); key = ("town", next(iter(c)))
                v = (int(a[0]), int(a[8]), int(a[7]), *b[:4])
                if lang == "F": assert key not in seen or c is None, (y, name); seen[key] = (v, pdf, page)
                else: assert seen[key][0] == v, (y, name)
        towns = {k[1]: v for k, v in seen.items() if k[0] == "town"}; assert set(towns) == set(NOW), (y, set(NOW) ^ set(towns)); larger = {k[1:]: v for k, v in seen.items() if k[0] == "larger"}
        def row(v): n, i, p, avg, med, dif, coef = v; ok = abs(dif / med * 100 - coef) <= .012; return {"declarations": n, "total_income": i, "average_per_declaration": int(avg), "median": int(med) if ok else None, "average_per_inhabitant": round(i / p), "interquartile_difference": int(dif) if ok else None, "interquartile_coefficient": f"{coef:.2f}" if ok else None}
        total = next(d for d, q in larger if abs(q - sum(v[0][1] for v in towns.values())) <= 60); twice = sum(v[0][0] for v in towns.values()) - total; assert twice in (0, towns["73028"][0][0]), (y, twice)
        for n, (v, pdf, page) in towns.items():
            put(y, "since the mergers of 1977", "municipality", n, NOW[n]["nl"], NOW[n]["fr"], arrname(n[:2])[0], "EUR", row(v), "column+average+spread", ["the printed declarations include those of Herstappe, its income does not"] if n == "73083" and twice else [], pdf, page); st[y, False]["published"] += 7; st[y, False]["towns"] += 1
        for kind, nis, nl, fr, test in [g for g in GROUP if g[1] != "20000"] + [("arrondissement", a + "000", *arrname(a), lambda q, a=a: q == a) for a in sorted({n[:2] for n in towns})]:
            n = sum(v[0][0] for k, v in towns.items() if test(k[:2])); i = sum(v[0][1] for k, v in towns.items() if test(k[:2])); hit = [v for (d, q), v in larger.items() if n - d in (0, twice if test("73") else 0) and abs(q - i) <= 60]
            assert hit, (y, nis, n, i); (v, pdf, page) = hit[0]; put(y, "since the mergers of 1977", kind, nis, nl, fr, nl if kind == "arrondissement" else "", "EUR", row(v), "column+average" if kind == "arrondissement" else "printed total", [], pdf, page)


def main():
    S, rowsdir, O, out = json.load(open(sys.argv[1])), sys.argv[2], json.load(open(sys.argv[3], encoding="utf-8")), Path(sys.argv[4]); out.mkdir(parents=True, exist_ok=True); table = []; st = collections.defaultdict(collections.Counter)
    def put(y, edition, kind, nis, nl, fr, arr, cur, v, basis, notes, pdf, page): table.append([y, edition, kind, nis, nl, fr, arr, cur, *("" if v[k] is None else v[k] for k in OUT), basis, "; ".join(notes), pdf, page])
    scans(S, rowsdir, put, st); modern(O, put, st)
    order = ["country", "region", "province", "arrondissement", "municipality"]; table.sort(key=lambda r: (r[0], order.index(r[2]), r[3] or "99999", r[4], r[1])); assert len({(r[0], r[1], r[2], r[3] or r[4] + r[6]) for r in table}) == len(table)
    with open(out / f"{NAME}.csv", "w", newline="", encoding="utf-8") as f:
        w = csv.writer(f, lineterminator="\n"); w.writerow(["income_year", "municipal_map", "area_type", "area_nis", "area_nl", "area_fr", "arrondissement", "currency", *OUT, "basis", "note", "source_pdf", "source_page"]); w.writerows(table)
    src = sorted({r[-2] for r in table} - {""}); areas = {}
    for r in table: areas.setdefault((r[2], r[3], "" if r[3] else r[6], "" if r[3] else r[4]), []).append(r)
    num = lambda v: None if v == "" else float(v) if isinstance(v, str) else v
    json.dump({"version": VERSION, "source_base": BASE, "sources": src, "columns": OUT, "areas": [[k[0], k[1], v[-1][4], v[-1][5], v[-1][6] if k[0] == "municipality" else "", [[r[0], *map(num, r[8:15]), src.index(r[-2]) if r[-2] else None, r[-1] or None, int(r[1].startswith("before")), *([r[-3]] if r[-3] else [])] for r in v]] for k, v in areas.items()]},
              open(out / f"{NAME}.json", "w", encoding="utf-8", newline="\n"), ensure_ascii=False, separators=(",", ":"))
    for k, c in sorted(st.items()): print(*k, dict(c))
    print("rows", len(table), "areas", len(areas), "sources", len(src))


if __name__ == "__main__": main()
