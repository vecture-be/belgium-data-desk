#!/usr/bin/env python3
"""Read-only release monitor. No publication or source-lock mutation.

Compare complete source bytes, then (only when they changed) reconcile both fact
tables and a contemporaneous independent be.STAT view. A candidate is evidence
for human review, never an instruction to overwrite the last reviewed release.
"""
import argparse
import base64
import calendar
import gzip
import hashlib
import importlib.util
import json
import re
import tempfile
import urllib.request
import zipfile
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlparse

ROOT=Path(__file__).resolve().parents[1]
spec=importlib.util.spec_from_file_location("reconcile",Path(__file__).with_name("reconcile-bankruptcy-facts.py"))
reconcile=importlib.util.module_from_spec(spec)
spec.loader.exec_module(reconcile)
audit=reconcile.audit
VIEW="https://bestat.statbel.fgov.be/bestat/api/views/36413eae-d40f-428d-9e7b-dac64f38a39e/result/JSON"
JOBS_VIEW="https://bestat.statbel.fgov.be/bestat/api/views/43e0ab32-28b0-4aa0-8a9a-b34ea766f509/result/JSON"
JOB_FIELDS=("Losses of full-time jobs","Losses of part-time jobs","Job losses of salaried employers","Total job losses")
LOCK=ROOT/"research/bankruptcy/source-lock-v1.json"
SNAPSHOT=ROOT/"public/structured-data/bankruptcy"
AREAS={None:("country","01000"),"Flanders region":("region","02000"),
       "Walloon region":("region","03000"),"Brussels-Capital region":("region","04000")}
MONTHS={calendar.month_name[i]:i for i in range(1,13)}
MAX_VIEW_BYTES=256*1024

def month_index(value):
    if not isinstance(value,str) or not re.fullmatch(r"\d{4}-(0[1-9]|1[0-2])",value):
        raise ValueError("invalid reference month")
    year,month=map(int,value.split("-"))
    return year*12+month-1

def parse_view(payload):
    rows=payload.get("facts") if isinstance(payload,dict) else None
    if not isinstance(rows,list) or len(rows)!=52:
        raise ValueError("independent view must have exactly 52 facts")
    values={}
    for row in rows:
        if not isinstance(row,dict) or set(row)!={"Belgium","Region","Year","Month","Number of bankruptcies"}:
            raise ValueError("unexpected independent view schema")
        if row["Belgium"]!="Belgium" or row["Region"] not in AREAS:
            raise ValueError("unknown geography in independent view")
        label=row["Month"]
        if not isinstance(label,str):
            raise ValueError("invalid month label")
        parts=label.split(" ")
        if len(parts)!=2 or parts[0] not in MONTHS or parts[1]!=row["Year"] or not re.fullmatch(r"\d{4}",parts[1]):
            raise ValueError("inconsistent year/month in independent view")
        ym=f"{parts[1]}-{MONTHS[parts[0]]:02d}"
        v=row["Number of bankruptcies"]
        if type(v) not in (int,float) or not 0<=v<=2**53-1 or int(v)!=v:
            raise ValueError("invalid independent count")
        key=(ym,*AREAS[row["Region"]],"ALL")
        if key in values:
            raise ValueError("duplicate independent fact")
        values[key]=int(v)
    months=sorted({key[0] for key in values})
    if len(months)!=13 or [month_index(m) for m in months]!=list(range(month_index(months[0]),month_index(months[0])+13)):
        raise ValueError("independent view must cover 13 contiguous months")
    for ym in months:
        if any((ym,*geo,"ALL") not in values for geo in AREAS.values()):
            raise ValueError("incomplete independent geography partition")
        if sum(values[ym,*geo,"ALL"] for geo in AREAS.values() if geo[0]=="region")!=values[ym,"country","01000","ALL"]:
            raise ValueError("independent regional counts do not sum to national")
    return values,months[-1]

class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self,*args,**kwargs):
        raise ValueError("independent view redirect rejected")

def parse_jobs_view(payload):
    rows=payload.get("facts") if isinstance(payload,dict) else None
    if not isinstance(rows,list) or len(rows)!=13:
        raise ValueError("job-loss view must contain 13 monthly facts")
    values={}
    for row in rows:
        if not isinstance(row,dict) or set(row)!={"Year","Month",*JOB_FIELDS}:
            raise ValueError("unexpected job-loss schema")
        label=row["Month"]
        parts=label.split(" ") if isinstance(label,str) else []
        if len(parts)!=2 or parts[0] not in MONTHS or parts[1]!=row["Year"] or not re.fullmatch(r"\d{4}",parts[1]):
            raise ValueError("invalid job-loss reference month")
        ym=f"{parts[1]}-{MONTHS[parts[0]]:02d}"
        v=[row[k] for k in JOB_FIELDS]
        if any(type(x) not in (int,float) or not 0<=x<=2**53-1 or int(x)!=x for x in v):
            raise ValueError("invalid job-loss counts")
        if sum(v[:3])!=v[3] or ym in values:
            raise ValueError("inconsistent or duplicate job-loss fact")
        values[ym]=list(map(int,v))
    months=sorted(values)
    if [month_index(m) for m in months]!=list(range(month_index(months[0]),month_index(months[0])+13)):
        raise ValueError("job-loss view must cover 13 contiguous months")
    return values,months[-1]

def fetch_json(url):
    if url not in (VIEW,JOBS_VIEW):
        raise ValueError("unapproved independent view")
    opener=urllib.request.build_opener(NoRedirect())
    req=urllib.request.Request(url,headers={"Accept":"application/json","User-Agent":"Belgium-Data-Desk-QA/1.0 (+https://data.vecture.be)","Cache-Control":"no-cache"})
    with opener.open(req,timeout=30) as resp:
        if resp.geturl()!=url:
            raise ValueError("unexpected independent view URL")
        raw=resp.read(MAX_VIEW_BYTES+1)
    if len(raw)>MAX_VIEW_BYTES:
        raise ValueError("independent view size cap exceeded")
    return json.loads(raw),hashlib.sha256(raw).hexdigest()

def fetch_view():
    data,digest=fetch_json(VIEW)
    values,latest=parse_view(data)
    return values,latest,digest

def fetch_jobs_view():
    data,digest=fetch_json(JOBS_VIEW)
    values,latest=parse_jobs_view(data)
    return values,latest,digest

def validate_job_anchors(totals,anchors,latest):
    last=max(k[0] for k in totals)
    if last!=latest:
        return {"status":"vintage_mismatch","file_latest":last,"view_latest":latest,"matches":0,"checks":[]}
    checks=[]
    for ym,expected in sorted(anchors.items()):
        observed=totals.get((ym,"country","01000","ALL"),[None]*5)[1:]
        for field,e,o in zip(JOB_FIELDS,expected,observed):
            checks.append({"month":ym,"measure":field,"expected":e,"observed":o,"matches":e==o})
    n=sum(x["matches"] for x in checks)
    return {"status":"matched" if len(checks)==52 and n==52 else "anchor_mismatch","file_latest":last,"view_latest":latest,"matches":n,"checks":checks}

def validate_release(totals,anchors,latest,jobs,job_latest):
    counts=validate_anchors(totals,anchors,latest)
    losses=validate_job_anchors(totals,jobs,job_latest)
    status="matched" if counts["status"]==losses["status"]=="matched" else "vintage_mismatch" if "vintage_mismatch" in (counts["status"],losses["status"]) else "anchor_mismatch"
    return {"status":status,"matches":counts["matches"]+losses["matches"],"bankruptcies":counts,"job_losses":losses}


def old_totals(snapshot,lock):
    m=json.loads((snapshot/"manifest.json").read_bytes())
    if m["version"]!=lock["version"] or m["aggregate_sha256"]!=lock["aggregate_sha256"]:
        raise ValueError("reviewed manifest and source lock differ")
    cache={}
    totals={}
    for key,meta in m["areas"].items():
        level,area=key.split(":")
        if meta["file"]!=level+"-"+area[:2]+".json":
            raise ValueError("unexpected reviewed area path")
        if meta["file"] not in cache:
            cache[meta["file"]]=json.loads((snapshot/meta["file"]).read_bytes())
        payload=base64.b64decode(cache[meta["file"]][area],validate=True)
        # Read no more than the independently reviewed raw size, even if the
        # committed compressed asset is corrupted.
        import io
        if not 0<meta["raw_bytes"]<=512*1024 or len(payload)>128*1024:
            raise ValueError("reviewed area bounds exceeded")
        with gzip.GzipFile(fileobj=io.BytesIO(payload)) as f:
            raw=f.read(meta["raw_bytes"]+1)
        if len(raw)!=meta["raw_bytes"] or hashlib.sha256(raw).hexdigest()!=meta["sha256"]:
            raise ValueError("reviewed area integrity mismatch")
        rows=json.loads(raw)
        if len(rows)!=meta["rows"]:
            raise ValueError("reviewed area count mismatch")
        for i,s,*v in rows:
            ym=f"{2005+i//12:04d}-{i%12+1:02d}"
            k=(ym,level,area,m["sectors"][s])
            if k in totals:
                raise ValueError("duplicate reviewed key")
            totals[k]=v
    # Verify the original full aggregate artifact, not only individual shards.
    blob=json.dumps({"grain":["month","geography_level","area","nace_section"],"measures":m["measures"],"rows":[[*k,*v] for k,v in sorted(totals.items())]},separators=(",",":"))+"\n"
    if len(totals)!=lock["aggregate_keys"] or hashlib.sha256(blob.encode()).hexdigest()!=lock["aggregate_sha256"]:
        raise ValueError("reviewed aggregate reconstruction mismatch")
    return totals

def validate_anchors(totals,anchors,latest):
    last=max(k[0] for k in totals)
    if last!=latest:
        return {"status":"vintage_mismatch","file_latest":last,"view_latest":latest,"matches":0,"checks":[]}
    checks=[{"month":k[0],"level":k[1],"area":k[2],"expected":v,
             "observed":totals.get(k,[None])[0],"matches":totals.get(k,[None])[0]==v}
            for k,v in sorted(anchors.items())]
    n=sum(x["matches"] for x in checks)
    return {"status":"matched" if n==52 else "anchor_mismatch","file_latest":last,"view_latest":latest,"matches":n,"checks":checks}

def diff_totals(old,new,old_latest):
    common=old.keys()&new.keys()
    added=sorted(new.keys()-old.keys())
    removed=sorted(old.keys()-new.keys())
    changed=sorted(k for k in common if old[k]!=new[k])
    cutoff=month_index(old_latest)-2
    revisions=[{"month":k[0],"level":k[1],"area":k[2],"sector":k[3],"before":old.get(k),"after":new.get(k)}
               for k in sorted(set(added)|set(removed)|set(changed))
               if k[1] in ("country","region") and k[3]=="ALL"]
    return {"old_keys":len(old),"new_keys":len(new),"added":len(added),"removed":len(removed),"changed":len(changed),
            "earlier_than_previous_three_months":sum(month_index(k[0])<cutoff for k in set(added)|set(removed)|set(changed)),
            "national_regional_monthly_changes":revisions}

def read_source(kind,path):
    if kind=="zip":
        audit.pilot.validate_archive(path)
        with zipfile.ZipFile(path) as z:
            return reconcile.read_facts(audit.text_rows(z,"TF_BANKRUPTCIES.txt","utf-8-sig","|"))
    return reconcile.read_facts(reconcile.workbook_rows(path),padded=True)

def monitor(lock,snapshot):
    report={"checked_at":datetime.now(timezone.utc).isoformat(),"reviewed_version":lock["version"],
            "reviewed_latest_month":lock["last_month"],"publication_allowed":False,"sources":{}}
    with tempfile.TemporaryDirectory() as tmp:
        paths={}
        for kind,url in audit.SOURCES.items():
            path=Path(tmp)/("bankruptcies."+kind)
            size=audit.pilot.download(url,path)
            with path.open("rb") as f:
                sha=hashlib.file_digest(f,"sha256").hexdigest()
            report["sources"][kind]={"url":url,"sha256":sha,"bytes":size,"changed":sha!=lock["sources"][kind]["sha256"]}
            paths[kind]=path
        anchors,latest,sha=fetch_view()
        report["independent_view"]={"url":VIEW,"latest_month":latest,"sha256":sha}
        jobs,job_latest,job_sha=fetch_jobs_view()
        report["independent_job_loss_view"]={"url":JOBS_VIEW,"latest_month":job_latest,"sha256":job_sha}
        old=old_totals(snapshot,lock)
        if not any(s["changed"] for s in report["sources"].values()):
            report["validation"]=validate_release(old,anchors,latest,jobs,job_latest)
            report["status"]="unchanged_verified" if report["validation"]["status"]=="matched" else report["validation"]["status"]
            return report
        x,xt,xs=read_source("xlsx",paths["xlsx"])
        z,zt,zs=read_source("zip",paths["zip"])
        comparison=reconcile.compare(x,z)
        report["edition_comparison"]=comparison
        report["source_facts"]={"xlsx":len(x),"zip":len(z)}
        if any(comparison[k] for k in ("xlsx_only","zip_only","different_measure_rows")) or xt!=zt or xs["worker_component_differences"] or zs["worker_component_differences"]:
            report["status"]="edition_mismatch"
            return report
        report["validation"]=validate_release(xt,anchors,latest,jobs,job_latest)
        report["changes"]=diff_totals(old,xt,lock["last_month"])
        if report["validation"]["status"]!="matched":
            report["status"]=report["validation"]["status"]
        elif latest<lock["last_month"] or not {k[0] for k in old}.issubset({k[0] for k in xt}) or min(k[0] for k in xt)>lock["first_month"]:
            report["status"]="coverage_regression"
        elif not any(report["changes"][k] for k in ("added","removed","changed")):
            report["status"]="aggregate_unchanged_review_required"
        else:
            report["status"]="new_release_review_required"
        # Candidate evidence is intentionally nonpublishing, even when matched.
        return report

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out",type=Path,required=True)
    args=parser.parse_args()
    lock=json.loads(LOCK.read_bytes())
    try:
        report=monitor(lock,SNAPSHOT)
    except Exception as exc:
        report={"status":"inconclusive","publication_allowed":False,"reviewed_version":lock["version"],
                "error":str(exc)[:500],"checked_at":datetime.now(timezone.utc).isoformat()}
    args.out.parent.mkdir(parents=True,exist_ok=True)
    args.out.write_text(json.dumps(report,indent=2,ensure_ascii=False)+"\n")
    print(json.dumps({k:v for k,v in report.items() if k not in ("validation","changes")},indent=2))
    print("Validation:",report.get("validation",{}).get("status"),report.get("validation",{}).get("matches"))
    if report["status"]!="unchanged_verified":
        raise SystemExit("Release needs review; existing published snapshot unchanged.")
if __name__=="__main__":
    main()
