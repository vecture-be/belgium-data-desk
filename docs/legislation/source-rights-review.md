# Source-specific rights and attribution review (#444)

Research-only decision support, not legal advice or authorization to retain, activate or redistribute source editions. Parent #399, verified base 05bbcd94. The inventory is separate from the #440 edition manifest; no adapter, shared CI, public tool, or production changes.

## Material findings from publisher policy review on 2026-12-10

- **Wallex**: the [legal notice dated 8 December 2026](https://wallex.wallonie.be/contents/djas/1/1043.html) expressly permits commercial reuse absent a contrary notice, with source and reuse date recommended. This supersedes the older non-commercial assumption in sources.md; coordinator should correct that shared handover. Item-specific restrictions, provenance and machine-access/corpus scope still need review. The portal's unofficial coordination is not authentic Gazette publication.
- **CELLAR**: [official legal notice](https://op.europa.eu/en/web/cellar/legal-notice) explicitly states CC0 for data and metadata. Scope this candidate to actual RDF metadata, not logos, linked PDF/text manifestations or third-party assets. EUR-Lex EU-owned editorial text is separately described as CC BY 4.0; the direct policy page failed extraction during this review, so require recheck.
- **Chamber**: [official FAQ](https://www.dekamer.be/kvvcr/showpage.cfm?html=%2Fsite%2Fwwwroot%2Fsearchlist%2FfaqN.html&language=nl&section=%2Fsearchlist) distinguishes official acts from brochures, site material and third-party works. Do not extrapolate the official-acts exception to the FLWB XML metadata/database or all linked files.
- **Flemish Parliament**: [model licence v1.0](https://www.vlaamsparlement.be/nl/parlementair-werk/dossiers/dossiers/open-data) explicitly allows commercial exploitation of the offered dataset, with source credit and privacy/no-endorsement conditions. Review exact product/field scope before retention; no automatic extension to linked imagery.
- **Walloon Parliament**: [publisher terms](https://www.parlement-wallonie.be/opendata/) require the actual latest data-update date, source credit and integrity. Existing live metadata/count bracket and CC BY declaration do not establish that update date. Resolve with the publisher; do not substitute retrieval date or ODWB processing timestamp.
- **PFWB**: [API documentation](https://www.pfwb.be/opendata) does not establish a reuse licence; [legal notice](https://www.pfwb.be/mentions-legales) expressly differentiates debates from other uses. Seek explicit API scope clarification. Senate, PDG, Brussels Weblex, Gazette/Justel, and Codex database/product rights remain unverified.

## Executable inventory

`research/legislation/source-rights/inventory-v1.json` contains 16 exact review scopes, publisher policy URL/date, paraphrased evidence, conditions, exclusions and unresolved questions. It is not a new source registry or adapter. The report separates conditional policy evidence from unresolved rights and retains holds on private retention/public redistribution for every scope. An observed policy can be favorable without approving any edition. The explicit 90-day policy-review interval is an internal review heuristic, not a licence expiry or legal conclusion.

```sh
node scripts/check-legislative-source-rights.mjs --self-test
node scripts/check-legislative-source-rights.mjs --as-of 2026-12-10
```

Validation rejects missing/duplicate scopes, invented approval fields, inconsistent status/licence, missing blockers and exclusions, invalid or future evidence dates, duplicate evidence URLs and insecure URL syntax. It does not cryptographically attest publisher policy. Exact scope-specific publisher host allowlists and required host coverage reject cross-source substitution; URLs and content were manually reviewed. Each observation distinguishes direct page inspection, direct page plus earlier CI evidence, and indexed official excerpt. Indexed excerpts require a direct-recheck blocker. Each blocker has a deterministic concrete review action, and the report carries evidence dates and methods. Output includes a SHA-256 of the checked-in inventory, not a publisher response hash. The default CLI is a report, not a release gate; stale evidence is explicit. No network calls, raw captures or owner approval.

## Integration next actions

1. #440 may reference these evidence URLs and exact scopes in a separately reviewed edition record; do not import this research script as an activation policy.
2. Coordinator updates the stale Wallex handover and may consolidate the dedicated CI check into shared wiring.
3. Review exact source scope, third-party and personal-data exclusions, update attribution and operational access before authorizing private capture; separately approve redistribution. Contact Walloon open-data correspondent and PFWB open-data contact for unresolved terms; no message sent by this increment.
4. Prefer CEL­LAR metadata and offered Flemish Parliament metadata for a narrow reviewed pilot, not automatic promotion. Wallex is a newly promising research candidate, not an implemented adapter.

Exact-head CI results to be recorded in the PR and issue after observation.

## First exact-head verification

Code 324d6a7806aa449a1770c08c77d642d7814279bd: [push inventory CI 48660266320](https://github.com/vecture-be/belgium-data-desk/actions/runs/48660266320) completed SUCCESS; actual job 149558979962 logged 24 checks, 16 scopes (8 conditional, 8 unresolved), zero approvals, inventory digest b88abbd4a495d4d1b822a1f288ca3a4fab3a3c57e6f29c28a2d3c213e5e4201d. [Draft PR #452](https://github.com/vecture-be/belgium-data-desk/pull/452), initially mergeable and exactly four added files; no shared paths. Follow-up tightens evidence host/scope binding and observation methods and adds actionable blocker mapping; check new head separately.
