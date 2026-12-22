# Belgian Gazette / ELI publication evidence

Workstream #414, isolated from integration PR #399 at 0a0b6ab90253e8effb553b22ea4d89edb7c10450. No shared files, dependency, production or public contract changes.

## Reviewed observations (2026-12-10)

- [EU ELI register](https://eur-lex.europa.eu/eli-register/belgium.html?locale=fr) distinguishes original-publication and consolidated editions and the official PDF. [N-Lex](https://n-lex.europa.eu/n-lex/info/info-be/index) describes the two Justice services.
- [Chamber 56K1243](https://www.dekamer.be/flwb/html/56/N/56K1243.html) lists act date 29 July 2026 and publication date 15 July 2026.
- [Official Gazette HTML](https://www.ejustice.just.fgov.be/cgi/article_body.pl?caller=summary&language=nl&numac=2026005724&pub_date=26-07-29) was independently inspected via web retrieval. Its heading states 15 JULI 2026, and its marked Chamber note explicitly identifies K56-1243. This establishes a publisher-native reference and contradicts the Chamber act date. NUMAC 2026005724 and publication date 29 July are URL locator evidence, not separately authenticated PDF observations. Retain the discrepancy, not a silent correction.
- [Chamber 56K0146](https://www.dekamer.be/flwb/html/56/N/56K0146.html) records rejection with contradictory dates. No Gazette relation established; never fabricate one.

## Implementation and verification

Run `python3 scripts/test-gazette-eli.py -v` and `python3 scripts/audit-gazette-eli.py`. The latter checks the reviewed fixed Dutch Gazette article locator and exact opening act heading/marked Chamber note, preserves response size and SHA-256, uses strict declared charset decoding, bounds data and rejects redirects, identity conflicts and missing evidence. It does not publish raw document text or infer current legal force. Scope is one reviewed control, not a general Dutch/French corpus adapter.

Optional `--probe-eli` repeats eight exploratory ELI controls. Explicit head metadata parser remains provisional. Initial actual [run 48653654893](https://github.com/vecture-be/belgium-data-desk/actions/runs/48653654893) returned three Justel HTML responses but zero explicit metadata matches; original-edition routes failed. [Shape discovery run 48653850308](https://github.com/vecture-be/belgium-data-desk/actions/runs/48653850308) found no explicit ELI head evidence. Do not equate transport success with validated records.

[Run 48654118453](https://github.com/vecture-be/belgium-data-desk/actions/runs/48654118453) passed 11 deterministic tests; live CGI parsing did not pass. [Run 48654252804](https://github.com/vecture-be/belgium-data-desk/actions/runs/48654252804) passed offline checks but the live CGI request returned a transport error after charset support was added. Browser inspection is independent source review, not executable adapter success. Latest executable [run 48654703532](https://github.com/vecture-be/belgium-data-desk/actions/runs/48654703532), commit 15474d2, passed all 12 offline tests and failed the separate publisher audit with transport_error. Workflow runs deterministic checks on PRs and retains a separate live audit on the isolated branch or manual dispatch. The subsequent handover update is documentation-only.

## Handover and gates

Review-only, no production ingestion or merge authorization implied. Before activation: obtain a successful live runner response, review exact source HTML structure/encoding against the control, authenticate publication date against the official edition, check reuse permission, extend reviewed multilingual controls and run the integration branch's full CI. Coordinate shared audit/test wiring and public contracts through #399. Preserve unknowns and conflicting observations.
