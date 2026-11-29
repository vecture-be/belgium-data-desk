"""Resumable, bounded Statbel archive recovery into a review-only SQLite store."""
import argparse
import hashlib
import importlib.util
import json
import re
import sqlite3
import subprocess
import sys
import time
from collections import defaultdict, Counter
from pathlib import Path
from urllib.parse import urlsplit

import pdfplumber

ROOT = Path(__file__).resolve().parent
SPEC = importlib.util.spec_from_file_location("pdf_ocr", ROOT/"pdf-ocr-tables.py")
OCR = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(OCR)
TEMPLATE_SPEC = importlib.util.spec_from_file_location("pdf_templates",ROOT/"pdf-layout-templates.py")
TEMPLATES = importlib.util.module_from_spec(TEMPLATE_SPEC)
TEMPLATE_SPEC.loader.exec_module(TEMPLATES)
MAX_BYTES = 100 * 1024 * 1024
# Only this reviewed official host is allowed for automated network retrieval.
# Other publishers remain in the audit until their access conditions are reviewed.
HOST = "doc.statbel.fgov.be"
PATH = re.compile(r"/publications/[A-Z0-9.]+/[^/?#]+\.pdf", re.I)
PILOTS = {
    "S740.A3N_Binnenscheep_2000.pdf": [11],
    "S740.A3N_Binnenscheep_2006.pdf": [10],
    "S750.A1F_Radio_TV_1983.pdf": [8],
    "S750.A1F_Radio_TV_1987.pdf": [8],
}
# Holdout uses aggregate-statistics collections, not private or individual records.
HOLDOUT_CODES = (
 "S600.A2","S510.A1","S440.A1","S740.A1","S700.A1","S000.A4",
 "S364.A3","S321.A5","S600.A1","S740.A6","S740.A5","S640.A1"
)
SCHEMA = """
CREATE TABLE IF NOT EXISTS documents(
 url TEXT PRIMARY KEY, sha256 TEXT, bytes INTEGER, page_count INTEGER,
 references_json TEXT NOT NULL, state TEXT NOT NULL, error TEXT,
 publication_allowed INTEGER NOT NULL DEFAULT 0 CHECK(publication_allowed=0)
);
CREATE TABLE IF NOT EXISTS pages(
 url TEXT NOT NULL REFERENCES documents(url), page INTEGER NOT NULL, mode TEXT,
 status TEXT NOT NULL, words_json TEXT, text TEXT, error TEXT,
 PRIMARY KEY(url,page)
);
CREATE TABLE IF NOT EXISTS tables(
 url TEXT NOT NULL, page INTEGER NOT NULL, table_no INTEGER NOT NULL,
 method TEXT NOT NULL, bbox_json TEXT, header_status TEXT NOT NULL,
 row_count INTEGER NOT NULL, column_count INTEGER NOT NULL,
 metadata_json TEXT NOT NULL,
 PRIMARY KEY(url,page,table_no),
 FOREIGN KEY(url,page) REFERENCES pages(url,page)
);
CREATE TABLE IF NOT EXISTS cells(
 url TEXT NOT NULL, page INTEGER NOT NULL, table_no INTEGER NOT NULL,
 row_no INTEGER NOT NULL, col_no INTEGER NOT NULL, raw_text TEXT,
 integer_hint INTEGER,
 PRIMARY KEY(url,page,table_no,row_no,col_no),
 FOREIGN KEY(url,page,table_no) REFERENCES tables(url,page,table_no)
);
CREATE VIEW IF NOT EXISTS table_inventory AS
 SELECT t.*,d.sha256,d.references_json,d.publication_allowed
 FROM tables t JOIN documents d USING(url);
CREATE VIEW IF NOT EXISTS candidate_cells AS
 SELECT c.*,t.method,t.header_status,d.sha256,d.publication_allowed
 FROM cells c JOIN tables t USING(url,page,table_no) JOIN documents d USING(url);
CREATE VIEW IF NOT EXISTS candidate_cell_readings AS
 SELECT c.*, json_extract(t.metadata_json,'$.alternative_ocr['||(c.row_no-1)||']['||(c.col_no-1)||']') AS alternative_text,
 json_extract(t.metadata_json,'$.alternative_confidence['||(c.row_no-1)||']['||(c.col_no-1)||']') AS alternative_confidence
 FROM candidate_cells c JOIN tables t USING(url,page,table_no);
CREATE VIEW IF NOT EXISTS page_inventory AS
 SELECT p.url,p.page,p.mode,p.status,p.error,d.sha256,d.publication_allowed,
 (SELECT count(*) FROM tables t WHERE t.url=p.url AND t.page=p.page) AS candidate_tables
 FROM pages p JOIN documents d USING(url);
"""


def db_open(path):
    db = sqlite3.connect(path)
    db.execute("PRAGMA foreign_keys=ON")
    db.executescript(SCHEMA)
    return db


def eligible(c):
    try:
        u = urlsplit(c["url"])
        if (u.scheme != "https" or u.netloc != HOST or u.query or u.fragment
                or not PATH.fullmatch(u.path) or "%" in u.path
                or any(p in (".","..") for p in u.path.split("/"))):
            return False
    except (ValueError, KeyError):
        return False
    refs = c["references"]
    return bool(refs) and all(r.get("provider") == "Statbel"
        and r.get("licenceHint") == "explicit-open-hint" and not r.get("licenceConflict")
        for r in refs)


def select(audit, mode, shard, shards, limit):
    candidates = [c for c in audit["candidates"] if eligible(c)]
    if mode == "pilot":
        ordered = [c for c in candidates if c["url"].rsplit("/",1)[-1] in PILOTS]
    elif mode == "holdout":
        ordered = []
        for code in HOLDOUT_CODES:
            group = [c for c in candidates if urlsplit(c["url"]).path.split("/")[2]==code]
            # Select earliest and latest distinct indicated years; filenames are only a sampling hint.
            year = lambda c: min(map(int,re.findall(r"(?<!\d)(?:18\d{2}|19\d{2}|20[012]\d)(?!\d)",c["url"].rsplit("/",1)[-1])),default=0)
            group.sort(key=lambda c:(year(c),c["url"]))
            if group:
                ordered.append(group[0])
                latest = next((c for c in reversed(group) if year(c)!=year(group[0])),None)
                if latest: ordered.append(latest)
    elif mode == "benchmark":
        # Known source pages first, plus round-robin collection representatives.
        known = [c for c in candidates if c["url"].rsplit("/",1)[-1] in PILOTS]
        groups = defaultdict(list)
        for c in candidates:
            if c in known:
                continue
            groups[urlsplit(c["url"]).path.split("/")[2]].append(c)
        # Interleave archive collections; deterministic selection, not a random sample.
        ordered = known[:]
        for group in groups.values():
            group.sort(key=lambda c:(-c["priority"],c["url"]))
        for i in range(max(map(len,groups.values()),default=0)):
            for code in sorted(groups):
                if i < len(groups[code]):
                    ordered.append(groups[code][i])
    else:
        ordered = sorted(candidates,key=lambda c:(-c["priority"],c["url"]))
    if not 0 <= shard < shards:
        raise ValueError("invalid shard")
    selected = [c for c in ordered if int(hashlib.sha256(c["url"].encode()).hexdigest(),16)%shards == shard]
    return selected[:limit] if limit else selected


def fetch(url, target):
    # No redirect following, no credentials, no shell. A per-document wall limit
    # and streaming size limit cover both slow responses and oversized bodies.
    partial = target.with_suffix(".part")
    try:
        result = subprocess.run(["curl","--disable","--fail","--silent","--show-error",
            "--proto","=https","--max-time","90","--connect-timeout","15",
            "--max-filesize",str(MAX_BYTES),"--user-agent",
            "Belgium-Data-Desk-PDF-Pilot/1.0 (+https://data.vecture.be)",
            "--output",str(partial),"--write-out","%{http_code}",url],
            capture_output=True,text=True,timeout=100,check=True)
        if result.stdout.strip() != "200":
            raise ValueError("HTTP "+result.stdout.strip())
        if partial.stat().st_size > MAX_BYTES:
            raise ValueError("download exceeds size limit")
        with partial.open("rb") as f:
            if not f.read(5) == b"%PDF-":
                raise ValueError("not a PDF")
        partial.replace(target)
    finally:
        partial.unlink(missing_ok=True)


def integer_hint(s):
    # Plain, unambiguous ASCII integers only. Keep all other values as raw text.
    if s is not None and re.fullmatch(r"[+-]?[0-9]{1,15}", s.strip()):
        return int(s)
    return None


def store_page(db, url, p):
    with db:
        db.execute("INSERT INTO pages VALUES(?,?,?,?,?,?,?)",
                   (url,p["page"],p["mode"],p["status"],json.dumps(p["words"],ensure_ascii=False),
                    " ".join(w["text"] for w in p["words"]),p.get("template_error")))
        for i,t in enumerate(p["tables"],1):
            rows=t["rows"]
            meta={k:v for k,v in t.items() if k not in ("rows","bbox_pt")}
            db.execute("INSERT INTO tables VALUES(?,?,?,?,?,?,?,?,?)",
                (url,p["page"],i,t["method"],json.dumps(t["bbox_pt"]),t["header_status"],
                 len(rows),max(map(len,rows),default=0),json.dumps(meta,ensure_ascii=False)))
            db.executemany("INSERT INTO cells VALUES(?,?,?,?,?,?,?)",
                ((url,p["page"],i,r,c,s,integer_hint(s))
                 for r,row in enumerate(rows,1) for c,s in enumerate(row,1)))


def page_selection(total, max_pages, known):
    if not max_pages or total <= max_pages:
        return list(range(1,total+1))
    fixed = {p for p in known if 1 <= p <= total}
    if max_pages == 1:
        return sorted(fixed)[:1] or [1]
    # For uncalibrated documents avoid systematic front/back matter bias.
    spread = [max(1,min(total,round(total*(i+.5)/max_pages))) for i in range(max_pages)]
    for p in spread:
        if len(fixed) >= max_pages:
            break
        fixed.add(p)
    return sorted(fixed)


def process(db, candidate, cache, max_pages, deadline):
    url = candidate["url"]
    key = hashlib.sha256(url.encode()).hexdigest()
    pdf = cache/(key+".pdf")
    refs = json.dumps(candidate["references"],ensure_ascii=False)
    with db:
        db.execute("INSERT INTO documents(url,references_json,state) VALUES(?,?,'pending') "
                   "ON CONFLICT(url) DO UPDATE SET references_json=excluded.references_json",(url,refs))
    try:
        if not pdf.exists():
            fetch(url,pdf)
        with pdf.open("rb") as source:
            digest = hashlib.file_digest(source,"sha256").hexdigest()
        previous = db.execute("SELECT sha256 FROM documents WHERE url=?",(url,)).fetchone()[0]
        if previous and previous != digest:
            raise ValueError("source changed; use a new versioned database")
        with pdfplumber.open(pdf) as doc:
            count = len(doc.pages)
            selected = page_selection(count,max_pages,PILOTS.get(url.rsplit("/",1)[-1],[]))
            with db:
                db.execute("UPDATE documents SET sha256=?,bytes=?,page_count=?,state='processing',error=NULL WHERE url=?",
                           (digest,pdf.stat().st_size,count,url))
            done = {r[0] for r in db.execute("SELECT page FROM pages WHERE url=? AND status!='error'",(url,))}
            for number in selected:
                if time.monotonic() >= deadline:
                    break
                if number in done:
                    continue
                page = doc.pages[number-1]
                try:
                    p = OCR.extract_page(page)
                    if (digest,number) in TEMPLATES.TEMPLATES:
                        try:
                            p["tables"] = TEMPLATES.template_tables(page,p["words"],digest)
                            if p["tables"]:
                                p["status"]="table_candidates"
                        except Exception as e:
                            p["template_error"]=str(e)[:300]
                    with db:
                        db.execute("DELETE FROM pages WHERE url=? AND page=? AND status='error'",(url,number))
                    store_page(db,url,p)
                    done.add(number)
                except Exception as e:
                    with db:
                        db.execute("INSERT OR REPLACE INTO pages(url,page,status,error) VALUES(?,?,'error',?)",
                                   (url,number,str(e)[:300]))
                finally:
                    page.close()
            state = "complete" if len(done)==count else "sampled" if set(selected)<=done else "partial"
            with db:
                db.execute("UPDATE documents SET state=? WHERE url=?",(state,url))
    except Exception as e:
        with db:
            db.execute("UPDATE documents SET state='error',error=? WHERE url=?",(str(e)[:300],url))


def summary(db):
    scalar = lambda sql: db.execute(sql).fetchone()[0]
    return {
        "document_states": dict(db.execute("SELECT state,count(*) FROM documents GROUP BY state")),
        "page_statuses": dict(db.execute("SELECT status,count(*) FROM pages GROUP BY status")),
        "page_modes": dict(db.execute("SELECT mode,count(*) FROM pages GROUP BY mode")),
        "tables": scalar("SELECT count(*) FROM tables"),
        "cells": scalar("SELECT count(*) FROM cells"),
        "documents_with_tables": scalar("SELECT count(DISTINCT url) FROM tables"),
        "publication_allowed": False,
        "accuracy_measured": False
    }


def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("audit",type=Path)
    p.add_argument("--out",type=Path,required=True)
    p.add_argument("--mode",choices=("pilot","holdout","benchmark","archive"),default="benchmark")
    p.add_argument("--limit",type=int,default=8,help="0 selects every eligible URL in shard")
    p.add_argument("--max-pages",type=int,default=4,help="0 processes all pages")
    p.add_argument("--minutes",type=int,default=20)
    p.add_argument("--shard",type=int,default=0)
    p.add_argument("--shards",type=int,default=1)
    args=p.parse_args()
    if args.limit<0 or args.max_pages<0 or args.minutes<1 or args.shards<1:
        p.error("invalid limits")
    args.out.mkdir(parents=True,exist_ok=True)
    cache=args.out/"source-cache"
    cache.mkdir(exist_ok=True)
    audit=json.loads(args.audit.read_text())
    selected=select(audit,args.mode,args.shard,args.shards,args.limit)
    deadline=time.monotonic()+args.minutes*60
    db=db_open(args.out/"review.sqlite")
    try:
        # Persist the entire selected queue, including documents not attempted
        # before the time budget. Prioritize fresh work over repeated errors.
        with db:
            db.executemany("INSERT INTO documents(url,references_json,state) VALUES(?,?,'pending') "
                           "ON CONFLICT(url) DO NOTHING",
                           ((c["url"],json.dumps(c["references"],ensure_ascii=False)) for c in selected))
        states=dict(db.execute("SELECT url,state FROM documents"))
        priority={"pending":0,"partial":1,"sampled":2,"processing":3,"error":4,"complete":5}
        selected.sort(key=lambda c:priority.get(states.get(c["url"]),0))
        consecutive_fetch_failures=0
        for c in selected:
            if time.monotonic()>=deadline:
                break
            if states.get(c["url"])=="complete":
                continue
            process(db,c,cache,args.max_pages,deadline)
            state,digest=db.execute("SELECT state,sha256 FROM documents WHERE url=?",(c["url"],)).fetchone()
            if state=="error" and digest is None:
                consecutive_fetch_failures+=1
            else:
                consecutive_fetch_failures=0
            if consecutive_fetch_failures>=3:
                print("Stopping after three consecutive acquisition failures; pending queue retained.",flush=True)
                break
            # Keep archive requests polite; one document at a time.
            time.sleep(1)
            print(json.dumps({"url":c["url"],"state":db.execute("SELECT state FROM documents WHERE url=?",(c["url"],)).fetchone()[0]}),flush=True)
        result={**summary(db),"catalogue_pdf_urls":len(audit["candidates"]),
                "eligible_urls":sum(eligible(c) for c in audit["candidates"]),
                "selected_urls":len(selected),"selection_mode":args.mode,
                "shard":args.shard,"shards":args.shards}
        (args.out/"summary.json").write_text(json.dumps(result,indent=2)+"\n")
        print(json.dumps(result),flush=True)
    finally:
        db.close()


if __name__=="__main__":
    main()
