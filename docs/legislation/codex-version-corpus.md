# Codex full-version capture (candidate staging)
Parent #399; policy #478, durable-edition owner #440/#477. No production imports, deployment, registry changes, or active selection.

The existing Codex adapter retrieves date-selected details. This incremental operator path captures every native version in a complete publisher-returned article list, even if its dates are conditional. It brackets all detail reads with normalized list checks and uses the existing version normalization, identity/date validation and temporal selector. It does not infer legal force, completeness across all Codex articles, official authenticity, or the absence of independent text changes between reads.

## Operator use

Create a private directory outside the checkout (0700) and a plan JSON:
```json
{
  "scope": "flemish.codex.api.text",
  "articles": [1327027, 1249379, 1370373],
  "normalizerRevision": "<40-character exact code revision>",
  "policySha256": "<SHA-256 of exact reviewed policy inventory>",
  "reviewedText": {}
}
```
```sh
node scripts/capture-codex-version-corpus.mjs capture /private/codex/batch-001 /private/plan.json
node scripts/test-codex-version-corpus.mjs
```
Resume with identical plan and directory. A new refresh uses a new directory; immutable previous checkpoints are preserved. The CLI outputs only article IDs, version counts, digests and capture/resume status. The operator must supply genuinely private persistent storage and a checked source policy, not CI secrets. The batch limit is 32 article IDs, 128 versions/article, 512 HTTP requests and 64 MiB total response bytes per invocation; stop on first incomplete article, resume previously verified checkpoints. No redirects, no retries, 15-second request timeout, 2 MiB per response. No automated discovery or complete national backfill yet.

## Rights and evidence

#478 identifies statutory reuse for government-held normative text/native factual metadata, with scope/field checks, current published conditions, no authenticity claim, and exclusions for third-party content, annotations and unnecessary personal data. Default capture retains only projected native version metadata, publisher URLs (derived by canonical adapter), observation dates and source/text hashes, not publisher text or raw payloads. An exact reviewed version can be retained using a reviewedText entry keyed by articleId:versionId with textSha256 and reviewRecordId. The operator must independently establish that the exact representation falls inside the permitted normative scope. A matching hash is not independent rights approval, and no reviewer is authenticated here. Raw response SHA is observed provenance, not replayable raw evidence. The hashes of non-retained text are not independently replayable. Retained version text is publisher representation, not official Gazette text. The candidate digest detects accidental corruption, not an adversarial writer with full file access.

All candidates have activationEligible=false. A separate local checkpoint directory is not the canonical active store; use #440/#477 for reviewed D1 and facade integration. Do not copy raw data to GitHub. Dedicated CI uses ephemeral runner storage, metadata only, no artifacts; restart replay and independently reviewed historical IDs are checked. Actual persistence beyond runner, scoped text review, official bulk article discovery, broader coverage, authenticated review and canonical binding remain open. No new public tools.
