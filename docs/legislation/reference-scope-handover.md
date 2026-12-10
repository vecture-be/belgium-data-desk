# Reference scope — parallel research handover (2026-12-10)

Reconciled on foundation 920dc15f8d4ba9fd62d6d5450e811d9d2abc7d49. Concurrent rounds added federal/Codex probes, publisher edition brackets and legislature/session filters. This change preserves them and only adds source-type filtering, original reference multiplicity, canonical group diagnostics and separation of bounded-result truncation from definite replay failure.

Observed foundation audit [48649663996](https://github.com/vecture-be/belgium-data-desk/actions/runs/48649663996), Walloon job 149521299300: 74 ambiguous publications in four groups, largest 37; legislature/session scope resolved zero, all 74 still ambiguous, zero missing scope. Do not equate the 74 with distinct references or assume document identity. New diagnostics record bounded reference labels, distinct source types, document URLs and numbers (counts only), and incremental source-type resolution. No invented dossier links, no raw legal text. Six focused isolate checks passed against the reconciled index; full Node suite and live audit pending for this branch.

Production recheck: catalogue_overview 23,057 records; Vlaamse Codex wetgeving and parlementaire documenten Kamer partial_matches_only; Parlement de Wallonie publications exact_title. Main CI/deploy observed successful at b0ed190e. No public contract or deployment changes.

Federal/Codex source audit job 149521299686 obtained actual Chamber XML, including source vote type 00 / IN BESPREKING / EN DISCUSSION, and Codex version-list shapes (4,1,1 list items for the three probed articles). The logged versions/details arrays were empty; the parser must inspect ResultatenLijst before claiming version detail retrieval. This is separate active work; no current legal status or completeness inference.

Next: inspect PR CI and live audit, reconcile group counts and investigate largest groups using official IDs/URLs. Source-type resolution may be zero; no assumption. If source references are non-identifying placeholders, mark them as such only on reviewed evidence, preserve native IDs. Coordinate integration with #399 and edition work; no public contract change without approval.
