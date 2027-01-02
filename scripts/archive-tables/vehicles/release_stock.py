"""Release gate and public files for the vehicle stock by municipality (output of build_stock.py).

A municipality row is published when its seven categories add up to its total and, in addition, one of these holds:
  closed     all municipalities of the arrondissement are read and add up to the printed arrondissement total in all eight columns
  two_pdfs   the Dutch and the French volume read the same row
Up to five unsettled municipalities of an arrondissement are settled together when one choice of readings fits both their row
totals and what is left of the arrondissement total in every column; at most two of a row's eight figures may come from the sums. When all municipalities are read and
do not add up, the whole arrondissement is withheld for that year.
usage: python release_stock.py BUILD.json ROWS.json OUT_DIR
"""
import collections, csv, itertools, json, sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).parent))
from build_stock import ALL, PREFIX, PROV, label_rows
from read_stock import ARR, COLS, FORMER

VERSION = "2027-01-02.5"
NAME = {r["nis"]: (r["nl"], r["fr"]) for r in csv.DictReader(open(Path(__file__).with_name("municipalities.csv"), encoding="utf-8"))}
NAME.update({"former:" + n: (n, n) for n in FORMER})
PNAME = {c: ((k.split("|") * 2)[0], (k.split("|") * 2)[1]) for k, c in PROV.items()}


def fill(rest, raw):
    """Unsettled municipalities: the one choice of actual readings whose columns give the rest and whose rows add up.

    Up to two figures per row may be unread: they then follow from the column (one unread in it) and are confirmed by the row."""
    ms = list(raw); cols = []
    if min(rest) < 0 or any(not raw[m] for m in ms): return None
    for i in range(8):
        opts = [[x for x, _ in collections.Counter(v[i] for *_, v in raw[m] if v[i] is not None).most_common(5)] for m in ms]
        good = [(c, ()) for c in itertools.product(*opts) if sum(c) == rest[i]] if all(opts) else []
        if not good:  # one reading in this column is wrong everywhere
            for k in range(len(ms)):
                if all(opts[j] for j in range(len(ms)) if j != k):
                    for c in itertools.product(*[o if j != k else [None] for j, o in enumerate(opts)]):
                        x = rest[i] - sum(q for q in c if q is not None)
                        if x >= 0: good.append((tuple(x if q is None else q for q in c), (k,)))
        if not good or len(good) > 60: return None
        cols.append(good)
    size = 1
    for g in cols: size *= len(g)
    if size > 300_000: return None
    sol = []
    for pick in itertools.product(*cols):
        if any(sum(pick[i][0][j] for i in range(7)) != pick[7][0][j] or not pick[7][0][j] for j in range(len(ms))): continue
        if any(sum(j in pick[i][1] for i in range(8)) > 2 for j in range(len(ms))): continue
        sol.append((sum(len(p[1]) for p in pick), pick))
        if len(sol) > 50: return None
    if not sol: return None
    low = min(n for n, _ in sol); sol = [p for n, p in sol if n == low]
    if len(sol) != 1: return None
    out = {}
    for j, m in enumerate(ms):
        v = [sol[0][i][0][j] for i in range(8)]
        _, pdf, pg = max((sum(p == q for p, q in zip(r, v)), pdf, pg) for pdf, pg, r in raw[m]); out[m] = (v, pdf, pg)
    return out


def main():
    build = json.load(open(sys.argv[1], encoding="utf-8")); D = json.load(open(sys.argv[2], encoding="utf-8")); out = Path(sys.argv[3])
    S = {(d["year"], d["code"]): d for d in build}
    for e in csv.DictReader(open(Path(__file__).with_name("read-by-eye.csv"), encoding="utf-8")):  # read on the scan by a person
        if e["series"] != "stock-1977-2005": continue
        a = e["nis"].endswith("000"); k = int(e["year"]), "arr:" + e["nis"][:2] if a else e["nis"]  # a town, or the printed total of an arrondissement
        d = S[k] = S.get(k) or {"year": k[0], "code": k[1], "pdfs": 1}
        d["v"] = [int(x) for x in e["values"].split()]; assert sum(d["v"][:7]) == d["v"][7] and (ARR[e["nis"][:2]].split("|")[0] if a else NAME[e["nis"]][0]) == e["name"], e
        d["pdfs"] = 2 if "both volumes" in e["why"] else len({x["pdf"] for x in D if x["year"] == d["year"] for p in x["pages"] for r in p["rows"] if len(r["v"]) == 8 and sum(p_ == q_ for p_, q_ in zip(r["v"], d["v"])) >= 7})  # volumes that print this row
        d["page"] = int(e["page"]); d["pdf"] = next(x["pdf"] for x in D if x["year"] == d["year"] and x["lang"] == "nl")
    raw = collections.defaultdict(list)
    for d in D:
        for code, page, y, v in label_rows(d): raw[(d["year"], code)].append((d["pdf"], page, v))
    years = sorted({y for y, _ in S}); pub = {}; held = []; fixed = []; stats = []
    for y in years:
        mem_all = [c for c in ALL if not c.startswith("former") or y < 1984]  # Antwerp's seven are still listed in August 1983
        closes = {}; clash = set()
        for a in ARR:
            t = S.get((y, "arr:" + a)); mem = [c for c in mem_all if PREFIX(c) == a]
            if not t: continue
            miss = [c for c in mem if (y, c) not in S]
            rest = [t["v"][i] - sum(S[(y, c)]["v"][i] for c in mem if c not in miss) for i in range(8)]
            if miss and len(miss) <= 5:
                got = fill(rest, {c: raw[(y, c)] for c in miss})
                for c, (v, pdf, pg) in (got or {}).items(): S[(y, c)] = {"year": y, "code": c, "v": v, "pdfs": 1, "pdf": pdf, "page": pg}
                if got: miss = []; rest = [0] * 8
            elif not miss and any(rest):  # one row settled on a wrong pair of readings: the only other reading that closes the sum
                fix = []
                for c in mem:
                    v = [p + q for p, q in zip(S[(y, c)]["v"], rest)]
                    if min(v) >= 0 and sum(v[:7]) == v[7] and all(any(r[i] == v[i] for *_, r in raw[(y, c)]) for i in range(8) if rest[i]): fix.append((c, v))
                if len(fix) == 1: S[(y, fix[0][0])]["v"] = fix[0][1]; rest = [0] * 8; fixed.append((y, a, fix[0][0]))
            closes[a] = not miss and not any(rest)
            if not miss and any(rest): held.append((y, a, rest)); clash.add(a)
        for c in mem_all:
            d = S.get((y, c))
            if not d: continue
            a = PREFIX(c)
            if d["v"] == S.get((y, "arr:" + a), {}).get("v"): held.append((y, c, "holds the arrondissement total")); continue
            basis = "closed" if closes.get(a) else "two_pdfs" if d["pdfs"] >= 2 and a not in clash else None
            if basis: pub[(y, c)] = (d, basis)
        arr = {a: S[(y, "arr:" + a)] for a in ARR if (y, "arr:" + a) in S}
        for a, d in arr.items():
            if closes.get(a) or (d["pdfs"] >= 2 and a not in clash): pub[(y, "arr:" + a)] = (d, "closed" if closes.get(a) else "two_pdfs")
        nat = S.get((y, "01000")); tot = [sum(d["v"][i] for d in arr.values()) for i in range(8)]
        if len(arr) == 43 and (nat is None or nat["v"] == tot):
            pub[(y, "01000")] = ({"v": tot, "pdf": (nat or {}).get("pdf", ""), "page": (nat or {}).get("page", ""), "pdfs": 2}, "printed" if nat else "sum_of_arrondissements")
        elif nat and len(arr) == 43: held.append((y, "01000", [p - q for p, q in zip(nat["v"], tot)]))
        stats.append((y, sum((y, c) in pub for c in mem_all), len(mem_all), sum(closes.values()), tot[0] if len(arr) == 43 else None))
    rows = []
    for (y, c), (d, basis) in pub.items():
        if c.startswith("arr:"): kind, nis, nl, fr = "arrondissement", c[4:] + "000", *(ARR[c[4:]].split("|") * 2)[:2]
        elif c == "01000": kind, nis, nl, fr = "country", c, "België", "Belgique"
        else: kind, nis, (nl, fr) = "municipality", "" if c.startswith("former") else c, NAME[c]
        rows.append([y, kind, nis, nl, fr, *d["v"], basis, d["pdf"], d["page"]])
    order = {"country": 0, "arrondissement": 1, "municipality": 2}
    rows.sort(key=lambda r: (r[0], order[r[1]], r[2] or "99999", r[3])); out.mkdir(parents=True, exist_ok=True)
    with open(out / "vehicle-stock-v1.csv", "w", newline="", encoding="utf-8") as f:
        w = csv.writer(f, lineterminator="\n")
        w.writerow(["year", "area_type", "area_nis", "area_nl", "area_fr", "passenger_cars", "buses_coaches", "goods_vehicles", "road_tractors", "agricultural_tractors",
                    "special_vehicles", "motorcycles", "total", "basis", "source_pdf", "source_page"]); w.writerows(rows)
    src = sorted({r[14] for r in rows if r[14]}); si = {s: i for i, s in enumerate(src)}; areas = {}
    for r in rows: areas.setdefault((r[1], r[2], r[3], r[4]), []).append([r[0], *r[5:13], {"closed": 0, "two_pdfs": 1, "printed": 0, "sum_of_arrondissements": 2}[r[13]], si.get(r[14], -1), r[15] or 0])
    json.dump({"version": VERSION, "source_base": "https://doc.statbel.fgov.be/publications/S740.A5/", "sources": src,
               "areas": [[*k, v] for k, v in sorted(areas.items(), key=lambda t: (order[t[0][0]], t[0][2]))]},
              open(out / "vehicle-stock-v1.json", "w", encoding="utf-8", newline="\n"), ensure_ascii=False, separators=(",", ":"))
    for s in stats: print(*s)
    print("rows", len(rows), "figures", len(rows) * 8, collections.Counter((r[1], r[13]) for r in rows)); print("contradictions", held, "settled by the arrondissement total", fixed)
    print({f.name: f.stat().st_size // 1024 for f in out.iterdir()})


if __name__ == "__main__":
    main()
