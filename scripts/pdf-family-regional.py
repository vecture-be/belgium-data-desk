"""Property sales by arrondissement, province and region (Statbel S440.A1, part A).

Two phases, so that OCR (slow, needs tesseract) runs once and parsing can be
developed and rerun anywhere:

  ocr     Locate the part-A table pages ("TABEL 1..4" / "TABLEAU 1..4") and store
          every OCR word with its coordinates, gzipped JSON per shard.
            python scripts/pdf-family-regional.py ocr AUDIT.json --out DIR --shard I --shards N [--only NAME ...]
  parse   Rebuild the tables from stored words, check them and build the release
          candidates (see parse_* below).
            python scripts/pdf-family-regional.py parse DIR/words-*.json.gz --out DIR

Network: the reviewed Statbel host only, via pdf-archive-batch.fetch. Nothing is
published by this script.
"""
import argparse
import glob
import gzip
import hashlib
import importlib.util
import json
import re
import subprocess
import tempfile
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent


def load(name, file):
    spec = importlib.util.spec_from_file_location(name, HERE / file)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


COLLECTION = "/publications/S440.A1/"
TABLE_TITLE = re.compile(r"\bTABE(?:L|AU)\s*[1-4IV]{1,2}\b", re.I)
PART_A_PAGES = range(8, 60)


def edition_of(url):
    years = [int(y) for y in re.findall(r"(19\d\d|20\d\d)", url.rsplit("/", 1)[-1])]
    return max(years) if years else None


def lang_of(url):
    return "fr" if "/S440.A1F_" in url else "nl"


def quick_text(page):
    if len(page.chars) >= 30:
        return page.extract_text() or "", "digital"
    with tempfile.TemporaryDirectory() as tmp:
        img = Path(tmp) / "p.png"
        page.to_image(resolution=150).original.save(img)
        out = subprocess.run(["tesseract", str(img), "stdout", "-l", "nld+fra", "--psm", "6"],
                             capture_output=True, timeout=60, text=True, encoding="utf-8")
    return out.stdout, "ocr"


def page_words(page, mode, ocr):
    if mode == "digital":
        ws = page.extract_words(keep_blank_chars=False, use_text_flow=False)
        return [[w["text"], round(w["x0"], 1), round(w["top"], 1), round(w["x1"], 1), round(w["bottom"], 1), 100]
                for w in ws]
    return [[w["text"], round(w["x0"], 1), round(w["top"], 1), round(w["x1"], 1), round(w["bottom"], 1),
             round(w["confidence"])] for w in ocr.ocr_words(page)]


def ocr_phase(audit_path, out, shard, shards, minutes, only):
    import pdfplumber
    ocr = load("pdf_ocr", "pdf-ocr-tables.py")
    batch = load("pdf_batch", "pdf-archive-batch.py")
    audit = json.loads(Path(audit_path).read_text(encoding="utf-8"))
    family = sorted((c for c in audit["candidates"] if COLLECTION in c["url"] and batch.eligible(c)),
                    key=lambda c: c["url"])
    if only:
        family = [c for c in family if c["url"].rsplit("/", 1)[-1] in only]
    mine = [c for i, c in enumerate(family) if i % shards == shard]
    cache = out / "cache"
    cache.mkdir(parents=True, exist_ok=True)
    deadline = time.monotonic() + minutes * 60
    docs = []
    for c in mine:
        url = c["url"]
        doc = {"url": url, "edition": edition_of(url), "lang": lang_of(url), "state": "pending", "pages": [],
               "catalogue_id": (c.get("references") or [{}])[0].get("datasetId")}
        docs.append(doc)
        if time.monotonic() > deadline:
            doc["state"] = "skipped_deadline"
            continue
        target = cache / (hashlib.sha256(url.encode()).hexdigest() + ".pdf")
        try:
            if not target.exists():
                batch.fetch(url, target)
            doc["sha256"] = hashlib.sha256(target.read_bytes()).hexdigest()
            with pdfplumber.open(target) as pdf:
                doc["page_count"] = len(pdf.pages)
                for n in PART_A_PAGES:
                    if n > len(pdf.pages) or time.monotonic() > deadline:
                        break
                    page = pdf.pages[n - 1]
                    try:
                        text, mode = quick_text(page)
                        if not TABLE_TITLE.search(text):
                            continue
                        doc["pages"].append({"page": n, "mode": mode, "width": page.width, "height": page.height,
                                             "words": page_words(page, mode, ocr)})
                    except Exception as e:  # one bad page must not lose the document
                        doc.setdefault("page_errors", []).append(f"p{n}: {str(e)[:120]}")
                    finally:
                        page.close()
            doc["state"] = "done" if time.monotonic() <= deadline else "partial_deadline"
        except Exception as e:
            doc["state"] = "error"
            doc["error"] = str(e)[:300]
    with gzip.open(out / f"words-{shard}.json.gz", "wt", encoding="utf-8") as f:
        json.dump({"documents": docs}, f)
    print(f"shard {shard}: {len(mine)} PDFs, {sum(len(d['pages']) for d in docs)} table pages, "
          f"states {[d['state'] for d in docs]}")


def main():
    ap = argparse.ArgumentParser()
    sub = ap.add_subparsers(dest="cmd", required=True)
    o = sub.add_parser("ocr")
    o.add_argument("audit")
    o.add_argument("--out", type=Path, required=True)
    o.add_argument("--shard", type=int, default=0)
    o.add_argument("--shards", type=int, default=1)
    o.add_argument("--minutes", type=float, default=50)
    o.add_argument("--only", nargs="*", default=[])
    p = sub.add_parser("parse")
    p.add_argument("files", nargs="+")
    p.add_argument("--out", type=Path, required=True)
    a = ap.parse_args()
    if a.cmd == "ocr":
        a.out.mkdir(parents=True, exist_ok=True)
        ocr_phase(a.audit, a.out, a.shard, a.shards, a.minutes, set(a.only))
    else:
        parse_phase([f for pattern in a.files for f in glob.glob(pattern)], a.out)


def parse_phase(files, out):
    raise SystemExit("parse phase not built yet")


if __name__ == "__main__":
    main()
