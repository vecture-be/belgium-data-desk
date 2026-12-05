# Reviewed structured historical property counts

This first structured query pilot exposes the official Statbel national and district historical property distributions, **not** the PDF-derived historical series. It is an immutable, review-locked snapshot: 1973–2017 for national data and district XLSX; the district ZIP also includes 2018 Q1.

- Source record IDs: `national:NodeID671` and `national:NodeID674`.
- Both source editions are retained, including 129 ZIP-only keys and 2,585 differing district transaction counts.
- Select `edition: xlsx | zip | compare` explicitly. Null means missing, never zero.
- Select one property category, one geographic area, and one period type (annual, half-year or quarter) per query. Do not sum overlapping periods or combine editions.
- The initial measure is `MS_TOTAL_TRANSACTIONS` only. No prices or unrestricted SQL yet.
- `get_dataset` includes the snapshot's per-distribution source hashes, measured coverage and comparison evidence, without replacing the publisher's declared coverage.
- Each area shard stores the XLSX counts and a lossless map of ZIP overrides (including absent values). This is a storage optimization, not a source preference. The full source lock and original normalized CSV hashes make the snapshot reproducible.

## Build and verify

Run `python scripts/normalize-structured-statbel.py --out .cache/structured-property/normalized`, then `python scripts/build-structured-property.py --normalized .cache/structured-property/normalized --out .cache/structured-property/snapshot`. Compare the result byte-for-byte with `public/structured-data/property-counts`. A changed upstream hash is a review gate: do not update the lock automatically. Production does not depend on upstream downloads. The normal offline CI verifies all shard hashes, all source record counts and the exact cross-edition difference counts.

The original structured sources are attributed to Statbel (CC BY according to the catalogue). Source review run: https://github.com/vecture-be/belgium-data-desk/actions/runs/47524131882.
