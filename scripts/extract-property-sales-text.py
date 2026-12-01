"""Read Statbel property-sales summary table I.1 from text-layer editions (2001, 2004).

Local files only; no network. Emits one row per printed category/year with the
values exactly as printed (euro amounts, Belgian thousands separators removed).
Usage:
  python scripts/extract-property-sales-text.py 2001=N_2001.pdf 2004=N_2004.pdf \
    --out research/pdf-pilots/property-sales/text-layer-observations.csv
"""
import argparse
import csv
import hashlib
import io
import re
from pathlib import Path

import pdfplumber

MAX_BYTES = 30 * 1024 * 1024
# Dutch and French editions. Accented letters may arrive as U+FFFD, which is
# normalised to "€" below, hence "." wildcards in the French names.
CATEGORIES = [
    (re.compile(r"(Woonhuizen|Maisons d'habitations?)"), "houses"),
    (re.compile(r"(Appartementen|Appartements)"), "apartments"),
    (re.compile(r"(Herenhuizen en villa's|Maisons? de ma.tre et villas)"), "villas"),
    (re.compile(r"(Bouwgronden|Terrains . b.tir)"), "building_land"),
    (re.compile(r"(Handelsgebouwen|B.timents . caract.re commercial)"), "commercial_buildings"),
    (re.compile(r"(Industri.le gebouwen|B.timents . caract.re industriel)"), "industrial_buildings"),
    (re.compile(r"(Nijverheidsgronden|Terrains industriels)"), "industrial_land"),
    (re.compile(r"(Teelgronden|Terres de culture)"), "farmland"),
    (re.compile(r"(Weiden|Prairies)"), "pasture"),
]
# Printed row labels -> field. Index rows are derived and deliberately skipped.
FIELDS = {"Aantal": "count", "Nombre": "count", "Totaal in a": "area_are", "Totale en a": "area_are",
          "Totaal in €": "proceeds_eur", "Totale en €": "proceeds_eur",
          "Waarde in €": "avg_price", "Valeur en €": "avg_price"}
YEARS = re.compile(r"^((?:\d{4} ){6}\d{4})$")
NUM = r"\d{1,3}(?:\.\d{3})*(?:,\d+)?"  # value rows use dots; spaced groups occur only in skipped index rows


def number(text):
    text = text.replace(".", "")
    return float(text.replace(",", ".")) if "," in text else int(text)


def parse_page(text):
    """Yield (category, year, field, value) from one table I.1 page."""
    category, years = None, None
    lines = [raw.strip().replace("�", "€") for raw in text.splitlines()]
    for i, line in enumerate(lines):
        m = YEARS.match(line)
        if m:
            continue
        if i + 1 < len(lines) and YEARS.match(lines[i + 1]):
            # A heading is the line directly above a year row; other groups
            # (industrial land, pasture, ...) switch the category off.
            category = next((c for rx, c in CATEGORIES if rx.fullmatch(line)), None)
            years = [int(y) for y in lines[i + 1].split()] if category else None
            continue
        if not (category and years):
            continue
        for label, field in FIELDS.items():
            if line.startswith(label + " "):
                values = re.findall(NUM, line[len(label):])
                if len(values) != len(years):
                    raise ValueError(f"{category} {label}: {len(values)} values for {len(years)} years: {line!r}")
                for y, v in zip(years, values):
                    yield category, y, field, number(v)


def extract(edition, pdf):
    data = pdf.read_bytes()
    if len(data) > MAX_BYTES or not data.startswith(b"%PDF-"):
        raise ValueError(f"{pdf}: not a PDF within the size cap")
    digest = hashlib.sha256(data).hexdigest()
    rows = {}
    with pdfplumber.open(io.BytesIO(data)) as doc:
        for number_, page in enumerate(doc.pages[:30], 1):
            text = page.extract_text() or ""
            if not any(k in text for k in ("Absolute cijfers", "Tabel I.1", "Chiffres absolus", "Tableau I.1")):
                continue
            for category, year, field, value in parse_page(text):
                key = (category, year)
                row = rows.setdefault(key, {"edition": edition, "pdf_page": number_, "category": category,
                                            "year": year, "source_sha256": digest})
                row[field] = value
    for (category, _), row in rows.items():
        row["avg_price_unit"] = "EUR_per_m2" if category in ("building_land", "industrial_land", "farmland", "pasture") else "EUR"
    return list(rows.values())


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("inputs", nargs="+", help="EDITION=path.pdf")
    ap.add_argument("--out", type=Path, required=True)
    args = ap.parse_args()
    rows = []
    for item in args.inputs:
        edition, path = item.split("=", 1)
        rows += extract(int(edition), Path(path))
    rows.sort(key=lambda r: (r["edition"], r["category"], r["year"]))
    cols = ["edition", "pdf_page", "category", "year", "count", "area_are", "proceeds_eur", "avg_price",
            "avg_price_unit", "source_sha256"]
    with args.out.open("w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, cols, lineterminator="\n")
        w.writeheader()
        w.writerows(rows)
    print(f"{len(rows)} category-year rows from {len(args.inputs)} edition(s) -> {args.out}")


if __name__ == "__main__":
    main()
