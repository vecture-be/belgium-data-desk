# Private Walloon publication edition retention

Research-only. No publication, redistribution, automatic promotion, production imports, marketplace contract changes or rights clearance. Read [README.md](README.md) and [sources.md](sources.md) first.

## Verified baseline

Foundation #399 at d2325abf561625fdb899c99efcdc2299fc87fe8d; main b0ed190eeca62b751340c9e1a3c4f1ba0c50cb85. Full [CI 48651106722](https://github.com/vecture-be/belgium-data-desk/actions/runs/48651106722) and both jobs of [source audit 48651106745](https://github.com/vecture-be/belgium-data-desk/actions/runs/48651106745) succeeded. Actual Walloon job 149526458812: 10,265 accepted rows, 10,248 publications, 78 non-identifying references, zero reference replay failures, count and metadata bracketing matched. CC BY 4.0 URL declared, publisher Parlement de Wallonie, attribution field null; no waiver of attribution. Raw hash 2cc2cff14cbf764efc4b5a74eb19b50d438a0255df8e02eb9ce164508e2ad3ba, normalized hash 3ac8390fd6c4f3608688dde2f6cc14cc883f56061ae57f605d9f6ffa1f72b7da, publication-content hash c0392f6ce020bfb98cfe826dbcae31b892c19f4bd1c59dee4f561208f11eebbe. Derived fields changed between revisions; compare within one pinned normalizer. Node CI test job 149526459509 verified the 24-tool fingerprint and 43 legislative assertions. Live production returned 23,057 catalogue records and unrelated partial results for the company-car proposal query. No actual raw edition was retained.

## Implementation

- `scripts/legislative-edition-store.mjs`: re-audit exact source bytes with retained count/metadata bracket, observation window and declared normalization revision. Require matched declarations and counts, exact source collection/publisher, licence URL declaration and no identity replay failures. Bundle raw bytes, capture evidence and computed audit in a single content-addressed file. Reject incomplete, inconsistent or quarantined exports. Content hash binds the entire bundle; replay re-computes audit and verifies exact bytes/metadata/normalized evidence.
- Private owner-only POSIX directory and 0600 files. Publish fully written file with atomic no-clobber hard link; simultaneous identical captures are idempotent, existing corrupted content is rejected, temporary files removed on normal/error paths. No mutable latest pointer, network uploads, or automatic rights approval. A local owner can still modify/delete files; this is hash-verified append-only application behavior, not WORM storage or cryptographically signed publisher evidence.
- Existing audit default and --file behavior unchanged. Explicit local capture is disabled in GitHub Actions and must target an existing directory outside the checkout. After operator review of applicable private-retention rights, use:

```sh
mkdir -m 700 "$HOME/bdd-legislative-private"
node scripts/audit-walloon-publications.mjs --retain-dir "$HOME/bdd-legislative-private" --revision "$(git rev-parse HEAD)"
```

Use a clean checkout with the declared revision. The revision is caller-declared, not independently attested. Replay via exported replayWalloonEdition(directory, editionId, {normalizerRevision}) from the same implementation revision. It returns exact raw bytes and audited evidence for local analysis; never log raw content. No storage is provisioned or activated by default. Synthetic bracket evidence on six previously captured source rows is tested in npm test; no actual new retained publisher edition is claimed.

## Next priorities

1. Inspect latest CI/audit and integrate this isolated branch without overwriting concurrent work. PR #402's change comparison is separate; re-normalize retained editions with a common reviewed revision before use.
2. Confirm dataset-specific retention/reuse terms, attribution and latest source-content update semantics. Only then perform explicit private capture of real editions and independently verify replay. No production corpus redistribution until approved.
3. Add separately reviewed approval records bound to exact edition IDs and rights evidence, then atomic activation with explicit expected-current semantics if needed. No implicit promotion based on hash/count/licence declaration. This round deliberately has no active-edition pointer.
4. Broaden verified federal/Codex source adapters and multilingual relevance; keep frozen public contract. Actual production legislative retrieval still absent.
