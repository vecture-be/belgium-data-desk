"""Step 3 of the population movement per municipality: OCR words -> printed rows with every reading of every figure.

All passes over a page (three of the whole page, two of the single columns) are laid over each other line by line.
usage: python rows.py GRIDS.json WORDS_DIR OUT.json
Output: volume -> [[page, y, [names read], [[column, value, pass], ...]], ...] in reading order; a dash is 0.
"""
import collections, glob, gzip, json, re, sys
from multiprocessing import Pool
import numpy as np

FIX = str.maketrans("OoQDIl|iSsBZzgqu", "0000111155822994")
DASH = re.compile(r"^[-—–_~.=]+$")


def number(t):
    """digits of a word that is a (damaged) figure, "-" for a dash, else None"""
    if DASH.match(t): return "-"
    t = re.sub(r"^[^\w]+|[^\w]+$", "", t).replace(".", "").replace(",", "").replace("'", "")
    if t and sum(c.isdigit() for c in t) * 2 >= len(t): t = t.translate(FIX)
    return t if t.isdigit() else None


def straight(p, tilt):
    """word centres on the straightened page as shares of its size: (x0, x1, y, text, column or None)"""
    W, H = p["w"], p["h"]; out = []
    for w in p["words"]:
        y = (w[2] + w[4]) / 2; strip = len(w) > 6; dx = 0 if strip else tilt * (y - H / 2)
        if w[4] - w[2] > H * .03: continue
        out.append(((w[1] + dx) / W, (w[3] + dx) / W, (y - tilt * ((w[1] + w[3]) / 2 - W / 2)) / H, w[0], w[6] if strip else None))
    return out


def page(job):
    name, n, (edge, tilt), passes = job; B = 4000; runs = {v: straight(p, tilt) for v, p in passes.items()}
    figures = [w for ws in runs.values() for w in ws if w[0] > edge[0] - .004 and number(w[3]) not in (None, "-")]
    if len(figures) < 30: return name, n, []
    def lay(sl):
        h = np.zeros(B)
        for x0, x1, y, t, c in figures: h[min(B - 1, max(0, int((y - sl * ((x0 + x1) / 2 - .5)) * B)))] += 1
        return h
    # the lines of figures may lean a little differently from the ruled columns
    slope = max(np.arange(-.012, .0121, .001), key=lambda s: float((np.convolve(lay(s), np.ones(5), "same") ** 2).sum()) * (1 - abs(s)))
    k = np.convolve(lay(slope), np.exp(-.5 * (np.arange(-24, 25) / 7) ** 2), "same")
    top = [i for i in range(1, B - 1) if k[i] >= k[i - 1] and k[i] > k[i + 1] and k[i] > 2.2]; pitch = np.median([b - a for a, b in zip(top, top[1:]) if b - a < 90] or [44])
    keep = []
    for i in sorted(top, key=lambda i: -k[i]):
        if all(abs(i - j) > .6 * pitch for j in keep): keep.append(i)
    keep = np.array(sorted(keep)); rows = {i: ([], []) for i in keep}
    for v, ws in runs.items():
        cell = collections.defaultdict(list); label = collections.defaultdict(list)
        for x0, x1, y, t, c in ws:
            yy = (y - slope * ((x0 + x1) / 2 - .5)) * B; i = keep[np.argmin(abs(keep - yy))]
            if abs(i - yy) > .45 * pitch: continue
            if c is None:
                if (x0 + x1) / 2 < edge[0]: label[i].append((x0, t)); continue
                c = max(j for j in range(13) if j == 0 or (x0 + x1) / 2 >= edge[j])
                q = number(t)
                if q is None: cell[i, c].append((x0, "?")) if re.search(r"\w", t) else None; continue
                if x0 < edge[c] - .006 or x1 > edge[c + 1] + .006:  # a word over a column line belongs to neither
                    for j in range(13):
                        if x0 < edge[j + 1] - .004 and x1 > edge[j] + .004: cell[i, j].append((x0, "?"))
                    continue
            else:
                q = number(t) or "?"
                if "-" in t and re.search(r"\d", t): q = re.sub(r"\D", "", t)
            cell[i, c].append((x0, q))
        for i, t in label.items(): rows[i][0].append(" ".join(x for _, x in sorted(t)))
        for (i, c), t in cell.items():
            q = [x for _, x in sorted(t)]; d = "".join(x for x in q if x not in "-")
            if "?" in q or len(d) > 8: continue
            rows[i][1].append([c, int(d) if d else 0, v])
    return name, n, [[n, round(int(i) / B, 4), a, b] for i, (a, b) in rows.items()]


def main():
    grids = json.load(open(sys.argv[1])); P = collections.defaultdict(dict)
    for f in sorted(glob.glob(sys.argv[2] + "/**/*.json.gz", recursive=True)):
        d = json.load(gzip.open(f, "rt", encoding="utf-8"))
        for p in d["pages"]: P[d["pdf"], p["page"]][d["variant"]] = p
    jobs = [(n, p, grids[n][str(p)], v) for (n, p), v in sorted(P.items())]; out = collections.defaultdict(list)
    with Pool(6) as pool:
        for name, n, r in pool.imap(page, jobs, chunksize=6): out[name] += r
    json.dump(out, open(sys.argv[3], "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
    for n, r in out.items(): print(n[8:-4], len(r), "lines", sum(len({q[0] for q in x[3]}) >= 11 for x in r), "with 11+ figures")


if __name__ == "__main__": main()
