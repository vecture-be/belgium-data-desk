"""Slaughter statistics (S510.A1): cell readings with named columns.

Schema written from the page images (1969-2008 editions): every block = 2 or 3 species x 3 measures
(number of animals, live weight kg, carcass weight kg). Species templates are fixed per layout; a block's
template is chosen by the species names found in its header (any one recognised name identifies it),
or inherited from the previous block on the page when the header is lost (province sections).
usage: python slaughter.py WORDS_GLOB OUT.jsonl.gz
"""
import glob, gzip, json, re, sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).parent))
import pages2, species

TABLES = [  # (code, regex on page heading); order matters
    ("condemned", r"ongeschikt|impropres|afgekeurde|saisies"),
    ("emergency", r"noods?lacht|naodslacht|n.?cessit"),
    ("private_shops", r"slachterijen|tueries"),
    ("private_abattoirs", r"(private|particuliere)\s*slachth|abattoirs\s*(particuliers|priv)"),
    ("public_abattoirs", r"openbare|publics"),
    ("total", r"totaal\s*van\s*de\s*slacht|ensemble\s*des\s*abat|totaal\.?\s*van\s*de\s*slacht"),
]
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


def table_of(heading):
    h = " ".join(heading).lower()
    if not re.search(r"slacht|abatt|keuring|expertise", h):
        return None
    for code, rx in TABLES:
        if re.search(rx, h):
            return code
    return None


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


def resolve_template(found, n, previous, page_templates, hard_boundary):
    """Inheritance is valid for continuation sections, never across a fresh table.

    The printed species header outranks both inferred page order and previous
    block. An incompatible partial header is not a license to reuse previous.
    """
    t = template_for(found, n)
    if t is not None:
        if page_templates and t not in page_templates:
            return None, "conflict"
        return t, "header"
    names = {s for s, _ in found}
    if not hard_boundary and previous and len(previous) == n and names.issubset(previous):
        return previous, "continuation"
    if page_templates:
        cands = [x for x in page_templates if len(x) == n and names.issubset(x)]
        if len(cands) == 1 and (found or len(page_templates) == 1):
            return cands[0], "page_layout"
        if hard_boundary and not found and previous in page_templates:
            i = page_templates.index(previous) + 1
            if i < len(page_templates) and len(page_templates[i]) == n:
                return page_templates[i], "page_layout_transition"
    return None, "unresolved"


def readings(doc):
    ed = int(re.search(r"(19|20)\d\d", doc["pdf"]).group())
    parsed = []
    for p in doc["pages"]:
        if not p["words"]:
            continue
        try:
            heading, blocks = pages2.page_blocks(p)
        except Exception:
            continue
        parsed.append((p["page"], table_of(heading[:4]), blocks))
    # position of each page within its table run (consecutive pages with the same table code)
    runs, pos = {}, {}
    for i, (pg, tb, _) in enumerate(parsed):
        if tb is None:
            continue
        if i and parsed[i - 1][1] == tb and parsed[i - 1][0] == pg - 1:
            runs[pg] = runs[pg - 1]; pos[pg] = pos[pg - 1] + 1
        else:
            runs[pg] = pg; pos[pg] = 0
    runlen = {}
    for pg, start in runs.items():
        runlen[start] = runlen.get(start, 0) + 1
    for pg, table, blocks in parsed:
        if not table:
            continue
        order = PAGE_ORDER.get(runlen[runs[pg]])
        page_t = order[pos[pg]] if order else None
        prev_t = None
        for bi, b in enumerate(blocks):
            n = len(b["colx"])
            if n % 3:
                prev_t = None
                continue
            found = species.phrases_x(b["hdr"], b["cw"])
            t, species_ev = resolve_template(found, n // 3, prev_t, page_t, b.get("hard_boundary", False))
            if t is None or not block_plausible(t, b["rows"]):
                prev_t = None
                continue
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
                           "dims": [table, t[j // 3], MEASURES[j % 3], area], "table_ev": "title", "species_ev": species_ev}


if __name__ == "__main__":
    n = 0
    with gzip.open(sys.argv[2], "wt", encoding="utf-8") as f:
        for fn in sorted(glob.glob(sys.argv[1])):
            for r in readings(json.load(gzip.open(fn, "rt", encoding="utf-8"))):
                f.write(json.dumps(r) + "\n"); n += 1
    print(n, "cell readings")
