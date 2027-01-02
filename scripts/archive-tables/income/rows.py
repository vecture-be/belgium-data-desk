"""Step 3 of taxable income per municipality (S321.A1): OCR words of both rounds -> printed rows with every reading of every figure.

Uses the row builder of the population tables. Decimal commas are dropped: a figure with one decimal becomes a whole number ten times as large.
usage: python rows.py GRIDS.json OUT_DIR WORDS_DIR [WORDS_DIR ...]      one file per volume; only volumes with new pages are done again
"""
import collections, glob, gzip, importlib.util, json, re, sys
from multiprocessing import Pool
from pathlib import Path
HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("population_rows", HERE.parent / "population" / "rows.py"); P = importlib.util.module_from_spec(spec); spec.loader.exec_module(P)


def volume(job):
    name, files, grid, out = job; pages = collections.defaultdict(dict); rows = []
    for round_, f in files:
        d = json.load(gzip.open(f, "rt", encoding="utf-8"))
        if d["pdf"] != name: continue
        for p in d["pages"]:
            if str(p["page"]) in grid: pages[p["page"]][round_ + d.get("variant", "a200")] = p
    for n, v in sorted(pages.items()): rows += P.page((name, n, grid[str(n)], v))[2]
    json.dump({"files": [f for _, f in files], "grid": grid, "rows": rows}, open(out, "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":")); return name, len(pages), len(rows)


def main():
    grids = json.load(open(sys.argv[1])); out = Path(sys.argv[2]); out.mkdir(exist_ok=True); by = collections.defaultdict(list)
    for i, d in enumerate(sys.argv[3:]):
        for f in sorted(glob.glob(d + "/**/*.json.gz", recursive=True)):
            n = re.search(r"S321\.A1[^\\/]*?\.pdf", f) or re.search(r"S321\.A1[^\\/.]*", f)
            if n and (n := n[0] if n[0].endswith(".pdf") else n[0] + ".pdf") in grids: by[n].append((str(i), f))
    jobs = []
    for n, fs in by.items():
        o = out / (n + ".json")
        if o.exists() and (h := json.load(open(o, encoding="utf-8")))["files"] == [f for _, f in fs] and h["grid"] == grids[n]: continue
        jobs.append((n, fs, grids[n], str(o)))
    with Pool(7) as pool:
        for r in pool.imap_unordered(volume, jobs): print(*r, flush=True)
    print(len(jobs), "of", len(by), "volumes done again")


if __name__ == "__main__": main()
