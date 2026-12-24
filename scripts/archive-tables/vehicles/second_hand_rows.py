"""Second-hand vehicles by make and province, S740.A6 2000-2004 (scans), step 1: words of all OCR passes to printed rows.

A table runs over two facing pages (Brussels and Flanders left, Wallonia and the country right) and is printed in a French and a
Dutch volume. All four pages carry the same labels, so rows are joined by their labels, and every cell keeps the readings of all passes.
usage: python second_hand_rows.py OUT.json WORDS_DIR...
"""
import collections, difflib, glob, gzip, json, re, sys, unicodedata
from multiprocessing import Pool
from pathlib import Path
from makes import YEAR, density, slope, value, words
from grids_second_hand import SPAN

GRID = json.load(open(Path(__file__).with_name("grids-second-hand.json")))
plain = lambda s: re.sub(r"\s+", " ", re.sub(r"[^A-Z0-9 .&/+-]", " ", unicodedata.normalize("NFD", s).encode("ascii", "ignore").decode().upper())).strip(" .-")
key = lambda s: re.sub(r"[^A-Z0-9]", "", s)
like = lambda a, b: difflib.SequenceMatcher(None, a, b, autojunk=False).ratio()


def table(title):
    """number of the table from its title, 1 cars, 2 buses, 3 goods vehicles, 4 road tractors, 5 farm tractors"""
    t = plain(title)
    for k, p in ((5, r"AGRICOLES|LANDBOUW"), (2, r"AUTOBUS|AUTOCAR"), (4, r"TRACTEURS|TREKKERS"), (3, r"CAMIONS|VRACHT|GOEDEREN"), (1, r"VOITURES|PERSONENAUTO|WAGENS")):
        if re.search(p, t): return k


def page(job):
    pdf, n, passes = job; *edge, dw, _ = GRID[pdf][str(n)]; whole = [p for p in passes if not p["strips"]]
    s = slope(words(whole)); low = lambda w: (w[0], w[1], w[2] - s * w[0], *w[3:])
    head = " ".join(w[4] for w in sorted(words(whole), key=lambda w: (w[6], round(w[2], 2), w[0])) if w[2] < .16); figs = []; labs = []
    for k, p in enumerate(passes):
        ws = [low(w) for w in words([p])]; ws = [w for w in ws if .19 < w[2] < .975]; L = []
        for w in ws:
            c = next((c for c in range(7) if edge[c] - .066 < (w[0] + w[1]) / 2 < edge[c] + .006), None)
            if c is None: labs += [(k, w)] if not p["strips"] and w[1] < edge[0] - .03 and re.search(r"\w", w[4]) else []; continue
            v = value(w[4])
            if v: L.append((c, w, v))
        L.sort(key=lambda q: (q[0], q[1][2])); g = []
        for c, w, v in L:
            if g and g[-1][0] == c and w[2] - g[-1][1] < .004: g[-1][2].append((w[0], w[1], v))
            else: g.append([c, w[2], [(w[0], w[1], v)]])
        for c, h, q in g:
            q.sort(); t = "".join(v for _, _, v in q)
            if abs(q[-1][1] - edge[c]) < .02: figs.append((h, c, t.lstrip("0") or "0", k))
    hs = [w[2] for _, w in labs] + [f[0] for f in figs]; rows = [h for h, _ in density(hs, .0014, .0003, 1.6)]
    if not rows: return pdf, n, None, []
    at = lambda h: min(range(len(rows)), key=lambda r: abs(rows[r] - h)); names = [collections.defaultdict(list) for _ in rows]; cells = [[{} for _ in range(7)] for _ in rows]
    for k, w in labs:
        r = at(w[2])
        if abs(rows[r] - w[2]) < .0042: names[r][k].append((w[0], w[4]))
    for h, c, t, k in figs:
        r = at(h)
        if abs(rows[r] - h) < .0042: cells[r][c][k] = t
    out = []
    for h, nm, ce in zip(rows, names, cells):
        t = [x for x in (plain(" ".join(b for _, b in sorted(v))) for v in nm.values()) if x]
        out.append([round(h, 4), t, [dict(collections.Counter([*c.values(), *[""] * (len(passes) - len(c))])) for c in ce], min((x for v in nm.values() for x, _ in v), default=None)])
    return pdf, n, table(head), out


def reading(t):
    """most typical spelling"""
    c = collections.Counter(t)
    return max(c, key=lambda a: (sum(like(a, b) * m for b, m in c.items()), c[a])) if c else ""


def pair(a, b):
    """rows of two pages with the same labels, in the same order: [(i or None, j or None)]"""
    A = [key(reading(r[1])) for r in a]; B = [key(reading(r[1])) for r in b]; W = {}
    def word(x):
        return "TOTAL" if re.match(r"TOTA+L$|^TOTAA|^TOT.L$", x) else "GRANDTOTAL" if re.search(r"GENERAL|ALGEMEEN", x) else "AUTRES" if re.match(r"AUTRES|ANDERE", x) else x
    A = [word(x) for x in A]; B = [word(x) for x in B]; n, m = len(A), len(B); S = [[0] * (m + 1) for _ in range(n + 1)]
    da = [r[0] - a[0][0] for r in a]; db = [r[0] - b[0][0] for r in b]
    sim = lambda i, j: (like(A[i], B[j]) if A[i] and B[j] else .45) - .2 - (0 if abs(da[i] - db[j]) < .012 else .25)
    for i in range(n - 1, -1, -1):
        for j in range(m - 1, -1, -1):
            if abs(da[i] - db[j]) > .06: S[i][j] = max(S[i + 1][j], S[i][j + 1]); continue
            W[i, j] = sim(i, j); S[i][j] = max(S[i + 1][j + 1] + W[i, j], S[i + 1][j], S[i][j + 1])
    i = j = 0; out = []
    while i < n or j < m:
        if i < n and j < m and (i, j) in W and S[i][j] == S[i + 1][j + 1] + W[i, j]: out.append((i, j)); i += 1; j += 1
        elif i < n and (j == m or S[i][j] == S[i + 1][j]): out.append((i, None)); i += 1
        else: out.append((None, j)); j += 1
    return out


def add(a, b): return [{k: x.get(k, 0) + y.get(k, 0) for k in {*x, *y}} for x, y in zip(a, b)]


def merge(a, b, side):
    """side = 0: the same page in the other language, readings are added; side = 1: the facing page, columns are appended"""
    out = []; w = len(a[0][2]) if a else 7
    for i, j in pair(a, b):
        x, y = a[i] if i is not None else None, b[j] if j is not None else None; e = [{} for _ in range(7)]
        cells = add(x[2] if x else [{} for _ in range(w)], y[2] if y else [{} for _ in range(w)]) if not side else [*(x[2] if x else e), *(y[2] if y else e)]
        out.append([(x or y)[0] - (0 if x else b[0][0] - a[0][0]), (x[1] if x else []) + (y[1] if y else []), cells, (x or y)[3]])
    out.sort(key=lambda r: r[0]); return out


def load(f):
    d = json.load(gzip.open(f))
    if d["pdf"] not in GRID: return []
    return [((d["pdf"], p["page"]), {**p, "strips": "slope" in p}) for p in d["pages"] if str(p["page"]) in GRID[d["pdf"]]]


def spread(job):
    y, n, four = job; F, FR, N, NR = four; lone = []
    L, R = (merge(F, N, 0), merge(FR, NR, 0))
    return y, n, merge(L, R, 1)


def main():
    fs = [f for a in sys.argv[2:] for f in glob.glob(a + "/**/S740.A6*200[0-4]*.json.gz", recursive=True)]; by = collections.defaultdict(list)
    with Pool(8) as pool:
        for part in pool.imap_unordered(load, fs, chunksize=2):
            for k, p in part: by[k].append(p)
        P = {(pdf, n): (t, r) for pdf, n, t, r in pool.imap_unordered(page, [(a, b, ps) for (a, b), ps in by.items()], chunksize=4)}
        jobs = []; tables = {}
        for y, (a, b) in SPAN.items():
            f, d = (next(p for p in GRID if YEAR(p) == y and p[7] == l) for l in "FN"); last = 1
            for n in range(a, b + 1, 2):
                q = [P[p, k] for p in (f, d) for k in (n, n + 1)]; t = collections.Counter(x[0] for x in q if x[0]).most_common(1)[0][0]
                if len({x[0] for x in q}) > 1 or t < last or len({len(x[1]) for x in q}) > 1: print(y, n, "tables", [x[0] for x in q], "rows", [len(x[1]) for x in q])
                last = t; tables[y, n] = t; jobs.append((y, n, [x[1] for x in q]))
        res = pool.map(spread, jobs, chunksize=2)
    json.dump([[y, tables[y, n], n, r] for y, n, r in res], open(sys.argv[1], "w"), separators=(",", ":"))
    print(len(res), "double pages", sum(len(r) for *_, r in res), "rows; passes per page", collections.Counter(len(p) for p in by.values()))


if __name__ == "__main__": main()
