"""New vehicles by country of origin and make, table 1 of the Statbel volumes S740.A6 (scans), step 1: words to printed rows.

All OCR passes of a page are laid over each other. A page gives its columns (right edges shared by all rows) and its rows
(heights where words line up); every cell keeps the readings of every pass. makes_solve.py turns rows into makes and settles them.
usage: python makes.py OUT.json.gz WORDS_DIR...
"""
import collections, glob, gzip, json, re, sys
from multiprocessing import Pool
from pathlib import Path

CATS = ["cars", "buses", "goods", "tractors", "farm_tractors", "total"]
# pages of table 1; until 1984 one row runs over two facing pages, the left one always even
SPAN = {1957: (6, 15), **{y: (8, 17) for y in range(1958, 1962)}, **{y: (8, 23) for y in range(1962, 1965)}, **{y: (6, 21) for y in range(1965, 1971)}, **{y: (8, 19) for y in range(1971, 1985)}, 1973: (4, 15), 1974: (6, 17),
        **{y: (8, 25) for y in range(1985, 1988)}, **{y: (9, 27) for y in range(1988, 1991)}, **{y: (9, 24) for y in range(1991, 1999)}, 1999: (9, 22), 2000: (14, 27), 2001: (13, 26), 2002: (12, 25),
        2003: (12, 30), 2004: (12, 31)}
YEAR = lambda f: int(re.search(r"_(\d{4})\.pdf", f)[1])
window = lambda y: list(range(max(1955, y - (2 if y == 1957 else 4 if y < 1988 else 9 if y < 2003 else 7)), y + 1))
kind = lambda y: "facing" if y < 1985 else "pairs" if y < 1988 else "single"
DASH = re.compile(r"^[-–—_=~.,:;'`‘’*•«»]+$")


def value(t):
    """'22' '22.247' '-' -> digits, '' for a printed dash, None for anything else"""
    if DASH.match(t): return ""
    s = re.sub(r"[.,:;'`‘’|\[\](){}!*_\-–—]", "", t).translate(str.maketrans("OoQDlIiSsBZzgq", "00001115582299"[:14]))
    return s if s.isdigit() else None


def words(passes):
    """words of all passes in shares of the page width/height: (x0, x1, y, height, text, conf, pass)"""
    out = []
    for k, p in enumerate(passes):
        for t, a, b, c, d, conf, *_ in p["words"]:
            for m in re.finditer(r"[^|\[\]]+", t):  # ruled lines read as | stick to figures
                w = (c - a) / max(len(t), 1); out.append((( a + w * m.start()) / p["w"], (a + w * m.end()) / p["w"], (b + d) / 2 / p["h"], (d - b) / p["h"], m[0], conf, k))
    return out


def slope(ws):
    """tilt of the page: the slope at which the heights of the words gather in the fewest rows"""
    best = (0, 0); W = [w for w in ws if re.search(r"\w", w[4])]
    for s in range(-24, 25):
        c = collections.Counter(round((w[2] - s / 1500 * w[0]) * 900) for w in W); q = sum(v * v for v in c.values())
        best = max(best, (q, -abs(s), s))
    return best[2] / 1500 if len(best) > 2 else 0


def peaks(vals, width, least):
    """centres of the groups in a list of numbers"""
    vals = sorted(vals); out = []; g = []
    for v in vals:
        if g and v - g[-1] > width: out.append(g); g = []
        g.append(v)
    if g: out.append(g)
    return [(sorted(g)[len(g) // 2], len(g)) for g in out if len(g) >= least]


def density(vals, sigma, step, least):
    """peaks of a smoothed histogram: [(position, weight)]"""
    if not vals: return []
    n = int(1.1 / step) + 1; h = [0.0] * n; r = int(3 * sigma / step) + 1; ker = [2.718281828 ** (-(i * step / sigma) ** 2 / 2) for i in range(-r, r + 1)]
    for v in vals:
        i = int(v / step)
        for j, w in enumerate(ker):
            if 0 <= i + j - r < n: h[i + j - r] += w
    return [(i * step, h[i]) for i in range(1, n - 1) if h[i] >= least and h[i] >= h[i - 1] and h[i] > h[i + 1]]


def figures(ws):
    """value words of one pass with the thousands joined to the rest: (right edge, left edge, height, digits)"""
    out = []; ws = sorted((w for w in ws if value(w[4]) is not None), key=lambda w: w[0]); used = set()
    for i, w in enumerate(ws):
        if i in used: continue
        t = value(w[4]); x1 = w[1]; d = max((w[1] - w[0]) / max(len(w[4]), 1), .004)
        if t:
            for j in range(i + 1, len(ws)):
                v = ws[j]; u = value(v[4])
                if v[0] - x1 > 1.25 * d: break
                if abs(v[2] - w[2]) < .004 and u and len(u) == 3 and v[0] - x1 > -.3 * d and len(t) <= 3: t += u; x1 = v[1]; used.add(j)
        out.append((x1, w[0], w[2], t))
    return out


def page(job):
    pdf, n, passes = job; y = YEAR(pdf); W = window(y); ws = words(passes); bad = lambda e: {"pdf": pdf, "page": n, "error": e}
    if len(ws) < 60: return bad("empty")
    s = slope(ws); ws = [(a, b, h - s * a, z, t, c, k) for a, b, h, z, t, c, k in ws]; np = len(passes)
    yr = [(w, int(m[0])) for w in ws if .03 < w[2] < .4 and (m := re.fullmatch(r"(19[5-9]\d|200[0-4])", re.sub(r"\W", "", w[4])))]
    if len(yr) >= 3:
        hy = max((w[2] for w, _ in yr), key=lambda h: len({round(w[0], 2) for w, _ in yr if abs(w[2] - h) < .006}))
        head = [((w[0] + w[1]) / 2, v) for w, v in yr if abs(w[2] - hy) < .012]; first = min(x for x, _ in head)
    else:  # years not read: the table starts where rows of figures start
        hs = density([f[2] for k in range(np) for f in figures([w for w in ws if w[6] == k and w[0] > .2])], .0016, .0004, 4.0 * np)
        if not hs: return bad("no rows")
        hy, head, first = hs[0][0] - .012, [], .25
    body = [w for w in ws if w[2] > hy + .008]; figs = []
    for k in range(np): figs += [f + (k,) for f in figures([w for w in body if w[6] == k])]
    # columns: right edges that many rows share
    width = {"facing": .055, "pairs": .075, "single": .07}[kind(y)]
    # the leftmost year may have been missed: labels end where figures stop being printed under each other
    edge = density([f[0] for f in figs if f[0] > .12], width * .13, .001, 0)
    top = sorted((h for _, h in edge), reverse=True)[:8]; ref = top[len(top) // 2] if top else 0
    cols = []; sure = head and min(head)[1] == W[0] and sum(abs(x - first) < .02 for x, _ in head) >= 2  # first year read by two passes
    for x, h in edge:
        if h < (.22 if x > .3 or sure else .45) * ref or sure and x < first - .012: continue
        if cols and x - cols[-1][0] < width * .55:
            if h > cols[-1][1]: cols[-1] = (x, h)
        else: cols.append((x, h))
    # rows: heights that figures of several columns share
    rows = density([f[2] for f in figs if any(abs(f[0] - x) < width * .3 for x, _ in cols)], .0016, .0004, 1.4 if y >= 2003 else max(2.0, .12 * np * len(cols)))
    lines = [h for h, _ in rows]; grid = [[collections.Counter() for _ in cols] for _ in lines]
    for x1, x0, h, t, k in figs:
        c = min(range(len(cols)), key=lambda c: abs(cols[c][0] - x1), default=None); r = min(range(len(lines)), key=lambda r: abs(lines[r] - h), default=None)
        if c is None or r is None or abs(cols[c][0] - x1) > width * .45 or abs(lines[r] - h) > .005: continue
        grid[r][c][t] += 1
    # labels: words left of the first column, also between the rows (names of countries)
    left = cols[0][0] - width * .72 if cols else first; lab = [w for w in body if (w[0] + w[1]) / 2 < left and w[1] < left + .03 and re.search(r"\w", w[4])]
    names = []; heights = [h for h, _ in density([w[2] for w in lab], .0016, .0004, 1.0 if np < 3 else 1.6)]
    # names can stand a little higher or lower than their figures: the shift that brings most names on a row
    off = max((d / 2000 for d in range(-15, 16)), key=lambda d: sum(max(0, 1 - min((abs(l - h - d) for l in lines), default=1) / .003) for h in heights) - 60 * abs(d))
    lab = [w[:2] + (w[2] + off,) + w[3:] for w in lab]
    for h in (h + off for h in heights):
        by = collections.defaultdict(list)
        for w in lab:
            if abs(w[2] - h) < .0045: by[w[6]].append(w)
        t = [" ".join(w[4] for w in sorted(v)) for v in by.values()]; r = min(range(len(lines)), key=lambda r: abs(lines[r] - h), default=None)
        names.append([round(h, 4), r if r is not None and abs(lines[r] - h) < .0048 else None, t])
    return {"pdf": pdf, "page": n, "slope": s, "head": hy, "years": sorted(head), "cols": [round(x, 4) for x, _ in cols], "rows": [round(h, 4) for h in lines],
            "grid": [[dict(c) for c in r] for r in grid], "names": names, "title": " ".join(w[4] for w in sorted((w for w in ws if w[2] < hy + .008), key=lambda w: (w[6], round(w[2], 2), w[0]))), "passes": np}


def _load(f):
    d = json.load(gzip.open(f)); y = YEAR(d["pdf"])
    return [((d["pdf"], p["page"]), p) for p in d["pages"] if SPAN[y][0] <= p["page"] <= SPAN[y][1]] if 1957 <= y <= 2004 else []


def read_all(dirs):
    fs = [f for a in dirs for f in glob.glob(a + "/**/S740.A6*.json.gz", recursive=True)]; by = collections.defaultdict(list)
    with Pool(8) as pool:
        for part in pool.imap(_load, sorted(fs), chunksize=4):
            for k, p in part: by[k].append(p)
        return [r for r in pool.imap(page, [(f, n, ps) for (f, n), ps in sorted(by.items())], chunksize=4) if r]
