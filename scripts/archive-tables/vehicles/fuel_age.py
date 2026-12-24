"""Vehicles on the road by fuel and by age, from the summary tables 1B (bis), (ter) and (quater) at the front of S740.A5, 1981-2005.

Each table repeats earlier years, so a figure is printed in up to nine volumes and in two languages. Step 1 collects every reading of a figure.
usage: python fuel_age.py WORDS_DIR PDF_DIR OUT.json
"""
import collections, glob, gzip, json, re, statistics, sys

FUELS = [("petrol", r"^ess?en|benz"), ("diesel", r"dies"), ("lpg", r"^ga[zs]\b|^lpg|^sa2"), ("electric", r"lectr|lektr"), ("unknown", r"^non|^niet|pr.cis|bepaald|andere"), ("trade_plates", r"marchand|handel"), ("test_plates", r"essai|proef"), ("all", r"^tota|^alg")]
FIX = str.maketrans("uUyY#gqsSoOQDilIL|]!", "4444499550000111111 ".replace(" ", "1"))


def number(t):
    """the digits of a word, or None; letters that OCR writes for digits are turned back"""
    t = re.sub(r"^[^\w#]+|[^\w#]+$", "", t)
    if not t or len(t) > 9: return None
    if re.search(r"\d", t) or re.fullmatch(r"[uUgyosSOlI#]{1,3}", t): t = t.translate(FIX)
    t = re.sub(r"[.'`]", "", t); return t if re.fullmatch(r"\d+", t) else None


def rows(page):
    """words of the page in lines; a line follows the slope of the page"""
    W = sorted(page["words"], key=lambda w: w[1]); L = []
    for w in W:
        c = (w[2] + w[4]) / 2; best = None
        for l in L:
            q = l[-1]; d = abs((q[2] + q[4]) / 2 - c)
            if d < page["h"] * .0035 and (best is None or d < best[0]): best = (d, l)
        if best: best[1].append(w)
        else: L.append([w])
    return sorted(L, key=lambda l: statistics.mean((w[2] + w[4]) / 2 for w in l))


def numbers(line, char):
    """[(right edge, digits)]: groups one space apart are one number"""
    out = []
    for w in line:
        n = number(w[0])
        if n is None: out.append(None); continue
        if out and out[-1] and w[1] - out[-1][0] < char * 1.75 and len(n) == 3 and len(out[-1][1]) < 7: out[-1] = (w[3], out[-1][1] + n)
        else: out.append((w[3], n))
    return [x for x in out if x]


def charwidth(page): return statistics.median((w[3] - w[1]) / len(w[0]) for w in page["words"] if len(w[0]) > 2)


def edges(R, k, w):
    full = [r for r in R if len(r) == k]
    if len(full) < 4: return None
    return [statistics.median(r[j][0] for r in full) for j in range(k)]


def place(r, E, char):
    """numbers to columns by their right edge"""
    out = {}
    for x, n in r:
        j = min(range(len(E)), key=lambda j: abs(E[j] - x))
        if abs(E[j] - x) < char * 2.5: out[j] = None if j in out else n
    return {j: int(n) for j, n in out.items() if n}


def fuel_page(page, last, engine):
    """{(fuel, year): {column: figure}}: the lines are matched to the expected fuels and years in order"""
    char = charwidth(page); w = page["w"]; L = []
    for l in rows(page):
        yi = next((i for i, x in enumerate(l) if x[1] < w * .5 and re.search(r"[1l2][\dO]{3}$", re.sub(r"\W+$", "", x[0])) and len(re.sub(r"\W", "", x[0])) == 4), None)
        if yi is None: continue
        r = numbers(l[yi + 1:], char)
        if r: L.append((re.sub(r"\W+$", "", l[yi][0])[-4:].replace("l", "1").replace("O", "0"), " ".join(x[0] for x in l[:yi]).lower().strip(" :.?-_|"), r))
    E = edges([r for _, _, r in L], 8, w)
    if not E: return None
    best = None
    for n in range(4, 14):
        Y = [y for y in range(last, last - 40, -1) if not (engine and y == 1980)][:n][::-1]
        for F in ([0, 1, 2, 3, 4, 7], [0, 1, 2, 3, 4, 5, 6, 7]):
            T = [(f, y) for f in F for y in Y]; m, k = len(L), len(T)
            S = [[0] * (k + 1) for _ in range(m + 1)]; B = {}
            for i in range(1, m + 1):
                yy, lab, _ = L[i - 1]
                for j in range(1, k + 1):
                    f, y = T[j - 1]; s = sum(a == b for a, b in zip(yy, str(y))) - 2.5
                    if lab and re.search(FUELS[f][1], lab): s += 3 if y == Y[0] else 0
                    S[i][j], B[i, j] = max((S[i - 1][j - 1] + s, 0), (S[i - 1][j] - .3, 1), (S[i][j - 1] - .6, 2))
            if best is None or S[m][k] > best[0]: best = (S[m][k], T, dict(B), n, len(F))
    score, T, B, n, nf = best; i, j = len(L), len(T); out = {}
    while i and j:
        b = B[i, j]
        if b == 0: f, y = T[j - 1]; out[FUELS[f][0], y] = place(L[i - 1][2], E, char); i -= 1; j -= 1
        elif b == 1: i -= 1
        else: j -= 1
    return out, n, nf, round(score / len(T), 2)


def age_page(page, k):
    """{(age, column): count}; 0-17 years, unknown, all. The share next to each count stands at another right edge."""
    char = charwidth(page); L = []
    for l in rows(page):
        text = " ".join(x[0] for x in l); last = max((i for i, x in enumerate(l) if re.search(r"(?i)[a-zà-ÿ]{3}|^of$|^ou$", x[0]) and x[1] < page["w"] * .4), default=-1); a = None
        if re.search(r"(?i)^\W*t\w?ta+l", text): a = "all"
        elif re.search(r"(?i)d.termin|bepaald", text): a = "unknown"
        elif re.search(r"(?i)t.te de col|kolom", text): a = 0
        elif m := re.search(r"(?i)(\d+)\W*(?:ann|jaar)", text): a = int(m[1])
        r = numbers([x if not re.search(r"\d[.,]\d\D*$|^\(", x[0]) else ["%", *x[1:]] for x in l[last + 1:]], char)
        if r: L.append((a, r))
    X = sorted(x for _, r in L for x, n in r for _ in n); C = []
    for x in X:
        if C and x - C[-1][-1] < char * 1.3: C[-1].append(x)
        else: C.append([x])
    E = [statistics.median(c) for c in sorted(sorted(C, key=len)[-k:])]; T = [*range(18), "unknown", "all"]; m = len(L); n = len(T)
    S = [[0] * (n + 1) for _ in range(m + 1)]; B = {}
    for i in range(1, m + 1):
        a, r = L[i - 1]; full = len(place(r, E, char))
        for j in range(1, n + 1):
            t = T[j - 1]; s = (4 if a == t else 1 if a is None else -1) + full / k - 1
            S[i][j], B[i, j] = max((S[i - 1][j - 1] + s, 0), (S[i - 1][j], 1), (S[i][j - 1], 2))
    i, j, out = m, n, {}
    while i and j:
        b = B[i, j]
        if b == 0:
            for c, v in place(L[i - 1][1], E, char).items(): out[T[j - 1], c] = v
            i -= 1; j -= 1
        elif b == 1: i -= 1
        else: j -= 1
    return out


def age_years(pages):
    """the reference years above the columns, by the seven pages of a volume together"""
    seen = collections.Counter()
    for p in pages:
        D = tuple(m[1] for l in rows(p) for w in l if (m := re.search(r"0?1[.,]0?8[.,](\d{4})$", w[0].strip("|]! "))))
        if 5 <= len(D) <= 6: seen[D] += 1
    return seen


def main():
    words, pdfs, out = sys.argv[1:4]; fuel = collections.defaultdict(list); engine = collections.defaultdict(list); age = collections.defaultdict(list); T = ["passenger_cars", "buses_coaches", "goods_vehicles", "road_tractors", "agricultural_tractors", "special_vehicles", "motorcycles", "total"]
    for y in range(1981, 2006):
        for l in "FN":
            f = glob.glob(f"{words}/**/S740.A5{l}_*{y}.pdf.json.gz", recursive=True)[0]; P = {int(p["page"]): p for p in json.load(gzip.open(f))["pages"]}
            n = 11 if y == 1981 else 13 if y < 1986 or y in (2001, 2002) else 10 if y == 2000 else 12 if y > 2002 else 11
            for store, q, e in ((fuel, n, False), *(((engine, n + 1, True),) if 1986 <= y <= 2002 else ())):
                r = fuel_page(P[q], y, e)
                if not r: print(y, l, q, "no columns"); continue
                print(y, l, q, "years", r[1], "fuels", r[2], "fit", r[3], "rows", len(r[0]), "cells", sum(len(v) for v in r[0].values()))
                for (g, yy), v in r[0].items():
                    for j in range(8): store[f"{yy}|{g}|{j}"].append([v.get(j), y, l, q])
            if y >= 1989:
                a = 13 if y < 2000 else 12 if y == 2000 else 17 if y < 2003 else 14; Y = age_years([P[a + t] for t in range(7)]).most_common(1)[0][0]; n = []
                for t in range(7):
                    r = age_page(P[a + t], len(Y)); n.append(len(r))
                    for g in [*range(18), "unknown", "all"]:
                        for c, yy in enumerate(Y): age[f"{yy}|{T[t]}|{g}"].append([r.get((g, c)), y, l, a + t])
                print(y, l, "ages at", *Y, "cells per type", n)
    json.dump({"fuel": fuel, "engine": engine, "age": age}, open(out, "w"))


if __name__ == "__main__":
    main()
