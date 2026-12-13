"""Consensus + arithmetic verification for fishing-ground cells (fishing.py output).

key = (table, ground, measure, period). Identities (exact within rounding) verify every participant:
  grounds: total = sum of the 15 grounds (same table, measure and period)
  months:  year = sum of its 12 months (each ground and the total)
Rules as for the other families: earlier-edition alternatives (>= 2 PDFs) are provisional; another value read by
>= 2 PDFs makes a cell contested (withheld); plausibility: implied price per kg (1.5-400 BEF/kg; 0.05-15 EUR/kg).
Published: verified, or consensus (>= 4 PDFs, >= 2 editions, agreement >= 4x disagreement).
usage: python fishing_build.py CELLS.jsonl.gz OUT.json
"""
import collections, gzip, json, re, sys

GROUNDS = ["coastal", "ns_south", "ns_midwest", "ns_mideast", "ns_north", "moray", "fladen", "channel", "bristol",
           "ireland_sw", "scotland_w", "iceland", "irish_sea", "other"]
cells = collections.defaultdict(lambda: collections.defaultdict(set))
eds, src = collections.defaultdict(dict), collections.defaultdict(set)
for line in gzip.open(sys.argv[1], "rt", encoding="utf-8"):
    r = json.loads(line)
    if r["ed"] - int(r["period"][:4]) > 16:
        continue  # no bulletin reaches back more than 16 years: an older period is a misread year
    if ("Q" in r["period"] or "-" in r["period"]) and r["ed"] - int(r["period"][:4]) > 3:
        continue  # quarters and months are only printed for recent years
    k = (r["table"], r["ground"], r["measure"], r["period"])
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
            contested.add(k)
    best[k] = v; support[k] = (len(pdfs), other, len({eds[k][p] for p in pdfs}))

num = lambda v: None if v is None else float(v)
verified = collections.defaultdict(set)
keys = set(best)
for (tb, g, me, pe) in list(keys):
    if g == "total":
        parts = [(tb, x, me, pe) for x in GROUNDS]
        t = num(best[(tb, g, me, pe)]); ps = [num(best.get(p)) for p in parts]
        if t and None not in ps and sum(1 for p in ps if p) >= 2 and abs(sum(ps) - t) <= 0.5 * len(ps):
            for k in [(tb, g, me, pe)] + parts: verified[k].add("grounds")
    if len(pe) == 4:
        mk = [(tb, g, me, f"{pe}-{m:02d}") for m in range(1, 13)]
        y = num(best[(tb, g, me, pe)]); ms = [num(best.get(m)) for m in mk]
        if y and None not in ms and sum(1 for m in ms if m) >= 2 and abs(sum(ms) - y) <= 0.5 * 12:
            for k in [(tb, g, me, pe)] + mk: verified[k].add("months")


def plausible(k):
    tb, g, me, pe = k
    q = num(best.get((tb, g, "qty_1000kg", pe)))
    v = num(best.get((tb, g, me if me != "qty_1000kg" else "value_1000bef", pe))) if me != "qty_1000kg" else None
    x = num(best[k])
    if x is None or x < 0 or x > 5e8:
        return False
    if me != "qty_1000kg" and q and q >= 20 and x:
        price = x / q if me == "value_1000bef" else x / (10 * q)
        lo, hi = (1.5, 400) if me == "value_1000bef" else (0.05, 15)
        return lo <= price <= hi
    return True


out, stat = [], collections.Counter()
for k, v in best.items():
    n, other, ne = support[k]
    if not plausible(k):
        stat["implausible"] += 1; continue
    if k in contested:
        stat["contested"] += 1; continue
    if len(k[3]) == 4 and min(eds[k].values()) - int(k[3]) > 10 and ne < 2:
        stat["old_year_single_edition"] += 1; continue  # an old year read in one edition only may be a misread year
    cons = n >= 4 and ne >= 2 and n >= 4 * other
    m = "checked" if verified[k] else ("consensus" if cons else None)
    if not m:
        stat["withheld"] += 1; continue
    stat[m] += 1
    out.append({"table": k[0], "ground": k[1], "measure": k[2], "period": k[3], "value": num(v), "method": m,
                "checks": sorted(verified[k]), "pdfs_agree": n, "pdfs_disagree": other,
                "provisional_value": num(provisional.get(k)), "sources": sorted({(p_, g_) for p_, g_, vv_ in src[k] if vv_ == best[k]}, key=lambda t: re.sub(r"[^0-9_]", "", t[0])[-7:], reverse=True)[:4]})
json.dump(out, open(sys.argv[2], "w", encoding="utf-8"))
print(len(best), "cells;", dict(stat))
print("checks:", collections.Counter(c for k in verified for c in verified[k]))
