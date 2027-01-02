"""Step 1 of taxable income per municipality (S321.A1): table pages, their tilt and the column edges, from the ruled lines or printed column marks.

usage: python grids.py PDF_DIR PAGES.json OUT.json     PAGES.json: volume -> [[page, "L" or "R", ...], ...] as found in the first OCR
Left pages hold the declarations by income class and their total (7 columns), right pages income, averages, median, spread (7 columns).
Output: volume -> page -> [[8 edges as shares of the page width], tilt, "left" or "right"]
"""
import collections, json, statistics, sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path
import fitz, numpy as np
# the edges in a well printed volume: name column, seven figures / seven figures, name column (1000 = page width)
USUAL = {"L": [[66, 328, 418, 507, 597, 685, 773, 860, 953], [115, 390, 467, 543, 619, 697, 773, 851, 927]], "R": [[84, 194, 271, 351, 430, 508, 588, 667, 955], [76, 174, 243, 312, 380, 449, 517, 586, 883]]}  # second: volumes of 1979 and 1980


def rules(job):
    """tilt and the x positions of the vertical lines; for printouts without solid lines the best even row of printed marks"""
    f, i, side = job; p = fitz.open(f)[i]; p.set_cropbox(p.mediabox); s = 1000 / p.rect.width
    x = p.get_pixmap(matrix=fitz.Matrix(s, s), colorspace=fitz.csGRAY); ink = np.frombuffer(x.samples, np.uint8).reshape(x.height, x.stride)[:, :x.width] < 150; H, W = ink.shape
    c = np.vstack([np.zeros((1, W), int), np.cumsum(ink, 0)]); ys, xs = np.nonzero((c[22:] - c[:-22]) >= 21); solid = len(ys) > 900
    if not solid: ys, xs = np.nonzero(ink)
    best = None
    for t in np.arange(-.03, .0301, .0015):
        h = np.bincount(np.round(xs + t * (ys - H / 2)).astype(int).clip(0, W - 1), minlength=W).astype(float); q = float((h ** 2).sum())
        if best is None or q > best[0]: best = (q, t, h)
    _, t, h = best; h = np.convolve(h, np.ones(3), "same")
    if solid:
        out = []
        for k in np.argsort(-h):
            if h[k] < H * .1: break
            if all(abs(k - l) > 9 for l in out): out.append(int(k))
        return float(t), sorted(out), True
    sharp = np.maximum(0, h - .6 * np.convolve(h, np.ones(21), "same") / 7); top = None  # a mark stands alone: ink at the line, little beside it
    after = np.append(np.maximum.accumulate(h[::-1])[::-1], [0] * 20); before = np.maximum.accumulate(h)  # ink outside the table speaks against it
    for step in np.arange(74, 87, .5):
        for a in np.arange(4, 420, 1.):
            e = a + step * np.arange(8)
            if e[-1] > 992 or (side == "L") != (a > 250): continue
            v = np.array([sharp[max(0, int(k) - 2):int(k) + 3].max() for k in e]); q = np.minimum(v, np.median(v) * 1.5).sum() - .6 * (after[int(e[-1]) + 8] if side == "L" else before[max(0, int(a) - 8)])
            if top is None or q > top[0]: top = (q, e)
    return float(t), [float(k) for k in top[1]], False


def fit(tpl, L, low=.9, high=1.16):
    """the template on the lines of this page: offset and scale that put most edges on a line; the two outer lines are nearly always there"""
    best = (-1, 0, None); pairs = [(0, 8), (0, 7), (1, 8), (1, 7), (2, 8), (0, 6), (2, 7)]
    for i, j in pairs:
        for a in L:
            for b in L:
                if b - a < 300: continue
                s = (b - a) / (tpl[j] - tpl[i])
                if not low < s < high: continue
                e = [a + (t - tpl[i]) * s for t in tpl]; d = [min(abs(x - l) for l in L) for x in e]; k = sum(x <= 5 for x in d), -sum(min(x, 9) for x in d)
                if k > best[:2]: best = (*k, e)
    return best


def main():
    D = Path(sys.argv[1]); P = json.load(open(sys.argv[2])); jobs = []
    for n, like in {"S321.A1N_Fisc_stat_ink_1995_66.pdf": "1995_66", "S321.A1N_Fisc_stat_ink_1998_75.pdf": "1998_75", "S321.A1N_Fisc_stat_ink_1999_78.pdf": "1999_78"}.items(): P.setdefault(n, P[f"S321.A1F_Stat_fisc_rev_{like}.pdf"])  # over the size limit of the first OCR: same pages as the French edition
    for n, ps in sorted(P.items()):
        if int(n.split("_")[-2]) >= 2000: continue
        side = {p[0]: p[1] for p in ps}; right = [p for p in side if side[p] == "R" and side.get(p - 1, "L") == "L"]; odd = max((0, 1), key=lambda o: sum(p % 2 == o for p in right)); last = max(right)
        first = min(p for p in right if sum(q in side for q in range(p, p + 12)) >= 10) - 1 if int(n.split("_")[-2]) > 1978 else min(side) - min(side) % 2 * (odd == 1)
        jobs += [(n, p, "R" if p % 2 == odd else "L") for p in range(first, last + 1)]
    store = Path(sys.argv[3] + ".lines"); known = {(n, p): r for n, p, r in json.load(open(store))} if store.exists() else {}; todo = [j for j in jobs if j[:2] not in known]  # finding the lines is the slow part: once per page
    with ProcessPoolExecutor(6) as pool: known.update({j[:2]: r for j, r in zip(todo, pool.map(rules, [(str(D / n), p - 1, s) for n, p, s in todo], chunksize=12))})
    json.dump([[n, p, r] for (n, p), r in known.items()], open(store, "w")); R = [known[j[:2]] for j in jobs]
    out = {}; weak = collections.Counter()
    for n in sorted({j[0] for j in jobs}):
        for side in "LR":
            mine = [(p, r) for (m, p, s), r in zip(jobs, R) if m == n and s == side]; lined = [(p, r) for p, r in mine if r[2]]
            usual = max(USUAL[side], key=lambda u: sum(fit(u, r[1])[0] * 100 + fit(u, r[1])[1] for _, r in lined)) if lined else None; full = []
            for p, r in lined:
                k, _, e = fit(usual, r[1])
                if k == 9: full.append([min(r[1], key=lambda l: abs(l - x)) for x in e])
            wide = [(e[8] - e[0]) / (usual[8] - usual[0]) for k, _, e in (fit(usual, r[1]) for _, r in lined) if k >= 7]; size = statistics.median(wide) if wide else 1  # how large this volume is printed
            tpl = [statistics.median((l[k] - l[0]) / (l[8] - l[0]) for l in full) * (usual[8] - usual[0]) * size for k in range(9)] if len(full) >= 3 else usual and [(u - usual[0]) * size for u in usual]
            for p, (t, L, solid) in mine:
                if solid:
                    k, _, e = fit(tpl, L, .94, 1.06)
                    if k < 3: weak[n[7:-4]] += 1
                    if e is None: out.setdefault(n, {})[p] = [*out[n][p - 2][:1], 0, out[n][p - 2][2]]; print("grid of the page before", n, p); continue  # one stray line on a printout
                    e = e[1:] if side == "L" else e[:8]
                else: e = L
                out.setdefault(n, {})[p] = [[round(float(x) / 1000, 4) for x in e], round(t, 4), "left" if side == "L" else "right"]
    json.dump(out, open(sys.argv[3], "w", newline="\n"), separators=(",", ":")); print(len(out), "volumes", sum(map(len, out.values())), "pages; placed by the outer lines only:", dict(weak))


if __name__ == "__main__": main()
