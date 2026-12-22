"""Settle every figure of the municipality tables from all readings (Dutch and French volume, several OCR passes).

A row is accepted when one combination of actual readings adds up to the printed total and no rival combination has as much
support. Arrondissement totals are settled the same way and then compared with the sum of their municipalities.
usage: python build_stock.py ROWS.json OUT.json
"""
import collections, itertools, json, re, sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).parent))
from read_stock import ARR, ARRN, COLS, FORMER, NAMES, fold
import difflib

PREFIX = lambda c: "11" if c.startswith("former") else c[:2]
ALL = sorted({c for v in NAMES.values() for c in v})
PROV = {"Antwerpen|Anvers": "10000", "Brabant": "20000", "Vlaams Brabant|Brabant Flamand": "20001", "Waals Brabant|Brabant Wallon": "20002", "Brussels Hoofdstedelijk Gewest|Region de Bruxelles-Capitale": "04000",
        "West-Vlaanderen|Flandre Occidentale": "30000", "Oost-Vlaanderen|Flandre Orientale": "40000", "Henegouwen|Hainaut": "50000", "Luik|Liege": "60000",
        "Limburg|Limbourg": "70000", "Luxemburg|Luxembourg": "80000", "Namen|Namur": "90000", "Het Rijk|Le Royaume": "01000", "Vlaams Gewest|Region Flamande": "02000", "Waals Gewest|Region Wallonne": "03000"}
PROVN = {fold(n): c for k, c in PROV.items() for n in k.split("|")}


def close(f, table, cut=.8):
    if f in table: return table[f]
    k = difflib.get_close_matches(f, list(table), 1, cut)
    return table[k[0]] if k else None


def label_rows(d):
    """(code, page, relative y, values) for every row of one reading of one volume."""
    out = []; arr = None; summary = False
    for p in d["pages"]:
        R = p["rows"]
        named = [x for x in R if x["m"]]
        if sum(x["m"][0][0] >= .9 for x in named) < 3 and not any(re.search(r"(?i)rijk|royaume", x["label"]) for x in R): continue
        # arrondissement around each row: majority prefix of the best matches of the nearest rows
        sure = [(i, PREFIX(x["m"][0][1])) for i, x in enumerate(R) if x["m"] and x["m"][0][0] >= .9 and len({c for s, c in x["m"] if s == x["m"][0][0]}) == 1]
        for i, x in enumerate(R):
            lab, v = x["label"], x["v"]; f = fold(lab)
            y = x["y"] / p["h"]
            if re.search(r"(?i)samenv|r[ée]cap|r[ée]sum", lab): summary = True; continue
            h = re.match(r"(?i)\W*arr\w*\W+(.*)", lab)
            if h:
                a = close(fold(h[1]), ARRN)
                if not any(v): arr = a or arr; summary = False; continue
                if a: out.append((f"arr:{a}", p["page"], y, v)); continue
            if not any(v): continue
            m = re.match(r"(?i)\W*(?:prov\w*|waarvan|dont)\W+(.*)", lab)
            c = close(fold(m[1]), PROVN) if m else (PROVN.get(f) if re.search(r"(?i)rijk|royaume|gewest|r[ée]gion", lab) else None)
            if re.match(r"(?i)\W*tota+[a-z]*", lab):
                if re.search(r"(?i)prov|gew|r[ée]g", lab) or summary:
                    summary = False
                    if arr: out.append((f"provof:{arr}", p["page"], y, v))
                else:
                    near = [q for j, q in sure if i - 6 <= j < i]
                    a = collections.Counter(near).most_common(1)[0][0] if near else arr
                    if a: out.append((f"arr:{a}", p["page"], y, v)); arr = a
                continue
            if c: out.append((c, p["page"], y, v)); continue
            if summary:
                a = close(f, ARRN)
                if a: out.append((f"arr:{a}", p["page"], y, v))
                continue
            # a list of arrondissement names without a heading (1977) is the summary, not the towns of the same name
            if f in ARRN and len({close(fold(R[j]["label"]), ARRN, .9) for j in range(max(0, i - 2), min(len(R), i + 3)) if j != i} - {None, ARRN[f]}) >= 2:
                out.append((f"arr:{ARRN[f]}", p["page"], y, v)); continue
            if not x["m"]: continue
            near = collections.Counter(q for j, q in sure if abs(j - i) <= 5 and j != i)
            ctx = near.most_common(1)[0][0] if near else arr
            s, code = max(x["m"], key=lambda t: t[0] + (.25 if PREFIX(t[1]) in near or PREFIX(t[1]) == ctx else 0))
            if s < .8 and PREFIX(code) not in near: continue
            if near and PREFIX(code) not in near and s < 1: continue
            out.append((code, p["page"], y, v))
    return out


def settle(reads):
    """reads: [(source, values)] -> (values, votes, number of PDFs whose own row adds up) or None"""
    cand = [collections.Counter() for _ in COLS]
    for _, v in reads:
        for i, x in enumerate(v):
            if x is not None and x < 10_000_000: cand[i][x] += 1
    whole = collections.defaultdict(set)
    for src, v in reads:
        if None not in v and v[7] and sum(v[:7]) == v[7]: whole[tuple(v)].add(src)
    if any(not c for c in cand): return None
    opts = [c.most_common(4) for c in cand]
    best = []
    totals = dict(cand[7])
    for combo in itertools.product(*opts[:7]):
        t = sum(x for x, _ in combo)
        if t in totals and t: best.append((sum(n for _, n in combo) + totals[t], tuple(x for x, _ in combo) + (t,)))
    if not best: return None
    best.sort(reverse=True)
    if len(best) > 1 and best[1][0] >= best[0][0] - (0 if len(whole.get(best[0][1], ())) else 1): return None
    v = best[0][1]
    pdfs = {s for s, r in reads if sum(a == b for a, b in zip(r, v)) >= 7}
    return list(v), best[0][0], sorted({p for p, _ in whole.get(v, ())}), len({s[0] for s in pdfs})


def main():
    D = json.load(open(sys.argv[1], encoding="utf-8")); by = collections.defaultdict(lambda: collections.defaultdict(list)); where = {}
    for d in D:
        seen = collections.Counter()
        for code, page, y, v in label_rows(d):
            by[d["year"]][code].append(((d["lang"], d["variant"]), v, page, d["pdf"]))
    out = []; rep = []
    for yr in sorted(by):
        S = {}
        for code, r in by[yr].items():
            s = settle([(a, v) for a, v, _, _ in r])
            if s:
                src = max(((sum(a == b for a, b in zip(v, s[0])), pdf, pg) for _, v, pg, pdf in r))
                S[code] = {"year": yr, "code": code, "v": s[0], "votes": s[1], "whole": s[2], "pdfs": s[3], "pdf": src[1], "page": src[2]}
        closed = []; colok = 0; colall = 0
        for a in ARR:
            t = S.get("arr:" + a)
            mem = [c for c in ALL if PREFIX(c) == a and (not c.startswith("former") or yr < 1983)]
            have = [c for c in mem if c in S]
            if t is None: continue
            miss = [c for c in mem if c not in S]
            diff = [t["v"][i] - sum(S[c]["v"][i] for c in have) for i in range(8)]
            t["missing"] = miss; t["diff"] = diff
            if not miss and not any(diff): closed.append(a)
            for c in have: S[c]["arr_closes"] = [d == 0 for d in diff] if not miss else None
        muni = [c for c in S if c[0] != "a" and c[0] != "p" and c in ALL]
        exp = len(ALL) - (len(FORMER) if yr >= 1983 else 0)
        rep.append((yr, f"municipalities {len(muni)}/{exp}", f"arr totals {sum('arr:'+a in S for a in ARR)}/43", f"arrondissements that close exactly {len(closed)}",
                    "variants " + ",".join(sorted({a[0] + a[1] for r in by[yr].values() for a, *_ in r}))))
        out += S.values()
    json.dump(out, open(sys.argv[2], "w", encoding="utf-8"))
    for r in rep: print(*r)


if __name__ == "__main__":
    main()
