"""New vehicles registered per municipality and category, 1955-2004, from the Statbel volumes S740.A6 (scans).

Same method as early.py; from 1977 on with the municipalities after the mergers. The volumes of 1953 and 1954 in this series
are copies of the stock volumes; those of 2005 and 2006 are digital and read by registrations_text.py.
usage: [YEARS="1955 ..."] [GLYPHS=a.json,...] python registrations.py early|late OUT.json WORDS_DIR...
"""
import collections, csv, glob, json, os, pickle, re, sys, time
from multiprocessing import Pool
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
import early as E
from early import A, B, G, RT, FT, SP, T

# first page of the municipality table; the Dutch and the French volume are paged alike
FIRST = {1955: 29, 1956: 44, 1957: 118, 1958: 147, 1959: 146, 1960: 160, 1961: 162, 1962: 178, 1963: 166, 1964: 160, 1965: 163, 1966: 128, 1967: 82, 1968: 82, 1969: 80, 1970: 84,
         1971: 92, 1972: 77, 1973: 76, 1974: 81, 1975: 83, 1976: 83, 1977: 81, 1978: 88, 1979: 88, 1980: 88, 1981: 86, 1982: 82, 1983: 82, 1984: 80, 1985: 94, 1986: 78, 1987: 80, 1988: 78,
         1989: 77, 1990: 76, 1991: 73, 1992: 74, 1993: 73, 1994: 74, 1995: 89, 1996: 93, 1997: 95, 1998: 97, 1999: 95, 2000: 103, 2001: 112, 2002: 119, 2003: 190, 2004: 224}
LAYOUT = {y: [A, B, G, RT, FT, T] if y < 1970 else [A, B, G, RT, FT, SP, T] for y in FIRST}
YEAR = lambda f: int(re.search(r"_(\d{4})\.pdf", f)[1])


def after_mergers():
    here = Path(__file__).parent; old = {re.sub(r" \(.*", "", r["nl"]): r["nis"] for r in csv.DictReader(open(here / "municipalities-early.csv", encoding="utf-8")) if r["nis"].startswith("11")}
    towns = [(r["nis"], r["nl"], r["fr"], 2018) for r in csv.DictReader(open(here / "municipalities.csv", encoding="utf-8"))]
    return towns + [(old[n], n, n, 1982) for n in ("Berchem", "Borgerhout", "Deurne", "Ekeren", "Hoboken", "Merksem", "Wilrijk")]


E.LAYOUT, E.FIRST = LAYOUT, FIRST
if "late" in sys.argv[1:2]: E.use(after_mergers())


def doc(f):
    """E.doc, kept in CACHE_DIR (if set) because every round reads the same pages"""
    c = os.environ.get("CACHE_DIR"); c = c and Path(c) / f"{sys.argv[1]}-{Path(f).parent.name}-{Path(f).name}.pickle"
    if c and c.exists(): return pickle.loads(c.read_bytes())
    d = E.doc(f)
    if c: c.write_bytes(pickle.dumps(d))
    return d


def settle(job):
    t = time.time(); text, part = E.year_tables(job); return text + f" ({time.time() - t:.0f} s)", part


def main():
    era = range(1955, 1977) if sys.argv[1] == "early" else range(1977, 2005); want = os.environ.get("YEARS", "").split()
    fs = [f for a in sys.argv[3:] for f in glob.glob(a + "/**/S740.A6*.json.gz", recursive=True) if YEAR(f) in era and (not want or str(YEAR(f)) in want)]
    vol = collections.defaultdict(lambda: collections.defaultdict(list)); out = []
    with Pool(10) as pool:
        whole = {}
        for d in pool.imap(doc, sorted(fs), chunksize=4):  # one OCR pass of a volume may be spread over several files
            w = whole.setdefault((d["pdf"], d["variant"]), d)
            if w is not d: w["pages"].update(d["pages"]); w["grids"].update(d["grids"])
        for d in whole.values(): vol[d["year"]][d["pdf"]].append(d)
        if sys.argv[2].endswith("grids.json"):
            g = {p: {n: e for d in ds for n, e in d["grids"].items()} for v in vol.values() for p, ds in v.items()}; json.dump(g, open(sys.argv[2], "w"), separators=(",", ":")); return print({k[7:-4]: len(v) for k, v in sorted(g.items())})
        for text, part in pool.imap_unordered(settle, [dict(vol[y]) for y in sorted(vol)]): print(text, flush=True); out += part
    json.dump(out, open(sys.argv[2], "w", encoding="utf-8"), ensure_ascii=False)


if __name__ == "__main__":
    main()
