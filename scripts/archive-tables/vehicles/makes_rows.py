"""New vehicles by make, step 2: printed rows of a volume -> (country, make) with its readings per category and year.

Facing pages are joined row by row, pages of one category are strung together. A country is a run of makes closed by "Total".
"""
import collections, difflib, functools, itertools, re, unicodedata
import makes as M

COUNTRY = {  # both languages, as printed over a block
    "east_germany": r"orientale|oostduits|oost duits|democratische|democratique|democra", "germany": r"occidentale|westduits|west duits|bondsrepubliek|federale|^(allemagne|duitsland)\b",
    "austria": r"autriche|oostenrijk", "belgium": r"belgique|belgie", "france": r"france|frankrijk", "italy": r"italie", "japan": r"japon|japan", "united_kingdom": r"royaume|koninkrijk|grande bretagne|engeland",
    "netherlands": r"pays ?bas|nederland", "spain": r"espagne|spanje", "sweden": r"suede|zweden", "czechoslovakia": r"tchecoslov|tsjechoslov", "czech_republic": r"tcheque|tsjechische",
    "ussr": r"urss|ussr|union sov|sovjet|\bcei\b|\bgos\b", "russia": r"russie|rusland", "usa": r"etats ?unis|\busa\b|\bvsa\b|\bvvsa\b|damerique", "poland": r"pologne|polen", "yugoslavia": r"yougoslavie|joegoslavie",
    "serbia": r"serbie|servie", "romania": r"roumanie|roemenie", "south_korea": r"coree|korea", "israel": r"israel", "malaysia": r"malaisie|maleisie", "switzerland": r"suisse|zwitserland", "denmark": r"danemark|denemarken",
    "canada": r"canada", "india": r"\binde\b|india", "norway": r"norvege|noorwegen", "hungary": r"hongrie|hongarije", "finland": r"finland", "other": r"autres nation|andere nation|nationalite|inconnue|onbekend|niet bekend|connue"}


@functools.lru_cache(None)
def norm(s):
    return re.sub(r"\s+", " ", re.sub(r"[^a-z0-9 ]", "", unicodedata.normalize("NFKD", s).encode("ascii", "ignore").decode().lower().replace("-", " "))).strip()


@functools.lru_cache(None)
def country(text):
    t = norm(text).replace("vervolg", "").replace("suite", "").strip()
    for k, p in COUNTRY.items():
        if re.search(p, t): return k
    ws = t.split(); best = (0, None)
    for k, p in COUNTRY.items():
        for a in (("nationalite", "nationaliteit", "inconnue") if k == "other" else re.findall(r"[a-z]{6,}", p)):
            for w in ws:
                if len(w) >= 5: best = max(best, (difflib.SequenceMatcher(None, a, w).ratio(), k), key=lambda b: b[0])
    return best[1] if best[0] >= .8 else None


def vote(names):
    """most usual spelling over the passes"""
    c = collections.Counter(norm(x) for x in names); c.pop("", None)
    return c.most_common(1)[0][0] if c else ""


@functools.lru_cache(None)
def isum(t):
    if re.fullmatch(r"total tot[a-z]{2,4}", t): return True
    if re.match(r"[a-z]?tota[a-z0-9]{0,3}( [a-z]{0,3}ta[a-z1]{0,3})?$", t): return True
    return bool(re.fullmatch(r"[a-z0-9]{5,6}( tota[a-z0-9]{0,2})?", t)) and max(difflib.SequenceMatcher(None, t.split()[0], k).ratio() for k in ("total", "totaal")) >= .8


def grand(t): return bool(re.search(r"alge?f?me?en|algefm|general|gener", t))


def events(p):
    """rows and headings of a page from top to bottom: (height, row number or None, names)"""
    lab = {r: t for _, r, t in p["names"] if r is not None}
    return sorted([(h, i, lab.get(i, [])) for i, h in enumerate(p["rows"])] + [(h, None, t) for h, r, t in p["names"] if r is None], key=lambda e: e[0])


def fit_columns(p, keys):
    """printed column -> which one on the page, None where one was missed; the years printed above the columns decide"""
    x, n = p["cols"], len(keys)
    if len(x) < 3: return None
    heads = collections.Counter()
    for c, y in p["years"]:
        i = min(range(len(x)), key=lambda i: abs(x[i] - c - .012)); gap = min([x[i + 1] - x[i]] if i + 1 < len(x) else [x[i] - x[i - 1]])
        if abs(x[i] - c - .012) < .45 * gap: heads[i, y] += 1
    seen = {i: max((v, y) for (j, y), v in heads.items() if j == i)[1] for i in {i for i, _ in heads}}
    def cost(at):  # at = place of every column found
        e = sum(2.0 for i, k in enumerate(at) if k is not None and i in seen and keys[k][1] != seen[i]) - sum(1.0 for i, k in enumerate(at) if k is not None and i in seen and keys[k][1] == seen[i])
        ks = [(x[i], k) for i, k in enumerate(at) if k is not None]
        step = sorted((b[0] - a[0]) / (b[1] - a[1]) for a, b in zip(ks, ks[1:])); mid = step[len(step) // 2]
        return e + sum(6 * abs(s / mid - 1) ** 1.5 for s in step)
    best = None; m = len(x)
    if m >= n: options = ([None] * a + list(range(n)) + [None] * (m - n - a) for a in range(m - n + 1))
    elif n - m <= 4: options = ([k for k in range(n) if k not in gone] for gone in itertools.combinations(range(n), n - m))
    else: return None
    for at in options:
        c = cost(at)
        if best is None or c < best[0]: best = (c, at)
    return [best[1].index(k) if k in best[1] else None for k in range(n)]


def join(left, right):
    """match the rows of two facing pages: same order, heights shifted and slightly stretched"""
    a, b = left["rows"], right["rows"]; best = (-1, None)
    if not a or not b: return {}
    for sc in (.985, .99, .995, 1, 1.005, 1.01, 1.015):
        for sh in sorted({round(y - sc * x, 3) for x in a[:6] + a[-4:] for y in b[:6] + b[-4:] if abs(y - sc * x) < .09}):
            m = {}; used = set()
            for i, x in enumerate(a):
                j = min(range(len(b)), key=lambda j: abs(b[j] - sc * x - sh))
                if abs(b[j] - sc * x - sh) < .0042 and j not in used: m[i] = j; used.add(j)
            s = len(m) - 40 * sum(abs(b[j] - sc * a[i] - sh) for i, j in m.items()) / max(len(m), 1)
            if s > best[0]: best = (s, m)
    return best[1] or {}


def blocks(evs):
    """evs: (names, cells) or (names, None) for headings -> [(country, [(spellings, cells)], total cells)]"""
    out = []; rows = []; head = []; where = None; done = False
    for names, cells in evs:
        t = vote(names)
        if cells is None:
            if re.search(r"^\(?\d*\)?\s*(waarvan|dont)", " ".join(names[:1]).lower().strip("( ")) and done: break
            head.append(" ".join(names[:1])); continue
        if not t and re.search(r"autres|andere", norm(" ".join(head))) and re.search(r"marq|merk", norm(" ".join(head))) and rows: names = ["autres marques"]; t = names[0]; head = []  # name over two lines, figures between them
        full = " ".join(head + names[:1]); c = country(" ".join(head)) if head else None
        if grand(t) or grand(norm(full)) and isum(t): out.append(("ALL", [], cells)); rows = []; done = True; break
        if c == "other" or country(full) == "other" and not rows: out.append(("other", [([], cells)], cells)); rows = []; head = []; where = None; continue
        if re.search(r"kranen|werktuigm|grues|machines? ?outils", norm(full)) and not rows: out.append(("cranes", [([], cells)], cells)); head = []; continue
        if c and rows and c != where: out.append((where, rows, None)); rows = []
        if c: where = c
        sub = bool(re.search(r"british|leyland", norm(full)) and re.search(r"tota", norm(full)))
        if sub: rows.append((["total british leyland"], cells))
        elif isum(t): out.append((where, rows, cells)); rows = []; where = None
        else: rows.append((names, cells))
        head = []
    if rows: out.append((where, rows, None))
    return out


def volume(pages, y):
    """{section of categories: events}"""
    W = M.window(y); by = {p["page"]: p for p in pages if "error" not in p}; a, b = M.SPAN[y]; out = []
    if M.kind(y) == "facing":
        ev = []
        for n in range(a, b + 1, 2):
            L, R = by.get(n), by.get(n + 1)
            if not L: continue
            N = 6 * len(W); keys = [(c, w) for c in M.CATS for w in W]; nl, nr = len(L["cols"]), len(R["cols"]) if R else 0
            split = SPLIT.get(y)
            fl = fit_columns(L, keys[:split]); fr = fit_columns(R, keys[split:]) if R else None; m = join(L, R) if R else {}
            for h, i, names in events(L):
                if i is None: ev.append((names, None)); continue
                cells = {}
                if fl:
                    for k, c in zip(keys, fl):
                        if c is not None and L["grid"][i][c]: cells[k] = L["grid"][i][c]
                if fr and i in m:
                    for k, c in zip(keys[split:], fr):
                        if c is not None and R["grid"][m[i]][c]: cells[k] = R["grid"][m[i]][c]
                ev.append((names, cells))
        out.append((M.CATS, resolve(blocks(ev), y)))
    elif M.kind(y) == "pairs":
        for j in range(3):
            ks = [(c, w) for c in M.CATS[2 * j:2 * j + 2] for w in W]; ev = []
            for n in range(a + j, b + 1, 3): ev += single(by.get(n), ks)
            out.append((M.CATS[2 * j:2 * j + 2], resolve(blocks(ev), y)))
    else:
        cat = 0; by_cat = collections.defaultdict(list); end = False
        for n in range(a, b + 1):
            p = by.get(n)
            if not p: continue
            t = section(p["title"]); cat = t if t is not None and cat <= t <= cat + 2 else min(cat + 1, 5) if end and t is None else cat
            e = single(p, [(M.CATS[cat], w) for w in W]); by_cat[cat] += e; end = any(c is not None and grand(norm(" ".join(t[:1]))) for t, c in e)
        for c, ev in sorted(by_cat.items()): out.append(([M.CATS[c]], resolve(blocks(ev), y)))
    return out


def section(title):
    """category named over a page that shows one category"""
    t = norm(title).replace(" ", "")
    for k, p in ((4, "landbouwtrek|tracteursagri|agricoles"), (0, "personenauto|voiturespour|voiturespers"), (1, "autobus"), (2, "goederenv|marchandis"), (3, "trekkers|tracteurs"), (5, r"totaal|total")):
        if re.search(p, t): return k


def single(p, keys):
    if not p: return []
    f = fit_columns(p, keys)
    return [(t, None) if i is None else (t, {k: p["grid"][i][c] for k, c in zip(keys, f or []) if c is not None and p["grid"][i][c]}) for h, i, t in events(p)]


SPLIT = {}  # columns on the left page, set from the pages themselves by splits()


def splits(R):
    c = collections.defaultdict(collections.Counter)
    for r in R:
        y = M.YEAR(r["pdf"])
        if M.kind(y) == "facing" and "error" not in r:
            n = len(r["cols"]); N = 6 * len(M.window(y)); c[y][n if r["page"] % 2 == 0 else N - n] += 1
    for y, k in c.items(): SPLIT[y] = k.most_common(1)[0][0]
    return SPLIT


def resolve(bl, y):
    """name blocks whose heading was not read, split blocks in which the next heading was missed"""
    import makes_names as N
    out = []
    for c, rows, tot in bl:
        if c in ("ALL", "other", "cranes"): out.append((c, rows, tot)); continue
        w = N.which([n for n, _ in rows], y) if rows else None
        if {c, w} == {"germany", "east_germany"} and len(rows) < 9: c = w  # one word of the heading makes the difference
        if c and w and c != w or not c and not w:  # best cut in two countries
            hit = lambda k, r: any(N.match(k, norm(t))[1] > .85 and N.match(k, norm(t))[0] != "Other makes" for t in r[0]); best = None
            for k in ([c] if c else [k for k in COUNTRY if k in N.LIST]):
                for v in N.LIST:
                    if v == k or not w and len(rows) > 14: continue
                    for i in range(1, len(rows)):
                        q = sum(hit(k, r) for r in rows[:i]) + sum(hit(v, r) for r in rows[i:])
                        if best is None or q > best[0]: best = (q, k, v, i)
            if best and best[0] >= .8 * len(rows) and best[0] > max(sum(hit(k, r) for r in rows) for k in N.LIST) + .5:
                _, k, v, i = best; out += [(k, rows[:i], None), (v, rows[i:], tot)]; continue
        out.append((c or w, rows, tot))
    # "Total British Leyland" closes no country: it is a subtotal inside the British block
    i = 0
    while i < len(out) - 1:
        if out[i][0] == out[i + 1][0] == "united_kingdom" and out[i][2]: out[i:i + 2] = [("united_kingdom", [r for r in out[i][1] if r[0] != ["total british leyland"] and N.best("united_kingdom", r[0]) != "Total British Leyland"] + [(["total british leyland"], out[i][2])] + out[i + 1][1], out[i + 1][2])]
        elif out[i][0] == out[i + 1][0] and out[i][0] and not out[i][2]: out[i:i + 2] = [(out[i][0], out[i][1] + out[i + 1][1], out[i + 1][2])]
        else: i += 1
    return out
