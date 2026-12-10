# Source validation — 2026-12-10

This is a research gate, not a licence determination or a coverage guarantee. Documentation/HTML/PDF was retrieved through web browsing; API responses below were actually observed only where stated. Do not copy entire sites into a commercial service based on public visibility.

| Source | Evidence and limitations | Ingestion decision |
| --- | --- | --- |
| Federal Chamber | https://data.dekamer.be/ explicitly labels API data experimental/test (beta 0.0.6). Official XML directory https://www.dekamer.be/flwb/xml/56/ lists 56K1580.xml; individual XML and HTML dossier fetches failed in this session. Original PDF retrieved and visually checked. | Investigate official directory/XML with conditional retrieval; verify licence, schema, status and completeness before bulk collection. |
| Flemish Parliament | https://www.vlaamsparlement.be/nl/parlementair-werk/dossiers/dossiers/open-data documents web services and free reuse model licence v1.0, attribution required. | First parliamentary adapter candidate; validate actual endpoints, paging, history, exceptions. |
| Flemish Codex | https://codex.opendata.api.vlaanderen.be/docs/ ; https://codex.vlaanderen.be/apireleasenotes.aspx ; https://codex.vlaanderen.be/FAQ.aspx. Versions since June 2006, earlier material incomplete; conditional dates replace magic dates, and some structure endpoints fall back to latest when no active version exists. Direct sample article versions request was inaccessible through browser. | First legal adapter candidate. Verify terms and payload/end-date semantics; never trust latest fallback for as-of. |
| Official Gazette | https://belgiumlex.be/en/belgian-official-gazette/ original published legislation, PDFs and text. | Authoritative publication evidence; verify official ELI/NUMAC retrieval and reuse separately. |
| Justel | https://belgiumlex.be/en/belgian-consolidated-legislation/ ; https://n-lex.europa.eu/n-lex/info/info-be/index. Consolidated law differs from Gazette publication. | Confirm API/bulk mechanism, version coverage and reuse; no unsupported historic text reconstruction. |
| Walloon Parliament | https://www.parlement-wallonie.be/opendata/ documents JSON/CSV endpoints, attribution and last-update date, integrity conditions. Actual JSON member endpoint https://www.parlement-wallonie.be/opendata/composition_dep_od.php?f=json returned JSON. | Validate full payload schema and dataset-specific rights, then implement metadata adapter. |
| French Community Parliament | https://www.pfwb.be/opendata documents paginated JSON/CSV; https://back.pfwb.be/opendata/commission/list?_format=json&isActive=1 returned JSON. | Verify explicit reuse and completeness. |
| Wallex | https://wallex.wallonie.be/contents/djas/1/1043.html restricts general website reuse to non-commercial/non-advertising unless otherwise specified. Dated versions exist. | Link only pending explicit applicable reuse clearance. |
| Brussels Parliament / COCOF / GGC / VGC | Official source and reuse verification outstanding; do not infer openness from third-party aggregators. | Hold ingestion. |
| Senate | https://www.senate.be/contact/doc_fr.html describes dossiers, chronology, debates and questions. | Verify machine access, historic coverage and reuse. |
| German-speaking Community Parliament | https://pdg.be/desktopdefault.aspx/desktopdefault.aspx/tabid-6056/ describes searchable full text. | Verify machine access and reuse. |
| Kamerlens | https://kamerlens.be/data documents structured federal data, snapshot generated 2026-09-26 on inspected page. Secondary, not authority. | Benchmark only until upstream provenance, freshness and licence verified. |
| OpenKamer | Access blocked by browser robots policy; feature scope from owner request only. | Benchmark only; no dependency. |
| EUR-Lex | https://eur-lex.europa.eu/content/help/data-reuse/reuse-contents-eurlex-details.html?locale=en documents CELLAR/bulk access. | Verify legal notice and actual version representations; CELEX/ELI distinct from national IDs. |
| European Parliament | https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=OJ%3AC_202500341 open-data decision. | Verify API, voting and activity coverage, exceptions. |
| Lobby registers | Chamber public register described at https://www.lachambre.be/kvvcr/showpage.cfm?language=fr&section=%2Flobby&story=general.xml (publisher page located, direct payload not verified). EU transparency register and regional coverage pending. | Never equate registration with evidence of a particular lobbying contact. |

Public member mandates and affiliations require temporal evidence and a privacy review; no personal contact details or unrelated personal information.

## Production catalogue baseline (live connected tool, 2026-12-10)

- `Parlement de Wallonie publications` returned existing ODWB records `harvest:open-data-wallonie-bruxelles:pw_publications`, `pw_publicationsdetail`, `pw_agenda` and `parlement-de-wallonie-deputes-wallons` (same prefix), all labelled CC BY by catalogue. `pw_commissions` also surfaced in a separate query. Reuse these collection IDs; verify the licence from the publisher and inspect fields/coverage rather than duplicating records. Publication dates may include planned future events; do not treat latest date as latest observed publication without semantic review.
- `Vlaams Parlement parlementaire documenten` returned Walloon partial matches; `Vlaamse Codex wetgeving` returned unrelated environmental and planning partial matches; `Belgian parliamentary legislation` returned election results rather than legislation. These four bounded calls are actual live results, not exhaustive absence claims. Add collection records and targeted relevance cases after rights checks. No change to production ranking this round.
