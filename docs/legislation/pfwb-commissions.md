# PFWB commission metadata research

Claim [#415](https://github.com/vecture-be/belgium-data-desk/issues/415); isolated branch, base legislation/evidence-foundation. No shared files changed.

## Publisher evidence (2026-12-10)

Official [API documentation](https://www.pfwb.be/opendata) documents JSON/CSV commission list and detail, limit, offset and isActive=0/1; commissionId also filters parliamentary documents and events. The linked [active JSON](https://back.pfwb.be/opendata/commission/list?_format=json&isActive=1) was actually retrieved through the browser: nine rows, all with string id, name, is_active "Oui", and nested type list of id/name pairs. Five have type 186, and the others have types 188, 189, 190, 7584 (one each). Do not equate this response count to the number of permanent committees or a complete historic registry. Detail and CSV access were not verified.

The [general legal notice](https://www.pfwb.be/mentions-legales) reserves database and other rights, permits reproduction of debates subject to conditions and requires prior permission for other uses. The API documentation describes open access but did not provide an explicit dataset reuse licence. Applicability of the general terms to this API and commercial redistribution remains unresolved. Contact opendata@pfwb.be for clarification. No raw export, member/contact fields, source texts, or public snapshot are retained or published by this increment.

## Contract

- Fixed source origin, no redirects, strict JSON and UTF-8, per-response byte ceiling, 15-second request timeout, finite page and CI time budgets.
- Identity is source-scoped native commission id, not name or type. Preserve exact string IDs and labels; reject duplicate identities, invalid types, unknown active labels and filter mismatches.
- Two different active page sizes must reach an explicit empty page and match the unpaged before/after normalized records. Short pages are not terminal. Repeated IDs, inconsistent editions and ignored limits fail closed.
- The inactive sample is explicitly bounded, with separate terminal indication. Active/inactive identity overlap fails closed. No inferred mandate periods or membership.
- Report source URL, observed interval, raw hashes, normalized hash, type counts, page counts, and separate coverage/reuse gates. The normalized hash is order-independent for commission rows and type lists; matching content is not proof of an atomic snapshot.
- Offline synthetic regressions use the actual observed list field shape, not an archived publisher export. No new dependency. Run `python3 scripts/test-pfwb-commissions.py` and `python3 scripts/audit-pfwb-commissions.py`. Dedicated CI runs both; inspect the exact-head actual report, not only a green workflow status.

## Integration gates

Pending: actual CI replay of both active page sizes and inactive filters (including possible undocumented behavior); no production promotion. After source confirmation, assess detail identity and documentary references using separate reviewed claims; reconcile dataset-specific rights before a reviewed snapshot, and integrate via #399. Public MCP contract, catalogue and production untouched.
