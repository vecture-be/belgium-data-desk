import re
GROUNDS=[("bristol",r"bristol"),("ireland_sw",r"ierland|irlande"),("scotland_w",r"schotland|.cosse"),("coastal",r"kustzee|mer c.ti.re|c.ti.re"),("ns_south",r"\bzuid\b|m.ridionale"),("ns_midwest",r"midden.?west|centrale.?ouest"),
 ("ns_mideast",r"midden.?oost|centrale.?est"),("ns_north",r"^noord$|\bnoord\b(?!zee)|septentrionale"),("moray",r"moray"),("fladen",r"fladen"),
 ("channel",r"engels\s*kanaal|kanaal|manche"),("bristol",r"bristol"),("ireland_sw",r"zuid.{0,6}west.?ierland|ierland|irlande"),
 ("scotland_w",r"west.?schotland|.cosse"),("iceland",r"ijsland|islande"),("barents",r"barents"),("irish_sea",r"ierse\s*zee|mer d.irlande"),
 ("faroe",r"fa?er|f.ro"),("norway",r"noorwe|norv"),("other",r"andere|autres"),("total",r"totaal|total")]
def ground_of(t):
    t=t.lower()
    for g,rx in GROUNDS:
        if re.search(rx,t): return g
    return None
