# Raad VGC document evidence — research only

Issue #448, base 05bbcd94bc0707c17be93a3b7cfe735b054ef1db. Distinct from regional/GGC Weblex and COCOF. Manual official-source review on 2026-12-10; no raw HTML/PDF, title corpus, personal names, production integration or automated capture.

## Publisher controls

- Recent list: https://www.raadvgc.be/documenten/
- Archive: https://www.raadvgc.be/documenten/resultaat/
- Committee listing: https://www.raadvgc.be/parlementair-werk/commissie-voor-reglement/
- Reuse policy: https://www.raadvgc.be/disclaimer/

Ten exact detail locators opened and their displayed date/category inspected. The archive/list supplies the reference; the detail page supplies date and type but does not independently show the complete reference. Hence locator/date agreement is not a proof of stable native identity, historical coverage, adoption or legal force.

| Detail ID | Literal scoped reference | Detail date | Evidence |
| --- | --- | --- | --- |
| 5197 | 3A (2025-2026) 1 | 2026-06-04 | proposal |
| 5215 | 3A (2025-2026) 2 | 2026-07-07 | amendment |
| 5216 | 3A (2025-2026) 3 | 2026-07-07 | committee report |
| 5082 | 861 (2025-2026) 1 | 2025-12-19 | resolution proposal |
| 5024 | 9 (2025-2025) 1 | 2025-12-16 | nonconsecutive session label, preserve unresolved |
| 5330 | 5 (2026-2027) 1 | 2026-11-20 | draft |
| 5336 | 5 (2026-2027) 2 | 2026-12-01 | committee report |
| 5335 | 9A (2026-2027) 1 | 2026-12-01 | detail type budget |
| 5334 | 9 (2026-2027) 1 | 2026-12-01 | detail type budget |
| 5314 | IV (2026-2027) 3 | 2026-10-30 | verbatim report |

Detail URL pattern: https://www.raadvgc.be/documenten/document/?documentid=5197 (replace with individually observed ID above). 5336/5335/5334 have identical displayed headings and dates, different native locators and scoped references; two detail types are budgets despite the heading appearing to describe a committee report. Never infer type from title or merge by title. The 5024 date agrees across pages but session 2025-2025 is literal malformed evidence, not corrected to 2025-2026.

The archive explicitly lists the download locators for 5197 and 5215 as subjects under 5216; 5197 is also listed as a subject under 5215. The corresponding archive rows use the exact same download URLs for their own documents. These are three publisher-listed subject associations, not an adoption, procedural sequence or legal amendment relationship. PDF contents not used, stored or parsed. The implementation uses exact URL equality within same list scope/observation, with explicit ambiguity and unresolved states.

## Rights boundary

The publisher notice restricts use to informational/educational purposes and excludes further reproduction, distribution, commercialization and exploitation by third parties. Public reading is not commercial ingestion permission; do not activate, automatically download, retain or redistribute source content until a source-specific rights decision (including relevant statutory reuse analysis and written clarification where appropriate). The code intentionally has no network path and hard-blocks production eligibility. The only persisted controls are minimal factual references and links for this research audit. No source raw bytes or content digest can therefore be claimed.

## Executable evidence

`python3 scripts/test-raad-vgc-documents.py` and `python3 scripts/audit-raad-vgc-documents.py` replay minimal manually reviewed facts and adversarial perturbations. The dedicated workflow runs offline tests and bounded diagnostic output; green means offline replay, not live machine capture. Shared CI/package/audit wiring belongs to the coordinator. Actual official pages were manually inspected in this session; no second automated ingestion. No production changes or public tool declaration changes.

## Integration next

Do not wire to #440 activation or #442 canonical graph as approved evidence until the coordinator and source rights reviewer resolve the scope. The three relation observations are candidate input to #442 only after review. Consider independently checking the historical VGC archive at https://vgc.vlaamsparlement.be/vgc/ under its own rights and access rules, without assuming its identifiers match the Raad site. Obtain permitted native reference/detail evidence and resolve the malformed session before broadening. Keep raw source access and commercial reuse gated.
