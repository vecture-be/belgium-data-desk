"""Slaughter statistics (S510.A1): cell readings with named columns.

Schema written from the page images (1969-2008 editions): every block = 2 or 3 species x 3 measures
(number of animals, live weight kg, carcass weight kg). Species templates are fixed per layout; a block's
template is chosen by the species names found in its header (any one recognised name identifies it),
or inherited from the previous block on the page when the header is lost (province sections).
usage: python slaughter.py WORDS_GLOB OUT.jsonl.gz
"""
import collections, glob, gzip, json, re, sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).parent))
import pages2, species, titles

TEMPLATES = [
    ("steers", "bulls"), ("cows", "heifers"), ("calves", "cattle"), ("pigs", "sheep"), ("goats", "foals"),
    ("horses", "all"), ("adult_cattle", "calves", "cattle"), ("pigs", "sheep", "goats"), ("foals", "horses", "all"),
]
MEASURES = ("head", "live_weight_kg", "carcass_weight_kg")

AREAS = [  # (code, regex) checked on lowercased label
    ("01000", r"^(belgi|het rijk|royaume|le royaume|rijk)"),
    ("04000", r"brussel|bruxelles"),
    ("02000", r"vlaams\s*gewest|r.?gion\s*flamande|flemish"),
    ("03000", r"waals\s*gewest|r.?gion\s*wallonne"),
    ("20001", r"vlaams.?brabant|brabant\s*flamand"),
    ("20002", r"waals.?brabant|brabant\s*wallon"),
    ("10000", r"antwerpen|anvers"),
    ("20000", r"^(provin\w*\s*)?(de\s*)?brabant$"),
    ("40000", r"oost.?vlaanderen|flandre\s*orientale"),
    ("30000", r"west.?vlaanderen|flandre\s*occidentale"),
    ("50000", r"henegouwen|hainaut"),
    ("60000", r"luik|li.?ge"),
    ("70000", r"limburg|limbourg"),
    ("80000", r"lu[xn]emb"),
    ("90000", r"namen|namur"),
]


def area_of(label, prev_code):
    t = label.lower().strip(" .:-")
    if re.fullmatch(r"vlaanderen|flandre|vlaan\w*", t):  # split "Oost-"/"West-" lines: fixed order
        return {"90000": "40000", "40000": "30000"}.get(prev_code)
    for code, rx in AREAS:
        if re.search(rx, t):
            return code
    return None


def template_for(found, n):
    names = [s for s, _ in found]
    cands = [t for t in TEMPLATES if len(t) == n and names and all(s in t for s in names)
             and [s for s in t if s in names] == names]
    return cands[0] if len(cands) == 1 else None


# Carcass kg per head and carcass/live ratio per species (wide bounds: catch mislabelled blocks, not outliers).
KG_HEAD = {"steers": (180, 520), "bulls": (180, 560), "cows": (150, 480), "heifers": (150, 480),
           "adult_cattle": (170, 500), "calves": (35, 260), "cattle": (90, 480), "pigs": (45, 140),
           "sheep": (8, 45), "goats": (4, 45), "foals": (60, 330), "horses": (150, 480), "all": (20, 400)}


def block_plausible(t, rows):
    """A block's species labels must fit its numbers: median carcass kg/head inside the species range and
    carcass < live weight. One misfit species rejects the whole block (its labels are then wrong)."""
    def f(x):
        try: return float(x)
        except (TypeError, ValueError): return None
    for j, sp in enumerate(t):
        kg, ratio = [], []
        for r in rows:
            h, lw, cw = (f(r["v"][3 * j + k]) for k in range(3))
            if h and cw and h >= 20:
                kg.append(cw / h)
            if lw and cw and cw >= 1000:
                ratio.append(cw / lw)
        if len(kg) >= 2:
            m = sorted(kg)[len(kg) // 2]
            if not KG_HEAD[sp][0] <= m <= KG_HEAD[sp][1]:
                return False
        if len(ratio) >= 2 and not .3 <= sorted(ratio)[len(ratio) // 2] <= .9:
            return False
    return True


# Page order of the species blocks within one table, per layout (from the page images).
PAGE_ORDER = {6: [[("steers", "bulls")], [("cows", "heifers")], [("calves", "cattle")], [("pigs", "sheep")],
                  [("goats", "foals")], [("horses", "all")]],
              3: [[("steers", "bulls"), ("cows", "heifers")], [("adult_cattle", "calves", "cattle"), ("pigs", "sheep", "goats")],
                  [("foals", "horses", "all")]]}

# 3-page layout printed twice in a row (annual and quarterly halves on facing pages, 1988 issues)
PAGE_ORDER_DOUBLE = [pg for pg in PAGE_ORDER[3] for _ in (0, 1)]


def layout_of(run_blocks):
    """The page order a run of pages follows: the one for its length that its readable headers agree with (at least
    4 in 5; one misread header alone decides nothing), or None. run_blocks: per page, the blocks' (template read from the header or None)."""
    n = len(run_blocks)
    for order in [PAGE_ORDER.get(n)] + ([PAGE_ORDER_DOUBLE] if n == 6 else []):
        if order is None:
            continue
        hits = [t in order[i] for i, ts in enumerate(run_blocks) for t in ts if t]
        if len(hits) - sum(hits) <= 1 or sum(hits) >= .8 * len(hits):
            return order
    return None


def prune_columns(b):
    """A 6- or 9-column table read with one or two extra columns (specks, split label digits): drop the extra columns when
    they are clearly emptier than all the others. Nothing is guessed: a table with evenly filled columns is left alone."""
    n, extra = len(b["colx"]), len(b["colx"]) % 3
    if not extra or n - extra not in (6, 9):
        return b
    fill = [sum(r["v"][j] is not None for r in b["rows"]) for j in range(n)]
    order = sorted(range(n), key=lambda j: fill[j])
    drop, rest = set(order[:extra]), order[extra:]
    if max(fill[j] for j in drop) > .5 * min(fill[j] for j in rest):
        return b
    keep = [j for j in range(n) if j not in drop]
    return {**b, "colx": [b["colx"][j] for j in keep], "rows": [{**r, "v": [r["v"][j] for j in keep]} for r in b["rows"]]}


def readings(doc, stats=None):
    stats = collections.Counter() if stats is None else stats  # why blocks of slaughter pages were not read
    ed = int(re.search(r"(19|20)\d\d", doc["pdf"]).group())
    parsed, pages = [], []
    for p in doc["pages"]:
        if not p["words"]:
            continue
        try:
            heading, blocks = pages2.page_blocks(p)
        except Exception:
            continue
        blocks = [prune_columns(b) for b in blocks]
        sp = [s for b in blocks for s, _ in species.phrases_x(b["hdr"], b["cw"])]
        pages.append((p["page"], heading, sp, any(len(b["colx"]) % 3 == 0 for b in blocks)))
        parsed.append((p["page"], blocks))
    table_by_page = titles.resolve_titles(pages)
    parsed = [(pg, table_by_page.get(pg), blocks) for pg, blocks in parsed]
    # position of each page within its table run (consecutive pages with the same table code)
    runs, pos = {}, {}
    for i, (pg, tb, _) in enumerate(parsed):
        if tb is None:
            continue
        if i and parsed[i - 1][1] == tb and parsed[i - 1][0] == pg - 1:
            runs[pg] = runs[pg - 1]; pos[pg] = pos[pg - 1] + 1
        else:
            runs[pg] = pg; pos[pg] = 0
    named = {pg: [template_for(species.phrases_x(b["hdr"], b["cw"]), len(b["colx"]) // 3) for b in blocks if len(b["colx"]) % 3 == 0]
             for pg, tb, blocks in parsed if tb}
    run_pages = collections.defaultdict(list)
    for pg, start in runs.items():
        run_pages[start].append(pg)
    layout = {start: layout_of([named[pg] for pg in sorted(pgs)]) for start, pgs in run_pages.items()}
    for pg, table, blocks in parsed:
        if not table:
            continue
        order = layout[runs[pg]]
        page_t = order[pos[pg]] if order else None
        prev_t = None
        # a page with exactly the blocks its layout prints, in that order, names the blocks whose header is unreadable
        in_order = page_t if page_t and [len(b["colx"]) for b in blocks] == [3 * len(x) for x in page_t] and \
            all(a is None or a == x for a, x in zip(named[pg], page_t)) else None
        for bi, b in enumerate(blocks):
            n = len(b["colx"])
            if n % 3:
                stats[f"skipped: {n} columns"] += 1
                prev_t = None
                continue
            found = species.phrases_x(b["hdr"], b["cw"])
            t = template_for(found, n // 3)
            if t is None and in_order:
                t = in_order[bi]
            if t is None and prev_t is not None and len(prev_t) == n // 3:
                t = prev_t
            if t is None and page_t:
                cands = [x for x in page_t if len(x) == n // 3 and all(s in x for s, _ in found)]
                if found and len(cands) == 1:
                    t = cands[0]
                elif not found and len(page_t) == 1 and len(page_t[0]) == n // 3:
                    t = page_t[0]
            if t is not None and page_t and t not in page_t:
                t = None  # header name contradicts the layout: do not guess
            if t is None or not block_plausible(t, b["rows"]):
                stats["skipped: animals unknown" if t is None else "skipped: numbers do not fit the animals"] += 1
                prev_t = None
                continue
            stats["read"] += 1
            prev_t = t
            prev_area = None
            # period sanity (withhold, never repair): years read in sequence, not after the edition,
            # province sections within 3 years of the edition
            yrows = [int(r["label"]) for r in b["rows"] if r["kind"] == "year"]
            good_years = {y for y in yrows if y <= ed and (len(yrows) == 1 or y - 1 in yrows or y + 1 in yrows)}
            def period_ok(kind, period):
                y = int(period[:4])
                if y > ed:
                    return False
                if kind == "year":
                    return y in good_years
                if kind == "quarter":
                    return y in good_years or ed - 3 <= y <= ed
                return ed - 3 <= y <= ed
            for r in b["rows"]:
                if r["kind"] not in ("year", "quarter", "area"):
                    continue
                lab = r["label"].split(":", 1)[0]
                if not re.fullmatch(r"\d{4}(Q[1-4])?", lab) or not period_ok(r["kind"], lab):
                    continue
                if r["kind"] in ("year", "quarter"):
                    period, area = r["label"], "01000"
                elif r["kind"] == "area":
                    period, name = r["label"].split(":", 1)
                    if period == "?":
                        continue
                    area = area_of(name, prev_area)
                    prev_area = area or prev_area
                    if area is None:
                        continue
                else:
                    continue
                for j, v in enumerate(r["v"]):
                    if v is None:
                        continue
                    yield {"table": table, "species": t[j // 3], "measure": MEASURES[j % 3], "period": period,
                           "area": area, "value": v, "pdf": doc["pdf"], "lang": doc["lang"], "ed": ed,
                           "page": pg, "rid": f'{doc["pdf"]}|{pg}|{bi}|{r.get("i")}', "ev": r.get("ev") or "explicit",
                           "dims": [table, t[j // 3], MEASURES[j % 3], area], "table_ev": "title"}


if __name__ == "__main__":
    n = 0
    with gzip.open(sys.argv[2], "wt", encoding="utf-8") as f:
        for fn in sorted(glob.glob(sys.argv[1])):
            for r in readings(json.load(gzip.open(fn, "rt", encoding="utf-8"))):
                f.write(json.dumps(r) + "\n"); n += 1
    print(n, "cell readings")
