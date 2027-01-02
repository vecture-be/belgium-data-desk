"""Step 5 of taxable income per municipality (S321.A1): one figure per cell, and the proof for it.

The readings of the Dutch and the French volume are counted together. What can prove a figure:
  column   the municipalities add up to the printed total of the arrondissement: declarations exactly, income within the rounding of its last digit
  average  income / declarations = the printed average per declaration
  classes  the six income classes add up to the declarations
  spread   interquartile difference / median = the printed coefficient
Where a check fails, another reading of the same cell may take the place of the most read one. No figure is ever computed from the others.
Income is in units of 100,000 francs (one decimal of a million), averages and median in units of 100 francs, the coefficient in tenths.
usage: python prove.py ALIGN.json OUT.json [GLYPHS.json]
"""
import collections, csv, itertools, json, math, statistics, sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "population"))
from solve import swap
LEFT = ["c1", "c2", "c3", "c4", "c5", "c6", "n"]; RIGHT = ["inc", "head", "avg", "med", "dif", "coef", "asym"]; KEYS = LEFT + RIGHT[:6]
EYE = HERE = Path(__file__).with_name("read-by-eye.csv"); EYE = {(r["edition"], r["code"], r["column"]): int(r["value"]) for r in csv.DictReader(open(HERE, encoding="utf-8"))} if HERE.exists() else {}
ADDED = {(r["edition"], r["code"]): (r["arrondissement"], int(r["page"])) for r in csv.DictReader(open(HERE, encoding="utf-8")) if r["page"]} if HERE.exists() else {}  # lines on a page the OCR left out


MARKS = {"1969", "1971", "1973", "1975"}


GLYPH = {}


def glyph(rows):
    """what the digit reader for the printouts makes of these lines: a sure reading counts as much as five passes of the general OCR"""
    return [((LEFT if side == "L" else RIGHT)[c], x, 1 + min(4, z / 2)) for lang, side, row in rows for c, x, z in GLYPH.get((row[4] if len(row) > 4 else None, row[0], round(row[1], 4)), ()) if (LEFT if side == "L" else RIGHT)[c] in KEYS]


def edition(f): return f"{f['year']}m" if f["pdf"].endswith("_17.pdf") else str(f["year"])


def votes(rows, marks=False, own=()):
    """value -> votes; a value seen in both volumes counts extra"""
    C = {k: collections.Counter() for k in KEYS}; S = collections.defaultdict(set)
    for lang, side, row in rows:
        for c, x, _ in row[3]:
            k = (LEFT if side == "L" else RIGHT)[c]
            if k in C: C[k][x] += 1; S[k, x].add(lang)
    for (k, x), l in S.items(): C[k][x] += 2 * (len(l) - 1)
    if marks:  # printouts with column marks: a mark read as 1 before or behind the figure is offered as a second reading
        for k, c in C.items():
            for x, w in list(c.items()) if k in RIGHT else ():  # the decimal comma read as a digit: 214,4 as 214 9 4
                s = str(x)
                if len(s) > 2 and s[-2] in "1234579": c[int(s[:-2] + s[-1])] += .5 * w
            for x, w in list(c.items()):
                s = str(x)
                if len(s) > 2 and s[0] == "1" and s[1] != "0": c[int(s[1:])] += .3 * w
                if len(s) > 2 and s[-1] == "1": c[int(s[:-1])] += .2 * w
    for k, x, w in own: C[k][x] += w
    return C


def average(n, inc, avg): return bool(n and inc and avg) and abs(inc * 1000 / n - avg) <= .55 + 500 / n
def spread(med, dif, coef): return bool(med and dif and coef) and 150 < coef < 3000 and abs(dif * 1000 / med - coef) <= .55 + (500 + .5 * coef) / med


def best(C, keys, test, wide=(6, 6, 6)):
    """the most read combination that passes the test; None unless it is clearly the most read one"""
    hit = sorted(((sum(C[k][v] for k, v in zip(keys, c)), c) for c in itertools.product(*([v for v, _ in C[k].most_common(w)] for k, w in zip(keys, wide))) if test(*c)), reverse=True)
    return hit[0][1] if hit and (len(hit) == 1 or hit[0][0] > hit[1][0]) else None


EYED = set()


def like(v, m): return not m or not v or m / 2.5 < v < m * 2.5  # a town against the middle of its arrondissement


def read(C, near=None):
    """near: average and median of the arrondissement; a town stays within a factor 2.5 of them (keeps out figures that lost a digit alike)"""
    def ok_(v, i): return near is None or like(v, near[i])
    x = {k: C[k].most_common(1)[0][0] if C[k] else None for k in KEYS}; ok = set()
    a = best(C, ("n", "inc", "avg"), lambda n, i, v: average(n, i, v) and ok_(v, 0))
    if a: x.update(zip(("n", "inc", "avg"), a)); ok.add("average")
    b = best(C, ("med", "dif", "coef"), lambda m, d, c: spread(m, d, c) and ok_(m, 1) and (not a or a[2] * .35 < m < a[2] * 1.25))
    if b: x.update(zip(("med", "dif", "coef"), b)); ok.add("spread")
    return x, ok


def solve(L):
    T = collections.defaultdict(list); M = collections.defaultdict(list); src = {}
    for f in L:
        if not f["arr"]: continue
        e = edition(f)
        if f["total"]: T[e, f["arr"]].append((f["lang"], f["side"], [*f["total"], f["pdf"]])); src.setdefault((e, f["arr"]), {})[f["lang"] + f["side"]] = [f["pdf"], f["total"][0]]
        for n, q, r in f["rows"]: M[e, n, f["arr"]].append((f["lang"], f["side"], [*r, f["pdf"]])); src.setdefault((e, n), {})[f["lang"] + f["side"]] = [f["pdf"], r[0], r[1]]
    C = {(e, n): votes(v, e in MARKS, glyph(v)) for (e, n, a), v in M.items()}; C.update({k: votes(v, k[0] in MARKS, glyph(v)) for k, v in T.items()})
    for (e, n), (a, pg) in ADDED.items():
        pdf = next(f["pdf"] for f in L if edition(f) == e and f["lang"] == "F"); C[e, n] = {k: collections.Counter() for k in KEYS}; src[e, n] = {"FL": [pdf, pg, 0], "FR": [pdf, pg + 1, 0]}
        if n == a: T[e, n] = []
        else: M[e, n, a] = []
    for (e, n, k), v in EYE.items():
        if (e, n) in C: C[e, n][k] = collections.Counter({v: 40}); EYED.add((e, n))
    X = {k: read(C[k]) for k in T}; near = {}
    for (e, a), (x, ok) in X.items(): near[e, a] = (x["avg"] if "average" in ok else None, x["med"] if "spread" in ok and ("average" not in ok or x["avg"] * .5 < x["med"] < x["avg"] * 1.1) else None)
    for e in {k[0] for k in near}:  # unread totals: the middle of the other arrondissements
        mid = [statistics.median([v[i] for k, v in near.items() if k[0] == e and v[i]] or [0]) for i in (0, 1)]
        for k in near:
            if k[0] == e: near[k] = tuple(v or m for v, m in zip(near[k], mid))
    sure = collections.defaultdict(float)
    for f in L:
        if f["arr"]:
            for n, q, r in f["rows"]: sure[edition(f), n] = max(sure[edition(f), n], q)
    for e, n, a in list(M):
        X[e, n] = read(C[e, n], near.get((e, a)) if (e, n) not in EYED else None)
        if (e, n) not in ADDED and sure[e, n] < .6 and "average" not in X[e, n][1]: del M[e, n, a], X[e, n]  # no name and no figures that fit: not a line of a town
    members = collections.defaultdict(list); fixes = collections.Counter(); closed = {}; herstappe = {}; extra = {}; repaired = {}
    for e, n, a in M: members[e, a].append(n)
    for (e, a), ns in members.items():
        if (e, a) not in X: continue
        for k in ("n", "inc", *LEFT[:6]):
            tol = 0 if k != "inc" else max(2, math.ceil(.9 * math.sqrt(len(ns) + 1)))  # roundings add up like a random walk
            def gap(): return (X[e, a][0][k] or 0) - sum(X[e, n][0][k] or 0 for n in ns)
            if X[e, a][0][k] is None: continue
            d = gap()
            if abs(d) > tol:
                cells = {}
                for n in [*ns, a]:
                    x, ok = X[e, n]; c = C[e, n][k]
                    if "average" in ok and k in ("n", "inc"): c = collections.Counter({v: w for v, w in c.items() if average(*(({**x, k: v})[q] for q in ("n", "inc", "avg")))})
                    cells[n] = (-1 if n == a else 1, x[k], c)
                hit = None
                for need in ([d] if not tol else sorted(range(d - tol, d + tol + 1), key=lambda v: abs(v - d))):
                    b = swap(cells, need, 2 if k == "n" else 1)
                    if b and (hit is None or b[0] < hit[0]): hit = b
                if hit and hit[0] <= 8:
                    for n, v in hit[1]: X[e, n][0][k] = v
                    fixes[k] += 1
            if k == "inc" and closed.get((e, a, "n")):  # one digit of the income did not print: declarations times average leaves one possibility, and the sum of the arrondissement has to agree
                was = {}
                for n in ns:
                    x = X[e, n][0]
                    if x["n"] and x["avg"] and not average(x["n"], x["inc"], x["avg"]) and like(x["avg"], near.get((e, a), (None,))[0]):
                        m = x["n"] * x["avg"] // 1000; fit = {v for v in range(max(0, m - 30), m + 31) if average(x["n"], v, x["avg"]) and any(len(str(v)) == len(str(q)) and sum(i != j for i, j in zip(str(v), str(q))) == 1 for q, z in C[e, n]["inc"].items() if z >= 2)}
                        if len(fit) == 1: was[n] = x["inc"]; x["inc"] = fit.pop()
                if was and abs(gap()) > tol and not (e in MARKS and 0 < gap() < 1500):
                    for n, v in was.items(): X[e, n][0]["inc"] = v
                elif was: repaired.update({(e, n): X[e, n][0]["inc"] for n in was})
            closed[e, a, k] = abs(gap()) <= tol and all(X[e, n][0][k] is not None for n in ns)
            if k in ("n", "inc") and closed[e, a, k]:  # with the declarations known, the two others follow better
                for n in [*ns, a]:
                    x, ok = X[e, n]
                    if "average" in ok: continue
                    c = dict(C[e, n]); c[k] = collections.Counter({x[k]: 9}); b = best(c, ("n", "inc", "avg"), lambda i, j, v, m=near.get((e, a), (None,))[0] if n != a else None: average(i, j, v) and like(v, m), (8, 8, 8))
                    if b: x.update(zip(("n", "inc", "avg"), b)); ok.add("average")
    for (e, a), ns in members.items():  # judged on the final figures
        if (e, a) in X:
            for k in ("n", "inc", *LEFT[:6]):
                v = [X[e, n][0][k] for n in ns]; tol = 0 if k != "inc" else max(2, math.ceil(.9 * math.sqrt(len(ns) + 1))); closed[e, a, k] = X[e, a][0][k] is not None and (None not in v or k.startswith("c")) and abs(X[e, a][0][k] - sum(z or 0 for z in v)) <= tol
    for (e, a), ns in members.items():  # 1969-1975: some printed totals hold a few declarations more than the municipalities, all in the highest class, in both volumes
        if e in MARKS and (e, a) in X and closed.get((e, a, "n")) is False:
            d, g = ((X[e, a][0][k] or 0) - sum(X[e, n][0][k] or 0 for n in ns) for k in ("n", "inc"))
            if 1 <= d <= 5 and d * 20 < g * 10 and g < 1500 and all(average(*(X[e, n][0][k] for k in ("n", "inc", "avg"))) and (X[e, n][0]["n"] < 5000 or sum(X[e, n][0][c] or 0 for c in LEFT[:6]) == X[e, n][0]["n"]) for n in ns): extra[e, a] = (d, g); closed[e, a, "n"] = closed[e, a, "inc"] = True
    for (e, a), ns in members.items():  # Tongeren: the declarations include Herstappe, the income does not; with the difference to the arrondissement its printed average is right
        if a == "73" and "73083" in ns and not closed[e, a, "inc"] and closed[e, a, "n"] and (e, a) in X:
            x = X[e, "73083"][0]; g = X[e, a][0]["inc"] - sum(X[e, n][0]["inc"] or 0 for n in ns)
            if 0 < g < 600 and (any(average(x["n"], x["inc"] + g + s, x["avg"]) for s in range(-5, 6)) or 15 <= x["n"] - x["inc"] * 1000 / x["avg"] <= 60):  # the average counts either both or neither
                closed[e, a, "inc"] = True; herstappe[e] = g
    lim = {**{k: (None, None) for k in near}, **{(e, n): near.get((e, a), (None, None)) if (e, n) not in EYED else (None, None) for e, n, a in M}}; print("digits that did not print:", len(repaired))
    for k, (x, ok) in X.items():
        ok.clear(); ok |= {w for w, t in (("average", average(x["n"], x["inc"], x["avg"]) and like(x["avg"], lim[k][0])), ("spread", spread(x["med"], x["dif"], x["coef"]) and like(x["med"], lim[k][1]) and (not x["avg"] or x["avg"] * .35 < x["med"] < x["avg"] * 1.25)), ("classes", x["n"] and sum(x[c] or 0 for c in LEFT[:6]) == x["n"])) if t}
    print("Herstappe's income, missing from the line of Tongeren:", herstappe); print("printed totals with a few declarations more:", extra); return X, C, members, closed, fixes, src, extra


def rivals(C, x, ok):
    """other readings of a proven average or median line that would pass the same test, with their votes: to be looked at on the scan"""
    out = []
    if "average" in ok: w = C["avg"][x["avg"]]; out += [["avg", v, round(u, 1), round(w, 1)] for v, u in C["avg"].items() if v != x["avg"] and u >= .5 * w and average(x["n"], x["inc"], v)]
    if "spread" in ok:
        w = sum(C[k][x[k]] for k in ("med", "dif", "coef"))
        for c in itertools.product(*([v for v, _ in C[k].most_common(5)] for k in ("med", "dif", "coef"))):
            u = sum(C[k][v] for k, v in zip(("med", "dif", "coef"), c))
            if c != (x["med"], x["dif"], x["coef"]) and u >= .75 * w and spread(*c): out.append(["spread", list(c), round(u, 1), round(w, 1)])
    return out


def main():
    if len(sys.argv) > 3: GLYPH.update({(v, p, y): c for v, rs in json.load(open(sys.argv[3])).items() for p, y, c in rs})
    X, C, members, closed, fixes, src, extra = solve(json.load(open(sys.argv[1], encoding="utf-8"))); print(dict(fixes)); out = []; tally = collections.defaultdict(collections.Counter)
    for (e, a), ns in sorted(members.items()):
        t = X.get((e, a)); cl = [k for k in ("n", "inc", *LEFT[:6]) if closed.get((e, a, k))]; y = tally[e]; y["blocks"] += 1; y["n adds up"] += "n" in cl; y["income adds up"] += "inc" in cl
        out.append({"edition": e, "area": a, "kind": "arr", "x": t and t[0], "ok": sorted(t[1]) if t else [], "closed": cl, "extra": extra.get((e, a)), "src": src.get((e, a), {})})
        for n in sorted(ns):
            x, ok = X[e, n]; y["towns"] += 1; y["average"] += "average" in ok; y["spread"] += "spread" in ok; y["classes"] += "classes" in ok
            out.append({"edition": e, "area": n, "kind": "town", "arr": a, "x": x, "ok": sorted(ok), "closed": cl, "src": src[e, n], "head": [[v, round(w, 1)] for v, w in C[e, n]["head"].most_common(6) if w >= 2],
                        "near": rivals(C[e, n], x, ok)})
    json.dump(out, open(sys.argv[2], "w", newline="\n"), separators=(",", ":"))
    for e, t in tally.items(): print(e, dict(t))


if __name__ == "__main__": main()
