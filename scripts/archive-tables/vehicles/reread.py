"""Second OCR pass for the municipality tables only: last pages of each stock volume, ruled lines removed, two resolutions.

Output per PDF and variant, same word format as archive-ocr.py. Nothing is published by this script.
usage: python reread.py OUT_DIR SHARD SHARDS
"""
import csv, gzip, importlib.util, io, json, os, subprocess, sys, tempfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import cv2

os.environ.setdefault("OMP_THREAD_LIMIT", "1")
HERE = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location("pdf_batch", HERE / "pdf-archive-batch.py")
batch = importlib.util.module_from_spec(spec); spec.loader.exec_module(batch)
BASE = "https://doc.statbel.fgov.be/publications/S740.A5/"
VOLUMES = [f"S740.A5{l}_{n}_{y}.pdf" for y in range(1977, 2006) for l, n in (("N", "Voertuigpark"), ("F", "Parc_vehicules"))]
VARIANTS = {"d400": (400, None), "e300": (300, "eng")}
TAIL = 40


def unrule(img):
    ink = cv2.threshold(img, 0, 255, cv2.THRESH_BINARY_INV + cv2.THRESH_OTSU)[1]
    n = img.shape[0] // 40
    for k in ((1, n), (n, 1)):
        line = cv2.morphologyEx(ink, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_RECT, k))
        img[cv2.dilate(line, cv2.getStructuringElement(cv2.MORPH_RECT, (3, 3))) > 0] = 255
    return img


def ocr(pdf, n, dpi, lang):
    with tempfile.TemporaryDirectory() as tmp:
        b = Path(tmp) / "p"
        subprocess.run(["pdftoppm", "-f", str(n), "-l", str(n), "-r", str(dpi), "-gray", "-png", "-singlefile", str(pdf), str(b)], check=True, timeout=120, capture_output=True)
        f = str(b) + ".png"; img = unrule(cv2.imread(f, cv2.IMREAD_GRAYSCALE)); cv2.imwrite(f, img)
        r = subprocess.run(["tesseract", f, "stdout", "-l", lang, "--dpi", str(dpi), "--psm", "6", "tsv"], capture_output=True, text=True, encoding="utf-8", timeout=240, check=True)
    ws = []
    for x in csv.DictReader(io.StringIO(r.stdout), delimiter="\t", quoting=csv.QUOTE_NONE):
        if x["level"] != "5" or not (x["text"] or "").strip(): continue
        a, t, w, h = (int(x[k]) for k in ("left", "top", "width", "height"))
        ws.append([x["text"], a, t, a + w, t + h, round(float(x["conf"]))])
    return {"page": n, "w": img.shape[1], "h": img.shape[0], "words": ws}


def main():
    out, i, k = Path(sys.argv[1]), int(sys.argv[2]), int(sys.argv[3]); out.mkdir(parents=True, exist_ok=True)
    failed = 0
    with tempfile.TemporaryDirectory() as tmp, ThreadPoolExecutor(os.cpu_count() or 2) as pool:
        for name in VOLUMES[i::k]:
            pdf = Path(tmp) / "doc.pdf"; pdf.unlink(missing_ok=True); batch.fetch(BASE + name, pdf)
            info = subprocess.run(["pdfinfo", str(pdf)], capture_output=True, text=True, check=True).stdout
            last = int(next(l.split()[-1] for l in info.splitlines() if l.startswith("Pages:")))
            lang = "nld" if name.startswith("S740.A5N") else "fra"
            for v, (dpi, l) in VARIANTS.items():
                pages = []
                for f in [pool.submit(ocr, pdf, n, dpi, l or lang) for n in range(max(1, last - TAIL + 1), last + 1)]:
                    try: pages.append(f.result())
                    except Exception as e: failed += 1; print("page failed", name, v, repr(e)[:200])
                with gzip.open(out / f"{name}.{v}.json.gz", "wt", encoding="utf-8") as g:
                    json.dump({"pdf": name, "variant": v, "lang": lang[:2], "collection": "S740.A5", "pages": pages}, g, ensure_ascii=False)
            print(name, last, flush=True)
    print("failed pages", failed)


if __name__ == "__main__":
    main()
