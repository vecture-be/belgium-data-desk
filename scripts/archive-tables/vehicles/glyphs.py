"""A small digit reader per volume, trained on that volume's own typeface.

Cells whose value the OCR passes agree on (or that the printed totals prove) give the examples. Pages are split in two halves:
each half is read by the model trained on the other half. Readings are one more vote for early.py, never a figure by themselves.
usage: [SLOTS=1] python glyphs.py EARLY.json PDF_DIR GRIDS.json OUT.json   (SLOTS: fixed letter spacing, for the typewriter volumes 1953-1962)
"""
import collections, json, os, sys
os.environ.update(OMP_NUM_THREADS="1", OPENBLAS_NUM_THREADS="1")
from multiprocessing import Pool
import cv2, fitz, numpy as np
from sklearn.neural_network import MLPClassifier

DPI = 300


def clean(img, dotted):
    ink = cv2.threshold(img, 0, 255, cv2.THRESH_BINARY_INV + cv2.THRESH_OTSU)[1]; n = img.shape[0] // 40
    for k in ((1, n), (n, 1)):
        ink[cv2.dilate(cv2.morphologyEx(ink, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_RECT, k)), np.ones((3, 3), np.uint8)) > 0] = 0
    if dotted:  # dot-matrix print: drop the dots of the column rules, then join the pins of a digit
        _, lab, st, _ = cv2.connectedComponentsWithStats(ink, connectivity=8); small = (st[:, 2] < DPI * .033) & (st[:, 3] < DPI * .04) & (st[:, 4] < 95); ink[small[lab]] = 0
        ink = cv2.morphologyEx(ink, cv2.MORPH_CLOSE, np.ones((3, 3), np.uint8))
    return ink


def measure(ink, edge, dw):
    """digit height and the true right edge of every column, taken from the print itself"""
    n, _, st, _ = cv2.connectedComponentsWithStats(ink[:, int(max(0, edge[0] - 6 * dw)):], connectivity=8); x0 = int(max(0, edge[0] - 6 * dw))
    b = [(x + x0 + w, w, h) for x, y, w, h, a in st[1:] if 20 <= h <= 62 and 13 <= w <= 45]
    if len(b) < 40: return None
    hd = float(np.percentile([h for _, _, h in b], 70)); right = []
    for e in edge:
        x = sorted(r for r, w, h in b if h > .82 * hd and e - 2.2 * dw < r < e + 2.6 * dw)
        if len(x) < 6: right.append(e); continue
        # the last digits stand in one line: the rightmost dense cluster
        x = np.array(x); k = [(np.abs(x - v) < .3 * dw).sum() for v in x]; right.append(float(max(v for v, q in zip(x, k) if q >= .5 * max(k))))
    return hd, right


def frame(g):
    """one digit image on a 24 x 18 field"""
    s = 24 / max(g.shape[0], g.shape[1] * 1.3); g = cv2.resize(g, (max(1, min(18, int(g.shape[1] * s))), max(1, min(24, int(g.shape[0] * s)))), interpolation=cv2.INTER_AREA)
    b = np.zeros((24, 18), np.float32); oy, ox = (24 - g.shape[0]) // 2, (18 - g.shape[1]) // 2; b[oy:oy + g.shape[0], ox:ox + g.shape[1]] = g / 255; return b.ravel()


def slots(ink, yc, x0, x1, dw, gap, hd):
    """typewriter print: every character has the same width, so cut equal slots; copes with digits broken into specks"""
    y0 = max(0, int(yc - .54 * gap)); x0 = max(0, int(x0)); c = ink[y0:int(yc + .54 * gap), x0:int(x1)]
    if c.size == 0: return []
    n, lab, st, ce = cv2.connectedComponentsWithStats(cv2.morphologyEx(c, cv2.MORPH_CLOSE, np.ones((5, 3), np.uint8)), connectivity=8); mid = yc - y0
    keep = [i for i in range(1, n) if st[i][4] >= 14 and abs(ce[i][1] - mid) < .75 * hd]
    seed = [i for i in keep if st[i][3] > .4 * hd]
    if not seed: return []
    l, r = min(st[i][0] for i in seed), max(st[i][0] + st[i][2] for i in seed)
    k = max(1, round((r - l + .1 * dw) / dw)); w = (r - l) / k; m = np.where(np.isin(lab, keep), c, 0).astype(np.uint8); out = []
    for j in range(k):
        g = m[:, max(0, int(l + j * w - 1)):int(l + (j + 1) * w + 1)]; ys = np.flatnonzero(g.max(1)); xs = np.flatnonzero(g.max(0))
        if len(ys) and ys[-1] - ys[0] > .45 * hd: out.append(frame(g[ys[0]:ys[-1] + 1, xs[0]:xs[-1] + 1]))
    return out


def cut(ink, yc, x0, x1, dw, gap, hd, low):
    """digit images of one cell, left to right"""
    y0, y1 = int(yc - .62 * gap), int(yc + .62 * gap); x0, x1 = max(0, int(x0)), int(x1)
    c = ink[max(0, y0):y1, x0:x1]
    if c.size == 0: return []
    n, lab, st, ce = cv2.connectedComponentsWithStats(c, connectivity=8); big = []
    for i in range(1, n):
        x, y, w, h, a = st[i]
        if low * hd <= h <= 1.5 * hd and w >= .2 * hd and a > .12 * w * h: big.append([x, y, w, h, ce[i][1]])
    if not big: return []
    mid = (yc - max(0, y0)); near = min(big, key=lambda b: abs(b[4] - mid)); big = [b for b in big if abs(b[4] - near[4]) < .7 * dw]
    big.sort(); joined = []
    for b in big:  # pieces of one digit above each other
        a = joined[-1] if joined else None
        if a and b[0] < a[0] + a[2] - .4 * min(a[2], b[2]) and max(a[0] + a[2], b[0] + b[2]) - a[0] < 1.25 * dw:
            x2, yb = max(a[0] + a[2], b[0] + b[2]), max(a[1] + a[3], b[1] + b[3]); a[1] = min(a[1], b[1]); a[2] = x2 - a[0]; a[3] = yb - a[1]
        else: joined.append(b)
    big = joined; out = []
    for x, y, w, h, _ in big:
        k = max(1, round(w / (1.02 * dw))) if w > 1.45 * dw else 1
        for j in range(k):
            g = c[y:y + h, x + j * w // k:x + (j + 1) * w // k]
            if g.size == 0: continue
            out.append(frame(g))
    return out


def volume(job):
    pdf, places, votes, grid, folder = job; doc = fitz.open(f"{folder}/{pdf}"); y = int(pdf[-8:-4]); by = collections.defaultdict(list)
    for key, (p, yy) in places.items(): by[p].append((yy, key))
    cells = {}
    for p, rows in by.items():
        g = grid.get(str(p))
        if not g: continue
        *edge, dw, slope = g; page = doc[p - 1]; z = DPI / 72; px = page.get_pixmap(matrix=fitz.Matrix(z, z), colorspace="gray"); img = np.frombuffer(px.samples, np.uint8).reshape(px.h, px.stride)[:, :px.w].copy()
        ink = clean(img, 1970 <= y <= 1976); H, Wd = ink.shape; ys = sorted(v for v, _ in rows); gaps = [b - a for a, b in zip(ys, ys[1:]) if b - a > .004]; gap = (np.median(gaps) if gaps else .02) * H
        m = measure(ink, [e * Wd for e in edge], dw * Wd)
        if not m: continue
        hd, edge = m[0], [e / Wd for e in m[1]]; pitch = dw * Wd; dw = min(dw, .86 * hd / Wd); gap = min(gap, 2.4 * hd)
        for yy, key in rows:
            for c, e in enumerate(edge):
                lo = max(edge[c - 1] + 1.5 * dw, e - 8.5 * dw) if c else e - 7.5 * dw
                if os.environ.get("SLOTS"): cells[key, c] = (p, slots(ink, yy * H + slope * e * Wd, lo * Wd, (e + .8 * dw) * Wd, pitch, gap, hd)); continue
                cells[key, c] = (p, cut(ink, yy * H + slope * e * Wd, lo * Wd, (e + 1.5 * dw) * Wd, dw * Wd, gap, hd, .82 if y in range(1970, 1977) else .6))
    X, Y, P = [], [], []
    for (key, c), (p, gl) in cells.items():
        v = votes.get(key)
        if v and v[c] and len(str(v[c])) == len(gl):
            for d, q in zip(str(v[c]), gl): X.append(q); Y.append(int(d)); P.append(p)
    if len(X) < 1500: return pdf, {}, f"{pdf} too few examples {len(X)}"
    X, Y, P = np.array(X, np.float32), np.array(Y), np.array(P); out = {}; ok = n = 0
    pages = sorted(by); half = {p: (i // 2) % 2 for i, p in enumerate(pages)}; H = np.array([half[p] for p in P])
    for h in (0, 1):
        tr = np.flatnonzero(H != h); tr = np.random.default_rng(1).permutation(tr)[:12000]
        m = MLPClassifier((96,), max_iter=25, early_stopping=True, n_iter_no_change=4, batch_size=128, random_state=1).fit(X[tr], Y[tr])
        todo = [(k, gl) for k, (p, gl) in cells.items() if half[p] == h]; flat = [q for _, gl in todo for q in gl]
        pr = m.predict_proba(np.array(flat, np.float32)) if flat else []; i = 0
        for (key, c), gl in todo:
            q = pr[i:i + len(gl)]; i += len(gl)
            r = [int("".join(str(int(m.classes_[k.argmax()])) for k in q)), round(float(min(k.max() for k in q)), 3)] if gl and len(gl) < 8 else [0, 1.0]
            out.setdefault(key, {})[c] = r; v = votes.get(key)
            if v and v[c]: n += 1; ok += r[0] == v[c]
    return pdf, out, f"{pdf[7:-4]} examples {len(X)}, same as agreed value {ok}/{n} = {ok / max(1, n):.1%}"


def main():
    D = json.load(open(sys.argv[1], encoding="utf-8")); G = json.load(open(sys.argv[3])); places = collections.defaultdict(dict); votes = collections.defaultdict(dict)
    for s in D:
        for pdf, q in s["places"].items():
            for k, v in q.items():
                if k == "extra": places[pdf].update({f"{s['arr']}/E{i}": x for i, x in enumerate(v)})
                elif k == "total": places[pdf].update({f"{s['arr']}/T": v} if v else {})
                else: places[pdf][f"{s['arr']}/{k}"] = v
            for r in s["rows"]:
                n = len(s["layout"]); val = []
                for c in range(n):
                    t = collections.Counter(x[c] for x in r[6] if x[c]).most_common(1)
                    val.append(r[4][c] if r[4][c] is not None else t[0][0] if t and t[0][1] >= max(3, .5 * len(r[6])) else None)
                votes[pdf][f"{s['arr']}/{r[0]}"] = val
    jobs = [(p, places[p], votes[p], G.get(p, {}), sys.argv[2]) for p in places if not os.environ.get("YEARS") or p[-8:-4] in os.environ["YEARS"]]; res = {}
    with Pool(6) as pool:
        for pdf, out, text in pool.imap_unordered(volume, jobs): res[pdf] = out; print(text, flush=True)
    json.dump(res, open(sys.argv[4], "w"), separators=(",", ":"))


if __name__ == "__main__":
    main()
