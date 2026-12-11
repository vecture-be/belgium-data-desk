# PFWB actual committee-event graph binding (#461)

Research only, base b684798 (six green workflows). Reuses the existing
Python committee/event audit and canonical JS relationship index; no extra
fetcher, corpus or graph engine. Existing #442 graph semantics are unchanged.
The bridge validates the exact filtered list locator, source SHA-256 and
observation timestamps, event identities, row counts, field states and exact
detail controls. It attaches observation-specific provenance and verifies both
directions of every explicit edge, default withholding and institution scope.
Only aggregate output is emitted. Source coverage and reuse remain unverified.

## Real baseline

Foundation PFWB run 48720624875, job 149765869467: five events in the
committee-filtered list, all five explicitly declare committee 498003.
Two detail controls (507873 and 507965) independently matched identity and
the explicit committee relation set. The other three have no detail control;
they must remain unresolved, not positive or absent. Filtered list SHA-256
c384d3ff64a6a1bbcd7d47572ce7829c2186bed16673129bc199efa18a42a793.
These are observed source audit facts, not a new successful graph replay.
A changed live sample is allowed; reconciliation follows its actual counts.

## Execution

```sh
node scripts/test-pfwb-relationship-binding.mjs
set -o pipefail
python3 scripts/audit-pfwb-committees.py | node scripts/check-pfwb-relationship-binding.mjs
```

Dedicated branch workflow runs both gates; two exact code-head runs passed (see below).
The integration coordinator should move the pipe into the existing PFWB
committee job and add the offline command to npm test, retiring this
dedicated workflow to avoid duplicate live requests. For an in-memory
multi-institution graph, pass bindPfwbReport(report).pfwb into the existing
buildRelationshipIndexFromReports({walloon,pfwb}); no second Walloon replay.
Do not publish or retain raw PFWB content, infer meeting completion, or
activate an edition without source-specific rights clearance. No production,
public MCP, shared workflow, package or catalogue changes.

## Verified implementation and second-round results — 2026-12-11

- Code head `f9ad4e7a2487df0a7fe663d109dfe2f649390abb`: [binding run 48731676099](https://github.com/vecture-be/belgium-data-desk/actions/runs/48731676099) and [full CI 48731675888](https://github.com/vecture-be/belgium-data-desk/actions/runs/48731675888) succeeded. 22 offline tests passed; the live publisher pipe produced six nodes, five distinct edges, five observations, two corroborated and three unresolved relationships, and zero contradictions/conflicts. Both directions replayed all five; ordinary test job verified the frozen 24-tool digest.
- Second code head `f75f23cd29f200a79e573398aa846fd08bfba549`: [binding run 48731820883](https://github.com/vecture-be/belgium-data-desk/actions/runs/48731820883) and [full CI 48731820794](https://github.com/vecture-be/belgium-data-desk/actions/runs/48731820794) succeeded. All 24 tests passed, including a synthetic combined PFWB/Walloon graph with identical numeric native event IDs, isolated institutional traversal, exact source roles and detail-digest-sensitive observation IDs. A second actual publisher replay returned the same aggregate counts. No claim of live combined-corpus replay or comprehensive PFWB coverage.
- PR #466, compared with foundation b684798, adds only the four owned files. No shared wiring, MCP contract, production, or rights changes. Coordinator should replace the existing PFWB live audit command with the pipe and wire offline tests, then remove the branch-only workflow. No public release.
