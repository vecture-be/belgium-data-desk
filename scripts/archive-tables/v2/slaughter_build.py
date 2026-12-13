"""Consensus + arithmetic verification for slaughter cells.

cell key = (table, species, measure, period, area). best = value read by most PDFs.
Verified when an exact identity holds over best values (every participant then verified):
  species: adult_cattle = steers+bulls+cows+heifers ; cattle = adult_cattle+calves
  period:  year = Q1+Q2+Q3+Q4
  area:    01000 = sum of provinces (pre-1995: 9 incl. 20000; post: 10 incl. 20001/20002 + 04000)
           02000/03000 = their provinces ; 01000 = 02000+03000+04000
Published: verified, or consensus (>=4 PDFs, >=2 editions, agreement >= 4x disagreement).
usage: python slaughter_build.py CELLS.jsonl.gz OUT.json
"""
import collections, gzip, json, sys

PROV_OLD = ["10000", "20000", "30000", "40000", "50000", "60000", "70000", "80000", "90000"]
PROV_NEW = ["10000", "20001", "20002", "30000", "40000", "50000", "60000", "70000", "80000", "90000", "04000"]
FLA = ["10000", "20001", "30000", "40000", "70000"]
WAL = ["20002", "50000", "60000", "80000", "90000"]

cells = collections.defaultdict(lambda: collections.defaultdict(set))
eds, src = collections.defaultdict(dict), collections.defaultdict(set)
for line in gzip.open(sys.argv[1], "rt", encoding="utf-8"):
    r = json.loads(line)
    k = (r["table"], r["species"], r["measure"], r["period"], r["area"])
    v = "0" if r["value"] == "-" else r["value"]
    cells[k][v].add(r["pdf"]); eds[k][r["pdf"]] = r["ed"]; src[k].add((r["pdf"], r["page"]))

best, support = {}, {}
for k, by in cells.items():
    v, pdfs = max(by.items(), key=lambda kv: (len(kv[1]), -len(kv[0])))
    other = sum(len(p) for vv, p in by.items() if vv != v)
    best[k] = v; support[k] = (len(pdfs), other, len({eds[k][p] for p in pdfs}))

def num(v):
    try: return float(v)
    except (TypeError, ValueError): return None

verified = collections.defaultdict(set)
def check(total_key, part_keys, name):
    t = num(best.get(total_key)); ps = [num(best.get(p)) for p in part_keys]
    if t is None or any(p is None for p in ps) or not t: return
    if sum(1 for p in ps if p) < 2: return
    if abs(sum(ps) - t) <= 0.5 * len(ps):
        for k in [total_key] + part_keys: verified[k].add(name)

periods = {k[3] for k in best}
for (tb, sp, me, pe, ar) in list(best):
    if sp == "adult_cattle":
        check((tb, sp, me, pe, ar), [(tb, s, me, pe, ar) for s in ("steers", "bulls", "cows", "heifers")], "species")
    if sp == "cattle":
        check((tb, sp, me, pe, ar), [(tb, s, me, pe, ar) for s in ("adult_cattle", "calves")], "species")
    if len(pe) == 4 and all(f"{pe}Q{q}" in periods for q in range(1, 5)):
        check((tb, sp, me, pe, ar), [(tb, sp, me, f"{pe}Q{q}", ar) for q in range(1, 5)], "quarters")
    if ar == "01000":
        for provs in (PROV_OLD, PROV_NEW, ["02000", "03000", "04000"]):
            if all((tb, sp, me, pe, p) in best for p in provs):
                check((tb, sp, me, pe, ar), [(tb, sp, me, pe, p) for p in provs], "areas")
    if ar in ("02000", "03000"):
        provs = FLA if ar == "02000" else WAL
        if all((tb, sp, me, pe, p) in best for p in provs):
            check((tb, sp, me, pe, ar), [(tb, sp, me, pe, p) for p in provs], "areas")

out, stat = [], collections.Counter()
for k, v in best.items():
    n, other, ne = support[k]
    cons = n >= 4 and ne >= 2 and n >= 4 * other
    if verified[k]: m = "checked"
    elif cons: m = "consensus"
    else:
        stat["withheld"] += 1; continue
    stat[m] += 1
    out.append({"table": k[0], "species": k[1], "measure": k[2], "period": k[3], "area": k[4], "value": num(v),
                "method": m, "checks": sorted(verified[k]), "pdfs_agree": n, "pdfs_disagree": other,
                "sources": sorted(src[k])[:4]})
json.dump(out, open(sys.argv[2], "w", encoding="utf-8"))
print(len(best), "cells;", dict(stat))
print("checks:", collections.Counter(c for k in verified for c in verified[k]))
