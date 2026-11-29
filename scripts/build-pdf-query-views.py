"""Add semantic pilot views and cross-edition review evidence to a staging DB.

Only matching readings are exposed as consensus candidates. None is approved.
Generic tables remain queryable via candidate_cells/table_inventory.
"""
import argparse
import importlib.util
import json
import sqlite3
from collections import defaultdict, Counter
from pathlib import Path

SPEC=importlib.util.spec_from_file_location("evaluation",Path(__file__).with_name("evaluate-pdf-pilots.py"))
E=importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(E)
INLAND=["year","loaded_trips","goods_1000_t","goods_1000_tkm_in_belgium",
        "loaded_capacity_1000_t","loaded_distance_1000_km_in_belgium","loaded_distance_pct",
        "empty_trips","empty_capacity_1000_t","empty_distance_1000_km_in_belgium",
        "empty_distance_pct","tug_pusher_trips","tug_pusher_distance_1000_km_in_belgium"]
TV=["year","antwerp","brabant","hainaut","liege","limburg","luxembourg","namur",
    "east_flanders","west_flanders","unlocalized_registrations","belgium"]

def build(db):
    records=[]
    # Only source-bound layouts with the known widths and explicit section hints.
    for url,page,table,metadata,width,digest in db.execute(
        "SELECT t.url,t.page,t.table_no,t.metadata_json,t.column_count,d.sha256 "
        "FROM tables t JOIN documents d USING(url) WHERE t.method='source-bound-layout'"):
        m=json.loads(metadata);name=m.get("template","")
        fields=INLAND if name.startswith("inland-") else TV if name.startswith("television-") else None
        if not fields or len(fields)!=width: continue
        dataset="inland-navigation" if fields is INLAND else "television-registrations"
        edition=int(name.rsplit("-",1)[1]);section=m["section_hint"]
        primary=defaultdict(dict)
        for r,c,v in db.execute("SELECT row_no,col_no,raw_text FROM cells WHERE url=? AND page=? AND table_no=?",(url,page,table)):
            primary[r][c]=v
        for r,row in primary.items():
            alt=m["alternative_ocr"][r-1]
            year_a,year_b=E.parse_integer(row.get(1)),E.parse_integer(alt[0])
            year=year_a if year_a is not None and year_a==year_b and 1800<=year_a<=edition else None
            for c,field in enumerate(fields,1):
                raw=row.get(c);other=alt[c-1]
                a,b=E.parse_integer(raw),E.parse_integer(other)
                consensus=a if a is not None and a==b else None
                status="readings_agree" if consensus is not None else "disagreement_or_missing"
                records.append(dict(dataset=dataset,edition=edition,section=section,year=year,
                    field=field,url=url,source_sha256=digest,page=page,table_no=table,row_no=r,col_no=c,
                    primary_raw=raw,alternative_raw=other,primary_integer=a,alternative_integer=b,
                    consensus_integer=consensus,review_status=status,cross_edition_integer=None,
                    cross_edition_status="not_compared",publication_allowed=0))
    groups=defaultdict(list)
    for r in records:
        if r["year"] is not None and r["field"]!="year" and (
            (r["dataset"]=="inland-navigation" and r["section"] in ("total","domestic")) or
            (r["dataset"]=="television-registrations" and r["section"]=="total")):
            groups[(r["dataset"],r["section"],r["year"],r["field"])].append(r)
    for group in groups.values():
        if len({r["edition"] for r in group})<2:continue
        sets=[{r["primary_integer"],r["alternative_integer"]}-{None} for r in group]
        overlap=set.intersection(*sets)
        for r in group:
            r["cross_edition_status"]="unique_common_reading" if len(overlap)==1 else "no_common_reading" if not overlap else "multiple_common_readings"
            if len(overlap)==1:r["cross_edition_integer"]=next(iter(overlap))
    with db:
        db.execute("DROP VIEW IF EXISTS pilot_inland_navigation")
        db.execute("DROP VIEW IF EXISTS pilot_television_registrations")
        db.execute("DROP TABLE IF EXISTS pilot_semantic_cells")
        db.execute("""CREATE TABLE pilot_semantic_cells(
          dataset TEXT,edition INTEGER,section TEXT,year INTEGER,field TEXT,url TEXT,source_sha256 TEXT,
          page INTEGER,table_no INTEGER,row_no INTEGER,col_no INTEGER,primary_raw TEXT,alternative_raw TEXT,
          primary_integer INTEGER,alternative_integer INTEGER,consensus_integer INTEGER,review_status TEXT,
          cross_edition_integer INTEGER,cross_edition_status TEXT,publication_allowed INTEGER CHECK(publication_allowed=0),
          PRIMARY KEY(url,page,table_no,row_no,col_no))""")
        db.executemany("INSERT INTO pilot_semantic_cells VALUES("+",".join(":"+k for k in (
            "dataset","edition","section","year","field","url","source_sha256","page","table_no","row_no","col_no",
            "primary_raw","alternative_raw","primary_integer","alternative_integer","consensus_integer","review_status",
            "cross_edition_integer","cross_edition_status","publication_allowed"))+")",records)
        for view,dataset,fields in (("pilot_inland_navigation","inland-navigation",INLAND),
                                    ("pilot_television_registrations","television-registrations",TV)):
            columns=",".join("max(CASE WHEN field='"+field+"' THEN consensus_integer END) AS "+field for field in fields[1:])
            db.execute("CREATE VIEW "+view+" AS SELECT edition,section,year,"+columns+
                ",url,source_sha256,page,table_no,row_no,sum(consensus_integer IS NULL) AS unresolved_cells,"
                "0 AS publication_allowed FROM pilot_semantic_cells WHERE dataset='"+dataset+
                "' GROUP BY edition,section,year,url,source_sha256,page,table_no,row_no")
    return {"semantic_cell_candidates":len(records),
            "reading_statuses":dict(Counter(r["review_status"] for r in records)),
            "cross_edition_statuses":dict(Counter(r["cross_edition_status"] for r in records)),
            "publication_allowed":False}

def main():
    p=argparse.ArgumentParser(description=__doc__);p.add_argument("database",type=Path);a=p.parse_args()
    with sqlite3.connect(a.database) as db:
        print(json.dumps(build(db)),flush=True)

if __name__=="__main__":main()
