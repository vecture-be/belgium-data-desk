# Chamber corpus replay — #463

Claimed from verified foundation b684798ba0b26cece9bb9d22dee8b34c8d36fd53 (CI 48720624882, source audit 48720625060). This is a research-only increment, with no public MCP, registry, edition store or shared workflow changes.

## Source selection

18 explicit reviewed references in three legislatures (54–56). Existing lifecycle controls: 56K0146, 56K0877, 56K1197, 56K1243, 56K1492, 56K1580. Additional official publisher fiches or indexed fiche evidence reviewed 2026-12-11:

- https://www.dekamer.be/flwb/html/54/N.old/54K0850.html
- https://www.dekamer.be/kvvcr/showpage.cfm?cfm=%2Fsite%2Fwwwcfm%2Fflwb%2Fflwbn.cfm%3Flegislat%3D55&dossierID=2376&language=nl&section=%2Fflwb
- Same official dossier search locator (legislature 55): 3012, 3025, 3436, 3856, 3878.
- https://www.dekamer.be/kvvcr/showpage.cfm?cfm=%2Fsite%2Fwwwcfm%2Fflwb%2Fflwbn.cfm%3Flegislat%3D56&dossierID=1368&language=nl&section=%2Fflwb
- https://www.dekamer.be/flwb/html/56/N/56K1469.html
- https://www.dekamer.be/flwb/html/56/N/56K1522.html
- https://www.dekamer.be/flwb/html/56/N/56K1526.html
- https://www.dekamer.be/flwb/html/56/N/56K1613.html

The 55K2376 and 55K3025 fiche snippets explicitly identify bicameral procedure; this is a source-selection observation, not an asserted normalized result. The indexed official /flwb/xml/55/ archive returned Request Rejected on opening; do not enumerate it or bypass refusal. The sample is purposive and not a complete or representative collection. XML availability is independently gated by actual runner replay.

## Implementation and execution

Reuse canonical probe_chamber, fixed-origin transport, XML normalization and searchChamberDossiers; no alternate parser or index. Bounded allowlist, explicit partial/unavailable outcomes, stop on HTTP 401/403/429 without retrying alternate paths, quarantine all same-legislature native-ID collisions; cross-legislature reuse is reported separately. Replay exact native/reference/canonical identities through existing search and test malformed references. No raw content persisted; normalized records passed ephemerally to Node only. Report contains counts, procedural flags, hashes and identities, not titles or names. A partially observed sample produces nonzero exit; no blanket completeness or rights approval inferred.

Run offline: `python3 scripts/test-chamber-corpus.py -v`. Live: `python3 scripts/audit-chamber-corpus.py` (18 reviewed references, or repeat --reference to restrict). Dedicated PR workflow executes offline tests; live gate is manual dispatch only after the two failed replays. Do not retry until publisher access/representation is resolved.

## Handover

Initial exact head 5967b42: full CI 48731744101 succeeded, dedicated offline 10/10 passed; live 48731744804 failed (0/18 accepted). Follow-up code head cbce10b: offline 12/12 passed, live 48731945184 failed (0/3 accepted on previously verified 56K1580, 56K0877, 56K1243); each returned two responses not accepted by the canonical normalizer. Actual response type was not recorded, so HTML/interstitial remains a hypothesis, not a confirmed diagnosis. Further code adds an explicit HTML stop and sanitized content type/byte diagnostics; live job now requires manual dispatch after review. Local git access failed DNS. Final code CI pending. Coordinator: inspect actual logs before integration. If full sample fails, preserve exact per-reference states and do not claim broad verified ingestion. Next step after source review is approved edition binding and documented publisher discovery feed; subdocument containers are reported structurally only, not parsed into invented relationships. Integrate with canonical search/graph via coordinator; do not duplicate source transport or promote unapproved content. No production deployment.
