"""Check and release the Statbel property-sales national series (S440.A1).

Inputs are committed research files; no network, no PDF access:
  research/pdf-pilots/property-sales/scan-transcription.csv   (BEF editions, as printed)
  research/pdf-pilots/property-sales/text-layer-observations.csv (EUR editions, text layer)

Every printed row is checked three ways before any value is released:
  1. arithmetic: printed average = proceeds / sales (or / area for land), within rounding;
  2. editions: the same year printed in several editions must agree;
  3. currency: where a year is printed in BEF and in EUR, EUR x 40.3399 must equal BEF.
A value is released only from a row that passes (1), agrees with every other passing
edition (2), and, where both currencies exist, passes (3). Failures are reported, never fixed.

  python scripts/release-property-sales.py            # write report and merge into preview JSON
  python scripts/release-property-sales.py --check    # fail if committed files are stale
"""
import argparse
import csv
import json
import sys
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PILOT = ROOT / "research/pdf-pilots/property-sales"
PREVIEW = ROOT / "public/historical-data/observations-v1.json"
VERSION = "2026-12-05.2"
BEF_PER_EUR = 40.3399
BASE = "https://doc.statbel.fgov.be/publications/S440.A1/S440.A1N_Verkoop_immo_{}.pdf"
EDITIONS = {  # edition -> (catalogue id, sha256 of the downloaded PDF)
    1985: ("national:Q13575#ID", "3a27af3888f35e6512ab36c38c0dd50eb5672b14def7d4df1f84c65735940b8e"),
    1988: ("national:Q13578#ID", "dcff99dc9853a58ba06e177481a9af32a5aee6dc3795eeee50f87c289263485b"),
    1995: ("national:Q13585#ID", "1216de26c1bc7fbf94d0dc9b509d7f88fed82bc9c4ec198147ed4de7e18194bf"),
    1998: ("national:Q13588#ID", "c5c651a2e8d59a7ba6b1dc6e6c8db60d79f5e4a88bf3eb56a3553c438fd88f6b"),
    2001: ("national:Q13591#ID", "0acc5270403ebf41c4e4eb66e4536c0a16202511c9f39c21fdd0ca9212875cd9"),
    2004: ("national:Q13594#ID", "95c39b3d68ac1b56e5063a5d9839435e9d0e5fc1e473fc9430ef0f306f2d9e9e"),
}
LAND = "building_land"
SCOPES = ["houses", "villas", "apartments", LAND]
METRICS = {
    "sales": "count of buildings, apartments or building-land parcels sold",
    "area_are": "are (100 m²) of building land sold",
    "proceeds_1000_bef": "1,000 Belgian francs",
    "average_price_1000_bef": "1,000 Belgian francs per building or apartment",
    "average_price_bef_per_m2": "Belgian francs per m² of building land",
    "proceeds_eur": "euro",
    "average_price_eur": "euro per building or apartment",
    "average_price_eur_per_m2": "euro per m² of building land",
}


def num(v):
    if v in ("", None):
        return None
    return float(v) if "." in v else int(v)


def load():
    rows = []
    with (PILOT / "scan-transcription.csv").open(encoding="utf-8") as f:
        for r in csv.DictReader(f):
            rows.append({"edition": int(r["edition"]), "page": int(r["pdf_page"]), "scope": r["category"],
                         "year": int(r["year"]), "currency": "BEF", "sales": num(r["count"]),
                         "area_are": num(r["area_are"]), "proceeds": num(r["proceeds_1000_bef"]),
                         "average": num(r["avg_price"])})
    with (PILOT / "text-layer-observations.csv").open(encoding="utf-8") as f:
        for r in csv.DictReader(f):
            if r["category"] not in SCOPES:
                continue  # other groups are released from the automatic family run
            if r["source_sha256"] != EDITIONS[int(r["edition"])][1]:
                raise SystemExit(f"text layer for edition {r['edition']} came from a different PDF")
            rows.append({"edition": int(r["edition"]), "page": int(r["pdf_page"]), "scope": r["category"],
                         "year": int(r["year"]), "currency": "EUR", "sales": num(r["count"]),
                         "area_are": num(r["area_are"]), "proceeds": num(r["proceeds_eur"]),
                         "average": num(r["avg_price"])})
    return rows


def arithmetic(r):
    """Return None if the printed average follows from the printed totals, else a reason."""
    # Printed totals are themselves rounded (±0.5 in their last unit), so accept the
    # printed average if it is the rounding of any value the true totals allow.
    p_lo, p_hi = r["proceeds"] - 0.5, r["proceeds"] + 0.5
    if r["scope"] == LAND:
        # BEF: (1,000 F x 1000) / (are x 100) -> F/m², printed as integer.
        # EUR: euro / (are x 100) -> €/m², printed with two decimals.
        scale = 10 if r["currency"] == "BEF" else 0.01
        lo, hi = p_lo * scale / (r["area_are"] + 0.5), p_hi * scale / (r["area_are"] - 0.5)
        # Euro averages were converted from franc computations: allow one printed
        # unit (one cent) rather than half. Franc averages keep the strict half unit.
        step = 1 if r["currency"] == "BEF" else 0.02
    else:
        lo, hi = p_lo / r["sales"], p_hi / r["sales"]
        step = 1
    if lo - step / 2 - 1e-9 <= r["average"] <= hi + step / 2 + 1e-9:
        return None
    return f"printed average {r['average']} but printed totals give {(lo + hi) / 2:.2f}"


def evaluate(rows):
    report = {"rows_read": len(rows), "arithmetic_failures": [], "edition_disagreements": [],
              "currency_failures": [], "currency_checks": 0, "withheld": []}
    for r in rows:
        r["failure"] = arithmetic(r)
        if r["failure"]:
            report["arithmetic_failures"].append({k: r[k] for k in ("edition", "page", "scope", "year", "currency", "failure")})
    groups = defaultdict(list)
    for r in rows:
        groups[(r["scope"], r["year"], r["currency"])].append(r)
    chosen = {}
    for key, rs in sorted(groups.items()):
        good = [r for r in rs if not r["failure"]]
        fields = ("sales", "area_are", "proceeds", "average")
        values = {tuple(r[f] for f in fields) for r in good}
        if len(values) > 1:
            report["edition_disagreements"].append({"scope": key[0], "year": key[1], "currency": key[2],
                "editions": [{"edition": r["edition"], **{f: r[f] for f in fields}} for r in good]})
            report["withheld"].append({"scope": key[0], "year": key[1], "currency": key[2], "reason": "editions disagree"})
            continue
        if not good:
            report["withheld"].append({"scope": key[0], "year": key[1], "currency": key[2], "reason": "no edition passes arithmetic"})
            continue
        first = min(good, key=lambda r: r["edition"])
        first["corroborated_by"] = sorted({r["edition"] for r in good} - {first["edition"]})
        chosen[key] = first
    # Currency check on every year printed in both currencies.
    for (scope, year, cur), r in list(chosen.items()):
        if cur != "EUR" or (scope, year, "BEF") not in chosen:
            continue
        b = chosen[(scope, year, "BEF")]
        report["currency_checks"] += 1
        problems = []
        if r["sales"] != b["sales"] or r["area_are"] != b["area_are"]:
            problems.append("sales or area differ between BEF and EUR editions")
        if abs(r["proceeds"] * BEF_PER_EUR / 1000 - b["proceeds"]) > 1:
            problems.append(f"EUR proceeds {r['proceeds']} x 40.3399 != {b['proceeds']} thousand BEF")
        if not problems:
            # Editions printing the year in the other currency confirm it after conversion.
            eur_eds = {x["edition"] for x in groups[(scope, year, "EUR")] if not x["failure"]}
            bef_eds = {x["edition"] for x in groups[(scope, year, "BEF")] if not x["failure"]}
            b["corroborated_by"] = sorted(set(b["corroborated_by"]) | eur_eds)
            r["corroborated_by"] = sorted((set(r["corroborated_by"]) | bef_eds) - {r["edition"]})
        if problems:
            report["currency_failures"].append({"scope": scope, "year": year, "problems": problems})
            for c in ("BEF", "EUR"):
                chosen.pop((scope, year, c))
                report["withheld"].append({"scope": scope, "year": year, "currency": c, "reason": "currency check failed"})
    return chosen, report


def source_id(r):
    return f"property{r['edition']}p{r['page']}"


def release(chosen):
    """One currency per period: BEF as printed up to 1998, EUR as printed from 1999."""
    out, sources = [], {}
    for (scope, year, cur), r in sorted(chosen.items(), key=lambda kv: (kv[0][1], SCOPES.index(kv[0][0]), kv[0][2])):
        if (cur == "BEF") != (year <= 1998):
            continue
        sid = source_id(r)
        cat, sha = EDITIONS[r["edition"]]
        sources[sid] = {"edition": r["edition"], "page": r["page"],
                        "table": "national summary (Tabel I.1)" if cur == "EUR" else "national summary since 1975",
                        "catalogue_id": cat, "url": BASE.format(r["edition"]), "sha256": sha}
        land = scope == LAND
        if cur == "BEF":
            metrics = {"sales": r["sales"], "proceeds_1000_bef": r["proceeds"],
                       ("average_price_bef_per_m2" if land else "average_price_1000_bef"): r["average"]}
        else:
            metrics = {"sales": r["sales"], "proceeds_eur": r["proceeds"],
                       ("average_price_eur_per_m2" if land else "average_price_eur"): r["average"]}
        if land:
            metrics["area_are"] = r["area_are"]
        for metric, value in metrics.items():
            out.append({"dataset": "property_sales", "year": year, "scope": scope, "metric": metric,
                        "value": value, "source": sid,
                        "corroborated_by": [f"{e}" for e in r["corroborated_by"]]})
    return out, sources


AUTO_SCOPES = ["commercial_buildings", "industrial_buildings", "industrial_land", "farmland", "pasture"]
AUTO_LAND = {"industrial_land", "farmland", "pasture"}


def release_auto():
    """Groups released from the fully automatic family run (family-consensus.json,
    the committed output of scripts/pdf-family-property-sales.py). Only values that
    at least two independent PDFs read identically, with every reading passing the
    row checks (or a clear majority outvoting a minority misreading), are released."""
    path = PILOT / "family-consensus.json"
    if not path.exists():
        return [], {}, {}
    out, sources, stats = [], {}, {"accepted": 0, "majority": 0, "withheld": defaultdict(int)}
    for e in json.loads(path.read_text(encoding="utf-8")):
        if e["category"] not in AUTO_SCOPES or (e["currency"] == "BEF") != (e["year"] <= 1998):
            continue
        if e["status"] not in ("accepted", "majority") or len(e["pdfs"]) < 2:
            stats["withheld"][e["status"]] += 1
            continue
        stats[e["status"]] += 1
        first = e["sources"][0]
        lang = "F" if "/S440.A1F_" in first["url"] else "N"
        sid = f"propertyauto{first['edition']}{lang}p{first['page']}"
        sources[sid] = {"edition": first["edition"], "page": first["page"], "table": "national summary",
                        "catalogue_id": first.get("catalogue_id"), "url": first["url"], "sha256": first["sha256"],
                        "method": "automatic OCR, cross-edition consensus"}
        land = e["category"] in AUTO_LAND
        cur = e["currency"].lower()
        metrics = {"sales": e["count"], f"proceeds_{'1000_bef' if cur == 'bef' else 'eur'}": e["proceeds"],
                   (f"average_price_{cur}_per_m2" if land else
                    ("average_price_1000_bef" if cur == "bef" else "average_price_eur")): e["average"]}
        if land:
            metrics["area_are"] = e["area_are"]
        editions = sorted({s["edition"] for s in e["sources"]} - {first["edition"]})
        for metric, value in metrics.items():
            out.append({"dataset": "property_sales", "year": e["year"], "scope": e["category"], "metric": metric,
                        "value": value, "source": sid, "corroborated_by": [str(x) for x in editions],
                        "method": "automatic", "agreeing_pdfs": len(e["pdfs"])})
    out.sort(key=lambda r: (r["year"], AUTO_SCOPES.index(r["scope"])))
    stats["withheld"] = dict(stats["withheld"])
    return out, sources, stats


DATASET = {
    "title": "Historical property sales in Belgium",
    "description": "National sales, proceeds and average prices of houses, villas, apartments and building land, 1975–2004, from Statbel's annual 'Verkopen van onroerende goederen'.",
    "metrics": METRICS,
    "scopes": SCOPES,
    "notes": [
        "houses = 'woonhuizen n.e.g.' (workers', employees' and town houses); villas = 'herenhuizen en villa's'; apartments; building_land = 'bouwgronden'. Definitions follow each edition.",
        "Normal sales, public and private, registered through notarial deeds. Prices exclude registration duties and notary costs.",
        "Values up to 1998 are in Belgian francs as printed; from 1999 in euro as printed. 1 EUR = 40.3399 BEF (fixed). Average prices are unadjusted for inflation and for changes in the mix of properties sold.",
        "For the four transcribed/text-layer categories, the printed average must follow from printed totals; passing editions must agree when multiple are available, and cross-currency checks apply where both BEF and EUR are printed. corroborated_by lists corroborating editions; single-edition observations are possible.",
        "Withheld because the printed average does not follow from the printed totals: houses 1989 and 1992 (1992 printed as 2,188 thousand BEF in two editions; totals and the printed index imply about 2,118) and building land 1986. The 1988 edition repeats the 1987 house average for 1988; the 1995 edition's consistent row is used instead.",
        "1986 and 1997–1998 come from one edition each; later Statbel revisions are not reflected.",
    ],
}


def build():
    rows = load()
    chosen, report = evaluate(rows)
    released, sources = release(chosen)
    years = sorted({r["year"] for r in released})
    report.update({"released_values": len(released), "released_years": years,
                   "missing_years": [y for y in range(years[0], years[-1] + 1) if y not in years]})
    auto, auto_sources, auto_stats = release_auto()
    if auto:
        released += auto
        sources |= auto_sources
        report["automatic_family_release"] = {"values": len(auto), **auto_stats}
    data = json.loads(PREVIEW.read_text(encoding="utf-8"))
    data["rows"] = [r for r in data["rows"] if r["dataset"] != "property_sales"] + released
    data["sources"] = {k: v for k, v in data["sources"].items() if not k.startswith("property")} | sources
    dataset = dict(DATASET)
    if auto:
        dataset["scopes"] = SCOPES + AUTO_SCOPES
        dataset["description"] = ("National sales, proceeds and average prices of houses, villas, apartments, building land, "
                                  "commercial and industrial buildings, industrial land, farmland and pasture, 1975–2004, "
                                  "from Statbel's annual 'Verkopen van onroerende goederen' / 'Ventes de biens immobiliers'.")
        dataset["notes"] = DATASET["notes"] + [
            "Rows with method = automatic (commercial_buildings, industrial_buildings, industrial_land, farmland, pasture) were "
            "extracted without hand transcription from all Dutch and French editions: each value passed the row checks and was read "
            "identically from at least two independent PDFs (agreeing_pdfs), or by a clear majority outvoting a misreading. The same "
            "procedure reproduced every hand-verified value it recovered for the other four groups with no mismatch.",
        ]
    data["datasets"]["property_sales"] = dataset
    data["version"] = VERSION
    data["attribution"] = "Source: Statbel (Directorate-General Statistics – Statistics Belgium). Selected factual values extracted from historical publications; field labels translated; not an official Statbel distribution or endorsement."
    data["rights_note"] = "Statbel's current archive catalogue and CC BY 4.0 policy are cited as reuse evidence. Older printed copyright notices may differ; only selected factual aggregate data are reproduced, not document images or text."
    data["review_note"] = "Mixed extraction methods: selected values transcribed or extracted from PDF text and checked against source pages, plus automatic OCR values released under cross-PDF consensus checks. No independent human review. Unresolved observations are withheld."
    metadata = {k: data[k] for k in ("version", "status", "review_note", "rights_note", "attribution", "licence", "licence_evidence")}
    data["dataset_metadata"] = {
        "inland_navigation": {**metadata, "review_note": "Selected aggregate figures visually checked against original PDF pages by AI-assisted review. No independent human review. Unresolved fields and OCR-only values are excluded; further revisions are possible."},
        "television_registrations": {**metadata, "review_note": "Selected aggregate figures visually checked against original PDF pages by AI-assisted review. No independent human review. Unresolved fields and OCR-only values are excluded; further revisions are possible."},
        "property_sales": {**metadata, "review_note": "Mixed national property series: houses, villas, apartments and building land are transcribed or text-layer extracted and checked; five additional categories use automatic extraction without hand transcription, requiring at least two agreeing PDFs and row arithmetic checks. No independent human review. See each row's method and agreeing_pdfs; single-edition observations are possible in the first four categories."},
    }
    return data, report


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--check", action="store_true", help="fail if committed outputs differ")
    args = ap.parse_args()
    data, report = build()
    outputs = {PREVIEW: json.dumps(data, ensure_ascii=False, indent=2) + "\n",
               PILOT / "validation.json": json.dumps(report, ensure_ascii=False, indent=2) + "\n"}
    if args.check:
        stale = [str(p.relative_to(ROOT)) for p, text in outputs.items() if p.read_text(encoding="utf-8") != text]
        if stale:
            sys.exit("stale: " + ", ".join(stale) + " (run scripts/release-property-sales.py)")
    else:
        for p, text in outputs.items():
            p.write_text(text, encoding="utf-8", newline="\n")
    print(f"{report['rows_read']} printed rows; {len(report['arithmetic_failures'])} arithmetic failure(s); "
          f"{len(report['edition_disagreements'])} edition disagreement(s); {report['currency_checks']} currency checks, "
          f"{len(report['currency_failures'])} failed; {report['released_values']} values released; "
          f"missing years {report['missing_years']}")


if __name__ == "__main__":
    main()
