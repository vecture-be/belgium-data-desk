"""Step 4 of the population movement per municipality: printed rows -> arrondissement blocks -> municipalities.

A block is the run of rows that ends with (from the volume of 1989: starts with) its printed total. Names decide only which
municipality a row belongs to, never a figure.
usage: python link.py ROWS.json OUT.json
Output: [{pdf, year, lang, arr, total: row, rows: [[nis, similarity, row]]}] with row = [page, y, labels, readings], plus the summary rows
"""
import collections, csv, difflib, json, re, sys, unicodedata
from pathlib import Path
from multiprocessing import Pool
import numpy as np
from scipy.optimize import linear_sum_assignment

V = Path(__file__).resolve().parents[1] / "vehicles"
MUN = list(csv.DictReader(open(V / "municipalities-early.csv", encoding="utf-8")))
YEAR = {"1966_01": 1966, "1967_01": 1967, "1968_01": 1968, "1969_01": 1969, "1971_02": 1970, "1972_02": 1971, "1973_02": 1972, "1974_02": 1973, "1975_02": 1974, "1976_02": 1975, "1977_02": 1976, "1978_02": 1977, "1979_02": 1978, "1980_01": 1979, "1981_01": 1980, "1982_02": 1981,
        "1983_02": 1982, "1984_01": 1983, "1985_02": 1984, "1986_02": 1985, "1987_01": 1986, "1989_01": 1987}


def fold(t):
    t = unicodedata.normalize("NFKD", t.lower()).encode("ascii", "ignore").decode()
    t = re.sub(r"\b(ste|sainte|sint|saint|st|snt)\b[.\s-]*", "s", t); return re.sub(r"[^a-z]", "", t)


def names(r):
    out = set()
    for k in ("nl", "fr"):
        for t in (r[k], re.sub(r"\s*\(.*", "", r[k]), *re.split(r"\s*/\s*", r[k])): out.add(fold(t))
    return {t for t in out if t}


# printed otherwise than in the lists: the other language only, a name broken over two lines, a later change of name
ALSO = {"73109": ["fourons"], "24134": ["montaiguzichem"], "25121": ["laneuve", "louvainlaneuve", "ottignies"], "56086": ["nalinnes"], "54010": ["comines", "komen"], "11057": ["malle"], "23105": ["hekelgem", "affligem"], "24137": ["glabbeekzuurbemde", "glabbeek"], "24132": ["orsmaalgussenhoven"], "52052": ["nivelles"], "53017": ["louvignies"], "56054": ["christophe"],
        "57087": ["briffoeil"], "83052": ["gertrude"], "25017": ["blanmont"], "25051": ["slambert"], "25071": ["smartin"], "25060": ["wastines", "wastinnes"], "92140": ["bassesambre"], "92137": ["bassesambre"], "33040": ["poelkapelle"], "92142": ["gembloux", "gemblouxsurorneau"], "52010": ["herlaimont"], "64065": ["surmeuse", "saintgeorges", "sgeorges"]}
LATER = {"54002": "54010", "11049": "11057", "23030": "23105", "24030": "24137"}  # old code -> code since 1977
DIGIT = str.maketrans("OoQDIlLiSsBZzgqUuTt", "0000111155822994477")
HAND = {"1969_01", "1971_02"}  # written by hand: read and placed by the scripts in hand/
BOTH = lambda r: {fold(a) + fold(b) for a, b in ((r["nl"], r["fr"]), (r["fr"], r["nl"]))} if r["nis"][:2] == "21" else set()  # Brussels: both names on one line
ALIAS = [(r["nis"], int(r["until"]), names(r) | BOTH(r) | set(ALSO.get(r["nis"], []))) for r in MUN]


NEW = {"32030"}  # municipalities of 1977 whose name looks like an older one


def alive(year): return [(n, a) for n, u, a in ALIAS if not (year <= 1976 and n in NEW) and ((year <= 1976 and u >= year - 1) or (year >= 1977 and u > 1976 and u >= year - 1 and n not in LATER))]
def top(row, c):
    k = collections.Counter(q[1] for q in row[3] if q[0] == c).most_common(1); return k[0][0] if k else None


def people(row):
    """total population, by majority; M + F when that is what fits"""
    t, m, f = top(row, 10), top(row, 8), top(row, 9)
    if m and f and (t is None or abs(m + f - t) > 0):
        ts = {q[1] for q in row[3] if q[0] == 10}
        if m + f in ts or t is None or t < max(m, f): return m + f
    return t or 0


HEADER = re.compile(r"(?i)^\W*(communes?|gemeenten?|arrondissements?|et|en|provinces?|provincies?)(\W+(et|en|de|van))?(\W+\S{1,3})?\W*$")
SAID = re.compile(r"(?i)\W*(t[o0]t|t [a-z]|arr)")


def blocks(rows, late, named):
    """[(rows, total row)] by adding up: a total equals the sum of the rows directly before it. Where the start is not the row
    after the previous total (headings, summaries), the start that fits is taken, and then it has to fit closely."""
    rows = [r for r in rows if len({q[0] for q in r[3]}) >= 8 and people(r) and not (r[2] and all(HEADER.match(l) for l in r[2]))]; out = []; rest = []
    if late: rows = rows[::-1]
    v = [people(r) for r in rows]; said = [any(SAID.match(l) for l in r[2]) for r in rows]; start = 0
    for j in range(len(rows)):
        s = 0; best = (9, 0)
        for i in range(j - 1, max(start, j - 190) - 1, -1):
            s += v[i]
            if j - i >= 2: best = min(best, (abs(v[j] / s - 1), i))
            if s > 1.3 * v[j]: break
        err, i = best; whole = abs(v[j] / (sum(v[start:j]) or 1) - 1)
        if said[j] and whole < .12: i = start
        elif not ((err < .0002 and id(rows[j]) not in named) or (said[j] and err < .02)): continue
        if j - i > 4 or said[j]: rest += rows[start:i]; out.append((rows[i:j], rows[j])); start = j + 1
    return out, rest + rows[start:]


def variants(label):
    parts = {fold(label), fold(re.sub(r"\(.*", "", label)), *(fold(x) for x in re.split(r"\s+[-–—=~]\s+|\(|\)", label)), fold(re.sub(r"^\W*\S{1,2}\s+", "", label)), fold(re.sub(r"\s+\S{1,2}\W*$", "", label))}
    return {p for p in parts if len(p) > 1}


def close(parts, nis_names):
    return max((difflib.SequenceMatcher(None, a, b).ratio() if a != b else 1.0 for a in parts for b in nis_names), default=0)


def both(f, body, tot, add, found):
    """until 1970 the six municipalities around Brussels with language facilities are an arrondissement of their own; its printed total is added to that of Halle-Vilvoorde"""
    add("23", body, tot); g = found.pop(); a, b = ([(collections.Counter(q[1] for q in t[3] if q[0] == c).most_common(1) or [(None, 0)])[0][0] for c in range(13)] for t in (f["total"], g["total"]))
    f["rows"] += g["rows"]; f["total"] = [*f["total"][:3], [[c, x + y, v] for c, (x, y) in enumerate(zip(a, b)) if None not in (x, y) for v in ("sum1", "sum2", "sum3")]]


def by_place(rows, codes, year):
    """names broken over two lines: the number printed beside the name in 1966 (the last three digits of the code), or the only
    municipality left between two recognised neighbours; the lists are alphabetical, as the codes are"""
    free = {n for n, _ in codes} - {r[0] for r in rows}
    if year == 1966:
        for r in rows:
            if r[0]: continue
            n = collections.Counter(m.group(1).translate(DIGIT) for l in r[2][2] for m in [re.search(r"\s(\S{3})\W*$", l)] if m); hit = [c for c in free if n.get(c[2:])]
            if len(hit) == 1: r[0], r[1] = hit[0], .9; free.discard(hit[0])
    i = 0
    while i < len(rows):
        if rows[i][0]: i += 1; continue
        j = i
        while j < len(rows) and not rows[j][0]: j += 1
        lo = rows[i - 1][0] if i else "0"; hi = rows[j][0] if j < len(rows) else "99999"; c = sorted(x for x in free if lo < x < hi); real = [r for r in rows[i:j] if (people(r[2]) or 0) > 15 and len({q[0] for q in r[2][3]}) >= 9]
        if c and len(c) == len(real):
            for r, x in zip(real, c): r[0], r[1] = x, .8; free.discard(x)
        for r in real:  # the second line of the name alone
            if r[0]: continue
            P = {p for p in set().union(*[variants(re.sub(r"\s+\S{3}\W*$", "", l) if year == 1966 else l) for l in r[2][2]]) if len(p) > 3} if r[2][2] else set()
            hit = [x for x in free if lo < x < hi and any(a.endswith(p) for a in dict(codes)[x] for p in P)]
            if len(hit) == 1: r[0], r[1] = hit[0], .8; free.discard(hit[0])
        i = j


def volume(job):
    pdf, rows = job; year = YEAR[pdf[-11:-4]]; found = []; used = set(); exact = collections.defaultdict(set)
    for n, a in alive(year):
        for t in a: exact[t].add(n[:2])
    P = {id(r): set().union(*[variants(l) for l in r[2]]) if r[2] else set() for r in rows}; A = {k: set().union(*[exact.get(t, ()) for t in p]) if p else set() for k, p in P.items()}
    rows = [r for r in rows if not (1970 < (top(r, 10) or 0) < 1990 and (top(r, 8) or 0) + (top(r, 9) or 0) != top(r, 10))]  # the date in the heading
    extra = []; bs, _ = blocks(rows, year == 1987, {k for k, v in A.items() if v})
    def add(arr, body, tot):
        if year < 1971: body = [r for r in body if people(r) > 45 or any(P[id(r)])]  # not the numbers of the columns
        c = [(n, a) for n, a in alive(year) if n[:2] == arr]
        S = np.array([[close(P[id(r)], a) for _, a in c] for r in body]); i, j = linear_sum_assignment(-S); pick = dict(zip(i, j)); used.update(id(r) for r in body + [tot])
        found.append({"pdf": pdf, "year": year, "lang": pdf[7], "arr": arr, "total": tot, "rows": [[c[pick[k]][0] if k in pick and S[k, pick[k]] >= .7 else None, round(float(S[k, pick[k]]), 2) if k in pick else 0, r] for k, r in enumerate(body)]})
        if year < 1971: by_place(found[-1]["rows"], c, year)
    for body, tot in bs:
        votes = collections.Counter(a for r in body for a in A[id(r)]); arr = votes.most_common(1)[0] if votes else ("", 0)
        if arr[1] >= max(2, .3 * len(body)) and arr[0] not in {f["arr"] for f in found}: add(arr[0], body, tot)
        elif arr[0] == "23" and arr[1] >= 2 and year < 1971: extra.append((body, tot))
    for body, tot in extra: both(next(f for f in found if f["arr"] == "23"), body, tot, add, found)
    # an arrondissement whose total was misread: the longest run of its names among the rows that are left
    good = [r for r in rows if len({q[0] for q in r[3]}) >= 8 and people(r) and not (r[2] and all(HEADER.match(l) for l in r[2]))]
    if year == 1987: good = good[::-1]
    for arr in sorted({n[:2] for n, *_ in ALIAS} - {f["arr"] for f in found}):
        best = (0, 0, 0); i = None; n = gap = 0
        for k, r in enumerate(good + [None]):
            hit = r is not None and id(r) not in used and arr in A[id(r)]
            if hit:
                if i is None: i, n = k, 0
                n += 1; gap = 0; best = max(best, (n, i, k))
            elif i is not None:
                gap += 1
                if r is None or id(r) in used or gap > 6: i = None
        n, i, k = best
        if n < 2 or not (n >= .5 * (k + 1 - i)): continue
        tot = good[k + 1] if k + 1 < len(good) and any(SAID.match(l) for l in good[k + 1][2]) and id(good[k + 1]) not in used else None
        if tot is None and k + 2 < len(good) and any(SAID.match(l) for l in good[k + 2][2]) and id(good[k + 1]) not in used: k += 1; tot = good[k + 1]
        add(arr, good[i:k + 1], tot)
    rest = [r for r in rows if id(r) not in used]; weak = [(f["arr"], r[1], r[2][2][:1]) for f in found for r in f["rows"] if not r[0]]
    print(pdf[7], year, len(found), "arr", sum(len(f["rows"]) for f in found), "rows, no name", len(weak), "missing", sorted({n[:2] for n, *_ in ALIAS} - {f["arr"] for f in found}), "no total", [f["arr"] for f in found if not f["total"]], flush=True)
    return found + [{"pdf": pdf, "year": year, "lang": pdf[7], "arr": None, "rows": [[None, 0, r] for r in rest]}]


def main():
    D = json.load(open(sys.argv[1], encoding="utf-8"))
    with Pool(6) as pool: out = [x for r in pool.imap(volume, sorted(((k, v) for k, v in D.items() if k[-11:-4] in YEAR and k[-11:-4] not in HAND), key=lambda t: -len(t[1]))) for x in r]
    json.dump(out, open(sys.argv[2], "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))


if __name__ == "__main__": main()
