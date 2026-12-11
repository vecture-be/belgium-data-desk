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

Dedicated branch workflow runs both gates; exact-head results pending.
The integration coordinator should move the pipe into the existing PFWB
committee job and add the offline command to npm test, retiring this
dedicated workflow to avoid duplicate live requests. For an in-memory
multi-institution graph, pass bindPfwbReport(report).pfwb into the existing
buildRelationshipIndexFromReports({walloon,pfwb}); no second Walloon replay.
Do not publish or retain raw PFWB content, infer meeting completion, or
activate an edition without source-specific rights clearance. No production,
public MCP, shared workflow, package or catalogue changes.
