"""Write the public PRODCOM files from prodcom_build.py output.
  prodcom-annual-v1.csv, prodcom-v1.csv (months)   complete tables
  index-v1.json                                    products and their descriptions, for the search on the page
  division/NN-v1.json                              all figures of one product division (first two digits of the code)
usage: python release_prodcom.py BUILD.json OUT_DIR"""
import collections, csv, io, json, re, sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).parent))
import integrity

UNITS = {"1000bef": "1000 BEF", "eur": "EUR"}
BASIS = {"text": "typeset", "checked": "checked", "consensus": "consensus"}
VERSION = "2026-12-20.1"
COLUMNS = ["table", "code", "description_nl_as_printed", "description_fr_as_printed", "unit", "period", "period_type", "value", "pdfs_agree",
           "provisional_value", "source_pdf", "source_page", "basis"]


def clean_desc(t):
    """OCR leaves the hierarchy dashes, table rules ([ | quotes), the aggregate formula ("= 12.55+59") and words of
    the unit column ("x BEF", "kg") in the description. Wording is otherwise kept as printed (incl. "waarvan :")."""
    t = re.sub(r"^[\s\[\]|\"'`!*.,:;_~{}-]+", "", t or "")
    t = re.sub(r"^=\s*[\d.,+\s]+(?=[^\d.,+\s])", "", t)
    t = re.sub(r"\s+x\s*(?:1\s?000\s*)?BEF\b", "", t)
    t = re.sub(r"(?<![<>=\d])\s+(?:kg|m2|m3|l|st|p/st|pist|x|-)$", "", t)
    t = re.sub(r"\s*\|\s*", " ", t)
    return re.sub(r"\s{2,}", " ", t).strip(' "\'|')


def main():
    build = json.load(io.open(sys.argv[1], encoding="utf-8")); out = Path(sys.argv[2]); out.mkdir(parents=True, exist_ok=True)
    integrity.clean_provisional(build)
    gate, K = integrity.prodcom(build)
    cell = {K(d): d for d in build}
    integrity.write_manifest(out / "prodcom-integrity-v1.csv", gate, lambda k: {
        "table": k[0], "code": k[1], "unit": k[2], "period": k[3], "value": cell[k]["value"], "pdfs_agree": cell[k]["pdfs_agree"],
        "earlier_printing": cell[k].get("provisional_value") or "", "basis": cell[k]["method"],
        "source_pdf": cell[k]["sources"][0][0], "source_page": cell[k]["sources"][0][1]})
    rows = sorted((d for d in build if K(d) not in gate.withheld), key=lambda d: (d["table"] != "value", d["code"], d["unit"], d["period"]))
    integer = lambda v: None if v is None else int(v) if v == int(v) else v
    desc, divisions = {}, collections.defaultdict(list)
    for d in rows:
        desc.setdefault(d["code"], {l: clean_desc(t)[:160] for l, t in d["desc"].items() if clean_desc(t)})
        divisions["total" if d["code"] == "total" else d["code"][:2]].append(d)
    for name, monthly in (("prodcom-v1.csv", True), ("prodcom-annual-v1.csv", False)):
        with open(out / name, "w", newline="", encoding="utf-8") as f:
            w = csv.writer(f); w.writerow(COLUMNS)
            for d in rows:
                if ("-" in d["period"]) != monthly: continue
                p = integer(d.get("provisional_value"))
                w.writerow(["delivery_value" if d["table"] == "value" else "delivery_quantity", d["code"], desc[d["code"]].get("nl", ""),
                            desc[d["code"]].get("fr", ""), UNITS.get(d["unit"], d["unit"]), d["period"], "month" if monthly else "year", integer(d["value"]),
                            d["pdfs_agree"], "" if p is None else p, *d["sources"][0], BASIS[d["method"]]])
    (out / "division").mkdir(exist_ok=True)
    for old in (out / "division").glob("*.json"): old.unlink()
    dump = lambda p, x: p.write_text(json.dumps(x, ensure_ascii=False, separators=(",", ":")), encoding="utf-8", newline="\n")
    for div, ds in divisions.items():
        sources = sorted({d["sources"][0][0] for d in ds}); at = {s: i for i, s in enumerate(sources)}
        dump(out / "division" / f"{div}-v1.json", {"sources": sources, "rows": [
            [d["table"], d["code"], d["unit"], d["period"], integer(d["value"]), BASIS[d["method"]][0], d["pdfs_agree"], integer(d.get("provisional_value")),
             at[d["sources"][0][0]], d["sources"][0][1]] for d in ds]})
    count = collections.Counter(("monthly" if "-" in d["period"] else "annual") for d in rows)
    dump(out / "index-v1.json", {"version": VERSION, "integrity": integrity.summary(gate, K), "values": dict(count),
                                 "basis": dict(collections.Counter(BASIS[d["method"]] for d in rows)), "units": UNITS,
                                 "source_base": "https://doc.statbel.fgov.be/publications/S600.A2/", "codes": {c: [x.get("nl", ""), x.get("fr", "")] for c, x in sorted(desc.items())}})
    old = out / "prodcom-v1.json"
    if old.exists(): old.unlink()
    print(len(rows), "rows", dict(count), integrity.summary(gate, K), {f.name: f.stat().st_size // 1024 for f in out.iterdir() if f.is_file()},
          "largest division", max(f.stat().st_size for f in (out / "division").iterdir()) // 1024, "KB")


if __name__ == "__main__":
    main()
