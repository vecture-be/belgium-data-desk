# Federal corpus consolidation (research-only)

Base: 7ca3f0bdad420852c38e979b7c244fe03035ac22. Isolated consolidation of #469, #472, #431 and #433; no canonical shared graph/facade/edition edits or public contract change. Source-specific live workflows deliberately not imported; a single offline workflow exercises their regressions. Do not retry explicitly rejected publisher access from another route.

## Actual access and rights check, 2026-12-11

- https://www.dekamer.be/FLWB/xml/ returned a request-rejection HTML page. Earlier indexed directory evidence of six archives (50–55) is not current byte/schema verification. Zero archives acquired, no historical completeness or corpus performance claims.
- https://data.dekamer.be/ describes its API as conceptual test data (beta 0.0.6, 2016-11-08). Not an authoritative substitute.
- https://www.dekamer.be/kvvcr/showpage.cfm?html=/site/wwwroot/searchlist/faqN.html&language=nl&section=/searchlist distinguishes official acts (freely reproducible under XI.172 §2 WER) from site/brochures/third-party works (permission needed). This does not resolve database rights, automated extraction access, personal-data processing, retention or commercial corpus redistribution.
- https://www.dekamer.be/kvvcr/showpage.cfm?language=nl&section=/archive&story=info.xml: printed parliamentary documents since 1831, most open printed archives on site; the Chamber determines its archival access policy. Unpublished material requires prior written permission. Request a supported archive delivery mechanism, exact member schema, scope and reuse terms from publisher; no alternate endpoint probing.

## Integrated seam

Existing corpus capture now passes exactly the same bytes and evidence to the subdocument reconstructor. Archive URL, archive/member digest, exact member locator and caller review reference stay separate from live XML URL provenance. Missing/invalid membership remains unverified; foreign or duplicate rows remain quarantined. No inferred amendment target or legal force. Aggregate counts exclude quarantined dossier identities; bounded 50,000 accepted member records. The existing search engine still only recognizes corroborated main documents; exact subdocument retrieval and graph binding require integration-owner changes. Gazette reconciliation and ELI diagnostics are carried forward without automatic live acquisition or date repair; connecting them to the shared graph is still a gate.

Synthetic regression only, no publisher archive bytes retained or new rights approval. A complete supplied archive replay is not complete historical coverage. CI evidence must be read from the exact integration head. No merge/deploy.

## Verification round 2

- Historical control 55K2376: https://www.dekamer.be/kvvcr/showpage.cfm?cfm=%2Fsite%2Fwwwcfm%2Fflwb%2Fflwbn.cfm%3Flegislat%3D55&dossierID=2376&language=nl&section=%2Fflwb — Chamber and Senate sequences overlap; four selected Chamber rows reviewed, no Senate-to-Chamber projection.
- Historical control 55K3025: https://www.dekamer.be/kvvcr/showpage.cfm?cfm=%2Fsite%2Fwwwcfm%2Fflwb%2Fflwbn.cfm%3Flegislat%3D55&dossierID=3025&language=nl&section=%2Fflwb — three selected Chamber rows reviewed.
- Current control 56K1243: https://www.dekamer.be/flwb/html/56/N/56K1243.html and https://www.dekamer.be/flwb/html/56/F/56K1243.html — four selected rows; both language fiches report law date 29 July and Gazette date 15 July. Preserve contradiction. These are independent HTML comparisons, not source XML replay. Eleven additional row controls (33 field comparisons).
- An indexed Chamber directory for legislature 55 lists individual XML files including 55K2376 and 55K3025, but index age and gaps do not establish completeness or current access. No further XML access attempted.
- Local --gazette-audit consumes bounded output from the existing Gazette audit; reconciles against accepted canonical Chamber observations, not the audit's manually entered Chamber dates. Hash/identity checks and collision quarantine are fail-closed. No download, storage, inferred law validity or graph mutation. Authenticity and exact bytes remain external verification gates.
- First integration head eb9593e8ce4532e01522f3782952bca954d508d0: dedicated offline CI 48814340037 passed all five test steps; new head requires independent rerun.

## Verification round 3 — canonical graph binding

Round 2 head 86f835b3c97ea84a302ebf7b0fded79dd18e1bc1: dedicated integration CI 48814783101 and full CI 48814785365 both SUCCESS.

Added an isolated supplemental claim projection into the existing graph (no graph or search replacement, no changes to shared graph/facade). Existing canonical main-document projection reused for live observations. Native subdocument membership edges require matched capture/dossier/row identity; contradictory membership reports are withheld. Historical caller-supplied archive claims remain unresolved (default graph traversal withholds them) until publisher authentication; archive+member digests preserved in graph evidence, exact member path in dossier provenance. Gazette NUMAC edges are unresolved for caller-supplied audit metadata, and exact dates/discrepancies remain in the reconciliation output. The graph must not fabricate a timestamp from a date-only Gazette control. Cross-legislature native dossier ID collisions are withheld from the existing unscoped graph, not collapsed. Canonical facade and reverse traversal tested against explicitly synthetic data. Shared graph namespace resolution, authenticated source replay, subdocument exact-search integration, durable edition rights/activation and independent PDF verification still required. No publisher downloads or deployment.
