#!/usr/bin/env python3
"""Full-file audit and candidate aggregate snapshot for four Fluvius exports.

No raw rows or identifiers leave the runner. Group by actual source labels, not
guessed municipality codes. Do not combine directions, gas labels, technologies
or snapshot months. Counts of source rows are not deduplicated installation counts.
"""
import argparse
import csv
import hashlib
import io
import json
import re
import tempfile
from collections import Counter, defaultdict
from datetime import datetime, timezone
from decimal import Decimal, InvalidOperation
from pathlib import Path
from urllib.request import Request, urlopen

BASE = "https://opendata.fluvius.be"
LICENCE = BASE + "/p/licentieopendatafluvius/"
MAX_BYTES = 128 * 1024 * 1024
SPECS = {
    "charging": {
        "slug": "1_21-aangemelde-oplaadpunten-voor-ev",
        "id": "harvest:fluvius:1_21-aangemelde-oplaadpunten-voor-ev",
        "keys": ("jaartal_indienstname", "postcode", "spanningsniveau_aansluiting"),
        "measures": {"vermogen_kva": "kVA"},
        "id_field": "counter",
        "note": "Rows in the known private charging-point register, grouped by commissioning year; not new notifications, public chargers, or complete historical stock."
    },
    "storage": {
        "slug": "1_22-energieopslagsystemen-gekoppeld-op-distributienet",
        "id": "curated:fluvius-storage-systems",
        "keys": ("maand_in_dienst", "postcode", "type_technologie", "spanningsniveau_aansluiting"),
        "measures": {"capaciteit_kwh": "kWh", "geinstalleerd_productievermogen_kva": "kVA"},
        "id_field": "unieke_order_id",
        "note": "Rows in the known storage register. Commissioning month is not notification month or a historical stock. Thuisbatterij is the publisher's <=25 kVA category, not proof of a residential household."
    },
    "street": {
        "slug": "1_03-verbruiksgegevens-op-straatniveau",
        "id": "curated:fluvius-consumption-street",
        "keys": ("verbruiksjaar", "hoofdgemeente", "energie", "richting"),
        "grain_extra": ("straat",),
        "measures": {"afname_kwh": "kWh", "injectie_kwh": "kWh"},
        "note": "Published street rows summed within exact year, main-municipality label, energy label and direction. No distinct access-point count, no combined direction total, no gas-label harmonisation, no boundary crosswalk or per-capita denominator."
    },
    "production": {
        "slug": "1_33-lp-open-data-fluvius",
        "id": "curated:fluvius-local-production-municipality",
        "keys": ("peildatum", "dnb", "hoofdgemeente", "technologie"),
        "measures": {"aantalinstallaties": "installations", "geinstalleerdvermogen_kva": "kVA"},
        "note": "Publisher's monthly installed stock by operator, main-municipality and technology; not output in kWh or a sum over months. Repeated source-grain keys are flagged, not silently deduplicated."
    }
}

def now():
    return datetime.now(timezone.utc).isoformat()

def source_url(spec):
    return BASE + "/explore/dataset/" + spec["slug"] + "/download/?format=csv"

def download(spec, path):
    url = source_url(spec)
    h, n = hashlib.sha256(), 0
    request = Request(url, headers={"Accept-Encoding": "identity", "User-Agent": "BelgiumDataDesk-Fluvius-audit/1.0"})
    with urlopen(request, timeout=90) as r, path.open("wb") as f:
        if r.status != 200 or r.headers.get("Content-Encoding", "identity") != "identity":
            raise ValueError("Not a full uncompressed HTTP 200 response")
        if not r.geturl().startswith(BASE + "/"):
            raise ValueError("Unexpected download host")
        declared = r.headers.get("Content-Length")
        if declared and int(declared) > MAX_BYTES:
            raise ValueError("Declared byte budget exceeded")
        while chunk := r.read(1024 * 1024):
            n += len(chunk)
            if n > MAX_BYTES:
                raise ValueError("Byte budget exceeded")
            h.update(chunk)
            f.write(chunk)
        if not n or declared and n != int(declared):
            raise ValueError("Empty or incomplete body")
        return {"url": url, "resolved_url": r.geturl(), "downloaded_at": now(), "bytes": n,
                "sha256": h.hexdigest(), "last_modified": r.headers.get("Last-Modified"), "etag": r.headers.get("ETag")}

def number(s, integer=False):
    # No locale guessing, NaN, infinity, sign changes or implicit zero.
    if not re.fullmatch(r"[+-]?[0-9]+(?:\.[0-9]+)?", s):
        return None
    try:
        n = Decimal(s)
    except InvalidOperation:
        return None
    if not n.is_finite() or n < 0 or integer and n != n.to_integral_value():
        return None
    return n

def valid_key(field, value):
    if not value:
        return False
    if field == "postcode":
        return bool(re.fullmatch(r"[1-9][0-9]{3}", value))
    if field in ("verbruiksjaar", "jaartal_indienstname"):
        return bool(re.fullmatch(r"(?:19|20)[0-9]{2}", value))
    if field in ("maand_in_dienst", "peildatum"):
        return bool(re.fullmatch(r"(?:19|20)[0-9]{2}-(?:0[1-9]|1[0-2])", value))
    return True

def aggregate(stream, spec):
    reader = csv.reader(stream, delimiter=";", strict=True)
    header = next(reader, [])
    fields = (*spec["keys"], *spec.get("grain_extra", ()), *spec["measures"])
    if spec.get("id_field"):
        fields += (spec["id_field"],)
    if len(set(header)) != len(header) or not set(fields).issubset(header):
        raise ValueError("Unexpected or duplicated CSV header")
    keys = spec["keys"]
    grain = (*keys, *spec.get("grain_extra", ()))
    measure_names = tuple(spec["measures"])
    groups, identifiers, grains = {}, Counter(), Counter()
    invalid_keys, invalid_measures = Counter(), Counter()
    key_values = {k: Counter() for k in keys}
    rows = 0
    for row in reader:
        if len(row) != len(header):
            raise ValueError("Malformed CSV record width")
        d = dict(zip(header, row))
        rows += 1
        k = tuple(d[x] for x in keys)
        g = groups.setdefault(k, {"rows": 0, "valid": [0]*len(measure_names), "sum": [Decimal(0)]*len(measure_names)})
        g["rows"] += 1
        for name, value in zip(keys, k):
            key_values[name][value] += 1
            if not valid_key(name, value):
                invalid_keys[name] += 1
        if spec.get("id_field"):
            # The publisher's generated IDs are only used to check duplicate
            # labels in these bytes, never longitudinally or for deduplication.
            identifiers[d[spec["id_field"]]] += 1
        else:
            grains[tuple(d[x] for x in grain)] += 1
        for i, name in enumerate(measure_names):
            n = number(d[name], integer=spec["measures"][name]=="installations")
            if n is None:
                invalid_measures[name] += 1
            else:
                g["sum"][i] += n
                g["valid"][i] += 1
    if not rows:
        raise ValueError("Empty CSV")
    # All groups partition the exact file rows, including missing labels.
    # Return known subtotal separately: a missing measure is never a zero.
    def measures(g):
        return {name: {"valid_rows": g["valid"][i],
                       "known_subtotal": str(g["sum"][i]) if g["valid"][i] else None,
                       "sum": str(g["sum"][i]) if g["valid"][i]==g["rows"] else None}
                for i, name in enumerate(measure_names)}
    partitions = [{"key": list(k), "rows": g["rows"],
                   "key_valid": all(valid_key(name,v) for name,v in zip(keys,k)),
                   "measures": measures(g)}
                  for k,g in sorted(groups.items())]
    assert sum(g["rows"] for g in partitions)==rows
    for i,name in enumerate(measure_names):
        assert sum(g["valid"][i] for g in groups.values())+invalid_measures[name]==rows
    return {"rows": rows, "columns": header, "group_columns": keys,
            "measure_units": spec["measures"], "groups": partitions,
            "missing_or_invalid_key_rows_by_column": dict(invalid_keys),
            "missing_or_invalid_measure_rows_by_column": dict(invalid_measures),
            "label_counts": {name: dict(sorted(values.items())) for name,values in key_values.items()},
            "source_id_evidence": {"field": spec["id_field"], "distinct_nonblank_raw_labels": len(identifiers)-int("" in identifiers),
                                   "blank_rows": identifiers[""], "duplicate_nonblank_label_rows": sum(n-1 for k,n in identifiers.items() if k)}
                                  if spec.get("id_field") else None,
            "source_grain_evidence": {"columns": grain, "distinct_keys": len(grains),
                                      "duplicate_key_rows": sum(n-1 for n in grains.values())}
                                     if not spec.get("id_field") else None}

def self_test():
    s = SPECS["charging"]
    f = io.StringIO("counter;jaartal_indienstname;postcode;vermogen_kva;spanningsniveau_aansluiting\n1;2024;9620;0;LS\n1;2024;9620;;LS\n2;2024;9620;7.4;LS\n3;2025;bad;NaN;LS\n")
    r = aggregate(f,s)
    assert r["rows"]==4 and r["source_id_evidence"]["duplicate_nonblank_label_rows"]==1
    g = r["groups"][0]
    assert g["measures"]["vermogen_kva"]=={"valid_rows":2,"known_subtotal":"7.4","sum":None}
    assert not r["groups"][1]["key_valid"]
    assert r["missing_or_invalid_measure_rows_by_column"]=={"vermogen_kva":2}
    p = SPECS["production"]
    f = io.StringIO("peildatum;dnb;hoofdgemeente;technologie;aantalinstallaties;geinstalleerdvermogen_kva\n2026-11;A;X;SUN;2;3.5\n2026-11;A;X;SUN;1;0\n2026-12;A;X;SUN;4;7\n")
    r = aggregate(f,p)
    assert len(r["groups"])==2 and r["source_grain_evidence"]["duplicate_key_rows"]==1
    assert r["groups"][0]["measures"]["aantalinstallaties"]["sum"]=="3"
    for bad in ("NaN","Infinity","-1","1,23","1e5",""):
        assert number(bad) is None
    assert number("0")==0 and number("1.5",integer=True) is None
    assert not valid_key("maand_in_dienst","2026-13")
    s = SPECS["street"]
    f = io.StringIO("verbruiksjaar;hoofdgemeente;energie;richting;straat;afname_kwh;injectie_kwh\n2024;X;Gas;Afname;S;1;0\n2024;X;Aardgas;Afname;S;2;0\n2024;X;Gas;Gecombineerd;S;3;4\n")
    assert len(aggregate(f,s)["groups"])==3
    try:
        aggregate(io.StringIO("counter;jaartal_indienstname;postcode;vermogen_kva;spanningsniveau_aansluiting\n1;2024;9620\n"),SPECS["charging"])
    except ValueError:
        pass
    else:
        raise AssertionError("Malformed row accepted")
    print("Fluvius aggregation regression cases passed")

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--self-test", action="store_true")
    parser.add_argument("--out", default=".cache/fluvius-audit/report.json")
    args = parser.parse_args()
    if args.self_test:
        self_test()
        return
    report = {"audit_version":1, "audited_at":now(), "publisher":"Fluvius",
              "licence_url":LICENCE, "datasets":{},
              "note":"Candidate aggregate evidence, not a public analytical contract. Same URL may serve different bytes. Sum fields are exact decimal strings; missing measures and absent groups are not zero."}
    with tempfile.TemporaryDirectory() as d:
        for name,spec in SPECS.items():
            path = Path(d)/f"{name}.csv"
            provenance = download(spec,path)
            with path.open(encoding="utf-8-sig",newline="") as stream:
                stats = aggregate(stream,spec)
            report["datasets"][name] = {"dataset_id":spec["id"], "source":provenance,
                                         "note":spec["note"], **stats}
            print(json.dumps({"dataset":name,"rows":stats["rows"],"groups":len(stats["groups"]),
                              "invalid_keys":stats["missing_or_invalid_key_rows_by_column"],
                              "invalid_measures":stats["missing_or_invalid_measure_rows_by_column"],
                              "id_evidence":stats["source_id_evidence"],
                              "grain_evidence":stats["source_grain_evidence"],
                              "sha256":provenance["sha256"]},ensure_ascii=False),flush=True)
    out = Path(args.out)
    out.parent.mkdir(parents=True,exist_ok=True)
    out.write_text(json.dumps(report,ensure_ascii=False,separators=(",",":"))+"\n",encoding="utf-8")

if __name__=="__main__":
    main()
