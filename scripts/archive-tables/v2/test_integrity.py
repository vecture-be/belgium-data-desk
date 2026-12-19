"""Regressions for the release integrity gate (integrity.py), from cases verified on the scans, and a check that
every published digitized table passes the gate unchanged (nothing published that the gate would withhold).
usage: python scripts/archive-tables/v2/test_integrity.py"""
import json, sys, tempfile
from pathlib import Path

HERE = Path(__file__).parent
sys.path.insert(0, str(HERE))
import integrity, from_public, titles, fishing, prodcom_monthly, prodcom_annual  # noqa: E402

ROOT = HERE.parents[2]


def sl(table, sp, me, pe, ar, v, n=3, src=("x_1976.pdf", 1), prov=None, method="checked"):
    return {"table": table, "species": sp, "measure": me, "period": pe, "area": ar, "value": v, "method": method,
            "pdfs_agree": n, "provisional_value": prov, "sources": [list(src)]}


def test_mislabelled_province_block():
    # emergency steers 1975 (1980 edition p63 / 1976 edition p60): Belgium 119 = its quarters; the nine provinces
    # (sum 2,728) are another row's numbers. The provinces go, Belgium stays.
    rows = [sl("emergency", "steers", "head", "1975", "01000", 119, 37, ("a_1980.pdf", 63))]
    rows += [sl("emergency", "steers", "head", f"1975Q{q}", "01000", v) for q, v in zip((1, 2, 3, 4), (36, 32, 21, 30))]
    prov = dict(zip(integrity.SL_PROV_OLD, (54, 205, 514, 585, 260, 513, 96, 306, 195)))
    rows += [sl("emergency", "steers", "head", "1975", a, v, 2, ("b_1976.pdf", 60)) for a, v in prov.items()]
    g, K = integrity.slaughter(rows)
    assert ("emergency", "steers", "head", "1975", "01000") not in g.withheld
    assert all(("emergency", "steers", "head", "1975", a) in g.withheld for a in prov), g.withheld


def test_implausible_weight():
    # private slaughter shops, cows 1993: 527 animals, 1,396,470 kg live (2,650 kg each), carcass 206,160 kg
    rows = [sl("private_shops", "cows", "head", "1993", "01000", 527, src=("y_1996.pdf", 50)),
            sl("private_shops", "cows", "live_weight_kg", "1993", "01000", 1396470, src=("y_1995.pdf", 50)),
            sl("private_shops", "cows", "carcass_weight_kg", "1993", "01000", 206160, src=("y_1996.pdf", 50))]
    g, K = integrity.slaughter(rows)
    assert set(g.withheld) == {("private_shops", "cows", "live_weight_kg", "1993", "01000")}, g.withheld


def test_revision_kept():
    # skimmed milk 1971: 1973 issues print 5,132 (revision); 1972 issues print 860 = sum of the months (anchors)
    months = [57, 54, 74, 83, 111, 95, 70, 73, 66, 61, 56, 60]
    anchors = [{"class": "skimmed", "measure": "milk_1000l", "period": f"1971-{m:02d}", "value": v, "method": "consensus", "pdfs_agree": 4,
                "provisional_value": None, "sources": [["S510.A1N_Landbouwstat_1972_4.pdf", 19]]} for m, v in zip(range(1, 13), months)]
    year = {"class": "skimmed", "measure": "milk_1000l", "period": "1971", "value": 5132, "method": "consensus", "pdfs_agree": 31,
            "provisional_value": 860, "sources": [["S510.A1N_Landbouwstat_1973_9.pdf", 20]]}
    g, K = integrity.milk(anchors + [year], anchors=anchors)
    assert not g.withheld and ("skimmed", "milk_1000l", "1971") in g.notes
    year["provisional_value"] = None
    g, K = integrity.milk(anchors + [year], anchors=anchors)
    assert set(g.withheld) == {("skimmed", "milk_1000l", "1971")}  # anchors are never withheld


def test_prodcom_continuation_page():
    # 1997_07 p119: months 10/1996-12/1996 and the 1996 total read as months 01-04 under stray codes
    def pc(code, pe, v, page):
        return {"table": "value", "code": code, "unit": "1000bef", "period": pe, "value": v, "pdfs_agree": 2, "provisional_value": None,
                "sources": [["S600.A2N_Ind_stat_1997_07.pdf", page]], "desc": {}}
    rows = []
    for code, vals in (("23", (32970, 14834, 14232, 289367)), ("30", (30029, 41417, 27476, 571108))):
        rows += [pc(code, f"1996-{m:02d}", v, 119) for m, v in zip((1, 2, 3, 4), vals)]
    rows += [pc("2411", f"1996-{m:02d}", v, 118) for m, v in zip((1, 2, 3, 4), (5000, 5100, 5200, 5300))]
    g, K = integrity.prodcom(rows)
    assert {k for k in g.withheld} == {K(d) for d in rows if d["sources"][0][1] == 119}, g.withheld


def test_earlier_printing_is_a_figure():
    rows = [{"value": v, "provisional_value": p} for v, p in ((337682213, 7621337682213), (254518, 518), (13395352, 17395352), (187036, 5), (11217, 11596), (576, 570))]
    assert integrity.clean_provisional(rows) == 4 and [r["provisional_value"] for r in rows[4:]] == [11596, 570]


def test_table_titles():
    nl, fr = "VI.- GESLACHTE DIEREN - ONDERWORPEN AAN DE KEURING EN GESCHIKT VERKLAARD", "VI.- ANIMAUX ABATTUS - SOUMIS A L'EXPERTISE ET DECLARES PROPRES"
    def run(*heads):
        return titles.resolve_titles([(i, h, [], True) for i, h in enumerate(heads, 1)])
    # 1993_2 (Dutch) p51-58: table 3 is "particuliere", table 4 "private" slachthuizen = the slaughter shops
    assert run([nl, "3. SLACHTINGEN IN DE PARTICULIERE SLACHTHUIZEN - AANTAL"], [nl, "4. SLACHTINGEN IN DE PRIVATE SLACHTHUIZEN - AANTAL"],
               [nl, "SLACHTINGEN IN DE PRIVATE SLACHTHUIZEN (vervolg)"]) == {1: "private_abattoirs", 2: "private_shops", 3: "private_shops"}
    # 1970s: "private slachthuizen" is table 3
    assert run([nl, "3. Slachtingen in de private slachthuizen - Aantal"]) == {1: "private_abattoirs"}
    # 1993-1994 (French): printed "ABBATOIRS PRIVES"; OCR slips; scrambled word order
    assert run([fr, "3. ABATTAGES DANS LES ABBATOIRS PRIVES (suite) - NOMBRE ET POIDS"]) == {1: "private_abattoirs"}
    assert run([nl, "Noodstlachtingen (vervolg) - Aantal en gewicht"]) == {1: "emergency"}
    assert run([nl, "2, in de slachthuizen = Aantal en gewicht", "Slachtingen openbare"]) == {1: "public_abattoirs"}
    # other chapters are not slaughter tables
    assert run(["PECHE MARITIME (suite)", "3. Activite de la flotte de peche"]) == {}


def test_same_weight_is_not_a_copy():
    # bulls Oost-Vlaanderen 2000Q1: 4,063 kg in both private shops and condemned animals; each adds up to its own year
    rows = []
    for tb, year, qs in (("private_shops", 14456, (4063, 3066, 1316, 6011)), ("condemned", 22797, (4063, 10513, 4400, 3821))):
        rows += [sl(tb, "bulls", "carcass_weight_kg", "2000", "40000", year, src=("x_2002_1.pdf", 81))]
        rows += [sl(tb, "bulls", "carcass_weight_kg", f"2000Q{i}", "40000", v, src=("x_2002_1.pdf", 81)) for i, v in enumerate(qs, 1)]
    g, K = integrity.slaughter(rows)
    assert not g.withheld, g.withheld


def test_channel_sum():
    # 1965: "all animals" of the total table was read from the column of animals not inspected (39,478)
    rows = [sl("total", "all", "head", "1965", "01000", 39478), sl("public_abattoirs", "all", "head", "1965", "01000", 2100000),
            sl("private_abattoirs", "all", "head", "1965", "01000", 1900000), sl("private_shops", "all", "head", "1965", "01000", 70000),
            sl("emergency", "all", "head", "1965", "01000", 9000)]
    g, K = integrity.slaughter(rows)
    assert set(g.withheld) == {("total", "all", "head", "1965", "01000")}, g.withheld
    # steers 1985: total revised, channels not; every figure is read by 8 or more PDFs: kept, with a note
    rows = [sl(t, "steers", "head", "1985", "01000", v, 9, ("y_1988.pdf", 43)) for t, v in
            (("total", 36761), ("public_abattoirs", 17682), ("private_abattoirs", 17701), ("private_shops", 956), ("emergency", 43))]
    g, K = integrity.slaughter(rows)
    assert not g.withheld and ("total", "steers", "head", "1985", "01000") in g.notes


def test_known_published_values():
    # read on the scans: 1993_2 p54, 2005_1 p85 (condemned 2004 = 1,007, not the emergency total 918 later issues print there)
    pub = ROOT / "public" / "historical-data" / "slaughter"
    def val(tb, *k):
        d = json.loads((pub / f"{tb}-v1.json").read_text(encoding="utf-8"))
        return next((r[4] for r in d["rows"] if tuple(r[:4]) == k), None)
    assert val("private_abattoirs", "pigs", "head", "1992Q3", "30000") == 1162738
    assert val("private_abattoirs", "pigs", "head", "1992", "01000") == 8073086
    assert val("condemned", "cows", "head", "2004", "01000") == 1007
    assert val("emergency", "cows", "head", "2004", "01000") == 918
    assert val("condemned", "pigs", "head", "1990", "01000") == 306965


def test_prodcom_reading():
    M = prodcom_monthly
    # 1997_06 p138: "parts of machines of GS 8481" is a description, not a product; 1998_01 p78: 151113 misread as 151118
    assert M.out_of_order(["291313", "8481", "29139000"]) == {1}
    assert M.out_of_order(["15111200", "151118", "15111330", "15111390"]) == {1}
    assert M.out_of_order(["1511", "15111", "151111", "15111140", "15112"]) == set()
    # a right page is laid over the left one by its lines; evenly spaced lines shifted by one must not pass
    left = [(y, None) for y in (464, 500, 553, 588, 661, 733, 769, 841)]
    right = [(y - 8, None) for y, _ in left]
    assert M.lay_over(left, right, 16) == {i: i for i in range(8)}
    assert M.lay_over(left, [(300 + 37 * i, None) for i in range(8)], 16) is None
    # 1999_11 p140: the 1000 of 'x 1000 BEF' is not a figure
    ws = [("x", 0, 0, 5, 10), ("1000", 10, 0, 40, 10), ("BEF", 45, 0, 70, 10), ("2", 200, 0, 208, 10), ("760", 214, 0, 240, 10), ("489", 246, 0, 272, 10)]
    assert [n for n, *_ in M.number(M.no_unit_factor(ws), 10)] == ["2760489"]


def test_prodcom_labels():
    import collections
    C = collections.Counter
    sh = lambda nl, nr, years, annual=False: {"nl": nl, "nr": nr, "years": C(years), "months": [C() for _ in range(nl + nr)],
                                              "over": [C() for _ in range(nl + nr)], "annual": annual}
    assert prodcom_monthly.label(sh(4, 9, {"1996": 60}, True), (1997, 7))[0][-1] == "1996"
    assert prodcom_monthly.label(sh(4, 3, {"1999": 40}), (1999, 11))[0] == [f"1999-{m:02d}" for m in range(1, 8)]
    assert prodcom_monthly.label(sh(4, 3, {"1999": 40, "1998": 30}), (1999, 11))[0] is None  # year unclear
    assert prodcom_monthly.label(sh(4, 9, {"1998": 40}), (1998, 4))[0] is None  # thirteen months of an unfinished year


def test_prodcom_subcodes_above_group():
    # 15111 in 1997-01: fresh pork stands under 151113 and again under the misread code 151118
    pc = lambda code, v: {"table": "value", "code": code, "unit": "1000bef", "period": "1997-01", "value": v, "pdfs_agree": 2,
                          "provisional_value": None, "sources": [["S600.A2F_Stat_ind_1998_02.pdf", 78]], "desc": {}}
    g, K = integrity.prodcom([pc("15111", 2109968), pc("151111", 437557), pc("151113", 1356341), pc("151114", 153932), pc("151118", 1356341)])
    assert {k[1] for k in g.withheld} == {"151113", "151118"}, g.withheld


def test_known_prodcom_values():
    import csv
    pub = ROOT / "public/historical-data/industry"
    val = {}
    for name in ("prodcom-v1.csv", "prodcom-annual-v1.csv"):
        for r in csv.DictReader(open(pub / name, encoding="utf-8")):
            val[(r["table"][9], r["code"], r["unit"], r["period"])] = (int(r["value"]), r["provisional_value"])
    get = lambda *k: val.get(k, (None, None))[0]
    # read on the scans: 1997_07 p88-89, 1999_11 p140-141, 2000_09 p111, 2000_12 p111; on the typeset books: 2003-2004 p60
    assert get("v", "1596", "1000 BEF", "1996-05") == 4328870 and get("v", "17", "1000 BEF", "1996-12") == 13856853
    assert get("v", "1589", "1000 BEF", "1996-10") == 1279309 and get("v", "16001150", "1000 BEF", "1996-07") == 1446403
    assert val[("q", "212312", "kg", "1999-05")] == (2460996, "2461725")  # revised in 2000_03
    assert get("v", "17543", "1000 BEF", "2000-02") == 946625 and get("q", "175310", "kg", "2000-08") == 1322722
    assert get("v", "20102", "EUR", "2003") == 52570684 and get("q", "201040", "kg", "2002") == 1067099919
    assert get("v", "total", "EUR", "2004") == 130989517613
    codes = {k[1] for k in val}
    assert not codes & {"8481", "4820", "8438", "8461", "151118", "81621157", "15131180", "15113039"}, "misread or quoted codes"


def test_industry_activity():
    import collections, csv
    rows = list(csv.DictReader(open(ROOT / "public/historical-data/industry-activity/industry-activity-v1.csv", encoding="utf-8")))
    val = {(r["survey"], r["nace_code"], r["measure"], r["unit"], r["year"]): int(r["value"]) for r in rows if r["value"]}
    assert len({(r["survey"], r["nace_code"], r["measure"], r["unit"], r["year"]) for r in rows}) == len(rows)
    assert all((r["status"] == "confidential") == (r["value"] == "") for r in rows) and not any(r["earlier_value"] for r in rows if not r["value"])
    # read on the pages: 2003-2004 p17 and p10, 2000 p24 and p8
    assert val[("prodcom", "15.9", "wages", "1000 EUR", "2004")] == 310623 and val[("prodcom", "17", "hours", "hours", "2001")] == 4387446
    assert val[("prodcom", "1C", "production_value", "1000 EUR", "2004")] == 19352039
    assert val[("prodcom", "18", "orders_abroad", "million BEF", "1999")] == 9648 and val[("prodcom", "14.2", "production_value", "million BEF", "1997")] == 13842
    # the table's total is not added to its last industry
    assert val[("prodcom", "36.A", "production_value", "million BEF", "1997")] == 4836 and val[("prodcom", "total", "production_value", "million BEF", "1997")] == 4205125
    sums = collections.Counter()
    for (s, c, m, u, y), v in val.items():
        if s == "prodcom" and len(c) == 2 and m in ("persons", "wages") and y == "2004": sums[(m, u, y)] += v
    for (m, u, y), v in sums.items(): assert abs(v - val[("prodcom", "total", m, u, y)]) <= 25, (m, v)


def test_fishing_grid():
    # 1980_5-6 p27 and 2008_1 p96: the second table fills only three of its four grounds; Moray-Firth is all dashes
    nums = [407] * 15 + [561] * 15 + [1028, 1182] * 2 + [1338, 1494] * 24
    g = fishing.fit_grid(nums, [], 4, 10, True)
    assert g and abs(g[4] - 1028) < 16 and abs(g[2] - 717) < 16, g
    # numbers of two grounds only fit several grids: not read
    assert fishing.fit_grid([600, 750] * 20, [], 4, 10, False) is None


def fish(gr, me, pe, v, n=3):
    return {"table": "landed_belgium", "ground": gr, "measure": me, "period": pe, "value": v, "pdfs_agree": n, "method": "checked",
            "provisional_value": None, "sources": [["S510.A1N_Landbouwstat_1992_4.pdf", 36]]}


def test_fishing_sum_of_grounds():
    G = dict(coastal=325, ns_south=436, ns_midwest=1516, ns_mideast=131, channel=65, bristol=46, ireland_sw=69, iceland=619, irish_sea=74)
    rows = [fish(k, "qty_1000kg", "1973-09", v, 5) for k, v in G.items()] + [fish("total", "qty_1000kg", "1973-09", 3281, 6)]
    assert not integrity.fishing(rows)[0].withheld
    # 1974_11-12 p30, columns shifted: a value in BEF under "quantity"
    g, K = integrity.fishing(rows + [fish("other", "qty_1000kg", "1973-09", 12619, 1)])
    assert set(g.withheld) == {("other", "qty_1000kg", "1973-09")}, g.withheld


def test_known_fishing_values():
    # read on the scans: 1992_4 p36 and 1982_4-5 p29
    d = json.loads((ROOT / "public/historical-data/fishing/fishing-grounds-v1.json").read_text(encoding="utf-8"))
    val = {tuple(r[:3]): r[3] for r in d["rows"]}
    assert val[("irish_sea", "value_1000bef", "1990-01")] == 11590 and val[("other", "qty_1000kg", "1990-08")] == 13
    assert val[("scotland_w", "value_1000bef", "1989")] == 3551 and val[("fladen", "qty_1000kg", "1976")] == 27
    assert val[("ns_north", "qty_1000kg", "1981-04")] == 59 and val[("channel", "value_1000bef", "1981-12")] == 39312
    assert not any(k[0] == "other" and k[2] < "1974" and v for k, v in val.items())


def test_published_files_pass():
    pub = ROOT / "public" / "historical-data"
    verified = json.loads((HERE / "milk_1971_verified.json").read_text(encoding="utf-8"))["records"]
    vk = {(d["class"], d["measure"], d["period"]) for d in verified}
    with tempfile.TemporaryDirectory() as tmp:
        for fam, d in (("slaughter", "slaughter"), ("milk", "dairy"), ("fishing", "fishing"), ("prodcom", "industry")):
            out = Path(tmp) / f"{fam}.json"
            sys.argv = ["from_public.py", fam, str(pub / d), str(out), "--published-only"]
            from_public.main()
            build = json.loads(out.read_text(encoding="utf-8"))
            if fam == "milk":
                g, K = integrity.milk(build, anchors=[b for b in build if K_(b) in vk])
            else:
                g, K = getattr(integrity, fam)(build)
            assert not g.withheld, (fam, list(g.withheld.items())[:5])


K_ = lambda d: (d["class"], d["measure"], d["period"])

if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn(); print("ok", name)
