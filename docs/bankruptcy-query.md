# Reviewed monthly bankruptcy query

Statbel's official current XLSX and ZIP editions agree on all 205,522 fact keys and five measures. The full aggregation covers 333,212 month × geography × NACE-section keys, 263 reference months (2005-01 through 2026-11), and 621 geography identifiers (Belgium, 3 regions, 10 provinces, 43 districts and 564 municipality codes represented in the source).

The publication gate checks 13 independent national counts in the November 2026 be.STAT table, and the snapshot tests additionally check all 39 regional counts from that view. Original July and September press releases (689 and 1,063) are retained as prior vintages, not treated as contradictions with revised values (692 and 1,100). Statbel revises the previous three months at each monthly release. The source lock pins both distribution hashes and the exact aggregate artifact. These files are a reviewed snapshot, not a live feed.

Query `bankruptcy_statistics` with one geography level, a five-digit REFNIS code, one NACE Rev.2 section or ALL, and a month range. Worker figures are those associated with bankruptcies in the source, not a measure of unemployment. The source reports positive bankruptcy facts; missing combinations are not imputed as zero. Geography codes are as supplied, not harmonized to historic municipal boundaries. Do not mix geography levels, add ALL to its constituent sections, or interpret bankruptcy counts as all enterprise closures.

Each area payload contains sorted integer records (month index since 2005-01, sector index, five measures). gzip/base64 is a storage optimization: the runtime bounds compressed and expanded bytes, verifies SHA-256, validates count identities and rejects invalid records. Offline tests reconstruct every aggregate byte-for-byte, check all 52 independent anchors and exercise missing and malformed inputs.

## Reproduce

Run the reviewed-bankruptcy-snapshot workflow or:
```sh
python scripts/reconcile-bankruptcy-facts.py --out .cache/bankruptcy/facts
python scripts/build-bankruptcy-snapshot.py --source .cache/bankruptcy/facts --out .cache/bankruptcy/snapshot
diff -rq public/structured-data/bankruptcy .cache/bankruptcy/snapshot
node scripts/test-bankruptcy-snapshot.mjs
```
A new upstream release requires independent current be.STAT anchors, a reviewed updated source lock and explicit snapshot release. No automatic substitution. Production does not download the 145 MB text member or parse the spreadsheet at query time.
