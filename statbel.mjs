// belgian_statistics: official Statbel figures as answers, not dataset links.
//
// - Municipalities, provinces, regions and Belgium: population on 1 January (total, sex, age bands, nationality) and fiscal income,
//   from the generated tables in public/statbel/ (scripts/build-statbel.mjs; 2025 boundaries, earlier years summed onto them, totals
//   checked against be.STAT). Read from static assets: no upstream request, a few milliseconds.
// - Prices (CPI, inflation, health index): Statbel's open-data CPI file, read live (93 KB zip, updated monthly). be.STAT's CPI
//   views stopped at December 2025, so they are not used.
// - Labour market (employment, unemployment, activity rates by region): be.STAT's quarterly view, read live.
import { partOf } from "./place-names.mjs";
import { _dov } from "./dov.mjs";
const {getJson,clean,num,round,DAY,HOUR}=_dov;

const SOURCES={
  population:{title:"Population by place of residence, nationality, marital status, age and sex",page:"https://statbel.fgov.be/en/open-data/population-place-residence-nationality-marital-status-age-and-sex-14"},
  income:{title:"Fiscal statistics on income",page:"https://statbel.fgov.be/en/open-data/fiscal-statistics-income"},
  prices:{title:"Consumer price index and health index",page:"https://statbel.fgov.be/en/open-data/consumer-price-index-and-health-index",
    file:"https://statbel.fgov.be/sites/default/files/files/opendata/Consumptieprijsindex%20en%20gezondheidsindex/CPI%20All%20base%20years.zip"},
  labour:{title:"Employment rate, unemployment rate and activity rate by gender for Belgium and the regions, quarterly (Labour Force Survey)",
    view:"7d30d7ff-ab74-4047-b2af-2a0bff250647",page:"https://bestat.statbel.fgov.be/bestat/crosstable.xhtml?view=7d30d7ff-ab74-4047-b2af-2a0bff250647"}
};
const today=()=>new Date().toISOString().slice(0,10);
const populationDistribution=year=>"https://statbel.fgov.be/sites/default/files/files/opendata/bevolking%20naar%20woonplaats%2C%20nationaliteit%20burgelijke%20staat%20%2C%20leeftijd%20en%20geslacht/TF_SOC_POP_STRUCT_"+year+".zip";
const incomeDistribution="https://statbel.fgov.be/sites/default/files/files/opendata/arbeid/TF_PSNL_INC_TAX_MUNTY.zip";
const provenance=(keys,extra={})=>clean({source:"Statbel (Directorate-General Statistics – Statistics Belgium)",licence:"CC BY 4.0",
  datasets:keys.map(k=>clean({title:SOURCES[k].title,page:SOURCES[k].page})),
  citation:"Statbel (DG Statistics – Statistics Belgium), "+keys.map(k=>SOURCES[k].title).join("; ")+", CC BY 4.0, retrieved "+today()+".",retrieved:today(),...extra});
const snapshotProvenance=(keys,meta,py,iy)=>provenance(keys,{publisher:"Statbel",processed_by:"Belgium Data Desk",processing:"Validated, aggregated and harmonised to the snapshot municipality boundaries.",read_mode:"reviewed_snapshot",tables_built:meta.built,snapshot_built:meta.built,retrieved_on:today(),retrieval_note:"The retrieval date refers to the Belgium Data Desk snapshot, not a new publisher download.",citation:"Statbel, "+keys.map(k=>SOURCES[k].title).join("; ")+", CC BY 4.0; reviewed snapshot built "+(meta.built||"on an unspecified date")+", retrieved from Belgium Data Desk "+today()+".",source_distributions:[...(keys.includes("population")?[{reference_year:py,url:populationDistribution(py),role:"selected_population_year"},{reference_year:meta.population.years[0],url:populationDistribution(meta.population.years[0]),role:"series_baseline"}]:[]),...(keys.includes("income")?[{income_year:iy,url:incomeDistribution,role:"income_series"}]:[])]});

// ---------- places ----------
const fold=s=>String(s??"").toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g,"").replace(/[’'`]/g,"'").replace(/[^a-z0-9']+/g," ").trim();
const REGION_ALIASES={"02000":["flanders","vlaanderen","flemish region","vlaams gewest","region flamande","flandre"],"03000":["wallonia","wallonie","walloon region","waals gewest","region wallonne","wallonien"],
  "04000":["brussels","brussels capital","brussels capital region","brussels region","brussels hoofdstedelijk gewest","region de bruxelles capitale","bruxelles capitale","brussel hoofdstad","brussels gewest"]};
const PROVINCE_EN={"10000":"antwerp province","20001":"flemish brabant","20002":"walloon brabant","30000":"west flanders","40000":"east flanders","50000":"hainaut","60000":"liege province","70000":"limburg","80000":"luxembourg province","90000":"namur province"};
const BELGIUM=["belgium","belgie","belgique","belgien","be","national","country"];
// the City of Brussels by explicit name; a bare "Brussels"/"Brussel"/"Bruxelles" means the region, which is what most questions want
const CITY_OF_BRUSSELS=["city of brussels","stad brussel","ville de bruxelles","brussel stad","bruxelles ville","brussels city"];
let PLACES=null;
async function places(assets){
  if(PLACES)return PLACES;
  const data=await assets.json("/statbel/places-v1.json");if(!data)return null;
  const idx=new Map(),area=new Map(),municipal=new Map(),add=(k,v)=>{k=fold(k);if(k&&!idx.has(k))idx.set(k,v)},addArea=(k,v)=>{k=fold(k);if(k&&!area.has(k))area.set(k,v)};
  for(const k of [...BELGIUM,"01000"])add(k,{type:"country",key:"BE"});
  for(const [code,al] of Object.entries(REGION_ALIASES))for(const a of al)add(a,{type:"region",key:code});
  for(const a of CITY_OF_BRUSSELS)add(a,{type:"municipality",key:"21004"});
  for(const a of ["brussel","bruxelles"])add(a,{type:"region",key:"04000",note:"Read as the Brussels-Capital Region; for the municipality ask for 'City of Brussels' (NIS 21004)."});
  // municipalities first: where a city and its province share a name (Antwerpen, Luik/Liège, Namen/Namur) the name means the city
  const addMunicipal=(k,v)=>{k=fold(k);if(k&&!municipal.has(k))municipal.set(k,v)};
  for(const [nis,p] of Object.entries(data.places)){const v={type:"municipality",key:nis};for(const n of [nis,p.nl,p.fr]){add(n,v);addMunicipal(n,v)}}
  // Reviewed English exonyms are exact aliases, never fuzzy matches.
  // Register only if the matching NIS exists in this snapshot.
  for(const [n,nis] of Object.entries({ghent:"44021",bruges:"31005",leuven:"24062",antwerp:"11002",ostend:"35013"})){
    if(data.places[nis]){const v={type:"municipality",key:nis};add(n,v);addMunicipal(n,v)}
  }
  for(const [old,m] of Object.entries(data.meta.mergers_2025||{})){const v={type:"municipality",key:m.to,merged_from:m.nl};for(const n of [old,m.nl,m.fr]){add(n,v);addMunicipal(n,v)}}
  // Statbel tells namesakes apart with a suffix ("Beveren (Sint-Niklaas)"); people ask for the plain name, and the municipality comes before a village.
  for(const m of Object.values(data.meta.mergers_2025||{})){const bare=n=>String(n).replace(/\s*\([^)]*\)$/,"");if(bare(m.nl)===m.nl)continue;const v={type:"municipality",key:m.to,merged_from:bare(m.nl)};for(const n of [bare(m.nl),bare(m.fr)]){add(n,v);addMunicipal(n,v)}}
  for(const n of ["Brussels","Brussel","Bruxelles",...CITY_OF_BRUSSELS])addMunicipal(n,{type:"municipality",key:"21004"});
  for(const p of Object.values(data.places)){
    if(p.prov&&p.prov!==p.region){
      const v={type:"province",key:p.prov},bare=fold(p.prov_nl).replace(/^provincie /,""),bareFr=fold(p.prov_fr).replace(/^province (de |du |d'|de la )?/,"");
      for(const n of [p.prov_nl,p.prov_fr,PROVINCE_EN[p.prov],p.prov,bare,bareFr,bare+" province","province "+bare,"provincie "+bare]){add(n,v);addArea(n,v)}
    }
    for(const n of [p.region_nl,p.region_fr,p.region]){add(n,{type:"region",key:p.region});addArea(n,{type:"region",key:p.region})}
  }
  for(const [code,al] of Object.entries(REGION_ALIASES))for(const a of al)addArea(a,{type:"region",key:code});
  for(const k of [...BELGIUM,"01000"])addArea(k,{type:"country",key:"BE"});
  // latest population per municipality (in the places file), to tell a city from a small namesake of a province
  const pop=Object.fromEntries(Object.entries(data.places).map(([k,p])=>[k,p.pop??0]));
  PLACES={data,idx,area,municipal,pop};return PLACES;
}
// A name that is both a municipality and a province (Limburg is also the Dutch name of Limbourg; Antwerpen, Luik, Namen) resolves to
// the province when an area is asked for (within) or the municipality is small, else to the city; the note names the other reading.
const MUNI_PREFIX=/^(?:(?:commune d'|ville d')\s*|(?:gemeente|commune de|commune|stad|ville de|ville|city of|municipality of)\s+)/;
function resolvePlace(P,raw,{preferArea=false}={}){
  const q=fold(raw);if(!q)return{error:"empty place name"};
  if(MUNI_PREFIX.test(q)){
    const municipality=P.municipal.get(q)||P.municipal.get(q.replace(MUNI_PREFIX,""));
    return municipality||{error:"Unknown municipality '"+String(raw).slice(0,60)+"'. An explicit municipality request cannot be substituted with a province or region."};
  }
  const hit=P.idx.get(q),ar=P.area.get(q);
  if(hit&&ar&&hit.type==="municipality"){
    const p=P.data.places[hit.key];
    if(preferArea||(P.pop[hit.key]??0)<50000)return{...ar,note:"Read as the "+ar.type+"; the municipality "+p.nl+(p.fr!==p.nl?" / "+p.fr:"")+" (NIS "+hit.key+") has the same name: ask for 'gemeente "+p.nl+"' to get it."};
    return{...hit,note:"Read as the municipality; ask for 'provincie "+String(raw).trim()+"' for the province."};
  }
  if(preferArea&&ar)return{...ar};
  if(hit)return{...hit};
  // a part of a town is a real place, but these figures exist per municipality: say which one, and leave the choice to the asker
  const parents=partOf(raw);
  if(parents.length)return{error:"'"+String(raw).trim().slice(0,60)+"' is not a municipality of its own but a part of "+parents.join(" or of ")+". These figures are published per municipality: ask for "+parents.map(p=>"'"+p+"'").join(" or ")+", and say that they cover the whole municipality.",part_of:parents};
  // a near miss: names that start the same way, to suggest rather than guess
  const distance=(a,b)=>{let prev=Array.from({length:b.length+1},(_,i)=>i);for(let i=1;i<=a.length;i++){const next=[i];for(let j=1;j<=b.length;j++)next[j]=Math.min(next[j-1]+1,prev[j]+1,prev[j-1]+(a[i-1]===b[j-1]?0:1));prev=next;}return prev[b.length];};
  if(/^[1-9]\d{3}$/.test(q))return{error:"Unknown place '"+q+"': that looks like a postcode, and these figures are published per municipality. Give the municipality's name (e.g. 'Gent') or its five-digit NIS code."};
  const sug=[...new Set([...P.idx.keys()].filter(k=>!/^\d/.test(k)&&q.length>=4&&Math.abs(k.length-q.length)<=2).map(k=>({k,d:distance(q,k)})).filter(x=>x.d<=(q.length>=7?2:1)).sort((a,b)=>a.d-b.d||a.k.localeCompare(b.k)).map(x=>label(P,P.idx.get(x.k))))].slice(0,6);
  return{error:"Unknown place '"+String(raw).slice(0,60)+"'."+(sug.length?" Did you mean: "+sug.join(", ")+"?":"")};
}
// Catalogue routing may verify a place's identity using the same reviewed
// registry as the statistics tool. This is not a claim that a particular
// dataset contains an observation for that place or year.
export async function reviewedSearchPlace(assets,raw){
  try{
    const P=await places(assets);if(!P)return null;
    const r=resolvePlace(P,raw);if(r.error)return null;
    return {requested:raw,place:label(P,r),type:r.type,nis_code:r.type==="country"?"01000":r.key,...(r.note?{note:r.note}:{}),...(r.merged_from?{merged_from:r.merged_from}:{})};
  }catch{return null}
}
function label(P,r){
  if(r.type==="country")return"Belgium";
  if(r.type==="municipality"){const p=P.data.places[r.key];return p.nl===p.fr?p.nl:p.nl+" / "+p.fr}
  const any=Object.values(P.data.places).find(p=>(r.type==="region"?p.region:p.prov)===r.key);
  return r.type==="region"?any.region_nl+" / "+any.region_fr:any.prov_nl+" / "+any.prov_fr;
}
async function series(P,assets,r){
  if(r.type==="municipality"){const p=P.data.places[r.key],sh=await assets.json("/statbel/m-"+(p.prov||p.region)+"-v1.json");return sh?.[r.key]||null}
  const t=await assets.json("/statbel/totals-v1.json");return t?.[r.key]||null;
}

// ---------- indicators ----------
const POP=["year","total","men","women","a0_17","a18_64","a65","a80","non_belgian"],INC=["year","declarations","residents","net_taxable","taxes"];
const obj=(fields,row)=>row?Object.fromEntries(fields.map((f,i)=>[f,row[i]])):null;
const pct=(a,b)=>b?round(100*a/b,1):null;
const nonnegativeInt=v=>Number.isSafeInteger(v)&&v>=0;
const validPop=r=>r.length===POP.length&&r.every(nonnegativeInt)&&r[1]>0&&r[1]===r[2]+r[3]&&r[1]===r[4]+r[5]+r[6]&&r[7]<=r[6]&&r[8]<=r[1];
const validIncome=r=>r.length===INC.length&&r.every(nonnegativeInt)&&r[2]>0&&r[1]<=r[2]&&r[4]<=r[3];
function uniqueValid(rows,fields,valid){
  const by=new Map(),duplicates=new Set();
  for(const r of Array.isArray(rows)?rows:[]){
    if(!Array.isArray(r)||!nonnegativeInt(r[0]))continue;
    if(by.has(r[0]))duplicates.add(r[0]);else by.set(r[0],r);
  }
  return [...by.values()].filter(r=>!duplicates.has(r[0])&&valid(r)).map(r=>obj(fields,r)).sort((a,b)=>a.year-b.year);
}
// Validate the exact joint place/year observation using the same row
// checks as belgian_statistics, not independent geography and year bounds.
export function reviewedPopulationObservation(assets,raw,year){
  return reviewedStatisticalObservation(assets,raw,year,"registered_population_total");
}
export async function reviewedStatisticalObservation(assets,raw,year,measure){
  const population=measure==="registered_population_total";
  if(!population&&!["fiscal_income","average_net_taxable_income_per_inhabitant","average_net_taxable_income_per_declaration"].includes(measure))return {status:"measure_not_supported"};
  const topic=population?"population":"income";
  try{
    const P=await places(assets);if(!P)return {status:"snapshot_unavailable"};
    const r=resolvePlace(P,raw);if(r.error)return {status:"place_not_established"};
    const place={requested:raw,place:label(P,r),type:r.type,nis_code:r.type==="country"?"01000":r.key,...(r.note?{note:r.note}:{}),...(r.merged_from?{merged_from:r.merged_from}:{})};
    const range=P.data.meta[topic]?.years;
    // The analytical tool defaults to the latest published snapshot year,
    // not the latest nonmissing row in a particular place.
    if(year==null&&Array.isArray(range))year=range[1];
    if(!Array.isArray(range)||!Number.isInteger(year)||year<range[0]||year>range[1])return {status:"year_not_established",place};
    const s=await series(P,assets,r);
    if(!s)return {status:"snapshot_unavailable",place};
    const observation=uniqueValid(population?s.pop:s.income,population?POP:INC,population?validPop:validIncome).find(x=>x.year===year);
    if(!observation)return {status:"observation_not_established",place};
    if(measure==="average_net_taxable_income_per_declaration"&&!observation.declarations)return {status:"measure_not_established",place};
    return {status:"verified_snapshot_observation",place,measure,
      ...(population?{reference_date:year+"-01-01"}:{income_year:year,assessment_year:year+1,fiscal_residents_reference_date:(year+1)+"-01-01",
        definition:DEF.income}),
      boundaries:P.data.meta.boundaries||"2025 municipality boundaries",...(P.data.meta.built?{snapshot_built:P.data.meta.built}:{}),
      source:SOURCES[topic].page,source_distribution:population?populationDistribution(year):incomeDistribution,
      publisher:"Statbel",processed_by:"Belgium Data Desk",read_mode:"reviewed_snapshot",
      note:"Exact unique "+topic+" row passed the statistics tool's validation checks. Historical figures use harmonized 2025 boundaries; this is snapshot evidence, not proof of coverage in a current publisher distribution."};
  }catch{return {status:"snapshot_unavailable"}}
}
function popFacts(rows,year,baseline){
  const all=uniqueValid(rows,POP,validPop);if(!all.length)return{error:"no usable population observations"};
  const cur=year!=null?all.find(r=>r.year===year):all.at(-1);if(!cur)return{error:"population is available for "+all[0].year+"–"+all.at(-1).year+"; requested year has no usable observation"};
  const first=baseline==null?all[0]:all.find(r=>r.year===baseline),history=all.filter(r=>r.year<=cur.year&&(baseline==null||r.year>=baseline));
  return clean({reference_date:cur.year+"-01-01",population:cur.total,men:cur.men,women:cur.women,
    share_0_17_pct:pct(cur.a0_17,cur.total),share_18_64_pct:pct(cur.a18_64,cur.total),share_65_plus_pct:pct(cur.a65,cur.total),share_80_plus_pct:pct(cur.a80,cur.total),
    non_belgian_nationality_pct:pct(cur.non_belgian,cur.total),
    change_since:first&&cur.year>first.year?{year:first.year,population:first.total,change:cur.total-first.total,change_pct:pct(cur.total-first.total,first.total)}:null,
    series:history.map(r=>[r.year,r.total]),series_complete:history.length===cur.year-(baseline??first.year)+1});
}
function incFacts(rows,year,baseline){
  const all=uniqueValid(rows,INC,validIncome);if(!all.length)return{error:"no usable fiscal income observations"};
  const cur=year!=null?all.find(r=>r.year===year):all.at(-1);if(!cur)return{error:"income is available for "+all[0].year+"–"+all.at(-1).year+"; requested year has no usable observation"};
  const per=r=>Math.round(r.net_taxable/r.residents),prev=all.find(r=>r.year===cur.year-5),history=all.filter(r=>r.year<=cur.year&&r.year>=Math.max(baseline??all[0].year,cur.year-9));
  return clean({income_year:cur.year,assessment_year:cur.year+1,fiscal_residents:cur.residents,fiscal_residents_reference_date:(cur.year+1)+"-01-01",
    average_net_taxable_income_per_inhabitant_eur:per(cur),average_net_taxable_income_per_declaration_eur:cur.declarations?Math.round(cur.net_taxable/cur.declarations):null,
    declarations:cur.declarations,total_net_taxable_income_eur:cur.net_taxable,taxes_per_inhabitant_eur:Math.round(cur.taxes/cur.residents),
    change_5y:prev?{year:prev.year,per_inhabitant_eur:per(prev),fiscal_residents:prev.residents,change_pct:pct(cur.net_taxable/cur.residents-prev.net_taxable/prev.residents,prev.net_taxable/prev.residents)}:null,
    series:history.map(r=>[r.year,per(r)]),series_complete:history.length===cur.year-Math.max(baseline??all[0].year,cur.year-9)+1});
}

/** The two taxes a municipality sets itself (scripts/build-municipal-tax.mjs). Null when unknown: a missing rate never costs the income answer. */
async function municipalTax(assets,key){
  const t=await Promise.resolve(assets.json("/statbel/municipal-tax-v1.json")).catch(()=>null),r=t?.rates?.[key];if(!r)return null;
  const fl=r.length>2,m=t.meta.flanders;
  return clean({assessment_year:r[0],income_tax_surcharge_pct:r[1],income_tax_surcharge_pct_year_before:fl?r[2]:null,property_tax_surcharge_opcentiemen:fl?r[3]:null,property_tax_surcharge_opcentiemen_year_before:fl?r[4]:null,remark:r[5],
    flemish_mean:fl?{income_tax_surcharge_pct:m.mean_income_tax_surcharge_pct,property_tax_surcharge_opcentiemen:m.mean_property_tax_surcharge,note:"Plain mean of the "+m.municipalities+" municipalities."}:null,
    source:fl?{publisher:"Agentschap Binnenlands Bestuur (Flemish Government)",page:m.page}:{publisher:"FPS Finance",page:t.meta.other.page,file:t.meta.other.file,licence:"CC0 1.0"}});
}
/** Places that serve meals, from the food agency's register (scripts/build-eating-places.mjs). */
async function eatingPlaces(assets,key,inhabitants){
  const t=await Promise.resolve(assets.json("/statbel/eating-places-v1.json")).catch(()=>null),r=t?.counts?.[key];if(!r)return null;
  const m=t.meta;
  return clean({places_serving_meals:r[0],per_1000_inhabitants:inhabitants?Math.round(r[0]/inhabitants*1e4)/10:null,restaurants_and_similar:r[1],chip_shops:r[2],pita_bars:r[3],register_date:m.register_date,
    source:{publisher:m.publisher,page:m.page,licence:m.licence,dataset_id:m.dataset_id}});
}
const eatingFact=(name,e)=>name+": "+e.places_serving_meals.toLocaleString("en")+" restaurants and other places serving meals registered with the food agency on "+e.register_date+(e.per_1000_inhabitants!=null?" ("+e.per_1000_inhabitants+" per 1,000 inhabitants)":"")+".";
const taxFact=(name,t)=>name+": municipal surcharge on income tax "+t.income_tax_surcharge_pct+" %"+(t.property_tax_surcharge_opcentiemen!=null?", municipal surcharge on property tax "+t.property_tax_surcharge_opcentiemen.toLocaleString("en")+" opcentiemen":"")+" (assessment year "+t.assessment_year+(t.flemish_mean?"; Flemish mean "+t.flemish_mean.income_tax_surcharge_pct+" % and "+Math.round(t.flemish_mean.property_tax_surcharge_opcentiemen):"")+").";
const DEF={
  eating_places:"Food agency registrations for meals eaten on the spot (restaurant, brasserie, snack bar, fast food, tearoom and similar), chip shops and pita bars. A place with several of these is counted once, so the three kinds can add up to more. Not counted: takeaway-only kitchens, caterers, food trucks, canteens and bars without meals. A registration does not prove that a place is open.",
  municipal_tax:"The income-tax surcharge is a percentage of the federal and regional income tax due, not of income. Opcentiemen are a surcharge on the regional property tax (onroerende voorheffing): 100 opcentiemen add 100 % of the basic levy. They compare within Flanders only, because the basic levy differs per region; the province adds its own. An assessment year taxes the income of the year before.",
  population:"Registered population on 1 January (National Register, incl. the foreigners' register; excludes the waiting register of asylum seekers). Non-Belgian = nationality, not country of birth. Earlier years are summed onto the 2025 municipalities.",
  income:"Net taxable income from personal income tax returns, by place of residence, for the income year (assessed the following year). Per inhabitant = total divided by residents on 1 January of the assessment year (income year + 1); per declaration = divided by declarations with non-zero taxable income (be.STAT's definition). Not disposable income, not inflation-adjusted. This reviewed snapshot does not contain medians; Statbel separately publishes median income per declaration, which is not median income per inhabitant."
};
const RANK={population:["population",p=>p.pop?.population],population_growth_pct:["population change since the first year (%)",p=>p.pop?.change_since?.change_pct],
  share_65_plus_pct:["share aged 65+ (%)",p=>p.pop?.share_65_plus_pct],share_0_17_pct:["share aged 0–17 (%)",p=>p.pop?.share_0_17_pct],
  non_belgian_nationality_pct:["share with a non-Belgian nationality (%)",p=>p.pop?.non_belgian_nationality_pct],
  income_per_inhabitant:["average net taxable income per inhabitant (€)",p=>p.income?.average_net_taxable_income_per_inhabitant_eur],
  income_per_declaration:["average net taxable income per declaration (€)",p=>p.income?.average_net_taxable_income_per_declaration_eur]};

async function placeFigures(P,assets,r,year,incomeYear){
  const s=await series(P,assets,r);if(!s)return{place:label(P,r),type:r.type,error:"no figures for the requested place"};
  const out={place:label(P,r),type:r.type,...(r.type==="municipality"?{nis_code:r.key,province:P.data.places[r.key].prov_nl,region:P.data.places[r.key].region_nl}:r.type==="country"?{}:{nis_code:r.key}),
    ...(r.merged_from?{note:r.merged_from+" merged into this municipality on 1 January 2025; figures are for the merged municipality."}:{}),...(r.note?{note:r.note}:{}),
    pop:popFacts(s.pop,year,P.data.meta.population.years[0]),income:incFacts(s.income,incomeYear,P.data.meta.income.years[0]),
    ...(r.type==="municipality"?{municipal_tax:await municipalTax(assets,r.key)}:{})};
  if(r.type==="municipality")out.eating_places=await eatingPlaces(assets,r.key,out.pop?.population);
  return out;
}
async function ranking(P,assets,args){
  const by=RANK[args.rank_by];if(!by)return{error:"rank_by must be one of: "+Object.keys(RANK).join(", ")+"."};
  const within=args.within?resolvePlace(P,args.within,{preferArea:true}):{type:"country",key:"BE"};
  if(within.error)return{error:within.error};if(within.type==="municipality")return{error:"within must be Belgium, a region or a province."};
  const inArea=new Set(Object.entries(P.data.places).filter(([,p])=>within.type==="country"||(within.type==="region"?p.region:p.prov)===within.key).map(([k])=>k));
  const income=/income/.test(args.rank_by);
  const meta=P.data.meta;
  for(const [year,range,name] of [[args.year,meta?.population?.years,"population"],[args.income_year,meta?.income?.years,"income"]]){
    if(year!=null&&range&&(year<range[0]||year>range[1]))return{error:name+" is available for "+range[0]+"–"+range[1]};
  }
  if(args.rank_by==="population_growth_pct"&&args.year!=null&&args.year===meta?.population?.years?.[0])
    return{error:"Population growth requires a year after the baseline "+args.year+"."};
  const asc=args.order==="lowest",limit=Math.min(25,Math.max(1,Math.round(num(args.limit)??10)));
  const py=args.year??meta.population.years[1],iy=args.income_year??meta.income.years[1];
  let rows,reference;
  const R=income?null:await assets.json("/statbel/rank-v1.json");
  // Latest population rankings retain the small precomputed file. Income
  // rankings need the underlying fiscal denominator, not today's population.
  if(R&&py===R.pop_year&&R.first_year===meta.population.years[0]){
    const col=R.fields.indexOf(args.rank_by),pc=R.fields.indexOf("population");
    rows=R.rows.filter(r=>inArea.has(r[0])&&Number.isFinite(r[col])&&Number.isSafeInteger(r[pc])&&r[pc]>0).map(r=>({k:r[0],v:r[col],population:r[pc],population_reference_date:py+"-01-01"}));
  }else{
    const shards=new Set([...inArea].map(k=>P.data.places[k].prov||P.data.places[k].region));
    const data={};for(const sh of shards){
      const shard=await assets.json("/statbel/m-"+sh+"-v1.json");
      if(!shard)return{error:"Statistics table for "+sh+" could not be read; try again shortly."};
      Object.assign(data,shard);
    }
    rows=[...inArea].map(k=>{
      if(income){
        const inc=incFacts(data[k]?.income,iy,meta.income.years[0]),v=by[1]({income:inc});
        return {k,v,population:inc.fiscal_residents,population_reference_date:inc.fiscal_residents_reference_date,
          fiscal_residents:inc.fiscal_residents,declarations_nonzero:inc.declarations};
      }
      const pop=popFacts(data[k]?.pop,py,meta.population.years[0]),v=by[1]({pop});
      return {k,v:args.rank_by==="population_growth_pct"&&pop.change_since?.year!==meta.population.years[0]?null:v,population:pop.population,population_reference_date:pop.reference_date};
    }).filter(x=>Number.isFinite(x.v));
  }
  if(!rows.length)return{error:"No comparable municipalities for the requested indicator and year."};
  reference=income?"income year "+iy:args.rank_by==="population_growth_pct"
    ?"change from 1 January "+meta.population.years[0]+" to 1 January "+py:"population on 1 January "+py;
  // Ranks refer to the displayed precision (one decimal for shares/growth,
  // whole euros for income). Equal displayed values share a competition rank.
  rows.sort((a,b)=>(asc?a.v-b.v:b.v-a.v)||a.k.localeCompare(b.k));
  const distinct=new Set(rows.map(r=>r.k));if(distinct.size!==rows.length)return{error:"Duplicate municipalities in ranking source; ranking withheld."};
  const ranks=rows.map((r,i)=>i===0?1:0);
  for(let i=1;i<rows.length;i++)ranks[i]=rows[i].v===rows[i-1].v?ranks[i-1]:i+1;
  const omitted=rows.length>limit?rows.slice(limit).filter(r=>r.v===rows[limit-1].v).length:0;
  return{indicator:by[0],within:label(P,within),order:asc?"lowest first":"highest first",municipalities_compared:rows.length,
    excluded_unavailable:inArea.size-rows.length,ranking_method:"Competition rank at published display precision; equal values share a rank, NIS code orders ties for display only.",
    cutoff_ties_not_shown:omitted,
    results:rows.slice(0,limit).map((x,i)=>clean({rank:ranks[i],municipality:P.data.places[x.k].nl,nis_code:x.k,value:x.v,population:x.population,population_reference_date:x.population_reference_date,fiscal_residents:x.fiscal_residents,declarations_nonzero:x.declarations_nonzero})),reference};
}

// ---------- live: prices ----------
async function inflate(bytes){
  if(typeof DecompressionStream==="function"){const s=new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw"));return new Uint8Array(await new Response(s).arrayBuffer())}
  const z=await import("node:zlib");return z.inflateRawSync(bytes);
}
export async function unzipFirst(bytes){
  const dv=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);let e=-1;
  for(let i=bytes.length-22;i>=0&&i>bytes.length-70000;i--)if(dv.getUint32(i,true)===0x06054b50){e=i;break}
  if(e<0)throw new Error("not a zip file");
  const cd=dv.getUint32(e+16,true),method=dv.getUint16(cd+10,true),csize=dv.getUint32(cd+20,true),local=dv.getUint32(cd+42,true);
  const start=local+30+dv.getUint16(local+26,true)+dv.getUint16(local+28,true),data=bytes.subarray(start,start+csize);
  return new TextDecoder().decode(method===8?await inflate(data):data).replace(/^﻿/,"");
}
// Read the entire small publisher table: physical row order is not a
// reliable time dimension. Keep the highest published base for the latest
// calendar month; a malformed latest observation cannot select an older one.
const CPI_COLS=["NM_YR","NM_MTH","NM_BASE_YR","MS_CPI_IDX","MS_CPI_INFL","MS_HLTH_IDX","MS_SMOOTH_IDX","MS_WTHOUT_ENE_IDX","MS_WITHOUT_PTRL_IDX"];
const decimal=v=>{const n=typeof v==="number"?v:typeof v==="string"&&/^-?\d+(?:[.,]\d+)?$/.test(v.trim())?Number(v.trim().replace(",",".")):NaN;return Number.isFinite(n)?n:null};
const positive=v=>{const n=decimal(v);return n!==null&&n>0?n:null};
const monthLabel=k=>Math.floor(k/12)+"-"+String(k%12+1).padStart(2,"0");
export function parseCpi(text,now=new Date()){
  const [header,...lines]=text.replace(/^\uFEFF/,"").split(/\r?\n/),cols=header.split("|"),ix=CPI_COLS.map(k=>cols.indexOf(k));
  if(ix.some(i=>i<0)||new Set(cols).size!==cols.length)return{error:"Statbel CPI header is missing required or contains duplicate columns."};
  const ceiling=now.getUTCFullYear()*12+now.getUTCMonth(),records=new Map(),conflicts=new Set();
  let latest=-Infinity,base=-Infinity,invalid=0;
  for(const line of lines){
    if(!line.trim())continue;
    const r=line.split("|"),[y,m,b]=ix.slice(0,3).map(i=>decimal(r[i]));
    if(!Number.isInteger(y)||y<1900||!Number.isInteger(m)||m<1||m>12||!Number.isInteger(b)||b<1900||b>now.getUTCFullYear()){invalid++;continue}
    const k=y*12+m-1;if(k>ceiling){invalid++;continue}
    if(k>latest){latest=k;base=b}else if(k===latest&&b>base)base=b;
    // The highest base at the latest month is authoritative, even if its
    // values are absent or malformed. Never substitute a different base.
    const vals=ix.slice(3).map((i,j)=>j===1?decimal(String(r[i]??"").replace(/%$/,"")):positive(r[i]));
    const key=k+"/"+b;
    if(r.length!==cols.length){conflicts.add(key);invalid++;continue}
    if(records.has(key)&&JSON.stringify(records.get(key))!==JSON.stringify(vals))conflicts.add(key);
    else records.set(key,vals);
  }
  if(!Number.isFinite(latest))return{error:"Statbel CPI file contains no usable calendar months."};
  const key=latest+"/"+base,cur=records.get(key);
  if(!cur||conflicts.has(key)||cur[0]===null||cur[1]===null||cur[1]<=-100)return{error:"Statbel CPI latest month/base has missing or conflicting CPI/inflation evidence.",latest_month:monthLabel(latest),base:base+"=100"};
  const history=[],missing=[],conflicting=[],incomplete=[];
  for(let k=latest-12;k<=latest;k++){
    const id=k+"/"+base,v=records.get(id),month=monthLabel(k);
    if(conflicts.has(id)){conflicting.push(month);continue}
    if(!v){missing.push(month);continue}
    const [cpi,infl,health,smooth]=v;
    const rate=infl!==null&&infl>-100?infl:null;
    if(cpi===null||rate===null||health===null||smooth===null)incomplete.push(month);
    history.push(clean({month,inflation_pct:rate,cpi,health_index:health,smoothed_health_index:smooth}));
  }
  const [cpi,inflation,health,smooth,noEnergy,noPetrol]=cur;
  const previous=records.get((latest-12)+"/"+base),prevOk=previous&&!conflicts.has((latest-12)+"/"+base)&&previous[0]>0;
  // Published CPI is rounded, so this is a consistency check, not a
  // replacement for the publisher's official inflation figure.
  const implied=prevOk?100*(cpi/previous[0]-1):null;
  const reconciles=implied===null?null:Math.abs(implied-inflation)<=0.05;
  if(reconciles===false)return{error:"Statbel CPI and published year-on-year inflation do not reconcile within 0.05 percentage points.",latest_month:monthLabel(latest),base:base+"=100"};
  return clean({latest_month:monthLabel(latest),inflation_pct:inflation,cpi:{value:cpi,base:base+"=100"},health_index:health,smoothed_health_index:smooth,
    index_without_energy:noEnergy,index_without_petroleum_products:noPetrol,last_13_months:history,
    history_coverage:{expected_months:13,reported_months:history.length,missing_months:missing,conflicting_months:conflicting,incomplete_months:incomplete,complete:!missing.length&&!conflicting.length&&!incomplete.length},
    inflation_reconciliation:reconciles===null?"not checkable: prior-year same-base CPI unavailable":"published rate reconciles with rounded same-base CPI",
    source_invalid_rows:invalid,
    definition:"Inflation = year-on-year change of the national consumer price index (CPI), as published by Statbel. The health index excludes alcohol, tobacco and motor fuels; its smoothed value (the arithmetic mean of the last four monthly health indices multiplied by 0.98) drives the indexation of wages and benefits. Rent indexation uses the health index, subject to the applicable rules."});
}
let PRICES=null;
async function prices(client){
  if(PRICES&&Date.now()-PRICES.at<30*60*1000)return PRICES.value;
  const r=await client.get(SOURCES.prices.file,{maxBytes:512*1024,ttl:6*HOUR,binary:true});if(r.error)return{error:"Statbel's CPI file could not be read: "+r.error};
  let value;try{value=parseCpi(await unzipFirst(r.bytes))}catch{return{error:"Statbel CPI archive could not be decoded."}}
  if(!value.error)PRICES={at:Date.now(),value};return value;
}
// ---------- live: labour market ----------
const LAB_AREAS=["Belgium","Brussels-Capital region","Flanders region","Walloon region"];
const LAB_FIELDS=["Employment rate","Unemployment rate","Activity rate"];
const quarterKey=q=>{const m=String(q).match(/^([1-4])(?:st|nd|rd|th) quarter (\d{4})$/);if(!m)return null;const k=Number(m[2])*4+Number(m[1])-1;return quarterLabel(k)===q?k:null};
const quarterLabel=k=>["1st","2nd","3rd","4th"][k%4]+" quarter "+Math.floor(k/4);
export function parseLabour(facts,now=new Date()){
  if(!Array.isArray(facts))return{error:"be.STAT returned no quarterly Labour Force Survey observations."};
  const by=new Map(),conflicts=new Set(),issues=[];
  const ceiling=now.getUTCFullYear()*4+Math.floor(now.getUTCMonth()/3)-1;
  let latest=-Infinity;
  for(const f of facts){
    if(!f||typeof f!=="object")continue;
    const q=quarterKey(f.Quarter);
    if(q===null||q>ceiling||q<2017*4){issues.push("invalid or future quarter");continue}
    // National and both-sexes totals are explicit nulls in the source;
    // absence of either dimension is not the same as a published total.
    if(f.Belgium!=="Belgium"||f.Total!=="Total"||!Object.hasOwn(f,"Region")||!Object.hasOwn(f,"Gender")){issues.push("missing or unexpected source dimensions");continue}
    const area=f.Region===null?"Belgium":f.Region;
    if(!LAB_AREAS.includes(area)){issues.push("unknown source geography");continue}
    if(![null,"Males","Females"].includes(f.Gender)){issues.push("unknown gender dimension");continue}
    latest=Math.max(latest,q);
    if(f.Gender!==null)continue;
    const v=LAB_FIELDS.map(k=>typeof f[k]==="number"&&Number.isFinite(f[k])&&f[k]>=0&&f[k]<=1?f[k]:null);
    if(LAB_FIELDS.some(k=>f[k]!==null&&(typeof f[k]!=="number"||!Number.isFinite(f[k])||f[k]<0||f[k]>1)))issues.push("invalid or absent rate");
    const [e,u,act]=v;
    // Published fractions are rounded to 0.001. Allow a conservative
    // 0.002 absolute rounding envelope in e = activity * (1-u).
    if((e!==null&&act!==null&&e>act+0.001)||(v.every(x=>x!==null)&&Math.abs(e-act*(1-u))>0.002)){
      conflicts.add(q+"/"+area);issues.push("inconsistent employment/activity/unemployment rates");continue;
    }
    const key=q+"/"+area,rounded=v.map(x=>x===null?null:round(x*100,1));
    if(by.has(key)&&JSON.stringify(by.get(key))!==JSON.stringify(rounded)){conflicts.add(key);issues.push("conflicting duplicate area-quarter")}
    else by.set(key,rounded);
  }
  if(!Number.isFinite(latest))return{error:"be.STAT returned no quarterly Labour Force Survey observations."};
  const rows=[],trend=[],coverage=[];
  for(let q=latest-3;q<=latest;q++)for(const area of LAB_AREAS){
    const key=q+"/"+area,v=by.get(key),status=conflicts.has(key)?"conflicting":!v?"missing":v.some(x=>x===null)?"incomplete":"reported";
    coverage.push({area,quarter:quarterLabel(q),status});
    if(!v||conflicts.has(key))continue;
    if(q===latest)rows.push({area,employment_rate_pct:v[0],unemployment_rate_pct:v[1],activity_rate_pct:v[2]});
    if(v[1]!==null)trend.push({area,quarter:quarterLabel(q),unemployment_rate_pct:v[1]});
  }
  if(!rows.length)return{error:"Latest Labour Force Survey quarter has no usable combined-sex observations.",latest_quarter:quarterLabel(latest)};
  return{latest_quarter:quarterLabel(latest),by_area:rows,unemployment_trend:trend.sort((a,b)=>a.area.localeCompare(b.area)||quarterKey(a.quarter)-quarterKey(b.quarter)),
    coverage,source_issues:[...new Set(issues)],age_group:"15–64",
    definition:"This be.STAT quarterly view reports the employment, unemployment and activity rates for ages 15–64. Employment and activity use the working-age population as denominator; unemployment uses the labour force. The separate headline employment rate for ages 20–64 in Statbel news releases is not this series. These differ from registered jobseekers and RVA/ONEM benefit counts. LFS rates are survey estimates, not exact counts; small quarter-to-quarter changes may be sampling variation."};
}
async function labour(client){
  const r=await getJson(client,"https://bestat.statbel.fgov.be/bestat/api/views/"+SOURCES.labour.view+"/result/JSON",{maxBytes:512*1024,ttl:6*HOUR});
  if(r.error)return{error:"be.STAT could not be read: "+r.error};
  return parseLabour(r.json?.facts);
}

/** NIS code or municipality name -> identifiers and headline figures, for other tools' answers. Null when unknown. */
export async function municipalitySummary(assets,nisOrName){
  if(!nisOrName)return null;
  const P=await places(assets);if(!P)return null;
  // a geocoder's municipality name is a municipality, even where the bare name would mean a region or province ("Brussel")
  const q=fold(nisOrName),direct=Object.entries(P.data.places).find(([k,p])=>k===q||fold(p.nl)===q||fold(p.fr)===q)?.[0];
  const r=direct?{type:"municipality",key:direct}:resolvePlace(P,String(nisOrName));if(r.error||r.type!=="municipality")return null;
  const p=P.data.places[r.key],s=await series(P,assets,r),pop=popFacts(s?.pop,P.data.meta.population.years[1],P.data.meta.population.years[0]),inc=incFacts(s?.income,P.data.meta.income.years[1],P.data.meta.income.years[0]);
  return clean({municipality:p.nl===p.fr?p.nl:p.nl+" / "+p.fr,nis_code:r.key,province:p.prov&&p.prov!==p.region?p.prov_nl:null,region:p.region_nl,
    population:pop?.population,population_date:pop?.reference_date,share_65_plus_pct:pop?.share_65_plus_pct,
    income_per_inhabitant_eur:inc?.average_net_taxable_income_per_inhabitant_eur,income_year:inc?.income_year,
    statistics:"Call belgian_statistics with places ['"+r.key+"'] for the full figures and comparisons."});
}

// ---------- the tool ----------
export async function belgianStatistics(client,args,{assets}={}){
  const a={...(args||{})},topic=a.topic||"profile";
  if(!["profile","population","income","prices","labour"].includes(topic))return{error:"topic must be profile, population, income, prices or labour."};
  // Validate selectors before any upstream call or mode dispatch, so a valid
  // answer cannot silently answer a different question.
  const hasPlaces=Array.isArray(a.places)?a.places.length>0:!!a.places;
  const rankSelectors=a.within!=null||a.order!=null||a.limit!=null;
  const pricePlaces=Array.isArray(a.places)?a.places:[];
  const nationalCpi=p=>["belgium","belgie","belgique","be","01000"].includes(fold(p));
  const priceErrors=pricePlaces.filter(p=>!nationalCpi(p)).map(requested=>({requested,status:"unsupported_geography",error:"CPI is national only; local or regional CPI is not available here."}));
  if(topic==="prices"||topic==="labour"){
    if(a.year!=null||a.income_year!=null)return{error:"topic '"+topic+"' supports the latest published period only; year and income_year do not apply."};
    if(topic==="prices"){
      if(a.rank_by||rankSelectors)return{error:"CPI is national only; ranking selectors do not apply to prices."};
      if(hasPlaces&&(!Array.isArray(a.places)||!pricePlaces.some(nationalCpi)))return{error:"Statbel CPI is national only; local or regional CPI is not available here. Use Belgium or omit places."};
    }else if(rankSelectors)return{error:"Labour Force Survey rates cannot be ranked by municipality; within, order and limit do not apply."};
  }else{
    if(a.rank_by&&!Object.hasOwn(RANK,a.rank_by))return{error:"rank_by must be one of: "+Object.keys(RANK).join(", ")+"."};
    if(a.rank_by&&hasPlaces)return{error:"Use places for a comparison or rank_by for a ranking, not both."};
    const rankingMode=!!a.rank_by||(!hasPlaces&&topic!=="profile");
    if(rankSelectors&&!rankingMode)return{error:"within, order and limit require a ranking; use places for a comparison."};
    const incomeRank=a.rank_by?/income/.test(a.rank_by):topic==="income";
    if(a.rank_by&&topic!=="profile"&&(topic==="income")!==incomeRank)return{error:"topic and rank_by refer to different indicators."};
    if((rankingMode?incomeRank:topic==="income")&&a.year!=null)return{error:"year selects population data; use income_year for income."};
    if((rankingMode?!incomeRank:topic==="population")&&a.income_year!=null)return{error:"income_year selects income data; use year for population."};
  }
  if(topic==="prices"){const p=await prices(client);return p.error?p:clean({key_facts:["Inflation "+p.inflation_pct+" % in "+p.latest_month+" (CPI "+p.cpi.value+", base "+p.cpi.base+"); health index "+(p.health_index??"not available")+", smoothed health index "+(p.smoothed_health_index??"not available")+".",...priceTrend(p),...(priceErrors.length?["CPI was not returned for: "+priceErrors.map(e=>e.requested).join(", ")+". The national figure is not a local estimate."]:[])],topic,...p,...(priceErrors.length?{partial_success:true,place_errors:priceErrors}:{}),provenance:provenance(["prices"],{file:SOURCES.prices.file})})}
  if(topic==="labour"){
    // Statbel's Labour Force Survey has no municipality/province observations. Never silently substitute a
    // Flemish or Belgian rate when the user explicitly requested one municipality.
    const areaMap={belgium:"Belgium",belgie:"Belgium",belgique:"Belgium",be:"Belgium",
      flanders:"Flanders region",vlaanderen:"Flanders region","vlaams gewest":"Flanders region","flemish region":"Flanders region","region flamande":"Flanders region",flandre:"Flanders region",
      wallonia:"Walloon region",wallonie:"Walloon region","waals gewest":"Walloon region","region wallonne":"Walloon region","walloon region":"Walloon region",
      brussels:"Brussels-Capital region",brussel:"Brussels-Capital region",bruxelles:"Brussels-Capital region","brussels capital region":"Brussels-Capital region","brussels hoofdstedelijk gewest":"Brussels-Capital region"};
    const requested=Array.isArray(a.places)?a.places:[];
    const supported=p=>Object.hasOwn(areaMap,fold(p));
    const unknown=requested.filter(p=>!supported(p));
    const placeErrors=unknown.map(requested=>({requested,status:"unsupported_geography",error:"Labour Force Survey rates in this view are available only for Belgium and the three regions, not municipalities or provinces."}));
    if(unknown.length===requested.length&&unknown.length)return{error:"This tool’s Labour Force Survey view covers Belgium and the three regions only, not for municipalities or provinces ("+unknown.map(String).join(", ")+"). Statbel publishes separate provincial LFS tables at https://statbel.fgov.be/en/themes/work-training/labour-market/employment-and-unemployment. For municipality-level data, RVA/ONEM benefit counts are NOT ILO unemployment rates."};
    if(a.rank_by)return{error:"Municipal labour rankings are not supported by this Statbel Labour Force Survey (national and regional rates only)."};
    const l=await labour(client);if(l.error)return l;
    const wanted=new Set(requested.length?requested.filter(supported).map(p=>areaMap[fold(p)]):LAB_AREAS);
    const selected=requested.length?l.by_area.filter(x=>wanted.has(x.area)):l.by_area;
    if(!selected.length)return{error:"Requested region is not present in Statbel's latest Labour Force Survey table."};
    const be=selected.find(x=>x.area==="Belgium");
    const showRate=v=>v==null?"not published":v+" %";
    const facts=(requested.length||!be?selected:[be]).map(x=>x.area+": unemployment "+showRate(x.unemployment_rate_pct)+", employment rate "+showRate(x.employment_rate_pct)+" in the "+l.latest_quarter+" (ages 15–64).");
    if(!requested.length&&be&&selected.length>1)facts.push("Regional unemployment (ages 15–64): "+selected.filter(x=>x.area!=="Belgium").map(x=>x.area+" "+showRate(x.unemployment_rate_pct)).join(", ")+".");
    const coverage=l.coverage.filter(x=>wanted.has(x.area)),missing=coverage.filter(x=>x.status!=="reported");
    if(missing.length||l.source_issues.length)facts.push("Labour Force Survey coverage is incomplete or contains source issues; missing or conflicting estimates were not substituted.");
    if(placeErrors.length)facts.push("No local Labour Force Survey rate is supplied for: "+unknown.join(", ")+". Regional figures are not local substitutes.");
    return {...clean({key_facts:facts,topic,...l,coverage,coverage_complete:!missing.length&&!l.source_issues.length,by_area:selected,...(placeErrors.length?{partial_success:true,place_errors:placeErrors}:{}),
      unemployment_trend:requested.length?l.unemployment_trend.filter(x=>wanted.has(x.area)):l.unemployment_trend,
      geography:"This view covers Belgium and the three regions. Statbel publishes separate provincial LFS tables; municipality-level ILO rates are not supplied here.",provenance:provenance(["labour"])}),by_area:selected};}
  if(!assets)return{error:"Statistics tables are not available on this server."};
  const P=await places(assets);if(!P)return{error:"Statistics tables could not be read; try again shortly."};
  const year=a.year!=null?num(a.year):undefined,incomeYear=a.income_year!=null?num(a.income_year):undefined;
  for(const [v,range,name] of [[year,P.data.meta.population.years,"population"],[incomeYear,P.data.meta.income.years,"income"]]){
    if(v!==undefined&&(!Number.isInteger(v)||v<range[0]||v>range[1]))return{error:name+" is available for "+range[0]+"–"+range[1]+"; select a whole year."+(name==="population"&&v>=1966&&v<=1991?" For "+v+", historical_statistics has it by municipality (dataset population_movement, select 'population').":"")+(name==="income"&&v>=1969&&v<=2004?" "+INCOME_EARLIER:"")};
  }
  // No places and no ranking: 'population' or 'income' alone means the national picture, so rank the municipalities of Belgium by it
  // (largest population / highest income per inhabitant) instead of refusing; 'profile' alone means Belgium's profile.
  const noPlaces=!a.rank_by&&!(Array.isArray(a.places)?a.places.length:a.places);
  const defaulted=noPlaces&&topic!=="profile"?{rank_by:topic==="income"?"income_per_inhabitant":"population",within:a.within||"Belgium"}:null;
  if(noPlaces&&topic==="profile")a.places=["Belgium"];
  if(a.rank_by||defaulted){
    const rk=await ranking(P,assets,{...a,...defaulted,year,income_year:incomeYear});if(rk.error)return rk;
    const rankBy=defaulted?.rank_by||a.rank_by;
    return clean({key_facts:[rk.results.slice(0,10).map(x=>x.rank+". "+x.municipality+" ("+shownValue(rankBy,x.value)+")").join("; ")+" — "+rk.indicator+", "+rk.within+", "+rk.reference+".",...(rk.cutoff_ties_not_shown?[rk.cutoff_ties_not_shown+" additional municipalities share the last displayed rank."]:[]),...(rk.excluded_unavailable?[rk.excluded_unavailable+" municipalities have no usable observation for this indicator and reference period."]:[])],topic:"ranking",
      ...(defaulted?{defaulted_to:"No places were given, so this ranks municipalities in "+defaulted.within+" by "+defaulted.rank_by.replace(/_/g," ")+". Pass places for specific municipalities, provinces or regions, or rank_by for another indicator."}:{}),...rk,
      definitions:/income/.test(rankBy)?DEF.income:DEF.population,provenance:snapshotProvenance(/income/.test(rankBy)?["income"]:["population"],P.data.meta,year??P.data.meta.population.years[1],incomeYear??P.data.meta.income.years[1])});
  }
  const names=(Array.isArray(a.places)?a.places:a.places?[a.places]:[]).slice(0,6);
  if(!names.length)return{error:"Give places (municipalities, provinces, regions or 'Belgium'; up to 6), or rank_by to rank municipalities, or topic 'prices' or 'labour'."};
  const resolved=[],requestedPlaces=[];
  for(const n of names){
    const r=resolvePlace(P,n);if(r.error){requestedPlaces.push({requested:n,error:r.error,status:"unknown_place"});continue}
    let index=resolved.findIndex(x=>x.type===r.type&&x.key===r.key);
    const duplicate=index!==-1;
    if(!duplicate){index=resolved.length;resolved.push(r)}
    requestedPlaces.push(clean({requested:n,place:label(P,r),type:r.type,nis_code:r.type==="country"?"01000":r.key,
      result_index:index,deduplicated:duplicate,
      merged_from:r.merged_from,merger_date:r.merged_from?"2025-01-01":undefined,
      note:r.merged_from?r.merged_from+" merged into this municipality on 1 January 2025; earlier figures here are on the merged boundaries, not separate constituent figures.":r.note}));
  }
  const placeErrors=requestedPlaces.filter(r=>r.error);
  if(!resolved.length)return{error:placeErrors.map(r=>r.error).join(" "),requested_places:requestedPlaces};
  // a single municipality is shown with its province, region and Belgium for context
  const list=[...resolved];
  if(a.with_context!==false&&list.length===1&&list[0].type==="municipality"){const p=P.data.places[list[0].key];if(p.prov&&p.prov!==p.region)list.push({type:"province",key:p.prov});list.push({type:"region",key:p.region},{type:"country",key:"BE"})}
  const py=year??P.data.meta.population.years[1],iy=incomeYear??P.data.meta.income.years[1];
  const figs=await Promise.all(list.map(r=>placeFigures(P,assets,r,py,iy)));
  // Coverage is per requested geography and measure. A missing row (or
  // missing context shard) cannot invalidate a different verified observation.
  const measures=[...(topic!=="income"?[{key:"pop",measure:"population",year:py}]:[]),...(topic!=="population"?[{key:"income",measure:"fiscal_income",year:iy}]:[])];
  const observationErrors=[];let requestedAvailable=0;
  for(let i=0;i<figs.length;i++)for(const m of measures){
    const f=figs[i],role=i<resolved.length?"requested":"context";
    const value=f[m.key],error=f.error||value?.error||(!value?"no figures for the requested measure":null);
    if(error)observationErrors.push({result_index:i,place:f.place,role,measure:m.measure,year:m.year,status:"observation_unavailable",error});
    else if(role==="requested")requestedAvailable++;
  }
  const requestedErrors=observationErrors.filter(e=>e.role==="requested");
  const coverage={requested_observations:resolved.length*measures.length,available_observations:requestedAvailable,unavailable_observations:requestedErrors.length,unknown_place_requests:placeErrors.length,context_observations_unavailable:observationErrors.length-requestedErrors.length,complete:!requestedErrors.length&&!placeErrors.length};
  // Preserve the existing explicit-period error when no requested measure
  // can be answered. Do not silently substitute another year or context.
  if(!requestedAvailable&&(year!==undefined||incomeYear!==undefined))return{error:"No usable observations for the requested reference year(s). "+requestedErrors.map(e=>e.place+" ("+e.measure+"): "+e.error).join("; "),requested_places:requestedPlaces,observation_errors:observationErrors,observation_coverage:coverage};
  // a count of today beside the figures of a past year would mislead
  const eating=topic!=="income"&&topic!=="population"&&year===undefined&&incomeYear===undefined;
  const show=(f,i)=>clean({...f,role:i<resolved.length?"requested":"context",pop:topic==="income"?undefined:f.pop,income:topic==="population"?undefined:f.income,municipal_tax:topic==="population"?undefined:f.municipal_tax||undefined,eating_places:eating&&f.eating_places||undefined});
  const facts=figs.slice(0,resolved.length).map(f=>{
    const s=[];
    if(topic!=="income"&&f.pop&&!f.pop.error)s.push(f.place+": "+f.pop.population.toLocaleString("en")+" inhabitants on "+f.pop.reference_date+(f.pop.change_since?" ("+(f.pop.change_since.change_pct>=0?"+":"")+f.pop.change_since.change_pct+" % since "+f.pop.change_since.year+")":"")+"; "+f.pop.share_65_plus_pct+" % aged 65+, "+f.pop.non_belgian_nationality_pct+" % non-Belgian nationality.");
    if(topic!=="population"&&f.income&&!f.income.error)s.push(f.place+": average net taxable income "+f.income.average_net_taxable_income_per_inhabitant_eur.toLocaleString("en")+" € per inhabitant in income year "+f.income.income_year+(f.income.change_5y?" ("+(f.income.change_5y.change_pct>=0?"+":"")+f.income.change_5y.change_pct+" % in 5 years, nominal)":"")+".");
    if(topic!=="population"&&f.municipal_tax)s.push(taxFact(f.place,f.municipal_tax));
    if(eating&&f.eating_places)s.push(eatingFact(f.place,f.eating_places));
    if(topic!=="income"&&(!f.pop||f.pop.error))s.push((f.place||"Requested place")+": population for "+py+" is unavailable.");
    if(topic!=="population"&&(!f.income||f.income.error))s.push((f.place||"Requested place")+": income for "+iy+" is unavailable.");
    return s.join(" ");
  });
  if(placeErrors.length)facts.push(...placeErrors.map(r=>r.error));
  const duplicates=requestedPlaces.filter(r=>r.deduplicated);
  if(duplicates.length)facts.push("Some requested places resolve to the same geography and are shown only once: "+duplicates.map(r=>r.requested+" → "+r.place).join("; ")+".");
  if(requestedPlaces.some(r=>r.merged_from))facts.push("Former municipalities are reported on the harmonized 2025 boundaries; the separate historical constituent figures are not returned by this view.");
  if(figs.length>resolved.length){const ctx=figs.slice(resolved.length).map(f=>(f.place||"Context area").split(" / ")[0]+" "+(topic==="income"?(f.income?.average_net_taxable_income_per_inhabitant_eur!=null?f.income.average_net_taxable_income_per_inhabitant_eur.toLocaleString("en")+" €":"unavailable"):(f.pop?.share_65_plus_pct!=null?f.pop.share_65_plus_pct+" % 65+":"unavailable")));facts.push("Context: "+ctx.join("; ")+".")}
  const allFacts=facts.filter(Boolean);
  return clean({key_facts:allFacts.slice(0,10),...(allFacts.length>10?{additional_facts:allFacts.slice(10)}:{}),topic,population_reference_year:topic==="income"?null:py,income_reference_year:topic==="population"?null:iy,earlier_years:topic==="income"?INCOME_EARLIER:null,places:figs.map(show),requested_places:requestedPlaces,observation_coverage:coverage,...(observationErrors.length?{observation_errors:observationErrors}:{}),...(requestedAvailable&&(placeErrors.length||requestedErrors.length)?{partial_success:true}:{}),...(placeErrors.length?{place_errors:placeErrors}:{}),
    definitions:clean({population:topic==="income"?null:DEF.population,income:topic==="population"?null:DEF.income,municipal_tax:topic!=="population"&&figs.slice(0,resolved.length).some(f=>f.municipal_tax)?DEF.municipal_tax:null,eating_places:eating&&figs.slice(0,resolved.length).some(f=>f.eating_places)?DEF.eating_places:null}),
    boundaries:P.data.meta.boundaries,
    provenance:snapshotProvenance(topic==="population"?["population"]:topic==="income"?["income"]:["population","income"],P.data.meta,py,iy)});
}

/** Place resolution shared with other Statbel-based tools (tools/real-estate-prices.mjs): names, NIS codes, 2025 mergers. */
const INCOME_EARLIER="Income years 1969–2004 by municipality, province and region are in historical_statistics (dataset taxable_income, e.g. select 'average income, Gent'), digitized from the printed volumes. Where that dataset is not offered, search_datasets returns the same yearly figures for a query such as 'average income Gent since 1969'. That archive series is mainly per tax return, in Belgian francs until 1999; compare it only with the figure per declaration.";
async function incomePerResident(P,assets,r){
  const rows=(await series(P,assets,r))?.income;
  return new Map(uniqueValid(rows,INC,validIncome).map(v=>[v.year,v.net_taxable/v.residents]));
}
const shownValue=(by,v)=>typeof v!=="number"?v:/income/.test(by)?"€"+v.toLocaleString("en-US"):/_pct$/.test(by)?v+" %":v.toLocaleString("en-US");
/** Inflation and the wage index beside last month and a year ago, from the months Statbel published in the same answer. */
function priceTrend(p){
  const m=(p.last_13_months||[]).filter(x=>typeof x.inflation_pct==="number"),now=m.find(x=>x.month===p.latest_month);if(!now)return[];
  const back=n=>{const [y,mo]=now.month.split("-").map(Number),d=new Date(Date.UTC(y,mo-1-n,1)).toISOString().slice(0,7);return p.last_13_months.find(x=>x.month===d)},prev=back(1),year=back(12),facts=[];
  if(prev&&year&&typeof prev.inflation_pct==="number"&&typeof year.inflation_pct==="number"){
    const top=m.reduce((a,b)=>b.inflation_pct>a.inflation_pct?b:a),low=m.reduce((a,b)=>b.inflation_pct<a.inflation_pct?b:a);
    facts.push("Inflation was "+prev.inflation_pct+" % the month before ("+prev.month+") and "+year.inflation_pct+" % a year earlier ("+year.month+")"+(m.length===13?"; over these 13 months it ranged from "+low.inflation_pct+" % ("+low.month+") to "+top.inflation_pct+" % ("+top.month+")":"")+".");
  }
  if(year?.smoothed_health_index&&now.smoothed_health_index)facts.push("The smoothed health index, which drives the indexation of wages and benefits, went from "+year.smoothed_health_index+" to "+now.smoothed_health_index+" in a year ("+((now.smoothed_health_index/year.smoothed_health_index-1)*100).toFixed(2)+" %).");
  if(year?.health_index&&now.health_index)facts.push("The health index, used for rent indexation subject to the regional rules, went from "+year.health_index+" to "+now.health_index+" in a year ("+((now.health_index/year.health_index-1)*100).toFixed(2)+" %).");
  return facts;
}
export const _statbelPlaces={places,resolvePlace,label,incomePerResident};
