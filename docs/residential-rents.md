# Residential rents in real_estate_prices · 0.10.0

The owner approved extending the existing tool for rents. The server name,
endpoint and 24 tool names stay fixed. Only the property declaration changes
(title including annotation, description with example, optional schema).
Existing callers still receive sales. ChatGPT and Claude may cache 0.9.8,
which advertises sales only. Refresh each listing and inspect tools/list
before relying on rental discovery. Deployment does not imply store approval.
Verify an unchanged sale call and the following rental call through each client.

    {"market":"rent","places":["Zottegem","Leuven","Brussels","City of Brussels","Halle-Vilvoorde"]}

The expected 2025 private medians in EUR/month are 795, 675, 1050, 1000 and 1050.
Rank with market rent, rank_by median_price and optionally within, order,
min_leases and limit. Equal medians share a rank. The 20-lease default is a
display filter, not an FPS Finance publication rule. A separate house or
apartment call needs a municipality and cannot filter private landlords.

## Evidence and refresh

[FPS Finance annual files](https://opendata.fin.belgium.be/download/ATOM/fb6485c0-5ed8-11ee-b9b4-0050569393d1-nl.xml)
are licensed CC BY 4.0. Use the annual technical specifications included
in the archives. The similarly named quarterly edition ending December 31
is not an annual observation. Never average quarterly medians.

Run `python3 scripts/build-rents.py /tmp/rent-cache` with openpyxl in a clean
cache. Review changes in public/rents/sources.json (URLs and SHA-256), source
definitions, geography and national controls before committing new editions.
Annual rows by NIS contain private and all [count, P25, P50, P75, total P50],
legal and mixed counts, then house and apartment medians. Empty counts are
unknown. Total P50 includes reported charges. A difference of medians is not
the typical charge. Use HousingRegistration and TOTAL tenants only.

The last two fields use the separate FPS Finance CC0 workbook 1-3-20, NL_data,
by signature year, matched to current Dutch municipality names only when the
annual code exists. ND means suppressed and NC means no contracts. Municipality
at registration can differ from municipality at signing. Older years omit
retired codes, so rankings describe the eligible current-code subset. Changes
in boundaries, coverage and lease mix can affect trends. Student occupancy,
social status, floor area and property-level yields cannot be inferred.

Run `npm test`. The deployment smoke test checks the national count and Leuven
median through MCP in addition to the pre-existing sale call.

## Seasonality and property comparisons

Build the [quarterly FPS Finance series](https://opendata.fin.belgium.be/download/ATOM/84d5f470-51ca-11eb-8a67-3448ed25ad7c-nl.xml)
with `python3 scripts/build-rent-quarters.py /tmp/rent-cache` after the annual
build. Each file records four CC BY 4.0 edition URLs and SHA-256 hashes.
For each annual NIS the two arrays contain private and all lessors, each
with four [lease count, monthly base rent median] pairs in calendar order.
Blank counts stay unknown. The Brussels region has no provincial substitute.

For example, compare Leuven and Zottegem in 2025. Leuven has a lower annual
median and a higher median in each of Q1, Q2 and Q4. The comparison uses the
same lease definition in both places. No quarter is removed from the annual
statistic or from rankings. Quarter-specific results are unavailable for the
separate signature-year house and apartment workbook.

Flag a Q3 concentration only when counts reconcile with the annual figure,
all four quarters have at least 20 starts and a published median, and Q3 has
a strict majority of starts and a strictly lower median than every other
quarter. Twenty is a display safeguard. It does not imply statistical
significance. Prior years use the same test and end at the requested year.
A missing quarter cannot become evidence of absence. There is no inference of
tenant status, no pooling of quarterly medians and no estimate of rent per m².

Municipal results link to the relevant regional estimator. Two independent
2025 Leuven observations are quoted with their own sources, populations and
units as context. The listing link is for current asking prices only. No
external comparison is included in a calculation or ranking.

## Municipal comparisons, budgets and purchasing power

For an example use `{"market":"rent","places":["Leuven","Zottegem"]}`.
The default result for each requested place includes annualized medians,
three hypothetical monthly take-home budgets (€2,500, €4,000, €5,500) and
matched growth periods. Household income can come from one or several people.
These amounts are examples, independent of fiscal statistics. A rent share
is not a lending or affordability recommendation. Multiply each published
monthly median separately by 12. Charges may omit utilities. Never infer
typical charges from a difference between two medians.

Municipal results compare the same year, landlord group and property series
in all Belgian municipalities sharing a line segment on 1 January 2025.
The geography is fixed even for older years. Percentage changes in the mix
of properties are not controlled for. Point contacts are excluded. Entries
without a usable median or with fewer than 20 reported leases cannot determine
the comparison counts. Counts are unavailable for the dwelling workbook.
Province and region use directly published medians in the combined residential
series only. Brussels has no province. The dwelling workbook gives comparison
prices for houses and apartments without establishing family suitability.

For inflation use the arithmetic mean of 12 monthly national all-items CPI
values (base 2013). For income use unrounded Statbel net taxable income per
resident, by income year. Match both rent endpoints to available benchmark
years, ending at the requested year for CPI and the latest common year for
income. The earliest usable baseline in the preceding five years sets the
length. Exclude known small rent samples and report insufficient evidence
when fewer than two endpoints qualify. Relative change is 100 ×
((rent_end / rent_start) / (benchmark_end / benchmark_start) − 1).
No tax returns are equated with households. No income series is used at
arrondissement level.

To refresh, download the Statbel [2025 statistical sectors](https://statbel.fgov.be/en/open-data/statistical-sectors-2025)
(Lambert 72 shapefile) and [CPI](https://statbel.fgov.be/en/open-data/consumer-price-index-and-health-index)
(all base years ZIP) linked in public/rents/benchmarks.json. Run
`python3 scripts/build-rent-benchmarks.py geo.zip cpi.zip` with pyshp 3.
Review the hashes, boundary vintage, neighbour symmetry and monthly coverage.
Income uses the validated Statbel shards already used by belgian_statistics.
These are Belgium Data Desk calculations using Statbel and FPS Finance data.
