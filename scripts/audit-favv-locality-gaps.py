#!/usr/bin/env python3
"""Measure additional locality evidence without changing the live snapshot."""
import hashlib
import json
import re
import runpy
import tempfile
from collections import Counter
from pathlib import Path
from xml.etree.ElementTree import Element, SubElement

ROOT = Path(__file__).resolve().parents[1]
L = runpy.run_path(str(ROOT / "scripts/audit-favv-locality-coverage.py"))
GEO, RSZ, FAVV, REF, norm = (L[k] for k in ("GEO","RSZ","FAVV","REF","norm"))


def base_label(label):
    # Remove only a terminal parenthetical qualifier in the official
    # reference. Do not strip user/source FAVV labels, or infer from postcode.
    return norm(re.sub(r"\s+\([^()]+\)\s*$", "", label))


def combine(indices):
    """Reject keys with an explicit invalid or conflicting reference entry."""
    values = {}
    blocked = set()
    for valid, _, invalid in indices:
        blocked.update(invalid)
        for k, v in valid.items():
            if k in values and values[k] != v:
                blocked.add(k)
            values[k] = v
    return {k:v for k,v in values.items() if k not in blocked}, blocked


def french_reference(root):
    """Translate only explicitly reviewed field names; fail on schema drift."""
    # Emit official schema metadata only, not any FAVV values.
    shapes=Counter(tuple(c.tag for c in row) for row in root)
    print("FR_ANNEX_SCHEMA="+json.dumps([{"columns":k,"rows":n} for k,n in shapes.most_common()],ensure_ascii=False))
    # The exact field names are validated in a later round if the publisher
    # uses a different schema. A French label isn't an inferred translation.
    mapping={"Postcodes":"Postcodes","Gemeente_1":"Gemeente","HoofdgemeentedeF":"HoofdgemeentedeN",
             "begin_geldigheid":"begin_geldigheid","einde_geldigheid":"einde_geldigheid","CODE_INS":"CODE_INS"}
    if any(set(k)-set(mapping) for k in shapes):
        raise ValueError("Unexpected French annex schema")
    translated=Element("List")
    for row in root:
        if row.tag!="ann23":
            raise ValueError("Unexpected French record tag")
        target=SubElement(translated,"ann23")
        for c in row:
            if len(c):
                raise ValueError("Nested French record")
            SubElement(target,mapping[c.tag]).text=c.text
    return translated


NIS6_URL="https://bruxellesdata.opendatasoft.com/explore/dataset/codes-ins6-des-parties-de-communes-belges-20250101/download/?format=csv"
NIS6_PAGE="https://opendata.brussels.be/explore/assets/codes-ins6-des-parties-de-communes-belges-20250101/"
NIS6_FIELDS=("cnis5_2025","t_mun_fr","t_mun_nl","c_nis6","t_nis6_fr","t_nis6_nl")


def load_nis6(path):
    from urllib.request import Request,urlopen
    with urlopen(Request(NIS6_URL,headers={"Accept-Encoding":"identity","User-Agent":"BelgiumDataDesk-nis6-audit/1.0"}),timeout=45) as r:
        if r.status!=200 or r.geturl()!=NIS6_URL or r.headers.get("Content-Encoding","identity")!="identity":
            raise ValueError("Unexpected NIS6 response")
        data=r.read(4*1024*1024+1)
        declared=r.headers.get("Content-Length")
        if not data or len(data)>4*1024*1024 or declared and len(data)!=int(declared):
            raise ValueError("Incomplete NIS6 download")
    path.write_bytes(data)
    rows,metadata=FAVV["open_table"](path,NIS6_FIELDS)
    return rows,{"url":NIS6_URL,"source_page":NIS6_PAGE,"sha256":hashlib.sha256(data).hexdigest(),"bytes":len(data),
                 "licence":"Statbel Open Data",**metadata}


def nis6_index(rows,bypc,places):
    """Use the explicit current parent, not a prefix of the historical NIS6 code."""
    from collections import defaultdict
    postcodes=defaultdict(set)
    for pc,codes in bypc.items():
        for nis in codes:
            postcodes[nis].add(pc)
    keys=defaultdict(set)
    seen=set()
    parents=set()
    stats=Counter()
    for row in rows:
        stats["rows"]+=1
        nis=row["cnis5_2025"].strip()
        code=row["c_nis6"].strip()
        labels={norm(row[k]) for k in ("t_nis6_fr","t_nis6_nl")}-{""}
        if nis not in places or not re.fullmatch(r"\d{5}[A-Z]",code) or code in seen or not labels:
            stats["invalid_or_duplicate_reference_rows"]+=1
            continue
        seen.add(code)
        parent_labels={norm(row[k]) for k in ("t_mun_fr","t_mun_nl")}-{""}
        valid=bool(parent_labels & GEO["names"](places[nis]))
        if not valid:
            stats["parent_disagreements"]+=1
        else:
            parents.add(nis)
        for label in labels:
            # Only exact subdivision labels; composite labels are not split.
            for pc in postcodes[nis]:
                keys[pc,label].add(nis if valid else None)
    stats["represented_municipalities"]=len(parents)
    if stats["invalid_or_duplicate_reference_rows"] or stats["parent_disagreements"] or parents!=set(places):
        # An incomplete index could hide a second candidate; never apply it.
        return {},dict(stats),set()
    valid={k:next(iter(v)) for k,v in keys.items() if len(v)==1 and None not in v}
    stats["corroborated_keys"]=len(valid)
    return valid,dict(stats),set(keys)-set(valid)


def inspect_nis6():
    """Diagnose public geographic reference rows, without loading FAVV data."""
    from collections import defaultdict
    ref=json.loads((ROOT/"public/statbel/places-v1.json").read_bytes())
    places=ref["places"]
    with tempfile.TemporaryDirectory(prefix="nis6-reference-") as directory:
        rows,proof=load_nis6(Path(directory)/"nis6.csv")
        all_codes=defaultdict(list)
        invalid=[]
        for row in rows:
            code=row["c_nis6"].strip()
            nis=row["cnis5_2025"].strip()
            labels={norm(row[k]) for k in ("t_nis6_fr","t_nis6_nl")}-{""}
            summary={"code":code,"parent":nis,"nl":row["t_nis6_nl"],"fr":row["t_nis6_fr"]}
            all_codes[code].append(summary)
            reasons=[]
            if nis not in places: reasons.append("unknown_parent")
            if not re.fullmatch(r"\d{5}[A-Z]",code): reasons.append("unexpected_code_shape")
            if not labels: reasons.append("missing_subdivision_label")
            if reasons: invalid.append({**summary,"reasons":reasons})
        duplicates={k:v for k,v in all_codes.items() if len(v)>1}
        print("NIS6_REFERENCE_DIAGNOSTICS="+json.dumps({"source":proof,"rows":sum(len(v) for v in all_codes.values()),
            "distinct_codes":len(all_codes),"invalid_reference_rows":invalid[:60],
            "duplicate_codes":dict(list(duplicates.items())[:60]),
            "duplicate_code_count":len(duplicates)},ensure_ascii=False,separators=(",",":")))


def main():
    L["self_test"]()
    assert base_label("Deurne (Antwerpen)")=="deurne"
    assert base_label("A (B) C")=="a b c"
    assert combine([({("1000","a"):"11111"},{},set()),({("1000","a"):"22222"},{},set())])[0]=={}
    assert combine([({("1000","a"):"11111"},{},set()),({}, {}, {("1000","a")})])[0]=={}
    snapshot=json.loads((ROOT/"public/relationships/favv-municipalities-2026-12-07-v2.json").read_bytes())
    raw_ref=(ROOT/"public/statbel/places-v1.json").read_bytes()
    ref=json.loads(raw_ref)
    if hashlib.sha256(raw_ref).hexdigest()!=snapshot["refnis_reference"]["sha256"]:
        raise ValueError("REFNIS reference differs")
    places,mergers=ref["places"],ref["meta"]["mergers_2025"]
    nl,nlproof=RSZ["load"]()
    fr,frproof=RSZ["load"]("fr")
    if nlproof["sha256"]!=snapshot["locality_reference"]["sha256"]:
        raise ValueError("Dutch reference differs")
    fr=french_reference(fr)
    if frproof["sha256"]!="3bad7fe624827ffd5ea5cf3ca5542718f48090cb7705aa024d8317849579f4e7":
        raise ValueError("French annex bytes differ from inspected edition")
    print("FR_ANNEX_PROOF="+json.dumps(frproof))
    with tempfile.TemporaryDirectory(prefix="favv-locality-gaps-") as directory:
        paths={k:Path(directory)/(k+".csv") for k in FAVV["SPECS"]}
        proof={k:FAVV["download"](k,p) for k,p in paths.items()}
        if any(proof[k]["sha256"]!=snapshot["sources"][k]["sha256"] for k in paths):
            raise ValueError("FAVV bytes differ from baseline")
        geo=Path(directory)/"geo.csv"
        gp=GEO["download_geography"](geo)
        # The catalogue export is mutable (geometry and row order can change).
        # A different byte hash is NOT proof of semantic equivalence. Proceed
        # only with candidate research and reproduce every published aggregate.
        # Do not publish a replacement snapshot under the original input hash.
        gp["prior_sha256"]=snapshot["geography_source"]["sha256"]
        gp["byte_identity"]=gp["sha256"]==gp["prior_sha256"]
        rows,_=FAVV["open_table"](geo,GEO["GEO_FIELDS"])
        bypc,geo_coverage=GEO["crosswalk"](rows,places)
        gp["semantic_mapping_sha256"]=hashlib.sha256(json.dumps({p:sorted(v) for p,v in bypc.items()},sort_keys=True,separators=(",",":")).encode()).hexdigest()
        gp["validated_coverage"]=geo_coverage
        def index(root, transform=norm):
            return L["locality_index"](root,bypc,places,mergers,REF,source_label=transform,include_blocked=True)
        original=index(nl)
        source_indices=[original,index(nl,base_label)]
        if fr is not None:
            source_indices.extend([index(fr),index(fr,base_label)])
        nis6_rows,nis6_proof=load_nis6(Path(directory)/"nis6.csv")
        nis6=nis6_index(nis6_rows,bypc,places)
        source_indices.append(nis6)
        combined,blocked=combine(source_indices)
        baseline=L["enhanced_resolver"](GEO["resolver"](bypc,places,mergers),original[0],places)
        candidate=L["enhanced_resolver"](baseline,combined,places)
        def extra(pc,label,province):
            old=baseline(pc,label,province)
            new=candidate(pc,label,province)
            if old[0] is not None and old!=new:
                raise ValueError("Previously resolved row changed")
            return new
        def run(resolve):
            tables={k:FAVV["open_table"](p,FAVV["SPECS"][k][1])[0] for k,p in paths.items()}
            return GEO["summarise"](tables["operators"],tables["smiley"],tables["pap"],resolve)
        before=run(baseline)
        fields=snapshot["fields"]
        for nis, old in snapshot["municipalities"].items():
            row=[before["municipalities"].get(nis,{}).get(k) for k in fields]
            if row[0] is None:
                row[2]=None
            if row!=old:
                raise ValueError("Version 2 municipality counts not reproduced")
        if len(before["municipalities"])!=len(snapshot["municipalities"]):
            raise ValueError("Version 2 geography differs")
        for key, value in snapshot["coverage"].items():
            if before[key]!=value:
                raise ValueError("Version 2 coverage not reproduced: "+key)
        after=run(extra)
        keys=("operator_row_resolution","operator_entity_resolution","smiley_row_resolution","smiley_entity_resolution","smiley_operator_geo_overlap")
        # No source labels, addresses or identifiers leave the runner.
        print("FAVV_LOCALITY_GAPS="+json.dumps({"reference_date":before["reference_date"],"french_schema_supported":fr is not None,
            "source_indices":[x[1] for x in source_indices],"nis6_provenance":nis6_proof,"crosswalk_provenance":gp,"french_provenance":frproof,"combined_keys":len(combined),"blocked_keys":len(blocked),
            "before":{k:before[k] for k in keys},"after":{k:after[k] for k in keys},
            "municipalities_before":len(before["municipalities"]),"municipalities_after":len(after["municipalities"]),
            "note":"Candidate-only audit. Additional official labels require exact postcode, parent municipality, current NIS, province and validity checks; conflicts block additional matches. No match of the reproduced baseline is altered. Different crosswalk bytes are explicitly recorded; aggregate reproduction does not establish identical historical row assignments."},ensure_ascii=False,separators=(",",":")))


if __name__=="__main__":
    import argparse
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--inspect-nis6",action="store_true")
    args=parser.parse_args()
    if args.inspect_nis6:
        inspect_nis6()
    else:
        main()
