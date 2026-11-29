"""Compare pilot OCR readings against the earlier provisional transcriptions.

Reference data have not been independently reviewed; this measures agreement,
not scientific accuracy or generalization. Calibrated pages are not holdout data.
"""
import argparse
import csv
import json
import re
import sqlite3
from collections import Counter, defaultdict
from pathlib import Path

ROOT=Path(__file__).resolve().parents[1]
PILOTS=ROOT/"research/pdf-pilots"
BORDER=re.compile(r"^[|!\[\]{}():;]+|[|!\[\]{}():;]+$")


def parse_integer(value):
    """For known integer-only pilot columns, remove whitespace and obvious
    isolated/edge ruling artifacts. No substitution of letters or digits."""
    if value is None:
        return None
    parts=[BORDER.sub("",p) for p in value.strip().split()]
    text="".join(parts)
    if re.fullmatch(r"[0-9]{1,15}",text):
        return int(text)
    return None


def references():
    groups=defaultdict(list)
    with (PILOTS/"inland-navigation/source-observations.csv").open() as f:
        reader=csv.DictReader(f)
        cols=reader.fieldnames[3:]
        for row in reader:
            name="S740.A3N_Binnenscheep_"+row["source_edition"]+".pdf"
            key=(name,int(row["pdf_page"]),row["scope"])
            groups[key].append({i+1:int(row[col]) for i,col in enumerate(cols)})
    with (PILOTS/"television-licences/source-observations.csv").open() as f:
        reader=csv.DictReader(f)
        # Column 11 is the unlocalized-registration field, not part of the manual reference.
        # Explicit mapping: year, nine provinces, national total at source column 12.
        cols=reader.fieldnames[2:13]
        for row in reader:
            key=(row["source_url"].rsplit("/",1)[-1],int(row["pdf_page"]),"total")
            groups[key].append({i+1 if i<10 else 12:int(row[col]) for i,col in enumerate(cols)})
    return groups


def evaluate(db):
    refs=references()
    total=Counter()
    per={}
    details=[]
    for url,page,table_no,meta in db.execute("SELECT url,page,table_no,metadata_json FROM tables"):
        m=json.loads(meta)
        key=(url.rsplit("/",1)[-1],page,m.get("section_hint"))
        expected=refs.get(key)
        if expected is None:
            continue
        raw={(r,c):v for r,c,v in db.execute(
            "SELECT row_no,col_no,raw_text FROM cells WHERE url=? AND page=? AND table_no=?",
            (url,page,table_no))}
        alt=m.get("alternative_ocr",[])
        counts=Counter()
        for i,row in enumerate(expected,1):
            for j,gold in row.items():
                a=raw.get((i,j))
                b=alt[i-1][j-1] if i<=len(alt) and j<=len(alt[i-1]) else None
                x,y=parse_integer(a),parse_integer(b)
                counts["reference_cells"]+=1
                counts["primary_matches"]+=x==gold
                counts["alternate_matches"]+=y==gold
                counts["either_matches"]+=(x==gold or y==gold)
                if x is not None and x==y:
                    counts["consensus_cells"]+=1
                    counts["consensus_matches"]+=x==gold
                else:
                    counts["disagreement_or_missing"]+=1
                details.append(dict(source=url,page=page,table=table_no,row=i,column=j,
                    provisional_reference=gold,primary_raw=a,alternative_raw=b,primary_integer=x,
                    alternative_integer=y,consensus=x if x is not None and x==y else None))
        per["/".join(map(str,key))]=dict(counts)
        total.update(counts)
    expected_total=sum(len(row) for group in refs.values() for row in group)
    return dict(reference_status="provisional manual transcription; not independently reviewed",
                calibration_set=True,reference_cells_expected=expected_total,counts=dict(total),
                by_table=per,publication_allowed=False),details


def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("database",type=Path)
    p.add_argument("--out",type=Path,required=True)
    a=p.parse_args()
    with sqlite3.connect(a.database.resolve().as_uri()+"?mode=ro",uri=True) as db:
        result,details=evaluate(db)
    a.out.mkdir(parents=True,exist_ok=True)
    (a.out/"agreement.json").write_text(json.dumps(result,indent=2)+"\n")
    if details:
        # Raw OCR strings may be formula-like; use JSON rather than CSV.
        (a.out/"agreement-cells.json").write_text(json.dumps(details,ensure_ascii=False)+"\n")
    print(json.dumps(result["counts"]),flush=True)


if __name__=="__main__":
    main()
