import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { handleMcp } from "../mcp-server.mjs";
import { checkAnswer } from "../lib/tool-contract.mjs";

const env = {
  ASSETS: {
    fetch: async (req) =>
      new Response(
        readFileSync(
          new URL("../public" + new URL(req.url).pathname, import.meta.url),
        ),
      ),
  },
};
async function call(args, fail = false) {
  const body = JSON.stringify({
    jsonrpc: "2.0",
    id: 1,
    method: "tools/call",
    params: { name: "real_estate_prices", arguments: args },
  });
  const { result } = await (
    await handleMcp(
      new Request("https://desk.example/mcp", { method: "POST", body }),
      env,
      { dov: { fetchImpl: async () => assert.fail("unexpected upstream fetch") } },
    )
  ).json();
  assert.equal(
    !!result.isError,
    fail,
    JSON.stringify(result.content).slice(0, 200),
  );
  if (fail) return;
  assert.deepEqual(checkAnswer(result.structuredContent), []);
  return result.structuredContent;
}
const rent = (args = {}, fail) => call({ market: "rent", ...args }, fail);
const sale = { places: ["Zottegem"], year: 2025 };
assert.deepEqual(await call(sale), await call({ ...sale, market: "sale" }));
await call({ landlord: "private" }, true);
const [be] = (await rent()).places;
assert.deepEqual(
  [
    be.leases,
    be.p25_eur,
    be.median_eur,
    be.p75_eur,
    be.median_including_reported_charges_eur,
  ],
  [151635, 700, 850, 1050, 900],
);
assert.deepEqual(
  [
    be.comparison.all.leases,
    be.comparison.all.median_eur,
    be.comparison.legal_person_leases,
    be.comparison.mixed_leases,
  ],
  [230278, 800, 76877, 1766],
);
assert.equal(be.trend.length, 10);
const cities = await rent({
  places: [
    "Zottegem",
    "Gand",
    "Leuven",
    "Brussels",
    "City of Brussels",
    "Halle-Vilvoorde",
  ],
});
assert.deepEqual(
  cities.places.map((p) => p.median_eur),
  [795, 815, 675, 1050, 1000, 1050],
);
assert.equal(cities.places[3].trend[0].median_eur, 720);
assert.match(cities.key_facts.join(" "), /student rooms/);
assert.equal(
  (await rent({ places: ["Ghent"], landlord: "all" })).places[0].median_eur,
  700,
);
assert.equal(
  (await rent({ places: ["Zottegem"], type: "apartment" })).places[0]
    .median_eur,
  713,
);
assert.equal(
  (await rent({ places: ["23009"], type: "house" })).places[0].status,
  "suppressed",
);
assert.equal(
  (await rent({ places: ["Herstappe"] })).places[0].median_eur,
  undefined,
);
assert.equal(
  (await rent({ places: ["Hasselt"], year: 2024 })).places[0].status,
  "unavailable",
);
const top = await rent({ rank_by: "median_price", limit: 4 });
assert.equal(top.municipalities_compared, 547);
assert.deepEqual(
  top.ranking.map((r) => [r.rank, r.median_eur]),
  [
    [1, 1555],
    [2, 1500],
    [3, 1462.5],
    [4, 1450],
  ],
);
assert.equal(top.cutoff_ties_not_shown, 1);
for (const args of [
  { year: 2015 },
  { year: 2026 },
  { type: "house", landlord: "private" },
  { type: "h4" },
  { type: "apartment" },
  { min_sales: 20 },
  { landlord: "corporate" },
  { year: 2016, type: "house", places: ["Gent"] },
])
  await rent(args, true);
for (let year = 2016; year <= 2025; year++) {
  const t = JSON.parse(
    readFileSync(new URL("../public/rents/" + year + ".json", import.meta.url)),
  );
  for (const [privateRow, all] of Object.values(t)) {
    assert.ok((privateRow[0] ?? 0) <= (all[0] ?? 0));
    for (const [n, a, b, c] of [privateRow, all])
      if (b !== null) assert.ok(n > 0 && a <= b && b <= c);
  }
  for (const landlord of ["private", "all"]) {
    const rank = await rent({
      year,
      landlord,
      rank_by: "median_price",
      limit: 25,
      order: "lowest",
    });
    assert.equal(
      rank.excluded_low_count +
        rank.excluded_unavailable +
        rank.municipalities_compared,
      565,
    );
    assert.ok(
      rank.ranking.every(
        (r, i) =>
          r.leases >= 20 &&
          (!i || r.median_eur >= rank.ranking[i - 1].median_eur),
      ),
    );
  }
}
console.log("Rental MCP coverage and source controls passed");
