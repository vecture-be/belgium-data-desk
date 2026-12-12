# Codex source-native document membership (#489)

Distinct from the private history staging implementations #484/#485. Official publisher [release notes](https://codex.vlaanderen.be/apireleasenotes.aspx) document GET /api/WetgevingDocumentVersie/Artikel/{id} as listing document versions in which a specific article is present. Document structure endpoints may fall back to the latest version when no version is active; do not infer historical membership from a structure query or title match.

First run validates actual list/detail and explicit version-relation shapes. Logs contain only structural field names, collection counts, exact native identifiers and source digests, no legal text or raw publisher bytes. Unknown/incomplete envelopes fail closed. No canonical graph claims until real schema evidence and exact identity agreement are established. No shared wiring, store, registry, release or production edits.
