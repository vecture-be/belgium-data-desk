"""Sea-fishing landings by fishing ground (S510.A1): 'Aangevoerde vis, in hoeveelheid en waarde volgens de verschillende
visgronden' / 'Répartition des arrivages de poissons ... d'après les différents champs de pêche'.

Schema from the page images (1970s-2004 editions): two pages, four blocks, each ground = (quantity 1000 kg, value):
  A: coastal, ns_south, ns_midwest, ns_mideast        B: ns_north, moray, fladen, channel
  C: bristol, ireland_sw, scotland_w                  D: iceland, irish_sea, other, total
Value unit as printed: 1000 BEF, or 100 EUR in the euro editions (read from the header; else by edition: BEF to 2001,
EUR from 2003; 2002 only when readable). Two tables: landed in Belgium / landed in foreign ports.
A block's template is fixed by any one ground name read in its header (the templates share no ground); a block
without a readable name takes the template of its position only when the other block on the page was identified.
usage: python fishing.py WORDS_GLOB OUT.jsonl.gz
"""
import glob, gzip, json, re, sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).parent))
import pages2, grounds
from semantic_checks import currency_allowed

HEAD = re.compile(r"visgronden|champs de p.che", re.I)
ABROAD = re.compile(r"vreemde havens|l.?.tranger", re.I)
TEMPLATES = {"A": ("coastal", "ns_south", "ns_midwest", "ns_mideast"), "B": ("ns_north", "moray", "fladen", "channel"),
             "C": ("bristol", "ireland_sw", "scotland_w"), "D": ("iceland", "irish_sea", "other", "total")}
PAGE_PAIRS = [("A", "B"), ("C", "D")]


def names_in(b):
    found = []
    for ln in b["hdr"]:
        cur = []
        for w in ln:
            if cur and w[1] - cur[-1][2] < 1.6 * b["cw"]:
                cur[-1] = [cur[-1][0] + " " + w[0], cur[-1][1], w[2]]
            else:
                cur.append(list(w))
        for t, x0, x1 in cur:
            g = grounds.ground_of(t)
            if g: found.append(g)
    return set(found)


def template_of(b):
    hits = {k for k, t in TEMPLATES.items() if names_in(b) & set(t)}
    if len(hits) == 1:
        k = hits.pop()
        return k
    return None


def value_unit(b, ed):
    hdr = " ".join(w[0] for ln in b["hdr"] for w in ln)
    eur = bool(re.search(r"\bEUR\b", hdr, re.I))
    bef = bool(re.search(r"\b1\s*000\s*F\b|\bBEF\b", hdr, re.I))
    if eur and bef:
        return None
    if eur:
        return "value_100eur" if currency_allowed("value_100eur", ed) else None
    if bef:
        return "value_1000bef" if currency_allowed("value_1000bef", ed) else None
    return "value_1000bef" if ed <= 2001 else ("value_100eur" if ed >= 2003 else None)


def readings(doc):
    ed = int(re.search(r"(19|20)\d\d", doc["pdf"]).group())
    for p in doc["pages"]:
        if not p["words"]:
            continue
        try:
            heading, blocks = pages2.page_blocks(p)
        except Exception:
            continue
        h = " ".join(heading[:5])
        if not HEAD.search(h):
            continue
        table = "landed_abroad" if ABROAD.search(h) else "landed_belgium"
        tpl = [template_of(b) for b in blocks]
        # positional fallback: two blocks on the page, one identified, the other its pair partner
        if len(blocks) == 2:
            for a, bb in PAGE_PAIRS:
                if tpl == [a, None] and len(blocks[1]["colx"]) == 2 * len(TEMPLATES[bb]): tpl = [a, bb]
                if tpl == [None, bb] and len(blocks[0]["colx"]) == 2 * len(TEMPLATES[a]): tpl = [a, bb]
        for b, k in zip(blocks, tpl):
            if k is None:
                continue
            vu = value_unit(b, ed)
            if vu is None:
                continue
            gs = TEMPLATES[k]
            # columns from the unit labels printed above every column (sparse tables: many columns are dashes)
            units = []
            for ln in b["hdr"]:
                txt = [list(w) for w in ln]
                for i, w in enumerate(txt):
                    t = w[0].lower()
                    nxt = txt[i + 1][0].lower() if i + 1 < len(txt) else ""
                    if re.fullmatch(r"(1|l)?000|10001|1\s*000", t) or (t in ("1", "l") and nxt.startswith("000")):
                        pass
                    if re.fullmatch(r"kg|f|eur|bef", t) or re.fullmatch(r"1000[1l]|10001", t):
                        units.append((w[1] + w[2]) / 2 if not re.fullmatch(r"1000[1l]|10001", t) else w[2])
            units = sorted(units)
            centers = []
            for x in units:
                if not centers or x - centers[-1] > 2.5 * b["cw"]: centers.append(x)
            use_units = len(centers) == 2 * len(gs)
            yrows = [int(r["label"]) for r in b["rows"] if r["kind"] == "year"]
            for r in b["rows"]:
                if r["kind"] not in ("year", "month") or not re.fullmatch(r"\d{4}(-\d\d)?", r["label"]):
                    continue
                y = int(r["label"][:4])
                if y > ed or (r["kind"] == "year" and len(yrows) > 1 and y - 1 not in yrows and y + 1 not in yrows):
                    continue
                if r["kind"] == "month" and not ed - 2 <= y <= ed:
                    continue
                vals = r["v"]
                if not use_units and len(vals) != 2 * len(gs):
                    continue  # neither unit labels nor a matching column count: do not guess
                if use_units:
                    vals = [None] * len(centers)
                    for val, x0, x1 in r.get("t", []):
                        # a number's right edge sits at or right of its column's unit label; take the nearest label to its left-or-under
                        j = min(range(len(centers)), key=lambda j: abs(centers[j] - (x0 + x1) / 2) if val == "-" else abs(centers[j] - x1 + 1.5 * b["cw"]))
                        if vals[j] is None: vals[j] = val
                for j, v in enumerate(vals):
                    if v is None:
                        continue
                    yield {"table": table, "ground": gs[j // 2], "measure": "qty_1000kg" if j % 2 == 0 else vu,
                           "period": r["label"], "value": v, "pdf": doc["pdf"], "lang": doc["lang"], "ed": ed, "page": p["page"]}


if __name__ == "__main__":
    n = 0
    with gzip.open(sys.argv[2], "wt", encoding="utf-8") as f:
        for fn in sorted(glob.glob(sys.argv[1])):
            for r in readings(json.load(gzip.open(fn, "rt", encoding="utf-8"))):
                f.write(json.dumps(r) + "\n"); n += 1
    print(n, "cell readings")
