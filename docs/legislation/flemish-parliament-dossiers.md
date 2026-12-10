# Flemish Parliament initiative evidence — workstream #410

Stacked on legislative integration #399; only dedicated audit, tests, workflow and this handover. No public tool, catalogue, dependency, deployment or shared-file changes.

## Reviewed source controls (2026-12-10)

Official open data page: https://www.vlaamsparlement.be/nl/parlementair-werk/dossiers/dossiers/open-data . The publisher declares the Flemish free reuse model licence v1.0; it allows commercial reuse with attribution and requires lawful personal-data handling and no implied official endorsement. Graphics/third-party material may be reserved. This is a declared licence, not blanket clearance of all linked PDFs or personal data.

The editorial dossier landing page groups topics, not a complete legislative register. Use native parliamentary initiative IDs instead. Each of these actual public initiative pages explicitly identifies its JSON API endpoint in its webservices footer:

| Native ID | Reference | Public page / API | Reviewed distinction |
|---|---|---|---|
| 2084504 | 1039 (2026-2027) | https://www.vlaamsparlement.be/nl/parlementaire-documenten/parlementaire-initiatieven/2084504 / https://ws.vlpar.be/e/opendata/pi/2084504 | Energy grid connection prioritisation proposal; regulator advice, not enactment |
| 2021864 | 804 (2025-2026) | https://www.vlaamsparlement.be/nl/parlementaire-documenten/parlementaire-initiatieven/2021864 / https://ws.vlpar.be/e/opendata/pi/2021864 | Housing under-occupancy proposal; request for plenary treatment rejected, not a generic rejection mapping |
| 1987756 | 674 (2025-2026) | https://www.vlaamsparlement.be/nl/parlementaire-documenten/parlementaire-initiatieven/1987756 / https://ws.vlpar.be/e/opendata/pi/1987756 | Education minimum-goal proposal; rejected in committee |

Do not infer legal force from any parliamentary status. Local DNS unavailable for publisher and GitHub; browser can read HTML controls but not direct JSON. Dedicated runner required for actual API payload inspection.

## Executable research evidence

`python3 scripts/test-flemish-parliament-dossiers.py` tests malformed/duplicate JSON, identity scope, mismatched source links and redaction. `python3 scripts/audit-flemish-parliament-dossiers.py` retrieves three fixed official HTML/JSON pairs; strict size/content-type/JSON checks, no redirects, no payload logging, evidence hashes, bounded shape diagnostics, root-ID candidates and explicit non-promotion. A root field match is only a candidate, not established identity. `--replay-dir PATH` replays private files named ID.html / ID.json, each bounded; replay timestamp is evaluation time, not source observation time. No raw files are uploaded or retained by the audit.

## Integration gates

Review actual dedicated CI logs. Verify native identity field, document and event grain against reviewed HTML; then implement schema-specific normalization preserving status codes, dates, native identifiers and links. Confirm official list/filter/pagination semantics from API specification, not from search engine counts, and test actual repeated/overlapping pages. No comprehensive coverage or legal effect claim; no public contract change. Integrate with the shared source audit and package test list only through #399 after review.
