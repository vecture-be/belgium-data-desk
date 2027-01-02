"""New vehicles by make, step 4: which figures may be published.

For every year and country the newest volume is taken in which the table adds up best. A figure needs a total that holds and
readings behind it; what fails is left out and counted. usage: python release_makes.py SOLVED.json LAST.json OUT_DIR PDF_DIR   or   python release_makes.py SOLVED.json --report [-v]
"""
import collections, csv, functools, glob, json, re, sys
from pathlib import Path

CATS = ["cars", "buses", "goods", "tractors", "farm_tractors", "total"]
SUM, BL = "=", "Total British Leyland"


def load(path):
    DATA.update({(y, w, c): {tuple(k.rsplit("|", 1)): q for k, q in v.items()} for y, w, c, v in json.load(open(path, encoding="utf-8"))}); return DATA


def proven(t, k):
    """every total a figure is part of holds; with one total only (a country with one make) all readings of the row must be good"""
    v, good, n, support, _ = t[k]
    if v is None or not good or good < n or support <= 0: return False  # a value no reading gave is withheld, also when the totals ask for it
    return n > 1 or min(t[k[0], c][3] for c in CATS if (k[0], c) in t) >= .5


@functools.lru_cache(None)
def nation(y, w):
    return columns(DATA.get((y, w, "ALL"), {}))


def columns(t):
    """categories in which the makes of a country add up to its printed total"""
    rows = [r for r in dict.fromkeys(r for r, _ in t) if r not in (SUM, BL)]
    return {c: (SUM, c) in t and None not in [t[r, c][0] for r in rows] and sum(t[r, c][0] for r in rows) == t[SUM, c][0] for c in CATS} if rows else {c: False for c in CATS}


DATA = {}


@functools.lru_cache(None)
def table(y, w, c):
    """(cells, proven cells) of one country in one volume; "other" is one line, held by the national total of its category"""
    t = DATA[y, w, c]; u = DATA.get((y, w, "ALL"), {}); nat = nation(y, w)
    if c == "other":
        t = {(SUM, k): (*(u.get((c, k)) or t[SUM, k]),) for k in CATS}
        return t, {k for k, q in t.items() if q[0] is not None and q[3] >= .2 and nat[k[1]]}
    ok = {k for k in t if proven(t, k)}; col = columns(t)
    def slip(r):
        g = [t[r, q][0] for q in CATS]; return None not in g and 0 < abs(sum(g[:5]) - g[5]) <= 3
    if (SUM, "total") in t and slip(SUM):  # a country total: held by its makes and by the nation
        ok |= {(SUM, k) for k in CATS if col[k] and nat[k] and u.get((c, k), (None,))[0] == t[SUM, k][0] and t[SUM, k][3] >= .9}
    for r, k in t:  # the printed row itself is one to three vehicles off: the makes add up to a proven country total and the readings agree
        if (r, k) not in ok and col[k] and (SUM, k) in ok and slip(r) and t[r, k][3] >= .9: ok.add((r, k))
    for k in CATS:  # a country total that breaks the nation while the nation adds up is wrong itself
        if nat[k] and (c, k) in u and (SUM, k) in t and u[c, k][0] != t[SUM, k][0]: ok -= {q for q in t if q[1] == k}
    return t, ok


def totals(t):
    return {k: t[SUM, k][0] if (SUM, k) in t else sum(q[0] or 0 for r, q in t.items() if r[1] == k) for k in CATS}


def choose(D):
    """{year: {country: (edition, cells, proven cells)}}: one volume per year, because makes moved between countries from one
    volume to the next; a country comes from another volume only if all its totals are the same there and more of it is proven"""
    out = {}
    for w in sorted({w for _, w, _ in D}):
        eds = {}
        for y in {y for y, a, _ in D if a == w}:
            eds[y] = {c: table(y, w, c) for e, a, c in D if (e, a) == (y, w) and c not in ("ALL", "cranes")}
        def score(y):
            nat = nation(y, w)
            return sum(nat.values()), sum(len(ok) for _, ok in eds[y].values()) / sum(len(t) for t, _ in eds[y].values()), y
        base = max(eds, key=score); out[w] = {}
        for c, (t, ok) in eds[base].items():
            best = (len(ok) / len(t), 1, base, t, ok); mine = totals(t)
            for y in eds:
                if y == base or c not in eds[y] or (y >= 1991) != (base >= 1991): continue
                a, b = eds[y][c]
                if totals(a) == mine: best = max(best, (len(b) / len(a), 0, y, a, b), key=lambda q: q[:3])
            out[w][c] = best[2:]
    return out


def report(D):
    C = choose(D); n = m = 0; miss = collections.defaultdict(list)
    for w, cs in C.items():
        a = sum(len(t) for _, t, _ in cs.values()); b = sum(len(ok) for _, _, ok in cs.values()); n += a; m += b
        for c, (y, t, ok) in cs.items():
            for k in t:
                if k not in ok: miss[w].append((y, c, *k, t[k][0], t[k][1:4]))
        print(w, "volumes", dict(collections.Counter(y for y, _, _ in cs.values()).most_common()), f"{b}/{a} {100 * b / a:.1f}%")
        nat = {}
        for y in sorted({y for y, a, _ in D if a == w}, reverse=True):
            u = D.get((y, w, "ALL"))
            if u and all(columns(u).values()): nat = {k: u[SUM, k][0] for k in CATS}; break
        mine = {k: sum(totals(t)[k] or 0 for _, t, _ in cs.values()) for k in CATS}
        print("    national", nat or "no volume adds up", "" if nat == mine else f"PUBLISHED {mine}")
    print("published", m, "of", n, round(m / n, 4)); return miss


VERSION = "2027-01-02.1"
NAME = {"germany": "Germany", "east_germany": "East Germany", "usa": "United States", "united_kingdom": "United Kingdom", "ussr": "USSR", "other": "Other or unknown country"}
SPELL = {"EBS SUPERS CABRIO": "EBS SUPER5 CABRIO", "KEMP0099": "KEMPO0099", "S.E.A": "SEA", "HI": "IHI", "Unknown make": "Unknown make"}
FIRST = ["year", "country", "row_type", "make", "passenger_cars", "buses_coaches", "goods_vehicles", "road_tractors", "agricultural_tractors", "total", "figures_withheld", "source_pdf"]
LAST = ["year", "row_type", "make", "passenger_cars", "buses_coaches", "goods_vehicles", "road_tractors", "agricultural_tractors", "special_vehicles", "motorcycles", "source_pdf"]
country = lambda c: NAME.get(c, c.replace("_", " ").title())


def disputed(D, w, c, y, k, v):
    """no other volume of the same side of 1991 proves the same figure and at least one proves another"""
    o = [ok[k] for e, ok in OK[w, c].items() if e != y and (e >= 1991) == (y >= 1991) and k in ok]
    return bool(o) and v not in o


OK = collections.defaultdict(dict)  # (year, country) -> volume -> proven figures


def first(D, pdfs):
    """rows 1955-2002 by country and make"""
    for y, w, c in D:
        if c not in ("ALL", "cranes"): t, ok = table(y, w, c); OK[w, c][y] = {k: t[k][0] for k in ok}
    out = []; lost = collections.Counter(); n = collections.Counter()
    for w, cs in choose(D).items():
        base = collections.Counter(y for y, _, _ in cs.values()).most_common(1)[0][0]
        for c, (y, t, ok) in cs.items():
            rows = {}
            for (r, k), q in t.items():
                v = q[0] if (r, k) in ok and r[0] != "?" and not disputed(D, w, c, y, (r, k), q[0]) else None
                rows.setdefault(r.split("#")[0], {}).setdefault(k, []).append(v)
            if SUM not in rows:  # a country with one make has no printed total in some volumes: the sum of its makes
                own = [[g[k][0] for r, g in rows.items() if r != BL] for k in CATS]; v = ["" if None in x else sum(x) for x in own]
                if any(v) or "" in v: out.append([w, country(c), "country", "All makes", *v, v.count("") or "", pdfs[y]])
            for r, g in rows.items():
                v = [None if None in g[k] else sum(g[k]) for k in CATS]; miss = v.count(None); n["figures"] += 6; n["withheld"] += miss; lost[w] += miss
                if r[0] == "?" or not any(v) and not miss: continue  # makes listed without a vehicle that year; a row that is withheld stays, empty
                kind = "country" if r == SUM else "group" if r == BL else "make"
                out.append([w, country(c), kind, "All makes" if r == SUM else "British Leyland (sum of its makes)" if r == BL else r, *("" if x is None else x for x in v), miss or "", pdfs[y]])
        v = [""] * 6; src = base
        for y in sorted({y for y, a, _ in D if a == w}, key=lambda y: (y != base, (y >= 1991) != (base >= 1991), -y)):  # the national total is the same in every volume
            u = D.get((y, w, "ALL"), {})
            for i, k in enumerate(CATS):
                if v[i] == "" and nation(y, w)[k] and u[SUM, k][3] > 0: v[i] = u[SUM, k][0]; src = y if y != base and v.count("") == 5 else src
        if "" not in v and sum(v[:5]) != v[5]: print("national total does not add up", w, v); v = [""] * 6
        if any(v): out.append([w, "All countries", "national", "All makes", *v, v.count("") or "", pdfs[src]])
    print("figures", n["figures"], "withheld", n["withheld"], {w: k for w, k in lost.items() if k > 9}); return out


def last(doc):
    """rows 1996-2006 by make, without a country"""
    out = []; use = {(s["volume"], s["category"]): s for s in doc["scans"]}; S = ["cars", "buses", "goods", "tractors", "farm_tractors", "special", "motorcycles"]
    for e in csv.DictReader(open(Path(__file__).with_name("read-by-eye.csv"), encoding="utf-8")):  # read on the scan by a person
        if e["series"] == "makes-1996-2006": s = use[2003 if e["year"] == "1996" else 2004, e["arrondissement"]]; s["years"][e["year"]][1][s["names"].index(e["name"])] = int(e["values"])
    for w in range(1996, 2005):
        y = 2003 if w == 1996 else 2004; rows = collections.defaultdict(lambda: [0] * 7); tot = [0] * 7
        for i, c in enumerate(S):
            s = use[y, c]; T, v, note = s["years"][str(w)]; assert "closed" in note and sum(v) == T, (w, c); tot[i] = T
            for n, x in zip(s["names"], v): rows[SPELL.get(n, n)][i] += x
        out += [[w, "make", n, *v, use[y, "cars"]["pdfs"][-1]] for n, v in rows.items() if any(v)] + [[w, "national", "All makes", *tot, use[y, "cars"]["pdfs"][-1]]]
    for d in doc["digital"]:
        assert d["closed"] and not d["bad"]; b = [""] * 6
        out += [[d["year"], "make", SPELL.get(n, n), v, *b, d["pdfs"][0]] for n, v in d["makes"].items() if v] + [[d["year"], "national", "All makes", d["total"], *b, d["pdfs"][0]]]
    return out


def write(rows, head, name, out):
    rank = {"national": 0, "country": 1, "group": 3, "make": 2}; k = head.index("make"); t = head.index("row_type")
    rows.sort(key=lambda r: (r[0], r[t] != "national", r[1] if t == 2 else "", rank[r[t]], str(r[k]).lower()))
    key = [tuple(r[:k + 1]) for r in rows]; assert len(set(key)) == len(key), [q for q, m in collections.Counter(key).items() if m > 1][:9]
    with open(out / f"{name}.csv", "w", newline="", encoding="utf-8") as f: w = csv.writer(f, lineterminator="\n"); w.writerow(head); w.writerows(rows)
    src = sorted({r[-1] for r in rows}); a, z = k + 1, len(head) - (2 if t == 2 else 1); S = collections.OrderedDict()
    for r in rows: S.setdefault((r[t], r[1] if t == 2 else "", r[k]), []).append([r[0], *(None if x == "" else x for x in r[a:z]), src.index(r[-1])])
    json.dump({"version": VERSION, "source_base": "https://doc.statbel.fgov.be/publications/S740.A6/", "sources": src, "columns": head[a:z], "series": [[*q, v] for q, v in S.items()]},
              open(out / f"{name}.json", "w", encoding="utf-8", newline="\n"), ensure_ascii=False, separators=(",", ":"))
    print(name, len(rows), "rows", len(S), "series")


def main():
    D = load(sys.argv[1]); out = Path(sys.argv[3]); out.mkdir(parents=True, exist_ok=True); pdfs = {}
    for f in sorted(glob.glob(sys.argv[4] + "/S740.A6*.pdf"), reverse=True):  # the Dutch or the bilingual volume of a year
        pdfs.setdefault(int(f[-8:-4]), re.split(r"[\\/]", f)[-1])
    write(first(D, pdfs), FIRST, "registrations-by-make-1955-2002-v1", out); write(last(json.load(open(sys.argv[2], encoding="utf-8"))), LAST, "registrations-by-make-1996-2006-v1", out)


if __name__ == "__main__":
    if "--report" not in sys.argv: main(); sys.exit()
    miss = report(load(sys.argv[1]))
    if "-v" in sys.argv:
        for w, l in miss.items(): print(w, len(l), l[:14])
