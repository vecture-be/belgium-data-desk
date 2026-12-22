// air_quality: air quality at a place in Belgium from IRCEL-CELINE (the interregional environment cell of the three regions), as an
// answer: what the air is like now, what is forecast, how polluted the place is over a year, and how that compares with the standards.
//
// Sources (all IRCEL, CC BY 4.0), read live and edge-cached:
// - RIO interpolation (4 x 4 km, all of Belgium): this hour's NO2, PM2.5, PM10, O3 and black carbon, the 24-hour mean of PM, and the
//   annual means of the last complete year; one WMS GetFeatureInfo answers several layers at once.
// - BelAQI forecast for today and the next three days (IRCEL's daily forecast run).
// - ATMO-Street (Flanders, about 10 m: street level, including the effect of the street itself) annual means.
// - The nearest measuring stations (SOS API) with their latest measured values: the stations are sorted by distance here, because
//   the API's 'near' search returns them unsorted.
// Hourly values are never compared with annual standards: annual means are compared with annual standards, 24-hour means with the WHO
// 24-hour guideline values.
import { _dov } from "./dov.mjs";
import {cachedSource} from "./lib/source-cache.mjs";
import { placeContext } from "./place.mjs";
const {getJson,resolveLocation,clean,round,HOUR,DAY}=_dov;

const WMS="https://geo.irceline.be/wms",SOS="https://geo.irceline.be/sos/api/v1";
const POLL={no2:"nitrogen dioxide (NO2)",pm25:"fine particulate matter (PM2.5)",pm10:"particulate matter (PM10)",o3:"ozone (O3)",bc:"black carbon"};
// WHO global air quality guidelines 2021; EU limit values of Directive 2008/50/EC (in force) and Directive (EU) 2024/2881 (from 2030)
const ANNUAL={no2:{who_2021:10,eu_now:40,eu_2030:20},pm25:{who_2021:5,eu_now:25,eu_2030:10},pm10:{who_2021:15,eu_now:40,eu_2030:20}};
const DAILY_WHO={pm25:15,pm10:45};
const BELAQI=["","excellent","very good","good","fairly good","moderate","poor","very poor","bad","very bad","horrible"];
const ATMO_YEAR=2025;   // latest ATMO-Street year published for Flanders (layer rioifdm:*_anmean_<year>_atmostreet_vl)

async function gfi(client,layers,x,y,ttl){
  // Forecast layers are relative to today: never replay yesterday's d0 as today's.
  const timed=layers.every(l=>/_(?:hmean|24hmean)$/.test(l));
  if(!timed||!client.sourceCache)return gfiRead(client,layers,x,y,ttl);
  return cachedSource(client.sourceCache,{
    key:JSON.stringify(["ircel-wms",layers,Math.round(x),Math.round(y)]),
    freshSeconds:300,maxAgeSeconds:6*HOUR,
    load:()=>gfiRead(client,layers,x,y,0),
    valid:v=>Array.isArray(v.values)&&v.values.length===layers.length&&v.values.every(o=>validConcentration(o?.value)&&utcTimestamp(o?.timestamp,Date.now())!==null)
  });
}
async function gfiRead(client,layers,x,y,ttl){
  const q=new URLSearchParams({service:"WMS",version:"1.3.0",request:"GetFeatureInfo",layers:layers.join(","),query_layers:layers.join(","),styles:"",crs:"EPSG:31370",
    bbox:[x-5,y-5,x+5,y+5].map(v=>Math.round(v)).join(","),width:"1",height:"1",i:"0",j:"0",info_format:"application/json",feature_count:String(layers.length)});
  const r=await getJson(client,WMS+"?"+q,{maxBytes:128*1024,ttl});
  if(r.error)return{error:r.error};
  const f=r.json?.features||[];
  // raster answers carry no layer name: they are trusted only when one feature came back per layer, in order
  if(f.length!==layers.length)return{error:"IRCEL answered "+f.length+" values for "+layers.length+" layers"};
  // Vector features name their source layer in the feature ID. Bind by
  // identity when present; never silently associate a named result with
  // the wrong pollutant. Unnamed raster results retain the documented order.
  const names=layers.map(l=>l.split(":").at(-1)),by=new Map();
  let named=0;
  for(const x of f){const name=String(x.id||"").split(".")[0].split(":").at(-1);if(names.includes(name)){named++;by.set(name,x.properties||{})}}
  if(named){if(named!==layers.length||by.size!==layers.length)return{error:"IRCEL layer identities did not match the request"};return{values:names.map(n=>by.get(n))}}
  return{values:f.map(x=>x.properties||{})};
}
const haversine=(a,b,c,d)=>{const R=6371000,t=Math.PI/180,dl=(c-a)*t,dn=(d-b)*t,s=Math.sin(dl/2)**2+Math.cos(a*t)*Math.cos(c*t)*Math.sin(dn/2)**2;return 2*R*Math.asin(Math.sqrt(s))};
const validConcentration=v=>typeof v==="number"&&Number.isFinite(v)&&v>=0&&v<5000;
// Use unrounded values for comparisons. Preserve extra precision where rounding
// would obscure which side of a benchmark the observation actually falls on.
function displayConcentration(v,p,thresholds=[]){
  if(!validConcentration(v))return null;
  const r=round(v,p==="bc"?4:1);
  return thresholds.some(t=>(v>t)!==(r>t))||v>0&&r===0?v:r;
}
function utcTimestamp(v,clock){
  const t=typeof v==="number"?v:typeof v==="string"&&/T.*(?:Z|[+-]\d{2}:?\d{2})$/i.test(v)?Date.parse(v):NaN;
  return Number.isFinite(t)&&t>=0&&t<=clock+5*60e3?t:null;
}
const iso=t=>new Date(t).toISOString().replace(/:00\.000Z$/,"Z").replace(/\.000Z$/,"Z");
function referenceYear(v,clock){
  const m=String(v??"").match(/^(\d{4})(?:-12-31(?:T00:00:00(?:\.0+)?Z|Z)?)?$/);
  const y=m?Number(m[1]):null;
  return y!==null&&y>=1990&&y<new Date(clock).getUTCFullYear()?String(y):null;
}
function massUnit(v){
  const u=String(v??"").trim().replace(/μ/g,"µ").replace(/³/g,"3").replace(/\s/g,"").toLowerCase();
  if(["µg/m3","ug/m3"].includes(u))return 1;
  if(u==="ng/m3")return 0.001;
  if(u==="mg/m3")return 1000;
  return null;
}
// SOS v1 documents decimal strings as well as numeric positions; IRCEL
// station features may include a third altitude ordinate ("NaN" when unknown).
// Distance uses only the first two CRS84 ordinates. Never coerce null, blank,
// booleans, hexadecimal or invalid horizontal positions into coordinates.
function stationPosition(geometry){
  if(geometry?.type!=null&&geometry.type!=="Point")return null;
  const p=geometry?.coordinates;
  if(!Array.isArray(p)||(p.length!==2&&p.length!==3))return null;
  const decimal=v=>typeof v==="number"?v:typeof v==="string"&&/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(v)?Number(v):NaN;
  const lon=decimal(p[0]),lat=decimal(p[1]);
  return Number.isFinite(lon)&&Number.isFinite(lat)&&Math.abs(lon)<=180&&Math.abs(lat)<=90?[lon,lat]:null;
}
// Currentness and spatial relevance are distinct. A 3–6 h old observation is useful local context,
// never current data. No network-specific normal delay is assumed without publisher evidence.
const STATION_CURRENT_H=3,STATION_DELAYED_H=6,STATION_LOCAL_KM=10;
const PHEN=[[/^Nitrogen dioxide$/i,"no2"],[/Particulate Matter < 2\.5/i,"pm25"],[/Particulate Matter < 10/i,"pm10"],[/^Ozone$/i,"o3"],[/^Black Carbon$/i,"bc"]];
async function nearestStations(client,lat,lon){
  const near=JSON.stringify({center:{type:"Point",coordinates:[lon,lat]},radius:30});
  // Empty or malformed HTTP-200 responses must not be cached for a whole day.
  const r=await getJson(client,SOS+"/stations?"+new URLSearchParams({near}),{maxBytes:256*1024,ttl:15*60});
  if(r.error)return{error:r.error,search_radius_km:30,lookup_status:"upstream_error"};
  if(!Array.isArray(r.json))return{error:"IRCEL station search did not return a station list.",search_radius_km:30,lookup_status:"malformed_response"};
  const unique=new Map(),conflicts=new Set();
  const rejected={invalid_identifier:0,invalid_coordinates:0};
  let outside=0,duplicates=0;
  for(const s of r.json){
    const id=s?.properties?.id,coords=stationPosition(s?.geometry);
    if(!((typeof id==="string"&&id.trim()===id&&id.length>0)||(typeof id==="number"&&Number.isSafeInteger(id)&&id>=0))){rejected.invalid_identifier++;continue}
    if(!coords){rejected.invalid_coordinates++;continue}
    const key=String(id),prev=unique.get(key),d=haversine(lat,lon,coords[1],coords[0]);
    if(d>30000)outside++;
    if(prev){
      duplicates++;
      if(prev.coords[0]!==coords[0]||prev.coords[1]!==coords[1])conflicts.add(key);
    }else unique.set(key,{id,label:s.properties?.label||key,d,coords});
  }
  const candidates=[...unique.entries()].filter(([id,s])=>!conflicts.has(id)&&s.d<=30000).map(([,s])=>s).sort((a,b)=>a.d-b.d||String(a.id).localeCompare(String(b.id)));
  const invalid=rejected.invalid_identifier+rejected.invalid_coordinates,ambiguous=invalid>0||conflicts.size>0;
  const lookup_status=ambiguous?(candidates.length?"partial_invalid":"malformed_response"):!r.json.length?"empty_response":!candidates.length?"no_in_radius":"ok";
  const evidence={raw_count:r.json.length,rejected_rows:rejected,outside_radius_rows:outside,duplicate_id_rows:duplicates,conflicting_ids:conflicts.size,lookup_status};
  const out=[];
  const readStation=async s=>{
    const t=await getJson(client,SOS+"/timeseries?"+new URLSearchParams({station:String(s.id),expanded:"true"}),{maxBytes:256*1024,ttl:15*60});
    const now=Date.now(),best=new Map(),vals={},conflicts=[],unsupported=new Set();
    if(t.error||!Array.isArray(t.json))return{station:s.label,distance_km:round(s.d/1000,1),within_local_radius:s.d<=STATION_LOCAL_KM*1000,error:t.error||"IRCEL returned no time-series list"};
    for(const ts of t.json){
      const k=PHEN.find(([re])=>re.test(ts.parameters?.phenomenon?.label||""))?.[1];if(!k)continue;
      const lv=ts.lastValue,stamp=utcTimestamp(lv?.timestamp,now),factor=massUnit(ts.uom);
      if(stamp===null||typeof lv?.value!=="number"||!Number.isFinite(lv.value)||lv.value<0)continue;
      if(factor===null){unsupported.add(k);continue}
      const value=lv.value*factor;if(!validConcentration(value))continue;
      const prev=best.get(k);
      if(!prev||stamp>prev.stamp)best.set(k,{stamp,value,conflict:false});
      else if(stamp===prev.stamp&&Math.abs(prev.value-value)>1e-9)prev.conflict=true;
    }
    for(const [k,v] of best){
      if(v.conflict){conflicts.push(k);continue}
      const age=Math.max(0,(now-v.stamp)/3600e3);
      vals[k]=clean({value:displayConcentration(v.value,k),unit:"µg/m³",measured:iso(v.stamp),age_hours:round(age,1),
        freshness:age<=STATION_CURRENT_H?"current":age<=STATION_DELAYED_H?"delayed":"stale",
        stale:age>STATION_DELAYED_H?"last value is "+Math.round(age)+" h old":null});
    }
    return clean({station:s.label,distance_km:round(s.d/1000,1),within_local_radius:s.d<=STATION_LOCAL_KM*1000,latest:Object.keys(vals).length?vals:null,conflicting_latest_pollutants:conflicts,unsupported_unit_pollutants:[...unsupported]});
  };
  // Check in nearest-first batches; stop only when all pollutants have current readings or the explicit budget is exhausted.
  const budget=Math.min(candidates.length,24);
  for(let i=0;i<budget;i+=4){
    out.push(...await Promise.all(candidates.slice(i,Math.min(i+4,budget)).map(readStation)));
    if(PHEN.every(([,p])=>out.some(s=>s.latest?.[p]?.freshness==="current")))break;
  }
  return{stations:out,candidate_count:candidates.length,checked_count:out.length,search_radius_km:30,...evidence};
}

// A large same-hour difference is a quality signal, not a calibration factor.
// The grid and station sample different spatial supports even at short range.
export function blackCarbonConsistency(model,stations){
  const value=model?.bc_ugm3,time=model?.timestamps_utc?.bc;
  if(!validConcentration(value)||value<=0||!time)return null;
  const differences=(stations||[]).filter(s=>s.latest?.bc?.measured===time&&
    validConcentration(s.latest.bc.value)&&s.latest.bc.value>0)
    .map(s=>({station:s.station,distance_km:s.distance_km,station_ugm3:s.latest.bc.value,
      station_to_model_ratio:round(s.latest.bc.value/value,1)}))
    .filter(s=>s.station_to_model_ratio>=50||s.station_to_model_ratio<=0.02);
  if(!differences.length)return null;
  return {status:"large_same_hour_model_station_difference",hour_utc:time,model_ugm3:value,comparisons:differences,
    note:"A heuristic quality warning (50-fold difference), not proof of a scaling error. The source value is unchanged; do not infer a conversion factor or treat the model value as independently validated."};
}
export async function airQuality(client,args,{assets}={}){
  const w=await resolveLocation(client,args,{area:"belgium"});if(w.error)return{error:w.error,...(w.location?{location:w.location}:{})};
  const loc=w.loc,{x,y}=loc;
  const hourly=["no2","pm25","pm10","o3","bc"],annual=["no2","pm25","pm10"];
  const [now,day,year,fc,street,stations,place]=await Promise.all([
    gfi(client,hourly.map(p=>"rio:"+p+"_hmean"),x,y,15*60),
    gfi(client,["rio:pm25_24hmean","rio:pm10_24hmean"],x,y,15*60),
    gfi(client,annual.map(p=>"rio:"+p+"_anmean_be"),x,y,7*DAY),
    gfi(client,[0,1,2,3].map(d=>"forecast:belaqi_d"+d),x,y,HOUR),
    gfi(client,annual.map(p=>"rioifdm:"+p+"_anmean_"+ATMO_YEAR+"_atmostreet_vl"),x,y,7*DAY),
    loc.latitude!=null?nearestStations(client,loc.latitude,loc.longitude):Promise.resolve(null),
    placeContext(client,assets,loc).catch(()=>null)
  ]);
  if(now.error&&year.error&&fc.error)return{error:"IRCEL's services did not answer; try again in a minute.",location:loc};
  const fmt=displayConcentration;
  const clock=Date.now(),stamp=v=>{const t=utcTimestamp(v,clock);return t===null?null:iso(t)};
  const observations=now.values?hourly.map((p,i)=>({p,v:fmt(now.values[i]?.value,p),time:stamp(now.values[i]?.timestamp)})):[];
  const valid=observations.filter(o=>o.v!==null),times=[...new Set(valid.map(o=>o.time))];
  const commonTime=times.length===1?times[0]:null;
  const isCurrent=!!commonTime&&clock-Date.parse(commonTime)<=3*3600e3;
  const current=now.values?clean({hour_utc:commonTime,model:"RIO interpolation of the measuring network, 4 x 4 km cell, µg/m³",
    timestamps_utc:Object.fromEntries(valid.filter(o=>o.time).map(o=>[o.p,o.time])),
    freshness:isCurrent?"recent":"mixed, stale or unknown timestamp; not a current-hour assessment",
    ...Object.fromEntries(hourly.map(p=>[p+"_ugm3",valid.find(o=>o.p===p)?.v??null]))}):{error:now.error};
  const daily=["pm25","pm10"],dayObs=day.values?daily.map((p,i)=>{
    const raw=day.values[i]?.value,time=stamp(day.values[i]?.timestamp);
    return {p,raw,v:fmt(raw,p,[DAILY_WHO[p]]),time};
  }).filter(o=>o.v!==null):[];
  const dayTimes=[...new Set(dayObs.map(o=>o.time))],dayTime=dayTimes.length===1?dayTimes[0]:null;
  const dayCurrent=dayObs.length===2&&!!dayTime&&clock-Date.parse(dayTime)<=3*3600e3;
  const last24=day.values?clean({...Object.fromEntries(dayObs.map(o=>[o.p+"_ugm3",o.v])),
    window_end_utc:dayTime,timestamps_utc:Object.fromEntries(dayObs.filter(o=>o.time).map(o=>[o.p,o.time])),
    freshness:dayCurrent?"recent":"mixed, stale, incomplete or unknown timestamps; not a current common 24-hour assessment",
    who_2021_24h_guideline:DAILY_WHO,above_who_24h:dayObs.filter(o=>o.raw>DAILY_WHO[o.p]).map(o=>POLL[o.p])}):null;
  const annualYears=year.values?annual.map((p,i)=>referenceYear(year.values[i]?.year,clock)):[];
  const cmp=(vals,years)=>Object.fromEntries(annual.map((p,i)=>{
    const raw=vals[i],s=ANNUAL[p],v=fmt(raw,p,[s.who_2021,s.eu_now,s.eu_2030]),yr=years[i];
    if(v===null)return[p,null];
    if(!yr)return[p,{ugm3:v,comparison_status:"reference year not established; benchmark comparison withheld"}];
    return[p,{ugm3:v,times_who_2021:((round(raw/s.who_2021,2)>1)===(raw>s.who_2021)?round(raw/s.who_2021,2):raw/s.who_2021),above_who_2021:raw>s.who_2021,above_eu_limit_now:raw>s.eu_now,above_eu_limit_2030:raw>s.eu_2030}];
  }));
  const commonAnnualYear=years=>years.length===3&&years[0]&&years.every(y=>y===years[0])?years[0]:null;
  const yr=commonAnnualYear(annualYears);
  const annualOut=year.values?clean({year:yr,years_by_pollutant:Object.fromEntries(annual.map((p,i)=>[p,annualYears[i]])),
    model:"RIO 4 x 4 km (background, all of Belgium)",...cmp(year.values.map(v=>v.value),annualYears)}):{error:year.error};
  // ATMO-Street exists for Flanders only; its reference year is explicit in the layer name.
  const streetVals=street.values?.map(v=>v.GRAY_INDEX),streetYear=referenceYear(ATMO_YEAR,clock);
  const streetOut=streetVals&&streetVals.some(v=>fmt(v)!==null)?clean({year:streetYear,model:"ATMO-Street, about 10 m, including the effect of the street (Flanders)",...cmp(streetVals,annual.map(()=>streetYear))}):null;
  // forecast days as Belgian calendar dates (the d0 layer is today's forecast in Belgium)
  const bxl=d=>new Intl.DateTimeFormat("en-CA",{timeZone:"Europe/Brussels"}).format(new Date(Date.now()+d*86400000));
  const forecast=fc.values?fc.values.map((v,d)=>{const i=typeof v.GRAY_INDEX==="number"&&Number.isInteger(v.GRAY_INDEX)?v.GRAY_INDEX:0;return clean({date:bxl(d),day:d===0?"today":d===1?"tomorrow":null,belaqi:i>=1&&i<=10?i:null,label:BELAQI[i]||null})}):null;
  const standards={annual_ugm3:ANNUAL,who_24h_ugm3:DAILY_WHO,sources:"WHO global air quality guidelines (2021); EU limit values: Directive 2008/50/EC (current) and Directive (EU) 2024/2881 (from 2030)."};
  const facts=[];
  const labels={no2:"NO2",pm25:"PM2.5",pm10:"PM10",o3:"O3",bc:"BC"};
  const localBc=blackCarbonConsistency(current,stations?.stations);
  const bcQuality=validConcentration(current?.bc_ugm3)?{...(localBc||{status:"source_layer_scale_unverified",model_ugm3:current.bc_ugm3,hour_utc:current.timestamps_utc?.bc,comparisons:[]}),scope:"nationwide_rio_bc_hmean",verification_status:"suspect_pending_publisher_confirmation",evidence:"Large same-hour model/station discrepancies at multiple Belgian locations; no correction factor established.",issue:"https://github.com/vecture-be/belgium-data-desk/issues/189"}:null;
  const sourceCache=Object.fromEntries([["hourly_model",now.source_cache],["rolling_24h_model",day.source_cache]].filter(([,v])=>v));
  const cacheFallback=Object.entries(sourceCache).filter(([,v])=>v.status==="last_known_good_after_refresh_failure");
  if(cacheFallback.length)facts.push("IRCEL refresh failed for "+cacheFallback.map(([k])=>k.replaceAll("_"," ")).join(" and ")+"; previously validated observations are shown with their original timestamps.");
  const summaryHourly=valid.filter(o=>o.p!=="bc"||!bcQuality);
  if(summaryHourly.length)facts.push((isCurrent?"RECENT HOURLY MODEL":"LATEST AVAILABLE HOURLY MODEL (not necessarily current)")+ " (4 km cell"+(commonTime?", "+commonTime:"; timestamps differ or are unknown")+"): "+summaryHourly.map(o=>labels[o.p]+" "+o.v+(!commonTime&&o.time?" at "+o.time:"")).join(", ")+" µg/m³.");
  if(bcQuality)facts.push("Black carbon: the RIO hourly source layer has an unresolved nationwide unit/scale concern"+(localBc?"; a local same-hour difference of at least 50-fold was observed":"; no qualifying local discrepancy was established")+". The model value is withheld from this summary; the unverified source value is retained in now and bc_model_quality. Do not infer a conversion factor.");
  if(forecast?.[0]?.belaqi)facts.push("BelAQI forecast: today ("+forecast[0].date+") "+forecast[0].belaqi+" ("+forecast[0].label+")"+forecast.slice(1).filter(f=>f.belaqi).map(f=>", "+f.date+" "+f.belaqi+" ("+f.label+")").join("")+" on IRCEL's 1 (excellent) to 10 (horrible) scale.");
  const an=streetOut||annualOut;
  const annualAvailable=annual.filter(p=>an?.[p]);
  if(annualAvailable.length){
    const comparisons=annualAvailable.filter(p=>an[p].times_who_2021!==undefined).map(p=>labels[p]+" "+an[p].times_who_2021+"× the WHO guideline"+(an[p].above_eu_limit_2030?", above the EU 2030 numerical benchmark":""));
    facts.push("LONG-TERM (annual mean "+(an.year||"mixed or unknown reference years")+", "+(streetOut?"modelled at street level, so busy roads count":"4 km background, not street level")+"): "+annualAvailable.map(p=>labels[p]+" "+an[p].ugm3+(!an.year?" ("+(an.years_by_pollutant?.[p]||"year unknown")+")":"")).join(", ")+" µg/m³."+(comparisons.length?" "+comparisons.join("; ")+".":" Reference years unavailable; benchmark comparisons withheld."));
  }
  if(dayObs.length)facts.push((dayCurrent?"RECENT 24-HOUR MODEL":"LATEST AVAILABLE 24-HOUR MODEL (not necessarily current)")+": "+dayObs.map(o=>labels[o.p]+" "+o.v+" µg/m³"+(o.time?", window timestamp "+o.time:", window timestamp unknown")+(o.raw>DAILY_WHO[o.p]?", above WHO numerical guideline":"")).join("; ")+". Single rolling-window comparisons do not establish WHO annual exceedance frequency or legal compliance.");

  // Keep the existing strict-current field; add a separate local selection.
  // A far-away current observation never replaces a usable local delayed one.
  const checkedStations=stations?.stations||[];
  const localStations=checkedStations.filter(s=>s.within_local_radius);
  const localCurrent=Object.fromEntries(hourly.flatMap(p=>{
    const s=localStations.find(s=>s.latest?.[p]?.freshness==="current");
    return s?[[p,{station:s.station,distance_km:s.distance_km,spatial_scope:"local",...s.latest[p]}]]:[];
  }));
  const nearestCurrentByPollutant=Object.fromEntries(hourly.flatMap(p=>{
    const s=checkedStations.find(s=>s.latest?.[p]?.freshness==="current");
    return s?[[p,{station:s.station,distance_km:s.distance_km,spatial_scope:s.within_local_radius?"local":"regional_context",...s.latest[p]}]]:[];
  }));
  const nearestLocalByPollutant=Object.fromEntries(hourly.flatMap(p=>{
    if(localCurrent[p])return [[p,localCurrent[p]]];
    const s=localStations.find(s=>s.latest?.[p]?.freshness==="delayed");
    return s?[[p,{station:s.station,distance_km:s.distance_km,spatial_scope:"local",...s.latest[p]}]]:[];
  }));
  // Co-observed lag supports a shared delay hypothesis, but does not prove a
  // normal publication cadence, a network outage or a station's expected delay.
  const delayedHours=new Map();
  for(const s of localStations)for(const v of Object.values(s.latest||{})){
    if(v.freshness!=="delayed")continue;
    if(!delayedHours.has(v.measured))delayedHours.set(v.measured,new Set());
    delayedHours.get(v.measured).add(s.station);
  }
  const delayEvidence=[...delayedHours].filter(([,ss])=>ss.size>=2).map(([time,ss])=>({observation_utc:time,local_station_count:ss.size,stations:[...ss]})).sort((a,b)=>b.local_station_count-a.local_station_count||b.observation_utc.localeCompare(a.observation_utc));
  const stationSummary=(selection,heading)=>{
    const groups=new Map();
    for(const [p,v] of Object.entries(selection)){
      const key=JSON.stringify([v.station,v.distance_km,v.measured,v.freshness]);
      if(!groups.has(key))groups.set(key,{v,parts:[]});
      groups.get(key).parts.push(labels[p]+" "+v.value);
    }
    if(!groups.size)return;
    facts.push(heading+": "+[...groups.values()].map(({v,parts})=>v.station+" ("+v.distance_km+" km, "+v.age_hours.toFixed(1)+" h old): "+parts.join(", ")+" µg/m³ at "+v.measured).join("; ")+".");
  };
  if(Object.keys(localCurrent).length)stationSummary(localCurrent,"Current local station observations (within "+STATION_LOCAL_KM+" km)");
  const delayedLocal=Object.fromEntries(Object.entries(nearestLocalByPollutant).filter(([,v])=>v.freshness==="delayed"));
  if(Object.keys(delayedLocal).length)stationSummary(delayedLocal,"Latest available local station observations (delayed, not current)");
  if(delayEvidence.length)facts.push("A shared reporting delay is observed: "+delayEvidence[0].local_station_count+" checked stations within "+STATION_LOCAL_KM+" km have delayed observations at "+delayEvidence[0].observation_utc+". Normal network cadence has not been established.");
  if(!Object.keys(nearestLocalByPollutant).length&&stations?.lookup_status==="ok")facts.push("No checked station within "+STATION_LOCAL_KM+" km has a usable observation from the last "+STATION_DELAYED_H+" hours.");
  const regionalOnly=Object.fromEntries(Object.entries(nearestCurrentByPollutant).filter(([p,v])=>v.spatial_scope==="regional_context"&&!nearestLocalByPollutant[p]));
  if(Object.keys(regionalOnly).length)stationSummary(regionalOnly,"Distant current station observations (regional context only, not local measurements)");
  if(stations?.candidate_count>stations?.checked_count){
    facts.push("Station lookup checked the "+stations.checked_count+" closest of "+stations.candidate_count+" candidates within "+stations.search_radius_km+" km; other stations were not checked.");
  }
  if(stations?.lookup_status&&stations.lookup_status!=="ok"){
    const explanations={upstream_error:"The upstream station lookup failed.",malformed_response:"The station lookup returned malformed or conflicting evidence.",empty_response:"The station service returned an empty list; this does not establish that no stations exist nearby.",no_in_radius:"No valid returned station was within 30 km; this is not a complete inventory.",partial_invalid:"Some station records were malformed or conflicting; the valid candidates are only a partial list."};
    facts.push(explanations[stations.lookup_status]);
  }
  const missing=[];
  if(cacheFallback.length)missing.push("live IRCEL source refresh");
  if(valid.length!==hourly.length||!isCurrent)missing.push("current hourly model");
  if(bcQuality)missing.push("black carbon model scale (nationwide verification pending)");
  if(!dayCurrent)missing.push("24-hour PM means (current common window not established)");
  if(!annualOut||!yr||annual.some(p=>!annualOut[p])||yr!==String(new Date(clock).getUTCFullYear()-1))missing.push("annual background (latest common reference year not established)");
  if(!forecast||forecast.length!==4||forecast.some(f=>!f.belaqi))missing.push("BelAQI forecast");
  const missingStationPollutants=hourly.filter(p=>!nearestCurrentByPollutant[p]);
  const missingLocalCurrent=hourly.filter(p=>!localCurrent[p]);
  const missingLocalRecent=hourly.filter(p=>!nearestLocalByPollutant[p]);
  if(missingLocalCurrent.length)missing.push("current local station observations for "+missingLocalCurrent.map(p=>labels[p]).join(", "));
  if(missingLocalRecent.length)missing.push("local observations within the last "+STATION_DELAYED_H+" h for "+missingLocalRecent.map(p=>labels[p]).join(", "));
  if(!Object.keys(nearestLocalByPollutant).length||stations?.error||stations?.lookup_status!=="ok"||stations?.stations?.some(s=>s.error||s.conflicting_latest_pollutants?.length||s.unsupported_unit_pollutants?.length))missing.push("station observations");
  if(missing.length)facts.push("Incomplete or not current: "+missing.join(", ")+". Missing data are not interpreted as zero or clean air.");
  if(!facts.length)return{error:"IRCEL returned no usable observations."};
  // the source-quality note on black carbon comes after the readings people ask for
  const bcNotes=facts.filter(f=>f.startsWith("Black carbon:"));if(bcNotes.length)facts.splice(0,facts.length,...facts.filter(f=>!bcNotes.includes(f)),...bcNotes);
  const answer=clean({key_facts:facts,complete:missing.length?false:null,missing_or_not_current:missing.length?missing:null,location:clean({...loc,x_lambert72:loc.x,y_lambert72:loc.y,x:undefined,y:undefined,geocoded:undefined}),place,
    now:current,bc_model_quality:bcQuality,last_24h:last24,forecast_belaqi:forecast,annual_street_level:streetOut,annual_background:annualOut,nearest_stations:stations?.stations||(stations?.error?{error:stations.error}:null),
    nearest_current_by_pollutant:nearestCurrentByPollutant,
    nearest_local_by_pollutant:nearestLocalByPollutant,
    station_pollutants_without_current_observation:missingStationPollutants,
    station_pollutants_without_current_observation_scope:"all checked stations within 30 km; may include regional context; use local coverage fields for the local assessment",
    station_observation_policy:{current_max_age_hours:STATION_CURRENT_H,delayed_local_max_age_hours:STATION_DELAYED_H,local_radius_km:STATION_LOCAL_KM,regional_search_radius_km:30,note:"Prefer the nearest current local observation, otherwise the nearest delayed local observation. Distant current readings are regional context only. A shared reporting delay is not proof of normal network cadence."},
    ...(delayEvidence.length?{station_reporting_delay_evidence:{status:"coobserved_delay",cohorts:delayEvidence,note:"Shared observation timestamps, not a measured publication schedule or proof of normal operation."}}:{}),
    station_scan_limit:24,
    ...(Object.keys(sourceCache).length?{source_cache:sourceCache}:{}),
    station_search:stations?clean({candidate_count:stations.candidate_count,checked_count:stations.checked_count,search_radius_km:stations.search_radius_km,
      all_candidates_checked:stations.lookup_status==="ok"&&stations.candidate_count>0&&stations.checked_count===stations.candidate_count,
      lookup_status:stations.lookup_status,raw_count:stations.raw_count,rejected_rows:stations.rejected_rows,outside_radius_rows:stations.outside_radius_rows,
      duplicate_id_rows:stations.duplicate_id_rows,conflicting_ids:stations.conflicting_ids,error:stations.error}):null,
    standards,
    note:"Modelled values (RIO, ATMO-Street) are interpolations of the measuring network; station values are measurements at that station. A 4 km grid value and a station value at another location may differ substantially; this is not evidence of a unit conversion factor. Hourly values are not comparable with annual standards. Numerical benchmark comparisons of model cells are not a legal compliance assessment. WHO 24-hour guidelines refer to a 99th percentile (3–4 exceedance days per year). Times are UTC.",
    provenance:{source:"IRCEL-CELINE (Belgian Interregional Environment Agency)",licence:"CC BY 4.0",datasets:["RIO interpolated hourly, 24-hour and annual means","BelAQI forecast","ATMO-Street annual means (Flanders)","SOS measurements"],
      citation:"IRCEL-CELINE, air quality data (RIO, ATMO-Street, BelAQI forecast, measurements), CC BY 4.0, retrieved "+new Date().toISOString().slice(0,10)+".",services:"https://geo.irceline.be/"}});
  // Empty coverage gaps are meaningful: preserve explicit arrays for new local evidence fields.
  return {...answer,station_pollutants_without_current_local_observation:missingLocalCurrent,station_pollutants_without_recent_local_observation:missingLocalRecent};
}
