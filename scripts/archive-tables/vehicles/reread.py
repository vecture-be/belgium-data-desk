"""Second OCR pass for the municipality tables only: last pages of each stock volume, ruled lines removed, two resolutions.

Output per PDF and variant, same word format as archive-ocr.py. Nothing is published by this script.
usage: python reread.py OUT_DIR SHARD SHARDS [early|digits|registrations|makes|second-hand|first-registration]
  early = the volumes 1953-1976; digits = their column strips, digits only, positions from grids.json
  registrations = the volumes S740.A6, pages and column positions from grids-registrations.json, whole pages and column strips in one run
  makes = the same volumes, table 1 (new vehicles by country of origin and make), whole pages only
  second-hand = the same volumes 2000-2004, second-hand vehicles by make and province, positions from grids-second-hand.json
  first-registration = the volumes S740.A5 1974-2005, cars by year of first registration, province and fuel, positions from grids-first-registration.json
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
# first page of the municipality table in the volumes before 1977
EARLY = {1953: 43, 1954: 63, 1956: 73, 1958: 87, 1960: 88, 1962: 109, 1964: 10, 1966: 60, 1968: 67, 1970: 70, 1971: 70, 1972: 70, 1973: 70, 1974: 105, 1975: 109, 1976: 109}
DOTTED = range(1970, 1974)  # columns ruled with full stops
VARIANTS = {"d400": (400, None), "e300": (300, "eng")}
EXTRA = {"b300": (300, None)}  # softened, for faint typewriter print
TAIL = 40


def unrule(img):
    ink = cv2.threshold(img, 0, 255, cv2.THRESH_BINARY_INV + cv2.THRESH_OTSU)[1]
    n = img.shape[0] // 40
    for k in ((1, n), (n, 1)):
        line = cv2.morphologyEx(ink, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_RECT, k))
        img[cv2.dilate(line, cv2.getStructuringElement(cv2.MORPH_RECT, (3, 3))) > 0] = 255
    return img


def undot(img, dpi):
    ink = cv2.threshold(img, 0, 255, cv2.THRESH_BINARY_INV + cv2.THRESH_OTSU)[1]
    _, lab, st, _ = cv2.connectedComponentsWithStats(ink, connectivity=8)
    small = (st[:, cv2.CC_STAT_WIDTH] < dpi * .033) & (st[:, cv2.CC_STAT_HEIGHT] < dpi * .04)
    small[0] = False; img[small[lab]] = 255
    return img


def ocr(pdf, n, dpi, lang, dotted=False, soft=False):
    with tempfile.TemporaryDirectory() as tmp:
        b = Path(tmp) / "p"
        subprocess.run(["pdftoppm", "-f", str(n), "-l", str(n), "-r", str(dpi), "-gray", "-png", "-singlefile", str(pdf), str(b)], check=True, timeout=120, capture_output=True)
        f = str(b) + ".png"; img = unrule(cv2.imread(f, cv2.IMREAD_GRAYSCALE))
        if dotted: img = undot(img, dpi)
        if soft: img = cv2.GaussianBlur(img, (5, 5), 0)
        cv2.imwrite(f, img)
        r = subprocess.run(["tesseract", f, "stdout", "-l", lang, "--dpi", str(dpi), "--psm", "6", "tsv"], capture_output=True, text=True, encoding="utf-8", timeout=240, check=True)
    ws = []
    for x in csv.DictReader(io.StringIO(r.stdout), delimiter="\t", quoting=csv.QUOTE_NONE):
        if x["level"] != "5" or not (x["text"] or "").strip(): continue
        a, t, w, h = (int(x[k]) for k in ("left", "top", "width", "height"))
        ws.append([x["text"], a, t, a + w, t + h, round(float(x["conf"]))])
    return {"page": n, "w": img.shape[1], "h": img.shape[0], "words": ws}


def columns(pdf, n, dpi, g, dotted, soft):
    """every column strip on its own, digits only; g = right edges, digit width (share of page width), slope"""
    *edge, dw, slope = g
    with tempfile.TemporaryDirectory() as tmp:
        b = Path(tmp) / "p"
        subprocess.run(["pdftoppm", "-f", str(n), "-l", str(n), "-r", str(dpi), "-gray", "-png", "-singlefile", str(pdf), str(b)], check=True, timeout=120, capture_output=True)
        img = unrule(cv2.imread(str(b) + ".png", cv2.IMREAD_GRAYSCALE)); H, W = img.shape
        if dotted: img = undot(img, dpi)
        if soft: img = cv2.GaussianBlur(img, (5, 5), 0)
        ws = []
        for c, e in enumerate(edge):
            lo = max(edge[c - 1] + 1.3 * dw, e - 9 * dw) if c else e - 8 * dw
            x0, x1 = max(0, int(lo * W)), min(W, int((e + 1.2 * dw) * W)); f = f"{tmp}/{c}.png"
            if x1 - x0 < 20: continue
            cv2.imwrite(f, cv2.copyMakeBorder(img[:, x0:x1], 0, 0, 30, 30, cv2.BORDER_CONSTANT, value=255))
            r = subprocess.run(["tesseract", f, "stdout", "-l", "eng", "--dpi", str(dpi), "--psm", "6", "-c", "tessedit_char_whitelist=0123456789", "tsv"], capture_output=True, text=True, encoding="utf-8", timeout=240, check=True)
            for x in csv.DictReader(io.StringIO(r.stdout), delimiter="\t", quoting=csv.QUOTE_NONE):
                if x["level"] != "5" or not (x["text"] or "").strip(): continue
                a, t, w, h = (int(x[k]) for k in ("left", "top", "width", "height")); a += x0 - 30
                ws.append([x["text"], a, t, a + w, t + h, round(float(x["conf"])), c])
    return {"page": n, "w": W, "h": H, "slope": slope, "words": ws}


def digit_pass(out, i, k):
    grids = json.load(open(Path(__file__).with_name("grids.json"))); failed = 0
    jobs = sorted((name, int(p)) for name in grids for p in grids[name]); by = {}
    for name, p in jobs[i * len(jobs) // k:(i + 1) * len(jobs) // k]: by.setdefault(name, []).append(p)
    with tempfile.TemporaryDirectory() as tmp, ThreadPoolExecutor(os.cpu_count() or 2) as pool:
        for name, ps in by.items():
            pdf = Path(tmp) / "doc.pdf"; pdf.unlink(missing_ok=True); batch.fetch(BASE + name, pdf); dotted = int(name[-8:-4]) in DOTTED
            for v, dpi, soft in (("n400", 400, False), ("n300", 300, True)):
                pages = []
                for f in [pool.submit(columns, pdf, p, dpi, grids[name][str(p)], dotted, soft) for p in ps]:
                    try: pages.append(f.result())
                    except Exception as e: failed += 1; print("page failed", name, v, repr(e)[:200])
                with gzip.open(out / f"{name}.{v}.{i}.json.gz", "wt", encoding="utf-8") as g: json.dump({"pdf": name, "variant": v, "pages": pages}, g)
            print(name, len(ps), flush=True)
    print("failed pages", failed)


def make_pages():
    """generous page range of table 1 per volume (in 1955 it is table 2)"""
    r = {1955: (10, 13), 1956: (8, 20), 1957: (5, 20), 1973: (4, 16), 1999: (8, 23), 2000: (12, 27), 2001: (12, 27), 2002: (10, 27), 2003: (10, 31), 2004: (10, 32)}
    out = {}
    for y in range(1955, 2005):
        a, b = r.get(y) or ((8, 23) if y < 1967 else (7, 20) if y < 1985 else (8, 26) if y < 1988 else (8, 28) if y < 1991 else (8, 25))
        for n in [f"S740.A6FN_Vehicules_Voertuig_{y}.pdf"] if y < 1971 else [f"S740.A6F_Vehicules_{y}.pdf", f"S740.A6N_Voertuig_{y}.pdf"]: out[n] = {str(p): None for p in range(a, b + 1)}
    return out


def registrations(out, i, k, grids=None):
    grids = grids or json.load(open(Path(__file__).with_name("grids-registrations.json"))); failed = 0; by = {}
    jobs = sorted((name, int(p)) for name in grids for p in grids[name])
    for name, p in jobs[i * len(jobs) // k:(i + 1) * len(jobs) // k]: by.setdefault(name, []).append(p)
    with tempfile.TemporaryDirectory() as tmp, ThreadPoolExecutor(os.cpu_count() or 2) as pool:
        for name, ps in by.items():
            series = name[:7]; pdf = Path(tmp) / "doc.pdf"; pdf.unlink(missing_ok=True); batch.fetch(BASE.replace("S740.A5", series) + name, pdf); dotted = int(name[-8:-4]) in DOTTED
            lang = {"N": "nld", "F": "fra", "FN": "nld+fra"}[name[7:].split("_")[0]]; runs = []
            for v, (dpi, l) in {**VARIANTS, **EXTRA}.items(): runs.append((v, [(p, pool.submit(ocr, pdf, p, dpi, l or lang, dotted, v == "b300")) for p in ps]))
            for v, dpi, soft in (("n400", 400, False), ("n300", 300, True)):
                runs.append((v, [(p, pool.submit(columns, pdf, p, dpi, grids[name][str(p)], dotted, soft)) for p in ps if grids[name][str(p)]]))
            for v, fs in runs:
                if not fs: continue
                pages = []
                for p, f in fs:
                    try: pages.append(f.result())
                    except Exception as e: failed += 1; print("page failed", name, p, v, repr(e)[:200])
                with gzip.open(out / f"{name}.{v}.{i}.json.gz", "wt", encoding="utf-8") as g:
                    json.dump({"pdf": name, "variant": v, "lang": "fn" if "+" in lang else lang[:2], "collection": series, "pages": pages}, g, ensure_ascii=False)
            print(name, len(ps), flush=True)
    print("failed pages", failed)


def main():
    if sys.argv[4:] in (["registrations"], ["makes"], ["second-hand"], ["first-registration"]):
        out = Path(sys.argv[1]); out.mkdir(parents=True, exist_ok=True); return registrations(out, int(sys.argv[2]), int(sys.argv[3]), make_pages() if sys.argv[4] == "makes" else json.load(open(Path(__file__).with_name(f"grids-{sys.argv[4]}.json"))) if sys.argv[4] != "registrations" else None)
    if sys.argv[4:] == ["digits"]:
        out = Path(sys.argv[1]); out.mkdir(parents=True, exist_ok=True); return digit_pass(out, int(sys.argv[2]), int(sys.argv[3]))
    out, i, k = Path(sys.argv[1]), int(sys.argv[2]), int(sys.argv[3]); out.mkdir(parents=True, exist_ok=True)
    failed = 0
    with tempfile.TemporaryDirectory() as tmp, ThreadPoolExecutor(os.cpu_count() or 2) as pool:
        early = len(sys.argv) > 4
        jobs = [(f"S740.A5{l}_{'Parc_vehicules_Voertuigpark' if l == 'FN' else 'Voertuigpark' if l == 'N' else 'Parc_vehicules'}_{y}.pdf", y)
                for y in EARLY for l in (("FN",) if y < 1966 else ("N", "F"))] if early else [(v, 0) for v in VOLUMES]
        for name, y in jobs[i::k]:
            pdf = Path(tmp) / "doc.pdf"; pdf.unlink(missing_ok=True); batch.fetch(BASE + name, pdf)
            info = subprocess.run(["pdfinfo", str(pdf)], capture_output=True, text=True, check=True).stdout
            last = int(next(l.split()[-1] for l in info.splitlines() if l.startswith("Pages:")))
            lang = "nld" if name.startswith("S740.A5N") else "nld+fra" if name.startswith("S740.A5FN") else "fra"
            for v, (dpi, l) in {**VARIANTS, **(EXTRA if early else {})}.items():
                pages = []
                for f in [pool.submit(ocr, pdf, n, dpi, l or lang, y in DOTTED, v == "b300") for n in range(EARLY[y] if early else max(1, last - TAIL + 1), last + 1)]:
                    try: pages.append(f.result())
                    except Exception as e: failed += 1; print("page failed", name, v, repr(e)[:200])
                with gzip.open(out / f"{name}.{v}.json.gz", "wt", encoding="utf-8") as g:
                    json.dump({"pdf": name, "variant": v, "lang": "fn" if "+" in lang else lang[:2], "collection": "S740.A5", "pages": pages}, g, ensure_ascii=False)
            print(name, last, flush=True)
    print("failed pages", failed)


if __name__ == "__main__":
    main()
