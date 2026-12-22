"""Which slaughter table a page belongs to, from its printed title and its place in the issue.

Keyword matching on the raw title text had three faults, each confirmed on scans:
  - Dutch issues of 1969 and 1992-1993 title table 4 "private slachthuizen" where table 3 is "particuliere
    slachthuizen": table 4 is the private slaughter shops, but was read as private abattoirs;
  - French issues of 1993-1994 print "ABBATOIRS PRIVES" (sic): the whole table was skipped;
  - titles with OCR slips ("Noodstlachtingen", "stachterijen") were skipped.
Here the printed wording decides, with a fuzzy match when the exact one fails; the ambiguous "private slachthuizen" is
settled by its printed table number or by the rest of the issue; a continuation page with an unreadable title takes the
table of its neighbours only when it carries the section heading and both neighbours (or the animal order) agree.
"""
import difflib, re, unicodedata

SECTION = re.compile(r"slacht|abat|keuring|expertise")
EXACT = [  # (code, regex on one letters-only title line); the first match wins
    ("emergency", r"noods?lacht|naodslacht|denecessit"),
    ("private_shops", r"slachterijen|tueries"),
    ("ambiguous", r"privateslachth"),
    ("private_abattoirs", r"particuliereslachth|abb?att?oirs(particuliers|prives)"),
    ("public_abattoirs", r"openbareslacht|abb?att?oirspublics"),
    ("condemned", r"afgekeurdedieren|saisies"),
    ("total", r"totaalvandeslacht|ensembledesabatt"),
]
FUZZY = [("emergency", "noodslachtingen"), ("emergency", "abattagesdenecessite"), ("private_shops", "privateslachterijen"),
         ("private_shops", "tueriesparticulieres"), ("ambiguous", "privateslachthuizen"), ("private_abattoirs", "particuliereslachthuizen"),
         ("private_abattoirs", "abattoirsparticuliers"), ("private_abattoirs", "abattoirsprives"), ("public_abattoirs", "openbareslachthuizen"),
         ("public_abattoirs", "abattoirspublics"), ("condemned", "afgekeurdedieren"), ("total", "totaalvandeslachtingen"),
         ("total", "ensembledesabattages")]
LOOSE = [("emergency", r"n.?cessit"), ("ambiguous", r"\bprivate\b.*slachth|slachth.*\bprivate\b"), ("private_abattoirs", r"particuliere\b.*slachth|slachth.*particuliere|abattoirs.*particuliers"),
         ("public_abattoirs", r"openbare|publics")]
ORDER = ["steers", "bulls", "cows", "heifers", "adult_cattle", "calves", "cattle", "pigs", "sheep", "goats", "foals", "horses", "all"]


def letters(s):
    s = unicodedata.normalize("NFKD", s.lower())
    return re.sub(r"[^a-z]", "", s)


def _fuzzy(line):
    """Best phrase match with ratio >= 0.84 and a clear margin over every other table."""
    best = {}
    for code, ph in FUZZY:
        n, top = len(ph), 0.0
        for i in range(0, max(1, len(line) - n + 3)):
            for w in (n, n + 1, n - 1):
                top = max(top, difflib.SequenceMatcher(None, ph, line[i:i + w], autojunk=False).ratio())
        best[code] = max(best.get(code, 0), top)
    rank = sorted(best.items(), key=lambda kv: -kv[1])
    return rank[0][0] if rank[0][1] >= .84 and rank[0][1] - rank[1][1] >= .04 else None


def own_title(heading):
    """(code or 'ambiguous' or None, printed table number or None, is a slaughter page) for one page's first lines."""
    lines = [letters(h) for h in heading]
    if not SECTION.search("".join(lines)):
        return None, None, False
    for exact in (True, False):
        for raw, t in zip(heading, lines):
            if not exact and (len(t) < 12 or not re.search(r"slac|abat|cht|tuer|nood|keurd|priv|partic", t)):
                continue
            code = next((c for c, rx in EXACT if re.search(rx, t)), None) if exact else _fuzzy(t)
            if code:
                if code == "total" and re.search(r"ongeschikt|impropres", "".join(lines)):
                    return None, None, True  # the section heading contradicts the title (1988 issue): neighbours decide
                m = re.match(r"^\W*([1-6])\s*[.,]", raw)
                return code, int(m.group(1)) if m else None, True
    text = " ".join(heading).lower()  # OCR sometimes reorders the words of a title line
    loose = next((c for c, rx in LOOSE if re.search(rx, text)), None)
    if loose:
        return loose, None, True
    if re.search(r"ongeschikt|impropres", "".join(lines)):
        return "condemned", None, True
    return None, None, bool(re.search(r"geslachtedieren|animauxabat", "".join(lines)))


def resolve_titles(pages):
    """pages: [(page number, heading lines, [species on the page in print order], has table blocks)] of one issue, in order.
    Returns {page number: table code}."""
    T = [(pg, *own_title(hd), sp, bl) for pg, hd, sp, bl in pages]
    code = {}
    prev = None
    # an issue that names table 3 "particuliere" or numbers "private slachthuizen" 4 uses "private" for the shops
    shops_wording = any(c == "ambiguous" and num == 4 for _, c, num, *_ in T)
    for pg, c, num, sec, sp, bl in T:
        if c == "ambiguous":
            if num in (3, 4):
                c = {3: "private_abattoirs", 4: "private_shops"}[num]
            elif prev and prev[0] == pg - 1 and prev[1] in ("private_abattoirs", "private_shops"):
                c = prev[1]  # a continuation page
            elif not shops_wording:
                c = "private_abattoirs"
            else:
                c = None
        if c:
            code[pg] = c; prev = (pg, c)
    info = {pg: (sec, sp, bl) for pg, c, num, sec, sp, bl in T}
    for pg, (sec, sp, bl) in info.items():
        if pg in code or not sec or not bl:
            continue
        a, b = code.get(pg - 1), code.get(pg + 1)
        if a and a == b:
            code[pg] = a
            continue
        seen = [ORDER.index(s) for s in sp]
        last = [ORDER.index(s) for s in info[pg - 1][1]] if pg - 1 in info else []
        nxt = [ORDER.index(s) for s in info[pg + 1][1]] if pg + 1 in info else []
        if a and seen and last and min(seen) > max(last):
            code[pg] = a  # the animals continue the previous page's order: same table
        elif b and a != b and seen and nxt and min(seen) == 0 and max(seen) < min(nxt):
            code[pg] = b  # starts at the first animal, and the next page continues it
    return code
