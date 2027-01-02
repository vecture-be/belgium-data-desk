"""Release gate and public files for new registrations by municipality, 1955-2006 (output of registrations.py and registrations_text.py).

The rules for a scanned figure are those of release_early.py (row total, arrondissement total, both language volumes). The
volumes of 2005 and 2006 are digital: basis `digital`. A national row is the sum of the arrondissements when all are published.
usage: python release_registrations.py EARLY.json LATE.json TEXT.json OUT_DIR
"""
import collections, csv, json, sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
import early, registrations
from release_early import DROPPED, FIXED, INFERRED, OUT, T, arr_name, by_eye, judge, misplaced, spikes, true_totals

VERSION = "2027-01-02.4"
HEAD = ["year", "area_type", "area_nis", "area_nl", "area_fr", "arrondissement", "passenger_cars", "buses_coaches", "goods_vehicles", "road_tractors", "agricultural_tractors", "special_vehicles",
        "motorcycles", "total", "basis", "source_pdf", "source_page"]
BASIS = {"closed": 0, "two_pdfs": 1, "sum": 2, "row_sum": 3, "digital": 4}
FULL = {y: 41 if y < 1963 else 44 if y < 1977 else 43 for y in range(1955, 2007)}
ORDER = {"country": 0, "arrondissement": 1, "municipality": 2}


def scans(D, stats):
    rows = []; info = dict(early.INFO); wrong = misplaced(D) if D[0]["year"] < 1977 else set(); print("doubtful names withheld", len(wrong))
    for s in D:
        true_totals(s); y, L, a = s["year"], s["layout"], s["arr"]; nis, nl, fr = arr_name(a); st = stats[y]
        put = lambda v: ["" if (x := dict(zip(L, v)).get(k)) is None else x for k in OUT]
        if s["total"] and set(L) <= set(s["closed"]) and sum(s["total"][:-1]) == s["total"][-1]:
            rows.append([y, "arrondissement", nis, nl, fr, nl, *put(s["total"]), "closed", s["pdfs"][0], max(r[1] for r in s["rows"])]); st["arr"] += 1
        for r in s["rows"]:
            v, basis = judge(s, r, L, True); st["towns"] += 1
            if not v or (y, a, r[0]) in wrong or (s["total"] and v[-1] == s["total"][-1] and len(s["rows"]) > 1): continue
            i = info[r[0]]; rows.append([y, "municipality", "" if r[0] in INFERRED else r[0], i[0], i[1], nl, *put(v), basis, r[9][0][0], r[9][0][1]])
    key = lambda r: (r[0], r[2] or r[3] + r[5]); seen = collections.Counter(key(r) for r in rows if r[1] == "municipality")
    rows = [r for r in rows if r[1] != "municipality" or seen[key(r)] == 1]
    out = {i for i, _ in spikes(rows) if rows[i][16] != "closed"}  # a figure proven by its row and its column may be unusual
    print("withheld as out of line", len(out), [(rows[i][0], rows[i][3]) for i in sorted(out)][:15])
    return [r for i, r in enumerate(rows) if i not in out]


def mouscron(D):
    """until 1982 the two towns of the arrondissement of Mouscron had been read as part of the next one, Soignies; their figures are in read-by-eye.csv"""
    for s in [s for s in D if s["year"] < 1983 and s["arr"] == "55"]:
        s["rows"] = [r for r in s["rows"] if r[0] != "54007"]; n = len(s["layout"]); pdf = s["pdfs"][0]
        row = ["54007", 0, 0, [], [None] * n, "part", [], 0, [None] * n, [[pdf, 0, []]]]
        D.append({**s, "arr": "54", "rows": [row], "closed": [], "total": None, "total_reads": [], "extra": [], "extra_values": [], "tops": {}, "places": {}})


def digital(D):
    rows = []
    for y in (2005, 2006):
        n, f = D[f"{y}N"], D[f"{y}F"]; a, b = n["tables"][0]["rows"], f["tables"][0]["rows"]; arr = collections.defaultdict(lambda: [0] * 8)
        assert all(a[c][0] == b[c][0] for c in a if c in b)
        put = lambda v: [*v[:7], "", "", v[7]]
        for c in sorted(set(a) | set(b)):
            (v, page), pdf = (b[c], f["pdf"]) if c in b else (a[c], n["pdf"]); assert sum(v[:7]) == v[7]; i = early.INFO[c]
            rows.append([y, "municipality", c, i[0], i[1], arr_name(c[:2])[1], *put(v), "digital", pdf, page]); arr[c[:2]] = [p + q for p, q in zip(arr[c[:2]], v)]
        for c, v in arr.items(): rows.append([y, "arrondissement", *arr_name(c), arr_name(c)[1], *put(v), "sum", "", ""])
    return rows


def country(rows, years):
    out = []
    for y in years:
        a = [r for r in rows if r[0] == y and r[1] == "arrondissement"]
        if len(a) == FULL[y]: out.append([y, "country", "01000", "België", "Belgique", "", *["" if any(r[k] == "" for r in a) else sum(r[k] for r in a) for k in range(6, 16)], "sum", "", ""])
    return out


def write(rows, name, out):
    rows.sort(key=lambda r: (r[0], ORDER[r[1]], r[2] or "99999", r[3], r[5])); num = lambda x: None if x == "" else x
    rows = [r[:13] + r[15:] for r in rows]  # no motorcycle classes in this series
    with open(out / f"{name}.csv", "w", newline="", encoding="utf-8") as f: w = csv.writer(f, lineterminator="\n"); w.writerow(HEAD); w.writerows(rows)
    src = sorted({r[15] for r in rows if r[15]}); si = {x: i for i, x in enumerate(src)}; areas = {}
    for r in rows: areas.setdefault((*r[1:5], r[5] if r[1] == "municipality" else ""), []).append([r[0], *map(num, r[6:14]), BASIS[r[14]], si.get(r[15], -1), r[16] or 0])
    json.dump({"version": VERSION, "source_base": "https://doc.statbel.fgov.be/publications/S740.A6/", "sources": src, "areas": [[*(k if "1955" in name else k[:4]), v] for k, v in areas.items()]},
              open(out / f"{name}.json", "w", encoding="utf-8", newline="\n"), ensure_ascii=False, separators=(",", ":"))
    print(name, "rows", len(rows), "figures", sum(x != "" for r in rows for x in r[6:14]), collections.Counter(r[14] for r in rows))


def main():
    out = Path(sys.argv[4]); out.mkdir(parents=True, exist_ok=True); stats = collections.defaultdict(collections.Counter); load = lambda f: json.load(open(f, encoding="utf-8"))
    A = load(sys.argv[1]); by_eye(A, "registrations"); a = scans(A, stats); early.use(registrations.after_mergers()); B = load(sys.argv[2]); mouscron(B); by_eye(B, "registrations-1977-2006"); b = scans(B, stats) + digital(load(sys.argv[3]))
    a += country(a, range(1955, 1977)); b += country(b, range(1977, 2007)); n = collections.Counter(r[0] for r in a + b if r[1] == "municipality")
    print("columns no longer closed", len(DROPPED), "totals corrected", FIXED)
    print(" ".join(f"{y}:{n[y] / st['towns']:.0%}({st['arr']})" for y, st in sorted(stats.items())))
    for r in a + b:
        if r[1] == "country": print(r[0], r[6:13], r[15], end="; ")
    print(); write(a, "registrations-1955-1976-v1", out); write(b, "registrations-1977-2006-v1", out)


if __name__ == "__main__":
    main()
