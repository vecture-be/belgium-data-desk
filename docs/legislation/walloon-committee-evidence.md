# Walloon parliamentary committees — evidence handover

Claim #417; independent branch stacked on #399. This is a research-only increment, not a public MCP tool or deployed dataset.

## Real production baseline — 2026-12-10
Existing catalogue ID: `harvest:open-data-wallonie-bruxelles:pw_commissions`. get_dataset reported a complete 2026-12-06 profile of 256 rows, 256 unique com_id values, 25,818 bytes, four columns. A fresh preview returned whole_file_read=true, rows_read=256, semicolon UTF-8 CSV, eight unclipped samples. Examples: ID 2 Colloque (missing legislature), ID 71 Commission des poursuites (2009-2014), ID 81 Commission du Règlement et de Comptabilité (1980-1981). Historical and generic rows exist; the profile lists 235 Commission rows, not 235 currently active committees. The portal declares CC BY; processing date is not a content-update date.

Publisher: https://www.parlement-wallonie.be/opendata/ documents reuse conditions including attribution and update date under the 24 November 2022 decree and 8 January 2026 order. Collection: https://www.odwb.be/explore/dataset/pw_commissions/. Reuse clearance and actual source update semantics remain review gates. The legislature label is not an interval of committee activity or member tenure.

## Implementation
`python3 scripts/audit-walloon-committees.py --self-test` runs offline regressions using three observed rows and clearly synthetic perturbations. Running without flags downloads only fixed official metadata, count and CSV endpoints with strict byte and row bounds. It preserves native IDs as text, source types and legislature labels, quarantines duplicate IDs (including identical duplicate rows), reports missing fields, exact-name ambiguities globally and within legislature, deterministic content hash, raw hash, row accounting, count and declaration bracketing, and native ID replay. Lookup never selects a single result from multiple name matches; filtering does not erase the pre-scope count. No person data, automatic promotion, active committee assertion, inferred identity joins or legal-force claims.

Dedicated PR workflow runs offline and live checks; inspect exact-head CI before integration. The aggregate output is evidence about the observed collection, not a historical census. No public-tool, package, registry, shared audit or deployment changes.

## Next
Review the actual metadata declaration fields and audit logs; compare ID grain against publisher-declared agenda committee joins (coordinate with #407 rather than edit event files). If committee IDs differ or are absent, do not substitute name similarity. Confirm reuse and active committee semantics from official composition evidence before exposing any query. Integration coordinator should decide whether the isolated test belongs in shared npm test and whether to retain a separate live workflow. No promotion without the foundation's release gates.
