# Statbel property sales by region, province and arrondissement

Status: released in the source-checked preview as `property_sales_regional`
(public/historical-data/observations-regional-v1.json, MCP `historical_statistics`
with `area` = NIS code). Fully automatic: no hand transcription.

Source: part A of every Dutch and French edition of Statbel collection S440.A1
(tables 1-4: public and private sales of buildings and of land, by arrondissement,
province, region and Belgium).

## Pipeline

1. `scripts/pdf-family-regional.py ocr` (CI job `regional-ocr`, 20 shards): find
   the table pages and store every OCR word with coordinates.
2. `scripts/pdf-family-regional.py parse` (CI job `regional-parse`, or locally):
   rebuild rows and columns from the words. Thousands groups are rejoined when the
   gap is under 1.6 digit widths (measured: 0.6-1.5 inside numbers, >= 4.3 between
   columns). Sparse spurious columns are dropped. Continuation pages without row
   labels are aligned to the labelled page by vertical position (fitted offset).
   Labels map to NIS units, including the bare upper-case names used before 1995.
3. Column groups are identified by numbers, not headings (heading OCR is unreliable):
   the Belgium totals of a public and a private group (two each for villas:
   herenhuizen + villa's) must reproduce the released national series, counts
   exactly and proceeds/area to rounding. Exactly one combination must fit.
4. Every value must pass the administrative sum identities it takes part in
   (arrondissements -> province -> region -> Belgium; Brabant arrondissements before
   1995), counts exact, proceeds and area within 0.5 per rounded figure. The NL and
   FR editions are separate scans; a value is `agreed` when both pass and agree,
   `checked` when one passes and no passing edition disagrees.
5. `scripts/release-property-regional.py` writes the public file (`--check` in CI).

## Result (2026-12-01)

1,901 values, 57 areas (43 arrondissements, provinces incl. Brabant before 1995,
3 regions), years 1983 and 1995-2000: 1,031 agreed, 870 checked, 0 conflicts
between passing NL and FR readings. Hand spot checks on the 1995 scans (Gent,
Aalst, Oost-Vlaanderen; sales and proceeds) all match.

Anchored group-years: houses 1983, 1995-2000; villas 1983, 1995-1998; apartments
1983, 1995-1999; building land 1995-1999. Within those, units whose rows were
illegible or failed a sum are withheld (see regional-candidates.json, status
`unchecked`).

## Known gaps

- 1972-1994 except 1983: the bold total rows (Belgium, regions, provinces) are
  poorly legible in the scans, so the national anchor and the province sums
  cannot be read. 1985 building land also misses the national count by 596
  parcels, unexplained. Needs a better reading of bold rows (higher-resolution
  OCR of those lines) or a hand-read anchor per year.
- 2001-2004: the text-layer editions use a different layout (one block per unit
  with count / total / average rows, blanks instead of dashes). Not parsed yet.
- Part B (per municipality) is not processed.
- Averages are not published: the tables print totals only.

## Geographic identity correction (2026-12-05)

A comparison with Statbel's independent structured district file
(`national:NodeID674`, workflow run
https://github.com/vecture-be/belgium-data-desk/actions/runs/47522223592)
exposed a transposition of two REFNIS codes in the extraction mapping:
63000 is Verviers and 64000 is Waremme/Borgworm, not the reverse.
The same numerical values reconciled after exchanging their identifiers
(e.g. 1995 house sales: Verviers 1,462, Waremme 539). Provincial totals
could not detect this error because both belong to the same province.

Release 2026-12-05.1 corrects the lookup, 46 staged candidate identities
and 54 published observation identifiers, retaining the numerical readings
and source evidence. No other discrepancies were substituted from the
retrospective structured series. Official identity reference:
https://statbel.fgov.be/nl/open-data/refnis-code-0 and
https://walstat.iweps.be/walstat-fiche-entite.php?entite_id=63000.


## Recovered count-level evidence (2026-12-14)

The original regional-result artifact (run 46664084038, artifact 15499446880)
retains 2,161 individual OCR readings, including withheld numeric values and
source pages. Reconciled against the verified structured-property artifact
15935665178 (run 47526051566, snapshot 2026-12-05.1), with all 43 district
shard SHA-256 digests verified and the documented 63000/64000 correction applied.

Of 252 comparable withheld district/category/year keys (annual houses,
apartments and building land): 64 have Dutch and French readings of the same annual publication matching
both structured editions (separate OCR inputs, not independent statistical sources), 138 have one numeric PDF reading matching both,
44 have no numeric PDF reading, 6 disagree. These are counts only, from
column groups selected against the national anchor. The original sum
identity release gate remains unchanged; do not infer that proceeds or
area have been verified or that later editions have identical definitions.

`public/historical-data/regional-count-evidence-v1.json` retains all 252
keys and the original source-page references (including unreadable readings
and disagreements). `scripts/recover-regional-count-evidence.py` reproduces
the asset from the two original ZIPs, verifies the source hashes, and the
normal historical-data regression test rechecks every row against the
reviewed structured shards. MCP `historical_statistics` exposes the evidence
under reconciliation, not as newly released PDF rows.


## Durable raw-reading audit (2026-12-14)

The original December 1 raw readings are preserved byte-for-byte after gzip
decompression in `archive/regional-readings-2026-12-01.json.gz`. Verify with
`gzip -dc ... | sha256sum`: the expected SHA-256 is
`713eb19ae2a86d7f519a9fbc6bb1a6443476286baacc2dfc48cffafd09dd0524`.
The original workflow artifact expires on December 31, 2026; this archive
does not depend on its retention period.

`scripts/audit-regional-reading-offsets.py` independently reconciles every
comparable district-level original reading with the pinned structured snapshot.
It compares readings, not unique observations, and includes villas separately
because their historical category definitions need additional reconciliation.
Seven non-villa readings have a +5 offset (four apartments, three building
land). All seven failed or lacked the required hierarchy checks and none
of those erroneous readings entered the release. The other 19 +5 offsets
belong to villas, which have a broad all-positive discrepancy distribution
(+1 to +52; 71 mismatches passed hierarchy checks). A category-definition
difference (historical herenhuizen + villa's versus the structured villa
category) is plausible and requires a separate comparability audit, not OCR
correction. Two hierarchy-passing house-count mismatches also remain vintage
discrepancies, with cause unproven.

The 12 archived component traces support three decisions without using the
structured data: Borgworm 1998, Veurne 1996 and Bastogne 1997 have complete
French readings that pass the hierarchy and identical private-sale groups
to the rejected Dutch readings. Bastogne differs in a single public count
cell; Borgworm and Veurne differ in several public-group cells, so use the
whole passing edition, never a splice. The later structured totals confirm
these three decisions only afterwards. Ieper 1998, Oudenaarde 1999, Borgworm
1999 and Philippeville 1998 remain unresolved. Oudenaarde is consistent
with 3/8 confusion, but the missing correction is not established by the
PDF evidence. For future sparse public-sale columns, flag suspect 5/8
tokens in mostly-zero columns for visual review when no passing counterpart
exists. Never infer a corrected count from the structured total. No
automatic offset correction or release promotion is authorized by this audit.
