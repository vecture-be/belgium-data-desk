"""Column positions of the tables of second-hand vehicles by make and province, S740.A6 2000-2004, from the first OCR pass.

Left pages: Brussels, five Flemish provinces, Flanders. Right pages: five Walloon provinces, Wallonia, the country. Always seven columns.
usage: python grids_second_hand.py WORDS_DIR OUT.json
"""
import collections, glob, gzip, json, statistics, sys
from makes import YEAR, density, figures, slope, words

SPAN = {2000: (126, 189), 2001: (135, 216), 2002: (142, 227), 2003: (212, 227), 2004: (246, 261)}


def edges(p):
    ws = words([p]); s = slope(ws); ws = [(a, b, h - s * a, *r) for a, b, h, *r in ws]
    f = [w for w in figures([w for w in ws if .2 < w[2] < .97 and w[0] > .3]) if w[3]]
    return s, f, [(x, h) for x, h in density([w[0] for w in f], .006, .001, 1.5)]


def grid(p, ref=None):
    """seven right edges, digit width, slope; ref = usual distances between the edges, for pages with empty columns"""
    s, f, e = edges(p); dw = statistics.median((w[0] - w[1]) / max(len(w[3]), 1) for w in f if len(w[3]) in (2, 3)) if f else .009; dw = max(dw, .0065)
    if ref is None:
        e = sorted(sorted(e, key=lambda q: -q[1])[:7]); x = [q[0] for q in e]
        return [*x, dw, s] if len(x) == 7 and all(.055 < b - a < .1 for a, b in zip(x, x[1:])) else None
    best = max((sum(max(0, 1 - min(abs(w[0] - o - r) for r in ref) / .012) for w in f) - abs(o) * 5, o) for o in (k / 1000 - ref[0] for k in range(330, 560)))
    return [*(best[1] + r for r in ref), dw, s]


def main():
    out = {}; info = collections.Counter()
    for f in sorted(glob.glob(sys.argv[1] + "/**/S740.A6*200[0-4].pdf.json.gz", recursive=True)):
        d = json.load(gzip.open(f)); y = YEAR(d["pdf"]); a, b = SPAN[y]; ps = {p["page"]: p for p in d["pages"] if a <= p["page"] <= b}; g = {n: grid(p) for n, p in ps.items()}
        for side in (0, 1):
            good = [v for n, v in g.items() if v and (n - a) % 2 == side]; ref = [statistics.median(v[k] - v[0] for v in good) for k in range(7)]
            r0 = statistics.median(v[0] for v in good); ref = [r + r0 for r in ref]
            for n in g:
                if (n - a) % 2 != side: continue
                if g[n] and max(abs((g[n][k] - g[n][0]) - (ref[k] - ref[0])) for k in range(7)) < .012: info[y, "own"] += 1
                else: g[n] = grid(ps[n], ref); info[y, "usual distances"] += 1; print(d["pdf"], n, [round(x, 3) for x in g[n]])
        out[d["pdf"]] = {str(n): [round(x, 5) for x in v] for n, v in sorted(g.items())}
    print(info, {k: len(v) for k, v in out.items()}); json.dump(out, open(sys.argv[2], "w"), separators=(",", ":"))


if __name__ == "__main__": main()
