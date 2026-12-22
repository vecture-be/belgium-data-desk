"""Sea-fishing landings by fishing ground (S510.A1): 'Aangevoerde vis, in hoeveelheid en waarde volgens de verschillende
visgronden' / 'Répartition des arrivages de poissons ... d'après les différents champs de pêche'.

Schema from the page images: two pages, two tables per page, each ground = (quantity 1000 kg, value).
  first page:   A coastal, ns_south, ns_midwest, ns_mideast     B ns_north, moray, fladen, channel
  second page, one of three typesettings:
    to early 1973   C4 bristol, ireland_sw, scotland_w, iceland    D3b irish_sea, barents, total
    1973-1974       C3 bristol, ireland_sw, scotland_w             D3  iceland, irish_sea, total
    from late 1974  C3 bristol, ireland_sw, scotland_w             D4  iceland, irish_sea, other, total
Value unit as printed: 1000 BEF, or 100 EUR in the euro editions (read from the header; else by edition: BEF to 2001,
EUR from 2003; 2002 only when readable).
Two other tables carry 'visgronden' in their title and are not read here: landings by port ('... en de aanleghavens') and
landings in foreign ports ('gelost in vreemde havens' / 'in het buitenland', with first- and second-page grounds together).

Columns: the printed columns are evenly spaced, and many hold only dashes, so the numbers alone do not show them all. The
grid (first column, pitch, offset of the value column) that explains every number of the table is fitted; a table whose
numbers fit two grids is not read.
usage: python fishing.py WORDS_GLOB OUT.jsonl.gz
"""
import collections, glob, gzip, json, re, sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).parent))
import pages2, grounds

HEAD = re.compile(r"visgrond|champs? de p.ch", re.I)
PORTS = re.compile(r"aanlegh|ports? de d.b", re.I)
ABROAD = re.compile(r"vreemde\s+h|buitenland|l.?.tranger|ports? .trangers?", re.I)
LAYOUTS = {"A": ("coastal", "ns_south", "ns_midwest", "ns_mideast"), "B": ("ns_north", "moray", "fladen", "channel"),
           "C4": ("bristol", "ireland_sw", "scotland_w", "iceland"), "D3b": ("irish_sea", "barents", "total"),
           "C3": ("bristol", "ireland_sw", "scotland_w"), "D3": ("iceland", "irish_sea", "total"),
           "D4": ("iceland", "irish_sea", "other", "total")}
PAIRS = [("A", "B"), ("C4", "D3b"), ("C3", "D3"), ("C3", "D4")]
LOWER = {"ns_north", "moray", "fladen", "channel", "irish_sea", "barents", "other", "total"}
FIRST, SECOND = {"coastal", "moray", "fladen", "channel", "ns_midwest", "ns_mideast"}, {"bristol", "scotland_w", "iceland", "barents", "irish_sea"}


def header_names(b, n_lines=8):
    """Ground names printed above the table (title lines left out): {ground}."""
    found = set()
    for ln in b["hdr"][-n_lines:]:
        text = " ".join(w[0] for w in ln)
        if HEAD.search(text) and len(ln) > 5:
            continue
        cur = []
        for w in ln:
            if cur and w[1] - cur[-1][2] < 1.6 * b["cw"]:
                cur[-1] = [cur[-1][0] + " " + w[0], cur[-1][1], w[2]]
            else:
                cur.append(list(w))
        for t, x0, x1 in cur:
            if re.search(r"d.?.?irlande|[il]erse\s*z", t, re.I):
                found.add("irish_sea"); continue
            g = grounds.ground_of(t)
            if g: found.add(g)
    return found


def value_unit(b, ed):
    """Currency of the value columns from whole header tokens ('EUR', 'BEF', '1 000 F'): a substring test would read the
    French word 'valEUR' as euros. Returns (unit, evidence); evidence 'default' when only the edition date decides."""
    toks = [w[0].strip("().,;:|[]") for ln in b["hdr"] for w in ln]
    if any(t.upper() in ("EUR", "EURO", "EUROS") for t in toks):
        return "value_100eur", "token"
    if any(t.upper() == "BEF" for t in toks) or any(toks[i] in ("000", "OOO") and i + 1 < len(toks) and toks[i + 1] == "F" for i in range(len(toks))):
        return "value_1000bef", "token"
    if ed <= 2001 or ed >= 2003:
        return ("value_1000bef" if ed <= 2001 else "value_100eur"), "default"
    return "value_unknown", "none"  # changeover edition: the unit comes from linked printings (resolve.py) or nowhere


def tables_of(blocks):
    """Group the page's blocks into printed tables. A run of rows interrupted by unreadable lines, or by a misread year, goes
    on in the next block; a block with its own header (ground names or 'Perioden') above it starts the next table, and so do
    periods that go back once the table has its usual length."""
    out, last = [], None
    order = lambda lab: (len(lab) > 4, lab)  # an annual row of year y stands above its months
    for b in blocks:
        rs = [r["label"] for r in b["rows"] if r["kind"] in ("year", "month") and re.fullmatch(r"\d{4}(-\d\d)?", r["label"])]
        if not rs:
            continue
        text = " ".join(w[0] for ln in b["hdr"][-8:] for w in ln)
        headed = len(header_names(b)) >= 2 or re.search(r"p.rio[dt]e", text, re.I)
        n = sum(len(x["rows"]) for x in out[-1]) if out else 0
        if out and not headed and (order(rs[0]) > order(last) or n < 12):
            out[-1].append(b)
        else:
            out.append([b])
        last = max(rs, key=order)
    if len(out) > 2:  # a table split by a misread year: the one header naming lower-table grounds is where the lower table starts
        low = [i for i, t in enumerate(out) if len(set().union(*(header_names(b) for b in t)) & LOWER) >= 2]
        if len(low) == 1 and low[0] > 0:
            out = [sum(out[:low[0]], []), sum(out[low[0]:], [])]
    return out


def joined(r, cw):
    """The row's numbers with wide thousands gaps closed ("144  096"): columns of these tables stand at least ten characters
    apart, so a three-digit number less than three characters after another one is its last group."""
    out = []
    for v, x0, x1 in r["t"]:
        if out and v != "-" and out[-1][0] != "-" and re.fullmatch(r"\d{3}", v) and x0 - out[-1][2] < 3.0 * cw \
                and re.fullmatch(r"\d{1,4}", out[-1][0]):
            out[-1] = [out[-1][0] + v, out[-1][1], x1]
        else:
            out.append([v, x0, x1])
    return out


def unit_grid(tb, nums, n, cw):
    """The 2n columns from the unit labels printed above them ('1 000 kg | 1 000 F | ...'), each moved to the numbers below."""
    for b in tb:
        ws = [w for ln in b["hdr"] if sum(bool(re.fullmatch(r"[1lIi|]*[0oO]{3}\S{0,2}", w[0])) for w in ln) >= 2 for w in ln]
        groups = []
        for w in sorted((w for w in ws if re.search(r"\w", w[0])), key=lambda w: w[1]):
            if groups and w[1] - groups[-1][1] < 2.2 * cw and groups[-1][1] - groups[-1][0] < 9.5 * cw:
                groups[-1][1] = max(groups[-1][1], w[2])
            else:
                groups.append([w[1], w[2]])
        if len(groups) != 2 * n:
            continue
        cl, g = clusters(nums, 2.0 * cw), []
        for x0, x1 in groups:
            near = [x for x, _ in cl if abs(x - x1) < 3 * cw]
            g.append(min(near, key=lambda x: abs(x - x1)) if near else x1)
        if len(set(g)) == 2 * n and all(b - a > 6 * cw for a, b in zip(g, g[1:])) and explained(nums, g, cw) >= .93:
            return g
    return None


def tokens(tb):
    nums, dashes = [], []
    for b in tb:
        for r in b["rows"]:
            if r["kind"] in ("year", "month"):
                for v, x0, x1 in joined(r, b["cw"]):
                    (dashes if v == "-" else nums).append((x0 + x1) / 2 if v == "-" else x1)
    return nums, dashes


def clusters(xs, w):
    out = []
    for x in sorted(xs):
        if out and x - out[-1][-1] < w: out[-1].append(x)
        else: out.append([x])
    return [(sorted(c)[len(c) // 2], len(c)) for c in out]


def explained(nums, grid, cw):
    """Share of the numbers whose right edge stands on a grid column."""
    return sum(1 for x in nums if min(abs(x - g) for g in grid) < 1.6 * cw) / max(1, len(nums))


def even(grid):
    """Grounds evenly spaced, and the value column about half way to the next ground?"""
    q, v = grid[0::2], grid[1::2]
    P = (q[-1] - q[0]) / (len(q) - 1)
    return all(abs((b - a) - P) < .2 * P for a, b in zip(q, q[1:])) and all(.35 * P < y - x < .65 * P for x, y in zip(q, v))


def fit_grid(nums, dashes, n, cw, full_last, hint=None, full_first=False):
    """Right edges of the 2n printed columns. full_last: the table's last ground is never empty (total, channel, ...);
    full_first: nor is its first (coastal).
    hint: the columns of the other table of the page, when both stand on the same ones."""
    if hint and len(nums) >= 10 and explained(nums, hint, cw) >= .93:
        return hint
    cl = clusters(nums, 2.0 * cw)
    for share in (0, .02, .05):  # stray numbers (specks, rules read as digits) make small clusters of their own
        cs = [(x, c) for x, c in cl if c >= max(2, share * len(nums))]
        if len(cs) == 2 * n and even([x for x, _ in cs]) and explained(nums, [x for x, _ in cs], cw) >= .9:
            return [x for x, _ in cs]
        if 3 <= len(cs) < 2 * n:
            g = _fit(cs, dashes, n, cw, full_last, full_first)
            if g and explained(nums, g, cw) >= .93:
                return g
    return None


def _fit(cl, dashes, n, cw, full_last, full_first=False):
    xs = [x for x, _ in cl]
    best = {}
    for i in range(len(xs)):
        for k in range(i + 1, len(xs)):
            for span in range(1, n):  # xs[i], xs[k] = the same kind of column (quantity or value), span grounds apart
                P = (xs[k] - xs[i]) / span
                if not 10 * cw < P < 60 * cw:
                    continue
                for q in {x - xs[i] - round((x - xs[i]) / P - .5) * P for x in xs}:  # offset quantity -> value column
                    if not .38 * P <= q <= .62 * P:
                        continue
                    for j0 in range(0, n):
                        for off in (0, q):  # xs[i] is a quantity or a value column of ground j0
                            a = xs[i] - off - j0 * P
                            g = [a + j * P + (q if s else 0) for j in range(n) for s in (0, 1)]
                            lab = tuple(min(range(2 * n), key=lambda c: abs(g[c] - x)) for x in xs)
                            res = [abs(g[c] - x) for c, x in zip(lab, xs)]
                            if max(res) > 1.6 * cw or len(set(lab)) < len(lab):
                                continue
                            if full_last and lab[-1] != 2 * n - 1:
                                continue
                            if full_first and lab[0] != 0:
                                continue
                            d = sum(1 for x in dashes if min(abs(gc - 1.2 * cw - x) for gc in g) < 3.2 * cw) / max(1, len(dashes))
                            # every quantity column in use has its value column in use, and the other way round
                            pairs = sum((2 * j in lab) != (2 * j + 1 in lab) for j in range(n))
                            s = (pairs, -round(d, 1), sum(res) / len(res))
                            if lab not in best or s < best[lab][0]:
                                best[lab] = (s, g)
    if not best:
        return None
    ranked = sorted(best.items(), key=lambda kv: kv[1][0])
    if len(ranked) > 1 and ranked[1][1][0][:2] <= ranked[0][1][0][:2]:
        return None  # two placements explain the numbers equally well
    g = ranked[0][1][1]
    return [min(xs, key=lambda x: abs(x - c)) if min(abs(x - c) for x in xs) < 1.6 * cw else c for c in g]


def identify(tabs, ed, heading):
    """[(layout, table)] for the page's two tables, or [] when the typesetting is not certain."""
    if len(tabs) != 2:
        return []
    names = [set().union(*(header_names(b) for b in t)) for t in tabs]
    every = names[0] | names[1]
    if every & FIRST and every & SECOND:  # grounds of both pages together: the foreign-ports table
        return []
    if not every & (FIRST | SECOND):  # headers unreadable: only the second page is a continuation
        if not re.search(r"vervolg|suite", heading, re.I) or ed < 1976:
            return []
    elif every & FIRST:
        return list(zip(("A", "B"), tabs))
    ncol = [len([1 for _, c in clusters(tokens(t)[0], 2.0 * t[0]["cw"]) if c >= 3]) for t in tabs]
    if "barents" in every or ("iceland" in names[0] and "iceland" not in names[1]) or (ed <= 1973 and ncol[0] >= 7):
        return list(zip(("C4", "D3b"), tabs))
    if ed >= 1976 or (ed == 1975 and "other" in names[1] | names[0]) or (ed == 1975 and ncol[1] >= 7) or (ed == 1974 and "other" in names[1]):
        return list(zip(("C3", "D4"), tabs))
    if "iceland" in names[1] and ed in (1973, 1974) and "other" not in names[1]:
        return list(zip(("C3", "D3"), tabs))
    return []


def readings(doc):
    ed = int(re.search(r"(19|20)\d\d", doc["pdf"]).group())
    for p in doc["pages"]:
        if not p["words"]:
            continue
        try:
            heading, blocks = pages2.page_blocks(p)
        except Exception:
            continue
        h = " ".join(heading[:6])
        if not HEAD.search(h) or PORTS.search(h) or ABROAD.search(h):
            continue
        found = identify(tables_of(blocks), ed, h)
        grids = {}
        for k, tb in found:
            nums, dashes = tokens(tb)
            n, cw = len(LAYOUTS[k]), tb[0]["cw"]
            grids[k] = unit_grid(tb, nums, n, cw) or fit_grid(nums, dashes, n, cw, k != "C3" and k != "C4", full_first=k == "A")
        for a, b in (("A", "B"), ("B", "A")):  # both tables of the first page stand on the same columns
            if a in grids and grids.get(b):
                tb = dict(found)[a]; nums, dashes = tokens(tb)
                grids[a] = grids[a] or fit_grid(nums, dashes, 4, tb[0]["cw"], True, hint=grids[b])
        for k, tb in found:
            if not grids[k]:
                continue
            gs, grid, cw = LAYOUTS[k], grids[k], tb[0]["cw"]
            vu, uev = value_unit({"hdr": [ln for b in tb for ln in b["hdr"]]}, ed)
            yrows = [int(r["label"]) for b in tb for r in b["rows"] if r["kind"] == "year"]
            for bi, b in enumerate(tb):
                for r in b["rows"]:
                    if r["kind"] not in ("year", "month") or not re.fullmatch(r"\d{4}(-\d\d)?", r["label"]):
                        continue
                    y = int(r["label"][:4])
                    if y > ed or (r["kind"] == "year" and len(yrows) > 1 and y - 1 not in yrows and y + 1 not in yrows):
                        continue
                    if r["kind"] == "month" and not ed - 2 <= y <= ed:
                        continue
                    vals = [None] * len(grid)
                    for val, x0, x1 in joined(r, cw):
                        if val == "-":
                            j = min(range(len(grid)), key=lambda j: abs(grid[j] - 1.2 * cw - (x0 + x1) / 2))
                            ok = abs(grid[j] - 1.2 * cw - (x0 + x1) / 2) < 3.2 * cw
                        else:
                            j = min(range(len(grid)), key=lambda j: abs(grid[j] - x1))
                            ok = abs(grid[j] - x1) < 1.6 * cw
                        if ok and vals[j] is None:
                            vals[j] = val
                    for j, v in enumerate(vals):
                        if v is None or re.match(r"0\d", v):  # "075": the leading digits were lost
                            continue
                        is_val = j % 2 == 1
                        yield {"table": "landed_belgium", "ground": gs[j // 2], "measure": vu if is_val else "qty_1000kg",
                               "period": r["label"], "value": v, "pdf": doc["pdf"], "lang": doc["lang"], "ed": ed, "page": p["page"],
                               "rid": f'{doc["pdf"]}|{p["page"]}|{k}{bi}|{r.get("i")}', "ev": r.get("ev") or "explicit",
                               "dims": ["landed_belgium", gs[j // 2], "value" if is_val else "qty"], "unit_dim": is_val,
                               "unit": vu if is_val else None, "uev": uev if is_val else None, "table_ev": "title", "layout": k}


if __name__ == "__main__":
    n = 0
    with gzip.open(sys.argv[2], "wt", encoding="utf-8") as f:
        for fn in sorted(glob.glob(sys.argv[1])):
            for r in readings(json.load(gzip.open(fn, "rt", encoding="utf-8"))):
                f.write(json.dumps(r) + "\n"); n += 1
    print(n, "cell readings")
