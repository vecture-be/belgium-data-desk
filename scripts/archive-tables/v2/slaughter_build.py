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
import importlib.util as _iu, pathlib as _pl
_rs = _iu.spec_from_file_location("repair", _pl.Path(__file__).with_name("repair.py")); repair = _iu.module_from_spec(_rs); _rs.loader.exec_module(repair)
import collections, gzip, json, re, sys
from source_adjudications import slaughter_readings

PROV_OLD = ["10000", "20000", "30000", "40000", "50000", "60000", "70000", "80000", "90000"]
PROV_NEW = ["10000", "20001", "20002", "30000", "40000", "50000", "60000", "70000", "80000", "90000", "04000"]
FLA = ["10000", "20001", "30000", "40000", "70000"]
WAL = ["20002", "50000", "60000", "80000", "90000"]

cells = collections.defaultdict(lambda: collections.defaultdict(set))
eds, src = collections.defaultdict(dict), collections.defaultdict(set)
amb_block, amb_cl_blocks = collections.defaultdict(dict), collections.defaultdict(lambda: collections.defaultdict(set))
amb, amb_reads = collections.defaultdict(lambda: collections.defaultdict(lambda: collections.defaultdict(collections.Counter))), collections.defaultdict(list)


def in_edition_window(ed, per):
    return ed - int(per[:4]) <= 16 and not (("Q" in per or "-" in per) and ed - int(per[:4]) > 3)


_reads = slaughter_readings(json.loads(line) for line in gzip.open(sys.argv[1], "rt", encoding="utf-8"))
blk_stat = collections.Counter()
repair.verify_blocks(_reads, lambda r, PER: (r["table"], r["species"], r["measure"], PER, r["area"]), blk_stat)
_printed_ok = repair.verified_as_printed([r for r in _reads if in_edition_window(r['ed'], r['period'])], lambda r, PER: (r["table"], r["species"], r["measure"], PER, r["area"]), 3)
for r in _reads:
    if r.get("alts"):  # a printed row whose label the sources leave open: placed after the cells are known
        v = "0" if r["value"] == "-" else r["value"]
        for PER in r["alts"]:
            if in_edition_window(r["ed"], PER):
                amb[r["amb"]][PER][(r["table"], r["species"], r["measure"], PER, r["area"])][v] += 1
        amb_reads[r["amb"]].append(r)
        blk = "|".join(r["rid"].split("|")[:3]); PER = r["period"]
        if in_edition_window(r["ed"], PER):
            amb_block[blk][(r["table"], r["species"], r["measure"], PER, r["area"])] = v; amb_cl_blocks[r["amb"]][PER].add(blk)
        continue
    if r["ed"] - int(r["period"][:4]) > 16:
        continue  # no bulletin reaches back more than 16 years: an older period is a misread year
    if ("Q" in r["period"] or "-" in r["period"]) and r["ed"] - int(r["period"][:4]) > 3:
        continue  # quarters and months are only printed for recent years
    k = (r["table"], r["species"], r["measure"], r["period"], r["area"])
    v = "0" if r["value"] == "-" else r["value"]
    cells[k][v].add(r["pdf"]); eds[k][r["pdf"]] = r.get("edt", r["ed"]); src[k].add((r["pdf"], r["page"], v))

def choose(by, ek):
    """The published reading of a cell: the majority, unless a value read in >= 2 PDFs was printed only after every
    other repeated value (a revision in later issues): then the latest revision, the earlier ones provisional."""
    rep = [(vv, p) for vv, p in by.items() if len(p) >= 2]
    if len(rep) > 1:
        rep.sort(key=lambda kv: min(ek[x] for x in kv[1]))
        last = rep[-1]
        if all(max(ek[x] for x in p) < min(ek[x] for x in last[1]) for vv, p in rep[:-1]):
            return last
    return max(by.items(), key=lambda kv: (len(kv[1]), -len(kv[0])))


best, support, provisional, contested = {}, {}, {}, set()
for k, by in cells.items():
    v, pdfs = choose(by, eds[k])
    first_ed = min(eds[k][p] for p in pdfs)
    other = 0
    for vv, p in by.items():
        if vv == v:
            continue
        # a value printed only in earlier editions (>= 2 PDFs) is a superseded provisional figure, not a misreading
        if len(p) >= 2 and max(eds[k][x] for x in p) < first_ed:
            provisional[k] = vv
            continue
        other += len(p)
        if len(p) >= 2:
            contested.add(k)  # a second value read by >= 2 PDFs, not an earlier provisional figure
    best[k] = v; support[k] = (len(pdfs), other, len({int(eds[k][p]) for p in pdfs}))

# ambiguous printed rows: placed under the one candidate label that a period identity (or a contradiction with
# every other candidate) singles out; the others stay unresolved and are counted as such
_amb = {c: {L: {k: cnt.most_common(1)[0][0] for k, cnt in ks.items()} for L, ks in labs.items()} for c, labs in amb.items()}
_placed = repair.place_ambiguous(_amb, best, 3, amb_block, amb_cl_blocks, repair.ambiguous_within_pdf([r for r in _reads if in_edition_window(r['ed'], r['period'])], lambda r, PER: (r["table"], r["species"], r["measure"], PER, r["area"]), 3))
amb_stat = collections.Counter()
for c, L in _placed.items():
    amb_stat["placed" if L else "unresolved"] += 1
    if not L: continue
    for r in amb_reads[c]:
        PER = L; k = (r["table"], r["species"], r["measure"], PER, r["area"]); v = "0" if r["value"] == "-" else r["value"]
        cells[k][v].add(r["pdf"]); eds[k][r["pdf"]] = r.get("edt", r["ed"]); src[k].add((r["pdf"], r["page"], v))
        prev = best.get(k)
        nb, _ = choose(cells[k], eds[k]); best[k] = nb; by = cells[k]  # the placed row joins the cell's readings
        support[k] = (len(by[nb]), sum(len(p) for x, p in by.items() if x != nb), len({int(eds[k][p]) for p in by[nb]}))
        if prev is not None and prev != nb and max(eds[k][p] for p in by[prev]) < min(eds[k][p] for p in by[nb]):
            provisional[k] = prev


def num(v):
    try: return float(v)
    except (TypeError, ValueError): return None

verified = collections.defaultdict(set)
REP = repair.Repairer(best, cells, support, eds, contested)
def check(total_key, part_keys, name):
    REP.additive(total_key, part_keys)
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

import importlib.util, pathlib
_s = importlib.util.spec_from_file_location("sl", pathlib.Path(__file__).with_name("slaughter.py"))
sl = importlib.util.module_from_spec(_s); _s.loader.exec_module(sl)
implausible = set()
for (tb, sp, me, pe, ar), v in best.items():
    x = num(v)
    if x is None or x > 2e9:
        implausible.add((tb, sp, me, pe, ar))
    if me != "carcass_weight_kg":
        continue
    h, lw, cw = (num(best.get((tb, sp, m, pe, ar))) for m in sl.MEASURES)
    trio = [(tb, sp, m, pe, ar) for m in sl.MEASURES]
    if h and cw and h >= 20 and not sl.KG_HEAD[sp][0] * .7 <= cw / h <= sl.KG_HEAD[sp][1] * 1.3:
        implausible.update(trio)
    if lw is not None and cw and cw > lw:
        implausible.update(trio[1:])

# A quarter label is OCR-fragile (lost digit, numbered by sequence) and a whole mislabelled section still adds up
# across provinces and species. A quarterly value is only "checked" when its label is confirmed independently:
# by the year = sum of quarters identity, or by >= 2 PDFs reading the same value for that quarter.
for k in list(verified):
    if "Q" in k[3] and "quarters" not in verified[k] and support[k][0] < 2:
        verified[k] = set()

repair.drop_period_copies(best, cells, support, eds, verified, 3, blk_stat)
for k, v in best.items():
    if (k, v) in _printed_ok and not verified[k]:
        verified[k].add("as_printed"); blk_stat["checked_within_one_edition"] += 1
out, stat = [], collections.Counter()
for k, v in best.items():
    n, other, ne = support[k]
    if k in implausible:
        stat["implausible"] += 1; continue
    if k in contested and not (verified[k] or (n >= 4 * other and ne >= 2)):
        stat["contested"] += 1; continue  # unresolved: neither an identity nor a 4x majority across editions settles it
    if k in contested: stat["contested_resolved"] += 1
    if len(k[3]) == 4 and min(eds[k].values()) - int(k[3]) > 10 and ne < 2:
        stat["old_year_single_edition"] += 1; continue  # an old year read in one edition only may be a misread year
    cons = n >= 4 and ne >= 2 and n >= 4 * other
    if verified[k]: m = "checked"
    elif cons: m = "consensus"
    else:
        stat["withheld"] += 1; continue
    stat[m] += 1
    out.append({"table": k[0], "species": k[1], "measure": k[2], "period": k[3], "area": k[4], "value": num(v),
                "method": m, "checks": sorted(verified[k]), "provisional_value": num(provisional.get(k)), "pdfs_agree": n, "pdfs_disagree": other,
                "sources": sorted({(p_, g_) for p_, g_, vv_ in src[k] if vv_ == best[k]}, key=lambda t: re.sub(r"[^0-9_]", "", t[0])[-7:], reverse=True)})
json.dump(out, open(sys.argv[2], "w", encoding="utf-8"))
print(len(best), "cells;", dict(stat), "| identity-guided re-reads:", len(REP.changed), "| ambiguous rows:", dict(amb_stat), "| blocks:", dict(blk_stat))
print("checks:", collections.Counter(c for k in verified for c in verified[k]))
