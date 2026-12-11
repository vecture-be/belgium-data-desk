#!/usr/bin/env python3
"""Bounded EU CELLAR metadata audit; no legal-status or transposition inference."""
import argparse
import datetime as dt
import hashlib
import json
import re
import urllib.error
import urllib.parse
import urllib.request
import unittest

ENDPOINT = "https://publications.europa.eu/webapi/rdf/sparql"
ROOT = "http://publications.europa.eu/resource/"
CDM = "http://publications.europa.eu/ontology/cdm#"
XSD = "http://www.w3.org/2001/XMLSchema#"
LIMIT = 512
MAX_BYTES = 1024 * 1024
CONTROLS = {
    "32019L1024": ("2019-06-20", "2019-06-26"),
    "32024R1689": ("2024-06-13", "2024-07-12"),
    "52018PC0234": ("2018-04-25", None),
}
# Independent UNION branches avoid multiplying expressions by dates and types.
PATTERNS = {
    "identity": "BIND(?work AS ?value)",
    "eli": "?work cdm:resource_legal_eli ?value .",
    "work_alias": '?work owl:sameAs ?value . FILTER(STRSTARTS(STR(?value), "http://data.europa.eu/eli/") || STRSTARTS(STR(?value), "http://publications.europa.eu/resource/celex/") || STRSTARTS(STR(?value), "http://publications.europa.eu/resource/oj/"))',
    "journal_alias": '?work cdm:resource_legal_published_in_official-journal ?journal . ?journal owl:sameAs ?value . FILTER(STRSTARTS(STR(?value), "http://publications.europa.eu/resource/oj/"))',
    "type": "?work cdm:resource_legal_type ?value .",
    "class": "?work a ?value .",
    "document_date": "?work cdm:work_date_document ?value .",
    "journal": "?work cdm:resource_legal_published_in_official-journal ?value .",
    "linked_act_publication_date": "?work cdm:resource_legal_published_in_official-journal ?journal . ?journal cdm:official-journal-act_date_publication ?value .",
    "journal_date": "?work cdm:resource_legal_published_in_official-journal ?journal . ?journal cdm:work_date_document ?value .",
    "act_publication_date": "?work cdm:official-journal-act_date_publication ?value .",
    "language": "?expression cdm:expression_belongs_to_work ?work ; cdm:expression_uses_language ?value .",
}
EXPECTED_TYPE = {"32019L1024": "L", "32024R1689": "R", "52018PC0234": "PC"}
EXPECTED_ELI = {
    "32019L1024": "http://data.europa.eu/eli/dir/2019/1024/oj",
    "32024R1689": "http://data.europa.eu/eli/reg/2024/1689/oj",
}
EXPECTED_OJ = {
    "32019L1024": ("JOL_2019_172_R_0003", "JOL_2019_172_R", "issue_level"),
    "32024R1689": ("L_202401689", None, "act_level"),
}
UUID = r"[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}"
DATE_FIELDS = {"document_date", "journal_date", "act_publication_date", "linked_act_publication_date"}
URI_FIELDS = {"identity", "class", "journal", "language", "work_alias", "journal_alias"}


class EvidenceError(ValueError):
    """Controlled error message safe to log without response content."""


def query(celex):
    if celex not in CONTROLS:
        raise EvidenceError("unreviewed CELEX control")
    anchor = f"?work owl:sameAs <{ROOT}celex/{celex}> . "
    branches = " UNION ".join(
        '{ ' + anchor + pattern + ' BIND("' + name + '" AS ?field) }'
        for name, pattern in PATTERNS.items()
    )
    return (
        f"PREFIX cdm: <{CDM}>\nPREFIX owl: <http://www.w3.org/2002/07/owl#>\n"
        "SELECT DISTINCT ?work ?field ?value WHERE {\n"
        f"{{ {branches} }}\n}} ORDER BY ?work ?field ?value LIMIT {LIMIT + 1}"
    )


def binding(row, name, types):
    term = row.get(name)
    if not isinstance(term, dict) or term.get("type") not in types:
        raise EvidenceError("missing or unexpected RDF binding: " + name)
    value = term.get("value")
    if not isinstance(value, str) or not value or len(value) > 2048:
        raise EvidenceError("invalid RDF value: " + name)
    return term


def date_value(term):
    value = term["value"]
    if term.get("datatype") != XSD + "date" or not re.fullmatch(r"\d{4}-\d{2}-\d{2}", value, re.ASCII):
        raise EvidenceError("unsupported date representation")
    try:
        return dt.date.fromisoformat(value).isoformat()
    except ValueError:
        raise EvidenceError("invalid calendar date") from None


def normalize(celex, payload):
    if celex not in CONTROLS:
        raise EvidenceError("unreviewed CELEX control")
    if not isinstance(payload, dict) or set(payload.get("head", {}).get("vars", [])) != {"work", "field", "value"}:
        raise EvidenceError("unexpected SPARQL result head")
    rows = payload.get("results", {}).get("bindings")
    if not isinstance(rows, list) or not rows or len(rows) > LIMIT:
        raise EvidenceError("empty or truncated result")
    works = set()
    values = {name: set() for name in PATTERNS}
    for row in rows:
        work = binding(row, "work", {"uri"})["value"]
        if not re.fullmatch(re.escape(ROOT) + r"cellar/" + UUID, work):
            raise EvidenceError("unexpected CELLAR work URI")
        works.add(work)
        field = binding(row, "field", {"literal"})["value"]
        if field not in PATTERNS:
            raise EvidenceError("unexpected evidence field")
        types = {"uri"} if field in URI_FIELDS else {"literal", "typed-literal"} if field in DATE_FIELDS else {"uri", "literal", "typed-literal"}
        term = binding(row, "value", types)
        value = date_value(term) if field in DATE_FIELDS else term["value"]
        if field == "identity" and value != work:
            raise EvidenceError("identity mismatch")
        if field == "language" and not re.fullmatch(re.escape(ROOT) + r"authority/language/[A-Z]{3}", value):
            raise EvidenceError("unexpected language authority")
        values[field].add(value)
    if len(works) != 1 or values["identity"] != works:
        raise EvidenceError("missing or ambiguous work identity")
    work = next(iter(works))
    aliases = values["work_alias"]
    if any(not v.startswith("http://data.europa.eu/eli/") for v in values["eli"]):
        raise EvidenceError("unexpected ELI representation")
    celex_alias = ROOT + "celex/" + celex
    if celex_alias not in aliases:
        raise EvidenceError("requested CELEX alias absent")
    document_dates = sorted(values["document_date"])
    publication_dates = sorted(values["journal_date"] | values["act_publication_date"] | values["linked_act_publication_date"])
    issues = []
    if len(values["type"]) != 1:
        issues.append("missing_or_multiple_source_types")
    if len(document_dates) != 1:
        issues.append("missing_or_multiple_document_dates")
    if len(publication_dates) > 1:
        issues.append("conflicting_publication_dates")
    if len(document_dates) == len(publication_dates) == 1 and publication_dates[0] < document_dates[0]:
        issues.append("publication_precedes_document_date")
    return {
        "source": ENDPOINT, "jurisdiction": "EU", "celex": celex,
        "work": work, "eurlex_url": "https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=CELEX:" + celex,
        "row_count": len(rows),
        "document_date": document_dates[0] if len(document_dates) == 1 else None,
        "publication_date": publication_dates[0] if len(publication_dates) == 1 and not issues else None,
        "publication_date_evidence": "withheld_due_to_conflict" if publication_dates and issues else "publisher_metadata_only" if publication_dates else "not_observed",
        "publication_model": (
            "act_level" if values["act_publication_date"] or values["linked_act_publication_date"] else
            "issue_level" if values["journal_date"] else "not_observed"
        ) if not issues else "unresolved",
        "eli_aliases": sorted(v for v in aliases if v.startswith("http://data.europa.eu/eli/")),
        "eli_identifiers": sorted(values["eli"]),
        "source_type": next(iter(values["type"])) if len(values["type"]) == 1 else None,
        "languages": sorted(x.rsplit("/", 1)[-1] for x in values["language"]),
        "evidence": {k: sorted(v) for k, v in values.items()},
        "issues": issues, "legal_force": "not_assessed",
        "coverage": "exact_celex_bounded_observation",
    }


def check_control(record):
    expected_document, expected_publication = CONTROLS[record["celex"]]
    expected_oj = EXPECTED_OJ.get(record["celex"])
    if (record["issues"] or record["document_date"] != expected_document
            or record["publication_date"] != expected_publication
            or not {"ENG", "FRA", "NLD"}.issubset(record["languages"])
            or record["source_type"] != EXPECTED_TYPE[record["celex"]]
            or EXPECTED_ELI.get(record["celex"]) and record["eli_identifiers"] != [EXPECTED_ELI[record["celex"]]]):
        raise EvidenceError("reviewed control mismatch: " + record["celex"])
    if expected_oj:
        work_oj, journal_oj, model = expected_oj
        if (ROOT + "oj/" + work_oj not in record["evidence"]["work_alias"]
                or journal_oj and ROOT + "oj/" + journal_oj not in record["evidence"]["journal_alias"]
                or model != record["publication_model"]):
            raise EvidenceError("reviewed OJ identity mismatch: " + record["celex"])


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def fetch(celex, *, on_capture=None):
    url = ENDPOINT + "?" + urllib.parse.urlencode({"query": query(celex), "format": "application/sparql-results+json"})
    request = urllib.request.Request(url, headers={
        "Accept": "application/sparql-results+json",
        "User-Agent": "BelgiumDataDesk/legislative-source-audit",
        "Accept-Encoding": "identity",
    })
    with urllib.request.build_opener(NoRedirect()).open(request, timeout=25) as response:
        if response.status != 200 or response.headers.get_content_type() not in ("application/sparql-results+json", "application/json"):
            raise EvidenceError("unexpected upstream response")
        raw = response.read(MAX_BYTES + 1)
    if len(raw) > MAX_BYTES:
        raise EvidenceError("response exceeds bound")
    record = normalize(celex, json.loads(raw.decode("utf-8", errors="strict")))
    record["raw_sha256"] = hashlib.sha256(raw).hexdigest()
    record["observed_at"] = dt.datetime.now(dt.timezone.utc).isoformat()
    if on_capture is not None:
        # Only the canonical successfully checked bounded response is offered.
        check_control(record)
        on_capture(celex, raw, record)
    return record


def fixture(work=None):
    work = work or ROOT + "cellar/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee"
    def row(field, value, kind="literal", datatype=None):
        term = {"type": kind, "value": value}
        if datatype:
            term["datatype"] = datatype
        return {"work": {"type": "uri", "value": work}, "field": {"type": "literal", "value": field}, "value": term}
    rows = [row("identity", work, "uri"), row("class", CDM + "directive", "uri"),
            row("document_date", "2019-06-20", datatype=XSD + "date"),
            row("journal_date", "2019-06-26", datatype=XSD + "date")]
    rows += [row("type", "L"), row("work_alias", ROOT + "celex/32019L1024", "uri"),
             row("eli", EXPECTED_ELI["32019L1024"]),
             row("work_alias", ROOT + "oj/JOL_2019_172_R_0003", "uri"),
             row("journal_alias", ROOT + "oj/JOL_2019_172_R", "uri")]
    rows += [row("language", ROOT + "authority/language/" + lang, "uri") for lang in ("ENG", "FRA", "NLD")]
    return {"head": {"vars": ["work", "field", "value"]}, "results": {"bindings": rows}}, row


class EvidenceTests(unittest.TestCase):
    def test_control_and_order(self):
        data, _ = fixture()
        record = normalize("32019L1024", data)
        check_control(record)
        data["results"]["bindings"].reverse()
        self.assertEqual(record, normalize("32019L1024", data))

    def test_conflicting_publication_dates(self):
        data, row = fixture()
        data["results"]["bindings"].append(row("act_publication_date", "2019-06-27", datatype=XSD + "date"))
        record = normalize("32019L1024", data)
        self.assertIsNone(record["publication_date"])
        self.assertIn("conflicting_publication_dates", record["issues"])
        with self.assertRaises(ValueError):
            check_control(record)

    def test_missing_publication_never_means_unpublished(self):
        data, _ = fixture()
        data["results"]["bindings"].pop(3)
        record = normalize("32019L1024", data)
        self.assertEqual(record["publication_date_evidence"], "not_observed")
        self.assertEqual(record["legal_force"], "not_assessed")
        with self.assertRaises(ValueError):
            check_control(record)

    def test_invalid_date_and_ambiguous_work(self):
        data, row = fixture()
        data["results"]["bindings"].append(row("document_date", "2019-02-30", datatype=XSD + "date"))
        with self.assertRaises(ValueError):
            normalize("32019L1024", data)
        data, _ = fixture()
        other, _ = fixture(ROOT + "cellar/ffffffff-bbbb-cccc-dddd-eeeeeeeeeeee")
        data["results"]["bindings"] += other["results"]["bindings"]
        with self.assertRaises(ValueError):
            normalize("32019L1024", data)

    def test_alias_and_source_type_required(self):
        data, row = fixture()
        data["results"]["bindings"] = [r for r in data["results"]["bindings"] if r["value"]["value"] != ROOT + "celex/32019L1024"]
        with self.assertRaises(ValueError):
            normalize("32019L1024", data)
        data, row = fixture()
        data["results"]["bindings"].append(row("type", "R"))
        record = normalize("32019L1024", data)
        self.assertIsNone(record["source_type"])
        self.assertIsNone(record["publication_date"])
        data, _ = fixture()
        data["results"]["bindings"] = [r for r in data["results"]["bindings"] if r["field"]["value"] != "eli"]
        with self.assertRaises(ValueError):
            check_control(normalize("32019L1024", data))

    def test_post_2023_model_and_impossible_chronology(self):
        data, row = fixture()
        rows = data["results"]["bindings"]
        rows[3] = row("act_publication_date", "2019-06-26", datatype=XSD + "date")
        self.assertEqual(normalize("32019L1024", data)["publication_model"], "act_level")
        rows[3] = row("act_publication_date", "2019-06-19", datatype=XSD + "date")
        record = normalize("32019L1024", data)
        self.assertIsNone(record["publication_date"])
        self.assertEqual(record["publication_date_evidence"], "withheld_due_to_conflict")

    def test_no_truncated_or_unknown_query(self):
        data, _ = fixture()
        data["results"]["bindings"] *= LIMIT
        with self.assertRaises(ValueError):
            normalize("32019L1024", data)
        with self.assertRaises(ValueError):
            query("unknown")
        self.assertIn("LIMIT 513", query("32019L1024"))
        self.assertEqual(query("32019L1024").count("<" + ROOT + "celex/32019L1024>"), len(PATTERNS))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--live", action="store_true", help="retrieve exactly three reviewed controls")
    args = parser.parse_args()
    suite = unittest.defaultTestLoader.loadTestsFromTestCase(EvidenceTests)
    if not unittest.TextTestRunner(verbosity=2).run(suite).wasSuccessful():
        return 1
    if args.live:
        failed = False
        for celex in CONTROLS:
            try:
                record = fetch(celex)
                print(json.dumps(record, sort_keys=True), flush=True)
                check_control(record)
            except (ValueError, OSError, TypeError, AttributeError) as error:
                diagnostic = {"celex": celex, "error_type": type(error).__name__, "status": "audit_failed"}
                if isinstance(error, EvidenceError):
                    diagnostic["reason"] = str(error)
                elif isinstance(error, urllib.error.HTTPError):
                    diagnostic["http_status"] = error.code
                print(json.dumps(diagnostic), flush=True)
                failed = True
        return int(failed)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
