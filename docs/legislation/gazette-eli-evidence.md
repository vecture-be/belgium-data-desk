# Belgian Gazette / ELI publication evidence

Workstream #414, isolated from #399 at 0a0b6ab90253e8effb553b22ea4d89edb7c10450. No shared files or production public contract changes.

## Source discovery (2026-12-10)

- [EU ELI register for Belgium](https://eur-lex.europa.eu/eli-register/belgium.html?locale=fr) documents separate original-publication and consolidated editions and the official PDF link. [N-Lex](https://n-lex.europa.eu/n-lex/info/info-be/index) describes the two Justice services.
- [Chamber 56K1243](https://www.dekamer.be/flwb/html/56/N/56K1243.html) reports act date 29 July 2026 and publication date 15 July 2026. A later [official parliamentary transcript](https://www.lachambre.be/doc/CCRI/pdf/56/ic442.pdf) describes publication on 29 July. [Professional commentary](https://blog.oeccbb.be/fr/article/remuneration-du-dirigeant-2026-table-de-concordancedes-parametres-modifies-par-la-loi-programme-du-30-mai-et-la-reforme-de-lipp/32165) proposes NUMAC 2026005724 and act date 15 July. These are candidate coordinates, not a verified Gazette match or an automatic dossier relation.
- [Chamber 56K0146](https://www.dekamer.be/flwb/html/56/N/56K0146.html) records rejection with contradictory act/publication dates. Do not invent a NUMAC or assume a related law.
- No direct Gazette response verified from the chat environment (DNS failure; browser access also unavailable). Source audit runner must establish actual response shape. The parser's explicit ELI head metadata assumptions are intentionally provisional.

## Implementation and verification

Run `python3 scripts/test-gazette-eli.py -v` and `python3 scripts/audit-gazette-eli.py`. The latter makes eight fixed-coordinate, bounded requests for the EU documented example and tax reform candidate in Dutch/French, Gazette/consolidated editions. It rejects redirects, checks content type, preserves raw SHA-256 without retaining the text, validates explicit head metadata only and separates act/publication/effective date. A URL alone or body text is not identity evidence. Even matching dates cannot establish a parliamentary dossier relation; the official PDF and source identifiers need separate review. No raw publisher text in the report.

Dedicated Actions workflow separates synthetic regressions from publisher access; audit fails if no explicit metadata matches. It does not claim that a single successful control is coverage or clearance. On real response inspect metadata keys/statuses before changing parser. If the official HTML uses a different representation, extend only with observed publisher field evidence. No guessed title matching or date corrections. Reuse permission, actual PDF authentication, linked dossier identity, and stable full CI remain gates. Coordinate common audit and test wiring through #399 rather than modifying shared files here.
