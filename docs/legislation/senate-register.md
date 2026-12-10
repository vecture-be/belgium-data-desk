# Senate register evidence — issue #420

Research only, stacked on #399. The Senate's official bilingual register
(https://www.senate.be/www/?KAMER=S&LANG=nl&LEG=8&MIval=Dossiers%2FDocsVanAlleDosMetOpschrift)
lists term 8 dossiers, NL/FR titles, and document references with listed dates.
Belgiumlex documents the scope and limitations:
https://belgiumlex.be/en/senate-legislative-file/ — Chamber documents are linked,
not hosted in the Senate databank; only important Chamber plenary events are
included in the chronology. The register also includes non-legislative dossiers.
A publicly viewable source does not establish bulk reuse rights.

Independently reviewed indexed source examples: 8-50 contains 8-50/1 dated
19/11/2024; 8-167 contains both 56-1065/1 dated 30/9/2025 and 8-167/1 dated
21/11/2025; 8-161 has multiple documents including 8-161/2 and /4 on 6/7/2026.
These are purposeful controls, not completeness claims. French-indexed register
also shows explicit "Geen parlementaire documenten" cells. The observed 8 and 56
prefixes are scoped to these terms, not a general historical numbering rule.

Run python3 scripts/test-senate-register.py then python3 scripts/audit-senate-register.py.
Offline tests use synthetic markup with reviewed reference/date controls. Local
replay is supported via --file. Fixed publisher URL, bounded bytes, strict
decoding, schema gate, row accounting, duplicate quarantine, source link
observations (never followed), explicit unknown/empty listing states, reference
scope, date validation, cross-dossier/date conflict diagnostics and content
hashes. No raw titles/documents logged in the audit. No guessed cross-chamber
dossier links, votes, enactment or force; no retention or promotion.

Direct local source access failed DNS. Check the dedicated branch audit logs for
actual HTML/schema and controls; if any row is rejected, inspect structure before
modifying the parser. The workflow fails when controls fail or any row is rejected.
Next: validate actual anchor formats and coverage against a second official
listing, clarify rights and source freshness, then wire a reviewed edition into
the integration coordinator's snapshot architecture. No shared files changed.

## First observed verification and access gate

Exact commit b27ac032388cd59c6330e3639d64e65eaf732e7e: GitHub Actions run
https://github.com/vecture-be/belgium-data-desk/actions/runs/48653586360, job
149535254664, checked out that commit and ran all six offline tests successfully.
The actual fixed-source request returned HTTP 403. No HTML was retrieved; no
actual schema, anchor, count, or normalized replay is established. Do not retry
or circumvent the denial; obtain publisher-approved access or a rights-cleared
local sample. Live execution is now opt-in only, not repeated on branch pushes.
Production search for "Senaat parlementaire dossiers" returned partial Walloon
results, not Senate coverage.

Second increment: date-sensitive reviewed controls, exact scope-qualified document
occurrence lookup without title matching, explicit row accounting including both
rows in a duplicate collision, link coverage diagnostics, restricted redirects,
and explicit denied-source audit output. Two additional focused tests; verify
new exact-head offline CI and standard PR CI. No public import or snapshot
promotion. Integration should retain this as a research adapter only until
publisher access and real HTML replay are established.
