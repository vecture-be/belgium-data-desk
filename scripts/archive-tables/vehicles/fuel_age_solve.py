"""Step 2 of the tables by fuel and age: choose between the readings of a figure by the sums it belongs to.

A figure must have been read in at least one volume. The most frequent reading is taken; where a sum fails, the smallest set of other readings that
meets every sum replaces it, if there is only one such set. Nothing is computed: what no set of readings solves is listed and stays open.
usage: python fuel_age_solve.py READINGS.json OUT.json
"""
import collections, itertools, json, sys

TYPES = ["passenger_cars", "buses_coaches", "goods_vehicles", "road_tractors", "agricultural_tractors", "special_vehicles", "motorcycles", "total"]
FUELS = ["petrol", "diesel", "lpg", "electric", "unknown", "trade_plates", "test_plates", "all"]
READ = {("fuel", "1974", "petrol", 7): 2597228, ("fuel", "1974", "lpg", 0): 535, ("fuel", "1974", "all", 6): 94386, ("fuel", "1974", "all", 7): 3015626, ("fuel", "1976", "lpg", 2): 344, ("fuel", "1976", "all", 6): 99888, ("fuel", "1976", "all", 7): 3273438,
        ("engine", "2000", "petrol", 5): 440594, ("engine", "2000", "all", 4): 1910314, ("engine", "2000", "all", 5): 1056482, ("engine", "2002", "petrol", 2): 397862, ("engine", "2002", "petrol", 5): 397122, ("engine", "2002", "petrol", 6): 37774, ("engine", "2002", "diesel", 3): 73492, ("engine", "2002", "diesel", 5): 686142,
        ("engine", "2002", "lpg", 1): 608, ("engine", "2002", "lpg", 6): 1353, ("engine", "2002", "all", 4): 1964392, ("engine", "2002", "all", 5): 1118674,
        **{("age", y, a, t): v for y, t, r in (("1988", "passenger_cars", {6: 289122, 13: 37491, 17: 90090}), ("1988", "buses_coaches", {3: 605, 7: 1183, 9: 1204, 12: 1110}), ("1988", "agricultural_tractors", {5: 3538, 6: 4498, 9: 5444, 13: 5878}),
           ("1993", "road_tractors", {1: 2902, 3: 3970, 6: 2334, 9: 1115, 10: 970}), ("1996", "buses_coaches", {1: 666, 5: 961, 7: 771, 10: 634}), ("1996", "special_vehicles", {0: 1266, 3: 2113, 5: 1988, 7: 1991, 8: 1691}), ("1996", "motorcycles", {6: 8914, 7: 7488, 12: 5868}),
           ("1998", "buses_coaches", {1: 776, 2: 909, 5: 919, 10: 741}), ("1999", "passenger_cars", {4: 307043, 5: 319686, 9: 302191, 11: 234333, 13: 148449})) for a, v in ((str(k), v) for k, v in r.items())}}  # {(table, year, row, column): figure} read by eye on the enlarged scan
# figures that every volume prints wrong: line and column both give another figure. They are left out; {cell: (printed, by the sums)}
MISPRINT = {("fuel", "1976", "diesel", 4): (59468, 95468), ("fuel", "1979", "diesel", 4): (109201, 109261), ("fuel", "1996", "petrol", 2): (79966, 74966), ("engine", "1991", "electric", 5): (3, 4)}


def candidates(readings):
    c = collections.Counter(0 if v is None else v for v, *_ in readings); return sorted(c.items(), key=lambda x: -x[1])


def solve(cells, sums):
    """cells {key: [(figure, votes)]}, sums [(total, parts)] -> (figures, failing sums, number of changes, other solutions)"""
    val = {k: c[0][0] for k, c in cells.items()}; miss = lambda v: [s for s in sums if v[s[0]] != sum(v[p] for p in s[1])]
    if not miss(val): return val, [], 0, 0
    part = {k for s in miss(val) for k in (s[0], *s[1])}; alt = [(k, v, cells[k][0][1] - n) for k in part for v, n in cells[k][1:]]
    # a sum misses by a known amount: only changes that close it are tried
    for n in (1, 2, 3, 4):
        found = []; bad = miss(val); t, ps = min(bad, key=lambda s: sum(len(cells[k]) - 1 for k in (s[0], *s[1])))

        def walk(v, used, cost, left):
            b = miss(v)
            if not b: found.append((cost, dict(v), used)); return
            if not left or len(found) > 50: return
            s = min(b, key=lambda s: sum(len(cells[k]) - 1 for k in (s[0], *s[1]) if k not in used)); gap = v[s[0]] - sum(v[p] for p in s[1])
            for k in (s[0], *s[1]):
                if k in used: continue
                for x, m in cells[k]:
                    if x == v[k]: continue
                    if left == 1 and (v[k] - x if k == s[0] else x - v[k]) != gap: continue
                    old = v[k]; v[k] = x; walk(v, used | {k}, cost + cells[k][0][1] - m, left - 1); v[k] = old
        walk(dict(val), frozenset(), 0, n)
        if found:
            u = {f[2]: f for f in found}; f = sorted(u.values(), key=lambda f: f[0]); return f[0][1], [], n, sum(g[0] == f[0][0] for g in f) - 1
    return val, miss(val), 0, 0


def main():
    D = json.load(open(sys.argv[1])); out = {"fuel": {}, "engine": {}, "age": {}}; open_ = []
    for name in ("fuel", "engine"):
        for y in sorted({k.split("|")[0] for k in D[name]}):
            n = max(len(D[name][f"{y}|{f}|7"]) for f in FUELS if f"{y}|{f}|7" in D[name]); F = [f for f in FUELS if len(D[name].get(f"{y}|{f}|7", [])) > n / 2]
            cells = {(f, j): candidates(D[name][f"{y}|{f}|{j}"]) for f in F for j in range(8)}
            for (t, yy, f, j), v in READ.items():
                if (t, yy) == (name, y): cells[f, j] = [(v, 99)]
            for (t, yy, f, j), (printed, by_sums) in MISPRINT.items():
                if (t, yy) == (name, y): assert cells[f, j][0][0] == printed; cells[f, j] = [(by_sums, 99)]  # only to test the other figures
            sums = [((f, 7), [(f, j) for j in range(7)]) for f in F] + [(("all", j), [(f, j) for f in F[:-1]]) for j in range(8)]
            v, bad, ch, other = solve(cells, sums)
            if ch or bad: print(name, y, "changed", ch, "other solutions", other, "open", [(s[0], v[s[0]] - sum(v[p] for p in s[1])) for s in bad])
            out[name][y] = {f: [v[f, j] for j in range(8)] for f in F}; open_ += [(name, y, s[0]) for s in bad]
    for y in sorted({k.split("|")[0] for k in D["age"]}):
        for j, t in enumerate(TYPES[:7]):
            G = [*map(str, range(18)), "unknown", "all"]; cells = {g: candidates(D["age"][f"{y}|{t}|{g}"]) for g in G}
            if y in out["fuel"]:  # the fuel table prints the same total
                T = out["fuel"][y]["all"][j]
                if T not in dict(cells["all"]): print("  total differs", y, t, "fuel table", T, "read", cells["all"])
                cells["all"] = [(T, 99)]
            for (n, yy, g, c), v in READ.items():
                if (n, yy, c) == ("age", y, t): cells[g] = [(v, 99)]
            v, bad, ch, other = solve(cells, [("all", G[:-1])])
            if bad or other: print("age", y, t, "changed", ch, "other solutions", other, "open", [v["all"] - sum(v[g] for g in G[:-1]) for _ in bad], "empty", [g for g in G[:-1] if v[g] == 0], "weak", {g: cells[g] for g in G if len(cells[g]) > 1 and cells[g][0][0] == v[g] or cells[g][0][1] < 2})
            out["age"][f"{y}|{t}"] = [v[g] for g in G]; open_ += [("age", y, t)] if bad else []
    json.dump({**out, "open": open_}, open(sys.argv[2], "w")); print("open", len(open_))


if __name__ == "__main__":
    main()
