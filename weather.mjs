// weather: the weather at a place in Belgium from the Royal Meteorological Institute (KMI/IRM) open data, as an answer: what is measured
// now at the nearest station, what the last 24 hours and the last week brought, and what KMI's ALARO model forecasts for the next 48 hours
// at that point.
//
// Sources (KMI/IRM, CC BY 4.0, opendata.meteo.be, GeoServer WFS/WMS), read live and edge-cached:
// - synop:synop_data       hourly observations of about 30 synoptic stations (temperature, wind, humidity, pressure, cloud cover,
//                          precipitation in 6- or 12-hour totals)
// - aws:aws_1day           daily totals of the automatic weather stations (rain, max/min temperature, sunshine, gusts)
// - alaro:* (WMS)          the ALARO forecast model, hourly fields for about 60 hours from each run, read at the point
//
// Pitfalls handled here, which a plain client gets wrong:
// - ALARO's Total_precipitation is ACCUMULATED since the start of the run, in METRES of water: 0.0086 means 8.6 mm so far. Rain in an
//   interval is the difference of two steps x 1000 (checked against an independent model at the same point: 3.0 vs 2.9 mm).
//   Interpolation can make the accumulation dip by a hair; negative differences are 0.
// - ALARO temperatures are in kelvin; winds are u/v components (towards east/north), turned here into a speed and the compass
//   direction the wind comes FROM.
// - A WMS GetFeatureInfo answers one time per request, so the forecast is sampled: 3-hourly for 24 hours, then 6- and 12-hourly.
//   Temperature extremes come from those samples plus the model's own max/min over the hour before each sample, so a short peak
//   between samples can be missed; rain totals are exact (accumulation differences).
// - Synop precipitation is reported only at 00/06/12/18 UTC with a period code (1 = 6 h, 2 = 12 h, ...); a "last 24 hours" total is
//   assembled from non-overlapping periods, or not given.
// - KMI's weather warnings are not in opendata.meteo.be; KMI publishes them through EUMETNET's MeteoAlarm feed, read here (below).
//
// Official warnings: MeteoAlarm's Belgium feed (feeds.meteoalarm.org, the CAP warnings KMI sends, per province plus the coast). Its terms
// (meteoalarm.org, Terms and Conditions §5, read 2026-11-15) allow redistribution under CC BY 4.0 with conditions this tool meets: the
// warning text goes out unchanged next to any summary, KMI is named, the time of issue is given, www.meteoalarm.org is linked, MeteoAlarm's
// disclaimer is included verbatim, and the delay stays under five minutes (60-second edge cache). Pitfalls handled:
// - the feed keeps warnings past their end time; a warning counts only while `expires` is in the future
// - green ("no particular awareness") is an issued state, not a warning; "no warning" is said only when the feed was actually read
// - KMI warns per province (NUTS2); the two Brabants and Brussels share one area (BE004), and the coast is a zone of its own (BE801)
import { _dov } from "./dov.mjs";
import { placeContext } from "./place.mjs";
const {getJson,resolveLocation,clean,round,num,DAY}=_dov;

const K="https://opendata.meteo.be/service";
const MA="https://feeds.meteoalarm.org/api/v1/warnings/feeds-belgium";
const dayValue=(week,date,key)=>{const v=week.days?.find(r=>r.date===date)?.[key];return typeof v==="number"?" ("+v+" °C)":""};
export const WEATHER_HOSTS=Object.freeze(["opendata.meteo.be","feeds.meteoalarm.org"]);
export const MA_DISCLAIMER="Time delays between this website and the www.meteoalarm.org website are possible. For the most up-to-date awareness information as published by the participating National Meteorological and Hydrological Services, please refer to www.meteoalarm.org.";
// KMI's warning area for a municipality: the first digits of its NIS code give the province
const AREA_BY_NIS=[[/^1/,"BE21","province of Antwerp"],[/^2[1-5]/,"BE004","Brabant (Brussels, Flemish Brabant and Walloon Brabant)"],[/^3/,"BE25","province of West Flanders"],
  [/^4/,"BE23","province of East Flanders"],[/^5/,"BE32","province of Hainaut"],[/^6/,"BE33","province of Liège"],[/^7/,"BE22","province of Limburg"],
  [/^8/,"BE34","province of Luxembourg"],[/^9/,"BE35","province of Namur"]];
// the coastal municipalities, which also fall in KMI's coastal warning zone
const COAST_NIS=new Set(["38008","38014","38016","35011","35013","35002","35029","31004","31005","31043"]);
export function warningAreas(nis){
  const n=String(nis||"");const a=AREA_BY_NIS.find(([re])=>re.test(n));if(!a)return[];
  return[{code:a[1],name:a[2]},...(COAST_NIS.has(n)?[{code:"BE801",name:"coastal zone"}]:[])];
}
const LEVEL={1:"green",2:"yellow",3:"orange",4:"red"};
const knownAreas=new Set([...AREA_BY_NIS.map(x=>x[1]),"BE801"]);
const dated=v=>typeof v==="string"&&/T.*(?:Z|[+-]\d{2}:?\d{2})$/i.test(v)?Date.parse(v):NaN;
const capKey=(sender,id,sent)=>typeof sender==="string"&&sender.trim()&&typeof id==="string"&&id.trim()&&Number.isFinite(dated(sent))?JSON.stringify([sender,id,dated(sent)]):null;
/** Resolve CAP message lifecycle before filtering by province or expiry. */
export function interpretWarnings(entries,areas,now=Date.now()){
  const codes=new Set(areas.map(a=>a.code)),out=[],by=new Map(),conflicts=new Set(),superseded=new Set(),issues=[];
  const issue=reason=>issues.push(reason);
  for(const w of entries){
    const a=w?.alert;
    if(!a||typeof a!=="object"){issue("missing CAP alert");continue}
    if(["Exercise","System","Test","Draft"].includes(a.status))continue;
    if(a.status!=="Actual"){issue("unknown CAP status");continue}
    if(a.scope==="Private"||a.scope==="Restricted")continue;
    if(a.scope!=="Public"){issue("unknown CAP scope");continue}
    if(a.msgType==="Ack"||a.msgType==="Error")continue;
    const k=capKey(a.sender,a.identifier,a.sent);
    if(!k||dated(a.sent)>now+5*60e3||!["Alert","Update","Cancel"].includes(a.msgType)){issue("invalid CAP identity, issue time or message type");continue}
    if(by.has(k)&&JSON.stringify(by.get(k))!==JSON.stringify(a)){conflicts.add(k);issue("conflicting duplicate CAP identity");continue}
    by.set(k,a);
  }
  for(const [k,a] of by){
    if(conflicts.has(k)||!["Update","Cancel"].includes(a.msgType))continue;
    const refs=typeof a.references==="string"?a.references.trim().split(/\s+/):Array.isArray(a.references)?a.references:[];
    if(!refs.length){issue("update or cancellation without references");continue}
    for(const ref of refs){
      const parts=typeof ref==="string"?ref.split(","):[];
      const id=parts.length===3?capKey(...parts):null;
      // Do not suppress a different sender's warning or a newer message
      // based on an unverified reference.
      if(!id||parts[0]!==a.sender||dated(parts[2])>dated(a.sent)||id===k){issue("invalid CAP reference");continue}
      superseded.add(id);
    }
  }
  for(const [k,a] of by){
    if(conflicts.has(k)||superseded.has(k)||a.msgType==="Cancel")continue;
    const infos=Array.isArray(a.info)?a.info.filter(i=>i&&typeof i==="object"):[];
    const en=infos.find(i=>/^en/i.test(i.language||""))||infos[0];
    if(!en){issue("missing warning information");continue}
    const exp=dated(en.expires);
    if(Number.isFinite(exp)&&exp<=now)continue;
    const onset=dated(en.onset??en.effective??a.sent);
    if(!Number.isFinite(exp)||!Number.isFinite(onset)||exp<=onset){issue("invalid warning validity period");continue}
    const aa=Array.isArray(en.area)?en.area:[],geo=[...new Set(aa.flatMap(x=>Array.isArray(x?.geocode)?x.geocode.map(g=>String(g?.value??"").trim()).filter(Boolean):[]))];
    const areaKnown=aa.length>0&&aa.every(x=>Array.isArray(x?.geocode)&&x.geocode.some(g=>knownAreas.has(String(g?.value??"").trim())));
    if(!areaKnown)issue("warning area not mapped");
    if(codes.size&&areaKnown&&!geo.some(g=>codes.has(g)))continue;
    const p=Object.fromEntries((Array.isArray(en.parameter)?en.parameter:[]).filter(x=>x?.valueName).map(x=>[x.valueName,x.value]));
    const lvl=num(String(p.awareness_level||"").split(";")[0]),type=String(p.awareness_type||"").split(";")[1]?.trim()||en.event||null;
    if(!Number.isInteger(lvl)||!Object.hasOwn(LEVEL,lvl)){issue("unrecognised warning level");continue}
    const orig=lang=>{const i=infos.find(x=>x.language===lang);return i?clean({headline:i.headline,event:i.event,description:i.description,instruction:i.instruction}):null};
    out.push({level:lvl,colour:LEVEL[lvl],type,area:aa.map(x=>x?.areaDesc).filter(Boolean).join(", "),area_codes:geo,area_verified:areaKnown,onset,expires:exp,sent:a.sent,
      in_force:onset<=now,identifier:a.identifier,severity:en.severity||null,certainty:en.certainty||null,urgency:en.urgency||null,web:en.web||null,
      original:clean({"en-GB":orig("en-GB"),"nl-BE":orig("nl-BE"),"fr-BE":orig("fr-BE"),"de-DE":orig("de-DE")})});
  }
  out.sort((x,y)=>y.level-x.level||x.onset-y.onset);
  return{warnings:out,complete:issues.length===0,issues:[...new Set(issues)],superseded_messages:[...by.keys()].filter(k=>superseded.has(k)).length};
}
export async function kmiWarnings(client,areas,now=Date.now()){
  const r=await getJson(client,MA,{maxBytes:4<<20,ttl:60});
  if(r.error)return{error:r.error};
  if(!Array.isArray(r.json?.warnings))return{error:"MeteoAlarm answered without a warning list"};
  return interpretWarnings(r.json.warnings,areas,now);
}
const FC_STEPS=[0,3,6,9,12,15,18,21,24,36,48];
const LAYERS=["2_m_temperature","2_m_Max_temp_since_ppp","2_m_Min_temp_since_ppp","Total_precipitation","10_m_u__wind_component","10_m_v__wind_component",
  "SBL_Zonal_gust","SBL_Meridian_gust","Inst_flx_Tot_Cld_cover","2m_Relative_humidity","Large_scale_snow","Convective_snow"].map(l=>"alaro:"+l);

const hav=(a,b,c,d)=>{const R=6371,t=Math.PI/180,s=Math.sin((c-a)*t/2)**2+Math.cos(a*t)*Math.cos(c*t)*Math.sin((d-b)*t/2)**2;return 2*R*Math.asin(Math.sqrt(s))};
const HOUR_MS=3.6e6;
const local=(t,opts={})=>new Intl.DateTimeFormat("en-GB",{timeZone:"Europe/Brussels",weekday:opts.day?"short":undefined,day:"numeric",month:"short",hour:"2-digit",minute:"2-digit",hour12:false}).format(new Date(t));
const iso=t=>new Date(t).toISOString().slice(0,16)+"Z";
const COMPASS=["N","NNE","NE","ENE","E","ESE","SE","SSE","S","SSW","SW","WSW","W","WNW","NW","NNW"];
const compass=deg=>deg==null?null:COMPASS[Math.round(((deg%360)+360)%360/22.5)%16];
const kmh=ms=>ms==null?null:Math.round(ms*3.6);
const OKTAS=o=>o==null?null:o===0?"clear sky":o<=2?"mostly clear":o<=5?"partly cloudy":o<=7?"mostly cloudy":o===8?"overcast":"sky obscured (fog)";
// KMI's published SYNOP dictionary documents these period codes.
const RANGE_H={1:6,2:12,4:24};
const scalar=v=>(typeof v==="number"||typeof v==="string")?num(v):null;
const nonnegative=v=>{const n=scalar(v);return n!==null&&n>=0?n:null};
const bounded=(v,a,b)=>{const n=scalar(v);return n!==null&&n>=a&&n<=b?n:null};
function observedWind(r){
  const v=nonnegative(r.wind_speed),unit=scalar(r.wind_speed_unit),d=scalar(r.wind_direction);
  const ms=v===null?null:unit===0||unit===1?v:unit===3||unit===4?v*0.514444:null;
  return clean({wind_kmh:kmh(ms),wind_from:d===999?"variable":d===0?"calm":d!==null&&d>0&&d<=360?compass(d):null,
    wind_direction_deg:d!==null&&d>0&&d<=360?d:null,wind_direction_code:d===999||d===0?d:null,
    wind_unit_status:v!==null&&ms===null?"unknown source wind-speed unit; speed withheld":null,gust_kmh:kmh(nonnegative(r.wind_peak_speed))});
}
const synFields=["temp","temp_min","temp_max","precip_quantity","precip_range","wind_speed","wind_speed_unit","wind_direction","wind_peak_speed","humidity_relative","pressure","cloudiness"];
function synObservations(rows,code,now){
  const by=new Map(),conflicts=new Set();
  for(const row of rows){
    if(String(row.code)!==String(code))continue;
    const t=typeof row.timestamp==="string"&&/T.*(?:Z|[+-]\d{2}:?\d{2})$/i.test(row.timestamp)?Date.parse(row.timestamp):NaN;
    if(!Number.isFinite(t)||t>now)continue;
    if(by.has(t)&&synFields.some(f=>scalar(by.get(t)[f])!==scalar(row[f])))conflicts.add(t);
    else if(!by.has(t))by.set(t,{...row,t});
  }
  for(const t of conflicts)by.delete(t);
  return {rows:[...by.values()].sort((a,b)=>a.t-b.t),conflicting_timestamps:[...conflicts].sort((a,b)=>a-b).map(iso)};
}

async function wfs(client,ws,type,{cql,props,count=200,ttl}){
  const q=new URLSearchParams({service:"WFS",version:"2.0.0",request:"GetFeature",typenames:ws+":"+type,outputFormat:"application/json",count:String(count)});
  if(cql)q.set("CQL_FILTER",cql);if(props)q.set("propertyName",props.join(","));
  const r=await getJson(client,K+"/"+ws+"/ows?"+q,{maxBytes:1<<20,ttl});
  if(r.error)return{error:r.error};
  if(!Array.isArray(r.json?.features))return{error:"KMI answered without features"};
  return{rows:r.json.features.map(f=>({...f.properties,lon:f.geometry?.coordinates?.[0],lat:f.geometry?.coordinates?.[1]}))};
}
const stations=async(client,ws)=>{const r=await wfs(client,ws,ws+"_station",{ttl:7*DAY});return r.error?r:{rows:r.rows.filter(s=>!s.date_end&&s.lat&&s.lon)}};

/** The ALARO run on offer: start (the run time) and end of the hourly time dimension. */
async function alaroRun(client){
  const r=await client.get(K+"/alaro/2_m_temperature/wms?service=WMS&version=1.3.0&request=GetCapabilities",{maxBytes:1<<20,ttl:1800});
  if(r.error)return{error:r.error};
  const m=r.text.match(/<Dimension name="time"[^>]*>\s*([0-9T:.\-Z]+)\/([0-9T:.\-Z]+)\/PT1H/);
  if(!m)return{error:"KMI's forecast service did not state its forecast times"};
  return{start:Date.parse(m[1]),end:Date.parse(m[2])};
}
async function alaroAt(client,lat,lon,t){
  const la=round(lat,3),lo=round(lon,3);   // ~100 m: nearby questions share the edge cache; the model cell is far larger
  const q=new URLSearchParams({service:"WMS",version:"1.3.0",request:"GetFeatureInfo",layers:LAYERS.join(","),query_layers:LAYERS.join(","),styles:"",crs:"EPSG:4326",
    bbox:[la-0.001,lo-0.001,la+0.001,lo+0.001].map(v=>v.toFixed(4)).join(","),width:"1",height:"1",i:"0",j:"0",info_format:"application/json",feature_count:"20",time:new Date(t).toISOString()});
  const r=await getJson(client,K+"/alaro/wms?"+q,{maxBytes:64*1024,ttl:1800});
  if(r.error)return{error:r.error};
  const f=r.json?.features||[];
  // values come back without layer names, one feature per layer in request order: trusted only when the count matches
  if(f.length!==LAYERS.length)return{error:"KMI answered "+f.length+" values for "+LAYERS.length+" forecast fields"};
  const v=f.map(x=>num(Object.values(x.properties||{})[0]));
  return{t,tK:v[0],tmaxK:v[1],tminK:v[2],acc:v[3],u:v[4],w:v[5],gu:v[6],gv:v[7],cloud:v[8],rh:v[9],snow:v[10]!=null&&v[11]!=null?v[10]+v[11]:null};
}
/** At most n requests at a time: KMI's server refuses connections from a client that opens many at once. */
async function inBatches(items,n,fn){const out=[];for(let i=0;i<items.length;i+=n)out.push(...await Promise.all(items.slice(i,i+n).map(fn)));return out}
const C=k=>k==null||k<150||k>350?null:k-273.15;
const speed=(u,v)=>u==null||v==null?null:Math.hypot(u,v);
const fromDeg=(u,v)=>u==null||v==null||(u===0&&v===0)?null:(270-Math.atan2(v,u)*180/Math.PI+360)%360;

// A difference of cumulative values covers the actual interval between the
// two readings, not necessarily one nominal sample step. Never allocate an
// interval that straddles a summary boundary or treat a missing value as zero.
function accumulationCoverage(steps,from,to,field){
  let hours=0,total=0;
  for(const x of steps){
    const start=Date.parse(x.precip_since_utc);
    if(start>=from&&x.t<=to&&x.t>start&&Number.isFinite(x[field])){
      hours+=(x.t-start)/HOUR_MS;total+=x[field];
    }
  }
  return{hours,total:hours?round(total,1):null,complete:hours===(to-from)/HOUR_MS};
}
function summarise(steps,from,to,expectedSamples){
  const s=steps.filter(x=>x.t>from&&x.t<=to);if(!s.length)return null;
  const temps=s.flatMap(x=>[x.temp_c,x.hour_max_c,x.hour_min_c]).filter(Number.isFinite);
  const tempSamples=s.filter(x=>[x.temp_c,x.hour_max_c,x.hour_min_c].some(Number.isFinite)).length;
  const rain=accumulationCoverage(s,from,to,"precip_mm"),snow=accumulationCoverage(s,from,to,"snow_mm"),gust=Math.max(...s.map(x=>x.gust_kmh??0));
  return clean({from_utc:iso(from),to_utc:iso(to),temp_min_c:temps.length?round(Math.min(...temps),1):null,temp_max_c:temps.length?round(Math.max(...temps),1):null,
    forecast_samples:s.length,expected_samples:expectedSamples,temperature_samples:tempSamples,
    precip_mm:rain.complete?rain.total:null,precip_available_mm:rain.complete?null:rain.total,
    precip_coverage_hours:rain.hours,precip_complete:rain.complete,
    snow_water_mm:snow.complete&&snow.total>=0.1?snow.total:null,snow_coverage_hours:snow.hours,
    max_gust_kmh:gust||null,complete:tempSamples===expectedSamples&&rain.complete?null:false});
}
const temperatureFact=s=>s.temp_min_c!=null&&s.temp_max_c!=null?s.temp_min_c+" to "+s.temp_max_c+" °C":"temperature unavailable";
const rainFact=s=>s.precip_complete?s.precip_mm+" mm of precipitation":
  s.precip_coverage_hours?s.precip_available_mm+" mm of precipitation over "+s.precip_coverage_hours+" of 24 h (full-window total unavailable)":"precipitation unavailable";

export async function weather(client,args,{assets}={}){
  const w=await resolveLocation(client,args,{area:"belgium",approximate:true});if(w.error)return{error:w.error,...(w.location?{location:w.location}:{})};
  const loc=w.loc,now=Date.now(),h0=Math.floor(now/HOUR_MS)*HOUR_MS;
  // warnings and the place first: the forecast samples come last, so a tight request budget can only shorten the forecast
  const [syn,aws,run,warn,place]=await Promise.all([stations(client,"synop"),stations(client,"aws"),alaroRun(client),kmiWarnings(client,[],now),
    placeContext(client,assets,loc).catch(()=>null)]);
  const near=list=>(list.rows||[]).map(s=>({...s,d:hav(loc.latitude,loc.longitude,s.lat,s.lon)})).sort((a,b)=>a.d-b.d);
  // the 7-day summary comes from the nearest automatic station, but not from one so far away that it describes another region
  const synNear=near(syn).slice(0,2),awsNear=near(aws).find(s=>s.d<=40);
  const since=iso(h0-27*HOUR_MS).replace("Z",":00Z"),day0=new Date(h0-8*24*HOUR_MS).toISOString().slice(0,10)+"T00:00:00Z";
  const steps=run.error?[]:FC_STEPS.map(h=>h0+h*HOUR_MS).filter(t=>t>=run.start&&t<=run.end);
  const [obs,daily,fc]=await Promise.all([
    synNear.length?wfs(client,"synop","synop_data",{cql:"code IN ("+synNear.map(s=>s.code).join(",")+") AND timestamp >= '"+since+"'",count:120,ttl:900,
      props:["code","timestamp","temp","temp_min","temp_max","precip_quantity","precip_range","wind_speed","wind_speed_unit","wind_direction","wind_peak_speed","humidity_relative","pressure","cloudiness"]}):Promise.resolve({error:"no synoptic station list"}),
    awsNear?wfs(client,"aws","aws_1day",{cql:"code = "+awsNear.code+" AND timestamp >= '"+day0+"'",count:20,ttl:3*3600,
      props:["code","timestamp","precip_quantity","temp_max","temp_min","temp_avg","sun_duration","wind_gusts_speed"]}):Promise.resolve(null),
    inBatches(steps,4,t=>alaroAt(client,loc.latitude,loc.longitude,t))
  ]);
  if((obs.error||!obs.rows?.length)&&!fc.some(x=>!x.error))return{error:"KMI's open-data services did not answer"+(obs.error?" ("+obs.error+")":"")+"; try again in a minute.",location:loc};

  // ---- observed now and last 24 h at the nearest synoptic station that reports
  let station=null,now_=null,last24=null;
  for(const s of synNear){
    const evidence=synObservations(obs.rows||[],s.code,now),rows=evidence.rows;
    const latest=[...rows].reverse().find(r=>scalar(r.temp)!=null);
    if(!latest||now-latest.t>3*HOUR_MS)continue;
    station=s;
    const oktas=bounded(latest.cloudiness,0,9);
    now_=clean({time_utc:iso(latest.t),time_local:local(latest.t),temp_c:round(scalar(latest.temp),1),humidity_pct:round(bounded(latest.humidity_relative,0,100),0),
      ...observedWind(latest),pressure_hpa_sea_level:round(nonnegative(latest.pressure),1),cloud_cover_oktas:oktas,sky:OKTAS(oktas),age_minutes:Math.round((now-latest.t)/60000),conflicting_report_timestamps:evidence.conflicting_timestamps});
    const day=rows.filter(r=>r.t>latest.t-24*HOUR_MS&&r.t<=latest.t&&scalar(r.temp)!=null);
    const tempHours=new Set(day.filter(r=>(latest.t-r.t)%HOUR_MS===0).map(r=>r.t)).size;
    // precipitation: non-overlapping reported periods ending at the latest report, adding up to exactly 24 h
    // (Belgian stations send 12-hour totals at 06 and 18 UTC and 6-hour totals at 00 and 12 UTC, so a 24-hour window usually ends at
    // 06 or 18 UTC: the newest end point that adds up is used)
    const rep=rows.filter(r=>nonnegative(r.precip_quantity)!==null&&Object.hasOwn(RANGE_H,r.precip_range));let total=null,end=null;
    for(const last of [...rep].reverse()){
      let t=last.t,cover=0,sum=0,ok=true;
      while(cover<24){const r=rep.find(x=>x.t===t&&RANGE_H[x.precip_range]<=24-cover);if(!r){ok=false;break}
        sum+=nonnegative(r.precip_quantity);cover+=RANGE_H[r.precip_range];t-=RANGE_H[r.precip_range]*HOUR_MS}
      if(ok){total=round(sum,1);end=last.t;break}
    }
    last24=clean({temp_min_c:day.length?round(Math.min(...day.map(r=>scalar(r.temp))),1):null,temp_max_c:day.length?round(Math.max(...day.map(r=>scalar(r.temp))),1):null,
      basis:"hourly readings",temperature_samples:tempHours,expected_hourly_samples:24,temperature_complete:tempHours===24,precip_mm:total,precip_period:end?"24 h to "+local(end-10*60000)+" Brussels time":null,precip_report_time_utc:end?iso(end):null,precip_window_from_utc:end?iso(end-24*HOUR_MS-10*60000):null,precip_window_to_utc:end?iso(end-10*60000):null,max_gust_kmh:day.some(r=>nonnegative(r.wind_peak_speed)!==null)?kmh(Math.max(...day.map(r=>nonnegative(r.wind_peak_speed)??0))):null});
    break;
  }
  // ---- last 7 days at the nearest automatic weather station (daily rows dated by their day; values summed/extremes of 10-min data)
  const firstDate=new Date(now-7*DAY*1000).toISOString().slice(0,10),lastDate=new Date(now-DAY*1000).toISOString().slice(0,10);
  const byDate=new Map(),conflicts=new Set(),dailyValues=r=>JSON.stringify([r.precip_quantity,r.temp_max,r.temp_min,r.sun_duration,r.wind_gusts_speed]);
  for(const r of daily?.rows||[]){
    const date=String(r.timestamp).slice(0,10);
    if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||date<firstDate||date>lastDate)continue;
    if(byDate.has(date)&&dailyValues(byDate.get(date))!==dailyValues(r))conflicts.add(date);
    else if(!byDate.has(date))byDate.set(date,{...r,date});
  }
  for(const date of conflicts)byDate.delete(date);
  const days=[...byDate.values()].sort((a,b)=>a.date.localeCompare(b.date));
  const rainDays=days.filter(r=>num(r.precip_quantity)!=null&&num(r.precip_quantity)>=0);
  const rainTotal=rainDays.length?round(rainDays.reduce((n,r)=>n+num(r.precip_quantity),0),1):null;
  const rainy=rainDays.filter(r=>num(r.precip_quantity)>=1).length,rainComplete=rainDays.length===7;
  const week=awsNear&&days.length?clean({station:awsNear.name,station_code:awsNear.code,distance_km:round(awsNear.d,1),
    period_from:firstDate,period_to:lastDate,days_reported:days.length,expected_days:7,days_with_precipitation_data:rainDays.length,precip_complete:rainComplete,
    days:days.map(r=>clean({date:r.date,precip_mm:num(r.precip_quantity)>=0&&num(r.precip_quantity)!=null?round(r.precip_quantity,1):null,temp_max_c:round(r.temp_max,1),temp_min_c:round(r.temp_min,1),sunshine_h:r.sun_duration!=null?round(r.sun_duration/60,1):null,max_gust_kmh:r.wind_gusts_speed!=null?kmh(r.wind_gusts_speed):null})),
    total_precip_mm:rainComplete?rainTotal:null,days_with_rain:rainComplete?rainy:null,
    observed_precip_mm:rainComplete?null:rainTotal,observed_days_with_rain:rainComplete?null:rainy,
    warmest:days.reduce((a,r)=>r.temp_max!=null&&(a==null||r.temp_max>a.temp_max)?r:a,null)?.date,coldest:days.reduce((a,r)=>r.temp_min!=null&&(a==null||r.temp_min<a.temp_min)?r:a,null)?.date}):null;

  // ---- forecast at the point
  const ok=fc.filter(x=>!x.error);
  const fsteps=ok.map((x,i)=>{const prev=i?ok[i-1]:null;
    return clean({t:x.t,time_utc:iso(x.t),time_local:local(x.t,{day:true}),temp_c:C(x.tK)!=null?round(C(x.tK),1):null,hour_max_c:C(x.tmaxK)!=null?round(C(x.tmaxK),1):null,hour_min_c:C(x.tminK)!=null?round(C(x.tminK),1):null,
      precip_mm:prev&&x.acc!=null&&prev.acc!=null?round(Math.max(0,(x.acc-prev.acc)*1000),1):null,precip_since_utc:prev?iso(prev.t):null,
      snow_mm:prev&&x.snow!=null&&prev.snow!=null?round(Math.max(0,(x.snow-prev.snow)*1000),1):null,
      wind_kmh:kmh(speed(x.u,x.w)),wind_from:compass(fromDeg(x.u,x.w)),gust_kmh:kmh(speed(x.gu,x.gv)),cloud_cover_pct:x.cloud!=null?Math.round(x.cloud*100):null,humidity_pct:x.rh!=null?Math.round(x.rh):null})});
  const next24=fsteps.length?summarise(fsteps,h0,h0+24*HOUR_MS,FC_STEPS.filter(h=>h>0&&h<=24).length):null,after=fsteps.length?summarise(fsteps,h0+24*HOUR_MS,h0+48*HOUR_MS,FC_STEPS.filter(h=>h>24&&h<=48).length):null;
  const firstRain=fsteps.find(x=>(x.precip_mm??0)>=0.5);
  const fcErr=fc.find(x=>x.error)?.error||run.error;

  // ---- official warnings for this place's KMI warning area(s)
  const areas=warningAreas(place?.nis_code),codes=new Set(areas.map(a=>a.code));
  const mine=warn.error?null:warn.warnings.filter(x=>!codes.size||!x.area_verified||x.area_codes.some(c=>codes.has(c)));
  const active=(mine||[]).filter(x=>x.level>=2),areaName=areas.length?areas.map(a=>a.name).join(" and "):"Belgium (the place could not be matched to a warning area)";
  const shown=mine?.slice(0,8)||[];
  const warnings=mine?clean({area:areaName,area_codes:areas.map(a=>a.code),
    total_messages:mine.length,returned_messages:shown.length,active_warnings:active.length,omitted_messages:mine.length-shown.length,
    ...(mine.length>shown.length?{truncation_note:"Only the first eight messages are included, ordered by severity. Consult the official warning site for the complete original warnings."}:{}),
    complete:warn.complete,issues:warn.issues,superseded_messages:warn.superseded_messages,
    summary:active.length?active.length+" warning"+(active.length>1?"s":"")+" of yellow or higher":warn.complete?"no yellow, orange or red warning":"warning status incomplete; absence not established",
    items:shown.map(x=>clean({level:x.colour,level_code:x.level,hazard:x.type,area:x.area,area_verified:x.area_verified,status:x.in_force?"in force":"announced",
      from_utc:iso(x.onset),from_local:local(x.onset,{day:true}),until_utc:iso(x.expires),until_local:local(x.expires,{day:true}),issued:x.sent,
      severity:x.severity,certainty:x.certainty,urgency:x.urgency,identifier:x.identifier,more:x.web,original_text:x.original})),
    source:"Royal Meteorological Institute of Belgium (KMI/IRM), via EUMETNET – MeteoAlarm (www.meteoalarm.org)",
    disclaimer:MA_DISCLAIMER}):{error:warn.error,note:"The warnings could not be read; this does not mean there is none. See www.meteo.be or www.meteoalarm.org."};
  const facts=[];
  if(mine){
    if(active.length){
      const fmt=x=>x.colour.toUpperCase()+" warning for "+String(x.type||"weather").toLowerCase()+(!x.area_verified?" (area not verified)":"")+" ("+(x.in_force?"in force":"from "+local(x.onset,{day:true}))+" until "+local(x.expires,{day:true})+")";
      const head="OFFICIAL KMI WARNING"+(active.length>1?"S":"")+" for "+areaName+": "+active.slice(0,3).map(fmt).join("; ")+(active.length>3?"; and "+(active.length-3)+" more":"");
      const issued=" (issued "+(active[0].sent?local(Date.parse(active[0].sent),{day:true}):"at a time not stated")+", via MeteoAlarm; full text under warnings)";
      const txt=String(active[0].original?.["en-GB"]?.description||"").trim(),quote=txt?". KMI: \""+(txt.length>220?txt.slice(0,220).replace(/\s+\S*$/,"")+" …":txt)+"\"":"";
      facts.push((head+quote+issued).length<=590?head+quote+issued+".":head+issued+".");
    }else if(warn.complete)facts.push("No yellow, orange or red KMI weather warning in force or announced for "+areaName+" (MeteoAlarm, read "+local(now)+" Brussels time).");
    else facts.push("KMI weather warning status is incomplete for "+areaName+"; absence of warnings is not established. Check www.meteo.be or www.meteoalarm.org.");
    if(active.length>shown.length)facts.push("Not all active warning texts fit in this response; consult www.meteo.be or www.meteoalarm.org for all "+active.length+" warnings.");
    if(active.length&&!warn.complete)facts.push("Some KMI warning messages could not be fully interpreted; additional or revised warnings may exist. Check the official warning sites.");
  }else facts.push("KMI's weather warnings could not be read just now ("+warn.error+"); this does not mean there is none: check www.meteo.be or www.meteoalarm.org.");
  if(now_)facts.push("NOW (measured at KMI station "+station.name+", "+round(station.d,1)+" km away, "+now_.time_local+" Brussels time): "+[now_.temp_c+" °C",now_.sky,
    now_.wind_kmh!=null?"wind "+(now_.wind_from?now_.wind_from+" ":"")+now_.wind_kmh+" km/h"+(now_.gust_kmh!=null?" with gusts to "+now_.gust_kmh+" km/h":""):null,
    now_.humidity_pct!=null?"humidity "+now_.humidity_pct+" %":null].filter(Boolean).join(", ")+".");
  if(last24)facts.push("LAST 24 HOURS at "+station.name+": "+temperatureFact(last24)+(last24.temperature_complete?"":" (range across "+last24.temperature_samples+" of 24 hourly readings)")+(last24.precip_mm!=null?", "+last24.precip_mm+" mm of precipitation in the "+last24.precip_period:"")+".");
  if(next24)facts.push("FORECAST next 24 hours at this point (KMI ALARO model, run "+iso(run.start)+"): "+temperatureFact(next24)+", "+rainFact(next24)+(next24.snow_water_mm?" (of which "+next24.snow_water_mm+" mm as snow, water equivalent)":"")+(next24.max_gust_kmh?", gusts up to "+next24.max_gust_kmh+" km/h":"")+(next24.complete===false?" (incomplete forecast samples or precipitation coverage)":"")+".");
  if(after)facts.push("FORECAST the 24 hours after (to "+local(Date.parse(after.to_utc),{day:true})+"): "+temperatureFact(after)+", "+rainFact(after)+(after.max_gust_kmh?", gusts up to "+after.max_gust_kmh+" km/h":"")+(after.complete===false?" (incomplete forecast samples or precipitation coverage)":"")+".");
  // "no rain expected" only when the forecast really covers the next 24 hours; a forecast with gaps must not read as dry weather
  const covered=fsteps.length>=2&&fsteps[0].t===h0&&fsteps.at(-1).t>=h0+24*HOUR_MS&&ok.length===fc.length&&fsteps.slice(1).every(x=>Number.isFinite(x.precip_mm));
  if(!fsteps.length||fsteps.length<2)facts.push(next24||after?"The KMI forecast was only partly readable just now"+(fcErr?" ("+fcErr+")":"")+": the hours not given above are unknown.":"The KMI forecast could not be read just now"+(fcErr?" ("+fcErr+")":"")+"; only observations are given.");
  else if(firstRain){
    const earlierCovered=accumulationCoverage(fsteps,h0,firstRain.t,"precip_mm").complete;
    facts.push((earlierCovered?"First rain of 0.5 mm or more expected in the ":"Rain of 0.5 mm or more indicated in the ")+(firstRain.t-Date.parse(firstRain.precip_since_utc))/HOUR_MS+"-hour period ending "+firstRain.time_local+" (Brussels time) ("+firstRain.precip_mm+" mm)"+(earlierCovered?".":"; earlier missing intervals are unknown."));
  }else if(covered)facts.push("No period with 0.5 mm of rain or more in the forecast (to "+fsteps.at(-1).time_local+").");
  if(week)facts.push("LAST 7 DAYS at KMI station "+week.station+" ("+week.distance_km+" km): "+(week.precip_complete?
    week.total_precip_mm+" mm of rain on "+week.days_with_rain+" days with 1 mm or more":week.days_with_precipitation_data?
    week.observed_precip_mm+" mm on "+week.days_with_precipitation_data+" of 7 days with precipitation data; full-week rainfall unavailable":"no precipitation observations; full-week rainfall unavailable")+
    (week.warmest?"; warmest reported day "+week.warmest+dayValue(week,week.warmest,"temp_max_c"):"")+(week.coldest?", coldest reported night "+week.coldest+dayValue(week,week.coldest,"temp_min_c"):"")+".");

  const d=new Date().toISOString().slice(0,10);
  return clean({key_facts:facts,
    location:clean({...loc,x_lambert72:loc.x,y_lambert72:loc.y,x:undefined,y:undefined,geocoded:undefined}),place,
    observed:now_?clean({station:station.name,station_code:station.code,distance_km:round(station.d,1),station_altitude_m:station.altitude,now:now_,last_24h:last24}):{error:obs.error||"no synoptic station within reach reported in the last 3 hours"},
    warnings,
    last_7_days:week,
    forecast:fsteps.length?clean({model:"ALARO (KMI's limited-area model), deterministic single run: no probabilities",run_utc:iso(run.start),run_ends_utc:iso(run.end),
      next_24h:next24,following_24h:after,steps:fsteps.map(({t,...x})=>x),
      sampling:"Values at the listed times; precipitation is the accumulation difference since the previous listed time when both values are available; temperature extremes come from the samples and the model's max/min over the hour before each, so short peaks between samples can be missed."}):{error:fcErr||"no forecast steps"},
    note:"Observations are from the nearest station that reported, not from the address itself; elevation and coast or city effects can make the address differ. Times are given in UTC and Brussels time.",
    provenance:{source:"Royal Meteorological Institute of Belgium (KMI/IRM), open data; warnings via EUMETNET – MeteoAlarm",licence:"CC BY 4.0 (warnings: MeteoAlarm terms, equivalent to CC BY 4.0)",
      datasets:["synoptic observations (synop)","automatic weather stations, daily (aws_1day)","ALARO forecast model","KMI warnings in the MeteoAlarm Belgium feed"],
      warnings_link:"https://www.meteoalarm.org",
      citation:"KMI/IRM open data (synop, AWS, ALARO), CC BY 4.0, retrieved "+d+" from https://opendata.meteo.be; warnings: KMI/IRM via EUMETNET – MeteoAlarm (www.meteoalarm.org)."}});
}
