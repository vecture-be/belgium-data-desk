"""Write the public PRODCOM files from prodcom_build.py output.
usage: python release_prodcom.py BUILD.json OUT_DIR"""
import csv, io, json, sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).parent))
import integrity

UNITS = {"1000bef": "1000 BEF", "1000eur": "1000 EUR"}


def clean_desc(t):
    """OCR leaves the hierarchy dashes, table rules ([ | quotes), the aggregate formula ("= 12.55+59") and words of
    the unit column ("x BEF", "kg") in the description. Wording is otherwise kept as printed (incl. "waarvan :")."""
    import re
    t = re.sub(r"^[\s\[\]|\"'`!*.,:;_~-]+", "", t or "")
    t = re.sub(r"^=\s*[\d.,+\s]+(?=[^\d.,+\s])", "", t)
    t = re.sub(r"\s+x\s*(?:1\s?000\s*)?BEF\b", "", t)
    t = re.sub(r"(?<![<>=\d])\s+(?:kg|m2|m3|l|st|-)$", "", t)
    t = re.sub(r"\s*\|\s*", " ", t)
    return re.sub(r"\s{2,}", " ", t).strip(' "\'|')


def main():
    build = json.load(io.open(sys.argv[1], encoding="utf-8")); out = Path(sys.argv[2]); out.mkdir(parents=True, exist_ok=True)
    integrity.clean_provisional(build)
    gate, K = integrity.prodcom(build)
    cell = {K(d): d for d in build}
    integrity.write_manifest(out / "prodcom-integrity-v1.csv", gate, lambda k: {
        "table": k[0], "code": k[1], "unit": k[2], "period": k[3], "value": cell[k]["value"], "pdfs_agree": cell[k]["pdfs_agree"],
        "earlier_printing": cell[k].get("provisional_value") or "", "source_pdf": cell[k]["sources"][0][0], "source_page": cell[k]["sources"][0][1]})
    build = [d for d in build if K(d) not in gate.withheld]
    rows = sorted(build, key=lambda d: (d["table"], d["code"], d["period"]))
    sources, sidx, data, desc = [], {}, [], {}
    for d in rows:
        pdf, page = d["sources"][0]
        if pdf not in sidx: sidx[pdf] = len(sources); sources.append(pdf)
        v = d["value"]; v = int(v) if v == int(v) else v
        p = d.get("provisional_value"); p = None if p is None else (int(p) if p == int(p) else p)
        desc.setdefault(d["code"], {k: clean_desc(v) for k, v in (d.get("desc") or {}).items() if clean_desc(v)})
        data.append([d["table"], d["code"], d["unit"], d["period"], v, d["pdfs_agree"], p, sidx[pdf], page])
    meta = {"version": "2026-12-19.2", "integrity": integrity.summary(gate, K), "units": UNITS, "source_base": "https://doc.statbel.fgov.be/publications/S600.A2/"}
    json.dump({**meta, "sources": sources, "descriptions": desc, "rows": data}, open(out / "prodcom-v1.json", "w", encoding="utf-8"),
              ensure_ascii=False, separators=(",", ":"))
    with open(out / "prodcom-v1.csv", "w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow(["table", "code", "description_nl_as_printed", "description_fr_as_printed", "unit", "period", "period_type", "value",
                    "pdfs_agree", "provisional_value", "source_pdf", "source_page"])
        for tb, code, unit, per, v, n, p, si, pg in data:
            w.writerow(["delivery_value" if tb == "value" else "delivery_quantity", code, desc[code].get("nl", ""), desc[code].get("fr", ""),
                        UNITS.get(unit, unit), per, "month" if "-" in per else "year", v, n, "" if p is None else p, sources[si], pg])
    print(len(data), "rows", {f.name: f.stat().st_size // 1024 for f in out.iterdir()})


if __name__ == "__main__":
    main()
