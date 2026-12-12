# Justel scoped ELI metadata intake (#483)

Parent #399; complementary to #476 Gazette, #479 Codex, #480 Flemish initiatives, #482 Wallex, and #477 durable staging. Scope: official Justel exact ELI act locators and explicit CGI archive/reference links; no guessed NUMAC enumeration, full-text retention, new graph engine, activation or production changes.

## Actual publisher controls (browser reviewed 2026-12-12)

- https://www.ejustice.just.fgov.be/eli/wet/2016/05/04/2016009236/justel and https://www.ejustice.just.fgov.be/eli/loi/2016/05/04/2016009236/justel: NUMAC 2016009236, dossier 2016-05-04/17, three archived versions, explicit modifies link to 2007021037.
- Following the Dutch archive link exposed native CGI arch=003, matching NUMAC and dossier, explicit prior archive 002, publisher boundary 11-10-2026. Preserve boundary as reported, not an independently verified legal interval. The linked 2007021037 page used French title/content even with Dutch UI; requested language is not asserted as text language.
- https://belgiumlex.be/en/belgian-consolidated-legislation/ describes legislative index and consolidated legislation as distinct and daily amendment references. No documented bulk API established by this round.
- #478 statutory eligibility for covered public Justel normative text/index is distinct from access conditions and activation. This intake stores only scoped factual metadata/locators; no raw HTML, editorial additions, consolidated text or linked documents.

## Operator path

Run from reviewed checkout:
```sh
python scripts/justel_eli_intake.py https://www.ejustice.just.fgov.be/eli/wet/2016/05/04/2016009236/justel
mkdir -m 700 "$HOME/bdd-justel-private"
python scripts/justel_eli_intake.py --scope-reviewed --retain-dir "$HOME/bdd-justel-private" https://www.ejustice.just.fgov.be/eli/wet/2016/05/04/2016009236/justel
```
The second command requires operator verification of exact scope and published conditions; no bespoke publisher permission is assumed necessary for qualifying statutory material. This is not authenticated review or release approval. A batch accepts up to 20 explicit ELI locators, eight archive links each, fixed origin, max 2 MiB per response, sequential requests, stops on transport/identity failure, and exposes incomplete coverage. Default invocation prints counts only; no raw content or persistence. Private append-only content-addressed normalized batches with fsync/no-clobber publication and replay hash; observed raw SHA is evidence, not replayable raw bytes. No CI retention of real publisher data. Exact archive count match means only the declared chain, never legal completeness.

## Verification and handover

Offline test fixtures are synthetic and model the independently browser-reviewed labels/links above. The dedicated workflow separately attempts a bounded live source audit. Raw HTML DOM and actual machine transport have not yet been verified; parser deliberately fails closed. Source-specific metadata batches are portable input for #440/#477 and graph binding by #399 coordinator; do not activate them directly. Next: verify live HTML structure, collect independently discovered ELI seeds (Gazette canonical source), resume via explicit batches, broaden language/type controls and bind reviewed amendment edges. No claims of durable real corpus or full historical text yet.
