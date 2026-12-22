"""Coverage of the digitized bulletins: share of table pages that belong to a released, checked table family.

A table page = a page with at least 20 printed numbers. A page is covered when its own heading identifies a
released family (the family's reader would read it). Also ranks the uncovered pages by heading, to pick the
next family by coverage gain.
usage: python coverage.py WORDS_DIR [--released slaughter milk_collection]
"""
import collections, glob, gzip, json, re, sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).parent))
import rows as R
import titles, slaughter, milk, fishing

RELEASED = {
    "slaughter": lambda h: titles.own_title(h)[0] is not None,
    "milk_collection": lambda h: bool(milk.HEAD.search(" ".join(h))),
    "fishing_grounds": lambda h: bool(fishing.HEAD.search(" ".join(h))) and not fishing.ABROAD.search(" ".join(h)),
}
STOP = set("van de het der des la le les et en in op per aan voor met du dans par pour sur suite vervolg".split())


def family_key(h):
    t = " ".join(h[1:4]).lower()
    t = re.sub(r"\((vervolg|suite)[^)]*\)?", "", t)
    ws = [w for w in re.findall(r"[a-zàâäçéèêëîïôöûüÿ]{4,}", t) if w not in STOP]
    return " ".join(ws[:4])


def main():
    words_dir = sys.argv[1]
    released = sys.argv[sys.argv.index("--released") + 1:] if "--released" in sys.argv else list(RELEASED)
    tot = collections.Counter(); cov = collections.Counter(); fam = collections.Counter(); nums = collections.Counter()
    uncovered = collections.Counter()
    for f in glob.glob(words_dir + "/*/*.json.gz"):
        d = json.load(gzip.open(f, "rt", encoding="utf-8")); col = d["collection"]
        for p in d["pages"]:
            if not p["words"]:
                continue
            L, _ = R.lines_of(p["words"])
            n = sum(1 for _, ws in L for w in ws if R.numtok(w[0]) not in (None, "-"))
            if n < 20:
                continue
            h = [" ".join(w[0] for w in ws) for _, ws in L[:6]]
            tot[col] += 1; nums[col] += n
            hit = [name for name in released if col == "S510.A1" and RELEASED[name](h)]  # both families are S510.A1 tables
            if hit:
                cov[col] += 1; fam[(col, hit[0])] += 1
            else:
                uncovered[(col, d["lang"], family_key(h))] += 1
    print("== coverage of table pages by released, checked families")
    for col in sorted(tot):
        print(f"{col}: {cov[col]:,} of {tot[col]:,} table pages ({cov[col] / tot[col]:.1%}); printed numbers on table pages: {nums[col]:,}")
    allp = sum(tot.values()); allc = sum(cov.values())
    print(f"ALL: {allc:,} of {allp:,} table pages ({allc / allp:.1%})")
    for (col, name), n in sorted(fam.items()):
        print(f"   {col} {name}: {n:,} pages")
    print("== largest uncovered page groups (by heading, per language)")
    for (col, lang, k), n in uncovered.most_common(25):
        print(f"   {n:5d}  {col} {lang}  {k}")


if __name__ == "__main__":
    main()
