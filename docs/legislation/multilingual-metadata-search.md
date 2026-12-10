# Walloon multilingual metadata retrieval

## Scope and design

Research-only, no public tool or catalogue contract changes. The French collection index is intentionally separate from a multilingual corpus or legal-text index. The previous index required French literal words, so Dutch/English user queries missed ordinary parliamentary concepts even where the source contained the relevant title.

`lib/walloon-metadata-search.mjs` adds an opt-in wrapper over the existing index, with eight small editorial NL/EN-to-FR phrase mappings grounded in parliamentary metadata vocabulary. It requires explicit query language; no language detection, external translation service, fuzzy expansion, source-title translation or semantic inference. Longest phrase wins, untranslated tokens (including years/names) are retained, and native identifiers and reference ambiguity take precedence. Existing `buildPublicationIndex.search` is unchanged. The wrapper is limited to the dedicated Walloon French publication collection, not a cross-source search service. Evidence records the executed query, applied mappings and literal baseline total. Results remain source metadata, not full text or legal status.

## Verification plan

Six real-metadata smoke probes (three source topics in Dutch and English, with explicit kind/date filters) compare returned IDs/counts with the corresponding French query, using known native IDs 53663 (budget), 53660 (questions and answers), 53584 (agenda, source date 2026-12-11). The agenda date is a source field, not evidence a meeting happened. The synthetic unknown-topic negative control ensures all unmatched tokens remain required. Offline tests replay the six actual sample rows; full-source audit exercises the same probes. These tests establish bounded translation fidelity and specific known-target retrieval, not general multilingual precision/recall. No legal-text or source reuse claim.

## Re-entry

At start main b0ed190; integrated prior round d2325ab had successful CI 48651106722 and source audit 48651106745. Production catalogue returned 23,057 records; federal proposal search returned no results. Concurrent branches for Codex replay, federal outcomes, edition retention and observed changes were preserved. The multilingual branch starts at 96faa3925eb1dfceb6f99d4b9a62c3f1dfce1a98. CI/live smoke results pending, inspect before integration. No production changes.
