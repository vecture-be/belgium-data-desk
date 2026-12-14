"""Release property sales by region, province and arrondissement (Statbel S440.A1, part A).

Input: research/pdf-pilots/property-sales-regional/regional-candidates.json, the committed
output of `scripts/pdf-family-regional.py parse` (OCR words come from CI). Output:
public/historical-data/observations-regional-v1.json and a validation report.

A value is released only when, for its year and property group:
  * the column groups were identified by the national anchor: the Belgium totals of
    public + private sales reproduce the released national series exactly (counts) or
    to rounding (proceeds, area);
  * every component (public and private table; herenhuizen and villa's for villas)
    passed all administrative sum identities it takes part in (arrondissements ->
    province -> region -> Belgium) in at least one PDF;
  * no other PDF that also passed the identities read a different value.

  python scripts/release-property-regional.py          # write outputs
  python scripts/release-property-regional.py --check  # fail if outputs are stale
"""
import argparse
import importlib.util
import json
import sys
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PILOT = ROOT / "research/pdf-pilots/property-sales-regional"
OUT = ROOT / "public/historical-data/observations-regional-v1.json"
VERSION = "2026-12-05.1"

spec = importlib.util.spec_from_file_location("regional", ROOT / "scripts/pdf-family-regional.py")
REG = importlib.util.module_from_spec(spec)
spec.loader.exec_module(REG)

PROVINCE_NIS = {10: "10000", 20: "20000", 201: "20001", 202: "20002", 30: "30000", 40: "40000",
                50: "50000", 60: "60000", 70: "70000", 80: "80000", 90: "90000"}
REGION_NIS = {"flanders": "02000", "wallonia": "03000", "brussels": "04000"}
CATEGORIES = ["houses", "villas", "apartments", "building_land"]


def area_of(unit):
    kind, key = unit
    if kind == "arrondissement":
        nl, fr = REG.ARRONDISSEMENTS[key]
        return f"{key}000", {"level": "arrondissement", "name_nl": f"Arrondissement {nl}", "name_fr": f"Arrondissement {fr}"}
    if kind == "province":
        nl, fr = REG.PROVINCES[key]
        return PROVINCE_NIS[key], {"level": "province", "name_nl": f"Provincie {nl}", "name_fr": f"Province {fr}"}
    if kind == "region":
        nl, fr = REG.REGIONS[key][0], REG.REGIONS[key][-2 if key == "brussels" else -1]
        return REGION_NIS[key], {"level": "region", "name_nl": nl, "name_fr": fr}
    return None, None


def build():
    candidates = json.loads((PILOT / "regional-candidates.json").read_text(encoding="utf-8"))
    rows, sources, areas, stats = [], {}, {}, Counter()
    for e in candidates:
        stats[e["status"]] += 1
        if e["status"] not in ("agreed", "checked_single") or e["unit"][0] == "belgium":
            continue
        code, meta = area_of(tuple(e["unit"]))
        if code is None:
            continue
        areas[code] = meta
        first = e["sources"][0]
        sid = f"regional{first['edition']}{first['lang']}"
        sources[sid] = {"edition": first["edition"], "page": min(first["pages"]),
                        "pages": first["pages"], "table": "tables 1-4 by administrative unit",
                        "catalogue_id": first.get("catalogue_id"), "url": first["url"], "sha256": first["sha256"],
                        "method": "automatic OCR, administrative sum identities, national anchor"}
        others = sorted({f"{s['edition']} ({s['lang'].upper()})" for s in e["sources"][1:]})
        cur = e["currency"].lower()
        metrics = {"sales": e["values"]["sales"],
                   ("proceeds_1000_bef" if cur == "bef" else "proceeds_eur"): e["values"]["proceeds"]}
        if "area_are" in e["values"]:
            metrics["area_are"] = e["values"]["area_are"]
        for metric, value in metrics.items():
            rows.append({"dataset": "property_sales_regional", "year": e["year"], "scope": e["category"],
                         "area": code, "metric": metric, "value": value, "source": sid,
                         "corroborated_by": others, "method": "automatic",
                         "check": "agreed" if e["status"] == "agreed" else "checked"})
    rows.sort(key=lambda r: (r["year"], CATEGORIES.index(r["scope"]), r["area"], r["metric"]))
    years = sorted({r["year"] for r in rows})
    data = {
        "version": VERSION,
        "status": "source_checked_preview",
        "attribution": "Source: Statbel (Directorate-General Statistics – Statistics Belgium), 'Verkopen van onroerende goederen' / "
                       "'Ventes de biens immobiliers'. Values extracted automatically from historical publications; not an official Statbel "
                       "distribution or endorsement.",
        "licence": "https://creativecommons.org/licenses/by/4.0/",
        "licence_evidence": "https://statbel.fgov.be/en/cc-40",
        "rights_note": "The archive DCAT distribution metadata declares CC BY 4.0 for each source PDF. Only factual aggregate "
                       "figures are reproduced, not document images or text.",
        "review_note": "Extracted by OCR without hand transcription. Released only where the column groups reproduce the "
                       "released national series and every value passes the administrative sum identities. No independent "
                       "human review.",
        "sources": sources,
        "datasets": {"property_sales_regional": {
            "title": "Historical property sales by region, province and arrondissement",
            "description": f"Number sold and proceeds (and area for building land) of houses, villas, apartments and building "
                           f"land, public and private sales combined, {years[0] if years else ''}–{years[-1] if years else ''} "
                           f"for the years that passed all checks.",
            "metrics": {"sales": "count of buildings, apartments or building-land parcels sold",
                        "proceeds_1000_bef": "1,000 Belgian francs", "proceeds_eur": "euro",
                        "area_are": "are (100 m²) of building land sold"},
            "scopes": CATEGORIES,
            "areas": dict(sorted(areas.items())),
            "notes": [
                "Normal sales, public and private combined (Statbel tables 1+3 for buildings, 2+4 for land). villas = "
                "'herenhuizen en -woningen' + 'villa's'. Areas use NIS codes; provinces before 1995 include Brabant (20000), "
                "split from 1995 into Vlaams-Brabant (20001) and Waals-Brabant (20002).",
                "Correction 2026-12-05: Verviers is REFNIS 63000 and Waremme/Borgworm is 64000. Earlier releases "
                "transposed these identifiers; the original extracted numerical values are unchanged.",
                "No averages are published here: the regional tables print totals only. Divide proceeds by sales for a "
                "nominal average, which mixes property types and sizes.",
                "check = agreed: the Dutch and French editions both passed and agree; check = checked: one edition passed "
                "all sum identities and no passing edition disagrees.",
                "Years and groups missing here did not pass the checks (mostly before 1995, where bold total rows are "
                "poorly legible in the scans). See research/pdf-pilots/property-sales-regional/README.md.",
            ],
        }},
        "rows": rows,
    }
    report = {"candidates": dict(stats), "released_values": len(rows), "released_years": years,
              "by_year_category": dict(Counter(f"{r['year']} {r['scope']}" for r in rows if r["metric"] == "sales")),
              "areas": len(areas)}
    return data, report


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--check", action="store_true")
    a = ap.parse_args()
    data, report = build()
    outputs = {OUT: json.dumps(data, ensure_ascii=False, indent=1) + "\n",
               PILOT / "validation.json": json.dumps(report, ensure_ascii=False, indent=1) + "\n"}
    if a.check:
        stale = [str(p.relative_to(ROOT)) for p, text in outputs.items() if p.read_text(encoding="utf-8") != text]
        if stale:
            sys.exit("stale: " + ", ".join(stale))
    else:
        for p, text in outputs.items():
            p.write_text(text, encoding="utf-8", newline="\n")
    print(json.dumps({k: v for k, v in report.items() if k != "by_year_category"}))


if __name__ == "__main__":
    main()
