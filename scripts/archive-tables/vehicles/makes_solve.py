"""New vehicles by make, step 3: all volumes together -> figures that add up.

A volume gives, for every year in its window, a table per country (makes x categories, both with totals). Every cell starts from
the reading most passes and volumes agree on; where a total does not hold, other readings are tried, never a value nobody read.
usage: python makes_solve.py OUT.json PAGES.pkl
"""
import collections, itertools, json, pickle, re, sys
from multiprocessing import Pool
import makes as M, makes_names as N, makes_rows as T

SUM = "="  # row of totals
SAME = {"serbia": "yugoslavia", "czech_republic": "czechoslovakia", "russia": "ussr", "east_germany": "germany"}  # the same makes under another heading


def shared(edition, c, n, w=0):
    """name under which a row is compared between editions; Germany includes the east from the edition of 1991 on, so its total and its "other makes" differ"""
    if n in (SUM, "Other makes"): return f"{c}{'91' if c == 'germany' and edition >= 1991 else ''}" if c not in ("serbia", "czech_republic", "russia") else SAME[c], n
    if n == "DKW" and c == "germany" and w >= 1976: n = "Audi"  # printed as D.K.W. until the volume of 1984
    return SAME.get(c, c), n


def weigh(votes):
    """a reading that lost its thousands supports the full one"""
    v = dict(votes)
    for a in sorted(v):
        if 0 < a < 1000:
            longer = [b for b in v if b >= 1000 and b % 1000 == a and v[b] >= .12 * v[a]]
            if longer: v[max(longer, key=v.get)] += .8 * v[a]; v[a] *= .2
    t = sum(v.values()); return {a: q / t for a, q in v.items()}
CATS = M.CATS


def collect(a):
    """one volume -> [(year, category, country, make, {digits: votes})]"""
    f, ps, sp = a; T.SPLIT.update(sp); y = M.YEAR(f); out = []; log = collections.Counter()
    for cats, bl in T.volume(ps, y):
        for c, rows, tot in bl:
            if not c: log["rows without country"] += len(rows); continue
            seen = collections.Counter(); lines = []
            if c in ("ALL", "other", "cranes"): lines = [(SUM, tot)]
            else:
                for names, cells in rows:
                    n = N.best(c, names); log["rows"] += 1
                    if not n: log["rows without make"] += 1; n = "?" + T.vote(names)
                    seen[n] += 1; lines.append((n if seen[n] == 1 else f"{n}#{seen[n]}", cells))
                if tot is not None: lines.append((SUM, tot))
            for n, cells in lines:
                for cat in cats:
                    for w in M.window(y): out.append((w, cat, c, n, cells.get((cat, w), {})))
    return f, y, out, log


class Table:
    """one country, one year, one edition"""
    def __init__(s, rows, cand, closed):
        s.rows, s.cand, s.made = rows, cand, set(); s.val = {k: (max(v, key=v.get) if v else None) for k, v in cand.items()}; s.lines = []
        makes = [r for r in rows if r != SUM]; bl = "Total British Leyland"; group = [r for r in makes if r in GROUP]; plain = [r for r in makes if r != bl]
        for r in rows: s.lines.append(([(r, c) for c in CATS[:5]], (r, "total")))
        if SUM in rows and plain:
            for c in CATS: s.lines.append(([(r, c) for r in plain], (SUM, c)))
        if bl in rows and group:
            for c in CATS: s.lines.append(([(r, c) for r in group], (bl, c)))
        s.of = collections.defaultdict(list)
        for i, (p, t) in enumerate(s.lines):
            for k in p + [t]: s.of[k].append(i)

    def ok(s, i):
        p, t = s.lines[i]; v = [s.val[k] for k in p]
        return s.val[t] is not None and None not in v and sum(v) == s.val[t]

    def settle(s):
        bad = {i for i in range(len(s.lines)) if not s.ok(i)}
        for _ in range(60):
            best = None
            for i in bad:
                p, t = s.lines[i]; ks = [k for k in p + [t] if len(s.cand[k]) > 1 or s.val[k] is None]
                for k in ks:
                    for m in s.moves([k], bad): best = max(best or m, m, key=lambda m: m[0])
                if (not best or best[0] <= 0) and len(ks) <= 40:
                    for a, b in itertools.combinations(ks, 2):
                        for m in s.moves([a, b], bad, i): best = max(best or m, m, key=lambda m: m[0])
            if not best or best[0] <= 0: best = s.implied(bad)
            if not best: break
            s.val.update(best[1]); bad = {i for i in range(len(s.lines)) if not s.ok(i)}
        return s

    def implied(s, bad):
        """a value the totals ask for: either two totals ask for the same one, or it ends in the three digits that were read"""
        ask = collections.defaultdict(list)
        for i in bad:
            p, t = s.lines[i]; none = [k for k in p + [t] if s.val[k] is None]
            for k in none or p + [t]:
                if len(none) > 1: continue
                rest = sum(s.val[q] for q in p if q != k); x = rest if k == t else s.val[t] - rest
                if x >= 0 and x != s.val[k]: ask[k].append((x, i))
        for k, xs in ask.items():
            c = collections.Counter(x for x, _ in xs); x, n = c.most_common(1)[0]
            if n >= 2 and all(i in bad for i in s.of[k] if any(i == j for _, j in xs)): s.cand[k].setdefault(x, 0.0); s.made.add(k); return 1, {k: x}
        for k, xs in ask.items():
            for x, i in xs:
                if s.val[k] and s.val[k] < 1000 <= x and x % 1000 == s.val[k] and not any(j not in bad for j in s.of[k]): s.cand[k].setdefault(x, 0.0); s.made.add(k); return 1, {k: x}

    def moves(s, ks, bad, line=None):
        """gain of giving these cells another reading: totals repaired minus totals broken, less the support given up"""
        old = [s.val[k] for k in ks]; touched = {i for k in ks for i in s.of[k]}; before = sum(i in bad for i in touched)
        for new in itertools.product(*[sorted(s.cand[k], key=lambda v: -s.cand[k][v])[:5] for k in ks]):
            if any(a == b for a, b in zip(new, old)): continue
            if line is not None:
                p, t = s.lines[line]; v = {**{k: s.val[k] for k in p + [t]}, **dict(zip(ks, new))}
                if None in v.values() or sum(v[k] for k in p) != v[t]: continue
            s.val.update(zip(ks, new)); after = sum(not s.ok(i) for i in touched); s.val.update(zip(ks, old))
            loss = sum((s.cand[k].get(o, 0) if o is not None else 0) - s.cand[k][v] for k, o, v in zip(ks, old, new))
            yield before - after - .6 * max(0, loss) - .02 * len(ks), dict(zip(ks, new))


GROUP = {"Austin", "Morris", "M.G.", "Triumph", "Rover", "Land Rover", "Jaguar", "Leyland"}


def national(job):
    """countries of one year in one edition must add up to the national row: gives back the country totals that do"""
    key, tot, cand = job; names = list(tot); t = Table(names + [SUM], cand, None)
    for r in names:
        for c in CATS:
            v, good = tot[r].get(c, (None, 0))
            if v is not None: t.cand[r, c][v] = t.cand[r, c].get(v, 0) + (1.0 if good else .2); t.val[r, c] = max(t.cand[r, c], key=t.cand[r, c].get)
    t.settle(); good = {i for i in range(len(t.lines)) if t.ok(i)}
    return key, {(r, c): (t.val[r, c], sum(i in good for i in t.of[r, c]), len(t.of[r, c]), round(cand[r, c].get(t.val[r, c], 0), 2), (r, c) in t.made) for r in names + [SUM] for c in CATS}


def settle(job):
    key, rows, cand = job; t = Table(rows, cand, None).settle(); good = {i for i in range(len(t.lines)) if t.ok(i)}
    return key, {f"{r}|{c}": (t.val[r, c], sum(i in good for i in t.of[r, c]), len(t.of[r, c]), round(cand[r, c].get(t.val[r, c], 0), 2), (r, c) in t.made) for r in rows for c in CATS}


def main():
    R = pickle.load(open(sys.argv[2], "rb")); T.splits(R); by = collections.defaultdict(list); log = collections.Counter()
    for r in R: by[r["pdf"]].append(r)
    E = collections.defaultdict(lambda: collections.defaultdict(collections.Counter)); rows = collections.defaultdict(lambda: collections.Counter())
    with Pool(8) as pool:
        for f, y, out, lg in pool.imap(collect, [(f, ps, T.SPLIT) for f, ps in by.items() if M.YEAR(f) < 2003]):
            log += lg
            for w, cat, c, n, cells in out:
                rows[y, w, c][n] += 1
                for t, v in cells.items():
                    if len(t) <= 7: E[(w, cat) + shared(y, c, n, w)][y][int(t or 0)] += v
        share = {k: {e: weigh(c) for e, c in es.items() if c} for k, es in E.items()}
        jobs = []
        for (y, w, c), rs in rows.items():
            if c in ("ALL", "other", "cranes"): names = [SUM]
            else:
                full = max(rs.values()); names = [n for n, q in rs.items() if not ((n.startswith("?") or "#" in n) and (q <= full / 2 or n in ("?", "Other makes#2")))]
            cand = {}
            for n in names:
                for cat in CATS:
                    s = collections.Counter()
                    for e, sh in share.get((w, cat) + shared(y, c, n, w), {}).items():
                        for v, q in sh.items(): s[v] += q * (2 if e == y else .3 if n == "Other makes" else 1)
                    if not s: s[0] = .1  # not listed in this category
                    cand[n, cat] = weigh(s)
            jobs.append(((y, w, c), names, cand))
        jobs = {k: (k, n, c) for k, n, c in jobs}
        for k in [k for k in jobs if k[2] == "cranes"]:  # until 1997 counted in "other", from 1998 on printed on a line of its own
            cr = jobs.pop(k)[2][SUM, "goods"]; o = jobs.get((k[0], k[1], "other"))
            if k[1] >= 1998 and o:
                g = o[2][SUM, "goods"]; o[2][SUM, "goods"] = {a + b: p * q for a, p in g.items() for b, q in cr.items()}
        res = dict(pool.imap_unordered(settle, [j for k, j in jobs.items() if k[2] != "ALL"], chunksize=8)); nat = {}
        for turn in range(2):  # countries, then the nation, then the countries again with the national answer
            up = []
            for (y, w, c), (_, _, cand) in jobs.items():
                if c != "ALL": continue
                tot = {k[2]: {q: (v[f"{SUM}|{q}"][0], v[f"{SUM}|{q}"][1] == v[f"{SUM}|{q}"][2] > 1) for q in CATS} if f"{SUM}|cars" in v else {q: (sum(u[0] or 0 for r, u in v.items() if r.endswith("|" + q)), True) for q in CATS}
                       for k, v in res.items() if k[:2] == (y, w)}
                cd = {(SUM, q): dict(cand[SUM, q]) for q in CATS}
                for r in tot:
                    for q in CATS: cd[r, q] = dict(jobs[y, w, r][2].get((SUM, q), {}))
                up.append(((y, w, "ALL"), tot, cd))
            nat = dict(pool.imap_unordered(national, up, chunksize=8)); again = []
            for (y, w, _), v in nat.items():
                for (r, q), (x, ok, n, _, _) in v.items():
                    if r == SUM or ok < n: continue
                    k, names, cand = jobs[y, w, r]
                    if (SUM, q) in cand and res[k][f"{SUM}|{q}"][0] != x: cand[SUM, q] = {x: 1.0}; again.append(k)
            res.update(pool.imap_unordered(settle, [jobs[k] for k in dict.fromkeys(again)], chunksize=8)); print("turn", turn, "country tables settled again", len(set(again)))
        res.update({k: {f"{r}|{c}": q for (r, c), q in v.items()} for k, v in nat.items()})
    print(dict(log)); n = sum(len(v) for v in res.values()); full = sum(q[1] == q[2] for v in res.values() for q in v.values()); one = sum(q[1] > 0 for v in res.values() for q in v.values())
    print("tables", len(res), "cells", n, "all totals hold", round(full / n, 4), "at least one", round(one / n, 4))
    json.dump([[*k, v] for k, v in sorted(res.items())], open(sys.argv[1], "w", encoding="utf-8"), ensure_ascii=False)


if __name__ == "__main__":
    main()
