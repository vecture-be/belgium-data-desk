import re
SPECIES = [  # (code, regex on a header phrase); order matters (more specific first)
 ("adult_cattle", r"groo?t\s*vee|gros\s*b"), ("cattle", r"runder|bovid"), ("steers", r"\bo[s5][s5]en|boeuf"),
 ("bulls", r"stier|taureau"), ("cows", r"koe[il]en|koeten|vache"), ("heifers", r"vaar[sz]en|g.?nisse"),
 ("calves", r"kalver|veaux"), ("pigs", r"varken|porc|pore"), ("sheep", r"schap|lammer|mouton|agneau"),
 ("goats", r"geit|ch.?vre"), ("foals", r"veulen|poulain"), ("horses", r"paard|cheva"),
 ("all", r"alle\s*dieren|totaal\s*van\s*de\s*dieren|ensemble\s*des\s*animaux|tous"),
]
def species_of(text):
    t = text.lower()
    for code, rx in SPECIES:
        if re.search(rx, t): return code
    return None
def phrases_x(hdr_lines, cw):
    """species phrases with x center from header lines [[text,x0,x1],...]"""
    out = []
    for ln in hdr_lines:
        ph = []
        for w in ln:
            if ph and w[1] - ph[-1][2] < 1.6 * cw: ph[-1] = [ph[-1][0] + " " + w[0], ph[-1][1], w[2]]
            else: ph.append(list(w))
        for t, x0, x1 in ph:
            s = species_of(t)
            if s: out.append((s, (x0 + x1) / 2))
    # dedupe same species, keep first x
    seen = {}
    for s, x in out: seen.setdefault(s, x)
    return sorted(seen.items(), key=lambda kv: kv[1])
