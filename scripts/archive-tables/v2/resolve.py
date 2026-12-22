"""Evidence-based label resolution across redundant sources (family-agnostic).

Problem it solves: OCR may read every number right while a semantic label is wrong (period, unit, table identity).
Arithmetic identities that do not involve the label (e.g. classes = total) and repeated agreement then confirm
the wrong label. Here labels are hypotheses with graded evidence, and the archive's redundancy is used at the level
of printed rows: the same printed row recurs in later editions and in the other language edition.

Input: cell readings, each with
  rid    printed-row id (pdf|page|line)          dims  non-period key parts, e.g. ("ordinary","milk_1000l")
  period label as read                           ev    period evidence: explicit | sequence | inherited
  value  digits as read                          unit, uev  optional unit label and its evidence: token | default
  table_ev  title | content (content = table identified by structure only, accepted per block, see below)
Steps
 1. Row instances = readings grouped by rid; a row's fingerprint = {dims: value}.
 2. Rows are linked when they share >= 2 substantial values (>= 4 significant digits) at the same dims, and do not
    disagree on more than they agree. Linked rows (union-find) = one printed row seen in several sources.
 3. Period: the label is chosen from the cluster's evidence (explicit 3, sequence 2, inherited 1) after removing
    labels outside the family's observed edition-to-period window (learned from explicit labels only). Explicit
    labels that disagree with each other leave the cluster ambiguous. Every reading gets the resolved label.
 4. Unit: the same for unit labels (token 3, default 1); numbers identical under two currencies in one cluster
    cannot both be right, so the cluster takes the strongest unit.
 5. Table identity by content: a block read without a title match is kept only when >= 3 of its rows link to
    rows of title-identified blocks; then all its rows (including rows seen nowhere else) are kept.
Output: the readings with resolved labels, plus per-reading 'lev' (label evidence after resolution) and stats.
"""
import collections, re

EV = {"explicit": 3, "sequence": 2, "inherited": 1, "line": 1}
UEV = {"token": 3, "default": 1, "none": 0}


def substantial(v):
    d = re.sub(r"\D", "", str(v)).lstrip("0")
    return len(d) >= 4


def resolve(readings, family_window=None, trace=None):
    stats = collections.Counter()
    rows = collections.defaultdict(list)
    for r in readings:
        rows[r["rid"]].append(r)
    rids = list(rows)
    fp = {rid: {tuple(x["dims"]): x["value"] for x in rows[rid]} for rid in rids}
    # 1-2: link rows sharing substantial values at the same dims
    index = collections.defaultdict(list)
    for rid in rids:
        for d, v in fp[rid].items():
            if substantial(v):
                index[(d, v)].append(rid)
    parent = {rid: rid for rid in rids}

    def find(x):
        while parent[x] != x:
            parent[x] = parent[parent[x]]; x = parent[x]
        return x
    pair_hits = collections.Counter()
    for key, rs in index.items():
        if len(rs) > 60:
            continue  # a value repeated on many rows (e.g. a constant) identifies nothing
        for i in range(len(rs)):
            for j in range(i + 1, len(rs)):
                a, b = rs[i], rs[j]
                if a.split("|")[0] == b.split("|")[0] and a.split("|")[1] == b.split("|")[1]:
                    continue  # two rows of the same page are different printed rows
                pair_hits[(a, b) if a < b else (b, a)] += 1
    # strongest links first; a cluster never holds two rows of the same PDF (a printed row appears once per PDF),
    # which stops chains of coincidental matches from merging different rows
    pdfs_of = {rid: {rid.split("|")[0]} for rid in rids}
    cand = []
    for (a, b), n in pair_hits.items():
        if n < 2:
            continue
        common = [d for d in fp[a] if d in fp[b] and substantial(fp[a][d]) and substantial(fp[b][d])]
        dis = sum(1 for d in common if fp[a][d] != fp[b][d])
        if n >= 2 * dis and n * 2 >= len(common):
            cand.append((-(n - dis), a, b))
    for _, a, b in sorted(cand):
        ra, rb = find(a), find(b)
        if ra == rb or pdfs_of[ra] & pdfs_of[rb]:
            continue
        parent[ra] = rb; pdfs_of[rb] |= pdfs_of[ra]
    clusters = collections.defaultdict(list)
    for rid in rids:
        clusters[find(rid)].append(rid)
    stats["printed_rows"] = len(rids); stats["row_clusters"] = len(clusters)

    # 3: learn the edition-to-period window from explicit labels (per period kind)
    lag = collections.defaultdict(list)
    for r in readings:
        if r["ev"] == "explicit":
            k = "Q" if "Q" in r["period"] else ("M" if "-" in r["period"] else "Y")
            lag[k].append(r["ed"] - int(r["period"][:4]))
    window = {}
    for k, xs in lag.items():
        xs.sort()
        window[k] = (xs[int(.005 * (len(xs) - 1))], xs[int(.995 * (len(xs) - 1))])
    if family_window: window.update(family_window)
    stats["window"] = str(window)

    def in_window(r):
        k = "Q" if "Q" in r["period"] else ("M" if "-" in r["period"] else "Y")
        lo, hi = window.get(k, (-1, 99))
        return lo <= r["ed"] - int(r["period"][:4]) <= hi

    # table identity by content: block acceptance
    block_of = lambda rid: "|".join(rid.split("|")[:3])  # rid = pdf|page|block|line
    cluster_title = {c: any(rows[r][0].get("table_ev", "title") == "title" for r in members) for c, members in clusters.items()}
    block_links = collections.Counter()
    for c, members in clusters.items():
        if cluster_title[c]:
            for rid in members:
                if rows[rid][0].get("table_ev") == "content":
                    block_links[block_of(rid)] += 1
    out = []
    for c, members in clusters.items():
        # period label resolution
        score = collections.Counter(); sources = collections.defaultdict(set)
        for rid in members:
            r0 = rows[rid][0]
            if not in_window(r0):
                stats["label_outside_window"] += 1; continue
            score[r0["period"]] += EV.get(r0["ev"], 1); sources[r0["period"]].add(r0["ev"])
        if trace and any(trace(x) for rid in members for x in rows[rid]):
            lab = collections.defaultdict(set)
            for rid in members: lab[(rows[rid][0]["period"], rows[rid][0]["ev"])].add(rid.split("|")[0][-16:])
            print("TRACE cluster", len(members), {k: len(v) for k, v in lab.items()}, dict(score))
        if not score:
            stats["rows_no_plausible_label"] += len(members); continue
        # The year and the sub-period are separate evidence. Explicit evidence (a year line or heading) decides the
        # year; the month/quarter token is read on the row itself, so within the year the label read by most
        # independent PDFs wins. Every count is over distinct PDFs; a balanced split stays unresolved.
        pdfs_by = collections.defaultdict(set); exp_years = collections.defaultdict(set); all_years = collections.defaultdict(set)
        for rid in members:
            r0 = rows[rid][0]
            if not in_window(r0): continue
            pdf = rid.split("|")[0]
            pdfs_by[r0["period"]].add(pdf); all_years[r0["period"][:4]].add(pdf)
            if r0["ev"] == "explicit": exp_years[r0["period"][:4]].add(pdf)

        def decide(groups):
            ranked = sorted(groups.items(), key=lambda kv: -len(kv[1]))
            if len(ranked) > 1 and len(ranked[0][1]) < 2 * len(ranked[1][1]):
                return None
            return ranked[0][0]
        year = decide(exp_years) if exp_years else None
        if exp_years and year is None:
            year = decide({y: all_years[y] for y in exp_years})  # explicit years tie: all support for those years
            if year is not None: stats["rows_explicit_tie_broken_by_support"] += len(members)
        if year is None and not exp_years:
            year = decide(all_years)
        def emit_ambiguous(cands, why):
            stats[why] += len(members)
            for rid in members:
                for x in rows[rid]:
                    y = dict(x); y["alts"] = sorted(cands); y["amb"] = c; y["lev"] = "ambiguous"; out.append(y)
        if year is None:
            emit_ambiguous({p for p in pdfs_by if p[:4] in (exp_years or all_years)}, "rows_ambiguous_year"); continue
        if len(exp_years) > 1 or (len(all_years) > 1): stats["rows_year_decided_by_evidence"] += len(members)
        best = decide({p: v for p, v in pdfs_by.items() if p[:4] == year})
        if best is None:
            emit_ambiguous({p for p in pdfs_by if p[:4] == year}, "rows_ambiguous_subperiod"); continue
        lev = "explicit" if year in exp_years else ("sequence" if "sequence" in sources.get(best, ()) else "inherited")
        # unit resolution: identical digits in the same column are one printed number, so they share one unit
        # (the strongest evidence wins); different digits keep their own unit (a later edition may print the
        # same row converted to another currency)
        unit_for = {}
        cand = collections.defaultdict(collections.Counter)
        for rid in members:
            for x in rows[rid]:
                if x.get("unit_dim"):
                    cand[(tuple(x["dims"]), x["value"])][x["unit"]] += UEV.get(x.get("uev", "default"), 1)
        for key, cnt in cand.items():
            known = [(u, w) for u, w in cnt.most_common() if w > 0]
            unit_for[key] = known[0][0] if known else "value_unknown"
            if "value_unknown" in cnt and known: stats["values_unit_recovered_from_links"] += 1
            if len(cnt) > 1: stats["values_unit_conflict_resolved"] += 1
        for rid in members:
            ev0 = rows[rid][0]
            if ev0.get("table_ev") == "content" and block_links[block_of(rid)] < 3:
                stats["content_rows_unlinked"] += 1; continue
            for x in rows[rid]:
                y = dict(x)
                if y["period"] != best:
                    stats["readings_relabelled"] += 1
                y["period"] = best; y["lev"] = lev
                if x.get("unit_dim"):
                    u = unit_for[(tuple(x["dims"]), x["value"])]
                    if y["unit"] != u: stats["readings_unit_changed"] += 1
                    y["unit"] = u
                out.append(y)
    # a unit is a property of a printed column: rows of a block still without a unit take the unit its linked
    # rows established for the same column (only when that column's resolved units agree)
    col_units = collections.defaultdict(set)
    for y in out:
        if y.get("unit_dim") and y["unit"] != "value_unknown":
            col_units[(block_of(y["rid"]), tuple(y["dims"]))].add(y["unit"])
    for y in out:
        if y.get("unit_dim") and y["unit"] == "value_unknown":
            us = col_units.get((block_of(y["rid"]), tuple(y["dims"])), set())
            if len(us) == 1:
                y["unit"] = next(iter(us)); stats["values_unit_from_block_column"] += 1
    stats["readings_out"] = len(out)
    return out, stats
