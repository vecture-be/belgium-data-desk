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


def readings(doc):
    ed = int(re.search(r"(19|20)\d\d", doc["pdf"]).group())
    infos = {}
    for p in doc["pages"]:
        if p["words"]:
            infos[p["page"]] = (p, *page_info(p))
    # layouts read on this PDF's pages, per table kind: the same typesetting repeats on every page of a table
    layouts = {}
    for pg, (p, L, kind, cw, money, cols, ystart) in infos.items():
        if kind and cols and money:
            layouts.setdefault(kind, []).append((cols, money))
    for pg, (p, L, kind, cw, money, cols, ystart) in infos.items():
        if not kind:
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
            ystart = L[0][0]
        if kind == "value" and money is None:
            continue
        left_edge = min(x for x, _ in cols) - 14 * cw
        items, cur = [], None
        for y, ws in L:
            if y <= ystart or not ws:
                continue
            if re.match(r"^[(\[{]\s*\d\s*[)\]}]", ws[0][0]):
                break  # footnotes: nothing below belongs to a product row
            c = code_of(ws[0][0])
            if c and ws[0][1] < left_edge:
                cur = {"code": c, "desc": [], "unit": None, "vals": {}}; items.append(cur)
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
        for it in items:
            for per, v in it["vals"].items():
                yield {"table": kind, "code": it["code"], "period": per, "value": v,
                       "unit": money if kind == "value" else (it["unit"] or "?"),
                       "desc": " ".join(it["desc"])[:120], "pdf": doc["pdf"], "lang": doc["lang"], "ed": ed, "page": p["page"]}


if __name__ == "__main__":
    n = 0
    with gzip.open(sys.argv[2], "wt", encoding="utf-8") as f:
        for fn in sorted(glob.glob(sys.argv[1])):
            for r in readings(json.load(gzip.open(fn, "rt", encoding="utf-8"))):
                f.write(json.dumps(r, ensure_ascii=False) + "\n"); n += 1
    print(n, "cell readings")
