#!/usr/bin/env python3
"""Read-only forensic diagnostics. Never change published observations."""
import argparse, collections, gzip, hashlib, importlib.util, json
from pathlib import Path

ROOT=Path(__file__).resolve().parents[1]
RAW_HASH="713eb19ae2a86d7f519a9fbc6bb1a6443476286baacc2dfc48cffafd09dd0524"
MANIFEST_HASH="e81fe22586cbdee04fb79e4ea19dd004d6cf3aa961fa71674b9b9d3f3e4c5f13"
CORRECTION={63:64,64:63}
def digest(b): return hashlib.sha256(b).hexdigest()
def compare(raw):
    root=ROOT/"public/structured-data/property-counts"
    mb=(root/"manifest.json").read_bytes()
    assert digest(mb)==MANIFEST_HASH
    m=json.loads(mb)
    shards={}
    for area,meta in m["datasets"]["national:NodeID674"]["areas"].items():
        b=(root/(area+".json")).read_bytes()
        assert digest(b)==meta["sha256"],area
        v=json.loads(b);assert v["area"]==area and v["version"]==m["version"]
        shards[area]=v
    groups=collections.defaultdict(list);comparisons=[]
    for r in raw:
        kind,unit=r["unit"];area=str(CORRECTION.get(unit,unit))+"000"
        year,scope=r["year"],r["category"]
        if kind!="arrondissement" or area not in shards or scope not in shards[area]["counts"] or not m["first_year"]<=year<=m["last_year"]:continue
        groups[(area,year,scope)].append(r)
        reading=(r["values"] or {}).get("sales")
        if reading is None:continue
        s=shards[area]["counts"][scope];i=(year-m["first_year"])*len(m["periods"])+m["periods"].index("Y")
        x=s["xlsx"][i];z=s["zip_overrides"].get(str(i),x)
        if x is None or x!=z:continue
        comparisons.append({"area":area,"year":year,"scope":scope,"pdf":r["pdf"],"lang":r["lang"],"edition":r["edition"],"pages":r["pages"],"sha256":r["sha256"],"checked":r["checked"],"raw_unit":r["unit"],"reading":reading,"structured":x,"offset":reading-x})
    by_scope={}
    for scope in sorted({v["scope"] for v in comparisons}):
        rr=[v for v in comparisons if v["scope"]==scope]
        by_scope[scope]={"comparable":len(rr),"exact":sum(v["offset"]==0 for v in rr),"plus_five":sum(v["offset"]==5 for v in rr),"checked_mismatches":sum(v["checked"] and v["offset"]!=0 for v in rr),"offset_distribution":dict(sorted(collections.Counter(v["offset"] for v in rr).items()))}
    plus=[v for v in comparisons if v["offset"]==5]
    for v in plus:
        v["other_readings"]=[{"pdf":r["pdf"],"lang":r["lang"],"checked":r["checked"],"sales":(r["values"] or {}).get("sales")} for r in groups[(v["area"],v["year"],v["scope"])] if r["pdf"]!=v["pdf"]]
    return {"raw_readings":len(raw),"raw_sha256":RAW_HASH,"structured_manifest_sha256":MANIFEST_HASH,"comparable_readings":len(comparisons),"by_scope":by_scope,"plus_five":sorted(plus,key=lambda v:(v["scope"],v["year"],v["area"],v["lang"])),"note":"Reading-level comparison, not a count of unique candidates. Villa definitions may differ; no offset correction or release promotion."}

def trace_components(report,words,parser):
    # Replay the original parser, including its original geographic identities,
    # against the preserved OCR words. Trace the selected group and its count
    # column; do not infer missing components from the structured comparison.
    spec=importlib.util.spec_from_file_location("original_regional_parser",parser)
    p=importlib.util.module_from_spec(spec);spec.loader.exec_module(p)
    targets=collections.defaultdict(list)
    for v in report["plus_five"]:
        if v["scope"]!="villas":targets[v["pdf"]].append(v)
    # Include the two language readings of every target when they exist.
    by_key={(v["area"],v["year"],v["scope"]):v for vs in targets.values() for v in vs}
    traces=[]
    for path in sorted(words.glob("words-*.json.gz")):
        with gzip.open(path,"rt",encoding="utf-8") as fh:docs=json.load(fh)["documents"]
        for doc in docs:
            pdf=doc["url"].rsplit("/",1)[-1]
            related=[v for v in by_key.values() if v["edition"]==doc["edition"]]
            if not related:continue
            tables,_=p.parse_document(doc)
            for year in sorted({v["year"] for v in related}):
                claimed=set()
                for cat in p.CATEGORIES:
                    tp,tq=(1,3) if cat!="building_land" else (2,4)
                    pub,priv=tables.get((tp,year)),tables.get((tq,year))
                    if not pub or not priv or not pub["labels"] or not priv["labels"]:continue
                    sel=p.select_groups(cat,year,pub,priv,p.national(),claimed)
                    if not isinstance(sel,tuple):continue
                    a,b,cur=sel;claimed|={id(g) for g in a+b}
                    for v in related:
                        if v["year"]!=year or v["scope"]!=cat:continue
                        parts=[]
                        for table,gs,t in ((pub,a,tp),(priv,b,tq)):
                            units=p.units_from_labels(table["labels"],year)
                            unit=tuple(v["raw_unit"])
                            if unit not in units:continue
                            idx=units.index(unit)
                            for g in gs:
                                cells=g["values"][idx];ok,_=p.check_sums(units,g["values"],year)
                                parts.append({"table":t,"page":g["page"],"group_start":g["start"],"label":table["labels"][idx],"cells":cells,"sales":cells[1] if cells is not None else None,"hierarchy_pass":ok[idx]})
                        if parts:
                            complete=len(parts)==len(a)+len(b) and all(t["sales"] is not None for t in parts)
                            traces.append({"area":v["area"],"year":year,"scope":cat,"pdf":pdf,"lang":doc["lang"],"sha256":doc.get("sha256"),"parts":parts,"sum":sum(t["sales"] for t in parts) if complete else None,"expected_archived_offset_reading":v["reading"] if pdf==v["pdf"] else None})
    report["component_traces"]=sorted(traces,key=lambda v:(v["scope"],v["year"],v["area"],v["lang"]))
    expected=[v for v in report["plus_five"] if v["scope"]!="villas"]
    for v in expected:
        matches=[t for t in traces if (t["area"],t["year"],t["scope"],t["pdf"])==(v["area"],v["year"],v["scope"],v["pdf"])]
        assert len(matches)==1 and matches[0]["sum"]==v["reading"] and matches[0]["sha256"]==v["sha256"],v

def main():
    a=argparse.ArgumentParser()
    a.add_argument("raw",type=Path);a.add_argument("--out",type=Path,required=True)
    a.add_argument("--words",type=Path);a.add_argument("--parser",type=Path)
    opt=a.parse_args()
    b=gzip.decompress(opt.raw.read_bytes()) if opt.raw.suffix==".gz" else opt.raw.read_bytes()
    assert digest(b)==RAW_HASH
    result=compare(json.loads(b))
    assert result["raw_readings"]==2161 and result["comparable_readings"]==1493
    assert sum(v["plus_five"] for v in result["by_scope"].values())==26
    if opt.words:
        assert opt.parser
        trace_components(result,opt.words,opt.parser)
    opt.out.write_text(json.dumps(result,ensure_ascii=False,indent=2,sort_keys=True)+"\n",encoding="utf-8")
    print(json.dumps({"by_scope":result["by_scope"],"component_traces":len(result.get("component_traces",[]))}))
if __name__=="__main__":main()
