# Response efficiency and evidence budgets

Production measurement, 9 December 2026 (serialized JSON object, one representation; actual model token counts depend on tokenizer and host):
- FAVV search (limit 5): approximately 2.9 KB.
- FAVV municipality count search: approximately 6.5 KB; municipality evidence approximately 5.2 KB.
- FAVV get_dataset: approximately 21.5 KB.
- FAVV preview_dataset (one row): approximately 6.9 KB.

MCP emits both compact JSON text and structuredContent for host compatibility. The observed connector envelope includes both representations; hosts may consume one or both. Do not equate envelope bytes with metered tokens or remove the text fallback without compatibility review.

## Quality policy

- Use measure-specific coverage and essential attribution/reference dates in default search results; link to immutable full evidence for audit details. Preserve missing-versus-zero and selection restrictions.
- Do not copy all source files, baseline metrics, licence texts, or unrelated measures into every count. Detailed get_dataset retains contextual coverage and source-specific provenance; immutable snapshot URLs retain full evidence.
- No generic hard truncation, silent record loss, or fabricated totals.
- Add representative serialized-byte regression limits alongside semantic tests. Limits should be justified by measured production payloads and reviewed rather than simply raised on regression.
- Keep the published 24-tool declarations unchanged under AGENTS.md. Optional detail modes requiring input schema changes need explicit owner approval and a marketplace compatibility assessment.
- Measure actual before/after responses; distinguish tool output bytes from tokenization and the duplicated transport envelope. Full-file audits, indexing and tests run server-side and do not directly increase user context consumption.

Related issue #316: large train_punctuality responses and duplicate representations; do not change record coverage or public schemas as a side effect of municipal evidence optimization.
