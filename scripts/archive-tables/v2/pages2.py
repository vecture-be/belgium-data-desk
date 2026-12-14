"""v2 page parser: own-page headings, x-positioned columns, per-column header text.

For each page: heading lines (top of page, this page only), blocks of data rows. Columns are found by
clustering right edges of numbers (tables are right-aligned); every value is placed in the column whose
right edge it shares, so a missing value never shifts the row. Header words between the previous block
and the first data row are assigned to columns: each header line's phrases split the columns by
x-center (Voronoi), so a group label spans its sub-columns.
usage: python pages2.py WORDS_GLOB OUT.jsonl.gz
"""
import glob, gzip, json, re, statistics, sys
import importlib.util
from pathlib import Path

spec = importlib.util.spec_from_file_location("rows", str(Path(__file__).with_name("rows.py")))
R = importlib.util.module_from_spec(spec); spec.loader.exec_module(R)

YEAR = re.compile(r"^(19[4-9]\d|20[0-1]\d)$")
SITU = re.compile(r"(toe[s5]tand|situation|stand|kwartaal|trimestre|jaar|ann.e)\b.*?(19[4-9]\d|20[0-1]\d)", re.I)
QUARTER = re.compile(r"^([1-4lI|!])\s*(e|er|ère|de|ste|ème|eme|è|°|d|r)?\.?$")
QDIGIT = lambda c: "1" if c in "lI|!" else c
MONTHS = R.MONTHS


def month_of(t):
    return R.month_of(t)


def num_tokens(ws, cw):
    """Numeric tokens with thousands groups joined; returns [(value, x0, x1)]."""
    out = []
    for w in ws:
        n = R.numtok(w[0])
        if n is None:
            continue
        if out and n != "-" and out[-1][0] != "-" and re.fullmatch(r"\d{3}", n) and "." not in out[-1][0] \
                and w[1] - out[-1][2] < 2.0 * cw:
            out[-1] = (out[-1][0] + n, out[-1][1], w[3])
        else:
            out.append((n, w[1], w[3]))
    return out


def phrases(ws, cw):
    """Group words of one line into phrases (gap < 1.5 char widths)."""
    ph = []
    for w in ws:
        if ph and w[1] - ph[-1][2] < 1.5 * cw:
            ph[-1] = (ph[-1][0] + " " + w[0], ph[-1][1], w[3])
        else:
            ph.append((w[0], w[1], w[3]))
    return ph


def label_of(ws, section_year, cw):
    """Row label at the left: year, quarter, month or a name. Returns (kind, label, n_label_words)."""
    t0 = R.PUNCT.sub("", ws[0][0])
    if YEAR.match(t0):
        return "year", t0, 1
    if len(ws) > 1 and QUARTER.match(t0) and re.match(r"(kwartaal|trimestre|kw)", ws[1][0], re.I) and section_year:
        return "quarter", f"{section_year}Q{QDIGIT(QUARTER.match(t0).group(1))}", 2
    if re.match(r"^(\w{0,2}(e|er|ère|de|ste|ème|eme|.me))$", t0, re.I) and len(ws) > 1 and re.match(r"(kwartaal|trimestre)", ws[1][0], re.I) and section_year:
        return "quarter", f"{section_year}Q?", 2  # digit lost by OCR: numbered by sequence
    m = month_of(t0)
    if m and section_year and re.match(r"^[A-Za-zéû]{3,}", t0):
        return "month", f"{section_year}-{m:02d}", 1
    words = []
    for w in ws:
        if R.numtok(w[0]) is None and re.search(r"[A-Za-zÀ-ÿ]", w[0]):
            words.append(R.PUNCT.sub("", w[0]))
        else:
            break
    if words:
        return "name", " ".join(words), len(words)
    return None, None, 0


def _is_label_line(ws):
    t = [R.PUNCT.sub("", w[0]) for w in ws]
    t = [x for x in t if x]
    if not t or any(R.numtok(x) not in (None,) and not YEAR.match(x) and not re.fullmatch(r"[1-4lI]", x) for x in t):
        return False
    s = " ".join(t)
    return bool(YEAR.fullmatch(s) or (len(t) == 1 and month_of(t[0]) and re.match(r"^[A-Za-zéû]{3,}", t[0]))
                or re.fullmatch(r"[1-4lI]?\s*\w{0,3}\s*(kwartaal|trimestre)", s, re.I))


def _is_number_line(ws):
    vals = [R.numtok(w[0]) for w in ws]
    return len([v for v in vals if v is not None]) >= 2 and vals[0] is not None and not any(
        re.search(r"[A-Za-z]{3,}", w[0]) for w in ws)


def pair_offset_labels(L, h):
    """Typewritten tables often print a row label slightly above or below its numbers; OCR then splits them into a
    label-only line and a number-only line, and the row would be lost. Pair them using the page's own systematic
    offset (median signed distance), one to one, best matches first, within a tight tolerance."""
    labs = [i for i, (y, ws) in enumerate(L) if _is_label_line(ws)]
    nls = [i for i, (y, ws) in enumerate(L) if _is_number_line(ws)]
    if not labs or not nls:
        return L
    diffs = []
    for i in labs:
        j = min(nls, key=lambda j: abs(L[j][0] - L[i][0]))
        if abs(L[j][0] - L[i][0]) <= 1.2 * h:
            diffs.append(L[i][0] - L[j][0])
    if len(diffs) < 3:
        return L
    d0 = sorted(diffs)[len(diffs) // 2]
    if abs(d0) < 0.25 * h:
        return L  # labels already share the numbers' line
    cands = sorted((abs((L[i][0] - L[j][0]) - d0), i, j) for i in labs for j in nls
                   if abs((L[i][0] - L[j][0]) - d0) <= 0.45 * h)
    used_l, used_n, merged = set(), set(), {}
    for _, i, j in cands:
        if i in used_l or j in used_n:
            continue
        used_l.add(i); used_n.add(j); merged[j] = i
    out = []
    for k, (y, ws) in enumerate(L):
        if k in used_l:
            continue
        if k in merged:
            ws = sorted(L[merged[k]][1] + ws, key=lambda w: w[1])
        out.append((y, ws))
    return out


def page_blocks(p):
    L, h = R.lines_of(p["words"]) if p["words"] else ([], 10)
    if not L:
        return [], []
    nums = sorted((w[3] - w[1]) / len(n) for _, ws in L for w in ws for n in [R.numtok(w[0])] if n not in (None, "-"))
    cw = nums[len(nums) // 2] if nums else h * .6
    heading = [" ".join(w[0] for w in ws) for _, ws in L[:6]]
    L = pair_offset_labels(L, h)
    rows, section_year, situ, qn, aq, last_year = [], None, None, 0, 0, None
    year_src, last_month = None, 0  # how the current section year is known: explicit | inherited | sequence
    lines = []
    for i, (y, ws) in enumerate(L):
        text = " ".join(w[0] for w in ws)
        if YEAR.match(R.PUNCT.sub("", text.strip())) :
            section_year, situ, qn = R.PUNCT.sub("", text.strip()), None, 0
            # a bare year line is usually a series row whose numbers OCR split off, not a section heading: weak
            year_src, last_month = "line", 0
        s = SITU.search(text)
        if s and len(ws) < 14 and not any(R.numtok(w[0]) not in (None, "-") and not YEAR.match(R.PUNCT.sub("", w[0])) for w in ws):
            q = re.search(r"([1-4])\s*(?:e|de|ste|er|[èe]me|.me|°)?\s*(?:kwartaal|trimestre)", text, re.I)
            if q:
                aq = int(q.group(1)); situ = f"{s.group(2)}Q{aq}"
            elif re.search(r"\b(er|ère|ere|ste)\s*(kwartaal|trimestre)", text, re.I):
                aq = 1; situ = f"{s.group(2)}Q1"  # digit lost, but the suffix (1er / 1ère / 1ste) only fits quarter 1
            elif re.search(r"kwartaal|trimestre", text, re.I):
                situ = "?"  # quarter digit unreadable: the section is not used (never numbered by guess)
            elif re.search(r"\bjaar\b|ann.e", text, re.I):
                situ = s.group(2)
            else:
                situ = "?"
        kind, lab, k = label_of(ws, section_year, cw)
        toks = num_tokens(ws[k:], cw) if kind else []
        is_row = kind is not None and len(toks) >= 2 and not any(re.search(r"[A-Za-z]{4,}", w[0]) for w in ws[k:])
        if re.match(r"^(Perioden|P[ée]riodes)\b", text, re.I):
            situ, aq, qn, last_year = None, 0, 0, None  # a new table on the page: nothing carries over
            last_month = 0
        if is_row:
            if kind == "year":
                if last_year is not None and int(lab) <= last_year:
                    situ, aq = None, 0  # years go back: a new table, its own sections
                last_year = int(lab)
                if situ is None:
                    section_year = lab; qn = 0
                    year_src, last_month = "inherited", 0  # months below take this year only as a weak inference
            if kind == "month":
                mo = int(lab[-2:])
                if last_month >= 11 and mo <= 2 and section_year:
                    # December/November followed by January/February without a year line: the next year (OCR lost
                    # its year line). Any other step back is a misread month token, never a new year.
                    section_year = str(int(section_year) + 1); year_src = "sequence"
                last_month = mo
                lab = f"{section_year}-{mo:02d}"
            if kind == "quarter":
                qd = lab[-1]
                expected = qn + 1
                if qd.isdigit() and int(qd) != expected and qn:
                    lab = f"{lab[:-2]}Q?"  # a readable digit contradicts the sequence: unusable, never renumbered
                else:
                    qn = int(qd) if qd.isdigit() else expected
                    lab = f"{lab[:-2]}Q{qn}"
            if kind == "name" and situ:
                lab = f"{situ}:{lab}"; kind = "area"
            if kind == "name":
                kind = "item"
        ev = "explicit" if kind in ("year", "area") else (year_src or "inherited")
        lines.append({"i": i, "y": y, "ws": ws, "row": is_row, "kind": kind, "label": lab, "ev": ev, "toks": toks if is_row else []})
    # blocks: runs of rows; a gap of more than 3 non-row lines, or a "Perioden/Périodes" line, starts a new
    # block. A block's header = the non-row lines (max 6) seen since the previous row.
    blocks, cur, pending = [], None, []
    for ln in lines:
        if ln["i"] < 2:
            continue
        txt = " ".join(w[0] for w in ln["ws"])
        if ln["row"]:
            # a year that goes back, or a year row after month/quarter rows, starts a new table even when the
            # header between the two tables was lost by OCR (boxed headers)
            restart = False
            backwards = False
            if cur is not None and ln["kind"] == "year" and cur["rows"]:
                prev = [r for r in cur["rows"] if r["kind"] in ("year", "month", "quarter")]
                if prev:
                    backwards = int(ln["label"]) <= int(prev[-1]["label"][:4])
                    if prev[-1]["kind"] in ("month", "quarter") or backwards:
                        restart = True
            # only text lines separate tables: a garbled data line (it still carries numbers) does not
            textual = [x for x in pending if sum(R.numtok(w[0]) not in (None, "-") for w in x["ws"]) < 2]
            if cur is None or len(textual) > 3 or restart:
                new_header = any(re.match(r"^(Perioden|P[ée]riodes)\b", " ".join(w[0] for w in x["ws"]), re.I) for x in pending)
                cur = {"header": pending[-12:], "rows": [], "hard_boundary": backwards or new_header}; blocks.append(cur)
            cur["rows"].append(ln); pending = []
        else:
            pending.append(ln)
            if re.match(r"^(Perioden|P[ée]riodes)\b", txt, re.I):
                cur = None
    out = []
    for b in blocks:
        if len(b["rows"]) < 2:
            continue
        rights = sorted(t[2] for r in b["rows"] for t in r["toks"])
        cols = []
        for x in rights:
            if cols and x - cols[-1][-1] < 2.0 * cw:
                cols[-1].append(x)
            else:
                cols.append([x])
        cols = [statistics.median(c) for c in cols if len(c) >= max(2, .3 * len(b["rows"]))]
        if len(cols) < 2:
            continue
        left = min(t[1] for r in b["rows"] for t in r["toks"])
        bounds = [left - cw] + cols
        def col_of(x1):
            j = min(range(len(cols)), key=lambda j: abs(cols[j] - x1))
            return j if abs(cols[j] - x1) < 2.0 * cw else None
        names = [[] for _ in cols]
        for ln in b["header"]:
            ph = [q for q in phrases(ln["ws"], cw) if re.search(r"[A-Za-zÀ-ÿ]{2,}", q[0])]
            ph = [q for q in ph if (q[1] + q[2]) / 2 > bounds[0]]
            if not ph:
                continue
            for j in range(len(cols)):
                cx = (bounds[j] + cols[j]) / 2
                q = min(ph, key=lambda q: abs((q[1] + q[2]) / 2 - cx))
                names[j].append(q[0])
        rows = []
        for r in b["rows"]:
            v = [None] * len(cols)
            for val, x0, x1 in r["toks"]:
                j = col_of(x1)
                if j is not None and v[j] is None:
                    v[j] = val
            rows.append({"kind": r["kind"], "label": r["label"], "ev": r.get("ev"), "v": v, "t": [list(t) for t in r["toks"]], "i": r["i"]})
        out.append({"cols": [" / ".join(n) for n in names], "rows": rows, "colx": cols, "left": bounds[0], "cw": cw,
                    "hdr": [[[w[0], w[1], w[3]] for w in ln["ws"]] for ln in b["header"]],
                    "hard_boundary": b["hard_boundary"]})
    return heading, out


def main():
    n = 0
    with gzip.open(sys.argv[2], "wt", encoding="utf-8") as f:
        for fn in sorted(glob.glob(sys.argv[1], recursive=True)):
            d = json.load(gzip.open(fn, "rt", encoding="utf-8"))
            ed = int(re.search(r"(19|20)\d\d", d["pdf"]).group())
            for p in d["pages"]:
                try:
                    heading, blocks = page_blocks(p)
                except Exception as e:
                    continue
                for bi, b in enumerate(blocks):
                    f.write(json.dumps({"pdf": d["pdf"], "col": d["collection"], "lang": d["lang"], "ed": ed,
                                        "page": p["page"], "heading": heading, "block": bi, **b},
                                       ensure_ascii=False) + "\n"); n += 1
    print(n, "blocks")


if __name__ == "__main__":
    main()
