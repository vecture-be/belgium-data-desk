# CELLAR durable source edition staging — 2026-12-11

Parent #399; related #440/#450 (canonical Walloon edition activation), #444/#452 (rights inventory). Independent source evidence and staging storage only. **No production Worker binding, public activation, merge to main, deployment, full-text retention or production rights approval.**

## Actual publisher evidence

Verified foundation 7ca3f0bdad420852c38e979b7c244fe03035ac22: all seven exact-head workflows successful. Two real source audits, not fixtures:
- [2026-12-10, run 48654174241](https://github.com/vecture-be/belgium-data-desk/actions/runs/48654174241), job 149537346755, revision 2783dd90f529ccb85bc7a3b00141f7f82e32423b.
- [2026-12-11, run 48737439896](https://github.com/vecture-be/belgium-data-desk/actions/runs/48737439896), job 149821209802, revision 7ca3f0bdad420852c38e979b7c244fe03035ac22.

Both ran the same exact audit blob 6cb6845dcdf4b1769ab2ca1a2b41799f3a152a71; three controls, 102 metadata rows each, all source checks passed. Structured normalized records already emitted in public audit logs are retained verbatim in df46ae7b0899acfce94b631fcb145cc20efb676f, file SHA-256 f3c3f16513e664a33357e6fc1c95d382644a675c388f843b5e06240eb72962cb. No original publisher bytes were in those logs; recorded source-byte hashes are provenance, not independently replayable raw evidence.

Normalized edition digests:
- Dec 10: c2deacbc68cfdb4b0ed5f5a4a112d0444b799f9e1cfc02c1251969cffebca722.
- Dec 11: 1680839f1077a6588174ee2859b311c8553ea10ad99ff3e345c21e2ee7a2573a.

Three identical reported raw digests and normalized source content across the observations. No legal change, legal force, or corpus coverage inference. Exact observation-pinned replay is a verification control, not a second legislative query engine.

## Rights and activation matrix

The official [CELLAR legal notice](https://op.europa.eu/en/web/cellar/legal-notice), directly inspected through available publisher-page retrieval on Dec 11, states CC0 1.0 for data and metadata. [Official machine access](https://op.europa.eu/en/web/cellar/cellar-data/metadata/knowledge-graph) documents the fixed SPARQL endpoint. This supports narrow reuse of structured metadata, including private retention, database reuse and commercial redistribution under CC0, not third-party content, logos, PDFs or linked manifestations. Preserve provenance voluntarily. Public activation still requires independent operational and canonical edition review. Policy retrieval has an indexing/cache limitation; recheck current terms at activation. No fictitious independent reviewer or rights approval recorded.

| Source/scope | Access | Copyright / database rights and commercial reuse | Retention and activation |
|---|---|---|---|
| CELLAR three exact structured metadata controls | successful actual fixed-origin audit | CC0 data/metadata; no logo, text or third-party assets | normalized retention performed; raw private candidate path implemented; public held |
| Flemish Parliament offered API data | prior combined API audit successful, HTML hold remains | [model licence v1.0](https://www.vlaamsparlement.be/nl/parlementair-werk/dossiers/dossiers/open-data) permits reproduction, adaptation, commercial use with attribution/privacy/no endorsement | conditional, exact product/field scope and retention review; linked files excluded |
| Vlaamse Codex API | [documented API](https://codex.opendata.api.vlaanderen.be/docs/); bounded prior historical tests | API accessibility/official acts does not clear database or editorial rights | hold persistent corpus and redistribution |
| Wallex | public portal, machine access not established | [indexed official notice dated 7 Sep 2022](https://wallex.wallonie.be/contents/djas/1/1043.html) restricts commercial reuse, conflicting with #452's reported 8 Dec 2026 notice; cached retrieval does not settle which is current | hold commercial corpus; obtain current publisher confirmation and exact scope, wallex.avis@spw.wallonie.be |
| Chamber official acts and FLWB XML metadata/database | prior source audit, subsequent XML parse failures; archive replay not verified on actual archive | [FAQ](https://www.dekamer.be/kvvcr/showpage.cfm?html=%2Fsite%2Fwwwroot%2Fsearchlist%2FfaqN.html&language=nl&section=%2Fsearchlist) distinguishes official acts from other material; no extrapolation to database | hold raw archive, metadata and linked files until scope and actual source authorized |
| Walloon Parliament publication metadata | prior actual export audit | [publisher terms](https://www.parlement-wallonie.be/opendata/) require credit, actual latest data-update date, integrity; CC BY declaration alone insufficient | hold private corpus activation until actual update date and rights review |
| PFWB API and debates | prior actual audit, [API docs](https://www.pfwb.be/opendata) | [notice](https://www.pfwb.be/mentions-legales) differentiates debates; API not licence | hold persistence and commercial redistribution pending clarification |
| EUR-Lex full text/other Belgian institutions | separate scope | rights/exclusions unresolved; do not extend CC0 metadata | hold |

The existing 16-scope #452 inventory remains canonical for other scopes. Coordinator owns inventory reconciliation and activation decisions; this is a source-specific eligibility handover, not a competing registry.

## Actual durable Cloudflare staging

Provisioned isolated EU-jurisdiction D1 database **belgium-data-desk-legislation-staging**, UUID f796e5f9-58c1-42a3-b184-53b104bbfd57, on the same account as Belgium Data Desk. No worker binding, no routing or deploy. Existing CardNest databases not touched. R2 list API reported R2 disabled on this account. No paid upgrade requested. Dedicated staging is preferable to sharing unrelated application state or reusing the feedback Durable Object.

Applied staging-d1.sql using the authenticated Cloudflare connector: 13 statements succeeded. Actual atomic ingestion inserted 2 observation editions, 3 deduplicated content records (8,975 bytes of normalized payload), 6 memberships. Repeat insertion changed zero rows. A separate API call reconstructed both original observations exactly. Both activation_eligible values are zero. No raw publisher bytes uploaded to GitHub or stored in D1 in this round.

Actual D1 selection exercise on channel verification-only:
- generation 1 Dec 10, generation 2 Dec 11;
- stale expected-current operation changed zero rows;
- missing candidate rejected by trigger, generation 2 preserved; logical quarantine recorded for all-zero test digest, no raw material;
- immutable edition update rejected;
- generation 3 explicit rollback to Dec 10, generation 4 explicit refresh to Dec 11.
- Four persisted transition events; selection is **not** an active canonical/public edition. SQL is an isolated verification storage adapter, not production activation authorization. Existing #440 review/activation remains authoritative. Application immutability is not WORM or protection from database administrator deletion.

D1 pricing: [published free allowances](https://developers.cloudflare.com/d1/platform/pricing/) include 5 GB aggregate storage and 100,000 rows written/day, 5 million rows read/day. Account plan/aggregate billing headroom not independently established. Pilot storage negligible. Raw candidate cap 128 KiB per response, three exact requests / 384 KiB per capture; worst-case daily retention about 137 MiB/year raw before base64/DB overhead, much lower for unchanged content. No bulk crawl. Add storage only after measured corpus needs; do not enable R2 for this tiny pilot.

## Reproduction and operator boundary

```sh
python3 scripts/replay-cellar-observed-editions.py --self-test
python3 scripts/stage-cellar-observed-editions.py --self-test
python3 scripts/replay-cellar-observed-editions.py --edition 1680839f1077a6588174ee2859b311c8553ea10ad99ff3e345c21e2ee7a2573a --celex 32024R1689
python3 scripts/capture-cellar-raw-edition.py --live-verify
```

The raw capture hook reuses the existing fixed-origin fetch, canonical normalize and reviewed control check, 3 requests only, no redirect, no retry after failure. The live verification uses ephemeral private SQLite and closes/reopens it for exact byte and normalized digest replay. It emits only digest/count/coverage status; no artifact/raw response logs. Raw candidate storage never sets activation eligibility. Local runner has no external network (GitHub DNS failure); use CI for live verification.

Private durable capture requires a scoped D1 credential delivered through the approved operator environment, not the production deployment credential. Set BDD_LEGISLATION_STAGING_ACCOUNT_ID, BDD_LEGISLATION_STAGING_DATABASE_ID and BDD_LEGISLATION_STAGING_D1_TOKEN; script checks exact staging name and EU jurisdiction before any source fetch. Then:
```sh
python3 scripts/stage-cellar-observed-editions.py --d1
python3 scripts/capture-cellar-raw-edition.py --d1-capture
python3 scripts/capture-cellar-raw-edition.py --d1-replay <edition-sha256>
```
No credential has been created or copied into CI; production environment secrets are not reused. Actual durable raw capture is therefore not verified yet. Keep raw retention in private staging and record explicit source-specific operational review before any canonical activation. No synthetic approval records. Recheck exact head CI; handoff to #399 to integrate source-specific storage adapter with canonical facade and review manifests without parallel query engines or new public tools.
