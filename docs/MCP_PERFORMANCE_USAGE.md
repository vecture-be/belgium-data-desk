# MCP performance, resilience and trustworthy usage

## Production diagnostics

Cloudflare Worker invocation metrics measure **CPU time**; MCP_USAGE Analytics Engine's
`double1` measures **elapsed time**, including network waits. Never confuse them.

`MCP_DIAGNOSTICS_SAMPLE_RATE` (configured to `0.1`) logs one in ten
`tools/call` invocations to Worker observability as `bdd.mcp.tool`.
Every sampled log carries only the tool name, tool status, elapsed time,
asset-read count, cache-hit count, and measured time spent parsing/freezing
index JSON. No query strings, IP addresses, dataset IDs, client headers,
tokens or conversation content are logged by this diagnostic.

In Cloudflare **Workers → Observability → Logs**, filter the service
`belgium-data-desk` and message `bdd.mcp.tool`. Correlate the diagnostic
message to its enclosing invocation by the Cloudflare request ID. Group
`$workers.cpuTimeMs` by tool name on the *same invocation* and compare
p50, p95 and p99 with the 10 ms Workers Free budget. Distinguish
`asset_reads > 0` (cold) from `asset_reads = 0` (warm). Do not use
the elapsed duration in `MCP_USAGE` as if it were CPU.

Do not change ranking or remove caching unless cold/warm CPU measurements
actually identify a bottleneck. The production shared shard cache remains
bounded (12 MiB of serialized JSON), and the 30-read request budget remains.

## Reproducible CPU benchmark

Run `npm run bench:mcp` to compare isolated (cold module cache) and warmed
MCP search requests against a synthetic 4,000-record catalogue with no network.
The output reports Node process CPU and elapsed time, median/p95 and asset
fetch counts. Set `BDD_BENCH_RECORDS=10000` to stress more records (maximum
23,000). Results are **not** Cloudflare CPU measurements and are not a
benchmark of real search relevance. Never establish hard pass/fail CPU limits
from CI runners alone.

## Identify your own tests, without user tracking

`MCP_USAGE` now includes `blob6 = self_test | unclassified`.
Only requests carrying a valid, short-lived HMAC-SHA256 proof are
marked `self_test`. A test runner signs `timestamp + "\\n" + raw_json_body`
and sends `x-bdd-test-timestamp` (UTC Unix seconds) and
`x-bdd-test-signature` (hex). The server checks the signature and a
two-minute freshness window against `MCP_TEST_TOKEN`; the secret itself
**is never sent in any request header**. The secret must have at least 24
characters and must be configured with `wrangler secret put MCP_TEST_TOKEN`;
it is never committed to the repository. With no configured secret or no
valid proof, events remain `unclassified` — **not** proven external
users. No historic traffic is reclassified.

To tag authenticated production smoke tests:

```sh
BDD_TEST_TOKEN="<the same secret stored in the Worker>" node scripts/smoke-mcp.mjs https://data.vecture.be
```

The script sends the test header but does not print its value. Use a
dedicated secret; do not reuse a general API key. Never report raw
`initialize` counts as unique users: retries, probes, scripts and clients
can initialize repeatedly. Classifying tests does not authenticate or
identify external users.

An example trend query against Analytics Engine:

```sql
SELECT toDate(timestamp) AS day, blob6 AS traffic_class,
       blob1 AS method, COUNT() AS events
FROM belgium_data_desk_mcp_usage
WHERE timestamp > NOW() - INTERVAL '14' DAY
GROUP BY day, traffic_class, method
ORDER BY day, traffic_class, method
FORMAT JSON
```

## River levels and partial answers

`river_levels` now gives essential gauge/history requests an 8-second
upstream timeout and optional forecast, status and historical-statistics
requests a 4-second timeout. This bounds waiting on unresponsive public
services and preserves their provenance. Failure to load measured history,
status or long-term statistics is explicitly reported as an incomplete
answer (`search.details_not_answering`); absent official status must never
be interpreted as normal. The existing forecast-partial and missing-provider
behavior is preserved.

The source still supplies time-stamped provisional measurements only, not
property-level flood safety. **No unlabelled stale measurements or invented
forecasts are served as a fallback.** Run `npm test`, especially
`scripts/test-rivers-weather.mjs`, before deploying. After deployment,
check upstream error and p95 latency by tool, and revert the lower timeouts
if legitimate upstream responses are systematically being abandoned.

## Tool response size (not model token consumption)

The fourth numeric field in `MCP_USAGE` (`double4`) records the UTF-8 byte
length of the textual MCP result content, counting the already-serialized text
representation once. It excludes the duplicate structuredContent object,
JSON-RPC envelope, tool declarations, user input, conversation context and model
output. It measures successful and returned-error payloads; earlier events and
non-tool events have no size observation (zero). It adds no query/record
logging and no response schema fields. The existing diagnostic sample and
Cloudflare CPU monitoring remain separate.

Example weighted mean by tool (Analytics Engine may sample rows):

```sql
SELECT blob2 AS tool, blob4 AS status,
       SUM(_sample_interval) AS observed_calls,
       SUM(double4 * _sample_interval) / SUM(_sample_interval) AS avg_text_bytes
FROM belgium_data_desk_mcp_usage
WHERE timestamp > NOW() - INTERVAL '7' DAY
  AND blob1 = 'tools/call' AND double4 > 0
  AND blob6 = 'unclassified'
GROUP BY tool, status
ORDER BY avg_text_bytes DESC
FORMAT JSON
```

Unclassified traffic is not proven external usage. Compare distributions over
time and representative fixtures; do not treat changing query mix as a response
size regression. Hosts differ in their handling of text/structuredContent;
actual model token use and plan limits are not observable from these metrics.
See [response efficiency](response-efficiency.md) for measured before/after
examples and the compatibility policy.

## Where answers are computed

Tool calls and the website's `/api/` answers run in `AnswerDesk`, a pool of four Durable Objects near the
publishers (`lib/answer-desk.mjs`), because a Durable Object request may use far more CPU time than a Worker
request. The Worker keeps pages, files, handshakes and `tools/list`. The response header `x-bdd-ran-in: desk`
shows that an object answered; without it, the Worker answered itself. That happens when the binding is absent,
the object fails, or the daily allowance is used up, and is logged as `bdd.answer_desk`.

The per-minute limits count per Cloudflare location, so callers from different continents now share them.
Prepared data stays the first choice: parse in the weekly build, not in a request.
