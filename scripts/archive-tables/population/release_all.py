"""Release gate and public files for the whole series 1966-1991.

1971-1987 are taken over unchanged from the table released before (release.py). 1966-1970 follow the same rule: a figure of a municipality
is published only when it is proven by its column, its year chain or men + women = total. 1988-1991 are published when the
municipalities add up to the printed arrondissement; those volumes print births, deaths and moves for both sexes together, and no
marriages or divorces.
usage: python release_all.py EARLY_ROWS.json EARLY_SOLVED.json MODERN.json OUT_DIR
"""
import collections, csv, json, sys
from pathlib import Path
HERE = Path(__file__).parent; sys.path.insert(0, str(HERE))
import release as R
from link import MUN, YEAR
from release import ARR, BASE, BOTH, KEYS, OUT, PROV
VERSION = "2026-12-24.2"; NAME = "population-movement-1966-1991-v1"; HEAD = ["year", "area_type", "area_nis", "area_nl", "area_fr", "arrondissement", *OUT, "basis", "note", "source_pdf", "source_page"]
SPLIT = "until 1970 printed as two arrondissements, Halle-Vilvoorde and the six municipalities around Brussels with language facilities; here the two printed totals together"
SEEN = {(1970, "01000"): {8: 4744231, 10: 9690991}}  # handwritten national line, read on the page
nl_fr = lambda a: (ARR[a].replace("Liege", "Liège").replace("Neufchateau", "Neufchâteau").split("|") * 2)[:2]


def line(y, kind, nis, nl, fr, arr, v, basis, src, page, notes=()):
    for k in BOTH:
        if k not in v: m, f = v.get(k + "_male"), v.get(k + "_female"); v[k] = None if None in (m, f) else m + f
    return [str(y), kind, nis, nl, fr, arr, *("" if v.get(k) is None else str(v[k]) for k in OUT), basis, "; ".join(notes), src, str(page)]


def early(rows, S, st):
    out = []; info = {r["nis"]: r for r in MUN}; year = {p: next(y for k, y in YEAR.items() if k in p) for p in rows}; T = collections.defaultdict(dict)
    for t in S["totals"]: T[t["year"]][t["arr"]] = t
    good = {}
    for y, ts in sorted(T.items()):
        lines = [(p, r[0], collections.defaultdict(set)) for p, rs in rows.items() if year[p] == y for r in rs]; raw = [r for p, rs in rows.items() if year[p] == y for r in rs]
        for (_, _, c), r in zip(lines, raw):
            for k, v, _ in r[3]: c[k].add(v)
        n = 12 if y < 1968 else 13; sums = {}
        def add(g, xs, nis, nl, fr, kind, parts):
            s = [None if any(x[k] is None for x in xs) else sum(x[k] for x in xs) for k in range(n)] + [None] * (13 - n)
            pdf, page, c = max(lines, key=lambda l: sum(s[k] is not None and s[k] in l[2][k] for k in range(n))); ok = {k for k in range(n) if s[k] is not None and s[k] in c[k]}
            for a, b, t in ((8, 9, 10), (8, 10, 9), (9, 10, 8)):
                if {a, b} <= ok and s[8] + s[9] == s[10]: ok.add(t)
            if len(ok) < 5: ok = set()
            ok |= {k for k in SEEN.get((y, nis), {}) if SEEN[y, nis][k] == s[k]}
            good[y, g] = ok; sums[g] = s; st[y][f"{kind} columns"] += len(ok); st[y][f"{kind} of"] += n
            out.append(line(y, kind, nis, nl, fr, "", {KEYS[k]: s[k] if k in ok else None for k in range(13)}, "recapitulation", pdf, page))
        for g in PROV: add(g, [t["x"] for a, t in ts.items() if a[0] == g], *PROV[g], "province", "arrondissements")
        add("B", [sums[g] for g in PROV], "01000", "België", "Belgique", "country", "provinces")
        for g in PROV:  # every province stands when the country adds up
            row = next(r for r in out if r[0] == str(y) and r[2] == PROV[g][0]); v = {KEYS[k]: sums[g][k] if k in good[y, g] or k in good[y, "B"] else None for k in range(13)}
            good[y, g] |= good[y, "B"]; row[:] = line(y, "province", *PROV[g], "", v, "recapitulation", row[-2], row[-1])
        for a, t in ts.items():
            ok = {k for k in range(n) if t["closed"][k] or k in good[y, a[0]]}; nl, fr = nl_fr(a); st[y]["arrondissement columns"] += len(ok); st[y]["adding up"] += sum(t["closed"]); st[y]["of"] += n
            out.append(line(y, "arrondissement", a + "000", nl, fr, nl, {KEYS[k]: t["x"][k] if k in ok else None for k in range(13)}, "column" if all(t["closed"][:n]) else "column+recapitulation", *t["src"]["F"][:2], [SPLIT] if a == "23" else ()))
    for r in S["rows"]:
        y, n = r["year"], r["nis"]; m = 12 if y < 1968 else 13; x = [v if r["proof"][k][0] else None for k, v in enumerate(r["x"][:m])] + [None] * (13 - m); how = {"k" if "k" in p else p[0] for p, _ in r["proof"] if p}
        st[y]["municipalities"] += 1; st[y]["published"] += sum(v is not None for v in x); st[y]["withheld"] += sum(v is None for v in x[:m])
        if any(v is not None for v in x): out.append(line(y, "municipality", "" if info[n]["code"] else n, info[n]["nl"], info[n]["fr"], nl_fr(n[:2])[0], dict(zip(KEYS, x)), "+".join(R.WORD[h] for h in "kcr" if h in how), *r["src"]["F"][:2]))
    return out


def modern(S, st):
    out = []; now = {r["nis"]: r for r in csv.DictReader(open(HERE.parent / "vehicles" / "municipalities.csv", encoding="utf-8"))}; closed = {(y, g, k): v for y, g, k, v in S["closed"]}
    up = lambda n: n[:2] + "000" if n[2:] != "000" else n[0] + "0000" if n[1] != "0" else "01000"
    for r in S["rows"]:
        y, n = r["year"], r["nis"]; ks = ["population", "population_male", "population_female", *BOTH]; ok = {k: closed[y, up(n) if n != "01000" else n, k] for k in ks}
        v = {k: r["x"][k] if ok[k] else None for k in ks}; kind = "country" if n == "01000" else "province" if n[1:] == "0000" else "arrondissement" if n[2:] == "000" else "municipality"
        nl, fr = ("België", "Belgique") if kind == "country" else PROV[n[0]][1:] if kind == "province" else nl_fr(n[:2]) if kind == "arrondissement" else (now[n]["nl"], now[n]["fr"])
        s = r["src"].get("Fleft") or r["src"].get("Nleft") or next(iter(r["src"].values())); st[y][kind] += 1; st[y]["published"] += sum(q is not None for q in v.values()); st[y]["withheld"] += sum(q is None for q in v.values())
        out.append(line(y, kind, n, nl, fr, "" if kind in ("country", "province") else nl_fr(n[:2])[0], v, "column", *s))
    return out


def main():
    st = collections.defaultdict(collections.Counter); out = Path(sys.argv[4]); mid = list(csv.reader(open(out / f"{R.NAME}.csv", encoding="utf-8"))); assert mid[0] == HEAD
    table = early(json.load(open(sys.argv[1], encoding="utf-8")), json.load(open(sys.argv[2])), st) + mid[1:] + modern(json.load(open(sys.argv[3])), st)
    order = ["country", "province", "arrondissement", "municipality"]; table.sort(key=lambda r: (r[0], order.index(r[1]), r[2] or "99999", r[3])); assert len({(r[0], r[1], r[2] or r[3] + r[5]) for r in table}) == len(table)
    assert [r for r in table if "1970" < r[0] < "1988"] == mid[1:]
    with open(out / f"{NAME}.csv", "w", newline="", encoding="utf-8") as f: w = csv.writer(f, lineterminator="\n"); w.writerow(HEAD); w.writerows(table)
    at = {k: 6 + j for j, k in enumerate(OUT)}; show = ["population", "population_male", "population_female", *BOTH, "marriages", "divorces"]; src = sorted({r[-2] for r in table}); areas = {}
    for r in table: areas.setdefault((r[1], r[2], r[5] if not r[2] else "", r[3] if not r[2] else ""), []).append(r)
    json.dump({"version": VERSION, "source_base": BASE, "sources": src, "columns": show, "areas": [[k[0], k[1], v[-1][3], v[-1][4], v[-1][5] if k[0] == "municipality" else "", [[int(r[0]), *(None if r[at[c]] == "" else int(r[at[c]]) for c in show), src.index(r[-2]), int(r[-1]), *([r[-3]] if r[-3] else [])] for r in v]] for k, v in areas.items()]},
              open(out / f"{NAME}.json", "w", encoding="utf-8", newline="\n"), ensure_ascii=False, separators=(",", ":"))
    for y, c in sorted(st.items()): print(y, dict(c), f"withheld {c['withheld'] / (c['published'] + c['withheld']):.2%}")
    print("rows", len(table))


if __name__ == "__main__": main()
