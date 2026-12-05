#!/usr/bin/env python3
"""Read-only comparison of explicitly registered geographical editions.

Do not harmonise historic municipality codes, silently choose a distribution,
or assume that agreement of national totals proves agreement of local facts.
"""
import argparse
import csv
import hashlib
import importlib.util
import json
import tempfile
import zipfile
from collections import Counter, defaultdict
from decimal import Decimal
from pathlib import Path

HERE=Path(__file__).resolve().parent
def load(name,file):
    spec=importlib.util.spec_from_file_location(name,HERE/file)
    m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m);return m
normal=load("normal","normalize-structured-statbel.py")
reconcile=load("reconcile","reconcile-bankruptcy-facts.py")
PROPERTY_NAMES=("region","province","municipality-1973")
OLD_BANKRUPTCY={
    "xlsx":"https://statbel.fgov.be/sites/default/files/files/opendata/BRI_Nace/TF_BANKRUPTCIES.xlsx",
    "zip":"https://statbel.fgov.be/sites/default/files/files/opendata/BRI_Nace/TF_BANKRUPTCIES.zip",
}

def sha(p):
    with p.open("rb") as f:return hashlib.file_digest(f,"sha256").hexdigest()

def select_single(values,kind):
    if len(values)!=1:raise ValueError("expected one "+kind+": "+repr(values))
    return values[0]

def property_xlsx(path):
    from openpyxl import load_workbook
    normal.pilot.validate_archive(path)
    wb=load_workbook(path,read_only=True,data_only=False,keep_links=False)
    try:sheet=select_single(wb.sheetnames,"worksheet")
    finally:wb.close()
    h,rows,stats=normal.table(normal.xlsx_rows(path,sheet),normal.EXPECTED_COLUMNS,normal.KEY_COLUMNS,padded=True)
    return h,rows,stats,{"sheet":sheet,"encoding":"workbook XML"}

def property_zip(path):
    normal.pilot.validate_archive(path)
    with zipfile.ZipFile(path) as z:
        member=select_single([n for n in z.namelist() if n.lower().endswith((".txt",".csv",".tsv"))],"delimited member")
    for enc in ("utf-8-sig","cp1252"):
        try:
            h,rows,stats=normal.table(normal.zip_rows(path,member,enc,"|"),normal.EXPECTED_COLUMNS,normal.KEY_COLUMNS)
            return h,rows,stats,{"member":member,"encoding":enc,"delimiter":"|"}
        except UnicodeDecodeError:
            continue
    raise ValueError("no strict decoding")

def property_facts(header,rows):
    """Check all counts and geography labels, preserve publication grain."""
    idx={k:header.index(k) for k in header}
    areas=defaultdict(set);years=set();periods=Counter();classes=Counter();types=Counter();counts={}
    for key,row in rows.items():
        get=lambda k:row[idx[k]]
        code=get("CD_REFNIS")
        # Historical municipality codes are identifiers, not numeric values.
        if len(code)!=5 or not code.isascii() or not code.isdigit():raise ValueError("invalid REF NIS code")
        year=int(get("CD_YEAR"))
        if not 1900<=year<=2100:raise ValueError("invalid property year")
        v=Decimal(get("MS_TOTAL_TRANSACTIONS"))
        if not v.is_finite() or v<0 or v!=v.to_integral_value() or v>2**53-1:raise ValueError("invalid property count")
        areas[code].add((get("CD_REFNIS_NL"),get("CD_REFNIS_FR")))
        years.add(year);periods[get("CD_PERIOD")]+=1;classes[get("CD_CLASS_SURFACE")]+=1;types[get("CD_TYPE_NL")]+=1
        counts[key]=int(v)
    return counts,{"first_year":min(years),"last_year":max(years),"geographies":len(areas),
                   "area_labels":{k:sorted(v) for k,v in sorted(areas.items())},
                   "period_counts":dict(periods),"surface_class_counts":dict(classes),"property_type_counts":dict(types),
                   "codes_with_multiple_labels":sum(len(v)>1 for v in areas.values())}

def property_review(out):
    normal.MAX_ROWS=350000;normal.MAX_CELLS=7000000
    normal.pilot.MAX_DOWNLOAD=64*1024*1024
    normal.pilot.MAX_EXPANDED=384*1024*1024
    normal.pilot.MAX_MEMBER=256*1024*1024
    result={"publication_allowed":False,"status":"review_only","pairs":[]}
    with tempfile.TemporaryDirectory() as tmp:
        for name in PROPERTY_NAMES:
            entry={"name":name,"dataset_id":normal.pilot.SOURCES[name+"-xlsx"][0],"sources":{}}
            try:
                tables={}
                for fmt in ("xlsx","zip"):
                    url=normal.pilot.SOURCES[name+"-"+fmt][1];path=Path(tmp)/(name+"."+fmt)
                    n=normal.pilot.download(url,path)
                    header,rows,stats,config=(property_xlsx(path) if fmt=="xlsx" else property_zip(path))
                    _,coverage=property_facts(header,rows)
                    normalized=normal.write_csv(out/(name+"-"+fmt+".csv"),header,rows)
                    entry["sources"][fmt]={"url":url,"sha256":sha(path),"bytes":n,"rows":len(rows),
                        **stats,**config,**coverage,"normalized":normalized}
                    tables[fmt]=rows
                entry["comparison"]=normal.compare_tables(header,tables["xlsx"],tables["zip"],normal.NUMERIC,normal.EXACT_NUMERIC)
                entry["status"]="compared"
            except (OSError,ValueError,KeyError,zipfile.BadZipFile,csv.Error) as e:
                entry.update(status="unavailable",error=str(e)[:500])
            result["pairs"].append(entry)
    (out/"report.json").write_text(json.dumps(result,ensure_ascii=False,indent=2)+"\n")
    # Compact report in logs; full area identity and comparison evidence in artifact.
    short={**result,"pairs":[{**p,"sources":{k:{a:b for a,b in v.items() if a!="area_labels"} for k,v in p["sources"].items()}} for p in result["pairs"]]}
    print(json.dumps(short,ensure_ascii=False,indent=2))
    if not all(p["status"]=="compared" for p in result["pairs"]):raise SystemExit("Some configured pairs require review")

def read_bankruptcy(kind,path):
    audit=reconcile.audit
    if kind=="xlsx":return reconcile.read_facts(reconcile.workbook_rows(path),padded=True)
    audit.pilot.validate_archive(path)
    with zipfile.ZipFile(path) as z:
        return reconcile.read_facts(audit.text_rows(z,"TF_BANKRUPTCIES.txt","utf-8-sig","|"))

def compare_overlap(old,new):
    """Compare only shared reference months, with explicit levels; no geography remapping."""
    old_months={k[0] for k in old};new_months={k[0] for k in new}
    overlap=old_months&new_months
    if not overlap:raise ValueError("no overlapping months")
    result={}
    for level in ("country","region","province","district","municipality"):
        a={k:v for k,v in old.items() if k[0] in overlap and k[1]==level}
        b={k:v for k,v in new.items() if k[0] in overlap and k[1]==level}
        common=a.keys()&b.keys();changed=sorted(k for k in common if a[k]!=b[k])
        result[level]={"old_keys":len(a),"new_keys":len(b),"common_keys":len(common),
                       "old_only":len(a.keys()-common),"new_only":len(b.keys()-common),
                       "different_measure_rows":len(changed),"bankruptcy_count_differences":sum(a[k][0]!=b[k][0] for k in changed),
                       "different_by_measure":{m:sum(a[k][i]!=b[k][i] for k in changed) for i,m in enumerate(reconcile.MEASURES)},
                       "examples":[{"key":k,"old":a[k],"current":b[k]} for k in changed[:8]]}
    annual={}
    for year in sorted({m[:4] for m in overlap}):
        rows=[(old[k],new[k]) for k in old.keys()&new.keys() if k[0] in overlap and k[0].startswith(year+"-") and k[1:]==("country","01000","ALL")]
        annual[year]={"months":len(rows),"old":[sum(a[i] for a,b in rows) for i in range(len(reconcile.MEASURES))],
                       "current":[sum(b[i] for a,b in rows) for i in range(len(reconcile.MEASURES))]}
    return {"first_overlap":min(overlap),"last_overlap":max(overlap),"overlap_months":len(overlap),"levels":result,"national_annual_all_sectors":annual}

def bankruptcy_review(out):
    report={"status":"review_only","publication_allowed":False,"dataset_id":"national:NodeID6211",
            "current_dataset_id":"national:NodeID4027","sources":{}}
    with tempfile.TemporaryDirectory() as tmp:
        tables={};totals={}
        for fmt,url in OLD_BANKRUPTCY.items():
            p=Path(tmp)/("old."+fmt)
            n=reconcile.audit.pilot.download(url,p)
            facts,agg,summary=read_bankruptcy(fmt,p)
            tables[fmt]=facts;totals[fmt]=agg
            report["sources"][fmt]={"url":url,"bytes":n,"sha256":sha(p),
                **{k:v for k,v in summary.items() if k not in ("anchors","monthly_national","revision_policy")}}
        report["edition_comparison"]=reconcile.compare(tables["xlsx"],tables["zip"])
        if any(report["edition_comparison"][k] for k in ("xlsx_only","zip_only","different_measure_rows")) or totals["xlsx"]!=totals["zip"]:
            raise ValueError("old editions disagree; no combined snapshot")
        # The existing current release is independently hash-verified on reconstruction.
        monitor=load("monitor","monitor-bankruptcy-release.py")
        lock=json.loads(monitor.LOCK.read_bytes());current=monitor.old_totals(monitor.SNAPSHOT,lock)
        report["current_snapshot_version"]=lock["version"]
        report["methodology_evidence"]={"publisher_note":"https://statbel.fgov.be/en/news/march-2025-1055-bankruptcies","current_method":"https://statbel.fgov.be/en/themes/enterprises/bankruptcy-statistic/bankruptcies-monthly-basis","note":"Statbel changed its estimated salaried-employer rule in the March 2025 release. Different counts between editions are measured, not automatically assigned to any one cause."}
        report["geography_comparison"]=compare_overlap(totals["zip"],current)
        old_codes={k[2] for k in totals["zip"] if k[1]=="municipality"}
        new_codes={k[2] for k in current if k[1]=="municipality"}
        report["municipality_codes"]={"old":len(old_codes),"current":len(new_codes),"only_old":sorted(old_codes-new_codes),"only_current":sorted(new_codes-old_codes)}
        outrows=[[*k,*v] for k,v in sorted(totals["zip"].items())]
        blob=(json.dumps({"grain":["month","geography_level","area","nace_section"],"measures":reconcile.MEASURES,"rows":outrows},separators=(",",":"))+"\n").encode()
        (out/"refnis2024-aggregates.json").write_bytes(blob)
        report["aggregate_sha256"]=hashlib.sha256(blob).hexdigest()
    (out/"report.json").write_text(json.dumps(report,indent=2,ensure_ascii=False)+"\n")
    print(json.dumps(report,indent=2,ensure_ascii=False))

def main():
    p=argparse.ArgumentParser(description=__doc__);p.add_argument("family",choices=("property","bankruptcy"));p.add_argument("--out",type=Path,required=True)
    a=p.parse_args();a.out.mkdir(parents=True,exist_ok=True)
    if a.family=="property":property_review(a.out)
    else:bankruptcy_review(a.out)
if __name__=="__main__":main()
