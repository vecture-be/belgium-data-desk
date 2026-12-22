# Brussels Weblex legislative dossier evidence

Workstream #422; stacked on #399. Independent research only. No public declarations, catalogue records, production imports, or deployment.

## Publisher and scope

[Belgiumlex collection description](https://belgiumlex.be/en/brussels-capital-region-parliament-legislative-file/) identifies the Brussels-Capital Parliament and United Assembly of the Joint Community Commission as separate institutions in the Lex database; it describes coverage from 1989. This is a publisher description, not independently measured coverage or a reusable machine API. No applicable redistribution licence has been verified.

Known selector/reference controls (URLs cited by independent documents; not proof of current procedural status):

| base | moncode | expected reference | discovery evidence |
| --- | --- | --- | --- |
| 1 | PC791 | A-380/1-2020/2021 | [Country report, note 282](https://www.migpolgroup.com/wp-content/uploads/2025/08/2025-BE-Country-report-ND_final-for-web.pdf) |
| 2 | LB961 | B-45/1-2020/2021 | [Council of State opinion 68.210/3, p. 4](https://raadvanstate.be/avis/68210) |
| 2 | LB871 | B-145/1-2018/2019 | [Data Protection Authority opinion 83/2019](https://www.dataprotectionauthority.be/publications/advies-nr.-83-2019.pdf) |
| 1 | QB281 | A-808/1-2023/2024 | [Published reference link](https://wearenature.brussels/campagne-communale-de-wearenature-un-silence-impose-par-decret-regional/) |

Actual publisher document URL examples: [A-129/1](https://weblex.brussels/data/crb/doc/2024-25/152061/images.pdf), [A-129/2](https://weblex.brussels/data/crb/doc/2024-25/152154/images.pdf), [A-138/4](https://weblex.brussels/data/crb/doc/2024-25/152372/images.pdf). They demonstrate separate document storage IDs, not dossier IDs. The audit never guesses these from reference numbers. Other-institution link paths are treated separately; the live audit below also observed the arccc/doc form.

## Run

```sh
python3 scripts/test-brussels-weblex.py
python3 scripts/audit-brussels-weblex.py --live
python3 scripts/audit-brussels-weblex.py --documents  # requires Poppler utilities
```

The dedicated GitHub workflow runs focused tests and eight fixed, sequential HTML probes (four known selectors, FR/NL requested). No arbitrary search, crawling, personal records, or raw payload retention. Request title omitted to avoid circular reference confirmation. Redirects require the same HTTPS publisher dossier identity and requested language selector; response body limited to 2 MiB. Visible text and link labels yield explicit scoped reference observations, not dossier identity assertions. PDF link identity is separate from textual document reference; other-scope links are counted, not merged. Report includes raw response SHA-256, observation time, byte count and bounded document-link identities. Equality is withheld if either requested-language view has no same-scope links or truncated link output. Language selector is not proof of actual content language.

Direct source browser access was unsuccessful at discovery; local repository checkout also unavailable due to DNS. GitHub-hosted runner access was successful, as documented below. Failed controls exit nonzero and do not imply absence. Neither successful reference observation nor identical language link sets establishes dossier membership, full coverage, status, adoption, publication or legal force.

## Verified HTML control replay — 2026-12-10

[Run 48653905524](https://github.com/vecture-be/belgium-data-desk/actions/runs/48653905524) at commit 06d058b2d8c7b59a50b070f9a7b9c1cab6af61e5: offline job 149536388616 passed six tests; live job 149536704199 observed all eight expected references, with one distinct same-scope document storage identity per requested-language page, identical FR/NL sets for all four controls, and zero cross-institution links. Observed 2026-12-10T21:40:52–21:41:03 UTC.

| Selector | Reference | Observed storage identity in both views |
| --- | --- | --- |
| 1/PC791 | A-380/1-2020/2021 | crb/2020-21/142274 |
| 2/LB961 | B-45/1-2020/2021 | arccc/2020-21/107363 |
| 2/LB871 | B-145/1-2018/2019 | arccc/2018-19/106373 |
| 1/QB281 | A-808/1-2023/2024 | crb/2023-24/149132 |

The live production MCP catalogue returned 23,057 records; a Weblex dossier query returned partial_matches_only, with no Weblex match. No production changes were made.

## Additional document-cover evidence

Three fixed publisher PDFs are retrieved with an 8 MiB cap; Poppler extracts only page one and URL annotations in a temporary directory, with per-process timeouts and bounded accepted extraction. The cover parser separately checks the printed document header and explicitly labelled FR/NL dossier reference, withholding contradictory or missing evidence. Same-scope URL annotations are candidate links only; uniqueness is not proof of their target label. No PDF text, annotations containing personal data, or raw documents are retained or printed. [Run 48654282396](https://github.com/vecture-be/belgium-data-desk/actions/runs/48654282396) at 8f0603fafdf9339c3f637257919bc548c40f43f2: eight offline tests passed (job 149537715037), eight live HTML reference checks passed again (job 149537961734). PDF job 149537961790 failed: all three HTTPS document downloads returned URLError before extraction; zero of three cover pairs observed. This is a transport blocker, not evidence that the references are absent or the PDFs are invalid. No document relationship is promoted. The runner installed Poppler successfully; the live extraction stage remains unverified. Next investigate the transport failure and independently verify publisher-supported HTTPS document access; do not weaken TLS or scope checks. No full-integration CI was triggered on this isolated branch.

## Next gates

- Confirm actual HTML structure and publisher-native dossier identity distinct from echoed request fields; independently establish source-native document relationship and scope.
- Validate machine access/terms, session/legislature semantics, broader historical and outcome samples, and distinguish proposals, questions, reports and procedural acts.
- Only then normalize reviewed source editions; coordinate any shared audit, integration test wiring, registry changes or approved release design via #399.
