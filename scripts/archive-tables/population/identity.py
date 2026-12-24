"""Step 4b for 1966-1968: rows whose name is the last line of a longer name ("Gosselies" for Frasnes-lez-Gosselies) get their own code.

No sum notices two municipalities that have changed places, so the names are checked on their own. 1966 prints the last three digits
of the code beside every name; 1967 and 1968 follow from the year before, by name and number of inhabitants (district by district).
usage: python identity.py LINK.json OUT.json
"""
import collections, json, re, sys
from pathlib import Path
import numpy as np
from scipy.optimize import linear_sum_assignment
sys.path.insert(0, str(Path(__file__).parent))
from link import DIGIT, MUN, variants
NAMES = {m["nis"]: {v for s in (m["nl"], m["fr"]) for v in variants(s)} for m in MUN}
# number on the page seen well, the name beside it only in part
PARTS = {"25030", "51054", "73076", "85027", "32022"}
# looked up on the page: name broken over two lines and the number read wrongly, 1966: (page, height) -> code
SEEN = {(9, .6797): "21017", (9, .7312): "21018", (9, .7925): "21019", (10, .275): "23101", (10, .3272): "23103", (13, .6787): "24056", (40, .8247): "56052", (63, .642): "85024"}


def top(r, c):
    k = collections.Counter(q[1] for q in r[3] if q[0] == c).most_common(1); return k[0][0] if k else None


def number(r):
    n = collections.Counter(m.group(1).translate(DIGIT) for l in r[2] for m in [re.search(r"\s\W*(\S{3})\W*$", l)] if m)
    k = [(v, x) for x, v in n.items() if x.isdigit()]; return max(k)[1] if k else None


def main():
    L = json.load(open(sys.argv[1], encoding="utf-8")); last = lambda r: {v for l in r[2] for v in variants(l)}
    loose = next(f for f in L if f["year"] == 1966 and not f["arr"]); bxl = next(f for f in L if f["year"] == 1966 and f["arr"] == "21")
    for x in [x for x in loose["rows"] if (x[2][0], x[2][1]) in SEEN]: loose["rows"].remove(x); bxl["rows"].append(x)
    before = {}; moved = []
    for y in (1966, 1967, 1968):
        now = {}
        for f in L:
            if f["year"] != y or not f["arr"]: continue
            a = f["arr"]; rows = [x for x in f["rows"] if (top(x[2], 10) or 0) > 15 and len({q[0] for q in x[2][3]}) >= 9]
            if y == 1966:
                for x in rows:
                    k = number(x[2]); c = a + k if k else None
                    if (x[2][0], x[2][1]) in SEEN: x[0] = SEEN[x[2][0], x[2][1]]; continue
                    if a == "56" and x[0] == "56078" and c in ("56210", "56910"): c = "56010"
                    if a == "23" or not c or c == x[0] or c not in NAMES: continue
                    end = {v for l in x[2][2] for v in variants(re.sub(r"\s\W*\S{3}\W*$", "", l)) if len(v) > 3}
                    if c in PARTS or any(n.endswith(v) for n in NAMES[c] for v in end): moved.append((y, x[0], c, x[2][2][:1], top(x[2], 10))); x[0] = c
            else:
                codes = sorted(n for n in before if n[:2] == a); W = np.array([[min(8, abs(np.log(top(x[2], 10) / max(1, before[n]))) / .03) + (0 if x[0] == n else 9 if x[0] in before and NAMES[x[0]] & last(x[2]) else 1.5) for n in codes] for x in rows])
                got = dict(zip(*linear_sum_assignment(W)))
                for i, x in enumerate(rows):
                    n = codes[got[i]] if i in got else None
                    if n and n != x[0] and x[0] not in before and W[i, got[i]] >= 9: n = None
                    if n is None and x[0] and NAMES[x[0]] & last(x[2]): n = x[0]
                    if n != x[0]: moved.append((y, x[0], n, x[2][2][:1], top(x[2], 10), before.get(n)))
                    x[0] = n
            d = [n for n, k in collections.Counter(x[0] for x in rows if x[0]).items() if k > 1]
            if d: print("twice", y, d)
            for x in rows:
                if x[0]: now[x[0]] = top(x[2], 10) or before.get(x[0], 1)
        lost = sorted(set(before) - set(now)); print(y, len(now), "gone", [(n, before[n]) for n in lost], "new", sorted(set(now) - set(before))[:9] if before else ""); before = {**before, **now} if y == 1967 else now
    for m in moved: print(*m)
    json.dump(L, open(sys.argv[2], "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))


if __name__ == "__main__": main()
