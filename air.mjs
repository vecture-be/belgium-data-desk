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
const PHEN=[[/^Nitrogen dioxide$/i,"no2"],[/Particulate Matter < 2\.5/i,"pm25"],[/Particulate Matter < 10/i,"pm10"],[/^Ozone$/i,"o3"],[/^Black Carbon$/i,"bc"]];
async function nearestStations(client,lat,lon){
  const near=JSON.stringify({center:{type:"Point",coordinates:[lon,lat]},radius:30});
  const r=await getJson(client,SOS+"/stations?"+new URLSearchParams({near}),{maxBytes:256*1024,ttl:DAY});
  if(r.error)return{error:r.error};
  const candidates=(r.json||[]).map(s=>({id:s.properties?.id,label:s.properties?.label,d:haversine(lat,lon,s.geometry?.coordinates?.[1],s.geometry?.coordinates?.[0])}))
    .filter(s=>s.id&&Number.isFinite(s.d)).sort((a,b)=>a.d-b.d);
  const st=candidates.slice(0,3);
  const out=await Promise.all(st.map(async s=>{
    const t=await getJson(client,SOS+"/timeseries?"+new URLSearchParams({station:String(s.id),expanded:"true"}),{maxBytes:256*1024,ttl:15*60});
    const now=Date.now(),vals={};
    for(const ts of t.json||[]){
      const k=PHEN.find(([re])=>re.test(ts.parameters?.phenomenon?.label||""))?.[1];if(!k||vals[k])continue;
      // IRCEL's SOS writes -9999 (and other negatives) for "no value"; a concentration is never below zero
      const lv=ts.lastValue;if(!lv||typeof lv.value!=="number"||!(lv.value>=0&&lv.value<5000))continue;
      const stamp=typeof lv.timestamp==="number"?lv.timestamp:Date.parse(lv.timestamp);if(!Number.isFinite(stamp)||stamp>now+5*60e3)continue;
      const age=(now-stamp)/HOUR/1000;
      vals[k]=clean({value:round(lv.value,k==="bc"?4:1),unit:ts.uom,measured:new Date(stamp).toISOString().slice(0,16)+"Z",stale:age>3?"last value is "+Math.round(age)+" h old":null});
    }
    return clean({station:s.label,distance_km:round(s.d/1000,1),latest:Object.keys(vals).length?vals:null,error:t.error||null});
  }));
  return{stations:out,candidate_count:candidates.length,checked_count:out.length,search_radius_km:30};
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
  const fmt=(v,p)=>typeof v==="number"&&v>=0&&v<5000?round(v,p==="bc"?4:1):null;
  const clock=Date.now(),stamp=v=>{const t=Date.parse(v);return Number.isFinite(t)&&t<=clock+5*60e3?new Date(t).toISOString().slice(0,16)+"Z":null};
  const observations=now.values?hourly.map((p,i)=>({p,v:fmt(now.values[i]?.value,p),time:stamp(now.values[i]?.timestamp)})):[];
  const valid=observations.filter(o=>o.v!==null),times=[...new Set(valid.map(o=>o.time))];
  const commonTime=times.length===1?times[0]:null;
  const isCurrent=!!commonTime&&clock-Date.parse(commonTime)<=3*3600e3;
  const current=now.values?clean({hour_utc:commonTime,model:"RIO interpolation of the measuring network, 4 x 4 km cell, µg/m³",
    timestamps_utc:Object.fromEntries(valid.filter(o=>o.time).map(o=>[o.p,o.time])),
    freshness:isCurrent?"recent":"mixed, stale or unknown timestamp; not a current-hour assessment",
    ...Object.fromEntries(hourly.map(p=>[p+"_ugm3",valid.find(o=>o.p===p)?.v??null]))}):{error:now.error};
  const last24=day.values?clean({pm25_ugm3:fmt(day.values[0]?.value),pm10_ugm3:fmt(day.values[1]?.value),
    who_2021_24h_guideline:DAILY_WHO,above_who_24h:[["pm25",day.values[0]?.value],["pm10",day.values[1]?.value]].filter(([p,v])=>fmt(v)!==null&&v>DAILY_WHO[p]).map(([p])=>POLL[p])}):null;
  const yr=year.values?.[0]?.year?.slice(0,4);
  const cmp=(vals)=>Object.fromEntries(annual.map((p,i)=>{const v=fmt(vals[i]);if(v===null)return[p,null];const s=ANNUAL[p];
    return[p,clean({ugm3:v,times_who_2021:round(v/s.who_2021,1),above_eu_limit_now:v>s.eu_now,above_eu_limit_2030:v>s.eu_2030})]}));
  const annualOut=year.values?clean({year:yr,model:"RIO 4 x 4 km (background, all of Belgium)",...cmp(year.values.map(v=>v.value))}):{error:year.error};
  // ATMO-Street exists for Flanders only; elsewhere the raster answers no-data (a negative or absent value)
  const streetVals=street.values?.map(v=>v.GRAY_INDEX);
  const streetOut=streetVals&&streetVals.some(v=>fmt(v)!==null)?clean({year:String(ATMO_YEAR),model:"ATMO-Street, about 10 m, including the effect of the street (Flanders)",...cmp(streetVals)}):null;
  // forecast days as Belgian calendar dates (the d0 layer is today's forecast in Belgium)
  const bxl=d=>new Intl.DateTimeFormat("en-CA",{timeZone:"Europe/Brussels"}).format(new Date(Date.now()+d*86400000));
  const forecast=fc.values?fc.values.map((v,d)=>{const i=typeof v.GRAY_INDEX==="number"&&Number.isInteger(v.GRAY_INDEX)?v.GRAY_INDEX:0;return clean({date:bxl(d),day:d===0?"today":d===1?"tomorrow":null,belaqi:i>=1&&i<=10?i:null,label:BELAQI[i]||null})}):null;
  const standards={annual_ugm3:ANNUAL,who_24h_ugm3:DAILY_WHO,sources:"WHO global air quality guidelines (2021); EU limit values: Directive 2008/50/EC (current) and Directive (EU) 2024/2881 (from 2030)."};
  const facts=[];
  const labels={no2:"NO2",pm25:"PM2.5",pm10:"PM10",o3:"O3",bc:"BC"};
  if(valid.length)facts.push((isCurrent?"RECENT HOURLY MODEL":"LATEST AVAILABLE HOURLY MODEL (not necessarily current)")+ " (4 km cell"+(commonTime?", "+commonTime:"; timestamps differ or are unknown")+"): "+valid.map(o=>labels[o.p]+" "+o.v+(!commonTime&&o.time?" at "+o.time:"")).join(", ")+" µg/m³.");
  if(forecast?.[0]?.belaqi)facts.push("BelAQI forecast: today ("+forecast[0].date+") "+forecast[0].belaqi+" ("+forecast[0].label+")"+forecast.slice(1).filter(f=>f.belaqi).map(f=>", "+f.date+" "+f.belaqi+" ("+f.label+")").join("")+" on IRCEL's 1 (excellent) to 10 (horrible) scale.");
  const an=streetOut||annualOut;
  const annualAvailable=annual.filter(p=>an?.[p]);
  if(annualAvailable.length)facts.push("LONG-TERM (annual mean "+(an.year||"year not supplied")+", "+(streetOut?"modelled at street level, so busy roads count":"4 km background, not street level")+"): "+annualAvailable.map(p=>labels[p]+" "+an[p].ugm3).join(", ")+" µg/m³ – "+
    ["no2","pm25","pm10"].map(p=>an[p]&&(p==="no2"?"NO2":p==="pm25"?"PM2.5":"PM10")+" "+an[p].times_who_2021+"× the WHO guideline"+(an[p].above_eu_limit_2030?", above the EU 2030 limit":"")).filter(Boolean).join("; ")+".");
  if(last24?.above_who_24h?.length)facts.push("The last 24 hours are above the WHO 24-hour guideline for "+last24.above_who_24h.join(" and ")+".");
  // the nearest station with a current measurement (a nearer one may have been out of service for months)
  const fresh=(stations?.stations||[]).map(s=>({...s,now:Object.entries(s.latest||{}).filter(([,v])=>!v.stale)})).find(s=>s.now.length);
  if(fresh){
    const uniform=new Set(fresh.now.map(([,v])=>v.measured)).size===1;
    facts.push("Nearest reporting station among "+stations.checked_count+" checked: "+fresh.station+" ("+fresh.distance_km+" km): "+fresh.now.map(([k,v])=>labels[k]+" "+v.value+(uniform?"":" at "+v.measured)).join(", ")+" µg/m³"+(uniform?" at "+fresh.now[0][1].measured:"")+"."+
      (stations.stations[0].station!==fresh.station?" The nearer station "+stations.stations[0].station+" "+(stations.stations[0].error?"could not be checked.":"has no current values."):""));
  }
  if(stations?.candidate_count>stations?.checked_count){
    facts.push("Station lookup checked the "+stations.checked_count+" closest of "+stations.candidate_count+" candidates within "+stations.search_radius_km+" km; other stations were not checked.");
  }
  const missing=[];
  if(valid.length!==hourly.length||!isCurrent)missing.push("current hourly model");
  if(!last24||last24.pm25_ugm3==null||last24.pm10_ugm3==null)missing.push("24-hour PM means");
  if(!annualOut||annual.some(p=>!annualOut[p]))missing.push("annual background");
  if(!forecast||forecast.length!==4||forecast.some(f=>!f.belaqi))missing.push("BelAQI forecast");
  if(!fresh||stations?.error||stations?.stations?.some(s=>s.error))missing.push("station observations");
  if(missing.length)facts.push("Incomplete or not current: "+missing.join(", ")+". Missing data are not interpreted as zero or clean air.");
  if(!facts.length)return{error:"IRCEL returned no usable observations."};
  return clean({key_facts:facts,complete:missing.length?false:null,missing_or_not_current:missing.length?missing:null,location:clean({...loc,x_lambert72:loc.x,y_lambert72:loc.y,x:undefined,y:undefined,geocoded:undefined}),place,
    now:current,last_24h:last24,forecast_belaqi:forecast,annual_street_level:streetOut,annual_background:annualOut,nearest_stations:stations?.stations||(stations?.error?{error:stations.error}:null),
    station_search:stations?.stations?{candidate_count:stations.candidate_count,checked_count:stations.checked_count,search_radius_km:stations.search_radius_km,all_candidates_checked:stations.checked_count===stations.candidate_count}:null,
    standards,
    note:"Modelled values (RIO, ATMO-Street) are interpolations of the measuring network; station values are measurements at that station. Hourly values are not comparable with annual standards. Times are UTC.",
    provenance:{source:"IRCEL-CELINE (Belgian Interregional Environment Agency)",licence:"CC BY 4.0",datasets:["RIO interpolated hourly, 24-hour and annual means","BelAQI forecast","ATMO-Street annual means (Flanders)","SOS measurements"],
      citation:"IRCEL-CELINE, air quality data (RIO, ATMO-Street, BelAQI forecast, measurements), CC BY 4.0, retrieved "+new Date().toISOString().slice(0,10)+".",services:"https://geo.irceline.be/"}});
}
