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
import importlib.util as _iu, pathlib as _pl
_rs = _iu.spec_from_file_location("repair", _pl.Path(__file__).with_name("repair.py")); repair = _iu.module_from_spec(_rs); _rs.loader.exec_module(repair)
import collections, gzip, json, re, sys

cells = collections.defaultdict(lambda: collections.defaultdict(set))
eds, src = collections.defaultdict(dict), collections.defaultdict(set)
amb_block, amb_cl_blocks = collections.defaultdict(dict), collections.defaultdict(lambda: collections.defaultdict(set))
amb, amb_reads = collections.defaultdict(lambda: collections.defaultdict(lambda: collections.defaultdict(collections.Counter))), collections.defaultdict(list)


def in_edition_window(ed, per):
    return ed - int(per[:4]) <= 16 and not (("Q" in per or "-" in per) and ed - int(per[:4]) > 3)


_reads = [json.loads(line) for line in gzip.open(sys.argv[1], "rt", encoding="utf-8")]
blk_stat = collections.Counter()
repair.verify_blocks(_reads, lambda r, PER: (r["class"], r["measure"], PER), blk_stat)
_printed_ok = repair.verified_as_printed([r for r in _reads if in_edition_window(r['ed'], r['period'])], lambda r, PER: (r["class"], r["measure"], PER), 2)
for r in _reads:
    if r.get("alts"):  # a printed row whose label the sources leave open: placed after the cells are known
        v = "0" if r["value"] == "-" else r["value"]
        for PER in r["alts"]:
            if in_edition_window(r["ed"], PER):
                amb[r["amb"]][PER][(r["class"], r["measure"], PER)][v] += 1
        amb_reads[r["amb"]].append(r)
        blk = "|".join(r["rid"].split("|")[:3]); PER = r["period"]
        if in_edition_window(r["ed"], PER):
            amb_block[blk][(r["class"], r["measure"], PER)] = v; amb_cl_blocks[r["amb"]][PER].add(blk)
        continue
    if r["ed"] - int(r["period"][:4]) > 16:
        continue  # no bulletin reaches back more than 16 years: an older period is a misread year
    if ("Q" in r["period"] or "-" in r["period"]) and r["ed"] - int(r["period"][:4]) > 3:
        continue  # quarters and months are only printed for recent years
    k = (r["class"], r["measure"], r["period"])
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
    first = min(eds[k][p] for p in pdfs); other = 0
    for vv, p in by.items():
        if vv == v:
            continue
        if len(p) >= 2 and max(eds[k][x] for x in p) < first:
            provisional[k] = vv; continue
        other += len(p)
        if len(p) >= 2:
            contested.add(k)  # a second value read by >= 2 PDFs, not an earlier provisional figure
    best[k] = v; support[k] = (len(pdfs), other, len({int(eds[k][p]) for p in pdfs}))

# ambiguous printed rows: placed under the one candidate label that a period identity (or a contradiction with
# every other candidate) singles out; the others stay unresolved and are counted as such
_amb = {c: {L: {k: cnt.most_common(1)[0][0] for k, cnt in ks.items()} for L, ks in labs.items()} for c, labs in amb.items()}
_placed = repair.place_ambiguous(_amb, best, 2, amb_block, amb_cl_blocks, repair.ambiguous_within_pdf([r for r in _reads if in_edition_window(r['ed'], r['period'])], lambda r, PER: (r["class"], r["measure"], PER), 2))
amb_stat = collections.Counter()
for c, L in _placed.items():
    amb_stat["placed" if L else "unresolved"] += 1
    if not L: continue
    for r in amb_reads[c]:
        PER = L; k = (r["class"], r["measure"], PER); v = "0" if r["value"] == "-" else r["value"]
        cells[k][v].add(r["pdf"]); eds[k][r["pdf"]] = r.get("edt", r["ed"]); src[k].add((r["pdf"], r["page"], v))
        prev = best.get(k)
        nb, _ = choose(cells[k], eds[k]); best[k] = nb; by = cells[k]  # the placed row joins the cell's readings
        support[k] = (len(by[nb]), sum(len(p) for x, p in by.items() if x != nb), len({int(eds[k][p]) for p in by[nb]}))
        if prev is not None and prev != nb and max(eds[k][p] for p in by[prev]) < min(eds[k][p] for p in by[nb]):
            provisional[k] = prev


num = lambda v: None if v is None else float(v)
verified = collections.defaultdict(set)
REP = repair.Repairer(best, cells, support, eds, contested)


def mark(keys, name):
    for k in keys: verified[k].add(name)


periods = {k[2] for k in best}
QTY = {("ordinary", "milk_1000l"), ("AA", "milk_1000l"), ("A", "milk_1000l"), ("total", "milk_1000l"),
       ("skimmed", "milk_1000l"), ("cream", "cream_1000kg"), ("cream", "cream_1000l")}
for pe in periods:
    # volume sum, with and without class A
    for classes in (("ordinary", "AA", "A"), ("ordinary", "AA")):
        tk = ("total", "milk_1000l", pe); parts = [(c, "milk_1000l", pe) for c in classes]
        REP.additive(tk, parts)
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
            REP.additive(yk, mk)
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


repair.drop_period_copies(best, cells, support, eds, verified, 2, blk_stat)
for k, v in best.items():
    if (k, v) in _printed_ok and not verified[k]:
        verified[k].add("as_printed"); blk_stat["checked_within_one_edition"] += 1
out, stat = [], collections.Counter()
for k, v in best.items():
    x = num(v); n, other, ne = support[k]
    if not plausible(k, x):
        stat["implausible"] += 1; continue
    if k in contested and not (verified[k] or (n >= 4 * other and ne >= 2)):
        stat["contested"] += 1; continue  # unresolved: neither an identity nor a 4x majority across editions settles it
    if k in contested: stat["contested_resolved"] += 1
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
print(len(best), "cells;", dict(stat), "| identity-guided re-reads:", len(REP.changed), "| ambiguous rows:", dict(amb_stat), "| blocks:", dict(blk_stat))
print("checks:", collections.Counter(c for k in verified for c in verified[k]))
