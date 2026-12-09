#!/usr/bin/env python3
"""Inspect the official RSZ structured annex 23 without guessing its schema.

The source has explicit postcode, locality, municipality, validity period and
INS code. This is a source-only probe; it publishes no FAVV data or join.
"""
import hashlib
import json
import xml.etree.ElementTree as ET
from collections import Counter
from urllib.request import Request, urlopen

PAGE = "https://www.socialsecurity.be/portail/glossaires/dmfa.nsf/8fb7a83e387d58a8c1256b210060ae68/3ccaf3307687f40ec1258b34002c5bc7?OpenDocument"
URL = PAGE.split("?")[0] + "/%24FILE/AN2024-1-NL23.xml"
FR_PAGE = "https://www.socialsecurity.be/portail/glossaires/dmfaupdate.nsf/be8ba64d95a2ed0ec125686200574ff5/3348e317e9cc91bdc1258c450037e5d7?OpenDocument"
FR_URL = FR_PAGE.split("?")[0] + "/%24FILE/AN2024-1-FR23.xml"
MAX_BYTES = 8 * 1024 * 1024


def parse_reference(raw):
    """Accept only the publisher's element-only internal DTD, without using it."""
    import re
    if b"\x00" in raw:
        raise ValueError("Non-ASCII-compatible XML encoding not supported")
    if b"<!ENTITY" in raw.upper():
        raise ValueError("Entity declarations not accepted")
    if b"<!DOCTYPE" in raw.upper():
        declaration = re.search(br"<!DOCTYPE\s+List\s*\[\s*(.*?)\]\s*>", raw, re.S)
        if not declaration:
            raise ValueError("Unexpected DOCTYPE")
        grammar = declaration.group(1)
        # Only XML element content models; reject attributes, entities,
        # parameter entities, external declarations and processing instructions.
        grammar = re.sub(br"<!ELEMENT\s+[A-Za-z0-9_:-]+\s+(?:[A-Za-z0-9_:#(),|?*+\s-]+)>", b"", grammar)
        if grammar.strip():
            raise ValueError("DTD includes unsupported declarations")
        raw = raw[:declaration.start()] + raw[declaration.end():]
    if b"<!DOCTYPE" in raw.upper() or b"<!ENTITY" in raw.upper():
        raise ValueError("DTD/entity declarations not accepted")
    root = ET.fromstring(raw)
    if root.tag != "List":
        raise ValueError("Unexpected annex root")
    return root


def self_test():
    assert parse_reference(b'<!DOCTYPE List [<!ELEMENT List (ann23*)><!ELEMENT ann23 (#PCDATA)>]><List><ann23>ok</ann23></List>')[0].text == "ok"
    for payload in (
        b'<!DOCTYPE List SYSTEM "https://example.test/evil"><List/>',
        b'<!DOCTYPE List [<!ENTITY x SYSTEM "file:///etc/passwd">]><List>&x;</List>',
        b'<!DOCTYPE List [<!ELEMENT List ANY><!ATTLIST List a CDATA "x">]><List/>',
        b'<!DOCTYPE List [<!ELEMENT List ANY>%x;]><List/>',
        b'<html/>',
    ):
        try:
            parse_reference(payload)
        except (ValueError, ET.ParseError):
            continue
        raise AssertionError("Unsafe or unsupported XML accepted")


def load(language="nl"):
    page, url = {"nl": (PAGE, URL), "fr": (FR_PAGE, FR_URL)}[language]
    with urlopen(Request(url, headers={"Accept-Encoding": "identity",
                                      "User-Agent": "BelgiumDataDesk-annex23-audit/1.0"}), timeout=45) as response:
        if response.status != 200 or response.headers.get("Content-Encoding", "identity") != "identity":
            raise ValueError("Expected full uncompressed HTTP 200")
        if response.geturl().split("?")[0].lower() != url.lower():
            raise ValueError("Unexpected annex source URL")
        raw = response.read(MAX_BYTES+1)
        length = response.headers.get("Content-Length")
        if not raw or len(raw) > MAX_BYTES or length and len(raw) != int(length):
            raise ValueError("Invalid or incomplete reference file")
    original = raw
    root = parse_reference(raw)
    if root.tag.lower().endswith("html"):
        raise ValueError("Annex returned HTML")
    return root, {"source_url": url, "source_page": page, "bytes": len(original),
                  "sha256": hashlib.sha256(original).hexdigest()}


def main():
    self_test()
    root, proof = load()
    schemas = Counter()
    samples = {}
    for node in root.iter():
        children = list(node)
        if len(children) < 2 or any(len(c) for c in children):
            continue
        key = tuple([node.tag, *(c.tag for c in children)])
        schemas[key] += 1
        if key not in samples:
            samples[key] = [{c.tag: (c.text or "").strip()[:120]} for c in children]
    if not schemas:
        raise ValueError("No repeated flat reference records identified")
    # This public annex contains only geographic reference labels, not persons.
    print("RSZ_LOCALITY_SCHEMA=" + json.dumps({
        **proof, "root": root.tag, "schemas": [
            {"record": k[0], "columns": k[1:], "rows": n, "example": samples[k]}
            for k, n in schemas.most_common(8)
        ]}, ensure_ascii=False, separators=(",", ":")))


if __name__ == "__main__":
    main()
