# Legislative intelligence — architecture and handover

## Baseline and release boundary

Inspected main b0ed190eeca62b751340c9e1a3c4f1ba0c50cb85; existing worker + static catalogue shards, Node >=22, tool registry and replay tests. Public endpoint https://data.vecture.be/mcp, server 0.9.8, 24 tools, canonical lock SHA-256 babb133aeb81cb124db93ef2cf06ce3c4d68aec7bdbdca756a53162c4f41d747. Connected catalogue_overview succeeded with 23,057 records; the 24 connected tool names match the lock. Raw production tools/list fingerprint not independently recaptured (no network in runtime). Existing issue #196 reports marketplace description staleness. No changes to worker, MCP declarations, registry, lock, authentication, catalogue or deployment.

## Data architecture

Keep source collections in the catalogue only after licence and access verification; one record per collection, not per document. Separate normalized legislative records and search index from existing catalogue shards; no production import or ingestion job yet. Start with immutable reviewed snapshots and deterministic IDs, not additional infrastructure. Scale storage/index only from measured volume and latency. Each adapter must preserve native ID, jurisdiction, institution, language, retrieval date, source URL, raw checksum, source rights, evidence and coverage. Use explicit source-scoped identifiers; only link equivalent entities on publisher identifiers or reviewed evidence. Dossiers, documents, events, legal acts, article versions, people/mandates, committees, votes and lobby entries are distinct. Model proposals-to-amend separately from amendments enacted; publication, entry into force, repeal and observation dates are not interchangeable. Store conditional dates as conditions, not fake far-future dates. End-exclusive intervals internal; adapters must establish source end semantics. Select versions without silent latest fallback; missing/overlapping/conditional evidence must surface. Exact comparisons retain text in same language and article, no normalization or AI-generated substitutes.

Ingestion: validate schema and rights before promotion; use per-source checkpoint with overlap, content hashes, retry/backoff, immutable edition and atomic promotion; no deletion on failed or incomplete fetch; record coverage and freshness. Test replay and idempotence before scheduling. Search: exact IDs first, multilingual metadata, explicit language and jurisdiction filters, bounded results; expand to independent index with measured relevance. Do not use fuzzy names to merge people, mandates or legislation.

## Proposed MCP boundaries (not registered)

- search_legislation: dossiers and published acts with separate types, status evidence, dates and coverage.
- get_legislative_dossier: native ID, documents, authors, procedural events and evidence-backed relations.
- get_legal_text: act/article ID, language, explicit date and edition; distinguish original publication from consolidation.
- compare_legal_versions: same article/language, exact before/after and source evidence; no invented text for missing intervals.
- search_parliamentary_activity: questions, answers, debates and votes with institution/date/type; missing vote data is not abstention.
- parliamentary_members: public mandates, affiliation as of a date, committees and source evidence.
- search_lobby_register: registered entities, source scope, observation date; no inference of activity.

Keep public endpoint unchanged during development. Consider an isolated opt-in preview endpoint only after explicit release design and tests, then owner-approved version bump and marketplace impact assessment (AGENTS.md). ChatGPT tool updates require review; consult https://developers.openai.com/plugins/deploy/app-review at release. Claude caching behavior must be empirically tested with existing and fresh sessions, tool discovery and invocation; do not promise automatic refresh. Compare raw tools/list canonical fingerprint, endpoint and authentication against current lock and test actual legacy connector calls. Run current contract regression and smoke tests, compare latency and resource usage, then validate fresh and existing ChatGPT/Claude connections. No deployment until all gates pass.

## Completed this round

- Source audit in sources.md; official federal DOC 56 1580/001 reviewed from pages 1, 5 and 6. Metadata-only research fixture, current procedural status unknown, assessment year 2028 proposed, not a calendar effective date. Operative article 2 proposes principally EEA final vehicle assembly AND principally EEA production OR assembly of traction battery; numerical criteria and exceptions delegated. No Tesla-specific conclusion supported. Official dossier timeline retrieval failed.
- Isolated lib/legislation.mjs: date selection, explicit overlap/uncertainty and exact text comparison, bounded metadata search. No production integration. Search intentionally only token matching over a supplied corpus, not yet multilingual retrieval at scale. Version tests use synthetic text; the federal document search uses reviewed metadata.
- scripts/test-legislation.mjs: 23 assertions executed in JavaScript isolate against the same function bodies and fixture before serialization. Node test script and full CI not yet executed at time of writing; verify PR checks. No full repo checkout/network, no runtime source fetch and no deployment. Four additional live catalogue searches documented in sources.md establish existing Walloon collections and Flemish/federal discovery gaps. Removed Tesla as a search keyword because the original proposal does not identify that brand; topic matching must not imply brand-specific coverage.

## Next round

1. Reinspect main, open PRs, branch and CI. Read current source and handover; don't repeat audit blindly.
2. Obtain actual Flemish Codex JSON and explicit applicable reuse policy; validate article/version IDs, conditional enums, dates and HTML/text fidelity on a real amended article. Implement bounded adapter, store reviewed fixtures and test historical/future comparisons against original official publication.
3. Validate Flemish and Walloon parliamentary API payloads, then official Chamber XML with native status/timeline; verify current status of 56K1580 and cross-link published legislation only if evidence exists. Add collection records through existing curation only after licence checks.
4. Add independent ingestion and indexing, measured multilingual relevance (NL/FR/EN, German where available), incremental replay, bounded errors and coverage. Expand members/votes/questions and lobbying only with explicit source evidence. Review release strategy and test all clients before exposure.

## Round 2 — first observed-schema adapter

At start main and PR #399 head unchanged; both earlier CI runs green (48635033549, 48635260799). Live catalogue_overview returned 23,057 records. Other open PRs #398, #191, #12 unrelated to legislative layer. No production mutation.

Added lib/walloon-publications.mjs: observed-schema normalization, deterministic publication identity, media variants, conflict quarantine, unknown legal status, source date semantics and existing strict CSV parser reuse. Input can be a sample or local export, never a claim of source coverage. No document fetching, guessed dossier links or unbounded runtime scan. Fixture is 6 unclipped rows from live preview; test-walloon-publications.mjs hooked into npm test. CI for this change must be checked before promotion. Source audit updated; no raw whole-file replay or legal-version adapter yet. Next: obtain actual complete export and replay with checksum/row counts, inspect conflict cases and media reference forms, prove native publication ID scope and session semantics; only then add immutable snapshot promotion, coverage metadata and indexed search. Flemish Codex payload/terms remains next legal track.

## Round 3 — full-export audit gate

Main unchanged, draft PR #399 at 49c4d72 at round start; prior adapter CI 48636069321 passed. Live catalogue_overview again returned 23,057 records. Local Node 22.16 available, but DNS for www.odwb.be and github.com failed; ODWB JSON browser requests also inaccessible. Official Walloon source page rechecked: published type list and attribution/integrity rules confirmed.

Fixed invalid-row contamination: any rejected row with a valid native ID quarantines that publication even if other rows appear valid. Added four documented source types. Added read-only scripts/audit-walloon-publications.mjs: bounded fixed-origin HTTPS export, strict UTF-8/CSV validation, independent count probes before/after, byte and normalized-record SHA-256, source-type distributions and quality summary; no raw artifact or automatic promotion. Local --file path supports repeatable audit. A narrowly path-filtered GitHub Actions workflow exercises the actual publisher without changing production or ordinary CI jobs. Offline tests extend existing replay (synthetic counts, explicitly not source counts). New tests and live runner outcome pending at commit time. No snapshot promotion yet; stable counts alone do not prove history or licence clearance. Next: read audit job logs, record actual full-export findings, fix observed grain/date/schema issues before building reviewed snapshot promotion and search. If source blocks runner, retain failure evidence and seek publisher-approved export; do not infer completeness from preview.
