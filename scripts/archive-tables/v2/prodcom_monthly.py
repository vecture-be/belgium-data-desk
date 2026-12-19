"""Monthly PRODCOM / CPA delivery tables of the industrial statistics (S600.A2, issues 1996-04 to 2000-12), scanned pages.

Typesettings (from the page images):
  one table runs over many page pairs. The left page has the product code, the description, for quantities the unit, and
  the first columns (usually months 1-4); the right page has the remaining months, and the year once it is complete, with
  no code column. Tables of a few months, or of a year only, have left pages only.
  'value'  one line of figures per product, 1000 BEF
  'qty'    one line of figures per product, unit beside it
  'both'   two lines per product: 'x 1000 BEF' and the quantity with its unit
How a figure gets its labels:
  row     a figure line on the left page belongs to the product whose code was printed last above it. The figure lines of a
          right page are laid over those of the left page (one vertical shift and scale for the page); a pair that does not
          fit line by line is not used.
  column  headings are small and often garbled, but all pages of one table in one issue have the same columns: they vote.
          Month columns follow each other. The last column is the year only if it equals the sum of the months in most rows.
usage: python prodcom_monthly.py WORDS_GLOB OUT.jsonl.gz [ANNUAL.json from prodcom_annual.py]
"""
import collections, glob, gzip, json, re, sys
from multiprocessing import Pool
from pathlib import Path
sys.path.insert(0, str(Path(__file__).parent))
import rows as R

VALUE = re.compile(r"waarde|valeur", re.I)
QTY = re.compile(r"hoeveelhe|quantit", re.I)
TABLE = re.compile(r"(leveringen|geleverde|livraisons|livr.e)", re.I)
BY_PRODUCT = re.compile(r"prodcom.?lijst|liste\s+pr.dcom|CPA|produktenclass|classification des produits", re.I)
BY_ACTIVITY = re.compile(r"hoofdactiviteit|activit. principale", re.I)
ANNUAL_BOOK = re.compile(r"(2000_01|2001_01|2002_01|2003-2004)\.pdf$")  # typeset text: prodcom_annual.py
UNITS = {"kg": "kg", "p/st": "p/st", "pist": "p/st", "p/s": "p/st", "plst": "p/st", "p/sl": "p/st", "m2": "m2", "m3": "m3", "l": "l", "m": "m",
         "pa": "pa", "c/k": "c/k", "m²": "m2", "m³": "m3", "kgN": "kg N", "kgP2O5": "kg P2O5"}


CODE = re.compile(r"^[0-9]{2,8}[A-Z]?$")
CODEFIX = str.maketrans({"l": "1", "I": "1", "i": "1", "O": "0", "o": "0", "S": "5", "B": "8", "Z": "2", "u": "4"})


def code_of(tok):
    t = R.PUNCT.sub("", tok).translate(CODEFIX)
    return t if CODE.fullmatch(t) else None


def out_of_order(codes):
    """Positions of codes that break the printed order. Codes ascend down every page (a group stands above its sub-codes);
    a tariff heading quoted in a description ('parts of machines of SH 8481') or a misread digit does not fit in. Of two equally long orders the one within the page's own divisions (first two digits) wins."""
    n = len(codes); prev = [-1] * n
    div = [c[:2] for c in codes]
    weight = [1 + div.count(d) / (n + 1) for d in div]
    best = list(weight)
    for i in range(n):
        for j in range(i):
            if codes[j] < codes[i] and best[j] + weight[i] > best[i]:
                best[i], prev[i] = best[j] + weight[i], j
    keep, i = set(), max(range(n), key=lambda i: best[i], default=-1)
    while i >= 0:
        keep.add(i); i = prev[i]
    return set(range(n)) - keep


def number(tokens, cw):
    """Join the digit groups of one line into figures: [(digits or None if a group is unreadable, x0, x1)]."""
    out = []
    for t, x0, _, x1, *_ in tokens:
        raw = re.sub(r"^[|!\[\]']+|[|!\[\].,;:'*]+$", "", t)
        n = R.numtok(raw) if raw else None
        digits = sum(c.isdigit() for c in raw)
        if n is None and not (digits and digits >= len(raw) / 2 and len(raw) <= 9):
            continue
        n = None if n is None or "." in str(n) else n
        if out and x0 - out[-1][2] < 2.3 * cw and out[-1][0] != "-" and n != "-" and len(raw) <= 3:
            prev = out[-1][0]
            out[-1] = (prev + n if prev and n and len(n) == 3 else None, out[-1][1], x1)
        else:
            out.append((n, x0, x1))
    return out


def straighten(words):
    """Undo the tilt of the scan: the median slope between neighbouring figures of a line. A tilt of half a degree already
    puts the last column of a page one line lower than the first."""
    nums = sorted((w for w in words if re.fullmatch(r"\d{3}", w[0])), key=lambda w: w[1])
    slopes = []
    for i, w in enumerate(nums):
        h = w[4] - w[2]
        for v in nums[i + 1:i + 60]:
            dx, dy = v[1] - w[1], v[4] - w[4]
            if 100 < dx < 420 and abs(dy) < .6 * h:
                slopes.append(dy / dx)
    if len(slopes) < 30:
        return words
    k = sorted(slopes)[len(slopes) // 2]
    return [[w[0], w[1], w[2] - k * w[1], w[3], w[4] - k * w[1], *w[5:]] for w in words]


def no_unit_factor(ws):
    """Drop the 1000 of 'x 1000 BEF' so that it is not taken for a figure."""
    out = []
    for i, w in enumerate(ws):
        after = ws[i + 1][0] if i + 1 < len(ws) else ""
        before = ws[i - 1][0] if i else ""
        if re.fullmatch(r"x?[1lI]000|000", w[0]) and (re.match(r"[A-Z8€]{2,}", after) or before.lower() in ("x", "x1")):
            continue
        out.append(w)
    return out


def page(p):
    L, h = R.lines_of(straighten(p["words"]))
    top = [" ".join(w[0] for w in ws) for _, ws in L[:7]]
    t = next((i for i, x in enumerate(top) if TABLE.search(x) and (VALUE.search(x) or QTY.search(x))), None)
    if t is None or not BY_PRODUCT.search(" ".join(top[t:t + 2])) or BY_ACTIVITY.search(" ".join(top)):
        return None
    title = " ".join(top[t:t + 2]); v, q = VALUE.search(title), QTY.search(title)
    kind = "both" if v and q else "value" if v else "qty"
    nums = sorted((w[3] - w[1]) / len(n) for _, ws in L[t + 1:] for w in ws for n in [R.numtok(w[0])] if n not in (None, "-") and len(n) >= 2)
    if len(nums) < 12:
        return None
    cw = nums[len(nums) // 2]
    body = []
    for y, ws in L[t + 1:]:
        if re.match(r"^\(?[1-3][)}\]]$", ws[0][0]) and body:
            break  # footnotes
        body.append((y, ws))
    # columns of figures: right edges of numbers of at least three digits, in clusters that many lines share
    figs = [(y, number(no_unit_factor(ws), cw)) for y, ws in body]
    xs = sorted(f[2] for _, fs in figs for f in fs if f[0] and len(f[0]) >= 3)
    cl = []
    for x in xs:
        if cl and x - cl[-1][-1] < 1.8 * cw: cl[-1].append(x)
        else: cl.append([x])
    codes = [(y, code_of(ws[0][0]), ws[0][1]) for y, ws in body if code_of(ws[0][0])]
    return {"kind": kind, "cw": cw, "h": h, "body": body, "figs": figs, "cl": [(sorted(c)[len(c) // 2], len(c)) for c in cl], "codes": codes}


def left_side(g):
    """Product codes of the page: they share one left edge, and ascend. None on a page without a code column."""
    cs = [c for c in g["codes"] if len(c[1]) <= 8]
    best = []
    for _, _, x in cs:
        near = [c for c in cs if abs(c[2] - x) < 2.5 * g["cw"]]
        if len(near) > len(best): best = near
    bad = out_of_order([c[1] for c in best])
    good = [c for i, c in enumerate(best) if i not in bad]
    if len(good) < 4 or len(bad) > .34 * len(best) or sum(len(c[1]) >= 4 for c in good) < .5 * len(good):
        return None
    return good


def columns(g, left_of=None):
    """Right edges of the figure columns. left_of: figures right of this only (code and description lie left of it)."""
    cl = [(x, n) for x, n in g["cl"] if left_of is None or x > left_of]
    if not cl:
        return []
    top = max(n for _, n in cl)
    return [x for x, n in cl if n >= max(3, .3 * top)]


def figure_rows(g, cols):
    """[(y, [figure per column])]: lines with at least one figure standing on a column. '?' marks an unreadable one."""
    out = []
    for y, fs in g["figs"]:
        row = [None] * len(cols)
        for n, x0, x1 in fs:
            j = min(range(len(cols)), key=lambda j: abs(cols[j] - x1))
            if abs(cols[j] - x1) < 1.8 * g["cw"] and row[j] is None:
                row[j] = n if n is not None else "?"
        if sum(1 for v in row if v not in (None, "-", "?")) >= 1:
            out.append((y, row))
    return out


def lay_over(left, right, h):
    """Index of the left line for every right line, or None. One shift (and a scale close to 1) for the whole page; every
    right line must meet its own left line, and no other shift may do nearly as well."""
    if len(right) < 4 or not left:
        return None
    ly, ry = [y for y, _ in left], [y for y, _ in right]
    def fit(b, a=1.0):
        pairs, used = {}, set()
        for i, y in enumerate(ry):
            j = min(range(len(ly)), key=lambda j: abs(a * ly[j] + b - y))
            if abs(a * ly[j] + b - y) < .55 * h and j not in used:
                pairs[i] = j; used.add(j)
        return pairs
    best = {}
    for y0 in ry[:6] + ry[-3:]:
        for y1 in ly:
            b = y0 - y1
            if abs(b) > 14 * h:
                continue
            p = fit(b)
            if len(p) < 3:
                continue
            for _ in range(3):  # refine shift and scale on the matched lines
                X, Y = [ly[j] for j in p.values()], [ry[i] for i in p]
                mx, my = sum(X) / len(X), sum(Y) / len(Y)
                sxx = sum((x - mx) ** 2 for x in X)
                a = sum((x - mx) * (y - my) for x, y in zip(X, Y)) / sxx if sxx > 400 * h else 1.0
                if not .97 < a < 1.03: a = 1.0
                q = fit(my - a * mx, a)
                if len(q) <= len(p): break
                p = q
            key = tuple(sorted(p.items()))
            best[key] = (len(p), p, b)
    ranked = sorted(best.values(), key=lambda t: -t[0])
    if not ranked or ranked[0][0] < .85 * len(ry) or ranked[0][0] < .7 * len(ly):
        return None
    n, p, b = ranked[0]
    other = [x for x in ranked[1:] if sum(p.get(i) == j for i, j in x[1].items()) < .5 * n]
    if other and other[0][0] >= .93 * n:
        # regular spacing fits one line further as well: the table's first lines stand level on both pages
        near = [x for x in [ranked[0]] + other if x[0] >= .93 * n]
        near.sort(key=lambda x: abs(x[2]))
        if abs(near[0][2]) > 1.2 * h or abs(near[1][2]) < 1.9 * h and len(near) > 1:
            return None
        p = near[0][1]
    return p


def heading_votes(g, cols, first_y):
    """Labels printed above the columns: (months {column: Counter}, years Counter, years standing over a column)."""
    months, years, over = [collections.Counter() for _ in cols], collections.Counter(), [collections.Counter() for _ in cols]
    for y, ws in g["body"]:
        if y >= first_y - .6 * g["h"]:
            break
        for w in ws:
            t = re.sub(r"[^\d/]", "", w[0])
            j = min(range(len(cols)), key=lambda j: abs(cols[j] - 2.5 * g["cw"] - (w[1] + w[3]) / 2))
            near = abs(cols[j] - 2.5 * g["cw"] - (w[1] + w[3]) / 2) < 5 * g["cw"]
            m = re.fullmatch(r"(\d{1,2})/?((?:199|200)\d)", t)
            if m and 1 <= int(m.group(1)) <= 12:
                years[m.group(2)] += 1
                if near: months[j][int(m.group(1))] += 1
            elif re.fullmatch(r"(199|200)\d", t):
                years[t] += 1
                if near: over[j][t] += 1
            elif near and R.month_of(w[0]) and re.fullmatch(r"[A-Za-zéûô.]{3,9}", w[0]):
                months[j][R.month_of(w[0])] += 3  # a month written out
            elif re.fullmatch(r"\d{1,2}", t) and 1 <= int(t) <= 12 and near and len(w[0]) <= 3:
                months[j][int(t)] += 1
    return months, years, over


def parse(doc):
    """Page pairs of one issue: [{kind, page, rpage, items, rows (item, unit, left figures, right figures), votes}]"""
    P = {}
    for p in doc["pages"]:
        if p["words"]:
            g = page(p)
            if g: P[p["page"]] = g
    out = []
    for pg in sorted(P):
        g = P[pg]; codes = left_side(g)
        if not codes:
            continue
        edge = codes[0][2]
        cols = columns(g, left_of=edge + 45 * g["cw"])
        if not cols:
            continue
        rows = figure_rows(g, cols)
        first = min([codes[0][0]] + [y for y, _ in rows])
        rows = [r for r in rows if r[0] >= codes[0][0] - .7 * g["h"]]
        if not rows:
            continue
        # unit words stand between description and figures
        units = []
        for y, ws in g["body"]:
            t = [re.sub(r"[|!,;:\[\]]", "", w[0]) for w in ws if edge + 25 * g["cw"] < w[1] and w[3] < cols[0] - 2.5 * g["cw"]]
            s = " ".join(t)
            if re.search(r"\b(BEF|BEE|8EF|BFF|EEF|BEP|EF)\b|1000\s+\S{2,3}$", s): units.append((y, "1000bef"))
            elif re.search(r"EUR|€", s): units.append((y, "1000eur"))
            else:
                u = next((UNITS[x] for x in reversed(t[-2:]) if x in UNITS), None)
                if u: units.append((y, u))
        table = []
        for y, row in rows:
            it = max((i for i, c in enumerate(codes) if c[0] <= y + .7 * g["h"]), default=None)
            if it is None:
                continue
            u = min(units, key=lambda t: abs(t[0] - y), default=None)
            if g["kind"] == "value": unit = "1000bef"
            elif u and abs(u[0] - y) < .7 * g["h"]: unit = u[1]
            elif g["kind"] == "qty":
                end = codes[it + 1][0] if it + 1 < len(codes) else 1e9
                us = {t[1] for t in units if codes[it][0] - .7 * g["h"] <= t[0] < end - .7 * g["h"]}
                unit = us.pop() if len(us) == 1 else "?"
            else: unit = "?"
            table.append([y, it, unit, row, None])
        if g["kind"] == "both":  # two lines per product, value first: one legible unit tells the other line what it is
            of = collections.defaultdict(list)
            for t in table: of[t[1]].append(t)
            for ts in of.values():
                if len(ts) == 2 and ts[0][2] == "?" and ts[1][2] not in ("?", "1000bef", "1000eur"): ts[0][2] = "1000bef"
                elif len(ts) == 2 and ts[1][2] == "?" and ts[0][2] in ("1000bef", "1000eur"): ts[1][2] = "qty?"
                for t in ts:
                    if t[2] == "?": t[2] = "line?"
        # one line of figures per product (two in 'both'): a further line belongs to a product whose code was not read
        seen = collections.defaultdict(list)
        for t in table:
            before = seen[t[1]]
            extra = len(before) >= 1 if g["kind"] != "both" else len(before) >= 2 or any(u in ("1000bef", "1000eur") for u in before) and t[2] in ("1000bef", "1000eur") \
                or "extra" in before
            before.append("extra" if extra else t[2])
            if extra: t[2] = "line?"
        desc = collections.defaultdict(list)
        for y, ws in g["body"]:
            it = max((i for i, c in enumerate(codes) if c[0] <= y + .5 * g["h"]), default=None)
            if it is not None:
                desc[it] += [w[0] for w in ws if w[1] > edge + 4 * g["cw"] and w[3] < cols[0] - (22 if g["kind"] != "value" else 9) * g["cw"]]
        rec = {"kind": g["kind"], "page": pg, "rpage": None, "codes": [c[1] for c in codes], "desc": [" ".join(desc[i])[:120] for i in range(len(codes))],
               "rows": table, "nl": len(cols), "nr": 0, "vl": heading_votes(g, cols, first), "vr": None, "status": "no right page"}
        r = P.get(pg + 1)
        if r and r["kind"] == g["kind"] and not left_side(r):
            rcols = columns(r); rrows = figure_rows(r, rcols) if rcols else []
            m = lay_over([(y, None) for y, *_ in table], rrows, g["h"]) if rrows else None
            rec["status"] = "pair" if m else "right page does not fit"
            if m:
                rec["rpage"], rec["nr"] = pg + 1, len(rcols)
                rec["vr"] = heading_votes(r, rcols, rrows[0][0])
                for i, j in m.items(): table[j][4] = rrows[i][1]
        out.append(rec)
    return out


num = lambda v: None if v in (None, "?") else 0 if v == "-" else int(v)


def shape(run):
    """What the pages of one table say together: column counts, years, month headings, and whether the last column is a sum."""
    nl = collections.Counter(r["nl"] for r in run).most_common(1)[0][0]
    pairs = [r for r in run if r["nr"] and r["nl"] == nl]
    nr = collections.Counter(r["nr"] for r in pairs).most_common(1)[0][0] if len(pairs) >= .3 * len(run) else 0
    n = nl + nr
    years, months, over = collections.Counter(), [collections.Counter() for _ in range(n)], [collections.Counter() for _ in range(n)]
    for r in run:
        for v, off, k in ((r["vl"], 0, nl), (r["vr"], nl, nr)):
            if v and len(v[0]) == k:
                years.update(v[1])
                for j in range(k): months[off + j].update(v[0][j]); over[off + j].update(v[2][j])
    total = fits = 0
    if n >= 3:
        for r in run:
            if r["nl"] != nl or r["nr"] != nr: continue
            for *_, a, b in r["rows"]:
                v = [num(x) for x in a + (b or [])]
                if len(v) == n and None not in v and sum(1 for x in v[:-1] if x) >= 3 and v[-1]:
                    total += 1; fits += abs(sum(v[:-1]) - v[-1]) <= .5 * n + 1
    return {"nl": nl, "nr": nr, "years": years, "months": months, "over": over, "sum": (fits, total), "annual": total >= 8 and fits >= .4 * total}


def issue_of(pdf):
    m = re.search(r"_(\d{4})_(\d{2})", pdf)
    return int(m.group(1)), int(m.group(2))


def label(sh, issue):
    """Periods of the columns, as printed headings support them: (labels or None, why). Every monthly table starts in January
    (all legible headings say so); link() then compares the figures with other issues."""
    n = sh["nl"] + sh["nr"]
    tops = [o.most_common(1)[0] if o else (None, 0) for o in sh["over"]]
    if n >= 3 and all(c >= 2 for _, c in tops) and [int(y) for y, _ in tops] == list(range(int(tops[0][0]), int(tops[0][0]) + n)):
        return [y for y, _ in tops], "a year over every column"
    years = [(y, c) for y, c in sh["years"].most_common() if int(y) <= issue[0]]
    if not years:
        return None, "no year read"
    if len(years) > 1 and years[1][1] > .34 * years[0][1]:
        return None, f"year unclear {dict(years)}"
    year = years[0][0]
    if sh["annual"]:
        return ([f"{year}-{m:02d}" for m in range(1, 13)] + [year], "twelve months and their sum") if n == 13 else (None, f"{n - 1} columns and their sum")
    if n == 1:
        return [year], "year only"
    if n > 12 or (int(year), n) > issue:
        return None, f"{n} columns in {issue} for {year}"
    named = [m.most_common(1)[0] if m else (None, 0) for m in sh["months"]]
    if issue[0] == 2000 and all(c >= 9 for _, c in named):  # month names
        first = named[0][0]
        if [m for m, _ in named] == list(range(first, first + n)):
            return [f"{year}-{m:02d}" for m, _ in named], "month names"
    return [f"{year}-{m:02d}" for m in range(1, n + 1)], "months from January"


def runs(recs):
    """Split the issue's pages into tables: a new one starts where the kind changes, or the codes start again."""
    out = []
    for r in recs:
        prev = out[-1][-1] if out else None
        if prev and prev["kind"] == r["kind"] and r["page"] - prev["page"] <= 10 and not (r["codes"][0][:2] < "18" and prev["codes"][0][:2] > "30"):
            out[-1].append(r)
        else:
            out.append([r])
    return out


def cells(run, sh, labels):
    """((code, kind of figure, period), figure, ...) for every figure read under a label."""
    nl, nr = sh["nl"], sh["nr"]
    for r in run["recs"]:
        if r["nl"] != nl:
            continue
        paired = nr and r["nr"] == nr
        for li, (y, it, unit, a, b) in enumerate(r["rows"]):
            v = a + (b or [None] * nr if paired else [])
            vals = [num(x) for x in v]
            ok = len(labels) == 13 and len(vals) == 13 and None not in vals and bool(vals[-1]) and abs(sum(vals[:-1]) - vals[-1]) <= 7
            for j, (per, x) in enumerate(zip(labels, v)):
                if x in (None, "?") or unit == "line?":
                    continue
                yield {"table": "value" if unit in ("1000bef", "1000eur") else "qty", "kind": r["kind"], "code": r["codes"][it], "unit": unit, "period": per,
                       "value": str(num(x)), "dash": x == "-", "sum_ok": ok, "desc": r["desc"][it], "pdf": run["pdf"], "lang": run["lang"],
                       "ed": run["issue"][0], "page": r["page"] if j < nl else r["rpage"], "row": f'{r["page"]}|{li}'}


def hypotheses(n, issue):
    """Every set of labels n columns could carry in this issue: months of one year, or whole years."""
    out = []
    for y in range(1994, issue[0] + 1):
        for first in range(1, 14 - n):
            if n >= 2 and (y, first + n - 1) <= issue: out.append([f"{y}-{first + j:02d}" for j in range(n)])
        if n <= 6 and y + n - 1 <= issue[0]: out.append([str(y + j) for j in range(n)])
    return out


class Printed:
    """Figures (>= 1000) printed per product and period, and by which issues. Comparing a table with it tests its labels: a
    monthly figure is often repeated in later issues (revisions keep the share below 1), under a wrong label hardly ever."""
    def __init__(self):
        self.who, self.any = collections.defaultdict(set), collections.defaultdict(set)

    def add(self, table, code, period, value, issue):
        if int(value) >= 1000:
            self.who[(table, code, period, str(value))].add(issue); self.any[(table, code, period)].add(issue)

    def share(self, t, labels):
        hit = n = 0
        for table, code, j, value in t["figures"]:
            if j >= len(labels): continue
            if self.any.get((table, code, labels[j]), set()) - {t["issue"]}:
                n += 1; hit += bool(self.who.get((table, code, labels[j], value), set()) - {t["issue"]})
        return hit / n if n >= 30 else 0.0, n


def figures(t):
    """(value or quantity, code, column, figure) of a table, whatever its labels."""
    sh, out = t["shape"], []
    for r in t["recs"]:
        if r["nl"] != sh["nl"]: continue
        for *_, it, unit, a, b in r["rows"]:
            if unit == "line?": continue
            for j, x in enumerate(a + (b or [] if r["nr"] == sh["nr"] else [])):
                if num(x) is not None and num(x) >= 1000:
                    out.append(("value" if unit in ("1000bef", "1000eur") else "qty", r["codes"][it], j, str(num(x))))
    return out


def confirm(tables, books):
    """Accept the labels that other issues confirm, and find labels by that comparison where no heading could be read."""
    for t in tables:
        t["figures"], t["accepted"], t["link"] = figures(t), False, None
    pool = Printed()
    for table, code, period, value in books: pool.add(table, code, period, value, "book")
    def enter(t):
        t["accepted"] = True
        for table, code, j, value in t["figures"]:
            if j < len(t["labels"]): pool.add(table, code, t["labels"][j], value, t["issue"])
    for t in tables:
        if t["labels"] and (t["shape"]["annual"] or t["why"] in ("a year over every column", "month names")): enter(t)
    trial = Printed()  # tables labelled from weaker headings confirm each other first
    for t in tables:
        if t["labels"]:
            for table, code, j, value in t["figures"]:
                if j < len(t["labels"]): trial.add(table, code, t["labels"][j], value, t["issue"])
    for t in tables:
        if t["labels"] and not t["accepted"] and len(t["labels"]) > 1 and trial.share(t, t["labels"])[0] >= .6: enter(t)
    for _ in range(6):
        changed = False
        for t in sorted(tables, key=lambda t: t["issue"]):
            if t["accepted"]: continue
            n = t["shape"]["nl"] + t["shape"]["nr"]
            rank = sorted(((pool.share(t, h), h) for h in hypotheses(n, t["issue"])), key=lambda x: -x[0][0])
            if rank and rank[0][0][0] >= .15 and (len(rank) == 1 or rank[0][0][0] >= 4 * rank[1][0][0]):
                if t["labels"] != rank[0][1]: t["why"] = f"by comparison with other issues ({t['why']})"
                t["labels"] = rank[0][1]; enter(t); changed = True
        if not changed: break
    for t in tables:
        if not t["labels"]: continue
        own, best = pool.share(t, t["labels"]), (0.0, "")
        for h in hypotheses(len(t["labels"]), t["issue"]) if len(t["labels"]) <= 12 else []:
            if h != t["labels"]: best = max(best, (pool.share(t, h)[0], h[0]))
        t["link"] = [round(own[0], 2), own[1], round(best[0], 2)]
        if t["accepted"] and own[1] >= 100 and (own[0] < .15 or own[0] < 3 * best[0]): t["accepted"] = False


def _file(fn):
    doc = json.load(gzip.open(fn, "rt", encoding="utf-8"))
    out = []
    for recs in runs(parse(doc)):
        sh = shape(recs)
        out.append({"pdf": doc["pdf"], "lang": doc["lang"], "issue": issue_of(doc["pdf"]), "kind": recs[0]["kind"], "recs": recs, "shape": sh,
                    "pages": [recs[0]["page"], recs[-1]["page"]], "status": dict(collections.Counter(r["status"] for r in recs))})
    return out


def main():
    files = sorted(f for f in glob.glob(sys.argv[1]) if "S600.A2" in f and re.search(r"_(199[6-9]|2000)_\d\d\.pdf", f) and not ANNUAL_BOOK.search(f[:-8]))
    with Pool() as pool:
        tables = [t for ts in pool.imap(_file, files, 1) for t in ts if len(t["recs"]) >= 3]
    for t in tables:
        t["labels"], t["why"] = label(t["shape"], t["issue"])
    for t in tables:  # the Dutch and the French issue have the same tables in the same order: one reads what the other lost
        if t["labels"]:
            continue
        twin = [u for u in tables if u["issue"] == t["issue"] and u["lang"] != t["lang"] and u["kind"] == t["kind"] and u["labels"]
                and abs(u["pages"][0] - t["pages"][0]) <= 12 and abs(len(u["labels"]) - t["shape"]["nl"] - t["shape"]["nr"]) == 0]
        if len(twin) == 1:
            t["labels"], t["why"] = twin[0]["labels"], "as the other language: " + t["why"]
    books = []
    if len(sys.argv) > 3:
        books = [(d["table"], d["code"], d["period"], str(d["value"])) for d in json.load(open(sys.argv[3], encoding="utf-8")) if d["unit"] != "eur"]
    confirm(tables, books)
    n, info = 0, []
    with gzip.open(sys.argv[2], "wt", encoding="utf-8") as f:
        for t in tables:
            k = 0
            if t["accepted"]:
                for c in cells(t, t["shape"], t["labels"]): f.write(json.dumps(c, ensure_ascii=False) + "\n"); k += 1
            n += k
            info.append({"pdf": t["pdf"], "kind": t["kind"], "pages": t["pages"], "n": len(t["recs"]), "cols": [t["shape"]["nl"], t["shape"]["nr"]],
                         "labels": [t["labels"][0], t["labels"][-1]] if t["labels"] else None, "why": t["why"], "status": t["status"],
                         "sum": t["shape"]["sum"], "link": t["link"], "accepted": t["accepted"], "cells": k})
    json.dump(info, open(sys.argv[2] + ".tables.json", "w"), indent=0)
    print(len(files), "issues,", len(tables), "tables,", sum(t["accepted"] for t in tables), "accepted,", n, "cell readings")


if __name__ == "__main__":
    main()
