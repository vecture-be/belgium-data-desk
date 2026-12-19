"""Write the public milk collection files from the checked build (milk_build.py output).

public/historical-data/dairy/milk-collection-v1.json (page data) and milk-collection-v1.csv (catalogue distribution).
usage: python release_milk.py BUILD.json OUT_DIR
"""
import csv, json, sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).parent))
import integrity

CLASSES = {"ordinary": ("Gewone melk", "Lait ordinaire", "Ordinary milk"), "AA": ("Melk AA", "Lait AA", "AA milk"),
           "A": ("Melk A", "Lait A", "A milk"), "total": ("Totaal zonder onderscheid in gehalte", "Total (toutes teneurs)", "All milk"),
           "cream": ("Room", "Crème", "Cream"), "skimmed": ("Magere melk", "Lait écrémé", "Skimmed milk")}
MEASURES = {"milk_1000l": ("Quantity", "1000 l"), "milk_fat_pct": ("Fat content", "%"), "milk_fat_gl": ("Fat content", "g/l"),
            "cream_1000kg": ("Quantity", "1000 kg"), "cream_1000l": ("Quantity", "1000 l"), "cream_fat_pct": ("Fat content", "%")}
ORDER = list(CLASSES)


def main():
    build, out = json.load(open(sys.argv[1], encoding="utf-8")), Path(sys.argv[2])
    out.mkdir(parents=True, exist_ok=True)
    # Retain visually adjudicated rows on regeneration; never silently replace a
    # different machine reading (it may be a genuine revision).
    verified = json.loads(Path(__file__).with_name("milk_1971_verified.json").read_text(encoding="utf-8"))["records"]
    key = lambda d: (d["class"], d["measure"], d["period"])
    integrity.clean_provisional(build)
    by_key = {key(d): d for d in build}
    for d in verified:
        k = key(d)
        if k in by_key and by_key[k]["value"] != d["value"]:
            raise ValueError(f"1971 source revision requires adjudication: {k}")
        by_key[k] = d
    # The 1972 issues printed the 1971 annual totals the transcription records; the later issues printed revisions
    # (e.g. skimmed milk 860 -> 5,132). The published value is the revision; the 1972 printing is its earlier printing.
    printed72 = json.loads(Path(__file__).with_name("milk_1971_verified.json").read_text(encoding="utf-8"))["annual_1971_as_printed_in_1972"]
    for name, v72 in printed72.items():
        cls, unit = name.rsplit("_", 1)
        d = by_key.get((cls, ("cream_" if cls == "cream" else "milk_") + unit, "1971"))
        if d and d["value"] != v72 and d.get("provisional_value") is None:
            d["provisional_value"] = v72
    build = list(by_key.values())
    gate, K = integrity.milk(build, anchors=verified)
    cell = {K(d): d for d in build}
    integrity.write_manifest(out / "milk-collection-integrity-v1.csv", gate, lambda k: {
        "product": k[0], "measure": k[1], "period": k[2], "value": cell[k]["value"], "basis": cell[k]["method"],
        "pdfs_agree": cell[k]["pdfs_agree"], "earlier_printing": cell[k].get("provisional_value") or "",
        "source_pdf": cell[k]["sources"][0][0], "source_page": cell[k]["sources"][0][1]})
    build = [d for d in build if K(d) not in gate.withheld]
    rows = sorted(build, key=lambda d: (ORDER.index(d["class"]), d["measure"], d["period"]))
    sources, sidx, data = [], {}, []
    for d in rows:
        pdf, page = d["sources"][0]
        if pdf not in sidx: sidx[pdf] = len(sources); sources.append(pdf)
        v = d["value"]; v = int(v) if v == int(v) else v
        p = d.get("provisional_value"); p = None if p is None else (int(p) if p == int(p) else p)
        data.append([d["class"], d["measure"], d["period"], v, "a" if d["method"] == "checked" else "c", d["pdfs_agree"], p, sidx[pdf], page])
    meta = {"version": "2026-12-19.2", "integrity": integrity.summary(gate, K), "classes": CLASSES, "measures": MEASURES,
            "source_base": "https://doc.statbel.fgov.be/publications/S510.A1/"}
    json.dump({**meta, "sources": sources, "rows": data}, open(out / "milk-collection-v1.json", "w", encoding="utf-8"),
              ensure_ascii=False, separators=(",", ":"))
    with open(out / "milk-collection-v1.csv", "w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow(["product", "product_nl", "product_fr", "measure", "unit", "period", "period_type", "area_nis", "area",
                    "value", "basis", "pdfs_agree", "provisional_value", "source_pdf", "source_page"])
        for c, me, pe, v, m, n, p, si, pg in data:
            w.writerow([c, CLASSES[c][0], CLASSES[c][1], MEASURES[me][0].lower().replace(" ", "_"), MEASURES[me][1], pe,
                        "month" if "-" in pe else "year", "01000", "Belgium", v, "checked" if m == "a" else "consensus", n,
                        "" if p is None else p, sources[si], pg])
    print(len(data), "rows", {f.name: f.stat().st_size // 1024 for f in out.iterdir()})


if __name__ == "__main__":
    main()
