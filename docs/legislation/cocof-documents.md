# COCOF reviewed document evidence — #447

Parent #399; base 05bbcd94, all five foundation workflows verified successful. Distinct from Weblex #422 (Brussels Region/COCOM), PFWB and Walloon sources. No production imports, MCP declarations or source retention. This is a review-only adapter for minimal metadata, not an ingestion implementation.

## Official source controls reviewed 2026-12-10

Publisher: Parlement francophone bruxellois / COCOF. [Collection](https://www.parlementfrancophone.brussels/documents/documents-parlementaires). This observation is bounded to five detail pages inspected through browser-rendered source; no collection count or complete historical coverage was established.

| Detail page | Session | Native number | Observed association |
| --- | --- | --- | --- |
| [Budget decree project](https://www.parlementfrancophone.brussels/documents/projet-038216-du-2026-10-27-a-13-52-22) | 2026–2027 | 64/1 | Explicit link to 64/3 |
| [Budget regulation project](https://www.parlementfrancophone.brussels/documents/projet-038218-du-2026-10-27-a-15-40-52) | 2026–2027 | 64/3 | Explicit link to 64/1 |
| [Openbudgets proposal](https://www.parlementfrancophone.brussels/documents/proposition-036955-du-2025-05-23-a-09-36-25) | 2024–2025 | 20/1 | Explicit links to minutes and agenda |
| [Plenary minutes](https://www.parlementfrancophone.brussels/documents/compte-rendu-de-la-seance-pleniere-du-4-juillet-2025) | 2024–2025 | 17, no part | Explicit link to 20/1; another proposal appeared twice in the list |
| [Plenary agenda](https://www.parlementfrancophone.brussels/agenda/convocations/seance-pleniere-ordre-du-jour-du-4-juillet-2025) | 2024–2025 | absent | Explicit link to 20/1 |

Additional independent browser control: [2026 budget report](https://www.parlementfrancophone.brussels/documents/rapport-projets-de-decret-et-de-reglement-contenant-les-budgets-de-la-commission-communautaire-francaise-pour-lannee-budgetaire-2026), number 57/7, links to parts 1–5. This control is not included in the executable reciprocal sample. One linked 2027 project (64/2) could not be opened in the browser; this is unknown, not absent. No PDF examined.

## Model and boundaries

The official URL is the scoped identity; number, session and optional part are separate fields, never a globally unique ID. Explicit publisher associations remain directional and do not imply adoption, legal effect, text version or cross-institution identity. Exact target metadata matches and independently reciprocal links are distinct; conflicting claims and duplicate occurrences are preserved. Missing numbers remain missing. Each reviewed row requires an ISO calendar date (review date, not publisher publication date). Directed claims retain source observation, declared target session/type/reference, independently reviewed target metadata if available, and duplicate occurrence counts; contradictory declarations remain distinguishable. Bounded input; no network, no raw source bytes in the repository or logs. CLI: python3 scripts/audit-cocof-documents.py /private/reviewed.json (local reviewed minimal records only; each row requires url, session, type, reviewed_on, optional number and optional associated list of target url/session/type/number); stdout aggregates only. Run tests with python3 scripts/test-cocof-documents.py. The replay uses minimal observed identifiers and a six-direction subset, not raw HTML or independent current live acquisition. Negative controls are synthetic.

## Rights gate (explicit blocker)

[Publisher legal notice](https://www.parlementfrancophone.brussels/mentions-legales), reviewed 2026-12-10: attributed noncommercial/nonadvertising textual or numerical use is permitted subject to stated conditions, commercial reproduction requires prior authorization, and third-party rights are separate. Ordinary links to full pages are permitted. Official publication authority is the Belgian Gazette where applicable. This is not an open commercial reuse licence. Activation is always blocked in this research adapter; no crawler, raw retention, bulk index, live workflow or public tool should be added until source-specific permissions and intended use are reviewed. A direct transport attempt in the local environment failed DNS resolution; no raw HTML parser validation claimed. The independent manual source observations are sufficient for these narrow regression controls but not evidence of machine-access readiness.

## Integration handover

Four exclusive new files. Dedicated offline CI is separate from shared package and source audits. Coordinator should only integrate after exact-head CI succeeds and retain the rights blocker; #442 can use the demonstrated relationship semantics when authorized without duplicating this source validation. Do not treat source association as legal status. Existing 24 MCP tools remain unchanged.
