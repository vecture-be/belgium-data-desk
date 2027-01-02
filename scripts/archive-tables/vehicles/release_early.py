"""Release gate and public files for the vehicle stock 1953-1976 (output of early.py).

A figure is published on one of these grounds, stated per row in `basis`:
  closed      every municipality of the arrondissement is read and the column adds up to the printed arrondissement total
              (in the years with a printed row total the row adds up as well, and settles a column that does not close)
  two_pdfs    the Dutch and the French volume, read separately, give the same row and the row adds up to its printed total
  row_sum     the row adds up to its printed total and at least 70% of the independent readings support every figure
               (the same ground for the lines of read-by-eye.csv, read on the scan by a person)
In 1953, 1954, 1964 and 1966 no row totals were printed, so single columns can be missing: an empty cell is unknown, not zero.
usage: python release_early.py EARLY.json OUT_DIR
"""
import collections, csv, difflib, json, re, statistics, sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).parent))
from early import INFO, LAYOUT, T, by_row, fold, group
from read_stock import ARR

OUT = ["cars", "buses", "goods", "road_tractors", "farm_tractors", "special", "motorcycles", "moto_250_up", "moto_under_250", "total"]
HEAD = ["year", "area_type", "area_nis", "area_nl", "area_fr", "arrondissement", "passenger_cars", "buses_coaches", "goods_vehicles", "road_tractors", "agricultural_tractors", "special_vehicles",
        "motorcycles", "motorcycles_250cc_and_over", "motorcycles_under_250cc", "total", "basis", "source_pdf", "source_page"]
INFERRED = {r["nis"] for r in csv.DictReader(open(Path(__file__).with_name("municipalities-early.csv"), encoding="utf-8")) if r["code"]}
VERSION = "2026-12-24.2"
SURE = .7  # share of the readings that support a figure resting on its row total alone


def arr_name(a):
    if a == "2B": return "", "Brussel", "Bruxelles"
    if a == "2R": return "", "Randgemeenten met bijzonder statuut", "Communes périphériques à statut spécial"
    nl, fr = (ARR[a].split("|") * 2)[:2]; return a + "000", nl, fr


def judge(s, r, L, two):
    """accepted values of one municipality and the ground"""
    c, page, _, _, v, how, _, sure, each, per = r; n = len(L)
    if r[3] and r[3][0].startswith("(line not") and min((x for x in each if x is not None), default=0) < .5: return None, None  # a remainder is not a reading
    if L[-1] == T:
        if how == "part" or None in v or sum(v[:-1]) != v[-1]: return None, None
        if how == "eye": return v, "row_sum"
        if how == "both": return v, "closed"
        open_ = [k for k in range(n) if L[k] not in s["closed"]]
        if len(open_) <= 2 and min([each[k] for k in open_], default=1) >= .6 and min(each) >= .34: return v, "closed"  # the row sum settles what the columns leave open; readings that contradict it do not count as proof
        if len(per) > 1 and all(by_row(q, n) == v for *_, q in per): return v, "two_pdfs"
        return (v, "row_sum") if sure >= SURE and v[1] <= v[0] else (None, None)
    ok = [x if L[k] in s["closed"] else None for k, x in enumerate(v)]
    basis = "closed"; t = s["tops"].get(c, [])
    if len(t) == 2:  # 1966: the two volumes, each with its own readings, show the same figure
        for k in range(n):
            if ok[k] is None and t[0][k][0] is not None and t[0][k][0] == t[1][k][0] and min(t[0][k][1], t[1][k][1]) >= .6: ok[k] = t[0][k][0]; basis = "two_pdfs"
    return (ok, basis) if any(x is not None for x in ok) else (None, None)


def by_eye(D, series):
    """figures read on the scan by a person, from read-by-eye.csv, put in before any total is checked. In `values`, in the order of
    the table: "." keeps what was read, "-" is unknown. A line that had been left over is used up when its town gets the same figures."""
    todo = {}
    for e in csv.DictReader(open(Path(__file__).with_name("read-by-eye.csv"), encoding="utf-8")):
        if e["series"] == series: todo.setdefault((int(e["year"]), e["arrondissement"]), []).append(e)
    for s in D:
        n = len(s["layout"]); full = s["layout"][-1] == T
        for e in todo.pop((s["year"], s["arr"]), []):
            if e["nis"].endswith("000"): s["total"] = [int(x) for x in e["values"].split()]; assert full and sum(s["total"][:-1]) == s["total"][-1], e; continue  # the printed total
            c = e["nis"]; assert re.sub(r" \(.*", "", INFO[c][0]) == e["name"], e; r = next((r for r in s["rows"] if r[0] == c), None)
            if e["action"] == "remove": s["rows"].remove(r); continue
            if e["action"] == "unread": r[4], r[5] = [None] * n, "part"; continue
            if r is None: near = s["rows"][0]; r = [c, near[1], 0, [e["name"]], [None] * n, "part", [], 0, [None] * n, [[near[9][0][0], e["page"] and int(e["page"]) or near[1], []]]]; s["rows"].append(r)
            v = e["values"].split(); assert len(v) == n, e
            r[4] = [o if x == "." else None if x == "-" else int(x) for x, o in zip(v, r[4])]; r[8] = [o if x == "." else 1 for x, o in zip(v, r[8])]; r[3] = [e["name"]]
            r[9] = r[9][:1]
            for t in s["tops"].get(c, []):  # what the two volumes agreed on stays, except for the figures corrected here
                for k, x in enumerate(v): t[k] = t[k] if x == "." else [None, 0]
            if full: r[5], r[7] = "eye", 1; assert sum(r[4][:-1]) == r[4][-1], e
            left = [x for x in s["extra_values"] if any(x[2]) and (x[2] == r[4] or any(fold(q) == fold(e["name"]) for q in x[1]))]  # or a second line of the same town
            if left: s["extra_values"].remove(left[0])
        if full and series.endswith("2006") and s["total"] and all(None not in r[4] for r in s["rows"]) and [sum(q) for q in zip(*(r[4] for r in s["rows"]))] == s["total"]:  # complete: every column meets the printed total
            s["closed"] = list(s["layout"]); s["extra_values"] = []
            for r in s["rows"]: r[5] = "both"
    assert not todo, todo


def misplaced(D):
    """rows (year, arrondissement, code) that rest on a doubtful name. A town printed under another arrondissement than its code
    says is real only before the language border of 1963, with a clear name and in several volumes; else a village of the same or
    a similar name was meant. The same for a name of 1977 that turns up in only one or two older volumes."""
    base = lambda t: fold(re.sub(r"\s*\(.*", "", t)); out = set(); seen = collections.defaultdict(list)
    for s in D:
        for r in s["rows"]: seen[r[0], s["arr"]].append((s["year"], max((difflib.SequenceMatcher(None, base(n), base(l)).ratio() for n in INFO[r[0]][:2] for l in r[3]), default=0)))
    years = collections.Counter(c for (c, _), v in seen.items() for _ in v)
    for (c, a), v in seen.items():
        for y, q in v:
            home = group(c, y); moved = home != a and {home, a} != {"2R", "23"}
            if (moved and not (y < 1963 and q >= .8 and len(v) > 1)) or (INFO[c][2] == 9999 and years[c] <= 2): out.add((y, a, c))
    return out


def weak_columns(s):
    """years without row totals: a column that only adds up thanks to a poorly supported figure may hide two errors that cancel out"""
    L = s["layout"]
    if L[-1] == T: return
    s["closed"] = [n for n in s["closed"] if all(r[8][L.index(n)] is None or r[8][L.index(n)] >= .34 for r in s["rows"])]


def true_totals(s):
    """a closed column is published with the total it adds up to, and only when that total was read on the page.
    Where some towns stay unread, what is left for them must itself be a possible row: nothing negative, and adding up."""
    if not s["total"]: s["closed"] = []; return
    L = s["layout"]; every = [r[4] for r in s["rows"]] + [x[2] for x in s["extra_values"]]
    if L[-1] == T and None not in s["total"] and any(None in v for v in every):
        left = [t - sum(v[k] or 0 for v in every) for k, t in enumerate(s["total"])]
        if min(left) >= 0 and sum(left[:-1]) == left[-1]: return
    keep = []
    for n in s["closed"]:
        k = s["layout"].index(n); v = [r[4][k] for r in s["rows"]] + [x[2][k] for x in s["extra_values"]]
        if None in v or sum(v) not in [t[k] for t in s["total_reads"]] and sum(v) != s["total"][k]: DROPPED.append((s["year"], s["arr"], n)); continue
        if sum(v) != s["total"][k]: FIXED.append((s["year"], s["arr"], n, s["total"][k], sum(v))); s["total"][k] = sum(v)
        keep.append(n)
    s["closed"] = keep


DROPPED, FIXED = [], []


def spikes(rows):
    """figures far out of line with the volumes before and after (corrected for the general growth) are withheld"""
    bad = set()
    for k in range(6, 16):
        S = collections.defaultdict(dict); G = collections.defaultdict(list)
        for i, r in enumerate(rows):
            if r[1] == "municipality" and r[k] != "": S[r[2] or r[3] + r[5]][r[0]] = (r[k], i)
        for t in S.values():
            y = sorted(t)
            for a, b in zip(y, y[1:]):
                if t[a][0] >= 30 and t[b][0]: G[a, b].append(t[b][0] / t[a][0])
        grow = {q: statistics.median(v) for q, v in G.items() if len(v) > 80}
        def step(t, a, b):  # +1 far too high, -1 far too low, 0 in line, None unknown
            x, z = t[a][0], t[b][0]
            if (a, b) not in grow: return None
            e = x * grow[a, b]; return 0 if abs(z - e) < 25 + 3 * max(e, z) ** .5 else 1 if z > 1.7 * e else -1 if z < .58 * e else 0
        for t in S.values():
            y = sorted(t); d = [step(t, a, b) for a, b in zip(y, y[1:])]
            for j in range(len(y)):
                l, r = d[j - 1] if j else None, d[j] if j < len(d) else None
                if l and r and l == -r or (l is None and r and j + 1 < len(d) and d[j + 1] == 0) or (r is None and l and j > 1 and d[j - 2] == 0): bad.add((t[y[j]][1], k))
    return bad

# the total of the province stood where the reader expected that of its last arrondissement; the right line, read from the scan
LAST_LINE = {(1975, "Borgworm"): [15908, 91, 1294, 454, 1884, 526, 1053, 21210], (1976, "Virton"): [11593, 126, 1114, 353, 1072, 244, 881, 15383]}


def main():
    D = json.load(open(sys.argv[1], encoding="utf-8")); by_eye(D, "stock"); rows = []; stats = {}; wrong = misplaced(D); print("doubtful names withheld", len(wrong))
    for s in D:
        true_totals(s); weak_columns(s); y, L, a = s["year"], s["layout"], s["arr"]; two = y >= 1966; nis, nl, fr = arr_name(a); st = stats.setdefault(y, collections.Counter())
        put = lambda v: [("" if (x := dict(zip(L, v)).get(k)) is None else x) for k in OUT]
        t = s["total"]
        if t and (y, nl) in LAST_LINE: t = LAST_LINE[y, nl]; assert sum(t[:-1]) == t[-1] and L[-1] == T; s["closed"] = L
        if t:
            t = [x if L[k] in s["closed"] else None for k, x in enumerate(t)]
            if any(x is not None for x in t): rows.append([y, "arrondissement", nis, nl, fr, nl, *put(t), "closed", s["pdfs"][0], max(r[1] for r in s["rows"])]); st["arr"] += 1
        for r in s["rows"]:
            v, basis = judge(s, r, L, two); st["towns"] += 1; st["cells"] += len(L)
            if v and s["total"] and v[0] and v[0] == s["total"][0]: v = None  # the arrondissement's own line, in a town of the same name
            if not v or (y, a, r[0]) in wrong: continue
            st[basis] += 1; st["published"] += sum(x is not None for x in v); i = INFO[r[0]]
            rows.append([y, "municipality", "" if r[0] in INFERRED else r[0], i[0], i[1], nl, *put(v), basis, r[9][0][0], r[9][0][1]])
    seen = collections.Counter((r[0], r[2] or r[3] + r[5]) for r in rows if r[1] == "municipality")
    rows = [r for r in rows if r[1] != "municipality" or seen[r[0], r[2] or r[3] + r[5]] == 1]  # one town found in two arrondissements: neither is certain
    bad = spikes(rows); hit = {i for i, _ in bad}
    for i in hit:
        if LAYOUT[rows[i][0]][-1] == T: rows[i][6:16] = [""] * 10  # one figure wrong means the row total was met by chance
    for i, k in bad: rows[i][k] = ""
    print("withheld as out of line", len(bad), collections.Counter(rows[i][0] for i in hit), [(rows[i][0], rows[i][3]) for i in sorted(hit)][:12])
    rows = [r for r in rows if any(x != "" for x in r[6:16])]
    rows.sort(key=lambda r: (r[0], r[1], r[2] or "99999", r[3], r[5]))
    for r in rows:  # 1964 counts motorcycles in two classes
        if r[13] != "" and r[14] != "": r[12] = r[13] + r[14]
    print("columns no longer closed", len(DROPPED), DROPPED[:20]); print("totals corrected", len(FIXED), FIXED)
    out = Path(sys.argv[2])
    src = sorted({r[17] for r in rows}); si = {x: i for i, x in enumerate(src)}; areas = {}; num = lambda x: None if x == "" else x
    for r in rows: areas.setdefault((r[1], r[2], r[3], r[4], r[5] if r[1] == "municipality" else ""), []).append([r[0], *map(num, r[6:13]), num(r[15]), {"closed": 0, "two_pdfs": 1, "row_sum": 3}[r[16]], si[r[17]], r[18]])
    json.dump({"version": VERSION, "source_base": "https://doc.statbel.fgov.be/publications/S740.A5/", "sources": src, "areas": [[*k, v] for k, v in areas.items()]},
              open(out / "vehicle-stock-1953-1976-v1.json", "w", encoding="utf-8", newline="\n"), ensure_ascii=False, separators=(",", ":"))
    with open(out / "vehicle-stock-1953-1976-v1.csv", "w", newline="", encoding="utf-8") as f: w = csv.writer(f, lineterminator="\n"); w.writerow(HEAD); w.writerows(rows)
    for y, st in sorted(stats.items()): print(y, dict(st), f"{st['published'] / st['cells']:.0%}")
    print("rows", len(rows), "figures", sum(x != "" for r in rows for x in r[6:16]) - sum(r[13] != "" and r[14] != "" for r in rows))
    # how often a row settled on its own sum, from one volume, differs from the value proven by row and column together
    n = bad = m = off = 0
    for s in D:  # 1966: agreement of the two volumes against columns proven by their total
        for r in s["rows"]:
            t = s.get("tops", {}).get(r[0], [])
            for k, c in enumerate(s["layout"]):
                if len(t) == 2 and c in s["closed"] and t[0][k][0] == t[1][k][0] is not None and min(t[0][k][1], t[1][k][1]) >= .6: m += 1; off += t[0][k][0] != r[4][k]
    print("two volumes agreeing against proven cells: wrong", off, "of", m)
    for s in D:
        if s["layout"][-1] != T: continue
        for r in s["rows"]:
            if r[5] == "both":
                for *_, q in r[9]:
                    g = by_row(q, len(s["layout"]))
                    if g: n += 1; bad += g != r[4]
    print("row sums alone against proven rows: wrong", bad, "of", n)


if __name__ == "__main__":
    main()
