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

Dedicated workflow runs offline tests then live sample. Inspect actual logs for parser success, heading/table drift, missing PDF IDs, date disagreements and count differences. Synthetic tests are not a substitute for this. Compare real evidence with the above controls; do not silently infer Chamber links from matching titles, legal status from document kinds, or complete coverage. If HTML schema is unsupported, fail closed and refine only against reviewed raw source markup. Future: verify licence, wider historical/language samples, stable publisher document IDs, explicit chronology stage grain and Gazette confirmation; only then consider integration into a reviewed normalized collection.
