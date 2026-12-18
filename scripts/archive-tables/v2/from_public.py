"""Rebuild a release script's input (BUILD.json) from the published files, so a release-level change
(integrity gate, labels) can be re-applied without re-running OCR. Only fields the release scripts read are
restored: the first source of each value, its method, agreeing PDFs and earlier printing.
usage: python from_public.py FAMILY PUBLIC_DIR OUT.json     (FAMILY: slaughter | milk | fishing | prodcom)"""
import json, sys
from pathlib import Path


def load(p):
    return json.loads(Path(p).read_text(encoding="utf-8"))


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
        d = load(pub / "prodcom-v1.json")
        for tb, code, unit, pe, v, n, p, si, pg in d["rows"]:
            build.append({"table": tb, "code": code, "unit": unit, "period": pe, "value": v, "pdfs_agree": n,
                          "provisional_value": p, "desc": d["descriptions"].get(code, {}), "sources": [[d["sources"][si], pg]]})
    else:
        raise SystemExit(f"unknown family {fam}")
    Path(out).write_text(json.dumps(build, ensure_ascii=False), encoding="utf-8")
    print(fam, len(build), "values")


if __name__ == "__main__":
    main()
