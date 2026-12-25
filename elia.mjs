// electricity_grid: Belgium's electricity system from Elia, the transmission system operator, as an answer for now, for a day in the past
// or for the coming days: consumption (total load), solar and wind production, cross-border flows, the imbalance price, the
// generation mix by fuel and the CO2 intensity.
//
// Source: Elia Open Data (opendata.elia.be, Opendatasoft Explore API v2.1), CC BY 4.0, attribution "Elia Transmission Belgium SA", no key.
//   ods002 total load, near real time (today from 00:00 Brussels time, forecasts up to 4 days)      ods001 the same, history since 2015
//   ods210 solar, near real time (forecasts up to 10 days)   ods209 history since 26 Oct 2026   ods032 history Oct 2020 - 25 Oct 2026
//   ods086 wind, near real time (forecasts up to 6 days)     ods031 history since 2015
//   ods160 physical flow per border, near real time          ods026 history since 2015
//   ods162 imbalance price per quarter-hour, near real time  ods134 history since 22 May 2024
//   ods201 generation by fuel type (to this morning), since 2020        ods192 CO2 intensity per hour (to yesterday), since Oct 2024
//
// What makes the answers true:
// - Every value is the average power (MW) over a quarter-hour that STARTS at `datetime` (UTC). A day's energy is the sum x 0.25 h.
//   Days are Brussels days (23 h, 24 h or 25 h around the clock change).
// - Solar and wind are Elia's estimates for ALL installations (rooftop panels included), upscaled from monitored parks; the total load
//   is "based on a combination of computation, measurements and extrapolation" and includes estimated losses. They are said to be so.
// - Wind has no Belgian total row: offshore (federal) and onshore Flanders and Wallonia, Elia- and DSO-connected, are summed here.
//   Solar has one (region Belgium, connection Total) and only that row is read, so regions are never counted twice.
// - Flows and net position: positive = Belgium exports, negative = imports (Elia's convention, kept and said).
// - The imbalance price settles balance-responsible parties' deviations. It is not what households pay and not the day-ahead market
//   price (EPEX SPOT, which Elia does not publish). A positive system imbalance is a surplus (the price then follows the downward
//   marginal price), a negative one a shortage.
import { getJson, clean, round } from "./lib/tool-kit.mjs";

const BASE="https://opendata.elia.be/api/explore/v2.1/catalog/datasets/";
export const ELIA_HOSTS=Object.freeze(["opendata.elia.be"]);
const TZ="Europe/Brussels",HOUR_MS=36e5,LIVE_TTL=300,PAST_TTL=6*3600;
const FIRST={load:"2015-01-01",wind:"2015-01-01",flows:"2015-01-01",solar:"2020-10-01",mix:"2015-01-01",imbalance:"2024-05-22",co2:"2024-10-01"};
const SOLAR_SPLIT="2026-10-26";   // ods032 up to 25 Oct 2026, ods209 from 26 Oct 2026
const HORIZON={load:7,wind:6,solar:10};   // forecast days ahead (ods001, ods086, ods210)
const BORDER={France:"France",Netherlands:"the Netherlands",Germany:"Germany",Luxembourg:"Luxembourg","United Kingdom":"the United Kingdom",UnitedKingdom:"the United Kingdom"};
// Elia ods026 lists five separate border series in full calendar years
// 2021–2025. Older reporting footprints are not verified here.
// https://opendata.elia.be/explore/dataset/ods026/
const CURRENT_BORDERS=["France","Netherlands","Germany","Luxembourg","United Kingdom"];
const BORDER_COVERAGE_SINCE="2021-01-01";
const FUEL_EN={Nuclear:"nuclear","Natural Gas":"natural gas","Wind Offshore":"offshore wind","Wind Onshore":"onshore wind",Solar:"solar",Water:"hydro (incl. pumped storage)",
  Biofuels:"biofuels","Energy Storage":"energy storage","Other Fossil Fuels":"other fossil fuels",Other:"other"};

// ---------- time ----------
const partsOf=ms=>Object.fromEntries(new Intl.DateTimeFormat("en-CA",{timeZone:TZ,year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hour12:false})
  .formatToParts(new Date(ms)).map(p=>[p.type,p.value]));
export const localDay=ms=>{const p=partsOf(ms);return p.year+"-"+p.month+"-"+p.day};
export const localHM=ms=>{const p=partsOf(ms);return(p.hour==="24"?"00":p.hour)+":"+p.minute};
export const addDays=(d,n)=>new Date(Date.parse(d+"T12:00:00Z")+n*864e5).toISOString().slice(0,10);
/** The UTC instant of 00:00 Brussels time on local date d (UTC+1 in winter, UTC+2 in summer). */
export function dayStartUtc(d){
  for(const h of [1,2]){const ms=Date.parse(d+"T00:00:00Z")-h*HOUR_MS;if(localDay(ms)===d&&localHM(ms)==="00:00")return ms}
  return Date.parse(d+"T00:00:00Z")-HOUR_MS;
}
const iso=ms=>new Date(ms).toISOString().replace(".000Z","Z");
const windowWhere=(from,to)=>'datetime >= "'+iso(from)+'" and datetime < "'+iso(to)+'"';
const dayLabel=d=>new Intl.DateTimeFormat("en-GB",{weekday:"long",day:"numeric",month:"long",year:"numeric",timeZone:"UTC"}).format(new Date(d+"T12:00:00Z"));
const shortDay=d=>new Intl.DateTimeFormat("en-GB",{day:"numeric",month:"short",timeZone:"UTC"}).format(new Date(d+"T12:00:00Z"));

// ---------- numbers ----------
const nf=n=>n==null?null:Math.round(n).toLocaleString("en-US");
const gwh=mwSum=>round(mwSum*0.25/1000,1);   // sum of quarter-hour MW -> GWh
const pctOf=(a,b)=>a==null||!b?null:round(100*a/b,0);
const sumOf=(rows,f)=>rows.reduce((s,r)=>s+(Number.isFinite(r[f])?r[f]:0),0);

// ---------- Elia Explore API ----------
async function ods(client,ds,params,{ttl=LIVE_TTL,records=false}={}){
  const q=new URLSearchParams(Object.entries(params).filter(([,v])=>v!=null&&v!=="").map(([k,v])=>[k,String(v)]));
  const r=await getJson(client,BASE+ds+(records?"/records?":"/exports/json?")+q,{maxBytes:1<<20,ttl});
  const source_request={dataset:ds,[r.error?"request_completed_at_utc":"response_received_at_utc"]:iso(Date.now()),configured_cache_ttl_seconds:ttl};
  if(r.error)return{error:r.error,source_request};
  const rows=records?r.json?.results:r.json;
  if(!Array.isArray(rows))return{error:"Elia Open Data answered without records"+(r.json?.message?": "+String(r.json.message).slice(0,140):""),source_request};
  return{rows,source_request};
}
const byTime=rows=>new Map(rows.map(r=>[r.t,r]));
// Collapse source revisions only when their values agree. Complementary nulls
// are not conflicts; conflicting finite values are withheld independently.
export function reconcilePowerRows(rows,from,to){
  const slots=new Map(),fields=["measured","forecast","lo","hi","capacity","offshore"];let invalid=0,duplicates=0;
  for(const row of rows){
    const t=row.t;if(!Number.isFinite(t)||t<from||t>=to||(t-from)%QUARTER_MS!==0){invalid++;continue}
    let slot=slots.get(t);if(slot)duplicates++;else{slot={t,values:new Map(),conflicts:new Set()};slots.set(t,slot)}
    for(const f of fields){const v=row[f];if(!Number.isFinite(v))continue;if(slot.values.has(f)&&slot.values.get(f)!==v)slot.conflicts.add(f);else slot.values.set(f,v)}
  }
  const conflicts=Object.fromEntries(fields.map(f=>[f,[...slots.values()].filter(s=>s.conflicts.has(f)).length]));
  return {rows:[...slots.values()].sort((a,b)=>a.t-b.t).map(s=>({t:s.t,...Object.fromEntries(fields.map(f=>[f,s.conflicts.has(f)?null:s.values.get(f)??null]))})),integrity:{source_rows:rows.length,distinct_quarter_hours:slots.size,duplicate_rows:duplicates,invalid_or_outside_window_rows:invalid,conflicting_quarter_hours_by_field:conflicts}};
}
// Prefer a genuinely shared completed measurement interval; if none exists,
// show the latest completed load interval with only co-temporal observations.
export function selectCurrentMeasurements(load,solar,wind,from,end){
  const maps=[load,solar,wind].map(rows=>byTime(rows.filter(r=>r.t>=from&&r.t<end&&Number.isFinite(r.measured))));
  const [L,S,W]=maps,ts=[...L.keys()].sort((a,b)=>b-a),common=ts.find(t=>S.has(t)&&W.has(t));
  const t=common??ts[0]??null;
  const latest=m=>m.size?iso(Math.max(...m.keys())):null;
  return {t,lr:L.get(t),sr:S.get(t),wr:W.get(t),evidence:{selection:common!=null?"latest_common_completed_interval":t!=null?"latest_load_interval_partial":"no_completed_load_measurement",latest_load_start_utc:latest(L),latest_solar_start_utc:latest(S),latest_wind_start_utc:latest(W),all_three_co_temporal:common!=null,completed_intervals_end_utc:iso(end)}};
}

/** Load per quarter-hour: measured where there is a measurement, else the most recent forecast (with its 80 % band). */
async function loadSeries(client,from,to,{history}){
  const r=await ods(client,history?"ods001":"ods002",{select:"datetime,"+(history?"totalload":"measured")+",mostrecentforecast,mostrecentconfidence10,mostrecentconfidence90",
    where:windowWhere(from,to),order_by:"datetime"},{ttl:history&&to<=Date.now()?PAST_TTL:LIVE_TTL});
  if(r.error)return r;
  return{...reconcilePowerRows(r.rows.map(x=>({t:Date.parse(x.datetime),measured:x[history?"totalload":"measured"]??null,forecast:x.mostrecentforecast??null,lo:x.mostrecentconfidence10??null,hi:x.mostrecentconfidence90??null})),from,to),dataset:history?"ods001":"ods002",source_request:r.source_request};
}
/** Solar for Belgium as a whole (one row per quarter-hour, never the regions). */
async function solarSeries(client,from,to,day){
  // the near-real-time set starts at 00:00 today (Brussels), so only a window that reaches into today or later reads it
  const live=day>=SOLAR_SPLIT&&to>dayStartUtc(localDay(Date.now())),ds=day<SOLAR_SPLIT?"ods032":live?"ods210":"ods209";
  const field=ds==="ods209"?"measured_upscaled":"measured";
  const where='region = "Belgium"'+(ds==="ods032"?"":' and gridconnectiontype = "Total"')+" and "+windowWhere(from,to);
  let r=await ods(client,ds,{select:"datetime,"+field+",mostrecentforecast,monitoredcapacity",where,order_by:"datetime"},{ttl:live?LIVE_TTL:PAST_TTL});
  // yesterday sits in the history set once the near-real-time window has moved on
  let actualDataset=ds;
  if(!r.error&&!r.rows.length&&ds==="ods210"){actualDataset="ods209";r=await ods(client,"ods209",{select:"datetime,measured_upscaled as measured,mostrecentforecast,monitoredcapacity",where,order_by:"datetime"},{ttl:LIVE_TTL});r.source_request={...r.source_request,fallback_from:"ods210",fallback_reason:"primary_source_returned_no_rows"}}
  if(r.error)return r;
  return{dataset:actualDataset,source_request:r.source_request,...reconcilePowerRows(r.rows.map(x=>({t:Date.parse(x.datetime),measured:x[field]??x.measured??null,forecast:x.mostrecentforecast??null,capacity:x.monitoredcapacity??null})),from,to)};
}
// The current ods031/ods086 reporting identities: one offshore and four
// onshore region × connection components (Elia/DSO). Do not use a partial
// set as a national sum, or assume a missing component has zero production.
// https://opendata.elia.be/explore/dataset/ods086/api/
const WIND_COMPONENTS=["Offshore|Federal|Elia","Onshore|Flanders|Elia","Onshore|Flanders|DSO","Onshore|Wallonia|Elia","Onshore|Wallonia|DSO"];
// Historical ods031 spells the connection Dso; ods086 spells it DSO.
// Canonicalise casing only, retaining the reviewed component identities.
const WIND_KEYS=new Map(WIND_COMPONENTS.map(key=>[key.toLowerCase(),key]));
/** Raw quarter-hour component rows, not server-side sums that hide nulls
 * and duplicate identities. Conflicts invalidate only the affected field. */
export function windRows(rows,from,to,measure){
  const slots=new Map(),fields=[measure,"mostrecentforecast","monitoredcapacity"];
  for(const x of rows){
    const t=Date.parse(x.datetime);
    if(!Number.isFinite(t)||t<from||t>=to||(t-from)%QUARTER_MS!==0)continue;
    const e=slots.get(t)||{t,parts:new Map(),unknown:0};
    slots.set(t,e);
    const rawKey=[x.offshoreonshore,x.region,x.gridconnectiontype].map(v=>String(v??"").trim().toLowerCase()).join("|");
    const key=WIND_KEYS.get(rawKey);
    if(!key){e.unknown++;continue}
    const part=e.parts.get(key)||{values:new Map(),conflicts:new Set()};
    e.parts.set(key,part);
    for(const field of fields){
      const v=x[field];if(!Number.isFinite(v))continue;
      if(part.values.has(field)&&part.values.get(field)!==v)part.conflicts.add(field);
      else if(!part.values.has(field))part.values.set(field,v);
    }
  }
  return [...slots.values()].sort((a,b)=>a.t-b.t).map(e=>{
    const value=(key,field)=>{
      const p=e.parts.get(key);return p&&!p.conflicts.has(field)?p.values.get(field)??null:null;
    };
    const total=field=>{
      const values=WIND_COMPONENTS.map(key=>value(key,field));
      return !e.unknown&&values.every(Number.isFinite)?values.reduce((a,b)=>a+b,0):null;
    };
    const measured=total(measure),forecast=total("mostrecentforecast"),capacity=total("monitoredcapacity");
    return {t:e.t,measured,forecast,capacity,offshore:measured!=null?value(WIND_COMPONENTS[0],measure):null,
      components:Object.fromEntries(WIND_COMPONENTS.map(key=>[key,{measured:value(key,measure),forecast:value(key,"mostrecentforecast")}])) ,unknown_components:e.unknown};
  });
}
export function windCoverage(rows,from,to){
  const d=rows.filter(x=>x.t>=from&&x.t<to),expected=expectedQuarters(from,to);
  return {expected_quarter_hours:expected,expected_components:WIND_COMPONENTS.length,
    complete_measured_quarter_hours:d.filter(x=>Number.isFinite(x.measured)).length,
    complete_forecast_quarter_hours:d.filter(x=>Number.isFinite(x.forecast)).length,
    complete_either_quarter_hours:d.filter(x=>Number.isFinite(best(x))).length,
    unrecognised_component_rows:d.reduce((a,b)=>a+(b.unknown_components||0),0),
    components:WIND_COMPONENTS.map(key=>({component:key,measured_quarter_hours:d.filter(x=>Number.isFinite(x.components?.[key]?.measured)).length,
      forecast_quarter_hours:d.filter(x=>Number.isFinite(x.components?.[key]?.forecast)).length})),
    note:"A national quarter-hour requires all five listed components for the same measure. Forecast may replace an incomplete measured total only as a complete forecast, never a mixture of measured and forecast components. Earlier reporting configurations are not independently established."};
}
async function windSeries(client,from,to,{history}){
  const m=history?"measured":"realtime";
  const r=await ods(client,history?"ods031":"ods086",{select:"datetime,offshoreonshore,region,gridconnectiontype,"+m+",mostrecentforecast,monitoredcapacity",
    where:windowWhere(from,to),order_by:"datetime"},{ttl:history&&to<=Date.now()?PAST_TTL:LIVE_TTL});
  if(r.error)return r;
  return {rows:windRows(r.rows,from,to,m),dataset:history?"ods031":"ods086",source_request:r.source_request};
}
const best=x=>x.measured??x.forecast;
const QUARTER_MS=15*60e3;
// UTC interval identities are unique even during the repeated local DST hour.
// A duplicate cannot stand in for a missing slot; ignore invalid/off-grid rows.
function quarterRows(rows,from,to,time,value){
  const slots=new Map(),conflicts=new Set();
  for(const row of rows){
    const t=time(row),v=value(row);
    if(!Number.isFinite(t)||t<from||t>=to||(t-from)%QUARTER_MS!==0||!Number.isFinite(v))continue;
    if(slots.has(t)&&value(slots.get(t))!==v)conflicts.add(t);
    else if(!slots.has(t))slots.set(t,row);
  }
  for(const t of conflicts)slots.delete(t);
  return [...slots.entries()].sort((a,b)=>a[0]-b[0]).map(([,row])=>row);
}
const expectedQuarters=(from,to)=>(to-from)/QUARTER_MS;
const borderName=v=>Object.hasOwn(BORDER,v)?BORDER[v].replace(/^the /,""):null;
const direction=v=>v>0?"export":v<0?"import":"balanced";
/** Unique UTC timestamp × border; conflicting duplicates invalidate a slot. */
export function borderSlots(rows,from,to){
  const slots=new Map(),conflicts=new Set(),unknown=new Map();
  for(const x of rows){
    const t=Date.parse(x.datetime),v=x.physicalflowatborder;
    if(!Number.isFinite(t)||t<from||t>=to||(t-from)%QUARTER_MS!==0)continue;
    const name=borderName(x.controlarea);
    if(!name){unknown.set(t,(unknown.get(t)||0)+1);continue}
    if(!Number.isFinite(v))continue;
    if(!slots.has(t))slots.set(t,new Map());
    const m=slots.get(t),key=t+"|"+name;
    if(m.has(name)&&m.get(name)!==v)conflicts.add(key);
    else if(!m.has(name))m.set(name,v);
  }
  for(const key of conflicts){const sep=key.indexOf("|");slots.get(Number(key.slice(0,sep)))?.delete(key.slice(sep+1))}
  return {slots,unknown};
}
export function currentBorderStats(rows,from,to){
  const {slots,unknown}=borderSlots(rows,from,to);
  const ts=[...slots.keys()].filter(t=>slots.get(t).size).sort((a,b)=>b-a);
  if(!ts.length)return null;
  const full=t=>CURRENT_BORDERS.every(b=>slots.get(t).has(b))&&!unknown.has(t);
  const t=ts.find(full)??ts[0],m=slots.get(t),complete=full(t);
  const borders=[...m].map(([border,v])=>({border,flow_mw:round(v,0),direction:direction(v)}));
  const net=round([...m.values()].reduce((a,b)=>a+b,0),0);
  return {quarter_hour_start:localHM(t),quarter_hour_start_utc:iso(t),complete,
    expected_borders:CURRENT_BORDERS.length,observed_borders:m.size,missing_borders:CURRENT_BORDERS.filter(b=>!m.has(b)),
    ...(unknown.has(t)?{unrecognised_border_rows:unknown.get(t)}:{}),
    ...(complete?{net_export_mw:net}:{observed_net_flow_mw:net}),borders};
}
export function dailyBorderStats(rows,from,to,day){
  const {slots,unknown}=borderSlots(rows,from,to),expected=expectedQuarters(from,to);
  const observed=new Set([...slots.values()].flatMap(m=>[...m.keys()]));
  if(!observed.size)return null;
  const expectedKnown=day>=BORDER_COVERAGE_SINCE;
  const names=expectedKnown?CURRENT_BORDERS:[...observed].sort();
  const borders=names.map(border=>{
    const values=[...slots.values()].filter(m=>m.has(border)).map(m=>m.get(border));
    const sum=values.reduce((a,b)=>a+b,0)*0.25/1000;
    return {border,quarter_hours:values.length,expected_quarter_hours:expected,complete:values.length===expected,
      ...(values.length?{net_flow_gwh:round(sum,1),direction:direction(sum)}:{}),sum};
  });
  const complete=expectedKnown&&borders.every(b=>b.complete)&&!unknown.size;
  const net=round(borders.reduce((a,b)=>a+b.sum,0),1);
  return {complete,expected_border_set_known:expectedKnown,expected_quarter_hours:expected,
    ...(expectedKnown?{expected_borders:names.length}:{}),observed_borders:observed.size,
    ...(unknown.size?{unrecognised_border_rows:[...unknown.values()].reduce((a,b)=>a+b,0)}:{}),
    ...(complete?{net_export_gwh:net}:{observed_net_flow_gwh:net}),
    borders:borders.map(({sum,...b})=>b),
    ...(!expectedKnown?{coverage_note:"Before 2021 the archive's expected reporting footprint is not established here; only observed borders are shown."}:{}),
    ...(!complete?{note:"Observed sums are not a complete national net position; missing observations are not zero."}:{})};
}

/** One Brussels day from a series: energy, peak, and how much of it is measured rather than forecast. */
function daySummary(rows,from,to){
  const d=quarterRows(rows,from,to,x=>x.t,best),expected=expectedQuarters(from,to);
  if(!d.length)return null;
  const peak=d.reduce((a,b)=>best(b)>best(a)?b:a);
  const measured=d.filter(x=>x.measured!=null);
  return{gwh:gwh(sumOf(d.map(x=>({v:best(x)})),"v")),peak_mw:round(best(peak),0),peak_time:localHM(peak.t),peak_time_utc:iso(peak.t),peak_range_mw:peak.measured==null&&Number.isFinite(peak.lo)&&Number.isFinite(peak.hi)&&peak.lo<=peak.forecast&&peak.forecast<=peak.hi?[round(peak.lo,0),round(peak.hi,0)]:null,
    quarter_hours:d.length,expected_quarter_hours:expected,measured_quarter_hours:measured.length,forecast_quarter_hours:d.length-measured.length,measured_until:measured.length?localHM(measured.at(-1).t+QUARTER_MS):null,measured_until_utc:measured.length?iso(measured.at(-1).t+QUARTER_MS):null,complete:d.length===expected};
}

// The same two-local-day query window is used by today's tomorrow panel and
// an explicit D+1 request. This aligns endpoint, forecast field and edge
// cache key; subsequent publisher refreshes can still change either answer.
const tomorrowWindow=today=>[dayStartUtc(today),dayStartUtc(addDays(today,2))];
const forecastOnly=rows=>(rows||[]).map(x=>({...x,measured:null,offshore:null}));
function forecastEvidence(sources,summaries,{from,to,ahead=null}){
  return {
    selection:"mostrecentforecast",
    query_window_start_utc:iso(from),
    query_window_end_exclusive_utc:iso(to),
    issue_time_status:"not_available_in_selected_fields",
    cache_age_status:"not_observed",
    note:"Response receipt timestamps describe when the connector received the source response, not the forecast issue time or upstream refresh. Cache TTL is configured, not the age of the data. A later call can see a different forecast vintage.",
    series:Object.fromEntries(Object.entries(sources).map(([k,r])=>{
      const v=summaries[k],outside=ahead!=null&&ahead>HORIZON[k];
      return [k,{status:outside?"beyond_horizon":r.error?"source_error":!v?"no_forecast_observations":v.complete?"complete":"partial",
        horizon_days:HORIZON[k],...(outside?{}:r.source_request||{}),...(r.error?{error:r.error}:{}),
        ...(v?{returned_quarter_hours:v.quarter_hours,expected_quarter_hours:v.expected_quarter_hours,forecast_quarter_hours:v.forecast_quarter_hours}:{}),
      }];
    }))
  };
}

// ---------- the answer ----------
const DATE_WORDS={today:0,vandaag:0,"aujourd'hui":0,aujourdhui:0,heute:0,tomorrow:1,morgen:1,demain:1,yesterday:-1,gisteren:-1,hier:-1,gestern:-1};
function parseDate(raw,today){
  if(raw==null||String(raw).trim()==="")return{date:today};
  const s=String(raw).trim().toLowerCase();
  if(Object.hasOwn(DATE_WORDS,s))return{date:addDays(today,DATE_WORDS[s])};
  if(!/^\d{4}-\d{2}-\d{2}$/.test(s)||Number.isNaN(Date.parse(s+"T12:00:00Z"))||new Date(s+"T12:00:00Z").toISOString().slice(0,10)!==s)
    return{error:"date: give a day as YYYY-MM-DD (e.g. '2026-11-15'), or 'today', 'tomorrow' or 'yesterday'."};
  if(s<FIRST.load)return{error:"date: Elia's open data starts on 1 January 2015; "+s+" is earlier."};
  if(s>addDays(today,HORIZON.solar))return{error:"date: Elia forecasts at most "+HORIZON.solar+" days ahead (solar; load "+HORIZON.load+", wind "+HORIZON.wind+"), so up to "+addDays(today,HORIZON.solar)+"."};
  return{date:s};
}

export async function electricityGrid(client,args){
  const now=Date.now(),today=localDay(now),p=parseDate(args?.date,today);
  if(p.error)return{error:p.error};
  const day=p.date;
  if(day===today)return todayAnswer(client,today,now);
  if(day<today)return pastAnswer(client,day,today);
  return futureAnswer(client,day,today);
}

const PROV_BASE={source:"Elia Transmission Belgium SA, Elia Open Data",licence:"CC BY 4.0",url:"https://opendata.elia.be",
  terms:"https://opendata.elia.be/pages/licence/"};
const provenance=(datasets,on)=>({...PROV_BASE,datasets,citation:"Elia Transmission Belgium SA, Elia Open Data ("+datasets.join(", ")+"), CC BY 4.0, consulted on "+on+"."});
const DEFINITIONS={
  load:"Total load: all electricity taken from the Elia grid and the distribution grids connected to it, including estimated losses; Elia computes it from measurements and extrapolation.",
  solar_wind:"Solar and wind are Elia's estimates for all installations in Belgium (rooftop panels and small turbines included), upscaled from monitored parks.",
  flows:"Physical flow at each border: positive means Belgium exports, negative means it imports.",
  imbalance_price:"The imbalance price (EUR/MWh, per quarter-hour) settles the deviations of balance-responsible parties. It is not a household tariff and not the day-ahead market price (EPEX SPOT), which Elia does not publish.",
  system_imbalance:"System imbalance: positive is a surplus in the Belgian control area, negative a shortage.",
  co2_intensity:"CO2 intensity in g CO2-equivalent per kWh: production-based for electricity generated in Belgium, consumption-based for electricity used in Belgium (imports counted)."
};

/** Yesterday's (or a past day's) mix by fuel, CO2, imbalance and flows: the parts shared by "today" and "a past day". */
// ods201 archive facets: 2020/2024 = 386496 rows (11 × 35136),
// 2022/2023 = 385440 (11 × 35040), 2025 = 420480 (12 × 35040).
// Live 2024-12-31 and 2025-01-01 confirm the Energy Storage transition.
// https://opendata.elia.be/explore/dataset/ods201/export/?flg=fr-fr
// This is evidence of publication identities, NOT of national installed
// capacity, physical generation scope or the meaning of null measurements.
const MIX_COMPONENTS=Object.freeze({
  "Nuclear":"Nuclear","Fossil Gas":"Natural Gas","Fossil Oil":"Other Fossil Fuels",
  "Biomass":"Biofuels","Hydro Run-of-river and poundage":"Water","Hydro Pumped Storage":"Water",
  "Solar":"Solar","Wind Offshore":"Wind Offshore","Wind Onshore":"Wind Onshore",
  "Other":"Other","Waste":"Other","Energy Storage":"Energy Storage"
});
/** Validate raw quarter-hour × ENTSO-E fuel, not merely a publication-fuel
 * sum: Water and Other each have two distinct constituent series.
 * Nulls are not zeros and a duplicate cannot replace a missing identity. */
export function generationMixStats(rows,from,to){
  const expected=expectedQuarters(from,to),day=localDay(from),keys=Object.keys(MIX_COMPONENTS);
  const knownEra=day>="2020-01-01",storageExpected=day>="2025-01-01";
  const expectedKeys=keys.filter(k=>!knownEra||storageExpected||k!=="Energy Storage");
  const expectedSet=new Set(expectedKeys);
  const slots=new Map(keys.map(k=>[k,new Map()])),conflicts=new Map(keys.map(k=>[k,new Set()]));
  const present=new Map(keys.map(k=>[k,new Set()]));
  let unknown=0,invalid=0,unexpected=0;
  for(const x of rows){
    const t=Date.parse(x.datetime),key=x.fueltypeentsoe;
    if(!Number.isFinite(t)||t<from||t>=to||(t-from)%QUARTER_MS!==0){invalid++;continue}
    if(x.resolutioncode!=="PT15M"||!Object.hasOwn(MIX_COMPONENTS,key)||MIX_COMPONENTS[key]!==x.fueltypepublication){unknown++;continue}
    if(!expectedSet.has(key))unexpected++;
    const m=slots.get(key),v=x.generatedpower;
    present.get(key).add(t);
    if(!Number.isFinite(v))continue;
    if(m.has(t)&&m.get(t)!==v)conflicts.get(key).add(t);
    else if(!m.has(t))m.set(t,v);
  }
  for(const key of keys)for(const t of conflicts.get(key))slots.get(key).delete(t);
  const components=keys.map(key=>{
    const m=slots.get(key),sum=[...m.values()].reduce((a,b)=>a+b,0);
    const required=expectedSet.has(key),reported=present.get(key).size,conflicting=conflicts.get(key).size;
    return {entsoe_fuel_type:key,elia_fuel_type:MIX_COMPONENTS[key],quarter_hours:m.size,reported_quarter_hours:reported,
      expected_for_era:required,expected_quarter_hours:required?expected:0,
      missing_row_quarter_hours:required?expected-reported:0,null_or_non_numeric_quarter_hours:reported-m.size-conflicting,
      conflicting_quarter_hours:conflicting,complete:required?m.size===expected:null,
      ...(!required?{coverage_status:reported?"unexpected_for_reviewed_era":"not_published_in_reviewed_era"}:{}),
      ...(m.size?{observed_gwh:gwh(sum)}:{}),sum};
  });
  const coverage=Object.keys(FUEL_EN).map(fuel=>{
    const cs=components.filter(c=>c.elia_fuel_type===fuel),sets=cs.map(c=>slots.get(c.entsoe_fuel_type));
    const joint=[...sets[0].keys()].filter(t=>sets.every(m=>m.has(t))).length;
    const sum=cs.reduce((a,b)=>a+b.sum,0),observations=cs.reduce((a,b)=>a+b.quarter_hours,0);
    const required=cs.every(c=>c.expected_for_era),complete=required&&joint===expected;
    return {elia_fuel_type:fuel,quarter_hours:joint,expected_for_era:required,expected_quarter_hours:required?expected:0,
      complete:required?complete:null,...(!required?{coverage_status:observations?"unexpected_for_reviewed_era":"not_published_in_reviewed_era"}:{}),
      ...(observations?{observed_gwh:gwh(sum)}:{}),...(complete?{daily_gwh:gwh(sum)}:{}),sum,observations};
  });
  const observed=coverage.filter(x=>x.observations);
  if(!observed.length&&!rows.length)return {none:true};
  const total=observed.reduce((a,b)=>a+b.sum,0),complete=knownEra&&components.filter(c=>c.expected_for_era).every(c=>c.complete)&&!unknown&&!invalid&&!unexpected;
  const expectedSlots=expectedKeys.length*expected,validSlots=components.filter(c=>c.expected_for_era).reduce((a,c)=>a+c.quarter_hours,0);
  const reportedSlots=components.filter(c=>c.expected_for_era).reduce((a,c)=>a+c.reported_quarter_hours,0);
  const joint=[...slots.get(expectedKeys[0]).keys()].filter(t=>expectedKeys.every(k=>slots.get(k).has(t))).length;
  const nonnegativeObserved=observed.length>0&&total>0&&keys.every(k=>[...slots.get(k).values()].every(v=>v>=0));
  const shares=complete&&total>0&&observed.every(x=>x.sum>=0);
  const observedShares=!complete&&nonnegativeObserved&&!unknown&&!invalid&&!unexpected&&knownEra;
  const completeFuels=coverage.filter(x=>x.complete),completeFuelTotal=completeFuels.reduce((a,x)=>a+x.sum,0);
  const subset=!complete&&knownEra&&!unknown&&!invalid&&!unexpected&&completeFuelTotal>0&&completeFuels.every(x=>x.sum>=0)?{denominator_gwh:gwh(completeFuelTotal),excluded_fuels:coverage.filter(x=>!x.complete).map(x=>FUEL_EN[x.elia_fuel_type]),by_fuel:completeFuels.map(x=>({fuel:FUEL_EN[x.elia_fuel_type],daily_gwh:x.daily_gwh,share_pct:round(100*x.sum/completeFuelTotal,1)})),note:"Shares of complete-coverage fuels only, not the national generation mix."}:null;
  return {interval_coverage_complete:complete,...(subset?{complete_fuel_subset:subset}:{}),expected_quarter_hours:expected,expected_entsoe_components:expectedKeys.length,...(!complete?{missing_energy_upper_bound:{status:"unavailable",reason:"No verified component-specific maximum generation capacity for these missing intervals."}}:{}),
    reporting_era:!knownEra?"unverified_before_2020":storageExpected?"2025_onward":"2020_2024",
    reporting_footprint_verified:knownEra,expected_component_slots:expectedSlots,reported_component_slots:reportedSlots,
    valid_component_slots:validSlots,complete_component_quarter_hours:joint,
    unrecognised_or_wrong_resolution_rows:unknown,invalid_timestamp_rows:invalid,unexpected_era_rows:unexpected,
    ...(observed.length?{observed_gwh:gwh(total)}:{}),...(complete?{total_gwh:gwh(total)}:{}),
    fuel_coverage:coverage.map(({sum,observations,...x})=>x),
    component_coverage:components.map(({sum,...x})=>x),
    by_fuel:observed.filter(x=>x.sum!==0).sort((a,b)=>b.sum-a.sum).map(x=>({fuel:FUEL_EN[x.elia_fuel_type],elia_fuel_type:x.elia_fuel_type,gwh:x.observed_gwh,complete:x.complete,...(x.complete?{daily_gwh:x.daily_gwh}:{}),
      ...(shares?{share_pct:round(100*x.sum/total,1)}:observedShares?{observed_share_pct:round(100*x.sum/total,1)}:{})})),
    note:"Observed energy sums include available component intervals only. Null or missing values are not zero. A fuel with complete coverage can have a daily_gwh even when the overall mix is incomplete. Full-day total and shares require the reviewed reporting-era footprint and valid quarter-hours. Partial observed_share_pct uses only valid observed energy as denominator, not the full day. Missing values may not be nonnegative; an observed sum is not asserted to be a lower bound. Before 2025 Energy Storage is not expected in this publication, which does not establish zero physical storage generation. Physical energy accounting is not independently validated."};
}
async function mixOf(client,from,to){
  const r=await ods(client,"ods201",{select:"datetime,resolutioncode,fueltypeentsoe,fueltypepublication,generatedpower",where:windowWhere(from,to),order_by:"datetime"},{ttl:PAST_TTL});
  if(r.error)return r;
  return generationMixStats(r.rows,from,to);
}
/**
 * The first day Elia's generation-by-fuel dataset (ods201) holds now. Elia changes what it keeps: on 2026-11-18 it held only data from
 * 2026-10-05, though it once went back to 2020. Asked rather than assumed, so a missing mix is explained with the real start date.
 */
async function mixStart(client){
  const r=await ods(client,"ods201",{select:"min(datetime) as first"},{ttl:PAST_TTL,records:true});
  const v=r.rows?.[0]?.first;
  return v?String(v).slice(0,10):null;
}
/** Distinct UTC hours, independently for each CO2 measure. Conflicting
 * duplicate values are not observations; one measure cannot fill the other. */
export function co2Stats(rows,from,to){
  const expected=Math.round((to-from)/HOUR_MS);
  const rejected={production:0,consumption:0};
  const collect=field=>{
    const slots=new Map(),conflicts=new Set(),nonpositive=new Set();
    for(const row of rows){
      const t=Date.parse(row.datetime),v=row[field];
      if(!Number.isFinite(t)||t<from||t>=to||(t-from)%HOUR_MS!==0||!Number.isFinite(v))continue;
      if(v<=0){nonpositive.add(t);continue;}
      if(slots.has(t)&&slots.get(t)!==v)conflicts.add(t);
      else if(!slots.has(t))slots.set(t,v);
    }
    for(const t of conflicts)slots.delete(t);
    rejected[field]=nonpositive.size;
    return slots;
  };
  const p=collect("production"),c=collect("consumption"),union=new Set([...p.keys(),...c.keys()]);
  if(!union.size)return{none:true,...(rejected.production||rejected.consumption?{nonpositive_hours_rejected:rejected}:{})};
  const avg=m=>m.size?round([...m.values()].reduce((a,b)=>a+b,0)/m.size,0):null;
  const chronological=[...c].sort((a,b)=>a[0]-b[0]);
  const extremes=chronological.length?(()=>{
    const lo=chronological.reduce((a,b)=>b[1]<a[1]?b:a),hi=chronological.reduce((a,b)=>b[1]>a[1]?b:a);
    const view=([t,v])=>({start:localHM(t),start_utc:iso(t),consumption_based_g_per_kwh:round(v,0)});
    return {cleanest_hour:view(lo),dirtiest_hour:view(hi)};
  })():{};
  return{hours:union.size,hours_in_day:expected,nonpositive_hours_rejected:rejected,production_hours:p.size,consumption_hours:c.size,
    complete:p.size===expected&&c.size===expected,production_based_g_per_kwh:avg(p),consumption_based_g_per_kwh:avg(c),
    ...extremes,note:"Unweighted averages of distinct valid UTC hours, separately for each measure. Nonpositive source readings are excluded as suspect, not interpreted as clean electricity. Missing or conflicting observations are not zero; extremes are over observed consumption-based values only."};
}
async function co2Of(client,from,to){
  const r=await ods(client,"ods192",{select:"datetime,production,consumption",where:windowWhere(from,to),order_by:"datetime"},{ttl:PAST_TTL});
  if(r.error)return r;
  return co2Stats(r.rows,from,to);
}
export function reconcileImbalanceRows(rows,from,to){
  const slots=new Map();let invalid=0,duplicates=0;
  for(const row of rows){const t=Date.parse(row.datetime);if(!Number.isFinite(t)||t<from||t>=to||(t-from)%QUARTER_MS!==0){invalid++;continue}
    let slot=slots.get(t);if(slot)duplicates++;else{slot={t,prices:new Set(),qualities:new Set(),balances:new Set()};slots.set(t,slot)}
    if(Number.isFinite(row.imbalanceprice))slot.prices.add(row.imbalanceprice);
    if(typeof row.qualitystatus==="string"&&row.qualitystatus.trim())slot.qualities.add(row.qualitystatus);
    if(Number.isFinite(row.systemimbalance))slot.balances.add(row.systemimbalance);
  }
  const all=[...slots.values()].sort((a,b)=>a.t-b.t),v=all.filter(s=>s.prices.size===1).map(s=>({datetime:iso(s.t),imbalanceprice:[...s.prices][0],qualitystatus:s.qualities.size>1?"conflicting_source_status":[...s.qualities][0]??null,systemimbalance:s.balances.size===1?[...s.balances][0]:null}));
  return {rows:v,integrity:{source_rows:rows.length,duplicate_rows:duplicates,invalid_or_outside_window_rows:invalid,conflicting_price_quarter_hours:all.filter(s=>s.prices.size>1).length,conflicting_quality_quarter_hours:all.filter(s=>s.qualities.size>1).length,conflicting_system_imbalance_quarter_hours:all.filter(s=>s.balances.size>1).length}};
}
function imbalanceStats(reconciled,from,to){
  const v=reconciled.rows,expected=expectedQuarters(from,to);
  if(!v.length)return null;
  const prices=v.map(x=>x.imbalanceprice),lo=v.reduce((a,b)=>b.imbalanceprice<a.imbalanceprice?b:a),hi=v.reduce((a,b)=>b.imbalanceprice>a.imbalanceprice?b:a);
  // An extreme settlement price can be genuine. Preserve source values and
  // report a transparent diagnostic threshold separately from Elia's status.
  const extremeThreshold=1000;
  const point=x=>({eur_mwh:round(x.imbalanceprice,1),start:localHM(Date.parse(x.datetime)),start_utc:iso(Date.parse(x.datetime)),source_quality:x.qualitystatus??null,extreme_price:Math.abs(x.imbalanceprice)>=extremeThreshold});
  const extreme=v.filter(x=>Math.abs(x.imbalanceprice)>=extremeThreshold);
  const qualityCounts=Object.create(null),qualitySums=Object.create(null);
  for(const x of v){const k=x.qualitystatus??"not_supplied";qualityCounts[k]=(qualityCounts[k]||0)+1;qualitySums[k]=(qualitySums[k]||0)+x.imbalanceprice}
  const qualityGroups=Object.entries(qualityCounts).map(([source_quality,quarter_hours])=>({source_quality,quarter_hours,average_eur_mwh:round(qualitySums[source_quality]/quarter_hours,1)}));
  return{quarter_hours:v.length,expected_quarter_hours:expected,complete:v.length===expected,observation_integrity:reconciled.integrity,average_eur_mwh:round(prices.reduce((a,b)=>a+b,0)/v.length,1),lowest:point(lo),
    highest:point(hi),negative_quarter_hours:v.filter(x=>x.imbalanceprice<0).length,source_quality_counts:qualityCounts,source_quality_groups:qualityGroups,
    average_quality_note:"Unfiltered mean of reported intervals, not a validated settlement price or household tariff. Source-quality groups describe the same observations, not alternative official daily means.",
    extreme_price_threshold_abs_eur_mwh:extremeThreshold,extreme_price_count:extreme.length,
    ...(extreme.length?{extreme_prices:extreme.map(point),quality_note:"Extreme price is a diagnostic flag, not proof of error. Published values are retained in the unfiltered average; check Elia's source quality flag."}:{})};
}
const eur=v=>(v<0?"-€":"€")+nf(Math.abs(v));
function mixFact(label,mix){
  const top=mix.by_fuel.slice(0,5).map(f=>f.fuel+" "+f.gwh+" GWh"+(!f.complete?" (partial)":"")+(f.share_pct!=null?" ("+Math.round(f.share_pct)+" %)":f.observed_share_pct!=null?" ("+f.observed_share_pct+" % of observed energy)":"")).join(", ");
  if(!mix.interval_coverage_complete){
    const missing=mix.fuel_coverage.filter(x=>x.expected_for_era&&!x.complete).map(x=>x.elia_fuel_type+" "+x.quarter_hours+"/"+x.expected_quarter_hours);
    return "Incomplete generation by fuel "+label+": "+(mix.observed_gwh!=null?mix.observed_gwh+" GWh in available observations":"no valid component observations")+"; full-day total and shares withheld; observed shares (if shown) are not full-day shares. Incomplete fuel coverage: "+(missing.join(", ")||"unverified reporting footprint or unrecognised/invalid rows")+(top?"; observed: "+top:"")+".";
  }
  return "Elia generation by fuel "+label+": "+mix.total_gwh+" GWh"+(top?", of which "+top:"")+" (complete reviewed component intervals; physical balance with load not independently verified).";
}
/** Diagnostic only: a residual between independently sourced accounting
 * measures is not proof of missing generation, losses or storage. */
export function energyReconciliation(load,flows,mix){
  if(!load?.complete||!flows?.complete||!mix?.interval_coverage_complete||![load.gwh,flows.net_export_gwh,mix.total_gwh].every(Number.isFinite))
    return {available:false,reason:"Complete same-day load, border and generation coverage is required; incomplete observations cannot establish an energy balance."};
  const netImports=-flows.net_export_gwh;
  return {available:true,load_gwh:load.gwh,generation_gwh:mix.total_gwh,net_import_gwh:netImports,
    load_minus_generation_and_net_imports_gwh:round(load.gwh-mix.total_gwh-netImports,1),
    note:"Diagnostic difference of rounded source totals; different scope, storage accounting, measurement and loss definitions may explain discrepancies. Do not interpret it as missing generation or physical losses."};
}
function co2Fact(label,co2){
  const expected=co2.hours_in_day,parts=[];
  const measure=(count,value,description)=>count?value+" g CO2eq/kWh for "+description+" ("+count+" of "+expected+" hours)":"no "+description+" observations (0 of "+expected+" hours)";
  parts.push(measure(co2.production_hours,co2.production_based_g_per_kwh,"electricity produced in Belgium"));
  parts.push(measure(co2.consumption_hours,co2.consumption_based_g_per_kwh,"electricity consumed in Belgium (imports counted)"));
  const extreme=co2.cleanest_hour?"; cleanest observed consumption hour from "+co2.cleanest_hour.start+" ("+co2.cleanest_hour.consumption_based_g_per_kwh+" g)":"";
  return"CO2 intensity "+label+" (Elia, unweighted hourly averages"+(co2.complete?"":", incomplete coverage")+"): "+parts.join("; ")+extreme+".";
}
function flowsFact(prefix,borders,net,unit,past=false){
  const is=past?"was":"is";
  const parts=borders.filter(b=>Math.abs(b.v)>=(unit==="MW"?1:0.05)).sort((a,b)=>Math.abs(b.v)-Math.abs(a.v))
    .map(b=>(b.v>0?"exporting to ":"importing from ")+b.name+" "+(unit==="MW"?nf(Math.abs(b.v))+" MW":round(Math.abs(b.v),1)+" GWh"));
  const n=unit==="MW"?nf(Math.abs(net))+" MW":round(Math.abs(net),1)+" GWh";
  return prefix+(net>0?"Belgium "+is+" a net exporter, "+n:net<0?"Belgium "+is+" a net importer, "+n:"Belgium's imports and exports "+(past?"were":"are")+" balanced")+(parts.length?" ("+parts.join(", ")+")":"")+".";
}
const CAVEAT="Elia's figures for solar and wind cover all installations (rooftop panels included) and are estimates upscaled from monitored parks; the total load includes estimated grid losses.";
const NO_DAY_AHEAD="Elia's open data has no day-ahead electricity market price (EPEX SPOT); the imbalance price is a settlement price for balance-responsible parties, not what households pay.";

async function todayAnswer(client,today,now){
  const t0=dayStartUtc(today),t1=dayStartUtc(addDays(today,1)),t2=dayStartUtc(addDays(today,2)),yesterday=addDays(today,-1),y0=dayStartUtc(yesterday);
  const [load,solar,wind,flows,imb,mix,co2]=await Promise.all([
    loadSeries(client,t0,t2,{history:false}),solarSeries(client,t0,t2,today),windSeries(client,t0,t2,{history:false}),
    ods(client,"ods160",{select:"datetime,controlarea,physicalflowatborder",order_by:"datetime desc",limit:"25"},{records:true}),
    ods(client,"ods162",{select:"datetime,qualitystatus,systemimbalance,imbalanceprice",where:windowWhere(t0,t1),order_by:"datetime"}),
    mixOf(client,y0,t0),co2Of(client,y0,t0)]);
  if(load.error&&solar.error&&wind.error)return{error:"Elia Open Data did not answer ("+load.error+"); try again in a minute."};
  const facts=[],out={mode:"today",date:today,timezone:TZ};
  const failed=[load.error&&"load",solar.error&&"solar",wind.error&&"wind",flows.error&&"cross-border flows",imb.error&&"imbalance prices",mix.error&&"generation mix",co2.error&&"CO2 intensity"].filter(Boolean);
  // now: the latest quarter-hour that has load, solar and wind measured, so the shares compare like with like
  const flowEnd=Math.min(t1,Math.floor(now/QUARTER_MS)*QUARTER_MS);
  const completedOnly=rows=>(rows||[]).map(r=>r.t<flowEnd?r:{...r,measured:null,offshore:null});
  const L=completedOnly(load.rows),S=completedOnly(solar.rows),W=completedOnly(wind.rows);
  const selection=selectCurrentMeasurements(L,S,W,t0,flowEnd);
  out.measurement_selection=selection.evidence;
  out.power_observation_integrity={load:load.integrity,solar:solar.integrity};
  if(selection.t!=null){
    const {t,lr,sr,wr}=selection;
    const lm=lr?.measured,sm=sr?.measured??null,wm=wr?.measured??null;
    out.now=clean({quarter_hour_start:localHM(t),quarter_hour_start_utc:iso(t),load_mw:round(lm,0),solar_mw:round(sm,0),wind_mw:round(wm,0),offshore_wind_mw:round(wr?.offshore,0),
      onshore_wind_mw:wm!=null&&wr?.offshore!=null?round(wm-wr.offshore,0):null,solar_and_wind_share_of_load_pct:lm&&sm!=null&&wm!=null?pctOf(sm+wm,lm):null,
      solar_capacity_mw:round(sr?.capacity,0),wind_capacity_mw:round(wr?.capacity,0)});
    let f="Belgian electricity system at "+localHM(t)+" Brussels time today ("+shortDay(today)+", quarter-hour average): consumption (total load) "+nf(lm)+" MW";
    if(sm!=null&&wm!=null)f+="; solar "+nf(sm)+" MW and wind "+nf(wm)+" MW"+(wr?.offshore!=null?" ("+nf(wr.offshore)+" offshore)":"")+", together "+pctOf(sm+wm,lm)+" % of the load";
    facts.push(f+".");
    if(sm==null||wm==null)facts.push("No common completed measurement interval for all three series was established; only measurements at the selected load interval are shown, and the renewable share is withheld.");
  }else facts.push("No valid completed load measurement was returned for today. Solar or wind observations may still be available; see the individual daily series.");
  const borderNow=currentBorderStats(flows.rows||[],t0,flowEnd);
  if(borderNow){
    out.cross_border=borderNow;
    if(borderNow.complete)facts.push(flowsFact("Cross-border flows at "+borderNow.quarter_hour_start+": ",borderNow.borders.map(b=>({name:BORDER[b.border]||b.border,v:b.flow_mw})),borderNow.net_export_mw,"MW"));
    else facts.push("Incomplete cross-border flows at "+borderNow.quarter_hour_start+": "+borderNow.observed_borders+" of "+borderNow.expected_borders+" expected borders observed; national net position unavailable.");
  }else if(!flows.error)facts.push("No valid completed cross-border quarter-hour was returned for today.");
  // today and tomorrow
  const td=clean({load:daySummary(L,t0,t1),solar:daySummary(S,t0,t1),wind:daySummary(W,t0,t1)}),tm=clean({load:daySummary(forecastOnly(load.rows),t1,t2),solar:daySummary(forecastOnly(solar.rows),t1,t2),wind:daySummary(forecastOnly(wind.rows),t1,t2)});
  out.today=td;out.tomorrow=tm;
  out.forecast_provenance=forecastEvidence({load,solar,wind},tm,{from:t0,to:t2,ahead:1});
  if(!wind.error)out.wind_component_coverage={today:windCoverage(W,t0,t1),tomorrow:windCoverage(W,t1,t2)};
  if(td.load){
    const share=td.load.complete&&td.solar?.complete&&td.wind?.complete?pctOf(td.solar.gwh+td.wind.gwh,td.load.gwh):null;
    facts.push("Today as a whole (measured until "+(td.load.measured_until||"now")+", then Elia's forecast): peak load about "+nf(td.load.peak_mw)+" MW at "+td.load.peak_time+", consumption about "+
      td.load.gwh+" GWh"+(td.solar&&td.wind?"; solar about "+td.solar.gwh+" GWh and wind "+td.wind.gwh+" GWh"+(share!=null?", together "+share+" % of it":""):"")+".");
  }
  if(tm.load||tm.solar||tm.wind){
    const L2=tm.load;
    facts.push("Tomorrow ("+dayLabel(addDays(today,1)).replace(/ \d{4}$/,"")+", Elia's forecast): "+[L2&&"peak load "+nf(L2.peak_mw)+" MW around "+L2.peak_time+(L2.peak_range_mw?" (80 % range "+nf(L2.peak_range_mw[0])+"–"+nf(L2.peak_range_mw[1])+" MW)":""),
      tm.solar&&"solar "+tm.solar.gwh+" GWh",tm.wind&&"wind "+tm.wind.gwh+" GWh"].filter(Boolean).join(", ")+".");
  }
  const incompleteToday=[["today",td],["tomorrow",tm]].flatMap(([label,day])=>["load","solar","wind"].filter(k=>!day[k]?.complete).map(k=>label+" "+k+" "+(day[k]?.quarter_hours??0)+"/"+expectedQuarters(label==="today"?t0:t1,label==="today"?t1:t2)));
  if(incompleteToday.length)facts.push("Partial energy coverage: "+incompleteToday.join(", ")+" quarter-hours; reported energies are sums over available intervals, not full-day totals.");
  // imbalance price
  let imbalanceComplete=false;
  if(imb.rows?.length){
    const end=Math.min(t1,Math.floor(now/QUARTER_MS)*QUARTER_MS);
    const reconciled=reconcileImbalanceRows(imb.rows,t0,end),last=reconciled.rows.at(-1),st=imbalanceStats(reconciled,t0,end);
    out.imbalance_observation_integrity=reconciled.integrity;imbalanceComplete=!!st?.complete;
    if(last){
      const s=Number.isFinite(last.systemimbalance)?last.systemimbalance:null,t=Date.parse(last.datetime);
      out.imbalance=clean({last_quarter_hour:clean({start:localHM(t),start_utc:iso(t),price_eur_mwh:round(last.imbalanceprice,2),system_imbalance_mw:round(s,0),
        state:s==null?"not_reported":s>0?"surplus":s<0?"shortage":"balanced",quality:last.qualitystatus}),today_so_far:st});
      facts.push("Imbalance price for "+localHM(t)+"–"+localHM(t+15*60e3)+": "+eur(last.imbalanceprice)+"/MWh (system "+(s==null?"imbalance not reported":s>0?"in surplus by "+nf(s)+" MW":s<0?"short by "+nf(-s)+" MW":"balanced")+", "+
        "Elia's quality flag: "+String(last.qualitystatus||"none").replace(/([a-z])([A-Z])/g,"$1 $2").toLowerCase()+"); today so far average "+eur(st.average_eur_mwh)+", lowest "+eur(st.lowest.eur_mwh)+" at "+st.lowest.start+", highest "+
        eur(st.highest.eur_mwh)+" at "+st.highest.start+(st.negative_quarter_hours?", "+st.negative_quarter_hours+(st.negative_quarter_hours===1?" quarter-hour":" quarter-hours")+" below zero":"")+
        (st.complete?"":" (only "+st.quarter_hours+" of "+st.expected_quarter_hours+" completed quarter-hours available)")+".");
      if(st.source_quality_counts.DataIssue)facts.push("Elia marks "+st.source_quality_counts.DataIssue+" of "+st.quarter_hours+" imbalance-price intervals DataIssue; the unfiltered average includes these observations and is not a validated settlement result.");
      if(st.extreme_price_count){const extreme=st.extreme_prices.reduce((a,b)=>Math.abs(b.eur_mwh)>Math.abs(a.eur_mwh)?b:a);facts.push("Extreme imbalance price: "+eur(extreme.eur_mwh)+"/MWh at "+extreme.start+" ("+(extreme.source_quality??"source quality not supplied")+"), "+st.extreme_price_count+" quarter-hour(s) at or above the absolute diagnostic threshold of "+eur(st.extreme_price_threshold_abs_eur_mwh)+"/MWh. Extreme prices are not automatically errors; the average retains the published values.");}
    }
  }
  if(!out.imbalance&&!imb.error)facts.push("No valid completed imbalance-price interval was returned for today.");
  if(mix.by_fuel){out.generation_mix_yesterday={date:yesterday,...mix};facts.push(mixFact("yesterday ("+shortDay(yesterday)+")",mix))}
  else if(!mix.error)facts.push("No generation-by-fuel observations were returned for yesterday.");
  if(co2.nonpositive_hours_rejected&&!co2.hours)out.co2_intensity_yesterday={date:yesterday,...co2};
  if(co2.hours){out.co2_intensity_yesterday={date:yesterday,...co2};facts.push(co2Fact("yesterday",co2))}
  else if(!co2.error)facts.push("No CO2 intensity observations were returned for yesterday.");
  if(failed.length)facts.push("Incomplete: Elia did not answer for "+failed.join(", ")+" just now; ask again in a minute for those.");
  facts.push(NO_DAY_AHEAD);
  facts.push(CAVEAT);
  const ds=["ods002",solar.dataset||"ods210","ods086","ods160","ods162","ods201","ods192"];
  return clean({key_facts:facts.slice(0,10),...(facts.length>10?{additional_facts:facts.slice(10)}:{}),...out,complete:!(failed.length||incompleteToday.length||!mix.interval_coverage_complete||!co2.complete||!borderNow?.complete||!imbalanceComplete||!selection.evidence.all_three_co_temporal),definitions:DEFINITIONS,provenance:provenance(ds,today)});
}

async function pastAnswer(client,day,today){
  const f=dayStartUtc(day),t=dayStartUtc(addDays(day,1)),has=k=>day>=FIRST[k];
  const none={rows:[]};
  const [load,solar,wind,mix,co2,imb,flows]=await Promise.all([
    loadSeries(client,f,t,{history:true}),has("solar")?solarSeries(client,f,t,day):none,windSeries(client,f,t,{history:true}),
    has("mix")?mixOf(client,f,t):{none:true},has("co2")?co2Of(client,f,t):{none:true},
    has("imbalance")?ods(client,"ods134",{select:"datetime,systemimbalance,imbalanceprice",where:windowWhere(f,t),order_by:"datetime"},{ttl:PAST_TTL}):none,
    ods(client,"ods026",{select:"datetime,controlarea,physicalflowatborder",where:windowWhere(f,t),order_by:"datetime"},{ttl:PAST_TTL})]);
  if(load.error&&wind.error)return{error:"Elia Open Data did not answer ("+load.error+"); try again in a minute."};
  const facts=[],out={mode:"past_day",date:day,timezone:TZ};
  const failed=[load.error&&"load",solar.error&&"solar",wind.error&&"wind",flows.error&&"cross-border flows",imb.error&&"imbalance prices",mix.error&&"generation mix",co2.error&&"CO2 intensity"].filter(Boolean);
  const Ld=daySummary((load.rows||[]).map(x=>({...x,forecast:null})),f,t),Sd=daySummary((solar.rows||[]).map(x=>({...x,forecast:null})),f,t),Wd=daySummary((wind.rows||[]).map(x=>({...x,forecast:null})),f,t);
  const strip=s=>s&&clean({gwh:s.gwh,peak_mw:s.peak_mw,peak_time:s.peak_time,quarter_hours:s.quarter_hours,expected_quarter_hours:s.expected_quarter_hours,complete:s.complete});
  out.load=strip(Ld);out.solar=strip(Sd);out.wind=strip(Wd);
  if(!wind.error)out.wind_component_coverage=windCoverage(wind.rows||[],f,t);
  if(Wd){const off=(wind.rows||[]).filter(x=>x.t>=f&&x.t<t&&x.offshore!=null);out.wind.offshore_gwh=gwh(sumOf(off,"offshore"))}
  if(Ld){
    const share=Ld.complete&&Sd?.complete&&Wd?.complete?pctOf(Sd.gwh+Wd.gwh,Ld.gwh):null;
    // A series with only a few quarter-hours has no day total: '0.2 GWh of wind' read as a calm day when one reading of 96 was published.
    const enough=s=>s&&(s.complete||(s.quarter_hours||0)>=0.9*(s.expected_quarter_hours||96)),few=(name,s)=>name+" not established ("+(s.quarter_hours||0)+" of "+(s.expected_quarter_hours||96)+" quarter-hours published)";
    facts.push(dayLabel(day)+" (Brussels time, Elia's measurements): consumption (total load) "+Ld.gwh+" GWh, peak "+nf(Ld.peak_mw)+" MW at "+Ld.peak_time+
      (Sd||Wd?"; "+[Sd&&(enough(Sd)?"solar "+Sd.gwh+" GWh (peak "+nf(Sd.peak_mw)+" MW at "+Sd.peak_time+")":few("solar",Sd)),Wd&&(enough(Wd)?"wind "+Wd.gwh+" GWh ("+out.wind.offshore_gwh+" offshore)":few("wind",Wd))].filter(Boolean).join(", ")+(share!=null?", together "+share+" % of consumption":""):"")+
      ".");
  }
  if(day>="2018-01-01"&&day<="2023-12-31")out.wind_source_warning="Elia reports discrepancies between historical offshore upscaled estimates and validated metering, mostly 100–300 MW per quarter-hour in 2018–2023. Treat this as an estimate, not validated metering.";
  if(!has("solar"))facts.push("Elia's dedicated solar-estimate series used here starts in October 2020, so it has no observations for "+day+".");
  const incomplete=[["load",Ld],["solar",Sd],["wind",Wd]].filter(([k,v])=>has(k)&&!v?.complete).map(([k,v])=>k+" "+(v?.quarter_hours??0)+"/"+expectedQuarters(f,t));
  if(incomplete.length)facts.push("Partial energy coverage: "+incomplete.join(", ")+" quarter-hours; reported energies are sums over available intervals, not full-day totals.");
  const borderDay=dailyBorderStats(flows.rows||[],f,t,day);
  if(borderDay){
    out.cross_border=borderDay;
    if(borderDay.complete)facts.push(flowsFact("Over the day, ",borderDay.borders.map(b=>({name:BORDER[b.border]||b.border,v:b.net_flow_gwh})),borderDay.net_export_gwh,"GWh",true));
    else facts.push("Cross-border coverage incomplete: observed border sums are available, but a full-day national net position is not established."+
      (borderDay.expected_border_set_known?"":" The historical reporting footprint is not verified for this date."));
  }else if(!flows.error)facts.push("No valid cross-border flow observations were returned for "+day+".");
  const reconciled=imb.rows?reconcileImbalanceRows(imb.rows,f,t):null;
  const st=reconciled?imbalanceStats(reconciled,f,t):null;
  if(reconciled&&has("imbalance"))out.imbalance_observation_integrity=reconciled.integrity;
  out.power_observation_integrity={load:load.integrity,solar:solar.integrity};
  if(st){out.imbalance=st;facts.push((st.complete?"Imbalance price that day: average ":"Imbalance prices available for "+st.quarter_hours+" of "+st.expected_quarter_hours+" quarter-hours only (not a full-day average): average ")+eur(st.average_eur_mwh)+"/MWh, lowest "+eur(st.lowest.eur_mwh)+" at "+st.lowest.start+", highest "+eur(st.highest.eur_mwh)+" at "+st.highest.start+
    (st.negative_quarter_hours?"; "+st.negative_quarter_hours+" of "+st.quarter_hours+" quarter-hours below zero":st.complete?"; no quarter-hour below zero":"; no observed quarter-hour below zero (missing intervals unknown)")+".")}
  else if(has("imbalance")&&!imb.error)facts.push("No imbalance-price observations were returned for "+day+"; full-day price statistics are unavailable.");
  else if(!has("imbalance"))facts.push("Elia's current imbalance-price series starts on 22 May 2024; older prices sit in a separate archive this tool does not read, so none for "+day+".");
  if(mix.by_fuel){out.generation_mix={...mix};facts.push(mixFact("that day",mix));
    const offshore=mix.by_fuel.find(x=>x.fuel==="offshore wind");
    const dedicated=out.wind?.offshore_gwh;
    if(Number.isFinite(dedicated)&&Number.isFinite(offshore?.gwh)){
      const delta=round(offshore.gwh-dedicated,1);
      out.generation_mix.offshore_reconciliation={dedicated_wind_gwh:dedicated,fuel_mix_observed_gwh:offshore.gwh,difference_gwh:delta,dedicated_full_day:!!Wd?.complete,fuel_mix_full_day:!!offshore.complete,status:Math.abs(delta)>0.1?"source_sums_differ":"source_sums_close",note:"Different estimates, reporting coverage and definitions; partial sums are not full-day totals."};
    }
  }
  else if(!mix.error){
    // no mix for that day: say why, with the date Elia's dataset starts today, instead of leaving it out silently
    const first=await mixStart(client);
    out.generation_mix_unavailable={reason:"Elia's generation-by-fuel dataset (ods201) has no records for "+day+(first?"; it currently starts on "+first:"")+".",...(first?{dataset_starts:first}:{})};
    facts.push("Generation by fuel: none for "+day+". Elia's dataset (ods201) "+(first?"currently starts on "+first+"; Elia keeps only recent data there.":"has no records for that day."));
  }
  out.energy_reconciliation=energyReconciliation(Ld,borderDay,mix);
  if(co2.nonpositive_hours_rejected&&!co2.hours)out.co2_intensity={...co2};
  if(co2.hours){out.co2_intensity={...co2};facts.push(co2Fact("that day",co2))}else if(!has("co2"))facts.push("Elia's CO2 intensity series starts in October 2024.");else if(!co2.error)facts.push("No CO2 intensity observations were returned for "+day+".");
  if(failed.length)facts.push("Incomplete: Elia did not answer for "+failed.join(", ")+" just now; ask again in a minute for those.");
  facts.push(CAVEAT);
  const ds=["ods001",day<SOLAR_SPLIT?"ods032":"ods209","ods031","ods026","ods134","ods201","ods192"];
  const partial=!!incomplete.length||(has("imbalance")&&!st?.complete)||(has("co2")&&!co2.complete)||!borderDay?.complete||!mix.interval_coverage_complete;
  return clean({key_facts:facts.slice(0,10),...(facts.length>10?{additional_facts:facts.slice(10)}:{}),...out,complete:!(failed.length||partial),definitions:DEFINITIONS,provenance:provenance(ds,today)});
}

async function futureAnswer(client,day,today){
  const f=dayStartUtc(day),t=dayStartUtc(addDays(day,1)),ahead=Math.round((Date.parse(day)-Date.parse(today))/864e5);
  const none={rows:[]};
  const [qFrom,qTo]=ahead===1?tomorrowWindow(today):[f,t];
  const [load,solar,wind]=await Promise.all([ahead<=HORIZON.load?loadSeries(client,qFrom,qTo,{history:ahead!==1}):none,ahead<=HORIZON.solar?solarSeries(client,qFrom,qTo,ahead===1?today:day):none,
    ahead<=HORIZON.wind?windSeries(client,qFrom,qTo,{history:false}):none]);
  const eligible=Object.entries({load,solar,wind}).filter(([k])=>ahead<=HORIZON[k]);
  if(eligible.every(([,r])=>r.error))return{error:"Elia Open Data did not answer ("+eligible[0][1].error+"); try again in a minute."};
  const out={mode:"forecast",date:day,days_ahead:ahead,timezone:TZ},facts=[];
  const failed=[load.error&&"load",solar.error&&"solar",wind.error&&"wind"].filter(Boolean);
  const Ld=daySummary(forecastOnly(load.rows),f,t),Sd=daySummary(forecastOnly(solar.rows),f,t),Wd=daySummary(forecastOnly(wind.rows),f,t);
  out.power_observation_integrity={load:load.integrity,solar:solar.integrity};
  out.load=Ld;out.solar=Sd;out.wind=Wd;
  out.forecast_provenance=forecastEvidence({load,solar,wind},{load:Ld,solar:Sd,wind:Wd},{from:qFrom,to:qTo,ahead});
  if(ahead<=HORIZON.wind&&!wind.error)out.wind_component_coverage=windCoverage(wind.rows||[],f,t);
  const parts=[Ld&&"peak load "+nf(Ld.peak_mw)+" MW around "+Ld.peak_time+(Ld.peak_range_mw?" (80 % range "+nf(Ld.peak_range_mw[0])+"–"+nf(Ld.peak_range_mw[1])+" MW)":"")+", consumption about "+Ld.gwh+" GWh",
    Sd&&"solar about "+Sd.gwh+" GWh (peak "+nf(Sd.peak_mw)+" MW at "+Sd.peak_time+")",Wd&&"wind about "+Wd.gwh+" GWh"].filter(Boolean);
  if(parts.length)facts.push(dayLabel(day)+", Elia's forecast ("+ahead+" day"+(ahead>1?"s":"")+" ahead): "+parts.join("; ")+(Ld?.complete&&Sd?.complete&&Wd?.complete?"; solar and wind together about "+pctOf(Sd.gwh+Wd.gwh,Ld.gwh)+" % of consumption":"")+".");
  const sources=[["load",Ld,load],["solar",Sd,solar],["wind",Wd,wind]];
  const beyond=sources.filter(([k])=>ahead>HORIZON[k]).map(([k])=>k+" (up to "+HORIZON[k]+(k==="load"?" days ahead":" days")+")");
  if(beyond.length)facts.push("Elia does not forecast "+beyond.join(", ")+" for "+day+".");
  const missing=sources.filter(([k,v,r])=>ahead<=HORIZON[k]&&!v&&!r.error).map(([k])=>k);
  if(missing.length)facts.push("No forecast observations were returned for "+missing.join(", ")+" on "+day+" (within the advertised horizon).");
  const partial=sources.filter(([k,v])=>ahead<=HORIZON[k]&&v&&!v.complete).map(([k,v])=>k+" "+v.quarter_hours+"/"+v.expected_quarter_hours);
  if(partial.length)facts.push("Partial forecast coverage: "+partial.join(", ")+" quarter-hours; reported energies are sums over available intervals, not full-day totals.");
  facts.push("Forecasts change: Elia updates them several times a day, and the further ahead, the wider the range.");
  if(failed.length)facts.push("Incomplete: Elia did not answer for "+failed.join(", ")+" just now; ask again in a minute for those.");
  facts.push(NO_DAY_AHEAD);
  return clean({key_facts:facts,...out,complete:!(failed.length||missing.length||partial.length),definitions:DEFINITIONS,provenance:provenance(eligible.map(([k,r])=>r.source_request?.dataset||({load:ahead===1?"ods002":"ods001",solar:"ods210",wind:"ods086"})[k]),today)});
}
