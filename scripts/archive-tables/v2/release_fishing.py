"""Write the public sea-fishing files (landings in Belgium by fishing ground) from fishing_build.py output.
usage: python release_fishing.py BUILD.json OUT_DIR"""
import csv, json, sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).parent))
import integrity

GROUNDS = {"coastal": ("Kustzee", "Mer côtière", "Coastal sea"), "ns_south": ("Noordzee Zuid", "Mer du Nord méridionale", "North Sea south"),
           "ns_midwest": ("Noordzee Midden-West", "Mer du Nord centrale-ouest", "North Sea central-west"),
           "ns_mideast": ("Noordzee Midden-Oost", "Mer du Nord centrale-est", "North Sea central-east"),
           "ns_north": ("Noordzee Noord", "Mer du Nord septentrionale", "North Sea north"), "moray": ("Moray-Firth", "Moray-Firth", "Moray Firth"),
           "fladen": ("Fladen", "Fladen", "Fladen"), "channel": ("Engels kanaal", "Manche", "English Channel"),
           "bristol": ("Bristolkanaal", "Canal de Bristol", "Bristol Channel"),
           "ireland_sw": ("Zuid- en West-Ierland", "Irlande méridionale et ouest", "South and west of Ireland"),
           "scotland_w": ("West-Schotland", "Écosse occidentale", "West of Scotland"), "iceland": ("IJslandzee", "Islande", "Iceland"),
           "irish_sea": ("Ierse Zee", "Mer d'Irlande", "Irish Sea"), "other": ("Andere visgronden", "Autres champs de pêche", "Other grounds"),
           "barents": ("Barentszee", "Mer de Barents", "Barents Sea"),
           "total": ("Totaal", "Total", "All grounds")}
MEASURES = {"qty_1000kg": ("Quantity", "1000 kg"), "value_1000bef": ("Value", "1000 BEF"), "value_100eur": ("Value", "100 EUR")}
ORDER = list(GROUNDS)


def main():
    build, out = json.load(open(sys.argv[1], encoding="utf-8")), Path(sys.argv[2])
    out.mkdir(parents=True, exist_ok=True)
    integrity.clean_provisional(build)
    gate, K = integrity.fishing(build)
    cell = {K(d): d for d in build if d["table"] == "landed_belgium"}
    integrity.write_manifest(out / "fishing-grounds-integrity-v1.csv", gate, lambda k: {
        "fishing_ground": k[0], "measure": k[1], "period": k[2], "value": cell[k]["value"], "basis": cell[k]["method"],
        "pdfs_agree": cell[k]["pdfs_agree"], "earlier_printing": cell[k].get("provisional_value") or "",
        "source_pdf": cell[k]["sources"][0][0], "source_page": cell[k]["sources"][0][1]})
    build = [d for d in build if d["table"] != "landed_belgium" or K(d) not in gate.withheld]
    rows = sorted((d for d in build if d["table"] == "landed_belgium"), key=lambda d: (ORDER.index(d["ground"]), d["measure"], d["period"]))
    sources, sidx, data = [], {}, []
    for d in rows:
        pdf, page = d["sources"][0]
        if pdf not in sidx: sidx[pdf] = len(sources); sources.append(pdf)
        v = d["value"]; v = int(v) if v == int(v) else v
        p = d.get("provisional_value"); p = None if p is None else (int(p) if p == int(p) else p)
        data.append([d["ground"], d["measure"], d["period"], v, "a" if d["method"] == "checked" else "c", d["pdfs_agree"], p, sidx[pdf], page])
    meta = {"version": "2026-12-19.2", "integrity": integrity.summary(gate, K), "grounds": GROUNDS, "measures": MEASURES, "source_base": "https://doc.statbel.fgov.be/publications/S510.A1/"}
    json.dump({**meta, "sources": sources, "rows": data}, open(out / "fishing-grounds-v1.json", "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
    with open(out / "fishing-grounds-v1.csv", "w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow(["fishing_ground", "ground_nl", "ground_fr", "measure", "unit", "period", "period_type", "value", "basis", "pdfs_agree",
                    "provisional_value", "source_pdf", "source_page"])
        for g, me, pe, v, m, n, p, si, pg in data:
            w.writerow([g, GROUNDS[g][0], GROUNDS[g][1], MEASURES[me][0].lower(), MEASURES[me][1], pe, "month" if "-" in pe else "year",
                        v, "checked" if m == "a" else "consensus", n, "" if p is None else p, sources[si], pg])
    print(len(data), "rows", {f.name: f.stat().st_size // 1024 for f in out.iterdir()})


if __name__ == "__main__":
    main()
