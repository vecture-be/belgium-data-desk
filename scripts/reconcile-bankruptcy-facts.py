#!/usr/bin/env python3
"""Verify the fact grain and additive measures of official Statbel bankruptcy data.

Compare complete ZIP and XLSX editions by fact key (not order or formatting),
and independently anchor published monthly national totals. No publication.
"""
import argparse
import hashlib
import importlib.util
import json
import re
import tempfile
import zipfile
from collections import Counter, defaultdict
from pathlib import Path

HERE=Path(__file__).resolve().parent
spec=importlib.util.spec_from_file_location("audit",HERE/"audit-bankruptcy-distributions.py")
audit=importlib.util.module_from_spec(spec)
spec.loader.exec_module(audit)
MEASURES=("MS_COUNTOF_BANKRUPTCIES","MS_COUNTOF_FULL_TIME_WORKERS","MS_COUNTOF_PART_TIME_WORKERS","MS_COUNTOF_SELF_EMPLOYED_WORKERS","MS_COUNTOF_WORKERS")
KEY=("CD_YEAR","CD_MONTH","CD_MUNTY_REFNIS","CD_NACE_REV2_CLASS","CD_EMPLOYMENT_CLASS","CD_LEGAL_FORM","CD_COMPANY_DURATION")
PARENTS=("CD_DSTR_REFNIS","CD_PROV_REFNIS","CD_RGN_REFNIS")
NACE=("TX_NACE_REV2_GROUP","TX_NACE_REV2_DIVISION","TX_NACE_REV2_SECTION")
# Contemporary official be.STAT table, observed 2026-12-23, November release.
# Historical press releases are separate publication vintages, not current anchors.
ANCHOR_URL="https://bestat.statbel.fgov.be/bestat/crosstable.xhtml?view=36413eae-d40f-428d-9e7b-dac64f38a39e"
REVISION_POLICY="https://statbel.fgov.be/en/themes/enterprises/bankruptcy-statistic/bankruptcies-monthly-basis"
ANCHOR_OBSERVED_ON="2026-12-23"
ANCHORS=dict(zip(
    ("2025-11","2025-12","2026-01","2026-02","2026-03","2026-04","2026-05","2026-06","2026-07","2026-08","2026-09","2026-10","2026-11"),
    (958,1127,982,965,1213,1054,859,1188,692,490,1100,1131,1045)
))
INITIAL_RELEASES={
    "2026-07":{"value":689,"url":"https://statbel.fgov.be/en/news/july-2026-689-bankruptcies"},
    "2026-09":{"value":1063,"url":"https://statbel.fgov.be/en/news/september-2026-1063-bankruptcies"},
    "2026-10":{"value":1130,"url":"https://statbel.fgov.be/en/calendar/2026"}
}


def anchor_evidence(months):
    return [{"month":ym,"expected":v,"observed":months.get(ym,[None])[0],
             "matches":months.get(ym,[None])[0]==v,"url":ANCHOR_URL,
             "anchor_observed_on":ANCHOR_OBSERVED_ON,
             **({"initial_release":INITIAL_RELEASES[ym],
                 "revision_from_initial":v-INITIAL_RELEASES[ym]["value"]} if ym in INITIAL_RELEASES else {})}
            for ym,v in ANCHORS.items()]


def publication_gate(report):
    if set(report["sources"])!={"xlsx","zip"}:
        return False
    comparison=report.get("edition_comparison",{})
    if not comparison or comparison.get("shared_keys",0)<=0 or any(comparison.get(k)!=0 for k in ("xlsx_only","zip_only","different_measure_rows")):
        return False
    for v in report["sources"].values():
        anchors=v.get("anchors",[])
        if v.get("error") or len(anchors)!=len(ANCHORS) or {a["month"] for a in anchors}!=set(ANCHORS) or not all(a["matches"] for a in anchors):
            return False
        if v.get("worker_component_differences")!=0:
            return False
    return True



def integer(value):
    if not re.fullmatch(r"[0-9]+",value):
        raise ValueError("non-integer measure or dimension")
    return int(value)


def add(store,key,measures):
    if key not in store:
        store[key]=[0]*len(MEASURES)
    for i,v in enumerate(measures):
        store[key][i]+=v


def read_facts(rows,padded=False):
    it=iter(rows)
    header=next(it,[])
    if padded:
        while header and header[-1]=="":
            header.pop()
    required=set(MEASURES+KEY+PARENTS+NACE)
    if len(header)!=len(set(header)) or not required.issubset(header):
        raise ValueError("unrecognized bankruptcy fact schema")
    idx={k:i for i,k in enumerate(header)}
    facts={}
    months={}
    totals={}
    geos={}
    sectors={}
    worker_discrepancies=0
    worker_examples=[]
    rows_read=0
    for row in it:
        rows_read+=1
        if rows_read>audit.MAX_ROWS:
            raise ValueError("fact row cap exceeded")
        if padded:
            if any(row[len(header):]):
                raise ValueError("nonempty cell outside header")
            row=(row+[""]*len(header))[:len(header)]
        if len(row)!=len(header):
            raise ValueError("ragged fact record")
        if not any(row):
            continue
        def get(k):
            return row[idx[k]]
        key=tuple(get(k) for k in KEY)
        if any(not x for x in key):
            raise ValueError("missing fact key")
        year,month=map(integer,key[:2])
        if not 2005<=year<=2100 or not 1<=month<=12:
            raise ValueError("invalid year or month")
        code=key[2]
        parents=tuple(get(k) for k in PARENTS)
        if not re.fullmatch(r"\d{5}",code) or not re.fullmatch(r"\d{5}",parents[0]) or parents[2] not in ("02000","03000","04000"):
            raise ValueError("invalid geographical identifier")
        if (parents[2]=="04000")!=(parents[1]=="") or (parents[1] and not re.fullmatch(r"\d{5}",parents[1])):
            raise ValueError("inconsistent province/Brussels relationship")
        if geos.setdefault(code,parents)!=parents:
            raise ValueError("municipality has inconsistent parent codes")
        classification=tuple(get(k) for k in NACE)
        if not all(classification) or not re.fullmatch(r"[A-U?]",classification[-1]):
            raise ValueError("missing or invalid sector classification")
        if sectors.setdefault(key[3],classification)!=classification:
            raise ValueError("class has inconsistent hierarchy")
        values=tuple(integer(get(k)) for k in MEASURES)
        if not values[0] or key in facts:
            raise ValueError("zero bankruptcy count or duplicate fact key: "+repr(key))
        facts[key]=values
        if sum(values[1:4])!=values[4]:
            worker_discrepancies+=1
            if len(worker_examples)<10:
                worker_examples.append({"key":key,"measures":values})
        ym=f"{year:04d}-{month:02d}"
        add(months,ym,values)
        # Keep each geography level separate; Brussels intentionally has no province.
        for level,area in [("country","01000"),("region",parents[2]),("province",parents[1]),("district",parents[0]),("municipality",code)]:
            if not area:
                continue
            add(totals,(ym,level,area,"ALL"),values)
            add(totals,(ym,level,area,classification[-1]),values)
    if not facts:
        raise ValueError("empty fact table")
    # Verify independent geography and section partitions, including Brussels.
    partitions=defaultdict(lambda:[0]*len(MEASURES))
    for (ym,level,area,sector),values in totals.items():
        if sector=="ALL" and level in ("region","province","district","municipality"):
            add(partitions,(ym,level),values)
        if sector!="ALL" and level=="country":
            add(partitions,(ym,"sector"),values)
    for ym,values in months.items():
        for level in ("region","district","municipality","sector"):
            if partitions[(ym,level)]!=values:
                raise ValueError("partition failed: "+repr((ym,level)))
        province_total=partitions[(ym,"province")]
        brussels=totals.get((ym,"region","04000","ALL"),[0]*len(MEASURES))
        if [a+b for a,b in zip(province_total,brussels)]!=values:
            raise ValueError("province plus Brussels partition failed")
    summary={"rows":len(facts),"first_month":min(months),"last_month":max(months),
             "municipalities":len(geos),"nace_classes":len(sectors),"months":len(months),
             "worker_component_differences":worker_discrepancies,"worker_difference_examples":worker_examples,
             "monthly_national":dict(sorted(months.items())),
             "anchors":anchor_evidence(months),
             "revision_policy":REVISION_POLICY,
             "partition_checks":"country = regions = districts = municipalities = NACE sections; country = provinces + Brussels",
             "aggregate_keys":len(totals)}
    return facts,totals,summary


def workbook_rows(path):
    from openpyxl import load_workbook
    audit.pilot.validate_archive(path)
    wb=load_workbook(path,read_only=True,data_only=False,keep_links=False)
    try:
        if wb.sheetnames!=["TF_BANKRUPTCIES"]:
            raise ValueError("unexpected workbook sheets")
        ws=wb["TF_BANKRUPTCIES"]
        ws.reset_dimensions()
        for row in ws.iter_rows():
            if len(row)>audit.MAX_COLUMNS and any(c.value is not None for c in row[audit.MAX_COLUMNS:]):
                raise ValueError("column cap exceeded")
            if any(getattr(c,"data_type",None) in ("f","e") for c in row):
                raise ValueError("formula or error in source")
            yield [audit.clean(c.value) for c in row[:audit.MAX_COLUMNS]]
    finally:
        wb.close()


def compare(left,right):
    common=left.keys() & right.keys()
    different=[k for k in sorted(common) if left[k]!=right[k]]
    return {"shared_keys":len(common),"xlsx_only":len(left.keys()-common),"zip_only":len(right.keys()-common),
            "different_measure_rows":len(different),"different_by_measure":{
                m:sum(left[k][i]!=right[k][i] for k in different) for i,m in enumerate(MEASURES)},
            "difference_examples":[{"key":k,"xlsx":left[k],"zip":right[k]} for k in different[:20]]}


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out",type=Path,required=True)
    args=parser.parse_args()
    args.out.mkdir(parents=True,exist_ok=True)
    report={"status":"review_only","publication_allowed":False,"dataset_id":"national:NodeID4027",
            "grain":KEY,"measures":MEASURES,"sources":{}}
    facts={}
    with tempfile.TemporaryDirectory() as tmp:
        for kind in ("zip","xlsx"):
            path=Path(tmp)/("bankruptcies."+kind)
            url=audit.SOURCES[kind]
            try:
                size=audit.pilot.download(url,path)
                with path.open("rb") as f:
                    sha=hashlib.file_digest(f,"sha256").hexdigest()
                if kind=="zip":
                    audit.pilot.validate_archive(path)
                    with zipfile.ZipFile(path) as z:
                        if "TF_BANKRUPTCIES.txt" not in z.namelist():
                            raise ValueError("expected member missing")
                        f,t,s=read_facts(audit.text_rows(z,"TF_BANKRUPTCIES.txt","utf-8-sig","|"))
                else:
                    f,t,s=read_facts(workbook_rows(path),padded=True)
                facts[kind]=f
                report["sources"][kind]={"url":url,"sha256":sha,"bytes":size,**s}
                # Separate source editions; review-only compact aggregate artifact.
                rows=[[*key,*values] for key,values in sorted(t.items())]
                output=args.out/(kind+"-monthly-aggregates.json")
                output.write_text(json.dumps({"grain":["month","geography_level","area","nace_section"],
                                              "measures":MEASURES,"rows":rows},separators=(",",":"))+"\n",encoding="utf-8",newline="\n")
                report["sources"][kind]["aggregate_sha256"]=hashlib.sha256(output.read_bytes()).hexdigest()
            except (OSError,ValueError,zipfile.BadZipFile) as exc:
                report["sources"][kind]={"url":url,"error":str(exc)[:500]}
        if set(facts)=={"zip","xlsx"}:
            report["edition_comparison"]=compare(facts["xlsx"],facts["zip"])
    (args.out/"fact-review.json").write_text(json.dumps(report,indent=2,ensure_ascii=False)+"\n")
    # Keep logs short while complete monthly series is retained in artifact.
    short={**report,"sources":{k:{**v,"monthly_national":{m:x for m,x in v.get("monthly_national",{}).items() if m.startswith("2026")}} for k,v in report["sources"].items()}}
    print(json.dumps(short,indent=2,ensure_ascii=False))
    if not publication_gate(report):
        raise SystemExit("Full parity/anchor evidence incomplete; keep review-only.")

if __name__=="__main__":
    main()
