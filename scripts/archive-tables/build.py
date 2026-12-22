"""Build release rows from consensus clusters + arithmetic-verified cells.

Cell methods: "c" consensus (>= 4 PDFs, >= 2 editions, >= 4x agreement), "a" arithmetic (a printed total
equals the sum of its parts in at least one PDF reading). A verified cell that contradicts the cluster's
most-read value is withheld. Rows keep all cells; unaccepted cells are null.
usage: python build.py CONS.json VERIFIED.jsonl.gz OUT_DIR
"""
import collections, gzip, json, sys
from pathlib import Path

C = json.load(open(sys.argv[1], encoding="utf-8"))
ver = collections.defaultdict(set)
vrows = collections.defaultdict(dict)
for line in gzip.open(sys.argv[2], "rt", encoding="utf-8"):
    v = json.loads(line)
    ver[(v["pdf"], v["page"], v["block"], v["label"], v["k"])].add(v["value"])
    vrows[(v["pdf"], v["page"], v["block"], v["label"])].setdefault("meta", v)
    vrows[(v["pdf"], v["page"], v["block"], v["label"])][v["k"]] = v["value"]

URL = {"S510.A1": "https://doc.statbel.fgov.be/publications/S510.A1/", "S600.A2": "https://doc.statbel.fgov.be/publications/S600.A2/"}
rows, used = [], set()
for c in C:
    vals, meth = [], []
    for k in range(len(c["best"])):
        vs = set().union(*(ver.get((p, pg, b, c["label"], k), set()) for p, pg, b in c["where"]))
        if vs and (len(vs) > 1 or c["best"][k] not in vs):
            vals.append(None); meth.append(None); continue  # arithmetic disagrees with the reading
        if vs:
            vals.append(c["best"][k]); meth.append("a")
        elif c["values"][k] is not None:
            vals.append(c["values"][k]); meth.append("c")
        else:
            vals.append(None); meth.append(None)
    for p, pg, b in c["where"]: used.add((p, pg, b, c["label"]))
    if not any(v is not None for v in vals): continue
    rows.append({"c": c["col"], "t": c["title"], "h": c["hdr"], "p": c["kind"], "l": c["label"], "v": vals,
                 "m": meth, "n": [s[0] for s in c["support"]],
                 "src": sorted({(p, pg) for p, pg, b in c["where"]})[:6]})
# verified readings not in any cluster: single-PDF rows, arithmetic cells only
for key, d in vrows.items():
    if key in used: continue
    m = d["meta"]; n = m["ncol"]
    vals = [d.get(k) for k in range(n)]
    rows.append({"c": m["col"], "t": {m["lang"]: m["title"]}, "h": {m["lang"]: m["hdr"]}, "p": m["kind"],
                 "l": m["label"], "v": vals, "m": ["a" if x is not None else None for x in vals],
                 "n": [1 if x is not None else 0 for x in vals], "src": [(m["pdf"], m["page"])]})
out = Path(sys.argv[3]); out.mkdir(parents=True, exist_ok=True)
by = collections.defaultdict(list)
for r in rows:
    r["src"] = [[p, pg] for p, pg in r["src"]]
    by[r["c"]].append(r)
cells = collections.Counter(m for r in rows for m in r["m"] if m)
for col, rs in by.items():
    json.dump({"collection": col, "base_url": URL[col], "rows": rs}, open(out / f"{col}.json", "w", encoding="utf-8"),
              ensure_ascii=False, separators=(",", ":"))
print(f"rows {len(rows)}; cells consensus {cells['c']}, arithmetic {cells['a']}; files:",
      {f.name: f.stat().st_size // 1024 for f in out.iterdir()})
