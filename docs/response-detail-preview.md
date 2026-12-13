# Response detail preview — 12 December 2026

Production MCP contract v0.9.8 remains unchanged. This branch is a release candidate for the 12 December acceptance report (#316). The preview is enabled only on an isolated environment with `MCP_RESPONSE_DETAIL_PREVIEW=1`; do not set it in production before owner approval and marketplace review. Existing 24 names remain identical. With the variable absent, declarations and responses remain unchanged.

Preview exposes `detail: summary | full` (summary default) on electricity_grid, get_dataset, train_punctuality, search_datasets, catalogue_overview and preview_dataset. Full yields the exact existing result. Summary compacts complete energy coverage rows (never missing, conflicting or unknown rows), all-zero known audit blocks, catalogue profile statistics and SQL examples, and redundant station trend rows when an annual aggregate exists. It retains key facts, dates, source/attribution, data quality warnings, links, incomplete observations and original main values. Named omissions are returned; full is available on request. The deep research search/fetch shapes are unchanged. Weather/train/grid descriptions are shortened in preview only; search/fetch explain their compatibility role.

## Release gate

- Run normal CI and public contract lock tests with preview disabled.
- Verify preview tools/list and tools/call against the actual marketplace clients on an isolated endpoint, including explicit full and invalid detail. Check that clients tolerate additive optional input properties and default summary behavior.
- Measure full and summary response bytes and token usage across current, historical, forecast and partial electricity, multiple catalogue sources, station and route modes. Treat measurements as samples, not guaranteed savings.
- Confirm summary retains observed missingness, legal/source caveats, unit evidence and exact dates. Compare with full and source.
- Only after owner approval and marketplace impact review, revise the contract lock through the existing release process. Do not silently rewrite the lock.

## Production opt-in rollout (13 December 2026)

The hosted endpoint https://data.vecture.be/mcp?profile=compact explicitly opts into the candidate contract and defaults to summary. Existing marketplace clients at https://data.vecture.be/mcp continue to see the frozen 0.9.8 contract and full outputs. The registry listing is unchanged. This allows production measurement without forcing a schema or response change on installed clients. The compact profile is not yet a marketplace-approved default. Full mode is available at the same opt-in URL. A partially covered or unreconciled station trend is retained, not collapsed.
