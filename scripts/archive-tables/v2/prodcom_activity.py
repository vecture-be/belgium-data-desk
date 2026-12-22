"""Tables per industry (NACE activity of the establishment) of the annual PRODCOM books 2000, 2001, 2002 and 2003-2004 (S600.A2):
production value, employment with hours and wages, orders, coverage rate; and for the sectors outside the PRODCOM survey
(energy, slaughterhouses, dairies, recycling ...) turnover and employment. Years 1997-2004.

The PDFs carry the typeset text, so nothing is recognised from images. The Dutch and French books are read separately and have to
agree. '#' is printed for a confidential figure.
usage: python prodcom_activity.py PDF_DIR OUT.json      (needs pymupdf)
"""
import collections, json, re, sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).parent))
from prodcom_annual import BOOKS, lines

TABLES = [("production", r"^PRODCOM . (Leveringen per activiteit|Livraisons par activit)"), ("employment", r"^PRODCOM . (Tewerkstelling|Emploi)"),
          ("orders", r"^PRODCOM . (Bestellingen|Commandes)"), ("coverage", r"^PRODCOM . (Dekkingsgraad|Taux de couverture)"),
          ("turnover", r"^NON-PRODCOM . (Omzet|Chiffre)"), ("employment_other", r"^NON-PRODCOM . (Tewerkstelling|Emploi)")]
ROWS = {"employment": [("workers", r"arbeiders|ouvriers"), ("employees", r"bedienden|employ"), ("persons", r"^Tota"), ("hours", r"uren|heures"),
                       ("wages", r"lonen|[Ss]alaires")],
        "orders": [("orders_abroad", r"buitenland|tranger"), ("orders", r"^Tota")]}
ROWS["employment_other"] = ROWS["employment"]
ONE = {"production": "production_value", "coverage": "coverage_rate", "turnover": "turnover"}
CODE = re.compile(r"\d[\dA-Z](\.[\dA-Z]{1,2}[A-Z]?)?")


def read(pdf, stat):
    import pymupdf
    out, names = {}, {}
    for pg, p in enumerate(pymupdf.open(pdf), 1):
        L = lines([(w[4], w[0], w[1], w[2], w[3]) for w in p.get_text("words")])
        if len(L) < 6:
            continue
        head = " ".join(w[0] for w in L[0][1])
        table = next((t for t, rx in TABLES if re.search(rx, head)), None)
        h = next((i for i, (_, ws) in enumerate(L) if re.fullmatch(r"code|nace", ws[0][0], re.I) and sum(bool(re.fullmatch(r"(199|200)\d", w[0])) for w in ws) >= 1), None)
        if not table or h is None:
            continue
        title = " ".join(w[0] for _, ws in L[:h] for w in ws)
        money = "million BEF" if re.search(r"BEF", title) else "1000 EUR" if "€" in title else None
        years = [(w[3], w[0]) for w in L[h][1] if re.fullmatch(r"(199|200)\d", w[0])]
        desc_x = L[h][1][1][1]
        body = []
        for y, ws in L[h + 1:]:
            if re.match(r"\(\d\)$", ws[0][0]):
                break
            body.append((y, ws))
        foot = " ".join(w[0] for _, ws in L[h + 1 + len(body):] for w in ws)
        label_x = min([w[1] for _, ws in body for w in ws if re.fullmatch(r"Aantal|Nombre|Waarvan|Dont|dont|Totaal|Total", w[0]) and w[1] > desc_x + 60], default=years[0][0] - 45)
        code = None
        for y, ws in body:
            if ws[0][1] < desc_x - 4 and CODE.fullmatch(ws[0][0]):
                code = ws[0][0]; names.setdefault((table, code), []); fresh = not names[(table, code)] or names[(table, code)][0] != pg
                if fresh: names[(table, code)] = [pg, ""]
                ws = ws[1:]
            elif re.fullmatch(r"Totaa?l", ws[0][0]) and desc_x - 4 <= ws[0][1] < label_x - 5 and re.fullmatch(r"\d{1,3}", ws[-1][0]):
                code = "total"; names[(table, code)] = [pg, ""]  # last block of the table: all industries of the survey
            if code is None:
                stat["line before the first code"] += 1; continue
            figs = collections.defaultdict(str); label, text = [], []
            for w in ws:
                if w[3] > years[0][0] - 35 and re.fullmatch(r"\d{1,3}|#", w[0]) and w[1] > label_x + 5:
                    yr = next((yr for x, yr in years if w[3] <= x + 25), None)
                    if yr is None: stat["outside the columns"] += 1; continue
                    figs[yr] += w[0]
                elif w[1] >= label_x - 2: label.append(w[0])
                else: text.append(w[0])
            if text: names[(table, code)][1] = (names[(table, code)][1] + " " + " ".join(text)).strip()
            if not figs:
                continue
            lab = " ".join(label)
            m = ONE.get(table) or next((m for m, rx in ROWS[table] if re.search(rx, lab)), None)
            if m is None:
                stat[f"row without label: {table} {lab[:30]}"] += 1; continue
            unit = {"coverage_rate": "%", "workers": "persons", "employees": "persons", "persons": "persons", "hours": "hours",
                    "wages": "1000 EUR" if int(years[0][1]) >= 1999 else "1000 BEF"}.get(m, money)
            for yr, v in figs.items():
                k = ("other" if table in ("turnover", "employment_other") else "prodcom", code, m, unit, yr)
                if k in out:
                    stat["two figures for one cell"] += 1
                    if "-v" in sys.argv: print("twice", pdf.name, pg, k, out[k], v)
                out[k] = (None if "#" in v else int(v), pg)
    return out, {k: re.sub(r"^[-–]\s*", "", v[1]) for k, v in names.items()}


def main():
    src, build, stat = Path(sys.argv[1]), {}, collections.Counter()
    names = collections.defaultdict(dict)
    for b in BOOKS:
        pdf = {"nl": f"S600.A2N_Prodcom_non-prodcom_{b}.pdf", "fr": f"S600.A2F_Prodcom_non-prodcom_{b}.pdf"}
        (nl, n1), (fr, n2) = read(src / pdf["nl"], stat), read(src / pdf["fr"], stat)
        both = set(nl) & set(fr); differ = [k for k in both if nl[k][0] != fr[k][0]]
        print(b, "nl", len(nl), "fr", len(fr), "both", len(both), "differ", len(differ), differ[:8], "| only one", sorted(set(nl) ^ set(fr))[:6])
        for (t, c), x in n1.items(): names[("other" if t in ("turnover", "employment_other") else "prodcom", c)].setdefault("nl", {})[b] = x
        for (t, c), x in n2.items(): names[("other" if t in ("turnover", "employment_other") else "prodcom", c)].setdefault("fr", {})[b] = x
        for k in set(nl) | set(fr):
            if k in differ: continue
            x, old = nl.get(k) or fr.get(k), build.get(k)
            if x[0] is None: stat["confidential"] += 1
            src_ = [(pdf[l], d[k][1]) for l, d in (("nl", nl), ("fr", fr)) if k in d]
            build[k] = {"key": k, "value": x[0], "pdfs_agree": len(src_), "sources": src_, "book": b,
                        "provisional_value": old["value"] if old and old["value"] not in (None, x[0]) else (old or {}).get("provisional_value")}
    json.dump({"rows": list(build.values()), "names": [[*k, v] for k, v in names.items()]}, open(sys.argv[2], "w", encoding="utf-8"), ensure_ascii=False)
    print(len(build), "figures", dict(stat)); print(collections.Counter((k[0], k[2], k[3]) for k in build))


if __name__ == "__main__":
    main()
