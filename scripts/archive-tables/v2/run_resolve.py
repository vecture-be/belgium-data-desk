"""Resolve labels of a family's cell readings (resolve.py) between its reader and its build.
usage: python run_resolve.py IN.jsonl.gz OUT.jsonl.gz"""
import gzip, json, sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).parent))
import resolve, re


def edition_time(pdf, ed):
    """Publication order within a year from the issue number in the file name (…_1973_5-6.pdf → 1973 + 4/12):
    a revised figure in a later issue of the same year is then recognised as a revision."""
    m = re.search(r"_(\d{4})_(\d{1,2})(?:-\d{1,2})?\.pdf$", pdf)
    return ed + (min(int(m.group(2)), 12) - 1) / 12 if m and int(m.group(1)) == ed else ed

readings = [json.loads(l) for l in gzip.open(sys.argv[1], "rt", encoding="utf-8")]
for r in readings:
    r["dims"] = tuple(r["dims"]); r["edt"] = edition_time(r["pdf"], r["ed"])
out, stats = resolve.resolve(readings)
with gzip.open(sys.argv[2], "wt", encoding="utf-8") as f:
    for r in out:
        if r.get("unit_dim") and r["unit"] == "value_unknown":
            continue  # no source evidence for the currency: the value is not published (its quantity still is)
        if r.get("unit_dim"):
            r["measure"] = r["unit"]  # fishing: the value measure carries its (resolved) currency
        r["dims"] = list(r["dims"])
        f.write(json.dumps(r, ensure_ascii=False) + "\n")
print(json.dumps(dict(stats), indent=0))
