# Observed parliamentary publication changes — handover, 2026-12-10

## Motivation and baseline

Read alongside [README.md](README.md) and [sources.md](sources.md). This is a separate, research-only increment based on legislative foundation PR #399 at 2883eecba5096b871e0685f08b6ac1deba9ad971. No changes to main, the catalogue, public tool definitions or deployment.

Actual source audit [48648150991](https://github.com/vecture-be/belgium-data-desk/actions/runs/48648150991), job 149515897493: 10,265 accepted rows, 10,248 publications, count corroboration matched, 0 ID/reference retrieval failures, review still required. Raw SHA-256 e8f58a944fd8c755d49e6387b70268b76d4c8a46c47a644c455dc69917dc4ab3 differs from prior audit 48647848305 (9e34f5a0369fd8a4c80ff51d26f6a217a79d1e0ac18213c618c3e2961a4ca88f); normalized-record SHA-256 49d939caa9fc7f8fb51bd1128b89830aa38c8e74ef19cfe1fb27ee7fd9139d0a and publication-content SHA-256 4a131e755aa686a3c852df27278789b592ad18a31dceea25795de4f94d29bc49 are identical. These reports do not retain raw editions, so no real record-level delta can be reconstructed from them. Raw-hash changes alone are not parliamentary events.

Foundation CI [48648150975](https://github.com/vecture-be/belgium-data-desk/actions/runs/48648150975) and main CI/deploy [48541561501](https://github.com/vecture-be/belgium-data-desk/actions/runs/48541561501) / [48541561496](https://github.com/vecture-be/belgium-data-desk/actions/runs/48541561496) succeeded. Live connected MCP query "Vlaamse Codex wetgeving", scope all, limit 3, still returned partial_matches_only with environmental and planning results, not the Codex. No release claims.

## Implementation and evidence

- `lib/legislative-publication-changes.mjs`: compare two in-memory normalized Walloon editions with the same caller-supplied pinned normalizer revision and input scope. Verify collection, dates, source-scoped identities, conflict/rejection state and row accounting before comparing. Match only by exact source ID.
- Distinguish newly/no longer observed, changed source metadata, changed representation-only evidence, and unchanged normalized metadata. Observation-day-derived state, classifier output and legal-status placeholders do not create change events. Source-row multiplicity and unresolved media count are representation evidence; changed document URL is not evidence that PDF contents changed. No fuzzy merges, no deletion, enactment or repeal inference. Report full counts and bounded, deterministic ID/field summaries. Same-day ordering is unverified.
- Eight focused synthetic assertions executed against the exact function body in the JS execution environment before committing. `scripts/test-legislative-publication-changes.mjs` replays the previously captured six real source metadata rows and synthetic title, duplicate row, media, identity, accounting and scope variations. Wired into existing npm test. New branch CI must be checked independently; no new tests are claimed to have run on Node yet.
- A caller-supplied commit ID is not a cryptographic attestation. Future reviewed manifests must bind source bytes, normalized output, normalization revision, observation timestamp and rights evidence. Neither matched counts nor this comparison establish historical completeness. Identical normalized metadata can hide differences in omitted fields, invalid link strings or underlying PDFs.

## Next priorities

1. Merge or rebase this isolated increment into #399 only after reviewing concurrent work and green CI. Do not edit the frozen MCP contract.
2. Implement private immutable edition retention and reviewed promotion only after applicable source rights, attribution and timestamp semantics are confirmed. Re-normalize both editions with one pinned adapter, then call this comparison; use actual timestamped capture order where available. Never infer deletion from omissions.
3. Validate real Flemish Codex and federal Chamber payloads in parallel, and build independent official-source collection discovery only after rights checks. Keep source status, publication and effective law separate.
4. When rights and edition retention are established, run an actual two-edition source replay with independently checked document-level examples; only then consider a bounded change-review product. No automatic editorial publication or legal advice.
