"""Run one whole PDF family end to end: Statbel property sales (S440.A1), all editions.

Fully automatic, no hand transcription: locate the national summary pages, extract
tables with the generic pipeline (scripts/pdf-ocr-tables.py), name each table from
the heading printed above it, then check every row and build a consensus across all
Dutch and French editions that print the same year. Outputs are review material;
nothing here publishes data.

Phase 1, per shard (network: the reviewed Statbel host only, via pdf-archive-batch.fetch):
  python scripts/pdf-family-property-sales.py extract AUDIT.json --out DIR --shard I --shards N
Phase 2, merge readings and evaluate against the released, hand-verified values:
  python scripts/pdf-family-property-sales.py merge DIR/readings-*.json --out DIR
"""
import argparse
import glob
import hashlib
import importlib.util
import json
import re
import subprocess
import tempfile
import time
from collections import Counter, defaultdict
from pathlib import Path

import pdfplumber

HERE = Path(__file__).resolve().parent


def load(name, file):
    spec = importlib.util.spec_from_file_location(name, HERE / file)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


OCR = load("pdf_ocr", "pdf-ocr-tables.py")
BATCH = load("pdf_batch", "pdf-archive-batch.py")
TEXT = load("prop_text", "extract-property-sales-text.py")

COLLECTION = "/publications/S440.A1/"
# Heading keywords, NL and FR. Order matters: villa headings also contain "huizen".
HEADINGS = [
    ("villas", re.compile(r"villa|herenhuizen|maisons de ma[iî]tre", re.I)),
    ("houses", re.compile(r"burgershuizen|woonhuizen|arbeiders|ouvri|bourgeois|habitation", re.I)),
    ("apartments", re.compile(r"appartement", re.I)),
    ("building_land", re.compile(r"bouwgrond|terrains? [àa] b[âa]tir", re.I)),
    ("industrial_land", re.compile(r"nijverheidsgrond|terrains? industri", re.I)),
    ("commercial_buildings", re.compile(r"handelsgebouw|commerci", re.I)),
    ("industrial_buildings", re.compile(r"industri.le gebouw|b.timents?\b.{0,25}industri", re.I)),
    ("farmland", re.compile(r"teelgrond|terres? de culture", re.I)),
    ("pasture", re.compile(r"\bweiden\b|prairies", re.I)),
]
LAND = {"building_land", "industrial_land", "farmland", "pasture"}
LOCATE = re.compile(r"burgershuizen|woonhuizen|ouvri|appartement|bouwgrond|b[âa]tir|villa|handelsgebouw|"
                    r"commerci|industri|nijverheid|teelgrond|terres de culture|weiden|prairies", re.I)
COLS = {7: ("building", ["year", "count", "count_index", "proceeds", "value_index", "average", "price_index"]),
        9: ("land", ["year", "count", "count_index", "area_are", "area_index", "proceeds", "value_index", "average", "price_index"])}
FIELDS = {"building": ["count", "proceeds", "average"], "land": ["count", "area_are", "proceeds", "average"]}
LOCATE_PAGES = range(3, 22)


def edition_of(url):
    years = [int(y) for y in re.findall(r"(19\d\d|20\d\d)", url.rsplit("/", 1)[-1])]
    return max(years) if years else None


def quick_text(page):
    """Page text for locating: text layer, else 200 dpi OCR (100 dpi misread the
    small print of the summary tables and missed 40 of 67 editions)."""
    if len(page.chars) >= 30:
        return page.extract_text() or "", "digital"
    with tempfile.TemporaryDirectory() as tmp:
        img = Path(tmp) / "p.png"
        page.to_image(resolution=200).original.save(img)
        out = subprocess.run(["tesseract", str(img), "stdout", "-l", "nld+fra", "--psm", "6"],
                             capture_output=True, timeout=60, text=True, encoding="utf-8")
    return out.stdout, "ocr"


def number(cell):
    if cell is None:
        return None
    t = re.sub(r"[\s .]", "", cell)
    return int(t) if re.fullmatch(r"\d{1,12}", t) else None


def heading_for(table, previous_bottom, words):
    """The heading line nearest above the table names it. If a table was missed,
    the gap holds two headings; taking the nearest stops the wrong one winning."""
    top = table["bbox_pt"][1]
    gap = sorted((w for w in words if previous_bottom - 2 <= w["top"] and w["bottom"] <= top + 1),
                 key=lambda w: w["top"])
    lines = []
    for w in gap:
        if lines and abs(w["top"] - lines[-1][0]) <= 4:
            lines[-1][1].append(w["text"])
        else:
            lines.append([w["top"], [w["text"]]])
    for _, texts in reversed(lines):
        text = " ".join(texts)
        for cat, rx in HEADINGS:
            if rx.search(text):
                return cat
    return None


def scanned_readings(url, edition, page_no, page):
    result = OCR.extract_page(page)
    words, out = result["words"], []
    # All scanned editions of this family print francs; euro appears only in the
    # text-layer editions (2001+). Guessing from OCR text tagged pages with a stray
    # "€" in the noise as euro and lost those readings.
    currency = "BEF"
    tables = sorted(result["tables"], key=lambda t: t["bbox_pt"][1])
    previous = 0
    for t_no, table in enumerate(tables, 1):
        cat = heading_for(table, previous, words)
        previous = table["bbox_pt"][3]
        width = max(len(r) - 1 for r in table["rows"])
        layout = COLS.get(width)
        for row in table["rows"]:
            cells = row[1:]
            rec = {"url": url, "edition": edition, "page": page_no, "table": t_no, "method": table["method"],
                   "category": cat, "currency": currency, "raw": cells}
            if layout is None or len(cells) != len(layout[1]):
                rec["status"] = "unknown_layout"
            else:
                rec["kind"] = layout[0]
                rec.update({k: number(c) for k, c in zip(layout[1], cells)})
                rec["status"] = "parsed" if rec.get("year") and 1900 < rec["year"] < 2010 else "no_year"
            out.append(rec)
    return out


def digital_readings(url, edition, page_no, page):
    out = []
    text = page.extract_text() or ""
    try:
        for cat, year, field, value in TEXT.parse_page(text):
            out.append({"url": url, "edition": edition, "page": page_no, "category": cat, "year": year,
                        "field": field, "value": value})
    except ValueError as e:
        return [{"url": url, "edition": edition, "page": page_no, "status": "digital_parse_error", "error": str(e)[:200]}]
    rows = defaultdict(dict)
    for r in out:
        rows[(r["category"], r["year"])][r["field"]] = r["value"]
    recs = []
    for (cat, year), f in rows.items():
        recs.append({"url": url, "edition": edition, "page": page_no, "table": None, "method": "text-layer",
                     "category": cat, "currency": "EUR", "kind": "land" if cat in LAND else "building",
                     "year": year, "count": f.get("count"), "area_are": f.get("area_are"),
                     "proceeds": f.get("proceeds_eur"), "average": f.get("avg_price"), "status": "parsed"})
    if not recs and LOCATE.search(text):
        recs.append({"url": url, "edition": edition, "page": page_no, "status": "digital_unparsed",
                     "snippet": text[:400]})
    return recs


def extract(audit_path, out, shard, shards, minutes):
    audit = json.loads(Path(audit_path).read_text(encoding="utf-8"))
    family = sorted((c for c in audit["candidates"] if COLLECTION in c["url"] and BATCH.eligible(c)),
                    key=lambda c: c["url"])
    mine = [c for i, c in enumerate(family) if i % shards == shard]
    cache = out / "cache"
    cache.mkdir(parents=True, exist_ok=True)
    deadline = time.monotonic() + minutes * 60
    docs, readings = [], []
    for c in mine:
        url = c["url"]
        doc = {"url": url, "edition": edition_of(url), "state": "pending", "pages": [],
               "catalogue_id": (c.get("references") or [{}])[0].get("datasetId")}
        docs.append(doc)
        if time.monotonic() > deadline:
            doc["state"] = "skipped_deadline"
            continue
        target = cache / (hashlib.sha256(url.encode()).hexdigest() + ".pdf")
        try:
            if not target.exists():
                BATCH.fetch(url, target)
            doc["sha256"] = hashlib.sha256(target.read_bytes()).hexdigest()
            with pdfplumber.open(target) as pdf:
                doc["page_count"] = len(pdf.pages)
                hits = []
                for n in LOCATE_PAGES:
                    if n > len(pdf.pages):
                        break
                    try:
                        text, mode = quick_text(pdf.pages[n - 1])
                    except (OSError, subprocess.SubprocessError) as err:
                        doc.setdefault("locate_errors", []).append(f"p{n}: {str(err)[:80]}")
                        continue
                    found = {m.group(0).lower()[:6] for m in LOCATE.finditer(text)}
                    if len(found) >= 1 and len(re.findall(r"\b(19[5-9]\d|200\d)\b", text)) >= 5:
                        hits.append((n, mode))
                doc["pages"] = [n for n, _ in hits]
                for n, mode in hits:
                    page = pdf.pages[n - 1]
                    fn = digital_readings if mode == "digital" else scanned_readings
                    readings += fn(url, doc["edition"], n, page)
            doc["state"] = "done"
        except Exception as e:  # keep going; the failure is part of the result
            doc["state"] = "error"
            doc["error"] = str(e)[:300]
    (out / f"readings-{shard}.json").write_text(json.dumps({"documents": docs, "readings": readings}) + "\n")
    print(f"shard {shard}: {len(mine)} PDFs, {sum(d['state']=='done' for d in docs)} done, "
          f"{len(readings)} readings")


def arithmetic_ok(r):
    if any(r.get(f) is None for f in FIELDS[r["kind"]]) or not r["count"]:
        return False
    if r["kind"] == "land":
        if not r["area_are"]:
            return False
        scale = 10 if r["currency"] == "BEF" else 0.01
        step = 1 if r["currency"] == "BEF" else 0.02
        lo = (r["proceeds"] - .5) * scale / (r["area_are"] + .5)
        hi = (r["proceeds"] + .5) * scale / (r["area_are"] - .5)
        avg = r["average"] if r["currency"] == "BEF" else r["average"]
    else:
        lo, hi, step, avg = (r["proceeds"] - .5) / r["count"], (r["proceeds"] + .5) / r["count"], 1, r["average"]
    return lo - step / 2 - 1e-9 <= avg <= hi + step / 2 + 1e-9


def index_check(rows):
    """Within one printed table: the row whose indices are all 100 is the base."""
    pairs = [("count", "count_index"), ("proceeds", "value_index"), ("average", "price_index"), ("area_are", "area_index")]
    base = next((r for r in rows if all(r.get(i) == 100 for _, i in pairs if i in r)), None)
    for r in rows:
        if base is None or r is base or "count_index" not in r:
            r["index_ok"] = None
            continue
        ok = True
        for f, i in pairs:
            if i not in r:
                continue
            v, b, x = r.get(f), base.get(f), r.get(i)
            if None in (v, b, x) or not b or abs(v / b * 100 - x) > 1.01:
                ok = False
        r["index_ok"] = ok


def merge(files, out):
    docs, readings = [], []
    for f in files:
        d = json.loads(Path(f).read_text())
        docs += d["documents"]
        readings += d["readings"]
    sha = {d["url"]: d.get("sha256") for d in docs}
    catalogue = {d["url"]: d.get("catalogue_id") for d in docs}
    parsed = [r for r in readings if r.get("status") == "parsed" and r.get("category")]
    by_table = defaultdict(list)
    for r in parsed:
        by_table[(r["url"], r["page"], r["table"])].append(r)
    for rows in by_table.values():
        if rows[0]["method"] != "text-layer":
            index_check(rows)
        else:
            for r in rows:
                r["index_ok"] = None
    for r in parsed:
        r["arith_ok"] = arithmetic_ok(r)
        r["row_ok"] = r["arith_ok"] and r["index_ok"] is not False
    # Consensus over independent readings (different PDFs) of the same printed figure.
    groups = defaultdict(list)
    for r in parsed:
        groups[(r["category"], r["year"], r["currency"])].append(r)
    consensus = []
    for (cat, year, cur), rs in sorted(groups.items()):
        good = [r for r in rs if r["row_ok"]]
        fields = FIELDS["land" if cat in LAND else "building"]
        votes = Counter(tuple(r[f] for f in fields) for r in good)
        urls, where = defaultdict(set), defaultdict(dict)
        for r in good:
            key = tuple(r[f] for f in fields)
            urls[key].add(r["url"])
            where[key].setdefault(r["url"], {"url": r["url"], "edition": r["edition"], "page": r["page"],
                                             "sha256": sha.get(r["url"]),
                                             "catalogue_id": catalogue.get(r["url"])})
        entry = {"category": cat, "year": year, "currency": cur, "readings": len(rs), "passing": len(good)}
        ranked = sorted(votes, key=lambda k: -len(urls[k]))
        if not good:
            entry["status"] = "failed_checks"
        elif len(votes) > 1 and not (len(urls[ranked[0]]) >= 3 and len(urls[ranked[0]]) >= 3 * len(urls[ranked[1]])):
            entry["status"] = "conflict"
            entry["candidates"] = [dict(zip(fields, k), pdfs=len(urls[k])) for k in ranked]
        else:
            # Unanimous among passing readings, or a clear majority of independent
            # PDFs (>= 3 and >= 3x the runner-up) outvoting a minority misreading.
            value = ranked[0]
            entry.update(dict(zip(fields, value)))
            entry["pdfs"] = sorted(urls[value])
            entry["sources"] = sorted(where[value].values(), key=lambda s: (s["edition"], s["url"]))
            if len(votes) > 1:
                entry["status"] = "majority"
                entry["outvoted"] = [dict(zip(fields, k), pdfs=len(urls[k])) for k in ranked[1:]]
            else:
                entry["status"] = "accepted" if len(urls[value]) >= 2 else "single"
        consensus.append(entry)
    # Evaluate against the released, hand-verified series.
    released = json.loads((HERE.parent / "public/historical-data/observations-v1.json").read_text(encoding="utf-8"))
    truth = defaultdict(dict)
    names = {"sales": "count", "area_are": "area_are", "proceeds_1000_bef": "proceeds", "proceeds_eur": "proceeds",
             "average_price_1000_bef": "average", "average_price_bef_per_m2": "average",
             "average_price_eur": "average", "average_price_eur_per_m2": "average"}
    for r in released["rows"]:
        if r["dataset"] == "property_sales":
            cur = "BEF" if r["year"] <= 1998 else "EUR"
            truth[(r["scope"], r["year"], cur)][names[r["metric"]]] = r["value"]
    scored = Counter()
    mismatches = []
    for e in consensus:
        t = truth.get((e["category"], e["year"], e["currency"]))
        if not t:
            scored[e["status"] + "_not_in_release"] += 1
            continue
        if e["status"] in ("accepted", "single", "majority"):
            fields = FIELDS["land" if e["category"] in LAND else "building"]
            ok = all(e.get(f) == t.get(f) for f in fields)
            scored[e["status"] + ("_matches_release" if ok else "_DIFFERS_from_release")] += 1
            if not ok:
                mismatches.append({**{k: e[k] for k in ("category", "year", "currency", "status")},
                                   "auto": {f: e.get(f) for f in fields}, "release": {f: t.get(f) for f in fields}})
        else:
            scored[e["status"] + "_in_release"] += 1
    released_keys = set(truth)
    recovered = {(e["category"], e["year"], e["currency"]) for e in consensus if e["status"] in ("accepted", "single", "majority")}
    report = {
        "documents": Counter(d["state"] for d in docs),
        "documents_with_summary_pages": sum(bool(d["pages"]) for d in docs),
        "documents_without_summary_pages": sorted(d["url"].rsplit("/", 1)[-1] for d in docs if d["state"] == "done" and not d["pages"]),
        "document_errors": [{k: d.get(k) for k in ("url", "error")} for d in docs if d["state"] == "error"],
        "readings": Counter(r.get("status") for r in readings),
        "parsed_rows": len(parsed),
        "parsed_rows_without_category": sum(1 for r in readings if r.get("status") == "parsed" and not r.get("category")),
        "row_checks": Counter(("arith_ok" if r["arith_ok"] else "arith_fail") + "/" +
                              {True: "index_ok", False: "index_fail", None: "no_index"}[r["index_ok"]] for r in parsed),
        "consensus": Counter(e["status"] for e in consensus),
        "vs_release": scored,
        "release_group_years": len(released_keys),
        "release_group_years_recovered": len(released_keys & recovered),
        "mismatches_vs_release": mismatches,
        "new_years_beyond_release": sorted({(e["category"], e["year"], e["status"]) for e in consensus
                                            if e["status"] in ("accepted", "single", "majority") and (e["category"], e["year"], e["currency"]) not in truth}),
        "digital_unparsed": [r for r in readings if r.get("status") in ("digital_unparsed", "digital_parse_error")][:6],
    }
    report = json.loads(json.dumps(report, default=list))
    out.mkdir(parents=True, exist_ok=True)
    (out / "family-report.json").write_text(json.dumps(report, indent=2) + "\n")
    (out / "family-consensus.json").write_text(json.dumps(consensus, indent=1) + "\n")
    (out / "family-readings.json").write_text(json.dumps(parsed) + "\n")
    print(json.dumps({k: v for k, v in report.items() if k not in ("mismatches_vs_release", "new_years_beyond_release", "digital_unparsed", "documents_without_summary_pages")}, indent=1))
    print("mismatches", json.dumps(mismatches[:20]))
    print("without summary pages", report["documents_without_summary_pages"])


def main():
    ap = argparse.ArgumentParser()
    sub = ap.add_subparsers(dest="cmd", required=True)
    e = sub.add_parser("extract")
    e.add_argument("audit")
    e.add_argument("--out", type=Path, required=True)
    e.add_argument("--shard", type=int, default=0)
    e.add_argument("--shards", type=int, default=1)
    e.add_argument("--minutes", type=float, default=25)
    m = sub.add_parser("merge")
    m.add_argument("files", nargs="+")
    m.add_argument("--out", type=Path, required=True)
    a = ap.parse_args()
    if a.cmd == "extract":
        extract(a.audit, a.out, a.shard, a.shards, a.minutes)
    else:
        merge([f for pattern in a.files for f in glob.glob(pattern)], a.out)


if __name__ == "__main__":
    main()
