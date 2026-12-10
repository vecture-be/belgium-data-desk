// Publisher-reviewed dataset lifecycle evidence. Dataset identity, not keyword
// matching: do not infer lifecycle or observation semantics for other publishers.
const solarSource="https://opendata.elia.be/explore/dataset/ods087/";
const priceSource="https://opendata.elia.be/pages/new-imbalance-price-design/";
export const ELIA_SOLAR_CURRENT="harvest:elia:ods210";
const records={
  ods087:{status:"discontinued",effective_date:"2026-10-26",successor:ELIA_SOLAR_CURRENT,source:solarSource,note:"The replacement adds grid connection type and changes regional dimensions; do not assume schema equivalence."},
  ods032:{status:"historical_archive",effective_date:"2026-10-26",successor:"harvest:elia:ods209",source:"https://opendata.elia.be/explore/dataset/ods032/",note:"Retained historical series before the migration; verify boundary timestamps and dimensions before joining."},
  ods209:{status:"current_historical_series",effective_date:"2026-10-26",predecessor:"harvest:elia:ods032",source:"https://opendata.elia.be/explore/dataset/ods209/"},
  ods210:{status:"current_near_real_time_series",effective_date:"2026-10-26",predecessor:"harvest:elia:ods087",source:solarSource},
  ods211:{status:"simulated",source:priceSource,note:"Consultation simulation, not observed or settlement imbalance prices."},
  ods212:{status:"simulated",source:priceSource,note:"Consultation simulation, not observed or settlement imbalance prices."},
};
function eliaSourceId(id,landingPage){
  const key=/^(?:curated:elia-|harvest:elia:|elia-)(ods\d+)$/i.exec(String(id??""))?.[1] ??
    /^national:https:\/\/opendata\.elia\.be\/explore\/dataset\/(ods\d+)\/?$/i.exec(String(id??""))?.[1] ??
    /^https:\/\/opendata\.elia\.be\/explore\/dataset\/(ods\d+)(?:\/|$)/i.exec(String(landingPage??""))?.[1];
  return key?.toLowerCase()??null;
}
const AWV_CURRENT="national:bf074674-ee4c-46aa-b018-dbea38ec6084";
const awvHistoric=new Set(["curated:awv-speed-regimes-archive","awv-speed-regimes-archive","national:7a744336-c0e9-4f81-ac61-e2a66a5a5739"]);
// Official Brussels flood-map release states that the 2025 edition uses a
// different methodology from 2019 and 2013. Compare maps only with that caveat.
const BRUSSELS_FLOOD_CURRENT="national:5b0aca75-af4c-4e2f-86ad-8f5bc56ee0e4";
const brusselsFloodHistorical=new Set(["national:2f75f24b-961a-45f1-a2ca-0eed6b55d812","national:e221af21-96e7-4782-bccb-d6bbe1d75ca3"]);
const brusselsFloodSource="https://environnement.brussels/citoyen/documentation-et-outils/etat-des-lieux-de-lenvironnement/inondations-et-impermeabilisation-des-sols";
export function datasetLifecycle(id,landingPage){
  if(id===BRUSSELS_FLOOD_CURRENT)return{status:"current_map_edition",source:brusselsFloodSource,note:"The official 2025 hazard map uses a different methodology from 2019 and 2013. Edition is not observation coverage or legal parcel-level proof."};
  if(brusselsFloodHistorical.has(id))return{status:"historical_archive",successor:BRUSSELS_FLOOD_CURRENT,source:brusselsFloodSource,note:"Earlier hazard map edition; the current 2025 methodology differs. Not a like-for-like time series. The successor is not a verified schema-equivalent INSPIRE distribution."};
  if(awvHistoric.has(id))return{status:"historical_archive",successor:AWV_CURRENT,source:"https://www.vlaanderen.be/datavindplaats/catalogus/snelheidsregimes-langs-de-genummerde-wegen-in-beheer-van-awv",note:"Publisher marks this layer historical. The current derived layer differs in network scope and method; it is not legal proof of a speed limit or a schema-equivalent replacement."};
  if(id===AWV_CURRENT)return{status:"current_derived_layer",source:"https://www.vlaanderen.be/datavindplaats/catalogus/afgeleide-snelheidsregimes-vlaams-gewest",note:"Publisher marks the derived layer continuously updated; its quality depends on the road and traffic-sign registers. Not legal proof of a speed limit; consult the applicable signs and rules. Publisher metadata also states reuse conditions."};
  const key=eliaSourceId(id,landingPage);
  return key&&Object.hasOwn(records,key)?{...records[key]}:null;
}
const fold=s=>String(s??"").normalize("NFKD").replace(/[\u0300-\u036f]/g,"").toLowerCase();
export function lifecycleSearchIntent(query){
  const q=fold(query);
  return {simulation:/\b(?:simulat\w*|simul\w*|consultation|consultatie|scenario\w*|counterfactual|gesimuleerd\w*)\b/.test(q),
    historical:/\b(?:histor\w*|archiv\w*|archief\w*|deprecated|discontinued|stopgezet|legacy|superseded|ancien\w*|vroeger|(?:19|20)\d{2})\b/.test(q)};
}
// Within equally covered search concepts, prefer real/current data. Exact
// named records remain retrievable and explicit simulation/archive requests
// are not demoted. This is a ranking signal, not a coverage claim.
export function lifecycleRank(id,landingPage,intent){
  const status=datasetLifecycle(id,landingPage)?.status;
  if(status==="simulated"&&!intent.simulation)return 1;
  if((status==="discontinued"||status==="historical_archive")&&!intent.historical)return 1;
  return 0;
}

// Reviewed mixed observation/forecast schema. A date column alone never
// establishes an observation. Scope this evidence to the exact source and
// fields inspected, rather than guessing from a generic column called date.
const mixedSolar={
  ods209:{measurement:"measured_upscaled"},
  ods210:{measurement:"measured"},
};
export function datasetTemporalSemantics(id,landingPage){
  const key=eliaSourceId(id,landingPage);
  if(!Object.hasOwn(mixedSolar,key??""))return null;
  return {time_column:"datetime",time_role:"observation_or_forecast_valid_time",
    measurement_column:mixedSolar[key].measurement,
    forecast_columns:["mostrecentforecast","dayahead11hforecast","dayaheadforecast","dayplustenforecast"],
    unit:"MW",source:"https://opendata.elia.be/explore/dataset/"+key+"/",
    note:"Timestamp bounds can include future forecast validity labels. They do not establish the latest measured value, forecast issue time or complete observation coverage."};
}
const numericValue=v=>String(v??"").trim()!==""&&Number.isFinite(Number(v));
export function observeSeriesTime(state,semantics,headers,values,day){
  if(!day||!semantics)return;
  const ix=state.indices??(state.indices={measurement:headers.indexOf(semantics.measurement_column),forecasts:semantics.forecast_columns.map(h=>headers.indexOf(h)).filter(i=>i>=0)});
  const max=(old)=>!old||day>old?day:old;
  state.latest_valid_time_date=max(state.latest_valid_time_date);
  if(ix.measurement>=0&&numericValue(values[ix.measurement])){
    state.measured_rows=(state.measured_rows||0)+1;
    state.latest_measured_date=max(state.latest_measured_date);
  }
  if(ix.forecasts.some(i=>numericValue(values[i]))){
    state.forecast_rows=(state.forecast_rows||0)+1;
    state.latest_forecast_valid_date=max(state.latest_forecast_valid_date);
  }
}
export function seriesTimeEvidence(state,semantics,{wholeFile=false,rowsRead=0}={}){
  if(!semantics||!state.latest_valid_time_date)return null;
  return {time_column:semantics.time_column,measurement_column:semantics.measurement_column,
    scope:wholeFile?"whole_file":"bounded_preview",rows_read:rowsRead,
    latest_valid_time_date:state.latest_valid_time_date,
    latest_measured_date:state.latest_measured_date??null,measured_rows:state.measured_rows||0,
    latest_forecast_valid_date:state.latest_forecast_valid_date??null,forecast_rows:state.forecast_rows||0,
    note:"Rows count available numeric values, including zero, across the source dimensions; rows may contain both measurements and forecasts. No national total, distinct-interval coverage or forecast issue time is established."};
}

// Dated, source-specific evidence, not an extrapolation of annual coverage.
// Reviewed through electricity_grid on 2026-12-09; the analytical tool
// selected region=Belgium and (after cutover) gridconnectiontype=Total.
// The publisher declares the cutover independently of those spot checks.
const solarObservations={
  ods032:{edition_end:"2026-10-25",samples:[
    ["2020-12-01",96,96],["2021-07-01",96,96],["2022-07-01",96,96],
    ["2023-07-01",96,96],["2024-07-01",95,96],["2025-07-01",96,96],["2026-10-25",100,100]]},
  ods209:{edition_start:"2026-10-26",samples:[["2026-10-26",96,96]]}
};
export function reviewedObservationCoverage(id,landingPage){
  const key=eliaSourceId(id,landingPage);
  if(!Object.hasOwn(solarObservations,key??""))return null;
  const r=solarObservations[key];
  return {source:"https://opendata.elia.be/explore/dataset/"+key+"/",reviewed_on:"2026-12-09",
    measure:"Belgian national photovoltaic power estimates",timezone:"Europe/Brussels",
    ...(r.edition_start?{edition_start:r.edition_start}:{}),...(r.edition_end?{edition_end:r.edition_end}:{}),
    observed_years:[...new Set(r.samples.map(s=>Number(s[0].slice(0,4))))],
    samples:r.samples.map(([date,observed_quarter_hours,expected_quarter_hours])=>({date,observed_quarter_hours,expected_quarter_hours})),
    note:"Dated daily analytical spot checks, not whole-file or full-year verification. A year is supported by at least one measured interval; missing days or intervals remain unknown. Edition boundaries are publisher-declared."};
}
// Narrow, unambiguous historical PV discovery: a single trailing year may
// become a coverage facet, never an arbitrary number or publication year.
export function historicalSolarYear(query){
  const q=fold(query).replace(/[?.!]$/,"").trim();
  const match=/^(?:(?:historical|historische|historique|historisch) )?(?:(?:photovoltaic|photovoltaique|fotovoltaische|solar|zonne) (?:power |energie )?(?:production|generation|productie|opwekking)|(?:production|generation|productie) (?:photovoltaique|photovoltaic|solaire|fotovoltaische)|zonneproductie|zonnestroom)(?: (?:belgium|belgie|belgique|belgian|national))?(?: (?:in|en|van))? ((?:19|20)\d{2})$/.exec(q);
  return match?{year:Number(match[1]),query:"historical photovoltaic production"}:null;
}
