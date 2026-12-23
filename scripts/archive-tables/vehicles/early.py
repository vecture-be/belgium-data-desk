"""Municipality tables of the vehicle stock volumes 1953-1976 (about 2,300-2,700 municipalities, before the mergers of 1977).

Works on printed rows: every line between two "Total" lines belongs to one arrondissement. All OCR passes of a page are laid
over each other; a figure is accepted when its row adds up to the printed row total and/or its column adds up to the printed
arrondissement total. Names are matched last and never decide a figure.
usage: python early.py OUT.json WORDS_DIR...
"""
import bisect, collections, csv, difflib, glob, gzip, itertools, json, os, re, statistics, sys
from multiprocessing import Pool
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent)); sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "v2"))
import rows as R
from read_stock import fold, groups, split, straighten

A, B, G, RT, FT, SP, M, T = "cars", "buses", "goods", "road_tractors", "farm_tractors", "special", "motorcycles", "total"
LAYOUT = {1953: [A, B, M, G], 1954: [A, B, G, M], **{y: [A, B, G, M, T] for y in (1956, 1958, 1960, 1962)}, 1964: [A, B, G, "moto_250_up", "moto_under_250"],
          1966: [A, B, G, RT, FT, M, SP], 1968: [A, B, G, RT, FT, M, SP, T], **{y: [A, B, G, RT, FT, SP, T] for y in range(1970, 1974)},
          **{y: [A, B, G, RT, FT, SP, M, T] for y in range(1974, 1977)}}
FIRST = {1953: 43, 1954: 63, 1956: 73, 1958: 87, 1960: 88, 1962: 109, 1964: 10, 1966: 60, 1968: 67, 1970: 70, 1971: 70, 1972: 70, 1973: 70, 1974: 105, 1975: 109, 1976: 109}
TOTAL = re.compile(r"(?i)^\W*t[o0]t(?:\.|a+l|\b)")


def grid(S, n, dw):
    full = [g for _, _, w in S for g in [groups(w, 1.9 * dw)] if len(g) == n and all(x.isdigit() for x, _ in g)]
    if len(full) >= 4: return [statistics.median(g[i][1] for g in full) for i in range(n)]
    x = sorted(e for _, _, w in S for g in [groups(w, 1.9 * dw)] if len(g) >= 2 for _, e in g); c = []
    for e in x:
        if c and e - c[-1][-1] < 1.5 * dw: c[-1].append(e)
        else: c.append([e])
    c = [statistics.median(k) for k in c if len(k) >= 3]
    return c if len(c) == n else None


def slope_of(p):
    a = [[*w] for w in p["words"]]; b = straighten(a)
    i = max(range(len(a)), key=lambda i: a[i][1]); return round((a[i][2] - b[i][2]) / a[i][1], 4) if a[i][1] else 0


def lines(p, n):
    ws = [w for w in p["words"] if w[0].strip("|[]!_.,'*:;")]
    if len(ws) < 20: return None
    # full stops used as column rules stick to the figures
    ws = [[re.sub(r"[.,=:;*]+$", "", w[0]).lstrip(".,*:;") if re.search(r"\d", w[0]) else w[0], *w[1:]] for w in ws]
    L, h = R.lines_of(straighten(ws)); S = [(y, *split(l)) for y, l in L if l]
    dw = statistics.median([(w[3] - w[1]) / len(w[0]) for _, _, k in S for w in k if len(w[0]) > 1] or [h * .6])
    return S, dw, grid(S, n, dw)


def digits(p, n):
    """a pass that read each column strip with digits only: word = [text, x0, y0, x1, y1, conf, column]"""
    ws = sorted((w[2] - p["slope"] * w[1] + (w[4] - w[2]) / 2, w[1], w[0], w[6], w[4] - w[2]) for w in p["words"])
    if not ws: return []
    h = statistics.median(w[4] for w in ws); L = []
    for w in ws:
        if L and w[0] - L[-1][0] < .6 * h: L[-1][1].append(w)
        else: L.append((w[0], [w]))
    out = []
    for y, k in L:
        cell = [""] * n
        for _, _, t, c, _ in sorted(k, key=lambda w: w[1]): cell[c] += re.sub(r"\D", "", t)
        if any(cell): out.append([y / p["h"], "", [int(c) if c and len(c) < 8 else None for c in cell]])
    return out


def doc(f):
    d = json.load(gzip.open(f, "rt", encoding="utf-8")); y = int(re.search(r"_((?:19|20)\d\d)\.pdf", d["pdf"]).group(1)); n = len(LAYOUT[y]); out = {}
    if d["variant"][0] == "n" if "variant" in d else False: return {"pdf": d["pdf"], "year": y, "variant": d["variant"], "pages": {p["page"]: digits(p, n) for p in d["pages"]}, "grids": {}}
    grids = {}
    pages = [(p, lines(p, n)) for p in d["pages"] if p["page"] >= FIRST[y]]
    good = [(q[2], p["w"]) for p, q in pages if q and q[2]]
    # typical column distances of the volume, for pages where they cannot be found
    shape = [statistics.median((g[i] - g[-1]) / w for g, w in good) for i in range(n)] if len(good) >= 3 else None
    for p, q in pages:
        if not q: continue
        S, dw, e = q
        if shape:
            ends = [g[-1][1] for _, _, w in S for g in [groups(w, 1.9 * dw)] if len(g) >= 2]
            typical = lambda last: [last + s * p["w"] for s in shape]
            if e and max(abs(a - b) for a, b in zip(e, typical(e[-1]))) > 5 * dw: e = None
            if not e and len(ends) >= 5:
                fit = lambda last: sum(min(abs(x - c) for c in typical(last)) < 1.3 * dw for _, _, w in S for _, x in groups(w, 1.9 * dw))
                e = typical(max(sorted(set(round(x) for x in ends)), key=fit))
        if not e: continue
        rows = []; grids[p["page"]] = [round(x / p["w"], 4) for x in e] + [round(dw / p["w"], 5), slope_of(p)]
        for yy, label, nums in S:
            cell = [""] * n; bad = False
            for w in nums:
                k = next((i for i in range(n) if w[3] <= e[i] + 1.6 * dw), None)
                if k is None or (k == 0 and w[3] < e[0] - 9 * dw): bad = True; continue
                cell[k] += (R.numtok(w[0]) or "?").replace(".", "")
            rows.append([yy / p["h"], label, [int(c) if c.isdigit() and len(c) < 8 else (None if c else 0) for c in cell] if nums else None])
        out[p["page"]] = rows
    return {"pdf": d["pdf"], "year": y, "variant": d.get("variant", "d200"), "pages": out, "grids": grids}


def both(a, b):
    """two lines of one pass are different rows when both hold figures or both hold a name; a name and its figures, typed a
    little higher or lower, are one"""
    name = lambda t: re.search(r"[A-Za-z]{3}", t or "")
    return bool(a[3] and any(a[3]) and b[3] and any(b[3])) or bool(name(a[2]) and name(b[2]))


def overlay(ds):
    """Printed rows of one volume: [(page, y, [labels], [readings])] in reading order"""
    out = []
    for pg in sorted({p for d in ds for p in d["pages"]}):
        line = [[r[0] for r in d["pages"].get(pg, []) if r[2] and any(r[2])] for d in ds]; ref = max(line, key=len); shift = []
        step = statistics.median([b - a for a, b in zip(ref, ref[1:])] or [0])
        for l in line:  # every pass straightened the page a little differently
            near = [v - w for w in l for v in [min(ref, key=lambda v: abs(v - w))] if abs(v - w) < .5 * step]
            shift.append(statistics.median(near) if len(near) > 4 else 0)
        items = sorted([(r[0] + shift[i], i, r[1], r[2]) for i, d in enumerate(ds) for r in d["pages"].get(pg, [])], key=lambda t: t[0])
        gaps = [b - a for d in ds for r in [[x[0] for x in d["pages"].get(pg, [])]] for a, b in zip(r, r[1:]) if b > a]
        if not gaps: continue
        old = ds[0]["year"] < 1966; tol = statistics.median(gaps) * (.5 if old else .38); cur = []
        for it in items:
            if cur and (it[0] - cur[0][0] > tol if not old else it[0] - statistics.mean(c[0] for c in cur) > tol or (any(c[1] == it[1] and both(c, it) for c in cur) and it[0] - cur[0][0] > tol * .5)): out.append((pg, cur)); cur = []
            cur.append(it)
        if cur: out.append((pg, cur))
    return [(pg, statistics.median([c[0] for c in cur if c[3] and any(c[3])] or [c[0] for c in cur]), [c[2] for c in cur if re.search(r"[A-Za-z]{2}", c[2])], [c[3] for c in cur if c[3] and any(c[3])]) for pg, cur in out]


def by_row(reads, n):
    """the one combination of readings that adds up to the row total"""
    cand = [collections.Counter(r[i] for r in reads if r[i] is not None) for i in range(n)]
    if any(not c for c in cand): return None
    best = []
    for combo in itertools.product(*[c.most_common(4) for c in cand[:-1]]):
        t = sum(x for x, _ in combo)
        if t and t in cand[-1]: best.append((sum(k for _, k in combo) + cand[-1][t], [x for x, _ in combo] + [t]))
    best.sort(key=lambda b: -b[0])
    return best[0][1] if best and (len(best) == 1 or best[0][0] > best[1][0] + 1) else None


def by_votes(cand):
    """the same on counted votes, clear winner only"""
    if any(not k for k in cand): return None
    best = []
    for combo in itertools.product(*[k.most_common(4) for k in cand[:-1]]):
        t = sum(x for x, _ in combo)
        if t and t in cand[-1]: best.append((sum(k for _, k in combo) + cand[-1][t], [x for x, _ in combo] + [t]))
    best.sort(key=lambda b: -b[0])
    return best[0][1] if best and (len(best) == 1 or best[0][0] > best[1][0] + 1) else None


def by_column(cands, tot, swaps):
    """The cheapest way (in votes given up) to make a column add up to its printed total, if it is clearly the only one.

    cands: per row a Counter of readings; tot: Counter of readings of the printed total."""
    if not tot or any(not c for c in cands): return None
    top = [c.most_common(1)[0] for c in cands]; s = sum(x for x, _ in top); t0 = tot.most_common(1)[0][1]; goal = {t - s: t0 - k for t, k in tot.items()}
    if goal.get(0) == 0: return [x for x, _ in top]
    states = {0: (0, 1, ())}  # difference -> cost, number of solutions of that cost, swaps
    for i, c in enumerate(cands):
        alt = [(x - top[i][0], top[i][1] - k, x) for x, k in c.most_common(7) if x != top[i][0]]
        if not alt: continue
        new = dict(states)
        for d, (w, n, sw) in states.items():
            if len(sw) >= swaps: continue
            for dx, dk, x in alt:
                q = (w + dk + 1, n, sw + ((i, x),)); o = new.get(d + dx)
                if o is None or q[0] < o[0]: new[d + dx] = q
                elif q[0] == o[0]: new[d + dx] = (o[0], o[1] + n, o[2])
        if len(new) > 60000: return None
        states = new
    sol = sorted((states[d][0] + k, states[d][1], d) for d, k in goal.items() if d in states)
    if not sol or sol[0][1] != 1 or (len(sol) > 1 and sol[1][0] <= sol[0][0] + 1): return None
    out = [x for x, _ in top]
    for i, x in states[sol[0][2]][2]: out[i] = x
    return out


def solve(rows, total, names, seen=None):
    """one arrondissement -> per row the proven values, how, the columns that add up, the printed total"""
    n = len(names); has = names[-1] == T; R_ = [r for _, _, _, r in rows] + [total]
    votes = [[collections.Counter() for _ in range(n)] for _ in R_]
    for i, r in enumerate(R_):
        for x in r:
            for c, v in enumerate(x):
                if v is not None: votes[i][c][v] += 1
        for k in votes[i]:  # an empty cell in one pass is weak evidence once another pass sees a figure there
            if k[0] and len(k) > 1: k[0] = min(1, k[0] // 3)
            if not k[0]: del k[0]
        for g in (seen or {}).get(i, ()):  # the reader trained on this volume's own digits
            for c, (v, p) in g.items(): votes[i][int(c)][v] += 3 if p > .97 else 2 if p > .8 else 1
    fixed = [None] * len(R_); done = {}
    if has: fixed = [by_row(r, n) if not seen else by_votes(v) for r, v in zip(R_, votes)]
    for turn in range(4):
        before = len(done), sum(f is not None for f in fixed)
        for c in range(n):
            if c in done: continue
            col = [collections.Counter({f[c]: 9}) if f else v[c] for f, v in zip(fixed, votes)]
            if not has: col[-1] = collections.Counter({x: k for x, k in col[-1].items() if x})
            x = by_column(col[:-1], col[-1], 3 if has else 2)
            if x is None and has:  # a row settled on two errors that cancel out
                x = by_column([v[c] + collections.Counter({f[c]: 3}) if f else v[c] for f, v in zip(fixed, votes)][:-1], col[-1], 2)
            if x is None and has and col[-1]:  # one cell nobody could read: the remainder, if its row then adds up too
                miss = [i for i, k in enumerate(col[:-1]) if not k]
                if len(miss) == 1:
                    rest = col[-1].most_common(1)[0][0] - sum(k.most_common(1)[0][0] for k in col[:-1] if k)
                    if rest >= 0: x = [k.most_common(1)[0][0] if k else rest for k in col[:-1]]
            if x is not None: done[c] = x
        if has:
            for i in range(len(rows)):
                known = {c: done[c][i] for c in done}
                if fixed[i] and any(fixed[i][c] != v for c, v in known.items()): fixed[i] = None
                if fixed[i]: continue
                cand = [collections.Counter({known[c]: 5}) if c in known else votes[i][c] for c in range(n)]; miss = [c for c in range(n) if not cand[c]]
                if len(miss) == 1 and len(known) == n - 1:
                    v = [known.get(c) for c in range(n)]; m = miss[0]; v[m] = sum(v[c] for c in range(n - 1) if c != m) if m == n - 1 else v[-1] - sum(v[c] for c in range(n - 1) if c != m)
                    if v[m] >= 0: fixed[i] = v
                elif not miss:
                    best = []
                    for combo in itertools.product(*[k.most_common(5) for k in cand[:-1]]):
                        t = sum(x for x, _ in combo)
                        if t and t in cand[-1]: best.append((sum(k for _, k in combo) + cand[-1][t], [x for x, _ in combo] + [t]))
                    best.sort(key=lambda b: -b[0])
                    if best and (len(best) == 1 or best[0][0] > best[1][0]): fixed[i] = best[0][1]
        if (len(done), sum(f is not None for f in fixed)) == before: break
    val = []; how = []
    for i in range(len(rows)):
        if has:
            v = fixed[i] or [None] * n; k = sum(c in done and done[c][i] == v[c] for c in range(n)) if fixed[i] else 0
            how.append("part" if not fixed[i] else "both" if k == n else "row+" if k >= n - 2 else "row")
        else:
            v = [done[c][i] if c in done else None for c in range(n)]; how.append("column" if None not in v else "part")
        val.append(v)
    def share(i, c, v):  # how much of the evidence for a cell supports the accepted figure
        k = votes[i][c]; return k[v] / sum(k.values()) if k else (1.0 if v == 0 else 0.0)
    sure = [round(min((share(i, c, x) for c, x in enumerate(v) if x is not None), default=0), 2) for i, v in enumerate(val)]
    each = [[None if x is None else round(share(i, c, x), 2) for c, x in enumerate(v)] for i, v in enumerate(val)]
    return val, how, sorted(done), fixed[-1] if has else [votes[-1][c].most_common(1)[0][0] if c in done and votes[-1][c] else None for c in range(n)], sure, each


def forms(t):
    whole = t = t.strip(" �|_-~.,")
    while m := re.search(r"[\s�]+(?:[^\s(�]{1,2}|[^A-Za-z(\s�]+)[\s�]*$", t): t = t[:m.start()]  # specks read as short words after the name, one at a time: a single pattern for all of them can take forever
    t = t or whole
    t = re.sub(r"\bS[t1]e?\b\.?[ -]*", lambda m: "SINT ", t) if re.search(r"\bS[t1]e?\b", t) else t
    m = re.match(r"(.*?)[ ,(]+(De|Het|La|Le|Les|L')\)?$", t)  # "Panne (De)"
    if m: t = f"{m[2]} {m[1]}"
    p = re.findall(r"\(([^)]*)\)?", t); return {f for f in (fold(re.sub(r"\(.*", "", t)), *map(fold, p), fold(t)) if len(f) >= 2}


NAMES = collections.defaultdict(set); INFO = {}
CACHE = {}; PAIRS = collections.defaultdict(list); TAIL = collections.defaultdict(set)  # TAIL: names without their first letter, which is often smudged in 1972 and 1973
pairs = lambda f: {f[i:i + 2] for i in range(len(f) - 1)}


def use(towns):
    """the list of municipalities to look names up in: (code, Dutch name, French name, last year)"""
    for t in (NAMES, INFO, CACHE, PAIRS, TAIL): t.clear()
    for nis, nl, fr, until in towns:
        INFO[nis] = (nl, fr, int(until))
        for nm in {nl, fr}:
            base = re.sub(r"\s*\((?!De\)|La\)|Le\)|Les\)|Het\)).*?\)", "", nm); m = re.match(r"(.*?) \((De|Het|La|Le|Les)\)$", base); base = f"{m[2]} {m[1]}" if m else base
            for f in {fold(base), fold(re.sub(r"(?i)\b(saint|sint)e?\b", "SINT", base))}: NAMES[f].add(nis)
    for k in NAMES:
        if len(k) > 5: TAIL[k[1:]] |= NAMES[k]
        for q in pairs(k): PAIRS[q].append(k)


use((r["nis"], r["nl"], r["fr"], r["until"]) for r in csv.DictReader(open(Path(__file__).with_name("municipalities-early.csv"), encoding="utf-8")))


def similar(f):
    """the names sharing most letter pairs, then compared in full"""
    n = collections.Counter(k for q in pairs(f) for k in PAIRS.get(q, ()))
    top = sorted(n, key=lambda k: -2 * n[k] / (len(f) + len(k)))[:12]
    return [(k, q) for k in top for q in [difflib.SequenceMatcher(None, f, k).ratio()] if q >= .7]


def guess(label):
    if label not in CACHE:
        out = {}
        for f in forms(label):
            for k, q in ([(f, 1.0)] if f in NAMES else (similar(f) if len(f) > 3 else [])):
                for c in NAMES[k]: out[c] = max(q, out.get(c, 0))
            for t in (f, f[1:]) if f not in NAMES else ():
                for c in TAIL.get(t, ()): out[c] = max(.95, out.get(c, 0))
        CACHE[label] = out
    return CACHE[label]


RIM = {"23098", "23099", "23100", "23101", "23102", "23103"}


def group(c, year):
    """the arrondissement a municipality was printed under: Brussels was one with its surroundings until 1963, then the six
    municipalities with language facilities formed a section of their own"""
    if year < 1963 and c[:2] in ("21", "23"): return "2B"
    return "2R" if c in RIM and year < 1977 else c[:2]


def wordy(r):
    """a printed name, not a row of dots or a table heading"""
    return sum(bool(re.search(r"[A-Za-z0-9]{3}", l)) for l in r[2]) * 2 > len(r[2]) and not any(TOTAL.match(l) or re.search(r"(?i)tot[a4]+l|gemeent|commun|tocar|trans|voert|v[ée]hic|^\W*arr", l) for l in r[2])


def align(printed, year):
    """codes for the printed rows of one volume: the longest chain in which both the rows and the official list run forward"""
    votes = []; clear = []  # clear: the one town at least one reading names without doubt
    for _, _, labels, _ in printed:
        v = collections.Counter()
        labels = [l for l in labels if not re.match(r"(?i)\W*arr([^a-z]|ond)", l)]  # the heading right above the first name
        if labels and not any(TOTAL.match(l) for l in labels):
            for l in labels:
                for c, q in guess(l).items():
                    if INFO[c][2] >= year: v[c] += q ** 3 / len(labels)
            sharp = [c for c in {c for l in labels for c, q in guess(l).items() if q >= .9 and INFO[c][2] >= year} if v[c] >= .5 * max(v.values())]
        votes.append(v); clear.append(sharp if v else [])
    where = collections.defaultdict(list)
    for i, top in enumerate(clear):
        if len(top) == 1: where[group(top[0], year)].append(i)
    order = sorted((a for a in where if len(where[a]) >= 2), key=lambda a: statistics.median(where[a]))
    ref = [c for a in order for c in sorted((c for c in INFO if group(c, year) == a and INFO[c][2] >= year), key=lambda c: fold(INFO[c][0]) if a == "2B" else c)]; pos = {c: j for j, c in enumerate(ref)}
    # heaviest increasing chain (Fenwick tree over the list)
    tree = [(0, None)] * (len(ref) + 1); node = []
    for i, v in enumerate(votes):
        new = []
        for c, q in v.items():
            if c not in pos or q < .3: continue
            j = pos[c]; best = (0, None); k = j
            while k > 0: best = max(best, tree[k], key=lambda t: t[0]); k -= k & -k
            new.append((j, best[0] + q - .1, len(node))); node.append((i, c, best[1]))
        for j, w, n in new:
            k = j + 1
            while k <= len(ref):
                if w > tree[k][0]: tree[k] = (w, n)
                k += k & -k
    k = len(ref); best = (0, None)
    while k > 0: best = max(best, tree[k], key=lambda t: t[0]); k -= k & -k
    code = [None] * len(printed); n = best[1]
    while n is not None: i, c, n2 = node[n]; code[i] = c; n = n2
    # printed out of order, or a poor name between two certain neighbours
    chain = [c is not None for c in code]; used = set(code) - {None}; known = [i for i, c in enumerate(code) if c]
    for i, v in enumerate(votes):
        if code[i] or not v: continue
        k = bisect.bisect(known, i); near = {group(code[known[x]], year) for x in (k - 1, k) if 0 <= x < len(known)}
        t = sorted(((q, c) for c, q in v.items() if c not in used and (group(c, year) in near or q > .7)), reverse=True)[:2]
        if t and t[0][0] >= .6 and (len(t) == 1 or t[0][0] > 1.15 * t[1][0]): code[i] = t[0][1]; used.add(t[0][1])
    rough = lambda t: fold(t.translate(str.maketrans("3015482", "BOISAEZ")))
    known = [i for i, c in enumerate(code) if c in pos]
    for a, b in zip([-1] + known, known + [len(printed)]):
        lo, hi = pos[code[a]] + 1 if a >= 0 else 0, pos[code[b]] if b < len(printed) else len(ref)
        free = [i for i in range(a + 1, b) if not code[i] and wordy(printed[i])]; gap = [c for c in ref[lo:hi] if c not in used]
        if not free or not gap or len(free) * len(gap) > 400: continue
        q = [[statistics.mean(max(difflib.SequenceMatcher(None, f, fold(nm)).ratio() for f in [rough(re.sub(r"[\s�]+[^\s]{1,2}(?=\s|$).*", "", l))] for nm in INFO[c][:2]) for l in printed[i][2]) for c in gap] for i in free]
        best = [[(0, ())] * (len(gap) + 1) for _ in range(len(free) + 1)]
        for x in range(len(free)):
            for z in range(len(gap)):
                w, p = best[x][z]
                best[x + 1][z + 1] = max(best[x][z + 1], best[x + 1][z], (w + q[x][z] - .3, p + ((x, z),)) if q[x][z] >= .5 else (0, ()), key=lambda t: t[0])
        for x, z in best[-1][-1][1]: code[free[x]] = gap[z]; used.add(gap[z])
    return code, chain


EXPECT = json.load(open(os.environ["EXPECT"])) if os.environ.get("EXPECT") else {}  # year -> towns listed in the volumes before and after


def blind(q, a, year, step):
    """lines no OCR pass saw (often the first one, right under a rule): note where they must be, for the digit reader alone"""
    have = sorted(q["rows"].items(), key=lambda t: t[1][:2]); codes = [c for c, _ in have]
    for m in EXPECT.get(str(year), []):
        if group(m, year) != a or m in q["rows"] or not have: continue
        k = sorted(codes + [m]).index(m) if a != "2B" else None
        if k is None or k >= len(have): continue
        nxt = q["rows"][sorted(codes)[k]]; prev = q["rows"][sorted(codes)[k - 1]] if k else None
        if prev and prev[0] == nxt[0] and not 1.6 * step < nxt[1] - prev[1] < 2.5 * step: continue
        if nxt[1] - step > .03: q["rows"][m] = (nxt[0], nxt[1] - step, ["(line not found by OCR)"], [])
    if not q["where"] and year < 1963 and have:
        l = have[-1][1]
        if l[1] + 1.27 * step < .95: q["where"] = (l[0], l[1] + 1.27 * step)


def volume(ds):
    """arrondissement -> rows by code, rows without a code, readings of the printed total"""
    printed = overlay(ds); y = ds[0]["year"]; code, chain = align(printed, y); out = {}
    known = [i for i, c in enumerate(chain) if c]; first, last = {}, {}
    for i in known: k = group(code[i], y); first.setdefault(k, i); last[k] = i
    names = sorted(first, key=first.get); start = 0; step = statistics.median([b[1] - a[1] for a, b in zip(printed, printed[1:]) if a[0] == b[0] and a[3] and b[3]])
    for a, nxt in zip(names, names[1:] + [None]):
        stop = first[nxt] if nxt else len(printed); t = next((i for i in range(last[a] + 1, stop) if printed[i][3] and any(TOTAL.match(l) for l in printed[i][2])), None)
        if t is None:
            big = max((x[0] or 0 for i in known if first[a] <= i <= last[a] for x in printed[i][3]), default=0)
            t = next((i for i in range(last[a] + 1, min(stop, last[a] + 7)) if any((x[0] or 0) > big for x in printed[i][3])), None)
        end = t if t is not None else last[a] + 1; q = out[a] = {"rows": {}, "extra": [], "total": printed[t][3] if t is not None else [], "where": printed[t][:2] if t is not None else None}
        for i in range(max(start, first[a] - 6), end):
            r = printed[i]
            if code[i]: q["rows"][code[i]] = r
            elif r[3] and r[2] and len(r[3]) >= max(1, len(ds) / 2) and wordy(r): q["extra"].append(r)
        rest = []
        for r in q["extra"]:  # the same line found twice, a little higher and a little lower: put the readings together
            like = {c for l in r[2] for c, z in guess(l).items() if z >= .8 and c in q["rows"] and q["rows"][c][0] == r[0] and abs(q["rows"][c][1] - r[1]) < 1.2 * step}
            if len(like) == 1:
                c = like.pop(); m = q["rows"][c]; q["rows"][c] = (m[0], (m[1] * len(m[3]) + r[1] * len(r[3])) / max(1, len(m[3]) + len(r[3])), m[2] + r[2], m[3] + r[3])
            else: rest.append(r)
        q["extra"] = rest; blind(q, a, y, step); start = end + (t is not None)
    return out


GLYPH = {}  # pdf -> cell key -> readings by the digit readers of glyphs.py
for _f in filter(None, os.environ.get("GLYPHS", "").split(",")):
    for _p, _d in json.load(open(_f)).items():
        for _k, _v in _d.items(): GLYPH.setdefault(_p, {}).setdefault(_k, []).append(_v)


def tops(a, c, part, n):
    """the leading reading of every cell in each volume on its own, with its share of the evidence (years without row totals)"""
    out = []
    for p, q in part:
        if c not in q["rows"]: continue
        k = [collections.Counter() for _ in range(n)]
        for x in q["rows"][c][3]:
            for i, v in enumerate(x):
                if v is not None: k[i][v] += 1
        for t in k:
            if t[0] and len(t) > 1: t[0] = min(1, t[0] // 3)
        for g in GLYPH.get(p, {}).get(f"{a}/{c}", ()):
            for i, (v, z) in g.items(): k[int(i)][v] += 3 if z > .97 else 2 if z > .8 else 1
        out.append([[t.most_common(1)[0][0], round(t.most_common(1)[0][1] / sum(t.values()), 2)] if sum(t.values()) else [None, 0] for t in k])
    return out


def year_tables(vol):
    out = []; text = []; y = next(iter(vol.values()))[0]["year"]; L = LAYOUT[y]; V = {p: volume(d) for p, d in vol.items()}
    full = cells = 0; st = collections.Counter(); arrs = sorted({a for v in V.values() for a in v}); nrows = 0
    for a in arrs:
        part = [(p, v[a]) for p, v in sorted(V.items()) if a in v]; codes = sorted({c for _, q in part for c in q["rows"]})
        rows = [next(q["rows"][c] for _, q in part if c in q["rows"])[:2] + (sum((q["rows"][c][2] for _, q in part if c in q["rows"]), []), sum((q["rows"][c][3] for _, q in part if c in q["rows"]), [])) for c in codes]
        total = sum((q["total"] for _, q in part), []); extra = min((q["extra"] for _, q in part), key=len)
        best = None
        for add in ([], extra) if extra else ([],):  # rows without a code count towards the total only when that makes it add up
            seen = {i: [g for p, _ in part for g in GLYPH.get(p, {}).get(f"{a}/{c}", ())] for i, c in enumerate(codes)}
            src = next((p for p, q in part if q["extra"] is extra), None)
            for i in range(len(add)): seen[len(rows) + i] = GLYPH.get(src, {}).get(f"{a}/E{i}", [])
            seen[len(rows) + len(add)] = [g for p, _ in part for g in GLYPH.get(p, {}).get(f"{a}/T", ())]
            r = solve(rows + add, total, L, seen if GLYPH else None)
            if best is None or len(r[2]) > len(best[1][2]): best = (add, r)
        add, (val, how, closed, tfix, sure, each) = best; full += len(closed) == len(L); st.update(how[:len(codes)]); nrows += len(codes)
        cells += sum(x is not None for v in val[:len(codes)] for x in v)
        out.append({"year": y, "pdfs": [p for p, _ in part], "arr": a, "closed": [L[c] for c in closed], "layout": L, "total": tfix, "total_reads": total, "extra": [[r[0], r[2], r[3]] for r in extra], "extra_used": len(add), "places": {p: {**{c: (r[0], r[1]) for c, r in q["rows"].items()}, "extra": [(r[0], r[1]) for r in q["extra"]], "total": q.get("where")} for p, q in part},
                    "rows": [[c, r[0], round(r[1], 4), r[2], v, h, r[3], w, z, [[p, q["rows"][c][0], q["rows"][c][3]] for p, q in part if c in q["rows"]]] for c, r, v, h, w, z in zip(codes, rows, val, how, sure, each)],
                    "tops": {c: tops(a, c, part, len(L)) for c in codes} if L[-1] != T else {}, "extra_values": [[r[0], r[2], v] for r, v in zip(add, val[len(codes):])]})
    text = f"{y} arrondissements {len(arrs)} with total {sum(bool(s['total_reads']) for s in out)} close in all columns {full}, columns closed {sum(len(s['closed']) for s in out)}/{len(arrs) * len(L)}; municipalities {nrows}, unmatched rows {sum(len(s['extra']) for s in out)}; {dict(st)}; proven figures {cells}/{nrows * len(L)} = {cells / max(1, nrows * len(L)):.0%}"
    return text, out


def main():
    fs = [f for a in sys.argv[2:] for f in glob.glob(a + "/**/S740.A5*.json.gz", recursive=True) if int(re.search(r"_(\d{4})\.pdf", f)[1]) < 1977 and (not os.environ.get("YEARS") or re.search(r"_(\d{4})\.pdf", f)[1] in os.environ["YEARS"])]
    with Pool(12) as pool: D = pool.map(doc, sorted(fs), chunksize=1)
    vol = collections.defaultdict(list); out = []
    for d in D: vol[d["pdf"]].append(d)
    if sys.argv[1].endswith("grids.json"):  # column positions for the digit-only pass
        g = collections.defaultdict(lambda: collections.defaultdict(list))
        for d in D:
            for p, e in d["grids"].items(): g[d["pdf"]][p].append(e)
        json.dump({k: {p: [round(statistics.median(x), 5) for x in zip(*e)] for p, e in v.items()} for k, v in g.items()}, open(sys.argv[1], "w"), separators=(",", ":"))
        return print({k[7:-4]: len(v) for k, v in g.items()})
    byyear = collections.defaultdict(dict)
    for pdf in vol: byyear[vol[pdf][0]["year"]][pdf] = vol[pdf]
    with Pool(12) as pool:
        for text, part in pool.map(year_tables, [byyear[y] for y in sorted(byyear)], chunksize=1): print(text, flush=True); out += part
    json.dump(out, open(sys.argv[1], "w", encoding="utf-8"), ensure_ascii=False)


if __name__ == "__main__":
    main()
