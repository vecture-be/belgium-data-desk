"""Step 1 of the population movement per municipality (S220.A7): pages of the table, their tilt and column edges, from the ruled lines.

usage: python grids.py PDF_DIR OUT.json      (volumes with the figures of 1971-1987)
"""
import json, statistics, sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path
import fitz, numpy as np

FR = ["1972_02", "1973_02", "1974_02", "1975_02", "1976_02", "1977_02", "1978_02", "1979_02", "1980_01", "1981_01", "1982_02", "1983_02", "1984_01", "1985_02", "1986_02", "1987_01", "1989_01"]
NAMES = [f"S220.A7F_Mouvement_pop_{v}.pdf" for v in FR] + [f"S220.A7N_Loop_bevolking_{v}.pdf" for v in FR if v != "1987_01"]


def rules(job):
    """tilt (sideways shift per unit of height) and the x positions of the long vertical lines, on a page 1000 wide"""
    f, i = job; p = fitz.open(f)[i]; p.set_cropbox(p.mediabox)  # the OCR job renders the whole sheet, not the crop box
    s = 1000 / p.rect.width; x = p.get_pixmap(matrix=fitz.Matrix(s, s), colorspace=fitz.csGRAY)
    ink = np.frombuffer(x.samples, np.uint8).reshape(x.height, x.stride)[:, :x.width] < 150; H, W = ink.shape
    c = np.vstack([np.zeros((1, W), int), np.cumsum(ink, 0)]); ys, xs = np.nonzero((c[22:] - c[:-22]) >= 21); best = None
    if len(ys) < 800: return None
    for t in np.arange(-.03, .0301, .001):
        h = np.bincount(np.round(xs + t * (ys - H / 2)).astype(int).clip(0, W - 1), minlength=W); q = float((h.astype(float) ** 2).sum())
        if best is None or q > best[0]: best = (q, t, h)
    h = np.convolve(best[2], np.ones(3), "same"); out = []
    for k in np.argsort(-h):
        if h[k] < H * .1: break
        if all(abs(k - l) > 7 for l in out): out.append(int(k))
    return float(best[1]), sorted(out)


def fit(tpl, L, usual):
    """offset and scale that put the volume's columns on the lines of this page"""
    best = (0, 0, 0, 1)
    for a in L:
        for j in (0, 1, 2):
            for s in (.985, .99, .995, 1, 1.005, 1.01, 1.015):
                if abs(a - tpl[j] * s - usual) > 30: continue  # never a whole column to the side
                e = [a + (t - tpl[j]) * s for t in tpl]; d = [min(abs(x - l) for l in L) for x in e]; n = sum(x <= 4 for x in d)
                if (n, -sum(min(x, 9) for x in d)) > best[:2]: best = (n, -sum(min(x, 9) for x in d), a - tpl[j] * s, s)
    return best


def main():
    D = Path(sys.argv[1]); jobs = [(str(D / n), i) for n in NAMES for i in range(len(fitz.open(D / n)))]
    with ProcessPoolExecutor(6) as pool: found = list(pool.map(rules, jobs, chunksize=8))
    R = {}
    for (f, i), r in zip(jobs, found): R.setdefault(Path(f).name, {})[i + 1] = r
    out = {}
    for n in NAMES:
        full = [r[1][:13] for r in R[n].values() if r and len(r[1]) in (13, 14)]
        usual = statistics.median(r[1][0] for r in R[n].values() if r and len(r[1]) in (13, 14)); good = [p for p, r in R[n].items() if r and len(r[1]) >= 13]
        tpl = [statistics.median(l[k] - l[0] for l in full) for k in range(13)]; out[n] = {}; weak = []
        for p, r in R[n].items():
            if not r or p < min(q for q in good if q > 4) or p > max(good): continue
            if n[8:].endswith("1989_01.pdf") and p > 27: continue
            e = [w - v for v, w in zip(r[1], r[1][1:13])]; q = [w - v for v, w in zip(tpl, tpl[1:])]; f = sum(e) / sum(q)
            if len(e) == 12 and len(r[1]) < 15 and all(.72 < v / (w * f) < 1.35 for v, w in zip(e, q)): e = r[1][:13]
            else:
                m, _, o, s = fit(tpl, r[1], usual)
                if m < 13: weak.append((p, m, len(r[1])))
                if m < 6: continue
                e = [o + t * s for t in tpl]
            e.append(e[-1] + (e[-1] - e[-2]) * 1.05)
            out[n][p] = [[round(x / 1000, 4) for x in e], round(r[0], 4)]
        print(n[8:-4], len(out[n]), "pages", min(out[n]), max(out[n]), "weak", weak)
    json.dump(out, open(sys.argv[2], "w", newline="\n"), separators=(",", ":"))


if __name__ == "__main__": main()
