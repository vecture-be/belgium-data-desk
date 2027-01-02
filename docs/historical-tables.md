# Digitized archive tables in historical_statistics · 0.16.0

The tool answers from every digitized Statbel table on `/historical-data/`: the four original series (`scope`, `metric`) and
19 tables that are queried in plain words (`select`, `area`, `frequency`).

- `lib/historical-tables-config.mjs`: one definition per table (dimensions, words in Dutch, French and English, what is assumed
  when a question leaves something out, notes that travel with every answer, catalogue records).
- `scripts/build-historical-answers.mjs` (`npm run build:history`, part of `build:index` and `npm test`): copies the released
  CSV files into small shards in `public/mcp-history/` (generated, not committed). A Worker request has about 10 ms of CPU, the
  CSV files run to 24 MB.
- `lib/historical-tables.mjs`: reads the question, answers, and points searches to the right table.
- `scripts/test-historical-tables.mjs`: compares answers with the released CSV files, read independently.

## Rules

- A word that is not understood stops the answer and lists the choices. A dropped qualifier would return a figure for something else.
- What is assumed is said in the answer. Missing years are listed; missing is not zero.
- Different currencies, units and overlapping tables stay separate series.
- Two national series are completed from a second table, and the build stops if the two ever differ in a shared year:
  vehicles on the road (from the table by fuel, equal in all 28 shared years to 2004; 2005 differs and is not used), and new
  registrations (from the table by make; not for goods vehicles, which that table counts differently).
- `search_datasets` adds `digitized_answer` when a dated or historical question matches a table and every word is understood,
  and otherwise only names the tool.

**A new digitized table:** add its definition, a few lines in the build script, and a figure to the test. The test fails when a
digitized catalogue record has no queryable table. A new `dataset` value changes the public contract: see `AGENTS.md`.

## Marketplace impact of 0.16.0 (contract change approved by the owner on 2027-01-02)

One more `dataset` value, `taxable_income`, with a clause about it in the description of the tool and of `dataset`. Nothing is removed or renamed:
25 tools, same arguments, permissions, hosts, endpoint and registry identity. Existing calls give the same answers. Claude reads the new value from
the endpoint; the ChatGPT listing keeps its reviewed declaration until it is refreshed, and gets the figures through `digitized_answer` in
`search_datasets`.

## Taxable income by municipality, 1969–2004 (2027-01-02)

Series S321.A1, 37 volumes: tax returns, total, average and median income, income per inhabitant and the spread of incomes, for every municipality.
Scripts in `scripts/archive-tables/income/`: `grids.py` finds the tables, `reread.py` reads every cell several times (in CI), `glyphs.py` reads the
digits of the eight computer printouts (1969–1975), `rows.py` and `align.py` put lines and towns together, `prove.py` checks, `release.py` writes
the files, `modern.py` reads the volumes from 2000, `test_income.py` checks the result on its own.

- Returns and income: the municipalities add up to the printed arrondissement, in every arrondissement and year. Known exception: Virton 1975 (old map), 2 returns.
- Average: income divided by returns. Median: interquartile difference divided by the median gives the printed coefficient.
- Income per inhabitant has no proof of its own before 2000. It is published when clearly read and within 5% (for 1975 and 1976 on the new
  map 6%) of what income and population give; not for 1969, where 1 in 30 was wrong in a sample of the scan.
- Check against other data: 584 of 584 comparable municipalities of 1996 equal Statbel's own data in returns and income.
- Check against the scan: 60 random lines of 1969, 1971, 1978, 1985 and 1992 showed no error in returns, income, average or median. All 681 lines where a
  second reading would also have passed were then looked at: three medians were 200 to 400 francs off and four spreads ten times too large. All corrected.
- A division does not prove a figure when both sides shift by a factor of ten together: bound the ratio as well. For small towns it does not prove the last digit.
- Withheld: 17 medians of very small municipalities. Absent: 1970, 1972, 1974 (no municipalities printed), 1998 (no volume), Herstappe 1975 (new map) to 1999.

## Recheck of the later vehicle tables (2027-01-02, no contract change)

The other vehicle tables went through the same recheck: stock 1977–2005, new registrations 1977–2006, makes 1955–2006, second-hand, fuel, age,
engine size and first registration. 13 figures were corrected; the version of the tool does not change.

- Boom and Wijnegem, stock 2000: motorcycles 238 and 283 were 298 and 223, with their totals. Rows and column closed either way.
- Seat, Proton and Subaru, new cars 1996: 379, 4,500 and 4,322 were 6,379, 1,500 and 1,322. Again the column closed either way. 1996 stands in one
  volume only, so the next volume could not contradict it.
- Dilsen-Stokkem, new registrations 1987: the town is printed on two lines and only one was counted (136 instead of 639).

The same day 59 missing rows were added: 34 of the new registrations 1977–1986 and 25 of the stock 1977–1983. Five towns were printed under an
older name (Westmalle, Hekelgem, Glabbeek-Zuurbemde, Gembloux-sur-Orneau, Dilsen) or, in 1981 and 1982, as a last line without a name. Their
figures had been read and used in the column sums, but had no town to go to. For a next table: list the towns that are absent from a year.

Four arrondissements of the stock (Charleroi and Virton 1983, Tielt 1984, Nivelles 1992) had been withheld because their towns did not meet the
printed total. Each had one misread line; read on the scan, all four add up, and 64 rows came in. No arrondissement of the stock contradicts its total now.

Then the five year-tables with the most gaps were completed: stock 1977, 1983 and 1989, and new registrations 1977 and 1987 (363 and 143 town rows,
some of the last in 1978–1982). Every missing row was read on the scan and put against the printed total of its arrondissement. What that taught:

- A row that adds up can still be wrong: Boechout 1977 had been read as 0, 498 and 0 where 31, 408 and 59 are printed. Read the scan, not the sum.
- Two volumes that agree can both be misread: Beyne-Heusay 1989 was published with 283 goods vehicles; it is 289.
- A town that shares its name with its arrondissement has a second line in the summary of the province (Veurne 1977: 414 cars, not 1,775).
- Antwerp's seven former municipalities are still listed apart in the stock of August 1983.
- A small arrondissement can be swallowed by the next one (Mouscron by Soignies, registrations 1977–1982). Count the arrondissements per year: 43 from 1977.

The last 87 missing rows followed the same day (36 of the stock, 51 of the registrations). Both tables are complete from 1977 on: every municipality,
all 43 arrondissements and the country in every year, and every row closed by its arrondissement. The test requires it, so a later change cannot lose a town unseen.

Sums cannot find the errors above. What can: keep each published figure for which other readings, really made by a pass, could replace it with every
sum still closed, and look at those on the scan. In tables with weak scans also look at every figure with little support that has another
one in each of its sums. Jumps between years were checked too; all of them are in the print.

## Correction of vehicle figures (2026-12-24, no contract change)

46 figures of the stock 1953–1976 and 20 of the new registrations 1955–1976 were corrected after a recheck against the scans; the version of
the tool stays 0.14.0. What had gone wrong, for the next table:

- Figures handed to the neighbouring line cancel out in a column. Years without printed row totals rest on columns alone.
- A name over two lines left its figures in a line without a name, and zeros with the town.
- A column can add up while a town is missing from the list, when misreadings of others absorb its figure.
- A table with unread towns has no column proof. A row there can add up with a wrong split: 15 rows, all where under a third of
  the readings supported a figure. Of 1,320 rows with more support, read again as a check, none was wrong.

Lines read by a person are in `scripts/archive-tables/vehicles/read-by-eye.csv` and are put in before the totals are checked.

## Marketplace impact of 0.14.0 (2026-12-24)

`population_movement` now covers 1966–1991 instead of 1971–1987; the years in the description of the tool and of `dataset` changed with it.
The owner asked on 2026-12-24 to do all remaining years of this series. Nothing was removed or renamed: 24 tools, same arguments, values,
permissions, hosts, endpoint and registry identity. Existing calls give the same answers, except for six corrected figures of 1973 and 1976
(births in Amay and Tihange, departures in Antoing, Braffe, Robelmont and Ruette).

## Marketplace impact of 0.13.0 (2026-12-24)

One more `dataset` value, `population_movement`, with a clause about it in the description of the tool and of `dataset`. The owner asked on
2026-12-24 that the tool always also answers from newly digitized tables, and for this table. Nothing was removed or renamed: 24 tools,
same arguments, permissions, hosts, endpoint and registry identity. Existing calls give the same answers. Claude reads the new value from the
endpoint; the ChatGPT listing keeps its reviewed declaration until it is refreshed, and gets the figures through `digitized_answer`.

## Marketplace impact of 0.12.0 (2026-12-24)

One more `dataset` value, `cars_by_first_registration`, and one clause about it in the description of `dataset`. The owner asked on
2026-12-24 that the tool always also answers from newly digitized tables, and for this table. Nothing was removed or renamed: 24 tools,
same arguments, permissions, hosts, endpoint and registry identity. Existing calls give the same answers, except for two corrected rows of
`vehicle_stock` (arrondissements Borgworm 1975 and Virton 1976, which held province totals). Claude reads the new value from the endpoint; the ChatGPT listing keeps
its reviewed declaration until it is refreshed, and gets the figures through `digitized_answer` in `search_datasets`.

## Marketplace impact of 0.11.0 (contract change approved by the owner on 2026-12-24)

| | Effect |
| --- | --- |
| Tool names, count, endpoint, registry identity | Unchanged: 24 tools |
| Existing calls | Still valid: no argument or value was removed, and answers for the four original datasets are the same |
| Changed declaration | `historical_statistics` only: title, description, examples; 16 more `dataset` values; new optional `select` and `frequency`; `area` also takes names |
| Permissions, data sent, hosts | Unchanged: read-only, no outside requests, no new personal data |
| Claude connector | Reads the tool list from the endpoint, so a new conversation can use it after deployment |
| ChatGPT listing | May keep the declaration it reviewed until the app is refreshed or resubmitted. Until then the original arguments keep working, and `digitized_answer` in search results gives figures through the unchanged `search_datasets` |
