"""Reading-level arithmetic verification.

Within one printed block of one PDF: a year row is checked against the sum of its 4 quarter rows, its 12
month rows, or the area rows of that year's situation section; per column. A passing column marks the
total and every component cell as verified (as read from that PDF). Output: verified cells, JSONL.gz.
usage: python verify.py ROWS.jsonl.gz OUT.jsonl.gz
"""
import collections, gzip, json, sys


def num(s):
    if s == "-": return 0.0
    try: return float(s.replace(",", "."))
    except (ValueError, AttributeError): return None


def dec(s):
    return len(s.replace(",", ".").split(".")[1]) if "." in s.replace(",", ".") else 0


def ok(total, parts):
    t = num(total); ps = [num(p) for p in parts]
    if not t or any(p is None for p in ps): return False
    if sum(1 for p in parts if p not in ("-", "0")) < 2: return False  # a lone non-zero part proves nothing
    unit = 10 ** -max([dec(total)] + [dec(p) for p in parts if p != "-"])
    return abs(sum(ps) - t) <= unit * len(ps) / 2 + 1e-9


def main():
    blocks = collections.defaultdict(list)
    for line in gzip.open(sys.argv[1], "rt", encoding="utf-8"):
        r = json.loads(line); blocks[(r["pdf"], r["page"], r["block"])].append(r)
    out = gzip.open(sys.argv[2], "wt", encoding="utf-8")
    tried = passed = cells = 0
    for key, rs in blocks.items():
        lab = {}
        for r in rs: lab.setdefault((r["kind"], r["label"]), r)
        for (k, y), yr in lab.items():
            if k != "year": continue
            n = len(yr["v"])
            groups = []
            q = [lab.get(("quarter", f"{y}Q{i}")) for i in range(1, 5)]
            if all(q): groups.append(("quarters", q))
            m = [lab.get(("month", f"{y}-{i:02d}")) for i in range(1, 13)]
            if all(m): groups.append(("months", m))
            a = [r for (kk, l), r in lab.items() if kk == "area_year" and l.startswith(y + ":")]
            if len(a) >= 3: groups.append(("areas", a))
            for name, parts in groups:
                if any(len(p["v"]) != n for p in parts): continue
                for c in range(n):
                    tried += 1
                    if not ok(yr["v"][c], [p["v"][c] for p in parts]): continue
                    passed += 1
                    for r in [yr] + parts:
                        cells += 1
                        out.write(json.dumps({"col": r["col"], "pdf": r["pdf"], "lang": r["lang"], "ed": r["ed"],
                                              "page": r["page"], "block": r["block"], "title": r["title"],
                                              "hdr": r["hdr"], "kind": r["kind"], "label": r["label"], "k": c,
                                              "ncol": n, "value": r["v"][c], "check": name, "total_of": y},
                                             ensure_ascii=False) + "\n")
    out.close()
    print(f"column checks tried {tried}, passed {passed}; verified cell readings {cells}")


if __name__ == "__main__":
    main()
