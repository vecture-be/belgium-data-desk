"""Pages and column positions of the tables of cars by year of first registration and province, S740.A5 1974-2005, from the first OCR pass.

Table II A (all cars), II C (cars by fuel) and II D (station wagons by fuel). Until 1994 ten columns; from 1995 two pages side by side of seven columns.
usage: python grids_first_registration.py WORDS_DIR OUT.json
"""
import collections, glob, gzip, json, re, statistics, sys
from multiprocessing import Pool
from makes import density, figures, words

FUEL = re.compile(r"(?i)^(ess?ence|benzine|diesel|ga[zs]$|.?lectri|elektri)")


def pages(P, y):
    """{page: (table, number of the page within the table)}"""
    n = {k: sum(bool(FUEL.match(w[0])) for w in p["words"] if w[1] < p["w"] * .45) for k, p in P.items()}
    a = next(k for k in sorted(P) if k > 50 and n[k] >= 9 and n[k + 1] >= 9); long = 4 if y < 1982 else 3 if y < 1995 else 6
    sides = [a - 4, a - 3] if y > 1994 else [a - 3] if 1978 <= y <= 1981 else [a - 2]
    return {**{k: ("A", i) for i, k in enumerate(sides)}, **{a + i: ("CD"[i // long], i % long) for i in range(2 * long)}}


def slope(ws):
    """tilt of the page, at most one half per cent: the slope at which the heights of the words gather in the fewest rows"""
    W = [w for w in ws if re.search(r"\w", w[4])]
    return max((sum(v * v for v in collections.Counter(round((w[2] - s / 1500 * w[0]) * 900) for w in W).values()), -abs(s), s) for s in range(-8, 9))[2] / 1500


def grid(p, k, ref=None):
    ws = words([p]); s = slope(ws); ws = [(a, b, h - s * a, *r) for a, b, h, *r in ws]
    f = [w for w in figures([w for w in ws if .16 < w[2] < .95 and w[0] > .3]) if w[3]]; L = [w for w in f if len(w[3]) in (2, 3)]
    dw = max(statistics.median((w[0] - w[1]) / len(w[3]) for w in L), .0065) if L else .009
    if ref is None:
        e = sorted(sorted(((x, h) for x, h in density([w[0] for w in f], .004, .001, 1.5)), key=lambda q: -q[1])[:k]); x = [q[0] for q in e]
        return [*x, dw, s] if len(x) == k and all(.045 < b - a < .1 for a, b in zip(x, x[1:])) else None
    best = max((sum(max(0, 1 - min(abs(w[0] - o - r) for r in ref) / .01) for w in f) - abs(o) * 5, o) for o in (i / 1000 for i in range(-30, 31)))
    return [*(best[1] + r for r in ref), dw, s]


def volume(f):
    out = {}
    for y in [int(re.search(r"(\d{4})\.pdf", f)[1])]:
        d = json.load(gzip.open(f)); P = {int(p["page"]): p for p in d["pages"]}; where = pages(P, y); k = 10 if y < 1995 else 7; g = {n: grid(P[n], k) for n in where}
        for side in range(1 if y < 1995 else 2):
            ns = [n for n, (t, i) in where.items() if i % 2 == side or y < 1995]; good = [g[n] for n in ns if g[n]]
            if not good: print(d["pdf"], "no complete page", side); continue
            m = [statistics.median(v[c] - v[0] for v in good) for c in range(k)]; r0 = statistics.median(v[0] for v in good); good = [v for v in good if max(abs(v[c] - v[0] - m[c]) for c in range(k)) < .01 and abs(v[0] - r0) < .03]; n_own = 0
            for n in ns:
                if g[n] in good: n_own += 1
                else: g[n] = grid(P[n], k, [r0 + x for x in m])
            print(d["pdf"], min(where), "own", n_own, "of", len(ns), [round(r0 + x, 3) for x in m])
        if y < 1995:  # nine provinces at equal distances: an edge off that line is put back on it
            for n, v in g.items():
                step = statistics.median(b - a for a, b in zip(v[:8], v[1:9])); r0 = statistics.median(v[c] - c * step for c in range(9)); g[n] = [v[c] if c > 8 or abs(v[c] - r0 - c * step) < .006 else r0 + c * step for c in range(len(v))]
        out[d["pdf"]] = {str(n): [round(x, 5) for x in v] for n, v in sorted(g.items())}
    return out


def main():
    out = {}; fs = [f for f in sorted(glob.glob(sys.argv[1] + "/**/S740.A5[FN]_*.pdf.json.gz", recursive=True)) if int(re.search(r"(\d{4})\.pdf", f)[1]) > 1973]
    with Pool(8) as pool:
        for o in pool.imap(volume, fs, 1): out.update(o)
    json.dump(out, open(sys.argv[2], "w"), separators=(",", ":")); print(len(out), sum(map(len, out.values())))


if __name__ == "__main__": main()
