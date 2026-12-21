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
      {
        dov: {
          fetchImpl: async () => assert.fail("unexpected upstream fetch"),
        },
      },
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

// Compare like calendar quarters without interpreting any lease as a student lease.
const { quarterEvidence, quarterReader } = await import("../rent-context.mjs");
const comparison = await rent({
  places: ["Leuven", "Zottegem", "Gand", "Namur", "City of Brussels", "Herent"],
});
const [leuven, zottegem, ghent, namur, brussels] = comparison.places;
assert.deepEqual(
  leuven.seasonality.quarters.map((q) => [q.leases, q.median_eur]),
  [
    [630, 940],
    [607, 970],
    [4257, 575],
    [754, 975],
  ],
);
assert.equal(leuven.seasonality.q3_share_pct, 68.1);
assert.deepEqual(
  leuven.seasonality.other_quarter_medians_range_eur,
  [940, 975],
);
assert.deepEqual(
  leuven.seasonality.q3_majority_lower_median_years,
  [2017, 2018, 2019, 2020, 2021, 2022, 2023, 2024, 2025],
);
assert.equal(ghent.seasonality.q3_majority_lower_median, true);
assert.equal(zottegem.seasonality.q3_majority_lower_median, false);
assert.ok(
  comparison.seasonal_rank_reversals.some(
    (r) =>
      r.lower_annual_but_higher_in_q1_q2_q4 === "24062" &&
      r.compared_with === "41081",
  ),
);
assert.match(comparison.key_facts[0], /Q1, Q2 and Q4/);
assert.match(namur.dwelling_context.regional_estimator.url, /wallonie/);
assert.match(brussels.dwelling_context.regional_estimator.url, /brussels/);
assert.equal(leuven.dwelling_context.independent_benchmarks[1].mean_eur, 1110);
const allLeuven = (await rent({ landlord: "all", places: ["Leuven"] }))
  .places[0];
assert.equal(allLeuven.seasonality.quarters[2].leases, 7725);
assert.equal(allLeuven.seasonality.quarters[2].median_eur, 570);
const old = (await rent({ places: ["Leuven"], year: 2016 })).places[0];
assert.equal(old.dwelling_context.independent_benchmarks, undefined);
assert.deepEqual(old.seasonality.comparable_years, [2016]);
assert.equal(
  (await rent({ places: ["Leuven"], type: "house" })).places[0].seasonality,
  undefined,
);
const bottom = await rent({
  rank_by: "median_price",
  order: "lowest",
  limit: 25,
});
assert.equal(
  bottom.ranking.find((r) => r.nis_code === "24062").seasonality
    .q3_majority_lower_median,
  true,
);
assert.match(bottom.key_facts.join(" "), /Leuven/);
const evidence = (n, m = 500) =>
  quarterEvidence(
    [
      [20, 600],
      [20, 650],
      [n, m],
      [20, 700],
    ],
    60 + n,
  );
assert.equal(evidence(60).q3_majority_lower_median, false);
assert.equal(evidence(61, 600).q3_majority_lower_median, false);
assert.equal(evidence(61).q3_majority_lower_median, true);
assert.equal(evidence(61, null).status, "insufficient_quarterly_evidence");
assert.equal(evidence(19).status, "insufficient_quarterly_evidence");
assert.equal(
  quarterEvidence(
    [
      [20, 600],
      [20, 650],
      [61, 500],
      [20, 700],
    ],
    122,
  ).status,
  "unmatched_or_incomplete_counts",
);
const missing = await quarterReader(
  { json: async () => null },
  [2025],
  [{}],
  0,
  false,
);
assert.equal(missing.read("24062").status, "unmatched_or_incomplete_counts");
console.log("Quarterly lease comparisons and missing-data checks passed");

const { budget, growth } = await import("../rent-benchmarks.mjs");
const benchmarks = JSON.parse(
  readFileSync(new URL("../public/rents/benchmarks.json", import.meta.url)),
);
const registry = JSON.parse(
  readFileSync(new URL("../public/statbel/places-v1.json", import.meta.url)),
).places;
assert.deepEqual(
  Object.keys(benchmarks.neighbours).sort(),
  Object.keys(registry).sort(),
);
let boundaries = 0;
for (const [code, adj] of Object.entries(benchmarks.neighbours)) {
  assert.equal(adj.length, new Set(adj).size);
  assert.ok(adj.length > 0 && !adj.includes(code));
  for (const other of adj)
    assert.ok(benchmarks.neighbours[other].includes(code));
  boundaries += adj.length;
}
assert.equal(boundaries, 3160);
for (let y = 2016; y <= 2025; y++) {
  const months = benchmarks.monthly_cpi_2013[y];
  assert.equal(months.length, 12);
  assert.ok(months.every((n) => Number.isFinite(n) && n > 0));
}
assert.deepEqual(
  leuven.local_comparison.adjacent.map((p) => p.nis_code),
  ["24009", "24011", "24033", "24038", "24043", "24066", "24086", "24094"],
);
assert.equal(leuven.local_comparison.higher_than_requested, 8);
assert.equal(leuven.local_comparison.province.median_eur, 925);
assert.equal(leuven.local_comparison.region.median_eur, 850);
assert.equal(brussels.local_comparison.province, undefined);
assert.equal(brussels.local_comparison.region.nis_code, "04000");
assert.equal(leuven.family_housing.suitability, "unknown");
assert.equal(leuven.family_housing.house_median_eur, 720);
assert.equal(leuven.budget.annualized_including_reported_charges_eur, 8880);
assert.deepEqual(zottegem.budget.scenarios[1], {
  monthly_take_home_eur: 4000,
  rent_pct: 19.88,
  including_reported_charges_pct: 20.5,
  remaining_after_rent_eur: 3205,
  remaining_after_reported_total_eur: 3180,
});
assert.equal(zottegem.purchasing_power.real_rent.relative_change_pct, -0.94);
assert.equal(zottegem.purchasing_power.rent_relative_to_income.from, 2019);
assert.equal(zottegem.purchasing_power.rent_relative_to_income.to, 2024);
assert.equal(
  zottegem.purchasing_power.rent_relative_to_income.relative_change_pct,
  -1.98,
);
assert.equal(
  old.purchasing_power.real_rent.status,
  "insufficient_matched_years",
);
assert.equal(
  old.purchasing_power.rent_relative_to_income.status,
  "insufficient_matched_years",
);
assert.equal(budget({}), undefined);
assert.equal(
  budget({ median_eur: 800 }).scenarios[0].including_reported_charges_pct,
  undefined,
);
const missingCPI = growth(
  [
    { year: 2020, median_eur: 500 },
    { year: 2025, median_eur: 600 },
  ],
  { 2020: Array(12).fill(100), 2025: Array(11).fill(110) },
  null,
  2025,
);
assert.equal(missingCPI.real_rent.status, "insufficient_matched_years");
const typedPlace = (await rent({ places: ["Leuven"], type: "apartment" }))
  .places[0];
assert.equal(
  typedPlace.budget.annualized_including_reported_charges_eur,
  undefined,
);
assert.equal(typedPlace.local_comparison.province, undefined);
assert.equal(
  typedPlace.local_comparison.adjacent.find((p) => p.nis_code === "24038")
    .median_eur,
  920,
);
const mixed = await rent({ places: ["Leuven", "not-a-place"] });
assert.equal(mixed.partial_success, true);
assert.ok(
  mixed.key_facts.some((f) => f.includes("including reported charges")),
);
const six = await rent({
  places: ["21004", "11002", "32003", "62063", "41081", "24062"],
});
assert.ok(
  six.places.every(
    (p) => p.purchasing_power.rent_relative_to_income.to === 2024,
  ),
);
assert.equal(
  (await rent({ places: ["Herstappe"] })).places[0].budget,
  undefined,
);
assert.equal(
  (await rent({ places: ["Halle-Vilvoorde"] })).places[0].purchasing_power
    .rent_relative_to_income.status,
  "insufficient_matched_years",
);
console.log(
  "Rent budgets, adjacency, family evidence and matched growth passed",
);
const merger = (await rent({ places: ["73111"] })).places[0];
assert.equal(
  merger.purchasing_power.rent_relative_to_income.status,
  "insufficient_matched_years",
);
assert.equal(
  merger.purchasing_power.real_rent.status,
  "insufficient_matched_years",
);
