# Legislative intelligence integration checkpoint — 2026-12-10

Parent [#399](https://github.com/vecture-be/belgium-data-desk/pull/399), branch `legislation/evidence-foundation`. Research only. No public MCP declarations, registry, catalogue, production imports or deployment changed. Owner approval remains required for a public release. Keep the existing 24-tool lock frozen.

## Verified baseline before this increment

Combined commit [4c25165](https://github.com/vecture-be/belgium-data-desk/commit/4c25165a96fb63690998daa5db63dd289c6b883d) passed [CI 48656870144](https://github.com/vecture-be/belgium-data-desk/actions/runs/48656870144), [source audit 48656869903](https://github.com/vecture-be/belgium-data-desk/actions/runs/48656869903), [federated retrieval 48656869849](https://github.com/vecture-be/belgium-data-desk/actions/runs/48656869849) and [committee audit 48656869979](https://github.com/vecture-be/belgium-data-desk/actions/runs/48656869979). Integrated #439 (retrieval), #426 (committee), #407 (events), #402 (observed changes), #406 (Codex invariants) and #408 (private retention). The shared npm test command adds the federated, change and retention regressions; the default full event audit is preserved. Private publication retention intentionally excludes independent event editions.

This increment integrates three disjoint, source-tested research additions: #430 EU CELLAR exact work/publication evidence (offline and live 48654373260); #427 PFWB commission directory replay (48654384587); #436 PFWB committee detail/event corroboration (48654652191, subsequent head documentation-only, full CI 48654885361). GitHub reported non-mergeable after base movement; all ten changed paths were verified absent at the current base, so the exact source blobs and three parent histories are included without replacing shared files. The directory and detail/event probes have distinct scopes. Combined-head directory, CELLAR and shared source audits passed; the detail workflow was still feature-branch-only. The consolidated PFWB workflow now triggers both complementary jobs on the foundation PR; verify its exact-head jobs before marking it green.

## Canonical architecture

1. Bounded source capture by verified publisher adapters. Immutable private source editions, native identifiers and observation evidence. Transport/count agreement is not reuse clearance, coverage or legal effect.
2. Source-specific normalization preserving original language, identity and separate date roles; reject/quarantine conflicts. No synthetic cross-source identity.
3. Independent metadata indexes plus `lib/legislative-federated-search.mjs`: source-local ranking, exact identity routing, explicit availability, coverage and language state; no global total. Optional reviewed editorial labels are distinct from original titles.
4. Evidence-backed relation index (future #442), exact linked-document/event IDs; procedural, publication and effective-law status are separate. Codex selected-version retrieval preserves exact text and refuses incomplete/ambiguous evidence.
5. Reviewed edition activation/refresh (future #440) and internal API; public MCP integration only after rights, evidence, coverage and existing-client contract approval (#443).

### Executable end-to-end gate

`npm test` exercises the existing tool contract and offline legislative regressions. The shared legislative-source-audit workflow now pipes a bounded actual Chamber report (the existing XML adapter) into the existing full Walloon export audit. The same normalized full Walloon records feed federation, not a second corpus or downloader. The audit checks matched count/declaration bracket, no quarantine, native identity and metadata retrieval, NL/FR/EN reviewed phrase equivalence, negative document/topic controls and unsupported German topic status; does not emit full source rows. It replaces the dedicated sample-only federated workflow; its standalone sample tests remain in npm test. Federal/Codex source audit remains an independent job. The combined-head full-corpus gate passed on c67835a: 10,265 accepted input rows, 10,248 normalized Walloon publications, zero conflicts/rejections, matched metadata/count bracket, one real Chamber dossier, eight positive and five negative/boundary checks. Dutch/English budget queries returned the same ordered 25 records as French. This is bounded retrieval evidence, not comprehensive language or historical coverage. No reviewed edition promotion or production search.

## Parallel workstream ownership

New issues: [#440](https://github.com/vecture-be/belgium-data-desk/issues/440) edition manifest/refresh/atomic activation; [#441](https://github.com/vecture-be/belgium-data-desk/issues/441) edition-aware multilingual retrieval benchmark; [#442](https://github.com/vecture-be/belgium-data-desk/issues/442) canonical relationship index; [#443](https://github.com/vecture-be/belgium-data-desk/issues/443) public release/client compatibility. Claim one issue, branch from current foundation, keep exclusive files, and provide exact-head CI plus source results. Coordinator owns shared package, workflows, source-audit wiring, this checkpoint and public boundary. Do not start overlapping adapters.

Remaining institutional consolidation:
- Flemish Parliament #424/#425 (claim #410): one canonical initiative adapter; preserve written-question, one-hop, lifecycle, Gazette and meeting controls. No duplicate transport workflows. Official API controls observed, HTML access denied; do not bypass.
- PDG #432/#434 (claims #423/#418): one native portal article identity, preserve different committee views and literal incomplete references; distinguish missing session from invalid source labels and unknown chronology. Reuse licence not established.
- Senate #429/#437 have identical parser/test paths; #428 register is a different scope. Claims #416/#419/#420: permitted machine access or rights-cleared original replay first. Actual 403, no workaround. Do not merge competing parser implementations on offline CI alone.
- Gazette #431/#433 (claims #414/#412): canonical publication evidence pipeline, retain conflicting dates and exact source reference, distinguish browser review from automated retrieval and official PDF. Live transport unresolved; no legal-force inference.
- Brussels #435 (claim #422): HTML references verified, PDF retrieval failed. No full dossier identity or rights proof.
- PFWB #427/#436 (claims #415/#411): directory pagination and explicit event-to-committee links are complementary; active/inactive filter semantics unreliable, reuse unresolved. Keep separate probes until unified reviewed snapshot.
- EU #430 (claim #421): three exact source controls, not general search; verify corrigenda, consolidations and relations before extending.
- Walloon #426/#407 (claim #417): explicit committee relations and event edition scope; coordinate with #442, never fuzzy name joins.

## Release blockers

Reviewed source rights and attribution/update semantics; private retention of actual editions and approved activation/rollback; broader official collection coverage and stable refresh; source-specific relation and legal-date corroboration; full multilingual relevance and resource benchmarks; public client compatibility and owner approval. Do not merge #399 to main or deploy based on research CI alone. Treat 403/failed transport as blocked, not absence. No source raw artifacts, third-party access workarounds, or speculative public functionality.

## Combined-head observed results

At [c67835a](https://github.com/vecture-be/belgium-data-desk/commit/c67835a4dc9c319f22aa1db26493c0c93af2af07), [ordinary CI](https://github.com/vecture-be/belgium-data-desk/actions/runs/48657735712), [full source audit](https://github.com/vecture-be/belgium-data-desk/actions/runs/48657735695), [EU CELLAR](https://github.com/vecture-be/belgium-data-desk/actions/runs/48657735683), [Walloon committee](https://github.com/vecture-be/belgium-data-desk/actions/runs/48657735722) and [PFWB directory](https://github.com/vecture-be/belgium-data-desk/actions/runs/48657735746) all concluded success. The test job verified the frozen 24-tool lock and 51 legislative assertions plus additional suites. Nine stacked PRs are integrated. The PFWB detail workflow consolidation changes CI wiring only; exact-head results will be recorded in the parent PR discussion.

## Verification rule

Check the exact latest foundation head, run/job conclusions and source output before asserting stability. A green offline workflow can intentionally skip blocked live access; do not confuse it with verified ingestion. Append exact-head results here after observing them; leave pending if unavailable.

## 2026-12-11 — implementation wave consolidation (candidate, verification required)

Starting point 05bbcd94: ordinary CI 48658322561, source audit 48658322710, CELLAR 48658322549, PFWB 48658322692 and Walloon committee 48658322838 all succeeded. #453 merged at efc56c2 after its exact-head CI 48660362514 and source audit 48660362552: all 26 scoped controls passed, 19 single targets at rank 1, all five ambiguity targets within top five; one federal dossier and 10,248 Walloon publications, not comprehensive relevance.

This consolidation preserves all sixteen exact changed file blobs and modes from #450, #452, #455 and #457, compared against their shared 05bbcd94 base and efc56c2: no overlapping paths or changed base blobs. GitHub mergeability reported false after base movement; this candidate uses explicit multi-parent integration without overwriting concurrent work. #450 exact-head CI 48660172162 and source audit 48660172293 passed (synthetic review/activation tests; real approved editions still absent). #452 exact-head CI 48660573169 and inventory check 48660573191 passed. #455 CI 48661802177 and #457 CI 48661134674 passed but did not yet execute the new native suites. Shared npm test now invokes relationship regressions, local client contract gate and rights inventory self-test. Shared source audit adds anonymous read-only existing endpoint check. Corrected stale Wallex rights note. No public registration, release or source retention approved. Combined head must pass CI; raw live client probes do not verify marketplace discovery. Relationship graph still needs full-corpus live wiring and edition binding. Keep blocked source access/rights holds and remaining institutional consolidation intact.
