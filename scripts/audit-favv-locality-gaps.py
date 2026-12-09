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
    mapping={"Postcodes":"Postcodes","Gemeente":"Gemeente","HoofdgemeentedeN":"HoofdgemeentedeN",
             "begin_geldigheid":"begin_geldigheid","einde_geldigheid":"einde_geldigheid","CODE_INS":"CODE_INS"}
    if any(set(k)-set(mapping) for k in shapes):
        return None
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
    print("FR_ANNEX_PROOF="+json.dumps(frproof))
    with tempfile.TemporaryDirectory(prefix="favv-locality-gaps-") as directory:
        paths={k:Path(directory)/(k+".csv") for k in FAVV["SPECS"]}
        proof={k:FAVV["download"](k,p) for k,p in paths.items()}
        if any(proof[k]["sha256"]!=snapshot["sources"][k]["sha256"] for k in paths):
            raise ValueError("FAVV bytes differ from baseline")
        geo=Path(directory)/"geo.csv"
        gp=GEO["download_geography"](geo)
        if gp["sha256"]!=snapshot["geography_source"]["sha256"]:
            raise ValueError("Postcode crosswalk differs")
        rows,_=FAVV["open_table"](geo,GEO["GEO_FIELDS"])
        bypc,_=GEO["crosswalk"](rows,places)
        def index(root, transform=norm):
            return L["locality_index"](root,bypc,places,mergers,REF,source_label=transform,include_blocked=True)
        original=index(nl)
        source_indices=[original,index(nl,base_label)]
        if fr is not None:
            source_indices.extend([index(fr),index(fr,base_label)])
        combined,blocked=combine(source_indices)
        baseline=L["enhanced_resolver"](GEO["resolver"](bypc,places,mergers),original[0],places)
        extra=L["enhanced_resolver"](baseline,combined,places)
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
        after=run(extra)
        keys=("operator_row_resolution","operator_entity_resolution","smiley_row_resolution","smiley_entity_resolution","smiley_operator_geo_overlap")
        # No source labels, addresses or identifiers leave the runner.
        print("FAVV_LOCALITY_GAPS="+json.dumps({"reference_date":before["reference_date"],"french_schema_supported":fr is not None,
            "source_indices":[x[1] for x in source_indices],"combined_keys":len(combined),"blocked_keys":len(blocked),
            "before":{k:before[k] for k in keys},"after":{k:after[k] for k in keys},
            "municipalities_before":len(before["municipalities"]),"municipalities_after":len(after["municipalities"]),
            "note":"Candidate-only audit. Additional official labels require exact postcode, parent municipality, current NIS, province and validity checks; conflicts block additional matches. No previous match is altered."},ensure_ascii=False,separators=(",",":")))


if __name__=="__main__":
    main()
