import { enrichRent } from "./rent-benchmarks.mjs";
// FPS Finance annual housing leases. Never pool medians across municipalities,
// lessor categories, years or property types. See scripts/build-rents.py.
import {
  dwellingContext,
  quarterReader,
  reversals,
  seasonNote,
} from "./rent-context.mjs";
import { _statbelPlaces } from "./statbel.mjs";
const { resolvePlace, label } = _statbelPlaces;
// Up to this many places in full detail; a longer list becomes one table row per place (as for sales, realestate.mjs).
const DETAIL_PLACES = 6,
  MAX_PLACES = 100,
  DETAIL_RANKS = 25;
const first = 2016,
  last = 2025;
const mix =
  "Registered student rooms and studios can pull the median down in university towns. The register tables cannot isolate students or provide bedrooms, bathrooms or €/m². Dropping Q3 can remove ordinary leases and retain student leases. A low median alone cannot establish the cause or the rent of a family home.";
const scope =
  "Monthly contractual base rent in euros excluding charges, for registered housing leases taking effect that year. Registration may be incomplete. These are neither asking rents nor the indexed rents of all sitting tenants.";
const cohort =
  "Private means natural-person lessors, with all tenant types. All includes legal persons and mixed lessors. Legal persons can include companies, universities and social landlords. The gap reflects different lease mixes and cannot isolate a social housing discount.";
const typedNote =
  "Separate FPS Finance 1-3-20 workbook by signature year and landlord-declared dwelling type. No landlord breakdown, counts or quartiles. Location follows registration. Do not combine these medians with the effective-year series.";
const positive = (n) => Number.isFinite(n) && n > 0;
const validCount = (n) => Number.isSafeInteger(n) && n > 0;
const round = (n) => Math.round(n * 100) / 100;
const money = (n) => n.toLocaleString("en-US");
function observation(row, index) {
  if (index >= 4) {
    const value = row?.[index];
    return positive(value)
      ? { median_eur: value }
      : {
          status:
            value === "ND"
              ? "suppressed"
              : value === "NC"
                ? "no_contracts"
                : "unavailable",
        };
  }
  const [n, lo, m, hi, total] = row?.[index] ?? [];
  const counts = validCount(n) ? { leases: n } : {};
  if (
    !validCount(n) ||
    !positive(m) ||
    !Number.isFinite(lo) ||
    lo < 0 ||
    lo > m ||
    !positive(hi) ||
    m > hi
  )
    return { ...counts, status: "unavailable" };
  return {
    ...counts,
    p25_eur: lo,
    median_eur: m,
    p75_eur: hi,
    ...(positive(total)
      ? { median_including_reported_charges_eur: total }
      : {}),
    ...(n < 20 ? { small_sample: true } : {}),
  };
}

function resolve(P, districts, raw, preferArea = false) {
  if (typeof raw !== "string" || !raw.trim())
    return { error: "Provide a place name or NIS code." };
  const q = raw.trim().toLowerCase();
  for (const [code, names] of Object.entries(districts)) {
    if (
      q === code ||
      names.some((n) => n.toLowerCase() === q) ||
      (q === "halle-vilvoorde" && code === "23000")
    )
      return { nis_code: code, place: names[0], level: "arrondissement" };
  }
  const r = resolvePlace(P, raw, { preferArea });
  if (r.error) return r;
  if (r.merged_from)
    return {
      error:
        "Former municipality. Ask for the current municipality " +
        label(P, r) +
        " explicitly. Lease medians cannot be pooled.",
    };
  return {
    nis_code: r.type === "country" ? "01000" : r.key,
    place: label(P, r),
    level: r.type,
    ...(r.note ? { note: r.note } : {}),
  };
}

export async function rents(P, assets, args) {
  const {
    year = last,
    type = "all",
    rank_by,
    within = "Belgium",
    min_leases = 20,
    limit = 10,
    order = "highest",
  } = args;
  const typed = type !== "all",
    landlord = args.landlord ?? (typed ? "all" : "private");
  if (!["house", "apartment", "all"].includes(type))
    return {
      error: "No facade breakdown for rents. Use all, house or apartment.",
    };
  if (typed && landlord !== "all")
    return {
      error:
        "Private-only rents by dwelling type are not published. Omit type for private leases or request landlord=all for the separate municipal workbook.",
    };
  if (args.min_sales != null)
    return {
      error:
        "min_sales only applies to sales. Use min_leases for residential lease rankings.",
    };
  if (!rank_by && args.min_leases != null)
    return { error: "min_leases requires rank_by=median_price." };
  if (typed && args.min_leases != null)
    return {
      error:
        "Dwelling-type counts are not published. A minimum sample cannot be verified.",
    };
  if (rank_by && args.places?.length)
    return {
      error: "Use within for rankings or omit rank_by to compare places.",
    };
  if (!Number.isInteger(year) || year < (typed ? 2017 : first) || year > last)
    return {
      error:
        "Available rent years: " + (typed ? 2017 : first) + "–" + last + ".",
    };
  if (args.places?.length > MAX_PLACES)
    return { error: "At most " + MAX_PLACES + " places in one call; " + args.places.length + " were given." };
  const long = !rank_by && args.places?.length > DETAIL_PLACES,
    longRank = !!rank_by && limit > DETAIL_RANKS;
  const index = typed
    ? type === "house"
      ? 4
      : 5
    : landlord === "private"
      ? 0
      : 1;
  const meta = await assets.json("/rents/sources.json");
  const years = Array.from(
    { length: year - (typed ? 2017 : first) + 1 },
    (_, i) => year - i,
  );
  const tables = await Promise.all(
    years.map((y) => assets.json("/rents/" + y + ".json")),
  );
  if (!meta?.sources || tables.some((t) => !t?.["01000"]))
    return { error: "Incomplete FPS Finance snapshot. Please retry." };
  const common = {
    market: "rent",
    reference_year: year,
    landlord,
    type,
    unit: "EUR/month",
    interpretation: typed
      ? [typedNote, mix]
      : [
          scope,
          cohort,
          mix,
          "The including-charges median comes directly from lease totals. Separate medians cannot be added.",
        ],
    geography:
      "Current municipal NIS codes with source-year observations only. No reconstruction across mergers. Boundaries and the mix of properties can change.",
    provenance: {
      source:
        "FPS Finance (AAPD), " +
        (typed
          ? "1-3-20 residential rents by dwelling type"
          : "Real estate leases, annual version, HousingRegistration, TakerType TOTAL"),
      licence: typed ? "CC0" : "CC BY 4.0",
      url: meta.sources[typed ? "rent.xlsx" : "a" + year + ".zip"].url,
      editions: "https://data.vecture.be/rents/sources.json",
      processed_by: "Vecture BV",
    },
  };
  const reader = typed || long || longRank
    ? null
    : await quarterReader(assets, years, tables, index, rank_by);
  if (reader) common.quarterly_source = reader.source;
  const summary = typed ? typedNote : scope;
  function figure(k, history) {
    const current = observation(tables[0][k], index);
    const trend = years
      .map((y, i) => {
        const { median_eur, leases, small_sample, status } = observation(
          tables[i][k],
          index,
        );
        return { year: y, median_eur, leases, small_sample, status };
      })
      .reverse();
    const base = trend.find((v) => v.year === year - 5);
    if (current.median_eur && base?.median_eur) {
      current.median_change_5y_pct = round(
        (current.median_eur / base.median_eur - 1) * 100,
      );
      current.base_5y = base;
      if (base.small_sample || current.small_sample)
        current.change_small_sample = true;
    }
    if (history) current.trend = trend;
    return current;
  }
  if (rank_by) {
    const area = resolve(P, meta.districts, within, true);
    if (area.error) return area;
    if (area.level === "municipality")
      return {
        error: "Rank within Belgium, a region, province or arrondissement.",
      };
    const field = { region: "region", province: "prov", arrondissement: "arr" }[
      area.level
    ];
    const rows = [];
    let unavailable = 0,
      below = 0;
    for (const [k, p] of Object.entries(P.data.places)) {
      if (field && p[field] !== area.nis_code) continue;
      const f = figure(k, false);
      if (!f.median_eur) {
        unavailable++;
        continue;
      }
      if (!typed && f.leases < min_leases) {
        below++;
        continue;
      }
      rows.push({
        nis_code: k,
        municipality: label(P, { type: "municipality", key: k }),
        ...f,
      });
    }
    rows.sort(
      (a, b) =>
        (order === "lowest" ? 1 : -1) * (a.median_eur - b.median_eur) ||
        a.nis_code.localeCompare(b.nis_code),
    );
    const ranking = rows.slice(0, limit);
    ranking.forEach(
      (v, i) =>
        (v.rank =
          i && ranking[i - 1].median_eur === v.median_eur
            ? ranking[i - 1].rank
            : i + 1),
    );
    if (longRank)
      for (const row of ranking) {
        delete row.base_5y;
        delete row.median_including_reported_charges_eur;
      }
    if (reader)
      for (const row of ranking) row.seasonality = reader.read(row.nis_code);
    const flagged = ranking.filter(
      (row) => row.seasonality?.q3_majority_lower_median,
    );
    const ties = rows
      .slice(limit)
      .filter((v) => v.median_eur === ranking.at(-1)?.median_eur).length;
    return {
      ...common,
      within: area.place,
      order,
      ranking,
      municipalities_compared: rows.length,
      excluded_unavailable: unavailable,
      excluded_low_count: below,
      cutoff_ties_not_shown: ties,
      ...(typed ? {} : { min_leases }),
      key_facts: [
        rows.length
          ? area.place +
            ", " +
            year +
            " (" +
            order +
            " first): " +
            rows
              .slice(0, 5)
              .map((r, i) => i + 1 + ". " + r.municipality + " €" + r.median_eur.toLocaleString("en-US"))
              .join("; ") +
            " a month (median). Equal medians share a rank in the table."
          : "No eligible municipalities.",
        ...(flagged.length
          ? [
              "Q3 accounts for most starts at a lower median than each other quarter in " +
                flagged
                  .map((r) => r.municipality.split(" / ")[0])
                  .join(", ")
                  .slice(0, 420) +
                ". Annual ranks can reflect the mix of leases.",
            ]
          : []),
        summary,
        mix,
      ],
    };
  }
  if (long) {
    const columns = ["place", "nis_code", "median_eur", ...(typed ? [] : ["leases"]), "median_change_5y_pct", "status"],
      rows = [],
      place_errors = [],
      seen = new Set(),
      shown_once = [];
    let small = 0;
    for (const raw of args.places) {
      const area = resolve(P, meta.districts, raw);
      const error = area.error || (typed && area.level !== "municipality" ? "Specify a municipality for house or apartment rents." : null);
      if (error) {
        place_errors.push({ requested: raw, error });
        continue;
      }
      if (seen.has(area.nis_code)) {
        shown_once.push(raw);
        continue;
      }
      seen.add(area.nis_code);
      const f = figure(area.nis_code, false);
      if (f.median_eur && f.small_sample) small++;
      rows.push([area.place, area.nis_code, f.median_eur ?? null, ...(typed ? [] : [f.leases ?? null]), f.median_change_5y_pct ?? null, f.median_eur ? "published" : f.status]);
    }
    if (!rows.length) return { error: place_errors[0].error, place_errors };
    const empty = rows.filter((r) => r[2] == null).length;
    return {
      ...common,
      key_facts: [
        rows.length + " places, median monthly rents in " + year + " (" + (typed ? type : landlord + " landlords") + "), one row each in 'table'." +
          (place_errors.length ? " " + place_errors.length + " requested names could not be answered: see place_errors." : ""),
        ...(empty ? [empty + " of these places have no published median; the status column says why. Empty does not mean zero."] : []),
        ...(small ? [small + " of these medians rest on fewer than 20 leases; treat them as indicative."] : []),
        ...(shown_once.length ? [shown_once.length + " requested names point to a place already in the list and are shown once."] : []),
        summary,
        mix,
      ],
      table: { columns, rows, row_count: rows.length },
      ...(place_errors.length ? { partial_success: true, place_errors } : {}),
      ...(shown_once.length ? { shown_once } : {}),
      detail_note: "Ask for up to " + DETAIL_PLACES + " places to get quartiles, the yearly trend, seasonality and the comparison of landlords.",
    };
  }
  const places = [],
    facts = [],
    errors = [];
  for (const raw of args.places?.length ? args.places : ["Belgium"]) {
    const area = resolve(P, meta.districts, raw);
    if (area.error) {
      errors.push({ requested: raw, error: area.error });
      continue;
    }
    const k = area.nis_code;
    if (typed && area.level !== "municipality") {
      errors.push({
        requested: raw,
        error: "Specify a municipality for house or apartment rents.",
      });
      continue;
    }
    if (places.some((p) => p.nis_code === k)) continue;
    const row = tables[0][k],
      f = figure(k, true);
    const entry = { ...area, ...f };
    if (area.level === "municipality")
      entry.dwelling_context = dwellingContext(
        k,
        P.data.places[k].region,
        year,
      );
    if (!typed && row) {
      entry.seasonality = reader.read(k);
      const privateRent = observation(row, 0),
        all = observation(row, 1);
      entry.comparison = {
        private: privateRent,
        all,
        legal_person_leases: row[2],
        mixed_leases: row[3],
      };
      if (privateRent.median_eur && all.median_eur)
        entry.comparison.private_minus_all_eur = round(
          privateRent.median_eur - all.median_eur,
        );
      if (area.level === "municipality" && year >= 2017)
        entry.by_dwelling_type = {
          house: observation(row, 4),
          apartment: observation(row, 5),
          note: typedNote,
          source: meta.sources["rent.xlsx"].url,
          licence: "CC0",
        };
    }
    places.push(entry);
    facts.push(
      area.place +
        ", " +
        year +
        " (" +
        (typed ? type : landlord + " landlords") +
        "): " +
        (f.median_eur
          ? "€" +
            money(f.median_eur) +
            "/month" +
            (f.leases ? " from " + money(f.leases) + " leases" : "") +
            (f.small_sample ? " (small sample)" : "") +
            (f.median_including_reported_charges_eur
              ? ", €" +
                money(f.median_including_reported_charges_eur) +
                " including reported charges"
              : "")
          : f.status) +
        "." +
        seasonNote(entry.seasonality),
    );
  }
  if (!places.length)
    return {
      error: errors.map((e) => e.error).join(" "),
      place_errors: errors,
    };
  common.benchmark_notes = await enrichRent(
    P,
    assets,
    places,
    year,
    typed,
    (k) => observation(tables[0][k], index),
  );
  const pairs = reversals(places);
  if (pairs.length) {
    const first = pairs[0];
    const a = places.find(
      (p) => p.nis_code === first.lower_annual_but_higher_in_q1_q2_q4,
    );
    const b = places.find((p) => p.nis_code === first.compared_with);
    const i = places.indexOf(a);
    facts[i] +=
      " Its annual median is lower than that of " +
      b.place +
      ", yet higher in each of Q1, Q2 and Q4.";
  }
  if (places.length === 1) {
    const p = places[0],
      local = p.local_comparison,
      b = p.budget;
    if (b)
      facts.push(
        "Twelve months at this rent: €" +
          money(b.annualized_rent_eur) +
          (b.annualized_including_reported_charges_eur
            ? ", or €" +
              money(b.annualized_including_reported_charges_eur) +
              " with reported charges"
            : "") +
          ". On €4,000 monthly household take-home pay the rent alone would use " +
          b.scenarios[1].rent_pct +
          "%.",
      );
    if (local?.higher_than_requested != null)
      facts.push(
        "Of " +
          local.eligible_neighbours +
          " eligible bordering municipalities, " +
          local.higher_than_requested +
          " have a higher median, " +
          local.lower_than_requested +
          " lower and " +
          local.same_as_requested +
          " equal." +
          (local.province?.median_eur
            ? " Province €" + local.province.median_eur + "."
            : "") +
          (local.region?.median_eur
            ? " Region €" + local.region.median_eur + "."
            : ""),
      );
    if (p.family_housing)
      facts.push(
        "Family suitability is unknown. The tables do not show bedrooms, usable area or bathrooms." +
          (p.family_housing.house_median_eur
            ? " The separate all-landlord workbook reports a house median of €" +
              p.family_housing.house_median_eur +
              " by signature year."
            : ""),
      );
    const { real_rent: r, rent_relative_to_income: i } = p.purchasing_power;
    if (r.from)
      facts.push(
        "Inflation-adjusted median rent change (" +
          r.from +
          "–" +
          r.to +
          "): " +
          r.relative_change_pct +
          "%." +
          (i.from
            ? " Rent relative to taxable income per resident (" +
              i.from +
              "–" +
              i.to +
              ") changed by " +
              i.relative_change_pct +
              "%."
            : ""),
      );
  }
  return {
    ...common,
    ...(pairs.length ? { seasonal_rank_reversals: pairs } : {}),
    places,
    key_facts: [
      ...facts,
      summary,
      mix,
      ...(typed ? [] : [cohort]),
      ...(errors.length
        ? ["Some places could not be resolved. See place_errors."]
        : []),
    ],
    ...(errors.length ? { place_errors: errors, partial_success: true } : {}),
  };
}
