# Flemish Parliament source discovery

Workstream claim: PR #399 comment 7601288079. Isolated research; no production or public MCP changes.

Official API documentation: https://ws.vlpar.be/e/opendata/api
Publisher reuse declaration: https://www.vlaamsparlement.be/nl/parlementair-werk/dossiers/dossiers/open-data
The publisher declares Modellicentie voor Gratis Hergebruik (version 1.0), requires attribution to Vlaams Parlement, and excludes certain third-party visual material. This is not a blanket legal clearance of attachments or personal data.

Native endpoints independently exposed by the publisher's document pages:
- https://www.vlaamsparlement.be/nl/parlementaire-documenten/parlementaire-initiatieven/1907056 (budget explanation, linked initiatives)
- https://www.vlaamsparlement.be/nl/parlementaire-documenten/parlementaire-initiatieven/558769 (historical adopted text)
- https://www.vlaamsparlement.be/nl/parlementaire-documenten/parlementaire-initiatieven/1806761 (amendment)
- https://www.vlaamsparlement.be/nl/parlementaire-documenten/parlementaire-initiatieven/1038513 (proposal)
- https://www.vlaamsparlement.be/nl/parlementaire-documenten/schriftelijke-vragen/2064688 (written question)

## Implemented and verified

Run `python3 scripts/audit-flemish-parliament.py`; offline `--self-test`. Bounded fixed-origin API, no redirects, strict JSON and duplicate-key rejection, source hashes and observation times, no raw payload retention or personal contacts. Five fixed reviewed seed IDs and at most 12 deduplicated source-declared one-hop initiative targets. No recursive traversal or legal-force assertion.

- [Initial actual source audit 48653436199](https://github.com/vecture-be/belgium-data-desk/actions/runs/48653436199), job 149534715558, commit 10b3b09: five JSON objects, exact integer root id for all five. Both ordinary CI jobs [48653436170](https://github.com/vecture-be/belgium-data-desk/actions/runs/48653436170) passed.
- [Normalized audit 48653661417](https://github.com/vecture-be/belgium-data-desk/actions/runs/48653661417), job 149535527586, d2b2add: 5/5 page reference controls matched (number, sequence when applicable, session); actual structured procedure/status, source document metadata, initiative references and question attachments. Both ordinary CI jobs [48653661367](https://github.com/vecture-be/belgium-data-desk/actions/runs/48653661367) passed.
- [One-hop audit 48653812676](https://github.com/vecture-be/belgium-data-desk/actions/runs/48653812676), job 149536066760, 541554b: 10/10 distinct external targets fetched, 12/12 embedded references confirmed on all three fields, three self-memberships excluded as edges, no conflict, no budget omission. All five seeds again matched, offline regressions passed. Ordinary [CI 48653812773](https://github.com/vecture-be/belgium-data-desk/actions/runs/48653812773) test job 149536067414 succeeded; check relevance and combined head before integrating.

Observed controls, not comprehensive coverage:
- 592 (1993-1994) nr.3 adopted in plenary 1995-04-05; separate native IDs 373540 (draft), 373542 (report), 558769 (adopted text). Zero Gazette entries does not disprove publication.
- 1986 (2023-2024): individual amendment ID 1806761 and amendments collection ID 1804766 both have sequence 2. Never collapse by number/session/sequence. Source-native basis link 1796465 (draft); report 1810633 and adopted text 1813358 distinct. Amendment's source status ontvankelijk is not adoption.
- 666 (2015-2016) nr.1: source status verworpen in commissie; do not generalize to plenary rejection.
- 23-AC (2024-2025) nr.1: explicit Samenhang links to 23 nr.1 and 36 nr.1, not a single dossier.
- Question 1238 (2025-2026): source procedure explicitly Tijdig beantwoord; three bestand-ordered entries but zero antwoord-minister entries. Do not equate empty structured answer list with unanswered. Preserve source roles and timestamps, including null-status event rows; no assumed meeting completion.
- Source timestamps are offset-bearing strings (e.g. 1995-04-05T00:00:00+0200); raw values retained. Midnight is not necessarily event time. No inferred current legal effect or date conversion.

## Coordination and integration gates

Parallel #425 / issue #410 appeared after this branch claim; its dedicated HTML/JSON capture and private replay controls are complementary. No overlapping filenames, but avoid maintaining two transport/probe implementations. #424 owns schema-specific normalization, written-question handling and bounded source-target reconciliation; #425's independent sample controls and private replay should be consolidated by #399's integration owner, not merged as duplicated permanent workflows. Preserve exact tested evidence, add combined source controls and review the canonical shared wiring. No changes to public contract, catalogue, shared test list or deployment.

Production connector independently returned 23,057 catalogue records; query Vlaams Parlement parlementaire initiatieven (all scopes) returned partial Walloon matches only, not Flemish coverage. Existing tools unaffected. No new capability advertised as deployed.

Next: review actual official collection/filter pagination contract and run multi-page controls (do not infer completeness from search counts); verify additional status, vote and Gazette samples and dates; reconcile the two Flemish workstreams, extract reusable adapter if needed, integrate immutable reviewed metadata edition, and only then consider catalogue discovery/marketplace release separately. No PDF text redistribution or blanket reuse clearance.
