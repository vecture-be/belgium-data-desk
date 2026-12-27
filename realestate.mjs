import { rents } from "./rents.mjs";
// real_estate_prices: what homes sell for in a Belgian municipality, province, region or Belgium, from Statbel's real-estate sales
// statistics (deeds of sale; CC BY 4.0). Read from committed tables built by scripts/build-statbel-immo.mjs: no upstream request.
// A median of few sales swings from year to year, so answers say how many sales a figure rests on and rankings skip small samples.
import { _statbelPlaces } from "./statbel.mjs";
import { clean, today } from "./lib/tool-kit.mjs";

const {places,resolvePlace,label}=_statbelPlaces;
const TYPE_WORDS={houses:"house",huis:"house",huizen:"house",maison:"house",maisons:"house",apartments:"apartment",flat:"apartment",flats:"apartment",appartement:"apartment",appartementen:"apartment",appartements:"apartment"};
export const TYPE_LABEL={house:"houses (all)",h23:"terraced and semi-detached houses (2-3 facades)",h4:"detached houses (4+ facades)",apartment:"apartments"};
const AREA_NIS={country:()=>"01000",region:r=>r.key,province:r=>r.key};
export const MIN_SALES=20;
/** Up to this many places are answered in full detail; a longer list becomes one table row per place, so the answer stays readable. */
export const DETAIL_PLACES=6,MAX_PLACES=100,DETAIL_RANKS=25;
const eur=n=>n==null?"not published":"€"+Math.round(n).toLocaleString("en-GB");
const salesWord=n=>n==null?"number of sales not published":Number(n).toLocaleString("en-GB")+" sale"+(n===1?"":"s");

async function areaFor(P,assets,r){
  if(r.type==="municipality"){const p=P.data.places[r.key],s=await assets.json("/statbel/immo-m-"+(p.prov||p.region)+"-v1.json");return s?.[r.key]||null}
  const a=await assets.json("/statbel/immo-areas-v1.json");return a?.areas?.[AREA_NIS[r.type](r)]||null;
}
// Statbel counts transactions without valid prices in the sales total. It
// publishes quantiles only when at least 16 transactions have valid prices.
// The actual valid-price denominator is not supplied in these tables.
const countOk=n=>Number.isSafeInteger(n)&&n>=0;
const priceOk=n=>typeof n==="number"&&Number.isFinite(n)&&n>0;
function observation(rows,period){
  const found=(Array.isArray(rows)?rows:[]).filter(r=>Array.isArray(r)&&r[0]===period);
  if(found.length!==1)return{observation_status:found.length?"duplicate source period; price withheld":"source observation unavailable"};
  const [,n,p25,median,p75]=found[0],sales=countOk(n)?n:null;
  if([p25,median,p75].every(v=>v===null))return clean({sales,observation_status:"price not published"});
  if(![p25,median,p75].every(priceOk)||p25>median||median>p75||sales===null||sales<16)
    return clean({sales,observation_status:"invalid source price evidence; price withheld"});
  return clean({sales,median_eur:median,p25_eur:p25,p75_eur:p75,observation_status:"published",
    ...(sales<MIN_SALES?{small_sample:"only "+sales+" reported transactions; valid-price sample may be smaller"}:{})});
}
// The same publication and quantile checks as the analytical tool. A
// transaction count alone cannot establish that a median was published.
export async function reviewedPropertyObservation(assets,raw,type,year){
  try{
    if(!Object.hasOwn(TYPE_LABEL,type))return {status:"measure_not_supported"};
    const P=await places(assets);if(!P)return {status:"snapshot_unavailable"};
    const r=resolvePlace(P,raw);if(r.error)return {status:"place_not_established"};
    const place={requested:raw,place:label(P,r),type:r.type,nis_code:r.type==="country"?"01000":r.key,...(r.note?{note:r.note}:{}),...(r.merged_from?{merged_from:r.merged_from}:{})};
    const meta=(await assets.json("/statbel/immo-areas-v1.json"))?.meta;
    if(!meta?.years?.length)return {status:"snapshot_unavailable",place};
    if(year==null)year=meta.years[1];
    if(!Number.isInteger(year)||year<meta.years[0]||year>meta.years[1])return {status:"year_not_established",place};
    const area=await areaFor(P,assets,r);
    if(!area)return {status:"observation_not_established",place};
    const obs=observation(area.annual?.[type],year);
    if(obs.observation_status!=="published")return {status:"observation_not_established",place,publication_status:obs.observation_status};
    return {status:"verified_snapshot_observation",place,year,property_type:type,measure:"median_resale_price",
      reported_sales:obs.sales,boundaries:meta.boundaries??P.data.meta.boundaries,snapshot_built:meta.built,
      source:provenance(meta).url,note:"The annual median and quartiles pass the publication checks. Resale only; the valid-price denominator is not supplied. Historical municipalities are harmonized to 2025 boundaries."};
  }catch{return {status:"snapshot_unavailable"}}
}
function figures(a,type,year){
  const rows=a?.annual?.[type]||[],current=observation(rows,year),base=observation(rows,year-5);
  const comparable=current.observation_status==="published"&&base.observation_status==="published";
  return clean({year,...current,
    median_change_5y_pct:comparable?Math.round((current.median_eur/base.median_eur-1)*1000)/10:null,
    comparison_5y_base:comparable?{year:year-5,sales:base.sales,median_eur:base.median_eur}:null,
    change_small_sample:comparable&&(current.sales<MIN_SALES||base.sales<MIN_SALES)?"At least one comparison period has fewer than "+MIN_SALES+" reported transactions.":null});
}
function latestHalf(a,type,period){
  const obs=observation(a?.half?.[type],period);
  return clean({period:period.replace("-S1"," first half").replace("-S2"," second half"),...obs});
}
function unavailableText(f){
  if(f.observation_status==="price not published")return "no published price ("+salesWord(f.sales)+"); the valid-price sample size is not supplied";
  return f.observation_status+(f.sales!=null?" ("+salesWord(f.sales)+")":"");
}

async function rank(P,assets,{within="Belgium",type="house",order="highest",limit=10,year,min_sales=MIN_SALES}){
  const area=resolvePlace(P,within,{preferArea:true});if(area.error)return{error:area.error};
  if(!["country","region","province"].includes(area.type))return{error:"within must be Belgium, a region or a province."};
  const nis=Object.entries(P.data.places).filter(([,p])=>area.type==="country"||(area.type==="region"?p.region===area.key:p.prov===area.key)).map(([k])=>k);
  const shards=new Set(nis.map(k=>P.data.places[k].prov||P.data.places[k].region)),data={};
  for(const s of shards){const shard=await assets.json("/statbel/immo-m-"+s+"-v1.json");if(!shard)return{error:"A required Statbel municipal table is unavailable; ranking cannot be completed."};Object.assign(data,shard)}
  const candidates=nis.map(k=>({k,f:figures(data[k],type,year)}));
  const rows=candidates.filter(x=>x.f.observation_status==="published"&&x.f.sales>=min_sales);
  const low=candidates.filter(x=>x.f.observation_status==="published"&&x.f.sales<min_sales).length;
  const unavailable=nis.length-rows.length-low;
  const excludedMunicipalities=candidates.filter(x=>x.f.observation_status!=="published"||x.f.sales<min_sales).map(x=>({municipality:label(P,{type:"municipality",key:x.k}),nis_code:x.k,reason:x.f.observation_status==="published"?"below_min_reported_sales":"no_usable_published_price",observation_status:x.f.observation_status,sales:x.f.sales??null})).sort((a,b)=>a.nis_code.localeCompare(b.nis_code));
  rows.sort((a,b)=>(order==="lowest"?a.f.median_eur-b.f.median_eur:b.f.median_eur-a.f.median_eur)||a.k.localeCompare(b.k));
  const skipped=nis.length-rows.length,y=year;
  const cap=Math.min(MAX_PLACES,Math.max(1,limit)),ranks=[];
  for(let i=0;i<rows.length;i++)ranks.push(i>0&&rows[i].f.median_eur===rows[i-1].f.median_eur?ranks[i-1]:i+1);
  const top=rows.slice(0,cap).map((x,i)=>clean({rank:ranks[i],municipality:label(P,{type:"municipality",key:x.k}),nis_code:x.k,median_eur:x.f.median_eur,sales:x.f.sales,median_change_5y_pct:x.f.median_change_5y_pct,comparison_5y_base:cap>DETAIL_RANKS?null:x.f.comparison_5y_base,change_small_sample:cap>DETAIL_RANKS&&x.f.change_small_sample?true:x.f.change_small_sample}));
  const cutoffTies=rows.length>cap?rows.slice(cap).filter(x=>x.f.median_eur===rows[cap-1].f.median_eur).length:0;
  const firstTies=rows.length?rows.filter(x=>x.f.median_eur===rows[0].f.median_eur).length:0;
  return{within:label(P,area),type:TYPE_LABEL[type],year:y,order:order==="lowest"?"lowest first":"highest first",municipalities_compared:rows.length,
    ranking_method:"Equal medians share a competition rank; ties are ordered by NIS code for display only.",min_reported_sales:min_sales,first_rank_ties:firstTies,cutoff_ties_not_shown:cutoffTies,
    ...(skipped?{left_out:skipped+" municipalities in "+y+": "+low+" with published prices but below "+min_sales+" reported sales; "+unavailable+" without usable published price evidence",excluded_low_sales:low,excluded_unavailable:unavailable,...(excludedMunicipalities.length<=50?{excluded_municipalities:excludedMunicipalities}:{excluded_municipalities_table:{columns:["municipality","nis_code","reason","observation_status","sales"],rows:excludedMunicipalities.map(x=>[x.municipality,x.nis_code,x.reason,x.observation_status,x.sales]),row_count:excludedMunicipalities.length,note:"Complete excluded municipality list in compact table format; null sales are not zero."}})}:{}),ranking:top};
}

// A long list: one row per place and property type column, in the order asked. Nothing is dropped without saying so.
async function bulk(P,assets,names,{types,year,prov,meta}){
  const columns=["place","nis_code",...types.flatMap(t=>[t+"_median_eur",t+"_sales",t+"_change_5y_pct"])],rows=[],place_errors=[],notes=[],seen=new Map(),published=[];
  let unpublished=0,small=0;const duplicates=[];
  for(const n of names){
    const r=resolvePlace(P,n);if(r.error){place_errors.push({requested:String(n),error:r.error});continue}
    const id=r.type+":"+r.key,name=label(P,r);
    if(r.merged_from)notes.push(String(n)+" is now part of "+name+"; the figures are for the merged municipality.");
    else if(r.note)notes.push(name+": "+r.note);
    if(seen.has(id)){duplicates.push(String(n));continue}
    seen.set(id,name);
    const a=await areaFor(P,assets,r),row=[name,r.type==="country"?"01000":r.key];
    for(const t of types){
      const f=figures(a,t,year);row.push(f.median_eur??null,f.sales??null,f.median_change_5y_pct??null);
      if(f.median_eur==null)unpublished++;else{if(f.sales<MIN_SALES)small++;if(r.type==="municipality")published.push({t,name,f})}
    }
    rows.push(row);
  }
  if(!rows.length)return{error:"None of the "+names.length+" places was recognised. "+(place_errors[0]?.error||""),place_errors};
  const facts=[rows.length+" places, median sale prices in "+year+", one row each in 'table'."+(place_errors.length?" "+place_errors.length+" requested name"+(place_errors.length>1?"s were":" was")+" not recognised: see place_errors.":"")];
  for(const t of types){
    const all=published.filter(x=>x.t===t&&x.f.sales>=MIN_SALES).sort((a,b)=>b.f.median_eur-a.f.median_eur);if(all.length<2)continue;
    const line=x=>x.name+" "+eur(x.f.median_eur)+" ("+salesWord(x.f.sales)+")",hi=all[0],lo=all.at(-1);
    facts.push("Among the municipalities in this list with at least "+MIN_SALES+" sales, "+TYPE_LABEL[t]+": highest "+line(hi)+", lowest "+line(lo)+".");
  }
  if(unpublished)facts.push(unpublished+" median"+(unpublished>1?"s are":" is")+" empty in the table: Statbel published no usable price there. Empty does not mean zero.");
  if(small)facts.push(small+" median"+(small>1?"s rest":" rests")+" on fewer than "+MIN_SALES+" reported sales; treat "+(small>1?"those":"it")+" as indicative.");
  if(duplicates.length)facts.push(duplicates.length+" requested name"+(duplicates.length>1?"s point":" points")+" to a place already in the list and "+(duplicates.length>1?"are":"is")+" shown once.");
  facts.push("Resale prices of the homes that happened to be sold, not valuations. Ask for up to "+DETAIL_PLACES+" places to get quartiles and the latest half-year.");
  return clean({key_facts:facts,reference_year:year,table:{columns,rows,row_count:rows.length},...(place_errors.length?{partial_success:true,place_errors}:{}),...(duplicates.length?{shown_once:duplicates}:{}),...(notes.length?{notes}:{}),
    types:Object.fromEntries(types.map(t=>[t,TYPE_LABEL[t]])),definitions:DEF,boundaries:meta.boundaries,provenance:prov});
}

export async function realEstatePrices(client,args={},{assets}={}){
  const P=await places(assets);if(!P)return{error:"The Statbel tables could not be read; try again shortly."};
  if(args.market==="rent")return rents(P,assets,args);
  if(args.landlord!=null||args.min_leases!=null)return {error:"landlord and min_leases require market=rent."};
  if(typeof args.type==="string"){const t=TYPE_WORDS[args.type.trim().toLowerCase()];if(t)args={...args,type:t}}
  const meta=(await assets.json("/statbel/immo-areas-v1.json"))?.meta;
  if(!meta?.years?.length)return{error:"The Statbel real-estate metadata is unavailable."};
  if(args.rank_by&&args.rank_by!=="median_price")return{error:"rank_by must be median_price."};
  if(args.rank_by&&((Array.isArray(args.places)&&args.places.length)||(!Array.isArray(args.places)&&args.places)))return{error:"Use places for a comparison or rank_by with within for a ranking, not both."};
  if(!args.rank_by&&args.within!=null)return{error:"within requires rank_by; use places for a comparison."};
  if(!args.rank_by&&[args.order,args.limit,args.min_sales].some(v=>v!=null))return{error:"order, limit and min_sales require rank_by; use places for a comparison."};
  const types=args.type&&args.type!=="all"?[args.type]:["house","apartment"];
  if(args.type&&!["all",...Object.keys(TYPE_LABEL)].includes(args.type))return{error:"type must be all, house, h23, h4 or apartment."};
  const year=args.year!=null?Number(args.year):undefined;
  if(year!==undefined&&(!Number.isInteger(year)||year<meta.years[0]||year>meta.years[1]))return{error:"year must be between "+meta.years[0]+" and "+meta.years[1]+"."+(String(meta.latest_half_year||"").startsWith(year+"-S1")?" For the first half of "+year+", leave year out: the answer then includes it.":"")};
  const prov=provenance(meta),referenceYear=year??meta.years[1];
  const halfPeriod=year===undefined&&/^\d{4}-S[12]$/.test(meta.latest_half_year||"")&&Number(meta.latest_half_year.slice(0,4))>referenceYear?meta.latest_half_year:null;
  if(args.rank_by==="median_price"){
    const r=await rank(P,assets,{within:args.within||"Belgium",type:types[0],order:args.order,limit:args.limit??10,year:referenceYear,min_sales:args.min_sales??MIN_SALES});if(r.error)return r;
    const first=r.ranking[0];
    return {...clean({key_facts:[first?(r.order==="lowest first"?"Lowest":"Highest")+" median price for "+r.type+" in "+r.within+" in "+r.year+": "+first.municipality+", "+eur(first.median_eur)+" ("+salesWord(first.sales)+")"+(r.first_rank_ties>1?"; "+r.first_rank_ties+" municipalities share this rank":"") +".":"No municipality in "+r.within+" had an eligible published median for "+r.year+".",
      ...(r.ranking.length>1?["Next: "+r.ranking.slice(1,10).map(x=>(x.rank??"")+(x.rank?". ":"")+x.municipality+" "+eur(x.median_eur)+" ("+salesWord(x.sales)+")").join("; ")+"."]:[]),
      ...(r.left_out?["Left out: "+r.left_out+"."]:[]),...(r.cutoff_ties_not_shown?[r.cutoff_ties_not_shown+" additional municipalities share the last displayed rank; the result limit cuts the tie."]:[])],...r,...(!args.type||args.type==="all"?{type_selection_note:"Ranking uses all houses (excluding apartments); request apartment for a separate apartment ranking."}:{}),definitions:DEF,provenance:prov}),ranking:r.ranking};
  }
  const names=Array.isArray(args.places)?args.places:args.places?[args.places]:["Belgium"];
  if(names.length>MAX_PLACES)return{error:"At most "+MAX_PLACES+" places in one call; "+names.length+" were given. Split the list, or use rank_by with within for every municipality of a province."};
  if(names.length>DETAIL_PLACES){
    return bulk(P,assets,names,{types,year:referenceYear,prov,meta});
  }
  const out=[],facts=[],annualFacts=[],placeErrors=[],requestedPlaces=[],observationErrors=[],seen=new Map();let annualPublished=0,halfPublished=0,annualExpected=0,halfExpected=0;
  for(const n of names){
    const r=resolvePlace(P,n);if(r.error){const e={requested:String(n),error:r.error,status:"unknown_place"};out.push({place:String(n),error:r.error});placeErrors.push(e);requestedPlaces.push({...e,result_index:out.length-1});continue}
    const identity=r.type+":"+r.key,name=label(P,r),duplicate=seen.has(identity),index=duplicate?seen.get(identity):out.length;
    const nis=r.type==="country"?"01000":r.key;
    requestedPlaces.push(clean({requested:String(n),place:name,type:r.type,nis_code:nis,result_index:index,deduplicated:duplicate,merged_from:r.merged_from,merger_date:r.merged_from?"2025-01-01":undefined,note:r.merged_from?"Former municipality; historical figures use the merged 2025 geography.":r.note}));
    if(duplicate)continue; // aliases and pre-merger names refer to one statistical unit
    seen.set(identity,index);
    annualExpected+=types.length;if(halfPeriod)halfExpected+=types.length;
    const a=await areaFor(P,assets,r);
    if(!a){const error="no real-estate figures for this place";out.push({place:name,type:r.type,nis_code:nis,error});placeErrors.push({requested:String(n),place:name,error,status:"observation_unavailable"});
      for(const t of types){observationErrors.push({result_index:index,place:name,property_type:t,period:String(referenceYear),status:"source observation unavailable"});if(halfPeriod)observationErrors.push({result_index:index,place:name,property_type:t,period:halfPeriod,status:"source observation unavailable"})}continue}
    const by=Object.fromEntries(types.map(t=>[t,figures(a,t,referenceYear)]));
    const half=halfPeriod?Object.fromEntries(types.map(t=>[t,latestHalf(a,t,halfPeriod)])):null;
    for(const [t,f] of Object.entries(by)){if(f.observation_status==="published")annualPublished++;else observationErrors.push(clean({result_index:index,place:name,property_type:t,period:String(referenceYear),status:f.observation_status,reported_sales:f.sales}))}
    for(const [t,f] of Object.entries(half||{})){if(f.observation_status==="published")halfPublished++;else observationErrors.push(clean({result_index:index,place:name,property_type:t,period:halfPeriod,status:f.observation_status,reported_sales:f.sales}))}
    out.push(clean({place:name,type:r.type,nis_code:nis,...(r.note?{note:r.note}:{}),...(r.merged_from?{merged_from:r.merged_from}:{}),
      by_type:Object.fromEntries(Object.entries(by).map(([t,f])=>[TYPE_LABEL[t],f])),
      ...(half?{latest_half_year:Object.fromEntries(Object.entries(half).map(([t,h])=>[TYPE_LABEL[t],h]))}:{})}));
    const priced=Object.entries(by).filter(([,f])=>f.median_eur!=null),unpriced=Object.entries(by).filter(([,f])=>f.median_eur==null);
    const parts=priced.map(([t,f])=>TYPE_LABEL[t]+" "+eur(f.median_eur)+" ("+salesWord(f.sales)+(f.median_change_5y_pct!=null?", "+(f.median_change_5y_pct>=0?"+":"")+f.median_change_5y_pct+" % in 5 years":"")+")");
    if(parts.length)annualFacts.push(name+", median sale price in "+priced[0][1].year+": "+parts.join("; ")+".");
    if(unpriced.length)annualFacts.push(name+", "+referenceYear+": "+unpriced.map(([t,f])=>TYPE_LABEL[t]+": "+unavailableText(f)).join("; ")+".");
    if(half)facts.push(name+", "+half[types[0]].period+" (separate half-year): "+Object.entries(half).map(([t,f])=>TYPE_LABEL[t]+" "+(f.median_eur!=null?eur(f.median_eur)+" ("+salesWord(f.sales)+")":unavailableText(f))).join("; ")+".");
    if(r.merged_from)facts.push(String(n)+" merged into "+name+" on 1 January 2025; the figures are for the merged municipality.");
    const small=priced.filter(([,f])=>f.small_sample).map(([t])=>TYPE_LABEL[t]);
    if(small.length)facts.push(name+": the "+small.join(" and ")+" figure has fewer than "+MIN_SALES+" reported transactions, so treat it as indicative.");
    const smallChange=priced.filter(([,f])=>f.change_small_sample).map(([t])=>TYPE_LABEL[t]);
    if(smallChange.length)facts.push(name+": the five-year change for "+smallChange.join(" and ")+" compares at least one small reported transaction count.");
  }
  const coverage={annual:{reference_year:referenceYear,requested:annualExpected,published:annualPublished,unavailable:annualExpected-annualPublished},...(halfPeriod?{half_year:{reference_period:halfPeriod,requested:halfExpected,published:halfPublished,unavailable:halfExpected-halfPublished}}:{}),unknown_place_requests:placeErrors.filter(e=>e.status==="unknown_place").length,complete:annualPublished===annualExpected&&halfPublished===halfExpected&&!placeErrors.length};
  if(!annualFacts.length&&!facts.length)return{error:out.map(o=>o.error).filter(Boolean).join(" ")||"No figures found.",requested_places:requestedPlaces,observation_coverage:coverage,observation_errors:observationErrors,place_errors:placeErrors};
  const caveat="The middle half of transactions with valid prices lies between the published quartiles. Counts include transactions without valid prices. Prices cover resale, exclude new construction and additional fees, and reflect the mix of homes sold.";
  const duplicates=requestedPlaces.filter(p=>p.deduplicated);
  const ordered=[...(placeErrors.length?["Some requested places could not be answered; see place_errors."]:[]),...annualFacts,...facts,...(duplicates.length?["Some requested names identify the same geography and were deduplicated; see requested_places for the mapping."]:[])];
  const keyFacts=[...ordered.slice(0,9),caveat];
  return clean({key_facts:keyFacts,...(ordered.length>9?{additional_facts:ordered.slice(9),summary_note:"Additional summary facts are listed separately; all detailed observations remain in places."}:{}),reference_year:referenceYear,places:out,requested_places:requestedPlaces,observation_coverage:coverage,...(observationErrors.length?{observation_errors:observationErrors}:{}),...((annualPublished||halfPublished)&&!coverage.complete?{partial_success:true}:{}),...(placeErrors.length?{place_errors:placeErrors}:{}),definitions:DEF,boundaries:meta.boundaries,provenance:prov});
}
const DEF={median_eur:"The median among transactions with valid prices: at least half are at or below it and at least half at or above it.",
  p25_eur:"First quartile of valid sale prices.",p75_eur:"Third quartile of valid sale prices.",
  sales:"Reported transactions of that type in the period (deeds of sale); includes transactions without a valid price. The valid-price denominator is not supplied.",
  price_publication:"Statbel requires at least 16 transactions with valid prices for published price quantiles; the reported count alone cannot establish publication eligibility.",
  market_scope:"Secondary market (resale); new construction is excluded. Prices exclude additional transaction fees.",
  median_change_5y_pct:"Change of the median against five years earlier, nominal (not adjusted for inflation) and also reflecting which homes happened to be sold."};
function provenance(meta){
  return{source:"Statbel, the Belgian statistical office: real estate sales according to the nature of the property in the deed of sale",methodology_url:"https://statbel.fgov.be/en/themes/housing/real-estate",licence:"CC BY 4.0",
    url:"https://statbel.fgov.be/en/open-data/real-estate-sales-according-nature-property-deed-sale-belgium",file:meta.source,period:meta.years.join("-")+(meta.latest_half_year?" (+ "+meta.latest_half_year+")":""),
    tables_built:meta.built,snapshot_built:meta.built,publisher:"Statbel",processed_by:"Vecture BV",read_mode:"reviewed_snapshot",retrieved_on:today(),retrieval_note:"The retrieval date refers to the Belgium Data Desk snapshot, not a new publisher download.",citation:"Statbel, real estate sales statistics; reviewed snapshot built "+(meta.built||"on an unspecified date")+", retrieved from Belgium Data Desk "+today()};
}
