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
