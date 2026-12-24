"""Step 5 of the population movement per municipality: one figure per cell, and the proof for it.

Readings of the Dutch and the French volume are counted together. Three independent sums can prove a figure:
  column  the municipalities add up to the printed total of the arrondissement
  chain   population = population a year earlier + births + immigration - deaths - emigration, per sex
  row     men + women = total population
Where a sum fails, another reading of the same cell may take the place of the most read one, but only if exactly one such
exchange (or the clearly cheapest) makes the sum right. No figure is ever computed from the others.
usage: python solve.py LINK.json OUT.json
"""
import collections, csv, json, sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).parent))
from link import alive, close, variants
N = 13; PM, PF, PT = 8, 9, 10
EYE = {(int(r[0]), r[1], int(r[2])): int(r[3]) for r in list(csv.reader(open(Path(__file__).with_name("read-by-eye.csv"))))[1:]}  # misread by every pass, read again on the scan
FLOWS = {0: (PM, 0, 2, 4, 6), 1: (PF, 1, 3, 5, 7)}  # per sex: population, births, immigration, deaths, emigration


def modal(row): return [(collections.Counter(q[1] for q in row[3] if q[0] == c).most_common(1) or [(None, 0)])[0][0] for c in range(N)]


def same(a, b): return sum(x is not None and x == y for x, y in zip(a, b))


# seen on the page: Sint-Gillis-bij-Dendermonde is printed over two lines, the second reads "Dendermonde" like the town itself
PRINTED = {(1971, 10180): "42021", (1971, 9010): "42006"}  # year, population -> code
FIXED = {(y, n) for (y, _), n in PRINTED.items()}


def variants_of(r): return set().union(*[variants(l) for l in r[2]]) if r[2] else set()


def gather(L):
    """year -> code -> lang -> row; unnamed rows are recognised by their figures in the other volume or by name and size"""
    M = collections.defaultdict(lambda: collections.defaultdict(dict)); T = collections.defaultdict(lambda: collections.defaultdict(dict)); free = collections.defaultdict(list); arr = {}
    for f in L:
        y, l = f["year"], f["lang"]
        if f["arr"] and f["total"]: T[y][f["arr"]][l] = [f["total"], f["pdf"]]
        for nis, q, r in f["rows"]:
            if nis: M[y][nis][l] = [r, f["pdf"], q]
            else: free[y].append((l, f["arr"], r, f["pdf"]))
    done = collections.Counter(); clash = []
    def sizes(y, n): return [modal(w[0])[PT] for z in (y - 2, y - 1, y + 1, y + 2) for w in M.get(z, {}).get(n, {}).values() if (z <= 1976) == (y <= 1976) and modal(w[0])[PT]]
    def fits(y, n, m, tol):
        near = sorted(sizes(y, n)); side = [[modal(w[0])[PT] for w in M.get(z, {}).get(n, {}).values()] for z in (y - 1, y + 1)]
        if m[PT] and all(side) and all(p for v in side for p in v) and (y - 1 <= 1976) == (y + 1 <= 1976) and min(map(min, side)) <= m[PT] <= max(map(max, side)): return True  # between the year before and the year after
        return bool(near and m[PT]) and abs(m[PT] / near[len(near) // 2] - 1) < tol
    def place(pool):
        left = []
        for y in sorted({p[0] for p in pool}):
            known = {(n, l): modal(v[l][0]) for n, v in M[y].items() for l in v}; tot = {(a, l): modal(v[l][0]) for a, v in T[y].items() for l in v}
            for _, l, a, r, pdf in [p for p in pool if p[0] == y]:
                m = modal(r); o = "F" if l == "N" else "N"
                best = max(((same(m, k), n) for (n, ll), k in known.items() if ll == o and l not in M[y][n]), default=(0, None)); t = max(((same(m, k), n) for (n, ll), k in tot.items()), default=(0, None))
                if t[0] >= 8 and t[0] >= best[0]: T[y][t[1]].setdefault(l + "2" if l in T[y][t[1]] else l, [r, pdf]); done["total"] += 1
                elif best[0] >= 8: M[y][best[1]][l] = [r, pdf, 0]; done["by figures"] += 1
                elif m[PT] and m[PT] > 3: left.append((y, l, a, r, pdf))
        out = []
        for y, l, arr, r, pdf in sorted(left, key=lambda t: abs(t[0] - 1974)):  # by name, if the size fits the years around it
            P = variants_of(r); m = modal(r); cand = []
            for n, a in alive(y):
                if l in M[y].get(n, {}): continue
                q = close(P, a) if P else 0
                if (q >= .95 and fits(y, n, m, .12)) or (q >= .8 and fits(y, n, m, .04)) or (arr == n[:2] and q < .8 and fits(y, n, m, .05) and (not P or q > .4)): cand.append((q, n))  # an unreadable name inside its block: the size alone
            cand.sort(reverse=True)
            if cand and (len(cand) == 1 or cand[0][0] > cand[1][0] + .05): M[y][cand[0][1]][l] = [r, pdf, cand[0][0]]; done["by name and size"] += 1
            else: out.append((y, l, arr, r, pdf))
        return out
    for (y, size), n in PRINTED.items():
        for k, v in list(M[y].items()):
            for l in list(v):
                if modal(v[l][0])[PT] == size and k != n: r = v.pop(l); M[y][n][l] = r
        for f in list(free[y]):
            if modal(f[2])[PT] == size and f[1] == n[:2]: M[y][n][f[0]] = [f[2], f[3], 1.0]; free[y].remove(f)
    M = collections.defaultdict(lambda: collections.defaultdict(dict), {y: collections.defaultdict(dict, {n: v for n, v in m.items() if v}) for y, m in M.items()})
    pool = place([(y, *f) for y in free for f in free[y]])
    for turn in range(3):
        # the two volumes print the same table: rows that contradict each other cannot both carry this name
        clash = []
        for y in M:
            for n in list(M[y]):
                v = M[y][n]; ls = [l for l in ("F", "N") if l in v]
                if len(ls) < 2 or same(modal(v[ls[0]][0]), modal(v[ls[1]][0])) >= 6: continue
                ok = [l for l in ls if fits(y, n, modal(v[l][0]), .06)]; done["volumes contradict"] += 1
                for l in ls:
                    if ok != [l]: pool.append((y, l, n[:2], v[l][0], v[l][1])); del v[l]
                if not v: del M[y][n]; clash.append((y, n))
        for y in M:  # one row under two names, one from each volume: the name whose other years fit best
            one = [n for n, v in M[y].items() if len(v) == 1]
            for n in [n for n in one if "F" in M[y][n]]:
                k = next((k for k in one if "N" in M[y][k] and k[:2] == n[:2] and same(modal(M[y][n]["F"][0]), modal(M[y][k]["N"][0])) >= 9), None) if n in M[y] else None
                if not k: continue
                m = modal(M[y][n]["F"][0]); good, bad = sorted((n, k), key=lambda c: (-min(len(sizes(y, c)), 3), min((abs(m[PT] / p - 1) for p in sizes(y, c)), default=9)))
                v = {**M[y].pop(n), **M[y].pop(k)}; M[y][good] = v; one.remove(k); done["one row, two names"] += 1
        for y in M:  # one volume alone: the size has to be likely, and a municipality no other year knows needs both volumes
            for n in list(M[y]):
                if (y, n) in FIXED: continue
                v = M[y][n]; near = sizes(y, n)
                if len(v) == 1 and y != 1986 and (not near or not fits(y, n, modal(next(iter(v.values()))[0]), .25)):
                    l = next(iter(v)); pool.append((y, l, n[:2], *v[l][:2])); del M[y][n]; done["one volume, unlikely"] += 1
        pool = place(pool); keep = []
        # rows both volumes print alike and that no other year can confirm (a municipality that disappeared after 1971)
        for p in pool:
            if any(p is q for q in keep): continue
            mate = next((q for q in pool if q[0] == p[0] and q[1] == "N" and p[1] == "F" and same(modal(p[3]), modal(q[3])) >= 9), None)
            if mate: P = variants_of(p[3]) | variants_of(mate[3]); c = [n for n, a in alive(p[0]) if n[:2] == p[2] and n not in M[p[0]] and close(P, a) >= .95 and (not sizes(p[0], n) or fits(p[0], n, modal(p[3]), .25))]
            if mate and len(c) > 1: c = [n for n in c if n in {k for k, a in alive(p[0]) if close(variants_of(p[3]), a) >= .95} and sizes(p[0], n)]  # the volume whose names stand right
            if mate and len(c) == 1: M[p[0]][c[0]] = {"F": [p[3], p[4], 1.0], "N": [mate[3], mate[4], 1.0]}; done["both volumes alike"] += 1; keep += [p, mate]
        pool = [p for p in pool if not any(p is q for q in keep)]
    done["left"] = len(pool); clash = [k for k in clash if k[1] not in M[k[0]] or not M[k[0]][k[1]]]
    print(dict(done)); print("contradicted, left out:", clash[:20], len(clash)); return M, T


def votes(cells):
    """value -> votes; a value seen in both volumes counts extra"""
    C = [collections.Counter() for _ in range(N)]; S = [collections.defaultdict(set) for _ in range(N)]
    for l, v in cells.items():
        for c, x, _ in v[0][3]: C[c][x] += 1; S[c][x].add(l[0])
    for c in range(N):
        for x in C[c]: C[c][x] += 2 * (len(S[c][x]) - 1)
    return C


def swap(cells, need, depth=2, pool=4):
    """cheapest exchanges [(key, value)] that change the sum by `need`; cells: key -> (sign, value, Counter). None unless clear"""
    alt = []
    for k, (s, x, C) in cells.items():
        top = C[x] if x is not None else 0
        for v, n in C.most_common(pool + 1):
            if v != x: alt.append((top - n, s * (v - (x or 0)), k, v))
    alt.sort(key=lambda a: a[0]); best = [(a[0], [(a[2], a[3])]) for a in alt if a[1] == need]
    if depth > 1 and (not best or min(b[0] for b in best) > 3):
        by = collections.defaultdict(list)
        for a in alt: by[a[1]].append(a)
        for a in alt[:400]:
            for b in by.get(need - a[1], ()):
                if a[2] < b[2] and a[0] + b[0] <= 9: best.append((a[0] + b[0] + 1.5, [(a[2], a[3]), (b[2], b[3])]))
    best.sort(key=lambda b: b[0])
    return best[0] if best and (len(best) == 1 or best[1][0] - best[0][0] >= 2) else None


def solve(M, T):
    C = {(y, n): votes(v) for y in M for n, v in M[y].items()}; K = {(y, a): votes(v) for y in T for a, v in T[y].items()}
    X = {k: [c.most_common(1)[0][0] if c else None for c in v] for k, v in C.items()}; Z = {k: [c.most_common(1)[0][0] if c else None for c in v] for k, v in K.items()}
    for (y, n, c), v in EYE.items():
        if (y, n) in X: X[y, n][c] = v; C[y, n][c] = collections.Counter({v: 20})
    def triple(x, c):
        if x[PM] is not None and x[PF] is not None and x[PM] + x[PF] == x[PT]: return True
        best = sorted(((c[PM][m] + c[PF][f] + c[PT][m + f], m, f) for m, _ in c[PM].most_common(5) for f, _ in c[PF].most_common(5) if m + f in c[PT]), reverse=True)
        if best and (len(best) == 1 or best[0][0] > best[1][0] + 1): x[PM], x[PF] = best[0][1:]; x[PT] = x[PM] + x[PF]; return True
        return False
    row = {k: triple(X[k], C[k]) for k in X}; row.update({("T",) + k: triple(Z[k], K[k]) for k in Z})
    def gap(y, n, s):
        a, b = X.get((y - 1, n)), X[y, n]; p, i1, i2, o1, o2 = FLOWS[s]
        if not a or y == 1977 or a[p] is None or any(b[c] is None for c in FLOWS[s]): return None
        return b[p] - a[p] - b[i1] - b[i2] + b[o1] + b[o2]
    members = collections.defaultdict(list)
    for y, n in X: members[y, n[:2]].append(n)
    closed = set(); fixes = collections.Counter()
    for turn in range(3):
        for (y, a), ns in members.items():
            if (y, a) not in Z: continue
            for c in range(N):
                t = Z[y, a][c]
                if (y, a, c) in closed or t is None: continue
                d = t - sum(X[y, n][c] or 0 for n in ns); none = [n for n in ns if X[y, n][c] is None]
                if not d and none:  # the column is complete without them: dashes that no pass has read
                    for n in none: X[y, n][c] = 0
                    none = []
                if not d and not none: closed.add((y, a, c)); continue
                if none or not d: continue
                cells = {n: (1, X[y, n][c], C[y, n][c]) for n in ns}; cells["~"] = (-1, t, K[y, a][c])
                # a cell whose chain already closes is not up for exchange
                for n in ns:
                    if c < PT and gap(y, n, c % 2 if c < PM else c - PM) == 0: del cells[n]
                b = swap(cells, d, 2 if turn else 1)
                if b and b[0] <= (6 if turn else 5) + (3 if turn == 2 else 0):
                    for k, v in b[1]:
                        if k == "~": Z[y, a][c] = v
                        else: X[y, k][c] = v
                    closed.add((y, a, c)); fixes[f"column {len(b[1])}"] += 1
        for y, n in X:
            for s in (0, 1):
                g = gap(y, n, s)
                if not g: continue
                f = FLOWS[s]; cells = {("p", f[0]): (1, X[y - 1, n][f[0]], C[y - 1, n][f[0]]), (f[0],): (-1, X[y, n][f[0]], C[y, n][f[0]])}
                cells.update({(k,): (1 if i < 2 else -1, X[y, n][k], C[y, n][k]) for i, k in enumerate(f[1:])}); a = n[:2]
                cells = {str(k): v for k, v in cells.items() if ((y - 1 if k[0] == "p" else y), a, k[-1]) not in closed and not (k[-1] >= PM and row[(y - 1 if k[0] == "p" else y), n])}
                b = swap(cells, g, 1)
                if b and b[0] <= 7:
                    k, v = b[1][0]; k = eval(k); X[(y - 1 if k[0] == "p" else y), n][k[-1]] = v; fixes["chain"] += 1
        row = {k: triple(X[k], C[k]) for k in X}
    closed = {(y, a, c) for (y, a), ns in members.items() if (y, a) in Z for c in range(N) if None not in (v := [X[y, n][c] for n in ns]) and sum(v) == Z[y, a][c]}  # judged on the final figures
    return X, Z, C, K, members, closed, {(y, n, s) for y, n in X for s in (0, 1) if gap(y, n, s) == 0}, {k for k, v in row.items() if v and len(k) == 2}, gap, fixes


def main():
    M, T = gather(json.load(open(sys.argv[1], encoding="utf-8"))); X, Z, C, K, members, closed, chain, row, gap, fixes = solve(M, T); print(dict(fixes))
    out = []; tally = collections.defaultdict(collections.Counter)
    for (y, n), x in sorted(X.items()):
        proof = []
        for c, v in enumerate(x):
            p = "".join((["k"] if (y, n[:2], c) in closed else []) + (["c"] if c < PT and ((y, n, c % 2 if c < PM else c - PM) in chain or (c in (PM, PF) and (y + 1, n, c - PM) in chain)) else []) + (["r"] if PM <= c <= PT and (y, n) in row else []))
            two = ["eye"] * 2 if (y, n, c) in EYE else [l for l in M[y][n] if sum(q[0] == c and q[1] == v for q in M[y][n][l][0][3]) >= 3]
            proof.append((p, len(two))); tally[y]["proven" if p else "two scans" if len(two) > 1 else "open"] += v is not None; tally[y]["empty"] += v is None
        out.append({"year": y, "nis": n, "x": x, "proof": proof, "src": {l: [v[1], v[0][0], v[2], v[0][1]] for l, v in M[y][n].items()}, "gap": [gap(y, n, 0), gap(y, n, 1)]})
    tot = [{"year": y, "arr": a, "x": z, "closed": [(y, a, c) in closed for c in range(N)], "row": z[PM] is not None and z[PF] is not None and z[PM] + z[PF] == z[PT], "src": {l: [v[1], v[0][0]] for l, v in T[y][a].items()}} for (y, a), z in sorted(Z.items())]
    json.dump({"rows": out, "totals": tot}, open(sys.argv[2], "w"), separators=(",", ":"))
    for y in sorted(tally):
        t = tally[y]; print(y, "municipalities", sum(r["year"] == y for r in out), "columns closed", sum(k[0] == y for k in closed), "of", 13 * len({a for yy, a in members if yy == y}), "chain", sum(k[0] == y for k in chain), dict(t), f"{t['proven'] / sum(t.values()):.1%}")


if __name__ == "__main__": main()
