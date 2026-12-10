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

Implementation and publisher documentation reviewed; exact live payload and CI still pending at initial commit. Next: verify older issue-level and current act-level publication metadata independently, then examine linked Official Journal identity and corrections without conflating them with legislative lifecycle; no promotion until rights and completeness are assessed. Coordinate shared integration only via #399.
