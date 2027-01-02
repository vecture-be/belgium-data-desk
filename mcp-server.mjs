// Read-only MCP (Model Context Protocol) server for the Belgium Data Desk catalogue, served by the same Worker at POST /mcp.
// Stateless Streamable-HTTP JSON-RPC. It answers only from pre-built static shards (public/mcp/**), never fetches a user-supplied URL,
// and bounds asset reads and parsed JSON per request. The shard format is produced by scripts/build-mcp-index.mjs.

import { gdpAnswer } from "./regional-gdp.mjs";
import { figureRoute } from "./figure-intent.mjs";
import { placeRoute } from "./place-question.mjs";
import { taxRoute } from "./tax-question.mjs";
import { bankruptcyRoute, eatingPlacesRoute, inspectionQuestion, businessRentQuestion } from "./business-question.mjs";
import { previewSource } from "./preview-source.mjs";
import { REGISTER_NOTE, registerFileRole } from "./public/register-files-v1.mjs";
import { layerOf, readFeatures } from "./layer-preview.mjs";
import { firstTextMember, readWorkbook, WORKBOOK_BYTES } from "./workbook-preview.mjs";
import { describeContents, openZip, opensWithText, rankArchives, readMember, tablesIn, ZIP_FIRST_BYTES, ZIP_MAX_BYTES } from "./zip-preview.mjs";
import {environmentalRegionIntent,requestedRegion,regionPostingKey,regionalToolBlocked,mapEditionEvidence,normalizeEnvironmentalGeography,environmentalGeographyNote,geospatialAccess,namedMapEditionIntent} from "./public/environment-discovery-v1.mjs";
import {createSpatialSample} from "./public/spatial-sample-v1.mjs";
import {environmentalSourceEvidence} from "./public/environment-source-evidence-v1.mjs";
import { expandWord, isPhotovoltaicTerm, PV_CONCEPT_KEY, photovoltaicEvidence, reviewedSearchQuery, reviewedConceptKey, reviewedConceptKeys, FASFC_TITLE_MENTION_KEY } from "./public/dataset-synonyms-v1.mjs";
import { AUTHORITIES, authoritiesFor, officialElsewhere, schoolDirectoryIntent, municipalPropertyPriceIntent, populationDensityIntent, municipalPvIntent, PV_REGIONAL_SOURCES, vatStatisticsIntent, explicitModelVersion, regionalModelIntent } from "./public/dataset-authority-v1.mjs";
import { datasetLifecycle, lifecycleSearchIntent, lifecycleRank, datasetTemporalSemantics, observeSeriesTime, seriesTimeEvidence, reviewedObservationCoverage, historicalSolarYear } from "./public/dataset-lifecycle-v1.mjs";
import { awvCalendarIntent, awvCalendarAccess, reviewedAwvCalendar } from "./lib/awv-calendar-evidence.mjs";
import { awvReviewedReferenceAudit, awvReviewedMonthAudit, awvReviewedHistoricalAudit } from "./public/awv-audit-evidence-v1.mjs";
import { awvSchema, createAwvObservationAudit, inspectAwvReference } from "./public/awv-observation-v1.mjs";
import { archiveEvidence, archivePartition, archivePartitionId, archiveReferenceId, archiveMonthIntent, isPartitionArchive, AWV_ARCHIVE_ID } from "./public/dataset-archive-v1.mjs";
import { contentMismatch } from "./public/content-mismatch-v1.mjs";
import { LICENSE_FAMILY_NOTE, LICENSE_URLS, normalizeLicense } from "./public/dataset-licence-v1.mjs";
import { limitedDistribution, suspectDataHeader } from "./public/tabular-records-v1.mjs";
import { PROFILE_VERSION, currentProfile, historicalCard, LEGACY_NOTE } from "./public/profile-evidence-v1.mjs";
import { detectDelimiter, encodingFor, parseDelimitedText, binaryPayloadKind, binaryHeader, isValidityDateColumn, isReportingYearColumn, temporalColumnRole } from "./scripts/tabular-profile.mjs";
import { makeDovClient } from "./dov.mjs";
import { reviewedSearchPlace, reviewedPopulationObservation, reviewedStatisticalObservation } from "./statbel.mjs";
import {localCivicIntent,localCivicGeography,civicEditionYear,civicTitleSupportsIntent,groupCivicRecords} from "./public/local-civic-discovery-v1.mjs";
import {publisherDescriptionEvidence,descriptionUpdateCycle} from "./public/publisher-description-evidence-v1.mjs";
import { LIVE_TOOLS, ROUTING, liveTool } from "./tools/index.mjs";
import { brusselsAnswer } from "./brussels.mjs";
import { DETAIL_ENABLED, supportsDetail, detailDeclaration, projectDetail, DETAIL_INSTRUCTIONS } from "./lib/response-detail.mjs";
import { reviewedPropertyObservation } from "./realestate.mjs";
import { structuredEvidence, reviewedDistrictArea, reviewedDistrictObservation, DATASET_IDS as STRUCTURED_IDS } from "./tools/query-structured-dataset.mjs";
import { bankruptcyEvidence, reviewedBankruptcyObservation, BANKRUPTCY_ID } from "./tools/bankruptcy-statistics.mjs";
import { vatEvidence, VAT_ID } from "./tools/vat-enterprise-statistics.mjs";
import { toMcpTool } from "./lib/tool-contract.mjs";
import { ISSUE_IDS, LANGS, contactPublisher } from "./contact.mjs";
import { feedbackConfig, reportDataIssue } from "./feedback.mjs";
import { FEEDBACK_LIMITS, sendFeedback } from "./user-feedback.mjs";
import { repairSelectSql } from "./public/data-repair-v1.mjs";
import { identifierKind, isExtractionDateColumn, isRefreshDateColumn, calendarDay, semanticColumn } from "./public/column-semantics-v1.mjs";
import { relationshipEvidence, compareReviewedProfile } from "./lib/relationship-evidence.mjs";
import { fluviusEvidence } from "./lib/fluvius-evidence.mjs";
import { consumptionReconciliation } from "./lib/fluvius-consumption-evidence.mjs";
import { favvMunicipalIntent, favvMunicipalMetadata, favvMunicipalObservation } from "./lib/favv-municipal-evidence.mjs";

import { TABLE_OF_RECORD } from "./lib/historical-tables-config.mjs";
import { digitizedAnswer, tableFor } from "./lib/historical-tables.mjs";

export const MCP_VERSION="0.16.0";
const SUPPORTED_PROTOCOLS=["2025-06-18","2025-03-26","2024-11-05"];
export const DOC_CHUNK=100,DETAIL_CHUNK=50;
const MAX_LIMIT=20,MAX_QUERY_TOKENS=5,MAX_ASSET_READS=30,MAX_GROUP_WORDS=12,MAX_DOC_CHUNKS=8,CANDIDATE_POOL=60;
// Ranking weights, tuned against eval-relevance/queries.json (scripts/eval-mcp-relevance.mjs).
const RELATED_WEIGHT=0.6,CURATED_BONUS=30,LOCAL_PENALTY=20,TYPED_BONUS=25,COVERAGE_WEIGHT=60,MAX_IDF=5,TITLE_FACTOR=30,BODY_FACTOR=10;
const MAX_PREVIEW_ROWS=20,PREVIEW_BYTES=64*1024,MAX_PREVIEW_COLUMNS=40,MAX_CELL_CHARS=160,MAX_PREVIEW_TEXT=14000;
// Turn a narrow, unambiguous English question into a topic lookup before indexing words.
// In "How many people live in Gent?", "live" otherwise retrieves traffic live feeds.
// Only this population intent is rewritten; other uses of "live" (e.g. live train data) remain untouched.
export function normalizeSearchIntent(q){
  const s=String(q??"");
  const m=/^\s*(?:how many\s+(?:people|residents|inhabitants)\s+(?:live|are living|are there|are)\s+in|number of\s+(?:people|residents)\s+(?:living\s+)?in)\s+(.+?)[?.!]*\s*$/i.exec(s);
  if(m)return "population "+m[1];
  // Translate the compound property-sales subject only with an arrondissement
  // qualifier. Translating individual words (e.g. "goederen") would match
  // unrelated acquisitions, goods and inventories.
  const folded=s.normalize("NFKD").replace(/[\u0300-\u036f]/g,"").toLowerCase();
  if(/\barrondissements?\b/.test(folded)){
    const translated=folded.replace(/\b(?:verkoop|verkopen)\s+(?:van\s+)?onroerende\s+goederen\b|\bventes?\s+(?:de\s+biens\s+)?immobilier(?:s|e|es)?\b/g,"sales real estate");
    if(translated!==folded)return translated.replace(/\barrondissements?\b/g,"district");
  }
  // Translate only the explicit photovoltaic compounds; generic solar radiation,
  // solar thermal energy and generic advertising panels remain distinct.
  const pv=folded.replace(/\bsolar[ -]+panels?\b|\bpanneaux?\s+photovoltaiques?\b|\bfotovoltaische?\s+panelen?\b/g,"photovoltaic");
  // Dutch writes these rates as one word, which no catalogue title uses.
  // The French phrase shares "consommation" with energy use; only the whole question, so HICP titles stay exact.
  if(/^(?:(?:l\W?\s*)?indice\s+(?:des\s+)?)?prix\s+a\s+la\s+consommation$|^consumer\s+prices?(?:\s+index)?$/.test(folded.trim()))return "cpi";
  const rate=s.replace(/\bgemeentegren(?:s|zen)\b/gi,"municipality boundaries")
    .replace(/\b(?:gaz\s+)?[aà]\s+effet\s+de\s+serre\b/gi,"greenhouse gas").replace(/\btreinvertraging(en)?\b/gi,"trein vertraging$1").replace(/\bjeugdwerkloosheid\b/gi,"youth unemployment").replace(/\bbushok(?:je)?s?\b/gi,"bushaltes")
    .replace(/\bswimming\s+water\b/gi,"bathing water").replace(/\bmerged\s+municipalities\b|\bmunicipal(?:ity)?\s+mergers?\b|\b(?:gemeente|gemeentelijke)\s*fusies\b|\bfusiegemeenten\b|\bfusions?\s+de\s+communes\b/gi,"municipality boundaries")
    // a count of companies is a statistic; the enterprise register itself is a list to look companies up in
    .replace(/\b(?:number of|how many)\s+(?:companies|enterprises|businesses)\b|\b(?:aantal|hoeveel)\s+(?:bedrijven|ondernemingen)\b|\bnombre\s+d['’]entreprises\b|\b(?:bedrijven|ondernemingen|companies|enterprises|entreprises)(?=\s+(?:per\s+gemeente|by\s+municipality|par\s+commune)\b)/gi,"number of vat registered enterprises").replace(/\bvacant\s+buildings?\b/gi,"leegstand")
    // "rich" and "poor" municipalities are a question about the income statistics
    .replace(/\b(?:richest|poorest|wealthiest)\s+(?:municipalit(?:y|ies)|communes)\b|\b(?:rijkste|armste)\s+gemeenten?\b|\bcommunes?\s+les\s+plus\s+(?:riches?|pauvres?)\b/gi,"income by municipality").replace(/\b(?:werkzaamheids|tewerkstellings|werkgelegenheids)gra(?:ad|den)\b/gi,"employment rate").replace(/\bwerkloosheids(?:gra(?:ad|den)|percentages?)\b/gi,"unemployment rate");
  return normalizeEnvironmentalGeography(reviewedSearchQuery(pv!==folded?pv:rate),s);
}
// A search whose words ask for figures or conditions, not files, is pointed at the live tool that answers it. The words come from
// each tool's `routing` in tools/; a query word may match only one tool (scripts/test-tools.mjs checks that).
const LOCAL_PUBLISHER=/\b(city of|stad|ville de|gemeente|commune|province|provincie)\b/i;
// A related analytical tool must actually supply the requested measure.
// Do not confuse spot-market prices with imbalance settlement prices,
// or national transmission data with retail tariffs/address outages.
export function electricityCapabilityLimit(query){
  const q=String(query??"").normalize("NFKD").replace(/[\u0300-\u036f]/g,"").toLowerCase().replace(/[-’']/g," ");
  const electricity=/\b(?:electric\w*|elektric\w*|electri\w*|stroom\w*|elia|epex|belpex|energie|energy)\b/.test(q);
  const prices=/\b(?:price\w*|prijs\w*|prijzen|prix|tariff\w*|tarie\w*|tarif\w*|(?:elektriciteits|stroom|energie)(?:prijs|prijz|tarie)\w*)\b/.test(q);
  if(electricity&&(prices&&/\b(?:day ahead|dayahead|spot|epex|belpex|jour suivant|veille|dag vooruit|dagvooruit)\b/.test(q)||/\b(?:spotprijs\w*|dagvooruitprijs\w*|dayaheadprijs\w*|spotmarktprijs\w*)\b/.test(q)))
    return {status:"unsupported_measure",tool:"electricity_grid",measure:"day_ahead_market_price",note:"Elia imbalance settlement prices are not day-ahead or spot-market electricity prices. electricity_grid does not supply the latter."};
  if(electricity&&(prices&&/\b(?:household\w*|residential|retail|domestic|particulier\w*|menage\w*|huishoud\w*|residentiel\w*|consumer\w*|consument\w*)\b/.test(q)||/\b(?:huishoudtarief\w*|consumententarief\w*)\b/.test(q)))
    return {status:"unsupported_measure",tool:"electricity_grid",measure:"retail_electricity_tariff",note:"National grid load and imbalance prices are not retail electricity tariffs or household bills."};
  if(electricity&&/\b(?:outage\w*|blackout\w*|stroompanne\w*|stroomstoring\w*|stroomonderbreking\w*|panne (?:de |d )?electricite|coupure (?:de |d )?courant)\b/.test(q))
    return {status:"unsupported_measure",tool:"electricity_grid",measure:"electricity_outage",note:"electricity_grid supplies national transmission-system measurements and forecasts, not outage locations or address-level service status."};
  return null;
}
// Historical analytical access is distinct from catalogue ranking. Match only
// specific series, not generic "historical data" or a modern price request.
export function historicalQueryHint(query,{scope="datasets",topic=null,year=null,lang=null}={}){
  if(!["datasets","all"].includes(scope)||lang)return null;
  const q=String(query??"").normalize("NFKD").replace(/[\u0300-\u036f]/g,"").toLowerCase();
  const dates=[...q.matchAll(/\b(?:18|19|20)\d{2}\b/g)].map(m=>Number(m[0]));
  if(year)dates.push(year);
  const historic=/\b(historic\w*|historis\w*|ancien\w*|archive\w*|vroeger\w*)\b/.test(q)||dates.some(y=>y<=2006);
  if(!historic)return null;
  const overlaps=(first,last)=> (!year||year>=first&&year<=last)&&(!dates.length||Math.min(...dates)<=last&&Math.max(...dates)>=first);
  const selectedYears=ys=>ys.some(y=>(!year||y===year)&&(!dates.length||y>=Math.min(...dates)&&y<=Math.max(...dates)));
  const allowed=t=>!topic||topic===t;
  if(allowed("transport")&&selectedYears([1965,1970,1975,1980,1985,1990,1995,1997,1998,1999,2000,2002,2003,2004,2005,2006])&&
    (/\b(inland (?:waterway|navigation|freight)|binnenscheepvaart|binnenvaart|navigation interieure|transport fluvial)\b/.test(q))&&
    /\b(freight|goods|cargo|tonne\w*|goederen\w*|vracht\w*|marchandise\w*|fret|transport)\b/.test(q))
    return {name:"historical_statistics",dataset:"inland_navigation",why:"Digitized Statbel inland freight observations exist for selected years 1965–2006, not a continuous series. Query historical_statistics with dataset inland_navigation; definitions change over time."};
  if((allowed("population")||allowed("other"))&&overlaps(1973,1986)&&
    /\b(television|tv|televisie|televisietoestel\w*|televisionstoestel\w*)\b/.test(q)&&
    /\b(registr\w*|licen[cs]\w*|vergunning\w*|toestel\w*|redevance\w*|enregistrement\w*)\b/.test(q))
    return {name:"historical_statistics",dataset:"television_registrations",why:"Digitized national television registration/licence totals cover 1973–1986. Query historical_statistics with dataset television_registrations; the definition changes in 1977."};
  if(allowed("economy")&&overlaps(1975,2004)&&
    ((/\b(property|real estate|houses?|apartments?|farmland|pasture|vastgoed|woonhuizen|huizen|appartementen|bouwgrond\w*|landbouwgrond\w*|immobilier|immobiliers|maisons|appartements|terrains)\b/.test(q)&&
    /\b(sales?|sold|price\w*|transaction\w*|verko\w*|prijs\w*|vente\w*|prix|vendu\w*)\b/.test(q))||/\b(vastgoedverkopen|vastgoedtransacties|huizenprijzen|woningprijzen|vastgoedprijzen|woningverkopen)\b/.test(q))){
    const regional=/\b(region\w*|provinc\w*|district\w*|arrondissement\w*|gewest\w*)\b/.test(q);
    // The regional PDF preview covers only selected years. Do not promise
    // municipality-level data or present modern median prices as historic.
    if(/\b(municipalit\w*|gemeent\w*|commune\w*)\b/.test(q)||regional&&!selectedYears([1983,1995,1996,1997,1998,1999,2000]))return null;
    return {name:"historical_statistics",dataset:regional?"property_sales_regional":"property_sales",why:regional?"Digitized regional/provincial/arrondissement property counts and proceeds cover selected years only (1983 and 1995–2000); use historical_statistics with property_sales_regional and a REFNIS area.":"Digitized national property sales, proceeds and average prices cover selected observations 1975–2004. Use historical_statistics with property_sales; these are printed edition values, not modern median prices."};
  }
  return null;
}


const STOP=new Set(["the","de","het","een","van","voor","en","et","du","des","le","la","les","of","and","for","in","op","au","aux","par","sur","per","by","a","an","to","with","dans","om","te","is","are"]);
const norm=s=>String(s??"").normalize("NFKD").replace(/[̀-ͯ]/g,"").toLowerCase();
// Identity must preserve word order, repeated terms and stopwords. The
// lexical tokenizer below intentionally does not, so never use it for identity.
export const titleIdentity=s=>norm(s).replace(/[^a-z0-9]+/g," ").trim();
export const isVmmPublisher=s=>/^(?:flanders environment agency|vlaamse milieumaatschappij|vmm)(?: vmm)?$/.test(titleIdentity(s));
/** "personenbelasting" (income tax) shares its first six letters with "personenwagens" (cars): these compounds are never matched by prefix. */
const PERSON_COMPOUND=/^personen[a-z]{4,}/;
/** Words of a spoken question that name no subject. They would use up the few words a search ranks ("which municipality has the lowest ..."). */
const QUESTION_WORDS=new Set("which what who where when how much many has have had does do did can could should it its or than there we our you your i my me welke welk wat wie waar wanneer hoe hoeveel heeft hebben kan kunnen moet er of dan wij we onze ons ik mijn je jouw quel quelle quels quelles qui quoi ou quand comment combien ont fait font peut doit il elle nous notre nos je mon ma mes lowest highest cheapest best laagste hoogste goedkoopste beste moins cher meilleur meilleure".split(" "));
/** The words that carry the subject, when a question is longer than a search can rank; otherwise the words as they are. */
export function subjectWords(tokens,places=new Set()){
  if(tokens.length<=MAX_QUERY_TOKENS)return tokens;
  const kept=tokens.filter(t=>!QUESTION_WORDS.has(t));if(kept.length<2)return tokens;
  return[...kept.filter(t=>!places.has(t)),...kept.filter(t=>places.has(t))];
}
export function tokenize(text,{cap=40}={}){
  const out=[];
  for(const w of norm(text).split(/[^a-z0-9]+/)){
    if(w.length<2||STOP.has(w)||out.includes(w))continue;
    out.push(w);if(out.length>=cap)break;
  }
  return out;
}
/** Tokens of 7+ characters are also indexed by a 6-character prefix so "bevolking" finds "bevolkingsaantal". */
export const prefixKey=t=>t.length>=7?"~"+t.slice(0,6):null;
export const tokenShard=token=>{const k=token.replace(/^~/,"").slice(0,2).replace(/[^a-z0-9]/g,"_");return k.length<2?k+"_":k};
export function idShard(id){
  let h=0x811c9dc5;for(let i=0;i<id.length;i++){h^=id.charCodeAt(i);h=Math.imul(h,0x01000193)>>>0}
  return(h&0xff).toString(16).padStart(2,"0");
}

const jsonResponse=(body,status=200,extra={})=>new Response(JSON.stringify(body),{status,headers:{"content-type":"application/json; charset=utf-8","access-control-allow-origin":"*","cache-control":"no-store",...extra}});
const rpcError=(id,code,message)=>jsonResponse({jsonrpc:"2.0",id:id??null,error:{code,message}});

// Per-request budget: every asset read goes through here so no query can exceed the subrequest limit.
export function makeReader(env,origin){
  let reads=0;const cache=new Map(),stats={cache_hits:0,parse_ms:0,freeze_ms:0};
  return{origin,stats,
    get reads(){return reads},
    async json(pathname){
      if(cache.has(pathname)){stats.cache_hits++;return cache.get(pathname)}
      const hit=sharedGet(env?.ASSETS,pathname);
      if(hit!==undefined){stats.cache_hits++;cache.set(pathname,hit);return hit}
      if(reads>=MAX_ASSET_READS)return null;
      reads++;
      // Search synonym groups often ask for the same shard concurrently. Register
      // the in-flight promise before fetching so it is fetched/parsed only once.
      const pending=(async()=>{
        let v=null;
        try{const r=await env.ASSETS.fetch(new Request(origin+pathname));if(r.ok){
          const text=await r.text(),t0=performance.now(),parsed=JSON.parse(text),t1=performance.now();
          v=deepFreeze(parsed);stats.parse_ms+=t1-t0;stats.freeze_ms+=performance.now()-t1;
          sharedSet(env?.ASSETS,pathname,v,text.length);
        }}catch{v=null}
        return v;
      })();
      cache.set(pathname,pending);
      return pending;
    }
  };
}
// Parsed shards are immutable for the life of a deployment, so an isolate keeps the most recently used ones: repeat searches then skip
// both the asset read and the JSON parse. Keyed per ASSETS binding (tests use several). Bounded by the JSON size of what it holds
// (12 MB of JSON is roughly 30-50 MB of heap; an isolate has 128 MB), least recently used first out; failed reads are not kept.
const SHARED_MAX_BYTES=12*1024*1024,sharedByAssets=new WeakMap();
function sharedGet(assets,key){
  const c=assets&&sharedByAssets.get(assets),e=c?.map.get(key);
  if(!e)return undefined;
  c.map.delete(key);c.map.set(key,e);return e.v;
}
function sharedSet(assets,key,v,bytes){
  if(!assets||typeof assets!=="object"||bytes>SHARED_MAX_BYTES/8)return;
  let c=sharedByAssets.get(assets);if(!c)sharedByAssets.set(assets,c={map:new Map(),bytes:0});
  const old=c.map.get(key);if(old){c.bytes-=old.bytes;c.map.delete(key)}
  c.map.set(key,{v,bytes});c.bytes+=bytes;
  for(const [k,e] of c.map){if(c.bytes<=SHARED_MAX_BYTES)break;c.map.delete(k);c.bytes-=e.bytes}
}
// Frozen so no tool can change a cached shard for later requests (a write would throw: modules run in strict mode).
function deepFreeze(v){if(v&&typeof v==="object"&&!Object.isFrozen(v)){Object.freeze(v);for(const k in v)deepFreeze(v[k])}return v}

const SEARCH_SCHEMA={type:"object",properties:{
  query:{type:"string",description:"Words in Dutch, French or English, e.g. 'population by municipality' or 'bevolking gemeente'."},
  scope:{type:"string",enum:["datasets","maps","publications","research","metadata","all"],description:"Kind of record. Default 'datasets'."},
  topic:{type:"string",description:"Optional topic id: geology, water, energy, transport, health, population, economy, environment, agriculture, education, government, places, other."},
  open_licence_only:{type:"boolean",description:"Only records whose licence permits reuse (open or share-alike)."},
  covers_year:{type:"integer",minimum:1800,maximum:2100,description:"Only records whose data covers this year (the period the publisher declares, or the dates read from the file). Records with no known period are left out."},
  language:{type:"string",enum:["nl","fr","en","de"],description:"Only records whose publisher declares this language. Records with no declared language are left out."},
  limit:{type:"integer",minimum:1,maximum:MAX_LIMIT,description:"Number of results, default 10."}
},required:["query"]};
const TOOLS=[
  {
    name:"search_datasets",title:"Search Belgian open datasets",
    description:"Search Belgian open data (records from federal, regional and local publishers: hand-reviewed national registers, data.gov.be and directly harvested portals) in Dutch, French or English. Use catalogue_overview for current record counts. For common needs such as population, the enterprise register (KBO/BCE), air quality, unemployment or train punctuality, the official reference source is listed first, marked authoritative_source, with a guidance block saying who publishes it and the usual pitfalls. Scope 'datasets' (default) means data files and APIs; map layers, PDF publications, research supplements and metadata-only records are separate scopes. Results are catalogue metadata and link-check evidence, not statements about data correctness. Examples: {\"query\":\"bevolking per gemeente\"}; {\"query\":\"thuisbatterij\"}; {\"query\":\"census 2021\",\"open_licence_only\":true}; {\"query\":\"wegenregister\",\"scope\":\"maps\"}; {\"query\":\"luchtkwaliteit\",\"topic\":\"environment\",\"limit\":5}.",
    inputSchema:SEARCH_SCHEMA,annotations:{title:"Search Belgian open datasets",readOnlyHint:true,destructiveHint:false,openWorldHint:false}
  },
  {
    name:"get_dataset",title:"Get one dataset record",
    description:"Full catalogue record for one dataset id from search_datasets: publisher, licence and what it allows, update cycle, contact, description, file links, publisher-declared columns, link-check evidence, and whether preview_dataset can read the file. For files checked weekly it adds a dataset card computed from the file itself: whether it is overdue against its declared update cycle, the period the data covers, join keys (NIS municipality codes incl. pre-2025 codes, enterprise numbers, postcodes, coordinates), sparse and constant columns, column changes since the last check, and quotable facts each with its evidence. Fields the publisher leaves empty are listed under not_declared_by_publisher with the source page; for analysis over the whole file, the analysis block gives download links and the domains a sandbox must allow. Example: {\"id\":\"national:d04b704a-1672-4567-bf0d-9a9452618812\"}.",
    inputSchema:{type:"object",properties:{id:{type:"string",description:"Dataset id as returned by search_datasets."}},required:["id"]},annotations:{title:"Get one dataset record",readOnlyHint:true,destructiveHint:false,openWorldHint:false}
  },
  {
    name:"preview_dataset",title:"Preview the rows of a dataset file",
    description:"Read the first rows of a dataset's CSV/TSV file directly from the publisher and return the column names, inferred column types, the delimiter and encoding, and up to 20 sample rows as published. Works for datasets whose get_dataset record shows preview_available: true. Normally reads the first 64 KiB (up to 256 KiB only when the first CSV record is very wide), so it shows structure and example values, not totals over the whole file; for those, its analysis block gives the download links, a DuckDB query in the file's own dialect and the domains to allow in a sandbox. Example: {\"id\":\"national:d04b704a-1672-4567-bf0d-9a9452618812\",\"rows\":5}.",
    inputSchema:{type:"object",properties:{
      id:{type:"string",description:"Dataset id as returned by search_datasets or get_dataset."},
      rows:{type:"integer",minimum:1,maximum:MAX_PREVIEW_ROWS,description:"Number of sample rows, default 10."}
    },required:["id"]},annotations:{title:"Preview the rows of a dataset file",readOnlyHint:true,destructiveHint:false,openWorldHint:true}
  },
  {
    name:"catalogue_overview",title:"Catalogue overview",
    description:"Counts of the catalogue by scope and topic, the date it was built, and when file links were last checked: what is available and how fresh the evidence is.",
    inputSchema:{type:"object",properties:{}},annotations:{title:"Catalogue overview",readOnlyHint:true,destructiveHint:false,openWorldHint:false}
  },
  {
    name:"contact_publisher",title:"Draft a message to a dataset's publisher",
    description:"Prepare a message to the people who publish a dataset, for the user to send themselves: the contact the publisher declared in its catalogue record (never a guessed address), a polite draft in the publisher's language (Dutch, French, English or German) naming the dataset, file, issue and the evidence checked, and a mailto: link. Nothing is sent by this tool. Use it when the user wants to report a problem (stale data, broken link, missing units or metadata, wrong values) or ask the publisher a question. Run get_dataset or preview_dataset first and pass what they showed as evidence; the answer says what to check before writing. Show the draft to the user to edit and send; send one message per problem, not one per related dataset. Example: {\"id\":\"national:d04b704a-1672-4567-bf0d-9a9452618812\",\"issue\":\"metadata\",\"details\":\"The record says 2019 but the file has 2026 data.\"}.",
    inputSchema:{type:"object",properties:{
      id:{type:"string",description:"Dataset id from search_datasets or get_dataset."},
      issue:{type:"string",enum:ISSUE_IDS,description:"What the message is about: stale, access, metadata, units, values, missing, schema, licence or question."},
      details:{type:"string",description:"What is wrong or what the user wants to know, in the user's words (at most 1,500 characters)."},
      evidence:{type:"array",items:{type:"string"},maxItems:5,description:"Up to 5 facts checked with the other tools, each with its source, e.g. 'preview_dataset: TIMESTAMP_EXTRACT goes up to 2026-11-01, catalogue says 2019-01-21'."},
      language:{type:"string",enum:LANGS,description:"Language of the draft; default the publisher's (Dutch for Flemish bodies, French for Walloon and Brussels ones, else English)."}
    },required:["id","issue"]},annotations:{title:"Draft a message to a dataset's publisher",readOnlyHint:true,destructiveHint:false,openWorldHint:false}
  },
  {
    name:"report_data_issue",title:"Report a data problem to its publisher (confirmed by email)",
    description:"File a report about a dataset for the publisher, on the user's behalf. Call it only when the user has asked to report the problem through this service and has given their own email address. Nothing reaches the publisher until the user confirms: a confirmation link is emailed to them, and an unconfirmed report is deleted after 48 hours. Confirmed reports go out in one weekly digest per publisher, to the address declared in its catalogue record, merged with other reports of the same issue. Limits: 3 reports per person a day. To let the user send a message themselves instead, use contact_publisher.",
    inputSchema:{type:"object",properties:{
      id:{type:"string",description:"Dataset id from search_datasets or get_dataset."},
      issue:{type:"string",enum:ISSUE_IDS,description:"What is wrong: stale, access, metadata, units, values, missing, schema, licence or question."},
      details:{type:"string",description:"What is wrong, specifically (file, columns, rows or dates), 20 to 1,500 characters, in the user's words."},
      evidence:{type:"array",items:{type:"string"},maxItems:5,description:"Up to 5 facts checked with the other tools, each with its source."},
      reporter_email:{type:"string",description:"The user's own email address, given by the user for this report; the confirmation link is sent there."},
      share_email_with_publisher:{type:"boolean",description:"Default false. True only if the user agrees that the publisher may see their address to reply."},
      language:{type:"string",enum:LANGS,description:"Language of the report in the digest; default the publisher's."}
    },required:["id","issue","details","reporter_email"]},annotations:{title:"Report a data problem to its publisher",readOnlyHint:false,destructiveHint:false,idempotentHint:false,openWorldHint:true}
  },
  {
    name:"send_feedback",title:"Send feedback to Belgium Data Desk",
    description:"Send a short note from the user to the makers of Belgium Data Desk: what was missing or wrong in an answer, or a suggestion. Use it when the user asks to send feedback, or offer it once when this connector could not give what the user needed. First show the user the exact text; call this only after they clearly agree to send that text. Leave out names, addresses, contact details and anything else personal, and do not add parts of the conversation the user has not seen in the text. Stored: the text, the tool it is about and the date, for up to 12 months; nothing about the sender, so nobody can reply. Returns a reference with which the user can have the note deleted. For a problem in a publisher's own data, use contact_publisher instead.",
    inputSchema:{type:"object",properties:{
      message:{type:"string",minLength:FEEDBACK_LIMITS.minChars,maxLength:FEEDBACK_LIMITS.maxChars,description:"The exact text the user saw and agreed to send, 10 to 1,000 characters, in any language. Example: 'I needed house prices per neighbourhood, not only per municipality.'"},
      about_tool:{type:"string",description:"Optional: name of the tool of this server the note is about, e.g. 'real_estate_prices'."},
      user_confirmed:{type:"boolean",description:"True only if the user saw this exact text and agreed to send it. Otherwise nothing is sent."}
    },required:["message","user_confirmed"]},annotations:{title:"Send feedback to Belgium Data Desk",readOnlyHint:false,destructiveHint:false,idempotentHint:false,openWorldHint:false}
  },
  // Live answer tools: one definition per file in tools/, listed in tools/index.mjs.
  ...LIVE_TOOLS.map(toMcpTool),
  // Compatibility with ChatGPT deep research / company knowledge, which expect exactly these two tools.
  {
    name:"search",title:"Search (deep-research compatible)",
    description:"Search Belgian open-data records. Returns result ids, titles and landing-page URLs; use fetch with an id for the full record.",
    inputSchema:{type:"object",properties:{query:{type:"string",description:"Search query."}},required:["query"]},annotations:{title:"Search",readOnlyHint:true,destructiveHint:false,openWorldHint:false}
  },
  {
    name:"fetch",title:"Fetch (deep-research compatible)",
    description:"Fetch the full catalogue record for an id returned by search.",
    inputSchema:{type:"object",properties:{id:{type:"string",description:"Record id from search."}},required:["id"]},annotations:{title:"Fetch",readOnlyHint:true,destructiveHint:false,openWorldHint:false}
  }
];

const TRUST_NOTE="Evidence, not correctness: tier 'ready' means a file link answered with the declared format when checked (see link_check); topic is auto-assigned; SQL analysis runs in the visitor's browser, not here. Relay paths serve CSV/TSV up to 8 MiB.";
const SCOPE_OF_KIND={"map-service":"maps",publication:"publications",research:"research","metadata-only":"metadata"};
const isOpen=doc=>!doc.lc&&(doc.lf==="open"||doc.lf==="open-sharealike");
const NOT_DECLARED="not declared by the publisher";
/** What a licence allows in one sentence, and the page that states it, so an assistant can answer "may I use this?" from the record. */
const licenceFacts=(d,x={})=>{
  const id=normalizeLicense(d.l).id,url=x.lrev?.url||LICENSE_URLS[id]||null;
  const allows=!d.l?"No licence is stated in the catalogue record. That is not permission to republish: check the publisher's page or ask the publisher."
    :d.lc||x.lcf?"Copies of this dataset state different licences; check the publisher's page before reuse."
    :LICENCE_ALLOWS[id]||LICENSE_FAMILY_NOTE[d.lf]||LICENSE_FAMILY_NOTE.custom;
  return{allows,...(url?{terms_url:url}:{})};
};
const LICENCE_ALLOWS={
  cc0:"Any reuse, commercial too; no attribution required.","odc-pddl":"Any reuse, commercial too; no attribution required.","no-conditions":"Any reuse, commercial too; no conditions apply.",
  "cc-by":"Any reuse, commercial too, if you name the publisher.","odc-by":"Any reuse, commercial too, if you name the publisher.","elia-open-data":"Any reuse, commercial too, if you name the publisher.",
  "flemish-free-reuse":"Any reuse, commercial too, free of charge, if you name the source.","fluvius-open-data":"Any reuse, commercial too, if you name Fluvius and the date of the last update.",
  "cc-by-sa":"Any reuse, commercial too, if you name the publisher and share adapted versions under the same licence.",odbl:"Any reuse, commercial too, if you name the source and share adapted databases under the same licence.",
  "own-free-reuse":"Any reuse, commercial too, if you name the source and the date of the information.","own-source-credit":"Use with the source named; the terms do not clearly cover every kind of reuse, so read them before commercial use.",
  "own-personal":"Personal use only, with the source named; ask the publisher for anything else.","own-permission":"Only with the publisher's prior written permission.","own-agreement":"Only under an agreement with the publisher.",
  "own-non-commercial":"Internal, non-commercial use only, with the publisher named."
};
/** Digitized archive tables: the catalogue record is hand-written, the values are not individually reviewed. */
const digitizedScope=id=>/^curated:vecture-digitized-/.test(String(id))?{hand_reviewed_scope:"catalogue description only: the values were digitized automatically from scanned Statbel PDFs and published only where the printed tables' own arithmetic or several PDFs confirm them; they were not reviewed one by one. Each row names its source page."}:{};
const structuredHint=id=>id===VAT_ID?{name:"vat_enterprise_statistics",why:"Reviewed annual 2025 VAT counts and movements by head-office region and NACE-BEL 2025 section only. Not municipal, employer-class, legal-form, historical or NACE 2008 statistics."}:id===BANKRUPTCY_ID?{name:"bankruptcy_statistics",why:"Reviewed monthly bankruptcy and worker-loss counts (not rates) are directly queryable by REFNIS geography and NACE section; use get_dataset for source coverage and revision evidence."}:STRUCTURED_IDS.includes(id)?{name:"query_structured_dataset",why:"Reviewed historical transaction counts are directly queryable by explicit XLSX/ZIP edition. Use get_dataset for observed coverage and source comparison."}:null;
const COVERAGE_BASIS={start_only:"Publisher start boundary only; end unknown, not evidence of later observations.",end_only:"Publisher end boundary only; start unknown, not evidence of earlier observations.",ongoing_description:"Explicit ongoing series in the reviewed description; year bounds are not proof that each year has published observations."};
const summary=(d,year=null)=>({id:d.id,title:d.t,publisher:d.p,...(environmentalSourceEvidence(d.id)?{reviewed_data_role:environmentalSourceEvidence(d.id).role,reviewed_geographic_scope:environmentalSourceEvidence(d.id).geography}:{}),...(datasetLifecycle(d.id,d.w)?{dataset_lifecycle:datasetLifecycle(d.id,d.w)}:{}),...(datasetTemporalSemantics(d.id,d.w)?{time_coverage_role:"observation_or_forecast_valid_time",time_coverage_note:"Indexed date bounds may include forecasts, not just measured observations."}:{}),kind:d.k||"dataset",topic:d.tp,formats:d.f,licence:d.l||NOT_DECLARED,licence_family:d.lf||"unknown",...(d.lc?{licence_conflict:true}:{}),...(d.ls?{licence_suggestion:{...d.ls,note:"Publisher-wide pattern only; not dataset-specific permission."}}:{}),access_tier:d.tier||null,updated:d.u||null,...(d.ub?{updated_basis:d.ub}:{}),...(d.qw?{data_quality_warning:d.qw}:{}),...(d.rp?{data_availability:REGISTER_NOTE}:{}),
  ...(d.ld?{latest_data:d.ld}:{}),...(d.dr?{record_refresh:{...d.dr,note:"Refresh label, not observation coverage."}}:{}),...(mapEditionEvidence(d.t,d.y)?{map_edition:mapEditionEvidence(d.t,d.y)}:{}),...(d.et?{event_date_bounds:{...d.et,note:"Commissioning dates in the observed register, not historical stock coverage."}}:{}),...(d.tr?{temporal_role:d.tr,temporal_role_note:"Snapshot reference dates are not continuous reporting periods."}:{}),...(d.dg?{disagreements:d.dg,disagreements_note:"Data checks to review: "+d.dg+(d.dg>1?" points":" point")+"; get_dataset lists them."}:{}),
  ...(d.y?{covers_years:d.y,...(d.ym?{covers_years_from:"read from the file"}:{}),...(d.yb?{coverage_basis:d.yb,coverage_note:COVERAGE_BASIS[d.yb]}:{})}:{}),...(d.fy?{file_observed_years:d.fy,file_coverage_note:"Reporting-year bounds from a whole-file profile; not a guarantee of observations for every intervening year."}:{}),...(d.fyv?{observed_year_labels:d.fyv,observed_year_note:"Labels in the selected whole-file reporting column, not proof of complete observations."}:{}),...(d.ry?{reviewed_observation_years:d.ry,reviewed_observation_note:"Dated measured-value spot checks, not full-year coverage."}:{}),...(year?{requested_year_evidence:yearCoverageEvidence(d,year)}:{}),...(d.oy?{reviewed_distribution_years:d.oy,reviewed_coverage_note:"Observed year bounds per reviewed edition; not a guarantee of every category, area or period. The publisher-declared period is retained separately."}:{}),...(d.lg?{languages:d.lg}:{}),...(d.ar?{access_rights:d.ar}:{}),
  ...(structuredHint(d.id)?{structured_query:structuredHint(d.id)}:TABLE_OF_RECORD[d.id]?{structured_query:{name:"historical_statistics",dataset:TABLE_OF_RECORD[d.id]}}:{}),hand_reviewed:!!d.c,...digitizedScope(d.id),landing_page:d.w||null,snippet:d.s||""});
/** Search filters on the period a record covers and its language. Records that declare neither are left out when the filter is set. */
const yearInRange=(range,year)=>Array.isArray(range)&&range[0]<=year&&year<=range[1];
export function yearCoverageEvidence(d,year){
  if(!year)return null;
  const labels=Array.isArray(d?.fyv)?d.fyv:null;
  const declared=!d?.ym&&yearInRange(d?.y,year);
  const observed=labels?.includes(year)||false;
  const reviewed=Object.values(d?.oy||{}).some(r=>yearInRange(r,year));
  const sampled=d?.ry?.includes(year)||false;
  const bounds=!labels&&(yearInRange(d?.fy,year)||d?.ym&&yearInRange(d?.y,year));
  return {requested_year:year,status:sampled?"reviewed_observation_sample":observed?"observed_label":reviewed?"reviewed_edition_bounds":declared?"declared_period":bounds?"profile_bounds_only":"not_established",
    ...(labels&&!observed?{selected_file_label_not_observed:true}:{}),
    note:sampled?"A measured-value spot check establishes some observations in this year, not complete year coverage or other geographic/measure selections.":"A reporting-year label or period bound does not establish a nonmissing value for a requested geography, measure or category."};
}
export const coversYear=(d,year)=>!year||yearCoverageEvidence(d,year).status!=="not_established";
export const inLanguage=(d,lang)=>!lang||(d?.lg||[]).includes(lang);

async function postings(reader,token,shards){
  const shard=tokenShard(token);
  if(!shards.has(shard))shards.set(shard,await reader.json("/mcp/t/"+shard+".json")||{});
  return shards.get(shard)[token]||[];
}

// Members of one numbered series (e.g. 1,600 near-identical map layers) collapse to the best-scoring member plus a count.
function collapseCollections(scored,year=null){
  const out=[],seen=new Map();
  for(const x of scored){
    const sid=x.d.sid,key=sid&&(/^(same|copy):/.test(sid)?sid+"|"+JSON.stringify(x.d.y||null)+"|"+(x.d.yb||""):sid);
    if(key&&seen.has(key)){const first=seen.get(key);first.more_in_collection=(first.more_in_collection||0)+1;continue}
    const s={...summary(x.d,year),...(x.partial?{matches_only:x.partial}:{}),...(x.concepts?.length?{reviewed_concept_matches:x.concepts,match_basis:x.exactTitle?"exact_title":"reviewed_catalogue_concept",catalogue_not_observation_evidence:true}:{})};if(key)seen.set(key,s);out.push(s);
  }
  return out;
}

// Route explicit category-specific transaction counts for a verified historical
// arrondissement. Never discard unknown qualifiers or infer a district from a city.
export function districtCountIntent(query,coverageYear=null){
  let q=String(query??"").normalize("NFKD").replace(/[\u0300-\u036f]/g,"").toLowerCase().trim().replace(/[?.!]$/,"").trim().replace(/\s+/g," ");
  // Explicit suffixes only. The caller must choose any omitted period or edition.
  const editionMatch=/ (xlsx|zip|compare)$/.exec(q);
  if(editionMatch)q=q.slice(0,editionMatch.index);
  const periodMatch=/ (q[1-4]|s[12]|y|annual|yearly|jaarlijks|annuel)$/.exec(q);
  if(periodMatch)q=q.slice(0,periodMatch.index);
  const period=periodMatch?(/^(q[1-4]|s[12])$/.test(periodMatch[1])?periodMatch[1].toUpperCase():"Y"):null;
  const dates=/(?: (?:from|van|de|in|en))? ((?:19|20)\d{2})(?:(?: *[-–—] *| (?:to|tot|a|through) | )((?:19|20)\d{2}))?$/.exec(q);
  const first=dates?Number(dates[1]):coverageYear,last=dates?Number(dates[2]??dates[1]):coverageYear;
  if(!Number.isInteger(first)||!Number.isInteger(last)||first>last||
    (coverageYear!=null&&(coverageYear<first||coverageYear>last)))return null;
  const body=(dates?q.slice(0,dates.index):q).trim().replace(/^(?:historical|historic|historische|historisch|historiques?) /,"");
  const categories=[
    ["houses","(?:ordinary houses?|houses?|woonhuizen|huizen|maisons(?: d'habitation)?)"],
    ["apartments","(?:apartments?|flats?|appartementen|appartements?)"],
    ["villas","(?:villas?|villa's)"],
    ["building_land","(?:building land|building plots?|bouwgrond(?:en)?|terrains? a batir)"]
  ];
  for(const [scope,category] of categories){
    const subject="(?:(?:aantal verkochte|verkoop(?: van)?|verkopen(?: van)?|nombre de ventes de|ventes? de|number of sales of|sales of) "+category+"|"+category+" (?:transactions|sales))";
    const before=new RegExp("^"+subject+" (?:(?:in|per|par|by|dans) )?(?:district|arrondissement) (?:(?:of|de) |d['’])?(.+)$");
    const after=new RegExp("^"+subject+" (?:(?:in|per|par|by|dans) )?(.+) (?:district|arrondissement)$");
    const match=before.exec(body)||after.exec(body);
    if(match)return {scope,label:match[1],year_from:first,year_to:last,...(period?{period}:{}),...(editionMatch?{edition:editionMatch[1]}:{})};
  }
  return null;
}

// A small, explicit grammar for published bankruptcy counts. The source
// uses as-published codes, not harmonized municipality history.
export function bankruptcyCountIntent(query){
  const q=norm(query).trim().replace(/[?.!]$/,"").trim().replace(/\s+/g," ");
  const m=/^(?:number of |aantal |nombre de )?(?:bankruptcies|bankruptcy counts|faillissementen|faillites)(?: (?:in|of|van|de|en))? (?:(municipality|gemeente|commune|province|provincie|region|gewest|country|land|district|arrondissement) )?(.+?)(?: (?:in|en|op))? ((?:19|20)\d{2}-(?:0[1-9]|1[0-2])(?: (?:to|tot|a|through) (?:19|20)\d{2}-(?:0[1-9]|1[0-2]))?|[a-z]+ (?:19|20)\d{2})(?: nace ([a-u]|all|\?))?$/.exec(q);
  if(!m)return null;
  const levels={municipality:"municipality",gemeente:"municipality",commune:"municipality",province:"province",provincie:"province",region:"region",gewest:"region",country:"country",land:"country",district:"district",arrondissement:"district"};
  const monthNames=["january januari janvier","february februari fevrier","march maart mars","april avril","may mei mai","june juni juin","july juli juillet","august augustus aout","september septembre","october oktober octobre","november novembre","december decembre"];
  let [first,last]=m[3].split(/ (?:to|tot|a|through) /);
  if(!/^\d{4}-\d{2}$/.test(first)){
    const [name,y]=first.split(" "),i=monthNames.findIndex(names=>names.split(" ").includes(name));
    if(i<0)return null;
    first=y+"-"+String(i+1).padStart(2,"0");
  }
  last=last||first;
  if(first>last)return null;
  return {label:m[2],level:levels[m[1]]||null,month_from:first,month_to:last,nace_section:(m[4]||"ALL").toUpperCase()};
}
// Remove explicit downstream software context, not arbitrary catalogue
// subjects (e.g. textile fabric), title identity, or explicit conjunctions.
export function stripDownstreamContext(q){
  if(/\s+AND\s+/.test(q))return q;
  const contextual=q.replace(/\s+(?:for|in|using|with|voor|met|dans|pour|avec)\s+(?:Microsoft\s+Fabric|Microsoft\s+Power\s+BI|Power\s+BI)\s*[?.!]?\s*$/i,"")
    .replace(/^\s*(?:Microsoft\s+Fabric|Microsoft\s+Power\s+BI|Power\s+BI)\s*:\s*/i,"").trim();
  return contextual||q;
}
/** Dataset search; a question about regional GDP also gets the figures themselves (regional-gdp.mjs), beside the datasets found. */
export async function searchDatasets(reader,args={}){
  const out=await searchWithFigures(reader,args);
  // The digitized archive tables answer where nothing else settled the question; a reviewed observation or another tool goes first.
  // The one exception: belgian_statistics is offered for any question about population or income, but it has only recent years: the archive has population 1966–1991 and income 1969–2004.
  const query0=String(args?.query||"").slice(0,200),current=out?.related_tool?.name==="belgian_statistics"&&["population_movement","taxable_income"].includes(tableFor(query0));
  if(!out||out.error||!Array.isArray(out.results)||out.related_tool&&!current||args?.language||args?.open_licence_only||!["datasets","all"].includes(args?.scope||"datasets")||
    Object.keys(out).some(k=>k.endsWith("_observation")||k==="analytical_capability_limit"))return out;
  if(args?.topic&&!["transport","agriculture","economy","population","other"].includes(args.topic))return out;
  const year=Number.isInteger(args?.covers_year)?args.covers_year:null;
  const digitized=await digitizedAnswer(reader,query0,out.results,{year}).catch(()=>null);
  if(!digitized)return out;
  const {query,scope,related_tool,...rest}=out,own=r=>digitized.digitized_answer&&TABLE_OF_RECORD[r.id]===digitized.related_tool.dataset;
  // The record the figure comes from goes first, when the search found it.
  return{query,scope,...digitized,...rest,results:[...out.results.filter(own),...out.results.filter(r=>!own(r))]};
}
// Short questions whose words are also dataset titles, so the search settles on files. Whole-query patterns only: anything more specific stays a dataset search.
const RIVER_WORD="(?:rivers?|rivier(?:en)?|rivieres?|canals?|kanaal|meuse|maas|schelde?t?|escaut|leie|lys|dender|dendre|demer|dijle|dyle|ijzer|yser|nete|zenne|senne|rupel|zeeschelde)",
  LEVEL_WORD="(?:water ?levels?|levels?|waterstand(?:en)?|waterpeil(?:en)?|peil|niveaux?(?: d'eau)?|hauteurs?(?: d'eau)?)",LINK="(?: (?:of|in|on|at|van|op|de|du|des|the|la|le|l'|d'|het))*";
const WHOLE_QUESTION=[
  ["electricity_grid",/^(?:nuclear (?:power |energy |electricity )?(?:production|generation|output)|(?:kernenergie|nucleaire) (?:productie|stroomproductie)|production (?:d'electricite )?nucleaire)(?: (?:in|en|of))?(?: (?:belgium|belgie|belgique))?(?: (?:now|today|nu|vandaag|aujourd'hui))?$|^(?:hoeveel )?(?:zonnestroom|zonne-?energie)(?: (?:nu|vandaag))$|^solar (?:power|energy|production) (?:now|today)$/],
  ["river_levels",new RegExp("^(?:(?:current|live|huidige?|actuele?) )?(?:"+RIVER_WORD+" "+LEVEL_WORD+"|"+LEVEL_WORD+LINK+" ?"+RIVER_WORD+")(?: (?:now|today|nu|vandaag|flanders|vlaanderen|flandre))?$")],
  ["flood_risk",/^(?:floods?(?:ing)?(?: (?:risk|risks|maps?|zones?|hazard))?|overstroming(?:en|srisico|sgevaar|skans|skaart|sgebied(?:en)?)?|risques? d'inondations?|inondations?|zones? inondables?)(?: (?:flanders|vlaanderen|flandre))?$/],
  ["bankruptcy_statistics",/^(?:(?:number of|aantal|nombre de) )?(?:bankruptcies|bankruptcy|faillissementen|faillites)(?: (?:in|by|per|par|en))?(?: (?:belgium|belgie|belgique|month|maand|mois|sector|secteur|municipality|gemeente|commune))?$/]];
const WHOLE_WHY={electricity_grid:"electricity_grid gives Elia's figures for Belgium: production by source, load, solar and wind, now or on a past day.",
  river_levels:"river_levels reads the live gauges of Flanders and the Flemish waterways: the level now, its change and the distance to the alarm level.",
  flood_risk:"flood_risk gives the official flood-prone classes at an address in Flanders or Brussels.",
  bankruptcy_statistics:"bankruptcy_statistics gives Statbel's monthly bankruptcies and job losses for Belgium, a region, province, district or municipality, also by sector."};
export function wholeQuestionTool(query){
  const q=String(query||"").normalize("NFD").replace(/[\u0300-\u036f]/g,"").replace(/’/g,"'").toLowerCase().replace(/[?.!]+\s*$/,"").replace(/\s+/g," ").trim();
  const name=WHOLE_QUESTION.find(([,re])=>re.test(q))?.[0];return name?{name,why:WHOLE_WHY[name]}:null;
}
async function searchWithFigures(reader,args={}){
  const out=await searchCatalogue(reader,args);
  if(!out||out.error||!["datasets","all"].includes(args?.scope||"datasets"))return out;
  const year=Number(args?.covers_year),q=String(args?.query||"").slice(0,200),gdp=await gdpAnswer(Number.isInteger(year)&&year>1900&&!q.includes(String(year))?q+" "+year:q,reader).catch(()=>null);
  if(!gdp){
    // An everyday question for one figure gets the tool with its arguments filled in, unless the search already settled or refused a selection.
    const t=out.related_tool,settled=t&&(t.places||t.topic||t.dataset_id)||Object.keys(out).some(k=>k.endsWith("_observation"));
    if(settled||args.topic||args.language||args.open_licence_only||args.covers_year!=null)return out;
    const tax=await taxRoute(args.query,reader).catch(()=>null);if(tax)return{...out,related_tool:tax};
    const business=await bankruptcyRoute(args.query,reader).catch(()=>null)||await eatingPlacesRoute(args.query,reader).catch(()=>null);
    if(business)return sourceFirst(reader,{...out,related_tool:business},Number(args.limit)||10);
    if(businessRentQuestion(args.query)){const {related_tool,...rest}=out;return{...rest,reviewed_query_note:"The rent figures here are for homes. No reviewed source in this catalogue gives the rent of shops, offices or restaurants per municipality."}}
    const route=await figureRoute(args.query,reader).catch(()=>null);
    if(!route&&!t&&out.guidance?.need==="rents per municipality"&&!/\b(?:apartments?|appartement(?:en|s)?|flats?|hous(?:e|es)|huis|huizen|maisons?|studios?|kot(?:en)?)\b/i.test(args.query))return{...out,related_tool:{name:"real_estate_prices",market:"rent",why:"real_estate_prices with market 'rent' gives the median rent of registered leases for a municipality, province or region, and ranks municipalities. It has no average rent."}};
    // A place named beside a live subject used to cost the pointer: "weather" named the tool, "weather Bruges" did not.
    const asked=!route&&await placeRoute(args.query,reader).catch(()=>null);if(asked&&(!t||t.name===asked.name))return{...out,related_tool:asked};
    const whole=!route&&!t&&wholeQuestionTool(args.query);if(whole)return{...out,related_tool:whole};
    return route&&(!t||t.name===route.name)?sourceFirst(reader,{...out,related_tool:route},Number(args.limit)||10):out;
  }
  const {query,scope,...rest}=out;
  return{query,scope,...gdp,...rest};
}
/** The reviewed catalogue record behind a figure. Labour rates have none: the datasets listed cover other ages and periods than the quarterly table they come from. */
const FIGURE_SOURCE={real_estate_prices:t=>t.market==="rent"?"national:1-3-20-GemiddeldeEnMedianeHuurwaardenWoningenGemeenten-LoyersMoyensEtMediansHabitationsCommunes":"national:NodeID1675",belgian_statistics:t=>t.topic==="income"?"curated:statbel-fiscal-income-municipality":t.topic==="profile"?"national:favv-afsca-operators":null,bankruptcy_statistics:()=>BANKRUPTCY_ID};
/** The dataset a figure comes from goes first: word matches alone put a soil map of Hasselt above the sales behind "huizenprijzen Hasselt". */
async function sourceFirst(reader,out,limit){
  const id=FIGURE_SOURCE[out.related_tool.name]?.(out.related_tool);if(!id)return out;
  const rec=await loadRecord(reader,id).catch(()=>null);if(!rec?.d||rec.error||rec.quarantine)return out;
  const first={...summary(rec.d),authoritative_source:true,match_basis:"source_of_related_figure"};
  const {match_note,...rest}=out,results=[first,...(out.results||[]).filter(r=>r.id!==rec.d.id)].slice(0,Math.min(MAX_LIMIT,Math.max(1,limit)));
  return["partial_matches_only","no_results"].includes(out.match_status)?{...rest,match_status:"authoritative_topic_match",results}:{...out,results};
}
async function searchCatalogue(reader,args){
  const rawQuery=String(args?.query||""),q=rawQuery.slice(0,200),scope=["datasets","maps","publications","research","metadata","all"].includes(args?.scope)?args.scope:"datasets";
  const limit=Math.min(MAX_LIMIT,Math.max(1,Number(args?.limit)||10)),intentQuery=normalizeSearchIntent(stripDownstreamContext(q));let tokens=tokenize(intentQuery,{cap:MAX_QUERY_TOKENS});
  const dataScope=scope==="datasets"||scope==="all";
  const topics=["geology","water","energy","transport","health","population","economy","environment","agriculture","education","government","places","other"];
  if(args?.topic!=null&&!topics.includes(args.topic))return{error:"topic must be one of: "+topics.join(", ")+"."};
  // Keep the raw word sequence for VAT vintage parsing; tokenize() deduplicates
  // repeated years and could otherwise confuse NACE 2025 with reference year 2025.
  const explicitYear=Number.isInteger(Number(args?.covers_year))&&Number(args.covers_year)>1000?Number(args.covers_year):null;
  const vatIntent=vatStatisticsIntent(norm(intentQuery).split(/[^a-z0-9]+/).filter(w=>w&&!STOP.has(w)),{referenceYear:explicitYear});
  if(vatIntent?.year&&explicitYear&&vatIntent.year!==explicitYear)return{error:"The VAT statistics reference year in the query conflicts with covers_year. NACE vintage is not a reference year."};
  let year=explicitYear??vatIntent?.year??null;
  const solarYear=dataScope&&rawQuery.length<=200?historicalSolarYear(q):null;
  if(solarYear&&explicitYear&&solarYear.year!==explicitYear)return{error:"Solar production reference year conflicts with covers_year."};
  if(solarYear){year=solarYear.year;tokens=tokenize(normalizeSearchIntent(solarYear.query),{cap:MAX_QUERY_TOKENS});}
  // A deliberately narrow dated population lookup. Do not strip arbitrary
  // qualifiers or treat a reference year as a catalogue edition filter.
  // Population is a stock on 1 January. Normalize only that exact
  // reference-date expression; other days and extra qualifiers remain intact.
  const populationQuery=norm(intentQuery).replace(/ (?:as of |on |op |au )?1 (?:january|januari|janvier) ((?:18|19|20)\d{2})([?.!]?)\s*$/," $1$2");
  const datedPopulation=dataScope&&rawQuery.length<=200&&!args?.language&&!args?.open_licence_only&&(!args?.topic||args.topic==="population")&&!populationDensityIntent(tokenize(intentQuery,{cap:40}))?
    /^\s*(?:population|bevolking|inwoners|habitants|inhabitants|residents)(?:\s+(?:of|in|van|de|du|des))?\s+(.+?)(?:\s+(?:(?:in|en)\s+)?((?:18|19|20)\d{2}))?\s*[?.!]*\s*$/i.exec(populationQuery):null;
  const populationYear=datedPopulation?(datedPopulation[2]?Number(datedPopulation[2]):explicitYear):null;
  const populationIntent=populationYear&&!/^(?:by|per|par|naar)\b|\b(?:grid|raster|sector|dataset|projection|forecast|density|statistical|statistiek|statistique)\b/i.test(datedPopulation[1])?{place:datedPopulation[1],year:populationYear}:null;
  // Reserve these at most two snapshot asset reads before lexical search.
  const populationEvidence=populationIntent?await reviewedPopulationObservation(reader,populationIntent.place,populationYear):null;
  if(populationEvidence?.place&&explicitYear&&populationYear!==explicitYear)return{error:"Population reference year in the query conflicts with covers_year."};
  // A verified place and explicit reference year also constrain the catalogue
  // results. Do not rank a known different edition above historical candidates.
  if(populationEvidence?.place)year=populationYear;
  const foldedIntent=norm(intentQuery);
  const annualReportIntent=/\b(?:annual reports?|yearly reports?|jaarverslag(?:en)?|rapports? annuels?|rapports? annuelles?)\b/.test(foldedIntent);
  const vmmReport=!/^(national|curated|harvest):\S+$/.test(q.trim())&&annualReportIntent&&/\b(?:vmm|vlaamse milieumaatschappij|flanders environment agency)\b/.test(foldedIntent);
  const explicitConjunction=/\s+AND\s+/.test(q);
  const reportQuery=vmmReport?foldedIntent.replace(/\b(?:vlaamse milieumaatschappij|flanders environment agency)\b/g,"vmm"):intentQuery;
  if(vmmReport){
    const years=[...new Set((reportQuery.match(/\b(?:19|20)\d{2}\b/g)||[]).map(Number))];
    if(years.length===1){if(explicitYear&&years[0]!==explicitYear)return{error:"Report reference year in the query conflicts with covers_year."};year=years[0]}
    tokens=tokenize(reportQuery,{cap:MAX_QUERY_TOKENS});
  }
  // A spoken question or a list of towns can be longer than a search ranks: the subject comes first, then the places, and question words are left out.
  let leftOut=null;
  if(!explicitConjunction&&!vmmReport&&!solarYear){
    const all=tokenize(intentQuery,{cap:40});
    if(all.length>MAX_QUERY_TOKENS){
      const places=new Set();for(const t of all)if(t.length>=4&&!QUESTION_WORDS.has(t)&&(await reviewedSearchPlace(reader,t))?.type==="municipality")places.add(t);
      const ordered=subjectWords(all,places);tokens=ordered.slice(0,MAX_QUERY_TOKENS);leftOut=ordered.slice(MAX_QUERY_TOKENS);
    }
  }
  if(explicitConjunction&&tokenize(intentQuery,{cap:200}).length>MAX_QUERY_TOKENS)return{query:q,scope,match_status:"query_not_fully_ranked",results:[],reviewed_query_note:"An explicit AND query exceeds the bounded search term budget. Search each subject separately; no joined coverage is established.",note:TRUST_NOTE};
  const unsupportedIncomeMeasure=/\b(?:median|mediane|mediaan|medianeinkommen|disposable|beschikbaar|beschikbare|disponible|gross|bruto|brut|salary|salaries|salaire|salaires|wage|wages|loon|lonen)\b/.test(foldedIntent)&&/\b(?:income|incomes|inkomen|inkomens|revenu|revenus|salary|salaries|salaire|salaires|wage|wages|loon|lonen)\b/.test(foldedIntent);
  const fiscalMatch=dataScope&&rawQuery.length<=200&&!args?.language&&!args?.open_licence_only&&(!args?.topic||args.topic==="economy")&&!unsupportedIncomeMeasure?
    /^\s*(fiscal income|fiscal statistics on income|fiscaal inkomen|revenu fiscal|average (?:net )?taxable income per inhabitant|average (?:net )?taxable income per declaration|gemiddeld netto belastbaar inkomen per inwoner|gemiddeld netto belastbaar inkomen per aangifte|revenu moyen net imposable par habitant|revenu moyen net imposable par declaration)(?:\s+(?:of|in|van|de|du|des))?\s+(.+?)(?:\s+(?:(?:in|en)\s+)?((?:18|19|20)\d{2}))?\s*[?.!]*\s*$/i.exec(foldedIntent):null;
  const fiscalYear=fiscalMatch?(fiscalMatch[3]?Number(fiscalMatch[3]):explicitYear):null;
  const fiscalIntent=fiscalMatch&&!/^(?:by|per|par|naar)\b|\b(?:sector|dataset|statistical|statistiek|statistique)\b/.test(fiscalMatch[2])?{place:fiscalMatch[2],year:fiscalYear,measure:/inhabitant|inwoner|habitant/.test(fiscalMatch[1])?"average_net_taxable_income_per_inhabitant":/declaration|aangifte/.test(fiscalMatch[1])?"average_net_taxable_income_per_declaration":"fiscal_income"}:null;
  const fiscalEvidence=fiscalIntent?await reviewedStatisticalObservation(reader,fiscalIntent.place,fiscalYear,fiscalIntent.measure):null;
  if(fiscalEvidence?.place&&explicitYear&&fiscalYear!=null&&fiscalYear!==explicitYear)return{error:"Fiscal income reference year in the query conflicts with covers_year."};
  if(fiscalEvidence?.place&&fiscalYear!=null)year=fiscalYear;
  // Only an explicit median sale-price measure can establish a property
  // observation; do not reinterpret a rent, mean, index or permit request.
  const propertyMatch=dataScope&&rawQuery.length<=200&&!args?.language&&!args?.open_licence_only&&(!args?.topic||args.topic==="economy")?
    /^\s*(?:median (apartment|apartments|house|houses|detached houses|terraced and semi-detached houses)(?: sale)? price|median (?:sale )?price of (apartment|apartments|house|houses|detached houses|terraced and semi-detached houses)|mediane verkoopprijs (?:van )?(appartementen|woningen|huizen)|prix de vente median (?:des? )?(appartements|maisons))(?:\s+(?:of|in|van|de|du|des))?\s+(.+?)(?:\s+(?:(?:in|en)\s+)?((?:18|19|20)\d{2}))?\s*[?.!]*\s*$/i.exec(foldedIntent):null;
  const propertyYear=propertyMatch?(propertyMatch[6]?Number(propertyMatch[6]):explicitYear):null;
  const propertyKind=propertyMatch?.slice(1,5).find(Boolean);
  const propertyIntent=propertyMatch&&!/^(?:by|per|par|naar)\b|\b(?:sector|dataset|statistical|statistiek|statistique)\b/.test(propertyMatch[5])?{place:propertyMatch[5],year:propertyYear,type:/apartment|appartement/.test(propertyKind)?"apartment":propertyKind==="detached houses"?"h4":propertyKind==="terraced and semi-detached houses"?"h23":"house"}:null;
  const propertyEvidence=propertyIntent?await reviewedPropertyObservation(reader,propertyIntent.place,propertyIntent.type,propertyYear):null;
  if(propertyEvidence?.place&&explicitYear&&propertyYear!=null&&propertyYear!==explicitYear)return{error:"Property sale reference year in the query conflicts with covers_year."};
  if(propertyEvidence?.place&&propertyYear!=null)year=propertyYear;
  const lang=["nl","fr","en","de"].includes(args?.language)?args.language:null;
  const filterReasons=(d,{ignoreCoverageYear=false}={})=>[
    args?.topic&&d.tp!==args.topic?"topic":null,
    args?.open_licence_only&&!isOpen(d)?"no verified open licence":null,
    !ignoreCoverageYear&&!coversYear(d,year)?"requested coverage year not established":null,
    !inLanguage(d,lang)?"requested language not established":null
  ].filter(Boolean);
  // Exact reviewed site/direction lookup; municipality discovery never
  // substitutes a city-wide count or silently mixes physical counters.
  const awvIntent=dataScope&&rawQuery.length<=200?awvCalendarIntent(q):null;
  if(awvIntent){
    if(explicitYear&&explicitYear!==Number(awvIntent.month.slice(0,4)))return{error:"Requested month conflicts with covers_year."};
    const rec=await loadRecord(reader,AWV_ARCHIVE_ID);
    const reasons=rec.error||rec.quarantine?["source record unavailable"]:filterReasons(rec.d,{ignoreCoverageYear:true});
    const partition=archivePartition(AWV_ARCHIVE_ID,awvIntent.month);
    if(reasons.length)return{query:q,scope,candidates_considered:1,match_status:"no_results",awv_observation:{...awvIntent,status:"source_excluded",reasons},results:[],note:TRUST_NOTE};
    const evidence=await reviewedAwvCalendar(reader,awvIntent,{limit});
    const supported=["reviewed_stream_count_evidence","reviewed_municipality_stream_discovery","reviewed_daily_stream_evidence"].includes(evidence.status);
    return{query:q,scope,candidates_considered:1,match_status:supported?evidence.status:"no_results",awv_observation:evidence,
      results:supported&&partition?.partition_id?[{...summary(rec.d,null),match_basis:"dated_awv_calendar_stream_evidence",partition_id:partition.partition_id,catalogue_not_observation_evidence:true}]:[],
      note:TRUST_NOTE};
  }
  const monthIntent=dataScope&&rawQuery.length<=200?archiveMonthIntent(q):null;
  if(monthIntent){
    if(explicitYear&&explicitYear!==Number(monthIntent.month.slice(0,4)))return{error:"Requested month conflicts with covers_year."};
    const rec=await loadRecord(reader,monthIntent.dataset_id);
    const reasons=rec.error||rec.quarantine?["source record unavailable"]:filterReasons(rec.d,{ignoreCoverageYear:true});
    const partition=archivePartition(monthIntent.dataset_id,monthIntent.month);
    return{query:q,scope,candidates_considered:1,match_status:reasons.length||partition.status!=="listed_at_review"?"no_results":"reviewed_partition_listing",
      ...(reasons.length?{archive_selection:{status:"source_excluded",month:monthIntent.month,reasons}}:{archive_selection:partition}),
      results:!reasons.length&&partition.status==="listed_at_review"?[{...summary(rec.d,null),match_basis:"reviewed_partition_listing",catalogue_not_observation_evidence:true,partition_id:partition.partition_id}]:[],
      note:TRUST_NOTE};
  }
  // Narrow reviewed FAVV municipality counts: only explicitly supported
  // grains, dates, municipality names and catalogue records. No current totals.
  const favvIntent=dataScope&&rawQuery.length<=200&&!explicitConjunction?favvMunicipalIntent(q):null;
  if(favvIntent){
    const rec=await loadRecord(reader,favvIntent.dataset_id);
    const reasons=rec.error||rec.quarantine?["source record unavailable"]:filterReasons(rec.d,{ignoreCoverageYear:true});
    if(reasons.length)return {query:q,scope,candidates_considered:1,match_status:"no_results",favv_municipal_observation:{status:"source_excluded",requested_place:favvIntent.place,measure:favvIntent.measure,reasons},results:[],note:TRUST_NOTE};
    {
      let e=await favvMunicipalObservation(reader,{...favvIntent,referenceYear:explicitYear});
      const verifiedStatuses=["verified_partial_snapshot_count","verified_partial_snapshot_counts","partially_resolved_municipality_selection"];
      const source=e.sources?.[favvIntent.dataset_id==="national:afsca-smiley"?"smiley":"operators"]?.url;
      if(verifiedStatuses.includes(e.status)&&!(rec.x.files||[]).some(f=>f.u===source&&!f.fm&&!f.fu))e={status:"audited_distribution_not_in_catalogue",requested_place:favvIntent.place,measure:favvIntent.measure,note:"The audited edition is no longer a valid listed distribution; no count is returned through catalogue discovery."};
      const supported=verifiedStatuses.includes(e.status);
      return {query:q,scope,candidates_considered:1,match_status:supported?"reviewed_partial_snapshot_count":"no_results",favv_municipal_observation:e,
        results:supported?[{...summary(rec.d,null),match_basis:"reviewed_favv_municipal_snapshot",catalogue_not_observation_evidence:true}]:[],
        reviewed_query_note:"Dated partial municipality evidence from reviewed FAVV exports; the linked catalogue describes the source, not a complete or current municipal population.",note:TRUST_NOTE};
    }
  }
  // A pasted catalogue identifier is a lookup, not a bag of unrelated keywords.
  const modelVersion=explicitModelVersion(q);
  if(modelVersion&&!modelVersion.id)return{query:q,scope,candidates_considered:0,results:[],lookup_note:"No reviewed catalogue mapping for this exact model version; other versions are not substitutes.",note:TRUST_NOTE};
  if(modelVersion||/^(national|curated|harvest):\S+$/.test(q.trim())){
    const rec=await loadRecord(reader,modelVersion?.id??q.trim());
    if(rec.error)return{query:q,scope,candidates_considered:0,results:[],lookup_note:rec.error,note:TRUST_NOTE};
    const d=rec.d,reasons=filterReasons(d);
    if(scope!=="all"&&scope!==(SCOPE_OF_KIND[d.k]||"datasets"))reasons.push("outside requested scope");
    return{query:q,scope,candidates_considered:1,results:reasons.length?[]:[{...summary(d,year),match_basis:modelVersion?"exact_model_version":"exact_id"}],
      ...(!reasons.length&&dataScope&&structuredHint(d.id)?{related_tool:structuredHint(d.id)}:{}),
      ...(reasons.length?{excluded_exact_record:{id:d.id,title:d.t,reasons},lookup_note:"The identifier exists but was excluded by your filters."}:{}),note:TRUST_NOTE};
  }
  // Reviewed sector population editions. These are counts/area at sector
  // grain, not the municipality snapshot and not a geometry-only record.
  const sectorMatch=dataScope&&!explicitConjunction&&rawQuery.length<=200?
    /^(?:population by statistical sectors?|statistical sector population|bevolking (?:per|naar) statistische sector(?:en)?|bevolking statistische sector(?:en)?|population par secteurs? statistiques?)(?:\s*[-–—,]?\s*(?:in |en )?((?:19|20)\d{2}))?\s*[?.!]*$/.exec(foldedIntent):null;
  if(sectorMatch&&(sectorMatch[1]||explicitYear||titleIdentity(q)!=="population by statistical sector")){
    const requestedYear=sectorMatch[1]?Number(sectorMatch[1]):explicitYear;
    if(requestedYear&&explicitYear&&requestedYear!==explicitYear)return{error:"Statistical-sector population reference year conflicts with covers_year."};
    const selectedYear=requestedYear??2026;
    const ids={2011:"national:NodeID1435",2012:"national:NodeID1438",2013:"national:NodeID1439",2014:"national:NodeID1440",2015:"national:NodeID1436",2016:"national:NodeID1437",2017:"national:NodeID1709",2018:"national:NodeID2052",2019:"national:NodeID2179",2020:"national:NodeID2827",2021:"national:NodeID3484",2022:"national:NodeID4151",2023:"national:NodeID4796",2024:"national:NodeID5761",2025:"national:NodeID6475",2026:"curated:statbel-pop-sector-2026-new"};
    year=selectedYear;
    const id=ids[selectedYear],rec=id?await loadRecord(reader,id):null;
    const reasons=!id?["no reviewed edition mapping"]:rec.error||rec.quarantine?["reviewed source record unavailable"]:[...filterReasons(rec.d),...(SCOPE_OF_KIND[rec.d.k]?["outside requested dataset scope"]:[])];
    const results=reasons.length?[]:[{...summary(rec.d,year),match_basis:"reviewed_sector_population_edition",catalogue_not_observation_evidence:true}];
    return {query:q,scope,candidates_considered:id?1:0,match_status:results.length?"reviewed_sector_population_edition":"no_results",sector_population_source:{requested_year:requestedYear,selected_year:selectedYear,geographic_grain:"statistical_sector",observation_verified:false,status:results.length?"source_discovery_only":"source_coverage_not_established",...(reasons.length?{excluded_source:{id:id??null,reasons}}:{})},
      reviewed_query_note:"Statbel released new REDEGEO sector population data for 2026 on 22 October 2026. The 2025 edition has both old and new breakdowns; earlier years use earlier sector definitions. Use matching geography and year. The 2026 geometry page mentions 2025 boundaries; do not infer geometry vintage from publication year. Source discovery only: the actual sector row, area unit and file contents have not been independently established.",filters:{covers_year:year},results,note:TRUST_NOTE};
  }
  // Exact municipal disposable-income requests need the correct source, not a
  // fiscal average or an unverified numerical observation. The source offers
  // administrative equivalised income, which may be narrower than the question.
  const adiMatch=dataScope&&!explicitConjunction&&rawQuery.length<=200&&(!args?.topic||args.topic==="economy")?
    /^\s*(?:median (?:administrative )?(?:equivali[sz]ed )?disposable income|median(?:e)? (?:administratief )?(?:equivalent )?beschikbaar inkomen|(?:mediaan|mediane) (?:administratief )?(?:equivalent )?beschikbaar inkomen|revenu (?:administratif )?disponible (?:equivalent )?median|revenu median (?:administratif )?disponible(?: equivalent)?)(?:\s+(?:of|in|van|de|du|des))?\s+(.+?)(?:\s+(?:(?:in|en)\s+)?((?:19|20)\d{2}))?\s*[?.!]*\s*$/i.exec(foldedIntent):null;
  if(adiMatch&&!/^(?:by|per|par|naar)\b/.test(adiMatch[1])){
    const requestedYear=adiMatch[2]?Number(adiMatch[2]):explicitYear;
    if(requestedYear&&explicitYear&&requestedYear!==explicitYear)return{error:"Disposable-income reference year in the query conflicts with covers_year."};
    const place=await reviewedSearchPlace(reader,adiMatch[1]);
    const sourceId="curated:statbel-administrative-disposable-income-municipality";
    // Do not infer a local row from the place registry, or use municipal
    // administrative poverty benchmarks as official regional/national SILC data.
    const municipal=place?.type==="municipality"&&!place.merged_from;
    const selection={requested_place:adiMatch[1],requested_year:requestedYear,measure:"administrative_equivalised_disposable_income_median",observation_verified:false,...(place?{place}:{})};
    if(!municipal)return{query:q,scope,match_status:"no_results",income_measure_source:{...selection,status:place?"geographic_scope_not_established":"place_not_established"},reviewed_query_note:"The reviewed source is municipal administrative equivalised income. A higher geography, former municipality or unresolved place cannot be treated as a verified observation. For official national or regional poverty rates use SILC.",results:[],note:TRUST_NOTE};
    year=requestedYear;
    const rec=await loadRecord(reader,sourceId),reasons=rec.error||rec.quarantine?["reviewed source record unavailable"]:filterReasons(rec.d);
    const results=reasons.length?[]:[{...summary(rec.d,year),match_basis:"reviewed_measure_source",source_role:"potential_measure_source",catalogue_not_observation_evidence:true}];
    return {query:q,scope,candidates_considered:1,match_status:results.length?"reviewed_measure_source":"no_results",income_measure_source:{...selection,status:results.length?"source_discovery_only":"source_coverage_not_established",...(reasons.length?{excluded_source:{id:sourceId,reasons}}:{})},reviewed_query_note:"Statbel DataLab publishes municipal administrative equivalised disposable income medians. This is not the fiscal average or necessarily the exact generic disposable-income concept requested. The publisher declares the reporting period; the requested row, geographic vintage, reliability flags and file contents have not been independently verified. No numeric observation or analytical tool is implied.",...(year?{filters:{covers_year:year}}:{}),results,note:TRUST_NOTE};
  }
  // Reviewed municipal stock discovery: return only source components with
  // known scope. This is not a national harmonised observation or a forecast.
  const localPv=dataScope&&!explicitConjunction&&rawQuery.length<=200?municipalPvIntent(tokenize(intentQuery,{cap:200})):null;
  if(localPv){
    if(localPv.year&&explicitYear&&localPv.year!==explicitYear)return{error:"PV reference year in the query conflicts with covers_year."};
    year=explicitYear??localPv.year;
    const crossRegion=["belgium","unspecified"].includes(localPv.region);
    const regions=crossRegion?["flanders","wallonia","brussels"]:[localPv.region];
    const sources=regions.flatMap(r=>PV_REGIONAL_SOURCES[r]||[]).filter(s=>localPv.measure==="capacity"?s.measure!=="producer_client_count":localPv.measure==="installation_count"?s.measure!=="apparent_capacity":true);
    const eligible=[],excluded_sources=[];
    for(const source of sources){
      const rec=await loadRecord(reader,source.id);
      if(rec.error||rec.quarantine){excluded_sources.push({id:source.id,region:source.region,reasons:[rec.quarantine||"catalogue record unavailable"]});continue}
      const reasons=filterReasons(rec.d);
      if(SCOPE_OF_KIND[rec.d.k])reasons.push("outside requested dataset scope");
      if(reasons.length){excluded_sources.push({id:source.id,region:source.region,reasons});continue}
      eligible.push({...summary(rec.d,year),match_basis:"reviewed_regional_source",reviewed_source_scope:source,
        source_role:source.measure==="producer_client_count"?"related_measure":crossRegion?"regional_component":"reviewed_regional_source"});
    }
    const results=eligible.slice(0,limit);
    return {query:q,scope,candidates_considered:sources.length,match_status:results.length?"reviewed_regional_sources":"no_results",
      ...(intentQuery!==q?{normalized_query:intentQuery}:{}),
      regional_coverage:{requested_region:localPv.region,requested_measure:localPv.measure,requested_year:year,status:results.length?"source_discovery_only":"no_eligible_reviewed_source",
        national_completeness_established:false,observation_verified:false,eligible_source_count:eligible.length,returned_source_count:results.length,omitted_for_limit:eligible.length-results.length,
        ...(excluded_sources.length?{excluded_sources}:{}),
        note:"These are regional sources with different reporting dates, technologies, coverage, units and counting rules. Fluvius is a distribution-network inventory; ORES covers its own network and counts producer clients separately; BRUGEL covers certified installations. Do not combine as a complete Belgian count or capacity, convert kVA/MVA to active power without evidence, or infer individual panel counts. Explicit filters are applied to catalogue evidence only."},
      ...(year?{filters:{covers_year:year}}:{}),results,note:TRUST_NOTE};
  }
  // A narrow fact request for a resolved place is not a request for arbitrary
  // records mentioning its place/year. Prefer the actual reviewed source
  // family and keep the observation evidence separate from catalogue metadata.
  // Annual population catalogue IDs reviewed against Statbel's own editions.
  const populationEditions={2019:"national:NodeID2096",2020:"national:NodeID3388",2021:"national:NodeID2689",2022:"national:NodeID4042",2023:"national:NodeID4689",2024:"national:NodeID6377",2025:"national:NodeID6953",2026:"national:NodeID5468"};
  const exactFact=populationIntent&&populationEvidence?.place?{
    id:populationEditions[populationYear],field:"population_observation",evidence:populationEvidence,
    selection:{requested_place:populationIntent.place,requested_year:populationYear},
    route:{name:"belgian_statistics",why:"The exact place/year population total is available in the reviewed Statbel snapshot. Historical boundaries may differ from the original annual distribution.",topic:"population",places:[populationIntent.place],year:populationYear,verified_place:populationEvidence.place,verified_observation:populationEvidence}
  }:fiscalIntent&&fiscalEvidence?.place?{
    id:"curated:statbel-fiscal-income-municipality",field:"income_observation",evidence:fiscalEvidence,
    selection:{requested_place:fiscalIntent.place,requested_year:fiscalYear,requested_measure:fiscalIntent.measure},
    route:{name:"belgian_statistics",why:"The requested fiscal measure is supported by the reviewed Statbel snapshot. It is not disposable income or a median.",topic:"income",places:[fiscalIntent.place],income_year:fiscalEvidence.income_year,verified_place:fiscalEvidence.place,verified_observation:fiscalEvidence}
  }:propertyIntent&&propertyEvidence?.place?{
    id:"national:NodeID1675",field:"property_observation",evidence:propertyEvidence,
    selection:{requested_place:propertyIntent.place,requested_year:propertyYear,requested_type:propertyIntent.type},
    route:{name:"real_estate_prices",why:"The requested annual median resale price is supported by the reviewed Statbel snapshot.",places:[propertyIntent.place],year:propertyEvidence.year,type:propertyIntent.type,verified_observation:propertyEvidence}
  }:null;
  if(exactFact&&!explicitConjunction){
    const evidence=exactFact.evidence,verified=evidence.status==="verified_snapshot_observation",results=[];
    // The latest reviewed year is also a coverage constraint, even if the user did not type it.
    if(verified&&year==null)year=exactFact.route.income_year??exactFact.route.year??null;
    let sourceExcluded=null;
    if(exactFact.id){
      const rec=await loadRecord(reader,exactFact.id);
      if(!rec.error&&!rec.quarantine&&!filterReasons(rec.d).length&&!SCOPE_OF_KIND[rec.d.k]){
        results.push({...summary(rec.d,year),match_basis:"reviewed_observation_source",catalogue_not_observation_evidence:true});
      }else if(!rec.error&&!rec.quarantine){sourceExcluded={id:rec.d.id,title:rec.d.t,reasons:[...filterReasons(rec.d),...(SCOPE_OF_KIND[rec.d.k]?["outside requested dataset scope"]:[])]};}
    }
    return {query:q,scope,candidates_considered:exactFact.id?1:0,
      match_status:results.length?(verified?"authoritative_topic_match":"authoritative_topic_partial"):"no_results",
      ...(intentQuery!==q?{normalized_query:intentQuery}:{}),
      [exactFact.field]:{...evidence,...exactFact.selection},
      ...(verified?{related_tool:exactFact.route}:{}),
      ...(sourceExcluded?{excluded_source:sourceExcluded,source_coverage_note:"The reviewed observation and the catalogue record can have different update dates; the record was excluded rather than presented as covering an unestablished year."}:{}),
      reviewed_query_note:verified?"The exact statistical observation was verified separately in the reviewed snapshot. Catalogue results are restricted to the corresponding source family, not proof of the observation or the same municipal boundaries.":"The requested geography is resolved, but the exact year or measure is not established by the reviewed snapshot. No substitute period or unrelated catalogue result is returned.",
      ...(year?{filters:{covers_year:year},filter_note:"Catalogue coverage is separate from the verified observation and may refer to a different geography vintage."}:{}),
      results,note:TRUST_NOTE};
  }
  // Exact monthly bankruptcy discovery uses actual integrity-checked facts,
  // not a date range, a municipality alias remapped across mergers, or a rate.
  const bankruptcyIntent=dataScope&&rawQuery.length<=200?bankruptcyCountIntent(q):null;
  if(bankruptcyIntent){
    const b=bankruptcyIntent;
    const rec=await loadRecord(reader,BANKRUPTCY_ID);
    if(!rec.error&&!rec.quarantine&&!filterReasons(rec.d).length&&!SCOPE_OF_KIND[rec.d.k]){
      let geo=null;
      if(b.level&&/^\d{5}$/.test(b.label))geo={type:b.level,nis_code:b.label};
      else if(b.level==="district"){
        const a=await reviewedDistrictArea(reader,b.label);
        if(a)geo={type:"district",nis_code:a.area,place:a.area_name_nl};
      }else{
        const place=await reviewedSearchPlace(reader,b.label);
        if(place&&!place.merged_from&&(!b.level||b.level===place.type)&&!place.note)geo=place;
      }
      const compatibleYear=!explicitYear||(Number(b.month_from.slice(0,4))<=explicitYear&&Number(b.month_to.slice(0,4))>=explicitYear);
      const selection=geo?{geography_level:geo.type,area:geo.nis_code,nace_section:b.nace_section,month_from:b.month_from,month_to:b.month_to}:null;
      const evidence=!compatibleYear?{status:"conflicting_coverage_year"}:selection?await reviewedBankruptcyObservation(reader,selection):{status:"place_not_established"};
      const supported=["complete_monthly_coverage","partial_monthly_coverage"].includes(evidence.status);
      return{query:q,scope,candidates_considered:1,bankruptcy_observation:{...evidence,requested_place:b.label,requested_month_from:b.month_from,requested_month_to:b.month_to,requested_nace_section:b.nace_section},
        ...(supported?{related_tool:{name:"bankruptcy_statistics",...selection,why:"Exact monthly count keys were verified in the reviewed snapshot. Missing months are not zero and recent figures may be revised."}}:{reviewed_query_note:"No verified matching monthly fact selection. No other geography, month, sector or measure is substituted."}),
        results:[{...summary(rec.d,year),match_basis:"reviewed_bankruptcy_count_intent"}],note:TRUST_NOTE};
    }
  }
  // This is a verified semantic lookup rather than a lexical ranking override.
  // Both year endpoints and the exact arrondissement must exist in the reviewed
  // manifest; the catalogue record must still pass all explicit search filters.
  const countIntent=["datasets","all"].includes(scope)?districtCountIntent(q,year):null;
  if(countIntent){
    const area=await reviewedDistrictArea(reader,countIntent.label,countIntent.year_from);
    const end=area&&await reviewedDistrictArea(reader,countIntent.label,countIntent.year_to);
    if(area&&end){
      const id="national:NodeID674",rec=await loadRecord(reader,id);
      if(!rec.error&&!rec.quarantine&&!filterReasons(rec.d).length&&["datasets","all"].includes(scope)&&!SCOPE_OF_KIND[rec.d.k]){
        const {scope:category,year_from,year_to,period,edition}=countIntent;
        const geography={area:area.area,area_name_nl:area.area_name_nl,area_name_fr:area.area_name_fr,note:area.note};
        const evidence=await reviewedDistrictObservation(reader,{area:area.area,scope:category,year_from,year_to,period,edition});
        const supported=!["snapshot_unavailable","no_matching_observations"].includes(evidence.status);
        return{query:q,scope,candidates_considered:1,district_observation:evidence,
          ...(supported?{related_tool:{...structuredHint(id),dataset_id:id,area:area.area,scope:category,year_from,year_to,...(period?{period}:{}),...(edition?{edition}:{}),
            why:"The reviewed historical arrondissement archive has actual observation keys for this selection. "+(!edition?"Choose XLSX, ZIP or compare explicitly. ":"")+(!period?"Choose an annual, half-year or quarterly period explicitly. ":"")+"Individual observations may be missing; inspect district_observation for edition-specific coverage. Houses means ordinary houses in the historical classification, not all dwellings. Statbel flags figures from 2015 as provisional."}}:{reviewed_query_note:"The archive and arrondissement are identified, but no verified observation supports the requested selection. No other edition or period is substituted."}),
          results:[{...summary(rec.d,year),match_basis:"reviewed_district_count_intent",reviewed_geography:geography}],
          note:TRUST_NOTE};
      }
    }
  }
  if(!tokens.length)return{error:"Query has no searchable words."};
  const manifest=await reader.json("/mcp/manifest.json");
  if(!manifest)return{error:"Index not available."};
  // Repeated exact-title records with different reporting periods are editions,
  // not duplicates. This small index avoids the 5-token/60-candidate lexical
  // ceiling and keeps explicit scope, coverage, language and licence filters.
  const titleKey=titleIdentity(q),editionBucket=idShard(titleKey);
  if(rawQuery.length<=200&&titleKey.includes(" ")&&manifest.edition_title_buckets?.includes(editionBucket)){
    const entries=await reader.json("/mcp/e/"+editionBucket+".json");
    const editions=entries&&Object.hasOwn(entries,titleKey)?entries[titleKey]:null;
    if(Array.isArray(editions)&&editions.length){
      const results=[],seen=new Set(),excluded_reasons={},chunks=new Map();let evaluated=0,eligible=0,duplicates=0,unreadable=0;
      for(const row of editions){
        const [idx,from,to,ongoing]=row,chunk=Math.floor(idx/DOC_CHUNK);
        if(!chunks.has(chunk)){
          if(reader.reads>=MAX_ASSET_READS-1)break;
          chunks.set(chunk,await reader.json("/mcp/d/"+chunk+".json")||[]);
        }
        evaluated++;
        const d=chunks.get(chunk)[idx%DOC_CHUNK];
        if(!d||titleIdentity(d.t)!==titleKey){unreadable++;continue}
        const reasons=filterReasons(d);
        if(scope!=="all"&&scope!==(SCOPE_OF_KIND[d.k]||"datasets"))reasons.push("outside requested scope");
        if(reasons.length){for(const reason of reasons)excluded_reasons[reason]=(excluded_reasons[reason]||0)+1;continue}
        eligible++;
        const key=d.sid?JSON.stringify([d.sid,from,to,ongoing]):null;
        if(key&&seen.has(key)){duplicates++;continue}if(key)seen.add(key);
        if(results.length>=limit)continue;
        results.push({...summary(d,year),match_basis:"exact_title_edition",edition_period:{from,to,ongoing,source:d.c?"hand-reviewed metadata":"publisher-declared metadata"}});
      }
      return {query:q,scope,candidates_considered:editions.length,match_status:results.length?"exact_title":"no_results",
        edition_selection:{same_title_records:editions.length,evaluated_records:evaluated,eligible_records_evaluated:eligible,grouped_same_period_records:duplicates,returned_records:results.length,omitted_eligible_editions:eligible-duplicates-results.length,not_evaluated_due_to_budget:editions.length-evaluated,unreadable_records:unreadable,
          ...(Object.keys(excluded_reasons).length?{excluded_reasons}:{}),note:"Identical normalized titles can identify different reporting editions. Results are ordered by the latest declared period boundary, not the catalogue update date or verified observation freshness. Unknown periods sort last. No unrelated title is substituted; use covers_year or the exact dataset ID to select an edition. Shared-period catalogue groupings are not proof of identical files."},
        ...(year||lang?{filters:{...(year?{covers_year:year}:{}),...(lang?{language:lang}:{})}}:{}),results,note:TRUST_NOTE};
    }
  }
  const range=scope==="all"?null:manifest.ranges?.[scope];
  const inRange=i=>!range||(i>=range[0]&&i<range[1]);
  // Explicit municipal civic requests require a subject AND the named place.
  // Never substitute a different city or a national authority for this query.
  const civic=dataScope&&!explicitConjunction?localCivicIntent(q):null;
  if(civic){
    const place=await reviewedSearchPlace(reader,civic.place);
    if(place?.type==="municipality"&&!place.merged_from){
      if(civic.year&&explicitYear&&civic.year!==explicitYear)return{error:"Requested civic edition year conflicts with covers_year."};
      const aliases=[...new Set([civic.place,...place.place.split(" / ")])];
      const shards=new Map(),subject=await postings(reader,civic.key,shards);
      const geographic=new Set();
      // Intersect all words of a name before unioning reviewed language aliases.
      for(const alias of aliases){
        const words=tokenize(alias,{cap:8});if(!words.length)continue;
        const lists=await Promise.all(words.map(w=>postings(reader,w,shards)));
        const rest=lists.slice(1).map(l=>new Set(l));
        for(const idx of lists[0])if(rest.every(set=>set.has(idx)))geographic.add(idx);
      }
      const candidates=subject.filter(i=>inRange(i)&&geographic.has(i));
      const chunks=new Map(),matched=[];let skipped=0;
      for(const idx of candidates){
        const chunk=Math.floor(idx/DOC_CHUNK);
        if(!chunks.has(chunk)){
          if(reader.reads>=MAX_ASSET_READS-1||chunks.size>=MAX_DOC_CHUNKS*2){skipped++;continue}
          chunks.set(chunk,await reader.json("/mcp/d/"+chunk+".json"));
        }
        const d=chunks.get(chunk)?.[idx%DOC_CHUNK];if(!d){skipped++;continue}
        const basis=localCivicGeography(d,aliases);
        if(!basis||!civicTitleSupportsIntent(d.t,civic,d.s)||filterReasons(d).length)continue;
        const edition=civicEditionYear(d.t);
        if(civic.year&&edition!==civic.year&&!coversYear(d,civic.year))continue;
        matched.push({d,basis,edition});
      }
      matched.sort((a,b)=>Number(b.basis==="title_place_name")-Number(a.basis==="title_place_name")||
        (b.edition??0)-(a.edition??0)||a.d.t.localeCompare(b.d.t)||a.d.id.localeCompare(b.d.id));
      const grouped=groupCivicRecords(matched);
      const results=grouped.slice(0,limit).map(({d,basis,edition,related})=>({...summary(d,year),match_basis:"municipal_civic_catalogue_match",geography_match:basis,...(edition?{title_edition_year:edition}:{}),...(related?.length?{related_catalogue_records:related.slice(0,3),related_catalogue_record_count:related.length,related_catalogue_note:"Matching publisher, title and portal dataset slug; alternative catalogue listings, not independently verified identical files. Compare distribution and coverage before combining observations."}:{})}));
      return{query:q,scope,candidates_considered:candidates.length,match_status:results.length?"municipal_civic_catalogue_match":"no_results",
        municipal_discovery:{subject:civic.subject,place:place.place,nis_code:place.nis_code,...(civic.measurement_requested!=null?{measurement_requested:civic.measurement_requested}:{}),...(civic.year?{requested_edition_year:civic.year}:{}),matching_records:matched.length,result_groups:grouped.length,...(skipped?{unevaluated_candidates:skipped}:{}),
          note:"Exact municipal identity and title subject evidence; a place mention or municipal publisher does not establish row-level geography, observations or complete coverage. Edition year in the title is not verified observation coverage."},
        ...(!results.length?{match_note:skipped?"No matching record established within the bounded search; remaining candidates were not evaluated.":"No matching municipal catalogue record established. No other city or national source is substituted. Try an unqualified subject search for regional or national sources."}:{}),
        ...(year||lang?{filters:{...(year?{covers_year:year}:{}),...(lang?{language:lang}:{})}}:{}),results,note:TRUST_NOTE};
    }
  }
  // Each query word stands for a concept: its Dutch/French/English equivalents are alternatives (OR); different words still all have to match.
  // The word budget per concept shrinks as the query grows so a request stays inside MAX_ASSET_READS.
  const perGroup=Math.max(4,Math.min(MAX_GROUP_WORDS,Math.floor(18/tokens.length)));
  const regionalIntent=environmentalRegionIntent(q,tokens),geographyNote=environmentalGeographyNote(q,tokens),namedEdition=namedMapEditionIntent(tokens,regionalIntent,year);
  const groups=tokens.map(t=>namedEdition&&t===String(namedEdition)?["~mapedition"+namedEdition]:regionalIntent&&requestedRegion(t)===regionalIntent?[regionPostingKey(regionalIntent)]:reviewedConceptKey(t)?[reviewedConceptKey(t),...(t==="fasfc"&&tokens.length>1?[FASFC_TITLE_MENTION_KEY]:[])]:isPhotovoltaicTerm(t)&&t!=="pv"?[t,PV_CONCEPT_KEY]:expandWord(t).filter(w=>w.length>=2&&!STOP.has(w)).slice(0,perGroup));
  const photovoltaicConcepts=tokens.map((t,i)=>isPhotovoltaicTerm(t)?i:-1).filter(i=>i>=0);
  const pvQualifierConcepts=photovoltaicConcepts.length?tokens.map((t,i)=>/^(?:recycling|recyclage|waste|afval|dechets|subsidy|subsidies|subsidie|subsides|premie|premies|prime|primes|financing|financement|financiering|cost|costs|kosten|price|prices|prix|tariff|tariffs|tarif|tarifs|tarieven)$/.test(t)?i:-1).filter(i=>i>=0):[];
  const incomeQualifierConcepts=unsupportedIncomeMeasure?tokens.map((t,i)=>/^(?:median|mediane|mediaan|disposable|beschikbaar|beschikbare|disponible|gross|bruto|brut|salary|salaries|salaire|salaires|wage|wages|loon|lonen)$/.test(t)?i:-1).filter(i=>i>=0):[];
  const typedStems=reviewedSearchQuery(q)!==q?tokenize(q,{cap:8}).filter(w=>w.length>=10).map(w=>w.slice(0,10)):[];   // long words as typed, before they became a concept; short ones ("museums") say nothing about language
  const reviewedSubjects=tokens.map((t,i)=>reviewedConceptKey(t)?i:-1).filter(i=>i>=0);
  const editionQualifiers=regionalIntent&&tokens.some(t=>["floodhazardconcept","floodriskconcept","roadnoiseexposure"].includes(t))?tokens.map((t,i)=>/^(?:19|20)\d{2}$/.test(t)?i:-1).filter(i=>i>=0):[];
  const requiredSubjectConcepts=[...photovoltaicConcepts,...pvQualifierConcepts,...incomeQualifierConcepts,...reviewedSubjects,...editionQualifiers];
  const shards=new Map();
  const postingsOf=words=>Promise.all(words.map(w=>postings(reader,w,shards)));
  // Per concept: records containing the user's own word, and records that only contain a translation or related word.
  const own=[],related=[];
  await Promise.all(groups.map(async(g,i)=>{const [first,...rest]=await postingsOf(g);own[i]=new Set(first);related[i]=new Set(rest.flat().filter(x=>!own[i].has(x)))}));
  // Apply every indexed facet before counting complete matches and truncating
  // the candidate pool. Otherwise a common term can exhaust all 60 slots on
  // records the user explicitly excluded, and even suppress prefix expansion.
  const regionalCandidates=regionalIntent?new Set(await postings(reader,regionPostingKey(regionalIntent),shards)):null;
  const facets=year||lang||args?.topic||args?.open_licence_only?await reader.json("/mcp/f.json"):null;
  const LANG_BIT={nl:1,fr:2,en:4,de:8};
  // Legacy indexes without the new arrays retain document-level validation.
  const passes=idx=>(!regionalCandidates||regionalCandidates.has(idx))&&(!facets||(coversYear({y:facets.y?.[idx],fy:facets.fy?.[idx],fyv:facets.fyv?.[idx],ym:facets.ym?.[idx],oy:facets.oy?.[idx],ry:facets.ry?.[idx]},year)&&
    (!lang||((facets.lg?.[idx]||0)&LANG_BIT[lang]))&&
    (!args?.topic||!Array.isArray(facets.tp)||facets.tp[idx]===facets.tc?.[args.topic])&&
    (!args?.open_licence_only||!Array.isArray(facets.ol)||facets.ol[idx]===1)));
  const complete=()=>{const c=new Map();groups.forEach((g,i)=>{for(const x of new Set([...own[i],...related[i]]))if(inRange(x)&&passes(x))c.set(x,(c.get(x)||0)+1)});return[...c.values()].filter(n=>n===tokens.length).length};
  // Use a fixed recall depth, independent of the requested page size; relax to prefixes when exact recall is low.
  if(complete()<10)await Promise.all(tokens.map(async(t,i)=>{const pk=isPhotovoltaicTerm(t)||reviewedConceptKey(t)||PERSON_COMPOUND.test(t)?null:prefixKey(t);if(pk)for(const x of await postings(reader,pk,shards)){own[i].add(x);related[i].delete(x)}}));
  // A rare concept ("air") says more about what the user wants than a common one ("quality"): weight each concept by inverse document
  // frequency, capped so one very rare word cannot outweigh the rest. A record with the user's own word beats one that only has a
  // translation or a broader related word. Matching every concept comes first: "panels" alone (a lab-assay record) must not beat "solar panels".
  const counts=new Map(),covered=new Map();
  const weights=groups.map((g,i)=>Math.min(MAX_IDF,Math.log(1+(manifest.records||21000)/(1+own[i].size+related[i].size))));
  groups.forEach((g,i)=>{
    const w=weights[i];
    for(const x of own[i])if(inRange(x)){counts.set(x,(counts.get(x)||0)+w);covered.set(x,(covered.get(x)||0)+1)}
    for(const x of related[i])if(inRange(x)){counts.set(x,(counts.get(x)||0)+w*RELATED_WEIGHT);covered.set(x,(covered.get(x)||0)+1)}
  });
  // Candidates: most concepts covered, then highest weighted match, then catalogue rank (a smaller index is a better-evidenced record).
  // Period and language filters apply to every candidate (one small facet file), not just to the few documents read below.

  // A record that only shares the town, the year or a question word with the question is about something else: "faillites horeca Liège" gave used cars by province.
  let subjectHit=null;
  if(tokens.length>1&&![...covered.values()].some(n=>n===tokens.length)&&reader.reads<MAX_ASSET_READS-6){
    const aside=await Promise.all(tokens.map(async t=>QUESTION_WORDS.has(t)||/^(?:19|20)\d{2}$/.test(t)||t.length>=4&&!["country",undefined].includes((await reviewedSearchPlace(reader,t))?.type)));
    if(aside.includes(true)&&aside.includes(false)){subjectHit=new Set();tokens.forEach((t,i)=>{if(!aside[i])for(const s of [own[i],related[i]])for(const x of s)subjectHit.add(x)})}
  }
  const offSubject=idx=>subjectHit&&!subjectHit.has(idx)?1:0;
  const candidates=[...counts].filter(([idx])=>passes(idx)&&(!(explicitConjunction||vmmReport)||covered.get(idx)===tokens.length)&&requiredSubjectConcepts.every(i=>own[i].has(idx)||related[i].has(idx))).sort((x,y)=>offSubject(x[0])-offSubject(y[0])||covered.get(y[0])-covered.get(x[0])||y[1]-x[1]||x[0]-y[0]).slice(0,CANDIDATE_POOL);
  const docChunks=new Map(),scored=[];let skipped=0;
  const docAt=async idx=>{
    const chunk=Math.floor(idx/DOC_CHUNK);
    if(!docChunks.has(chunk))docChunks.set(chunk,await reader.json("/mcp/d/"+chunk+".json")||[]);
    return docChunks.get(chunk)[idx%DOC_CHUNK];
  };
  // For a common need (population, enterprise register, air quality...) the hand-reviewed authoritative source goes first, with the reason.
  // Naming the food agency beside its inspections asks for the same lists as 'restaurant inspections'; the agency's name alone stays a publisher search.
  const agencyInspections=await inspectionQuestion(rawQuery.slice(0,200),reader).catch(()=>false);
  const candidateAuthority=(!reviewedSubjects.length||agencyInspections)&&!explicitConjunction&&!vmmReport&&(scope==="datasets"||scope==="all")?authoritiesFor(tokenize(intentQuery,{cap:10}),{vatIntent,modelIntent:regionalModelIntent(tokenize(intentQuery,{cap:40})),schoolIntent:schoolDirectoryIntent(tokenize(intentQuery,{cap:200})),propertyPriceIntent:municipalPropertyPriceIntent(tokenize(intentQuery,{cap:200}))})[0]:null;
  const authority=year&&candidateAuthority?.need==="solar power"?null:candidateAuthority;
  const localPvAuthority=authority?.need.startsWith("municipal photovoltaic");
  const walloonPvAuthority=localPvAuthority&&authority.need.includes("Wallonia");
  // National production/forecast series are a different measure and grain
  // from registered local installation stock. Do not rank them as fallback
  // sources for this narrowly reviewed local intent.
  const keep=d=>d&&filterReasons(d).length===0&&!(unsupportedIncomeMeasure&&d.id==="curated:statbel-fiscal-income-municipality")&&(!vmmReport||(d.k==="publication"&&isVmmPublisher(d.p)))&&!(localPvAuthority&&/^Elia\b/i.test(d.p)&&/forecast|estimation|voorspell|prevision/i.test(d.t))&&!(walloonPvAuthority&&/^Fluvius\b/i.test(d.p));
  const pinned=[],excluded=[];
  if(authority)for(const id of authority.ids){
    const idx=manifest.pins?.[id];if(idx===undefined)continue;
    const d=await docAt(idx);if(!d)continue;
    const reasons=filterReasons(d);
    if(unsupportedIncomeMeasure&&d.id==="curated:statbel-fiscal-income-municipality")reasons.push("reviewed fiscal series does not supply requested measure");
    if(!reasons.length)pinned.push(d);else excluded.push({id:d.id,title:d.t,reasons});
  }
  // "dienstregeling De Lijn": the pinned source the user names (in its title or publisher) goes first.
  const names=d=>tokenize(d.t+" "+d.p,{cap:40}).filter(w=>tokens.includes(w)).length;
  if(!authority?.fixedOrder)pinned.sort((a,b)=>names(b)-names(a));
  const pinnedIds=new Set(pinned.map(d=>d.id));
  for(const [idx] of candidates){
    const chunk=Math.floor(idx/DOC_CHUNK);
    if(!docChunks.has(chunk)){
      // MAX_DOC_CHUNKS is the floor; when the token shards came from the isolate cache there is read budget left for more chunks.
      if(docChunks.size>=MAX_DOC_CHUNKS&&(docChunks.size>=MAX_DOC_CHUNKS*2||reader.reads>=MAX_ASSET_READS-2)){skipped++;continue}
      docChunks.set(chunk,await reader.json("/mcp/d/"+chunk+".json")||[]);
    }
    const d=docChunks.get(chunk)[idx%DOC_CHUNK];
    if(!keep(d)||pinnedIds.has(d.id))continue;
    const title=new Set(tokenize(d.t,{cap:30})),pub=new Set(tokenize(d.p,{cap:6}));
    // A concept named in the title counts far more than one that only appears in the description.
    const titleConcepts=reviewedConceptKeys({title:d.t}),publisherConcepts=reviewedConceptKeys({publisher:d.p});
    const inTitle=i=>reviewedConceptKey(tokens[i])?groups[i].some(k=>titleConcepts.includes(k)):title.has(tokens[i])||(isPhotovoltaicTerm(tokens[i])?[...title].some(w=>photovoltaicEvidence(w,d.tp)):tokens[i].length>=7&&!PERSON_COMPOUND.test(tokens[i])&&[...title].some(w=>w.startsWith(tokens[i].slice(0,6))))||groups[i].slice(1).some(w=>title.has(w));
    const match=groups.reduce((s,g,i)=>s+(own[i].has(idx)?1:related[i].has(idx)?RELATED_WEIGHT:0)*weights[i]*(inTitle(i)?TITLE_FACTOR:BODY_FACTOR),0);
    const pubHits=tokens.filter(t=>pub.has(t)||publisherConcepts.includes(reviewedConceptKey(t))).length;
    // Unless the user names the place, a city or province publication is a worse answer than national or regional coverage of the same subject.
    const local=!pubHits&&LOCAL_PUBLISHER.test(d.p)?LOCAL_PENALTY:0;
    const coveredWords=tokens.filter((t,i)=>own[i].has(idx)||related[i].has(idx));
    // Among titles about the same concept, those that use the words as typed come first: usually the same language as the question. It outweighs LOCAL_PENALTY.
    const typed=typedStems.some(s=>[...title].some(w=>w.startsWith(s)))?TYPED_BONUS:0;
    if(vmmReport&&!tokens.every(t=>coveredWords.includes(t)))continue;
    const exactTitle=titleIdentity(d.t)===titleIdentity(q);
    const concepts=reviewedSubjects.map(i=>({concept:tokens[i],evidence:publisherConcepts.includes(reviewedConceptKey(tokens[i]))?"publisher_identity_or_domain":groups[i].some(k=>titleConcepts.includes(k))?"title_phrase":"indexed_metadata_phrase"}));
    scored.push({d,idx,exactTitle,concepts,...(coveredWords.length<tokens.length&&!exactTitle?{partial:coveredWords}:{}),score:(covered.get(idx)||0)*COVERAGE_WEIGHT+match+(d.c?CURATED_BONUS:0)+pubHits*5+typed-local-idx/1e6});
  }
  // Coverage is a primary ranking criterion, not merely a score bonus.
  // A strong title hit or rare word cannot outrank a complete lexical match
  // by omitting another requested concept. Reviewed pins remain a separate tier.
  const lifecycleIntent=lifecycleSearchIntent(rawQuery);
  scored.sort((x,y)=>Number(y.exactTitle)-Number(x.exactTitle)||offSubject(x.idx)-offSubject(y.idx)||
    (y.partial?.length??tokens.length)-(x.partial?.length??tokens.length)||
    (year?Number(!!y.d.ry?.includes(year))-Number(!!x.d.ry?.includes(year)):0)||
    lifecycleRank(x.d.id,x.d.w,{...lifecycleIntent,historical:lifecycleIntent.historical||!!year})-lifecycleRank(y.d.id,y.d.w,{...lifecycleIntent,historical:lifecycleIntent.historical||!!year})||(vmmReport?(y.d.y?.[1]||0)-(x.d.y?.[1]||0):0)||y.score-x.score);
  // A complete, normalized title is stronger evidence of the user's target than
  // a broad authority rule. Avoid substituting a generic source for a named
  // dataset (e.g. "Child poverty (i02)" must not become childcare capacity).
  const normalizedTitle=titleIdentity(q);
  const exactPinned=pinned.some(d=>titleIdentity(d.t)===normalizedTitle);
  const exactRecord=scored.some(s=>s.exactTitle);
  const failedFact=!exactRecord&&!exactPinned&&!explicitConjunction?[
    {intent:populationIntent,evidence:populationEvidence,field:"population_observation",selection:populationIntent&&{requested_place:populationIntent.place,requested_year:populationYear}},
    {intent:fiscalIntent,evidence:fiscalEvidence,field:"income_observation",selection:fiscalIntent&&{requested_place:fiscalIntent.place,requested_year:fiscalYear,requested_measure:fiscalIntent.measure}},
    {intent:propertyIntent,evidence:propertyEvidence,field:"property_observation",selection:propertyIntent&&{requested_place:propertyIntent.place,requested_year:propertyYear,requested_type:propertyIntent.type}}
  ].find(x=>x.intent&&x.evidence&&!x.evidence.place):null;
  if(failedFact){
    const p=failedFact.intent.place;
    const multipleYears=(foldedIntent.match(/\b(?:18|19|20)\d{2}\b/g)||[]).length>1;
    const unsupportedDay=/\b\d{1,2}\s+(?:january|januari|janvier|february|februari|fevrier|march|maart|mars|april|avril|may|mei|mai|june|juni|juin|july|juli|juillet|august|augustus|aout|september|septembre|october|oktober|octobre|november|novembre|december|decembre)\b/.test(p);
    const extraQualifier=/\b(?:excluding|without|including|except|zonder|met uitzondering|exclusief|sauf|hors|sans|age|aged|children|kinderen|enfants)\b/.test(p);
    const unsupportedSelection=multipleYears||unsupportedDay||extraQualifier;
    return {query:q,scope,candidates_considered:counts.size,match_status:"no_results",[failedFact.field]:unsupportedSelection?{status:"selection_not_supported",requested_query:q}:{...failedFact.evidence,...failedFact.selection},
      reviewed_query_note:multipleYears?"This query contains multiple reference years; select one year per exact observation.":unsupportedDay?"The population snapshot is on 1 January; this reference day is not supported.":extraQualifier?"The requested extra population/measure qualifier is not established by this exact snapshot lookup.":"The requested geography or snapshot could not be established. No unrelated catalogue record is substituted.",results:[],note:TRUST_NOTE};
  }
  if(!exactRecord&&!exactPinned&&!explicitConjunction&&dataScope&&rawQuery.length<=200&&!args?.language&&!args?.open_licence_only&&(!args?.topic||args.topic==="population")){
    const latestPlace=/^\s*(?:population|bevolking|inwoners|habitants|inhabitants|residents)\s+(?:of|in|van|de|du|des)\s+([^,!?]+?)\s*[?.!]*\s*$/i.exec(populationQuery)?.[1];
    if(latestPlace&&!/\b(?:by|per|par|naar|age|density|grid|sector|dataset|projection|forecast|statistical|excluding|including|without|zonder|sauf|hors)\b/i.test(latestPlace)&&tokenize(latestPlace).length<=3&&!await reviewedSearchPlace(reader,latestPlace))return{query:q,scope,match_status:"no_results",population_observation:{status:"place_not_established",requested_place:latestPlace},reviewed_query_note:"The requested geography could not be established in the reviewed Belgian place registry. No unrelated catalogue record is substituted.",results:[],note:TRUST_NOTE};
    const qualified=/^\s*(?:population|bevolking|inwoners|habitants|inhabitants|residents)\b.*\b(?:excluding|without|including|except|zonder|exclusief|sauf|hors|sans)\b/i.test(populationQuery);
    if(qualified&&/\b(?:19|20)\d{2}\b/.test(populationQuery)&&!/\b(?:by|per|par|naar)\b/.test(populationQuery))return{query:q,scope,match_status:"no_results",population_observation:{status:"selection_not_supported",requested_query:q},reviewed_query_note:"The requested subset has not been verified by the total-population snapshot lookup. Specify the exact age band, category or dataset needed; the total is not a substitute.",results:[],note:TRUST_NOTE};
  }
  if(exactRecord&&!exactPinned&&!vatIntent){pinned.length=0;excluded.length=0}
  const results=[...pinned.map(d=>({...summary(d,year),...(authority.sourceRole?{source_role:authority.sourceRole,match_basis:"authoritative_component"}:{authoritative_source:true,match_basis:"authoritative_curated"})})),...collapseCollections(scored,year)].slice(0,limit);
  // No callable tool provides localised municipal unemployment rates. Do not
  // send this specific intent to a national/regional LFS endpoint.
  const densityIntent=populationDensityIntent(tokenize(intentQuery,{cap:40}));
  const exactLocalRate=results[0]&&titleIdentity(results[0].title)===normalizedTitle?
    AUTHORITIES.find(a=>a.need==="localised municipal unemployment rates"&&a.ids.includes(results[0].id)):null;
  const suppressRelated=reviewedSubjects.length>0||!dataScope||explicitConjunction||vmmReport||authority?.suppressRelatedTool||densityIntent||!!vatIntent||!!exactLocalRate;
  // Keyword routing is only discovery. The latest-only tools must not
  // receive historical periods or unsupported geographic/measure qualifiers.
  const liveQuery=foldedIntent.trim().replace(/[?.!]$/,"").trim().replace(/\s+/g," ");
  const labourSubject=/\b(?:unemployment|employment|werkloosheid\w*|tewerkstelling\w*|chomage|emploi|activiteitsgraad|activity rate)\b/.test(liveQuery);
  const priceSubject=/\b(?:inflation|inflatie|cpi|gezondheidsindex|consumptieprijs\w*|indice des prix|health index)\b/.test(liveQuery);
  const latestLabour=!year&&!args?.language&&!args?.open_licence_only&&(!args?.topic||args.topic==="economy")&&/^(?:(?:latest|current|actuele|huidige|dernier|actuel) )?(?:unemployment(?: rate)?|employment(?: rate)?|activity rate|werkloosheid(?:sgraad)?|tewerkstelling(?:sgraad)?|activiteitsgraad|taux de chomage|taux d'emploi|taux d'activite)(?:(?: (?:in|of|van|en|de|du))? (belgium|belgie|belgique|flanders|vlaanderen|flandre|wallonia|wallonie|brussels|brussel|bruxelles|brussels capital region|vlaams gewest|waals gewest|region flamande|region wallonne))?$/.exec(liveQuery);
  const latestPrices=!year&&!args?.language&&!args?.open_licence_only&&(!args?.topic||args.topic==="economy")&&/^(?:(?:latest|current|actuele|huidige|dernier|actuel) )?(?:inflation(?: rate)?|inflatie|cpi|gezondheidsindex|consumptieprijsindex|health index|smoothed health index|consumer price index|indice des prix a la consommation)(?:(?: (?:in|of|van|en|de))? (?:belgium|belgie|belgique))?$/.test(liveQuery);
  const genericProperty=!year&&!args?.language&&!args?.open_licence_only&&(!args?.topic||args.topic==="economy")&&/^(?:median (?:house|apartment|property) (?:sale )?prices?|(?:house|apartment) sale prices?|mediane (?:woningprijzen|verkoopprijzen)|prix de vente medians?)$/.test(liveQuery);
  const electricityLimit=electricityCapabilityLimit(q);
  const capabilityBlocked=name=>regionalToolBlocked(q,name)||name==="belgian_statistics"&&/\b(?:prisons?|prisoners?|gevangenis\w*|gedetineerden?|carcerale?|detenus?|students?|studenten)\b/.test(foldedIntent)|| (name==="real_estate_prices"?!genericProperty:name==="belgian_statistics"?(unsupportedIncomeMeasure||labourSubject&&!latestLabour||priceSubject&&!latestPrices):name==="electricity_grid"?!!electricityLimit:false);
  const live=authority?.need==="localised municipal unemployment rates"||suppressRelated?null:ROUTING.find(([re,name])=>!capabilityBlocked(name)&&tokens.some(t=>re.test(t)));
  // A district-level sales lookup is not a request for modern municipal
  // median prices. Offer the reviewed transaction-count tool when the exact
  // archive is actually the top result. Extra subject qualifiers stay intact.
  const fullTokens=tokenize(reportQuery,{cap:200});
  const districtSales=fullTokens.length===4&&["sales","real","estate","district"].every(t=>fullTokens.includes(t));
  let namedStructured=results[0]&&(titleIdentity(results[0].title)===normalizedTitle||
    districtSales&&results[0].id==="national:NodeID674")?structuredHint(results[0].id):null;
  // Verify a location-qualified query against the archive itself. Do not
  // strip arbitrary extra subject words or silently reinterpret a municipality.
  const districtIntent=/^\s*sales\s+(?:of\s+)?real\s+estate\s+(?:(?:by|per|par|in)\s+)?district\s+(?:(?:of|de)\s+|d['’])?(.+?)\s*$/i.exec(intentQuery);
  if(!namedStructured&&districtIntent&&results[0]?.id==="national:NodeID674"){
    const label=districtIntent[1].trim();
    const area=await reviewedDistrictArea(reader,label,year);
    if(area){
      namedStructured={...structuredHint(results[0].id),dataset_id:results[0].id,area:area.area,
        ...(year?{year_from:year,year_to:year}:{}),
        why:"The reviewed archive contains this historical arrondissement. Choose a property category, edition and period explicitly; the requested year's particular observation may be unavailable."};
      results[0].reviewed_geography=area;
    }
  }
  const historic=historicalQueryHint(q,{scope,topic:args?.topic,year,lang});
  // A query word that no returned record matches (e.g. "batteries" in "solar panels photovoltaic batteries") is named, so the caller
  // does not read the results as covering it. Pinned sources are matched by need, not by word, so only scored results count here.
  const shownIdx=new Set(),shownIds=new Set(results.map(r=>r.id));for(const s of scored)if(shownIds.has(s.d.id))shownIdx.add(s.idx);
  const pinnedWords=new Set(pinned.flatMap(d=>tokenize(d.t+" "+d.s+" "+d.p,{cap:60})));
  // A named authoritative register is a semantic match, even if its displayed
  // title uses another language. Count only terms explicitly evidenced by the
  // matched authority's vocabulary, not arbitrary unmatched query qualifiers.
  const authorityWords=pinned.length?new Set(authority.when.flat()):new Set();
  if(pinned.length){
    if(authority.need==="municipal residential property sale prices")for(const term of tokens)authorityWords.add(term);
    const normalized=" "+norm(intentQuery).replace(/[^a-z0-9]+/g," ").trim()+" ";
    for(const alias of authority.aliases||[])if(normalized.includes(" "+norm(alias).replace(/[^a-z0-9]+/g," ").trim()+" "))for(const t of tokenize(alias))authorityWords.add(t);
  }
  for(const w of authority?.covers||[])authorityWords.add(w);
  const authorityMatch=t=>[...authorityWords].some(w=>t===w||(t.length>=5&&w.length>=5&&(authority.completeTerms?t.startsWith(w):t.startsWith(w)||w.startsWith(t))));
  // A topic pin is not evidence that every requested qualifier is covered by
  // that particular record. Do not borrow words from other results or sources.
  // The school directory / model intent validators explicitly checked all
  // qualifiers; VAT and other broad rules have not.
  const validatedIntent=authority&&(authority.need==="French Community school directory"||authority.need==="Flemish Community school directory"||authority.need==="school directories by education community"||
    authority.need==="Flemish geological 3D model (G3Dv3.1)"||authority.need==="Flemish hydrogeological 3D model (H3Dv2.1)");
  for(const result of results){
    const d=pinned.find(p=>p.id===result.id);if(!d)continue;
    const sourceWords=new Set(tokenize(d.t+" "+d.s+" "+d.p,{cap:100}));
    const missing=validatedIntent?[]:tokens.filter((t,i)=>!authorityMatch(t)&&!groups[i].some(w=>sourceWords.has(w))&&!(isPhotovoltaicTerm(t)&&[...sourceWords].some(w=>photovoltaicEvidence(w,d.tp))));
    if(missing.length)result.authority_qualifiers_not_established=missing;
  }
  const qualifierUncertain=results.some(r=>r.authority_qualifiers_not_established?.length);
  // A secondary supporting register can lack a requested term without
  // invalidating the primary reviewed source. Keep per-record warnings and
  // assess the route/status against the leading pinned source.
  const primaryAuthorityUncertain=!!results[0]?.authority_qualifiers_not_established?.length||results[0]?.match_basis==="authoritative_component";
  // A location name may be absent from national catalogue metadata but still
  // be a valid exact place in the independent Statbel registry. Only a narrow
  // population + place query qualifies; never reinterpret an extra subject,
  // exclusion, year or fuzzy match as a municipality.
  let verifiedPopulationPlace=null;
  if(dataScope&&authority?.need==="population counts"&&pinned.length&&live?.[1]==="belgian_statistics"&&rawQuery.length<=200&&tokenize(intentQuery,{cap:200}).length<=MAX_QUERY_TOKENS){
    const place=/^\s*(?:population|bevolking|inwoners|habitants|inhabitants|residents)(?:\s+(?:of|in|van|de|du|des))?\s+(.+?)\s*[?.!]*\s*$/i.exec(intentQuery)?.[1];
    if(place&&qualifierUncertain)verifiedPopulationPlace=await reviewedSearchPlace(reader,place);
  }
  const areaWords=new Set(results[0]?.reviewed_geography?tokenize(districtIntent[1],{cap:40}):[]);
  const absent=tokens.filter((t,i)=>!areaWords.has(t)&&![...shownIdx].some(x=>own[i].has(x)||related[i].has(x))&&!groups[i].some(w=>pinnedWords.has(w))&&!authorityMatch(t));
  const nowhere=absent.filter(t=>{const i=tokens.indexOf(t);return!own[i].size&&!related[i].size});
  // A bounded lexical search must not imply that it evaluated omitted qualifiers.
  // An exact title can establish all its terms without extra posting reads.
  const unranked=exactRecord||exactPinned?[]:leftOut??fullTokens.slice(MAX_QUERY_TOKENS);
  const exactShown=results.some(r=>titleIdentity(r.title)===normalizedTitle);
  const completeLexical=results.some(r=>!r.matches_only&&!r.authoritative_source&&r.match_basis!=="authoritative_component");
  const matchStatus=!results.length?"no_results":rawQuery.length>200||unranked.length?"query_not_fully_ranked":exactShown?"exact_title":
    pinned.length?(primaryAuthorityUncertain?"authoritative_topic_partial":"authoritative_topic_match"):completeLexical?(reviewedSubjects.length?"reviewed_concepts_matched":"all_ranked_terms_matched"):"partial_matches_only";
  // Edition labels are useful alternatives, never evidence satisfying the
  // explicit covers_year observation filter. Restrict by region, subject and
  // remaining facets, and keep the extra reads within the existing budget.
  const excludedMapEditions=[];
  if(year&&regionalIntent&&reader.reads<MAX_ASSET_READS-3){
    const labels=await postings(reader,"~mapedition"+year,shards);
    for(const idx of labels.filter(i=>inRange(i)&&regionalCandidates.has(i)&&groups.every((g,j)=>own[j].has(i)||related[j].has(i)||tokens[j]===String(year))).slice(0,6)){
      if(reader.reads>=MAX_ASSET_READS-2||excludedMapEditions.length>=3)break;
      const d=await docAt(idx),edition=d&&mapEditionEvidence(d.t,d.y);
      if(!edition||edition.title_edition_year!==year||coversYear(d,year)||filterReasons(d,{ignoreCoverageYear:true}).length)continue;
      excludedMapEditions.push({id:d.id,title:d.t,publisher:d.p,landing_page:d.w,edition,declared_or_indexed_period:d.y||null,reason:"Named edition matches; observation coverage year is not established."});
    }
  }
  // Alternate scope suggestions reuse already-read postings, not a second
  // search or an implicit scope switch. Require all ranked concepts.
  const alternateScopes=[];
  if(scope!=="all"&&(!results.length||matchStatus==="partial_matches_only")&&(reviewedSubjects.length||tokens.length===1)){
    const smallest=own.map((s,i)=>[...new Set([...s,...related[i]])]).sort((a,b)=>a.length-b.length)[0]||[];
    for(const [kind,bounds] of Object.entries(manifest.ranges||{})){
      if(kind===scope||!Array.isArray(bounds))continue;
      if(smallest.some(i=>i>=bounds[0]&&i<bounds[1]&&passes(i)&&groups.every((g,j)=>own[j].has(i)||related[j].has(i))))alternateScopes.push(kind);
    }
  }
  const publicationIntent=annualReportIntent;
  const elsewhere=officialElsewhere(tokenize(q,{cap:200}));
  return{query:q,scope,candidates_considered:counts.size,match_status:matchStatus,...(elsewhere?{official_source_outside_catalogue:elsewhere}:{}),
    ...(excludedMapEditions.length?{excluded_map_editions:excludedMapEditions,edition_note:"These are discovery alternatives, not matches to covers_year. Remove the coverage filter and search for the named edition if that is what you intended."}:{}),
    ...(alternateScopes.length?{alternate_scopes:{scopes:alternateScopes,note:"Indexed subject matches exist outside the selected scope; use an explicit scope or all. No other scope was substituted."}}:{}),
    ...(geographyNote?{geographic_query_note:geographyNote}:{}),
    ...(namedEdition?{requested_map_edition:{year:namedEdition,note:"The requested year is matched against the indexed map title edition, not observation coverage. Use covers_year to filter documented coverage."}}:{}),
    ...(regionalIntent?{geography_constraint:{region:regionalIntent,note:"Regional catalogue evidence is required for these environmental concepts. Other regions are not substituted. A title, publisher or declared coverage does not establish row-level geography."}}:{}),
    ...(reviewedSubjects.length?{concept_note:"Reviewed multilingual phrase and publisher matches are catalogue discovery evidence. Publisher-domain matches identify relevant sources, not proof of specific measures, inspections or observations. Other query qualifiers must be verified separately."}:{}),
    ...(vmmReport?{publisher_constraint:{publisher:"Flanders Environment Agency",publisher_alias:"Vlaamse Milieumaatschappij (VMM)",note:"Only matching publication records by this publisher are returned. This is not a complete list of all VMM publications."}}:{}),
    ...(explicitConjunction?{conjunction_note:"Every ranked term must occur in the same catalogue record. This does not establish a joined dataset or a shared observation grain; search each subject separately if needed."}:{}),
    ...(scope==="datasets"&&tokens.includes("capaciteitswijzer")?{scope_suggestion:{scope:"maps",why:"The Capaciteitswijzer is an interactive map, not a verified tabular dataset. Search maps or all to include it."}}:{}),
    ...(scope==="datasets"&&publicationIntent?{scope_suggestion:{scope:"publications",why:"The query asks for annual reports. Dataset scope excludes standalone publications such as PDFs; use publications or all to include them. The current results still honour your selected scope."}}:{}),
    ...(qualifierUncertain?{authority_qualifier_note:"Reviewed authority pins establish the subject, not every query qualifier. Per-record authority_qualifiers_not_established lists terms not evidenced by the source title, indexed description or reviewed rule; verify them before using that source as an answer."}:{}),
    ...(unranked.length?{query_terms_not_ranked:unranked,query_budget_note:"Only the first "+MAX_QUERY_TOKENS+" distinct searchable terms were ranked. The remaining terms are not verified; refine the query or use the explicit filters."}:{}),
    ...(rawQuery.length>200?{query_truncated:true,query_length_note:"Only the first 200 characters were accepted for this search."}:{}),
    ...(electricityLimit?{analytical_capability_limit:electricityLimit}:{}),
    ...(matchStatus==="partial_matches_only"?{match_note:"No shown record matched all ranked query terms. These partial lexical results are not substitutes for the requested resource."}:{}),...(intentQuery!==q?{normalized_query:intentQuery}:{}),
    ...(countIntent?{reviewed_query_note:"The requested district, years or catalogue filters could not be verified against the reviewed transaction-count archive. Other catalogue results are lexical matches, not a substitute for these counts."}:vatIntent?.kind==="vatregionalintent"&&results[0]?.id===VAT_ID&&results[0]?.authoritative_source?{related_tool:{...structuredHint(VAT_ID),year:2025,nace_vintage:2025}}:vatIntent?.unsupported?{reviewed_query_note:"This VAT statistics query requests multiple reference years or an unsupported classification combination. No reviewed single-edition source establishes that coverage; lexical matches are not substitutes."}:densityIntent&&authority?.need!=="municipal population density"?{reviewed_query_note:"Population density requires a matching population and area at the requested geographic grain. The municipal workbook is not a statistical-sector or raster dataset; belgian_statistics supplies population counts, not density."}:exactLocalRate?{reviewed_query_note:exactLocalRate.caveat}:suppressRelated?{}:namedStructured?{related_tool:namedStructured}:historic?{related_tool:historic}:rawQuery.length<=200&&(latestLabour||latestPrices)?{related_tool:{name:"belgian_statistics",why:"The full query matches a supported latest-only national or regional statistical capability. The actual latest observation is verified by the analytical tool, not by catalogue matching.",topic:latestLabour?"labour":"prices",...(latestLabour?.[1]?{places:[latestLabour[1]]}:{})}}:propertyIntent?{property_observation:{...propertyEvidence,requested_place:propertyIntent.place,requested_year:propertyYear,requested_type:propertyIntent.type},...(propertyEvidence?.status==="verified_snapshot_observation"?{related_tool:{name:"real_estate_prices",why:"The exact annual median resale price for this place and property type is published and verified in the reviewed snapshot.",places:[propertyIntent.place],year:propertyEvidence.year,type:propertyIntent.type,verified_observation:propertyEvidence}}:{})}:fiscalIntent?{income_observation:{...fiscalEvidence,requested_place:fiscalIntent.place,requested_year:fiscalYear,requested_measure:fiscalIntent.measure},...(fiscalEvidence?.status==="verified_snapshot_observation"?{related_tool:{name:"belgian_statistics",why:"The exact place, income year and requested fiscal measure are supported by the reviewed Statbel snapshot. The tool returns fiscal income statistics, not disposable income or medians.",topic:"income",places:[fiscalIntent.place],income_year:fiscalEvidence.income_year,verified_place:fiscalEvidence.place,verified_observation:fiscalEvidence}}:{})}:unsupportedIncomeMeasure?{reviewed_query_note:"The reviewed fiscal statistics tool supplies average net taxable income, not median or disposable income, gross salary or wages. Statbel separately publishes median income per tax declaration (not per inhabitant) at https://bestat.statbel.fgov.be/bestat/crosstable.xhtml?view=520b295c-bf04-4768-a14f-fa58a566ab8c for Belgium and the regions. Catalogue matches must be checked for the exact measure."}:populationIntent?{population_observation:{...populationEvidence,requested_place:populationIntent.place,requested_year:populationYear},...(populationEvidence?.status==="verified_snapshot_observation"?{related_tool:{name:"belgian_statistics",why:"The exact place/year population total is available in the reviewed Statbel snapshot. This recommendation is separate from the catalogue results and their publisher-declared periods.",topic:"population",places:[populationIntent.place],year:populationYear,verified_place:populationEvidence.place,verified_observation:populationEvidence}}:{})}:verifiedPopulationPlace?{related_tool:{name:"belgian_statistics",why:"The requested place is independently resolved in the reviewed Statbel geography registry; use the statistics tool to establish actual population figures and reference year.",topic:"population",places:[verifiedPopulationPlace.requested],verified_place:verifiedPopulationPlace}}:live&&!exactShown&&!unranked.length&&rawQuery.length<=200&&(!pinned.length||!absent.length&&!primaryAuthorityUncertain)?{related_tool:{name:live[1],why:live[2],...(live[1]==="belgian_statistics"&&latestLabour?{topic:"labour"}:live[1]==="belgian_statistics"&&latestPrices?{topic:"prices"}:{})}}:{}),
    ...(pinned.length||excluded.length?{guidance:{need:authority.need,authoritative_source:authority.why,...(authority.sourceRole?{source_role:authority.sourceRole,measure_status:"requested_rate_not_available"}:{}),...(authority.relatedSource?{related_source:authority.relatedSource}:{}),...(authority.caveat?{caveat:authority.caveat}:{}),
      ...(excluded.length?{excluded_sources:excluded,filter_note:pinned.length?"Some authoritative records did not meet your filters.":"All identified authoritative records were excluded by your filters; other results are not substitutes for those records."}:{})}}:{}),
    ...(absent.length?{words_not_matched:absent,words_note:(nowhere.length?"No record in the catalogue matches "+nowhere.map(w=>"'"+w+"'").join(", ")+". ":"")+
      (absent.length>nowhere.length?"No result shown matches "+absent.filter(w=>!nowhere.includes(w)).map(w=>"'"+w+"'").join(", ")+"; search for it on its own to see those records. ":"")+(results.length?(pinned.length?"Authoritative sources are selected by topic, not necessarily every literal query word. Unmatched terms describe lexical/alias coverage; any additional requested qualifier is not established by those sources.":"These results cover the other matched words only."):"No matching results were found.")}:{}),
    ...(results.some(r=>r.matches_only)?{partial_matches:results[0]?.reviewed_geography?"matches_only describes catalogue text matching; reviewed_geography separately verifies the named historical arrondissement in the archive. Other qualifiers are not inferred.":"Results with matches_only match only those words of the query, not all of it (e.g. 'home' without 'battery'); they are listed because few records match every word."}:{}),
    ...((year||lang)&&facets?{filters:{...(year?{covers_year:year}:{}),...(lang?{language:lang}:{})},filter_note:"Only records whose period"+(lang?" or language":"")+" is known can match"+(year?"; year evidence is publisher-declared, profiled or based on reviewed observation samples; an unknown end is not assumed to be current":"")+". Records that state neither are left out, not judged."}:{}),
    ...(skipped&&results.length<limit?{note_partial:"Fewer results than asked: some candidates were not scored to stay within the service budget. A shorter or more specific query finds them."}:{}),results,note:TRUST_NOTE};
}

// Known semantic source mismatch (issue #199). Shared with the index builder
// so search results, derived cards and exact lookups obey the same decision.
export function semanticQuarantine(id,urls,columns){
  const mismatch=contentMismatch(id,columns);if(mismatch)return mismatch;
  if(id!=="national:87d9fa1f-59f8-4276-8a98-940f36f189d9")return null;
  const bad=(urls||[]).some(url=>{
    try{const u=new URL(url);return /(^|\.)vmm\.(?:vlaanderen\.be|be)$/i.test(u.hostname)&&/\/indicator-concentratie-ammoniak\/nh3-/i.test(u.pathname)}catch{return false}
  });
  return bad?"The indexed PFAS record links to ammonia (NH3) files, not PFAS measurements. Distributions, previews and derived file statistics are quarantined pending source correction (issue #199). Consult the publisher's PFAS landing page.":null;
}

async function loadRecord(reader,rawId){
  const id=String(rawId||"").slice(0,300);if(!id)return{error:"id is required: pass a dataset id from search_datasets."};
  const shard=await reader.json("/mcp/i/"+idShard(id)+".json")||{},idx=shard[id];
  if(idx===undefined)return{error:"Unknown dataset id '"+id.slice(0,80)+"'. Use search_datasets to find ids."};
  const [light,detail]=await Promise.all([reader.json("/mcp/d/"+Math.floor(idx/DOC_CHUNK)+".json"),reader.json("/mcp/x/"+Math.floor(idx/DETAIL_CHUNK)+".json")]);
  const d=light?.[idx%DOC_CHUNK],x=detail?.[idx%DETAIL_CHUNK];
  if(!d||!x)return{error:"The record for '"+id.slice(0,80)+"' could not be read from the index; try again shortly."};
  // Legacy indexes may still carry offending links; retain a runtime guard.
  const urls=(x.files||[]).map(f=>f.u);
  const warning=d.qw||semanticQuarantine(d.id,urls,x.cols)||semanticQuarantine(id,urls,x.cols);
  if(warning){
    return{d:{...d,tier:"metadata",f:[],qw:warning},x:{...x,files:[],cols:[],cm:0,pr:null,d:[x.d,warning].filter(Boolean).join(" ")},quarantine:warning};
  }
  return{d,x};
}
// Files preview_dataset can read: CSV/TSV distributions that the harvest put in the catalogue relay index.
const previewable=x=>(x.files||[]).filter(f=>f.r&&!f.fm&&!f.fu&&(!f.a||["download","declared_download"].includes(f.a)||f.a==="service"&&limitedDistribution(f.u)));
/** Excel files the server may read (workbook-preview.mjs); listed only for records without a CSV/TSV file. */
const workbooks=x=>(x.files||[]).filter(f=>f.xr&&!f.fm&&!f.fu);
/** ZIP files (zip-preview.mjs); same condition. */
const archives=x=>(x.files||[]).filter(f=>f.zr);
/** Access databases read once and published as a dated snapshot (index flag ax). */
const databases=x=>(x.files||[]).filter(f=>f.ax&&!f.fm&&!f.fu);
/** Map layers a WFS or OGC API Features service returns as a table (layer-preview.mjs). */
const layers=x=>(x.files||[]).map(f=>({f,layer:layerOf(f)})).filter(l=>l.layer);
const serverReadableFiles=x=>archives(x).length>0||workbooks(x).length>0||databases(x).length>0||layers(x).length>0;
const serverReadable=(d,x)=>!structuredHint(d.id)&&(!!previewSource(d.id)||archives(x).length>0||workbooks(x).length>0||databases(x).length>0||layers(x).length>0);
const zipText=previewFile=>async(id,max)=>{
  const got=await previewFile(id,PREVIEW_BYTES*2);if(got.error)return got;
  try{const m=await firstTextMember(got.bytes,max);return{bytes:m.bytes,truncated:!m.whole,totalBytes:null,zipBytes:got.totalBytes,contentType:"",member:m.name}}catch(e){return{error:e.message}}
};
// A profile belongs to a URL, not to the dataset's other language editions.
// Keep the default preview and analysis on the same inspected distribution.
function chooseDistribution(x,card,files){
  const profiled=card?.validation?.status!=="historical_unvalidated"&&card?.file?.url;
  // of a health register's paperwork, the list of variables says most
  const variables=files.find(f=>registerFileRole(f.u)==="list_of_variables");if(variables&&files.every(f=>registerFileRole(f.u)))return variables;
  const complete=files.filter(f=>!limitedDistribution(f.u)),eligible=complete.length?complete:files;
  return eligible.find(f=>f.u===profiled)||eligible.find(f=>f.u===x.cf)||eligible[0];
}
const ANALYSIS_RELAY_LIMIT=8*1024*1024;
// EU frequency vocabulary (publications.europa.eu/resource/authority/frequency) as words. A publisher that points at an unresolved
// RDF blank node leaves an opaque id in the harvest: that is not a cycle, so it is reported as not stated.
const CYCLE_WORDS={"1MIN":"every minute","5MIN":"every five minutes","10MIN":"every ten minutes","15MIN":"every fifteen minutes","30MIN":"every thirty minutes",
  HOURLY:"hourly","12HRS":"twice a day",CONT:"continuously",CONTINUOUS:"continuously",UPDATE_CONT:"continuously",REAL_TIME:"in real time",DAILY:"daily",DAILY_2:"twice a day",
  WEEKLY:"weekly",WEEKLY_2:"twice a week",WEEKLY_3:"three times a week",BIWEEKLY:"every two weeks",MONTHLY:"monthly",MONTHLY_2:"twice a month",MONTHLY_3:"three times a month",
  BIMONTHLY:"every two months",QUARTERLY:"quarterly",ANNUAL_2:"twice a year",ANNUAL_3:"three times a year",ANNUAL:"yearly",BIENNIAL:"every two years",TRIENNIAL:"every three years",
  QUADRENNIAL:"every four years",QUINQUENNIAL:"every five years",DECENNIAL:"every ten years",IRREG:"irregularly",AS_NEEDED:"as needed",NEVER:"never (a one-off release)",
  NOT_PLANNED:"no updates planned",ARCHIVED:"archived, no further updates",OTHER:"other (not specified)",UNKNOWN:"unknown"};
export function updateCycle(code){
  const c=String(code||"").trim().toUpperCase();
  if(!c)return{update_cycle:"not declared by the publisher",update_cycle_declared:false};
  if(CYCLE_WORDS[c])return{update_cycle:CYCLE_WORDS[c],update_cycle_code:c};
  if(/^[A-Z0-9_]{2,20}$/.test(c))return{update_cycle:c.toLowerCase().replace(/_/g," "),update_cycle_code:c};
  return{update_cycle:"not declared by the publisher",update_cycle_declared:false,update_cycle_note:"The publisher's metadata names an update cycle that cannot be resolved (an internal reference, not a code)."};
}

/** How to analyse the whole file: preview and card read only its start. Download links (the publisher's, and the relay for sandboxes
 *  that allow few domains), the in-browser SQL page, and the exact domains a network allowlist needs. */
function analysisFor(x,origin,id,dialect=null,card=null,structured=null,selected=null){
  const files=x.files||[],downloads=files.filter(y=>!y.fm&&!y.fu&&(["download","declared_download"].includes(y.a)||(!y.a&&y.r)));
  // Do not call an access page or API documentation a whole-file download.
  const f=selected||chooseDistribution(x,card,downloads.filter(y=>y.r))||chooseDistribution(x,card,downloads.filter(y=>/csv|tsv/i.test(y.f||"")))||chooseDistribution(x,card,downloads)||chooseDistribution(x,card,previewable(x).filter(y=>limitedDistribution(y.u)));
  if(!f)return files.length?{access_note:"No direct whole-file download has been identified. Open the publisher's access page or service, and follow its terms; an API or registration page is not the data file.",access_links:files.map(y=>({url:y.u,kind:y.a||"unknown",...(y.fm?{format_warning:"A file check found a format mismatch; do not parse as declared."}:y.fu?{format_warning:"An alternate language export of this indicator returned a different format. This URL has not independently been verified; automatic CSV analysis is withheld."}:{}),...(y.ac?{conditions:y.ac}:{})}))}:x.url?{access_note:"No direct distribution is indexed. Consult the publisher landing page for actual access, formats and reuse terms; this is not a verified data file or API.",access_links:[{url:x.url,kind:"landing_page"}]}:null;
  const host=u=>{try{return new URL(u).hostname}catch{return null}};
  const observedSize=card?.file?.url===f.u?card.file.total_bytes:null;
  // A bounded read may prove a lower bound above the cap even without a total.
  // Never infer that a newer edition fits from a small historical sample.
  const knownSizes=[f.s,observedSize,card?.file?.url===f.u?card.file.bytes_read:null,dialect?.totalBytes].filter(n=>Number.isFinite(Number(n))&&Number(n)>0).map(Number);
  const oversized=knownSizes.some(n=>n>ANALYSIS_RELAY_LIMIT);
  const relayUrl=f.r&&!oversized?origin+"/api/dataset-file/"+f.r:null;
  const hosts=[...new Set([host(f.u),relayUrl&&host(origin)].filter(Boolean))];
  const src=f.u,delim=dialect?.delimiter,dec=dialect?.decimal==="comma";
  const delimited=/csv|tsv/i.test(f.f);
  const knownNonUtf8=!!dialect?.encoding&&!/^utf-8$/i.test(dialect.encoding);
  const browserRoute=delimited&&!oversized&&downloads.length===1;
  const selection=card?.file?.url===f.u&&card.validation?.status!=="historical_unvalidated"?"profiled_distribution":x.cf===f.u?"inspected_header":"catalogue_order";
  const localFormat=String(f.f||"").toUpperCase();
  if(limitedDistribution(f.u))return{access_note:"Publisher supplies a limited API sample, not a complete dataset export. Use the source service to establish total coverage and pagination before analysis.",download:f.u,download_kind:"limited_api_sample",hosts_to_allow:hosts};
  const profileNote=card?.file?.url===f.u?(card.validation?.status==="historical_unvalidated"?LEGACY_NOTE+" ":card.file.rows_exact?"The recorded dataset card read the whole file at its profiling date; its row count is exact for that version. ":"The recorded dataset card covers a bounded sample of this distribution. "):"No whole-file profile is available for this distribution. ";
  const previewNote=previewable(x).length||serverReadable({id:id},x)?"preview_dataset reads a bounded portion, and whole_file_read indicates whether that read was complete. ":"preview_dataset is not available for this record. ";
  const localNote=delimited?(oversized?"Download directly from the publisher and analyse locally; the file exceeds the 8 MiB relay limit.":browserRoute?"Download the file for fresh whole-file analysis, or try web_sql if the file can be read in the browser (source access and size limits apply).":"Download the selected distribution directly for fresh whole-file analysis; the dataset-level browser link does not guarantee this edition."):/XLSX|XLS|ODS/.test(localFormat)?"Download the workbook, identify the correct sheet and inspect its structure before analysing locally. The browser CSV/TSV SQL lab cannot read this workbook directly.":/ZIP/.test(localFormat)?"Download the archive, inspect its members and choose the correct data file before analysis. The browser CSV/TSV SQL lab cannot query this archive directly.":"Download the file and use a format-appropriate local reader; direct browser CSV/TSV SQL analysis is not available for this distribution.";
  return{whole_file:profileNote+previewNote+localNote,
    ...(structured?{reviewed_query:{tool:structured.tool,snapshot_version:structured.snapshot_version,note:"For supported measures and periods, use the reviewed query; it answers from a verified snapshot, not the current publisher file."}}:{}),
    download:f.u,download_kind:f.a||"declared_download",
    selection_basis:selection,...(oversized?{relay_note:"Withheld: known file size exceeds the 8 MiB relay limit. Use the original publisher distribution."}:relayUrl?{download_via_relay:relayUrl,relay_note:"Optional relay for the same file through "+host(origin)+"; only works for CSV/TSV up to 8 MiB, and the current file size may not be verified."}:{}),
    ...(browserRoute?{web_sql:origin+"/?dataset="+encodeURIComponent(id)}:{}),
    hosts_to_allow:hosts,sandbox_note:"In a sandbox with a network allowlist the download fails unless "+(hosts.length>1?"one of these domains is":"this domain is")+" allowed: "+hosts.join(", ")+". Say so to the user rather than reporting the file as broken.",
    ...(delimited&&knownNonUtf8?{duckdb_note:"The live preview detected "+dialect.encoding+". Download the selected file and transcode to UTF-8 before running CSV SQL, or use a reader with explicitly verified support for that encoding."}:{}),
    ...(delimited&&!knownNonUtf8?(()=>{
      const rel="read_csv('"+src.replace(/'/g,"''")+"'"+(delim?", delim='"+(delim==="\t"?"\\t":delim)+"'":"")+(dec?", decimal_separator=','":"")+", header=true)";
      // the card's repairs as a query: -999-style codes become NULL, coordinates written wrongly get lat_wgs84/lon_wgs84
      const clean=card?.repairs&&card.file?.url===f.u?repairSelectSql(card,rel):null;
      return{duckdb:"SELECT COUNT(*) FROM "+rel.replace(/\)$/,", all_varchar=true)")+";",duckdb_note:"Uses the original publisher URL, not the size-limited relay. Requires network access; if encoding or delimiter is unknown, verify it with preview_dataset before running. all_varchar preserves identifier text.",...(clean?{duckdb_repaired:clean+";",duckdb_repaired_note:"The same file with the repairs listed under card.repairs applied; the published columns stay as they are and coordinate_repair says per row what was done."}:{})};
    })():{})};
}

export async function getDataset(reader,args){
  const partition=archivePartitionId(args?.id),reference=archiveReferenceId(args?.id);
  if(reference){
    const parent=await getDataset(reader,{id:AWV_ARCHIVE_ID});
    if(parent.error||parent.data_quality_warning)return{error:parent.error||parent.data_quality_warning};
    const schema=awvSchema(reference.schema_role);
    return{id:reference.reference_id,parent_dataset_id:AWV_ARCHIVE_ID,title:parent.title+" — "+reference.role,publisher:parent.publisher,kind:"dataset",topic:parent.topic,licence:parent.licence,landing_page:parent.landing_page,source_links:parent.source_links,access_tier:"download",columns:schema.fields,schema_evidence:schema,reviewed_reference_audit:awvReviewedReferenceAudit(reference.schema_role),reference_selection:reference,preview_available:true,files:[{format:"CSV",url:reference.url,access_kind:"download",size_bytes:null}],analysis:{download:reference.url,access_note:"Reference table, not a series of counts. The current reference ID namespace changed in July 2026; do not join earlier observation files without a historical mapping."},note:TRUST_NOTE};
  }
  if(partition){
    if(partition.status!=="listed_at_review")return{error:"Requested partition was not listed in the dated publisher directory.",archive_selection:partition};
    const parent=await getDataset(reader,{id:AWV_ARCHIVE_ID});
    if(parent.error||parent.data_quality_warning)return{error:parent.error||parent.data_quality_warning};
    return{id:partition.partition_id,parent_dataset_id:AWV_ARCHIVE_ID,title:parent.title+" — "+partition.month,publisher:parent.publisher,kind:"dataset",topic:parent.topic,licence:parent.licence,landing_page:parent.landing_page,source_links:parent.source_links,access_tier:"download",columns:awvSchema("observations",partition.month).fields,schema_evidence:awvSchema("observations",partition.month),...(awvReviewedMonthAudit(partition.month)?{reviewed_observation_audit:awvReviewedMonthAudit(partition.month),reviewed_analytical_access:awvCalendarAccess(partition.month)}:awvReviewedHistoricalAudit(partition.month)?{reviewed_observation_audit:awvReviewedHistoricalAudit(partition.month)}:{}),field_notes:{columns:"Publisher-documented positional names; source CSV has no header. Preview checks live row shape."},archive_selection:partition,preview_available:true,files:[{format:"CSV",url:partition.url,access_kind:"download",size_bytes:null}],analysis:{download:partition.url,access_note:"One monthly partition only. Direct publisher download; inspect the schema, time interval, counter direction, missing values and reference-table joins before counting or aggregating."},note:TRUST_NOTE};
  }
  const rec=await loadRecord(reader,args?.id);if(rec.error)return{error:rec.error};
  const {d,x}=rec,auth=AUTHORITIES.find(a=>a.ids.includes(d.id)),reviewedPv=Object.values(PV_REGIONAL_SOURCES).flat().find(s=>s.id===d.id);
  const archive=archiveEvidence(d.id);
  const candidateCard=rec.quarantine||archive?null:await cardFor(reader,d.id);
  const card=candidateCard&&(x.files||[]).some(f=>!f.fm&&!f.fu&&f.u===candidateCard.file?.url)?candidateCard:null;
  const structured=rec.quarantine?null:(d.id===VAT_ID?await vatEvidence(reader,d.id):d.id===BANKRUPTCY_ID?await bankruptcyEvidence(reader,d.id):await structuredEvidence(reader,d.id));
  const analysis=rec.quarantine?null:archive?{access_note:"This is a partitioned series, not one table. Select a listed monthly observation file; the site and direction tables are reference data. No whole-series SQL or row count is established.",archive_index:archive.source,latest_ended_calendar_month:archive.latest_ended_calendar_month}:analysisFor(x,reader.origin,d.id,null,card,structured);
  const relationships=rec.quarantine?null:await relationshipEvidence(reader,d.id,analysis?.download);
  const reviewedProfileComparison=compareReviewedProfile(card,relationships,d.id);
  const aggregateAudit=rec.quarantine?null:await fluviusEvidence(reader,d.id,analysis?.download);
  const consumptionAudit=rec.quarantine?null:await consumptionReconciliation(reader,d.id,analysis?.download);
  const municipalSnapshot=relationships?await favvMunicipalMetadata(reader,d.id,analysis?.download):null;
  const canPreview=!archive&&(previewable(x).length>0||serverReadable(d,x));
  const spatialAccess=rec.quarantine?null:geospatialAccess(x.files);
  const environmentalEvidence=rec.quarantine?null:environmentalSourceEvidence(d.id);
  const mismatchedHeader=x.cm===1&&x.cf&&analysis?.download&&x.cf!==analysis.download;
  const useCardHeader=!!card?.file&&(!x.cols?.length||mismatchedHeader)&&card.file.url===analysis?.download;
  const cols=archive?awvSchema("observations").fields:(useCardHeader?(card?.columns||[]).map(c=>c.name).filter(Boolean):mismatchedHeader?[]:x.cols||[]).filter(c=>!binaryHeader(c));
  // Say why a field is empty, so an empty value is not read as "no columns" or "link broken".
  const fieldNotes={
    ...(x.cn&&!x.ce&&!x.cu?{contact:"Publisher declares a contact name, but no email or URL."}:{}),
    updated:(d.ub?"Publisher date selected from "+d.ub.replace(/_/g," ")+". Processing and catalogue modification do not prove a change of content or the latest observation.":"Publisher catalogue date, not necessarily when the data was refreshed; files are often replaced without touching the record.")+(canPreview?" preview_dataset compares it with dates in the file.":""),
    ...(archive?{columns:"Publisher-documented headerless positional schema; exact records are checked by partition preview."}:!cols.length?{columns:"No column list is available in this record."+(canPreview?" preview_dataset reads the real columns from the file.":"")}:x.cm===2?{columns:"Hand-reviewed conceptual schema, not a file header or independently verified exact column names."}:!x.cols?.length||x.cm?{columns:"Recorded from a file inspection; not a current-file schema guarantee."}:{}),
    ...(!x.pr?{link_check:"No conclusive weekly link-check result is recorded: the last check of its files was inconclusive (timeout, rate limit or the publisher blocking the checker) or its formats are not checked. This is not a sign of a broken link."+(canPreview?" preview_dataset reads the file live.":"")}:{}),
    ...((x.files||[]).some(f=>!f.s)?{size_bytes:"Null where the publisher declares no file size."}:{}),
    units:"Check the publisher description, column names and any unit-of-measure column in the file; units may differ by row. Do not assume one."
  };
  const descriptionEvidence=x.de||publisherDescriptionEvidence(x.d);
  const cycle=descriptionUpdateCycle(updateCycle(x.fq),descriptionEvidence),source=x.url||d.w||null;
  // Fields the publisher's own record leaves empty: named as gaps in the source, with the page where the publisher may say more.
  const rawPeriod=archive||card?.validation?.status==="historical_unvalidated"?null:card?.coverage?.time;
  const legacyEvent=temporalColumnRole(rawPeriod?.column)==="commissioning_event";
  const legacyRefresh=isRefreshDateColumn(rawPeriod?.column);
  const measuredPeriod=legacyEvent||legacyRefresh?null:rawPeriod;
  const refreshPeriod=card?.validation?.status==="historical_unvalidated"?null:card?.coverage?.refresh_time||(legacyRefresh?rawPeriod:null);
  const eventPeriod=card?.validation?.status==="historical_unvalidated"?null:card?.coverage?.event_time||(legacyEvent?rawPeriod:null);
  const eventAudit=aggregateAudit?.period?.meaning?.startsWith("commissioning ")&&aggregateAudit.period;
  const snapshotAudit=aggregateAudit?.period?.meaning==="installed-stock snapshot month"&&aggregateAudit.period;
  const eventEvidence=eventAudit?{from:eventAudit.from,to:eventAudit.to,column:eventAudit.column,role:"commissioning_event",source:"dated whole-file audit",audited_at:aggregateAudit.downloaded_at,distinct_labels:eventAudit.distinct_labels,missing_rows:eventAudit.missing_rows,note:"Commissioning labels in the audited register, not historical stock observations."}:eventPeriod?{from:eventPeriod.from,to:eventPeriod.to,column:eventPeriod.column,role:"commissioning_event",source:"profiled file",whole_file:!!card?.file?.rows_exact,note:"Commissioning labels, not historical stock observations or proof of refresh cadence."}:null;
  const gaps=[!d.l&&"licence",cycle.update_cycle_declared===false&&"update cycle",(!x.cols?.length||x.cm)&&"column list",!x.ce&&!x.cu&&(x.cn?"contact email or URL":"contact"),!d.u&&"update date",!x.tc&&!measuredPeriod&&!eventEvidence&&"period covered"].filter(Boolean);
  // What the data is about in time, language, access and lineage: declared by the publisher, or read from the file (said which).
  const about={
    ...(!archive&&x.tc?{period:{from:x.tc.s,to:x.tc.e,source:d.c?"from the hand-reviewed description of this dataset":"declared by the publisher",...(d.yb?{coverage_basis:d.yb,coverage_note:COVERAGE_BASIS[d.yb]}:{}),...(x.tc.pe?{planned_end:x.tc.pe,planned_end_note:"The publisher gives a future validity or planning date, not evidence of data coverage through that date."}:{})}}:measuredPeriod?{period:{from:measuredPeriod.from,to:measuredPeriod.to,source:"read from the file (column "+measuredPeriod.column+")"}}:{}),
    ...(x.lang?{languages:x.lang}:{}),
    ...(x.ar&&x.ar!=="PUBLIC"?{access_rights:{value:x.ar,note:x.ar==="NON_PUBLIC"?"The publisher marks this dataset as not public: the record describes it, but the data itself is not openly available.":"The publisher restricts access: expect a request, registration or conditions before you get the data."}}:x.ar?{access_rights:{value:x.ar}}:{}),
    ...(x.prov?{lineage:x.prov}:{}),...(x.crs?{coordinate_systems:x.crs}:{}),...(x.res?{spatial_resolution_m:x.res}:{}),
    ...(x.hvd?{eu_high_value_dataset:x.hvd}:{}),...(x.std?{conforms_to:x.std}:{}),...(x.iss?{first_published:x.iss}:{})
  };
  const profile=card?.validation?.status==="historical_unvalidated"?{profiled_at:card.profiled_at,validation:card.validation,historical_reported_rows:card.file.historical_rows,historical_reported_whole_file:card.file.historical_rows_exact}:card?.file?{validation:card.validation,rows:card.file.rows,rows_exact:!!card.file.rows_exact,...(card.file.rows_exact?{}:{rows_note:"Rows in the first "+Math.round((card.file.bytes_read||0)/1024)+" KiB read by the weekly check; the whole file has more."}),
    ...(measuredPeriod?{period:{from:measuredPeriod.from,to:measuredPeriod.to,column:measuredPeriod.column}}:{}),profiled_at:card.profiled_at}:null;
  return{id:d.id,title:d.t,publisher:d.p,...(d.rp?{data_availability:REGISTER_NOTE}:{}),kind:d.k||"dataset",topic:d.tp,hand_reviewed:!!d.c,...digitizedScope(d.id),...(TABLE_OF_RECORD[d.id]?{structured_query:{name:"historical_statistics",dataset:TABLE_OF_RECORD[d.id],why:"The figures of this table can be queried directly, by place, type and year."}}:{}),
    ...(archive?{archive_evidence:archive}:{}),
    ...(datasetLifecycle(d.id,source)?{dataset_lifecycle:datasetLifecycle(d.id,source)}:{}),
    ...(datasetTemporalSemantics(d.id,source)?{series_time_semantics:datasetTemporalSemantics(d.id,source)}:{}),
    ...(reviewedObservationCoverage(d.id,source)?{reviewed_observation_coverage:reviewedObservationCoverage(d.id,source)}:{}),
    licence:{label:d.l||NOT_DECLARED,family:d.lf||"unknown",...licenceFacts(d,x),...(x.lcf?{conflict:"Copies of this dataset in other catalogues state different licences: "+x.lcf.join("; ")+"."}:{}),...(x.lt?{terms_text:x.lt}:{}),...(d.ls?{suggestion:{...d.ls,note:"Publisher-wide pattern only; verify this dataset’s actual terms before reuse."}}:{}),...(x.lrev?{source:"The publisher's own page, read on "+x.lrev.checked+": "+x.lrev.says}:x.lsrc?{source:/^publisher:/.test(x.lsrc)?"The licence "+x.lsrc.slice(10)+" states on "+(x.lshare||90)+" % of its catalogue records; this hand-reviewed record has none of its own.":"The publisher's licence, from the harvested record "+x.lsrc+" of the same dataset."}:{}),...(!d.l&&source?{check:source}:{})},
    updated:d.u||null,...(d.ub?{updated_basis:d.ub}:{}),...(x.pd?{publisher_dates:{...x.pd,note:"Publisher-declared processing and modification dates; none establishes the date of the latest observation or a content change."}}:{}),...(x.dt?{description_note:"Indexed description may be truncated; consult the publisher source for all caveats and coverage limitations."}:{}),...cycle,...(descriptionEvidence?{publisher_description_evidence:descriptionEvidence}:{}),
    ...(gaps.length?{not_declared_by_publisher:{fields:gaps,source_page:source,note:"These are gaps in the publisher's own catalogue record, not faults in this tool. The source page may give them."}}:{}),
    ...(profile?{data_profile:profile}:{}),
    ...(eventEvidence?{event_date_bounds:eventEvidence}:{}),
    ...(refreshPeriod?{record_refresh:{...refreshPeriod,role:"record_refresh_timestamp",note:"Inventory maintenance dates, not observation coverage or proof of a content change."}}:{}),
    ...(mapEditionEvidence(d.t,d.y)?{map_edition:mapEditionEvidence(d.t,d.y)}:{}),
    ...(snapshotAudit?{snapshot_reference_evidence:{...snapshotAudit,source:"dated whole-file audit",audited_at:aggregateAudit.downloaded_at,note:"Observed snapshot month, not a continuous series; do not sum snapshots."}}:measuredPeriod&&temporalColumnRole(measuredPeriod.column)==="snapshot_reference"?{snapshot_reference_evidence:{...measuredPeriod,source:"profiled file",note:"Snapshot labels, not a continuous series."}}:{}),
    ...about,...(!archive&&d.fy?{file_observed_years:d.fy,file_coverage_note:"Whole-file reporting-year bounds, separate from the publisher-declared boundary."}:{}),...(!legacyEvent&&!legacyRefresh&&card?.coverage?.observed_years?{observed_year_evidence:{...card.coverage.observed_years,distribution:card.file?.url,profiled_at:card.profiled_at}}:{}),...(x.pinf?{publisher_inferred:"The catalogue record names no publisher; this one is inferred from the record's "+({kbo:"owner enterprise number",mail:"contact address",domain:"contact e-mail domain",host:"website or file host",slug:"dataset id on the publisher's own portal"}[x.pinf]||x.pinf)+"."}:{}),
    geography:x.g||null,landing_page:x.url||null,
    source_links:{publisher_landing_page:x.url||null,catalogue_record:rec.quarantine?null:reader.origin+"/?dataset="+encodeURIComponent(d.id),note:"Publisher landing page is the indexed source link (not necessarily a direct file). Catalogue record is maintained by Belgium Data Desk; the files array lists original distribution URLs."},contact:{...(x.cn?{name:x.cn}:{}),email:x.ce||null,url:x.cu||null},description:x.d||"",columns:cols,access_tier:d.tier||null,
    ...(analysis?{analysis}:{}),
    ...(spatialAccess?{geospatial_access:spatialAccess}:{}),
    ...(environmentalEvidence?{reviewed_source_evidence:environmentalEvidence}:{}),
    ...(relationships?{relationship_evidence:relationships}:{}),
    ...(reviewedProfileComparison?{reviewed_profile_comparison:reviewedProfileComparison}:{}),
    ...(aggregateAudit?{aggregate_audit:aggregateAudit}:{}),
    ...(consumptionAudit?{consumption_reconciliation:consumptionAudit}:{}),
    ...(municipalSnapshot?{municipal_snapshot:municipalSnapshot}:{}),
    ...(auth?{authoritative_source:{need:auth.need,why:auth.why,...(auth.caveat?{caveat:auth.caveat}:{})}}:{}),
    ...(reviewedPv?{reviewed_source_scope:reviewedPv}:{}),
    preview_available:canPreview,
    ...(structured?{structured_access:structured}:{}),
    ...(rec.quarantine?{data_quality_warning:rec.quarantine}:{web_url:reader.origin+"/?dataset="+encodeURIComponent(d.id)}),
    link_check:x.pr?{checked_on:x.pr.at,files_checked:x.pr.n,files_ok:x.pr.ok,format_mismatches:x.pr.mm,...(Number.isInteger(x.pr.matched)?{format_matches:x.pr.matched,format_not_checked:x.pr.uncheckedFormat,oldest_checked_on:x.pr.oldest||null}:{}),note:"Historical aggregate of conclusive link probes; checked_on is the newest probe date, not the date of every distribution. A reachable link does not establish matching format or whole-file content."}:null,field_notes:fieldNotes,
    distribution_evidence:{listed_count:(x.files||[]).length,declared_https_count:x.distribution_count??(x.files||[]).length,omitted_count:Math.max(0,(x.distribution_count??(x.files||[]).length)-(x.files||[]).length),note:"Per-file checks describe dated URL-specific observations when available; missing evidence means unknown, not failed. A matched signature does not establish an inspected workbook, schema, licence or observation."},
    ...(cols.length?{column_evidence:{basis:archive?"publisher_documented_headerless":useCardHeader?"profiled_file_header":x.cm===2?"hand_reviewed_conceptual_schema":x.cm===1?"observed_file_header":x.cols?.length?"catalogue_declared":"profiled_file_header",...(useCardHeader?{distribution:card.file.url}:x.cf?{distribution:x.cf}:{}),note:"Column information is not proof of current distribution contents."}}:{}),
    // LDES endpoints: "stream" = answered with LDES/TREE vocabulary when checked; not a statement about history completeness
    ...(x.sc?{stream_check:x.sc.map(s=>({endpoint:s.url,checked_on:s.at,result:s.result,...(s.status?{http_status:s.status}:{}),...(s.error?{error:s.error}:{})}))}:{}),
    files:(x.files||[]).map(f=>({format:f.f,url:f.u,size_bytes:f.s||null,access_kind:f.a||"unknown",...(f.check?{check_evidence:f.check}:{}),...(f.fm?{format_warning:"A file check found a format mismatch; do not parse as declared."}:f.fu?{format_warning:"An alternate language export of this indicator returned a different format. This URL has not independently been verified; automatic CSV analysis is withheld."}:{}),...(f.ac?{access_conditions:f.ac}:{})})),...(card?{card:card.file?.sha256?{...card,file:{...card.file,sha256_is_prefix:card.file.sha256.length<64}}:card}:{}),
    trust:trustSummary(d,x,card,measuredPeriod),note:TRUST_NOTE};
}

const cut=(s,cap=MAX_CELL_CHARS)=>{const t=String(s??"");if(t.length<=cap)return t;const chars=[...t];return chars.length>cap?chars.slice(0,cap-1).join("")+"…":t};
const DELIMITER_NAMES={",":"comma",";":"semicolon","\t":"tab","|":"pipe"};
/** Compare observed preview evidence with the cached card of the same distribution. */
export function comparePreviewCard(card,file,rowCount,truncated,latest,latestMonth,latestYear=new Map()){
  if(!card?.file||card.file.url!==file.u||card.validation?.status==="historical_unvalidated")return null;
  const differences=[];
  if(!truncated&&card.file.rows_exact&&Number.isInteger(card.file.rows)&&card.file.rows!==rowCount)
    differences.push({field:"row_count",cached:card.file.rows,live:rowCount,live_scope:"whole file"});
  for(const period of [card.coverage?.time,card.coverage?.refresh_time].filter(Boolean)){
  const col=period?.column,previous=period?.to;
  if(col&&typeof previous==="string"&&/^\d{4}(?:-\d{2}(?:-\d{2})?)?$/.test(previous)){
    const day=latest.get(col),month=latestMonth.get(col),year=latestYear.get(col);
    // Compare at the coarsest observed precision, not a fabricated day.
    // Cached monthly bounds may have been normalized to the first of a month.
    // Never infer a loss from a partial live or cached read.
    const precision=year||previous.length===4?4:month||previous.length===7?7:10;
    const values=[day,month,year].filter(Boolean).map(v=>v.slice(0,precision)).sort();
    const live=values.at(-1),old=previous.slice(0,precision);
    if(live&&(live>old||live<old&&!truncated&&card.file.rows_exact)){
      differences.push({field:isRefreshDateColumn(col)?"latest_record_refresh":precision===4?"latest_reporting_year":precision===7?"latest_reporting_month":"latest_reporting_date",column:col,cached:old,live,live_scope:truncated?"rows read":"whole file"});
    }
  }
  }
  return differences.length?{status:"difference_detected",card_profiled_at:card.profiled_at,differences,
    note:"The live preview disagrees with the cached card for this distribution. Treat cached statistics as historical; this is row-count and date-label evidence, not a content fingerprint comparison."}:null;
}

/** First rows of a dataset's CSV/TSV file, read through the catalogue relay (only pre-indexed publisher URLs; never a caller-supplied URL). */
// Raw positional sample for an explicitly selected archive partition. No
// header inference, no schema, no observation count, no aggregate or join.
async function previewArchivePartition(reader,partition,args,previewFile,reference=null){
  const selected=reference||partition,id=reference?reference.reference_id:partition.partition_id;
  const metadata=await getDataset(reader,{id});
  if(metadata.error)return metadata;
  const base={id:metadata.id,parent_dataset_id:AWV_ARCHIVE_ID,title:metadata.title,publisher:metadata.publisher,landing_page:metadata.landing_page,source_links:metadata.source_links,...(reference?{reference_selection:reference}:{archive_selection:partition}),file:{format:"CSV",url:selected.url}};
  if(!previewFile)return{...base,error:"File preview is not available on this server."};
  const got=await previewFile(id,PREVIEW_BYTES);
  if(got.error)return{...base,error:"Publisher partition could not be read: "+got.error};
  const kind=binaryPayloadKind(got.bytes);
  if(kind)return{...base,error:"Publisher returned "+kind+" rather than a delimited file."};
  const {encoding,skip}=encodingFor(got.bytes),text=new TextDecoder(encoding).decode(got.bytes.subarray(skip));
  if(/^\s*</.test(text)||/html/i.test(got.contentType||""))return{...base,error:"Publisher returned markup instead of CSV."};
  const delimiter=detectDelimiter(text,{url:selected.url,format:"CSV"});
  const audit=reference?null:createAwvObservationAudit(partition.month),refIssues={},refKeys=new Set();let repeated=0;
  const onRow=values=>{if(audit){audit.observe(values);return}
    for(const issue of inspectAwvReference(values,reference.schema_role))refIssues[issue]=(refIssues[issue]||0)+1;
    const key=JSON.stringify(reference.schema_role==="sites"?[values[0]]:values.slice(0,2));if(refKeys.has(key))repeated++;else refKeys.add(key);
  };
  const parsed=parseDelimitedText(text,{delimiter,sampleRows:Math.min(10,Math.max(1,Number(args?.rows)||5)),inferRows:0,complete:!got.truncated,headerMode:"raw",onRow});
  if(parsed.malformedRows||!parsed.rowCount)return{...base,error:"No reliable raw-record preview: malformed or incomplete logical records.",parse_evidence:{malformed_records:parsed.malformedRows,partial_tail_discarded:parsed.partialTail}};
  const evidence=audit?audit.result({wholeFile:!got.truncated}):{scope:got.truncated?"bounded_prefix":"whole_reference_file",records_checked:parsed.rowCount,issues:refIssues,repeated_keys:repeated,distinct_keys:refKeys.size,note:"Current reference records only; no historical join verified."};
  const schema=awvSchema(reference?reference.schema_role:"observations",partition?.month),conforms=parsed.headers.length===schema.fields.length&&(audit?evidence.records_with_issues===0:!Object.keys(refIssues).length&&repeated===0);
  const fields=parsed.headers.slice(0,20);
  let rows=parsed.samples.map(r=>fields.map(k=>cut(r[k],80)));
  while(rows.length>1&&JSON.stringify(rows).length>6000)rows.pop();
  return{...base,file:{...base.file,size_bytes:got.totalBytes??null},delimiter:DELIMITER_NAMES[delimiter]||delimiter,encoding,distribution_scope:reference?"reference_table":"calendar_month_partition",whole_file_read:!got.truncated,whole_series_read:false,header_status:conforms?"publisher_documented_headerless":"unverified_first_record_preserved",schema_evidence:{...schema,live_row_shape:conforms?"conforms":"mismatch_or_data_issue"},...(conforms?{columns:schema.fields}:{}),...(audit?{observation_evidence:evidence}:{reference_evidence:evidence}),raw_records_read:parsed.rowCount,raw_records:rows,raw_field_count:parsed.headers.length,raw_fields_displayed:fields.length,display_evidence:{returned_records:rows.length,available_sample_records:parsed.samples.length,cell_character_limit:80},parse_evidence:{partial_tail_discarded:parsed.partialTail},note:conforms?"Publisher-documented headerless positional records; first record preserved. Columns correspond to positions in raw_records. No complete observation coverage, historical join or bicycle total is established. Display cells may be clipped.":"Raw records retained because the checked rows do not fully conform to the reviewed schema. Do not interpret positional fields as validated measurements."};
}
/** Rows that fit the answer: whole rows are left out first, then long cells are clipped, and both are said. */
function fitRows(out,sample,total){
  const size=()=>new TextEncoder().encode(JSON.stringify(out)).byteLength;let cap=MAX_CELL_CHARS;
  out.rows=sample(total,cap);
  while(out.rows.length>1&&size()>MAX_PREVIEW_TEXT)out.rows.pop();
  while(out.rows.length&&size()>MAX_PREVIEW_TEXT&&cap>16){cap=Math.max(16,Math.floor(cap/2));out.rows=sample(out.rows.length,cap)}
  return out;
}
const cell=(v,cap)=>v===null||v===undefined?"":typeof v==="object"?cut(JSON.stringify(v),cap):typeof v==="string"?cut(v,cap):v;
async function previewLayer(d,x,base,rows,previewFile){
  const {f,layer}=layers(x)[0],file={format:f.f,url:f.u},ask=n=>previewFile.layer(layer,n);
  if(!previewFile?.layer)return{...base,error:"File preview is not available on this server."};
  let got=await ask(rows);if(got.truncated)got=await ask(1);
  if(got.error)return{...base,file,error:"The map service could not be read: "+got.error};
  if(got.truncated)return{...base,file,error:"One feature of this layer is larger than a preview reads (a very detailed shape). Open the layer in a GIS program."};
  let g;try{g=readFeatures(got.text)}catch(e){return{...base,file,error:"The layer could not be previewed: "+e.message}}
  const columns=g.columns.slice(0,MAX_PREVIEW_COLUMNS);
  return fitRows({...base,file,layer:layer.layer,service:layer.kind,sample_url:layer.request(rows),...(g.total!==null?{features_in_layer:g.total}:{}),...(g.geometry.length?{geometry_types_in_sample:g.geometry}:{}),
    columns:columns.map(c=>reviewedColumn(d.id,semanticColumn(c),f.u)),...(g.columns.length>columns.length?{columns_omitted:g.columns.length-columns.length}:{}),
    rows:[],rows_read:g.rows.length,whole_file_read:g.total!==null&&g.total===g.rows.length,
    note:(g.rows.length?"The first features the publisher's map service returned just now, as a table; the shapes themselves are left out. ":"The map service answered, but the layer returned no features. ")+(g.total!==null?"features_in_layer is the count the service reports"+(g.total&&g.total%1000===0?"; a round number like this can be the service's own limit rather than the real total":"")+". ":"The service does not report how many features the layer has. ")+"Types are inferred from the sample. sample_url returns the same features as GeoJSON."},
    (n,cap)=>g.rows.slice(0,n).map(r=>Object.fromEntries(columns.map(c=>[c.name,cell(r[c.name],cap)]))),g.rows.length);
}
async function previewDatabase(d,x,base,rows,reader){
  const f=databases(x)[0],S=await reader.json("/previews/access-v1.json"),t=S?.files?.[f.u];
  if(!t)return{...base,file:{format:f.f,url:f.u},error:"The recorded preview of this Access database is not available."};
  return fitRows({...base,file:{format:f.f,url:f.u,size_bytes:t.bytes,file_in_archive:t.member},read_on:S.read_on,table:t.table,rows_in_table:t.rows_total,
    columns:t.columns.map(([name,type])=>reviewedColumn(d.id,semanticColumn({name,type}),f.u)),other_tables:t.other_tables,rows:[],rows_read:t.rows.length,whole_file_read:false,
    note:"An Access database inside a ZIP. This preview was read from the publisher's file on "+S.read_on+", not just now: rows_in_table and the first rows are as they were that day. The other tables explain the codes."},
    (n,cap)=>t.rows.slice(0,Math.min(n,rows)).map(r=>Object.fromEntries(t.columns.map(([k],i)=>[k,cell(r[i],cap)]))),t.rows.length);
}
const ZIP_TABLES={dbf:"the attribute table of a shapefile (its column names are cut at 10 characters; the shapes are left out)",geojson:"the properties of the first map features (the shapes are left out)",gml:"the simple values of the first map features (the shapes are left out; column names are shortened paths)",sqlite:"a table of a database file (shapes are left out)"};
/** First rows of the table inside a ZIP, whatever its form, with what else the archive holds. `files` have {u,f,id}. */
const several=(n,name,what)=>n>1?{table_choice:"The archive holds "+n+" "+what+" with rows and may serve several datasets. These rows are from '"+name+"', chosen by its name, form and size: check that it is the one this record describes."}:{};
/** Rows read from inside a ZIP file by scripts/read-zip-previews.mjs: unpacking costs more CPU than a live request may use. */
async function preparedZip(x,base,rows,reader){
  const p=/^[0-9a-f]{16}$/.test(x.zp||"")?await reader.json("/mcp-preview/"+x.zp+".json"):null;
  if(!p?.answer?.rows)return{...base,error:"The table inside this ZIP file could not be shown right now. Download the file from the landing page.",web_url:reader.origin+"/?dataset="+encodeURIComponent(base.id)};
  const {rows:all,note,...rest}=p.answer,day=String(p.checkedAt).slice(0,10);
  return{...rest,...base,rows:all.slice(0,rows),rows_read:all.length,preview_read_on:day,note:String(note||"").replace("Read just now","Read on "+day)};
}
async function previewZip(d,base,rows,previewFile,reader,args,files){
  if(!previewFile)return{...base,error:"File preview is not available on this server."};
  const web_url=reader.origin+"/?dataset="+encodeURIComponent(d.id);let failed=null;
  const plain=e=>/^(the|a|its|no) /.test(e?.message||"")?e.message:"its content could not be read.";
  for(const f of rankArchives(files).slice(0,3)){
    const file={format:f.f,url:f.u},first=await previewFile(f.id,ZIP_FIRST_BYTES);
    if(first.error){failed??={...base,file,error:"The publisher's file could not be read: "+first.error};continue}
    let zip;try{zip=await openZip(first,{part:previewFile.part&&((a,b,size)=>previewFile.part(f.id,a,b,size)),more:()=>previewFile(f.id,ZIP_MAX_BYTES)})}catch(e){failed??={...base,file,error:"The publisher's file could not be read: "+plain(e),web_url};continue}
    const archive_contents=describeContents(zip.members,zip.complete);file.size_bytes=zip.size;let why="";
    const tables=tablesIn(zip.members,d.t);
    for(const m of tables.slice(0,3)){
      if(m.own<tables[0].own)break;   // the table named like this dataset could not be read: another one would be another subject
      let t;try{t=await readMember(zip,m,rows,d.t)}catch(e){why||=plain(e);continue}
      const shown={...file,file_in_archive:m.name};
      if(t.kind==="text"){
        const out=await previewDataset(reader,args,async(id,max)=>({bytes:t.bytes.subarray(0,max),truncated:!t.whole||t.bytes.length>max,totalBytes:null,zipBytes:zip.size,contentType:"",member:m.name}),{...f,r:f.id});
        if(out.error){why||="the text file inside it could not be read as a table.";continue}
        return{...out,archive_contents,...several(tables.length,m.name,"files")};
      }
      if(t.kind==="xlsx"){let w;try{w=await readWorkbook(t.bytes,rows)}catch(e){why||=plain(e);continue}t={kind:"xlsx",columns:w.columns,rows:w.rows.map(r=>Object.fromEntries(w.columns.map((c,i)=>[c.name,r[i]??""]))),sheet:w.sheet}}
      const columns=t.columns.slice(0,MAX_PREVIEW_COLUMNS);if(!columns.length||!t.rows.length){why||="the table inside it is empty.";continue}
      const many=t.other_tables?.length?several(t.other_tables.length+1,t.table,"tables"):several(tables.length,m.name,"files");
      return fitRows({...base,file:shown,...many,...(t.sheet?{sheet:t.sheet}:{}),...(t.table?{table:t.table}:{}),...(t.other_tables?.length?{other_tables:t.other_tables}:{}),...(t.feature_type?{feature_type:t.feature_type}:{}),...(t.total!=null?{rows_in_table:t.total}:{}),
        columns:columns.map(c=>reviewedColumn(d.id,semanticColumn(c),f.u)),...(t.columns.length>columns.length?{columns_omitted:t.columns.length-columns.length}:{}),
        rows:[],rows_read:t.rows.length,whole_file_read:t.total!=null&&t.total===t.rows.length,archive_contents,
        note:"Read just now from inside the publisher's ZIP file: "+(ZIP_TABLES[t.kind]||"an Excel sheet")+". archive_contents lists the other files; download the archive from file.url for everything. Types are inferred from the sample."},
        (n,cap)=>t.rows.slice(0,Math.min(n,rows)).map(r=>Object.fromEntries(columns.map(c=>[c.name,cell(r[c.name],cap)]))),t.rows.length);
    }
    const kinds=Object.entries(archive_contents.file_types).sort((a,b)=>b[1]-a[1]).slice(0,6).map(([e,n])=>n+" ."+e).join(", ");
    const none={...base,file,archive_contents,error:(why?"The table inside this ZIP file could not be previewed: "+why:"This ZIP file holds no table a preview can show"+(zip.complete?"":" among the files at its start")+" (it contains "+kinds+").")+" Download it from file.url.",web_url};
    if(!failed?.archive_contents||why)failed=none;
  }
  return failed;
}
/** First rows of an Excel-only dataset, in the shape of a CSV preview, plus which sheet and header row were read. */
async function previewWorkbook(d,x,base,rows,previewFile,reader){
  if(!previewFile)return{...base,error:"File preview is not available on this server."};
  const file=workbooks(x)[0],shown={format:file.f,url:file.u},web_url=reader.origin+"/?dataset="+encodeURIComponent(d.id);
  const got=await previewFile(file.xr,WORKBOOK_BYTES);
  if(got.error)return{...base,file:shown,error:"The publisher's file could not be read: "+got.error};
  let source=got.bytes;
  if(got.truncated&&got.totalBytes&&previewFile.part)source={size:got.totalBytes,read:async(from,to)=>{
    if(to<=got.bytes.length)return got.bytes.subarray(from,to);
    const r=await previewFile.part(file.xr,from,to,got.totalBytes);if(r.error)throw Error("the publisher's file could not be read in parts ("+r.error.replace(/\.$/,"")+").");return r.bytes}};
  else if(got.truncated)return{...base,file:{...shown,size_bytes:got.totalBytes||null},error:"This Excel file is larger than the "+WORKBOOK_BYTES/1024/1024+" MB a preview reads"+(got.totalBytes?" ("+Math.round(got.totalBytes/1024/1024*10)/10+" MB)":"")+", and an Excel file can only be opened whole. Download it from file.url.",web_url};
  let w;try{w=await readWorkbook(source,rows)}catch(e){return{...base,file:shown,error:"The Excel file could not be previewed: "+(/^(the|a|its) /.test(e?.message||"")?e.message:"its content could not be read.")+" Download it from file.url.",web_url}}
  const columns=w.columns.slice(0,MAX_PREVIEW_COLUMNS);let cellCap=MAX_CELL_CHARS;
  const sample=n=>w.rows.slice(0,n).map(r=>Object.fromEntries(columns.map((c,i)=>[c.name,typeof r[i]==="string"?cut(r[i],cellCap):r[i]??""])));
  const out={...base,file:{...shown,size_bytes:got.totalBytes||got.bytes.length},sheet:w.sheet,...(w.sheets.length>1?{sheets:w.sheets.slice(0,30),sheet_note:"The workbook has "+w.sheets.length+" sheets; these rows are from '"+w.sheet+"', the first with a table."}:{}),
    header_row:w.header_row,...(w.above.length?{text_above_table:w.above.map(t=>cut(t,300))}:{}),...(w.declared_range?{declared_range:w.declared_range}:{}),
    columns:columns.map(c=>reviewedColumn(d.id,semanticColumn(c),file.u)),...(w.columns.length>columns.length?{columns_omitted:w.columns.length-columns.length}:{}),
    rows:sample(w.rows.length),rows_read:w.rows_read,whole_sheet_read:w.whole_sheet_read,
    note:"Cells are the values saved in the publisher's workbook; dates are written as YYYY-MM-DD. "+(w.header_row===null?"No header row was recognised, so the columns are numbered. ":(w.header_rows>1?"The table has two header rows; column names join them as 'group | column'. ":"The header row was recognised by its shape: check it against the sheet if the names look odd. "))+(w.whole_sheet_read?"":"rows_read counts the rows read for this preview, not the rows in the sheet. ")+(w.declared_range?"declared_range is the range the workbook states for the sheet.":"")};
  const size=()=>new TextEncoder().encode(JSON.stringify(out)).byteLength;
  while(out.rows.length>1&&size()>MAX_PREVIEW_TEXT)out.rows.pop();
  while(out.rows.length&&size()>MAX_PREVIEW_TEXT&&cellCap>16){cellCap=Math.max(16,Math.floor(cellCap/2));out.rows=sample(out.rows.length)}
  return out;
}

export async function previewDataset(reader,args,previewFile,zip=false){
  const reference=archiveReferenceId(args?.id);if(reference)return previewArchivePartition(reader,null,args,previewFile,reference);
  const partition=archivePartitionId(args?.id);
  if(partition)return partition.status==="listed_at_review"?previewArchivePartition(reader,partition,args,previewFile):{error:"Requested partition was not listed in the dated publisher directory.",archive_selection:partition};
  const rec=await loadRecord(reader,args?.id);if(rec.error)return{error:rec.error};
  const {d,x}=rec,rows=Math.min(MAX_PREVIEW_ROWS,Math.max(1,Number(args?.rows)||10));
  const files=zip?[zip]:previewable(x);
  const role=rec.quarantine?null:environmentalSourceEvidence(d.id);
  const base={id:d.id,title:d.t,publisher:d.p,...(d.rp?{data_availability:REGISTER_NOTE}:{}),...(role?{reviewed_data_role:role.role,reviewed_geographic_scope:role.geography,data_role_note:role.note}:{}),landing_page:x.url||null,source_links:{publisher_landing_page:x.url||null,catalogue_record:rec.quarantine?null:reader.origin+"/?dataset="+encodeURIComponent(d.id),note:"Catalogue record maintained by Belgium Data Desk; file.url is the original publisher distribution URL when a file is selected."}};
  if(rec.quarantine)return{...base,error:rec.quarantine};
  if(isPartitionArchive(d.id))return{...base,error:"This record is a partitioned archive; a reference-table preview would not be an observation preview. Choose an exact monthly file from archive_evidence in get_dataset.",archive_evidence:archiveEvidence(d.id)};
  const lifecycle=datasetLifecycle(d.id,x.url);
  if(lifecycle?.status==="discontinued")return{...base,error:"The publisher discontinued this dataset on "+lifecycle.effective_date+", so it returns no rows. Its successor is "+lifecycle.successor+". "+(lifecycle.note||""),successor:lifecycle.successor};
  const other=!files.length&&!serverReadableFiles(x)?previewSource(d.id):null;
  if(other){
    const from=other.record||null,out=from?await previewDataset(reader,{...args,id:from},previewFile):await previewLayer(d,{...x,files:[other.file]},base,rows,previewFile);
    const how=from?"This reviewed record lists no file of its own; the rows come from the publisher's own record of the same dataset, "+from+".":"This reviewed record lists no file of its own; the rows come from the publisher's map service for the same data."+(other.note?" "+other.note:"");
    return{...out,...base,...(from?{previewed_record:from}:{}),preview_source_note:how};
  }
  if(!files.length&&!structuredHint(d.id)&&serverReadableFiles(x)){
    // the quickest reading first; a ZIP that has to be searched comes last
    const deep=()=>previewFile?.unpack?previewZip(d,base,rows,previewFile,reader,args,archives(x).map(f=>({...f,id:f.zr}))):preparedZip(x,base,rows,reader),quick=archives(x).find(f=>opensWithText(f.u));
    if(!previewFile&&!databases(x).length)return{...base,error:"File preview is not available on this server."};
    const ways=[quick&&(()=>previewDataset(reader,args,zipText(previewFile),{...quick,r:quick.zr})),workbooks(x).length&&(()=>previewWorkbook(d,x,base,rows,previewFile,reader)),
      databases(x).length&&(()=>previewDatabase(d,x,base,rows,reader)),layers(x).length&&(()=>previewLayer(d,x,base,rows,previewFile)),(previewFile?.unpack?archives(x).length:x.zp)&&deep].filter(Boolean);
    // when nothing opens, the answer about the table file itself comes first, then what the archive holds
    const failed=[];for(const way of ways){const got=await way();if(!got.error)return got;failed.push(got)}
    const last=failed.at(-1);if(ways.at(-1)!==deep)return quick&&failed.length>1?{...failed[1],archive_error:failed[0].error}:last;
    if(failed.length===1+!!quick)return last;
    return{...failed[quick?1:0],archive_error:last.error,...(last.archive_contents?{archive_contents:last.archive_contents}:{})};
  }
  if(!files.length&&(x.files||[]).some(f=>f.fm||f.fu))return{...base,error:"No verified CSV/TSV preview is available: a file check detected a format mismatch"+((x.files||[]).some(f=>f.fu)?"; alternate language exports have not independently been verified":"")+". Open the publisher landing page for the actual format."};
  if(!files.length&&structuredHint(d.id))return{...base,error:d.id===VAT_ID?"No CSV/TSV preview is available. Use vat_enterprise_statistics for reviewed 2025 regional NACE-BEL 2025 counts; get_dataset describes the snapshot coverage.":d.id===BANKRUPTCY_ID?"No CSV/TSV preview is available. Use bankruptcy_statistics for reviewed monthly counts by geography and NACE section. Use get_dataset for source coverage.":"No CSV/TSV preview is available. Use query_structured_dataset for reviewed historical transaction counts; choose xlsx, zip or compare explicitly. Use get_dataset for the source coverage.",related_tool:structuredHint(d.id)};
  if(!files.length)return{...base,error:"No previewable CSV/TSV file for this dataset (formats listed: "+((d.f||[]).join(", ")||"none")+"). Open the landing page or the web app link to inspect it.",web_url:reader.origin+"/?dataset="+encodeURIComponent(d.id)};
  if(!previewFile)return{...base,error:"File preview is not available on this server."};
  const card=await cardFor(reader,d.id).catch(()=>null);
  const file=chooseDistribution(x,card,files);
  const limited=limitedDistribution(file.u);
  // Keep the original file list so a dataset-level browser link is not
  // advertised as a distribution-specific SQL route.
  const previewAnalysis=dialect=>zip?{note:"The table is a file inside a ZIP archive (file.file_in_archive): download the archive from file.url and unpack it before querying."}:analysisFor(x,reader.origin,d.id,{...dialect,encoding,totalBytes:got.totalBytes},card,null,file);
  let got=await previewFile(file.r,PREVIEW_BYTES);
  // files listed as CSV that are really a ZIP
  if(!zip&&previewFile.unpack&&!got.error&&/^PK\u0003\u0004/.test(new TextDecoder().decode(got.bytes.subarray(0,4)))){const out=await previewZip(d,base,rows,previewFile,reader,args,[{...file,id:file.r}]);if(!out.error||out.archive_contents&&!out.archive_contents.file_types.xml)return out}
  if(got.error)return{...base,file:{format:file.f,url:file.u},error:"The publisher's file could not be read: "+got.error};
  let bytes=got.bytes;
  const kind=binaryPayloadKind(bytes);if(kind)return{...base,file:{format:file.f,url:file.u},error:"The publisher returned "+kind+" instead of delimited CSV/TSV; no rows were parsed. Open the publisher landing page for the actual format."};
  let {encoding,skip}=encodingFor(bytes);
  let text=new TextDecoder(encoding).decode(bytes.subarray(skip));
  let truncated=got.truncated;
  if(/^\s*</.test(text)||/html/i.test(got.contentType||""))return{...base,file:{format:file.f,url:file.u},error:"The publisher answered with a web page instead of a CSV file; the download link may have moved. Check the landing page."};
  let delimiter=detectDelimiter(text,{url:file.u,format:file.f});
  // Track observed reporting endpoints separately from dates usable as
  // freshness evidence. The two have different rules for future values.
  const latest=new Map(),latestMonth=new Map(),latestYear=new Map(),validityColumns=new Map(),today=new Date().toISOString().slice(0,10);
  const freshnessDates=new Map(),extractionDates=new Map(),eventDates=new Map();
  const seriesSemantics=datasetTemporalSemantics(d.id,x.url);let seriesState={},spatialSample=createSpatialSample();
  const maxLabel=(map,h,v)=>{if(!map.has(h)||map.get(h)<v)map.set(h,v)};
  const onRow=(values,headers)=>{
    spatialSample.observe(values,headers);
    // A date-only placeholder in a multi-column table is not an observation.
    // Keep a single-column calendar/list valid, as in the streamed profile.
    if(headers.length>1&&values.filter(v=>String(v??"").trim()).length<2)return;
    if(seriesSemantics){const ix=seriesState.timeIndex??(seriesState.timeIndex=headers.indexOf(seriesSemantics.time_column));if(ix>=0)observeSeriesTime(seriesState,seriesSemantics,headers,values,calendarDay(values[ix]));}
    for(let i=0;i<values.length&&i<headers.length;i++){
    const h=headers[i];if(!validityColumns.has(h))validityColumns.set(h,isValidityDateColumn(h));if(validityColumns.get(h))continue;const v=String(values[i]??"").trim();
    if(temporalColumnRole(h)==="commissioning_event"){
      const label=/^(?:18|19|20)\d{2}$/.test(v)&&isReportingYearColumn(h)?v:/^(?:18|19|20)\d{2}-(0[1-9]|1[0-2])$/.test(v)?v:calendarDay(v);
      if(label){const e=eventDates.get(h)||{column:h,role:"commissioning_event",from:label,to:label,recognised_rows:0};
        if(label<e.from)e.from=label;if(label>e.to)e.to=label;e.recognised_rows++;eventDates.set(h,e);}
      continue;
    }
    // Only explicit reporting-year columns qualify: numeric identifiers
    // are not dates. Preserve year precision rather than fabricating a day.
    if(isReportingYearColumn(h)&&/^(?:18|19|20)\d{2}$/.test(v)&&+v>=1800&&+v<=2100)maxLabel(latestYear,h,v);
    // A publisher may report a month rather than a day (e.g. Fluvius peildatum).
    // Keep that precision separately; never fabricate an observation on the first day.
    const month=/^(\d{4})-(0[1-9]|1[0-2])$/.exec(v);
    if(month&&+month[1]>=1800&&+month[1]<=2100)maxLabel(latestMonth,h,v);
    const iso=calendarDay(v);if(!iso)continue;
    if(isExtractionDateColumn(h)){
      const e=extractionDates.get(h)||{column:h,from:iso,to:iso,recognised_rows:0};
      if(iso<e.from)e.from=iso;if(iso>e.to)e.to=iso;e.recognised_rows++;extractionDates.set(h,e);
    }
    // Endpoint comparison includes actual forecast labels. Freshness
    // excludes future dates, so future predictions do not imply a fresh read.
    maxLabel(latest,h,iso);
    if(iso<=today&&+iso.slice(0,4)>=1900)maxLabel(freshnessDates,h,iso)
  }};
  let parsed=parseDelimitedText(text,{delimiter,sampleRows:rows,inferRows:1000,onRow,complete:!truncated});
  // Very wide GeoJSON columns can make the first CSV record longer than 64 KiB.
  // Retry only when we read a header but no complete record. Never report zero sample
  // rows as if the underlying dataset were empty.
  if(truncated&&!parsed.rowCount&&!parsed.malformedRows){
    const more=await previewFile(file.r,PREVIEW_BYTES*4);
    if(!more.error&&more.bytes.length>got.bytes.length){
      got=more;bytes=got.bytes;
      const kind=binaryPayloadKind(bytes);if(kind)return{...base,file:{format:file.f,url:file.u},error:"The publisher returned "+kind+" instead of delimited CSV/TSV; no rows were parsed."};
      ({encoding,skip}=encodingFor(bytes));
      text=new TextDecoder(encoding).decode(bytes.subarray(skip));truncated=got.truncated;
      if(/^\s*</.test(text)||/html/i.test(got.contentType||""))return{...base,file:{format:file.f,url:file.u},error:"The publisher answered with a web page instead of a CSV file; check the landing page."};
      delimiter=detectDelimiter(text,{url:file.u,format:file.f});
      latest.clear();latestMonth.clear();latestYear.clear();freshnessDates.clear();validityColumns.clear();extractionDates.clear();eventDates.clear();seriesState={};spatialSample=createSpatialSample();
      parsed=parseDelimitedText(text,{delimiter,sampleRows:rows,inferRows:1000,onRow,complete:!truncated});
    }
  }
  if(parsed.headerSuspect)return{...base,file:{format:file.f,url:file.u},error:"The first record appears to be data rather than column names. No rows or totals were inferred; consult the publisher schema before reading this headerless file.",parse_evidence:{suspected_missing_header:true}};
  if(parsed.malformedRows)return{...base,file:{format:file.f,url:file.u},error:"Malformed delimited records: "+parsed.malformedRows+" invalid records in the bytes read; preview and row-count claims withheld.",parse_evidence:{malformed_rows:parsed.malformedRows,width_errors:parsed.widthErrors,quote_errors:parsed.quoteErrors},analysis:previewAnalysis({delimiter})};
  if(truncated&&!parsed.rowCount)return{...base,file:{format:file.f,url:file.u},
    error:"The first data record exceeds the bounded preview size; no complete row could be read. This does not mean the dataset is empty.",
    columns:parsed.headers.slice(0,MAX_PREVIEW_COLUMNS).map((name,i)=>semanticColumn({name,type:parsed.types[i]||"string"})),
    analysis:previewAnalysis({delimiter}),
    note:"The catalogue's whole-file row count is separate evidence. Use the publisher file or browser SQL for data rows."};
  if(!parsed.headers.length)return{...base,file:{format:file.f,url:file.u},error:"The file is empty or could not be parsed as delimited text."};
  const cols=parsed.headers.slice(0,MAX_PREVIEW_COLUMNS);
  const available=parsed.samples.length;
  let cellCap=MAX_CELL_CHARS;
  const sample=(n)=>parsed.samples.slice(0,n).map(r=>Object.fromEntries(cols.map(h=>[h,cut(r[h],cellCap)])));
  // Belgian files often write 1.234,5: say so, so numbers are not misread.
  const commaDecimals=parsed.samples.some(r=>cols.some(h=>/^-?\d{1,3}(\.\d{3})*,\d+$|^-?\d+,\d+$/.test(String(r[h]??"").trim())));
  const newest=[...freshnessDates].sort((p,q)=>q[1].localeCompare(p[1]))[0];
  const catalogueDate=d.u||null,daysAfter=newest&&catalogueDate?Math.round((Date.parse(newest[1])-Date.parse(catalogueDate))/864e5):null;
  const freshness=newest?{latest_date_in_rows_read:newest[1],coverage_scope:truncated||limited?"partial_read_not_dataset_maximum":"whole_file",column:newest[0],date_role:isRefreshDateColumn(newest[0])?"record_refresh_timestamp":isExtractionDateColumn(newest[0])?"extraction_timestamp":"date_in_source_rows",...(d.ub?{publisher_date:catalogueDate,publisher_date_basis:d.ub}:{catalogue_updated:catalogueDate}),
    ...(daysAfter>30?{...(d.ub?{data_newer_than_publisher_date:true}:{data_newer_than_catalogue_date:true}),note:"The inspected rows contain dates up to "+newest[1]+" ("+newest[0]+"), later than the publisher date "+catalogueDate+": the dates describe different things and do not establish when the file changed."}:{})}:null;
  // Compare only like-for-like distributions. A changed row count or a later date
  // is evidence of disagreement with the cached card, not a byte/content hash.
  // An equal row count and reporting period do not prove the file is unchanged.
  const cardComparison=limited?null:comparePreviewCard(card,file,parsed.rowCount,truncated,latest,latestMonth,latestYear);
  if(seriesSemantics&&cardComparison){
    for(const diff of cardComparison.differences)if(diff.column===seriesSemantics.time_column&&diff.field.startsWith("latest_reporting_"))diff.field=diff.field.replace("latest_reporting_","latest_valid_time_");
    cardComparison.note+=" For this mixed series, timestamp bounds may include forecast validity dates; they are not observed-production coverage.";
  }
  const seriesTime=seriesTimeEvidence(seriesState,seriesSemantics,{wholeFile:!truncated&&!limited,rowsRead:parsed.rowCount});
  // Measures only: identifiers, codes, years and flags have no unit.
  const numeric=parsed.headers.slice(0,MAX_PREVIEW_COLUMNS).filter((h,i)=>/^(integer|number)$/.test(parsed.types[i]||"")&&!identifierKind(h)&&!isExtractionDateColumn(h)&&!/(^|[_\s-])(id|code|nis|refnis|ins|postcode|zip|jaar|year|annee|indicator|flag|nr|nummer|number)([_\s-]|$)/i.test(String(h).trim()));
  const unitColumns=parsed.headers.filter(h=>/^(unit|units|unit of measure|unit of measurement|unite|unites|unite de mesure|eenheid|eenheden|meeteenheid|masseinheit|uom)$/.test(String(h).normalize("NFKD").replace(/[\u0300-\u036f]/g,"").toLowerCase().replace(/[_-]+/g," ").trim()));
  const out={...base,file:{format:file.f,url:file.u,size_bytes:got.zipBytes||got.totalBytes||file.s||null,...(got.member?{file_in_archive:got.member}:{})},delimiter:DELIMITER_NAMES[delimiter]||delimiter,encoding,
    ...(commaDecimals?{decimal_separator:"comma"}:{}),...(freshness&&!seriesSemantics&&!limited?{freshness}:{}),
    ...(seriesSemantics?{series_time_semantics:seriesSemantics}:{}),...(seriesTime?{series_time_evidence:seriesTime}:{}),
    ...(cardComparison?{card_comparison:cardComparison}:{}),
    ...(eventDates.size?{event_date_evidence:{columns:[...eventDates.values()].slice(0,3),rows_read:parsed.rowCount,scope:limited?"limited_api_sample":truncated?"bounded_preview":"whole_file",note:"Commissioning dates of registered assets; not historical stock or refresh evidence."}}:{}),
    ...(extractionDates.size?{extraction_date_evidence:{columns:[...extractionDates.values()].slice(0,3),rows_read:parsed.rowCount,scope:limited?"limited_api_sample":truncated?"bounded_preview":"whole_file",note:"Extraction dates describe when records were exported, not the observation period or proof of a content change."}}:{}),
    ...(unitColumns.length?{unit_columns:unitColumns,units:"The file contains possible unit-of-measure columns ("+unitColumns.join(", ")+"). Check their values for each measure and row before comparing or aggregating; do not assume a uniform unit."}:numeric.length?{units:"No dedicated unit-of-measure column was recognized. Numeric columns ("+numeric.slice(0,6).join(", ")+(numeric.length>6?", ...":"")+") may have units in their column names, data values or publisher metadata; if none is stated, say the unit is not declared rather than guessing."}:{}),
    ...(spatialSample.result({wholeFile:!truncated&&!limited,rowsRead:parsed.rowCount})?{spatial_sample:spatialSample.result({wholeFile:!truncated&&!limited,rowsRead:parsed.rowCount})}:{}),
    columns:cols.map((h,i)=>reviewedColumn(d.id,semanticColumn({name:h,type:parsed.types[i]||"string",...(parsed.multiValueRows?.[i]?{multi_value:{separator:";",rows_observed:parsed.multiValueRows[i],scope:!truncated&&!limited?"whole_file":"rows_read"}}:{})}),file.u)),...(parsed.headers.length>cols.length?{columns_omitted:parsed.headers.length-cols.length}:{}),
    rows:sample(available),rows_read:parsed.rowCount,whole_file_read:!truncated&&!limited,
    ...(limited?{distribution_scope:"limited_api_sample",whole_response_read:!truncated,analysis:previewAnalysis({delimiter})}:{}),
    parse_evidence:{profile_version:PROFILE_VERSION,partial_tail_discarded:parsed.partialTail,...(parsed.headers.some((h,i)=>h!==parsed.originalHeaders[i])?{header_mapping:parsed.headers.map((name,i)=>({name,original:parsed.originalHeaders[i]})),note:"Column names were disambiguated for JSON display; the original headers are preserved here."}:{})},
    ...(truncated?{analysis:previewAnalysis({delimiter,decimal:commaDecimals?"comma":"point"})}:{}),
    note:(limited?"The publisher URL explicitly limits or pages the API result. These rows cannot establish total dataset size, coverage, or freshness. ":"")+(truncated?"Only the first "+Math.round(bytes.byteLength/1024)+" KiB were read: rows_read counts rows in that part, not in the whole file. ":"")+"Rows are sampled from the publisher; display clipping is disclosed separately. Types are inferred from the rows read."};
  // Report all preview-display losses explicitly. A truncated cell is not the
  // original value; the original distribution remains linked above.
  const updateDisplayEvidence=()=>{
    const clipped=parsed.samples.slice(0,out.rows.length).reduce((n,r)=>n+cols.filter(h=>[...String(r[h]??"")].length>cellCap).length,0);
    out.display_evidence={requested_rows:rows,sample_rows_available:available,returned_rows:out.rows.length,omitted_rows_for_response_budget:available-out.rows.length,cells_truncated:clipped,max_display_cell_characters:cellCap,response_budget_bytes:MAX_PREVIEW_TEXT};
    if(out.display_evidence.omitted_rows_for_response_budget||clipped)out.display_evidence.note="Only a bounded display sample is shown; ellipses indicate clipped cell text, not original values. Read the original file for full rows and cells.";
  };
  const responseBytes=()=>new TextEncoder().encode(JSON.stringify(out)).byteLength;
  updateDisplayEvidence();
  // Prefer complete small-table samples over verbose cell displays. Never
  // apply this preference to a partial/API sample; clipping is disclosed.
  if(out.whole_file_read&&out.rows.length>1){
    while(responseBytes()>MAX_PREVIEW_TEXT&&cellCap>40){
      cellCap=Math.max(40,Math.floor(cellCap/2));out.rows=sample(available);updateDisplayEvidence();
    }
  }
  while(out.rows.length>1&&responseBytes()>MAX_PREVIEW_TEXT){out.rows.pop();updateDisplayEvidence()}
  // A single row of wide, multibyte values can exceed the response budget.
  // Reduce the display cap, never silently change the original source data.
  while(out.rows.length&&responseBytes()>MAX_PREVIEW_TEXT&&cellCap>16){cellCap=Math.max(16,Math.floor(cellCap/2));out.rows=sample(out.rows.length);updateDisplayEvidence()}
  if(out.rows.length&&responseBytes()>MAX_PREVIEW_TEXT){out.rows=[];updateDisplayEvidence()}
  if(responseBytes()>MAX_PREVIEW_TEXT)return{...base,file:out.file,error:"Preview metadata exceeds the bounded response budget; no sample or row-count claims are returned. Open the original publisher file.",response_budget_bytes:MAX_PREVIEW_TEXT};
  return out;
}

export async function catalogueOverview(reader){
  const m=await reader.json("/mcp/manifest.json");
  if(!m)return{error:"Index not available."};
  const {ranges,pins,edition_title_buckets,...rest}=m;void ranges;void pins;void edition_title_buckets;
  const cards=await reader.json("/cards/summary.json"),checks=await reader.json("/catalogue-sanity.json");
  return{...rest,...(cards?{dataset_cards:cards}:{}),
    // record-level problems the publishers own, counted across the catalogue (scripts/catalogue-sanity.mjs)
    ...(checks?{catalogue_checks:{checked:checks.checked,records_checked:checks.counts?.records??null,denominator_note:"Issue percentages are calculated over raw national and harvested source records before index merging and curated additions, not the searchable catalogue total.",all_gates_passed:checks.gates.every(g=>g.ok),issues:Object.fromEntries(Object.entries(checks.notes).map(([k,v])=>[k,{records:v.count,pct:v.pct}]))}}:{}),note:TRUST_NOTE};
}

/** The dataset card (scripts/dataset-card.mjs) for a record, trimmed for an MCP answer: facts with evidence first. */
/**
 * What a reader can rely on: what this service checked itself, what only the publisher states, and where the two disagree.
 * Publishers are often incomplete or inconsistent; this does not fix them, it keeps their statements apart from what was verified.
 */
const KEY_NAMES={nis_code:"NIS municipality codes",enterprise_number:"enterprise numbers (KBO/BCE)",postcode:"Belgian postcodes",wgs84_point:"WGS84 points inside Belgium",latitude:"latitudes",longitude:"longitudes",lambert72:"Lambert 72 coordinates"};
export function trustSummary(d,x,card,measuredPeriod){
  const checked=[],stated=[],disagreements=[];
  if(x.pr){const p=x.pr;checked.push("Historical link probes: "+p.ok+" of "+p.n+" answered; newest conclusive check "+(p.at||"date not recorded")+(p.oldest&&p.oldest!==p.at?", oldest "+p.oldest:"")+". "+(Number.isInteger(p.matched)?p.matched+" matched the expected format signature, "+p.mm+" mismatched, "+p.uncheckedFormat+" reachable links had no format assertion.":p.mm+" recorded format mismatches; positive format-match counts are not recorded in this aggregate."));}
  const mismatched=(x.files||[]).filter(f=>f.fm),held=(x.files||[]).filter(f=>f.fu);
  if(mismatched.length)checked.push("Format mismatch evidence for "+mismatched.length+" listed distribution(s); automatic parsing withheld. "+mismatched.map(f=>f.u+(f.check?.format?.checked_on?" (format check "+f.check.format.checked_on.slice(0,10)+")":"")).join("; ")+".");
  if(held.length)checked.push(held.length+" alternate export(s) withheld because an equivalent language export mismatched; their own format is not established.");
  if(card?.validation?.status==="historical_unvalidated")checked.push(LEGACY_NOTE+" Historical read dated "+card.profiled_at+".");
  else if(card?.file){
    const f=card.file;checked.push((f.rows_exact?"Whole file read on ":"First "+Math.round((f.bytes_read||0)/1024)+" KiB read on ")+card.profiled_at+": "+(f.rows_exact?"":"at least ")+Number(f.rows).toLocaleString("en-GB")+(f.rows===1?" row":" rows")+(card.columns?.length?", "+card.columns.length+" columns":"")+".");
    if(measuredPeriod)checked.push("Dates in the file run from "+measuredPeriod.from+" to "+measuredPeriod.to+" (column '"+measuredPeriod.column+"').");
    const fr=card.freshness||{};if(fr.content_unchanged_since&&fr.content_unchanged_since<card.profiled_at)checked.push("Data content unchanged in checks since at least "+fr.content_unchanged_since+".");
    if(fr.content_change_seen)checked.push("Content change observed on "+fr.content_change_seen+".");
    else if(fr.last_change_basis==="file date"&&fr.last_change)checked.push("File Last-Modified: "+fr.last_change+".");
    for(const k of (card.coverage?.keys||[]).slice(0,3))checked.push("Column '"+k.column+"' holds "+(KEY_NAMES[k.kind]||String(k.kind).replace(/_/g," ")+" values")+".");
  }
  if(x.cm===1)checked.push("Column list from an earlier file inspection"+(x.cf?" of "+x.cf:"")+"; current schema not established.");
  if(x.cm===2)stated.push("Hand-reviewed conceptual column descriptions; exact file header not verified.");
  if(d.l)stated.push("Licence: "+d.l+(x.lrev?" (read on the publisher's page on "+x.lrev.checked+")":x.lsrc?" (from another record of the same dataset)":"")+".");
  if(d.u)stated.push((d.ub?"Publisher "+d.ub.replace(/_/g," ")+" date: ":"Catalogue last updated: ")+d.u+".");
  if(x.pd)stated.push("Publisher timestamp roles are distinct; a processing date does not establish a content change.");
  if(x.fq)stated.push("Update frequency: "+x.fq.toLowerCase().replace(/_/g," ")+".");
  if(x.tc&&!measuredPeriod)stated.push("Period: "+(x.tc.s||"unknown start")+" to "+(x.tc.e||(x.tc.o?"declared ongoing":"unknown end"))+" (not checked against a file).");
  if(x.g)stated.push("Geography: "+x.g+".");
  for(const g of card?.disagreements||[])disagreements.push(g.text);
  if(x.lcf)disagreements.push("Copies of this dataset in other catalogues state different licences: "+x.lcf.join("; ")+". Check the publisher's page before reuse.");
  return{checked_by_this_service:checked.length?checked:["Nothing: no file of this record could be read or link-checked (the publisher's host may block automated checks, or it has no file)."],
    stated_by_publisher_only:stated,...(disagreements.length?{disagreements}:{}),
    ...(card?.repairs?.summary?.length?{read_differently_than_published:card.repairs.summary}:{}),
    note:"Checked facts describe dated probes and recorded inspections, not guaranteed current contents. Stated facts include catalogue declarations and reviewed source descriptions, not independently verified observations. Catalogue modification, observed content changes and reporting dates are separate facts; none implies the others."+
      (card?.repairs?" Values the publisher wrote in a wrong form (swapped or metre coordinates, -999 for 'unknown') are read the way they were meant, as listed; the file itself is unchanged.":"")};
}

// Exact reviewed publisher field, not a generic inference from the name 'power'.
export function reviewedColumn(id,column,distribution){
  if(id!=="harvest:brussels-open-data:bornes-de-recharge-pour-voitures-electriques-rbc"||column.name!=="power")return column;
  let u;try{u=new URL(distribution)}catch{return column}
  if(!["bruxellesdata.opendatasoft.com","opendata.brussels.be"].includes(u.hostname)||!u.pathname.startsWith("/explore/dataset/bornes-de-recharge-pour-voitures-electriques-rbc/"))return column;
  const {min,max,...rest}=column;
  return {...rest,type:"string",unit:"V",unit_evidence:{publisher_label:"Power (V)",reviewed_on:"2026-12-12",source:"https://opendata.brussels.be/explore/assets/bornes-de-recharge-pour-voitures-electriques-rbc/view/"},multi_value:column.multi_value||{separator:";",note:"Semicolon-separated numeric values observed in the 12 December preview; not scalar kW."}};
}
async function cardFor(reader,id){
  let c=(await reader.json("/cards/"+idShard(id)+".json"))?.[id];
  if(!c||limitedDistribution(c.file?.url)||suspectDataHeader((c.columns||[]).map(col=>col.name))||(c.columns||[]).some(col=>binaryHeader(col.name)))return null;
  if(!currentProfile(c.file)&&c.validation?.status!=="historical_unvalidated")c=historicalCard(c);
  const cols=(c.columns||[]).map(col=>reviewedColumn(id,semanticColumn(col,"text"),c.file?.url));
  const identifiers=new Set(cols.filter(col=>col.role==="identifier"||col.multi_value).map(col=>col.name));
  const facts=(c.facts||[]).filter(f=>!identifiers.has(f.evidence?.column)||!(Object.hasOwn(f.evidence,"min")&&Object.hasOwn(f.evidence,"max")));
  return{profiled_at:c.profiled_at,validation:c.validation,historical_profile:c.historical_profile,facts,...(c.disagreements?.length?{disagreements:c.disagreements}:{}),...(c.repairs?{repairs:c.repairs}:{}),freshness:c.freshness,...(c.last_change_seen?{last_change_seen:c.last_change_seen}:{}),coverage:c.coverage,quality:c.quality,schema:c.schema,
    file:c.file,columns:cols.slice(0,25),
    note:c.validation?.status==="historical_unvalidated"?LEGACY_NOTE:(c.file?.rows_exact
      ?"Computed by code from the whole file ("+Math.round((c.file?.bytes_read||0)/1024)+" KiB) and the catalogue record; change dates are checked against the file's content week over week"
      :"Computed by code from the first "+Math.round((c.file?.bytes_read||0)/1024)+" KiB of the file and the catalogue record; ranges and counts describe the rows read")+". Quote facts with their evidence."};
}

// Compact JSON: the same object is also in structuredContent, and indentation would roughly double the tokens a client reads.
const asText=obj=>({content:[{type:"text",text:JSON.stringify(obj)}],structuredContent:obj,isError:!!obj.error});
// Deep-research shape: one text content item holding JSON with results[{id,title,url}] (search) or {id,title,text,url,metadata} (fetch).
const asPlain=obj=>({content:[{type:"text",text:JSON.stringify(obj)}]});

// The compatibility interface cannot express partial-match warnings on search
// hits. Return only complete lexical matches or reviewed semantic matches, and
// abstain when the bounded query dropped qualifiers. The detailed catalogue
// search remains available for explicitly labelled partial discovery.
// A federal publisher's record is about Belgium, so "inflation Belgium" asks it for no more than "inflation" does. A regional source gets no such credit.
const FEDERAL_PUBLISHER=/^(?:Statbel|FPS |SPF |FOD |Federal |National Bank|RVA|Elia|Infrabel|SNCB|Royal Meteorological|Sciensano)/;
const unmet=(words,x)=>!!words?.some(w=>!(COUNTRY_WORD.test(w)&&FEDERAL_PUBLISHER.test(x.publisher||"")));
const COUNTRY_WORD=/^(?:belgi(?:um|an|e|en|que|ques|sch|sche|es)|belges?|belg)$/;
export function researchHits(r,query){
  if(r.error||r.query_truncated)return [];
  // The compatibility response cannot convey selection-specific evidence.
  // Never turn a missing, partial or unspecified structured observation into
  // a generic citation. A fully observed explicit selection may cite only
  // its linked archive; the fetch document still describes metadata.
  if(r.district_observation){
    const e=r.district_observation;
    if(!["complete_selected_edition","complete_both_editions"].includes(e.status)||!e.period||!e.edition)return [];
    return (r.results||[]).filter(x=>x.id==="national:NodeID674"&&x.match_basis==="reviewed_district_count_intent");
  }
  if(r.bankruptcy_observation){
    if(r.bankruptcy_observation.status!=="complete_monthly_coverage")return [];
    return (r.results||[]).filter(x=>x.id===BANKRUPTCY_ID&&x.match_basis==="reviewed_bankruptcy_count_intent");
  }
  // These snapshots are not the current catalogue distribution. Even a valid
  // snapshot observation does not verify a catalogue document as its source.
  if(r.population_observation||r.income_observation||r.property_observation||r.regional_coverage||r.income_measure_source||r.sector_population_source||r.favv_municipal_observation)return [];
  // Exact titles must preserve order, repeated terms and stopwords. The
  // deduplicating lexical tokenizer is intentionally not an identity test.
  const exact=titleIdentity(query);
  const exactHits=(r.results||[]).filter(x=>["exact_id","exact_model_version"].includes(x.match_basis)||exact&&titleIdentity(x.title)===exact);
  if(exactHits.length)return exactHits;
  if(r.query_terms_not_ranked?.length||r.match_status==="query_not_fully_ranked")return [];
  return (r.results||[]).filter(x=>!x.matches_only&&x.match_basis!=="authoritative_component"&&
    !unmet(x.authority_qualifiers_not_established,x)&&(!x.authoritative_source||!unmet(r.words_not_matched,x)));
}

// The fetch document is evidence about the catalogue entry, not the contents
// of the linked PDF/CSV. Preserve the exact same caveats as get_dataset, even
// when a research client ignores metadata and consumes only the document text.
export function researchDocument(g){
  const period=g.period,lic=g.licence||{},profile=g.data_profile;
  const links=g.source_links||{},publisherUrl=links.publisher_landing_page??g.landing_page??null,catalogueUrl=links.catalogue_record??g.web_url??null;
  const url=publisherUrl||catalogueUrl||g.fallback_url||null;
  const lines=[g.title,"Publisher: "+g.publisher,"Record kind: "+g.kind,"Access tier: "+g.access_tier,
    publisherUrl?"Publisher landing page: "+publisherUrl:"Publisher landing page not declared.",
    catalogueUrl?"Belgium Data Desk catalogue metadata: "+catalogueUrl:"",
    "Licence: "+(lic.label||"none stated")+" ("+(lic.family||"unknown")+")",
    lic.conflict?"Licence conflict: "+lic.conflict:"",
    lic.terms_text?"Licence terms: "+lic.terms_text:"",
    lic.allows?"What the licence allows: "+lic.allows+(lic.terms_url?" Terms: "+lic.terms_url:""):"",
    lic.source?"Licence evidence: "+lic.source:"",
    lic.suggestion?"Licence suggestion only (not verified reuse permission): "+lic.suggestion.label:"",
    g.first_published?"First published: "+g.first_published:"",
    g.updated?"Publisher "+(g.updated_basis||"catalogue date").replace(/_/g," ")+": "+g.updated+" (not proof of file change or observation freshness)":"",
    period?"Reference period: "+(period.from||"unknown")+" to "+(period.to||"unknown")+" ("+period.source+"). "+(period.coverage_note||""):"",
    g.file_observed_years?"Whole-file observed reporting-year bounds: "+g.file_observed_years.join("–"):"",
    g.observed_year_evidence?"Observed reporting-year labels ("+(g.observed_year_evidence.whole_file?"whole file":"bounded read")+", distribution "+(g.observed_year_evidence.distribution||"not identified")+", profiled "+g.observed_year_evidence.profiled_at+"): "+g.observed_year_evidence.years.join(", ")+"; "+g.observed_year_evidence.note:"", 
    g.languages?.length?"Declared languages: "+g.languages.join(", "):"",
    g.geography?"Geography: "+g.geography:"",
    g.access_rights?"Access conditions: "+g.access_rights.value+". "+(g.access_rights.note||""):"",
    g.description,g.publisher_description_evidence?"Publisher description evidence: "+JSON.stringify(g.publisher_description_evidence):"",g.archive_selection?"Selected publisher partition (not observation completeness): "+JSON.stringify(g.archive_selection):"",g.archive_evidence?"Publisher directory listing (not observed data coverage): "+JSON.stringify(g.archive_evidence):"",g.dataset_lifecycle?"Source lifecycle: "+JSON.stringify(g.dataset_lifecycle):"",g.lineage?"Lineage: "+g.lineage:"",
    g.data_quality_warning?"Data quality warning: "+g.data_quality_warning:"",
    g.authoritative_source?"Reviewed source guidance: "+g.authoritative_source.why+" "+(g.authoritative_source.caveat||""):"",
    g.reviewed_source_scope?"Reviewed regional source scope: "+JSON.stringify(g.reviewed_source_scope)+". Not evidence of a complete national observation.":"",
    g.columns?.length?"Columns: "+g.columns.join(", ")+". "+(g.field_notes?.columns||""):"",
    "Preview available: "+(g.preview_available?"yes (bounded sample; live access may fail)":"no"),
    g.files?.length?"Publisher links (not necessarily verified data downloads):\n"+g.files.map(f=>"- "+f.format+" "+f.url+" ["+f.access_kind+"]"+(f.format_warning?" WARNING: "+f.format_warning:"")+(f.access_conditions?" Conditions: "+f.access_conditions:"")).join("\n"):"",
    g.analysis?.whole_file||g.analysis?.access_note||"",
    g.link_check?"Historical link checks: "+g.link_check.files_ok+"/"+g.link_check.files_checked+" answered; newest check "+g.link_check.checked_on+"; recorded format mismatches: "+g.link_check.format_mismatches+". "+g.link_check.note:"",
    profile?"Recorded file profile: "+JSON.stringify(profile):"",
    g.trust?.checked_by_this_service?.length?"Checked evidence:\n"+g.trust.checked_by_this_service.map(v=>"- "+v).join("\n"):"",
    g.trust?.disagreements?.length?"Evidence disagreements:\n"+g.trust.disagreements.map(v=>"- "+v).join("\n"):"",
    g.reviewed_analytical_access?"Reviewed AWV calendar-stream access: "+JSON.stringify(g.reviewed_analytical_access):"",
    g.reviewed_observation_audit?"Dated whole-file AWV audit (not current file guarantee): "+JSON.stringify(g.reviewed_observation_audit):"",
    g.structured_access?"Reviewed structured access (dataset-level capability, not a verification of any particular requested selection): "+JSON.stringify(g.structured_access):"",
    g.structured_access?"Select the exact geography, period, category and edition/sector in the named analytical tool. Missing observations are not zero; dataset coverage does not establish joint observation coverage. This fetch has no search-query context and does not include verified observation values.":"",
    "This document describes a catalogue entry. The linked report/file itself was not read by fetch. Do not treat metadata or a link check as verification of its contents.",TRUST_NOTE];
  return {id:g.id,title:g.title,text:lines.filter(Boolean).join("\n"),url,
    metadata:{publisher:g.publisher,licence_family:lic.family,access_tier:g.access_tier,topic:g.topic,kind:g.kind,
      publisher_url:publisherUrl,catalogue_url:catalogueUrl,url_role:publisherUrl?"publisher_landing_page":catalogueUrl?"catalogue_metadata":g.fallback_url?"service_homepage":"not_declared",
      ...(g.first_published?{first_published:g.first_published}:{}),...(period?{reference_period:period}:{}),
      ...(lic.conflict?{licence_conflict:true}:{}),preview_available:g.preview_available}};
}


function usageResultCount(result){
  if(Array.isArray(result?.structuredContent?.results))return result.structuredContent.results.length;
  try{
    const parsed=JSON.parse(result?.content?.[0]?.text||"");
    return Array.isArray(parsed?.results)?parsed.results.length:0;
  }catch{return 0}
}
function mcpTopic(query=""){
  const q=String(query).toLowerCase();
  const groups=[
    ["agriculture",/agri|landbouw|agriculture|crop|parcel|perceel|fyt|farmer|boer/],
    ["energy",/energ|electric|elektr|power|grid|solar|wind|gas|elia|fluvius/],
    ["mobility",/mobil|transport|traffic|verkeer|train|trein|rail|bus|bike|fiets|road|weg/],
    ["business",/company|enterprise|business|ondernem|bedrijf|kbo|bce|vat|btw|nace/],
    ["population",/population|bevolk|population|demograph|resident|inwoner|household|huishoud/],
    ["environment",/environment|milieu|climate|klimaat|air|lucht|water|soil|bodem|nature|natuur/],
    ["geography",/address|adres|building|gebouw|parcel|perceel|map|kaart|geo|municip|gemeente|commune/],
    ["health",/health|gezond|sant[eé]|hospital|zieken|riziv|inami|disease|ziekte/],
    ["education",/education|onderwijs|école|school|student|university|universit/],
    ["finance",/finance|financ|tax|belasting|imp[oô]t|budget|bank|nbb|bnb|income|inkomen/],
    ["government",/government|overheid|public sector|federal|federaal|region|gewest|province|provinc/]
  ];
  return groups.find(([,re])=>re.test(q))?.[0]||(q.trim()?"other":"none");
}
// A short-lived HMAC proves a test runner knows the secret without sending the
// secret on the wire (request headers can appear in platform observability).
export async function mcpTrafficClass(request,env,body=""){
  const secret=typeof env?.MCP_TEST_TOKEN==="string"?env.MCP_TEST_TOKEN:"";
  const timestamp=request.headers.get("x-bdd-test-timestamp")||"";
  const proof=request.headers.get("x-bdd-test-signature")||"";
  if(secret.length<24||secret.length>256||!/^[0-9]{10}$/.test(timestamp)||!/^[a-f0-9]{64}$/.test(proof))return "unclassified";
  if(Math.abs(Date.now()/1000-Number(timestamp))>120)return "unclassified";
  try{
    const encoder=new TextEncoder(),key=await crypto.subtle.importKey("raw",encoder.encode(secret),{name:"HMAC",hash:"SHA-256"},false,["verify"]);
    const signature=Uint8Array.from(proof.match(/../g),h=>parseInt(h,16));
    return await crypto.subtle.verify("HMAC",key,signature,encoder.encode(timestamp+"\n"+body))?"self_test":"unclassified";
  }catch{return "unclassified"}
}
// Cloudflare's invocation log contains actual CPU time. A sampled console entry is
// attached to that same invocation, so tool names can be correlated without query/IP logging.
function logMcpDiagnostics(env,{tool,status,elapsedMs,reader,trafficClass}){
  const rate=Math.min(1,Math.max(0,Number(env?.MCP_DIAGNOSTICS_SAMPLE_RATE)||0));
  if(!rate||Math.random()>=rate)return;
  console.info("bdd.mcp.tool",JSON.stringify({
    tool,status,traffic_class:trafficClass,elapsed_ms:elapsedMs,
    asset_reads:reader.reads,cache_hits:reader.stats.cache_hits,
    parse_ms:Math.round(reader.stats.parse_ms*10)/10,
    freeze_ms:Math.round(reader.stats.freeze_ms*10)/10
  }));
}
function writeMcpUsage(env,{method,tool="",args={},status="ok",durationMs=0,resultCount=0,trafficClass="unclassified",result=null}={}){
  const sink=env?.MCP_USAGE;if(!sink?.writeDataPoint)return;
  // Deliberately do not store query text, dataset ids, headers, IP addresses or conversation content.
  const query=String(args?.query||""),queryWords=query.trim().split(/\s+/).filter(Boolean).length;
  try{
    // Count one textual representation already serialized by the tool. Do
    // not reserialize structuredContent, log records, or estimate model tokens.
    const encoder=new TextEncoder();
    const responseTextBytes=Array.isArray(result?.content)?result.content.reduce((n,c)=>n+(c?.type==="text"&&typeof c.text==="string"?encoder.encode(c.text).byteLength:0),0):0;
    sink.writeDataPoint({
    indexes:[tool||method||"mcp"],
    blobs:[method||"",tool||"",String(args?.scope||""),status,mcpTopic(query),trafficClass],
    doubles:[Math.max(0,Number(durationMs)||0),Math.max(0,Number(resultCount)||0),queryWords,responseTextBytes]
  })}catch{}
}

// Live tools (tools/): each gets its own bounded client, limited to the hosts and request budget its definition declares, and
// reads static tables (place context, Statbel) through the same asset reader as the catalogue tools.
/** Tools this server offers: report_data_issue only where sending is configured (feedback.mjs), so no client sees a tool that cannot work. */
/** An address without a house number is geocoded to a point on the street (or in the municipality): say so in the first key fact,
 *  not only in the location note, so the answer is not quoted as being about one building. */
/** Weather, air and rivers describe an area, so for a town name one closing line is enough. */
const AREA_WIDE=new Set(["weather","air_quality","river_levels"]);
export function withPrecision(out,name=""){
  const loc=out?.location,p=loc?.precision;
  if(!Array.isArray(out?.key_facts)||(p!=="street"&&p!=="municipality"))return out;
  const what=loc.matched_address?"'"+loc.matched_address+"'":"The address";
  if(loc.house_number_not_found)return{...out,key_facts:[...out.key_facts,"House number "+loc.house_number_not_found+" is not registered there, so this is for the middle of the street ("+(loc.matched_address||"street")+")."]};
  if(p==="street"&&(name==="weather"||name==="river_levels"))return{...out,key_facts:[...out.key_facts,"This is for the middle of "+(loc.matched_address||"the street")+"."]};
  if(p==="municipality"&&AREA_WIDE.has(name))return{...out,key_facts:[...out.key_facts,"This is for the centre of "+(loc.matched_address||"the municipality")+"; give a street address for another spot."]};
  return{...out,key_facts:[(p==="street"?"Street-level, approximate: ":"Municipality-level, approximate: ")+what+" matched a "+p+", not a building (no house number), so this answer is for one point "+(p==="street"?"on that street":"in that municipality")+". Give the house number for a building-level answer.",...out.key_facts]};
}

/** The website's address check counts its answers beside the MCP calls, under its own method name; no address or place is recorded. */
export const recordUsage=(env,row)=>writeMcpUsage(env,row);

export const toolsFor=env=>TOOLS.filter(t=>t.name!=="report_data_issue"||feedbackConfig(env).on).map(t=>DETAIL_ENABLED(env)?detailDeclaration(t):t);

/** Flood maps, heritage registers and land-use plans are regional. The three tools read the Flemish ones; a place in Brussels is answered from the
 *  Brussels registers (brussels.mjs), and a place in Wallonia gets the official map to consult, because its data may not be reused here yet. */
const REGIONAL_TOPICS=Object.freeze({flood_risk:"flood",heritage_at_location:"heritage",zoning_at_location:"zoning"});
const WALLONIA={flood:"the flood hazard map (aléa d'inondation)",heritage:"the protected heritage layers (biens classés)",zoning:"the regional land-use plan (plan de secteur)"};
async function otherRegion(topic,args,dov,assets,flemish){
  if(!/outside the Flemish Region|not found|did not (?:confirm|match)|could not (?:confirm|verify)|cannot verify/i.test(String(flemish.error)))return flemish;
  let b;try{b=await brusselsAnswer(topic,args,{fetchImpl:dov.fetchImpl,sourceCache:dov.sourceCache,assets})}catch{return flemish}
  if(!b.error)return b;
  if(b.outside_brussels)return{error:"This place is in neither Flanders nor Brussels, the two regions this answer covers. For Wallonia, "+WALLONIA[topic]+" can be consulted on the official map viewer WalOnMap: https://geoportail.wallonie.be/walonmap.",
    location:b.location};
  // the place was located in Brussels but its register failed, or was not found anywhere in Belgium
  return b.located?b:{...flemish,error:/ambig|is the name of|is not registered in|several (?:streets|distinct)|did not answer/.test(b.error)?b.error:/outside the Flemish Region/.test(flemish.error)?flemish.error:
    "Address not found in the Belgian address registers. Write it as 'street number, postcode municipality' (e.g. 'Grote Markt 1, 3000 Leuven') or pass latitude and longitude."};
}

// A misnamed argument used to be dropped in silence, so {municipality:"Gent"} got the figures for all of Belgium. A place under a usual
// other name is read as the declared one; anything else is named in the answer. Declared arguments always win.
/** Other common names for an argument, used only when the tool has the real one and it was not given. */
const ARGUMENT_WORDS={train:"train_number",line:"ic_line",from:"from_station",to:"to_station",property_type:"type",date_from:"month_from",date_to:"month_to"};
const PLACE_WORDS=["place","municipality","municipalities","city","town","commune","gemeente","location","area"];
export function readArguments(properties,args){
  if(!properties||!args||typeof args!=="object"||Array.isArray(args))return{args,read_as:null,unused:[]};
  const out={...args},target=["places","address"].find(k=>properties[k]);let read_as=null;const unused=[];
  for(const k of Object.keys(args)){
    if(properties[k])continue;
    delete out[k];
    const real=ARGUMENT_WORDS[k.toLowerCase()];
    if(real&&properties[real]&&out[real]==null&&["string","number"].includes(typeof args[k])){out[real]=args[k];continue}
    const v=args[k],usable=typeof v==="string"&&v.trim()||Array.isArray(v)&&v.length&&v.every(x=>typeof x==="string");
    if(target&&usable&&PLACE_WORDS.includes(k.toLowerCase())&&out[target]==null&&(target==="places"||typeof v==="string")&&!properties.municipality&&out.latitude==null&&out.within==null&&out.rank_by==null){out[target]=target==="places"&&!Array.isArray(v)?[v]:v;read_as={[k]:target}}
    else unused.push(k);
  }
  return{args:out,read_as,unused};
}
export async function callTool(env,origin,name,args,options={}){
  const tool=toolsFor(env).find(t=>t.name===name),read=readArguments(tool?.inputSchema?.properties,args);
  const result=await runTool(env,origin,name,read.args,options),out=result?.structuredContent;
  if(!read.unused.length||!Array.isArray(out?.key_facts))return result;
  return asText({...out,key_facts:[...out.key_facts,"Not used, because this tool has no such argument: "+read.unused.map(k=>"'"+k.slice(0,40)+"'").join(", ")+". Check that the answer covers what was asked."],arguments_not_used:read.unused});
}
/** A long monthly series as one list of column names and a list of values per month: every month stays, the repeated names go. */
const LONG_SERIES=36;
export function compactMonths(out){
  if(!Array.isArray(out?.rows)||out.rows.length<=LONG_SERIES)return out;
  const row_columns=Object.keys(out.rows[0]),next={};
  for(const [k,v] of Object.entries(out)){if(k==="rows")next.row_columns=row_columns;next[k]=k==="rows"?v.map(r=>row_columns.map(c=>r[c])):v}
  return next;
}
async function runTool(env,origin,name,args,{previewFile=null,dov=null,mailFetch=null,feedbackLimit=null,callerLimit=null,reader=null}={}){
  if(name==="send_feedback")return asText(await sendFeedback(env,args||{},{toolNames:toolsFor(env).map(t=>t.name),rateLimit:feedbackLimit}));
  const assets=reader||makeReader(env,origin);
  const useDetail=DETAIL_ENABLED(env)&&supportsDetail(name);
  const detail=useDetail?(args?.detail??"summary"):"full";
  if(useDetail&&!["summary","full"].includes(detail))return asText({error:"detail must be summary or full."});
  if(useDetail&&args){const {detail:ignored,...domainArgs}=args;args=domainArgs;}
  const answer=out=>asText(projectDetail(name,out,detail));
  const tool=liveTool(name);
  if(tool){
    if(!dov?.fetchImpl)return asText({error:"Live data access is not available on this server."});
    // the caller's own limit first: a refused call must not use up what everyone shares
    if(callerLimit&&!(await callerLimit("live")))return asText({error:"Too many live-data requests from this connection; try again in a minute."});
    if(dov.rateLimit&&!(await dov.rateLimit()))return asText({error:"Too many live-data requests right now; try again in a minute."});
    const client=makeDovClient({fetchImpl:dov.fetchImpl,sourceCache:dov.sourceCache,hosts:tool.hosts,maxRequests:tool.maxRequests});
    let out=await tool.run(client,args||{},{assets});
    if(out?.error&&REGIONAL_TOPICS[name])out=await otherRegion(REGIONAL_TOPICS[name],args||{},dov,assets,out);
    return answer(withPrecision(name==="bankruptcy_statistics"?compactMonths(out):out,name));
  }
  reader=assets;
  if(name==="search_datasets")return answer(await searchDatasets(reader,args));
  if(name==="get_dataset")return answer(await getDataset(reader,args));
  if(name==="preview_dataset")return answer(await previewDataset(reader,args,previewFile));
  if(name==="catalogue_overview")return answer(await catalogueOverview(reader));
  if(name==="contact_publisher"||name==="report_data_issue"){
    const g=await getDataset(reader,{id:args?.id});if(g.error)return asText({error:g.error});
    return asText(name==="contact_publisher"?contactPublisher(g,args||{},origin):await reportDataIssue(env,g,args||{},{origin,fetchImpl:mailFetch||fetch}));
  }
  if(name==="search"){
    const r=await searchDatasets(reader,{query:args?.query,limit:10,scope:"all"});
    return asPlain({results:researchHits(r,args?.query).map(x=>({id:x.id,title:x.title+(x.edition_period?" (coverage: "+(x.edition_period.from||"unknown")+" to "+(x.edition_period.to||"unknown")+")":"")+" — "+x.publisher,url:x.landing_page||(origin+"/?dataset="+encodeURIComponent(x.id))}))});
  }
  if(name==="fetch"){
    const g=await getDataset(reader,{id:args?.id});
    if(g.error)return{content:[{type:"text",text:JSON.stringify({id:String(args?.id||""),title:"Not found",text:g.error,url:origin+"/",metadata:{}})}],isError:true};
    return asPlain(researchDocument({...g,fallback_url:origin,source_links:{...g.source_links,catalogue_record:g.source_links?.catalogue_record??(g.data_quality_warning?null:origin+"/?dataset="+encodeURIComponent(g.id))}}));
  }
  return null;
}

/** Address used in links the tools return. PUBLIC_ORIGIN (wrangler var) wins because data.vecture.be reaches the Worker through a Netlify
 *  proxy, so the request itself carries the workers.dev host. Asset reads use it too; the ASSETS binding ignores the host. */
export function publicOrigin(env,request){
  try{const u=new URL(String(env?.PUBLIC_ORIGIN||""));if(u.protocol==="https:")return u.origin}catch{}
  return new URL(request.url).origin;
}

export async function handleMcp(request,env,options={}){
  const origin=publicOrigin(env,request);
  if(request.method==="OPTIONS")return new Response(null,{status:204,headers:{"access-control-allow-origin":"*","access-control-allow-methods":"POST, OPTIONS","access-control-allow-headers":"content-type, mcp-protocol-version, mcp-session-id","access-control-max-age":"86400"}});
  if(request.method==="GET"||request.method==="DELETE")return jsonResponse({error:"This MCP endpoint is stateless: use POST with a JSON-RPC message."},405,{allow:"POST, OPTIONS"});
  if(request.method!=="POST")return jsonResponse({error:"Method not allowed."},405,{allow:"POST, OPTIONS"});
  let text;try{text=await request.text()}catch{return rpcError(null,-32700,"Unreadable body.")}
  if(text.length>16*1024)return rpcError(null,-32600,"Request too large.");
  let msg;try{msg=JSON.parse(text)}catch{return rpcError(null,-32700,"Parse error.")}
  if(Array.isArray(msg))return rpcError(null,-32600,"Batch requests are not supported.");
  if(!msg||msg.jsonrpc!=="2.0"||typeof msg.method!=="string")return rpcError(msg?.id,-32600,"Invalid request.");
  if(msg.id===undefined)return new Response(null,{status:202,headers:{"access-control-allow-origin":"*"}});   // notification
  const id=msg.id,trafficClass=await mcpTrafficClass(request,env,text);
  switch(msg.method){
    case"initialize":{
      const wanted=msg.params?.protocolVersion,version=SUPPORTED_PROTOCOLS.includes(wanted)?wanted:SUPPORTED_PROTOCOLS[0];
      writeMcpUsage(env,{method:"initialize",trafficClass});
      return jsonResponse({jsonrpc:"2.0",id,result:{protocolVersion:version,capabilities:{tools:{listChanged:false}},serverInfo:{name:"belgium-open-data",title:"Belgian Open Data",version:MCP_VERSION},
        instructions:"Belgian public data, answered from the official sources. For figures, use the answer tools: belgian_statistics (Statbel: population and income by municipality, province or region, rankings, inflation and health index, unemployment), air_quality (IRCEL-CELINE: now, forecast and annual means at an address), flood_risk (VMM's official flood-prone classes at an address in Flanders), river_levels (live river, canal and tide gauges in Flanders against their watch and alarm levels), weather (KMI/IRM: measured now, last days and a 48-hour forecast at a place), train_punctuality (Infrabel: a station, a train yesterday, an IC line or the network), historical_statistics (figures from about 1953 to 2007 digitized from Statbel's printed archive: vehicles by municipality, fuel, age and make, slaughter, milk, sea fishing, industrial production, property sales; use it for past years the other tools do not have), and for the subsurface in Flanders subsurface_at_location, search_subsurface and get_subsurface_record (DOV). Their answers start with key_facts built from the data in the same answer; quote them with the reference date and cite the provenance block. To find datasets and files instead: search_datasets (Dutch, French or English; the official source first for common needs), get_dataset (licence, contact, link checks), preview_dataset (real columns and sample rows) and catalogue_overview. To tell a publisher about a problem in its data, contact_publisher drafts a message the user sends from their own mailbox. Catalogue results are metadata and link-check evidence, not statements about data correctness."+(DETAIL_ENABLED(env)?DETAIL_INSTRUCTIONS:"")}});
    }
    case"ping":return jsonResponse({jsonrpc:"2.0",id,result:{}});
    case"tools/list":return jsonResponse({jsonrpc:"2.0",id,result:{tools:toolsFor(env)}});
    case"tools/call":{
      const name=msg.params?.name,args=msg.params?.arguments||{},started=Date.now(),tools=toolsFor(env),reader=makeReader(env,origin);
      if(!tools.some(t=>t.name===name))return rpcError(id,-32602,"Unknown tool '"+String(name).slice(0,64)+"'. Available: "+tools.map(t=>t.name).join(", ")+".");
      // our own signed checks after a deploy call every tool in a row
      const callerLimit=trafficClass==="self_test"?null:options.callerLimit;
      if(callerLimit&&!(await callerLimit("all")))return jsonResponse({jsonrpc:"2.0",id,result:asText({error:"Too many requests from this connection; try again in a minute."})});
      try{
        const result=await callTool(env,origin,name,args,{...options,callerLimit,reader});
        const elapsedMs=Date.now()-started,status=result?.isError?"error":"ok";
        writeMcpUsage(env,{method:"tools/call",tool:name,args,status,durationMs:elapsedMs,resultCount:usageResultCount(result),trafficClass,result});
        logMcpDiagnostics(env,{tool:name,status,elapsedMs,reader,trafficClass});
        return jsonResponse({jsonrpc:"2.0",id,result});
      }catch{
        const elapsedMs=Date.now()-started;
        const result={content:[{type:"text",text:"The "+name+" tool hit an internal error while reading the catalogue index. Retry once; if it persists, report it at info@vecture.be."}],isError:true};
        writeMcpUsage(env,{method:"tools/call",tool:name,args,status:"error",durationMs:elapsedMs,trafficClass,result});
        logMcpDiagnostics(env,{tool:name,status:"error",elapsedMs,reader,trafficClass});
        return jsonResponse({jsonrpc:"2.0",id,result});
      }
    }
    default:return rpcError(id,-32601,"Method not found.");
  }
}

/** Read-only JSON for the website (GET /api/search, /api/dataset, /api/overview): the same search and records the MCP tools return. */
export async function handleSiteApi(request,env,{previewFile=null}={}){
  if(request.method!=="GET"&&request.method!=="HEAD")return jsonResponse({error:"Method not allowed."},405,{allow:"GET"});
  const url=new URL(request.url),origin=publicOrigin(env,request),reader=makeReader(env,origin),p=url.searchParams;
  const cache={"cache-control":"public, max-age=300"};
  if(url.pathname==="/api/search"){
    const args={query:String(p.get("q")||"").slice(0,200),scope:p.get("scope")||"datasets",limit:MAX_LIMIT};
    if(p.get("topic"))args.topic=p.get("topic");
    if(p.get("open")==="1")args.open_licence_only=true;
    const out=await searchDatasets(reader,args);
    return jsonResponse(out,out?.error?400:200,out?.error?{}:cache);
  }
  if(url.pathname==="/api/dataset"){
    const out=await getDataset(reader,{id:String(p.get("id")||"").slice(0,400)});
    return jsonResponse(out,out?.error?404:200,out?.error?{}:cache);
  }
  // The website's preview button for files a browser cannot open itself: the same answer as preview_dataset.
  if(url.pathname==="/api/preview"){
    const limiter=env?.ADDRESS_RATE_LIMITER;
    if(limiter?.limit&&(await limiter.limit({key:"preview:"+(request.headers.get("cf-connecting-ip")||"unknown")}).catch(()=>({success:false})))?.success===false)
      return jsonResponse({error:"Too many previews right now. Try again in a minute."},429);
    const out=await previewDataset(reader,{id:String(p.get("id")||"").slice(0,400),rows:5},previewFile);
    return jsonResponse(out,200,out?.error?{}:cache);
  }
  if(url.pathname==="/api/overview")return jsonResponse(await catalogueOverview(reader),200,cache);
  return jsonResponse({error:"Unknown API path."},404);
}
