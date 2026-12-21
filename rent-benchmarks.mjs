import { _statbelPlaces } from "./statbel.mjs";

const round = (n) => Math.round(n * 100) / 100;
const change = (ratio) => round(100 * (ratio - 1));
const positive = (n) => Number.isFinite(n) && n > 0;
const scenarios = [2500, 4000, 5500];

export function budget(f) {
  const base = f.median_eur,
    total = f.median_including_reported_charges_eur;
  if (!positive(base)) return;
  return {
    annualized_rent_eur: round(12 * base),
    ...(positive(total)
      ? { annualized_including_reported_charges_eur: round(12 * total) }
      : {}),
    scenarios: scenarios.map((income) => ({
      monthly_take_home_eur: income,
      rent_pct: round((100 * base) / income),
      ...(positive(total)
        ? { including_reported_charges_pct: round((100 * total) / income) }
        : {}),
      remaining_after_rent_eur: round(income - base),
      ...(positive(total)
        ? { remaining_after_reported_total_eur: round(income - total) }
        : {}),
    })),
  };
}

function cpi(data, y) {
  const months = data?.[y];
  if (months?.length === 12 && months.every(positive))
    return months.reduce((a, b) => a + b, 0) / 12;
}

// Use the latest matched endpoint, then the longest available window up to five years.
// No substitution of assessment years, no rebasing against an unmatched latest rent.
export function growth(trend, indices, income, year) {
  const rents = trend.filter(
    (r) => positive(r.median_eur) && !r.small_sample && r.year <= year,
  );
  function compare(value, endpoint) {
    const end = rents.find((r) => r.year === endpoint);
    const start = rents.find(
      (r) =>
        r.year >= endpoint - 5 && r.year < endpoint && positive(value(r.year)),
    );
    if (!start || !end || !positive(value(endpoint)))
      return { status: "insufficient_matched_years" };
    const nominal = end.median_eur / start.median_eur,
      benchmark = value(endpoint) / value(start.year);
    return {
      from: start.year,
      to: endpoint,
      from_rent_eur: start.median_eur,
      to_rent_eur: end.median_eur,
      nominal_rent_change_pct: change(nominal),
      benchmark_change_pct: change(benchmark),
      relative_change_pct: change(nominal / benchmark),
    };
  }
  const last = rents.filter((r) => positive(income?.get(r.year))).at(-1)?.year;
  return {
    real_rent: compare((y) => cpi(indices, y), year),
    rent_relative_to_income: compare((y) => income?.get(y), last),
  };
}

function nearby(P, entry, neighbours, read, typed) {
  const p = P.data.places[entry.nis_code],
    codes = neighbours?.[entry.nis_code];
  if (!p || !Array.isArray(codes)) return;
  function one(key, type) {
    const f = read(key);
    return {
      nis_code: key,
      place: _statbelPlaces.label(P, { key, type }),
      ...(f.median_eur ? { median_eur: f.median_eur } : { status: f.status }),
      ...(f.leases ? { leases: f.leases } : {}),
      ...(f.small_sample ? { small_sample: true } : {}),
    };
  }
  const adjacent = codes.map((k) => one(k, "municipality"));
  const comparable = adjacent.filter(
    (r) => positive(r.median_eur) && !r.small_sample,
  );
  return {
    adjacent,
    eligible_neighbours: comparable.length,
    ...(positive(entry.median_eur) && !entry.small_sample && comparable.length
      ? {
          lower_than_requested: comparable.filter(
            (r) => r.median_eur < entry.median_eur,
          ).length,
          same_as_requested: comparable.filter(
            (r) => r.median_eur === entry.median_eur,
          ).length,
          higher_than_requested: comparable.filter(
            (r) => r.median_eur > entry.median_eur,
          ).length,
        }
      : {}),
    ...(!typed
      ? {
          region: one(p.region, "region"),
          ...(p.prov && p.prov !== p.region
            ? { province: one(p.prov, "province") }
            : {}),
        }
      : {}),
  };
}

export async function enrichRent(P, assets, places, year, typed, read) {
  const data = await assets.json("/rents/benchmarks.json");
  const fiscal = P.data.meta.income;
  await Promise.all(
    places.map(async (entry) => {
      entry.budget = budget(entry);
      if (entry.level === "municipality") {
        entry.local_comparison = nearby(
          P,
          entry,
          data?.neighbours,
          read,
          typed,
        );
        const types = entry.by_dwelling_type;
        entry.family_housing = {
          suitability: "unknown",
          ...(types?.house?.median_eur
            ? { house_median_eur: types.house.median_eur }
            : {}),
          ...(types?.apartment?.median_eur
            ? { apartment_median_eur: types.apartment.median_eur }
            : {}),
          basis: typed
            ? "Requested dwelling type only."
            : "Separate signature-year workbook across landlords, where available.",
          check:
            "Confirm bedrooms, floor space, bathrooms, energy rating and charges for the actual home. Neither a house label nor a high rent establishes suitability.",
        };
      }
      const income =
        entry.level === "arrondissement"
          ? undefined
          : await _statbelPlaces.incomePerResident(P, assets, {
              type: entry.level,
              key: entry.level === "country" ? "BE" : entry.nis_code,
            });
      entry.purchasing_power = growth(
        entry.trend,
        data?.monthly_cpi_2013,
        income,
        year,
      );
    }),
  );
  return {
    budget:
      "Illustrative monthly household take-home amounts. Annualized figures multiply monthly medians by 12. Reported charges may omit utilities. Remaining income is before other costs. No household size or earners assumed.",
    neighbours:
      "Belgian municipalities sharing a boundary segment on 1 January 2025, including across regions. Same rent series and year. Counts exclude unpublished medians and known samples below 20. Dwelling-type sample sizes are unknown.",
    growth:
      "Up to five years. Real rent uses annual average Belgian CPI, base 2013. Income uses the latest common income year and average net taxable income per resident, never household take-home pay. Relative change is growth in the rent-to-benchmark ratio. Lease mix can change.",
    sources: {
      publisher: "Statbel (Statistics Belgium), calculations by Vecture BV",
      boundaries: data?.boundaries,
      cpi: data?.cpi,
      income: fiscal?.files?.[0],
      income_checked: fiscal?.source_checked,
      income_latest_year: fiscal?.years?.[1],
      snapshot_date: "2026-12-21",
    },
  };
}
