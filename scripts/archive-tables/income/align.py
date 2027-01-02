"""Step 4 of taxable income per municipality (S321.A1): printed rows -> municipality, by name and by place in the list.

Every volume prints the municipalities of an arrondissement in the same order in both languages: that of their codes, or alphabetical
in the language of the place. The order that fits best is taken. The list of an
arrondissement with its total is laid over the printed lines as a whole, so one unreadable name does not matter. Names and order decide which
municipality a line belongs to, never a figure. The left page (declarations) and the right page (income) are placed apart.
usage: python align.py ROWS_DIR OUT.json
Output: [{pdf, year, lang, side, arr, total: row, rows: [[nis, likeness, row]], absent: [nis]}] and the lines left over; row = [page, y, labels, readings]
"""
import collections, csv, json, re, sys, unicodedata
from multiprocessing import Pool
from pathlib import Path
import numpy as np
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "population"))
from link import ALIAS, MUN, alive, fold, variants

# number of the volume -> income year; 17 is income 1975 added up again for the municipalities after the merger of 1977
YEAR = {"3": 1969, "7": 1971, "10": 1973, "13": 1975, "17": 1975, "16": 1976, "20": 1977, "22": 1978, "25": 1979, "27": 1980, "30": 1981, "33": 1982, "36": 1983, "39": 1984, "42": 1985, "45": 1986, "48": 1987, "51": 1988, "54": 1989, "57": 1990,
        "60": 1991, "63": 1992, "66": 1993, "69": 1994, "72": 1995, "75": 1996, "78": 1997, "A": 1999}
MERGED = 1976  # from this income year on, and in volume 17, the municipalities of 1977
SAID = ["larrondissement", "hetarrondissement", "arrondissement"]
B = {a + b: i for i, (a, b) in enumerate((a, b) for a in "#abcdefghijklmnopqrstuvwxyz" for b in "#abcdefghijklmnopqrstuvwxyz")}


NOW = {r["nis"]: r for r in csv.DictReader(open(Path(__file__).resolve().parents[1] / "vehicles" / "municipalities.csv", encoding="utf-8"))}; KEY = {r["nis"]: [re.sub(r"[^a-z]", "", unicodedata.normalize("NFKD", NOW.get(r["nis"], r)[k].lower()).encode("ascii", "ignore").decode()) for k in ("nl", "fr")] for r in MUN}

KEY["63012"][1], KEY["63013"][1] = "buellingen", "buetgenbach"  # printed with their German names
GERMAN = {"63001", "63012", "63013", "63023", "63040", "63048", "63061", "63067", "63087"}  # apart from income 1994 on, without a line of their own total under Verviers
ROUND = {"23098", "23099", "23100", "23101", "23102", "23103"}  # an arrondissement of their own around Brussels until 1970
# the municipalities on 31 December of the income year, from the population table already released
EXISTED = {(r["year"], r["area_nis"]) for r in csv.DictReader(open(Path(__file__).resolve().parents[3] / "public" / "historical-data" / "population" / "population-movement-1966-1991-v1.csv", encoding="utf-8")) if r["area_type"] == "municipality" and r["area_nis"]}
GONE = {"62025", "92112", "73028"}  # codes that never were a municipality after the merger; Herstappe, which the books count with Tongeren


def vectors(words):
    """letter pairs of every word, so that a few wrong letters cost a little"""
    M = np.zeros((len(words), len(B)), np.float32)
    for i, w in enumerate(words):
        for a, b in zip("#" + w, w + "#"): M[i, B[a + b]] += 1
    return M / np.maximum(1e-9, np.linalg.norm(M, axis=1, keepdims=True))


def number(pdf): return pdf[:-4].rsplit("_", 1)[1]
def first(pdf): return number(pdf) == "A" or int(number(pdf)) >= 69  # the total stands above its municipalities
def towns(pdf):
    y = YEAR[number(pdf)]; new = y >= MERGED or number(pdf) == "17"
    if not new: return [(n, a | {re.sub(r"[^a-z]", "", k) for k in KEY[n]}) for n, _, a in ALIAS if (str(y), n) in EXISTED and not (y == 1971 and n in ("24022", "24077")) or y == 1971 and n == "24133"]  # the volume for 1971 already prints Linter in place of Drieslinter and Neerlinter
    return [(n, a) for n, a in alive(max(1977, y + 1)) if n not in GONE]
def block(n, y): return "63D" if y >= 1994 and n in GERMAN else "2B" if y < 1970 and n in ROUND else n[:2]


def place(S, skip=.3, miss=.3, floor=.3):
    """the order kept, as like as possible: S[i, j] likeness of list entry i and printed line j -> line of every entry or None"""
    m, n = S.shape; D = np.zeros((m + 1, n + 1)); P = np.zeros((m + 1, n + 1), np.int8); J = np.arange(n + 1) * skip
    for i in range(1, m + 1):
        a = np.append(-9., D[i - 1, :-1] + S[i - 1] - floor); b = D[i - 1] - miss; d = np.maximum(a, b); P[i] = np.where(a >= b, 1, 2)
        c = np.maximum.accumulate(d + J) - J; P[i][c > d + 1e-9] = 3; D[i] = c
    j = int(D[m].argmax()); q = float(D[m, j]); out = [None] * m; i = m
    while i:
        if P[i, j] == 1: out[i - 1] = j - 1; i -= 1; j -= 1
        elif P[i, j] == 2: i -= 1
        else: j -= 1
    return out, q


def volume(job):
    pdf, rows = job; n0 = min(r[0] for r in rows) % 2; codes = collections.defaultdict(list); out = []; said = []
    for n, a in towns(pdf): codes[block(n, YEAR[number(pdf)])].append((n, a))
    for side in "LR":
        R = [r for r in rows if (r[0] % 2 == n0) == (side == "L") and len({q[0] for q in r[3]}) >= 2]; W = collections.defaultdict(list)
        for j, r in enumerate(R):
            for w in {w for l in r[2] for w in variants(l)}: W[w].append(j)
        words = sorted(W); V = vectors(words); J = np.array([j for w in words for j in W[w]]); I = np.array([i for i, w in enumerate(words) for _ in W[w]]); got = []
        def like(names):
            q = (V @ vectors(names).T).max(1); s = np.zeros(len(R)); np.maximum.at(s, J, q[I]); return s
        for arr, c in sorted(codes.items()):
            sim = {n: like(sorted(a)) for n, a in c}; t = like(SAID); best = None
            for key in (lambda e: e[0], lambda e: KEY[e[0]][0], lambda e: KEY[e[0]][1]):
                o = sorted(c, key=key); s = [sim[n] for n, _ in o]; s = np.array([t] + s if first(pdf) else s + [t]); a, q = place(s)
                if best is None or q > best[0]: best = (q, o, s, a)
            q, c, S, at = best; tot = at.pop(0) if first(pdf) else at.pop(); S = S[1:] if first(pdf) else S[:-1]
            span = [j for j in at if j is not None]  # printed out of order: by the name alone, close to the others
            if span:
                lo, hi = min(span) - 3, max(span) + 3; hit = sorted(((S[i, j], i, j) for i, x in enumerate(at) if x is None for j in range(max(0, lo), min(len(R), hi)) if j not in at and j != tot and S[i, j] >= .6), reverse=True)
                for _, i, j in hit:
                    if at[i] is None and j not in at: at[i] = j
            for i, x in enumerate(at):  # an older name stands elsewhere in the list (Affligem as Hekelgem)
                if x is not None and S[i, x] < .5 and span:
                    j = max((j for j in range(max(0, min(span) - 3), min(len(R), max(span) + 3)) if j not in at and j != tot), key=lambda j: S[i, j], default=None)
                    if j is not None and S[i, j] >= .75: at[i] = j
            for _ in range(3):  # two lines that carry each other's name ("De Pinte" stands before "Deinze"): the order gives way to the names
                for i, k in ((i, k) for i in range(len(at)) for k in range(i + 1, len(at)) if at[i] is not None and at[k] is not None):
                    if S[i, at[k]] + S[k, at[i]] > S[i, at[i]] + S[k, at[k]] + .15: at[i], at[k] = at[k], at[i]
                for i, x in enumerate(at):  # a line given to a town it hardly resembles, while an absent town fits it
                    if x is None: continue
                    k = max((k for k, z in enumerate(at) if z is None), key=lambda k: S[k, x], default=None)
                    if k is not None and S[k, x] > S[i, x] + .25: at[k], at[i] = x, None
            if q / len(c) < .02: at, tot = [None] * len(at), None  # not in this volume
            got.append((q / len(c), arr, c, at, tot, S))
        used = collections.Counter(j for g in got for j in [*g[3], g[4]] if j is not None); twice = sum(v > 1 for v in used.values()); weak = [(g[1], round(g[0], 2)) for g in got if g[0] < .3]
        for q, arr, c, at, tot, S in got:
            out.append({"pdf": pdf, "year": YEAR[number(pdf)], "lang": pdf[7], "side": side, "arr": "63" if arr == "63D" else arr, "total": None if tot is None or arr == "63D" else R[tot], "rows": [[n, round(float(S[i, j]), 2), R[j]] for i, ((n, _), j) in enumerate(zip(c, at)) if j is not None], "absent": [n for (n, _), j in zip(c, at) if j is None]})
        out.append({"pdf": pdf, "year": YEAR[number(pdf)], "lang": pdf[7], "side": side, "arr": None, "rows": [[None, 0, r] for j, r in enumerate(R) if j not in used]})
        said.append(f"{side}: {len(R)} lines, {sum(len(c) for c in codes.values())} towns, {sum(j is None for g in got for j in g[3])} absent, {sum(g[4] is None for g in got)} without total, {twice} lines twice, weak {weak}")
    print(pdf[7:-4], YEAR[number(pdf)], *said, sep="\n   ", flush=True); return out


def main():
    D = {f.name[:-5]: json.load(open(f, encoding="utf-8"))["rows"] for f in sorted(Path(sys.argv[1]).glob("*.pdf.json"))}
    with Pool(6) as pool: out = [x for r in pool.imap_unordered(volume, sorted(D.items(), key=lambda t: -len(t[1]))) for x in r]
    json.dump(sorted(out, key=lambda f: (f["year"], f["pdf"], f["side"], f["arr"] or "")), open(sys.argv[2], "w", encoding="utf-8", newline="\n"), ensure_ascii=False, separators=(",", ":"))


if __name__ == "__main__": main()
