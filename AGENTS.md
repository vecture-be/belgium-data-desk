# Belgium Data Desk — repository working policy

## Distribution-first public MCP contract (owner decision, 2026-12-06)

The public MCP surface is frozen at 24 tools (server version 0.14.0). Preserve the published ChatGPT and Claude listings and their existing integrations. The exact deployed tool declaration fingerprint, canonicalized by scripts/mcp-contract-drift.mjs, is locked in mcp-public-contract.lock.json. CI rejects changes to names, descriptions, schemas, examples as exposed in descriptions, annotations, and any other declaration metadata, even if the tool count stays constant.

- Improve existing tools internally: correctness, source evidence, coverage, matching, reliability, latency, and validated data access.
- Do not add, remove, rename or materially change a public tool, or change the registry identity or endpoint, without explicit prior owner approval. Do not edit the lock merely to make CI green. An approved contract change requires a documented marketplace impact assessment (including both ChatGPT and Claude), explicit version increase, a reviewed lock update, contract/compatibility tests, deployment and connector-level verification.
- Prefer new datasets and capabilities behind existing contracts where semantically compatible. Do not silently overload a tool with unrelated inputs or promise newly discovered features are available in cached marketplace schemas.
- Distinguish source, deployed endpoint, and marketplace-exposed declarations. A successful deployment is not proof of marketplace approval.
- Keep quality rounds production-oriented: reproduce using real user scenarios, inspect official sources and their definitions, fix root causes, add focused regressions, run CI, merge only when green, verify deployment and retest. Document remaining gaps honestly. Do not manufacture evidence or substitute counts, measures, geographies, versions or time periods.
- Preserve the existing source provenance and distinguish missing from zero. Treat unknown or incomplete coverage as unknown; withhold unsupported totals.

The normal weekly refresh and internal bug fixes do not need a public contract release. See docs/adding-a-tool.md for the exceptional owner-approved release process.
