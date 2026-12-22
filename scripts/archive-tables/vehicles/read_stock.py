"""Read table IX (vehicles per municipality, by category) of the Statbel vehicle stock volumes S740.A5, 1977-2005.

Every page is read into a grid: the eight number columns are found from rows with eight clear numbers, then each printed
token goes to the column whose right edge it ends in. Labels are matched to the 589 municipalities of 1977-2018.
usage: python read_stock.py OUT.json WORDS_DIR...
"""
import csv, difflib, glob, gzip, json, re, statistics, sys, unicodedata
from multiprocessing import Pool
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "v2"))
import rows as R

COLS = ["cars", "buses", "goods", "road_tractors", "farm_tractors", "special", "motorcycles", "total"]
fold = lambda s: re.sub(r"[^A-Z0-9]", "", unicodedata.normalize("NFKD", s.upper().replace("Œ", "OE")).encode("ascii", "ignore").decode())
ARR = {"11": "Antwerpen|Anvers", "12": "Mechelen|Malines", "13": "Turnhout", "21": "Brussel-Hoofdstad|Bruxelles-Capitale", "23": "Halle-Vilvoorde|Hal-Vilvorde",
       "24": "Leuven|Louvain", "25": "Nijvel|Nivelles", "31": "Brugge|Bruges", "32": "Diksmuide|Dixmude", "33": "Ieper|Ypres", "34": "Kortrijk|Courtrai",
       "35": "Oostende|Ostende", "36": "Roeselare|Roulers", "37": "Tielt", "38": "Veurne|Furnes", "41": "Aalst|Alost", "42": "Dendermonde|Termonde", "43": "Eeklo",
       "44": "Gent|Gand", "45": "Oudenaarde|Audenarde", "46": "Sint-Niklaas|Saint-Nicolas", "51": "Aat|Ath", "52": "Charleroi", "53": "Bergen|Mons",
       "54": "Moeskroen|Mouscron", "55": "Zinnik|Soignies", "56": "Thuin", "57": "Doornik|Tournai", "61": "Hoei|Huy", "62": "Luik|Liege", "63": "Verviers",
       "64": "Borgworm|Waremme", "71": "Hasselt", "72": "Maaseik", "73": "Tongeren|Tongres", "81": "Aarlen|Arlon", "82": "Bastenaken|Bastogne",
       "83": "Marche-en-Famenne", "84": "Neufchateau", "85": "Virton", "91": "Dinant", "92": "Namen|Namur", "93": "Philippeville"}
FORMER = ["Berchem", "Borgerhout", "Deurne", "Ekeren", "Hoboken", "Merksem", "Wilrijk"]  # part of Antwerp since 1983
NAMES = {}
for r in csv.DictReader(open(Path(__file__).with_name("municipalities.csv"), encoding="utf-8")):
    for n in (r["nl"], r["fr"]): NAMES.setdefault(fold(n), set()).add(r["nis"])
for n in FORMER: NAMES.setdefault(fold(n), set()).add("former:" + n)
NAMES[fold("Dilsen")] = {"72041"}  # Dilsen-Stokkem since 1987
ARRN = {fold(n): k for k, v in ARR.items() for n in v.split("|")}
KEYS = list(NAMES)


def match(label):
    f = fold(label)
    f = re.sub(r"^(TOT|SINT|ST)(?=[A-Z]{3})", lambda m: "SINT" if m[1] == "ST" else m[1], f)
    if f in NAMES: return [(1.0, c) for c in NAMES[f]]
    if len(f) < 3: return []
    out = [(difflib.SequenceMatcher(None, f, k).ratio(), k) for k in difflib.get_close_matches(f, KEYS, 3, .72)]
    return [(s, c) for s, k in out for c in NAMES[k]]


def split(ws):
    """label words, then number words; text among the numbers is an unreadable number, not part of the name"""
    k = next((i for i, w in enumerate(ws) if i and R.numtok(w[0]) is not None and re.search(r"\d", w[0])), len(ws)) if re.search(r"[A-Za-zÀ-ÿ]", ws[0][0]) else 0
    if not k:
        for i, w in enumerate(ws):
            if re.search(r"[A-Za-zÀ-ÿ]{2,}", w[0]) and R.numtok(w[0]) is None: k = i + 1
    return " ".join(w[0] for w in ws[:k]), [w for w in ws[k:] if re.search(r"\w", w[0])]


def straighten(words):
    """Undo page tilt: the slope for which the words fall on the sharpest lines."""
    ys = [(w[1], (w[2] + w[4]) / 2) for w in words if len(w[0]) > 1]
    if len(ys) < 40: return words
    def score(s):
        b = {}
        for x, y in ys: k = int((y - s * x) // 5); b[k] = b.get(k, 0) + 1
        return sum(v * v for v in b.values())
    s = max((i / 1000 for i in range(-20, 21)), key=lambda s: (score(s), -abs(s)))
    return [[w[0], w[1], w[2] - s * w[1], w[3], w[4] - s * w[1], *w[5:]] for w in words] if s else words


def groups(nums, gap):
    out = []
    for w in nums:
        n = R.numtok(w[0]) or '?'
        if out and re.fullmatch(r"\d{3}", n or "") and w[1] - out[-1][1] < gap and len(out[-1][0]) <= 4 and out[-1][0].isdigit(): out[-1] = (out[-1][0] + n, w[3])
        else: out.append((n, w[3]))
    return out


def page_rows(p):
    ws = [w for w in p["words"] if w[0].strip("|[]!_-—.,'")]
    if len(ws) < 40: return []
    L, h = R.lines_of(straighten(ws))
    S = [(y, *split(l)) for y, l in L]
    dw = statistics.median([(w[3] - w[1]) / len(w[0]) for _, _, n in S for w in n] or [h * .6])
    full = [g for _, _, n in S for g in [groups(n, 1.9 * dw)] if len(g) == 8 and all(x.isdigit() for x, _ in g)]
    if len(full) < 3: return [("page", p["page"], len(full))]
    edge = [statistics.median(g[i][1] for g in full) for i in range(8)]
    if any(b - a < 2 * dw for a, b in zip(edge, edge[1:])): return []
    out = []
    for y, label, nums in S:
        if not nums and not re.search(r"(?i)\barr|prov|samenv|recap|r[ée]sum|gewest|r[ée]gion", label): continue
        cell, bad = [""] * 8, False
        for w in nums:
            k = next((i for i in range(8) if w[3] <= edge[i] + 1.6 * dw), None)
            if k is None: bad = True; continue
            # a token that ends well left of the edge must be a leading thousands group
            cell[k] += R.numtok(w[0]) or "?"
        v = [int(c) if c.isdigit() else (None if c else 0) for c in cell]
        out.append((round(y), label, v, bad))
    return out


def doc(f):
    d = json.load(gzip.open(f, "rt", encoding="utf-8"))
    y = int(re.search(r"_((?:19|20)\d\d)\.pdf", d["pdf"]).group(1)); out = []
    for p in d["pages"]:
        r = page_rows(p)
        if not r or r[0][0] == "page": continue
        rows = []
        for yy, label, v, bad in r:
            m = match(label) if any(v[i] for i in range(8) if v[i]) else []
            rows.append({"y": yy, "label": label, "v": v, "bad": bad, "m": m})
        table = p["page"] > len(d["pages"]) * .55 or d.get("variant")  # table IX closes every volume; earlier pages list makes
        if table: out.append({"page": p["page"], "h": p["h"], "rows": rows})
    return {"pdf": d["pdf"], "lang": d["lang"], "year": y, "variant": d.get("variant", "d200"), "pages": out}


if __name__ == "__main__":
    fs = [f for f in [f for a in sys.argv[2:] for f in glob.glob(a + "/**/S740.A5*.json.gz", recursive=True)] if int(re.search(r"_((?:19|20)\d\d)\.", f).group(1)) >= 1977]
    with Pool(12) as pool: r = pool.map(doc, sorted(fs), chunksize=1)
    json.dump(r, open(sys.argv[1], "w", encoding="utf-8"), ensure_ascii=False)
    for d in r:
        R_ = [x for p in d["pages"] for x in p["rows"] if x["m"]]
        ok = [x for x in R_ if None not in x["v"] and sum(x["v"][:7]) == x["v"][7] and x["v"][7]]
        print(d["year"], d["lang"], d["variant"], "pages", len(d["pages"]), "named rows", len(R_), "rows that add up", len(ok), "municipalities", len({x["m"][0][1] for x in ok}))
