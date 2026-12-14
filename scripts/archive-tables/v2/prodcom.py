"""PRODCOM / CPA delivery tables of the monthly industrial statistics (S600.A2, 1995-2000 editions).

Schema from the page images: rows keyed by an official product code (CPA 2-6 digits or PRODCOM 8 digits), a
description (multi-line), for quantity tables a unit column, then one or more period columns. Period headers:
  'MM/YYYY' tokens (1997 editions), or a year over sub-columns '1 2 3 ...' (1998-2000 editions), or a single year.
Values are read from the lines between a code and the next code and assigned to the period column whose label is
nearest to the value's right edge. Value tables: thousands of BEF ('in duizend BEF' / 'en milliers de BEF').
usage: python prodcom.py WORDS_GLOB OUT.jsonl.gz
"""
import glob, gzip, json, re, sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).parent))
import rows as R

VALUE = re.compile(r"waarde van de leveringen|leveringen in waarde|valeur des livraisons|r.partition de la valeur des livraisons", re.I)
QTY = re.compile(r"leveringen in hoeveelheid|livraisons en quantit", re.I)
CODE = re.compile(r"^[0-9]{2,8}[A-Z]?$")
UNIT = re.compile(r"(kg|t|ton|p/st|st|pa|l|hl|m|m2|m²|m3|m³|kW|kWh|MWh|GJ|g|ct/l|c/k|kg N|kg P2O5|kg K2O|kg HF|1000 st)")
CODEFIX = str.maketrans({"l": "1", "I": "1", "i": "1", "O": "0", "o": "0", "S": "5", "B": "8", "Z": "2", "u": "4"})


def code_of(tok):
    t = R.PUNCT.sub("", tok).translate(CODEFIX)
    return t if CODE.fullmatch(t) else None


def period_columns(L, cw):
    """Find period header labels: [(x_right, period_label)]."""
    for k, (y, ws) in enumerate(L[:14]):
        texts = [w[0] for w in ws]
        if not re.match(r"^code", texts[0] if texts else "", re.I):
            continue
        cols = []
        for w in ws:  # MM/YYYY tokens on the Code line
            m = re.fullmatch(r"(\d{1,2})[/\-.]?((?:19|20)\d\d)", R.PUNCT.sub("", w[0]))
            if m and 1 <= int(m.group(1)) <= 12:
                cols.append((w[3], f"{m.group(2)}:{int(m.group(1))}"))
        if cols:
            return cols, y
        years = [(w, R.PUNCT.sub("", w[0])) for w in ws if re.fullmatch(r"(19|20)\d\d", R.PUNCT.sub("", w[0]))]
        if years:
            yw, year = years[-1]
            # sub-columns on the next line(s): small integers right of the description
            for y2, ws2 in L[k + 1:k + 3]:
                subs = [w for w in ws2 if re.fullmatch(r"\d{1,2}", R.PUNCT.sub("", w[0])) and 1 <= int(R.PUNCT.sub("", w[0])) <= 12
                        and w[1] > yw[1] - 30 * cw]
                if len(subs) >= 2:
                    return [(w[3], f"{year}:{int(R.PUNCT.sub('', w[0]))}") for w in subs], y2
            return [(yw[3], f"{year}:Y")], y
    return None, None


def value_clusters(L, cw, xmin):
    """Right edges of whole numbers (thousands groups joined) right of xmin, clustered into columns."""
    rights = []
    for _, ws in L:
        joined = []
        for w in ws:
            n = R.numtok(w[0])
            if n is None or n == "-" or w[1] <= xmin:
                continue
            if joined and re.fullmatch(r"\d{3}", n) and w[1] - joined[-1][1] < 2.0 * cw:
                joined[-1] = (joined[-1][0] + n, w[3])
            else:
                joined.append((n, w[3]))
        rights += [x for n, x in joined if len(n) >= 3]
    rights.sort()
    cl = []
    for x in rights:
        if cl and x - cl[-1][-1] < 2.0 * cw: cl[-1].append(x)
        else: cl.append([x])
    return [sorted(c)[len(c) // 2] for c in cl if len(c) >= 3]


def page_info(p):
    L, h = R.lines_of(p["words"])
    top = " ".join(" ".join(w[0] for w in ws) for _, ws in L[:6])
    kind = "value" if VALUE.search(top) else ("qty" if QTY.search(top) else None)
    nums = sorted((w[3] - w[1]) / len(n) for _, ws in L for w in ws for n in [R.numtok(w[0])] if n not in (None, "-"))
    cw = nums[len(nums) // 2] if nums else 8
    money = "1000eur" if re.search(r"\bEUR\b", top) else ("1000bef" if re.search(r"BEF", top) else None)
    cols, ystart = period_columns(L, cw) if kind else (None, None)
    if cols and len(cols) == 1 and cols[0][1].endswith(":Y"):
        cl = value_clusters(L, cw, cols[0][0] - 30 * cw)
        # a lone year heading is a real annual column only when the values form one column; otherwise it spans
        # sub-columns whose labels OCR lost, and the page cannot be labelled
        cols = [(cl[0], cols[0][1])] if len(cl) == 1 else None
    return L, kind, cw, money, cols, ystart



def code_header(L):
    """Only a printed code-column heading establishes a code-bearing page."""
    for y, ws in L[:14]:
        if ws and re.match(r"^code\\b", R.PUNCT.sub("", ws[0][0]), re.I):
            return y, (ws[0][1] + ws[0][3]) / 2
    return None


def continuation_columns(L):
    """Explicit month labels on a continuation page; never borrow left-page periods."""
    for y, ws in L[:14]:
        cols = []
        for w in ws:
            t = R.PUNCT.sub("", w[0])
            m = re.fullmatch(r"(\\d{1,2})[/\\-.]((?:19|20)\\d\\d)", t)
            if m and 1 <= int(m[1]) <= 12:
                cols.append((w[3], f"{m[2]}:{int(m[1])}"))
        if len(cols) < 2:
            continue
        years = {p[:4] for _, p in cols}
        if len(years) != 1:
            continue
        year = next(iter(years))
        months = [int(p[5:]) for _, p in cols]
        if months != list(range(months[0], months[-1] + 1)):
            continue
        annual = [w for w in ws if R.PUNCT.sub("", w[0]) == year and w[3] > cols[-1][0]]
        if len(annual) == 1:
            cols.append((annual[0][3], year + ":Y"))
        return cols, y
    return None, None


def numeric_cells(ws, cols, cw):
    """Assign only unambiguous numeric groups to explicitly labelled columns."""
    joined = []
    for w in ws:
        n = R.numtok(w[0])
        if n is None:
            continue
        if joined and n != "-" and joined[-1][0] != "-" and re.fullmatch(r"\\d{3}", n) and w[1] - joined[-1][2] < 2.0 * cw:
            joined[-1] = (joined[-1][0] + n, joined[-1][1], w[3])
        else:
            joined.append((n, w[1], w[3]))
    vals = {}
    for val, x0, x1 in joined:
        j = min(range(len(cols)), key=lambda j: abs(cols[j][0] - x1))
        if abs(cols[j][0] - x1) <= 4 * cw:
            per = cols[j][1]
            if per in vals:
                return None
            vals[per] = val
    return vals


def pair_continuation(left, right, left_cw, right_cw):
    """Require a complete, monotonic geometric correspondence, not a row-index guess.

    Left anchors are value baselines of explicitly coded rows, not their description
    baselines (descriptions frequently wrap). A lost or extra data line, a duplicate
    baseline or a shifted block rejects the pair for adjudication rather than
    silently moving every remaining value to the wrong product.
    """
    if len(left) != len(right) or len(left) < 4:
        return None
    ly = [a[0] for a in left]
    ry = [a[0] for a in right]
    if any(b <= a for a, b in zip(ly, ly[1:])) or any(b <= a for a, b in zip(ry, ry[1:])):
        return None
    scale = (ry[-1] - ry[0]) / (ly[-1] - ly[0])
    if not 0.85 <= scale <= 1.15:
        return None
    tol = min(1.6 * max(left_cw * scale, right_cw),
              0.35 * min(b - a for a, b in zip(ry, ry[1:])))
    if any(abs(ry[i] - (ry[0] + scale * (ly[i] - ly[0]))) > tol for i in range(len(ly))):
        return None
    return [(it, vals) for (_, it), (_, vals) in zip(left, right)]


def readings(doc):
    ed = int(re.search(r"(19|20)\d\d", doc["pdf"]).group())
    infos = {}
    for p in doc["pages"]:
        if p["words"]:
            infos[p["page"]] = (p, *page_info(p))
    # layouts read on this PDF's pages, per table kind: the same typesetting repeats on every page of a table
    layouts = {}
    coded = {}
    for pg, (p, L, kind, cw, money, cols, ystart) in infos.items():
        if kind and cols and money and code_header(L):
            layouts.setdefault(kind, []).append((cols, money))
    for pg, (p, L, kind, cw, money, cols, ystart) in infos.items():
        if not kind:
            continue
        header = code_header(L)
        if header is None:
            # Numeric-only facing pages must never be treated as code-bearing.
            # Pair only with the immediately preceding, explicitly coded page.
            rc, ry = continuation_columns(L)
            prev = coded.get(pg - 1)
            if not rc or not prev or kind != "value" or prev["kind"] != kind or not money or money != prev["money"]:
                continue
            lp = [per for _, per in prev["cols"]]
            rp = [per for _, per in rc]
            if set(lp) & set(rp) or {v[:4] for v in lp + rp} != {lp[0][:4]} or any(v.endswith(":Y") for v in lp):
                continue
            lm = [int(v[5:]) for v in lp]
            rm = [int(v[5:]) for v in rp if not v.endswith(":Y")]
            if lm != list(range(1, lm[-1] + 1)) or rm != list(range(lm[-1] + 1, rm[-1] + 1)):
                continue
            right = []
            for y, ws in L:
                if y <= ry or not ws:
                    continue
                if any(R.numtok(w[0]) is None for w in ws):
                    continue
                vals = numeric_cells(ws, rc, cw)
                if vals:
                    right.append((y, vals))
            pairs = pair_continuation(prev["anchors"], right, prev["cw"], cw)
            if pairs is None:
                continue
            for it, vals in pairs:
                for per, v in vals.items():
                    yield {"table": kind, "code": it["code"], "period": per, "value": v,
                           "unit": money, "desc": " ".join(it["desc"])[:120],
                           "pdf": doc["pdf"], "lang": doc["lang"], "ed": ed,
                           "page": p["page"], "code_page": pg - 1, "label_evidence": "paired_explicit_headers"}
            continue
        if not cols:  # borrow a layout only when this page's own value columns sit exactly at its column positions
            cands = []
            for lc, lm in layouts.get(kind, []):
                xs = [x for x, _ in lc]
                cl = value_clusters(L, cw, min(xs) - 14 * cw)
                if len(cl) == len(xs) and all(abs(a - b) <= 2.5 * cw for a, b in zip(sorted(cl), sorted(xs))):
                    cands.append((tuple(lc), lm))
            if len(set(cands)) != 1:
                continue
            cols, money = list(cands[0][0]), cands[0][1]
            ystart = header[0]
        if kind == "value" and money is None:
            continue
        left_edge = min(x for x, _ in cols) - 14 * cw
        items, cur = [], None
        code_x = header[1]
        for y, ws in L:
            if y <= ystart or not ws:
                continue
            if re.match(r"^[(\[{]\s*\d\s*[)\]}]", ws[0][0]):
                break  # footnotes: nothing below belongs to a product row
            c = code_of(ws[0][0])
            if c and abs((ws[0][1] + ws[0][3]) / 2 - code_x) <= 7 * cw and ws[0][1] < left_edge:
                cur = {"code": c, "desc": [], "unit": None, "vals": {}, "ys": set()}; items.append(cur)
                ws = ws[1:]
            if cur is None:
                continue
            joined = []
            for w in ws:
                n = R.numtok(w[0])
                if n is not None and w[1] >= left_edge:
                    if joined and n != "-" and joined[-1][0] != "-" and re.fullmatch(r"\d{3}", n) and w[1] - joined[-1][2] < 2.0 * cw:
                        joined[-1] = (joined[-1][0] + n, joined[-1][1], w[3])
                    else:
                        joined.append((n, w[1], w[3]))
                elif n is None:
                    if kind == "qty" and cur["unit"] is None and UNIT.fullmatch(w[0]) and w[1] > ws[0][1] + 8 * cw:
                        cur["unit"] = w[0]
                    elif w[1] < left_edge:
                        cur["desc"].append(w[0])
            for val, x0, x1 in joined:
                j = min(range(len(cols)), key=lambda j: abs(cols[j][0] - x1))
                if abs(cols[j][0] - x1) <= 4 * cw and cols[j][1] not in cur["vals"]:
                    cur["vals"][cols[j][1]] = val
                    cur["ys"].add(y)
        anchors = [(next(iter(it["ys"])), it) for it in items if len(it["ys"]) == 1]
        # If any coded row lacks an unambiguous value baseline, a continuation
        # cannot safely recover it by ordinal alignment.
        if len(anchors) == len(items) and items:
            coded[pg] = {"kind": kind, "money": money, "cols": cols, "anchors": anchors, "cw": cw}
        for it in items:
            for per, v in it["vals"].items():
                yield {"table": kind, "code": it["code"], "period": per, "value": v,
                       "unit": money if kind == "value" else (it["unit"] or "?"),
                       "desc": " ".join(it["desc"])[:120], "pdf": doc["pdf"], "lang": doc["lang"], "ed": ed, "page": p["page"], "code_page": p["page"], "label_evidence": "explicit_code_header"}


if __name__ == "__main__":
    n = 0
    with gzip.open(sys.argv[2], "wt", encoding="utf-8") as f:
        for fn in sorted(glob.glob(sys.argv[1])):
            for r in readings(json.load(gzip.open(fn, "rt", encoding="utf-8"))):
                f.write(json.dumps(r, ensure_ascii=False) + "\n"); n += 1
    print(n, "cell readings")
