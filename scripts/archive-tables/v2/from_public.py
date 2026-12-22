"""Rebuild a release script's input (BUILD.json) from the published files, so a release-level change
(integrity gate, labels) can be re-applied without re-running OCR. Only fields the release scripts read are
restored: the first source of each value, its method, agreeing PDFs and earlier printing.
The withheld values are read back from the integrity manifest, so the gate decides on them again (--published-only leaves
them out: the published values alone must pass the gate).
usage: python from_public.py FAMILY PUBLIC_DIR OUT.json [--published-only]     (FAMILY: slaughter | milk | fishing | prodcom)"""
import csv, json, sys
from pathlib import Path


def load(p):
    return json.loads(Path(p).read_text(encoding="utf-8"))


# manifest column -> build field, per family (value, pdfs_agree, earlier printing, basis and source are common)
MANIFEST = {"slaughter": ("slaughter", {"channel": "table", "species": "species", "measure": "measure", "period": "period", "area_nis": "area"}),
            "milk": ("milk-collection", {"class": "class", "product": "class", "measure": "measure", "period": "period"}),
            "fishing": ("fishing-grounds", {"fishing_ground": "ground", "measure": "measure", "period": "period"}),
            "prodcom": ("prodcom", {"table": "table", "code": "code", "unit": "unit", "period": "period"})}


def withheld(fam, pub):
    name, cols = MANIFEST[fam]
    num = lambda t: None if t in ("", None) else int(t) if t.isdigit() else float(t)
    for r in csv.DictReader(open(pub / f"{name}-integrity-v1.csv", encoding="utf-8")):
        if r["status"] != "withheld":
            continue
        d = {f: r[c] for c, f in cols.items() if c in r}
        d.update(value=num(r["value"]), pdfs_agree=int(r["pdfs_agree"]), provisional_value=num(r["earlier_printing"]),
                 method=r.get("basis") or "checked", sources=[[r["source_pdf"], int(r["source_page"])]])
        if fam == "milk":
            d.update(table="milk_collection", area="01000")
        if fam == "fishing":
            d["table"] = "landed_belgium"
        yield d


def main():
    fam, pub, out = sys.argv[1], Path(sys.argv[2]), sys.argv[3]
    M = {"a": "checked", "c": "consensus"}
    build = []
    if fam == "slaughter":
        meta = load(pub / "meta-v1.json")
        for table in meta["tables"]:
            d = load(pub / f"{table}-v1.json")
            for sp, me, pe, ar, v, m, n, p, si, pg in d["rows"]:
                build.append({"table": table, "species": sp, "measure": me, "period": pe, "area": ar, "value": v, "method": M[m],
                              "pdfs_agree": n, "provisional_value": p, "sources": [[d["sources"][si], pg]]})
    elif fam == "milk":
        d = load(pub / "milk-collection-v1.json")
        for c, me, pe, v, m, n, p, si, pg in d["rows"]:
            build.append({"table": "milk_collection", "class": c, "measure": me, "period": pe, "area": "01000", "value": v,
                          "method": M[m], "pdfs_agree": n, "provisional_value": p, "sources": [[d["sources"][si], pg]]})
    elif fam == "fishing":
        d = load(pub / "fishing-grounds-v1.json")
        for g, me, pe, v, m, n, p, si, pg in d["rows"]:
            build.append({"table": "landed_belgium", "ground": g, "measure": me, "period": pe, "value": v, "method": M[m],
                          "pdfs_agree": n, "provisional_value": p, "sources": [[d["sources"][si], pg]]})
    elif fam == "prodcom":
        unit, method = {"1000 BEF": "1000bef", "EUR": "eur"}, {"typeset": "text", "checked": "checked", "consensus": "consensus"}
        for name in ("prodcom-v1.csv", "prodcom-annual-v1.csv"):
            for r in csv.DictReader(open(pub / name, encoding="utf-8")):
                build.append({"table": "value" if r["table"] == "delivery_value" else "qty", "code": r["code"], "unit": unit.get(r["unit"], r["unit"]),
                              "period": r["period"], "value": int(r["value"]), "pdfs_agree": int(r["pdfs_agree"]), "method": method[r["basis"]],
                              "provisional_value": int(r["provisional_value"]) if r["provisional_value"] else None,
                              "desc": {l: r[f"description_{l}_as_printed"] for l in ("nl", "fr") if r[f"description_{l}_as_printed"]},
                              "sources": [[r["source_pdf"], int(r["source_page"])]]})
    else:
        raise SystemExit(f"unknown family {fam}")
    if "--published-only" not in sys.argv:
        build += withheld(fam, pub)
    Path(out).write_text(json.dumps(build, ensure_ascii=False), encoding="utf-8")
    print(fam, len(build), "values")


if __name__ == "__main__":
    main()
