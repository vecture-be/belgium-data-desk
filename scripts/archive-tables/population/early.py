"""Step 5 for 1966-1970, printed in one bilingual edition only: every place is solved over the five years together.

The most likely readings are chosen for which men + women = total and population + births + arrivals - deaths - departures = population
a year later; an exchange costs as much as it was read less often. After that the municipalities have to add up to the printed total.
usage: python early.py LINK.json ROWS.json OUT.json      (same output as solve.py)
"""
import collections, csv, json, sys
from pathlib import Path
import numpy as np
sys.path.insert(0, str(Path(__file__).parent))
from solve import swap, FLOWS, N, PM, PF, PT
YS = range(1966, 1971); F = Path(__file__).with_name("read-by-eye-early.csv"); MISS = 6.
EYE = {(int(r[0]), r[1], int(r[2])): int(r[3]) for r in list(csv.reader(open(F)))[1:]} if F.exists() else {}

# whole handwritten lines read on the page by eye: one more reader with a heavy vote, proven by the sums like every other reading
LINES = {(int(r[0]), r[1]): list(map(int, r[2:])) for r in list(csv.reader(open(Path(__file__).with_name("lines-by-eye.csv"))))[1:]}

PAGE = {(1969, "24119"): 12, (1970, "73010"): 35, (1970, "91136"): 45, (1966, "T21"): 9, (1968, "T55"): 27}  # T: printed total, read in the recapitulation


def counters(row):
    C = [collections.Counter() for _ in range(N)]
    for c, v, _ in row[3]: C[c][v] += 1
    return C


def pops(C):
    """readings of men and women: [(score, men, women, total printed so)]"""
    out = {}
    for m, a in C[PM].most_common(10):
        for f, b in C[PF].most_common(10):
            t = C[PT][m + f]; out[m, f] = (a + b + t if t else a + b - 4, bool(t))
    if not out: return []
    # men or women misread, the total and the other one read well: not computed, only noticed (left empty later)
    return sorted(((s, m, f, t) for (m, f), (s, t) in out.items()), reverse=True)[:14]


def flows(C, s):
    """change of the population -> (score, births, arrivals, deaths, departures)"""
    _, i1, i2, o1, o2 = FLOWS[s]; best = {}; T = [C[c].most_common(5) or [(0, 0)] for c in (i1, i2, o1, o2)]
    for b, p in T[0]:
        for i, q in T[1]:
            for d, r in T[2]:
                for e, w in T[3]:
                    k = b + i - d - e; v = p + q + r + w
                    if k not in best or v > best[k][0]: best[k] = (v, b, i, d, e)
    return best


def place(Cs):
    """year -> values; the best path through the years"""
    ys = [y for y in YS if y in Cs]; X = {y: [c.most_common(1)[0][0] if c else None for c in Cs[y]] for y in ys}; back = {}; prev = None
    for y in ys:
        P = pops(Cs[y]) or [(0, None, None, False)]; W = [flows(Cs[y], s) for s in (0, 1)]; top = [max(w.values()) for w in W]; cur = []
        for j, (s, m, f, t) in enumerate(P):
            opts = []
            for i, (q, pm, pf) in enumerate(prev if prev and y - 1 in Cs else [(max((p[0] for p in prev), default=0) if prev else 0, None, None)]):
                g = [w.get(a - b) if None not in (a, b) else None for w, a, b in ((W[0], m, pm), (W[1], f, pf))]
                v = q + s - (4 if pm and m and abs((m + f) / (pm + pf or 1) - 1) > .15 else 0) + sum((a[0] if a and a[0] >= z[0] - MISS else z[0] - MISS) for a, z in zip(g, top)); opts.append((v, i, [a if a and a[0] >= z[0] - MISS else z for a, z in zip(g, top)]))
            v, i, g = max(opts, key=lambda o: o[0]); back[y, j] = (i, m, f, g); cur.append((v, m, f))
        prev = cur
    j = max(range(len(prev)), key=lambda k: prev[k][0])
    for y in reversed(ys):
        i, m, f, g = back[y, j]; x = X[y]
        if m is not None: x[PM], x[PF] = m, f; x[PT] = m + f
        for s in (0, 1):
            for c, v in zip(FLOWS[s][1:], g[s][1:]): x[c] = v
        j = i if y - 1 in Cs else (max(range(len([k for k in back if k[0] == y - 1])), key=lambda k: back[y - 1, k][1] or 0) if any(k[0] == y - 1 for k in back) else 0)
    return X


def flows_more(C, s, k, x, fixed):
    """births, arrivals, deaths, departures for a known change k, among more readings; only when one choice is clearly the best"""
    T = [[(x[c], C[c][x[c]])] if c in fixed else C[c].most_common(9) or [(0, 0)] for c in FLOWS[s][1:]]; top = sum(t[0][1] for t in T); right = {}; best = []
    for d, r in T[2]:
        for e, w in T[3]: right.setdefault(d + e, []).append((r + w, d, e))
    for b, p in T[0]:
        for i, q in T[1]:
            for v, d, e in right.get(b + i - k, ()): best.append((top - p - q - v, b, i, d, e))
    best.sort(); return best[0] if best and best[0][0] <= 9 and (len(best) == 1 or best[1][0] - best[0][0] >= 2) else None


def combine(cells, d, most=13, beam=60000):
    """as swap(), for any number of exchanges when few cells are left; [(cell, value)] or None unless one choice is clearly the best"""
    S = {0: [(0, ())]}
    for k, (sign, x, c) in cells.items():
        now = c[x]; opts = [(0, 0, None)] + [(sign * (v - x), max(.5, now - n), (k, v)) for v, n in c.most_common(9) if v != x]; N2 = {}
        for t, L in S.items():
            for dv, q, ch in opts:
                for p, how in L:
                    if p + q <= most: N2.setdefault(t + dv, []).append((p + q, how + (ch,) if ch else how))
        S = {t: sorted(L)[:2] for t, L in N2.items()}
        if len(S) > beam: S = dict(sorted(S.items(), key=lambda t: t[1][0][0])[:beam])
    b = S.get(d)
    return None if not b or (len(b) > 1 and b[1][0] - b[0][0] < 2) else b[0][1]


def main():
    L, rows = json.load(open(sys.argv[1], encoding="utf-8")), json.load(open(sys.argv[2], encoding="utf-8")); C = collections.defaultdict(dict); src = {}
    for f in L:
        y = f["year"]
        if f["arr"] and f["total"]: C["T" + f["arr"]][y] = counters(f["total"]); src["T" + f["arr"], y] = [f["pdf"], f["total"][0]]
        for n, q, r in f["rows"]:
            if n and (n not in C or y not in C[n]): C[n][y] = counters(r); src[n, y] = [f["pdf"], r[0], q, r[1]]
    # the totals are printed a second time, in the recapitulation of the province
    year = {f["pdf"]: f["year"] for f in L}; again = collections.Counter()
    for pdf, rs in rows.items():
        y = year[pdf]; tot = {k: C[k][y] for k in C if k[0] == "T" and y in C[k]}; top = {k: [c.most_common(1)[0][0] if c else None for c in v] for k, v in tot.items()}
        for r in rs:
            c = counters(r); m = [x.most_common(1)[0][0] if x else None for x in c]
            if sum(v is not None for v in m) < 10: continue
            n, k = max((sum(a == b and (a or 0) > 9 for a, b in zip(m, t)), k) for k, t in top.items())
            if n >= 6 and [r[0], r[1]] != src[k, y][1:2] and not (src[k, y][1] == r[0] and n == sum(v is not None for v in m)):
                for a, b in zip(tot[k], c): a.update(b)
                again[y] += 1
    print("totals printed twice", dict(again))
    for (y, n), l in LINES.items():
        if y not in C[n]: C[n][y] = [collections.Counter() for _ in range(N)]; src[n, y] = [next(f["pdf"] for f in L if f["year"] == y), PAGE[y, n], 0, 0]  # line no reader found
        for c, v in enumerate(l): C[n][y][c][v] += 14
    for (y, n, c), v in EYE.items():
        if y in C.get(n, {}):
            if n[0] == "T": C[n][y][c] = collections.Counter({v: 30})
            else: C[n][y][c][v] += 14
    for n, ys in C.items():  # a place does not change by a fifth from one year to the next: such readings go, when there is another one
        mid = {c: sorted(v for k in ys.values() for v, _ in k[c].most_common(1)) for c in (PM, PF, PT)}; w = .06 if n[0] == "T" else .2
        for k in ys.values():
            for c in (PM, PF, PT):
                if not mid[c]: continue
                m = mid[c][len(mid[c]) // 2]; keep = {v: q for v, q in k[c].items() if abs(v - m) <= w * m + 12 or q >= 14}
                if keep and m > 60: k[c] = collections.Counter(keep)
    X = {(y, n): x for n in C for y, x in place(C[n]).items()}
    def gap(y, n, s):
        a, b = X.get((y - 1, n)), X[y, n]; p, i1, i2, o1, o2 = FLOWS[s]
        if not a or a[p] is None or any(b[c] is None for c in FLOWS[s]): return None
        return b[p] - a[p] - b[i1] - b[i2] + b[o1] + b[o2]
    mode = lambda y, n, c: (C[n][y][c].most_common(1) or [(None, 0)])[0][0]
    def moved(y, n, cs): return sum(X[y, n][c] != mode(y, n, c) for c in cs)
    members = collections.defaultdict(list); fixes = collections.Counter()
    for y, n in X:
        if n[0] != "T": members[y, n[:2]].append(n)
    def off(y, a, c):
        t = X.get((y, "T" + a)); v = [X[y, n][c] for n in members[y, a]]
        return None if not t or t[c] is None or sum(x is None for x in v) else t[c] - sum(v)
    def three(y, n): x = X[y, n]; return None not in x[PM:PT + 1] and x[PM] + x[PF] == x[PT] and C[n][y][PT][x[PT]] > 0
    for turn in range(7):
        if turn > 2:  # sums of one place that miss by one or more readings, population known on both sides
            shut = collections.defaultdict(set)
            for y, a in members:
                for c in range(N):
                    if off(y, a, c) == 0: shut[y, a].add(c)
            for (y, n), x in X.items():
                for s in (0, 1):
                    g = gap(y, n, s)
                    if g and (three(y, n) or n[0] == "T") and three(y - 1, n):
                        b = flows_more(C[n][y], s, x[PM + s] - X[y - 1, n][PM + s], x, shut[y, n[:2] if n[0] != "T" else n[1:]])
                        if b: fixes["place"] += 1; x[FLOWS[s][1]], x[FLOWS[s][2]], x[FLOWS[s][3]], x[FLOWS[s][4]] = b[1:]
        for (y, a), ns in members.items():
            for c in range(N):
                for n in ns:
                    if c == PT and None not in X[y, n][PM:PT]: X[y, n][PT] = X[y, n][PM] + X[y, n][PF]  # after an exchange in the columns of men or women
                    if X[y, n][c] is None and not C[n][y][c] and c > PT: X[y, n][c] = 0; C[n][y][c][0] = 1  # a dash no pass has read; the column has to close with it
                d = off(y, a, c)
                if not d: continue
                cells = {n: (1, X[y, n][c], C[n][y][c]) for n in ns}; cells["~"] = (-1, X[y, "T" + a][c], C["T" + a][y][c])
                if c <= PT and turn != 3:
                    s = c % 2 if c < PM else c - PM
                    for n in ns + ["T" + a]:
                        ok = (s < 2 and (gap(y, n, s) == 0 or c >= PM and (y + 1, n) in X and gap(y + 1, n, s) == 0)) or (c >= PM and None not in X[y, n][PM:PT + 1] and X[y, n][PM] + X[y, n][PF] == X[y, n][PT])
                        if ok: cells.pop("~" if n[0] == "T" else n)
                if turn > 3:
                    if 0 < len(cells) <= 14:
                        b = combine(cells, d)
                        if b:
                            for k, v in b: X[y, "T" + a if k == "~" else k][c] = v
                            fixes[f"few left {len(b)}"] += 1
                    continue
                b = swap(cells, d, 1 if turn == 0 else 2, 5)
                if b and b[0] <= (5, 6, 8, 8)[min(turn, 3)]:
                    for k, v in b[1]: X[y, "T" + a if k == "~" else k][c] = v
                    fixes[f"column {len(b[1])}"] += 1
    # two misread cells can cancel out and close a column. The row tells: its year chain fails, or men + women is not the printed total.
    # Put right only where the printed total and the chain agree on one value, or one other reading of one movement closes the chain.
    for _ in range(3):
        for (y, n), x in X.items():
            if n[0] == "T": continue
            for s in (0, 1):
                p, o = PM + s, PF - s; g = gap(y, n, s); h = gap(y + 1, n, s) if (y + 1, n) in X else None
                if not g and not h or None in x[PM:PT]: continue
                new = {x[p] - g if g else None, x[p] + h if h else None} - {None}
                new = [v for v in new if v > 0 and C[n][y][PT][v + x[o]] >= 3 and not (C[n][y][PT][x[PT]] >= 3 and x[PM] + x[PF] == x[PT])]
                if len(new) == 1: x[p] = new[0]; x[PT] = x[PM] + x[PF]; fixes["row"] += 1; continue
                if g and (three(y, n) and (y - 1, n) in X and three(y - 1, n)):
                    alt = [(c, x[c] + t * g) for c, t in zip(FLOWS[s][1:], (1, 1, -1, -1)) if C[n][y][c][x[c] + t * g] >= 3]
                    if len(alt) == 1: x[alt[0][0]] = alt[0][1]; fixes["row flow"] += 1
    print(dict(fixes))
    closed = {(y, a, c) for y, a in members for c in range(N) if off(y, a, c) == 0}
    # two movements of one place misread alike leave its year chain intact; where two such columns miss the printed total, the chain alone is no proof
    loose = {(y, a, s) for y, a in members for s in (0, 1) if sum((y, a, c) not in closed for c in FLOWS[s][1:]) > 1}; out = []; tally = collections.defaultdict(collections.Counter)
    for (y, n), x in sorted(X.items()):
        if n[0] == "T": continue
        G = [gap(y, n, 0), gap(y, n, 1)]; proof = []
        def chain(yy, s):  # a sum that needs more than one exchanged reading proves nothing
            return (yy, n) in X and (yy - 1, n) in X and gap(yy, n, s) == 0 and moved(yy, n, FLOWS[s]) + moved(yy - 1, n, FLOWS[s][:1]) <= 1
        both = three(y, n) and moved(y, n, (PM, PF, PT)) <= 1
        for c, v in enumerate(x):
            s = c % 2 if c < PM else c - PM; p = "".join((["k"] if (y, n[:2], c) in closed else []) + (["c"] if c < PT and (c >= PM or (y, n[:2], s) not in loose) and (chain(y, s) or c >= PM and chain(y + 1, s)) else []) + (["r"] if PM <= c <= PT and both else [])) if v is not None else ""
            # only its column speaks for it, and the row speaks against it
            if p == "k" and c < PT and any((yy, n) in X and gap(yy, n, s) for yy in ((y,) if c < PM else (y, y + 1))): p = ""
            if p in ("k", "c") and PM <= c <= PT and not three(y, n): p = ""  # population: column and chain together, or one of them and the printed total
            if c == PT and not p and proof[PM][0] and proof[PF][0] and x[PM] + x[PF] == v: p = "c"  # both parts proven, their sum
            proof.append((p, 1)); tally[y]["proven" if p else "open"] += v is not None; tally[y]["empty"] += v is None
        q = src[n, y]; out.append({"year": y, "nis": n, "x": x, "proof": proof, "src": {"F": q}, "gap": G})
    tot = [{"year": y, "arr": n[1:], "x": x, "closed": [(y, n[1:], c) in closed for c in range(N)], "row": None not in x[PM:PT + 1] and x[PM] + x[PF] == x[PT], "src": {"F": src[n, y]}} for (y, n), x in sorted(X.items()) if n[0] == "T"]
    json.dump({"rows": out, "totals": tot}, open(sys.argv[3], "w"), separators=(",", ":"))
    for y in YS: t = tally[y]; print(y, "municipalities", sum(r["year"] == y for r in out), "columns closed", sum(k[0] == y for k in closed), "of", 43 * (12 if y < 1968 else 13), "chains", sum(g == 0 for r in out if r["year"] == y for g in r["gap"]), dict(t), f"{t['proven'] / max(1, t['proven'] + t['open']):.1%}")


if __name__ == "__main__": main()
