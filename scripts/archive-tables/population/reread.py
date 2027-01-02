"""Step 2 of the population movement per municipality: OCR of the table pages, whole and column by column. Nothing is published by this script.

usage: python reread.py OUT_DIR SHARD SHARDS [GRIDS.json]      (pages and column edges, grids.json unless another file is given)
"""
import csv, gzip, io, json, os, subprocess, sys, tempfile, time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import cv2, numpy as np
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "vehicles"))
import importlib.util
spec = importlib.util.spec_from_file_location("vehicle_reread", Path(__file__).resolve().parents[1] / "vehicles" / "reread.py"); V = importlib.util.module_from_spec(spec); spec.loader.exec_module(V)
BASE = "https://doc.statbel.fgov.be/publications/S220.A7/"; SERIES = "S220.A7"


def strips(pdf, n, dpi, grid, soft):
    """the column strips of the straightened page, digits and dashes only; coordinates are those of the straightened page"""
    edge, tilt = grid[:2]
    with tempfile.TemporaryDirectory() as tmp:
        b = Path(tmp) / "p"
        subprocess.run(["pdftoppm", "-f", str(n), "-l", str(n), "-r", str(dpi), "-gray", "-png", "-singlefile", str(pdf), str(b)], check=True, timeout=120, capture_output=True)
        img = cv2.imread(str(b) + ".png", cv2.IMREAD_GRAYSCALE); H, W = img.shape
        img = V.unrule(cv2.warpAffine(img, np.float32([[1, tilt, -tilt * H / 2], [0, 1, 0]]), (W, H), borderValue=255)); ws = []
        if soft: img = cv2.GaussianBlur(img, (5, 5), 0)
        for c in range(len(edge) - 1):
            x0, x1 = max(0, int((edge[c] + .002) * W)), min(W, int((edge[c + 1] - .001) * W)); f = f"{tmp}/{c}.png"
            if x1 - x0 < 20: continue
            cv2.imwrite(f, cv2.copyMakeBorder(img[:, x0:x1], 0, 0, 40, 40, cv2.BORDER_CONSTANT, value=255))
            r = subprocess.run(["tesseract", f, "stdout", "-l", "eng", "--dpi", str(dpi), "--psm", "6", "-c", "tessedit_char_whitelist=0123456789-", "tsv"], capture_output=True, text=True, encoding="utf-8", timeout=240, check=True)
            for x in csv.DictReader(io.StringIO(r.stdout), delimiter="\t", quoting=csv.QUOTE_NONE):
                if x["level"] != "5" or not (x["text"] or "").strip(): continue
                a, t, w, h = (int(x[k]) for k in ("left", "top", "width", "height")); a += x0 - 40
                ws.append([x["text"], a, t, a + w, t + h, round(float(x["conf"])), c])
    return {"page": n, "w": W, "h": H, "words": ws}


LARGE = {"S220.A7F_Mouvement_pop_1989_01.pdf": 189_532_445}  # over the 100 MB limit of the shared download; allowed by name and exact size


def get(url, pdf):
    name = url.rsplit("/", 1)[1]
    if name in LARGE:
        subprocess.run(["curl", "--disable", "--fail", "--silent", "--show-error", "--proto", "=https", "--max-time", "600", "--retry", "2", "--max-filesize", str(LARGE[name]), "--output", str(pdf), url], check=True)
        if pdf.stat().st_size != LARGE[name] or pdf.open("rb").read(5) != b"%PDF-": raise ValueError("unexpected file " + name)
        return
    for wait in (5, 20, 60, None):
        try: return V.batch.fetch(url, pdf)
        except subprocess.CalledProcessError:
            if wait is None: raise
            pdf.unlink(missing_ok=True); time.sleep(wait)


def main():
    out, i, k = Path(sys.argv[1]), int(sys.argv[2]), int(sys.argv[3]); out.mkdir(parents=True, exist_ok=True); by = {}; failed = 0
    grids = json.load(open(Path(__file__).parent / (sys.argv[4] if len(sys.argv) > 4 else "grids.json"))); jobs = sorted((n, int(p)) for n in grids for p in grids[n])
    for n, p in jobs[i * len(jobs) // k:(i + 1) * len(jobs) // k]: by.setdefault(n, []).append(p)
    with tempfile.TemporaryDirectory() as tmp, ThreadPoolExecutor(os.cpu_count() or 2) as pool:
        for name, ps in by.items():
            pdf = Path(tmp) / "doc.pdf"; pdf.unlink(missing_ok=True); get(BASE + name, pdf); lang = "nld+fra" if name[7:9] == "FN" or "1971_02" in name else "nld" if name[7] == "N" else "fra"
            runs = [(v, [(p, pool.submit(V.ocr, pdf, p, dpi, l or lang, False, v == "b300")) for p in ps]) for v, (dpi, l) in {**V.VARIANTS, **V.EXTRA}.items()]
            runs += [(v, [(p, pool.submit(strips, pdf, p, dpi, grids[name][str(p)], soft)) for p in ps]) for v, dpi, soft in (("n400", 400, False), ("n300", 300, True))]
            for v, fs in runs:
                pages = []
                for p, f in fs:
                    try: pages.append(f.result())
                    except Exception as e: failed += 1; print("page failed", name, p, v, repr(e)[:200])
                with gzip.open(out / f"{name}.{v}.{i}.json.gz", "wt", encoding="utf-8") as g: json.dump({"pdf": name, "variant": v, "lang": lang[:2], "collection": SERIES, "pages": pages}, g, ensure_ascii=False)
            print(name, len(ps), flush=True)
    print("failed pages", failed)


if __name__ == "__main__": main()
