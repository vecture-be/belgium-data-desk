"""Codex documented source-native membership and relation evidence; no raw retention."""
import argparse
import importlib.util
import json
import re
import urllib.error
from datetime import datetime, timezone
from pathlib import Path

SOURCE = "https://codex.opendata.api.vlaanderen.be"
spec = importlib.util.spec_from_file_location("source_audit", Path(__file__).with_name("audit-legislative-sources.py"))
audit = importlib.util.module_from_spec(spec)
spec.loader.exec_module(audit)
ROUTE = re.compile(r"/api/(?:WetgevingDocumentVersie/Artikel/[1-9][0-9]{0,15}|WetgevingDocumentVersie/[1-9][0-9]{0,15}|WetgevingDocument/[1-9][0-9]{0,15}|WetgevingArtikelVersie/[1-9][0-9]{0,15}/DocumentRelaties)")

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

DATE_FIELDS = ("StartDatum","EindDatum","StartDatumConditie","EindDatumConditie")

def version_projection(row):
    if not isinstance(row, dict) or not positive(row.get("Id")) or not positive(row.get("WetgevingDocumentId")):
        raise ValueError("invalid distinct document/version identity")
    dates = {}
    for key in DATE_FIELDS:
        if key not in row:
            raise ValueError("missing source date field")
        value = row[key]
        if value is not None and (not isinstance(value, str) or not re.fullmatch(r"[A-Za-z0-9:.+_-]{1,100}", value)):
            raise ValueError("unexpected source date representation")
        dates[key] = value
    return {"documentVersionId":row["Id"],"documentId":row["WetgevingDocumentId"],"sourceDates":dates}

def native_claim(article, listed, list_evidence, detail, detail_evidence):
    row = version_projection(listed)
    state = "unresolved"
    if detail is not None:
        try:
            state = "target_corroborated" if row == version_projection(detail) else "contradicted"
        except ValueError:
            state = "contradicted"
    # The detail corroborates target identity/dates, not the membership assertion
    # itself; that assertion comes only from the article-scoped publisher list.
    return {"articleId":"be:flemish-codex:article:"+str(article),
            "documentVersionId":"be:flemish-codex:document-version:"+str(row["documentVersionId"]),
            "documentId":"be:flemish-codex:document:"+str(row["documentId"]),
            "relation":"publisher_lists_article_in_document_version",
            "state":state,"sourceDates":row["sourceDates"],
            "evidence":{"membershipList":list_evidence,"targetDetail":detail_evidence},
            "legalForce":"not_established","dateMembership":"not_established"}

def relation_projection(version, row, position, evidence):
    if not isinstance(row, dict) or not all(positive(row.get(k)) for k in ("Id","WetgevingDocumentId","RelatieTypeId")):
        raise ValueError("invalid native relation identity")
    label = row.get("RelatieType")
    if not isinstance(label, str) or not 1 <= len(label) <= 120 or label.strip() != label or any(ord(c)<32 or ord(c)==127 for c in label):
        raise ValueError("invalid publisher relation label")
    dates = {}
    for key in ("Datum","BSDatum"):
        value = row.get(key)
        if value is not None and (not isinstance(value,str) or not re.fullmatch(r"[0-9T:Z.+-]{1,60}",value)):
            raise ValueError("unexpected source relation date")
        dates[key] = value
    page = row.get("BSPagina")
    if page is not None and (type(page) is not int or page < 0):
        raise ValueError("invalid publisher page")
    return {"articleVersionId":"be:flemish-codex:article-version:"+str(version),
            "nativeRelationId":row["Id"],"targetDocumentId":"be:flemish-codex:document:"+str(row["WetgevingDocumentId"]),
            "nativeTypeId":row["RelatieTypeId"],"publisherRelationLabel":label,
            "sourceDates":dates,"publisherGazettePage":page,"sourcePosition":position,
            "evidence":{"relationList":evidence},"state":"publisher_asserted",
            "legalForce":"not_established","officialGazetteVerified":False}

def corroborate_relation(claim, target, evidence):
    out = {**claim,"evidence":{**claim["evidence"],"targetDetail":evidence}}
    expected = int(claim["targetDocumentId"].rsplit(":",1)[1])
    if not isinstance(target,dict) or not positive(target.get("Id")) or target["Id"] != expected:
        out["state"]="target_contradicted"
        return out
    checks = {}
    for key,value in {**claim["sourceDates"],"BSPagina":claim["publisherGazettePage"]}.items():
        if key in target and value is not None and target[key] is not None:
            checks[key] = target[key] == value
    out["targetFieldAgreement"]=checks
    out["state"]="target_fields_conflict" if False in checks.values() else "target_identity_corroborated"
    return out

def inspect(articles, versions, reader=read):
    report = {"coverage":"explicit_controls_only","legalForce":"not_established","memberships":[],"claims":[]}
    listed = []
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
        for row in rows:
            version_projection(row)
            listed.append((article,row,ev))
        report["memberships"].append({"articleId":article,"evidence":ev,"count":len(rows),"firstRows":[shape(row) for row in rows[:2]],"documentVersionIds":ids})
    ids = list(dict.fromkeys(x for entry in report["memberships"] for x in entry["documentVersionIds"]))
    report["detailShapes"] = []
    details = {}
    for native in ids[:3]:
        data, ev = reader("/api/WetgevingDocumentVersie/" + str(native))
        details[native] = (data,ev)
        report["detailShapes"].append({"requestedId":native,"evidence":ev,"shape":shape(data)})
    for article,row,ev in listed:
        detail, detail_ev = details.get(row["Id"],(None,None))
        report["claims"].append(native_claim(article,row,ev,detail,detail_ev))
    report["relationScopes"] = []
    report["documentRelations"] = []
    for version in versions or []:
        if not positive(version):
            raise ValueError("invalid article version")
        data, ev = reader("/api/WetgevingArtikelVersie/" + str(version) + "/DocumentRelaties")
        rows = list_rows(data)
        ids = [row.get("Id") for row in rows]
        if any(not positive(x) for x in ids) or len(ids) != len(set(ids)):
            raise ValueError("invalid or duplicate relation ID within version scope")
        report["documentRelations"].extend(relation_projection(version,row,i,ev) for i,row in enumerate(rows))
        report["relationScopes"].append({"requestedVersion":version,"evidence":ev,"reportedCount":len(rows),
            "state":"no_relations_in_supplied_list" if not rows else "publisher_assertions_observed",
            "firstRows":[shape(row) for row in rows[:3]],"legalForce":"not_established"})
    targets={}
    refused=False
    for target in list(dict.fromkeys(int(c["targetDocumentId"].rsplit(":",1)[1]) for c in report["documentRelations"]))[:5]:
        if refused: break
        try:
            targets[target]=reader("/api/WetgevingDocument/"+str(target))
        except urllib.error.HTTPError as error:
            targets[target]=(None,{"status":"unavailable","httpStatus":error.code})
            if error.code in (401,403,429): refused=True
        except (ValueError,OSError) as error:
            targets[target]=(None,{"status":"unavailable","errorType":type(error).__name__})
    for i,claim in enumerate(report["documentRelations"]):
        target=int(claim["targetDocumentId"].rsplit(":",1)[1])
        if target in targets:
            payload,ev=targets[target]
            if payload is not None:
                report["documentRelations"][i]=corroborate_relation(claim,payload,ev)
            else:
                claim["evidence"]["targetDetail"]=ev
    report["targetAccessStoppedOnRefusal"]=refused
    return report

if __name__ == "__main__":
    p=argparse.ArgumentParser()
    p.add_argument("--article", type=int, action="append", required=True)
    p.add_argument("--version", type=int, action="append")
    args=p.parse_args()
    if len(args.article)>3 or len(set(args.article))!=len(args.article) or len(args.version or [])>6 or len(set(args.version or []))!=len(args.version or []): raise SystemExit("bounded distinct controls required")
    print(json.dumps(inspect(args.article,args.version),ensure_ascii=False))
