"""Consensus + arithmetic verification for fishing-ground cells (fishing.py output).

key = (table, ground, measure, period). Identities (exact within rounding) verify every participant:
  months:  year = sum of its 12 months (each ground and the total)
  grounds: total = sum of the grounds. A ground whose cell was not read (most are dashes) is left out: the sum of the
           grounds that were read then has to reach the total by itself, which it only does when the others are empty.
Rules as for the other families: earlier-edition alternatives (>= 2 PDFs) are provisional; another value read by
>= 2 PDFs makes a cell contested (withheld); plausibility: implied price per kg (1.5-400 BEF/kg; 0.05-15 EUR/kg).
Published: verified, or consensus (>= 4 PDFs, >= 2 editions, agreement >= 4x disagreement).
usage: python fishing_build.py CELLS.jsonl.gz OUT.json
"""
import importlib.util as _iu, pathlib as _pl
_rs = _iu.spec_from_file_location("repair", _pl.Path(__file__).with_name("repair.py")); repair = _iu.module_from_spec(_rs); _rs.loader.exec_module(repair)
import collections, gzip, json, re, sys

GROUNDS = ["coastal", "ns_south", "ns_midwest", "ns_mideast", "ns_north", "moray", "fladen", "channel", "bristol",
           "ireland_sw", "scotland_w", "iceland", "irish_sea", "other", "barents"]
cells = collections.defaultdict(lambda: collections.defaultdict(set))
eds, src = collections.defaultdict(dict), collections.defaultdict(set)
amb_block, amb_cl_blocks = collections.defaultdict(dict), collections.defaultdict(lambda: collections.defaultdict(set))
amb, amb_reads = collections.defaultdict(lambda: collections.defaultdict(lambda: collections.defaultdict(collections.Counter))), collections.defaultdict(list)


def grounds_hold(total, parts):
    """total = sum of grounds, up to rounding; at least three grounds above zero, so that it is a real sum."""
    return bool(total) and sum(1 for p in parts if p) >= 3 and abs(sum(parts) - total) <= max(2, .25 * len(parts))


def in_edition_window(ed, per):
    return ed - int(per[:4]) <= 16 and not (("Q" in per or "-" in per) and ed - int(per[:4]) > 3)


_reads = [json.loads(line) for line in gzip.open(sys.argv[1], "rt", encoding="utf-8")]
blk_stat = collections.Counter()


def shifted_tables(reads):
    """Tables read with their columns shifted: their figures stand under another column in the other scans. Such a table
    adds up in itself (the shifted months still make the shifted year), so only the comparison shows it."""
    col = lambda r: (r["ground"], "qty" if r["measure"] == "qty_1000kg" else "value")
    table = lambda r: "|".join(r["rid"].split("|")[:2]) + "|" + (r.get("layout") or "")
    where = collections.defaultdict(lambda: collections.defaultdict(set))  # (period, figure) -> column -> PDFs
    for r in reads:
        if r["value"] != "-" and float(r["value"]) >= 20:
            where[(r["period"], r["value"])][col(r)].add(r["pdf"])
    good, bad = collections.Counter(), collections.Counter()
    for r in reads:
        if r["value"] == "-" or float(r["value"]) < 20:
            continue
        cols = where[(r["period"], r["value"])]
        if len(cols[col(r)] - {r["pdf"]}) >= 1:
            good[table(r)] += 1
        elif any(len(p - {r["pdf"]}) >= 2 for c, p in cols.items() if c != col(r)):
            bad[table(r)] += 1
    out = {t for t in bad if bad[t] >= 4 and bad[t] > good[t] / 2}
    return out, [r for r in reads if table(r) not in out]


_shifted, _reads = shifted_tables(_reads)
blk_stat["shifted_tables_dropped"] = len(_shifted)
print("shifted:", sorted(_shifted))
repair.verify_blocks(_reads, lambda r, PER: (r["table"], r["ground"], r["measure"], PER), blk_stat)
_printed_ok = repair.verified_as_printed([r for r in _reads if in_edition_window(r['ed'], r['period'])], lambda r, PER: (r["table"], r["ground"], r["measure"], PER), 3)
for r in _reads:
    if r.get("alts"):  # a printed row whose label the sources leave open: placed after the cells are known
        v = "0" if r["value"] == "-" else r["value"]
        for PER in r["alts"]:
            if in_edition_window(r["ed"], PER):
                amb[r["amb"]][PER][(r["table"], r["ground"], r["measure"], PER)][v] += 1
        amb_reads[r["amb"]].append(r)
        blk = "|".join(r["rid"].split("|")[:3]); PER = r["period"]
        if in_edition_window(r["ed"], PER):
            amb_block[blk][(r["table"], r["ground"], r["measure"], PER)] = v; amb_cl_blocks[r["amb"]][PER].add(blk)
        continue
    if r["ed"] - int(r["period"][:4]) > 16:
        continue  # no bulletin reaches back more than 16 years: an older period is a misread year
    if ("Q" in r["period"] or "-" in r["period"]) and r["ed"] - int(r["period"][:4]) > 3:
        continue  # quarters and months are only printed for recent years
    k = (r["table"], r["ground"], r["measure"], r["period"])
    v = "0" if r["value"] == "-" else r["value"]
    cells[k][v].add(r["pdf"]); eds[k][r["pdf"]] = r.get("edt", r["ed"]); src[k].add((r["pdf"], r["page"], v))

def fragment(a, b):
    """Is reading a the tail of reading b (leading digits lost: '975' for '4975')?"""
    return len(a) >= 3 and len(b) > len(a) and b.endswith(a)


for k, by in cells.items():  # a truncated reading is not a competing figure
    for a in [a for a in by if any(fragment(a, b) and len(by[b]) >= len(by[a]) for b in by)]:
        del by[a]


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
            contested.add(k)
    best[k] = v; support[k] = (len(pdfs), other, len({int(eds[k][p]) for p in pdfs}))

# ambiguous printed rows: placed under the one candidate label that a period identity (or a contradiction with
# every other candidate) singles out; the others stay unresolved and are counted as such
_amb = {c: {L: {k: cnt.most_common(1)[0][0] for k, cnt in ks.items()} for L, ks in labs.items()} for c, labs in amb.items()}
_placed = repair.place_ambiguous(_amb, best, 3, amb_block, amb_cl_blocks, repair.ambiguous_within_pdf([r for r in _reads if in_edition_window(r['ed'], r['period'])], lambda r, PER: (r["table"], r["ground"], r["measure"], PER), 3))
amb_stat = collections.Counter()
for c, L in _placed.items():
    amb_stat["placed" if L else "unresolved"] += 1
    if not L: continue
    for r in amb_reads[c]:
        PER = L; k = (r["table"], r["ground"], r["measure"], PER); v = "0" if r["value"] == "-" else r["value"]
        cells[k][v].add(r["pdf"]); eds[k][r["pdf"]] = r.get("edt", r["ed"]); src[k].add((r["pdf"], r["page"], v))
        prev = best.get(k)
        nb, _ = choose(cells[k], eds[k]); best[k] = nb; by = cells[k]  # the placed row joins the cell's readings
        support[k] = (len(by[nb]), sum(len(p) for x, p in by.items() if x != nb), len({int(eds[k][p]) for p in by[nb]}))
        if prev is not None and prev != nb and max(eds[k][p] for p in by[prev]) < min(eds[k][p] for p in by[nb]):
            provisional[k] = prev


num = lambda v: None if v is None else float(v)
# the same sum within one PDF: a revised total never matches the grounds of another edition, but every edition adds up
_pdf = collections.defaultdict(dict)
for k, by in cells.items():
    for v, pdfs in by.items():
        for p in pdfs: _pdf[(p, k[0], k[2], k[3])][k[1]] = v
_sum_in_pdf = collections.defaultdict(set)  # (cell, value) -> PDFs in which the sum closes with it
for (p, tb, me, pe), g in _pdf.items():
    if "total" in g and grounds_hold(float(g["total"]), [float(v) for x, v in g.items() if x != "total"]):
        for x, v in g.items(): _sum_in_pdf[((tb, x, me, pe), v)].add(p)
grounds_stat = collections.Counter()


def confirmed():
    """Cells whose present reading takes part in a sum that holds (year = months, or total = grounds)."""
    ok = {k for k, v in best.items() if _sum_in_pdf.get((k, v)) and num(v)}
    for (tb, g, me, pe) in best:
        ids = []
        if len(pe) == 4:
            mk = [(tb, g, me, f"{pe}-{m:02d}") for m in range(1, 13)]
            if all(m in best for m in mk) and num(best[(tb, g, me, pe)]) and sum(1 for m in mk if num(best[m])) >= 2 \
                    and abs(sum(num(best[m]) for m in mk) - num(best[(tb, g, me, pe)])) <= 0.5 * 12:
                ids.append(mk)
        if g == "total":
            pk = [(tb, x, me, pe) for x in GROUNDS if (tb, x, me, pe) in best]
            if grounds_hold(num(best[(tb, g, me, pe)]), [num(best[k]) for k in pk]):
                ids.append(pk)
        for ks in ids: ok.update([(tb, g, me, pe)] + ks)
    return ok


_ok = confirmed()
for k, by in cells.items():  # a reading that adds up with the rest of its page beats a more frequent one that never does
    fits = {v: _sum_in_pdf[(k, v)] for v in by if _sum_in_pdf.get((k, v))}
    if k in _ok or not fits or best[k] in fits:
        continue
    v = max(fits, key=lambda v: (max(eds[k][p] for p in fits[v]), len(by[v])))
    if float(v) == 0 or abs(float(v) - float(best[k])) <= 4 or (len(fits) > 1 and len(fits[v]) < 2):
        continue
    grounds_stat["reading_chosen_by_sum"] += 1
    best[k] = v; support[k] = (len(by[v]), sum(len(p) for x, p in by.items() if x != v), len({int(eds[k][p]) for p in by[v]}))
    contested.discard(k); provisional.pop(k, None)
verified = collections.defaultdict(set)
keys = set(best)
REP = repair.Repairer(best, cells, support, eds, contested)
REP.locked = confirmed()
for (tb, g, me, pe) in list(keys):
    if len(pe) == 4:
        mk = [(tb, g, me, f"{pe}-{m:02d}") for m in range(1, 13)]
        REP.additive((tb, g, me, pe), mk)
        y = num(best[(tb, g, me, pe)]); ms = [num(best.get(m)) for m in mk]
        if y and None not in ms and sum(1 for m in ms if m) >= 2 and abs(sum(ms) - y) <= 0.5 * 12:
            for k in [(tb, g, me, pe)] + mk: verified[k].add("months")


totals = [k for k in best if k[1] == "total"]
REP.locked = confirmed()
for (tb, g, me, pe) in totals:
    pk = [(tb, x, me, pe) for x in GROUNDS if (tb, x, me, pe) in best]
    REP.additive((tb, g, me, pe), pk)
for (tb, g, me, pe) in totals:
    # the sum fails, and holds once exactly one ground is left out that far fewer scans show than the total: those few
    # scans put a figure in a column that is empty
    tk, pk = (tb, g, me, pe), [(tb, x, me, pe) for x in GROUNDS if (tb, x, me, pe) in best]
    vals = {k: num(best[k]) for k in pk}
    if not grounds_hold(num(best[tk]), list(vals.values())):
        odd = [k for k in pk if vals[k] > 2 and grounds_hold(num(best[tk]), [v for x, v in vals.items() if x != k])]
        if len(odd) == 1 and 3 * support[odd[0]][0] <= support[tk][0]:
            grounds_stat["stray_figure_dropped"] += 1; del best[odd[0]]
for (tb, g, me, pe) in totals:
    tk, pk = (tb, g, me, pe), [(tb, x, me, pe) for x in GROUNDS if (tb, x, me, pe) in best]
    if grounds_hold(num(best[tk]), [num(best[k]) for k in pk]):
        for k in [tk] + pk:  # a figure as small as the rounding margin is not confirmed by the sum
            if num(best[k]) == 0 or num(best[k]) >= 10: verified[k].add("grounds")
for k, v in best.items():
    if _sum_in_pdf.get((k, v)) and (num(v) == 0 or num(v) >= 10): verified[k].add("grounds")
for (tb, g, me, pe) in list(keys):  # months again: a ground's year may have been repaired by the sum of grounds
    if len(pe) == 4 and (tb, g, me, pe) in best:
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


repair.drop_period_copies(best, cells, support, eds, verified, 3, blk_stat)
for k, v in best.items():
    if (k, v) in _printed_ok and not verified[k]:
        verified[k].add("as_printed"); blk_stat["checked_within_one_edition"] += 1
out, stat = [], collections.Counter()
for k, v in best.items():
    n, other, ne = support[k]
    if not plausible(k):
        stat["implausible"] += 1; continue
    if k in contested and not (verified[k] or (n >= 4 * other and ne >= 2)):
        stat["contested"] += 1; continue  # unresolved: neither an identity nor a 4x majority across editions settles it
    if k in contested: stat["contested_resolved"] += 1
    if len(k[3]) == 4 and min(eds[k].values()) - int(k[3]) > 10 and ne < 2:
        stat["old_year_single_edition"] += 1; continue  # an old year read in one edition only may be a misread year
    cons = n >= 4 and ne >= 2 and n >= 4 * other
    m = "checked" if verified[k] else ("consensus" if cons else None)
    if not m:
        stat["withheld"] += 1; continue
    stat[m] += 1
    out.append({"table": k[0], "ground": k[1], "measure": k[2], "period": k[3], "value": num(v), "method": m,
                "checks": sorted(verified[k]), "pdfs_agree": n, "pdfs_disagree": other,
                "provisional_value": num(provisional.get(k)), "sources": sorted({(p_, g_) for p_, g_, vv_ in src[k] if vv_ == best[k]}, key=lambda t: re.sub(r"[^0-9_]", "", t[0])[-7:], reverse=True)})
json.dump(out, open(sys.argv[2], "w", encoding="utf-8"))
print(len(best), "cells;", dict(stat), "| identity-guided re-reads:", len(REP.changed), "| sum of grounds:", dict(grounds_stat), "| ambiguous rows:", dict(amb_stat), "| blocks:", dict(blk_stat))
print("checks:", collections.Counter(c for k in verified for c in verified[k]))
