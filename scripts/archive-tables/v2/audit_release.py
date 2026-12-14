"""Audit final published archive tables, not intermediate OCR readings.

Usage: python scripts/archive-tables/v2/audit_release.py [public/historical-data] [--strict]
Print JSON including every failed identity, source pages and exact residual.
Arithmetic discrepancies are candidates for source adjudication, not corrections.
"""
import argparse
import collections
import csv
import json
from decimal import Decimal
from pathlib import Path
import re
import sys

D = Decimal

class Audit:
    def __init__(self):
        self.counts = collections.Counter()
        self.checks = collections.Counter()
        self.issues = []

    def issue(self, family, kind, key, details, severity="review"):
        self.issues.append(dict(family=family, kind=kind, key=list(key), severity=severity, **details))

    def index(self, family, rows, key):
        out = {}
        for r in rows:
            self.counts[family] += 1
            k = key(r)
            if k in out:
                self.issue(family, "duplicate_key", k, {}, "structural")
            try:
                v = D(str(r["value"]))
                if not v.is_finite() or v < 0:
                    raise ValueError()
                r["number"] = v
            except Exception:
                self.issue(family, "invalid_value", k, {"value": r["value"]}, "structural")
                continue
            if not r.get("source") or not r.get("page") or int(r["page"]) < 1:
                self.issue(family, "invalid_source", k, {}, "structural")
            out[k] = r
        return out

    def identity(self, family, name, index, total, parts, tolerance=None):
        keys = [total, *parts]
        if not all(k in index for k in keys):
            return
        self.checks[family + ":" + name] += 1
        rs = [index[k] for k in keys]
        delta = rs[0]["number"] - sum(r["number"] for r in rs[1:])
        if not delta:
            return
        tol = D(str(tolerance if tolerance is not None else len(parts) / 2))
        self.issue(family, name, total, {
            "residual": str(delta), "tolerance": str(tol),
            "operands": [{"key": list(k), "value": str(r["number"]), "source": r["source"], "page": r["page"]} for k, r in zip(keys, rs)],
        }, "rounding_candidate" if abs(delta) <= tol else "review")

    def upper_bound(self, family, name, index, lower, upper):
        if lower not in index or upper not in index:
            return
        self.checks[family + ":" + name] += 1
        a, b = index[lower], index[upper]
        if a["number"] > b["number"]:
            self.issue(family, name, lower, {
                "other_key": list(upper), "values": [str(a["number"]), str(b["number"])],
                "sources": [[r["source"], r["page"]] for r in (a, b)],
            })


def csv_rows(path):
    with path.open(encoding="utf-8", newline="") as f:
        for r in csv.DictReader(f):
            yield dict(r, source=r["source_pdf"], page=r["source_page"])


def compact_rows(path):
    d = json.loads(path.read_text(encoding="utf-8"))
    for r in d["rows"]:
        yield dict(species=r[0], measure=r[1], period=r[2], area=r[3], value=r[4],
                   source=d["sources"][r[8]], page=r[9])


def old_rows(path):
    d = json.loads(path.read_text(encoding="utf-8"))
    for r in d["rows"]:
        s = d["sources"].get(r["source"], {})
        yield dict(r, source=s.get("url"), page=s.get("page"))


def audit(root):
    a = Audit()
    slaughter = root / "slaughter"
    meta = json.loads((slaughter / "meta-v1.json").read_text())
    for name in meta["tables"]:
        family = "slaughter/" + name
        idx = a.index(family, compact_rows(slaughter / (name + "-v1.json")),
                      lambda r: (r["species"], r["measure"], r["period"], r["area"]))
        if meta["counts"][name] != len(idx):
            a.issue(family, "manifest_count_mismatch", (), {"declared": meta["counts"][name], "actual": len(idx)}, "structural")
        for s, m, p, area in idx:
            k = (s, m, p, area)
            if not re.fullmatch(r"\d{4}(Q[1-4])?", p):
                a.issue(family, "invalid_period", k, {}, "structural")
            if len(p) == 4:
                a.identity(family, "annual_quarters", idx, k, [(s, m, p+"Q"+str(q), area) for q in range(1,5)])
            if s == "adult_cattle":
                a.identity(family, "adult_species", idx, k, [(x,m,p,area) for x in ("steers","bulls","cows","heifers")])
            if s == "cattle":
                a.identity(family, "cattle_species", idx, k, [(x,m,p,area) for x in ("adult_cattle","calves")])
            if m == "carcass_weight_kg":
                a.upper_bound(family, "carcass_live", idx, k, (s,"live_weight_kg",p,area))
            if area == "01000":
                provinces = ("10000","20000","30000","40000","50000","60000","70000","80000","90000") if int(p[:4]) < 1995 else ("10000","20001","20002","30000","40000","50000","60000","70000","80000","90000","04000")
                a.identity(family, "national_provinces", idx, k, [(s,m,p,x) for x in provinces])
                a.identity(family, "national_regions", idx, k, [(s,m,p,x) for x in ("02000","03000","04000")])
    for family, path, dim in [
        ("dairy", "dairy/milk-collection-v1.csv", "product"),
        ("fishing", "fishing/fishing-grounds-v1.csv", "fishing_ground"),
        ("industry", "industry/prodcom-v1.csv", "code"),
    ]:
        idx = a.index(family, csv_rows(root/path), lambda r: (r[dim],r.get("measure",r.get("table")),r["unit"],r["period"]))
        for (x,m,u,p), r in idx.items():
            k = (x,m,u,p)
            if not re.fullmatch(r"\d{4}(-(?:0[1-9]|1[0-2]))?",p):
                a.issue(family,"invalid_period",k,{},"structural")
            if len(p) == 4 and m != "fat_content":
                a.identity(family,"annual_months",idx,k,[(x,m,u,f"{p}-{n:02d}") for n in range(1,13)])
            if family == "dairy" and x == "total" and m == "quantity":
                a.identity(family,"milk_classes",idx,k,[(z,m,u,p) for z in ("ordinary","AA","A")])
            if family == "industry" and m == "delivery_value":
                for n in range(2,len(x)):
                    a.upper_bound(family,"child_parent",idx,k,(x[:n],m,u,p))
            if family == "fishing" and m == "value" and r.get("provisional_value"):
                prev = D(r["provisional_value"])
                v = r["number"]
                if v and prev and (abs(prev/v/D("4.03399")-1)<D(".001") or abs(v/prev/D("4.03399")-1)<D(".001")):
                    a.issue(family,"possible_currency_revision",k,{"source":r["source"],"page":r["page"],"value":str(v),"provisional":str(prev)})
    national = a.index("national", old_rows(root/"observations-v1.json"),
        lambda r: (r["dataset"],r["year"],r["scope"],r["metric"]))
    regional = a.index("regional", old_rows(root/"observations-regional-v1.json"),
        lambda r: (r["year"],r["scope"],r["metric"],r["area"]))
    for (ds,y,s,m), r in national.items():
        if ds == "property_sales" and m.startswith("average_price") and "per_m2" not in m:
            nk, pk = (ds,y,s,"sales"), (ds,y,s,m.replace("average_price","proceeds"))
            if nk in national and pk in national and national[nk]["number"]:
                a.checks["national:average_price"] += 1
                expected = national[pk]["number"]/national[nk]["number"]
                if abs(expected-r["number"])>D(".501"):
                    a.issue("national","average_price",(ds,y,s,m),{"expected":str(expected),"actual":str(r["number"])})
        if ds == "property_sales":
            ks = [(y,s,m,z) for z in ("02000","03000","04000")]
            if all(k in regional for k in ks):
                combined = dict(regional)
                k = (y,s,m,"01000")
                combined[k] = r
                a.identity("regional","national_regions",combined,k,ks)
    return a


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root", nargs="?", type=Path, default=Path("public/historical-data"))
    parser.add_argument("--strict", action="store_true")
    args = parser.parse_args()
    a = audit(args.root)
    result = {"counts": dict(a.counts), "checks": dict(a.checks),
              "issue_counts": dict(collections.Counter(i["severity"] for i in a.issues)), "issues": a.issues}
    print(json.dumps(result, indent=2, ensure_ascii=False))
    return int(args.strict and any(i["severity"] != "rounding_candidate" for i in a.issues))

if __name__ == "__main__":
    sys.exit(main())
