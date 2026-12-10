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

## First runner and follow-up

Initial exact head 9b44dc7: [dedicated research run 48660401821](https://github.com/vecture-be/belgium-data-desk/actions/runs/48660401821), offline job 149559449516: nine tests passed. Live job 149559448583 parsed three pages before transport became unavailable on the fourth; it exited 2, with no assertion of successful control matching. This is not a missing document or a source-shape failure. No retry of the fourth URL in the next replay: the isolated research job explicitly selects `--scope three-page`, verifies those three controls, two directed reciprocal edges and the declared but machine-unobserved fourth destination. A successful scoped run must still report `allReviewedControlsVerified: false`; default four-page CLI continues to require all four and exits nonzero on transport failure. Partial source observations now survive transport failure with independently checked counts and per-response digests/time. Duplicate occurrences and contradictory target claims are retained rather than collapsed or resolved by ordering; no conflicting target becomes corroborated.

Concurrent later #447/#451 reviewed additional budget controls (64/1 and 64/3, and report 57/7) and an Openbudgets proposal 20/1 with meeting references. Preserve those complementary browser observations as review evidence, not a second overlapping parser or automated acquisition. #445 is the earlier exclusive parser claim; coordinator must select one implementation. The agenda URL namespace and unnumbered relations are not supported by this parser; they remain explicit future research gaps, not inferred matches. Commercial reuse remains blocked.

## Final research replay decision

Exact code head 4719727: [ordinary full CI 48660796461](https://github.com/vecture-be/belgium-data-desk/actions/runs/48660796461) completed success; [dedicated research workflow 48660796496](https://github.com/vecture-be/belgium-data-desk/actions/runs/48660796496) had ten successful offline test methods (job 149560852148), but the live job 149560852916 returned transport_unavailable before any of the three selected pages were retrieved (exit 2). All three planned controls were explicitly missing, no source digests, no asserted matches. This does not invalidate the browser observations or initial three parsed responses, but no complete independent machine verification of any reviewed association was established. Do not retry repeatedly or circumvent source access. The PR workflow now exercises offline regressions only. Live replay requires deliberate workflow dispatch with explicit approval of noncommercial research/rights scope; it remains a blocked release gate, not a skipped-success claim. No source-specific commercial permission, full enumeration, private edition retention or production integration is established.
