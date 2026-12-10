// Explicit, editorial phrase mappings for the French Walloon Parliament
// publication collection. These are query aids, not translated source titles,
// full-text search or a general multilingual thesaurus.
const concepts = [
  ["algemene uitgavenbegroting", "general expenditure budget", "budget général des dépenses"],
  ["vragen en antwoorden", "questions and answers", "questions et réponses"],
  ["ruimtelijke ordening", "spatial planning", "aménagement du territoire"],
  ["lokale besturen", "local authorities", "pouvoirs locaux"],
  ["dierenwelzijn", "animal welfare", "bien-être animal"],
  ["reglement van orde", "rules of procedure", "règlement d'ordre intérieur"],
  ["ontwerp van decreet", "draft decree", "projet de décret"],
  ["voorstel van decreet", "proposal for a decree", "proposition de décret"]
];
const tokens = value => value.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
const rules = Object.fromEntries(["nl", "en"].map((language, column) => [language,
  concepts.map(row => ({from: row[column], words: tokens(row[column]), to: row[2]}))
    .sort((a,b) => b.words.length - a.words.length)
]));

function mapQuery(query, language) {
  const words = tokens(query), output = [], applied = [];
  for (let i = 0; i < words.length;) {
    const rule = rules[language]?.find(r => r.words.every((word,j) => words[i+j] === word));
    if (rule) {
      output.push(rule.to);
      applied.push({from: rule.from, to: rule.to});
      i += rule.words.length;
    } else {
      // Retain every unrecognized term, including names and years. Never
      // degrade a query into an unrelated broad topic.
      output.push(words[i++]);
    }
  }
  return {query: applied.length ? output.join(" ") : query, applied};
}

// This wrapper is for the dedicated Walloon French metadata index. The
// underlying literal query API, ordering, filters and identity rules remain
// unchanged. Query language is explicit; there is no language guessing.
export function searchWalloonPublicationMetadata(index, {query="", queryLanguage="fr", ...filters} = {}) {
  if (typeof query !== "string" || query.length > 300 ||
      !["fr","nl","en"].includes(queryLanguage) ||
      (filters.jurisdiction !== undefined && filters.jurisdiction !== "be-wallonia"))
    throw new TypeError("Invalid Walloon metadata query or language");
  const request = {...filters, query, jurisdiction:"be-wallonia"};
  const literal = index.search(request);
  const exact = literal.match === "exact_id" || literal.match === "exact_reference" ||
    Object.hasOwn(literal, "referenceTotalBeforeFilters");
  const mapped = exact ? {query, applied:[]} : mapQuery(query, queryLanguage);
  const result = mapped.applied.length ? index.search({...request, query:mapped.query}) : literal;
  return {...result, queryEvidence:{
    queryLanguage, sourceLanguage:"fr",
    mode: exact ? "native_identity_or_reference" : mapped.applied.length ? "reviewed_phrase_mapping" : "literal_only",
    executedQuery:mapped.query, appliedMappings:mapped.applied, literalTotal:literal.total
  }};
}
