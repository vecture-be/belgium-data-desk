"""Canonical bounded Flemish Parliament publisher transport and identity primitives."""
import hashlib
import json
import re
from datetime import datetime, timezone
from urllib.request import Request, build_opener, HTTPRedirectHandler

ORIGIN = "https://ws.vlpar.be"
LICENSE = "https://www.vlaamsparlement.be/nl/parlementair-werk/dossiers/dossiers/open-data"
PAGE = "https://www.vlaamsparlement.be/nl/parlementaire-documenten/parlementaire-initiatieven/"
MAX_BYTES = 4 * 1024 * 1024

class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None

def fetch(url, accept, *, max_bytes=MAX_BYTES):
    api = re.fullmatch(r"https://ws\.vlpar\.be/e/opendata/(pi|schv|verg)/[1-9][0-9]{0,15}", url)
    page = re.fullmatch(re.escape(PAGE) + r"[1-9][0-9]{0,15}", url)
    if not ((api and accept == "application/json") or (page and accept == "text/html")):
        raise ValueError("Unexpected publisher locator")
    if type(max_bytes) is not int or not 1 <= max_bytes <= 8 * 1024 * 1024:
        raise ValueError("Invalid source byte budget")
    with build_opener(NoRedirect()).open(Request(url, headers={
        "Accept": accept, "User-Agent": "BelgiumDataDesk-source-audit/1.0"
    }), timeout=20) as response:
        if response.status != 200:
            raise ValueError("invalid response status")
        media = response.headers.get_content_type()
        if media != accept and not (accept == "application/json" and media == "application/hal+json"):
            raise ValueError("unexpected content type")
        raw = response.read(max_bytes + 1)
    if len(raw) > max_bytes:
        raise ValueError("response exceeds size limit")
    return raw

def digest(raw):
    return hashlib.sha256(raw).hexdigest()

def evidence(url, raw):
    return {"url": url, "bytes": len(raw), "sha256": digest(raw),
            "observed_at": datetime.now(timezone.utc).isoformat()}

def unique_object(pairs):
    out = {}
    for key, value in pairs:
        if key in out:
            raise ValueError("Duplicate JSON key")
        out[key] = value
    return out

def reject_constant(_):
    raise ValueError("Invalid JSON constant")

def decode(raw):
    obj = json.loads(raw.decode("utf-8", errors="strict"),
                     object_pairs_hook=unique_object, parse_constant=reject_constant)
    if not isinstance(obj, dict) or not obj:
        raise ValueError("Expected nonempty publisher object")
    return obj

def positive_id(value):
    if type(value) is not int or value <= 0 or value >= 10**16:
        raise ValueError("Invalid publisher ID")
    return value

def require_identity(obj, expected):
    if positive_id(obj.get("id")) != positive_id(expected):
        raise ValueError("Returned identity differs from requested identity")
    return expected

def string_field(obj, key):
    value = obj.get(key)
    if value is not None and not isinstance(value, str):
        raise ValueError("Unexpected string field")
    return value

def reference(obj, kind):
    result = {"session": string_field(obj, "zittingsjaar")}
    if kind == "pi":
        result.update(number=string_field(obj, "nummer"), sequence=string_field(obj, "volgnr"))
    elif kind == "schv":
        result["number"] = positive_id(obj["vraagnummer"])
    else:
        raise ValueError("Invalid source kind")
    return result
