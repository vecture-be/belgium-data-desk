"""Bounded read-only source probes; metadata evidence, no corpus or deployment."""
import hashlib
import json
import re
import urllib.request
import urllib.parse
import xml.etree.ElementTree as ET
from chamber_dossier import dossier_evidence

MAX_BYTES = 2 * 1024 * 1024
CODEX = "https://codex.opendata.api.vlaanderen.be"
CHAMBER = "https://www.dekamer.be"


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def read(url, allowed_origin):
    """Fixed source, no cross-origin redirects, bounded bytes and timeout."""
    opener = urllib.request.build_opener(NoRedirect())
    for _ in range(3):
        p = urllib.parse.urlsplit(url)
        if p.scheme != "https" or p.netloc != allowed_origin:
            raise ValueError("unexpected source origin")
        req = urllib.request.Request(url, headers={"Accept": "*/*", "User-Agent": "BelgiumDataDesk-source-audit/1.0"})
        try:
            with opener.open(req, timeout=15) as response:
                if response.status != 200:
                    raise ValueError("not a complete response")
                body = response.read(MAX_BYTES + 1)
                if not body or len(body) > MAX_BYTES:
                    raise ValueError("empty or oversized response")
                return body, {"url": url, "bytes": len(body), "sha256": hashlib.sha256(body).hexdigest(),
                              "contentType": response.headers.get("Content-Type")}
        except urllib.error.HTTPError as error:
            if error.code not in (301, 302, 303, 307, 308) or not error.headers.get("Location"):
                raise
            url = urllib.parse.urljoin(url, error.headers["Location"])
    raise ValueError("redirect limit")


def local(tag):
    return tag.rsplit("}", 1)[-1]


def xml_shape(body):
    # Reject DTD/entity declarations before parsing, including UTF-16/NUL input.
    if b"\x00" in body or re.search(br"<!\s*(?:DOCTYPE|ENTITY)\b", body, re.I):
        raise ValueError("unsupported XML declarations")
    root = ET.fromstring(body)
    if local(root.tag).lower() == "html":
        raise ValueError("HTML instead of dossier XML")
    counts = {}
    examples = {}
    # Report short scalar values only for procedural/identifier/date fields;
    # never log arbitrary full text, contact data, names or entire XML.
    def walk(node, path="", depth=0):
        if depth > 16:
            raise ValueError("XML nesting exceeds budget")
        path += "/" + local(node.tag)
        counts[path] = counts.get(path, 0) + 1
        if not len(node) and re.search(r"date|datum|status|statut|etat|staat|nummer|numero|type|phase|stade|vote|stemming|decision|beslissing|adopt|publication|publicatie|numac|id$", local(node.tag), re.I):
            value = (node.text or "").strip()
            if value and len(value) <= 120 and len(examples.setdefault(path, [])) < 8 and value not in examples[path]:
                examples[path].append(value)
        for child in node:
            walk(child, path, depth + 1)
    walk(root)
    return {"root": local(root.tag), "paths": counts, "scalarExamples": examples}


def json_shape(value, depth=0):
    if depth > 4:
        return type(value).__name__
    if isinstance(value, list):
        return {"length": len(value), "first": json_shape(value[0], depth+1) if value else None}
    if isinstance(value, dict):
        return {key: json_shape(item, depth+1) for key, item in value.items()}
    return type(value).__name__


DATE_FIELDS = ("StartDatum", "EindDatum", "StartDatumConditie", "EindDatumConditie")
MAX_DETAILS = 6


def version_metadata(value):
    """Preserve null vs absent dates; never echo article text."""
    if not isinstance(value, dict):
        return {}
    result = {}
    for key in ("Id", "WetgevingArtikelId", *DATE_FIELDS):
        if key in value:
            item = value[key]
            if item is None or (type(item) in (str, int) and len(str(item)) <= 100):
                result[key] = item
    for key, item in value.items():
        if isinstance(item, str) and re.search(r"tekst|inhoud|text", key, re.I):
            result[key] = {"characters": len(item), "sha256": hashlib.sha256(item.encode()).hexdigest()}
    return result


def codex_version_list(value):
    """Observed publisher envelope; distinguish partial lists from empty lists."""
    if not isinstance(value, dict):
        raise ValueError("unexpected version-list envelope")
    total = value.get("TotaalAantal")
    rows = value.get("ResultatenLijst")
    if type(total) is not int or total < 0 or not isinstance(rows, list) or len(rows) > total:
        raise ValueError("invalid version-list count or shape")
    ids = set()
    for row in rows:
        if not isinstance(row, dict) or type(row.get("Id")) is not int or row["Id"] <= 0 or row["Id"] in ids:
            raise ValueError("invalid or duplicate version identity")
        ids.add(row["Id"])
    return total, rows


def detail_agreement(row, detail, article):
    if not isinstance(detail, dict) or type(detail.get("Id")) is not int or detail["Id"] != row["Id"]:
        raise ValueError("version detail identity mismatch")
    article_id = detail.get("WetgevingArtikelId")
    if article_id is not None and (type(article_id) is not int or article_id != article):
        raise ValueError("version detail article identity mismatch")
    shared = [key for key in DATE_FIELDS if key in row and key in detail]
    return {"articleIdentity": "matched" if article_id is not None else "not_declared",
            "comparedFields": shared,
            "differentFields": [key for key in shared if row[key] != detail[key]]}


def probe_chamber():
    errors = []
    for path in ("/flwb/xml/56/56K1580.xml", "/doc/flwb/xml/56/56K1580.xml"):
        try:
            body, evidence = read(CHAMBER + path, "www.dekamer.be")
            return {"status": "observed", **evidence, **xml_shape(body),
                    "dossierEvidence": dossier_evidence(body, "56K1580")}
        except (OSError, ValueError, ET.ParseError) as error:
            errors.append({"path": path, "error": str(error)[:200]})
    return {"status": "unavailable", "attempts": errors}


def probe_codex(article, read_source=read):
    path = "/api/WetgevingArtikel/" + str(article) + "/Versies"
    try:
        body, evidence = read_source(CODEX + path, "codex.opendata.api.vlaanderen.be")
        value = json.loads(body)
        total, rows = codex_version_list(value)
        details = []
        for row in rows[:MAX_DETAILS]:
            version = row["Id"]
            try:
                raw, ev = read_source(CODEX + "/api/WetgevingArtikelVersie/" + str(version), "codex.opendata.api.vlaanderen.be")
                detail = json.loads(raw)
                agreement = detail_agreement(row, detail, article)
                details.append({"status": "observed", "id": version, **ev, "shape": json_shape(detail),
                                "metadata": version_metadata(detail), "agreement": agreement})
            except (OSError, ValueError) as error:
                details.append({"status": "unavailable", "id": version, "error": str(error)[:200]})
        observed = sum(d["status"] == "observed" for d in details)
        return {"status": "observed", **evidence, "shape": json_shape(value),
                "coverage": {"reportedTotal": total, "listed": len(rows),
                             "listCountMatched": total == len(rows), "detailBudget": MAX_DETAILS,
                             "detailAttempts": len(details), "detailObserved": observed,
                             "allReportedDetailsObserved": total == len(rows) == observed},
                "versions": [version_metadata(r) for r in rows[:20]], "details": details}
    except (OSError, ValueError) as error:
        return {"status": "unavailable", "path": path, "error": str(error)[:200]}


def self_test():
    """Offline replay of the observed envelope shape and explicit failure modes."""
    def check(condition):
        if not condition:
            raise AssertionError("Codex source probe regression")

    row = {"Id": 10, "StartDatum": "2020-01-01", "EindDatum": None,
           "StartDatumConditie": "SpecifiedDate", "EindDatumConditie": "Unspecified"}
    envelope = {"TotaalAantal": 2, "ResultatenLijst": [row]}
    def fake_read(url, origin):
        check(origin == "codex.opendata.api.vlaanderen.be")
        value = envelope if url.endswith("/Versies") else {**row, "WetgevingArtikelId": 1, "Tekst": "synthetic"}
        return json.dumps(value).encode(), {"url": url}

    report = probe_codex(1, fake_read)
    check(report["coverage"]["detailObserved"] == 1 and not report["coverage"]["allReportedDetailsObserved"])
    check(report["versions"][0]["EindDatum"] is None and report["details"][0]["agreement"]["differentFields"] == [])
    check("sha256" in report["details"][0]["metadata"]["Tekst"])
    envelope["TotaalAantal"] = 1
    check(probe_codex(1, fake_read)["coverage"]["allReportedDetailsObserved"])
    envelope["ResultatenLijst"] = [row, row]
    envelope["TotaalAantal"] = 2
    check(probe_codex(1, fake_read)["status"] == "unavailable")
    envelope["ResultatenLijst"] = [row]
    envelope["TotaalAantal"] = 1
    def wrong_detail(url, origin):
        return fake_read(url, origin) if url.endswith("/Versies") else (b'{"Id":11}', {"url":url})
    check(probe_codex(1, wrong_detail)["coverage"]["detailObserved"] == 0)
    check(detail_agreement(row, {**row, "EindDatum": "2026-01-01"}, 1)["differentFields"] == ["EindDatum"])


if __name__ == "__main__":
    self_test()
    print(json.dumps({"chamber": probe_chamber(),
                      "codex": {str(a): probe_codex(a) for a in (1327027, 1370373, 1249379)}},
                     ensure_ascii=False, indent=2))
