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


# Page order of the species blocks within one table, per layout (from the page images).
PAGE_ORDER = {6: [[("steers", "bulls")], [("cows", "heifers")], [("calves", "cattle")], [("pigs", "sheep")],
                  [("goats", "foals")], [("horses", "all")]],
              3: [[("steers", "bulls"), ("cows", "heifers")], [("adult_cattle", "calves", "cattle"), ("pigs", "sheep", "goats")],
                  [("foals", "horses", "all")]]}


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
            t = template_for(found, n // 3)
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
            if t is None:
                continue
            prev_t = t
            prev_area = None
            for r in b["rows"]:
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
                           "page": pg}


if __name__ == "__main__":
    n = 0
    with gzip.open(sys.argv[2], "wt", encoding="utf-8") as f:
        for fn in sorted(glob.glob(sys.argv[1])):
            for r in readings(json.load(gzip.open(fn, "rt", encoding="utf-8"))):
                f.write(json.dumps(r) + "\n"); n += 1
    print(n, "cell readings")
