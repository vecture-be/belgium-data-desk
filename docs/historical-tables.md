# Digitized archive tables in historical_statistics · 0.14.0

The tool answers from every digitized Statbel table on `/historical-data/`: the four original series (`scope`, `metric`) and
18 tables that are queried in plain words (`select`, `area`, `frequency`).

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
  vehicles on the road (from the table by fuel, equal in all 24 shared years to 2004; 2005 differs and is not used), and new
  registrations (from the table by make; not for goods vehicles, which that table counts differently).
- `search_datasets` adds `digitized_answer` when a dated or historical question matches a table and every word is understood,
  and otherwise only names the tool.

**A new digitized table:** add its definition, a few lines in the build script, and a figure to the test. The test fails when a
digitized catalogue record has no queryable table. A new `dataset` value changes the public contract: see `AGENTS.md`.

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
