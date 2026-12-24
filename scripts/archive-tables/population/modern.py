"""Steps 4 and 5 for the volumes of 1988-1991: movement on two facing pages, population by sex in a table of its own.

Every line is printed with its own sums: births - deaths = balance; moves inside Belgium + across the border = all moves; arrivals -
departures = balance; births + arrivals = entries; deaths + departures = exits; men + women = population. The population is printed
three times: in the movement, in the table by sex and, as the opening figure, in the volume of the next year.
usage: python modern.py ROWS.json 1987.csv OUT.json
"""
import collections, csv, difflib, itertools, json, re, sys, unicodedata
from pathlib import Path
import numpy as np
from scipy.optimize import linear_sum_assignment
HERE = Path(__file__).parent; sys.path.insert(0, str(HERE)); sys.path.insert(0, str(HERE.parent / "vehicles"))
from read_stock import ARR
YEARS = {"1990_01": 1988, "1991_01": 1989, "1992_01": 1990, "1992_03": 1991}
# columns: left page, right page, table by sex
P0, B, D, S1, II, OI, IE, OE, I, O, S2 = range(11); E, X, S, _, _, BACK, OFF, ADJ, P1, ACC, _ = range(11)
PROV = {"1": "Antwerpen|Anvers", "2": "Brabant|Brabant", "3": "West-Vlaanderen|Flandre occidentale", "4": "Oost-Vlaanderen|Flandre orientale", "5": "Henegouwen|Hainaut", "6": "Luik|Liège", "7": "Limburg|Limbourg", "8": "Luxemburg|Luxembourg", "9": "Namen|Namur"}


def fold(t):
    t = unicodedata.normalize("NFKD", t.lower()).encode("ascii", "ignore").decode(); t = re.sub(r"^\W*(arr|prov)\w*\W+(de |du |d')?", "", t)
    return re.sub(r"[^a-z]", "", re.sub(r"\b(ste|sainte|sint|saint|st|snt)\b[.\s-]*", "s", t))


def items(old):
    """code -> (names, population at the end of 1987)"""
    size = {}
    for r in old:
        if r["year"] == "1987" and r["population"]: size[r["area_nis"]] = int(r["population"])
    out = {}
    for r in csv.DictReader(open(HERE.parent / "vehicles" / "municipalities.csv", encoding="utf-8")): out[r["nis"]] = ({fold(t) for t in (r["nl"], r["fr"], re.sub(r"\(.*", "", r["nl"]), re.sub(r"\(.*", "", r["fr"]))}, size.get(r["nis"]))
    for a, t in ARR.items():
        if a + "000" in size: out[a + "000"] = ({fold(x) for x in t.split("|")} | ({"bruxellescapitale", "brusselhoofdstad"} if a == "21" else {"halvilvorde", "hallevilvoorde"} if a == "23" else set()), size[a + "000"])
    for p, t in PROV.items(): out[p + "0000"] = ({fold(x) for x in t.split("|")}, size[p + "0000"])
    out["01000"] = ({"leroyaume", "royaume", "hetrijk", "rijk"}, size["01000"]); return out


def counts(row, n):
    c = [collections.Counter() for _ in range(n)]
    for k, v, _ in row[3]: c[k][v] += 1
    return c


def assign(rows, IT, col, size):
    """code -> row, by name and size of the population"""
    codes = list(IT); rs = [r for r in rows if len({q[0] for q in r[3]}) >= 5]; C = np.full((len(rs), len(codes)), 3.)
    for i, r in enumerate(rs):
        P = {fold(re.sub(r"[\d.,]+", "", l)) for l in r[2]} | {fold(re.sub(r"\(.*", "", l)) for l in r[2]}; P = {p for p in P if len(p) > 1}; top = collections.Counter(q[1] for q in r[3] if q[0] == col).most_common(3)
        if not top: continue
        for j, k in enumerate(codes):
            names, s = IT[k]; s = size.get(k) or s
            if not s: continue
            d = min(abs(v / s - 1) for v, _ in top)
            if d > .25: continue  # the change to the National Register in 1988 moved a few places by 10 per cent
            q = max((1. if a == b else difflib.SequenceMatcher(None, a, b).ratio() for a in P for b in names), default=.3)
            C[i, j] = 1 - q + min(.7, d * 4)
    i, j = linear_sum_assignment(C); return {codes[b]: rs[a] for a, b in zip(i, j) if C[a, b] < .85}


def merge(a, b):  # the two languages print the same line; a value both show counts double
    return [collections.Counter({v: x[v] + y[v] + (2 if v in x and v in y else 0) for v in set(x) | set(y)}) for x, y in zip(a, b)]


def main():
    rows = json.load(open(sys.argv[1], encoding="utf-8")); old = list(csv.DictReader(open(sys.argv[2], encoding="utf-8-sig"))); IT = items(old); G = json.load(open(HERE / "grids-more.json"))
    size = {}; V = {}; src = {}
    for key, y in YEARS.items():
        end = collections.Counter()
        for pdf in (p for p in rows if key in p):
            by = collections.defaultdict(list)
            for r in rows[pdf]: by[G[pdf][str(r[0])][2]].append(r)
            for kind, col, n in (("left", P0, 11), ("right", P1, 11), ("sex", 8, 9)):
                M = assign(by[kind], IT, col, size); print(y, pdf[7], kind, len(M), "of", len(IT), "missing", [k for k in IT if k not in M][:12])
                for k, r in M.items():
                    c = counts(r, n); V[y, k, kind] = merge(V[y, k, kind], c) if (y, k, kind) in V else c; src.setdefault((y, k), {})[pdf[7] + kind] = [pdf, r[0]]
                    if kind != "left": end[k, c[col].most_common(1)[0][0]] += 1
        size = {k: v for (k, v), _ in sorted(end.items(), key=lambda t: t[1])}
    none = lambda n: [collections.Counter() for _ in range(n)]; out = {}
    for y in YEARS.values():
        for k in IT:
            L, R, X3 = V.get((y, k, "left"), none(11)), V.get((y, k, "right"), none(11)), V.get((y, k, "sex"), none(9)); nxt = V.get((y + 1, k, "left"), none(11))[P0]
            if not any(L) and not any(R): continue
            for c in (*L[1:], *R[:3]): c.setdefault(0, 0) if not c else None
            t = lambda c, n=5: c.most_common(n)
            nat = sorted(((p + q + 1.5 * L[S1][abs(b - d)], b, d) for b, p in t(L[B]) for d, q in t(L[D])), reverse=True)[:6]
            come = sorted(((p + q + 1.5 * L[I][a + b], a + b) for a, p in t(L[II]) for b, q in t(L[IE])), reverse=True)[:6]; go = sorted(((p + q + 1.5 * L[O][a + b], a + b) for a, p in t(L[OI]) for b, q in t(L[OE])), reverse=True)[:6]
            # the totals of the moves can also stand on their own, where a part of them was misread
            come += [(p, a) for a, p in t(L[I], 3)]; go += [(p, a) for a, p in t(L[O], 3)]
            best = sorted({(n + a + b + 1.5 * (L[S2][abs(i - o)] + R[E][bi + i] + R[X][de + o]), bi, de, i, o) for (n, bi, de), (a, i), (b, o) in itertools.product(nat, come, go)}, reverse=True)
            if best:
                _, bi, de, i, o = best[0]; seen = lambda c, v: c[v] >= 2
                p = {"births": seen(L[B], bi) + seen(R[E], bi + i) + seen(L[S1], abs(bi - de)), "deaths": seen(L[D], de) + seen(R[X], de + o) + seen(L[S1], abs(bi - de)),
                     "arrivals": seen(L[I], i) + seen(R[E], bi + i) + seen(L[S2], abs(i - o)), "departures": seen(L[O], o) + seen(R[X], de + o) + seen(L[S2], abs(i - o))}
            else: bi = de = i = o = None; p = dict.fromkeys(("births", "deaths", "arrivals", "departures"), 0)
            pop = sorted(((q + w + 1.5 * (X3[8][m + f] + R[P1][m + f] + nxt[m + f]), m, f) for m, q in t(X3[6]) for f, w in t(X3[7])), reverse=True)
            m = f = tot = None; pp = 0
            if pop: _, m, f = pop[0]; tot = m + f; pp = (X3[6][m] >= 2 and X3[7][f] >= 2) + (X3[8][tot] >= 2) + (R[P1][tot] >= 2) + (nxt[tot] >= 2)
            alone = (R[P1] + nxt).most_common(1)
            out[y, k] = {"x": {"population": tot, "population_male": m, "population_female": f, "births": bi, "deaths": de, "arrivals": i, "departures": o}, "p": {**p, "population": pp}, "other": alone[0][0] if alone else None}
    # the sums over the places
    K = ["population", "population_male", "population_female", "births", "deaths", "arrivals", "departures"]; closed = {}
    parts = {}
    for k in IT: parts.setdefault("01000" if k[1:] == "0000" else k[0] + "0000" if k[2:] == "000" and k != "01000" else None if k == "01000" else k[:2] + "000", []).append(k)
    for y in YEARS.values():
        n = collections.Counter()
        for g, ks in parts.items():
            if not g: continue
            for c in K:
                v = [out[y, k]["x"][c] if (y, k) in out else None for k in ks]; t = out[y, g]["x"][c] if (y, g) in out else None; ok = None not in v and sum(v) == t; closed[y, g, c] = ok; n["ok" if ok else "off"] += 1
                if not ok: print("  off", y, g, c, t, None if None in v else sum(v) - t if t is not None else None, [k for k, a in zip(ks, v) if a is None][:5], [(k, out[y, k]["x"][c]) for k in ks if (y, k) in out and out[y, k]["p"].get(c.split("_")[0], 0) < 3][:6])
        print(y, dict(n), "weak cells", sum(q < 2 for (yy, _), o in out.items() if yy == y for q in o["p"].values()), "of", sum(len(o["p"]) for (yy, _), o in out.items() if yy == y))
    json.dump({"rows": [{"year": y, "nis": k, **o, "src": src[y, k]} for (y, k), o in out.items()], "closed": [[*k, v] for k, v in closed.items()]}, open(sys.argv[3], "w"), separators=(",", ":"))


if __name__ == "__main__": main()
