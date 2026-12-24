"""New vehicles by make in the last volumes, which no longer print a country: 1996-2004 from the scans of 2003 and 2004
(seven categories, each make list closed by a printed total) and cars in 2005 and 2006 from the text of the digital volumes.

usage: python makes_last.py PAGES.pkl PDF_DIR OUT.json
"""
import collections, difflib, glob, json, pickle, re, statistics, sys, unicodedata

CATS = ["cars", "buses", "goods", "tractors", "farm_tractors", "special", "motorcycles"]
UNKNOWN, TOTAL = "Unknown make", "="
plain = lambda s: unicodedata.normalize("NFD", s).encode("ascii", "ignore").decode()


def category(title):
    t = plain(title).lower()
    for c, p in (("farm_tractors", r"landbouwtrek|agricoles"), ("tractors", r"trekkers|tracteurs"), ("special", r"speciale|speciaux"), ("motorcycles", r"motors\b|motos|motocycl"), ("buses", r"autobus"),
                 ("goods", r"goederen|marchand"), ("cars", r"personenauto|voitures pour pers|personnes")):
        if re.search(p, t): return c


def label(readings):
    t = [re.sub(r"\s+", " ", re.sub(r"[^A-Z0-9 .&/+-]", "", plain(r).upper())).strip(" .-") for r in readings]
    t = [x for x in t if x]
    if not t: return None
    n = collections.Counter(t).most_common(1)[0][0]
    if re.search(r"TOTAAL|^TOTAL|^ALGEMEEN|TOTAL GEN", n): return TOTAL
    if re.search(r"ONBEKEND|INCONNUE", n): return UNKNOWN
    return n


def order(g):
    """readings, best first; pieces of a longer reading (11 and 190 beside 11190) stand behind it"""
    g = collections.Counter({k: v for k, v in g.items() if k.isdigit()})
    for a in [a for a in g if len(a) <= 2 and g[a] > 1]:  # one number printed with a wide space: "1 840" read as 1 and 840 by the same passes
        for b in [b for b in g if len(b) == 3 and abs(g[b] - g[a]) <= 1]: g[a + b] = max(g[a + b], 1)
    piece = lambda a: any(len(b) > len(a) and len(b) >= 4 and (b.endswith(a) and len(a) == 3 or b.startswith(a) and len(b) - len(a) == 3) for b in g)
    return sorted(g.items(), key=lambda q: (piece(q[0]), -q[1])) or [("0", 0)]


def scans(pages):
    """{(volume, category): {"rows": [[name, {year: value}]], "pages": [..]}}; the French and Dutch volume have the same pages, their readings are put together"""
    by = collections.defaultdict(dict)
    for p in pages:
        if "error" not in p and p["pdf"][-8:-4] in ("2003", "2004"): by[int(p["pdf"][-8:-4]), p["page"]][p["pdf"]] = p
    out = {}; notes = []
    for (y, n), ps in sorted(by.items()):
        W = list(range(y - 7, y + 1)); c = collections.Counter(category(p["title"]) for p in ps.values()).most_common(1)[0][0]
        if c is None or any(len(p["cols"]) != 8 for p in ps.values()): notes.append((y, n, "page not usable", c)); continue
        L = []
        for p in ps.values():
            rows = {i: [[], g] for i, g in enumerate(p["grid"])}
            for h, i, t in p["names"]:
                if i is None: notes.append((y, n, "name without figures", t[:1]))
                else: rows[i][0] += t
            L.append([rows[i] for i in sorted(rows)])
        if len({len(l) for l in L}) == 1: rows = [[sum((r[0] for r in rs), []), [sum((collections.Counter(r[1][k]) for r in rs), collections.Counter()) for k in range(8)]] for rs in zip(*L)]
        else: rows = max(L, key=len); rows = [[t, [collections.Counter(g) for g in gs]] for t, gs in rows]; notes.append((y, n, "languages differ in rows", [len(l) for l in L]))
        t = out.setdefault((y, c), {"rows": [], "pages": [], "pdfs": sorted(ps)}); t["pages"].append(n)
        for t_, gs in rows: t["rows"].append([label(t_), {W[k]: order(gs[k]) for k in range(8)}])
    return out, notes


def close(t, years):
    """values per year: the first reading, or the only combination of one or two second readings that meets the printed total"""
    res = {}
    for w in years:
        rows = [(n, g[w]) for n, g in t["rows"]]; tot = [g for n, g in rows if n == TOTAL]; mk = [(n, g) for n, g in rows if n != TOTAL]
        if len(tot) != 1: res[w] = (None, None, "no total"); continue
        T = int(tot[0][0][0]); v = [int(g[0][0]) for _, g in mk]; d = T - sum(v); note = "closed" if not d else ""
        if d:
            alt = [(i, int(x)) for i, (_, g) in enumerate(mk) for x, _ in g[1:]]
            one = [(i, x) for i, x in alt if x - v[i] == d]; two = [(a, b) for k, a in enumerate(alt) for b in alt[k + 1:] if a[0] != b[0] and a[1] - v[a[0]] + b[1] - v[b[0]] == d]
            if len(one) == 1: v[one[0][0]] = one[0][1]; note = "closed with a second reading"
            elif not one and len(two) == 1:
                for i, x in two[0]: v[i] = x
                note = "closed with second readings"
            elif any(int(x) == sum(v) for x, _ in tot[0][1:]): T = sum(v); note = "closed with a second reading"
            else: note = f"off by {d}"
        res[w] = (T, v, note)
    return res


def digital(path, used=False):
    """{make: (year total, months)} of new cars, or of second-hand cars; the name stands left on the page with January-June, right on the one with the year"""
    import fitz
    half = {1: {}, 2: {}}; pages = []
    for i, p in enumerate(fitz.open(path), 1):
        txt = p.get_text()
        if not re.search(r"Marques|Merken", txt) or not re.search(r"Janvier|Januari|Juillet|Juli\b", txt): continue
        if bool(re.search(r"occass|tweedehands", txt)) != used: continue
        k = 1 if re.search(r"Janvier|Januari", txt) else 2; W = p.get_text("words"); pages.append(i)
        hd = [w for w in W if re.fullmatch(r"(Janvier|F.vrier|Mars|Avril|Mai|Juin|Juillet|Ao.t|Septembre|Octobre|Novembre|D.cembre|Januari|Februari|Maart|April|Mei|Juni|Juli|Augustus|September|Oktober|November|December|ann.e|jaar)", w[4])]
        nc = 6 if k == 1 else 7; num = lambda s: re.fullmatch(r"\d{1,3}(\.\d{3})*", s); hy = min(w[1] for w in hd)
        hd = sorted((w for w in hd if w[1] < hy + 12), key=lambda w: w[0])[:nc]; assert len(hd) == nc, (path, i, [w[4] for w in hd])
        mid = [(w[0] + w[2]) / 2 for w in hd]; lo, hi = mid[0] - 32, mid[-1] + 32; lines = collections.defaultdict(list)
        for w in W:
            if w[1] > hy + 8: lines[next((q for q in lines if abs(q - (w[1] + w[3]) / 2) < 3), (w[1] + w[3]) / 2)].append(w)
        for ws in lines.values():
            v = [0] * nc; name = []
            for w in sorted(ws):
                m = (w[0] + w[2]) / 2
                if lo < m < hi and num(w[4]): v[min(range(nc), key=lambda q: abs(mid[q] - m))] = int(w[4].replace(".", ""))
                elif (m < lo if k == 1 else m > hi or not num(w[4]) and w[0] > mid[-1]): name.append(w[4])
            n = " ".join(name)
            if n and re.search(r"[A-Z0-9]", n) and "Ann" not in n: half[k][TOTAL if re.fullmatch(r"Tota+l", n) else n] = v
    return half, pages


def cars_by_month(folder, y, used=False):
    """(makes, {half year: {make: figures}}, printed totals of both halves, files, pages) of one digital volume"""
    halves = {}; files = []; first = []
    for l in "FN":
        f = glob.glob(f"{folder}/S740.A6{l}_*{y}.pdf")[0]; halves[l], pages = digital(f, used); files.append(re.split(r"[\\/]", f)[-1]); first = first or pages
    # a make missing from one half in one language is taken from the other language; what is left must be the same row under a cut name
    F, N = halves["F"], halves["N"]; h = {k: {**N[k], **F[k]} for k in (1, 2)}; tot = h[2].pop(TOTAL); mon = h[1].pop(TOTAL)
    lone = [n for n in h[2] if n not in h[1] and h[2][n][6] != sum(h[2][n][:6])]
    for n in lone:
        c = [m for m in h[1] if m not in h[2] and m.endswith(n) and sum(h[1][m]) + sum(h[2][n][:6]) == h[2][n][6]]
        if len(c) == 1: h[2][c[0]] = h[2].pop(n)
    twin = [n for n in h[2] if n not in h[1] and any(m != n and m.endswith(n) and h[2][m] == h[2][n] for m in h[2])]
    for n in twin: h[2].pop(n)
    return sorted({*h[1], *h[2]}), h, mon, tot, files, first


def check_months(names, h, mon, tot):
    """makes whose months do not make the year, and the column sums minus the printed totals"""
    bad = [(n, h[1].get(n), h[2].get(n)) for n in names if sum(h[1].get(n, [0])) + sum(h[2].get(n, [0] * 7)[:6]) != h[2].get(n, [0] * 7)[6]]
    return bad, [sum(h[1].get(n, [0] * 6)[k] for n in names) - mon[k] for k in range(6)] + [sum(h[2].get(n, [0] * 7)[k] for n in names) - tot[k] for k in range(7)]


if __name__ == "__main__":
    out, notes = scans(pickle.load(open(sys.argv[1], "rb"))); doc = {"scans": [], "digital": []}; good = {}
    for (y, c), t in out.items():
        r = close(t, range(y - 7, y + 1)); print(y, c, len(t["rows"]), "rows; pages", t["pages"], collections.Counter(q[2] for q in r.values()), {w: q[2] for w, q in r.items() if "closed" not in q[2]})
        names = [n for n, _ in t["rows"] if n != TOTAL]; dup = [n for n, k in collections.Counter(names).items() if k > 1 or n is None]
        if dup: print("   names", dup)
        good[y, c] = {w: dict(zip(names, q[1])) for w, q in r.items() if q[1] and "closed" in q[2]}
        doc["scans"].append({"volume": y, "category": c, "pdfs": t["pdfs"], "pages": t["pages"], "names": names, "years": {w: q for w, q in r.items()}})
    for c in CATS:  # the two volumes print the same seven years
        a, b = good.get((2003, c), {}), good.get((2004, c), {}); d = [(w, n, a[w].get(n, 0), b[w].get(n, 0)) for w in a if w in b for n in {*a[w], *b[w]} if a[w].get(n, 0) != b[w].get(n, 0)]
        print("2003 and 2004 volumes", c, "years compared", len([w for w in a if w in b]), "cells", sum(len(a[w]) for w in a if w in b), "different", len(d), sorted(d, key=str)[:14])
    print("notes", notes)
    for y in (2005, 2006):
        names, h, mon, tot, files, first = cars_by_month(sys.argv[2], y); year = {n: h[2].get(n, [0] * 7)[6] for n in names}
        bad, cols = check_months(names, h, mon, tot)
        print(y, len(names), "makes; column sums minus printed totals", cols, "months not adding up", bad)
        doc["digital"].append({"year": y, "pdfs": files, "pages": first, "total": tot[6], "makes": year, "bad": [n for n, *_ in bad], "closed": not any(cols)})
    json.dump(doc, open(sys.argv[3], "w", encoding="utf-8"), ensure_ascii=False)
