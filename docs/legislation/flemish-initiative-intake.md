# Flemish initiative corpus intake (#480)

Private, resumable source-specific intake, not a public tool or a replacement for #440/#477. Uses the integrated fixed-origin API transport and initiative normalizer. Initial controls are existing independently reviewed native IDs. Additional IDs must come from publisher-declared references or an operator-reviewed source listing; do not enumerate integer ranges. No verified collection pagination or complete historical coverage yet.

```sh
umask 077
python3 scripts/ingest-flemish-initiatives.py /private/legislation/flemish --initial-controls --limit 20
python3 scripts/ingest-flemish-initiatives.py /private/legislation/flemish --limit 20
python3 scripts/ingest-flemish-initiatives.py /private/legislation/flemish --refresh 558769 --limit 10
python3 scripts/ingest-flemish-initiatives.py /private/legislation/flemish --verify
```

Each immutable batch binds the prior batch digest, exact source URL and response digest, observation time, normalized content digest, scope and publisher attribution. Repeated observations of the same normalized version are separate from changed metadata versions. Observation dates are not legal effective dates or source release dates. No raw publisher bytes, linked documents, contacts, member arrays, or arbitrary nested fields are retained. The official title is retained as necessary descriptive metadata; private storage only, review privacy before export. Source-declared relation targets are not independently corroborated graph edges. All output is inactive, partial metadata.

Rights: #478 identifies the offered webservice initiative metadata licence, attribution, release date if available and no endorsement; excludes linked files and unnecessary personal data. Do not copy the spool to the public repository. Source release date is not established by this adapter. On 401/403/429 stop further requests, preserve completed observations, and do not bypass restrictions. Resume only once access is permitted. A failed refresh never overwrites an earlier observation. Temporary interrupted files are ignored; replay validates the hash chain, exact identity and normalized digest. Local POSIX directory must be private; retain a trusted head digest externally to detect truncation of the final batch.

Handover: portable batch payloads for integration owner #399 and shared storage owners #440/#477. They must map to canonical manifest and graph, preserve source observation/normalized version distinction, review policy scope and verify provenance. No shared schema/registry/production changes. Dedicated CI exercises real API intake and a separate process reopen on an ephemeral runner; no artifact upload or live D1 mutation. A runner success does not establish durable remote storage. For scale, introduce documented collection pagination and bounded retry scheduling once the actual contract is verified.
