"""Independent sanity checks on a slaughter release (not used by the build).
usage: python sanity_slaughter.py slaughter.json"""
import collections, json, sys
D = json.load(open(sys.argv[1]))
V = {(d["table"], d["species"], d["measure"], d["period"], d["area"]): d for d in D}
print("published cells:", len(D), collections.Counter(d["method"] for d in D))
# per-head plausibility and carcass < live, on published cells only
rng = {"cows": (150, 480), "steers": (180, 520), "bulls": (180, 560), "heifers": (150, 480), "calves": (35, 260),
       "pigs": (45, 140), "sheep": (8, 45), "goats": (4, 45), "horses": (150, 480), "foals": (60, 330),
       "adult_cattle": (170, 500), "cattle": (90, 480)}
bad = []
for (tb, sp, me, pe, ar), d in V.items():
    if me != "carcass_weight_kg":
        continue
    h, lw = V.get((tb, sp, "head", pe, ar)), V.get((tb, sp, "live_weight_kg", pe, ar))
    if sp in rng and h and h["value"] and h["value"] >= 20 and not rng[sp][0] * .7 <= d["value"] / h["value"] <= rng[sp][1] * 1.3:
        bad.append(("kg/head", tb, sp, pe, ar, round(d["value"] / h["value"], 1)))
    if lw and d["value"] > lw["value"]:
        bad.append(("carcass>live", tb, sp, pe, ar))
print("implausible published:", len(bad)); [print("  ", b) for b in bad[:10]]
print("max value:", max(d["value"] for d in D))
# year-over-year jumps in Belgian annual head counts (total table): flag > x2 changes
cov = collections.defaultdict(dict)
for (tb, sp, me, pe, ar), d in V.items():
    if tb == "total" and ar == "01000" and len(pe) == 4 and me == "head":
        cov[sp][int(pe)] = d["value"]
for sp, ys in sorted(cov.items()):
    yrs = sorted(ys)
    jumps = [(y, ys[y]) for a, y in zip(yrs, yrs[1:]) if y == a + 1 and ys[a] and not .5 <= ys[y] / ys[a] <= 2]
    print(f"{sp:13s} {min(yrs)}-{max(yrs)} n={len(yrs)} missing={sorted(set(range(min(yrs), max(yrs) + 1)) - set(yrs))} jumps={jumps}")
