"""Second-hand vehicles registered in Belgium, from S740.A6: by province 1994-2006 (the summary page of the volumes 2000-2006), and by
municipality, make and month, and fuel in 2005 and 2006 (the two digital volumes).

Nothing is repaired. A row of the scanned summary pages is taken only if its vehicle types make its total in exactly one way, the French and Dutch
volume must not contradict each other, and provinces must make the regions and the country. The digital tables must meet every printed total.
usage: python release_second_hand.py WORDS_DIR PDF_DIR TEXT.json OUT_DIR
"""
import collections, csv, glob, gzip, itertools, json, re, statistics, sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
import early, registrations
from makes_last import cars_by_month, check_months
from release_early import arr_name

VERSION = "2026-12-24.1"; BASE = "https://doc.statbel.fgov.be/publications/S740.A6/"
SUM = ["passenger_cars", "buses_coaches", "goods_and_special_vehicles", "road_tractors", "agricultural_tractors", "total"]
ALL = ["passenger_cars", "buses_coaches", "goods_vehicles", "road_tractors", "agricultural_tractors", "special_vehicles", "motorcycles", "total"]
MONTHS = "january february march april may june july august september october november december whole_year".split()
COUNTRY = ("country", "01000", "België", "Belgique")
AREAS = [("region", "04000", "Brussels Hoofdstedelijk Gewest", "Région de Bruxelles-Capitale", r"brux|bruss|^capitale|^gewest"), ("region", "02000", "Vlaams Gewest", "Région flamande", r"vlaams gewest|gion flamande"),
         ("region", "03000", "Waals Gewest", "Région wallonne", r"waals gewest|gion wallon"), ("province", "10000", "Antwerpen", "Anvers", r"antwerpen|anvers"), ("province", "70000", "Limburg", "Limbourg", r"limburg|limbourg"),
         ("province", "40000", "Oost-Vlaanderen", "Flandre orientale", r"oost|orientale"), ("province", "20001", "Vlaams-Brabant", "Brabant flamand", r"vlaams brabant|brabant flamand"),
         ("province", "30000", "West-Vlaanderen", "Flandre occidentale", r"west|occidentale"), ("province", "20002", "Waals-Brabant", "Brabant wallon", r"waals brabant|brabant wallon"),
         ("province", "50000", "Henegouwen", "Hainaut", r"henegouwen|hainaut"), ("province", "60000", "Luik", "Liège", r"luik|prov\W*li.ge"), ("province", "80000", "Luxemburg", "Luxembourg", r"luxem"),
         ("province", "90000", "Namen", "Namur", r"namen|namur")]
FLEMISH, WALLOON = ("10000", "70000", "40000", "20001", "30000"), ("20002", "50000", "60000", "80000", "90000")
TYPES = [r"personenauto|voiture", r"autobus", r"goederen|v.hicules pour le transport|transport de march|voertuigen voor", r"^trekkers|^tracteurs(?! *a)", r"landbouw|tracteurs *a", r"^tota"]


def splits(tokens, k):
    """every way to put the printed groups of digits together to k numbers; a later group always has three digits"""
    if k == 0: return [()] if not tokens else []
    out = []
    for n in range(1, min(3, len(tokens) - k + 1) + 1):
        if all(len(t) == 3 for t in tokens[1:n]) and len(tokens[0]) <= (3 if n > 1 else 9) and (n == 1 or tokens[0][0] != "0"):
            out += [(int("".join(tokens[:n])), *r) for r in splits(tokens[n:], k - 1)]
    return out


def lines(page):
    rows = []
    for w in sorted(page["words"], key=lambda w: w[2] + w[4]):
        c = (w[2] + w[4]) / 2
        if rows and c - rows[-1][0] < page["h"] * .005: rows[-1][1].append(w)
        else: rows.append([c, [w]])
    for _, r in rows:
        r = [w[0] for w in sorted(r, key=lambda w: w[1])]; i = next((i for i, t in enumerate(r) if re.match(r"\d", t)), len(r))
        yield " ".join(r[:i]).lower(), [re.sub(r"\D+$", "", t) for t in r[i:]]


def summary(words, D):
    """{(year, nis): (figures, pdf, page)}: table 1 of every volume, and the years of table 2 for the country"""
    PAGE = {2000: 124, 2001: 133, 2002: 140, 2003: 210, 2004: 244}; one = collections.defaultdict(list); two = collections.defaultdict(list)
    for y, n in PAGE.items():
        for f in glob.glob(f"{words}/**/S740.A6*{y}.pdf.json.gz", recursive=True):
            d = json.load(gzip.open(f)); page = next(p for p in d["pages"] if int(p["page"]) == n); second = False; W = list(range(min(y - 6, 1998) if y < 2004 else 1999, y + 1))
            for name, t in lines(page):
                if re.search(r"tab.* 2|^tab", name) and t and t[0].startswith("2"): second = True
                if not t or any(not re.fullmatch(r"\d+", x) for x in t): continue
                if not second:
                    a = "01000" if re.search(r"belgi", name) else next((a[1] for a in AREAS if re.search(a[4], name)), None)
                    s = {v for v in splits(t, 6) if sum(v[:5]) == v[5]}
                    if a and s: one[y, a].append((s, d["pdf"], n))
                else:
                    k = next((k for k in (4, 3, 5, 2, 1, 0) if re.search(TYPES[k], name)), None)
                    if k is not None:
                        for v in splits(t, len(W)): two[k].append((y, d["pdf"], dict(zip(W, v))))
    out = {}
    for key, r in one.items():
        s = set.intersection(*(x[0] for x in r)); assert len(s) == 1, (key, r); out[key] = (s.pop(), r[0][1], r[0][2], len(r))
    # country before 2000: one figure per type and year for which the types make the total; the readings of all volumes are candidates
    for y in range(1994, 2005):
        c = [collections.Counter(x for _, x in {(p, v[y]) for _, p, v in two[k] if y in v}) for k in range(6)]  # volumes that can be read so
        s = [v for v in itertools.product(*c) if sum(v[:5]) == v[5]]; s.sort(key=lambda v: -sum(c[k][x] for k, x in enumerate(v)))
        assert s, (y, c); best = [v for v in s if sum(c[k][x] for k, x in enumerate(v)) == sum(c[k][x] for k, x in enumerate(s[0]))]; assert len(best) == 1, (y, best)
        n = [c[k][x] for k, x in enumerate(best[0])]; print("table 2", y, best[0], "volumes per figure", n, "other sums", len(s) - 1)
        if y >= 2000: assert best[0] == out[y, "01000"][0], y
        else:
            src = max((v, p) for v, p, d in two[0] if y in d and v == max(2000, min(v for v, _, d in two[0] if y in d))); out[y, "01000"] = (best[0], src[1], PAGE[src[0]], min(n))
    import fitz
    for y in (2005, 2006):
        for l in "FN":
            t = fitz.open(D[l, y])[1].get_text(); num = [int(x.replace(".", "")) for x in re.findall(r"(?m)^\s*(\d{1,3}(?:\.\d{3})*)\s*$", t)]
            rows = [tuple(num[i:i + 6]) for i in range(0, 84, 6)]; order = ["01000", "04000", "02000", *FLEMISH, "03000", *WALLOON]; assert all(sum(r[:5]) == r[5] for r in rows)
            for a, r in zip(order, rows):
                assert out.setdefault((y, a), (r, Path(D[l, y]).name, 2, 2))[0] == r
            later = [num[84 + 6 * k:90 + 6 * k] for k in range(6)]
            top = max(later); later.sort(key=lambda q: q == top)  # the Dutch text of 2006 has the totals first
            for i, w in enumerate(range(y - 5, y + 1)): assert tuple(q[i] for q in later) == out[w, "01000"][0], (y, w)
    for y in range(2000, 2007):
        g = lambda *a: [sum(out[y, x][0][k] for x in a) for k in range(6)]
        assert g(*FLEMISH) == g("02000") and g(*WALLOON) == g("03000") and g("02000", "03000", "04000") == g("01000"), y
    return out


def fuel(path, new=False):
    """[(area, fuel, eight figures)] of the page on second-hand (or new) vehicles by region and fuel"""
    import fitz
    d = fitz.open(path)
    for i in range(d.page_count - 1, 0, -1):
        if re.search(r"(?i)neufs|nieuwe" if new else r"(?i)occass|tweedehands", d[i].get_text()) and re.search(r"Diesel", d[i].get_text()): break
    W = d[i].get_text("words"); L = collections.defaultdict(list); out = []
    for w in W: L[next((q for q in L if abs(q - (w[1] + w[3]) / 2) < 3), (w[1] + w[3]) / 2)].append(w)
    rows = []
    for q in sorted(L):
        r = sorted(L[q]); v = []; t = " ".join(w[4] for w in r if not re.search(r"\d", w[4]))
        k = next((k for k, p in (("petrol", r"Essence|Benzine"), ("diesel", r"Diesel"), ("lpg", r"LPG"), ("electric", r"lectri|lektri"), ("unknown", r"pr.cis|Andere"), ("all", r"Tota")) if re.search(p, t)), None)
        for w in r:
            if not re.fullmatch(r"\d+|\d{1,3}(\.\d{3})+", w[4]): continue
            if v and w[0] - v[-1][0] < 5: v[-1] = (w[2], v[-1][1] + w[4])  # the French volume of 2005 parts the thousands with a space
            else: v.append((w[2], w[4]))
        if k and (v or k != "all"): rows.append((k, [(x, int(n.replace(".", ""))) for x, n in v]))  # a fuel without figures is a row of zeros
    full = [v for k, v in rows if len(v) == 8]; edge = [statistics.median(v[k][0] for v in full) for k in range(8)]; area = iter(["02000", "03000", "04000", "01000"]); a = next(area)
    if rows[0][0] == "all": rows.append(rows.pop(0))  # the French volume of 2005 prints the total of the country on top
    for k, v in rows:
        g = [0] * 8
        for x, n in v: j = min(range(8), key=lambda j: abs(edge[j] - x)); assert abs(edge[j] - x) < 6 and not g[j]; g[j] = n
        assert sum(g[:7]) == g[7], (path, k, g); out.append((a, k, g))
        if k == "all": a = next(area, None)
    T = {(a, k): g for a, k, g in out}; assert len(T) == len(out) == 24, len(out)
    for a in ("01000", "02000", "03000", "04000"): assert [sum(T[a, k][j] for k in ("petrol", "diesel", "lpg", "electric", "unknown")) for j in range(8)] == T[a, "all"]
    for k in ("petrol", "diesel", "lpg", "electric", "unknown", "all"): assert [sum(T[a, k][j] for a in ("02000", "03000", "04000")) for j in range(8)] == T["01000", k]
    return out, i + 1


def write(out, name, head, rows, label, columns):
    """CSV with the full source address; JSON for the page: series of [label, [[year, figures, source, page]]]"""
    n = len(head)
    with open(out / f"{name}.csv", "w", newline="", encoding="utf-8") as f:
        w = csv.writer(f, lineterminator="\n"); w.writerow([*head, *columns, "source_pdf", "source_page"]); w.writerows([*r[0], *r[1], r[2], r[3]] for r in rows)
    src = sorted({r[2] for r in rows if r[2]}); series = {}
    for h, v, pdf, page in rows: series.setdefault(label(h), []).append([h[0], *v, src.index(pdf) if pdf else -1, page or 0])
    json.dump({"version": VERSION, "source_base": BASE, "sources": src, "columns": columns, "series": list(series.items())}, open(out / f"{name}.json", "w", encoding="utf-8", newline="\n"), ensure_ascii=False, separators=(",", ":"))
    print(name, len(rows), "rows", len(series), "series")


def main():
    words, pdfs, text, out = sys.argv[1], sys.argv[2], json.load(open(sys.argv[3], encoding="utf-8")), Path(sys.argv[4]); out.mkdir(parents=True, exist_ok=True)
    D = {(l, y): glob.glob(f"{pdfs}/S740.A6{l}_*{y}.pdf")[0] for l in "FN" for y in (2005, 2006)}; S = summary(words, D); early.use(registrations.after_mergers())
    place = lambda h: h[3] if h[3] == h[4] else f"{h[3]} / {h[4]}"; info = {a[1]: a[:4] for a in AREAS} | {"01000": COUNTRY}; order = ["01000", *(a[1] for a in AREAS)]
    write(out, "second-hand-by-province-1994-2006-v1", ["year", "area_type", "area_nis", "area_nl", "area_fr"], [((y, *info[a]), *S[y, a][:3]) for y in range(1994, 2007) for a in order if (y, a) in S], place, SUM)
    rows = []; made = []; fuels = []
    for y in (2005, 2006):
        a, b = (next(t["rows"] for t in text[f"{y}{l}"]["tables"] if t["title"] == "second-hand") for l in "FN"); assert a.keys() == b.keys() and len(a) == 589 and all(a[c][0] == b[c][0] for c in a)
        pdf = text[f"{y}F"]["pdf"]; tot = [sum(v[k] for v, _ in a.values()) for k in range(8)]; s = S[y, "01000"][0]
        assert [tot[0], tot[1], tot[2] + tot[5], tot[3], tot[4], tot[7] - tot[6]] == list(s), (tot, s)
        arr = collections.defaultdict(lambda: [0] * 8)
        for c, (v, page) in a.items(): assert sum(v[:7]) == v[7]; arr[c[:2]] = [p + q for p, q in zip(arr[c[:2]], v)]
        rows.append(((y, *COUNTRY, ""), tot, pdf, a["11001"][1]))
        rows += [((y, "arrondissement", *arr_name(c), ""), v, "", "") for c, v in sorted(arr.items())]
        rows += [((y, "municipality", c, *early.INFO[c][:2], arr_name(c[:2])[1]), v, pdf, page) for c, (v, page) in sorted(a.items())]
        names, h, mon, total, files, pages = cars_by_month(pdfs, y, True); bad, cols = check_months(names, h, mon, total); assert not bad and not any(cols), (y, bad, cols)
        f = lambda n: [*h[1].get(n, [0] * 6), *h[2].get(n, [0] * 7)]; vol = next(p for p in files if (p[7] == "N") == (y == 2005))  # the French volume of 2005 prints the names on other pages
        first = pages[0] if y == 2006 else 32
        made += [((y, "All makes"), [*mon, *total], vol, first), *(((y, n), f(n), vol, first) for n in names)]
        F, page = fuel(D["F", y]); assert F == fuel(D["N", y])[0]; g = next(g for q, k, g in F if (q, k) == ("01000", "all")); print(y, "fuel table minus municipalities", [p - q for p, q in zip(g, tot)])
        fuels += [((y, *info[q], k), g, pdf, page) for q, k, g in F]
    kind = {"country": "", "arrondissement": "arrondissement ", "municipality": ""}
    write(out, "second-hand-by-municipality-2005-2006-v1", ["year", "area_type", "area_nis", "area_nl", "area_fr", "arrondissement"], rows, lambda h: kind[h[1]] + place(h), ALL)
    write(out, "second-hand-cars-by-make-2005-2006-v1", ["year", "make"], made, lambda h: h[1], MONTHS)
    write(out, "second-hand-by-fuel-2005-2006-v1", ["year", "area_type", "area_nis", "area_nl", "area_fr", "fuel"], fuels, lambda h: place(h) + ", " + {"all": "all fuels", "lpg": "LPG", "unknown": "other or not stated"}.get(h[5], h[5]), ALL)


if __name__ == "__main__":
    main()
