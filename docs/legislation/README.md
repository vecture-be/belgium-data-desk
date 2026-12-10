# Legislative intelligence — current handover

## Re-entry and release boundary

Before work, inspect main, active PRs/issues, latest branch head and actual CI/source-audit logs. Continue open legislative PR #399 (legislation/evidence-foundation) unless merged/superseded; never overwrite concurrent changes. Main at round 4 start: b0ed190eeca62b751340c9e1a3c4f1ba0c50cb85. Production catalogue_overview returned 23,057 records. Public MCP endpoint https://data.vecture.be/mcp, server 0.9.8, frozen 24-tool declaration SHA-256 babb133aeb81cb124db93ef2cf06ce3c4d68aec7bdbdca756a53162c4f41d747. AGENTS.md governs release. No production imports, declarations, auth, registry or deployment changed. Raw live tools/list fingerprint and Claude client tests still pending; #196 records marketplace description staleness.

## Implemented and verified

- lib/legislation.mjs: date selection with conditional/unknown bounds and conflicting intervals, exact same-article/same-language text comparison, bounded metadata search. Synthetic version fixtures only; no real Codex adapter. Federal DOC 56 1580/001 PDF reviewed; research fixture retains proposed assessment year 2028 and proposal-to-amend relation, not current legal status. No brand-specific inference.
- lib/walloon-publications.mjs: official ODWB CSV normalization using existing parser, source-scoped ID, media variants, conflict quarantine, missing-title quality, code/label classification (ROI differentiates proposal from rules document), source date not proof of legal force.
- lib/legislative-publication-index.mjs: independent in-memory metadata index, scoped IDs before references, explicit reference ambiguity, strict AND tokens, source-date/type/jurisdiction filters, bounded deterministic results. No full text, topic translation, cross-source dossier linkage or official legal status.
- scripts/audit-walloon-publications.mjs: fixed-origin bounded download, UTF-8/CSV validation, independent count probes, raw/normalized/content SHA-256, metadata probe, quality and retrieval diagnostics. Local --file or dedicated GitHub Actions audit. No published raw data or automatic promotion. Local DNS was unavailable; CI runner successfully accessed publisher. Tests included in npm test.

Latest verified full export: [audit 48647848305](https://github.com/vecture-be/belgium-data-desk/actions/runs/48647848305), commit 49989d93be02b07ddc41e66a7d6cac6082967808, 10,265 accepted rows and count probes both matching, 10,248 publications, no rejected/conflicting/unclassified records, one missing title, 74 publications with ambiguous references, zero ID/reference retrieval failures. Metadata API declares CC BY and data_processed 2026-12-10T11:32:26.168000+00:00; not established as latest source content update. Raw digest changed but normalized digest identical between round 4 audits. Four real retrieval probes recorded in sources.md; not a relevance benchmark. Prior full CI 48647513758 passed; latest code CI [48647848420](https://github.com/vecture-be/belgium-data-desk/actions/runs/48647848420) completed, success when observed. Exact evidence and earlier results in sources.md.

## Data architecture

Catalogue: collection records only, reuse existing Walloon IDs; never flood catalogue with individual documents. Separate source adapters, immutable editions, normalized records and independent index; begin with local reviewed snapshots, no extra infrastructure until measured need. Retain native identifiers, jurisdiction, institution, source language, URL, observation timestamp, raw/normalized hashes, rights, coverage and source update evidence. Preserve distinct dossiers, documents, events, legal acts, article versions, people/mandates, committees, votes and lobby entries. Link only with publisher identifiers or reviewed evidence; no fuzzy entity merges. Proposed, adopted, published, effective, amended and repealed are distinct events. Effective dates are [start,end) internally, convert source semantics explicitly; conditional dates remain conditions. No latest fallback, inferred full coverage, missing-as-zero or normalized substitutions for exact legal text. Public member information requires a temporal and privacy review.

Ingestion: validate schema and rights before promotion; use per-source checkpoint with overlap, content hashes, retry/backoff, immutable edition and atomic promotion; no deletion after failed/incomplete fetch. Separate transport/count corroboration from historical completeness and reuse rights. Review before exposing any snapshot.

## MCP boundaries (not registered)

- search_legislation: dossiers and published acts with distinct types, status evidence, dates and coverage.
- get_legislative_dossier: native identity, documents, authors, procedural events and evidence-backed relations.
- get_legal_text: act/article ID, language, explicit date and edition; distinguish publication from consolidation.
- compare_legal_versions: same article/language, exact before/after and source evidence.
- search_parliamentary_activity: questions, answers, debates and votes with institution/date/type; missing vote is not abstention.
- parliamentary_members: public mandates, affiliation as of a date, committees and source evidence.
- search_lobby_register: registered entities, source scope, observation date; registration not evidence of contact.

No public changes without owner-approved release design, marketplace impact assessment (ChatGPT review and Claude caching), version bump, reviewed lock update and raw tools/list comparison. Test existing and fresh client discovery/invocation, auth and endpoint compatibility, latency and resource isolation; source/deployed/marketplace declarations are different. See AGENTS.md and docs/adding-a-tool.md.

## Highest-value next actions

1. **Legal and federal source validation in parallel with Walloon work:** reuse the successful bounded CI audit pattern for real Flemish Codex article-version payloads and federal Chamber XML for DOC 56 1580; check applicable reuse, date semantics, exact text and current procedural evidence. No speculative adapters.
2. **Walloon edition promotion:** inspect actual license_url and attributions plus publisher last-update semantics; verify metadata before/after same export and capture raw bytes privately for replay if appropriate. Implement reviewed immutable manifest and atomic local snapshot promotion, no production release. Count/processing metadata alone do not prove historical completeness.
3. **Retrieval quality:** inspect 74 ambiguous references (source/session/legislature scope, actual document links); verify original PDFs and dossier links, add focused real NL/FR/EN topic relevance and query latency. Search remains title/reference metadata, not full text. Preserve unknown statuses and no guessed proposal/adoption link.
4. **Breadth:** validate Flemish Parliament, Walloon member/committee/session/agenda data, Justel/Gazette, other Belgian and EU sources as per sources.md. Add collection records after rights and discovery checks. Build bounded independent indexing/refresh; no request-path coupling to catalogue. Client-level MCP release only after verified coverage, tests and review.

## Round 5 — source breadth probe

Start: main unchanged, #399 at 2883eec; CI 48648150975 and source audit 48648150991 passed. Added a bounded, read-only federal Chamber XML and Flemish Codex version-list/detail schema probe using Python standard library (existing runner), no production imports. Official API release notes explicitly distinguish SpecifiedDate and conditional enums; even with date fields, old magic dates can still appear. Article IDs taken from official public Codex links (1327027, 1370373, 1249379). Direct browser XML/JSON inaccessible. Check new CI job logs for actual payload, do not interpret a successful probe process as successful source access. No source adapter or status inference until payload inspected.

## Round 6 — Walloon edition evidence bracket

Concurrent round 5 added federal/Codex probes at ac7c5b5; preserved. Re-read the actual round 4/5 audit logs: [48648150991](https://github.com/vecture-be/belgium-data-desk/actions/runs/48648150991) corroborated 10,265 input/accepted rows and 10,248 publications, 74 ambiguous references, zero retrieval failures; full CI [48648150975](https://github.com/vecture-be/belgium-data-desk/actions/runs/48648150975) passed and verified 24-tool lock. Live catalogue query `wetsvoorstel bedrijfswagens Europese Economische Ruimte` (scope all) gave only unrelated partial lexical results; do not broaden catalogue matching to simulate legislative retrieval.

The audit now brackets CSV export with metadata as well as count probes, captures declared licence URL/attribution/publisher/source and update flags, and separates changed declarations from count corroboration. A changed declaration prevents count-corroborated integrity status; missing metadata stays unverified and is never substituted for publisher content freshness. Matching declarations are not proof of atomic source snapshot or reuse clearance. No promotion or public contract change. Focused regression covers equal counts with changed licence and missing metadata. Inspect new audit/CI logs before proceeding to an immutable reviewed manifest; verify real licence URL, attribution and source content update semantics, then consider replayable snapshot promotion. No claims about new CI until observed.

## Round 7 — explicit reference scope (verification pending)

- Preserve concurrent federal/Codex probes and edition-bracketing work. Metadata retrieval accepts explicit legislature/session IDs without silently selecting a candidate; audit measures ambiguous reference groups and whether publisher scope resolves records. No guessed links or status.
- Live catalogue rechecked: 23,057 records; the French query returned Walloon publication detail, publications and agenda collection IDs. No deployment or public contract change. Inspect new audit/CI logs before interpreting diagnostics.

## Concurrent round — index edition isolation

At start, production catalogue returned 23,057 records; `Vlaamse Codex wetgeving` returned explicitly labelled unrelated partial results. Main CI/deploy 48541561501/48541561496 succeeded. Source audit [48649295862](https://github.com/vecture-be/belgium-data-desk/actions/runs/48649295862) succeeded at ac7c5b5, including actual federal XML access and Codex list envelopes with 4/1/1 items; the then-current probe extracted zero version IDs, so transport success was not successful extraction. Subsequent concurrent commits covered edition bracketing and scope disambiguation; both preserved.

The index previously retained caller-owned objects and returned the same references from searches. A mutation could leave identity/postings inconsistent with returned text, date, and nested source evidence. The index now owns cloned input records and returns detached results; normalized ID collisions are rejected at construction instead of returned as multiple supposedly exact IDs. Focused regression covers mutation of inputs and outputs (including nested media), and case-folded identity collisions. No public declaration, source rights decision, promotion, or deployment. Verify fresh CI/source audit, including retrieval timings if available, before claiming the release is ready. Next priorities remain source-version extraction, reviewed edition promotion and measured retrieval quality.
