#!/usr/bin/env python3
"""Compare baseline and independently corroborated locality resolution.

RSZ 2024/3 is historical evidence, never a sole source for current geography.
No raw FAVV identifiers or location labels are emitted.
"""
import json
import hashlib
import os
import re
import runpy
import tempfile
from collections import Counter, defaultdict
from datetime import date, datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
GEO = runpy.run_path(str(ROOT / "scripts/audit-favv-geography.py"))
RSZ = runpy.run_path(str(ROOT / "scripts/audit-rsz-locality-reference.py"))
FAVV = GEO["FAVV"]
norm = GEO["norm"]
REF = date(2026, 12, 7)


def locality_index(root, by_postcode, places, mergers, reference_date, *, source_label=norm, include_blocked=False):
    """A conflicting or incomplete annex row blocks that exact locality key."""
    candidates = defaultdict(set)
    stats = Counter()
    expected = {"Postcodes", "Gemeente", "HoofdgemeentedeN", "begin_geldigheid", "einde_geldigheid", "CODE_INS"}
    for node in root:
        if node.tag != "ann23" or any(len(c) for c in node):
            raise ValueError("Unexpected reference structure")
        row = {c.tag: (c.text or "").strip() for c in node}
        if len(row) != len(node) or set(row) - expected or not {"Postcodes", "Gemeente", "begin_geldigheid", "einde_geldigheid"} <= set(row):
            raise ValueError("Unknown annex record shape")
        first = datetime.strptime(row["begin_geldigheid"], "%d/%m/%Y").date()
        last = datetime.strptime(row["einde_geldigheid"], "%d/%m/%Y").date()
        if first > last:
            raise ValueError("Reversed validity interval")
        if not first <= reference_date <= last:
            stats["outside_validity"] += 1
            continue
        pc, locality = row["Postcodes"], source_label(row["Gemeente"])
        if not re.fullmatch(r"\d{4}", pc) or not locality:
            stats["invalid_locality_key"] += 1
            continue
        key = (pc, locality)
        source_code = row.get("CODE_INS")
        parent = norm(row.get("HoofdgemeentedeN", ""))
        target = source_code
        if source_code in mergers:
            merger = mergers[source_code]
            target = merger.get("to")
            parents = GEO["names"](merger) | GEO["names"](places.get(target, {}))
        else:
            parents = GEO["names"](places.get(target, {}))
        if target not in places or target not in by_postcode.get(pc, set()) or not parent or parent not in parents:
            candidates[key].add(None)
            stats["unconfirmed_current_crosswalk_or_parent"] += 1
            continue
        candidates[key].add(target)
        stats["corroborated_reference_rows"] += 1
    valid = {k: next(iter(v)) for k, v in candidates.items() if len(v) == 1 and None not in v}
    stats["unique_corroborated_locality_keys"] = len(valid)
    stats["blocked_locality_keys"] = len(candidates) - len(valid)
    return (valid, dict(stats), set(candidates)-set(valid)) if include_blocked else (valid, dict(stats))


def enhanced_resolver(baseline, aliases, places):
    provinces = {nis: GEO["province_names"](p) for nis,p in places.items()}
    def resolve(pc, locality, province):
        nis, status = baseline(pc, locality, province)
        if status != "municipality_name_not_confirmed":
            return nis, status
        target = aliases.get((pc.strip(), norm(locality)))
        if target and norm(province) in provinces[target]:
            return target, "historical_locality_corroborated_by_current_crosswalk"
        return None, status
    return resolve


def self_test():
    from xml.etree.ElementTree import fromstring
    places = {"11111": {"nl":"A","fr":"A","prov_nl":"Provincie X"}, "22222":{"nl":"B","fr":"B","prov_nl":"Provincie X"}}
    pc = {"1000":{"11111","22222"}}
    def row(local, code, parent, end="31/12/9999"):
        return f"<ann23><Postcodes>1000</Postcodes><Gemeente>{local}</Gemeente><HoofdgemeentedeN>{parent}</HoofdgemeentedeN><begin_geldigheid>01/01/1900</begin_geldigheid><einde_geldigheid>{end}</einde_geldigheid><CODE_INS>{code}</CODE_INS></ann23>"
    root = fromstring("<List>"+row("Village","11111","A")+row("Conflict","11111","A")+row("Conflict","22222","B")+row("Unknown","11111","A")+row("Unknown","99999","A")+row("Old","11111","A","31/12/2020")+"</List>")
    aliases, stats = locality_index(root, pc, places, {}, REF)
    assert aliases == {("1000","village"):"11111"}
    resolve = enhanced_resolver(GEO["resolver"](pc,places,{}), aliases, places)
    assert resolve("1000","Village","X")[0] == "11111"
    assert resolve("1000","Village","Y")[0] is None
    assert resolve("1000","Conflict","X")[0] is None
    assert resolve("1000","B","X") == ("22222","current_name")


def main():
    self_test()
    reference_bytes = (ROOT/"public/statbel/places-v1.json").read_bytes()
    reference = json.loads(reference_bytes)
    previous = json.loads((ROOT/"public/relationships/favv-municipalities-2026-12-07.json").read_bytes())
    promotion = runpy.run_path(str(ROOT/"scripts/promote-favv-municipalities.py"))
    places = reference["places"]
    mergers = reference["meta"]["mergers_2025"]
    with tempfile.TemporaryDirectory(prefix="favv-localities-") as directory:
        paths = {k: Path(directory)/(k+".csv") for k in FAVV["SPECS"]}
        geo = Path(directory)/"geo.csv"
        proof = {k:FAVV["download"](k,p) for k,p in paths.items()}
        geo_proof = GEO["download_geography"](geo)
        rows,_ = FAVV["open_table"](geo,GEO["GEO_FIELDS"])
        by_pc, coverage = GEO["crosswalk"](rows,places)
        root, rsz_proof = RSZ["load"]()
        if rsz_proof["sha256"] != "186bbf6975df08cfc71f2dddc3d98cac4e1da23b63181640c148a2422fe835e0":
            raise ValueError("Annex bytes differ from reviewed reference")
        if geo_proof["sha256"] != previous["geography_source"]["sha256"]:
            raise ValueError("Crosswalk differs from previous snapshot")
        if hashlib.sha256(reference_bytes).hexdigest() != previous["refnis_reference"]["sha256"]:
            raise ValueError("REFNIS reference differs from previous snapshot")
        aliases, alias_stats = locality_index(root,by_pc,places,mergers,REF)
        baseline = GEO["resolver"](by_pc,places,mergers)
        candidate = enhanced_resolver(baseline,aliases,places)
        def enhanced(pc, label, province):
            before = baseline(pc,label,province)
            after = candidate(pc,label,province)
            if before[0] is not None and before != after:
                raise ValueError("Previously resolved row changed")
            return after
        def run(resolve):
            tables = {k:FAVV["open_table"](p,FAVV["SPECS"][k][1])[0] for k,p in paths.items()}
            return GEO["summarise"](tables["operators"],tables["smiley"],tables["pap"],resolve)
        a,b = run(baseline),run(enhanced)
        if a["reference_date"] != REF.isoformat() or b["reference_date"] != REF.isoformat():
            raise ValueError("Annex validity selection does not match actual extraction date")
        for k in ("distinct_raw_operator_ids","activity_rows_for_resolved_operator_ids","distinct_raw_organisation_ids","distinct_raw_smiley_ids"):
            for nis, values in a["municipalities"].items():
                if b["municipalities"].get(nis,{}).get(k,0)<values.get(k,0):
                    raise ValueError("Enhanced matching lost baseline counts")
        fields=("reference_date","operator_row_resolution","operator_entity_resolution","smiley_row_resolution","smiley_entity_resolution","smiley_operator_geo_overlap")
        out={"status":"candidate_comparison_only","reference_date":REF.isoformat(),"sources":proof,"crosswalk":{**geo_proof,**coverage},"annex":{**rsz_proof,"edition":"2024/3",**alias_stats},"baseline":{k:a[k] for k in fields},"enhanced":{k:b[k] for k in fields},"municipality_count_before":len(a["municipalities"]),"municipality_count_after":len(b["municipalities"]),"note":"Historical annex locality names corroborated by current postcode/NIS crosswalk, parent municipality, province, explicit validity and documented mergers. Not a proof of current address-level identity. Reuse and newer annex editions still need review."}
        print("FAVV_LOCALITY_COMPARISON="+json.dumps(out,ensure_ascii=False,separators=(",",":")))
        # Reproduce every baseline municipality count before accepting a new edition.
        fields = promotion["FIELDS"]
        for nis, old in previous["municipalities"].items():
            actual = [a["municipalities"].get(nis,{}).get(k) for k in fields]
            if actual[0] is None:
                actual[2] = None
            if old != actual:
                raise ValueError("Baseline municipality counts changed")
        if len(a["municipalities"]) != len(previous["municipalities"]):
            raise ValueError("Baseline municipality membership changed")
        relationship = json.loads((ROOT/"public/relationships/favv-2026-12-07.json").read_bytes())
        report = {"audit_version":1,"audited_at":FAVV["utcnow"](),"source_terms":FAVV["SOURCE"],
                  "files":proof,"geography_source":out["crosswalk"],
                  "refnis_reference":previous["refnis_reference"],**b}
        for k in ("pap_counts","authorisation_category_counts"):
            report.pop(k,None)
        report["annex"] = {**out["annex"],"publisher":"RSZ/ONSS (DmfA structured annex 23)",
                           "published_on":"2024-08-29",
                           "reuse_terms_url":"https://www.socialsecurity.be/site_nl/general/open-data.htm",
                           "reuse_basis":"Public portal reuse terms permit commercial and scientific reuse unless otherwise stated; no specific restriction identified on the annex page."}
        report["baseline_coverage"] = previous["coverage"]
        report["note"] = out["note"]
        snapshot = promotion["promote"](report,relationship,places)
        report_bytes=json.dumps(report,sort_keys=True,ensure_ascii=False,separators=(",",":")).encode()
        snapshot.update(version=2, report_sha256=hashlib.sha256(report_bytes).hexdigest(),
                        validation_run="https://github.com/vecture-be/belgium-data-desk/actions/runs/"+os.environ["GITHUB_RUN_ID"],
                        locality_reference=report["annex"], baseline_coverage=previous["coverage"],
                        processing="Vecture BV: exact current/merger municipality matches or 2024 RSZ locality labels corroborated by current postcode/NIS crosswalk, parent municipality, province, validity interval and documented mergers; unanimous location across all rows of each raw identifier. Historical labels are not proof of current address or CBE identity.")
        dest=ROOT/".cache/favv-locality"
        dest.mkdir(parents=True,exist_ok=True)
        (dest/"snapshot.json").write_text(json.dumps(snapshot,ensure_ascii=False,separators=(",",":"),sort_keys=True)+"\n",encoding="utf8")
        (dest/"report.json").write_bytes(report_bytes)
        print("FAVV_LOCALITY_SNAPSHOT="+json.dumps(snapshot,ensure_ascii=False,separators=(",",":"),sort_keys=True))


if __name__=="__main__":
    main()
