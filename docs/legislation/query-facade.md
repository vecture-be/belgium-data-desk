# Internal legislative query facade — #460

Claimed #460 before implementation, branch `legislation/query-facade-460` from exact verified foundation b684798ba0b26cece9bb9d22dee8b34c8d36fd53 (#399). Six exact-head workflows passed (CI 48720624882, source audit 48720625060, rights 48720624961, PFWB 48720624875, committees 48720624867, CELLAR 48720624856). This is an isolated research increment, not a release or approved persistent edition.

## API

`buildLegislativeQueryFacade({chamber,walloon,editorial,relationshipReports,codexRead})` composes the existing canonical engines. No alternate search index, graph algorithm, publisher downloader or MCP registration.

- `search({query,queryLanguage,source,limitPerSource})`: source-separated metadata search; preserves availability, ranking, truncation and language boundaries.
- `getDossier({id})`: exact canonical Chamber dossier ID only, returning the same normalized source observation (including existing procedure and document fields). Never substitutes an unobserved document. Search may resolve a known document to its observed dossier, but the explicit dossier operation does not accept a document ID.
- `getPublication({id})`: exact canonical Walloon publication ID only; not a dossier or enacted act.
- `relationships({node,...options})`, `traverseRelationships({node,...options})` and `graphSummary()`: delegate to existing typed, scoped relationship engine. Caller supplies exact native institution/kind/ID; no guessed joins. Withheld claims and missing coverage remain visible.
- `getLegalText({articleId,asOf,language})` and `compareLegalVersions({articleId,before,after,language})`: exact Codex article ID, explicit date and Dutch source language, caller-provided bounded transport. Both dates are retrieved within the existing single publisher-list consistency bracket and compared only when both selected details are observed. Changed text means changed exact publisher representation, not necessarily substantive legal amendment. No latest fallback or cross-language comparison.

The facade owns its supplied observations and produces detached responses. Metadata, relationship observations, and live Codex responses are independently scoped, NOT a single atomic edition. Every response marks historical coverage and legal force as not established. No automatic snapshot activation; no source rights grants. A transport exception is not evidence that the source has no record.

## Verification

Run `node scripts/test-legislative-query-facade.mjs` with Node 22. Uses the existing real reviewed Walloon sample and graph controls (event 28916 has four corroborated distinct relations and one unresolved; 11 bounded graph edges overall). Chamber offline normalized shape and Codex version transport/text are synthetic controls, not additional real records or article text. Dedicated workflow reuses the established Python Chamber probe and verifies actual DOC 56 1580/001 identity through the facade; no new downloader, raw source artifact or full text logging. The exact foundation had already verified live Codex selected-version replay and the full Walloon graph, but this new facade does not yet have a fresh full-corpus end-to-end live replay.

At creation, exact new-head Node/CI verification remains pending; local Git checkout fails DNS. Inspect both native regression and live Chamber workflow step results before integration; the coordinator should fold this test and a facade call into shared npm/source audit after review, then remove redundant dedicated wiring. Remaining gaps: bind approved immutable editions rather than independent observations; broader Chamber ingestion and full dossier relationships; institutional adapters; full-corpus resource measurement. Do not edit the existing 24-tool lock, public registry or deployment.
