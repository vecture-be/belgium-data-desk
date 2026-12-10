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


## Verified source replay and integration handover

- [First offline/live run 48653448916](https://github.com/vecture-be/belgium-data-desk/actions/runs/48653448916): 5 offline tests passed; live check failed before JSON retrieval. Commit 18a00ac separated page and API outcomes.
- [Schema discovery 48653620034](https://github.com/vecture-be/belgium-data-desk/actions/runs/48653620034): 3/3 official API responses successful (17,375 / 48,238 / 18,946 bytes), root integer id matched requested initiative. HTML runner requests received HTTP 403, while reviewed browser pages independently expose the exact native API links; do not retry or bypass the HTML restriction.
- [Normalization 48653788002](https://github.com/vecture-be/belgium-data-desk/actions/runs/48653788002): 3/3 exact native identity and reference checks. Publisher procedures 7 / 11 / 7, with repeated dates, null status events and source timezone offsets retained. All 3 list two related initiative IDs including self; no Gazette or vote entries in this sample. Actual status observations corroborate the independently reviewed labels: regulator advice received, request for plenary consideration rejected, and rejected in committee. These are distinct observations, not legal conclusions.
- [Related-detail replay 48654004140](https://github.com/vecture-be/belgium-data-desk/actions/runs/48654004140), code head 255da2ab694a025f0fb3943853cde81a9b0341b2: 7/7 offline tests and all 6 official API responses passed. Detail identities 2099991 (regulator advice), 2084650 (report), 1998448 (report) match the embedded records' number, session and sequence 2. Source hashes are in the audit output. HTML still 403; all_controls_corroborated=false, all_api_controls_validated=true, all_related_details_corroborated=true. CI success requires the API and independent detail checks, not HTML success; promotion remains explicitly disabled.
- Production MCP recheck: catalogue_overview 23,057 records; `Vlaams Parlement parlementaire initiatieven decreten` returned partial Walloon results only. No public changes.
- Branch diff at 255da2ab: four new exclusive files; integration had advanced one commit, no shared file edits. Earlier full PR CI 48653632191 passed test and relevance jobs; final code-head full PR CI 48654020005 was running at the last observation.

Private replay now expects the three parent HTML/JSON pairs plus three related JSON files (native IDs above); no raw responses are printed or uploaded. Source date strings are not interpreted as entry into force. Normalizer is a bounded control-specific research implementation, not a bulk ingest service. No pagination or historical completeness established. Next integration round: validate official OpenAPI list/filter specification, actual page boundary and duplicate handling, expand to genuine adopted/published and nonempty Gazette/vote controls; review reuse scope, extract only verified document links and retain independent source evidence. Coordinate shared source audit, package tests and public discovery solely through #399.


## Round 2 — lifecycle and meeting evidence (2026-12-10)

Previous final CI 48654269783 and dedicated audit 48654269728 passed. Continued scope claimed in #410 comment 7601484477; #424 owns the parallel generic initiative adapter. Only this branch's existing four files changed. No public contract or deployment changes.

Reviewed official initiative controls:
- 2061362: https://www.vlaamsparlement.be/nl/parlementaire-documenten/parlementaire-initiatieven/2061362 — 943 (2025-2026) nr.1, adopted 15 July, sanctioned 17 July, published 29 July 2026, Gazette issue 167. HTML reports separate community (114/0/1) and region (109/0/1) for/against/abstain scopes; they overlap and must never be summed.
- 2020891: https://www.vlaamsparlement.be/nl/parlementaire-documenten/parlementaire-initiatieven/2020891 — 797 (2025-2026) nr.1, adopted 3 June, sanctioned 5 June, published 17 June 2026, Gazette issue 131. HTML reports 63/1/40 votes; scope heading unlabelled in extracted view. No member-level data retained.

Actual [initial lifecycle audit 48654751334](https://github.com/vecture-be/belgium-data-desk/actions/runs/48654751334) retrieved both initiatives, with one structured Gazette record each but empty root stemming arrays despite HTML roll-call evidence. [Normalized audit 48654915875](https://github.com/vecture-be/belgium-data-desk/actions/runs/48654915875) corroborated all three lifecycle dates plus issue number. No inferred zero votes or automatic legal effect. Source local calendar days preserve explicit timestamp offsets; committee adoption is separate; conflicting/missing dates and duplicate Gazette records prevent corroboration.

Independent official Gazette text reviewed:
- https://www.ejustice.just.fgov.be/cgi/api2.pl?lg=nl&numac=2026005703&pd=2026-07-29 — NUMAC 2026005703; heading 17 July 2026; footnote references 943 nr.1/2, plenary adoption 15 July. Article 4 specifies 1 August 2026.
- https://www.ejustice.just.fgov.be/cgi/api2.pl?lg=nl&numac=2026004430&pd=2026-06-17 — NUMAC 2026004430; heading 5 June 2026; footnote references 797 nr.1–4, plenary adoption 3 June. Article 6 specifies 31 December 2027, with earlier dates possible per provision. These are original stated commencement provisions, not an as-of legal-status conclusion.

The audit compares these manually reviewed controls with fresh Parliament source fields. It withholds commencement on mismatch and does not imply live machine retrieval of Gazette text. The meeting API URLs are publisher-declared on the corresponding official plenary pages: https://ws.vlpar.be/e/opendata/verg/2054504 and https://ws.vlpar.be/e/opendata/verg/2033648. Actual response envelope is vergadering / volgende-vergadering / vorige-vergadering. Validate only the requested vergadering identity; never mix adjacent meetings. Meeting response bound 8 MiB; source diagnostics capped and no member data logged. Explicit initiative arrays in agenda-item/agenda-lijn and journaallijn corroborate native ID, number, session, sequence. Generic ID hits are not relationship proof.

[Final code-head audit 48655752754](https://github.com/vecture-be/belgium-data-desk/actions/runs/48655752754), job 149542975729 at c02b8a0b36e4236188b9b8d013224afb2806ca0c: 12/12 offline tests passed; original controls still pass; both new lifecycle and independently reviewed Gazette controls passed; both linked meeting identities and all eight explicit references corroborated (two agenda and two journal occurrences per initiative). No nonempty vote container established by the structured source diagnostics. Meeting linkage is not vote linkage. Do not retry HTML 403 or conflate attendance with voting.

Run: `python3 scripts/audit-flemish-parliament-dossiers.py --lifecycle`. Private replay: add 2061362.json, 2020891.json, meeting-2054504.json, meeting-2033648.json to local replay directory. Lifecycle CI gates source identity, dates, Gazette agreement and agenda/journal linkage, not structured voting availability. Final ordinary CI status to be checked before merging. Next: official vote API or permitted verified source, actual collection pagination, consolidation with #424, review and integration through #399. Preserve source evidence and the frozen public contract.
