"""Second-hand vehicles by make and province, step 2: one value per cell.

A printed row must hold three sums (Flanders, Wallonia, the country), a block of makes must add up to its printed total in all 14 columns, and the
blocks to the grand total. Only values that some OCR pass read are considered. usage: python second_hand_solve.py ROWS.json OUT.json
"""
import collections, itertools, json, math, re, sys
from second_hand_rows import key, like, reading

# rows of which no OCR pass read every figure, read by eye from the enlarged scan of both volumes; they have to meet the same sums
READ = {(2000, 126, "BMW 518"): [49, 100, 36, 43, 77, 48, 304, 9, 79, 40, 9, 16, 153, 506], (2000, 126, "BMW 524"): [103, 137, 43, 36, 78, 53, 347, 14, 69, 44, 5, 17, 149, 599],
        (2000, 158, "DODGE"): [7, 18, 8, 5, 9, 5, 45, 3, 22, 6, 0, 1, 32, 84], (2000, 162, "DAIHATSU GRAN MOVE"): [4, 16, 9, 11, 8, 7, 51, 2, 17, 0, 1, 2, 22, 77],
        (2000, 162, "HONDA CIVIC"): [859, 766, 509, 365, 519, 555, 2714, 251, 953, 809, 347, 281, 2641, 6214], (2000, 164, "HONDA SHUTTLE"): [20, 17, 9, 2, 10, 8, 46, 4, 7, 1, 5, 3, 20, 86],
        (2000, 170, "HYUNDAI PONY EXCEL"): [82, 136, 87, 68, 90, 111, 492, 40, 239, 206, 29, 43, 557, 1131], (2000, 182, "IVECO"): [27, 48, 13, 17, 14, 23, 115, 9, 18, 4, 2, 1, 34, 176],
        (2001, 135, "BMW 323"): [24, 15, 15, 15, 9, 10, 64, 6, 12, 8, 11, 8, 45, 133], (2001, 161, "MG"): [6, 9, 5, 9, 6, 8, 37, 4, 8, 7, 1, 1, 21, 64],
        (2001, 167, "CHEVROLET CAVALIER"): [2, 0, 1, 0, 0, 0, 1, 0, 8, 1, 0, 0, 9, 12], (2001, 175, "NISSAN PATROL GR"): [12, 28, 9, 12, 11, 8, 68, 2, 9, 6, 4, 2, 23, 103],
        (2001, 181, "HYUNDAI COUPE"): [9, 22, 18, 21, 27, 21, 109, 4, 17, 38, 9, 5, 73, 191], (2001, 181, "SSANGYONG KORANDO"): [0, 7, 5, 2, 2, 6, 22, 0, 1, 7, 0, 1, 9, 31],
        (2001, 185, "VANHOOL"): [52, 41, 36, 12, 9, 13, 111, 7, 21, 10, 0, 14, 52, 215]}
TOTAL, GRAND, OTHER = "TOTAL", "GRAND TOTAL", "Other makes"


def kind(names):
    t = [key(x) for x in names]; n = max(len(t), 1)
    if sum(bool(re.search(r"TOT.*G.N.?R|^G.N.RA|^ALG.?M", x)) for x in t) > .4 * n: return GRAND
    if sum(bool(re.fullmatch(r"[A-Z]{0,2}T[O0]TA{1,3}[LI1]?[A-Z]?|TOTA+L.{0,2}", x)) for x in t) > .4 * n: return TOTAL
    if sum(bool(re.match(r"AUTRES?|ANDERE?N?|ALTRES", x)) for x in t) > .4 * n: return OTHER


def options(c):
    """[(value, score, votes)] best first; an empty cell is 0, and a pass that saw nothing counts less than one that read a figure"""
    n = sum(c.values()) or 1; o = []
    for t, v in c.items():
        if t == "": o.append((0, math.log((.35 * v + .02) / n), v))
        elif len(t) <= 6: o.append((int(t), math.log(v / n), v))
    m = {}
    for q in sorted(o, key=lambda q: -q[1]): m.setdefault(q[0], q)
    return list(m.values())


def group(parts, total, keep=8):
    """ways to fill the provinces so that they make a reading of the regional total: [(score, values)]"""
    best = collections.defaultdict(list); tot = {v: s for v, s, _ in total}
    for q in itertools.product(*(p[:5] for p in parts)):
        s = sum(v for v, _, _ in q)
        if s in tot: best[s].append((sum(x for _, x, _ in q) + tot[s], [*(v for v, _, _ in q), s]))
    return sorted((x for l in best.values() for x in sorted(l, reverse=True)[:3]), reverse=True)[:keep]


def solve(cells):
    """[(score, 14 values)] of a row, best first: Brussels, five Flemish provinces, Flanders, five Walloon provinces, Wallonia, country"""
    o = [options(c) for c in cells]; F = group(o[1:6], o[6]); W = group(o[7:12], o[12]); B = {v: s for v, s, _ in o[0]}; T = {v: s for v, s, _ in o[13]}; out = []
    for (a, f), (b, w) in itertools.product(F, W):
        for x, s in B.items():
            t = x + f[-1] + w[-1]
            if t in T: out.append((a + b + s + T[t], [x, *f, *w, t]))
    return sorted(out, reverse=True)[:12]


def misprint(cells):
    """2003, "other makes": the left page prints the five Walloon provinces, Wallonia and the country once more instead of Brussels and Flanders;
    in table 1 the right page differs. The Walloon figures of either page count, Brussels and Flanders stay open"""
    out = []
    for c in (cells[:7], cells[7:]):
        o = [options(x) for x in c]; T = {v: s for v, s, _ in o[6]}
        out += [(a + s, [None] * 7 + [*w, t]) for a, w in group(o[:5], o[5]) for t, s in T.items() if t > w[-1]]
    return sorted(out, key=lambda q: -q[0])


def remainder(rows, z):
    """2003: the printed total minus the makes; the "other makes" line must have the same Walloon figures, and its missing part must make sums as well"""
    o = next(r for r in rows if r["kind"] == OTHER); d = [z["sol"][0][1][k] - sum(r["sol"][r["use"]][1][k] for r in rows if r is not o and r["sol"]) for k in range(14)]
    ok = min(d) >= 0 and sum(d[1:6]) == d[6] and sum(d[7:12]) == d[12] and d[0] + d[6] + d[12] == d[13]; hit = [i for i, (_, v) in enumerate(o["sol"]) if v[7:] == d[7:]]
    if ok and hit: o["use"] = hit[0]; return [0] * 14, d
    return d, d


def blocks(rows):
    """makes up to each printed total; the last block closes with the grand total"""
    out = []; cur = []
    for r in rows:
        if r["kind"] == GRAND: out.append((GRAND, cur, r)); cur = []; break
        if r["kind"] == TOTAL: out.append((TOTAL, cur, r)); cur = []
        else: cur.append(r)
    if cur: out.append((None, cur, None))
    return out


def close(rows, total):
    """choose other solutions of one or two rows (the total included) when the best ones do not meet the total"""
    all_ = [r for r in rows if r["sol"]] + ([total] if total["sol"] else []); sign = [1] * len(all_)
    if total["sol"]: sign[-1] = -1
    d = [sum(s * r["sol"][r["use"]][1][k] for s, r in zip(sign, all_)) for k in range(14)]
    if not any(d) or not total["sol"]: return d
    alt = {}; ways = []
    for i, r in enumerate(all_):
        for j, (sc, v) in enumerate(r["sol"]):
            if j == r["use"]: continue
            e = tuple(sign[i] * (a - b) for a, b in zip(v, r["sol"][r["use"]][1])); alt.setdefault(e, []).append((sc - r["sol"][r["use"]][0], i, j))
    want = tuple(-x for x in d); ways += [(s, [(i, j)]) for s, i, j in alt.get(want, [])]
    for e, l in alt.items():
        for s2, i2, j2 in alt.get(tuple(a - b for a, b in zip(want, e)), []): ways += [(s + s2, [(i, j), (i2, j2)]) for s, i, j in l if i < i2]
    if not ways: return d
    for i, j in max(ways)[1]: all_[i]["use"] = j; all_[i]["swap"] = True
    return [0] * 14


def main():
    T = collections.defaultdict(list)
    for y, t, n, rows in json.load(open(sys.argv[1])):
        last = None
        for h, names, cells, x in rows:
            if last and h - last["h"] < .003 and reading(names) == last["name"]:  # one printed row that one page gave twice
                if sum(sum(c.values()) for c in cells) <= sum(sum(c.values()) for c in last["cells"]): continue
                T[y, t].pop()
            r = {"page": n, "h": h, "names": names, "kind": kind(names), "x": x, "cells": cells, "use": 0, "empty": not any(k for c in cells for k in c) or not names and sum(v for c in cells for k, v in c.items() if k) < 6}
            r["name"] = r["kind"] or reading(names); r["sol"] = [] if r["empty"] else misprint(cells) if y == 2003 and r["kind"] == OTHER else solve(cells); T[y, t].append(r); last = r
            if (y, n, r["name"]) in READ and (not r["sol"] or "PATROL" in r["name"]):
                v = READ[y, n, r["name"]]; assert sum(v[1:6]) == v[6] and sum(v[7:12]) == v[12] and v[0] + v[6] + v[12] == v[13]; r["sol"] = [(0, v)]; r["eye"] = True
    doc = []
    for (y, t), rows in sorted(T.items()):
        bad = [r for r in rows if not r["empty"] and not r["sol"]]; bl = blocks(rows); state = []; tot = []
        for k, rs, z in bl:
            if k == TOTAL: d = close(rs, z); tot.append(z); state.append(d)
            elif k == GRAND and y == 2003: d, rest = remainder(rs, z); state.append(d); print(y, t, "GRAND", z["sol"][0][1], "off", d if any(d) else "-", "other makes", rest)
            elif k == GRAND: d = close(rs if not tot else [*rs, *tot], z); state.append(d); print(y, t, "GRAND", z["sol"][z["use"]][1] if z["sol"] else None, "off", d if any(d) else "-", "single rows left", [r["name"] for r in rs if not r["empty"]][:5] if tot else "")
        print(y, t, len(rows), "rows; without a solution", len(bad), "| blocks closed", sum(not any(d) for d in state), "of", len(state), "columns off", sum(bool(x) for d in state for x in d), "| no end", [len(rs) for k, rs, z in bl if k is None])
        if "-v" in sys.argv:
            for r in bad: print("    ?", r["page"], r["h"], r["name"], [max(c, key=c.get, default=None) for c in r["cells"]])
            for (k, rs, z), d in zip(bl, state):
                if any(d): print("    off", z["page"], rs[0]["name"] if rs else None, "->", rs[-1]["name"] if rs else None, k, d)
        doc.append([y, t, [{k: r[k] for k in ("page", "h", "names", "name", "kind", "x", "cells", "use", "empty", "sol")} for r in rows]])
    json.dump(doc, open(sys.argv[2], "w"), separators=(",", ":"))


if __name__ == "__main__": main()
