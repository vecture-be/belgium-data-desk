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
export function datasetLifecycle(id,landingPage){
  const key=/^(?:curated:elia-|harvest:elia:)(ods\d+)$/i.exec(String(id??""))?.[1] ??
    /^national:https:\/\/opendata\.elia\.be\/explore\/dataset\/(ods\d+)\/?$/i.exec(String(id??""))?.[1] ??
    /^https:\/\/opendata\.elia\.be\/explore\/dataset\/(ods\d+)(?:\/|$)/i.exec(String(landingPage??""))?.[1];
  return key&&Object.hasOwn(records,key.toLowerCase())?{...records[key.toLowerCase()]}:null;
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
