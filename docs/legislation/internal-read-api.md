# Unified internal legislative read API — #458

Base: b684798ba0b26cece9bb9d22dee8b34c8d36fd53; all six exact-head foundation workflows completed successfully (ordinary CI 48720624882, source audit 48720625060, rights 48720624961, CELLAR 48720624856, PFWB 48720624875, Walloon committees 48720624867).

## Interface and trust boundary

`lib/legislative-read-api.mjs` composes the existing federation, relationship index and Codex version retrieval. It has no new source downloader, lexical engine, entity merger or interval resolver. It is not imported by the public MCP server.

- `createResearchLegislativeReadApi({chamberReports,walloon,editorial,relationshipReports,codexRead})`: trusted process-local research observations. Chamber input is the existing probe report, with matching source digest, URL and observation time; invalid or duplicate canonical IDs fail closed. Failed probe reports count separately from supplied records. No permission is granted by this constructor.
- `openActiveLegislativeReadApi(directory)`: opens a verified already-active Walloon edition using the private edition store, replays its immutable bytes and verifies the manifest, then pins generation and token for the lifetime of the read view. An absent pointer means unavailable; corruption fails closed. It does not open unreviewed sources, promote editions or accept caller-created approval flags. It uses two existing store verification passes because the store currently returns pointer metadata without replay bytes; the coordinator can optimize this with a single verified read/replay method later.
- `describe()`: detached source availability, evidence and coverage, not a common edition or permission assertion.
- `search({query,queryLanguage,source,limitPerSource})`: the existing federated result, plus Chamber attempted/observed coverage and Walloon activation metadata; no invented global rank or total.
- `getDossier({id})`: exact canonical Chamber dossier identity from search, retrieves the full existing normalized record, not just its search projection. Not found within supplied data is not a nationwide absence. Subdocuments are not reconstructed beyond existing source evidence.
- `getRelationships({node,options})` and `traverseRelationships({node,options})`: delegate to the canonical graph; typed institution/kind/native ID, scope/observation selection and bounded traversal. The graph is explicitly independent from a reviewed publication edition; no implicit link from title or docket number.
- `getLegalVersions({articleId,dates})`: existing bounded selected-version resolver using trusted injected read function. This retains list-before/after consistency, detail mismatch and partial coverage statuses. Initial source failure propagates rather than returning an empty list.
- `compareLegalVersions({articleId,before,after})`: only compares two successfully retrieved versions from one bracketed request, using exact representation comparison; no inference of amendment substance or legal force.

Independent observations do not share an edition or imply historic coverage, and an activated Walloon view deliberately excludes all unreviewed sources. The API keeps a full dossier lookup map and the existing search projections; broad Chamber ingestion and more efficient persistent indexing are separate work. The research-only Codex reader must be supplied by a trusted bounded source adapter, not user-controlled URLs. No new public contract, storage, release, rights clearance or production imports.

## Verification

Standalone workflow runs native Node regressions over the existing reviewed Walloon metadata and graph controls, synthetic Chamber/Codex transport and rights/activation controls, including refresh, pinned prior reads, rollback, mutation isolation, scope and corruption rejection. It additionally streams three actual Chamber XML controls (56K1580, 56K0877, 56K0146) through the existing probe and verifies full-dossier lookup and exact source evidence without logging normalized records or text. The existing base source audit independently verifies actual Codex retrieval and full Walloon exports. Exact new head CI/live results pending at creation; see PR discussion. No real approved edition is created by the synthetic test.

## Integration

Coordinator: add the native script to npm test and fold the live gate into existing source-audit wiring rather than keeping a duplicate job. Retain the source-specific rights, historical completeness and graph-edition binding blockers. Extend this API via existing adapters when institutional consolidation and rights-reviewed editions are available. Do not register public tools or deploy.
