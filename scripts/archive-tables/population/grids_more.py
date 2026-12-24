"""Step 1 for the other volumes: 1966-1970 (12 or 13 columns of figures) and 1988-1991 (movement on two facing pages, population by sex).

usage: python grids_more.py PDF_DIR OUT.json
Output as grids.json: volume -> page -> [column edges as shares of the width, tilt]; for 1988-1991 the kind of page is added.
"""
import json, sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path
import fitz, numpy as np

OLD = "S220.A7FN_Mouvement_pop_Loop_bevolking_%s.pdf"
# lines on a page 1000 wide, as they are on a typical page
T13 = [177, 235, 289, 344, 402, 457, 516, 576, 635, 700, 763, 839, 891]
VOLUMES = {OLD % "1966_01": ("old", 5, 73, [222, 270, 321, 375, 428, 486, 545, 600, 653, 707, 759, 824]), OLD % "1967_01": ("old", 5, 62, [244, 295, 350, 403, 455, 510, 563, 614, 680, 745, 809, 877]),
           OLD % "1968_01": ("old", 7, 64, [181, 235, 286, 337, 391, 443, 498, 554, 610, 671, 729, 800, 847]), OLD % "1969_01": ("old", 5, 62, T13), "S220.A7F_Mouvement_pop_1971_02.pdf": ("old", 5, 62, [198, 254, 307, 360, 416, 469, 526, 584, 642, 705, 765, 839, 887])}
LEFT, RIGHT, SEX = [58, 257] + [257 + 61.6 * k for k in range(1, 12)], [86 + 61.7 * k for k in range(12)] + [961], [48, 255] + [255 + 75.6 * k for k in range(1, 10)]
for v in ("1990_01", "1991_01", "1992_01", "1992_03"):
    for n in (f"S220.A7F_Mouvement_pop_{v}.pdf", f"S220.A7N_Loop_bevolking_{v}.pdf"): VOLUMES[n] = ("new", 2 if n == "S220.A7F_Mouvement_pop_1991_01.pdf" else 0)


def profile(job):
    """ink on the best tilted verticals: (tilt, share of the height that is a line, per position)"""
    f, i = job; p = fitz.open(f)[i]; p.set_cropbox(p.mediabox); s = 1000 / p.rect.width; x = p.get_pixmap(matrix=fitz.Matrix(s, s), colorspace=fitz.csGRAY)
    ink = np.frombuffer(x.samples, np.uint8).reshape(x.height, x.stride)[:, :x.width] < 190; H, W = ink.shape
    c = np.vstack([np.zeros((1, W), int), np.cumsum(ink, 0)]); ys, xs = np.nonzero((c[22:] - c[:-22]) >= 20); best = None
    for t in np.arange(-.03, .0301, .001):
        h = np.bincount(np.round(xs + t * (ys - H / 2)).astype(int).clip(0, W - 1), minlength=W); q = float((h.astype(float) ** 2).sum())
        if best is None or q > best[0]: best = (q, t, h)
    h = np.convolve(best[2], np.ones(3), "same") / H; return float(best[1]), h


def fit(tpl, h, reach, low, first):
    q = np.minimum(np.maximum.reduce([np.roll(h, d) for d in (-2, -1, 0, 1, 2)]), .3); best = (-1,)
    for s in np.arange(low, 1.071, .005):
        t = (np.array(tpl) - tpl[0]) * s + tpl[0]
        for o in range(-reach, reach + 1):
            e = np.round(t + o).astype(int)
            if e[0] < 0 or e[-1] > 999: continue
            v = float(q[e].sum()) - (float(q[max(0, e[0] - 80):max(1, e[0] - 15)].max()) if first else 0)  # a strong line left of the first column: one column too far
            if v > best[0]: best = (v, t + o, int((q[e] > .05).sum()))
    e = []
    for x in best[1]:  # onto the line itself
        a = max(0, int(round(x)) - 4); k = a + int(np.argmax(h[a:a + 9])); e.append(k if h[k] > .05 else x)
    return best, [float(x) for x in e]


def ruled(tpl, h):
    """the lines themselves, where a run of them has the proportions of the template"""
    L = []
    for k in np.argsort(-h):
        if h[k] < .1: break
        if all(abs(k - l) > 7 for l in L): L.append(int(k))
    L.sort(); w = np.diff(tpl); found = []
    for i in range(len(L) - len(tpl) + 1):
        d = np.diff(L[i:i + len(tpl)]); f = d.sum() / w.sum(); r = d / (w * f)
        if .65 < f < 1.1 and r.min() > .8 and r.max() < 1.25: found.append((float(np.abs(r - 1).sum()), L[i:i + len(tpl)]))
    return min(found)[1] if found else None


def main():
    D = Path(sys.argv[1]); jobs = []; kind = {}
    for n, v in VOLUMES.items():
        ps = [(p, "old", v[3]) for p in range(v[1], v[2] + 1)] if v[0] == "old" else [(p + v[1], "left" if p % 2 == 0 else "right", LEFT if p % 2 == 0 else RIGHT) for p in range(16, 38)] + [(p + v[1], "sex", SEX) for p in range(102, 114)]
        for p, k, t in ps: jobs.append((n, p, k, t))
    with ProcessPoolExecutor(12) as pool: found = list(pool.map(profile, [(str(D / n), p - 1) for n, p, *_ in jobs], chunksize=8))
    out = {}; weak = []
    for (n, p, k, t), (tilt, h) in zip(jobs, found):
        b, e = fit(t, h, 75, .87 if k == 'old' else .95, k == 'old' and len(t) + ('1967' in n) >= 13)
        if b[2] < len(t) - 1: weak.append((n[7], n[-11:-4], p, k, b[2], len(t)))
        if k == "old": e = [float(x) for x in ruled(t, h) or e]
        if k in ("left", "sex"): e = e[1:]
        if k == "right": e = e[:-1]
        if k == "old": e.append(min(985, e[-1] + (55 if len(t) == 13 else 75)))
        out.setdefault(n, {})[p] = [[round(x / 1000, 4) for x in e], round(tilt, 4)] + ([k] if k != "old" else [])
    print(len(jobs), "pages; fewer lines than expected:", weak); json.dump(out, open(sys.argv[2], "w", newline="\n"), separators=(",", ":"))


if __name__ == "__main__": main()
