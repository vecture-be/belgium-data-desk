// Only matched HousingRegistration cells from the quarterly FPS Finance series.
// All comparisons use the same lessor population as the requested annual row.
const minCount = 20;
const guidance = {
  "02000": {
    name: "Vlaamse Huurschatter",
    url: "https://huurschatter.be/Opzoekingen",
  },
  "03000": {
    name: "Grille indicative des loyers",
    url: "https://logement.wallonie.be/fr/page/grille-loyers",
  },
  "04000": { name: "Brussels reference rent", url: "https://loyers.brussels/" },
};

export function dwellingContext(code, region, year) {
  const context = {
    purpose:
      "For a specific dwelling, compare the same address area, usable m², bedroom and bathroom counts, condition, energy rating and charges. The regional estimator is a separate model.",
    regional_estimator: guidance[region],
  };
  if (code === "24062" && year === 2025) {
    context.independent_benchmarks = [
      {
        source: "KU Leuven Stuvo",
        url: "https://www.kuleuven.be/stuvo/kot/leuven/kostprijs",
        period: "2025–26 academic year",
        measure:
          "Private student room indicative monthly range including costs",
        range_eur: [490, 575],
      },
      {
        source: "CIB–Korfine Huurbarometer",
        url: "https://community.cib.be/actua/news/0071c6aa-c6a8-46b1-af1c-060d4cb55a43/vlaamse-huurmarkt-evolueert-naar-een-nieuwe-normaal",
        period: "2025",
        measure: "Average monthly apartment rent in the CIB sample",
        mean_eur: 1110,
      },
    ];
    context.caution =
      "These external figures differ in sample, property mix, statistic or cost basis. Neither measures the FPS median excluding students.";
    context.listings = {
      url: "https://rentevi.be/huurprijzen/leuven",
      measure:
        "Current asking rents by bedroom count and per m², with student rooms shown separately. Check listing date and coverage.",
    };
  }
  return context;
}

export function quarterEvidence(cells, annual) {
  if (
    !Number.isSafeInteger(annual) ||
    annual <= 0 ||
    !Array.isArray(cells) ||
    cells.length !== 4 ||
    !cells.every(
      (c) => Array.isArray(c) && Number.isSafeInteger(c[0]) && c[0] > 0,
    ) ||
    cells.reduce((s, c) => s + c[0], 0) !== annual
  )
    return { status: "unmatched_or_incomplete_counts" };
  const quarters = cells.map(([leases, price], i) => ({
    quarter: i + 1,
    leases,
    ...(Number.isFinite(price) && price > 0
      ? { median_eur: price }
      : { status: "median_unavailable" }),
    ...(leases < minCount ? { small_sample: true } : {}),
  }));
  const share = Math.round((1000 * cells[2][0]) / annual) / 10;
  const base = { quarters, q3_share_pct: share };
  if (quarters.some((q) => !q.median_eur || q.small_sample))
    return { ...base, status: "insufficient_quarterly_evidence" };
  const [a, b, c, d] = quarters.map((q) => q.median_eur);
  const low = Math.min(a, b, d),
    high = Math.max(a, b, d);
  return {
    ...base,
    status: "comparable",
    other_quarter_medians_range_eur: [low, high],
    q3_majority_lower_median: cells[2][0] * 2 > annual && c < low,
  };
}

export async function quarterReader(assets, years, annual, index, ranking) {
  const editions = await Promise.all(
    (ranking ? years.slice(0, 1) : years).map(async (year) => {
      try {
        const snapshot = await assets.json("/rents/quarters-" + year + ".json");
        if (
          snapshot?.year === year &&
          snapshot.editions?.length === 4 &&
          snapshot.data
        )
          return snapshot;
      } catch {
        /* The separately published annual result remains usable. */
      }
      return null;
    }),
  );
  const source = {
    source:
      "FPS Finance quarterly real estate leases (CC BY 4.0), by effective date, same landlord and tenant filters as the annual series.",
    url: "https://opendata.fin.belgium.be/download/ATOM/84d5f470-51ca-11eb-8a67-3448ed25ad7c-nl.xml",
    editions: editions[0]?.editions.map((e) => e.url),
    method:
      "Require counts summing to the annual count and at least 20 leases with a published median in each quarter for comparisons. Flag when July–September has over half of starts and a lower median than each other quarter. The range spans three separate medians. No pooled rent, student share or student-free estimate can be inferred.",
  };
  function read(k) {
    const evidence = editions.map((e, i) =>
      quarterEvidence(e?.data[k]?.[index], annual[i][k]?.[index]?.[0]),
    );
    const current = evidence[0];
    if (!ranking && current.status === "comparable") {
      const eligible = evidence.flatMap((e, i) =>
        e.status === "comparable" ? [years[i]] : [],
      );
      const flagged = evidence.flatMap((e, i) =>
        e.q3_majority_lower_median ? [years[i]] : [],
      );
      current.comparable_years = eligible.reverse();
      current.q3_majority_lower_median_years = flagged.reverse();
    }
    return current;
  }
  return { source, read };
}

// A complete reversal requires strict ordering in each matched non-Q3 quarter.
// Do not compare geographies of different levels or use an average of medians.
export function reversals(places) {
  const usable = places.filter(
    (p) => p.seasonality?.status === "comparable" && p.median_eur > 0,
  );
  const pairs = [];
  for (const a of usable)
    for (const b of usable) {
      if (a.level !== b.level || a.median_eur >= b.median_eur) continue;
      if (
        [0, 1, 3].every(
          (i) =>
            a.seasonality.quarters[i].median_eur >
            b.seasonality.quarters[i].median_eur,
        )
      )
        pairs.push({
          lower_annual_but_higher_in_q1_q2_q4: a.nis_code,
          compared_with: b.nis_code,
        });
    }
  return pairs;
}

export function seasonNote(s) {
  if (!s?.q3_majority_lower_median) return "";
  const [low, high] = s.other_quarter_medians_range_eur;
  return (
    " Q3 accounts for " +
    s.q3_share_pct +
    "% of starts at a €" +
    s.quarters[2].median_eur +
    " median. Q1, Q2 and Q4 medians span €" +
    low +
    "–€" +
    high +
    "."
  );
}
