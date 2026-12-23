#!/usr/bin/env python3
"""Build a lossless, bounded, independently anchored bankruptcy snapshot.

One compressed JSON payload per geography, not a row-level disclosure.
No source data or compressed payload is trusted without reviewed hash validation.
"""
import argparse
import base64
import gzip
import hashlib
import importlib.util
import json
from collections import Counter, defaultdict
from pathlib import Path

ROOT=Path(__file__).resolve().parents[1]
LOCK=ROOT/"research/bankruptcy/source-lock-v1.json"
MEASURES=("MS_COUNTOF_BANKRUPTCIES","MS_COUNTOF_FULL_TIME_WORKERS","MS_COUNTOF_PART_TIME_WORKERS","MS_COUNTOF_SELF_EMPLOYED_WORKERS","MS_COUNTOF_WORKERS")
LEVELS=("country","region","province","district","municipality")
SECTORS=("ALL","?")+tuple("ABCDEFGHIJKLMNOPQRSTU")
MAX_RAW=512*1024

def sha(b):
    return hashlib.sha256(b).hexdigest()

def encode(x):
    return json.dumps(x,ensure_ascii=False,sort_keys=True,separators=(",",":")).encode()

def month_index(m):
    y,n=map(int,m.split("-"))
    return (y-2005)*12+n-1

def build(source,out):
    lock=json.loads(LOCK.read_bytes())
    spec=importlib.util.spec_from_file_location("reconcile",Path(__file__).with_name("reconcile-bankruptcy-facts.py"))
    reconcile=importlib.util.module_from_spec(spec)
    spec.loader.exec_module(reconcile)
    report=json.loads((source/"fact-review.json").read_bytes())
    if not reconcile.publication_gate(report):
        raise ValueError("reviewed national anchors and source parity required")
    for fmt in ("xlsx","zip"):
        r=report["sources"][fmt]
        if r["sha256"]!=lock["sources"][fmt]["sha256"] or r["url"]!=lock["sources"][fmt]["url"] or r["rows"]!=lock["facts"] or r["aggregate_sha256"]!=lock["aggregate_sha256"]:
            raise ValueError("publisher edition changed; review and update lock explicitly")
    x=(source/"xlsx-monthly-aggregates.json").read_bytes()
    z=(source/"zip-monthly-aggregates.json").read_bytes()
    if x!=z or sha(x)!=lock["aggregate_sha256"]:
        raise ValueError("aggregate artifacts do not match reviewed content")
    data=json.loads(x)
    if data["grain"]!=["month","geography_level","area","nace_section"] or tuple(data["measures"])!=MEASURES or len(data["rows"])!=lock["aggregate_keys"]:
        raise ValueError("invalid aggregate schema or count")
    rows_by_area=defaultdict(list)
    keys=set()
    month_limit=month_index(lock["last_month"])
    for m,level,area,sector,*values in data["rows"]:
        i=month_index(m)
        if level not in LEVELS or sector not in SECTORS or not area.isascii() or not area.isdigit() or len(area)!=5 or not 0<=i<=month_limit:
            raise ValueError("invalid aggregate dimension")
        key=(m,level,area,sector)
        if key in keys or len(values)!=5 or any(type(v)!=int or not 0<=v<=2**53-1 for v in values) or not values[0] or sum(values[1:4])!=values[4]:
            raise ValueError("duplicate or invalid aggregate measure")
        keys.add(key)
        rows_by_area[level+":"+area].append([i,SECTORS.index(sector),*values])
    if len(rows_by_area)!=lock["areas"]:
        raise ValueError("geographical coverage changed")
    manifest={**lock,"measures":MEASURES,"levels":LEVELS,"sectors":SECTORS,"codec":"gzip-json-v1","licence":"CC BY (publisher catalogue)",
              "areas":{},"anchors":report["sources"]["zip"]["anchors"],"comparison":report["edition_comparison"]}
    groups=defaultdict(dict)
    for key,rows in sorted(rows_by_area.items()):
        level,area=key.split(":")
        rows.sort(key=lambda r:r[:2])
        raw=encode(rows)
        if len(raw)>MAX_RAW:
            raise ValueError("area exceeds raw bound")
        packed=bytearray(gzip.compress(raw,compresslevel=9,mtime=0))
        packed[9]=3  # the header names the operating system; fix it so every system builds the same bytes
        b64=base64.b64encode(packed).decode("ascii")
        if json.loads(gzip.decompress(base64.b64decode(b64)))!=rows:
            raise ValueError("lossless roundtrip failed")
        # Group only by level and first 2 code digits; each area decompresses independently.
        group=level+"-"+area[:2]+".json"
        groups[group][area]=b64
        manifest["areas"][key]={"file":group,"rows":len(rows),"raw_bytes":len(raw),"sha256":sha(raw)}
    out.mkdir(parents=True,exist_ok=True)
    outputs={}
    for name,payload in sorted(groups.items()):
        outputs[name]=encode(payload)+b"\n"
    outputs["manifest.json"]=encode(manifest)+b"\n"
    for name,payload in outputs.items():
        (out/name).write_bytes(payload)
    return outputs

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source",type=Path,required=True)
    parser.add_argument("--out",type=Path,required=True)
    parser.add_argument("--emit",action="store_true")
    args=parser.parse_args()
    outputs=build(args.source,args.out)
    if args.emit:
        # Keep individual log lines bounded; reassembly is exact and checked by CI.
        for name,payload in sorted(outputs.items()):
            b64=base64.b64encode(payload).decode("ascii")
            chunks=[b64[i:i+20000] for i in range(0,len(b64),20000)]
            for i,chunk in enumerate(chunks):
                print(f"BDD_BANKRUPTCY {name} {i} {len(chunks)} {chunk}")
    print(json.dumps({"files":len(outputs),"bytes":sum(map(len,outputs.values())),"manifest_sha256":sha(outputs["manifest.json"])}))
if __name__=="__main__":
    main()
