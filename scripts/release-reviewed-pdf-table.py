"""Export one explicitly reviewed table, with a binding to the staged cells.

No review is inferred from OCR confidence, matching totals or an open licence.
This is a release candidate generator, not a production publisher.
"""
import argparse
import csv
import hashlib
import json
import re
import sqlite3
from pathlib import Path
from decimal import Decimal

COLUMN = re.compile(r"[a-z][a-z0-9_]{0,62}\Z")
DATASET = re.compile(r"[a-z0-9][a-z0-9_-]{0,99}\Z")
REQUIRED_CHECKS = {"all_cells_reviewed","headers_and_units_reviewed","table_completeness_reviewed",
                   "definitions_reviewed","privacy_reviewed","redistribution_rights_reviewed",
                   "structured_alternatives_reviewed"}
SHA256 = re.compile(r"[0-9a-f]{64}\Z")
# Deliberately narrow allowlist. Other licences require a separate release path.
LICENSES = {"https://creativecommons.org/licenses/by/4.0/",
            "https://creativecommons.org/publicdomain/zero/1.0/"}


def table_snapshot(db, url, page, table_no):
    doc=db.execute("SELECT sha256,references_json FROM documents WHERE url=?",(url,)).fetchone()
    table=db.execute("SELECT row_count,column_count,method FROM tables WHERE url=? AND page=? AND table_no=?",
                     (url,page,table_no)).fetchone()
    if not doc or not table or not doc[0] or not SHA256.fullmatch(doc[0]):
        raise ValueError("table or source hash missing")
    rows=[[None]*table[1] for _ in range(table[0])]
    for r,c,v in db.execute("SELECT row_no,col_no,raw_text FROM cells WHERE url=? AND page=? AND table_no=? ORDER BY row_no,col_no",
                            (url,page,table_no)):
        rows[r-1][c-1]=v
    payload=json.dumps(rows,ensure_ascii=False,separators=(",",":")).encode()
    return dict(source_sha256=doc[0], table_sha256=hashlib.sha256(payload).hexdigest(),
                source_references=json.loads(doc[1]), method=table[2],rows=rows)


def normalize(value, kind):
    if value is None:
        return None
    if not isinstance(value,str):
        raise ValueError("all reviewed cell values must be strings or null")
    if kind=="text":
        if value.lstrip()[:1] in ("=","+","-","@") or value.startswith(("\t","\r","\n")):
            raise ValueError("unsafe CSV text cell")
        return value
    if kind=="integer":
        if not re.fullmatch(r"[+-]?[0-9]{1,15}",value):
            raise ValueError("integer must be explicitly normalized")
        return str(int(value))
    if kind=="decimal":
        if not re.fullmatch(r"[+-]?[0-9]{1,15}(?:\.[0-9]{1,12})?",value):
            raise ValueError("decimal must be explicitly normalized to dot notation")
        return format(Decimal(value),"f")
    raise ValueError("unknown column type")


def release(db, review, out):
    if set(review.get("checks",{}))!=REQUIRED_CHECKS or not all(v is True for v in review["checks"].values()):
        raise ValueError("all explicit review checks must be true")
    if not all(isinstance(review.get(k),str) and review[k].strip() for k in
               ("reviewer","review_date","attribution","rights_evidence","review_notes","dataset_id","title")):
        raise ValueError("incomplete review metadata")
    if not DATASET.fullmatch(review["dataset_id"]) or review.get("license_url") not in LICENSES:
        raise ValueError("invalid derived ID or unsupported licence")
    url,page,t=review["source_url"],review["page"],review["table_no"]
    snap=table_snapshot(db,url,page,t)
    for k in ("source_sha256","table_sha256"):
        if review.get(k)!=snap[k]:
            raise ValueError("review does not match "+k)
    columns=review["columns"]
    names=[c["name"] for c in columns]
    if not names or len(set(names))!=len(names) or not all(COLUMN.fullmatch(n) for n in names):
        raise ValueError("invalid or duplicate column names")
    if len(names)!=len(snap["rows"][0]):
        raise ValueError("reviewed columns do not match source width; review a separate transformation")
    if any(c.get("type") not in ("text","integer","decimal") or not isinstance(c.get("unit"),str) for c in columns):
        raise ValueError("column types and units required")
    if any(n in ("source_url","source_sha256","source_page","source_table","source_row") for n in names):
        raise ValueError("reserved provenance column")
    # Every source row has a disposition. No silent loss of header, footnote or data rows.
    dispositions=review["rows"]
    if [r["source_row"] for r in dispositions]!=list(range(1,len(snap["rows"])+1)):
        raise ValueError("each staged row must be reviewed exactly once, in source order")
    output=[]
    for r in dispositions:
        if r["disposition"]=="exclude":
            if not r.get("reason"):
                raise ValueError("excluded row requires reason")
            continue
        if r["disposition"]!="include" or len(r["values"])!=len(names):
            raise ValueError("invalid row disposition or width")
        raw=snap["rows"][r["source_row"]-1]
        if r["values"]!=raw and not r.get("change_reason"):
            raise ValueError("changed values require review explanation")
        output.append([normalize(v,c["type"]) for v,c in zip(r["values"],columns)]+
                      [url,snap["source_sha256"],page,t,r["source_row"]])
    if not output:
        raise ValueError("no reviewed data rows")
    out.mkdir(parents=True,exist_ok=False)
    filename="data.csv"
    with (out/filename).open("w",encoding="utf-8",newline="") as f:
        writer=csv.writer(f)
        writer.writerow(names+["source_url","source_sha256","source_page","source_table","source_row"])
        writer.writerows(output)
    manifest={"schema_version":1,"id":review["dataset_id"],"title":review["title"],
              "publisher":"Vecture BV (derived from official source)","license_url":review["license_url"],
              "status":"reviewed_release_candidate","row_count":len(output),
              "source_url":url,"source_sha256":snap["source_sha256"],"table_sha256":snap["table_sha256"],
              "source_references":snap["source_references"],"source_page":page,"source_table":t,
              "file":filename,"file_sha256":hashlib.sha256((out/filename).read_bytes()).hexdigest(),
              "columns":columns,"review":review}
    (out/"manifest.json").write_text(json.dumps(manifest,ensure_ascii=False,indent=2)+"\n")
    return manifest


def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("database",type=Path)
    p.add_argument("review",type=Path)
    p.add_argument("--out",type=Path,required=True)
    a=p.parse_args()
    with sqlite3.connect(a.database.resolve().as_uri()+"?mode=ro",uri=True) as db:
        m=release(db,json.loads(a.review.read_text()),a.out)
    print(json.dumps({"id":m["id"],"rows":m["row_count"],"status":m["status"]}))


if __name__=="__main__":
    main()
