# Statbel property sales, 1975–2004: national series

Status: released in the source-checked preview (`property_sales` in
`public/historical-data/observations-v1.json`, MCP `historical_statistics`).

Source: Statbel (earlier NIS/INS), *Financiële statistieken: Verkopen van onroerende
goederen*, archive collection S440.A1, Dutch editions. Each edition opens with a
national summary of selected property groups since 1975. Catalogue distributions
declare CC BY 4.0 (https://statbel.fgov.be/en/cc-40).

| Edition | Catalogue ID | PDF pages | Years printed | How read |
|---|---|---|---|---|
| 1985 | national:Q13575#ID | 8, 9 | 1975–1985 | rendered scan, transcribed |
| 1988 | national:Q13578#ID | 10, 11 | 1975, 1980–1988 | rendered scan, transcribed |
| 1995 | national:Q13585#ID | 8, 9 | 1975, 1987–1995 | rendered scan, transcribed |
| 1998 | national:Q13588#ID | 8, 9 | 1975, 1990–1998 | rendered scan, transcribed |
| 2001 | national:Q13591#ID | 14, 16 | 1975, 1981, 1991, 1996, 1999–2001 (euro) | text layer, `extract-property-sales-text.py` |
| 2004 | national:Q13594#ID | 14, 16 | 1975, 1984, 1994, 1999, 2002–2004 (euro) | text layer, `extract-property-sales-text.py` |

SHA-256 of each PDF is in `scripts/release-property-sales.py` and on every source entry.

Groups: houses (*woonhuizen n.e.g.*), villas (*herenhuizen en villa's*), apartments,
building land (*bouwgronden*). Fields: number sold, proceeds, average price, and
area for building land. Printed index columns are derived and were not transcribed.

## Files

- `scan-transcription.csv`: 164 rows transcribed from 200–300 dpi renders of the
  four scanned editions, exactly as printed, including known misprints.
- `text-layer-observations.csv`: 56 rows read from the text layer of the 2001 and
  2004 editions, bound to the PDF hash.
- `validation.json`: output of the checks below.

## Checks (scripts/release-property-sales.py)

1. **Arithmetic.** The printed average must follow from the printed proceeds and
   count (or area), allowing for rounding of the printed totals. Euro averages
   get one cent of extra tolerance (2001 building land misses by 0.0001 €/m²,
   probably because Statbel computed in francs and converted).
2. **Editions.** Every edition that prints a year must agree on all four fields.
3. **Currency.** Where a year is printed in francs and in euro, euro × 40.3399
   must equal francs (24 checks, all pass).

Result: 220 printed rows, 0 edition disagreements, 0 currency failures, 5
arithmetic failures. 380 values released; three group-years withheld.

| Group-year | Edition(s) | Printed average | Totals give | Decision |
|---|---|---|---|---|
| houses 1988 | 1988 | 1 445 kBEF | 1 538 | Misprint (repeats 1987). 1995 edition prints 1 538 consistently; that row is used. |
| houses 1992 | 1995, 1998 | 2 188 kBEF | 2 118 | Withheld. Printed price index 279 also implies ~2 118; probable misprint copied into the later edition. |
| houses 1989 | 1995 | 1 706 kBEF | 1 709 | Withheld. Small, unexplained. |
| building land 1986 | 1988 | 725 F/m² | 696 | Withheld. Printed average and its index agree with each other, not with the totals. |

None of these were corrected. Re-reading the scans at 300 dpi confirmed the
transcription. A Statbel time series or a later revision may resolve them.

## Limitations

- Values are as printed in each edition, not later Statbel revisions. 1986 and
  1997–1998 appear in one edition each.
- Average prices are nominal and depend on the mix of properties sold. They are
  not a quality-adjusted price index.
- Francs until 1998, euro from 1999, never mixed within a metric.
- Transcription and checks by AI-assisted review; no independent human review.
  The arithmetic and cross-edition checks would catch most single-digit
  misreadings of totals, but not a misread count that happens to match a
  misread average.
- Regional and arrondissement tables in the same editions are not yet digitized.

## Reproduce

    python -m pip install pdfplumber==0.11.9
    python scripts/extract-property-sales-text.py 2001=<2001.pdf> 2004=<2004.pdf> \
      --out research/pdf-pilots/property-sales/text-layer-observations.csv
    python scripts/release-property-sales.py          # writes preview JSON and validation.json
    python scripts/release-property-sales.py --check  # CI: fails if outputs are stale

## Automatic groups (family run, 2026-12-01)

Commercial buildings, industrial buildings, industrial land, farmland and pasture
were not transcribed by hand. They come from the automatic family run over all 67
NL/FR editions (`scripts/pdf-family-property-sales.py`, see docs/PDF-RECOVERY.md).
A value is released only if every reading passes the row checks and at least two
independent PDFs read it identically, or a clear majority (>= 3 PDFs, >= 3x the
runner-up) outvotes a misreading. 494 values, 138 of 150 group-years; rows carry
`method: automatic` and `agreeing_pdfs`. The same procedure reproduced all 117
hand-verified group-years of the other four groups with no mismatch.
Withheld: commercial buildings 1990, farmland 1995–1996, pasture 1994 (row checks
fail in every reading); industrial land 1979 and 1985, pasture 1995 (one PDF
only). Not read at all: industrial buildings 1979, industrial land 1980 and
1988–1990 (tables not detected or rows dropped on the pages that print them).
