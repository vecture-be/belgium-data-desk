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

Actual publisher document URL examples: [A-129/1](https://weblex.brussels/data/crb/doc/2024-25/152061/images.pdf), [A-129/2](https://weblex.brussels/data/crb/doc/2024-25/152154/images.pdf), [A-138/4](https://weblex.brussels/data/crb/doc/2024-25/152372/images.pdf). They demonstrate separate document storage IDs, not dossier IDs. The audit never guesses these from reference numbers. Other-institution link paths are treated separately; the arccc/doc form still needs real verification.

## Run

```sh
python3 scripts/test-brussels-weblex.py
python3 scripts/audit-brussels-weblex.py --live
```

The dedicated GitHub workflow runs focused tests and eight fixed, sequential HTML probes (four known selectors, FR/NL requested). No arbitrary search, crawling, personal records, or raw payload retention. Request title omitted to avoid circular reference confirmation. Redirects require the same HTTPS publisher dossier identity and requested language selector; response body limited to 2 MiB. Visible text and link labels yield explicit scoped reference observations, not dossier identity assertions. PDF link identity is separate from textual document reference; other-scope links are counted, not merged. Report includes raw response SHA-256, observation time, byte count and bounded document-link identities. Equality is withheld if either requested-language view has no same-scope links or truncated link output. Language selector is not proof of actual content language.

Direct source browser access was unsuccessful at discovery; local repository checkout also unavailable due to DNS. Inspect exact workflow logs before claiming live source access; failed controls exit nonzero and do not imply absence. Neither successful reference observation nor identical language link sets establishes dossier membership, full coverage, status, adoption, publication or legal force.

## Next gates

- Confirm actual HTML structure and publisher-native dossier identity distinct from echoed request fields; independently establish source-native document relationship and scope.
- Validate machine access/terms, session/legislature semantics, broader historical and outcome samples, and distinguish proposals, questions, reports and procedural acts.
- Only then normalize reviewed source editions; coordinate any shared audit, integration test wiring, registry changes or approved release design via #399.
