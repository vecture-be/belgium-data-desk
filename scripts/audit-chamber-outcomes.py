"""Bounded, independent Chamber outcome validation; no legal-force inference."""
import json
from datetime import datetime, timezone
from pathlib import Path
import runpy
import xml.etree.ElementTree as ET

# Reuse the actual normalizer and transport, not a second XML implementation.
source = runpy.run_path(str(Path(__file__).with_name("audit-legislative-sources.py")))
SAMPLES = {
    "56K1197": ("AANGENOMEN KAMER", "2025-12-11", "2025-12-16", "2026-01-26"),
    "56K1378": ("AANGENOMEN KAMER", "2026-05-28", "2026-05-30", "2026-06-01"),
    "56K0877": ("INGETROKKEN KAMER", None, None, None),
    "56K0146": ("VERWORPEN KAMER", "2025-07-10", "2026-06-02", "2026-05-25"),
    "56K1492": ("ZONDER VOORWERP KAMER", None, None, None),
}
# These are observations of the official HTML dossiers on 2026-12-10,
# not a status code dictionary or proof that the displayed dates are correct.
def assess(dossier, reviewed):
    expected, vote_day, law_day, gazette_day = reviewed
    fields = dossier["fieldEvidence"]
    situation = fields["situationKTextNl"].get("raw")
    vote = fields["mainDocumentVoteDate"].get("calendarDay")
    law = fields["lawDate"].get("calendarDay")
    gazette = fields["gazettePublicationDate"].get("calendarDay")
    issues = []
    if law and gazette and gazette < law:
        issues.append("gazette_date_precedes_law_date")
    if (law or gazette) and situation in ("VERWORPEN KAMER", "INGETROKKEN KAMER", "ZONDER VOORWERP KAMER"):
        issues.append("publication_dates_with_non_adopted_situation")
    return {
        "htmlObservation": {"situation": expected, "voteDate": vote_day,
                            "lawDate": law_day, "gazetteDate": gazette_day},
        "xmlObservation": {"situation": situation, "voteDate": vote,
                           "lawDate": law, "gazetteDate": gazette},
        "comparison": {"situation": situation == expected if situation else None,
                       "voteDate": vote == vote_day if vote_day is not None else None,
                       "lawDate": law == law_day if law_day is not None else None,
                       "gazetteDate": gazette == gazette_day if gazette_day is not None else None},
        "qualityFlags": issues,
        "legalForce": "not_established"
    }

def probe(reference, reviewed, read_source=source["read"]):
    url = source["CHAMBER"] + "/flwb/xml/" + reference[:2] + "/" + reference + ".xml"
    html = source["CHAMBER"] + "/flwb/html/" + reference[:2] + "/N/" + reference + ".html"
    try:
        body, evidence = read_source(url, "www.dekamer.be")
        evidence["observedAt"] = datetime.now(timezone.utc).isoformat()
        d = source["normalize_chamber"](body, reference, evidence)
        root = source["parse_dossier"](body)
        # Report counts and structural paths, not names or raw document texts.
        return {"status": "observed", "reference": reference, "htmlSource": html,
                "source": evidence, "nativeDossierId": d["sourceDossierId"],
                "vote": d["mainDocument"]["vote"],
                "publicationEvidence": d["publicationEvidence"],
                "proceduralEvidence": d["proceduralEvidence"],
                "fieldEvidence": d["fieldEvidence"],
                "committeeCount": len(d["committees"]),
                "mainDocumentChildCounts": {
                    tag: len(root.findall("BICAM/MAINDOC/" + tag))
                    for tag in sorted({node.tag for node in root.findall("BICAM/MAINDOC/*")})
                },
                **assess(d, reviewed)}
    except (OSError, ValueError, ET.ParseError) as error:
        return {"status": "unavailable", "reference": reference, "htmlSource": html,
                "sourceUrl": url, "error": str(error)[:200]}

def self_test():
    body = b"""<DOSSIER><SDOCNAME>56K0146</SDOCNAME><ID>123</ID>
      <SITU><SITUK_textN>VERWORPEN KAMER</SITUK_textN></SITU>
      <BICAM><MAINDOC><VOTE><VOTE_DATE>20250710</VOTE_DATE></VOTE></MAINDOC></BICAM>
      <PUBLIC><MONITEUR><LAWDAT>20260602</LAWDAT><MONITEUR_DATE>20260525</MONITEUR_DATE>
      </MONITEUR></PUBLIC></DOSSIER>"""
    result = probe("56K0146", SAMPLES["56K0146"], lambda url, host: (body, {"url": url}))
    assert result["status"] == "observed"
    assert result["qualityFlags"] == ["gazette_date_precedes_law_date", "publication_dates_with_non_adopted_situation"]
    assert all(result["comparison"].values())
    assert result["legalForce"] == "not_established"
    assert probe("56K0877", SAMPLES["56K0877"], lambda url, host: (body, {}))["status"] == "unavailable"
    absent = source["normalize_chamber"](body.replace(b"<LAWDAT>20260602</LAWDAT><MONITEUR_DATE>20260525</MONITEUR_DATE>", b""), "56K0146", {})
    assert assess(absent, SAMPLES["56K0146"])["qualityFlags"] == []

if __name__ == "__main__":
    self_test()
    results = [probe(reference, reviewed) for reference, reviewed in SAMPLES.items()]
    print(json.dumps({"scope": "purposeful_five_dossier_sample_not_population_estimate",
                      "htmlObservationDate": "2026-12-10",
                      "observed": sum(r["status"] == "observed" for r in results),
                      "attempted": len(results), "results": results}, ensure_ascii=False, indent=2))
