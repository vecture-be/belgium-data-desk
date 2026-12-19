"""Generic row readings from archive OCR words.

For every page: table title (numbered heading in the top lines), blocks (column groups), and rows whose
label is a year ("1978"), a quarter or month inside a year section, or a name inside a
"Toestand van het jaar/ Situation de l'année YYYY" section. Each row -> list of numbers, with thousands
groups joined by pixel gaps. Output: one reading per (pdf, page, table, block, period, label, values).
usage: python rows.py WORDS_GLOB OUT.jsonl.gz
"""
import glob, gzip, json, re, statistics, sys

FIX = str.maketrans({"u": "4", "U": "4", "w": "4", "O": "0", "o": "0", "D": "0", "l": "1", "I": "1", "i": "1",
                     "|": "", "S": "5", "s": "5", "B": "8", "g": "9", "Z": "2", "z": "2", "?": "7"})
PUNCT = re.compile(r"^[\|\[\]\(\)\{\}:;,'`\"_\-—–~!*]+|[\|\[\]\(\)\{\}:;,'`\"_\-—–~!*]+$")


def lines_of(words):
    if not words: return []
    hs = [w[4] - w[2] for w in words if w[4] > w[2]]
    h = statistics.median(hs) if hs else 10
    out = []
    for w in sorted(words, key=lambda w: ((w[2] + w[4]) / 2, w[1])):
        y = (w[2] + w[4]) / 2
        if out and abs(y - out[-1][0]) <= h * .5: out[-1][1].append(w)
        else: out.append([y, [w]])
    return [(y, sorted(ws, key=lambda w: w[1])) for y, ws in out], h


def numtok(t):
    """Return digit string if token is (OCR-damaged) number, '-' for dash-zero, else None."""
    t = PUNCT.sub("", t)
    if t in ("-", "—", "–", "."): return "-"
    if not t: return None
    if re.fullmatch(r"[0-9uUwOoDlIiSsBgZz?]+([.,][0-9uUwOoDlIiSsBgZz?]+)*", t) and sum(c.isdigit() for c in t) >= max(1, len(t) - 1):
        f = t.translate(FIX)
        if re.fullmatch(r"[0-9]{1,3}(\.[0-9]{3})+", f): f = f.replace(".", "")  # Belgian thousands dots
        f = f.replace(",", ".")  # what remains is a decimal mark
        return f if re.fullmatch(r"[0-9]+(\.[0-9]+)?", f) else None
    return None


def values(ws, dw):
    """Join thousands groups: token of exactly 3 digits close to the previous numeric token."""
    vals, prev_x1 = [], None
    for w in ws:
        n = numtok(w[0])
        if n is None:
            if re.search(r"[A-Za-z]{3,}", w[0]): return None  # text inside the value area: not a data row
            continue
        if n != "-" and vals and vals[-1] != "-" and re.fullmatch(r"\d{3}", n) and prev_x1 is not None \
                and w[1] - prev_x1 < 3.0 * dw and "," not in vals[-1] and "." not in vals[-1]:
            vals[-1] += n
        else:
            vals.append(n)
        prev_x1 = w[3]
    return vals


TITLE = re.compile(r"^\s*([0-9IVX]{1,4})\s*[.\-]+\s*-?\s*([A-Za-zÀ-ÿ].{6,})")
YEAR = re.compile(r"^(19[4-9]\d|20[0-1]\d)\b")
SITU = re.compile(r"(toestand van het|situation d[eu']\s*l?.?\s*(?:ann[ée]e|trimestre)|toestand)\D*(19\d\d|20\d\d)", re.I)
QUARTER = re.compile(r"^(1|2|3|4)\s*[eè°r]{0,3}\s*(kwartaal|trimestre)", re.I)
MONTHS = ["jan", "feb|f.v", "maa|mar", "apr|avr", "mei|mai", "jun|juin", "jul|juil", "aug|aoû|aou", "sep", "okt|oct", "nov", "dec|déc"]


def month_of(t):
    t = t.lower()
    for i, m in enumerate(MONTHS):
        if re.match(rf"^({m})", t): return i + 1
    return None


def read(doc):
    year_of_pdf = int(re.search(r"(19|20)\d\d", doc["pdf"]).group())
    out = []
    title = None
    for p in doc["pages"]:
        L, h = lines_of(p["words"]) if p["words"] else ([], 10)
        nums = sorted((w[3] - w[1]) / len(n) for _, ws_ in L for w in ws_ for n in [numtok(w[0])] if n not in (None, '-'))
        dw = nums[len(nums) // 2] if nums else h * .62
        block = 0; blockhdr = ""; section_year = None; situ = None
        for i, (y, ws) in enumerate(L):
            text = " ".join(w[0] for w in ws)
            if i < 8:
                m = TITLE.match(text)
                if m and not re.search(r"\d{3}", m.group(2)):
                    title = re.sub(r"\s+", " ", m.group(2)).strip()[:120]
            if re.match(r"^(Perioden|P[ée]riodes)\b", text):
                block += 1; situ = None; section_year = None
                prev = [t for _, t in [(0, " ".join(w[0] for w in L[j][1])) for j in range(max(0, i - 4), i)]]
                blockhdr = " / ".join(prev)[-160:]
                continue
            s = SITU.search(text)
            if s and len(ws) < 12:
                situ = (s.group(2), "year" if re.search(r"jaar|ann", text, re.I) else "quarter"); continue
            first = PUNCT.sub("", ws[0][0])
            label = None; rest = ws[1:]
            ym = YEAR.match(first)
            if ym and situ is None:
                label = ("year", ym.group(1)); section_year = ym.group(1)
            elif QUARTER.match(text) and section_year:
                q = QUARTER.match(text).group(1); label = ("quarter", f"{section_year}Q{q}")
                k = len(QUARTER.match(text).group(0).split()); rest = ws[k:]
            elif month_of(first) and section_year and situ is None:
                label = ("month", f"{section_year}-{month_of(first):02d}")
            elif situ and re.match(r"^[A-ZÀ-Ý][a-zà-ÿ\-]+", first):
                nm = []
                for j, w in enumerate(ws):
                    if numtok(w[0]) is None and re.search(r"[A-Za-zà-ÿ]", w[0]): nm.append(PUNCT.sub("", w[0])); continue
                    break
                rest = ws[len(nm):]
                label = ("area_" + situ[1], f"{situ[0]}:{' '.join(nm)}")
            if not label or not rest: continue
            v = values(rest, dw)
            if not v or len(v) < 2: continue
            out.append({"pdf": doc["pdf"], "lang": doc["lang"], "col": doc["collection"], "ed": year_of_pdf,
                        "page": p["page"], "title": title, "block": block, "hdr": blockhdr, "kind": label[0],
                        "label": label[1], "v": v})
    return out


if __name__ == "__main__":
    n = 0
    with gzip.open(sys.argv[2], "wt", encoding="utf-8") as f:
        for fn in sorted(glob.glob(sys.argv[1], recursive=True)):
            for r in read(json.load(gzip.open(fn, "rt", encoding="utf-8"))):
                f.write(json.dumps(r, ensure_ascii=False) + "\n"); n += 1
    print(n, "row readings")
