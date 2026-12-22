"""Release integrity gate for digitized archive tables (slaughter, milk, fishing, PRODCOM).

The builds verify a cell when ONE exact identity holds over it. A cell can therefore be "checked" by one
identity while another identity it takes part in fails (e.g. a year checked against its provinces, but not
equal to its own four quarters). This gate runs on what a build would publish and enforces that every
identity whose participants are all published holds, and that values are physically plausible.

Order of decisions, per failing identity:
  1. vintage: substituting the earlier printing (provisional_value) of a participant makes it hold
     -> both printings are genuine (Statbel revised a figure); keep, and record the note.
  2. otherwise withhold the most suspicious participant: the one in most failing identities, then fewest
     holding identities, then consensus before checked, then fewest agreeing PDFs. When participants
     remain indistinguishable, all of them are withheld (withhold rather than guess).
  3. figures read identically by many PDFs that still do not add up (within 6 %) are contradictions in the bulletins
     themselves: kept, with a note in the manifest.
  Implausible values (e.g. 2,650 kg per cow) are withheld before identities are evaluated.
Anchors (visually adjudicated transcriptions) are never withheld; an identity they contradict
withholds the other participants.

The gate never changes a value. Everything withheld is written with its reason to a public manifest.
"""
import collections, json, math, re


def tolerance(total, parts):
    """Printed figures are rounded to the last digit: a sum of n rounded parts may differ by n/2 units.
    0.1 % covers revisions of rounding in large totals (e.g. kilograms)."""
    return max(0.5 * len(parts) + 0.5, 0.001 * abs(total))


def one_digit_apart(a, b):
    sa, sb = str(int(a)) if a == int(a) else str(a), str(int(b)) if b == int(b) else str(b)
    return len(sa) == len(sb) and len(sa) >= 3 and sum(x != y for x, y in zip(sa, sb)) == 1


def clean_provisional(build):
    """The earlier-printing column must hold earlier figures, not misreadings of the published one: an earlier reading equal to
    it, one digit away but more than 2 % different, its tail (lost or added leading digits, two numbers read as one) or more than twice as large or
    small is dropped. Returns how many were dropped."""
    n = 0
    for d in build:
        v, p = d["value"], d.get("provisional_value")
        if p is None:
            continue
        a, b = f"{v:.10g}" if v < 1e9 else str(int(v)), f"{p:.10g}" if p < 1e9 else str(int(p))
        tail = min(len(a), len(b)) >= 3 and (a.endswith(b) or b.endswith(a))
        if a == b or tail or (one_digit_apart(v, p) and abs(v - p) > .02 * v) or (v and p and max(v / p, p / v) > 2):
            d["provisional_value"] = None; n += 1
    return n


def holds(total, parts):
    return abs(sum(parts) - total) <= tolerance(total, parts)


CHANNEL_SUM = "all slaughterings = sum of channels"


def issue(cell):
    """Latest issue a value was read in, as (year, first month or issue number)."""
    out = (0, 0)
    for src in cell.get("sources") or []:
        m = re.search(r"_(\d{4})_(\d{1,2})", src[0])
        if m:
            out = max(out, (int(m.group(1)), int(m.group(2))))
    return out


class Gate:
    crosswise = False  # set where every cell takes part in two independent sums (fishing: months, and grounds)

    def __init__(self, cells, identities, anchors=()):
        """cells: {key: {"value", "provisional_value", "method", "pdfs_agree"}}
        identities: iterable of (name, total_key, [part_keys]) -- identities with an absent key are ignored."""
        self.cells, self.anchors = cells, set(anchors)
        self.ids = [(n, t, tuple(p)) for n, t, p in identities if t in cells and all(k in cells for k in p)]
        self.withheld, self.notes = {}, collections.defaultdict(list)

    def withhold(self, key, reason):
        if key in self.cells and key not in self.withheld and key not in self.anchors:
            self.withheld[key] = reason

    def _val(self, k, prov=False):
        c = self.cells[k]
        return c["provisional_value"] if prov and c.get("provisional_value") is not None else c["value"]

    def _vintage(self, name, t, ps):
        """Does the identity hold when one participant (or all) is read in its earlier printing?"""
        keys = (t,) + ps
        # a "revision" that differs from the earlier printing in exactly one digit is an OCR misreading, not a revision
        alts = [k for k in keys if self.cells[k].get("provisional_value") is not None
                and not one_digit_apart(self.cells[k]["value"], self.cells[k]["provisional_value"])]
        for choice in [[k] for k in alts] + ([alts] if len(alts) > 1 else []):
            tv = self._val(t, t in choice)
            if holds(tv, [self._val(p, p in choice) for p in ps]):
                return choice
        return None

    def _both_printed(self, n, t, ps):
        """The bulletins contradict themselves: Statbel revised some totals without revising the channels (1985, 1986, 2000),
        and a few annual figures carry a misprint repeated in every issue. Figures within 6 % of each other, each read
        identically by many PDFs (4 for the channel sum, 8 for other sums), are what is printed. Both stay, with a note."""
        tv, s, need = self._val(t), sum(self._val(p) for p in ps), 4 if n == CHANNEL_SUM else 8
        return abs(s - tv) <= .06 * tv and all((self.cells[k].get("pdfs_agree") or 0) >= need for k in (t,) + ps if self._val(k) >= .001 * tv)

    def _confirmed_crosswise(self, n, t, ps, status, by_cell):
        """Every figure of the failing sum is confirmed by a sum in the other direction, or read identically in 8 PDFs: the
        figures are read right, and the bulletin's own year and months disagree (by 6 % at most)."""
        tv, s = self._val(t), sum(self._val(p) for p in ps)
        return abs(s - tv) <= .06 * tv and all(
            (self.cells[k].get("pdfs_agree") or 0) >= 8 or any(status.get(j) == "holds" for j in by_cell[k] if self.ids[j][0] != n)
            for k in (t,) + ps if self._val(k) >= .001 * tv)

    def run(self):
        sound = {k for n, t, ps in self.ids if self._val(t) and sum(1 for p in ps if self._val(p)) >= 2
                 and holds(self._val(t), [self._val(p) for p in ps]) for k in (t,) + ps}
        for n, t, ps in self.ids:  # a total below two or more of its own parts is not that total, unless another sum confirms it
            if t in sound:
                continue
            above = [p for p in ps if self._val(p) > 1.02 * self._val(t) + 1]
            if len(above) >= 2:
                self.withhold(t, f"implausible: {self._val(t):.10g} is below {len(above)} of its own parts ({n})")
        by_cell = collections.defaultdict(list)
        for i, (n, t, ps) in enumerate(self.ids):
            for k in (t,) + ps:
                by_cell[k].append(i)
        live = set(i for i, (n, t, ps) in enumerate(self.ids) if t not in self.withheld and not any(p in self.withheld for p in ps))
        status = {}
        for i in live:
            n, t, ps = self.ids[i]
            if holds(self._val(t), [self._val(p) for p in ps]):
                status[i] = "holds"
            else:
                ch = self._vintage(n, t, ps)
                if ch:
                    status[i] = "vintage"
                    for k in ch:
                        self.notes[k].append(f"{n}: holds with the earlier printing {self.cells[k]['provisional_value']}")
                elif self._both_printed(n, t, ps):
                    status[i] = "vintage"
                    self.notes[t].append(f"{n}: the bulletins print {self._val(t):.10g} as the total and parts adding up to "
                                         f"{sum(self._val(p) for p in ps):.10g}; both are read identically in several issues")
                else:
                    status[i] = "fails"
        if self.crosswise:
            for i in [i for i, s in status.items() if s == "fails"]:
                n, t, ps = self.ids[i]
                if self._confirmed_crosswise(n, t, ps, status, by_cell):
                    status[i] = "vintage"
                    self.notes[t].append(f"{n}: the bulletins print {self._val(t):.10g} as the total and parts adding up to "
                                         f"{sum(self._val(p) for p in ps):.10g}; every figure is confirmed by another sum or by many scans")
        failing = {i for i, s in status.items() if s == "fails"}
        f = collections.Counter(); p = collections.Counter()
        for i in live:
            for k in (self.ids[i][1],) + self.ids[i][2]:
                (f if status[i] == "fails" else p)[k] += 1

        def drop(k, reason):
            self.withhold(k, reason)
            for i in by_cell[k]:
                if i in live:
                    live.discard(i)
                    for kk in (self.ids[i][1],) + self.ids[i][2]:
                        (f if status[i] == "fails" else p)[kk] -= 1
                    failing.discard(i)

        while failing:
            i = min(failing, key=lambda i: (self.ids[i][0], str(self.ids[i][1])))
            n, t, ps = self.ids[i]
            cand = [k for k in (t,) + ps if k not in self.anchors]
            if not cand:  # anchors contradict each other: cannot happen for one transcription; leave it to review
                failing.discard(i); live.discard(i); continue
            score = lambda k: (-f[k], p[k], self.cells[k].get("method") != "consensus", self.cells[k].get("pdfs_agree") or 0)
            if n == CHANNEL_SUM:
                # the total and its channels are printed in the same issues: a participant last seen in an earlier issue than
                # another one is the superseded printing
                iss = {k: issue(self.cells[k]) for k in (t,) + ps}
                stale = [k for k in cand if iss[k] < max(iss.values())]
                cand = stale or cand
            best = min(score(k) for k in cand)
            worst = [k for k in cand if n == CHANNEL_SUM and stale or score(k) == best]
            parts_txt = f"{self._val(t)} printed vs {round(sum(self._val(x) for x in ps), 3)} summed"
            for k in worst:
                drop(k, f"identity {n} fails ({parts_txt})")
        return self


def check_unique(rows, keyf, label):
    seen = {}
    for r in rows:
        k = keyf(r)
        if k in seen and seen[k] != r["value"]:
            raise ValueError(f"{label}: conflicting duplicate {k}: {seen[k]} vs {r['value']}")
        seen[k] = r["value"]


def check_edition(rows, label):
    for r in rows:
        m = re.search(r"_(\d{4})", r["sources"][0][0])
        if m and int(r["period"][:4]) > int(m.group(1)):
            raise ValueError(f"{label}: {r['period']} printed in an earlier edition {r['sources'][0]}")


def summary(gate, keyfmt):
    def kind(v):
        if v.startswith("identity "):
            return v.split(" fails")[0]
        if v.startswith("implausible: zero"):
            return "implausible: zero between two active years"
        return v.split(":")[0] if not v.startswith("page misread") else "page misread: continuation page read as a code page"
    reasons = collections.Counter(kind(v) for v in gate.withheld.values())
    return {"withheld": len(gate.withheld), "by_reason": dict(reasons.most_common()), "vintage_notes": len(gate.notes)}


def write_manifest(path, gate, row_of):
    """CSV of withheld values (as read) and their reasons; plus vintage notes kept with the published value."""
    import csv
    with open(path, "w", newline="", encoding="utf-8") as fh:
        w = csv.writer(fh)
        hdr = None
        for k, reason in sorted(gate.withheld.items(), key=lambda kv: str(kv[0])):
            row = row_of(k)
            if hdr is None:
                hdr = list(row) + ["status", "reason"]; w.writerow(hdr)
            w.writerow(list(row.values()) + ["withheld", reason])
        for k, notes in sorted(gate.notes.items(), key=lambda kv: str(kv[0])):
            if k in gate.withheld:
                continue
            row = row_of(k)
            if hdr is None:
                hdr = list(row) + ["status", "reason"]; w.writerow(hdr)
            w.writerow(list(row.values()) + ["published_source_contradiction" if any("the bulletins print" in x for x in notes)
                                             else "published_revision", "; ".join(sorted(set(notes)))])
        if hdr is None:
            w.writerow(["status", "reason"])  # nothing withheld, nothing noted


# ---------------------------------------------------------------- family rules

# Plausible average live weight per animal (kg). Wide: individual animals, not means, so small counts pass.
LIVE_KG = {"steers": (200, 1100), "bulls": (200, 1300), "cows": (250, 1000), "heifers": (180, 900),
           "adult_cattle": (220, 1100), "calves": (30, 500), "cattle": (60, 1100), "pigs": (40, 250),
           "sheep": (8, 120), "goats": (4, 110), "foals": (50, 650), "horses": (120, 1100)}
CARCASS_RATIO = (0.30, 0.90)  # carcass / live weight
SL_PROV_OLD = ["10000", "20000", "30000", "40000", "50000", "60000", "70000", "80000", "90000"]
SL_PROV_NEW = ["10000", "20001", "20002", "30000", "40000", "50000", "60000", "70000", "80000", "90000", "04000"]
SL_FLA = ["10000", "20001", "30000", "40000", "70000"]
SL_WAL = ["20002", "50000", "60000", "80000", "90000"]


def slaughter(build):
    """build rows: {table, species, measure, period, area, value, method, pdfs_agree, provisional_value, sources}"""
    K = lambda d: (d["table"], d["species"], d["measure"], d["period"], d["area"])
    check_unique(build, K, "slaughter"); check_edition(build, "slaughter")
    cells = {K(d): d for d in build}
    ids = []
    for (tb, sp, me, pe, ar) in cells:
        if len(pe) == 4:
            ids.append(("year = sum of quarters", (tb, sp, me, pe, ar), [(tb, sp, me, f"{pe}Q{q}", ar) for q in (1, 2, 3, 4)]))
        if ar == "01000":
            for prov in (SL_PROV_OLD, SL_PROV_NEW):
                ids.append(("Belgium = sum of provinces", (tb, sp, me, pe, ar), [(tb, sp, me, pe, a) for a in prov]))
            ids.append(("Belgium = sum of regions", (tb, sp, me, pe, ar), [(tb, sp, me, pe, a) for a in ("02000", "03000", "04000")]))
        if ar == "02000":
            ids.append(("Flanders = sum of provinces", (tb, sp, me, pe, ar), [(tb, sp, me, pe, a) for a in SL_FLA]))
        if ar == "03000":
            ids.append(("Wallonia = sum of provinces", (tb, sp, me, pe, ar), [(tb, sp, me, pe, a) for a in SL_WAL]))
        if tb == "total":
            chans = ("public_abattoirs", "private_abattoirs", "emergency") + (("private_shops",) if int(pe[:4]) < 2005 else ())
            ids.append((CHANNEL_SUM, (tb, sp, me, pe, ar), [(c, sp, me, pe, ar) for c in chans]))
        if sp == "adult_cattle":
            ids.append(("adult cattle = steers + bulls + cows + heifers", (tb, sp, me, pe, ar),
                        [(tb, s, me, pe, ar) for s in ("steers", "bulls", "cows", "heifers")]))
        if sp == "cattle":
            ids.append(("cattle = steers + bulls + cows + heifers + calves", (tb, sp, me, pe, ar),
                        [(tb, s, me, pe, ar) for s in ("steers", "bulls", "cows", "heifers", "calves")]))
        if sp == "all":
            ids.append(("all animals = sum of animals", (tb, sp, me, pe, ar),
                        [(tb, s, me, pe, ar) for s in ("cattle", "pigs", "sheep", "goats", "foals", "horses")]))
        if sp == "cattle":
            ids.append(("cattle = adult cattle + calves", (tb, sp, me, pe, ar), [(tb, s, me, pe, ar) for s in ("adult_cattle", "calves")]))
    g = Gate(cells, ids)
    # plausibility: per-animal live weight, carcass/live ratio
    for (tb, sp, me, pe, ar), d in cells.items():
        if me != "head" or sp not in LIVE_KG or not d["value"]:
            continue
        h = d["value"]; lo, hi = LIVE_KG[sp]
        L = cells.get((tb, sp, "live_weight_kg", pe, ar)); C = cells.get((tb, sp, "carcass_weight_kg", pe, ar))
        lv = L["value"] if L else None; cv = C["value"] if C else None
        l_ok = lv is None or lo <= lv / h <= hi
        c_ok = cv is None or lo * CARCASS_RATIO[0] <= cv / h <= hi * CARCASS_RATIO[1]
        r_ok = lv is None or cv is None or (lv and CARCASS_RATIO[0] <= cv / lv <= CARCASS_RATIO[1])
        why = lambda: f"implausible: {h:g} animals, live {lv} kg, carcass {cv} kg"
        if l_ok and c_ok and r_ok:
            continue
        if r_ok and lv is not None and cv is not None:  # weights consistent with each other: the count is wrong
            g.withhold((tb, sp, "head", pe, ar), why())
        else:
            if not l_ok: g.withhold((tb, sp, "live_weight_kg", pe, ar), why())
            if not c_ok: g.withhold((tb, sp, "carcass_weight_kg", pe, ar), why())
            if l_ok and c_ok:  # ratio off but each plausible per animal: cannot tell which weight is misread
                g.withhold((tb, sp, "live_weight_kg", pe, ar), why() + " (carcass/live ratio)")
                g.withhold((tb, sp, "carcass_weight_kg", pe, ar), why() + " (carcass/live ratio)")
    for (tb, sp, me, pe, ar), d in cells.items():
        if me == "carcass_weight_kg":
            L = cells.get((tb, sp, "live_weight_kg", pe, ar))
            if L and d["value"] > L["value"]:
                g.withhold((tb, sp, me, pe, ar), f"implausible: carcass {d['value']} kg above live weight {L['value']} kg")
    _channel_duplicates(cells, g)
    _isolated_zeros(cells, g)
    return g.run(), K


def _neighbours(cells, tb, sp, me, pe, ar):
    """The same cell two years either side (same quarter for quarters)."""
    y, q = int(pe[:4]), pe[4:]
    return [cells[k]["value"] for k in ((tb, sp, me, f"{y + dy}{q}", ar) for dy in (-2, -1, 1, 2)) if k in cells]


def _fit(v, nb):
    """How far a value sits from the median of its neighbours, as |log ratio|; None without enough neighbours."""
    nb = sorted(x for x in nb if x > 0)
    if len(nb) < 2 or v <= 0:
        return None
    m = nb[len(nb) // 2] if len(nb) % 2 else (nb[len(nb) // 2 - 1] + nb[len(nb) // 2]) / 2
    return abs(math.log(v / m))


def _own_sum(cells, k):
    """Does the cell take part in an exact sum of its own channel: year = quarters, or Belgium = provinces / regions?
    (exact up to rounding of the parts, at least two parts above zero)"""
    tb, sp, me, pe, ar = k
    y = pe[:4]
    sums = [((tb, sp, me, y, ar), [(tb, sp, me, f"{y}Q{q}", ar) for q in (1, 2, 3, 4)])]
    for tot, parts in (("01000", SL_PROV_OLD), ("01000", SL_PROV_NEW), ("01000", ["02000", "03000", "04000"]),
                       ("02000", SL_FLA), ("03000", SL_WAL)):
        if ar == tot or ar in parts:
            sums.append(((tb, sp, me, pe, tot), [(tb, sp, me, pe, a) for a in parts]))
    for t, ps in sums:
        if t in cells and all(p in cells for p in ps):
            vs = [cells[p]["value"] for p in ps]
            if sum(1 for v in vs if v) >= 2 and abs(sum(vs) - cells[t]["value"]) <= 0.5 * len(ps):
                return True
    return False


def _channel_duplicates(cells, g):
    """The same number (>= 100) under two slaughter channels for one animal type, measure, period and area.
    Two different causes, told apart by how much of the two tables is equal:
      - one printed table read, or printed, under two titles (e.g. 1993 issue: "private slachthuizen" holds the private
        slaughter shops): at least half of the comparable numbers of that animal type and year are equal. The channel whose
        own series the value fits is kept, the others are withheld; if none fits clearly, all are withheld;
      - coincidence: weights are head counts times a standard weight, so one horse weighs the same in every channel. A value
        that takes part in an exact sum of its own channel is kept; one that does not is withheld.
    'total' is excluded: it equals public abattoirs where the other channels are empty."""
    by = collections.defaultdict(dict)
    for (tb, sp, me, pe, ar), d in cells.items():
        if tb != "total" and d["value"] >= 100:
            by[(sp, me, pe, ar)][tb] = d["value"]
    same, comparable = collections.Counter(), collections.Counter()
    for (sp, me, pe, ar), vals in by.items():
        for a in vals:
            for b in vals:
                if a < b:
                    comparable[(a, b, sp, pe[:4])] += 1; same[(a, b, sp, pe[:4])] += vals[a] == vals[b]
    for (sp, me, pe, ar), vals in by.items():
        for v in set(vals.values()):
            tbs = sorted(t for t in vals if vals[t] == v)
            if len(tbs) < 2:
                continue
            pairs = [(a, b, sp, pe[:4]) for a in tbs for b in tbs if a < b]
            copy = any(same[p] >= 3 and same[p] >= .5 * comparable[p] for p in pairs)
            own = set() if copy else {tb for tb in tbs if _own_sum(cells, (tb, sp, me, pe, ar))}
            keep = set(own)
            if not own:
                fits = {tb: _fit(v, _neighbours(cells, tb, sp, me, pe, ar)) for tb in tbs}
                good = [tb for tb, f in fits.items() if f is not None and f < math.log(2)]
                if len(good) == 1 and all(f is None or f > math.log(4) for tb, f in fits.items() if tb != good[0]):
                    keep = {good[0]}
            for tb in tbs:
                if tb not in keep:
                    g.withhold((tb, sp, me, pe, ar), f"duplicate: the same number {v:.10g} stands under {', '.join(tbs)}"
                               + (f"; it belongs to {', '.join(sorted(keep))}" if keep else "; it fits neither channel's series clearly"))


def _isolated_zeros(cells, g):
    """A zero (printed '-') for one year between two years of substantial activity in the same channel and area is
    a lost or shifted entry, not a year without slaughter."""
    for (tb, sp, me, pe, ar), d in cells.items():
        if d["value"] != 0 or len(pe) != 4:
            continue
        y = int(pe)
        a, b = cells.get((tb, sp, me, str(y - 1), ar)), cells.get((tb, sp, me, str(y + 1), ar))
        floor = 50 if me == "head" else 20000
        if a and b and a["value"] >= floor and b["value"] >= floor:
            g.withhold((tb, sp, me, pe, ar), f"implausible: zero between {a['value']:g} ({y - 1}) and {b['value']:g} ({y + 1})")


MILK_QTY = ("milk_1000l",)
MILK_FAT = {"milk_fat_pct": (2.0, 6.0), "milk_fat_gl": (20.0, 60.0), "cream_fat_pct": (15.0, 75.0)}


def milk(build, anchors=()):
    K = lambda d: (d["class"], d["measure"], d["period"])
    check_unique(build, K, "milk"); check_edition(build, "milk")
    cells = {K(d): d for d in build}
    ids = []
    for (c, me, pe) in cells:
        if len(pe) == 4 and me in ("milk_1000l", "cream_1000kg", "cream_1000l"):
            ids.append((f"year = sum of months", (c, me, pe), [(c, me, f"{pe}-{m:02d}") for m in range(1, 13)]))
        if c == "total" and me == "milk_1000l":
            parts3 = [(x, me, pe) for x in ("ordinary", "AA", "A")]
            if all(k in cells for k in parts3):
                ids.append(("total = ordinary + AA + A", (c, me, pe), parts3))
            elif int(pe[:4]) >= 1982:  # class A was no longer collected from 1982 (printed "-")
                ids.append(("total = ordinary + AA", (c, me, pe), [(x, me, pe) for x in ("ordinary", "AA")]))
    g = Gate(cells, ids, anchors=[K(d) for d in anchors])
    for k, d in cells.items():
        if k[1] in MILK_FAT:
            lo, hi = MILK_FAT[k[1]]
            if not lo <= d["value"] <= hi:
                g.withhold(k, f"implausible: fat content {d['value']} outside {lo}-{hi}")
        elif d["value"] < 0:
            g.withhold(k, "implausible: negative quantity")
    return g.run(), K


def fish_price_bounds(period):
    """Average landed price, EUR per kg (BEF converted at 40.3399): wide, era-dependent (1960s prices were low)."""
    return (0.03, 15.0) if int(period[:4]) < 1980 else (0.3, 40.0)


FISHING_GROUNDS = ("coastal", "ns_south", "ns_midwest", "ns_mideast", "ns_north", "moray", "fladen", "channel", "bristol",
                   "ireland_sw", "scotland_w", "iceland", "irish_sea", "other")


def fishing(build):
    rows = [d for d in build if d["table"] == "landed_belgium"]
    K = lambda d: (d["ground"], d["measure"], d["period"])
    check_unique(rows, K, "fishing"); check_edition(rows, "fishing")
    cells = {K(d): d for d in rows}
    ids = []
    for (gr, me, pe) in cells:
        if len(pe) == 4:
            ids.append(("year = sum of months", (gr, me, pe), [(gr, me, f"{pe}-{m:02d}") for m in range(1, 13)]))
        if gr == "total":
            # grounds that are not published (mostly dashes OCR did not read) can only add to the sum: with any of them
            # missing, the sum contradicts the total only when it exceeds it
            parts = [(x, me, pe) for x in FISHING_GROUNDS if (x, me, pe) in cells]
            tv, sv = cells[(gr, me, pe)]["value"], sum(cells[k]["value"] for k in parts)
            if len(parts) >= 3 and (len(parts) == len(FISHING_GROUNDS) or sv > tv or holds(tv, [cells[k]["value"] for k in parts])):
                ids.append(("total = sum of grounds", (gr, me, pe), parts))
    g = Gate(cells, ids)
    g.crosswise = True
    for (gr, me, pe), d in cells.items():  # a figure of another column (a value under "quantity") exceeds the total
        t = cells.get(("total", me, pe))
        if gr != "total" and t and d["value"] > t["value"] + 2:
            wrong = ("total", me, pe) if (d.get("pdfs_agree") or 0) > 2 * (t.get("pdfs_agree") or 0) else (gr, me, pe)
            g.withhold(wrong, f"implausible: {gr} {d['value']:.10g} is more than all grounds together ({t['value']:.10g})")
    for (gr, me, pe), d in cells.items():
        if me == "qty_1000kg" or not d["value"]:
            continue
        q = cells.get((gr, "qty_1000kg", pe))
        if not q or not q["value"] or q["value"] < 5:
            continue
        eur = d["value"] * 1000 / 40.3399 if me == "value_1000bef" else d["value"] * 100
        price = eur / (q["value"] * 1000)
        lo, hi = fish_price_bounds(pe)
        if not lo <= price <= hi:
            g.withhold((gr, me, pe), f"implausible: {price:.2f} EUR per kg landed")
    return g.run(), K


def prodcom_issue(cell):
    """Issue a PRODCOM figure is printed in, as (year, month); the typeset annual books come after all monthly issues."""
    src = str(cell["sources"][0][0])
    if "non-prodcom" in src:
        return (9999, int(re.search(r"(\d{4})", src.split("prodcom_")[-1]).group(1)))
    return issue(cell)


def prodcom(build):
    """Figures were revised from issue to issue, and a product's year can come from a later issue than its months. Sums are
    therefore tested between figures of the same issue. Figures of the annual books are the document's own text: where they
    contradict each other the book does."""
    K = lambda d: (d["table"], d["code"], d["unit"], d["period"])
    check_unique(build, K, "prodcom")
    check_edition([d for d in build if d.get("method") != "text"], "prodcom")
    cells = {K(d): d for d in build}
    iss = {k: prodcom_issue(d) for k, d in cells.items()}
    ids = []
    for (tb, code, unit, pe) in cells:
        if len(pe) == 4:
            ms = [(tb, code, unit, f"{pe}-{m:02d}") for m in range(1, 13)]
            if all(m in cells and iss[m] == iss[(tb, code, unit, pe)] for m in ms):
                ids.append(("year = sum of months", (tb, code, unit, pe), ms))
    g = Gate(cells, ids, anchors=[k for k, d in cells.items() if d.get("method") == "text"])
    # Right-hand pages of a two-page spread print months 05-12 and the year with no code column. When such a page
    # is read as a code page, its last month columns and the annual column come out as months 01-04 under codes
    # made of stray digits: month "04" is then the annual total, many times months "01"-"03". Every value read from
    # a page with that signature is withheld (verified on scans: 1997_07 p119, 1998_04 p121).
    page_of = lambda k: tuple(cells[k]["sources"][0])
    series = collections.defaultdict(dict)
    for (tb, code, unit, pe) in cells:
        if len(pe) == 7:
            series[(tb, code, unit, pe[:4])][pe[5:]] = (tb, code, unit, pe)
    sig, n4 = collections.Counter(), collections.Counter()
    for ms in series.values():
        if all(m in ms for m in ("01", "02", "03", "04")):
            pg = page_of(ms["04"]); n4[pg] += 1
            first = max(cells[ms[m]]["value"] for m in ("01", "02", "03"))
            if first > 0 and cells[ms["04"]]["value"] > 5 * first:
                sig[pg] += 1
    bad_pages = {pg for pg, n in sig.items() if n >= 2 and n >= 0.5 * n4[pg]}
    for k in cells:
        if page_of(k) in bad_pages:
            g.withhold(k, f"page misread: {page_of(k)[0]} p{page_of(k)[1]} is a continuation page "
                          f"(months 05-12 and year, no code column) read as months 01-04")
    # a product code's value cannot exceed its nearest published parent (CPA hierarchy: code prefix), same
    # table/unit/period. Two or more children above it: the parent is the misreading; one: either may be.
    over = collections.defaultdict(list)
    for (tb, code, unit, pe), d in cells.items():
        for n in range(len(code) - 1, 1, -1):
            pk = (tb, code[:n], unit, pe)
            if pk in cells:
                if iss[pk] == iss[(tb, code, unit, pe)] and d["value"] > cells[pk]["value"] * 1.001 + 1 and tb == "value":
                    over[pk].append((tb, code, unit, pe))
                break
    for pk, kids in over.items():
        pv = cells[pk]["value"]
        if len(kids) >= 2:
            g.withhold(pk, f"implausible: below {len(kids)} of its sub-codes ({pv} < {', '.join(str(cells[k]['value']) for k in kids[:3])})")
        else:
            k = kids[0]
            np_, nk = cells[pk].get("pdfs_agree") or 0, cells[k].get("pdfs_agree") or 0
            if nk >= 2 * np_:  # the sub-code is read by at least twice as many PDFs: the parent is the misreading
                g.withhold(pk, f"implausible: below its sub-code {k[1]} ({pv} < {cells[k]['value']}, read by {nk} PDFs against {np_})")
            elif np_ >= 2 * nk:
                g.withhold(k, f"implausible: above its parent code {pk[1]} ({cells[k]['value']} > {pv}, read by {np_} PDFs against {nk})")
            else:
                g.withhold(pk, f"implausible: below its sub-code {k[1]} ({pv} < {cells[k]['value']}); cannot tell which is misread")
                g.withhold(k, f"implausible: above its parent code {pk[1]} ({cells[k]['value']} > {pv}); cannot tell which is misread")
    # nor can its direct sub-codes together exceed it: one of them is printed under a misread code or misread itself
    kids = collections.defaultdict(list)
    for (tb, code, unit, pe) in cells:
        n = {3: 2, 4: 3, 5: 4, 6: 5, 8: 6}.get(len(code))
        pk = (tb, code[:n], unit, pe) if n else None
        if tb == "value" and pk in cells and (tb, code, unit, pe) not in g.withheld and pk not in g.withheld:
            kids[pk].append((tb, code, unit, pe))
    for pk, ks in kids.items():
        s, v = sum(cells[k]["value"] for k in ks), cells[pk]["value"]
        if s <= v + tolerance(v, ks) or cells[pk].get("method") == "text" and all(cells[k].get("method") == "text" for k in ks):
            continue
        why = f"implausible: the sub-codes of {pk[1]} add up to {s:.10g}, more than its {v:.10g}"
        twins = [k for k in ks if sum(cells[x]["value"] == cells[k]["value"] for x in ks) > 1]
        stale = [k for k in ks if iss[k] < max(iss[x] for x in ks + [pk])]
        if twins:
            for k in twins: g.withhold(k, why + " (the same figure stands under two codes)")
        elif stale:  # last printed in an earlier issue than the others: the product was regrouped or revised since
            for k in stale: g.withhold(k, why + " (last printed in an earlier issue than the others)")
        elif iss[pk] < max(iss[k] for k in ks):
            g.withhold(pk, why + " (last printed in an earlier issue than its sub-codes)")
        else:
            low = min(cells[k].get("pdfs_agree") or 0 for k in [pk] + ks)
            for k in [pk] + ks:
                if (cells[k].get("pdfs_agree") or 0) == low: g.withhold(k, why)
    return g.run(), K
