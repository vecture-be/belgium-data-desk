#!/usr/bin/env python3
"""Measure additional locality evidence without changing the live snapshot."""
import hashlib
import os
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
    """Use explicit current parent rather than a historical code prefix."""
    from collections import defaultdict
    postcodes=defaultdict(set)
    for pc,codes in bypc.items():
        for nis in codes:
            postcodes[nis].add(pc)
    keys=defaultdict(set)
    seen=set()
    parents=set()
    canonical=[]
    stats=Counter()
    for row in rows:
        stats["rows"]+=1
        nis=row["cnis5_2025"].strip()
        code=row["c_nis6"].strip()
        labels={norm(row[k]) for k in ("t_nis6_fr","t_nis6_nl")}-{""}
        parent_labels={norm(row[k]) for k in ("t_mun_fr","t_mun_nl")}-{""}
        # Statbel's numeric NIS6 records represent boundary changes, not
        # named subdivisions. Confirm the explicit label in both languages;
        # do not generalize to arbitrary numeric identifiers.
        boundary=bool(re.fullmatch(r"\d{6}",code)) and all(
            norm(row[k])=="modification de limite communale" for k in ("t_nis6_fr","t_nis6_nl"))
        if nis not in places or not (re.fullmatch(r"\d{5}[A-Z]",code) or boundary) or code in seen or not labels:
            stats["invalid_or_duplicate_reference_rows"]+=1
            continue
        seen.add(code)
        canonical.append((code,nis,sorted(parent_labels),sorted(labels),boundary))
        valid=bool(parent_labels & GEO["names"](places[nis]))
        if not valid:
            stats["parent_disagreements"]+=1
        if boundary:
            stats["boundary_change_rows_excluded"]+=1
            continue
        if valid:
            parents.add(nis)
        for label in labels:
            # This corroborates a parent municipality, not the subdivision's
            # exact postal boundary. Do not split composite locality labels.
            for pc in postcodes[nis]:
                keys[pc,label].add(nis if valid else None)
    stats["represented_municipalities"]=len(parents)
    stats["canonical_reference_sha256"]=hashlib.sha256(json.dumps(sorted(canonical),ensure_ascii=False,separators=(",",":")).encode()).hexdigest()
    if stats["invalid_or_duplicate_reference_rows"] or stats["parent_disagreements"] or parents!=set(places):
        return {},dict(stats),set()
    valid={k:next(iter(v)) for k,v in keys.items() if len(v)==1 and None not in v}
    stats["corroborated_keys"]=len(valid)
    return valid,dict(stats),set(keys)-set(valid)


def self_test_nis6():
    places={"11111":{"nl":"Alpha","fr":"Alpha"},"22222":{"nl":"Beta","fr":"Beta"}}
    bypc={"1000":{"11111","22222"},"1001":{"11111"},"1002":{"22222"}}
    def row(code,nis,parent,label):
        return dict(c_nis6=code,cnis5_2025=nis,t_mun_nl=parent,t_mun_fr=parent,t_nis6_nl=label,t_nis6_fr=label)
    boundary=row("111111","11111","Alpha","MODIFICATION DE LIMITE COMMUNALE")
    rows=[row("11111A","11111","Alpha","Village"),row("22222A","22222","Beta","Village"),boundary]
    good,stats,blocked=nis6_index(rows,bypc,places)
    assert stats["boundary_change_rows_excluded"]==1 and stats["represented_municipalities"]==2
    assert ("1000","village") in blocked
    assert good[("1001","village")]=="11111"
    assert not any("modification" in k[1] for k in good)
    assert not nis6_index(rows+[row("222221","22222","Beta","Invented locality")],bypc,places)[0]
    assert not nis6_index(rows+[rows[0]],bypc,places)[0]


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
    self_test_nis6()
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
        bilingual,_=combine(source_indices[:-1])
        def extra(pc,label,province):
            old=baseline(pc,label,province)
            new=candidate(pc,label,province)
            if old[0] is not None and old!=new:
                raise ValueError("Previously resolved row changed")
            if old[0] is None and new[0] is not None:
                key=(pc.strip(),norm(label))
                if bilingual.get(key)==new[0]:
                    return new[0],"additional_bilingual_locality_corroborated_by_crosswalk"
                if nis6[0].get(key)==new[0]:
                    return new[0],"official_nis6_subdivision_corroborated_by_postcode_crosswalk"
                raise ValueError("New match lacks classified evidence")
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
        # Require the exact canonical reference relations reviewed in the
        # independent successful audit, even if CSV row order/geometry varies.
        if gp["semantic_mapping_sha256"]!="7d066662fe4c1bbb44f913bd81a0ffd67a1852f5bbdc316eb9e19603e90ec26a":
            raise ValueError("Postcode/NIS relation differs from reviewed candidate")
        if nis6[1].get("canonical_reference_sha256")!="d85552dc2eab32aecaeb577bf29406c89754cc4efb29e53beb343d8a31d75340" or nis6[1].get("boundary_change_rows_excluded")!=18 or not nis6[0]:
            raise ValueError("NIS6 relation differs from reviewed candidate")
        if after["operator_entity_resolution"]!={"unique_candidate_municipality":211680,"has_unresolved_row":5319} or after["smiley_entity_resolution"]!={"unique_candidate_municipality":3402,"has_unresolved_row":69}:
            raise ValueError("Improvement differs from independently validated candidate")
        if after["reference_date"]!=before["reference_date"] or after["extraction_date_evidence"]!=before["extraction_date_evidence"]:
            raise ValueError("Extraction dates differ")
        promote=runpy.run_path(str(ROOT/"scripts/promote-favv-municipalities.py"))["promote"]
        relationship=json.loads((ROOT/"public/relationships/favv-2026-12-07.json").read_bytes())
        report={"audit_version":1,"audited_at":FAVV["utcnow"](),"source_terms":FAVV["SOURCE"],"files":proof,
                "geography_source":{**gp,**geo_coverage},"refnis_reference":snapshot["refnis_reference"],
                **{k:v for k,v in after.items() if k not in ("pap_counts","authorisation_category_counts")}}
        report["locality_reference"]=snapshot["locality_reference"]
        report["additional_locality_references"]=[
            {"kind":"french_rsz_annex","publisher":"RSZ/ONSS","edition":"2025/2",**frproof,
             "reuse_terms_url":snapshot["locality_reference"]["reuse_terms_url"],"index_coverage":source_indices[2][1],
             "note":"French locality and parent fields are read from the actual official XML, not inferred translations. Exact byte hash pinned."},
            {"kind":"official_nis6_subdivisions","publisher":"Statbel via Brussels Open Data","edition":"2025-01-01",
             **nis6_proof,"index_coverage":nis6[1],
             "licence_url":snapshot["geography_source"]["licence_url"],"attribution":"City of Brussels/Data Management; Statbel",
             "note":"18 explicit municipal boundary-change classifications excluded from name matching. NIS6 parent code is explicit; postcode is corroborated at municipality, not subdivision, level."}]
        report["previous_snapshot"]={"version":snapshot["version"],"report_sha256":snapshot["report_sha256"],
                                     "coverage":snapshot["coverage"],"all_municipality_aggregates_reproduced":True,
                                     "historical_row_identity_proven":False}
        report["note"]="Candidate municipal geography: exact names, explicit parent codes, crosswalk and province. A changed mutable export is recorded with its actual byte hash and canonical relation hash; the previous aggregate snapshot is reproduced, not asserted byte-identical."
        result=promote(report,relationship,places)
        raw_report=json.dumps(report,sort_keys=True,ensure_ascii=False,separators=(",",":")).encode()
        result.update(version=3,report_sha256=hashlib.sha256(raw_report).hexdigest(),
                      validation_run="https://github.com/vecture-be/belgium-data-desk/actions/runs/"+os.environ["GITHUB_RUN_ID"],
                      locality_reference=report["locality_reference"],
                      additional_locality_references=report["additional_locality_references"],
                      baseline_coverage=snapshot["baseline_coverage"],previous_snapshot=report["previous_snapshot"],
                      processing="Vecture BV: exact municipality/merger names or RSZ locality names with validity, or official NIS6 subdivision labels with explicit current parent. All matches require postcode/NIS and province corroboration, no conflicting locality keys, and one municipality across all rows of a raw identifier. NIS6 does not establish an exact subdivision postal boundary. Not address/CBE identity.")
        result["geography_source"].update(semantic_mapping_sha256=gp["semantic_mapping_sha256"],
                                          prior_sha256=gp["prior_sha256"],byte_identity=gp["byte_identity"])
        out=ROOT/".cache/favv-locality-v3"
        out.mkdir(parents=True,exist_ok=True)
        (out/"report.json").write_bytes(raw_report)
        (out/"snapshot.json").write_text(json.dumps(result,sort_keys=True,ensure_ascii=False,separators=(",",":"))+"\n",encoding="utf8")
        print("FAVV_LOCALITY_V3_SNAPSHOT="+json.dumps(result,sort_keys=True,ensure_ascii=False,separators=(",",":")))
        # No source labels, addresses or identifiers leave the runner.
        print("FAVV_LOCALITY_GAPS="+json.dumps({"reference_date":before["reference_date"],"french_schema_supported":fr is not None,
            "source_indices":[x[1] for x in source_indices],"nis6_provenance":nis6_proof,"crosswalk_provenance":gp,"french_provenance":frproof,"combined_keys":len(combined),"blocked_keys":len(blocked),
            "before":{k:before[k] for k in keys},"after":{k:after[k] for k in keys},
            "municipalities_before":len(before["municipalities"]),"municipalities_after":len(after["municipalities"]),
            "note":"Candidate-only audit. RSZ labels require exact postcode, parent municipality, current NIS, province and validity checks; NIS6 uses an explicit parent code with postcode and province corroboration but not the exact postal boundary of a subdivision; conflicts block additional matches. No match of the reproduced baseline is altered. Different crosswalk bytes are explicitly recorded; aggregate reproduction does not establish identical historical row assignments."},ensure_ascii=False,separators=(",",":")))


if __name__=="__main__":
    import argparse
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--inspect-nis6",action="store_true")
    args=parser.parse_args()
    if args.inspect_nis6:
        inspect_nis6()
    else:
        main()
