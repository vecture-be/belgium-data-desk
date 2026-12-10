# Senate dossier identity: bounded research handover (2026-12-10)

Ownership #419, based on foundation 0a0b6ab90253e8effb553b22ea4d89edb7c10450. No shared files, npm scripts, catalogue, public MCP declarations or deployment modified.

## Source observations and semantics

The Senate's [documentation](https://www.senate.be/contact/doc_nl.html) and [dossier explanation](https://www.senate.be/lex/wetgevingsdossiers_nl.html) distinguish dossier chronology and documents. Dossier identifiers are institution-scoped. The legislature number used by the Senate is not the Chamber legislature number. A document number is not a chronology sequence. The Dutch and French views of a dossier are language mirrors, not independent votes or procedures.

Manually reviewed publisher web views on 2026-12-10 (web-indexed observations, not freshly captured raw HTML). The six views contained 16 distinct Senate document identifiers with matching displayed document dates:

| Senate | NL/FR sources | Observed document rows | Explicit Chamber dossier |
| --- | --- | --- | --- |
| 8-148 | [NL](https://www.senate.be/www/?LANG=nl&LEG=8&MIval=dossier&NR=148) / [FR](https://www.senate.be/www/?LANG=fr&LEG=8&MIval=dossier&NR=148) | 8 | 56-1481 |
| 8-160 | [NL](https://www.senate.be/www/?LANG=nl&LEG=8&MIval=%2Fdossier&NR=160) / [FR](https://www.senate.be/www/?LANG=fr&LEG=8&MIval=dossier&NR=160) | 1 | absent |
| 7-280 | [NL](https://www.senate.be/www/?LANG=nl&LEG=7&MIval=dossier&NR=280) / [FR](https://www.senate.be/www/?LANG=fr&LEG=7&MIval=dossier&NR=280) | 7 | 55-2602 |

8-148/1 dated 2025-09-25 is visibly bilingual on [the Senate PDF cover](https://www.senate.be/www/webdriver?MIcolObj=pdf&MInamObj=pdfid&MItabObj=pdf&MItypeObj=application%2Fpdf&MIvalObj=134217930). 8-148/8 dated 2026-04-03 is the transmitted text; [Chamber DOC 56 1481/001 cover](https://www.dekamer.be/FLWB/PDF/56/1481/56K1481001.pdf), p.1, explicitly identifies the transmitted bill and cites the Senate document numbers including /8. This is a transmission relation, not same-suffix identity. [Chamber DOC 55 2602/005 cover](https://www.dekamer.be/doc/FLWB/Pdf/55/2602/55K2602005.pdf), p.1, explicitly identifies itself as both 7-280/5 and 55 2602/005, dated 2022-05-23. This is a joint document relation, not transmission. Do not extrapolate the mapping to other suffixes or compare exact texts without bytes. The two covers were visually inspected. 8-160 is an information-report procedure, with a request adopted in the chronology; this is not enactment. In 7-280, /2 and /3 precede /1 by date; chronology and numeric document suffix must remain distinct.

The Senate and [Chamber 56K1481](https://www.dekamer.be/flwb/html/56/N/56K1481.html) both report sanction on 2026-07-15 and publication on 2026-07-24. Not independent Gazette verification, and not effective-date evidence; the Gazette workstream owns that question.

## Implementation and verification

- scripts/audit-senate-dossiers.py: fixed six-source bounded sample, strict source type/charset, byte bound, no redirects, strict dossier heading/table identity/date checks, bilingual agreement/disagreement and scoped cross-chamber cover corroboration. Output includes document IDs/dates and response digest/time only, no raw HTML, titles, PDF text or personal names. Cross-chamber cover metadata is manually reviewed input, not a PDF parser or proof of authenticity for arbitrary callers.
- scripts/test-senate-dossiers.py: synthetic HTML replay of observed IDs/dates, including all 16 records and two independently reviewed covers. Negative checks for wrong identity, duplicate/foreign IDs, invalid dates, mirror differences, missing links and access refusal. Actual HTML structure has not been validated directly.
- First [runner 48653577584](https://github.com/vecture-be/belgium-data-desk/actions/runs/48653577584), six offline tests passed, live HTTP errors across six requests. Second [runner 48653719445](https://github.com/vecture-be/belgium-data-desk/actions/runs/48653719445), six offline tests passed; the first request returned HTTP 403, remaining five skipped intentionally. Local DNS unavailable. This is a source access gate, not evidence of empty data or malformed HTML. Do not attempt to circumvent the refusal.
- Dedicated workflow now runs offline tests on changes. Live audit is explicit opt-in only (workflow dispatch once on default branch, or authorized local invocation); no recurring source requests. Offline green does not clear the live source gate.
- No explicit reusable open licence confirmed: [Senate copyright page](https://senate.be/contact/copyright_nl.html) gives availability/accuracy disclaimer, not licence. Do not promote, harvest in bulk, or distribute raw documents until access and reuse reviewed. Seek approved machine-access mechanism or export from the Senate documentation service. Source rights and historical coverage remain unknown.

## Integration decision

Review as isolated research only. Integration owner can wire the standalone tests and incorporate source status into shared handover. Do not enable a new production endpoint or public MCP tool, and do not mark Senate ingestion as ready. After authorized source access: inspect actual HTML encoding/table shape and test redirects/variants, add bounded publisher-supported list discovery with count/paging evidence, verify full raw-page replay, then establish reuse and coverage. Keep the current sample explicitly separate from historical completeness.
