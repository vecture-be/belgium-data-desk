"""Codex documented source-native membership and relation evidence; no raw retention."""
import argparse
import importlib.util
import json
import re
from datetime import datetime, timezone
from pathlib import Path

SOURCE = "https://codex.opendata.api.vlaanderen.be"
spec = importlib.util.spec_from_file_location("source_audit", Path(__file__).with_name("audit-legislative-sources.py"))
audit = importlib.util.module_from_spec(spec)
spec.loader.exec_module(audit)
ROUTE = re.compile(r"/api/(?:WetgevingDocumentVersie/Artikel/[1-9][0-9]{0,15}|WetgevingDocumentVersie/[1-9][0-9]{0,15}|WetgevingArtikelVersie/[1-9][0-9]{0,15}/DocumentRelaties)")

def unique(pairs):
    out = {}
    for key, value in pairs:
        if key in out:
            raise ValueError("duplicate JSON key")
        out[key] = value
    return out

def reject_constant(_):
    raise ValueError("invalid JSON constant")

def read(path, transport=audit.read):
    if not ROUTE.fullmatch(path):
        raise ValueError("unexpected source route")
    raw, evidence = transport(SOURCE + path, "codex.opendata.api.vlaanderen.be")
    if evidence["url"] != SOURCE + path or evidence["contentType"].split(";")[0].strip().lower() not in ("application/json", "application/hal+json"):
        raise ValueError("unexpected response locator or media")
    data = json.loads(raw.decode("utf-8", errors="strict"), object_pairs_hook=unique, parse_constant=reject_constant)
    return data, {**evidence, "observedAt": datetime.now(timezone.utc).isoformat()}

def positive(value):
    return type(value) is int and 0 < value < 10**16

def list_rows(data):
    if not isinstance(data, dict) or type(data.get("TotaalAantal")) is not int or not isinstance(data.get("ResultatenLijst"), list):
        raise ValueError("unverified list envelope")
    rows = data["ResultatenLijst"]
    if data["TotaalAantal"] != len(rows) or len(rows) > 500 or any(not isinstance(row, dict) for row in rows):
        raise ValueError("incomplete or excessive list")
    return rows

def shape(value):
    # No source text, names, document content or unknown values in logs.
    if isinstance(value, dict):
        out = {}
        for k, v in sorted(value.items()):
            item = {"type": type(v).__name__}
            if isinstance(v, list):
                item["count"] = len(v)
                item["rowKeys"] = sorted({key for row in v[:3] if isinstance(row, dict) for key in row})
            elif isinstance(v, dict):
                item["keys"] = sorted(v)
            elif k in {"Id", "WetgevingDocumentId", "WetgevingArtikelId", "WetgevingDocumentVersieId", "TotaalAantal"} and positive(v):
                item["nativeNumericValue"] = v
            out[k] = item
        return out
    if isinstance(value, list):
        return {"type":"list", "count":len(value),"firstRow":shape(value[0]) if value else None}
    return {"type":type(value).__name__}

def inspect(articles, version, reader=read):
    report = {"coverage":"explicit_controls_only","legalForce":"not_established","memberships":[]}
    for article in articles:
        if not positive(article):
            raise ValueError("invalid article")
        data, ev = reader("/api/WetgevingDocumentVersie/Artikel/" + str(article))
        rows = list_rows(data)
        ids = [row.get("Id") for row in rows]
        if any(not positive(x) for x in ids) or len(ids) != len(set(ids)):
            raise ValueError("invalid or duplicate document-version IDs")
        if any(row.get("WetgevingArtikelId") not in (None,article) for row in rows):
            raise ValueError("mismatched article ID")
        report["memberships"].append({"articleId":article,"evidence":ev,"count":len(rows),"firstRows":[shape(row) for row in rows[:2]],"documentVersionIds":ids})
    ids = list(dict.fromkeys(x for entry in report["memberships"] for x in entry["documentVersionIds"]))
    report["detailShapes"] = []
    for native in ids[:3]:
        data, ev = reader("/api/WetgevingDocumentVersie/" + str(native))
        report["detailShapes"].append({"requestedId":native,"evidence":ev,"shape":shape(data)})
    if positive(version):
        data, ev = reader("/api/WetgevingArtikelVersie/" + str(version) + "/DocumentRelaties")
        report["relationShape"] = {"requestedVersion":version,"evidence":ev,"shape":shape(data)}
        if isinstance(data, dict) and isinstance(data.get("ResultatenLijst"), list):
            report["relationShape"]["firstRows"] = [shape(row) for row in data["ResultatenLijst"][:3]]
    return report

if __name__ == "__main__":
    p=argparse.ArgumentParser()
    p.add_argument("--article", type=int, action="append", required=True)
    p.add_argument("--version", type=int)
    args=p.parse_args()
    if len(args.article)>3 or len(set(args.article))!=len(args.article): raise SystemExit("bounded distinct controls required")
    print(json.dumps(inspect(args.article,args.version),ensure_ascii=False))
