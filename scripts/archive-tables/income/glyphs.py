"""Extra reading for the computer printouts of income 1969-1975 (S321.A1): every character stands on an exact grid, 11 to a column.

Cuts each character out of its place and compares it with the characters of figures in the same volume that the arithmetic has already proven.
Odd pages are read with what even pages teach and the other way round, so no figure is read with its own help.
usage: python glyphs.py cut PDF_DIR GRIDS.json ROWS_DIR CROPS_DIR
       python glyphs.py read CROPS_DIR SOLVED.json OUT.json
Output: volume -> [[page, y, [[column, value, certainty], ...]], ...]
"""
import collections, json, sys
from multiprocessing import Pool
from pathlib import Path
import numpy as np
from sklearn.neural_network import MLPClassifier
VOLUMES = ("_1973_3.pdf", "_1974_7.pdf", "_1976_10.pdf", "_1978_13.pdf"); W, CW, CH = 2000, 16, 24; SIGNS = "0123456789, -<"
LEFT = ["c1", "c2", "c3", "c4", "c5", "c6", "n"]; RIGHT = ["inc", "head", "avg", "med", "dif", "coef", "asym"]


def cut(job):
    import fitz
    from PIL import Image
    f, n, (edge, t, side), ys = job; pg = fitz.open(f)[n - 1]; pg.set_cropbox(pg.mediabox); s = W / pg.rect.width; x = pg.get_pixmap(matrix=fitz.Matrix(s, s), colorspace=fitz.csGRAY)
    a = 255 - np.frombuffer(x.samples, np.uint8).reshape(x.height, x.stride)[:, :W].astype(np.float32); H = a.shape[0]; w = a.shape[1]; e0, e7 = int(edge[0] * W), min(w, int(edge[7] * W)); best = None
    strips = [(i + 20 - w / 2, a[:, i:i + 40].sum(1)) for i in range(e0, e7 - 40, 40)]
    for sl in np.arange(-.02, .0201, .0005):  # lean of the printed lines
        q = sum(np.roll(p, -int(round(sl * d))) for d, p in strips); v = float((np.diff(q) ** 2).sum())
        if best is None or v > best[0]: best = (v, sl, q)
    _, sl, q = best; b = np.asarray(Image.fromarray(a).transform((w, H), Image.AFFINE, (1, -t, t * H / 2, sl, 1, -sl * w / 2), Image.BILINEAR, fillcolor=0)); pitch = (edge[1] - edge[0]) * W / 11
    body = b[int(.2 * H):int(.95 * H)].sum(0); body = body / body.max(); grid = [(sum(np.interp(edge[0] * W + d + k * p11, np.arange(w), body, 0, 0) for k in range(0, 78) if k % 11) , d, p11) for d in np.arange(-10, 10.1, .5) for p11 in pitch * np.arange(.994, 1.0061, .002)]  # characters are darkest in the middle: phase from the ink, later refined per cell
    marks = [(sum(np.interp(edge[0] * W + d + k * 11 * p11 + o, np.arange(w), body, 0, 0) for k in range(8) for o in (-1, 0, 1)), d, p11) for _, d, p11 in grid]; _, d, p11 = max(marks); out = []
    for y in ys:
        c = y * H; z = [(q[max(0, int(c + k) - 8):int(c + k) + 9].sum(), -abs(k), k) for k in range(-6, 7)]; c += max(z)[2]; xs = edge[0] * W + d + np.arange(77) * p11
        gx = (xs[:, None] + np.linspace(-p11 * .58, p11 * .58, CW)[None]).ravel(); gy = np.linspace(c - 13, c + 13, CH)
        im = np.asarray(Image.fromarray(b).transform((77 * CW, CH), Image.AFFINE, (0, 0, 0, 0, 0, 0))) if False else b[np.clip(np.round(gy).astype(int), 0, H - 1)][:, np.clip(np.round(gx).astype(int), 0, w - 1)]
        out.append(im.reshape(CH, 77, CW).transpose(1, 0, 2).astype(np.uint8))
    return n, ys, np.array(out, np.uint8)


def write(x, c, side):
    s = str(x); return s if side == "left" else (s.zfill(2)[:-1] + "," + s.zfill(2)[-1])


def features(c):
    c = c.reshape(-1, CH, CW).astype(np.float32); c = (c[:, :, :-1] + c[:, :, 1:]) / 2; c = (c[:, :-1] + c[:, 1:]) / 2; c = c[:, ::1].reshape(len(c), -1); return c / (80 + np.linalg.norm(c, axis=1, keepdims=True))


def read(job):
    f, known = job; d = np.load(f); name = Path(f).name[:-4]; page, y, side, crops = d["page"], d["y"], d["side"], d["crops"]; F = features(crops).reshape(len(page), 77, -1); ink = crops.reshape(len(page), 77, -1).mean(2); out = {}; told = collections.Counter()
    label = np.full((len(page), 77), -1); truth = {}
    for s, col in ((s, c) for s in (0, 1) for c in range(7)):  # where the last character of a column stands
        rows = np.nonzero(side == s)[0]; names = RIGHT if s else LEFT; score = collections.Counter()
        cells = [(i, c, write(x, c, "right" if s else "left")) for i in rows for c, x in known.get((name, int(page[i]), round(float(y[i]), 4)), []) if c == col]
        for end in (6, 7, 8, 9, 10):
            for i, c, t in cells[:3000]:
                a = ink[i, c * 11 + 1:c * 11 + 11]; k = end - len(t) + 1
                if k >= 1: score[end] += a[k - 1:end].mean() - a[:k - 1].mean() if k > 1 else a[k - 1:end].mean()
        end = score.most_common(1)[0][0] if score else 8; told[s, col] = end
        for i, c, t in cells:
            k = end - len(t) + 1
            if k < 1: continue
            label[i, c * 11 + 1:c * 11 + 11] = SIGNS.index(" "); label[i, c * 11 + k:c * 11 + end + 1] = [SIGNS.index(z) for z in t]; truth[i, c] = t
    P = np.full((len(page), 77, len(SIGNS)), -1e9, np.float32)
    for odd in (0, 1):
        half = page // 2 % 2 == odd; tr = np.argwhere(~half[:, None] & (label >= 0)); rng = np.random.default_rng(1); tr = tr[rng.permutation(len(tr))[:45000]]; net = MLPClassifier((96,), alpha=1e-3, batch_size=256, max_iter=14, random_state=1).fit(F[tr[:, 0], tr[:, 1]], label[tr[:, 0], tr[:, 1]])
        h = np.nonzero(half)[0]; P[h[:, None, None], np.arange(77)[None, :, None], net.classes_[None, None, :]] = np.log(net.predict_proba(F[h].reshape(-1, F.shape[2])) + 1e-9).reshape(len(h), 77, -1)
    good = bad = 0; res = []
    for i in range(len(page)):
        cells = []; s = int(side[i])
        for c in range(7):
            end = told[s, c]; q = P[i, c * 11 + 1:c * 11 + end + 1]; t = "".join(SIGNS[k] for k in q.argmax(1)).strip(); z = np.sort(q, 1); sure = float((z[:, -1] - z[:, -2]).min()); v = t.replace(",", "")
            shape = v.isdigit() and (("," in t and t[-2] == ",") if s else "," not in t)
            if (i, c) in truth: good += shape and t == truth[i, c]; bad += shape and t != truth[i, c]
            if shape: cells.append([c, int(v), round(min(sure, 99), 1)])
        res.append([int(page[i]), round(float(y[i]), 4), cells])
    print(name[7:], "last character", "".join(str(told[s, c] % 10) for s in (0, 1) for c in range(7)), "proven cells", len(truth), "read right", good, "read wrong", bad, "not read", len(truth) - good - bad, flush=True); return name, res


def main():
    if sys.argv[1] == "cut":
        D, G, R, O = Path(sys.argv[2]), json.load(open(sys.argv[3])), Path(sys.argv[4]), Path(sys.argv[5]); O.mkdir(exist_ok=True)
        with Pool(7) as pool:
            for v in [v for v in G if v.endswith(VOLUMES)]:
                ys = collections.defaultdict(list)
                for r in json.load(open(R / (v + ".json"), encoding="utf-8"))["rows"]: ys[r[0]].append(r[1])
                res = pool.map(cut, [(str(D / v), n, G[v][str(n)], y) for n, y in ys.items() if y], chunksize=3)
                np.savez(O / (v + ".npz"), page=np.concatenate([[n] * len(y) for n, y, _ in res]), y=np.concatenate([y for _, y, _ in res]), side=np.concatenate([[int(G[v][str(n)][2] == "right")] * len(y) for n, y, _ in res]), crops=np.concatenate([c for *_, c in res])); print(v, len(res), flush=True)
        return
    known = collections.defaultdict(list)
    for r in json.load(open(sys.argv[3])):
        for k, (pdf, page, y) in ((k, s) for k, s in r["src"].items() if len(s) == 3):
            if not pdf.endswith(VOLUMES): continue
            for c, name in enumerate(LEFT if k[1] == "L" else RIGHT):
                if r["x"].get(name) is not None and ("average" in r["ok"] if name in ("n", "inc", "avg") else "classes" in r["ok"] and r["x"][name] if name[0] == "c" and name != "coef" else "spread" in r["ok"] if name in ("med", "dif", "coef") else False): known[pdf, page, round(y, 4)].append((c, r["x"][name]))
    with Pool(4) as pool: out = dict(pool.map(read, [(str(f), dict(known)) for f in sorted(Path(sys.argv[2]).glob("*.npz"))]))
    json.dump(out, open(sys.argv[4], "w"), separators=(",", ":"))


if __name__ == "__main__": main()
