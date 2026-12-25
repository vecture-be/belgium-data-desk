// river_levels: how high the water is at river and canal gauges in Belgium, as an answer: the level now, how it moved over the last
// 24 hours, how it compares with the gauge's official watch and alarm levels and with its usual range, and the official alarm status.
//
// Sources (all KISTERS KiWIS web services, public, no key), read live and edge-cached for a few minutes:
// - VMM (Flanders Environment Agency), waterinfo.be: non-navigable rivers in Flanders.   datasource 1
// - HIC (Hydrologisch Informatiecentrum, Flemish waterways), waterinfo.be: navigable rivers, canals and the tidal Scheldt.   datasource 4
// - SPW (Service public de Wallonie), hydrometrie.wallonie.be: rivers in Wallonia.   datasource 0. NOT ENABLED: SPW's legal notice
//   (hydrometrie.wallonie.be/mentions-legales.html, read 2026-11-15) forbids passing its data on through a website or web service
//   without prior written permission. The code path is kept so it can be switched on (ENABLED) once SPW agrees; it was checked by hand against the live service.
// The station layers are the ones the official map portals draw (WEBLayer_Stage_15m.Cmd, WEB_L_Waterlevel_All, WEBPortal_ESurf-Hauteur).
//
// What the older clients (pywaterinfo, wateRinfo, kiwis_pie) leave to the user, and this module handles:
// - VMM values are relative to the gauge zero; watch/alarm levels are in metres TAW. The absolute level is value + GAUGE_DATUM
//   (checked against KiWIS's own "Absolute Value" column: identical). Comparing the raw value with the thresholds is wrong by metres.
// - VMM's long-term percentiles are EXCEEDANCE levels (P10 is the high one: exceeded 10 % of the time), SPW's are ordinary percentiles.
//   The usual range is therefore taken as [lower, higher] of the two, whatever the convention.
// - Station layers contain retired stations (last value in 2014) and duplicate series; only values from the last 3 hours count as "now".
// - SPW publishes levels relative to the gauge zero (with the zero in m DNG = TAW); Wallonia publishes no watch/alarm levels per gauge,
//   but its flood-warning service InfoCrue gives a status per river basin.
import { _dov } from "./dov.mjs";
import {cachedSource} from "./lib/source-cache.mjs";
import { placeContext } from "./place.mjs";
const {getJson,resolveLocation,clean,round,num}=_dov;

const KIWIS={
  vmm:{base:"https://download.waterinfo.be/tsmdownload/KiWIS/KiWIS",ds:"1",name:"VMM (Vlaamse Milieumaatschappij), waterinfo.be",short:"VMM",
    level:"118730",levelCa:"river_name,Level_Alarm,Level_Waak,Level_PreAlarm,GAUGE_DATUM,dataowner",status:"111236,111237"},
  hic:{base:"https://hicws.vlaanderen.be/KiWIS/KiWIS",ds:"4",name:"Hydrologisch Informatiecentrum (HIC, Flemish waterways), waterinfo.be",short:"HIC",
    level:"156154",levelCa:"Portal_Rivier,GAUGE_DATUM,dataowner",status:"156152,156153,156155,156156,156157"},
  spw:{base:"https://hydrometrie.wallonie.be/services/KiWIS/KiWIS",ds:"0",name:"Service public de Wallonie (SPW), hydrometrie.wallonie.be",short:"SPW",
    level:"1962373",levelCa:"BASSIN_INFOCRUE_NO,GAUGE_DATUM,ISIN_COMMUNE,ADMINISTRATEUR",status:"1962448"}
};
const ENABLED=["vmm","hic"];
export const RIVER_HOSTS=Object.freeze(ENABLED.map(k=>new URL(KIWIS[k].base).hostname));
const LIVE_TTL=600,FRESH_H=3,STAT_TTL=86400;
// A slow publisher should degrade the optional context, not stall the complete MCP call
// for three sequential 12-second waits. Station measurements get a longer budget.
const CORE_TIMEOUT_MS=8000,OPTIONAL_TIMEOUT_MS=4000,FORECAST_TIMEOUT_MS=8000;
// A copy checked at most 30 minutes ago is served when the publisher needs longer than this to refresh it. Every reading keeps its own
// time, and readings older than FRESH_H are never presented as current, whatever the age of the copy.
const SLOW={patienceMs:2500,patienceMaxAgeSeconds:1800};
export const RIVER_LIMITS=Object.freeze({radiusKm:{default:10,max:30},stations:{default:3,max:6}});
// Short-term deterministic forecasts (KT-det) the publishers run every few hours and draw on waterinfo.be:
// VMM: about 330 gauges, water level in m TAW for 48 h after the run (the series also holds ~36 h of hindcast before the run), plus the
//      forecast cumulative rainfall over the gauge's catchment. HIC: about 30 gauges on the waterways, 60 h from the run; tidal gauges
//      forecast the tide itself (W_voorspeld), so the next high and low waters can be read from it.
// A forecast whose run is more than FC_STALE_H old is not used (the layer keeps runs that stopped years ago).
const FORECAST={vmm:{group:"179890",level:/^H_voorspeld$/,rain:/^NcatchCum_voorspeld$/,model:"VMM short-term flood forecast (KT, deterministic)"},
  hic:{group:"506056",level:/^(H|W)_voorspeld$/,rain:null,model:"HIC short-term forecast (KT, deterministic)"}};
const FC_STALE_H=12;

const url=(p,params)=>p.base+"?"+new URLSearchParams({service:"kisters",type:"queryServices",format:"json",datasource:p.ds,...params});
const hav=(a,b,c,d)=>{const R=6371,t=Math.PI/180,s=Math.sin((c-a)*t/2)**2+Math.cos(a*t)*Math.cos(c*t)*Math.sin((d-b)*t/2)**2;return 2*R*Math.asin(Math.sqrt(s))};
const fold=s=>String(s||"").normalize("NFD").replace(/[̀-ͯ]/g,"").toLowerCase();
const timestamp=v=>typeof v==="string"&&/T.*(?:Z|[+-]\d{2}:?\d{2})$/i.test(v)?Date.parse(v):NaN;
const ageH=iso=>(Date.now()-timestamp(iso))/3.6e6;
const currentTime=(v,now=Date.now())=>{const t=timestamp(v);return Number.isFinite(t)&&t<=now+5*60e3&&t>=now-FRESH_H*36e5};
const finite=v=>typeof v==="number"&&Number.isFinite(v);
// Identical duplicate samples are harmless; conflicting values at one instant
// make this series unsuitable for a definitive trend or forecast.
export function normalizeGaugeSeries(rows,{maxTime=Infinity}={}){
  if(!Array.isArray(rows))return null;
  const by=new Map();
  for(const row of rows){
    if(!Array.isArray(row)||!finite(row[1]))continue;
    const t=typeof row[0]==="number"?row[0]:timestamp(row[0]);
    if(!Number.isFinite(t)||t>maxTime)continue;
    if(by.has(t)&&by.get(t)!==row[1])return null;
    by.set(t,row[1]);
  }
  return [...by].sort((a,b)=>a[0]-b[0]);
}
const utc=iso=>{const t=Date.parse(iso);return Number.isFinite(t)?new Date(t).toISOString().slice(0,16)+"Z":null};
const local=iso=>{const t=Date.parse(iso);if(!Number.isFinite(t))return null;
  return new Intl.DateTimeFormat("en-GB",{timeZone:"Europe/Brussels",day:"numeric",month:"short",hour:"2-digit",minute:"2-digit",hour12:false}).format(new Date(t))};
/** "5.3 m", "19,50", "" -> number or null */
const level=s=>{const m=String(s??"").replace(",",".").match(/-?\d+(\.\d+)?/);return m?Number(m[0]):null};
const cm=d=>d==null?null:Math.round(d*100)||0;   // no "-0 cm"
const fmtM=v=>v==null?null:v.toFixed(2)+" m";

/** One provider's station layer -> stations with their latest level (one row per station: the newest, preferring Pv series). */
async function riverJsonRetry(client,endpoint,opts,retryMs){
  const first=await getJson(client,endpoint,opts);
  if(!first.transient||first.status===429)return {...first,attempts:1};
  await new Promise(resolve=>setTimeout(resolve,250));
  return {...await getJson(client,endpoint,{...opts,timeoutMs:retryMs}),attempts:2};
}
async function stationLayer(client,key){
  return cachedSource(client.sourceCache,{key:"river-stations:"+key,freshSeconds:300,maxAgeSeconds:FRESH_H*3600,...SLOW,
    load:()=>stationLayerRead(client,key),valid:v=>Array.isArray(v.stations)&&v.stations.some(s=>s.value!=null&&currentTime(s.time))});
}
async function stationLayerRead(client,key){
  const p=KIWIS[key];
  const r=await riverJsonRetry(client,url(p,{request:"getTimeseriesValueLayer",timeseriesgroup_id:p.level,metadata:"true",
    md_returnfields:"ts_id,ts_name,station_no,station_name,ts_unitsymbol,ca_sta",ca_sta_returnfields:p.levelCa}),{maxBytes:1<<20,ttl:client.sourceCache?0:LIVE_TTL,timeoutMs:CORE_TIMEOUT_MS},4000);
  if(r.error)return{error:r.error,attempts:r.attempts};
  if(!Array.isArray(r.json))return{error:p.short+" answered without a station list"};
  const by=new Map();
  for(const row of r.json){
    if(!row.station_no||/fout/i.test(row.ts_name||"")||row.ts_unitsymbol!=="m")continue;
    const lat=num(row.station_latitude),lon=num(row.station_longitude);if(!lat||!lon)continue;
    const s={provider:key,ts_id:String(row.ts_id),ts_name:row.ts_name,station_no:row.station_no,name:row.station_name,lat,lon,
      value:finite(row.ts_value)?row.ts_value:null,time:Number.isFinite(timestamp(row.timestamp))&&timestamp(row.timestamp)<=Date.now()+5*60e3?row.timestamp:null,datum:num(row.GAUGE_DATUM),
      river:row.river_name||row.Portal_Rivier||null,owner:row.dataowner||row.ADMINISTRATEUR||null,municipality:row.ISIN_COMMUNE||null,
      basin:row.BASSIN_INFOCRUE_NO||null,
      thresholds:key==="vmm"?{watch:level(row.Level_Waak),pre_alarm:level(row.Level_PreAlarm),alarm:level(row.Level_Alarm)}:null};
    if(key==="spw"&&!(s.datum>0)&&s.value>15)s.absoluteOnly=true;
    const old=by.get(s.station_no);
    const valid=s.value!==null&&!!s.time,oldValid=old&&old.value!==null&&!!old.time;
    const newer=!old||valid&&!oldValid||valid===!!oldValid&&((Date.parse(s.time)||0)>(Date.parse(old.time)||0)||((Date.parse(s.time)||0)===(Date.parse(old.time)||0)&&/^Pv/.test(s.ts_name)&&!/^Pv/.test(old.ts_name)));
    if(newer)by.set(s.station_no,s);
  }
  return{stations:[...by.values()],attempts:r.attempts};
}

/** Absolute level (m TAW/DNG) and the level above the gauge zero, per provider convention. */
function levels(s,value){
  if(value==null)return{abs:null,rel:null};
  if(s.provider==="hic")return{abs:value,rel:null};                         // HIC publishes m TAW (gauge datum 0)
  const d=s.datum;
  // gauge zero 0 or missing: VMM values are then absolute; at SPW the value is absolute when it is far above any plausible depth
  // (LIEGE on the Meuse publishes 60 m with gauge zero 0.0); otherwise it stays "above the gauge zero"
  if(s.provider==="vmm"&&d==null)return{abs:null,rel:null,raw:value};
  if(d==null||d===0)return s.provider==="vmm"||value>15?{abs:value,rel:null}:{abs:null,rel:value};
  return{abs:value+d,rel:value};
}

/** 26 h of values for the chosen series of one provider (one request): the newest reading is up to ~20 min old, so a
 *  24-hour window would not reach back to the reading 24 hours before it. */
async function history(client,key,ids){
  const stable=[...new Set(ids.map(String))].sort();
  return cachedSource(client.sourceCache,{key:JSON.stringify(["river-history",key,stable]),freshSeconds:300,maxAgeSeconds:FRESH_H*3600,...SLOW,load:()=>historyRead(client,key,stable),valid:v=>stable.every(id=>Array.isArray(v[id])&&v[id].length>0)});
}
async function historyRead(client,key,ids){
  const r=await getJson(client,url(KIWIS[key],{request:"getTimeseriesValues",ts_id:ids.join(","),period:"PT26H",returnfields:"Timestamp,Value",
    metadata:"true",md_returnfields:"ts_id"}),{maxBytes:1<<20,ttl:client.sourceCache?0:LIVE_TTL,timeoutMs:CORE_TIMEOUT_MS});
  if(r.error||!Array.isArray(r.json))return{error:r.error||"water-level history did not answer"};
  return Object.fromEntries(r.json.map(t=>[String(t.ts_id),normalizeGaugeSeries(t.data,{maxTime:Date.now()+5*60e3})]));
}
/** Status, forecast status and (HIC) threshold layers of one provider, keyed by station number (one request). */
async function statusLayer(client,key){
  return cachedSource(client.sourceCache,{key:"river-status:"+key,freshSeconds:300,maxAgeSeconds:3600,...SLOW,load:()=>statusLayerRead(client,key),valid:v=>Object.keys(v.by||{}).length>0});
}
async function statusLayerRead(client,key){
  const r=await getJson(client,url(KIWIS[key],{request:"getTimeseriesValueLayer",timeseriesgroup_id:KIWIS[key].status,metadata:"true",
    md_returnfields:"ts_id,ts_name,station_no"}),{maxBytes:1<<20,ttl:LIVE_TTL,timeoutMs:OPTIONAL_TIMEOUT_MS});
  if(r.error||!Array.isArray(r.json))return{error:r.error||"no status layer"};
  const by={};
  for(const row of r.json){const k=row.station_no,t=timestamp(row.timestamp);if(!k||!Number.isFinite(t))continue;const group=by[k]||(by[k]={}),old=group[row.ts_name];if(!old||t>timestamp(old.time))group[row.ts_name]={value:row.ts_value,time:row.timestamp};else if(t===timestamp(old.time)&&row.ts_value!==old.value)group[row.ts_name]={value:null,time:row.timestamp}}
  return{by};
}
/** Long-term statistics. VMM: analysis-period exceedance levels (m TAW). SPW: inter-annual percentiles for today's calendar day
 *  (relative to the gauge zero) and the highest level recorded. Two or three requests; null when the provider has none. */
async function longTerm(client,key,stations){
  if(key!=="vmm"&&key!=="spw")return{};
  // yearly statistics (and, for SPW, today's calendar-day percentiles): a day-old copy is the same answer
  const out=await cachedSource(client.sourceCache,{key:JSON.stringify(["river-statistics",key,stations.map(s=>s.station_no).sort(),key==="spw"?new Date().toISOString().slice(0,10):null]),
    freshSeconds:STAT_TTL,maxAgeSeconds:key==="spw"?STAT_TTL:7*STAT_TTL,load:()=>longTermRead(client,key,stations),valid:v=>Object.keys(v).length>0});
  const {source_cache,...rest}=out;return rest;
}
async function longTermRead(client,key,stations){
  const p=KIWIS[key],nos=stations.map(s=>s.station_no).join(",");
  const names=key==="vmm"?["AnalysePeriodeP10","AnalysePeriodeP25","AnalysePeriodeP75","AnalysePeriodeP90"]
    :key==="spw"?["75-Hauteur.InterAn.Jour.P10","73-Hauteur.InterAn.Jour.Median","78-Hauteur.InterAn.Jour.P90"]:null;
  if(!names)return{};
  const list=await getJson(client,url(p,{request:"getTimeseriesList",station_no:nos,stationparameter_name:key==="vmm"?"H":"Hauteur",ts_name:names.join(","),
    returnfields:"station_no,ts_id,ts_name"}),{maxBytes:256*1024,ttl:STAT_TTL,timeoutMs:OPTIONAL_TIMEOUT_MS});
  if(list.error||!Array.isArray(list.json))return{error:list.error||"historical statistics did not answer"};
  if(list.json.length<2)return{};
  const rows=list.json.slice(1).map(([station_no,ts_id,ts_name])=>({station_no,ts_id:String(ts_id),ts_name}));
  // SPW's daily percentiles answer today's value without a period. VMM's yearly statistics end in an empty placeholder row for next year,
  // so they are read from three years back and the last real value is used.
  const extra=key==="vmm"?{from:(new Date().getUTCFullYear()-3)+"-01-01"}:{};
  const a=await getJson(client,url(p,{request:"getTimeseriesValues",ts_id:rows.map(r=>r.ts_id).join(","),returnfields:"Timestamp,Value",metadata:"true",md_returnfields:"ts_id",...extra}),{maxBytes:256*1024,ttl:STAT_TTL,timeoutMs:OPTIONAL_TIMEOUT_MS});
  if(a.error||!Array.isArray(a.json))return{error:a.error||"historical statistics values did not answer"};
  const last={};for(const t of a.json||[]){const d=(t.data||[]).filter(x=>typeof x[1]==="number").at(-1);if(d)last[String(t.ts_id)]={time:d[0],value:d[1]}}
  const out={};
  for(const r of rows){const v=last[r.ts_id];if(!v)continue;(out[r.station_no]||(out[r.station_no]={}))[r.ts_name]=v}
  return out;
}

/** The forecast series of one provider, keyed by station number: {level:{ts_id,run,param}, rain:{ts_id,run}} (one request). */
async function forecastLayer(client,key){
  const f=FORECAST[key];
  const r=await getJson(client,url(KIWIS[key],{request:"getTimeseriesValueLayer",timeseriesgroup_id:f.group,metadata:"true",
    md_returnfields:"ts_id,station_no,parametertype_name"}),{maxBytes:1<<20,ttl:LIVE_TTL,timeoutMs:FORECAST_TIMEOUT_MS});
  if(r.error||!Array.isArray(r.json))return{by:{},error:r.error||"no forecast list"};
  const by={};
  for(const row of r.json){
    const run=timestamp(row.timestamp);if(!row.station_no||!Number.isFinite(run)||run>Date.now()+5*60e3)continue;
    const k=f.level.test(row.parametertype_name||"")?"level":f.rain?.test(row.parametertype_name||"")?"rain":null;if(!k)continue;
    const cur=(by[row.station_no]||(by[row.station_no]={}))[k];
    if(!cur||run>cur.run)by[row.station_no][k]={ts_id:String(row.ts_id),run,param:row.parametertype_name};
  }
  return{by};
}
/** Values of forecast series (one request). Asked without a period, a KT series answers its whole latest run (VMM with ~36 h of
 *  hindcast before it); HIC answers nothing at all when a from/to window is given, so none is. */
async function forecastValues(client,key,ids){
  if(!ids.length)return{values:{}};
  const r=await getJson(client,url(KIWIS[key],{request:"getTimeseriesValues",ts_id:ids.join(","),returnfields:"Timestamp,Value",metadata:"true",md_returnfields:"ts_id"}),{maxBytes:2<<20,ttl:LIVE_TTL,timeoutMs:FORECAST_TIMEOUT_MS});
  if(r.error||!Array.isArray(r.json))return{values:{},error:r.error||"no forecast values"};
  return{values:Object.fromEntries(r.json.map(t=>[String(t.ts_id),normalizeGaugeSeries(t.data)]))};
}
/** High and low waters of a tide forecast. A turn is the extreme of the 3 hours either side and stands at least 30 cm above (below)
 *  the other end of that window: values come rounded to the centimetre, so a flat low water wiggles (0.11, 0.10, 0.11) and a plain
 *  "higher than both neighbours" test would call that wiggle a high water. Turns closer than 4 h to the previous one are the same turn.
 *  A turn at the very start or end of the forecast is not known to be one, so the window must lie inside the forecast. */
export function tideTurns(pts){
  const highs=[],lows=[],W=3*36e5;
  if(pts.length<3)return{highs,lows};
  const first=pts[0][0],last=pts.at(-1)[0];
  for(let i=0,lo=0,hi=0;i<pts.length;i++){
    const t=pts[i][0];if(t-W<first||t+W>last)continue;
    while(pts[lo][0]<t-W)lo++;while(hi+1<pts.length&&pts[hi+1][0]<=t+W)hi++;
    let mx=-Infinity,mn=Infinity;for(let k=lo;k<=hi;k++){const v=pts[k][1];if(v>mx)mx=v;if(v<mn)mn=v}
    const v=pts[i][1];
    if(v===mx&&mx-mn>=0.3&&(!highs.length||t-highs.at(-1)[0]>=4*36e5))highs.push(pts[i]);
    if(v===mn&&mx-mn>=0.3&&(!lows.length||t-lows.at(-1)[0]>=4*36e5))lows.push(pts[i]);
  }
  return{highs,lows};
}
/** What the publisher's forecast says for one gauge: peak, change, threshold crossings, tide turns. Levels in m TAW. */
export function forecastOf(fc,values,{now,measured,measuredTime,datum,thresholds,tidal,provider}){
  if(!fc?.level)return null;
  if(!finite(fc.level.run)||fc.level.run>now+5*60e3)return null;
  const runAge=(now-fc.level.run)/36e5;
  if(runAge>FC_STALE_H)return{stale:true,run_utc:utc(new Date(fc.level.run).toISOString())};
  let pts=(normalizeGaugeSeries(values[fc.level.ts_id])||[]).filter(([t])=>t>=now-45*60e3);
  if(pts.length<4)return null;
  // the forecast is stated in m TAW; if a series turns out to be relative to the gauge zero, the measured level shows it
  const nearNow=pts.reduce((b,p)=>Math.abs(p[0]-now)<Math.abs(b[0]-now)?p:b,pts[0]);
  if(measured!=null&&datum&&Math.abs(nearNow[1]-measured)>2&&Math.abs(nearNow[1]+datum-measured)<0.5)pts=pts.map(([t,v])=>[t,v+datum]);
  const model0=Math.abs(nearNow[0]-now)<=45*60e3?pts.find(p=>p[0]===nearNow[0])[1]:null;
  const fut=pts.filter(([t])=>t>now);if(fut.length<3)return null;
  const peak=fut.reduce((b,p)=>p[1]>b[1]?p:b,fut[0]),low=fut.reduce((b,p)=>p[1]<b[1]?p:b,fut[0]),end=fut.at(-1);
  const base=model0??measured; // compatibility field only; explicitly identify its reference
  const out={model:FORECAST[provider].model,run_utc:utc(new Date(fc.level.run).toISOString()),run_local:local(new Date(fc.level.run).toISOString()),
    until_utc:utc(new Date(end[0]).toISOString()),until_local:local(new Date(end[0]).toISOString())};
  if(model0!=null)out.model_reference={level_m_taw:round(model0,2),time_utc:utc(new Date(nearNow[0]).toISOString())};
  if(measured!=null)out.measured_reference=clean({level_m_taw:round(measured,2),time_utc:measuredTime?utc(measuredTime):null});
  if(tidal){
    const {highs,lows}=tideTurns(fut.filter(([t])=>t<=now+30*36e5));
    Object.assign(out,{next_high_waters:highs.slice(0,3).map(([t,v])=>({time_local:local(new Date(t).toISOString()),time_utc:utc(new Date(t).toISOString()),level_m_taw:round(v,2)})),
      next_low_waters:lows.slice(0,2).map(([t,v])=>({time_local:local(new Date(t).toISOString()),time_utc:utc(new Date(t).toISOString()),level_m_taw:round(v,2)}))});
  }else{
    const rise=model0!=null?peak[1]-model0:null,fall=model0!=null?model0-low[1]:null;
    Object.assign(out,{trend:rise==null?null:rise>=0.05?"rising":fall>=0.05?"falling":"steady",
      peak_m_taw:round(peak[1],2),peak_utc:utc(new Date(peak[0]).toISOString()),peak_local:local(new Date(peak[0]).toISOString()),
      change_to_peak_cm:base!=null?cm(peak[1]-base):null,change_to_peak_reference:model0!=null?"model_reference":measured!=null?"measured_reference":null,
      change_from_model_to_peak_cm:rise!=null?cm(rise):null,change_from_measured_to_peak_cm:measured!=null?cm(peak[1]-measured):null,
      lowest_m_taw:round(low[1],2),lowest_local:local(new Date(low[0]).toISOString()),end_m_taw:round(end[1],2),
      still_rising_at_end:rise!=null&&rise>=0.05&&end[0]-peak[0]<=36e5&&end[1]-fut[Math.max(0,fut.length-13)][1]>0.01?true:null});
  }
  // A predicted threshold exceedance and an observed crossing are different events.
  // Keep the first future model sample at/above every threshold, including when
  // the model already exceeds it near now but the latest measurement does not.
  const cross={},assessments={};
  for(const [k,v] of Object.entries(thresholds||{})){
    if(v==null)continue;
    const hit=fut.find(([,x])=>x>=v);
    assessments[k]=clean({level_m_taw:v,measured_at_or_above:measured!=null?measured>=v:null,
      model_reference_at_or_above:model0!=null?model0>=v:null,
      future_model_at_or_above:!!hit,first_future_model_at_or_above_utc:hit?utc(new Date(hit[0]).toISOString()):null,
      first_future_model_at_or_above_local:hit?local(new Date(hit[0]).toISOString()):null});
    if(hit&&model0!=null&&model0<v)cross[k]=clean({level_m_taw:v,first_reached_utc:utc(new Date(hit[0]).toISOString()),first_reached_local:local(new Date(hit[0]).toISOString())});
  }
  if(Object.keys(assessments).length)out.threshold_assessments=assessments;
  if(Object.keys(cross).length)out.reaches=cross;
  if(thresholds&&!tidal){const m=clean({watch:thresholds.watch!=null&&peak[1]<thresholds.watch?cm(thresholds.watch-peak[1]):null,
    alarm:thresholds.alarm!=null&&peak[1]<thresholds.alarm?cm(thresholds.alarm-peak[1]):null});if(Object.keys(m).length)out.peak_below_cm=m}
  if(model0!=null&&measured!=null)out.model_minus_measured_now_cm=cm(model0-measured);
  if(fc.rain&&values[fc.rain.ts_id]?.length){const r=normalizeGaugeSeries(values[fc.rain.ts_id]);if(r?.length&&fc.rain.run===fc.level.run){const at0=r.reduce((b,p)=>Math.abs(p[0]-now)<Math.abs(b[0]-now)?p:b,r[0]);
    const tot=r.at(-1)[1]-at0[1];if(tot>=0)out.catchment_rain_forecast_mm=round(tot,1)}}
  return clean(out);
}

const STATUS_LABEL=c=>c===0?"normal":c>=1&&c<=3?"alarm level "+c+" of 3 (1 = lowest)":c===-1?"not determined":null;
function trendOf(series,now){
  if(!series?.length)return null;
  const [tN,vN]=series.at(-1);
  const at=h=>{const target=tN-h*3.6e6;let best=null;for(const [t,v] of series){if(Math.abs(t-target)<=20*60e3&&(!best||Math.abs(t-target)<Math.abs(best[0]-target)))best=[t,v]}return best?vN-best[1]:null};
  const d1=at(1),d3=at(3),d24=at(24),day=series.filter(([t])=>t>=tN-24*3.6e6),vals=day.map(x=>x[1]);
  const range=Math.max(...vals)-Math.min(...vals);
  // reversals of the hourly change (ignoring wiggles under 2 cm): a tide turns about four times a day, a river once at most
  let reversals=0,dir=0;
  for(let i=0,last=series[0];i<series.length;i++){const [t,v]=series[i];if(t-last[0]<36e5)continue;const d=v-last[1];last=series[i];
    if(Math.abs(d)<0.02)continue;const sgn=Math.sign(d);if(dir&&sgn!==dir)reversals++;dir=sgn}
  const trend=d3==null?null:d3>0.03?"rising":d3<-0.03?"falling":"steady";
  return{latest:[tN,vN],change_1h:d1,change_3h:d3,change_24h:d24,min:Math.min(...vals),max:Math.max(...vals),range,reversals,points:day.length,trend,stale:(now-tN)/3.6e6>FRESH_H};
}

function view(s,dist,hist,st,lt,crue,fcx){
  const h=hist?.[s.ts_id],layerTime=timestamp(s.time),last=h?.at(-1);
  const historyCurrent=!!last&&last[0]>=layerTime&&currentTime(new Date(last[0]).toISOString());
  const tr=historyCurrent?trendOf(h,Date.now()):null;
  const historyNote=historyCurrent?null:h===null?"Conflicting or malformed history samples; trend withheld.":last?"History ends before the latest gauge reading or is stale; trend withheld.":"No usable history; trend withheld.";
  // tidal gauges (Zeeschelde, Durme, Rupel...): the level swings metres twice a day, so "rising" or "falling" says only where the tide is
  // The shape alone (three turns a day) also fits a brook after a few showers, so it counts only where a tide can reach: Belgian
  // high water stays below about 7 m TAW (Gent, Zeeschelde), so a gauge whose water stands above 10 m TAW is never tidal.
  const absNow=tr?levels(s,tr.latest[1]).abs:null,lowLying=absNow!=null&&absNow<10;
  const tidal=!!tr&&((/\btij\b|getij|maree|marée/i.test(s.name+" "+(s.river||""))||(tr.reversals>=3&&lowLying)))&&tr.range>0.3;
  if(tidal&&tr)tr.trend=(tr.change_1h??0)>0?"tide rising":"tide falling";
  const value=tr?tr.latest[1]:s.value,time=tr?new Date(tr.latest[0]).toISOString():s.time;
  const L=levels(s,value),toAbs=v=>{const x=levels(s,v);return x.abs??x.rel};
  // thresholds: VMM from the station attributes, HIC from its threshold series; both in m TAW
  let thr=s.thresholds;
  if(s.provider==="hic"&&st)thr={pre_watch:num(st["DrempelPrewaak.O"]?.value),watch:num(st["DrempelWaak.O"]?.value),alarm:num(st["DrempelAlarm.O"]?.value)};
  let thresholds=null,above=null,thrAbs=null;
  if(thr&&(thr.watch!=null||thr.alarm!=null)){
    // VMM: watch (waakpeil) < pre-alarm < alarm; HIC: pre-watch (prewaakpeil) < watch < alarm. Shown in the publisher's order and names.
    const named=Object.entries(thr).filter(([,v])=>v!=null);
    const plausible=L.abs!==null&&named.every(([,v])=>Math.abs(v-L.abs)<15);
    const order=s.provider==="hic"?["pre_watch","watch","alarm"]:["watch","pre_alarm","alarm"],ordered=order.filter(k=>thr[k]!=null).every((k,i,ks)=>i===0||thr[k]>=thr[ks[i-1]]);
    const comparable=plausible&&ordered;
    thresholds=clean({...Object.fromEntries(named.map(([k,v])=>[k+"_m_taw",v])),
      below_watch_cm:comparable&&thr.watch!=null?cm(thr.watch-L.abs):null,below_alarm_cm:comparable&&thr.alarm!=null?cm(thr.alarm-L.abs):null,
      note:L.abs===null?"Gauge vertical reference is unknown; thresholds not compared.":!plausible?"The published thresholds are far from this gauge's level (different reference?); not compared.":!ordered?"Published threshold order is inconsistent; not compared.":null});
    if(comparable){const hit=named.filter(([,v])=>L.abs>=v).sort((a,b)=>b[1]-a[1])[0];above=hit?hit[0]:"none";thrAbs=Object.fromEntries(named)}
  }
  // official alarm status now and forecast (VMM/HIC), InfoCrue basin status (SPW)
  const cur=st?.["AlarmStatus"]||st?.["AlarmStatus.O"],fc=st?.["KT-AlarmStatus.O"]||st?.["KT-AlarmStatus-Max.O"];
  const curCode=num(cur?.value),fcCode=num(fc?.value);
  const official=cur&&Number.isInteger(curCode)&&curCode>=-1&&curCode<=3&&Number.isFinite(timestamp(cur.time))&&timestamp(cur.time)<=Date.now()+5*60e3?clean({code:curCode,label:STATUS_LABEL(curCode),time_utc:utc(cur.time),stale:!currentTime(cur.time)?true:null}):null;
  // VMM stamps the forecast status at the end of its horizon, HIC at the forecast run; both stand for the highest status over that forecast
  const forecast=fc&&Number.isInteger(fcCode)&&fcCode>=0&&fcCode<=3&&(s.provider==="vmm"?timestamp(fc.time)>Date.now()&&timestamp(fc.time)<=Date.now()+72*36e5:timestamp(fc.time)<=Date.now()+5*60e3&&timestamp(fc.time)>Date.now()-12*36e5)?clean({highest_code_expected:fcCode,label:STATUS_LABEL(fcCode),
    valid_until_utc:s.provider==="vmm"?utc(fc.time):null,issued_utc:s.provider==="hic"?utc(fc.time):null,
    model:s.provider==="vmm"?"VMM short-term flood forecast (KT)":"HIC short-term forecast (KT), highest status over the coming days"}):null;
  const infocrue=s.provider==="spw"&&crue?clean({basin_no:s.basin,code:num(crue.value),label:num(crue.value)===0?"no flood warning for this basin":num(crue.value)>0?"flood warning level "+num(crue.value)+" for this basin":"not determined",time_utc:utc(crue.time)}):null;
  // the publisher's own level forecast (VMM, HIC): tidal gauges forecast the tide itself
  const fcl=fcx?.by?.[s.station_no];
  const levelForecast=fcl?forecastOf(fcl,fcx.values||{},{now:Date.now(),measured:L.abs,measuredTime:time,datum:s.datum,thresholds:thrAbs,tidal:tidal||fcl.level?.param==="W_voorspeld",provider:s.provider}):null;
  // usual range: whichever convention the provider uses, the 10th and 90th percentile bound the level of 80 % of the time
  let usual=null;
  if(lt){
    if(s.provider==="vmm"){
      const p10=lt.AnalysePeriodeP10?.value,p90=lt.AnalysePeriodeP90?.value,p25=lt.AnalysePeriodeP25?.value,p75=lt.AnalysePeriodeP75?.value;
      if(p10!=null&&p90!=null){const lo=Math.min(p10,p90),hi=Math.max(p10,p90),v=L.abs;
        usual=clean({range_80pct_m_taw:[round(lo,2),round(hi,2)],range_50pct_m_taw:p25!=null&&p75!=null?[round(Math.min(p25,p75),2),round(Math.max(p25,p75),2)]:null,
          position:v==null?null:v>hi?"above the usual range (higher than 90 % of the time)":v<lo?"below the usual range (lower than 90 % of the time)":"within the usual range",
          basis:"VMM long-term statistics over its analysis period ("+String(lt.AnalysePeriodeP10?.time||"").slice(0,4)+" update); VMM states them as exceedance levels"})}
    }else if(s.provider==="spw"){
      const p10=lt["75-Hauteur.InterAn.Jour.P10"]?.value,p50=lt["73-Hauteur.InterAn.Jour.Median"]?.value,p90=lt["78-Hauteur.InterAn.Jour.P90"]?.value;
      if(p10!=null&&p90!=null){const lo=Math.min(p10,p90),hi=Math.max(p10,p90),v=L.rel??L.abs;
        usual=clean({range_80pct_as_published_m:[round(lo,2),round(hi,2)],median_as_published_m:round(p50,2),
          position:v==null?null:v>hi?"above the usual range for this time of year":v<lo?"below the usual range for this time of year":"within the usual range for this time of year",
          basis:"SPW inter-annual percentiles for this calendar day ("+(s.absoluteOnly?"m TAW/DNG, as this gauge publishes":"m above the gauge zero")+")"})}
    }
  }
  return clean({provider:KIWIS[s.provider].short,station_no:s.station_no,name:s.name,river:s.river,municipality:s.municipality,distance_km:dist!=null?round(dist,1):null,
    latitude:round(s.lat,5),longitude:round(s.lon,5),data_owner:s.owner,
    latest:clean({time_utc:utc(time),time_local:local(time),level_m_taw:round(L.abs,2),level_above_gauge_zero_m:round(L.rel,2),level_as_published_m:round(L.raw,2),vertical_reference:L.raw!=null?"unknown":s.provider==="hic"?"TAW (HIC provider reference)":"TAW (published gauge datum)",
      gauge_zero_m_taw:s.datum!=null&&s.provider!=="hic"?round(s.datum,3):null,age_hours:time?round(ageH(time),1):null}),
    history_note:historyNote,tidal:tidal||null,
    change_cm:tr?clean({last_1h:cm(tr.change_1h),last_3h:cm(tr.change_3h),last_24h:tidal?null:cm(tr.change_24h)}):null,trend:tr?.trend,
    last_24h:tr&&L.abs!=null?clean({min_m:round(toAbs(tr.min),2),max_m:round(toAbs(tr.max),2),values:tr.points,
      note:tidal?"Tidal gauge: the 24-hour minimum and maximum are low and high water.":null}):null,
    thresholds,above_threshold:above,official_status:official,forecast_status:forecast,level_forecast:levelForecast?.stale?null:levelForecast,infocrue,usual_range:usual,
    series:{ts_id:s.ts_id,ts_name:s.ts_name}});
}

function fact(v){
  const where=(v.river?v.river+" at ":"")+v.name+" ("+v.provider+" "+v.station_no+(v.distance_km!=null?", "+v.distance_km+" km":"")+")";
  const lvl=v.latest.level_m_taw!=null?v.latest.level_m_taw.toFixed(2)+" m TAW":v.latest.level_above_gauge_zero_m!=null?v.latest.level_above_gauge_zero_m.toFixed(2)+" m above the gauge zero":v.latest.level_as_published_m!=null?v.latest.level_as_published_m.toFixed(2)+" m as published (vertical reference unknown)":"no value";
  const parts=[where+": "+lvl+" at "+v.latest.time_local+" (Brussels time)"];
  if(v.tidal&&v.last_24h)parts.push(v.trend+"; tidal gauge, low and high water in the last 24 h "+v.last_24h.min_m.toFixed(2)+" and "+v.last_24h.max_m.toFixed(2)+" m");
  else if(v.change_cm?.last_3h!=null)parts.push(v.trend+" ("+(v.change_cm.last_3h>=0?"+":"")+v.change_cm.last_3h+" cm in 3 h"+(v.change_cm.last_24h!=null?", "+(v.change_cm.last_24h>=0?"+":"")+v.change_cm.last_24h+" cm in 24 h":"")+")");
  const t=v.thresholds;
  if(t?.below_watch_cm!=null||t?.below_alarm_cm!=null){
    const rel=(d,n,lv)=>d==null?null:d>0?d+" cm below the "+n+" level ("+lv.toFixed(2)+" m)":Math.abs(d)+" cm ABOVE the "+n+" level ("+lv.toFixed(2)+" m)";
    parts.push([rel(t.below_watch_cm,"watch",t.watch_m_taw),rel(t.below_alarm_cm,"alarm",t.alarm_m_taw)].filter(Boolean).join(" and "));
  }else if(v.provider!=="SPW")parts.push(t?.note&&t.note[0].toLowerCase()+t.note.slice(1).replace(/\.$/,"")||"no watch or alarm level published for this gauge");
  const optional=[];   // dropped first when the sentence gets too long
  if(v.usual_range?.position)optional.push(v.usual_range.position);
  if(v.official_status)optional.push(v.official_status.stale?"last official alarm status "+v.official_status.label+" (stale, not current)":"official alarm status "+v.official_status.label);
  if(v.forecast_status&&v.forecast_status.highest_code_expected>0)parts.push("FORECAST: the publisher's short-term forecast"+(v.forecast_status.issued_utc?" (issued "+v.forecast_status.issued_utc+")":"")+" reaches "+v.forecast_status.label+(v.forecast_status.valid_until_utc?" before "+v.forecast_status.valid_until_utc:""));
  const f=v.level_forecast,who=v.provider+" forecast (run "+(f?.run_local||"")+")";
  if(f?.next_high_waters?.length)parts.push(who+": next high water "+f.next_high_waters.slice(0,2).map(h=>h.time_local+" at "+h.level_m_taw.toFixed(2)+" m").join(", then ")+
    (f.next_low_waters?.length?"; next low water "+f.next_low_waters[0].time_local+" at "+f.next_low_waters[0].level_m_taw.toFixed(2)+" m":""));
  else if(f?.peak_m_taw!=null){
    const reach=f.reaches?Object.entries(f.reaches).sort((a,b)=>b[1].level_m_taw-a[1].level_m_taw)[0]:null;
    const name=k=>k.replace(/_/g,"-");
    const above=Object.entries(f.threshold_assessments||{}).filter(([,v])=>v.future_model_at_or_above&&v.model_reference_at_or_above!==false).map(([k])=>name(k));
    if(above.length)parts.push("FORECAST: future model samples are at or above the "+above.join(", ")+" level(s); this is not an observed crossing");
    parts.push((reach?"FORECAST: ":"")+who+": "+(reach?"reaches the "+name(reach[0])+" level ("+reach[1].level_m_taw.toFixed(2)+" m) at "+reach[1].first_reached_local+", peak "+f.peak_m_taw.toFixed(2)+" m at "+f.peak_local
      :f.trend==="rising"?"rising to "+f.peak_m_taw.toFixed(2)+" m by "+f.peak_local+" (+"+f.change_to_peak_cm+" cm from model reference)"+(f.still_rising_at_end?", still rising at the end of the forecast ("+f.until_local+")":"")
      :f.trend==="falling"?(f.model_reference?.level_m_taw!=null?"falling "+Math.round((f.model_reference.level_m_taw-f.lowest_m_taw)*100)+" cm in the model, from "+f.model_reference.level_m_taw.toFixed(2)+" m now to "+f.lowest_m_taw.toFixed(2)+" m by ":"falling to "+f.lowest_m_taw.toFixed(2)+" m by ")+f.lowest_local:f.trend==="steady"?"model steady to "+f.until_local+" (peak "+f.peak_m_taw.toFixed(2)+" m)":"peak "+f.peak_m_taw.toFixed(2)+" m at "+f.peak_local+" (no near-current model reference)")+
      (f.model_minus_measured_now_cm!=null&&Math.abs(f.model_minus_measured_now_cm)>=5?", but the model now runs "+Math.abs(f.model_minus_measured_now_cm)+" cm "+(f.model_minus_measured_now_cm>0?"above":"below")+" the measured level, so read the change rather than the height":"")+
      (!reach&&f.peak_below_cm?.watch!=null&&f.trend==="rising"?", "+f.peak_below_cm.watch+" cm below the watch level at its peak":"")+
      (f.catchment_rain_forecast_mm!=null&&f.catchment_rain_forecast_mm>=1?"; "+f.catchment_rain_forecast_mm+" mm of rain forecast over the catchment":""));
  }
  if(v.infocrue)parts.push("InfoCrue: "+v.infocrue.label);
  let out=[...parts.slice(0,3),...optional,...parts.slice(3)];
  for(let i=optional.length;i>0&&out.join("; ").length>590;i--)out=[...parts.slice(0,3),...optional.slice(0,i-1),...parts.slice(3)];
  const text=out.join("; ");
  return(text.length>595?text.slice(0,590).replace(/[;,]?\s+\S*$/,"")+" …":text)+".";
}

// A river filter is a waterway identity, not a text search over nearby station names.
// "Dender" must not include Dendermonde on the Zeeschelde or "Oude Dender".
// The gauge lists use Dutch names, and split the Scheldt: 'Schelde', 'Escaut' and 'Scheldt' are its tidal and its upper part together.
const SCHELDT=["zeeschelde","boven-schelde"];
const RIVER_NAMES={zwalm:["zwalmbeek"],schelde:SCHELDT,scheldt:SCHELDT,escaut:SCHELDT,bovenschelde:["boven-schelde"],"upper scheldt":["boven-schelde"],"haut-escaut":["boven-schelde"],
  "sea scheldt":["zeeschelde"],"escaut maritime":["zeeschelde"],"western scheldt":["westerschelde"],meuse:["maas"],lys:["leie"],dendre:["dender"],yser:["ijzer"],senne:["zenne"],dyle:["dijle"],
  "albert canal":["albertkanaal"],"canal albert":["albertkanaal"]};
const riverName=s=>fold(s).trim().replace(/^(?:(?:river|the|de|la|le|rivier|riviere)\s+)+|^l['’]/,"").replace(/\s+river$/,"");
export function gaugesForRiver(gauges,river){
  const asked=fold(river).trim(),own=gauges.filter(g=>fold(g.river)===asked);if(own.length)return own;
  const name=riverName(river),wanted=Object.hasOwn(RIVER_NAMES,name)?RIVER_NAMES[name]:[name];return gauges.filter(g=>wanted.includes(fold(g.river)));
}
// Rivers whose gauges are Wallonia's: 'no gauge' alone would read as if they had none.
const WALLOON_RIVERS=new Set(["ourthe","vesdre","weser","ambleve","sambre","samber","semois","lesse","warche","hoegne","haine","viroin","mehaigne","sure","ourthe orientale","ourthe occidentale","houille","bocq","molignee","our"]);
const noRiver=river=>"No gauge reporting now has river '"+river+"'. "+(WALLOON_RIVERS.has(riverName(river))?
  "It flows in Wallonia, whose gauges (SPW) are not included because SPW's terms forbid passing that data on; see https://hydrometrie.wallonie.be for them.":
  "Use the Dutch river name (e.g. 'Dender', 'Maas'), a station search or an address.");

export async function riverLevels(client,args,{assets}={}){
  const radius=Math.min(RIVER_LIMITS.radiusKm.max,Math.max(1,num(args?.radius_km)??RIVER_LIMITS.radiusKm.default));
  const limit=Math.min(RIVER_LIMITS.stations.max,Math.max(1,Math.round(num(args?.max_stations)??RIVER_LIMITS.stations.default)));
  const station=typeof args?.station==="string"?args.station.trim().slice(0,80):"",river=typeof args?.river==="string"?args.river.trim().slice(0,60):"";
  const hasPlace=!!(args?.address||args?.latitude!=null||args?.longitude!=null||args?.x_lambert72!=null||args?.y_lambert72!=null);
  if(station&&hasPlace)return{error:"Use a named station or a location for nearby gauges, not both."};
  if(args?.radius_km!=null&&!hasPlace)return{error:"radius_km requires an address or coordinates."};
  if(!station&&!hasPlace&&!river)return{error:"Give an address or coordinates (for the nearest gauges), a station (name or number, e.g. 'Korbeek-Dijle', 'L08_097', 'Huy') or a river (e.g. 'Dijle', with an address to pick the stretch)."};
  // location first (the station layers do not depend on it, so they are read in parallel)
  const [where,...layers]=await Promise.all([hasPlace?resolveLocation(client,args,{area:"belgium",approximate:true}):Promise.resolve(null),...ENABLED.map(k=>stationLayer(client,k))]);
  if(where?.error)return{error:where.error,...(where.location?{location:where.location}:{})};
  const loc=where?.loc||null;
  const failed=ENABLED.filter((k,i)=>layers[i].error).map(k=>KIWIS[k].short);
  const cachedLayers=Object.fromEntries(ENABLED.flatMap((k,i)=>layers[i].source_cache?[[KIWIS[k].short,layers[i].source_cache]]:[]));
  const cacheFallback=Object.entries(cachedLayers).filter(([,v])=>v.status==="last_known_good_after_refresh_failure").map(([k])=>k);
  const all=layers.flatMap(l=>l.stations||[]);
  if(!all.length)return{error:"The gauge services of waterinfo.be did not answer; try again in a minute.",...(Object.keys(cachedLayers).length?{gauge_list_source_cache:cachedLayers}:{})};
  // A provider whose gauge list did not answer must not read as "no such gauge": its gauges are simply unknown right now.
  const downWhy=failed.length?"the "+failed.join(" and ")+" gauge list did not answer just now ("+layers[ENABLED.findIndex((k,i)=>layers[i].error)].error+")":"";
  const notFound=msg=>cacheFallback.length?{error:msg.replace(/\.$/,"")+" in the available gauge lists; the "+cacheFallback.join(" and ")+" list could not be refreshed, so absence is not established.",gauge_list_source_cache:cachedLayers}:failed.length?{error:msg.replace(/\.$/,"")+" among the gauges that answered, but "+downWhy+", so try again in a minute.",services_not_answering:failed}:{error:msg};
  let pool=all.filter(s=>s.value!=null&&currentTime(s.time));
  const retired=all.length-pool.length;
  if(river&&!station){pool=gaugesForRiver(pool,river);if(!pool.length)return failed.length||cacheFallback.length?notFound("No gauge reporting now has river '"+river+"'."):{error:noRiver(river)}}
  let picked,mode;
  if(station){
    const q=fold(station),exact=all.filter(s=>fold(s.station_no)===q);
    const matches=exact.length?exact:all.filter(s=>fold(s.name).includes(q)||fold(s.municipality).includes(q));
    const onRiver=river?gaugesForRiver(matches,river):matches;
    if(river&&matches.length&&!onRiver.length)
      return{error:"Gauge '"+station+"' does not match river '"+river+"'. Published river(s): "+[...new Set(matches.map(s=>s.river).filter(Boolean))].join(", ")+"."};
    const fresh=new Set(pool),byName=onRiver.filter(s=>fresh.has(s));
    if(!byName.length){const any=onRiver[0];
      if(any)return{error:"Gauge "+any.name+" ("+any.station_no+") has not reported in the last "+FRESH_H+" hours (last value "+(utc(any.time)||"unknown")+")."};
      return failed.length||cacheFallback.length?notFound("No gauge matches '"+station+"'")
        :{error:"No gauge matches '"+station+"'. Give the station name as the portals write it (e.g. 'Korbeek-Dijle', 'Werchter', 'Lier'), its number, or an address."}}
    picked=byName.map(s=>({s,d:loc?hav(loc.latitude,loc.longitude,s.lat,s.lon):null})).sort((a,b)=>(a.d??0)-(b.d??0)).slice(0,limit);mode="station";
  }else if(loc){
    const near=pool.map(s=>({s,d:hav(loc.latitude,loc.longitude,s.lat,s.lon)})).sort((a,b)=>a.d-b.d);
    picked=near.filter(x=>x.d<=radius).slice(0,limit);mode="nearest";
    if(!picked.length){
      if((!near.length||near[0].d>RIVER_LIMITS.radiusKm.max)&&(failed.length||cacheFallback.length))return notFound("No gauge reporting now lies within "+RIVER_LIMITS.radiusKm.max+" km.");
      if(!near.length||near[0].d>RIVER_LIMITS.radiusKm.max)return{error:"No gauge reporting now lies within "+RIVER_LIMITS.radiusKm.max+" km. This tool covers the gauges of Flanders and the Flemish waterways (VMM, HIC on waterinfo.be); Wallonia's gauges (SPW, hydrometrie.wallonie.be) may not be passed on without SPW's written permission, so they are not included.",location:clean({latitude:loc.latitude,longitude:loc.longitude,municipality:loc.municipality})};
      picked=near.slice(0,1);mode="nearest_outside_radius";
    }
  }else{picked=pool.slice(0,limit).map(s=>({s,d:null}));mode="river"}
  // details per provider of the chosen gauges: history, status layers, long-term statistics, the publisher's level forecast
  const provs=[...new Set(picked.map(x=>x.s.provider))],now=Date.now();
  const details=await Promise.all(provs.map(async k=>{
    const ss=picked.filter(x=>x.s.provider===k).map(x=>x.s);
    const [hist,status,lt,fc]=await Promise.all([history(client,k,ss.map(s=>s.ts_id)),statusLayer(client,k),longTerm(client,k,ss),
      cachedSource(client.sourceCache,{key:JSON.stringify(["river-forecast",k,ss.map(s=>s.station_no).sort()]),freshSeconds:300,maxAgeSeconds:3600,...SLOW,
        load:async()=>{
          const fl=FORECAST[k]?await forecastLayer(client,k):{by:{}};
          const by=Object.fromEntries(ss.flatMap(s=>fl.by[s.station_no]?[[s.station_no,fl.by[s.station_no]]]:[]));
          const ids=ss.flatMap(s=>{const f=by[s.station_no];return f?.level&&now-f.level.run<=FC_STALE_H*36e5?[f.level.ts_id,f.rain?.ts_id].filter(Boolean):[]});
          const fv=await forecastValues(client,k,ids);
          return {by,values:fv.values,...(fl.error||fv.error?{error:fl.error||fv.error}:{})};
        },
        valid:v=>Object.values(v.by||{}).some(f=>f.level&&Date.now()-f.level.run<=FC_STALE_H*36e5&&v.values?.[f.level.ts_id]?.some(([t])=>t>Date.now()))&&Object.values(v.values||{}).every(a=>Array.isArray(a)&&a.length>0)
      })]);
    return[k,{hist,status,lt,fc:{by:fc.by,values:fc.values},fcError:fc.error||null,fcCache:fc.source_cache}];
  }));
  const D=Object.fromEntries(details);
  // a forecast that could not be read is said to be missing: silence would read as "no forecast for this gauge"
  const fcFailed=provs.filter(k=>D[k].fcError).map(k=>KIWIS[k].short);
  const cachedHistory=Object.fromEntries(provs.flatMap(k=>D[k].hist?.source_cache?[[KIWIS[k].short,D[k].hist.source_cache]]:[]));
  const historyFallback=Object.entries(cachedHistory).filter(([,v])=>v.status==="last_known_good_after_refresh_failure").map(([k])=>k);
  const cachedForecasts=Object.fromEntries(provs.flatMap(k=>D[k].fcCache?[[KIWIS[k].short,D[k].fcCache]]:[]));
  const fcFallback=Object.entries(cachedForecasts).filter(([,v])=>v.status==="last_known_good_after_refresh_failure").map(([k])=>k);
  const detailsFailed=provs.flatMap(k=>[
    ...(D[k].hist?.error?["24-hour history"]:[]),
    ...(D[k].status?.error?["official status"]:[]),
    ...(D[k].lt?.error?["long-term statistics"]:[])
  ].map(detail=>({provider:KIWIS[k].short,detail})));
  const views=picked.map(({s,d})=>{const x=D[s.provider];return view(s,d,x.hist,x.status?.by?.[s.provider==="spw"?null:s.station_no],x.lt?.[s.station_no],
    s.provider==="spw"&&s.basin?x.status?.by?.[s.basin]?.["00-Statut.InfoCrue.O"]:null,x.fc)});
  const facts=views.map(fact);
  if(historyFallback.length)facts.unshift("History refresh failed for "+historyFallback.join(" and ")+"; cached readings retain original timestamps; unavailable windows are withheld.");
  if(fcFallback.length)facts.unshift("Forecast refresh failed for "+fcFallback.join(" and ")+"; the cached forecast retains its original model run and validity timestamps.");
  if(cacheFallback.length)facts.unshift("Gauge-list refresh failed for "+cacheFallback.join(" and ")+"; previously validated gauge observations retain their original timestamps and the same three-hour freshness limit.");
  if(mode==="nearest_outside_radius")facts.unshift("No gauge reporting now lies within "+radius+" km; the nearest one is "+views[0].distance_km+" km away.");
  const assessed=views.filter(v=>v.above_threshold!=null),watch=assessed.filter(v=>v.above_threshold!=="none"),fcw=views.filter(v=>v.forecast_status?.highest_code_expected>0||v.level_forecast?.reaches);
  const unavailable=views.length-assessed.length;
  if(views.length>1){
    const comparison=!assessed.length?"Threshold exceedance cannot be evaluated for any of these "+views.length+" gauges":
      watch.length?watch.length+" of "+assessed.length+" assessed gauges are at or above a published threshold":
      (assessed.length===1?"The one gauge that could be assessed is not":"None of the "+assessed.length+" assessed gauges is")+" at or above a published watch or alarm level";
    facts.push(comparison+(unavailable&&assessed.length?"; "+unavailable+" of "+views.length+" gauges could not be assessed":"")+
      (fcw.length?"; a forecast raises the status at "+fcw.map(v=>v.name).join(", "):"")+".");
  }
  if(failed.length)facts.push("Incomplete: "+downWhy.replace(/^the/,"The")+"; its gauges are missing from this answer, so ask again in a minute"+(mode==="station"?".":" for the full picture."));
  if(fcFailed.length)facts.push("The "+fcFailed.join(" and ")+" water-level forecast could not be read just now ("+D[provs.find(k=>D[k].fcError)].fcError+"); the levels above are measured only, so ask again in a minute for the forecast.");
  if(detailsFailed.length)facts.push("Incomplete: "+detailsFailed.map(x=>x.provider+" "+x.detail).join(", ")+" could not be read; unavailable trends and statuses are not inferred from the latest gauge reading.");
  const place=loc?await placeContext(client,assets,loc).catch(()=>null):null;
  if(/Waals|Wallon/i.test(place?.region||""))facts.push("This place is in Wallonia: its own river gauges (SPW, hydrometrie.wallonie.be) are not included, because SPW's terms forbid passing that data on; the gauges above are Flemish ones nearby.");
  else if(/Brussel|Bruxelles/i.test(place?.region||""))facts.push("Brussels' own gauges (Flowbru) are not included; the gauges above are on the canal and around the region.");
  const d=new Date().toISOString().slice(0,10);
  return clean({key_facts:facts.slice(0,10),complete:historyFallback.length||fcFailed.length||fcFallback.length||failed.length||cacheFallback.length||detailsFailed.length||views.some(v=>v.latest.vertical_reference==="unknown"||v.history_note||v.official_status?.stale)?false:null,
    location:loc?clean({...loc,x_lambert72:loc.x,y_lambert72:loc.y,x:undefined,y:undefined,geocoded:undefined}):null,place,
    search:clean({mode,radius_km:loc?radius:null,river:river||null,gauges_reporting_now:pool.length,gauges_not_reporting:retired,services_not_answering:failed.length?failed:null,
      gauge_list_attempts:layers.some(l=>l.attempts>1)?Object.fromEntries(ENABLED.map((k,i)=>[k,layers[i].attempts??1])):null,
      forecasts_not_answering:fcFailed.length?fcFailed:null,details_not_answering:detailsFailed.length?detailsFailed:null}),
    gauges:views,
    ...(Object.keys(cachedLayers).length?{gauge_list_source_cache:cachedLayers}:{}),
    ...(Object.keys(cachedForecasts).length?{forecast_source_cache:cachedForecasts}:{}),
    ...(Object.keys(cachedHistory).length?{history_source_cache:cachedHistory}:{}),
    definitions:{level_m_taw:"Water level in metres above the Belgian reference level TAW/DNG (Tweede Algemene Waterpassing = Deuxième Nivellement Général). Levels at different gauges are not comparable as depths: each river bed has its own height.",
      level_above_gauge_zero_m:"The gauge's own reading above its zero; level_m_taw = reading + gauge_zero_m_taw.",
      watch_alarm:"Watch (waakpeil) and alarm (alarmpeil) levels are the publisher's operational thresholds for that gauge; they are not flood maps for a building.",
      alarm_status:"The publisher's own status: 0 normal, 1-3 alarm levels (1 lowest), -1 not determined. Forecast statuses come from the publisher's short-term flood forecasts.",
      forecast_change:"change_to_peak_cm uses change_to_peak_reference; change_from_model_to_peak_cm and change_from_measured_to_peak_cm are separate. A model reference is the closest forecast sample within 45 minutes of now, not a contemporaneous observation or a bias correction.",
      usual_range:"The band holding the level 80 % of the time over the publisher's long-term statistics."},
    note:"Measured values are provisional (not yet validated). This tool reports gauges, not whether a specific address will flood: use flood_risk for the official flood-prone maps in Flanders. Not included: Wallonia's gauges (SPW's terms forbid passing them on without permission; see hydrometrie.wallonie.be) and Brussels' own gauges (Flowbru).",
    provenance:{source:"VMM and HIC via waterinfo.be (Flanders)",licence:"Modellicentie Gratis Hergebruik (free reuse, attribution required)",
      services:views.map(v=>v.provider).filter((x,i,a)=>a.indexOf(x)===i).map(k=>KIWIS[k.toLowerCase()].name),
      citation:"Water levels from "+[...new Set(views.map(v=>v.provider))].join(", ")+" (KiWIS web services), provisional measurements, retrieved "+d+"."}});
}
