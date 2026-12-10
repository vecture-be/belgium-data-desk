# PFWB committee detail and event relationship evidence — 2026-12-10

Claim #411; stacked [PR #436](https://github.com/vecture-be/belgium-data-desk/pull/436) against `legislation/evidence-foundation` (#399). Source fork 0a0b6ab90253e8effb553b22ea4d89edb7c10450. Own only this document, `scripts/audit-pfwb-committees.py`, and its dedicated branch-scoped audit workflow.

## Coordination and scope

Initial #411 audit independently confirmed nine active committee identities, stable pagination and lowercase inactive label `non` (runs 48653642198, 48653987975, 48654217893; earlier 48653474972 correctly failed on unrecognized status). A later parallel claim #415 independently implemented stronger directory replay (two page sizes) and uncovered mixed active labels/IDs in a larger isActive=0 sample. Its [PR #427](https://github.com/vecture-be/belgium-data-desk/pull/427) owns directory normalization and pagination; **do not merge two directory adapters**. Coordination comments on both claims document the scope split. The final #436 code removes the duplicate directory/inactive audit and concentrates on distinct committee-detail classification and native event relationships; the active list is only an identity control. Both use the same scoped relation namespace `pfwb:commission:<native_id>`. No shared integration files, production imports, dependency, catalogue, registry, public MCP contract or deployment changes.

## Actual official-source results

Official [API documentation](https://www.pfwb.be/opendata) documents committee list/detail, event types, event list/detail and commissionId filtering. The year parameter is website publication year, not necessarily event year. The active list and the publisher's documented event example were retrieved via the documentation links. Local DNS for GitHub and PFWB was unavailable; CI runner executed actual source retrieval.

Exact code commit [badae3e](https://github.com/vecture-be/belgium-data-desk/commit/badae3ea9d97cc6818d8ae7fea575260519384cf), [live audit 48654652191](https://github.com/vecture-be/belgium-data-desk/actions/runs/48654652191/job/149539033699), completed both the five focused offline tests and real source replay successfully. Source results:

| Control | Observed |
| --- | --- |
| Active list identity controls | 9 |
| Event type registry | 22 native type ID/label pairs |
| Committee detail identities | 5/5 across all five active type categories; id, name, is_active agree |
| Committee classification | 5/5 list type pairs agree with detail event_type and event type registry; detail type field absent |
| Documented event list, type=186, limit=10 | 7 matching, 3 wrong type (6221, 6223, 6224); 5 explicit commission fields, 5 absent |
| Event list type=186, commissionId=498003, year=2026, limit=5 | 5/5 match both requested type and explicit committee ID (507873, 507965, 508023, 511494, 514358) |
| Event detail controls 507873, 507965 | 2/2 native IDs and explicit committee ID sets agree with list |

The type filter is not reliable in the observed documented example: it returned three plenary-type records. Do not equate transport success or filter membership with classification. The five current filtered event controls do not establish completeness, universal filter reliability, meeting occurrence or procedural outcomes. Historical event records with missing commission arrays remain unlinked even when their titles resemble committee names. Multiple explicit commission IDs are allowed; duplicate/invalid IDs, malformed relation types, missing fields and contradictions are distinct evidence states. The code only emits aggregate/identity evidence and source URLs, dates and hashes; it discards other nested detail fields, including personal member/contact data. No raw payload retention or full-source redistribution.

## Release and reuse gate

The publisher open-data page encourages access but does not state a dataset-specific licence in the inspected text. The [general site terms](https://www.pfwb.be/mentions-legales) distinguish debates/recordings from other protected material and request prior permission for other use; electronic documents are not guaranteed authentic relative to official printed parliamentary documents. Scope and interaction with the API and public-sector reuse law are unresolved. Seek written clarification at the published open-data contact (opendata@pfwb.be), including commercial reuse, attribution, update date and redistribution. No production indexing or snapshot promotion pending clarification. This is a conservative release decision, not a legal determination.

Production catalogue search for "Parlement Fédération Wallonie Bruxelles commissions parlementaires" returned unrelated administrative commissions and the Walloon Parliament collection among five results; the sixth searchable term was not ranked. No PFWB committee collection in those five results, not exhaustive absence.

## Integration and next priorities

Run `python3 scripts/audit-pfwb-committees.py --self-test` and `python3 scripts/audit-pfwb-committees.py`. Standard library, fixed official origin, no redirects, strict JSON/UTF-8, per-response byte ceiling, 18-request cap and 15-second per-request timeout. No arbitrary user endpoint. The dedicated workflow is deliberately isolated and branch-scoped; integration owner may fold it into shared research audit once both PFWB PRs are reviewed. Keep #427 directory normalization and #436 detail/event corroboration separate. Verify combined full CI and the frozen 24-tool lock before integration. Next: test committeeId filtering across more periods/types, verify document relationship IDs with the same fail-closed method, and seek reuse/attribution clarification. No inferred legal force, meeting completion, historical membership or public tool additions.
