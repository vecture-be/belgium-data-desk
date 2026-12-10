# COCOF parliamentary document evidence (#445)

Research-only, isolated from Brussels/GGC Weblex (#422), PFWB and the separate COCOF link-only gate (#446). Baseline 05bbcd94; no MCP contract, catalogue, shared CI, deployment or retention changes.

## Source and rights

- Official register: https://www.parlementfrancophone.brussels/documents/documents-parlementaires
- Official terms: https://www.parlementfrancophone.brussels/mentions-legales (reviewed 2026-12-10). Publisher-owned textual/numeric material is generally permitted for attributed noncommercial, nonadvertising use; commercial reproduction requires prior permission. Whole-page surface links are allowed. Third-party rights remain separate; this is not an open-reuse licence. The publisher also says the Gazette is authoritative for officially published texts.
- The register is a dynamic search form; no documented machine enumeration or total established. This increment does not scrape the register or PDFs, retain pages, log source titles or people, or create a reusable content dataset. It uses four fixed detail pages for transient noncommercial research verification. Permission required before commercial ingestion/retention or routine refresh; no production integration.
- Browser observations on 2026-12-10: proposal 21 (2024–2025), part 1, links to plenary minutes 16 of the same session; minutes link back to proposal 21. Interparliamentary bulletin of 27 January 2026 has session 2025–2026 but no displayed document number, and links to proposal 24 (2024–2025), part 1. Exact destination pages independently reviewed. All four source URLs are fixed in the audit. Cross-session associations are possible; they are not lifecycle or adoption evidence. Session-only links do not establish numbered identity.

## Executable evidence

`python scripts/test-cocof-documents.py`: synthetic replay, not stored publisher HTML.
`python scripts/audit-cocof-documents.py --research-live`: explicitly bounded one-time research replay, four requests maximum, 1 MiB per body, 15-second socket timeout, no redirects, no PDFs, no arbitrary URLs or publication of raw content. Only aggregate verification counts and raw response digests are emitted on success. Transport or source-shape failures are distinct and never reported as zero records.

The source-scoped page URL is a locator, not a proven permanent record ID. Number, session, part and literal type remain separate; missing number stays unknown. Numbered links are compared against the actual destination type/reference, not inferred from slug or text similarity. Unnumbered/invalid links are counted but not promoted. No legal-force assertion, no historical completeness or reuse approval.

## Handover

Dedicated workflow has offline replay on the isolated PR, plus a bounded live research check for this increment. Do not register recurring capture or integrate with a production corpus. Browser evidence is independently reviewed; exact-head runner conclusions must be inspected before marking replay verified. The #399 coordinator owns any future shared integration. No duplicate parser (#447); #446 owns complementary link-only rights evidence.
