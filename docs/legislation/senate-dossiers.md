# Senate dossier evidence — research handover (2026-12-10)

Claim #416; isolated from foundation #399. No production imports, tools, deployment or shared files. Official publisher documents its indexed dossier/document chronology at https://www.senate.be/contact/doc_fr.html and historical discovery at https://www.senate.be/lex/wetgevingsdossiers_fr.html . Publisher copyright notice https://senate.be/contact/copyright_fr.html does not itself specify a reuse licence; no bulk reuse clearance established.

## Independently reviewed controls (public HTML)
- 8-31: https://senate.be/www/?LANG=nl&LEG=8&MIval=dossier&NR=31 — resolution, six Senate documents, no Chamber reference displayed; plenary adoption and communication to recipients do not establish law.
- 8-127: https://www.senate.be/www/?LANG=nl&LEG=8&MIval=/dossier&NR=127 — seven Senate documents, explicitly reported Chamber 56-1480; first document 8-127/1 links to PDF object 134217908, date 25/9/2025. Publisher chronology reports sanction 15/7/2026 and publication 24/7/2026; no independent Gazette confirmation or legal force inferred.
- 8-223: https://www.senate.be/www/?LANG=nl&LEG=8&MIval=/dossier&NR=223 — Chamber reference 56-1679 and its document /1, three Senate documents. Publisher reports sanction 19/10/2026 and publication 29/10/2026; same caveat.

Bilingual catalogue index: https://www.senate.be/www/?KAMER=S&LANG=nl&LEG=8&MIval=Dossiers%2FDocsVanAlleDosMetOpschrift . Browser could read indexed display excerpts, not raw HTML; the execution container has no DNS for Senate. Do not equate browser verification of fields with an executed HTML parser replay.

## Implementation and commands
Python standard library only. Fixed six-page sample (3 dossier identities x 2 languages); bounded response, timeout, strict identity, document table, date validation, duplicate rejection and explicit PDF ID evidence. Compare observed Dutch/French document keys and dates without conflating language variants or claiming complete history. The chronology diagnostic counts dated rows containing listed reference text, not votes or resolved events. No raw HTML, free-text names, title or full document text logged or retained. The source URL and SHA-256 support traceability but not exact replay without privately retained raw content. No arbitrary URL or runtime service dependency.

`python3 scripts/test-senate-dossiers.py`
`python3 scripts/audit-senate-dossiers.py --live`

Dedicated workflow runs offline tests on pushes and PRs. Live sample is separately opt-in via manual dispatch only after the access gate is resolved. Inspect actual logs for parser success, heading/table drift, missing PDF IDs, date disagreements and count differences. Synthetic tests are not a substitute for this. Compare real evidence with the above controls; do not silently infer Chamber links from matching titles, legal status from document kinds, or complete coverage. If HTML schema is unsupported, fail closed and refine only against reviewed raw source markup. Future: verify licence, wider historical/language samples, stable publisher document IDs, explicit chronology stage grain and Gazette confirmation; only then consider integration into a reviewed normalized collection.

## Verification and access gate

- [48653628218](https://github.com/vecture-be/belgium-data-desk/actions/runs/48653628218): six offline tests passed; all six HTTP requests failed (no status recorded initially).
- [48653777309](https://github.com/vecture-be/belgium-data-desk/actions/runs/48653777309), job 149535933913: seven offline tests passed; all six canonical official requests returned HTTP 403. No real HTML response or parser evidence obtained. Do not retry with alternate identity, proxies or workarounds. Ask publisher for documented permitted machine access/reuse.
- Access refusal now stops the entire bounded sample immediately. Live audit is manual only; offline CI does not establish access. [48653959121](https://github.com/vecture-be/belgium-data-desk/actions/runs/48653959121) and [48653983656](https://github.com/vecture-be/belgium-data-desk/actions/runs/48653983656) passed on intermediate commit d12dd38. Latest table-scoping and control-shaped fixtures require exact-head CI.
- Authorized private capture replay: `python3 scripts/audit-senate-dossiers.py --file /private/dossier.html --reference 8-127 --language nl` (optional explicit encoding). No acquisition workaround; never commit captures. Replay timestamp does not substitute for unknown original observation time. No raw content uploaded or logged.
- Actual production catalogue query on 2026-12-10, scope all, limit 3, 'Belgische Senaat wetgevingsdossiers' returned partial_matches_only, all unrelated soil records. Catalogue overview 23,057 records. Do not claim production legislative coverage. This is a missing-source workstream, not a ranking change.

## Integration

PR #429 against #399, four exclusive new files. Keep draft until combined CI, real permitted source replay and rights review; no automatic ingestion or public contract promotion. The offline implementation can be reviewed independently. No changes to shared files.

### Bilingual PDF evidence completeness

`pdfEvidenceMissing` lists common document references lacking a recognized PDF identifier on either side; `pdfEvidenceConfirmed` lists common references with matching non-null identifiers. Existing conflict fields remain unchanged. Missing evidence is diagnostic, not a conflict or confirmation of document equivalence. Prior full repository CI 48654135191 and offline audit 48654135216 passed; new regression CI must be checked separately. No authorized raw capture has been obtained.
