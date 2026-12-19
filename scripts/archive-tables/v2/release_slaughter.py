"""Write the public slaughter statistics files from the checked build (slaughter_build.py output).

One compact file per table: public/historical-data/slaughter/<table>-v1.json
  {table, labels, sources: [pdf, ...], rows: [[species, measure, period, area, value, method, pdfs_agree,
   provisional_or_null, source_index, page], ...]}
plus meta-v1.json (labels, areas, counts, method notes).
usage: python release_slaughter.py BUILD.json OUT_DIR
"""
import collections, json, sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).parent))
import integrity

TABLES = {
    "total": ("Totaal van de slachtingen", "Ensemble des abattages", "All slaughterings (fit for consumption)"),
    "public_abattoirs": ("Openbare slachthuizen", "Abattoirs publics", "Public abattoirs"),
    "private_abattoirs": ("Private/particuliere slachthuizen", "Abattoirs particuliers", "Private abattoirs"),
    "private_shops": ("Private slachterijen", "Tueries particulières", "Private slaughter shops"),
    "emergency": ("Noodslachtingen", "Abattages de nécessité", "Emergency slaughter"),
    "condemned": ("Afgekeurde dieren", "Saisies", "Condemned animals (unfit for consumption)"),
}
SPECIES = {
    "steers": ("Ossen", "Boeufs", "Steers"), "bulls": ("Stieren", "Taureaux", "Bulls"),
    "cows": ("Koeien", "Vaches", "Cows"), "heifers": ("Vaarzen", "Génisses", "Heifers"),
    "adult_cattle": ("Totaal groot vee", "Ensemble gros bétail", "Adult cattle, total"),
    "calves": ("Kalveren", "Veaux", "Calves"), "cattle": ("Totaal runderen", "Ensemble des bovidés", "Cattle, total"),
    "pigs": ("Varkens", "Porcs", "Pigs"), "sheep": ("Schapen en lammeren", "Moutons et agneaux", "Sheep and lambs"),
    "goats": ("Geiten en geitjes", "Chèvres et chevreaux", "Goats and kids"),
    "foals": ("Veulens", "Poulains", "Foals"), "horses": ("Andere paarden", "Autres chevaux", "Other horses"),
    "all": ("Alle dieren", "Ensemble des animaux", "All animals"),
}
MEASURES = {"head": ("Aantal", "Nombre", "Number of animals", "animals"),
            "live_weight_kg": ("Levend gewicht", "Poids vif", "Live weight", "kg"),
            "carcass_weight_kg": ("Geslacht gewicht", "Poids abattu", "Carcass weight", "kg")}
AREAS = {"01000": "Belgium", "02000": "Flemish Region", "03000": "Walloon Region", "04000": "Brussels-Capital Region",
         "10000": "Antwerpen", "20000": "Brabant (province until 1994)", "20001": "Vlaams-Brabant",
         "20002": "Brabant wallon", "30000": "West-Vlaanderen", "40000": "Oost-Vlaanderen", "50000": "Hainaut",
         "60000": "Liège", "70000": "Limburg", "80000": "Luxembourg", "90000": "Namur"}
SP_ORDER, ME_ORDER = list(SPECIES), list(MEASURES)


def main():
    build, out = json.load(open(sys.argv[1], encoding="utf-8")), Path(sys.argv[2])
    out.mkdir(parents=True, exist_ok=True)
    integrity.clean_provisional(build)
    gate, K = integrity.slaughter(build)
    cell = {K(d): d for d in build}
    integrity.write_manifest(out / "slaughter-integrity-v1.csv", gate, lambda k: {
        "channel": k[0], "species": k[1], "measure": k[2], "period": k[3], "area_nis": k[4], "value": cell[k]["value"],
        "basis": cell[k]["method"], "pdfs_agree": cell[k]["pdfs_agree"], "earlier_printing": cell[k].get("provisional_value") or "",
        "source_pdf": cell[k]["sources"][0][0], "source_page": cell[k]["sources"][0][1]})
    build = [d for d in build if K(d) not in gate.withheld]
    by = collections.defaultdict(list)
    for d in build:
        by[d["table"]].append(d)
    counts = {}
    for table, ds in by.items():
        sources, sidx, rows = [], {}, []
        for d in sorted(ds, key=lambda d: (SP_ORDER.index(d["species"]), d["area"], d["period"], ME_ORDER.index(d["measure"]))):
            pdf, page = d["sources"][0]
            if pdf not in sidx:
                sidx[pdf] = len(sources); sources.append(pdf)
            v = d["value"]; v = int(v) if v == int(v) else v
            p = d.get("provisional_value"); p = None if p is None else (int(p) if p == int(p) else p)
            rows.append([d["species"], d["measure"], d["period"], d["area"], v, "a" if d["method"] == "checked" else "c",
                         d["pdfs_agree"], p, sidx[pdf], page])
        json.dump({"table": table, "sources": sources, "rows": rows}, open(out / f"{table}-v1.json", "w", encoding="utf-8"),
                  ensure_ascii=False, separators=(",", ":"))
        # Plain CSV per channel: the catalogue record's distributions (preview_dataset, downloads, SQL lab).
        import csv
        with open(out / f"slaughter-{table.replace('_', '-')}-v1.csv", "w", newline="", encoding="utf-8") as f:
            w = csv.writer(f)
            w.writerow(["channel", "species", "species_nl", "species_fr", "measure", "unit", "period", "period_type",
                        "area_nis", "area", "value", "basis", "pdfs_agree", "provisional_value", "source_pdf", "source_page"])
            for sp, me, pe, ar, v, m, n, p, si, pg in rows:
                w.writerow([table, sp, SPECIES[sp][0], SPECIES[sp][1], me, MEASURES[me][3], pe,
                            "quarter" if "Q" in pe else "year", ar, AREAS[ar], v, "checked" if m == "a" else "consensus", n,
                            "" if p is None else p, sources[si], pg])
        counts[table] = len(rows)
    meta = {"version": "2026-12-19.1", "integrity": integrity.summary(gate, K), "tables": TABLES, "species": SPECIES, "measures": MEASURES, "areas": AREAS,
            "counts": counts, "source_base": "https://doc.statbel.fgov.be/publications/S510.A1/",
            "periods": [min(d["period"][:4] for d in build), max(d["period"][:4] for d in build)]}
    json.dump(meta, open(out / "meta-v1.json", "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    print(counts, {f.name: f.stat().st_size // 1024 for f in out.iterdir()})


if __name__ == "__main__":
    main()
