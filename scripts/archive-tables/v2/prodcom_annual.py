"""Annual PRODCOM books of S600.A2 ('Prodcom_non-prodcom' 2000, 2001, 2002, 2003-2004), table 'Leveringen in waarde en in
hoeveelheid volgens de CPA en de Prodcom-lijst' / 'Livraisons en valeur et en quantité suivant la CPA et la liste Prodcom':
annual value and quantity per product code, 1997-2004.

These PDFs were made from the typeset document: the words are the file's own text, not OCR. The Dutch and French books are
typeset separately, so a figure read identically in both is confirmed twice; a difference between them is reported.
Value as printed: 1000 BEF in the 2000 book, EUR in the later ones (which restate 1999 and 2000 in EUR).
usage: python prodcom_annual.py PDF_DIR OUT.json      (needs pymupdf; PDFs from doc.statbel.fgov.be/publications/S600.A2)
"""
import collections, json, re, sys
from pathlib import Path

BOOKS = ["2000_01", "2001_01", "2002_01", "2003-2004"]
TITLE = re.compile(r"in waarde en in hoeveelheid volgens de CPA|en valeur et en quantit. suivant la CPA", re.I)
CODE = re.compile(r"\d{2,8}[A-Z]?")


def lines(words, tol=2.5):
    out = []
    for w in sorted(words, key=lambda w: ((w[2] + w[4]) / 2, w[1])):
        y = (w[2] + w[4]) / 2
        if out and abs(out[-1][0] - y) < tol: out[-1][1].append(w)
        else: out.append([y, [w]])
    return [(y, sorted(ws, key=lambda w: w[1])) for y, ws in out]


def page_items(words):
    """[(code, description, {(unit, year): value})] of one page; None when it is not a page of the table."""
    L = lines(words)
    if not TITLE.search(" ".join(w[0] for _, ws in L[:4] for w in ws)):
        return None
    head = next((i for i, (_, ws) in enumerate(L) if ws[0][0] == "Code"), None)
    if head is None:
        return None
    hdr = L[head][1]
    years = [(w[3], w[0]) for w in hdr if re.fullmatch(r"(199|200)\d", w[0])]
    unit_x = next(w[1] for w in hdr if re.match(r"Eenheid|Unit", w[0]))
    desc_x = next(w[1] for w in hdr if re.match(r"Omschr|Descr|Sp.cif|Libell", w[0]))
    items = []
    for y, ws in L[head + 1:]:
        if re.match(r"\(\d\)", ws[0][0]):
            break  # footnotes
        if ws[0][1] < desc_x - 10 and CODE.fullmatch(ws[0][0]):
            items.append({"code": ws[0][0], "desc": [], "rows": [], "page_y": y}); ws = ws[1:]
        elif re.fullmatch(r"Totaa?l", ws[0][0]) and len(ws) > 3 and re.fullmatch(r"\d+", ws[-1][0]):
            items.append({"code": "total", "desc": [], "rows": [], "page_y": y})  # last line of the table: all products
        if not items:
            continue
        it = items[-1]
        it["desc"] += [w[0] for w in ws if w[1] < unit_x - 3]
        unit = " ".join(w[0] for w in ws if unit_x - 3 <= w[1] and w[3] < years[0][0] - 45)
        cells = collections.defaultdict(str)
        for w in ws:
            if w[3] >= years[0][0] - 45 and w[1] > unit_x + 12 and re.fullmatch(r"\d+", w[0]):
                # a column's figures end right of its year: each group of digits belongs to the first column ending after it
                col = min((x, yr) for x, yr in years + [(1e9, None)] if w[3] <= x + 22)[1]
                cells[col] += w[0]
        if unit or cells:
            it["rows"].append((unit, dict(cells)))
    return items


def unit_name(u):
    u = u.replace("€", "EUR").strip()
    if re.fullmatch(r"x\s*1\s*000\s*BEF", u): return "1000bef"
    if re.fullmatch(r"x\s*1\s*(EUR)?", u): return "eur"
    return u


def read(pdf):
    import pymupdf
    out, odd = {}, collections.Counter()
    for pg, p in enumerate(pymupdf.open(pdf), 1):
        items = page_items([(w[4], w[0], w[1], w[2], w[3]) for w in p.get_text("words")])
        for it in items or []:
            for unit, cells in it["rows"]:
                u = unit_name(unit)
                if not cells:
                    continue
                if not u or u == "-":
                    odd["figure without unit"] += 1; continue
                for yr, v in cells.items():
                    if yr is None: odd["figure outside the columns"] += 1; continue
                    k = ("value" if u in ("1000bef", "eur") else "qty", it["code"], u, yr)
                    if k in out and out[k][0] != int(v): odd["two figures for one cell"] += 1
                    out[k] = (int(v), pg, " ".join(it["desc"]))
    return out, odd


def main():
    src, build = Path(sys.argv[1]), {}
    for b in BOOKS:
        names = {"nl": f"S600.A2N_Prodcom_non-prodcom_{b}.pdf", "fr": f"S600.A2F_Prodcom_non-prodcom_{b}.pdf"}
        got = {lang: read(src / n) for lang, n in names.items()}
        nl, fr = got["nl"][0], got["fr"][0]
        same = sum(nl[k][0] == fr[k][0] for k in nl if k in fr)
        print(b, "nl", len(nl), "fr", len(fr), "in both", len(set(nl) & set(fr)), "equal", same, dict(got["nl"][1]), dict(got["fr"][1]))
        for k in sorted(set(nl) | set(fr)):
            a, c = nl.get(k), fr.get(k)
            if a and c and a[0] != c[0]:
                print("  differs", b, k, a[:2], c[:2]); continue
            x = a or c
            old = build.get(k)
            build[k] = {"table": k[0], "code": k[1], "unit": k[2], "period": k[3], "value": x[0], "method": "text", "checks": [],
                        "pdfs_agree": bool(a) + bool(c), "desc": {l: g[2] for l, g in (("nl", a), ("fr", c)) if g},
                        "provisional_value": old["value"] if old and old["value"] != x[0] else (old or {}).get("provisional_value"),
                        "sources": [(names[l], g[1]) for l, g in (("nl", a), ("fr", c)) if g]}
    json.dump(list(build.values()), open(sys.argv[2], "w", encoding="utf-8"), ensure_ascii=False)
    print(len(build), "values", collections.Counter((d["table"], d["period"]) for d in build.values()))
    print(collections.Counter(d["unit"] for d in build.values()).most_common(60))


if __name__ == "__main__":
    main()
