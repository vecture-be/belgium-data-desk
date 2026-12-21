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
