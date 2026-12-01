# PDF recovery pilot

This is a staging pipeline, not a second official data source. It makes no
changes to the production catalogue, relay, SQL Lab or MCP responses.

## 1. Inventory

    node scripts/snapshot.mjs
    node scripts/audit-pdf-distributions.mjs

The audit writes .cache/pdf-audit.json. It scans the existing merged catalogue
and groups PDF URLs (ignoring fragments), preserving dataset references.
Priorities and alternative-format flags are metadata hints, not proof that the
PDF has unique data. The national snapshot may truncate distribution lists.

Check the publisher's original record, all distributions, document contents,
rights and personal-data risks before choosing a document. Unknown, conflicting
and dataset-level-only licence evidence needs review. Even an explicit open
licence hint is not approval.

## 2. Stage a selected PDF

Download the reviewed document from the official publisher outside this script.
Use a sandboxed, resource-limited environment for untrusted PDFs. The extraction
script takes a local file only; it performs no network requests.

    python -m pip install pdfplumber==0.11.9
    python scripts/extract-pdf-tables.py source.pdf --out .cache/pilot/one \
      --dataset-id example --source-url https://example.org/source.pdf \
      --declared-license "CC BY 4.0"

The output is a manifest with raw table cells, original source URL, source
SHA-256, extractor version, 1-based page and table number and table bounds.
CSV previews are emitted only for rectangular tables without formula-like
cells; raw JSON preserves nulls and text. Pages with no text are listed for
future OCR. It does not guess headers, numeric formats or table joins.

## 3. Review before publishing

Check against the original rendered pages, including all table cells, totals,
units, footnotes, header hierarchy, suppression symbols and missing data.
Reject incomplete or ambiguous tables rather than repairing them silently.
Confirm source rights, attribution, privacy and that no equivalent structured
distribution already exists. Every candidate remains needs_review and
publication_allowed=false. Do not copy unreviewed output into public/.

A future derived-distribution registry must identify Vecture as the extractor,
not the official publisher; retain source dataset ID, exact document hash,
page/table references, review evidence, extraction version and appropriate
licence. Keep reviewed historical versions immutable. Add only reviewed
derived distributions to the existing index/preview/SQL/MCP path.

## Tests and CI

    node --test scripts/test-pdf-audit.mjs
    python -m pip install pdfplumber==0.11.9 reportlab==4.4.9
    python scripts/test-pdf-extraction.py

The PR workflow also attempts a live catalogue snapshot and retains the audit
for seven days. It does not extract publisher PDFs automatically, publish
datasets, run scheduled jobs, or deploy the service.

## Archive-scale OCR and SQL staging

The archive runner supports the official Statbel archive host, with explicit
open-licence metadata required as an acquisition hint. Rights and privacy still
require document-specific review. Other publishers stay in the catalogue audit.
Downloads are size/time bounded, do not follow redirects, and stop after
repeated acquisition failures. Source files are cached locally, not committed.

Install Tesseract (Dutch, French, English), curl, Python 3.12 and pdfplumber:

    python -m pip install pdfplumber==0.11.9
    node scripts/snapshot.mjs
    node scripts/audit-pdf-distributions.mjs --out pdf-audit.json
    python scripts/pdf-archive-batch.py pdf-audit.json --mode pilot --limit 0 --max-pages 1 --out .cache/pilot
    python scripts/build-pdf-query-views.py .cache/pilot/review.sqlite
    python scripts/evaluate-pdf-pilots.py .cache/pilot/review.sqlite --out .cache/pilot

To process the archive on persistent local storage (not the web Worker):

    python scripts/pdf-archive-batch.py pdf-audit.json --mode archive --limit 0 --max-pages 0 --minutes 120 --out .cache/statbel-archive

Re-run the same command against the same directory to resume. Complete
documents and completed pages are skipped; the pending queue and failures
remain visible. Use separate output directories and a fixed --shards N /
--shard I partition if distributing work across machines. Respect publisher
access conditions and avoid high concurrency. Keep the audit snapshot fixed
for a reproducible run. Source cache is version-specific; this pilot does not
automatically refresh cached source documents. Use a new directory for changed
source versions. Resource limits do not guarantee isolation from malicious PDFs;
run in a resource-limited environment without credentials.

Native grids, numeric alignment, persistent gutters, and exact-source-hash
templates produce raw table candidates. The template branch retains a second
OCR pass over cropped columns and original word coordinates. Tables without
resolved headers and all candidate cells remain review-only. Pages with no
table candidate still retain searchable text. No-table-candidate is not proof
that the page contains no table.

Example queries on review.sqlite:

    SELECT url,page,table_no,row_count,column_count,method FROM table_inventory;
    SELECT url,page,row_no,col_no,raw_text,alternative_text FROM candidate_cell_readings;
    SELECT edition,year,goods_1000_t,unresolved_cells
    FROM pilot_inland_navigation WHERE section='total' AND year=2006;

Named pilot views expose matching integer readings only, leaving disputed
values null. Cross-edition common readings are separate review evidence,
not silent replacements. All rows retain publication_allowed=0. The evaluation
compares with provisional manual references, not independently verified truth.

To produce a release candidate after real review, use
release-reviewed-pdf-table.py with an explicit review JSON binding the
source SHA-256, staged table SHA-256, row dispositions, typed columns, units,
reviewer, rights evidence, and explanations of every changed/excluded value.
The exporter rejects incomplete review, changed hashes and unsafe text cells.
It does not publish to the website or MCP.

## Current measured benchmark (2026-11-29)

Four calibrated scanned pages: 13 table candidates, 1,702 cells. 840 positional
reference comparisons: 782 primary matches, 697 cropped matches, 816 either
matches, 665 matching readings of which 663 agree with the provisional
reference. This is calibration, not generalization or verified accuracy.

Held-out coverage run: 24 documents across 12 collections, two sampled pages
each. 24/24 downloaded and sampled, 22/24 with table candidates; 30/48 pages
with candidates, 70 tables, 6,341 cells. No cell-level ground truth was prepared
for the holdout. The sample is purposive and not a statistical estimate for the
whole archive.

Run: https://github.com/vecture-be/belgium-data-desk/actions/runs/46240868478
The audit had 7,528 PDF URLs; 6,763 passed the narrow Statbel acquisition policy.
The remaining 765 need source-specific access and rights decisions. No claim
is made that every document contains numerical tables, that every recovered
table is complete, or that the full archive has been processed.

## Public preview (2026-11-29)

The separate /historical-data/ preview and historical_statistics MCP tool expose
78 selected aggregate observations from four source PDFs: freight weight and
tonne-kilometres for 16 selected years, each with total/domestic scope, and 14
national television-registration totals. They are visually cross-checked against
the rendered source pages by AI-assisted review, not independently human-reviewed.
The dataset is not a wholesale publication of staged OCR or an official Statbel
distribution. It preserves source edition, page, URL, hash, units and caveats.
1987 TV totals and empty-vessel capacity are withheld; the 1978 Limburg discrepancy
is not part of this national-only preview. Contemporary archive catalogue metadata
declares CC BY 4.0; older printed copyright notices may differ. The preview
contains only selected factual aggregate data, not reproduced pages or prose.

The raw review store remains outside public/. The reviewed-table exporter is
still the required path for bulk releases, with explicit rights, privacy,
completeness and cell verification checks. Browser filtering, CSV export and
the MCP tool share query-v1.mjs; the source JSON is versioned. No arbitrary
SQL is executed by the production Worker.

## Property sales series (2026-12-01)

The preview adds `property_sales`: 380 national values for houses, villas,
apartments and building land, 1975–2004 (sales, proceeds, average price, land
area), from six editions of Statbel collection S440.A1. Every value passed three
checks: printed average versus printed totals, agreement across all editions
that print the year, and BEF versus EUR after conversion (24 overlaps). Five
printed rows fail the arithmetic check; three group-years are withheld, not
repaired. Details, misprints and reproduction steps:
research/pdf-pilots/property-sales/README.md.

`scripts/release-property-sales.py --check` runs in the PDF recovery workflow
and fails if the published JSON no longer matches the committed transcription.

## Automatic extraction vs. a verified gold set (2026-12-01)

`scripts/evaluate-autoextract-gold.py` (CI job `autoextract-gold`) runs the generic
pipeline, without templates, on the 8 scanned pages behind the property-sales
release and scores it against the verified transcription (164 rows, 533 cells).

- As is: 0 usable rows. OCR reads the digits, but numeric alignment splits
  "50 131" into two columns, so no row has the right shape.
- With a generic repair (rejoin columns whose anchors are under ~6 character
  widths apart): 113 of 164 rows read, 110 exactly right (97%). 51 rows missed:
  both pages of the 1988 edition (40 rows; ruled layout, gutter method finds 2
  and 0 of 3 tables) and 11 rows dropped inside detected tables.
- Checks on the 113 rows read: 104 correct rows pass; 2 of 3 OCR errors fail
  (average vs totals, printed indices); 1 passes (1984 houses count 56 819 for
  56 810: too small to move the average or the index). 6 correct rows are
  rejected: 3 are the known source misprints, 3 fail the index check only.
- Requiring another edition's independent reading to agree: 51 rows accepted,
  0 wrong. The undetected error had no second edition read (1988 pages failed).

Lesson: structure, not OCR, is the main failure; within-row checks catch most
OCR errors but not small digit slips in a field nothing else depends on;
cross-edition agreement is the strongest automatic check where series overlap.

Since then the repair is part of `aligned_tables` (rule marks such as `|` inside
the grid are also ignored; dashes still reject a row), and the gold job labels
tables by the heading printed above them. Current result: 122 of 164 rows read,
119 exact; one wrong row passes the row checks (the same 1984 slip).
Positional labelling had briefly produced four more: a missed table shifts the
labels, and a mislabelled table is internally consistent, so only cross-edition
comparison catches it.

## One family end to end: S440.A1 property sales (2026-12-01)

`scripts/pdf-family-property-sales.py` (CI jobs `family-extract` x6, `family-merge`;
manual dispatch or `feature/pdf-family*` branches) processes all 67 Dutch and French
editions with no hand transcription: locate the national summary pages (200 dpi OCR
keyword scan), extract with the generic pipeline, name each table from the nearest
printed heading, check each row (average vs totals, printed indices vs base year),
then build a consensus over every PDF that prints the same group and year.
Unanimous agreement of >= 2 PDFs is `accepted`; a value read by >= 3 PDFs and
>= 3x the runner-up is `majority`; anything else is `conflict`, `single` or
`failed_checks`.

Result: 52 of 67 PDFs located (the 1970s editions have no national summary, only
arrondissement tables: a separate layout variant). 2,931 rows parsed in nine
property groups; 387 group-year-currency consensus entries: 368 accepted, 5
majority, 6 single, 8 failed checks (including the two known Statbel misprints).
Against the hand-verified release: all 117 released group-years recovered, 0
mismatches. Each majority case outvoted a single misreading (OCR slip or a
mislabelled table) by 5 to 13 PDFs.

On this basis the five groups not hand-transcribed (commercial and industrial
buildings, industrial land, farmland, pasture) are released with `method:
automatic` and `agreeing_pdfs`: 494 values, 138 of 150 group-years. Outputs:
research/pdf-pilots/property-sales/family-consensus.json and family-report.json.
To refresh, rerun the CI jobs, copy family-consensus.json from the
`family-result` artifact, then run scripts/release-property-sales.py.

## Regional variant: property sales by arrondissement (2026-12-01)

Part A of the same family (tables 1-4 by administrative unit) is processed by
`scripts/pdf-family-regional.py` (CI: `regional-ocr` x20, `regional-parse`) and
released with `scripts/release-property-regional.py`: 1,901 values for 57 areas,
1983 and 1995-2000. Column groups are found by reproducing the released national
series, every value passes the administrative sum identities, and Dutch and French
scans never disagreed when both passed. Details and gaps:
research/pdf-pilots/property-sales-regional/README.md.
