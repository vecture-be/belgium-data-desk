# EUR-Lex CELLAR evidence pilot (#421)

Separate workstream on top of #399. This is a research-only exact identity audit, not a public tool, bulk ingest, transposition index or legal advice. No edits to shared files or contract lock.

## Source and controls

- Official machine access: https://op.europa.eu/en/web/cellar/cellar-data/metadata/knowledge-graph (CELEX alias resolution via owl:sameAs, expressions linked to works, work_date_document).
- Publication model transition: https://op.europa.eu/en/web/cellar/the-official-journal-act-by-act (from 1 October 2023, individually published OJ acts; official-journal-act_date_publication).
- Legal notice: https://eur-lex.europa.eu/content/legal-notice/legal-notice.html?locale=en ; reuse access: https://eur-lex.europa.eu/content/help/data-reuse/reuse-contents-eurlex-details.html?locale=en . Public access is not a blanket rights clearance; check attribution, exceptions and current terms before retaining or serving metadata/full text.
- Reviewed EUR-Lex controls: https://eur-lex.europa.eu/legal-content/EN/ALL/?uri=CELEX:32019L1024 (20 June 2019, OJ 26 June 2019); https://eur-lex.europa.eu/legal-content/EN/ALL/?uri=CELEX:32024R1689 (13 June 2024, OJ 12 July 2024); https://eur-lex.europa.eu/legal-content/EN/ALL/?uri=CELEX:52018PC0234 (proposal 25 April 2018, no OJ publication date expected in this bounded query). Publisher page checks are same-publisher corroboration, not independent legal authority.

## Contract

One exact CELEX control per request; no arbitrary SPARQL, user-supplied URL, text downloads, redirects or unbounded enumeration. Source work identity distinct from CELEX, expression language and legal act status. Source date fields retain their roles. Conflicting or impossible date relationships withhold a single publication date; missing evidence is never proof of non-publication. Bounded distinct triples rather than multiplying language/date/type rows. Strict response shape, 512-row and 1 MiB ceilings; exceeding a ceiling fails rather than reporting completeness. Source retrieval records UTC observation and SHA-256, not raw payload. The three purposive controls do not establish historic coverage, validity, commencement, corrigenda, consolidations or national implementation.

## Run and evidence

`python3 scripts/audit-eurlex-cellar.py` runs offline focused regressions. Add `--live` for exactly three official SPARQL controls, each independently checked against the reviewed dates and EN/FR/NL expression availability. Non-zero on transport, missing evidence or control mismatch. Dedicated isolated workflow checks offline and live separately; inspect actual logs before declaring any source verified.

## Verified runner evidence (2026-12-10)

- Initial run [48653694590](https://github.com/vecture-be/belgium-data-desk/actions/runs/48653694590): offline 5/5, live 0/3. Corrected SPARQL UNION scope by binding the requested work inside each independent branch. [48653810753](https://github.com/vecture-be/belgium-data-desk/actions/runs/48653810753) then passed 5/5 offline and 3/3 live (94 rows, 24 language codes each). Ordinary [CI 48653833576](https://github.com/vecture-be/belgium-data-desk/actions/runs/48653833576) passed test and relevance, including the 24-tool public MCP lock fingerprint.
- Added exact source types and separate CELEX, OJ and ELI evidence. [48654006625](https://github.com/vecture-be/belgium-data-desk/actions/runs/48654006625) passed 7 offline tests but failed ELI corroboration: ELI values were not present in the selected owl:sameAs aliases. Actual source data confirmed exact CELEX aliases and both publication models. Corrected ELI extraction to use the distinct CDM resource_legal_eli predicate; do not generate or infer ELI when absent.
- Exact code [2783dd9](https://github.com/vecture-be/belgium-data-desk/commit/2783dd90f529ccb85bc7a3b00141f7f82e32423b), [48654174241](https://github.com/vecture-be/belgium-data-desk/actions/runs/48654174241), jobs 149537346074/149537346755: offline 7/7 and real source 3/3, 102 metadata rows, no quality issues, each with 24 observed expression-language codes. Results:

| CELEX | Source type | Document date | OJ publication date | OJ identity | ELI |
|---|---|---|---|---|---|
| 32019L1024 | L | 2019-06-20 | 2019-06-26 | JOL_2019_172_R_0003, linked issue JOL_2019_172_R | http://data.europa.eu/eli/dir/2019/1024/oj |
| 32024R1689 | R | 2024-06-13 | 2024-07-12 | L_202401689 (act-level) | http://data.europa.eu/eli/reg/2024/1689/oj |
| 52018PC0234 | PC | 2018-04-25 | Not observed | Not observed | Not observed |

Native work UUIDs respectively a6ef4c41-97eb-11e9-9369-01aa75ed71a1, dc8116a1-3fe6-11ef-865a-01aa75ed71a1, 4e790e4c-4969-11e8-be1d-01aa75ed71a1. Raw SHA-256 respectively d20e0aee42bb690cc5acc1563dd96fd25995aba7d47ad52dfbcac690eae4a34b, a830cc644d2fa21247faf69d5968b2ab59a5b78577d8852b726292ac61752d1b, 4625cef4ce700f8727f9af3bdb2dd72db7f4dd5f708301cc1cdc3abd69181ca8. No raw payload/text published. These are source observations, not proof of legal force or national implementation.

Latest code full CI [48654186325](https://github.com/vecture-be/belgium-data-desk/actions/runs/48654186325) was queued at the time of this documentation update; inspect final PR checks, including any descendant documentation-only commit, before merge. Only three newly added files in the stacked PR #430. No shared integration files, catalogue, production imports, deployment or tool lock changes.

Next: broaden reviewed samples to corrigenda, consolidations and explicit legislative relations, verify source rights and stable evidence before promotion. Maintain source-native identifiers and distinguish text versions from adopted acts. This pilot is not a general EU legislation search or legal-effect engine. Coordinate shared integration only via #399.
