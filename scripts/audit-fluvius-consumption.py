#!/usr/bin/env python3
"""Compare complete publisher consumption exports at exact shared source grain.

Never harmonise gas names, directions or municipality names. An equal total is
evidence of reconciliation of published numbers, not independent evidence
that populations, privacy treatment, geographical boundaries or EANs match.
"""
import argparse
import csv
import hashlib
import io
import json
import re
import tempfile
import time
from urllib.error import URLError, HTTPError
import zipfile
from collections import Counter, defaultdict
from decimal import Decimal
from importlib import import_module
from pathlib import Path
from urllib.parse import urlparse
from urllib.request import Request, urlopen
from xml.etree import ElementTree as ET

audit = import_module("audit-fluvius-aggregates")
BASE = audit.BASE
SPECS = {
    "street": ("1_03-verbruiksgegevens-op-straatniveau", "hoofdgemeente", "energie", "afname_kwh", "injectie_kwh", "aantal_toegangspunten", None),
    "nace": ("1_01-verbruiksgegevens-op-nace-sectorniveau000", "hoofdgemeente", "energie", "afname", "injectie", "aantal_toegangspunten", None),
    "statistical_subsector": ("1_06a-verbruiksgegevens-per-statistische-sector-met-nace-sector-en-nace-subsecto", "gemeente", "markt", "afname", "injectie", "aantal", "statistische_sector"),
    "statistical_sector": ("1_06b-verbruiksgegevens-statistische-sector-met-nace-sector", "gemeente", "markt", "afname", "injectie", "aantal", "statistische_sector"),
}
MAX_META = 8 * 1024 * 1024
NS = {"s":"http://schemas.openxmlformats.org/spreadsheetml/2006/main"}

def partition(stream, spec):
    slug, municipality, market, off, inj, points, sector = spec
    reader = csv.reader(stream, delimiter=";", strict=True)
    header = next(reader, [])
    required = ["verbruiksjaar", municipality, market, "richting", off, inj, points]
    if sector:
        required.append(sector)
    if len(header)!=len(set(header)) or not set(required).issubset(header):
        raise ValueError("Unexpected header: "+slug)
    groups = {}
    direction = defaultdict(Counter)
    prefix = defaultdict(Counter)
    invalid_sector = Counter()
    rows = 0
    for row in reader:
        if len(row)!=len(header):
            raise ValueError("Malformed record width: "+slug)
        d=dict(zip(header,row))
        key=(d["verbruiksjaar"],d[municipality],d[market],d["richting"])
        g=groups.setdefault(key,{"rows":0,"sum":[Decimal(0)]*3,"valid":[0]*3})
        g["rows"]+=1
        rows+=1
        label=d["richting"]
        evidence=direction[(d["verbruiksjaar"],d[market],label)]
        evidence["rows"]+=1
        for i,field in enumerate((off,inj,points)):
            value=audit.number(d[field],integer=i==2)
            metric=("offtake","injection","published_access_point_count")[i]
            if value is None:
                evidence[metric+"_unavailable_rows"]+=1
            else:
                g["sum"][i]+=value
                g["valid"][i]+=1
                evidence[metric+("_zero_rows" if value==0 else "_positive_rows")]+=1
        if sector:
            code=d[sector]
            if re.fullmatch(r"[0-9]{5}[A-Za-z0-9-]{4}",code):
                # A prefix is a source label only, not a verified REFNIS mapping.
                prefix[(key[0],key[1])][code[:5]]+=1
            else:
                invalid_sector[key[0]]+=1
    if rows==0 or sum(g["rows"] for g in groups.values())!=rows:
        raise ValueError("Partition reconciliation failed")
    return {"rows":rows,"groups":groups,"direction_evidence":direction,
            "prefix_evidence":prefix,"invalid_sector_rows_by_year":dict(invalid_sector)}

def compare(left,right):
    """Separate no observed group, incomplete measures and actual differences."""
    a,b=left["groups"],right["groups"]
    by_scope=defaultdict(Counter)
    details=[]
    for key in sorted(a.keys()|b.keys()):
        y,municipality,market,direction=key
        tally=by_scope[(y,market,direction)]
        tally["union_groups"]+=1
        if key not in a or key not in b:
            state="left_only" if key in a else "right_only"
            tally[state]+=1
            details.append({"key":key,"status":state})
            continue
        x,z=a[key],b[key]
        tally["matched_groups"]+=1
        row={"key":key,"measures":{}}
        for i,measure in enumerate(("offtake","injection","published_access_point_count")):
            xv=x["sum"][i] if x["valid"][i]==x["rows"] else None
            zv=z["sum"][i] if z["valid"][i]==z["rows"] else None
            if xv is None or zv is None:
                state="incomplete"
                delta=None
            else:
                delta=zv-xv
                state="equal" if delta==0 else "different"
            tally[measure+"_"+state]+=1
            row["measures"][measure]={"left":str(xv) if xv is not None else None,
                "right":str(zv) if zv is not None else None,
                "right_minus_left":str(delta) if delta is not None else None,"status":state}
        details.append(row)
    return {"by_year_market_direction":[{"key":k,**dict(v)} for k,v in sorted(by_scope.items())],
            "groups":details,"note":"Exact raw labels only. Access-point counts are published row sums, not distinct EANs. Never sum direction groups or use equality as proof of equal coverage."}

def get_bytes(url,cap=MAX_META):
    if urlparse(url).scheme!="https" or urlparse(url).netloc!="opendata.fluvius.be":
        raise ValueError("Unexpected source host")
    with urlopen(Request(url,headers={"Accept-Encoding":"identity","User-Agent":"BelgiumDataDesk-consumption-audit/1.0"}),timeout=45) as r:
        if r.status!=200 or not r.geturl().startswith(BASE+"/"):
            raise ValueError("Unexpected publisher response")
        raw=r.read(cap+1)
        if len(raw)>cap:
            raise ValueError("Metadata byte cap exceeded")
        return raw

def legend_rows(raw):
    """Extract text-only rows from the public legend, not data workbook rows."""
    with zipfile.ZipFile(io.BytesIO(raw)) as z:
        names=z.infolist()
        if len(names)>200 or sum(x.file_size for x in names)>MAX_META:
            raise ValueError("Legend expanded size exceeds cap")
        shared=[]
        if "xl/sharedStrings.xml" in z.namelist():
            root=ET.fromstring(z.read("xl/sharedStrings.xml"))
            shared=["".join(t.text or "" for t in si.findall(".//s:t",NS)) for si in root.findall("s:si",NS)]
        relevant=[]
        for name in z.namelist():
            if not re.fullmatch(r"xl/worksheets/sheet[0-9]+\.xml",name):
                continue
            root=ET.fromstring(z.read(name))
            for row in root.findall(".//s:row",NS):
                values=[]
                for c in row.findall("s:c",NS):
                    v=c.find("s:v",NS)
                    text=v.text if v is not None and v.text else ""
                    if c.get("t")=="s":
                        text=shared[int(text)]
                    elif c.get("t")=="inlineStr":
                        text="".join(t.text or "" for t in c.findall(".//s:t",NS))
                    if text:
                        values.append(text)
                # Keep complete context of definition rows, not isolated tokens.
                if re.search(r"richting|gecombineerd|afname|injectie|postcode|hoofdgemeente|privacy|aggreg|toegangspunt|restcategorie|anonim", " ".join(values), re.I):
                    relevant.append({"sheet":name,"row":row.get("r"),"cells":values})
        return relevant[:200]

def documentation(slug):
    url=BASE+"/api/explore/v2.1/catalog/datasets/"+slug+"/attachments"
    try:
        raw=get_bytes(url)
        p=json.loads(raw)
        attachments=p.get("attachments",[])
        if not isinstance(attachments,list):
            raise ValueError("Unknown attachment response")
        result=[]
        for a in attachments:
            href=a.get("href","")
            title=a.get("metas",{}).get("title","")
            if not isinstance(title,str) or "legend" not in title.lower() or not title.lower().endswith(".xlsx"):
                continue
            data=get_bytes(href)
            result.append({"url":href,"title":title,"sha256":hashlib.sha256(data).hexdigest(),
                           "definition_rows":legend_rows(data)})
        return {"attachment_list_url":url,"attachment_list_sha256":hashlib.sha256(raw).hexdigest(),"legends":result,
                "status":"legend_read" if result else "no_matching_legend"}
    except Exception as exc:
        # A documentation failure does not invalidate the CSV, but is explicit.
        return {"attachment_list_url":url,"status":"unavailable","error":str(exc)[:300]}

def download_with_retry(spec,path,download=audit.download,sleep=time.sleep):
    """Retry only transient transport failures; restart from byte zero."""
    for attempt in range(3):
        try:
            return download({"slug":spec[0]},path)
        except (TimeoutError, ConnectionError, URLError) as exc:
            if isinstance(exc,HTTPError) and exc.code not in (408,429,500,502,503,504):
                raise
            path.unlink(missing_ok=True)
            if attempt==2:
                raise
            print(json.dumps({"download_retry":spec[0],"attempt":attempt+1,"reason":type(exc).__name__}),flush=True)
            sleep(2**attempt*5)

def process(name,spec,root):
    p=root/(name+".csv")
    source=download_with_retry(spec,p)
    with p.open(encoding="utf-8-sig",newline="") as f:
        out=partition(f,spec)
    out["source"]=source
    out["documentation"]=documentation(spec[0])
    print(json.dumps({"dataset":name,"rows":out["rows"],"groups":len(out["groups"]),"sha256":source["sha256"],
                      "documentation_status":out["documentation"]["status"]},ensure_ascii=False),flush=True)
    return name,out

def self_test():
    head="verbruiksjaar;hoofdgemeente;energie;richting;afname_kwh;injectie_kwh;aantal_toegangspunten\n"
    a=partition(io.StringIO(head+"2025;X;Gas;Afname;10;0;3\n2025;X;Gas;Afname;;0;2\n2025;X;Aardgas;Gecombineerd;2;1;1\n"),SPECS["street"])
    b=partition(io.StringIO(head+"2025;X;Gas;Afname;10;0;5\n2025;Y;Gas;Afname;1;0;1\n"),SPECS["street"])
    r=compare(a,b)
    assert len(r["groups"])==3
    both=next(x for x in r["groups"] if x["key"]==("2025","X","Gas","Afname"))
    assert both["measures"]["offtake"]["status"]=="incomplete" and both["measures"]["offtake"]["right_minus_left"] is None
    assert both["measures"]["injection"]["status"]=="equal"
    assert both["measures"]["published_access_point_count"]["status"]=="equal"
    assert sum(g.get("status")=="left_only" for g in r["groups"])==1
    assert sum(g.get("status")=="right_only" for g in r["groups"])==1
    assert a["direction_evidence"][("2025","Gas","Afname")]["offtake_unavailable_rows"]==1
    with tempfile.TemporaryDirectory() as tmp:
        path=Path(tmp)/"retry.csv"
        attempts=[]
        def flaky(spec,p):
            attempts.append(1)
            assert not p.exists(),"Partial bytes must be removed before retry"
            p.write_text("partial" if len(attempts)==1 else "complete")
            if len(attempts)==1:
                raise TimeoutError("fixture")
            return {"ok":True}
        assert download_with_retry(SPECS["street"],path,download=flaky,sleep=lambda _:None)=={"ok":True}
        assert len(attempts)==2 and path.read_text()=="complete"
    print("Consumption reconciliation regressions passed")

def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--self-test",action="store_true")
    p.add_argument("--out",default=".cache/fluvius-consumption/reconciliation.json")
    args=p.parse_args()
    if args.self_test:
        self_test()
        return
    report={"version":1,"started_at":audit.now(),"licence_url":audit.LICENCE,"datasets":{},"comparisons":{}}
    with tempfile.TemporaryDirectory() as tmp:
        # The source stalled on concurrent large CSV exports. Serialize the
        # requests rather than increasing pressure on the publisher.
        data={}
        for k,v in SPECS.items():
            name,result=process(k,v,Path(tmp))
            data[name]=result
        for name,d in data.items():
            report["datasets"][name]={"source":d["source"],"rows":d["rows"],"group_count":len(d["groups"]),
                "documentation":d["documentation"],
                "direction_evidence":[{"key":k,**dict(v)} for k,v in sorted(d["direction_evidence"].items())],
                "municipality_prefix_evidence":[{"year":k[0],"municipality_label":k[1],"observed_prefix_rows":dict(v)} for k,v in sorted(d["prefix_evidence"].items())],
                "invalid_sector_rows_by_year":d["invalid_sector_rows_by_year"]}
        for left,right in (("street","nace"),("street","statistical_subsector"),("nace","statistical_subsector"),("statistical_subsector","statistical_sector")):
            key=left+"_vs_"+right
            out=compare(data[left],data[right])
            report["comparisons"][key]=out
            totals=Counter()
            for row in out["by_year_market_direction"]:
                totals.update({k:v for k,v in row.items() if k!="key"})
            print(json.dumps({"comparison":key,**totals}),flush=True)
    report["finished_at"]=audit.now()
    report["note"]="Dated published aggregate reconciliation only. No harmonised geography or disjoint access-point populations established. Documentation rows are publisher evidence requiring semantic review."
    target=Path(args.out)
    target.parent.mkdir(parents=True,exist_ok=True)
    target.write_text(json.dumps(report,ensure_ascii=False,separators=(",",":"))+"\n",encoding="utf-8")

if __name__=="__main__":
    main()
