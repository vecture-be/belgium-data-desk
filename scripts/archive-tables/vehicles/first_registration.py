"""Cars by year of first registration, province and fuel, tables II A, C and D of S740.A5 1974-2005, step 1: words to cells.

Every volume prints the same grid: 20 blocks (before Y-16, the years Y-16 to Y, not stated, total) of six lines (five fuels, total).
The lines of a page are a lattice, fitted on the printed labels and the figures; every cell keeps the readings of all passes and both languages.
usage: python first_registration.py OUT.json WORDS_DIR...
"""
import bisect, collections, glob, gzip, json, re, statistics, sys
from multiprocessing import Pool
from pathlib import Path
from grids_first_registration import pages

LABEL = [r"^ess?en|^benz|^essen", r"^dies|^iesel", r"^ga[sz]$", r"^.?.?lectri|^.?.?lektri", r"^non$|^niet$|.epaa", r"^tota+l"]
DIGIT = str.maketrans("OoQDCclIiSsBZzgq", "0000001115582299")  # the C is the worn zero of the 1974 print
COLS = {10: ["antwerp", "brabant", "hainaut", "liege", "limburg", "luxembourg", "namur", "east_flanders", "west_flanders", "belgium"],
        0: ["brussels", "antwerp", "flemish_brabant", "limburg", "east_flanders", "west_flanders", "flanders"], 1: ["walloon_brabant", "hainaut", "liege", "luxembourg", "namur", "wallonia", "belgium"]}


def lattice(labels, blocks):
    """heights of the lines of a page: [y] per (block, line)"""
    u = []
    for r, y in sorted(labels):  # the passes print the same label at the same height
        if not u or u[-1][0] != r or y - u[-1][1] > .003: u.append((r, y))
    labels = u; L = [[y for r, y in labels if r == k] for k in range(6)]
    D = [b - a for a in L[0] for b in L[1] if .004 < b - a < .03]
    if len(D) < 2: return None
    R = statistics.median(D); T = statistics.median([b - a for a in L[0] for b in L[5] if 4.5 * R < b - a < 7.6 * R] or [5 * R])
    off = [0, R, 2 * R, 3 * R, 4 * R, T]; best = None
    for B in sorted({round((b - a) / q, 4) for a in L[0] for b in L[0] for q in range(1, blocks) if .04 < (b - a) / q < .17}):  # distance between two blocks
        if B < T + 1.2 * R or B * (blocks - 1) + T > .87: continue
        for a in L[0]:
            for b in range(blocks):
                y0 = a - b * B
                if y0 < .1: continue
                s = 0
                for r, y in labels:
                    q = round((y - y0 - off[r]) / B); s += 0 <= q < blocks and abs(y - y0 - off[r] - q * B) < .3 * R
                if best is None or s > best[0]: best = (s, B, y0)
    return (best[1], best[2], off, best[0]) if best else None


SKIPS = {(1977, "D", 3)}  # the block "not stated" is not printed


def nearest(at):
    ks = sorted(at, key=at.get); ys = [at[k] for k in ks]

    def find(y):
        i = bisect.bisect(ys, y); return min(ks[max(0, i - 1):i + 1], key=lambda k: abs(at[k] - y))
    return find


def refine(lab, ys, B, y0, off, blocks):
    """least squares on the figures and labels: every line near the lattice pulls it into place; lines may bend slightly over the page"""
    at = {(b, r): y0 + b * B + off[r] for b in range(blocks) for r in range(6)}; tol = .45 * off[1]
    for b in range(blocks):  # a block may stand closer to the one before
        fit = lambda e: sum(any(q == r and abs(v - at[b, r] - e) < .25 * off[1] for q, v in lab) for r in range(6))
        e = max((k / 1000 for k in range(-30, 31)), key=lambda e: (fit(e), -abs(e)))
        if fit(e) > fit(0) + 2:
            for r in range(6): at[b, r] += e
    for _ in range(4):
        near = collections.defaultdict(list); find = nearest(at)
        for y in ys:
            k = find(y)
            if abs(at[k] - y) < tol: near[k].append(y - at[k])
        shift = {b: [d for r in range(6) for d in near.get((b, r), [])] for b in range(blocks)}
        for b in range(blocks):
            if len(shift[b]) > 5:
                m = statistics.median(shift[b])
                for r in range(6): at[b, r] += m
    return at


def one(p, edge, slope):
    """words of a pass as (column, x, y, characters); a word over two columns is cut at the column's edge"""
    out = []; dw = edge[-1]; E = edge[:-1]
    for t, a, b, c, d, conf, *s in p["words"]:
        x0, x1 = a / p["w"], c / p["w"]; y = (b + d) / 2 / p["h"] - slope * (x0 + x1) / 2; w = (x1 - x0) / max(len(t), 1)
        if s: out.append((s[0], x0, y, t, conf)); continue
        parts = collections.OrderedDict()
        for i, ch in enumerate(t):
            x = x0 + w * (i + .5); k = next((j for j, e in enumerate(E) if x < e + .35 * dw), len(E))
            if x > E[0] - 8.5 * dw: parts.setdefault(k, [x, ""])[1] += ch
        for k, (x, u) in parts.items():
            if k < len(E): out.append((k, x, y, u, conf))
    return out


def labels(p, slope, left):
    out = []
    for t, a, b, c, d, *_ in p["words"]:
        if a / p["w"] > left: continue
        u = re.sub(r"^\W+|\W+$", "", t.lower()); r = next((i for i, q in enumerate(LABEL) if re.search(q, u)), None)
        if r is not None and (b + d) / 2 / p["h"] > .2: out.append((r, (b + d) / 2 / p["h"] - slope * (a + c) / 2 / p["w"]))
    return out


def number(ws):
    s = "".join(re.sub(r"\W", "", w[3]).translate(DIGIT) for w in sorted(ws, key=lambda w: w[1]))
    return s if s.isdigit() and len(s) < 8 else None


def volume(job):
    name, files, grids = job; y = int(name[-8:-4]); out = collections.defaultdict(list); log = []
    D = {("base" if ".pdf.json" in f else f.split(".pdf.")[1].split(".")[0]) + "@" + f: json.load(gzip.open(f)) for f in files}
    base = next(d for k, d in D.items() if k.startswith("base@")); where = pages({int(p["page"]): p for p in base["pages"]}, y)
    for n, (table, i) in where.items():
        *edge, slope = grids[str(n)]; ps = [(k.split("@")[0], p) for k, d in D.items() for p in d["pages"] if int(p["page"]) == n]
        side = 10 if y < 1995 else i % 2; cols = COLS[side]; part = i if y < 1995 else i // 2; size = 5 if y < 1982 else 7
        W = {}
        ps = [(k, p) for k, p in ps if k[0] != "n" or abs(statistics.median([w[3] / p["w"] - edge[w[6]] for w in p["words"]] or [9])) < .015]  # strips cut at another grid do not count
        for k, p in ps: W.setdefault(k, []).extend(one(p, edge, slope))
        if table == "A":
            ys = sorted(w[2] for ws in W.values() for w in ws if w[2] > .17 and re.search(r"\d", w[3])); g = []
            for v in ys:
                if g and v - g[-1][-1] < .0035: g[-1].append(v)
                else: g.append([v])
            g = [statistics.median(x) for x in g if len(x) >= 2 * len(W)]
            yy = [(int(m[0]) - y + 17, (b + d) / 2 / p["h"] - slope * (a + c) / 2 / p["w"]) for k, p in ps if k[0] != "n" for t, a, b, c, d, *_ in p["words"] if c / p["w"] < edge[0] - 3 * edge[-1] and (m := re.fullmatch(r"(19|20)\d\d", re.sub(r"\W", "", t))) and y - 16 <= int(m[0]) <= y]
            fit = max(((sum(abs(v - y0 - i * q) < .3 * q for i, v in yy), y0, q) for i, u in yy for j, w in yy if j - i > 3 for q in [(w - u) / (j - i)] if .008 < q < .06 for y0 in [u - i * q]), default=None)
            if not fit or fit[0] < 8: log.append(f"{n} table A: no lines"); continue
            _, y0, q = fit; seen = collections.defaultdict(list)
            for i, v in yy:
                if i and abs(v - y0 - i * q) < .75 * q: seen[i].append(v)
            at_ = []
            for i in range(19):  # the printed year decides; one volume sets two years closer together
                v = [u for u in seen[i] if u > max(seen[i]) - .4 * q]; at_.append(statistics.median(v) if v else at_[-1] + q if at_ else y0)
            for i in range(19): at_[i] = min((v for v in g if abs(v - at_[i]) < .3 * q), key=lambda v: abs(v - at_[i]), default=at_[i])
            y1 = at_[18]
            if not seen[0]: at_[0] = min((v for v in g if abs(v - 2 * at_[1] + at_[2]) < .3 * q), key=lambda v: abs(v - 2 * at_[1] + at_[2]), default=2 * at_[1] - at_[2])
            low = [v for v in g if .5 * q < v - y1 < 3.6 * q]
            if not low: log.append(f"{n} table A: total line not read"); low = [y1 + q]
            g = [*at_, max(low, key=lambda v: sum(len(re.sub(r"\D", "", w[3])) for ws in W.values() for w in ws if abs(w[2] - v) < .004))]
            at = {(b, 5): v for b, v in enumerate(g)}; tol = .4 * min(b - a for a, b in zip(g, g[1:])); first = 0
        else:
            nb = min(size, 20 - part * size) - ((y, table, part) in SKIPS); lab = [x for k, p in ps if k[0] != "n" for x in labels(p, slope, edge[0] - 6 * edge[-1])]; q = lattice(lab, nb)
            if not q: log.append(f"{n} {table}{part}: no lines"); continue
            B, y0, off, s = q; at = refine(lab, [v for _, v in lab] + [w[2] for ws in W.values() for w in ws if re.search(r"\d", w[3])], B, y0, off, nb); tol = .45 * off[1]; first = part * size
            if s < 4 * nb: log.append(f"{n} {table}{part}: {s} labels fit")
        find = nearest(at)
        for k, ws in W.items():
            cell = collections.defaultdict(list)
            for w in ws:
                c = find(w[2])
                if abs(at[c] - w[2]) < tol: cell[c, w[0]].append(w)
            for b, r in at:
                for c in range(len(cols)):
                    v = cell.get(((b, r), c)); out[f"{table}|{first + b + ((y, table, part) in SKIPS and b == nb - 1)}|{r}|{cols[c]}" + ("|w" if side == 1 else "")].append([number(v) if v else "", name[7], k, n, min(w[4] for w in v) if v else None])
    return name, out, log


def main():
    grids = json.load(open(Path(__file__).with_name("grids-first-registration.json"))); files = collections.defaultdict(list)
    for d in sys.argv[2:]:
        for f in glob.glob(d + "/**/S740.A5[FN]_*.json.gz", recursive=True):
            n = Path(f).name.split(".pdf.")[0] + ".pdf"
            if n in grids: files[n].append(f)
    res = collections.defaultdict(lambda: collections.defaultdict(list))
    with Pool(12) as pool:
        for name, out, log in pool.imap_unordered(volume, [(n, sorted(fs), grids[n]) for n, fs in sorted(files.items())], 1):
            for k, v in out.items(): res[name[-8:-4]][k] += v
            if log: print(name, len(out), *log, sep="\n   ")
    json.dump(res, open(sys.argv[1], "w"), separators=(",", ":")); print({y: len(v) for y, v in sorted(res.items())})


if __name__ == "__main__": main()
