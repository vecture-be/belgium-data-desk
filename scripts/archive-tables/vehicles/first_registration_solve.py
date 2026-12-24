"""Step 2: choose between the readings of a cell by the sums it belongs to.

A cell stands in three or four printed sums: fuels, provinces, years, and II A = II C + II D. The most frequent reading is taken first; a figure changes
only when that closes sums without opening others. A value that no pass read is taken only when two or more sums ask for the same figure; those are listed for a look at the scan.
usage: python first_registration_solve.py READINGS.json OUT.json [year ...]
"""
import collections, json, sys
from multiprocessing import Pool

OLD = ["antwerp", "brabant", "hainaut", "liege", "limburg", "luxembourg", "namur", "east_flanders", "west_flanders"]
FL = ["antwerp", "flemish_brabant", "limburg", "east_flanders", "west_flanders"]; WA = ["walloon_brabant", "hainaut", "liege", "luxembourg", "namur"]

# lines no pass read, taken from the scan
READ = {("1977", "A", 19, 5, c): v for c, v in zip([*OLD, "belgium"], (466218, 711391, 356092, 302521, 203537, 62923, 114268, 354321, 300061, 2871332))}


def sums(y):
    """[(whole, parts)]; the regional totals of 1995 and 1996 include the cars of Brussels, divided over both"""
    split = [("belgium", OLD)] if y < 1995 else [("belgium", ["brussels", *FL, *WA]), ("belgium", ["flanders", "wallonia"])] if y < 1997 else [("flanders", FL), ("wallonia", WA), ("belgium", ["brussels", "flanders", "wallonia"])]
    cols = list(dict.fromkeys(c for w, p in split for c in [w, *p])); out = []
    for t in "ACD":
        for r in [5] if t == "A" else range(6):
            for b in range(20): out += [((t, b, r, w), [(t, b, r, c) for c in p]) for w, p in split]
            out += [((t, 19, r, c), [(t, b, r, c) for b in range(19)]) for c in cols]
        if t != "A": out += [((t, b, 5, c), [(t, b, r, c) for r in range(5)]) for b in range(20) for c in cols]
    return out + [(("A", b, 5, c), [("C", b, 5, c), ("D", b, 5, c)]) for b in range(20) for c in cols]


def solve(job):
    y, R = job; votes = {}
    for k, v in R.items():
        t, b, r, c, *_ = k.split("|"); q = collections.Counter()
        for s, lang, kind, *_ in v:
            if s is not None: q[int(s or 0)] += 1 if s else .6
        votes[t, int(b), int(r), c] = q
    for (v, *k), n in READ.items():
        if v == str(y): votes[tuple(k)] = collections.Counter({n: 99})
    S = sums(y); inn = collections.defaultdict(list)
    for i, (w, p) in enumerate(S):
        inn[w].append((i, 1))
        for c in p: inn[c].append((i, -1))
    X = {c: votes[c].most_common(1)[0][0] if votes.get(c) else 0 for c in inn}; d = [X[w] - sum(X[c] for c in p) for w, p in S]; start = sum(map(bool, d)); implied = {}

    def gain(c, v):
        e = v - X[c]; return sum((d[i] != 0) - (d[i] + g * e != 0) for i, g in inn[c])

    def put(c, v):
        e = v - X[c]; X[c] = v
        for i, g in inn[c]: d[i] += g * e

    def share(c, v): q = votes.get(c) or {}; return q.get(v, 0) / (sum(q.values()) or 1)
    for _ in range(4000):
        bad = {c for i, x in enumerate(d) if x for c in [S[i][0], *S[i][1]]}; best = None
        for c in bad:
            need = {X[c] - g * d[i] for i, g in inn[c] if d[i]}
            for v in need | set(votes.get(c) or ()):
                if v == X[c] or v < 0: continue
                n = gain(c, v); read = share(c, v) > 0
                if n < (1 if read else 2): continue
                k = (n, share(c, v), -share(c, X[c]))
                if best is None or k > best[0]: best = (k, c, v)
        if not best: break
        put(best[1], best[2])
    unread = {"|".join(map(str, c)): [X[c], sum(d[i] == 0 for i, _ in inn[c]), len(inn[c]), {str(a): b for a, b in (votes.get(c) or {}).items()}] for c in inn if not share(c, X[c])}
    open_ = [("|".join(map(str, S[i][0])), "|".join(map(str, S[i][1][0])), x) for i, x in enumerate(d) if x]
    return y, {"|".join(map(str, c)): v for c, v in X.items()}, unread, open_, start, len(S)


def main():
    R = json.load(open(sys.argv[1])); only = set(sys.argv[3:]); out = {}
    with Pool(12) as pool:
        for y, X, unread, op, start, n in pool.imap(solve, [(int(y), v) for y, v in sorted(R.items()) if not only or y in only], 1):
            out[y] = {"cells": X, "unread": unread, "open": op}; print(y, "sums", n, "open at first", start, "open", len(op), "| no reading", len(unread), "| cells", len(X), "country", X["A|19|5|belgium"], X["C|19|5|belgium"], X["D|19|5|belgium"])
    json.dump(out, open(sys.argv[2], "w"))


if __name__ == "__main__": main()
