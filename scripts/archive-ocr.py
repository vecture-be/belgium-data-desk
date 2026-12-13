"""OCR every page of whole Statbel archive collections into word files, once.

Parsing of individual tables happens later from these files, so OCR never has to
be repeated while table readers are developed.

  python scripts/archive-ocr.py AUDIT.json --collections S510.A1 S600.A2 --out DIR --shard I --shards N

Output: DIR/<pdf name>.json.gz per PDF:
  {url, pdf, collection, lang, sha256, page_count, dpi, pages: [{page, w, h, words: [[text, x0, top, x1, bottom, conf]]}]}
Coordinates are pixels at `dpi`. Network: the reviewed Statbel host only, via pdf-archive-batch.fetch.
Nothing is published by this script.
"""
import argparse
import csv
import gzip
import hashlib
import importlib.util
import io
import json
import os
import subprocess
import tempfile
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("pdf_batch", HERE / "pdf-archive-batch.py")
batch = importlib.util.module_from_spec(spec)
spec.loader.exec_module(batch)

os.environ.setdefault("OMP_THREAD_LIMIT", "1")  # parallelism comes from pages, not tesseract threads


def page_count(pdf):
    out = subprocess.run(["pdfinfo", str(pdf)], capture_output=True, text=True, timeout=60, check=True).stdout
    return int(next(l.split()[-1] for l in out.splitlines() if l.startswith("Pages:")))


def ocr_page(pdf, n, dpi, lang):
    with tempfile.TemporaryDirectory() as tmp:
        base = Path(tmp) / "p"
        subprocess.run(["pdftoppm", "-f", str(n), "-l", str(n), "-r", str(dpi), "-gray", "-png", "-singlefile",
                        str(pdf), str(base)], check=True, timeout=120, capture_output=True)
        img = base.with_suffix(".png")
        r = subprocess.run(["tesseract", str(img), "stdout", "-l", lang, "--psm", "6", "tsv"],
                           capture_output=True, text=True, encoding="utf-8", timeout=180, check=True)
    words, w, h = [], 0, 0
    for row in csv.DictReader(io.StringIO(r.stdout), delimiter="\t", quoting=csv.QUOTE_NONE):
        if row["level"] == "1":
            w, h = int(row["width"]), int(row["height"])
        if row["level"] != "5" or not (row["text"] or "").strip():
            continue
        x, y, ww, hh = (int(row[k]) for k in ("left", "top", "width", "height"))
        words.append([row["text"], x, y, x + ww, y + hh, round(float(row["conf"]))])
    return {"page": n, "w": w, "h": h, "words": words}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("audit")
    ap.add_argument("--collections", nargs="+", required=True)
    ap.add_argument("--out", type=Path, required=True)
    ap.add_argument("--shard", type=int, default=0)
    ap.add_argument("--shards", type=int, default=1)
    ap.add_argument("--minutes", type=float, default=300)
    ap.add_argument("--workers", type=int, default=os.cpu_count() or 2)
    ap.add_argument("--dpi", type=int, default=200)
    a = ap.parse_args()
    audit = json.loads(Path(a.audit).read_text(encoding="utf-8"))
    pdfs = sorted({c["url"] for c in audit["candidates"] if batch.eligible(c)
                   and any(f"/publications/{col}/" in c["url"] for col in a.collections)})
    mine = pdfs[a.shard::a.shards]
    a.out.mkdir(parents=True, exist_ok=True)
    deadline = time.monotonic() + a.minutes * 60
    done = pages_total = 0
    with tempfile.TemporaryDirectory() as tmp, ThreadPoolExecutor(a.workers) as pool:
        for url in mine:
            if time.monotonic() > deadline:
                print("deadline: skipped", url)
                continue
            name = url.rsplit("/", 1)[1]
            col = url.split("/publications/")[1].split("/")[0]
            lang = "fra" if name.startswith(col + "F") else "nld"
            pdf = Path(tmp) / "doc.pdf"
            try:
                pdf.unlink(missing_ok=True)
                batch.fetch(url, pdf)
                n = page_count(pdf)
                futures = [pool.submit(ocr_page, pdf, i, a.dpi, lang) for i in range(1, n + 1)]
                pages, errors = [], []
                for i, f in enumerate(futures, 1):
                    try:
                        pages.append(f.result())
                    except Exception as e:  # one bad page must not lose the document
                        errors.append(f"p{i}: {str(e)[:120]}")
                doc = {"url": url, "pdf": name, "collection": col, "lang": lang[:2],
                       "sha256": hashlib.sha256(pdf.read_bytes()).hexdigest(), "page_count": n, "dpi": a.dpi,
                       "pages": pages, "page_errors": errors}
                with gzip.open(a.out / (name + ".json.gz"), "wt", encoding="utf-8") as f:
                    json.dump(doc, f, separators=(",", ":"))
                done += 1
                pages_total += len(pages)
                print(f"{name}: {len(pages)}/{n} pages, {len(errors)} errors", flush=True)
            except Exception as e:
                print(f"{name}: FAILED {str(e)[:200]}", flush=True)
    print(f"shard {a.shard}: {done}/{len(mine)} PDFs, {pages_total} pages")


if __name__ == "__main__":
    main()
