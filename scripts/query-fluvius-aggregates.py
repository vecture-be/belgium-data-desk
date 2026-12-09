#!/usr/bin/env python3
"""Query exact source-grain aggregate groups from a Fluvius audit artifact.

Offline, no network. This is deliberately not a public MCP tool. Filters are
exact publisher labels; a missing group is not zero, and rows are not summed
across directions, operator boundaries, technologies or snapshot dates.
"""
import argparse
import hashlib
import json
import re
import zipfile
from decimal import Decimal, InvalidOperation
from pathlib import Path
from importlib import import_module
audit = import_module("audit-fluvius-aggregates")
SPECS, source_url, valid_key = audit.SPECS, audit.source_url, audit.valid_key

MAX_REPORT_BYTES = 32 * 1024 * 1024
MAX_GROUPS = 100_000

def load_report(path, expected_sha=None):
    p = Path(path)
    if p.stat().st_size > MAX_REPORT_BYTES:
        raise ValueError("Report exceeds byte budget")
    raw = p.read_bytes()
    digest = hashlib.sha256(raw).hexdigest()
    if expected_sha is not None and digest != expected_sha:
        raise ValueError("Report or ZIP hash mismatch")
    if zipfile.is_zipfile(p):
        with zipfile.ZipFile(p) as z:
            info = z.getinfo("report.json")
            if len(z.infolist()) != 1 or info.file_size > MAX_REPORT_BYTES:
                raise ValueError("Unexpected ZIP members or report size")
            raw = z.read(info)
    return json.loads(raw), digest

def count(n):
    return type(n) is int and n >= 0

def decimal(s):
    if not isinstance(s,str) or not re.fullmatch(r"[0-9]+(?:\.[0-9]+)?",s):
        raise ValueError("Invalid decimal sum")
    try:
        d = Decimal(s)
    except InvalidOperation as exc:
        raise ValueError("Invalid decimal sum") from exc
    if not d.is_finite() or d < 0:
        raise ValueError("Invalid decimal sum")
    return d

def validate(report, name):
    if report.get("audit_version") != 1 or name not in SPECS:
        raise ValueError("Unsupported audit version or dataset")
    spec = SPECS[name]
    d = report["datasets"][name]
    src = d["source"]
    if d["dataset_id"] != spec["id"] or src["url"] != source_url(spec) or not re.fullmatch(r"[a-f0-9]{64}",src["sha256"]):
        raise ValueError("Unexpected dataset identity or source fingerprint")
    if d["group_columns"] != list(spec["keys"]) or d["measure_units"] != spec["measures"]:
        raise ValueError("Unexpected group dimensions or measure units")
    groups = d["groups"]
    if not isinstance(groups,list) or not groups or len(groups)>MAX_GROUPS or not count(d["rows"]) or d["rows"]==0:
        raise ValueError("Invalid group or row budget")
    seen, rows = set(), 0
    invalid = {k:0 for k in spec["keys"]}
    missing = {m:0 for m in spec["measures"]}
    for g in groups:
        key, n = g["key"], g["rows"]
        if not isinstance(key,list) or len(key)!=len(spec["keys"]) or not all(isinstance(v,str) for v in key) or tuple(key) in seen or not count(n) or n==0:
            raise ValueError("Invalid or repeated group key")
        seen.add(tuple(key))
        rows += n
        valid = True
        for k,v in zip(spec["keys"],key):
            if not valid_key(k,v):
                invalid[k]+=n
                valid=False
        if g["key_valid"] is not valid or set(g["measures"])!=set(spec["measures"]):
            raise ValueError("Inconsistent group quality evidence")
        for m,x in g["measures"].items():
            v=x["valid_rows"]
            if not count(v) or v>n:
                raise ValueError("Invalid measure row count")
            missing[m]+=n-v
            known=x["known_subtotal"]
            total=x["sum"]
            if (known is None)!=(v==0) or (total is None)!=(v!=n):
                raise ValueError("Inconsistent missing-measure evidence")
            if known is not None:
                decimal(known)
            if total is not None and decimal(total)!=decimal(known):
                raise ValueError("Complete group sum differs from subtotal")
    if rows!=d["rows"] or {k:v for k,v in invalid.items() if v}!=d["missing_or_invalid_key_rows_by_column"] or {k:v for k,v in missing.items() if v}!=d["missing_or_invalid_measure_rows_by_column"]:
        raise ValueError("Partition reconciliation failed")
    return d

def query(report, name, filters, limit=25):
    d=validate(report,name)
    keys=d["group_columns"]
    if not filters or any(k not in keys or not isinstance(v,str) or not valid_key(k,v) for k,v in filters.items()):
        raise ValueError("At least one valid exact source dimension filter is required")
    if type(limit) is not int or not 1<=limit<=50:
        raise ValueError("Limit must be 1–50")
    all_groups=[g for g in d["groups"] if all(g["key"][keys.index(k)]==v for k,v in filters.items())]
    rows=[]
    for g in all_groups[:limit]:
        rows.append({"dimensions":dict(zip(keys,g["key"])),"source_rows":g["rows"],"all_dimensions_valid":g["key_valid"],"measures":g["measures"]})
    return {"dataset_id":d["dataset_id"],"selection":filters,"group_columns":keys,"measure_units":d["measure_units"],
            "matched_groups":len(all_groups),"returned_groups":len(rows),"omitted_groups":len(all_groups)-len(rows),
            "status":"no_observed_group" if not all_groups else "truncated" if len(all_groups)>limit else "observed_groups",
            "rows":rows,"source_grain_evidence":d["source_grain_evidence"],"source_id_evidence":d["source_id_evidence"],
            "provenance":{"source":d["source"],"licence":report["licence_url"],"audited_at":report["audited_at"]},
            "note":d["note"]+" No cross-group total is calculated; absent groups are not zero. A non-null sum means all values within that source group were numeric, not that publisher coverage is complete or keys are unique."}

def self_test():
    import io
    aggregate=audit.aggregate
    spec=SPECS["street"]
    a=aggregate(io.StringIO("verbruiksjaar;hoofdgemeente;energie;richting;straat;afname_kwh;injectie_kwh\n2024;X;Gas;Afname;S;1;0\n2024;X;Gas;Afname;S;;0\n2024;X;Gas;Gecombineerd;S;3;4\n"),spec)
    # JSON round trip mirrors the actual artifact serialization.
    report=json.loads(json.dumps({"audit_version":1,"audited_at":"2026-12-08","licence_url":"https://opendata.fluvius.be/p/licentieopendatafluvius/","datasets":{"street":{"dataset_id":spec["id"],"source":{"url":source_url(spec),"sha256":"a"*64},"note":spec["note"],**a}}}))
    x=query(report,"street",{"hoofdgemeente":"X","richting":"Afname"})
    assert x["rows"][0]["measures"]["afname_kwh"]["sum"] is None
    assert x["rows"][0]["measures"]["afname_kwh"]["known_subtotal"]=="1"
    assert query(report,"street",{"hoofdgemeente":"unknown"})["status"]=="no_observed_group"
    assert query(report,"street",{"hoofdgemeente":"X"},1)["status"]=="truncated"
    report["datasets"]["street"]["groups"][0]["measures"]["afname_kwh"]["sum"]="1"
    try:
        query(report,"street",{"hoofdgemeente":"X"})
    except ValueError:
        pass
    else:
        raise AssertionError("Accepted corrupted incomplete sum")
    print("Fluvius offline query regression cases passed")

def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--self-test",action="store_true")
    p.add_argument("--report")
    p.add_argument("--sha256")
    p.add_argument("--dataset",choices=SPECS)
    p.add_argument("--where",action="append",default=[],metavar="COLUMN=LABEL")
    p.add_argument("--limit",type=int,default=25)
    a=p.parse_args()
    if a.self_test:
        self_test()
        return
    if not a.report or not a.dataset:
        p.error("--report and --dataset are required")
    filters={}
    for expr in a.where:
        k,sep,v=expr.partition("=")
        if not sep or k in filters:
            p.error("Expected one COLUMN=LABEL per distinct dimension")
        filters[k]=v
    report,digest=load_report(a.report,a.sha256)
    out=query(report,a.dataset,filters,a.limit)
    out["provenance"]["input_artifact_sha256"]=digest
    print(json.dumps(out,ensure_ascii=False,indent=2))

if __name__=="__main__":
    main()
