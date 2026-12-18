"""Regressions for the release integrity gate (integrity.py), from cases verified on the scans, and a check that
every published digitized table passes the gate unchanged (nothing published that the gate would withhold).
usage: python scripts/archive-tables/v2/test_integrity.py"""
import json, sys, tempfile
from pathlib import Path

HERE = Path(__file__).parent
sys.path.insert(0, str(HERE))
import integrity, from_public  # noqa: E402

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


def test_published_files_pass():
    pub = ROOT / "public" / "historical-data"
    verified = json.loads((HERE / "milk_1971_verified.json").read_text(encoding="utf-8"))["records"]
    vk = {(d["class"], d["measure"], d["period"]) for d in verified}
    with tempfile.TemporaryDirectory() as tmp:
        for fam, d in (("slaughter", "slaughter"), ("milk", "dairy"), ("fishing", "fishing"), ("prodcom", "industry")):
            out = Path(tmp) / f"{fam}.json"
            sys.argv = ["from_public.py", fam, str(pub / d), str(out)]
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
