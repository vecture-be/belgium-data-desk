"""Write the public PRODCOM files from prodcom_build.py output.
usage: python release_prodcom.py BUILD.json OUT_DIR"""
import csv, io, json, sys
from pathlib import Path

UNITS = {"1000bef": "1000 BEF", "1000eur": "1000 EUR"}


def main():
    build = json.load(io.open(sys.argv[1], encoding="utf-8")); out = Path(sys.argv[2]); out.mkdir(parents=True, exist_ok=True)
    rows = sorted(build, key=lambda d: (d["table"], d["code"], d["period"]))
    sources, sidx, data, desc = [], {}, [], {}
    label_evidence = []
    for d in rows:
        pdf, page = d["sources"][0]
        label_evidence.append({"table": d["table"], "code": d["code"], "unit": d["unit"], "period": d["period"],
                               "value": d["value"], "value_source": [pdf, page], "label_sources": d.get("label_sources", [])})
        if pdf not in sidx: sidx[pdf] = len(sources); sources.append(pdf)
        v = d["value"]; v = int(v) if v == int(v) else v
        p = d.get("provisional_value"); p = None if p is None else (int(p) if p == int(p) else p)
        desc.setdefault(d["code"], d["desc"])
        data.append([d["table"], d["code"], d["unit"], d["period"], v, d["pdfs_agree"], p, sidx[pdf], page])
    meta = {"version": "2026-12-14.1", "units": UNITS, "source_base": "https://doc.statbel.fgov.be/publications/S600.A2/"}
    json.dump({**meta, "sources": sources, "descriptions": desc, "rows": data}, open(out / "prodcom-v1.json", "w", encoding="utf-8"),
              ensure_ascii=False, separators=(",", ":"))
    # Separate evidence sidecar keeps the established CSV and compact JSON schemas stable.
    (out / "prodcom-label-evidence-v1.json").write_text(json.dumps(label_evidence, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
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
