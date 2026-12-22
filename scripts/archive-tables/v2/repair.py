import re
"""Identity-guided choice between alternative readings of a cell (shared by the family builds).

A cell often has several readings (a truncated '661' next to '244661', a 1/7 confusion). The majority rule picks
one; when an additive identity (total = sum of parts) then fails, the other readings are evidence too: if replacing
the reading of exactly ONE cell by one of its alternative readings makes the identity hold, and no other single
substitution does, that alternative is the printed value. Several fitting substitutions, or none: nothing changes.
"""


def num(v):
    try: return float(v)
    except (TypeError, ValueError): return None


class Repairer:
    def __init__(self, best, cells, support, eds, contested):
        self.best, self.cells, self.support, self.eds, self.contested = best, cells, support, eds, contested
        self.changed = {}
        self.locked = set()  # cells another sum already confirms: never replaced (set by the build)
        self.copies = set()  # cells whose reading also stands under another table (set by the build)

    def holds(self, vals, n_parts):
        t, ps = vals[0], vals[1:]
        return t is not None and t != 0 and None not in ps and abs(sum(ps) - t) <= 0.5 * n_parts

    def additive(self, total_key, part_keys):
        keys = [total_key] + list(part_keys)
        if any(k not in self.best for k in keys):
            return False
        vals = [num(self.best[k]) for k in keys]
        if self.holds(vals, len(part_keys)):
            return False
        fits = []
        for i, k in enumerate(keys):
            if k in self.locked:
                continue
            first_best = min(self.eds[k][p] for p in self.cells[k][self.best[k]])
            for alt in self.cells[k]:
                if alt == self.best[k]:
                    continue
                if k not in self.copies and max(self.eds[k][p] for p in self.cells[k][alt]) < first_best:
                    continue  # printed only before the chosen reading: a superseded figure, not a misread
                trial = list(vals); trial[i] = num("0" if alt == "-" else alt)
                if self.holds(trial, len(part_keys)):
                    fits.append((k, alt))
        if len(fits) != 1:
            return False
        k, alt = fits[0]
        old = self.best[k]
        self.best[k] = alt
        by = self.cells[k]
        n = len(by[alt]); other = sum(len(p) for v, p in by.items() if v != alt)
        self.support[k] = (n, other, len({int(self.eds[k][p]) for p in by[alt]}))
        self.contested.discard(k)
        self.changed[k] = (old, alt)
        return True


def subperiod_groups(key, pidx):
    """The period identities a key takes part in: year = its 4 quarters, year = its 12 months."""
    p = key[pidx]; y = p[:4]
    mk = lambda q: key[:pidx] + (q,) + key[pidx + 1:]
    out = []
    if len(p) == 4 or "Q" in p:
        out.append((mk(y), [mk(f"{y}Q{q}") for q in range(1, 5)]))
    if len(p) == 4 or "-" in p:
        out.append((mk(y), [mk(f"{y}-{m:02d}") for m in range(1, 13)]))
    return out


def place_ambiguous(amb, best, pidx, block_cells=None, cluster_blocks=None, pdf_scores=None):
    """amb: {cluster: {label: {key: value}}}. Put each ambiguous printed row where the period identities say it
    belongs. A source block is one hypothesis: all its ambiguous rows keep the labels that block printed, placed
    together (a shifted block is shifted as a whole). block_cells: {block: {key: value}}; cluster_blocks:
    {cluster: {label: {blocks}}}. A label is chosen when its best supporting block closes more identities than any
    block supporting another label, and the placement never overwrites a different established reading."""
    def closes(trial):
        n, seen = 0, set()
        for k in trial:
            for tk, parts in subperiod_groups(k, pidx):
                if (tk, tuple(parts)) in seen: continue
                seen.add((tk, tuple(parts)))
                vals = [num(trial.get(x, best.get(x))) for x in [tk] + parts]
                if None in vals or not vals[0]: continue
                if abs(sum(vals[1:]) - vals[0]) <= 0.5 * len(parts):
                    n += 1
        return n

    def conflicts(cells):
        return any(k in best and best[k] != v for k, v in cells.items())
    bscore = {}
    if block_cells:
        for b, cells in block_cells.items():
            bscore[b] = -1 if conflicts(cells) else closes(cells)
    decided = {}
    for c, by_label in amb.items():
        score = {}
        for lab, cells in by_label.items():
            inpdf = (pdf_scores or {}).get(c, {}).get(lab, 0)
            if conflicts(cells) and not inpdf:
                score[lab] = -1; continue  # a different established figure, and nothing in its own PDF backs it
            own = closes(cells)
            blk = max((bscore.get(b, 0) for b in (cluster_blocks or {}).get(c, {}).get(lab, ())), default=0)
            score[lab] = max(own, blk, (pdf_scores or {}).get(c, {}).get(lab, 0))
        ranked = sorted(score.items(), key=lambda kv: -kv[1])
        ok = ranked and ranked[0][1] >= 0 and (len(ranked) == 1 or ranked[1][1] < ranked[0][1]) and \
            (ranked[0][1] > 0 or all(v < 0 for _, v in ranked[1:]))
        decided[c] = ranked[0][0] if ok else None
    return decided


def _shift(per, d):
    return str(int(per[:4]) + d) + per[4:]


def verify_blocks(readings, keyf, stats):
    """Block self-verification of period labels (before consensus). For each printed block, its sub-period rows
    (quarters, months) with a year that was not read on the row itself are tested against the year totals the
    sources establish: year = sum of the block's own sub-periods, as labelled and with the block shifted one year
    either way. A block whose identities close only under one shift is relabelled as a whole (a lost year line
    shifts the whole block); a block whose identities close as labelled has its ambiguous rows confirmed.
    keyf(r, period) -> cell key. Mutates readings in place."""
    import collections
    yv = collections.defaultdict(lambda: collections.defaultdict(set))
    for r in readings:
        if len(r["period"]) == 4 and not r.get("alts"):
            yv[keyf(r, r["period"])][r["value"]].add(r["pdf"])
    year = {k: max(by.items(), key=lambda kv: len(kv[1]))[0] for k, by in yv.items()}
    blocks = collections.defaultdict(list)
    for r in readings:
        if len(r["period"]) > 4 and r.get("lev") != "explicit":
            blocks["|".join(r["rid"].split("|")[:3])].append(r)
    for b, rs in blocks.items():
        groups = collections.defaultdict(dict)  # (key-template of the year, year) -> {sub-period: value}
        for r in rs:
            groups[(keyf(r, "YEAR"), r["period"][:4])][r["period"]] = r["value"]
        score = {}
        for d in (0, 1, -1):
            n = 0
            for (tmpl, y), subs in groups.items():
                ny = str(int(y) + d)
                need = [f"{ny}Q{q}" for q in range(1, 5)] if any("Q" in s for s in subs) else [f"{ny}-{m:02d}" for m in range(1, 13)]
                vals = {(_shift(s, d)): v for s, v in subs.items()}
                if not all(x in vals for x in need): continue
                yk = tuple(ny if x == "YEAR" else x for x in tmpl)
                t = num(year.get(yk)); ps = [num("0" if vals[x] == "-" else vals[x]) for x in need]
                if t and None not in ps and sum(1 for p in ps if p) >= 2 and abs(sum(ps) - t) <= 0.5 * len(ps):
                    n += 1
            score[d] = n
        if score[0] > 0 and score[1] == 0 and score[-1] == 0:
            for r in rs:
                if r.get("alts"):
                    r.pop("alts"); r.pop("amb", None); r["lev"] = "block_verified"; stats["rows_confirmed_by_block"] += 1
        elif score[0] == 0 and (score[1] > 0) != (score[-1] > 0):
            d = 1 if score[1] > 0 else -1
            for r in rs:
                r["period"] = _shift(r["period"], d); r.pop("alts", None); r.pop("amb", None); r["lev"] = "block_shifted"
            stats["blocks_shifted"] += 1; stats["rows_shifted_by_block"] += len(rs)


def drop_period_copies(best, cells, support, eds, verified, pidx, stats):
    """A substantial figure that is the period-identity-verified value of another period of the same series, and
    not so verified where it also appears, was copied there by a shifted label. That cell falls back to its next
    reading; the fallback is 'checked' only if its own period identity then holds."""
    import collections
    PERIOD_CHECKS = {"quarters", "months"}
    by_series = collections.defaultdict(dict)
    for k, v in best.items():
        by_series[k[:pidx] + k[pidx + 1:]][k[pidx]] = v
    for k, v in list(best.items()):
        if len(re.sub(r"\D", "", str(v)).lstrip("0")) < 4 or verified[k] & PERIOD_CHECKS:
            continue
        tmpl = k[:pidx] + k[pidx + 1:]
        twins = [p for p, w in by_series[tmpl].items() if w == v and p != k[pidx] and len(p) == len(k[pidx])
                 and abs(int(p[:4]) - int(k[pidx][:4])) <= 1  # a shifted label moves a figure by one year at most
                 and verified[k[:pidx] + (p,) + k[pidx + 1:]] & PERIOD_CHECKS]
        if not twins:
            continue
        stats["period_copies_dropped"] += 1
        alts = sorted(((len(p), a) for a, p in cells[k].items() if a != v), reverse=True)
        verified[k] = set()
        if not alts:
            del best[k]; continue
        a = alts[0][1]; best[k] = a; by = cells[k]
        support[k] = (len(by[a]), sum(len(p) for x, p in by.items() if x != a), len({int(eds[k][p]) for p in by[a]}))
        for tk, parts in subperiod_groups(k, pidx):
            vals = [num(best.get(x)) for x in [tk] + parts]
            if None not in vals and vals[0] and abs(sum(vals[1:]) - vals[0]) <= 0.5 * len(parts):
                for x in [tk] + parts: verified[x].add("quarters" if "Q" in k[pidx] else "months")
                stats["period_copies_replaced_checked"] += 1


def verified_as_printed(readings, keyf, pidx):
    """Period identities evaluated within one PDF (one vintage): year = sum of its quarters / months as that PDF
    prints them. Revisions make cross-vintage sums fail although every edition adds up; a figure is confirmed
    when an identity closes in a PDF that prints that same figure. Returns {(key, value)}."""
    import collections
    per_pdf = collections.defaultdict(dict)
    for r in readings:
        if r.get("alts"): continue
        per_pdf[r["pdf"]][keyf(r, r["period"])] = "0" if r["value"] == "-" else r["value"]
    ok = set()
    for pdf, cells in per_pdf.items():
        seen = set()
        for k in cells:
            if len(k[pidx]) != 4: continue
            for tk, parts in subperiod_groups(k, pidx):
                if tk in seen and parts[0] in seen: continue
                vals = [num(cells.get(x)) for x in [tk] + parts]
                if None in vals or not vals[0] or sum(1 for v in vals[1:] if v) < 2: continue
                if abs(sum(vals[1:]) - vals[0]) <= 0.5 * len(parts):
                    for x in [tk] + parts: ok.add((x, cells[x]))
            seen.add(k)
    return ok


def ambiguous_within_pdf(readings, keyf, pidx):
    """For each ambiguous printed row and candidate label: in how many PDFs placing the row under that label
    closes a period identity among that PDF's own figures. Returns {cluster: {label: n}}."""
    import collections
    per_pdf = collections.defaultdict(dict)
    for r in readings:
        if not r.get("alts"):
            per_pdf[r["pdf"]][keyf(r, r["period"])] = "0" if r["value"] == "-" else r["value"]
    out = collections.defaultdict(collections.Counter)
    for r in readings:
        if not r.get("alts"): continue
        cells = per_pdf[r["pdf"]]
        for L in r["alts"]:
            k = keyf(r, L); trial = dict(cells); trial[k] = "0" if r["value"] == "-" else r["value"]
            for tk, parts in subperiod_groups(k, pidx):
                vals = [num(trial.get(x)) for x in [tk] + parts]
                if None in vals or not vals[0] or sum(1 for v in vals[1:] if v) < 2: continue
                if abs(sum(vals[1:]) - vals[0]) <= 0.5 * len(parts):
                    out[r["amb"]][L] += 1; break
    return out
