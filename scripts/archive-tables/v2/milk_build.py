"""Consensus + arithmetic verification for milk collection cells (milk.py output).

key = (class, measure, period). best = value read by most PDFs; earlier-edition alternatives with >= 2 PDFs are
provisional figures. Identities (exact within rounding) verify every participant:
  volume:  total = ordinary + AA (+ A)            (milk_1000l, per period)
  months:  year = sum of its 12 months             (milk_1000l per class, cream quantity, skimmed milk)
  fat:     total fat = volume-weighted mean of the classes' fat (same period), within half a unit of the last digit
           plus rounding of the inputs; annual fat = volume-weighted mean of the months
Gates: milk fat 3.0-4.8 % or 30-48 g/l, cream fat 25-50 %, volumes > 0.
Published: verified, or consensus (>= 4 PDFs, >= 2 editions, agreement >= 4x disagreement).
usage: python milk_build.py CELLS.jsonl.gz OUT.json
"""
import collections, gzip, json, re, sys
from semantic_checks import repeated_month_keys

cells = collections.defaultdict(lambda: collections.defaultdict(set))
eds, src = collections.defaultdict(dict), collections.defaultdict(set)
for line in gzip.open(sys.argv[1], "rt", encoding="utf-8"):
    r = json.loads(line)
    if r["ed"] - int(r["period"][:4]) > 16:
        continue  # no bulletin reaches back more than 16 years: an older period is a misread year
    if ("Q" in r["period"] or "-" in r["period"]) and r["ed"] - int(r["period"][:4]) > 3:
        continue  # quarters and months are only printed for recent years
    k = (r["class"], r["measure"], r["period"])
    v = "0" if r["value"] == "-" else r["value"]
    cells[k][v].add(r["pdf"]); eds[k][r["pdf"]] = r["ed"]; src[k].add((r["pdf"], r["page"], v))

best, support, provisional, contested = {}, {}, {}, set()
for k, by in cells.items():
    v, pdfs = max(by.items(), key=lambda kv: (len(kv[1]), -len(kv[0])))
    first = min(eds[k][p] for p in pdfs); other = 0
    for vv, p in by.items():
        if vv == v:
            continue
        if len(p) >= 2 and max(eds[k][x] for x in p) < first:
            provisional[k] = vv; continue
        other += len(p)
        if len(p) >= 2:
            contested.add(k)  # a second value read by >= 2 PDFs, not an earlier provisional figure
    best[k] = v; support[k] = (len(pdfs), other, len({eds[k][p] for p in pdfs}))

# Remove a mislabelled section before it can validate other cells.
winning_sources = {(k, v): {(p, pg) for p, pg, value in src[k] if value == v}
                   for k, v in best.items()}
for k in repeated_month_keys(best, support, winning_sources):
    best.pop(k)

num = lambda v: None if v is None else float(v)
verified = collections.defaultdict(set)


def mark(keys, name):
    for k in keys: verified[k].add(name)


periods = {k[2] for k in best}
QTY = {("ordinary", "milk_1000l"), ("AA", "milk_1000l"), ("A", "milk_1000l"), ("total", "milk_1000l"),
       ("skimmed", "milk_1000l"), ("cream", "cream_1000kg"), ("cream", "cream_1000l")}
for pe in periods:
    # volume sum, with and without class A
    for classes in (("ordinary", "AA", "A"), ("ordinary", "AA")):
        tk = ("total", "milk_1000l", pe); parts = [(c, "milk_1000l", pe) for c in classes]
        t = num(best.get(tk)); ps = [num(best.get(p)) for p in parts]
        if t and None not in ps and abs(sum(ps) - t) <= 0.5 * len(ps):
            mark([tk] + parts, "classes"); break
    # fat as volume-weighted mean
    for fm, tol in (("milk_fat_pct", .005), ("milk_fat_gl", .05)):
        for classes in (("ordinary", "AA", "A"), ("ordinary", "AA")):
            vols = [num(best.get((c, "milk_1000l", pe))) for c in classes]
            fats = [num(best.get((c, fm, pe))) for c in classes]
            tf, tv = num(best.get(("total", fm, pe))), num(best.get(("total", "milk_1000l", pe)))
            if None in vols or None in fats or not tf or not tv or abs(sum(vols) - tv) > 0.5 * len(vols):
                continue
            mean = sum(v * f for v, f in zip(vols, fats)) / sum(vols)
            if abs(mean - tf) <= tol + 1e-9:
                mark([("total", fm, pe)] + [(c, fm, pe) for c in classes], "weighted_fat"); break
    # year = 12 months
    if len(pe) == 4:
        months = [f"{pe}-{m:02d}" for m in range(1, 13)]
        for cls, me in QTY:
            yk = (cls, me, pe); mk = [(cls, me, m) for m in months]
            y = num(best.get(yk)); ms = [num(best.get(m)) for m in mk]
            if y and None not in ms and abs(sum(ms) - y) <= 0.5 * 12:
                mark([yk] + mk, "months")
        for cls in ("ordinary", "AA", "A", "total"):
            for fm, tol in (("milk_fat_pct", .005), ("milk_fat_gl", .05)):
                yk = (cls, fm, pe); vols = [num(best.get((cls, "milk_1000l", m))) for m in months]
                fats = [num(best.get((cls, fm, m))) for m in months]; yf = num(best.get(yk))
                if yf and None not in vols and None not in fats and sum(vols):
                    if abs(sum(v * f for v, f in zip(vols, fats)) / sum(vols) - yf) <= tol + 1e-9:
                        mark([yk] + [(cls, fm, m) for m in months], "weighted_fat_months")


def plausible(k, v):
    cls, me, pe = k
    if v is None: return False
    if me == "milk_fat_pct": return 3.0 <= v <= 4.8
    if me == "milk_fat_gl": return 30 <= v <= 48
    if me == "cream_fat_pct": return 25 <= v <= 50
    return v >= 0 and v < 5e7


out, stat = [], collections.Counter()
for k, v in best.items():
    x = num(v); n, other, ne = support[k]
    if not plausible(k, x):
        stat["implausible"] += 1; continue
    if k in contested:
        stat["contested"] += 1; continue
    if len(k[2]) == 4 and min(eds[k].values()) - int(k[2]) > 10 and ne < 2:
        stat["old_year_single_edition"] += 1; continue  # an old year read in one edition only may be a misread year
    cons = n >= 4 and ne >= 2 and n >= 4 * other
    m = "checked" if verified[k] else ("consensus" if cons else None)
    if not m:
        stat["withheld"] += 1; continue
    stat[m] += 1
    out.append({"table": "milk_collection", "class": k[0], "measure": k[1], "period": k[2], "area": "01000", "value": x,
                "method": m, "checks": sorted(verified[k]), "pdfs_agree": n, "pdfs_disagree": other,
                "provisional_value": num(provisional.get(k)), "sources": sorted({(p_, g_) for p_, g_, vv_ in src[k] if vv_ == best[k]}, key=lambda t: re.sub(r"[^0-9_]", "", t[0])[-7:], reverse=True)})
json.dump(out, open(sys.argv[2], "w", encoding="utf-8"))
print(len(best), "cells;", dict(stat))
print("checks:", collections.Counter(c for k in verified for c in verified[k]))
