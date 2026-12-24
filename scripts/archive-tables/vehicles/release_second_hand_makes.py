"""Second-hand vehicles by make and province 2000-2004, and car models by province 2000-2002, S740.A6: step 4, the published files.

Nothing is published unless every printed row, every block and the grand total add up in all 14 columns, and the grand totals equal the province
table released before (second-hand-by-province). usage: python release_second_hand_makes.py SOLVED.json OUT_DIR
"""
import collections, csv, json, sys
from pathlib import Path
import release_second_hand as R
from second_hand_names import make, models
from second_hand_solve import GRAND, OTHER, TOTAL, blocks

AREA = "brussels antwerp flemish_brabant limburg east_flanders west_flanders flanders walloon_brabant hainaut liege luxembourg namur wallonia belgium".split()
NIS = "04000 10000 20001 70000 40000 30000 02000 20002 50000 60000 80000 90000 03000 01000".split()
TYPE = {1: ("cars", "passenger_cars"), 2: ("buses and coaches", "buses_coaches"), 3: ("goods vehicles", "goods_and_special_vehicles"), 4: ("road tractors", "road_tractors"), 5: ("farm tractors", "agricultural_tractors")}
REST = "Other or unknown make"
plus = lambda rows: [None if None in c else sum(c) for c in zip(*rows)]


def main():
    out = Path(sys.argv[2]); R.VERSION = "2026-12-24.2"; made = []; cars = []; both = {}
    P = {(int(r["year"]), r["area_nis"]): r for r in csv.DictReader(open(out / "second-hand-by-province-1994-2006-v1.csv", encoding="utf-8"))}
    for y, t, rows in json.load(open(sys.argv[1])):
        val = lambda r: r["sol"][r["use"]][1]; pdf = f"S740.A6N_Voertuig_{y}.pdf"; lines = []; tot = []
        for r in rows: assert r["empty"] or r["sol"], (y, t, r["name"])
        for k, rs, z in blocks(rows):
            rs = [r for r in rs if not r["empty"]]; lines += rs
            if k == TOTAL: assert plus(map(val, rs)) == val(z) if rs else not any(val(z)), (y, t, z["page"]); tot.append(val(z))
            else: assert k == GRAND; g = val(z); page = z["page"]
        assert all(v[k] is None or sum(v[1:6]) == v[6] and sum(v[7:12]) == v[12] and v[0] + v[6] + v[12] == v[13] for v in map(val, lines) for k in range(7)), (y, t)
        full = plus(map(val, lines)); assert (full if y != 2003 else full[7:]) == (g if y != 2003 else g[7:]) and (not tot or plus(tot) == g), (y, t)
        assert g == [int(P[y, a][TYPE[t][1]]) for a in NIS], (y, t)
        groups = collections.OrderedDict()
        for r in lines:
            m, p = (REST, None) if r["kind"] == OTHER else make(r["name"], y, t)
            groups.setdefault(m, []).append((p, val(r), r["page"]))
        made.append(((y, TYPE[t][0], "All makes", ""), g, pdf, page))
        for m, q in sorted(groups.items(), key=lambda q: (q[0] == REST, q[0].lower())):
            v = plus(x[1] for x in q); made.append(((y, TYPE[t][0], m, " / ".join(dict.fromkeys(x[0] for x in q if x[0]))), v, pdf, q[0][2]))
        if t == 1 and y < 2003:
            cs = [r for r in lines if r["kind"] != OTHER]; g2 = collections.OrderedDict()
            for r, k in zip(cs, models([(y, r["page"], r["name"], r["names"], val(r)[13]) for r in cs])): both.setdefault(y, []).append((r, k))
    # one spelling of a model over the three volumes
    flat = [(y, r) for y in both for r, _ in both[y]]; names = models([(y, r["page"], r["name"], r["names"], r["sol"][r["use"]][1][13]) for y, r in flat]); g2 = collections.OrderedDict()
    for (y, r), (m, x) in zip(flat, names): g2.setdefault((y, m, x or "(no model stated)"), []).append((r["sol"][r["use"]][1], r["page"], r["name"]))
    for (y, m, x), q in sorted(g2.items(), key=lambda q: (q[0][0], q[0][1].lower(), q[0][2])): cars.append(((y, m, x), plus(v for v, _, _ in q), f"S740.A6N_Voertuig_{y}.pdf", q[0][1]))
    for y in both:
        by = collections.defaultdict(int)
        for h, v, *_ in cars:
            if h[0] == y: by[h[1]] += v[13]
        assert dict(by) == {h[2]: v[13] for h, v, *_ in made if h[:2] == (y, "cars") and h[2] not in ("All makes", REST)}, y
    R.write(out, "second-hand-by-make-and-province-2000-2004-v1", ["year", "vehicle_type", "make", "printed_as"], made, lambda h: f"{h[2]}, {h[1]}", AREA)
    R.write(out, "second-hand-car-models-by-province-2000-2002-v1", ["year", "make", "model"], cars, lambda h: f"{h[1]} {h[2]}", AREA)


if __name__ == "__main__": main()
