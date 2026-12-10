"""Bounded read-only source probes; metadata evidence, no corpus or deployment."""
import hashlib
import json
import re
import urllib.request
import urllib.parse
import xml.etree.ElementTree as ET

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


def version_metadata(value):
    """Do not echo article text; report only IDs, date conditions and text hashes."""
    if not isinstance(value, dict):
        return {}
    result = {}
    for key, item in value.items():
        if isinstance(item, (str, int)) and re.search(r"^(id|.*id|startdatum.*|einddatum.*|datum.*)$", key, re.I) and len(str(item)) <= 100:
            result[key] = item
        if isinstance(item, str) and re.search(r"tekst|inhoud|text", key, re.I):
            result[key] = {"characters": len(item), "sha256": hashlib.sha256(item.encode()).hexdigest()}
    return result


def probe_chamber():
    errors = []
    for path in ("/flwb/xml/56/56K1580.xml", "/doc/flwb/xml/56/56K1580.xml"):
        try:
            body, evidence = read(CHAMBER + path, "www.dekamer.be")
            return {"status": "observed", **evidence, **xml_shape(body)}
        except (OSError, ValueError, ET.ParseError) as error:
            errors.append({"path": path, "error": str(error)[:200]})
    return {"status": "unavailable", "attempts": errors}


def probe_codex(article):
    path = "/api/WetgevingArtikel/" + str(article) + "/Versies"
    try:
        body, evidence = read(CODEX + path, "codex.opendata.api.vlaanderen.be")
        value = json.loads(body)
        if not isinstance(value, (list, dict)):
            raise ValueError("unexpected JSON root")
        # Inspect actual shape before writing an adapter. Follow only integer IDs
        # on the official documented version endpoint, at most two per article.
        rows = value if isinstance(value, list) else []
        ids = [r["Id"] for r in rows if isinstance(r, dict) and type(r.get("Id")) is int and r["Id"] > 0]
        details = []
        for version in list(dict.fromkeys(ids))[:2]:
            try:
                raw, ev = read(CODEX + "/api/WetgevingArtikelVersie/" + str(version), "codex.opendata.api.vlaanderen.be")
                detail = json.loads(raw)
                details.append({"status": "observed", **ev, "shape": json_shape(detail), "metadata": version_metadata(detail)})
            except (OSError, ValueError) as error:
                details.append({"status": "unavailable", "id": version, "error": str(error)[:200]})
        return {"status": "observed", **evidence, "shape": json_shape(value), "versions": [version_metadata(r) for r in rows[:20]], "details": details}
    except (OSError, ValueError) as error:
        return {"status": "unavailable", "path": path, "error": str(error)[:200]}


if __name__ == "__main__":
    print(json.dumps({"chamber": probe_chamber(),
                      "codex": {str(a): probe_codex(a) for a in (1327027, 1370373, 1249379)}},
                     ensure_ascii=False, indent=2))
