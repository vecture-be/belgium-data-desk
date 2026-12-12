# Official Codex document discovery (research only)

Parent #399; workstream #491. The official [API schema](https://codex.opendata.api.vlaanderen.be/docs/) describes GET /api/WetgevingDocument with skip/take and the TotaalAantal / ResultatenLijst envelope, including Id and HeeftInhoud. The [release notes](https://codex.vlaanderen.be/apireleasenotes.aspx) document the separate document-version and structure APIs, including latest-version fallback on certain routes. Discovery does not establish historical completeness or legal force.

Independent scale comparator, not an ingestion source: [October–November 2026 third-party dataset](https://huggingface.co/datasets/endomorphosis/ipfs_belgium_regional_laws/blob/main/README.md) reports a listing total of 39,913 on November 3 and a transformed current-text corpus. These counts are not independently validated by this code and are not current publisher totals.

Run the bounded smoke scan:
    
    python3 scripts/discover-codex-catalogue.py --take 1000 --max-pages 2 --out /private/codex-discovery.json

An operator-authorized full scan may use --max-pages 100 (up to 100,000 listed IDs). The publisher is paced at >=8 seconds per request, robots rules are checked, redirects and unexpected media types are rejected, and HTTP failures stop rather than trigger retries. Prefer coordination with other publisher users before a full run. The ordinary PR workflow runs a two-page control; full discovery requires an explicit manual workflow input. No credentials, paid services or deployment.

Output is a new, non-overwriting file: page offsets, native document IDs, tri-state publisher content flag, timestamps, raw-response hashes and normalized-record hashes. Titles, arbitrary links and raw payloads are discarded. False does not prove a document never had text; null means unknown. A document ID is not a version ID. Preserve all IDs, including false and null. Do not equate catalogue membership with a current act.

Count drift, repeated IDs, unexpectedly short pages and changed first/last page projections fail closed. Even successful exhaustion is not a transactional snapshot: changes inside intermediate pages can escape detection. For release evidence, repeat a full scan and compare exact ID/flag sets; never infer deletions from one scan. This is intentionally a bounded discovery frontier, not a resumable canonical store: a new scan starts from offset zero because offsets may drift. NextSkip is descriptive only.

Hand the manifest to #440/#477 and the Codex history/membership owners (#479/#484/#485/#489/#490) for document-version/structure discovery and exact native article identity reconciliation. Do not use the third-party dataset as canonical, introduce a parallel storage engine, publish source text or activate a new public MCP tool. Rights scope and source-specific review remain separate from this evidence. 
