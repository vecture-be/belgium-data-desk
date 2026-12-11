# Legislative reuse assessment: statutory and publisher bases (#444)

Reassessment 2026-12-11, stacked on #399 d29c728. Supersedes the blanket holds in #452. The inventory is a scoped policy assessment, not legal advice, an authenticated edition review, or a release authorization.

## Applicable legal bases

- [Economic Law XI.172 §§1–2](https://refli.be/nl/lex/2014011298): official acts are not copyrighted. [Chamber FAQ](https://www.dekamer.be/kvvcr/showpage.cfm?html=%2Fsite%2Fwwwroot%2Fsearchlist%2FfaqN.html&language=nl&section=%2Fsearchlist) specifically includes laws, bills, proposals and circulated reports. Classify the document, exclude third-party attachments and separately published speeches. This does not resolve rights in the separately compiled FLWB database.
- [Programme Law 24 December 2002, Articles 475 and 477](https://refli.be/fr/lex/2002021488): official electronic publication files covered by Article 475 are available for private and commercial reuse and subsequent processing free of charge. Scope to legislative files/segments and independently derived factual metadata; do not extend this special rule to all search databases, company notices or personal information.
- [Directive 2019/1024, Article 1(6)](https://eur-lex.europa.eu/eli/dir/2019/1024/oj/eng): covered public bodies cannot invoke sui generis database rights against reuse within the Directive. This does not extinguish third-party rights, prove parliamentary-body applicability or provide a right to bypass access controls.
- [Federal Law 4 May 2016, Arts 2–5, 6/1, 11](https://refli.be/fr/lex/2016009236), as amended 25 December 2023 (in force 23 January 2024) and 24 July 2026 (relevant amendment 11 October 2026): commercial reuse for covered documents, presumptively free/unconditional with permitted exceptions and conditions. Article 11 requires written request for material not directly publicly available or subject to conditions. [Royal Decree 6 November 2025, Art 3 §2](https://refli.be/nl/lex/2025008782) deems reuse free/unconditional if conditions were not made available beforehand. Public Justice-held Gazette and Justel text/index scopes have a statutory basis; verify the specific endpoint, publicly available conditions and exclusions rather than request a bespoke licence. The legislature's separate FLWB bulk database is not presumed covered.
- [Bestuursdecreet II.53–55, II.58/2, II.61](https://codex.vlaanderen.be/PrintDocument.ashx?H1109616=&id=1030009) and [implementing decision](https://codex.vlaanderen.be/PrintDocument.ashx?id=1027579): covered administrative documents with necessary rights are reusable commercially; database rights cannot obstruct permitted reuse. Applicable model licence, exceptions and publication conditions must be respected. The explicitly offered Codex Open Data API is a statutory reuse candidate for normative text and factual metadata; exclude editorial third-party additions and restricted fields.
- [Flemish Parliament Open Data](https://www.vlaamsparlement.be/nl/parlementair-werk/dossiers/dossiers/open-data) explicitly licenses the offered webservices, including database rights, adaptation and commercial exploitation. Attribution, release date where available, no endorsement and privacy; indefinite term subject to Article 7 termination.
- [Wallex 8 December 2026 notice](https://wallex.wallonie.be/contents/djas/1/1043.html): commercial reuse of site information permitted unless otherwise specified; credit and reuse date recommended. Framing obscuring origin requires written permission; consolidated text is unofficial.
- [CELLAR](https://op.europa.eu/en/web/cellar/legal-notice): data and metadata CC0, not logo or arbitrary linked manifestations. Narrow first pilot to non-personal legal-work RDF metadata. [EUR-Lex](https://eur-lex.europa.eu/content/legal-notice/legal-notice.html?locale=en) indexed official notice allows commercial reuse of legal documents unless otherwise specified; EU-owned editorial content has CC BY 4.0 conditions. Direct page extraction failed again; keep exact-policy verification as a specific condition before acquisition/use, not a bespoke permission requirement.
- [Walloon Parliament](https://www.parlement-wallonie.be/opendata/) expressly offers publications, agenda and commission open data to companies; its actual latest data-update date, source attribution and integrity conditions apply to reuse, including internal reuse. Capture timestamps cannot replace the publisher's date.

## Canonical operation matrix

The existing inventory path `research/legislation/source-rights/inventory-v1.json` retains its filename for compatibility but now declares schemaVersion 2. Eighteen scopes (13 identified bases, five unresolved), six operations per scope: ingestion, persistent storage, indexing, transformation, commercial redistribution, historical retention. No source-specific publisher licence is required when the applicable basis is statutory. `legalBasis`, legal blockers, `accessStatus`, operation requirements and separate edition activation are independent. Eligible within scope means a legal basis is identified, not that any bytes, conditions, field filter, transport or edition have already been verified. In particular, EUR-Lex indexed evidence still needs direct verification. An unverified transport blocks acquisition until established, not retention of a lawfully acquired copy. No authorization to bypass a publisher refusal.

| Scope | Basis | Outstanding operational/evidence conditions |
| --- | --- | --- |
| CELLAR legal metadata | CC0 | exact non-personal predicates; prioritize existing source audit replay |
| Flemish Parliament offered webservice | model licence v1.0 | exact API fields, credit, date where available, no endorsement |
| Vlaamse Codex public normative text/metadata | statutory | exact fields, published conditions check, no authenticity claim |
| Gazette Art 475 files | statutory | file/segment classification, exclusions, transport |
| Gazette public legislative index | statutory | published conditions, exact fields, transport |
| Justel public normative text/index | statutory | published conditions, exact fields, transport, unofficial status |
| Chamber official acts and independently derived facts | statutory exception | document classification, excluded attachments, bounded lawful capture |
| Wallex text | publisher notice | item exceptions, lawful transport, preserve origin |
| Walloon Parliament publications, agenda, commissions | publisher terms | actual source update date, credit, integrity and scope |
| EUR-Lex legal documents and editorial text | publisher terms / licence | direct policy recheck, item/field scope and applicable attribution |
| FLWB bulk XML, Senate register, PFWB API, PDG index, Brussels Weblex | unresolved | exact legislative-body statutory regime or collection rights; access issue separate |

Quarantine only unresolved or out-of-scope material. Requirements include field classification, exclusion of unnecessary personal data and third-party material, and evidence for licence conditions; only scope-valid non-personal projections may enter the durable edition path. Retain publisher URL/date, exact basis and current policy record; distinguish capture date, source update date and legal effective date. Do not retain mixed raw responses containing excluded content. Historical retention does not mean indefinite personal-data retention; applicable deletion, correction and licence termination obligations still apply.

## Executable check and integration contract

```sh
node scripts/check-legislative-source-rights.mjs --self-test
node scripts/check-legislative-source-rights.mjs --as-of 2026-12-11
```

The report and evaluator distinguish legal eligibility from verified operation requirements; missing requirements are explicit. Tests cover no-licence statutory records, positive CC0 eligibility, unresolved database denial, mandatory attribution and scope constraints, refusal/access, separate activation and schema/evidence validation. Caller assertions are NOT authenticated evidence: the edition owner must bind actual requirement evidence to edition/source/fields, policy digest, transport and provenance in the canonical manifest/store. Do not turn a boolean into a rights grant. A stale policy review is an operational reminder rather than automatic copyright revival or licence expiry.

## Handover and release gates

- #399 integration owner: accept the revised scope matrix; replace the blanket "publisher approval" release gate with source-specific applicable legal basis + actual conditions + lawful access + filtered data + exact replay evidence. Keep product release authorization, 24-tool public contract and no deployment unchanged.
- #440 persistent-edition owner: prioritize CELLAR and offered Flemish Parliament metadata; then statutory Codex/Gazette and Wallex after transport verification. Reuse existing canonical adapters; do not construct a second downloader. Actual durable private capture, restart persistence, failed-refresh recovery, rollback and historical query reproduction remain separate engineering gates. Use existing Walloon path only after latest source update date established.
- #469/#472 Chamber owner: official documents and independently derived facts are not held for bespoke permission; do not extrapolate to unreviewed archive/database bulk rights. Preserve native identifiers and classify documents/exclude unneeded personal data.
- No production activation, no main merge, no fabricated publisher approval. No new retained source bytes claimed in this policy-only branch; actual persistent edition ownership remains #440.

Prior #452 exact-head CI and evidence are retained in git history. Record this branch's exact-head results in its PR after actual observation.
