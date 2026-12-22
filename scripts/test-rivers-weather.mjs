// Offline tests for river_levels and weather: the conversions and judgements that make their answers true, on synthetic upstream
// answers shaped like the real KiWIS and KMI GeoServer responses (recorded fixtures cover the real shapes; these cover the edge cases).
import assert from "node:assert/strict";
import { makeDovClient } from "../dov.mjs";
import { riverLevels, RIVER_HOSTS, forecastOf, gaugesForRiver, normalizeGaugeSeries } from "../rivers.mjs";
import { weather, WEATHER_HOSTS, warningAreas, kmiWarnings, interpretWarnings, MA_DISCLAIMER } from "../weather.mjs";
import { atTime } from "../lib/fixtures.mjs";
import { checkAnswer } from "../lib/tool-contract.mjs";
import {cachedSource} from "../lib/source-cache.mjs";

const NOW="2026-11-15T13:40:00Z",T=Date.parse(NOW);
const at=(minAgo)=>new Date(T-minAgo*60000).toISOString().replace(".000Z","+00:00");
const json=(o,status=200)=>new Response(JSON.stringify(o),{status,headers:{"content-type":"application/json"}});
const P=u=>Object.fromEntries(new URL(u).searchParams);

// ---------------- river_levels ----------------
// A named river is not a substring in a station name or a related waterway name.
const waterwayFixture=[
  {river:"Dender",name:"Geraardsbergen/Dender"},
  {river:"Zeeschelde",name:"Dendermonde tij/Zeeschelde"},
  {river:"Oude Dender",name:"Denderbelle/Pasbeek"},
  {river:"Maasplassen",name:"Rotem/Maasplassen"},
  {river:"Maas",name:"Sint-Pieter Noord/Maas"},
  {river:"Zwalmbeek",name:"Nederzwalm/Zwalmbeek"},
  {river:"Oude Zwalmbeek",name:"Other gauge"}
];
assert.deepEqual(gaugesForRiver(waterwayFixture,"Dender").map(x=>x.river),["Dender"]);
assert.deepEqual(gaugesForRiver(waterwayFixture,"Maas").map(x=>x.river),["Maas"]);
assert.deepEqual(gaugesForRiver(waterwayFixture,"Zwalm").map(x=>x.river),["Zwalmbeek"]);
assert.equal(gaugesForRiver(waterwayFixture,"Dendermonde").length,0,"station names cannot select a different river");


// VMM gauge A: reading 0.15 above a gauge zero of 24.03 m TAW, watch 26.15 / alarm 26.50 (TAW); exceedance statistics P10 high, P90 low.
// VMM gauge B: reading 6.6 with zero 11.5 -> 18.1 m TAW, ABOVE its watch level 18.0.  VMM gauge C: last value in 2014 (retired).
// VMM gauge D: thresholds 20 m away from its level (other reference): must not be compared.
// HIC tidal gauge: swings 5 m in 24 h.
const vmmLayer=[
  {ts_id:1,timestamp:at(10),ts_value:0.15,station_latitude:50.838,station_longitude:4.643,ts_name:"Pv.15",station_no:"L08_097",station_name:"Korbeek-Dijle/Dijle",ts_unitsymbol:"m",river_name:"Dijle",Level_Alarm:"26.5 m",Level_Waak:"26.15 m",Level_PreAlarm:"26.4 m",GAUGE_DATUM:"24.032",dataowner:"VMM"},
  {ts_id:11,timestamp:at(10),ts_value:0.15,station_latitude:50.838,station_longitude:4.643,ts_name:"Pv.15-fout",station_no:"L08_097",station_name:"Korbeek-Dijle/Dijle",ts_unitsymbol:"m",river_name:"Dijle",GAUGE_DATUM:"24.032"},
  {ts_id:2,timestamp:at(10),ts_value:6.6,station_latitude:50.85,station_longitude:4.65,ts_name:"Pv.15",station_no:"S01_42A8",station_name:"Ichtegem/Trogbeek",ts_unitsymbol:"m",river_name:"",Level_Alarm:"19.2 m",Level_Waak:"18,0",GAUGE_DATUM:"11.5",dataowner:"Provincie"},
  {ts_id:3,timestamp:"2014-01-30T08:30:00.000+01:00",ts_value:19.2,station_latitude:50.839,station_longitude:4.644,ts_name:"Pv.15",station_no:"K08_016",station_name:"Leuven/Dijle/Dijlemolens",ts_unitsymbol:"m",river_name:"Dijle",GAUGE_DATUM:""},
  {ts_id:4,timestamp:at(10),ts_value:2.0,station_latitude:50.86,station_longitude:4.66,ts_name:"P.15",station_no:"K04_999",station_name:"Elsewhere/Beek",ts_unitsymbol:"m",river_name:"Beek",Level_Alarm:"25 m",Level_Waak:"24 m",GAUGE_DATUM:"0.0"},
  {ts_id:5,timestamp:at(10),ts_value:0.5,station_latitude:50.70,station_longitude:5.50,ts_name:"Pv.15",station_no:"S11_557",station_name:"Xhendremael/Beek",ts_unitsymbol:"m",river_name:"Beek",GAUGE_DATUM:"144.5"}
];
const hicLayer=[{ts_id:9,timestamp:at(5),ts_value:0.7,station_latitude:51.2213,station_longitude:4.3977,ts_name:"Pv",station_no:"zes21a-1066",station_name:"Antwerpen tij/Zeeschelde",ts_unitsymbol:"m",Portal_Rivier:"Zeeschelde",GAUGE_DATUM:"0.0",dataowner:"HIC"}];
const series=(f,n=105,stepMin=15)=>Array.from({length:n},(_,i)=>{const m=(n-1-i)*stepMin;return[at(m),f(m/60)]});
// forecasts: VMM run 1 h ago for L08_097, rising 0.15 -> 2.30 above the gauge zero (24.18 -> 26.33 m TAW) over 48 h, so it crosses the
// watch level (26.15) and not the alarm level (26.50); catchment rain 0 -> 41.5 mm. A second VMM run (Ichtegem) stopped years ago.
// HIC: the Antwerp tide forecast (W_voorspeld), two high waters a day.
const fcRun=T-36e5;
const vmmFc=Array.from({length:4*60},(_,i)=>{const t=fcRun-12*36e5+i*15*60e3,h=(t-T)/36e5;return[new Date(t).toISOString(),h<=0?24.18:24.18+2.15*Math.min(1,h/48)]});
const hicTide=Array.from({length:12*60},(_,i)=>{const t=T-36e5+i*5*60e3,h=(t-T)/36e5;return[new Date(t).toISOString(),round2(2.6+2.5*Math.cos((h+0.5)/12.42*2*Math.PI))]});
function round2(x){return Math.round(x*100)/100}
function kiwis({hicDown=false,noForecast=false,fcTimeout=false,historyDown=false,statusDown=false,alter=null}={}){
  return async url=>{
    const u=new URL(url),p=P(url),host=u.hostname;
    const override=alter?.(p,host);if(override)return override;
    if(host==="hicws.vlaanderen.be"&&hicDown)throw Object.assign(new Error("t"),{name:"TimeoutError"});
    if(p.request==="getTimeseriesValueLayer"&&p.timeseriesgroup_id==="179890")return json(noForecast?[]:[
      {ts_id:501,station_no:"L08_097",parametertype_name:"H_voorspeld",timestamp:new Date(fcRun).toISOString()},
      {ts_id:502,station_no:"L08_097",parametertype_name:"NcatchCum_voorspeld",timestamp:new Date(fcRun).toISOString()},
      {ts_id:503,station_no:"S01_42A8",parametertype_name:"H_voorspeld",timestamp:"2021-07-01T05:00:00+02:00"}]);
    if(p.request==="getTimeseriesValueLayer"&&p.timeseriesgroup_id==="506056")return json(noForecast?[]:[{ts_id:601,station_no:"zes21a-1066",parametertype_name:"W_voorspeld",timestamp:new Date(T-36e5).toISOString()}]);
    if(p.request==="getTimeseriesValues"&&!p.period&&!p.from){
      if(fcTimeout)throw Object.assign(new Error("t"),{name:"TimeoutError"});
      assert.ok(!p.to,"forecast values are asked without a window (HIC answers nothing with one)");
      const ids=p.ts_id.split(",");
      assert.ok(!ids.includes("503"),"a stale forecast run is not read");
      return json(ids.map(id=>({ts_id:id,data:id==="501"?vmmFc:id==="502"?vmmFc.map(([t],i)=>[t,Math.max(0,(i-48)*0.21)]):id==="601"?hicTide:[]})));
    }
    if(p.request==="getTimeseriesValueLayer"&&p.timeseriesgroup_id==="118730")return json(vmmLayer);
    if(p.request==="getTimeseriesValueLayer"&&p.timeseriesgroup_id==="156154")return json(hicLayer);
    if(p.request==="getTimeseriesValueLayer"&&p.timeseriesgroup_id==="111236,111237"){
      if(statusDown)throw Object.assign(new Error("timeout"),{name:"TimeoutError"});
      return json([
      {ts_name:"AlarmStatus",station_no:"L08_097",ts_value:0,timestamp:at(40)},{ts_name:"KT-AlarmStatus.O",station_no:"L08_097",ts_value:2,timestamp:new Date(T+36e5*30).toISOString()},
      {ts_name:"AlarmStatus",station_no:"S01_42A8",ts_value:1,timestamp:at(40)}]);
    }
    if(p.request==="getTimeseriesValueLayer"&&p.timeseriesgroup_id.startsWith("156152"))return json([{ts_name:"AlarmStatus.O",station_no:"zes21a-1066",ts_value:0,timestamp:at(10)},
      {ts_name:"DrempelWaak.O",station_no:"zes21a-1066",ts_value:6.6,timestamp:"2022-12-14T00:00:00+01:00"},{ts_name:"DrempelAlarm.O",station_no:"zes21a-1066",ts_value:7.3,timestamp:"2022-12-14T00:00:00+01:00"}]);
    if(p.request==="getTimeseriesValues"&&p.period==="PT26H"){
      if(historyDown)throw Object.assign(new Error("timeout"),{name:"TimeoutError"});
      const ids=p.ts_id.split(",");
      return json(ids.map(id=>({ts_id:id,data:id==="9"?series(h=>2.6+2.5*Math.cos(h/12.42*2*Math.PI),313,5)   // tide: 5 m swing
        :id==="5"?series(h=>0.5+0.3*Math.sin(h/4*2*Math.PI))   // a brook after showers: turns every 2 h, at 145 m TAW
        :id==="2"?series(h=>6.6+0.02*h):series(()=>0.15)})));
    }
    if(p.request==="getTimeseriesList")return json([["station_no","ts_id","ts_name"],["L08_097","101","AnalysePeriodeP90"],["L08_097","102","AnalysePeriodeP10"],["L08_097","103","AnalysePeriodeP25"],["L08_097","104","AnalysePeriodeP75"]]);
    if(p.request==="getTimeseriesValues"&&p.ts_id==="101,102,103,104"){
      assert.match(p.from||"",/^\d{4}-01-01$/,"VMM statistics are read from a few years back (the newest row is an empty placeholder)");
      const v={101:24.199,102:24.40,103:24.35,104:24.22};
      return json(Object.entries(v).map(([id,x])=>({ts_id:id,data:[["2025-01-01T00:00:00.000+01:00",x+0.01],["2026-01-01T00:00:00.000+01:00",x],["2027-01-01T00:00:00.000+01:00",null]]})));
    }
    throw new Error("unexpected request "+url);
  };
}
const river=(args,opts)=>atTime(NOW,()=>{const client=makeDovClient({fetchImpl:kiwis(opts),hosts:[...RIVER_HOSTS,"geo.api.vlaanderen.be","best.pr.fedservices.be"],maxRequests:18});return riverLevels(client,args,{})});

{ // Neither Beek gauge has comparable thresholds (one has a mismatched reference, one has none).
  const out=await river({river:"Beek",max_stations:2});
  assert.equal(out.gauges.length,2);
  assert.ok(out.key_facts.some(f=>f.includes("Threshold exceedance cannot be evaluated for any of these 2 gauges")));
  assert.ok(out.key_facts.some(f=>f.includes("not compared")));
}

{ // absolute level = reading + gauge zero; thresholds compared in TAW; exceedance percentiles read the right way round; forecast status
  const out=await river({station:"L08_097"});
  assert.deepEqual(checkAnswer(out),[]);
  const g=out.gauges[0];
  assert.equal(g.latest.level_m_taw,24.18);assert.equal(g.latest.level_above_gauge_zero_m,0.15);
  assert.equal(g.thresholds.below_watch_cm,197);assert.equal(g.thresholds.below_alarm_cm,232);assert.equal(g.above_threshold,"none");
  assert.deepEqual(g.usual_range.range_80pct_m_taw,[24.2,24.4],"P90 (low) and P10 (high) give the band, whatever the order");
  assert.match(g.usual_range.position,/below the usual range/);
  assert.equal(g.forecast_status.highest_code_expected,2);assert.match(out.key_facts[0],/FORECAST/);
  assert.match(out.key_facts[0],/197 cm below the watch level \(26\.15 m\)/);
  assert.equal(g.change_cm.last_24h,0,"the 24-hour change is present (history reaches back 26 h)");assert.equal(g.last_24h.values,97,"min/max and counts cover 24 h only");
  assert.equal(g.series.ts_name,"Pv.15","the -fout series is never used");
  // the publisher's level forecast: rise to the peak, the watch level crossed, the alarm level not, catchment rain
  const f=g.level_forecast;
  // the run ends 46.75 h ahead at 24.18 + 2.15 x 46.75/48 = 26.27 m: above the watch level (26.15, crossed 44 h ahead), below pre-alarm 26.40
  assert.equal(f.trend,"rising");assert.equal(f.peak_m_taw,26.27);assert.equal(f.change_to_peak_cm,209);assert.equal(f.still_rising_at_end,true);
  assert.ok(f.reaches.watch&&!f.reaches.pre_alarm&&!f.reaches.alarm,"watch reached, pre-alarm and alarm not");
  assert.equal(f.reaches.watch.first_reached_utc,"2026-11-17T09:40Z","the first 15-minute value at or above 26.15 m (44 h ahead: 26.1508 m)");
  assert.equal(f.model_minus_measured_now_cm,0);
  assert.equal(f.measured_reference.time_utc,g.latest.time_utc,"history and station list can publish different latest timestamps");
  assert.equal(f.catchment_rain_forecast_mm,39.3,"rain still to fall: end of the run minus the value now (hindcast rain excluded)");
  assert.match(out.key_facts[0],/FORECAST: VMM forecast \(run [^)]+\): reaches the watch level \(26\.15 m\) at 17 Nov, 10:40, peak 26\.27 m at 17 Nov, \d\d:\d\d; 39\.3 mm of rain forecast over the catchment/);
  assert.ok(out.key_facts[0].length<=600);
}
{ // Model and observation disagree: neither the bias nor a predicted threshold crossing is an observed rise.
  const fc={level:{run:T-3600000,ts_id:1}};
  const vals={1:[[-15,9.30],[0,9.30],[15,9.31],[30,9.32],[45,9.31]].map(([m,v])=>[T+m*60000,v])};
  const out=forecastOf(fc,vals,{now:T,measured:9.21,measuredTime:new Date(T-600000).toISOString(),thresholds:{watch:9.25,alarm:9.5},provider:"vmm"});
  assert.equal(out.change_from_model_to_peak_cm,2);assert.equal(out.change_from_measured_to_peak_cm,11);
  assert.equal(out.change_to_peak_reference,"model_reference");assert.equal(out.model_minus_measured_now_cm,9);
  assert.equal(out.threshold_assessments.watch.measured_at_or_above,false);assert.equal(out.threshold_assessments.watch.model_reference_at_or_above,true);assert.equal(out.threshold_assessments.watch.future_model_at_or_above,true);
  assert.equal(out.reaches,undefined,"already above in model is not a new modeled crossing");
  assert.equal(out.peak_below_cm.alarm,18);
}
{ // No near-current model point: measurement comparison remains available, model trend is not invented.
  const fc={level:{run:T-3600000,ts_id:1}};
  const vals={1:[[60,9.31],[75,9.32],[90,9.31],[105,9.30]].map(([m,v])=>[T+m*60000,v])};
  const out=forecastOf(fc,vals,{now:T,measured:9.21,thresholds:{watch:9.25},provider:"vmm"});
  assert.equal(out.change_to_peak_reference,"measured_reference");assert.equal(out.change_from_measured_to_peak_cm,11);
  assert.equal(out.trend,undefined);assert.equal(out.change_from_model_to_peak_cm,undefined);
  assert.equal(out.threshold_assessments.watch.future_model_at_or_above,true);
}
{ // Contradictory selectors fail before the providers are contacted.
  const fail=makeDovClient({fetchImpl:async()=>{throw Error("must not fetch")}});
  assert.match((await riverLevels(fail,{station:"L08_097",address:"Leuven"})).error,/not both/);
  assert.match((await riverLevels(fail,{river:"Demer",radius_km:2})).error,/radius_km requires/);
  assert.match((await riverLevels(fail,{station:"L08_097",radius_km:2})).error,/radius_km requires/);
  assert.equal(fail.used,0);
}
{ // a stale forecast run is not reported as a forecast
  const out=await river({station:"Ichtegem"});
  assert.equal(out.gauges[0].level_forecast,undefined);
}
{ // without forecasts the answer is unchanged in shape
  const out=await river({station:"L08_097"},{noForecast:true});
  assert.equal(out.gauges[0].level_forecast,undefined);assert.doesNotMatch(out.key_facts[0],/VMM forecast/);
  assert.equal(out.complete,undefined,"no forecast published is not a partial answer");
}
{ // a forecast that times out is said to be missing (and the answer marked partial), never silently left out
  const out=await river({station:"L08_097"},{fcTimeout:true});
  assert.equal(out.gauges[0].level_forecast,undefined);assert.equal(out.complete,false);assert.deepEqual(out.search.forecasts_not_answering,["VMM"]);
  assert.match(out.key_facts.at(-1),/^The VMM water-level forecast could not be read just now \(waterinfo\.be \(VMM\) did not answer within \d+ s\); the levels above are measured only/);
  assert.deepEqual(checkAnswer(out),[]);
}
{ // A silent history endpoint must not be mistaken for a flat river.
  const out=await river({station:"L08_097"},{historyDown:true});
  assert.equal(out.complete,false);
  assert.deepEqual(out.search.details_not_answering,[{provider:"VMM",detail:"24-hour history"}]);
  assert.equal(out.gauges[0].change_cm,undefined);
  assert.match(out.key_facts.at(-1),/24-hour history could not be read/);
  assert.equal(out.gauges[0].latest.level_m_taw,24.18,"the latest dated gauge reading may still be shown");
}
{ // Missing official status is explicit; an absent status must never mean 'normal'.
  const out=await river({station:"L08_097"},{statusDown:true});
  assert.equal(out.complete,false);
  assert.deepEqual(out.search.details_not_answering,[{provider:"VMM",detail:"official status"}]);
  assert.equal(out.gauges[0].official_status,undefined);
}
{ // above the watch level: said plainly, with a negative margin
  const out=await river({station:"Ichtegem"});
  const g=out.gauges[0];
  assert.equal(g.latest.level_m_taw,18.1);assert.equal(g.above_threshold,"watch");assert.equal(g.thresholds.below_watch_cm,-10);
  assert.match(out.key_facts[0],/10 cm ABOVE the watch level/);assert.equal(g.trend,"falling");
  assert.equal(g.official_status.label,"alarm level 1 of 3 (1 = lowest)");
}
{ // a gauge silent since 2014 is not "now"; named, it gets a clear error
  const out=await river({station:"Dijlemolens"});
  assert.match(out.error,/has not reported in the last 3 hours \(last value 2014-01-30/);
}
{ // A river mismatch is not a stale gauge; the same identity works with its published river.
  const wrong=await river({station:"L08_097",river:"Beek"});
  assert.match(wrong.error,/does not match river 'Beek'.*Dijle/);
  assert.doesNotMatch(wrong.error,/has not reported/);
  const absentRiver=await river({station:"L08_097",river:"Maas"});
  assert.match(absentRiver.error,/does not match river 'Maas'/);
  assert.equal((await river({station:"L08_097",river:"Dijle"})).gauges[0].station_no,"L08_097");
  assert.match((await river({station:"K08_016",river:"Dijle"})).error,/has not reported/);
}
{ // thresholds 20 m from the level are not compared (different reference)
  const out=await river({station:"K04_999"});
  assert.equal(out.gauges[0].thresholds.below_watch_cm,undefined);assert.match(out.gauges[0].thresholds.note,/not compared/);
  assert.equal(out.gauges[0].above_threshold,undefined);
}
{ // a brook 145 m above sea level that rises and falls with showers is never called tidal
  const out=await river({station:"Xhendremael"});
  const g=out.gauges[0];
  assert.equal(g.tidal,undefined);assert.match(g.trend,/^(rising|falling|steady)$/);assert.doesNotMatch(out.key_facts[0],/tid/);
}
{ // tidal gauge: no "rising/falling" trend claims, low and high water instead
  const out=await river({station:"Antwerpen tij"});
  const g=out.gauges[0];
  assert.equal(g.tidal,true);assert.match(g.trend,/^tide (rising|falling)$/);assert.equal(g.change_cm.last_24h,undefined);
  assert.match(out.key_facts[0],/tidal gauge, low and high water in the last 24 h 0\.1\d and 5\.\d\d m/);
  assert.equal(g.latest.level_m_taw,5.1);assert.equal(g.thresholds.below_watch_cm,150,"the newest reading (series) is compared, not the older layer value");
  // the tide forecast gives the next high and low waters, about 12 h 25 min apart, and no "rising to" claims
  const f=g.level_forecast;
  assert.equal(f.next_high_waters.length,2);assert.equal(f.next_low_waters.length,2);assert.equal(f.peak_m_taw,undefined);
  const gap=(Date.parse(f.next_high_waters[1].time_utc)-Date.parse(f.next_high_waters[0].time_utc))/36e5;assert.ok(gap>12&&gap<13,"two high waters 12-13 h apart, got "+gap);
  assert.equal(f.next_high_waters[0].level_m_taw,5.1);
  assert.match(out.key_facts[0],/HIC forecast \(run [^)]+\): next high water \d+ Nov, \d\d:\d\d at 5\.10 m, then \d+ Nov, \d\d:\d\d at 5\.10 m; next low water/);
}
{ // A transient gauge-list failure gets one bounded retry, not a missing station.
  let attempts=0;
  const out=await river({latitude:50.838,longitude:4.643,max_stations:5},{alter:(p,host)=>{
    if(host==="hicws.vlaanderen.be"&&p.request==="getTimeseriesValueLayer"&&p.timeseriesgroup_id==="156154"&&++attempts===1)return new Response("temporary",{status:503});
  }});
  assert.equal(attempts,2);assert.equal(out.search.gauge_list_attempts?.hic,2);
}
{ // nearest gauges by coordinates; the retired gauge is counted but not listed; one service down is reported, not hidden
  const out=await river({latitude:50.838,longitude:4.643,max_stations:5},{hicDown:true});
  assert.ok(out.gauges.every(g=>g.station_no!=="K08_016"));
  assert.equal(out.search.gauges_not_reporting,1);
  assert.deepEqual(out.search.services_not_answering,["HIC"]);
  assert.equal(out.gauges[0].station_no,"L08_097");
  assert.equal(out.complete,false,"an answer missing a provider's gauges is partial");
  assert.match(out.key_facts.find(f=>f.startsWith("Incomplete")),/^Incomplete: The HIC gauge list did not answer just now \(.+\); its gauges are missing from this answer, so ask again in a minute for the full picture\.$/);
}
{ // the 16 Nov golden failure: HIC's list down must not turn a real HIC gauge into "no gauge matches"
  const st=await river({station:"Antwerpen tij"},{hicDown:true});
  assert.match(st.error,/^No gauge matches 'Antwerpen tij' among the gauges that answered, but the HIC gauge list did not answer just now \(.+\), so try again in a minute\.$/);
  assert.deepEqual(st.services_not_answering,["HIC"]);
  const rv=await river({river:"Zeeschelde"},{hicDown:true});
  assert.match(rv.error,/among the gauges that answered, but the HIC gauge list did not answer just now/);
  // with every list answering, an unknown name still gets the plain advice
  assert.match((await river({station:"Nergenshuizen"})).error,/^No gauge matches 'Nergenshuizen'\. Give the station name/);
}
{ // a river filter with no match, and no arguments
  assert.match((await river({river:"Maas"})).error,/No gauge reporting now has river 'Maas'/);
  assert.match((await river({})).error,/Give an address/);
}
{ // a place far from every Flemish gauge: an explanation, not a gauge 80 km away
  const out=await river({latitude:50.1,longitude:5.5});
  assert.match(out.error,/Wallonia's gauges \(SPW/);
}

// An explicit zero datum is evidence; an absent datum is not zero.
{
  const out=await river({station:"L08_097"},{alter:p=>p.timeseriesgroup_id==="118730"?json([{...vmmLayer[0],GAUGE_DATUM:null}]):null});
  const g=out.gauges[0];
  assert.equal(g.latest.level_m_taw,undefined);
  assert.equal(g.latest.level_as_published_m,0.15);
  assert.equal(g.latest.vertical_reference,"unknown");
  assert.equal(g.thresholds.below_watch_cm,undefined);
  assert.equal(g.above_threshold,undefined);
  assert.equal(g.usual_range.position,undefined);
  assert.equal(g.last_24h,undefined);
  assert.equal(out.complete,false);
  assert.match(out.key_facts[0],/vertical reference unknown/);
  const explicit=await river({station:"K04_999"});
  assert.equal(explicit.gauges[0].latest.gauge_zero_m_taw,0);
  assert.equal(explicit.gauges[0].latest.level_m_taw,0.15);
}
// History order is not a chronology guarantee, and old history must not
// overwrite a newer layer value. Contradictory samples are not a trend.
{
  assert.deepEqual(normalizeGaugeSeries([[T,2],[T-1000,1],[T,2],["bad",9],[T+60000,3]],{maxTime:T}),[[T-1000,1],[T,2]]);
  assert.equal(normalizeGaugeSeries([[T,1],[T,2]]),null);
  for(const rows of [[[at(60),0.05],[at(30),0.06]],[[at(0),0.05],[at(0),0.06]]]){
    const out=await river({station:"L08_097"},{alter:p=>p.period==="PT26H"?json([{ts_id:"1",data:rows}]):null});
    const g=out.gauges[0];
    assert.equal(g.latest.level_m_taw,24.18);
    assert.equal(g.latest.time_utc,"2026-11-15T13:30Z");
    assert.equal(g.change_cm,undefined);
    assert.match(g.history_note,/withheld/);
    assert.equal(out.complete,false);
  }
  const newer=await river({station:"L08_097"},{alter:p=>p.period==="PT26H"?json([{ts_id:"1",data:[[at(0),0.25],[at(15),0.2],[at(-120),9]]}]):null});
  assert.equal(newer.gauges[0].latest.level_m_taw,24.28);
  assert.equal(newer.gauges[0].latest.time_utc,"2026-11-15T13:40Z");
}
{ // A future or null reading may not mask a valid current series.
  const out=await river({station:"L08_097"},{alter:p=>p.timeseriesgroup_id==="118730"?json([vmmLayer[0],{...vmmLayer[0],ts_id:44,timestamp:at(-120),ts_value:9},{...vmmLayer[0],ts_id:45,timestamp:at(0),ts_value:null}]):null});
  assert.equal(out.gauges[0].series.ts_id,"1");
}
{ // Old normal, invalid status and reversed thresholds do not establish safety.
  const old=await river({station:"L08_097"},{noForecast:true,alter:p=>p.timeseriesgroup_id==="111236,111237"?json([{ts_name:"AlarmStatus",station_no:"L08_097",ts_value:0,timestamp:at(600)},{ts_name:"KT-AlarmStatus.O",station_no:"L08_097",ts_value:2,timestamp:at(60)}]):null});
  assert.equal(old.gauges[0].official_status.stale,true);
  assert.match(old.key_facts[0],/stale, not current/);
  assert.equal(old.gauges[0].forecast_status,undefined);
  const bad=await river({station:"L08_097"},{alter:p=>p.timeseriesgroup_id==="111236,111237"?json([{ts_name:"AlarmStatus",station_no:"L08_097",ts_value:4,timestamp:at(10)}]):p.timeseriesgroup_id==="118730"?json([{...vmmLayer[0],Level_PreAlarm:"25 m"}]):null});
  assert.equal(bad.gauges[0].official_status,undefined);
  assert.equal(bad.gauges[0].above_threshold,undefined);
  assert.match(bad.gauges[0].thresholds.note,/order is inconsistent/);
  assert.equal(bad.gauges[0].level_forecast.threshold_assessments,undefined);
}
{ // An out-of-order forecast is sorted; future run timestamps and conflicting
  // duplicate samples are not accepted as predictions.
  const fc={level:{run:T-3600000,ts_id:1}};
  const vals={1:[[30,9.32],[15,9.31],[0,9.3],[45,9.31]].map(([m,v])=>[T+m*60000,v])};
  const out=forecastOf(fc,vals,{now:T,provider:"vmm"});
  assert.equal(out.peak_m_taw,9.32);
  assert.equal(out.until_utc,"2026-11-15T14:25Z");
  assert.equal(forecastOf({level:{run:T+3600000,ts_id:1}},vals,{now:T,provider:"vmm"}),null);
  assert.equal(forecastOf(fc,{1:[...vals[1],[T+30*60000,10]]},{now:T,provider:"vmm"}),null);
}

// ---------------- weather ----------------
// Synop station 6447 reports; ALARO steps give accumulated precipitation in METRES, temperature in kelvin, wind as u/v.
const synRows=(code,{knots=false}={})=>{
  const rows=[];
  for(let h=26;h>=0;h--){
    const t=new Date(Math.floor(T/36e5)*36e5-h*36e5),hh=t.getUTCHours();
    rows.push({code,timestamp:t.toISOString().replace(".000",""),temp:5+h%7,humidity_relative:h===0?null:80,wind_speed:knots?10:5,wind_speed_unit:knots?4:1,wind_direction:225,wind_peak_speed:12,pressure:1005,cloudiness:8,
      precip_quantity:hh===6||hh===18?1.2:hh===0||hh===12?0.3:null,precip_range:hh===6||hh===18?2:hh===0||hh===12?1:null});
  }
  return rows;
};
const feat=rows=>({type:"FeatureCollection",features:rows.map(r=>({type:"Feature",geometry:{type:"Point",coordinates:[r.lon??4.358,r.lat??50.797]},properties:r}))});
// MeteoAlarm's Belgium feed, as KMI fills it: CAP alerts with one info block per language, NUTS2 geocodes, awareness level "n; colour; ..."
const cap=({id,code,area,level,colour,type,onsetH,expiresH,sent="2026-11-15T10:00:00+01:00",msgType="Alert",references})=>({uuid:id,alert:{identifier:id,sender:"kmi-irm",sent,status:"Actual",msgType,scope:"Public",...(references?{references}:{}),
  info:["en-GB","nl-BE","fr-BE","de-DE"].map(language=>({language,category:["Met"],event:colour+" warning for "+type+" ("+language+")",headline:colour+" warning for "+type+" in Belgium - "+area+" ("+language+")",
    description:"Original "+language+" text for "+type+" in "+area+".",instruction:"Be vigilant",onset:new Date(T+onsetH*36e5).toISOString(),expires:new Date(T+expiresH*36e5).toISOString(),
    severity:"Moderate",certainty:"Likely",urgency:"Expected",senderName:"Royal Meteorological Institute of Belgium",web:"https://www.meteo.be/en/weather/warnings/overview-belgium",
    parameter:[{valueName:"awareness_level",value:level+"; "+colour+"; Moderate"},{valueName:"awareness_type",value:"1; "+type}],
    area:[{areaDesc:area,geocode:[{valueName:"NUTS2",value:code}]}]}))}});
const FEED=[cap({id:"old",code:"BE004",area:"Brabant",level:2,colour:"yellow",type:"Fog",onsetH:-30,expiresH:-20}),       // expired: still in the feed, must be ignored
  cap({id:"wind",code:"BE004",area:"Brabant",level:3,colour:"orange",type:"Wind",onsetH:5,expiresH:20}),                     // announced
  cap({id:"fog",code:"BE21",area:"Antwerp",level:2,colour:"yellow",type:"Fog",onsetH:-1,expiresH:3}),                         // in force, other province
  cap({id:"green",code:"BE004",area:"Brabant",level:1,colour:"Green",type:"Snow-ice",onsetH:-2,expiresH:10}),               // green: issued, not a warning
  cap({id:"coast",code:"BE801",area:"Coastal zone",level:2,colour:"yellow",type:"Wind",onsetH:-1,expiresH:6}),
  cap({id:"cancel",code:"BE004",area:"Brabant",level:4,colour:"red",type:"Rain",onsetH:-1,expiresH:6,msgType:"Cancel",references:"kmi-irm,old,2026-11-15T10:00:00+01:00"})];
function kmi({failSteps=new Set(),missingRainSteps=new Set(),missingDaily=new Set(),nullDailyRain=new Set(),missingSynHours=new Set(),knots=false,feed=FEED,feedDown=false,alterSyn=null}={}){
  const run0=Date.parse("2026-11-15T06:00:00Z"),acc=h=>h<=6?0:(h-6)*0.0005;   // 0.5 mm per hour after 6 h, in metres
  return async url=>{
    const u=new URL(url),p=Object.fromEntries([...u.searchParams].map(([k,v])=>[k.toLowerCase(),v]));
    if(u.pathname.endsWith("/alaro/2_m_temperature/wms"))return new Response('<Layer><Dimension name="time" default="2026-11-15T06:00:00Z" units="ISO8601">2026-11-15T06:00:00.000Z/2026-11-17T18:00:00.000Z/PT1H</Dimension></Layer>',{headers:{"content-type":"text/xml"}});
    if(p.typenames==="synop:synop_station")return json(feat([{code:6447,name:"UCCLE",altitude:100,lon:4.358,lat:50.797},{code:6451,name:"ZAVENTEM",lon:4.47,lat:50.9}]));
    if(p.typenames==="aws:aws_station")return json(feat([{code:6447,name:"UCCLE",lon:4.358,lat:50.797}]));
    if(p.typenames==="synop:synop_data"){assert.match(p.cql_filter,/^code IN \(6447,6451\) AND timestamp >= '\d{4}-\d\d-\d\dT\d\d:00:00Z'$/);const rows=[...synRows(6447,{knots}),...synRows(6451)].filter(r=>!missingSynHours.has((Math.floor(T/36e5)*36e5-Date.parse(r.timestamp))/36e5));return json(feat(alterSyn?alterSyn(rows):rows))}
    if(p.typenames==="aws:aws_1day")return json(feat([1,2,3,4,5,6,7,8].filter(d=>!missingDaily.has(d)).map(d=>({code:6447,timestamp:new Date(T-d*864e5).toISOString().slice(0,10)+"T00:00:00Z",precip_quantity:nullDailyRain.has(d)?null:d===2?6.5:0,temp_max:10+d,temp_min:d-3,sun_duration:120,wind_gusts_speed:10}))));
    if(u.pathname.endsWith("/alaro/wms")&&p.request==="GetFeatureInfo"){
      const t=Date.parse(p.time),h=(t-run0)/36e5;
      if(failSteps.has(h))return new Response("",{status:503});
      // the accumulation dips by a hair at one step (interpolation): must not become negative rain
      const a=h===13?acc(9.99):acc(h);
      const vals=[275.15+h/10,275.25+h/10,275.05+h/10,missingRainSteps.has(h)?null:a,-5,0,-12,-5,0.75,88,0,0];
      return json({type:"FeatureCollection",features:vals.map(v=>({type:"Feature",properties:{x:v}}))});
    }
    if(u.hostname==="geo.api.vlaanderen.be")return json({LocationResult:[]});
    if(u.hostname==="feeds.meteoalarm.org"){if(feedDown)throw new Error("down");assert.equal(u.pathname,"/api/v1/warnings/feeds-belgium");return json({warnings:feed})}
    throw new Error("unexpected request "+url);
  };
}
const wx=(args,opts)=>atTime(NOW,()=>weather(makeDovClient({fetchImpl:kmi(opts),hosts:[...WEATHER_HOSTS,"geo.api.vlaanderen.be","best.pr.fedservices.be"],maxRequests:20}),args,{}));
{
  const out=await wx({latitude:50.80,longitude:4.36});
  assert.deepEqual(checkAnswer(out),[]);
  const now=out.observed.now;
  assert.equal(out.observed.station,"UCCLE");assert.equal(now.wind_kmh,18);assert.equal(now.wind_from,"SW");assert.equal(now.gust_kmh,43);
  // no place (no committed tables in this test): every Belgian warning in force or announced counts, the strongest first
  assert.match(out.key_facts[0],/^OFFICIAL KMI WARNINGS for Belgium \(the place could not be matched to a warning area\): ORANGE warning for wind \(from Sun 15 Nov, 19:40 until Mon 16 Nov, 10:40\); YELLOW warning for fog \(in force until Sun 15 Nov, 17:40\); YELLOW warning for wind/);
  assert.match(out.key_facts[0],/KMI: "Original en-GB text for Wind in Brabant\." \(issued Sun 15 Nov, 10:00, via MeteoAlarm; full text under warnings\)\.$/);
  assert.deepEqual(out.warnings.items.map(x=>x.identifier),["wind","fog","coast","green"],"expired and cancelled alerts are dropped; green is kept as a state");
  assert.equal(out.warnings.items[0].status,"announced");assert.equal(out.warnings.items[1].status,"in force");
  assert.equal(out.warnings.items[0].original_text["nl-BE"].description,"Original nl-BE text for Wind in Brabant.","the original text goes out unchanged");
  assert.equal(out.warnings.disclaimer,MA_DISCLAIMER);assert.match(out.warnings.source,/KMI\/IRM\), via EUMETNET – MeteoAlarm \(www\.meteoalarm\.org\)/);
  assert.match(out.provenance.citation,/www\.meteoalarm\.org/);
  assert.match(out.key_facts[1],/^NOW \(measured at KMI station UCCLE, .*: \d+ °C, overcast, wind SW 18 km\/h with gusts to 43 km\/h\.$/,"no 'humidity undefined' when humidity is missing");
  // 24 h precipitation = the 12 h report at 06 UTC + the 12 h report at 18 UTC the day before (not the 6 h ones in between)
  assert.equal(out.observed.last_24h.precip_mm,2.4);
  const s=out.forecast.steps;
  assert.equal(s[0].temp_c,2.7,"kelvin to °C (step 0 is 13 UTC, 7 h into the 06 UTC run)");
  assert.equal(s[1].precip_mm,1.5,"3 h x 0.5 mm: metres x 1000");
  assert.ok(s.every(x=>x.precip_mm==null||x.precip_mm>=0),"no negative rain");
  assert.equal(s[1].wind_from,"E","u = -5 m/s (towards west) is wind from the east");assert.equal(s[1].wind_kmh,18);assert.equal(s[1].gust_kmh,47);
  assert.equal(s[1].cloud_cover_pct,75);
  assert.equal(s[2].precip_mm,0,"an accumulation that dips (interpolation) is 0 mm, not negative");
  assert.equal(out.forecast.next_24h.precip_mm,12,"24 h of 0.5 mm/h");
  assert.equal(out.forecast.next_24h.precip_complete,true);assert.equal(out.forecast.next_24h.precip_coverage_hours,24);
  assert.match(out.key_facts.join(" "),/First rain of 0\.5 mm or more expected/);
  assert.equal(out.last_7_days.total_precip_mm,6.5);assert.equal(out.last_7_days.days.length,7);assert.equal(out.last_7_days.precip_complete,true);
  assert.ok(out.key_facts.every(f=>f.length<=600));
}
{ // warning areas: NIS codes to KMI's provinces; Brussels and both Brabants share BE004; coastal municipalities add the coastal zone
  assert.deepEqual(warningAreas("24062").map(a=>a.code),["BE004"]);assert.deepEqual(warningAreas("21004").map(a=>a.code),["BE004"]);
  assert.deepEqual(warningAreas("25072").map(a=>a.code),["BE004"]);assert.deepEqual(warningAreas("62063").map(a=>a.code),["BE33"]);
  assert.deepEqual(warningAreas("71022").map(a=>a.code),["BE22"],"Limburg is BE22, not Luxembourg");assert.deepEqual(warningAreas("82003").map(a=>a.code),["BE34"]);
  assert.deepEqual(warningAreas("35013").map(a=>a.code),["BE25","BE801"],"Ostend: West Flanders and the coastal zone");
  assert.deepEqual(warningAreas("44021").map(a=>a.code),["BE23"]);assert.deepEqual(warningAreas(null),[]);
  // filtering by area: Antwerp sees only its fog; Ostend sees the coastal wind
  const client=()=>makeDovClient({fetchImpl:kmi(),hosts:WEATHER_HOSTS,maxRequests:2});
  const ant=await atTime(NOW,()=>kmiWarnings(client(),warningAreas("11002"),Date.parse(NOW)));
  assert.deepEqual(ant.warnings.map(x=>x.identifier),["fog"]);
  const coast=await atTime(NOW,()=>kmiWarnings(client(),warningAreas("35013"),Date.parse(NOW)));
  assert.deepEqual(coast.warnings.map(x=>x.identifier),["coast"]);
}
{ // Truncation must never imply all active warning texts were returned.
  const feed=Array.from({length:10},(_,i)=>cap({id:"active-"+i,code:"BE004",area:"Brabant",level:2,colour:"yellow",type:"Wind",onsetH:-1,expiresH:3}));
  const out=await wx({latitude:50.80,longitude:4.36},{feed});
  assert.equal(out.warnings.total_messages,10);
  assert.equal(out.warnings.active_warnings,10);
  assert.equal(out.warnings.returned_messages,8);
  assert.equal(out.warnings.omitted_messages,2);
  assert.equal(out.warnings.items.length,8);
  assert.match(out.warnings.truncation_note,/complete original warnings/);
  assert.ok(out.key_facts.some(f=>f.includes("Not all active warning texts fit")));
  assert.equal(out.warnings.items[0].original_text["nl-BE"].description,"Original nl-BE text for Wind in Brabant.");
}
{ // the feed is down: never "no warning"
  const out=await wx({latitude:50.80,longitude:4.36},{feedDown:true});
  assert.match(out.key_facts[0],/^KMI's weather warnings could not be read just now .*this does not mean there is none/);
  assert.match(out.warnings.note,/does not mean there is none/);
  assert.ok(out.observed.now,"the rest of the answer still comes");
}
{ // a quiet feed: "no warning" is said, with the time it was read
  const out=await wx({latitude:50.80,longitude:4.36},{feed:[FEED[0],FEED[3]]});
  assert.match(out.key_facts[0],/^No yellow, orange or red KMI weather warning in force or announced for Belgium .*\(MeteoAlarm, read 15 Nov, 14:40 Brussels time\)\.$/);
  assert.equal(out.warnings.summary,"no yellow, orange or red warning");
}
{ // knots are converted
  const out=await wx({latitude:50.80,longitude:4.36},{knots:true});
  assert.equal(out.observed.now.wind_kmh,19);
}
{ // a forecast with failed steps never claims "no rain"
  const out=await wx({latitude:50.80,longitude:4.36},{failSteps:new Set([7.5+0.5,10,13,16,19,22,25,28,31,43,55].map(x=>x))});
  assert.doesNotMatch(out.key_facts.join(" "),/No period with 0\.5 mm/);
}
{ // Missing a model sample does not make the next interval three hours long.
  const out=await wx({latitude:50.80,longitude:4.36},{failSteps:new Set([10])});
  assert.equal(out.forecast.next_24h.complete,false);
  assert.equal(out.forecast.next_24h.precip_coverage_hours,24,"valid cumulative endpoints cover the wider interval");
  assert.match(out.key_facts.join(" "),/First rain of 0\.5 mm or more expected in the 6-hour period/);
}
{ // Null rain is not zero; missing daily and hourly readings are not full windows.
  const out=await wx({latitude:50.80,longitude:4.36},{missingRainSteps:new Set([10]),missingDaily:new Set([2]),nullDailyRain:new Set([3]),missingSynHours:new Set([1,2])});
  assert.equal(out.forecast.next_24h.precip_complete,false);
  assert.equal(out.forecast.next_24h.precip_coverage_hours,18);
  assert.equal(out.forecast.next_24h.precip_mm,undefined);
  assert.equal(out.last_7_days.days_reported,6);assert.equal(out.last_7_days.days_with_precipitation_data,5);
  assert.equal(out.last_7_days.total_precip_mm,undefined);assert.equal(out.last_7_days.observed_precip_mm,0);
  assert.equal(out.observed.last_24h.temperature_samples,22);assert.equal(out.observed.last_24h.temperature_complete,false);
  assert.match(out.key_facts.join(" "),/full-window total unavailable/);
  assert.match(out.key_facts.join(" "),/earlier missing intervals are unknown/);
  assert.match(out.key_facts.join(" "),/full-week rainfall unavailable/);
  assert.doesNotMatch(out.key_facts.join(" "),/No period with 0\.5 mm|undefined/);
}
{ // CAP lifecycle is resolved before province selection and expiry.
  const alert=structuredClone(FEED[1]),reference="kmi-irm,wind,2026-11-15T09:00:00Z";
  const update=cap({id:"wind-v2",code:"BE21",area:"Antwerp",level:2,colour:"yellow",type:"Wind",onsetH:0,expiresH:4,msgType:"Update",sent:"2026-11-15T10:30:00Z",references:reference});
  const result=interpretWarnings([update,alert,alert],warningAreas("24062"),T);
  assert.deepEqual(result.warnings,[]);
  assert.equal(result.complete,true);assert.equal(result.superseded_messages,1);
  assert.deepEqual(interpretWarnings([alert,update],warningAreas("11002"),T).warnings.map(x=>x.identifier),["wind-v2"]);
  const cancel=cap({id:"withdraw",code:"BE004",area:"Brabant",level:4,colour:"red",type:"Wind",onsetH:-2,expiresH:-1,msgType:"Cancel",sent:"2026-11-15T11:00:00Z",references:reference});
  assert.deepEqual(interpretWarnings([cancel,alert],warningAreas("24062"),T).warnings,[]);
  // A different sender or wrong time cannot silently cancel a warning.
  const wrong=structuredClone(cancel);wrong.alert.sender="other";
  const bad=interpretWarnings([alert,wrong],warningAreas("24062"),T);
  assert.equal(bad.complete,false);assert.equal(bad.warnings[0].identifier,"wind");
  const malformed=structuredClone(update);delete malformed.alert.references;
  assert.equal(interpretWarnings([malformed],[],T).complete,false);
}
{ // An incomplete feed may not become an all-clear.
  const bad=structuredClone(FEED[1]);for(const info of bad.alert.info)info.parameter[0].value="unknown";
  const out=await wx({latitude:50.80,longitude:4.36},{feed:[bad]});
  assert.equal(out.warnings.complete,false);
  assert.match(out.warnings.summary,/absence not established/);
  assert.doesNotMatch(out.key_facts[0],/^No yellow/);
  const unknown=structuredClone(FEED[1]);for(const info of unknown.alert.info)info.area[0].geocode=[{valueName:"NUTS2",value:"NEW-AREA"}];
  const result=interpretWarnings([unknown],warningAreas("11002"),T);
  assert.equal(result.complete,false);assert.equal(result.warnings[0].area_verified,false);
  const invalid=structuredClone(FEED[1]);for(const info of invalid.alert.info)info.onset="not-a-date";
  assert.equal(interpretWarnings([invalid],[],T).complete,false);
}
{ // KMI SYNOP codes and duplicate observations.
  const t0=Math.floor(T/36e5)*36e5;
  const change=patch=>rows=>rows.map(r=>r.code===6447&&Date.parse(r.timestamp)===t0?{...r,...patch}:r);
  const variable=await wx({latitude:50.80,longitude:4.36},{alterSyn:change({wind_direction:999,wind_speed_unit:"4",wind_speed:10})});
  assert.equal(variable.observed.now.wind_from,"variable");assert.equal(variable.observed.now.wind_direction_deg,undefined);
  assert.equal(variable.observed.now.wind_direction_code,999);assert.equal(variable.observed.now.wind_kmh,19);
  assert.equal(variable.observed.now.gust_kmh,43,"gust is independently documented in m/s");
  const unknown=await wx({latitude:50.80,longitude:4.36},{alterSyn:change({wind_speed_unit:2,wind_direction:0,wind_speed:0,humidity_relative:101,cloudiness:99})});
  assert.equal(unknown.observed.now.wind_kmh,undefined);
  assert.equal(unknown.observed.now.wind_from,"calm");assert.equal(unknown.observed.now.sky,undefined);assert.equal(unknown.observed.now.humidity_pct,undefined);
  assert.match(unknown.observed.now.wind_unit_status,/unknown/);
  const duplicate=await wx({latitude:50.80,longitude:4.36},{alterSyn:rows=>[...rows,{...rows.find(r=>r.code===6447&&Date.parse(r.timestamp)===t0),temp:99}]});
  assert.equal(duplicate.observed.now.time_utc,"2026-11-15T12:00Z");
  assert.deepEqual(duplicate.observed.now.conflicting_report_timestamps,["2026-11-15T13:00Z"]);
  const noRain=await wx({latitude:50.80,longitude:4.36},{alterSyn:rows=>rows.map(r=>({...r,precip_quantity:r.precip_quantity===null?null:-1}))});
  assert.equal(noRain.observed.last_24h.precip_mm,undefined);
  assert.equal(variable.observed.last_24h.precip_window_to_utc,"2026-11-15T05:50Z");
  assert.equal(variable.observed.last_24h.precip_report_time_utc,"2026-11-15T06:00Z");
  assert.equal(variable.observed.last_24h.precip_window_from_utc,"2026-11-14T05:50Z");
}

console.log(JSON.stringify({ok:true,tests:"river_levels and weather edge cases"}));

/* Validated source cache: use real Response semantics and deterministic time,
 * not a new network or infrastructure dependency. */
function memorySourceCache(){
  const entries=new Map();
  return {match:async key=>entries.get(key)?.clone(),put:async(key,response)=>{entries.set(key,response.clone());},entries};
}
{
  const cache=memorySourceCache();let clock=T,loads=0,result={values:[1]};
  const read=(key="one")=>cachedSource(cache,{key,load:async()=>{loads++;return result},valid:v=>Array.isArray(v.values)&&v.values.length>0&&v.values.every(Number.isFinite),freshSeconds:60,maxAgeSeconds:600,now:()=>clock});
  assert.deepEqual(await read(),{values:[1]});assert.equal(loads,1);
  clock+=30e3;let fresh=await read();assert.equal(fresh.source_cache.status,"cached_within_refresh_window");assert.equal(loads,1);
  assert.equal(fresh.source_cache.cache_age_seconds,30);
  result={error:"upstream timeout"};clock+=60e3;
  const fallback=await read();assert.deepEqual(fallback.values,[1]);assert.equal(fallback.source_cache.status,"last_known_good_after_refresh_failure");
  assert.equal(fallback.source_cache.source_checked_at,new Date(T).toISOString());
  assert.equal(fallback.source_cache.refresh_error,"upstream timeout");assert.equal(loads,2);
  assert.deepEqual(await read("other"),{error:"upstream timeout"},"no cross-key fallback");
  result={values:[]};assert.deepEqual(await read(),{values:[]},"a successful empty answer is not an upstream outage");
  result={error:"upstream timeout"};clock=T+601e3;assert.deepEqual(await read(),result,"expired cache never supplies a value");
  result={values:[2]};assert.deepEqual(await read(),result);
  const broken={match:async()=>{throw Error("cache unavailable")},put:async()=>{throw Error("cache unavailable")}};
  assert.deepEqual(await cachedSource(broken,{key:"one",load:async()=>result,valid:()=>true,freshSeconds:60,maxAgeSeconds:600}),result);
}
{
  const cache=memorySourceCache();
  const run=(time,opts)=>atTime(time,()=>riverLevels(makeDovClient({fetchImpl:kiwis(opts),sourceCache:cache,hosts:RIVER_HOSTS,maxRequests:18}),{station:"L08_097"},{}));
  const first=await run(NOW,{});
  assert.ok(first.gauges[0].level_forecast);
  const after=new Date(T+6*60000).toISOString();
  const fallback=await run(after,{fcTimeout:true,historyDown:true,alter:p=>p.request==="getTimeseriesValueLayer"&&p.timeseriesgroup_id==="118730"?new Response("down",{status:503}):null});
  assert.equal(fallback.gauge_list_source_cache.VMM.status,"last_known_good_after_refresh_failure");
  assert.equal(fallback.forecast_source_cache.VMM.status,"last_known_good_after_refresh_failure");
  assert.equal(fallback.history_source_cache.VMM.status,"last_known_good_after_refresh_failure");
  assert.deepEqual(fallback.gauges[0].level_forecast.run_utc,first.gauges[0].level_forecast.run_utc);
  assert.equal(fallback.complete,false);assert.match(fallback.key_facts.join(" "),/refresh failed/);
  assert.deepEqual(checkAnswer(fallback),[]);
}
console.log("Validated source-cache and river fallback tests passed");

 // Cross-colo regression: distinct edge caches share only the SQLite-backed binding.
 import {DatabaseSync} from "node:sqlite";
 import {SourceCacheDesk,layeredSourceCache} from "../lib/durable-source-cache.mjs";
 {
   const objects=new Map();
   const binding={idFromName:n=>n,get:n=>{
     if(!objects.has(n)){
       const db=new DatabaseSync(":memory:");
       const sql={exec(q,...args){if(!args.length&&/^CREATE/.test(q)){db.exec(q);return {toArray:()=>[]}}const stmt=db.prepare(q);const rows=/^SELECT/.test(q)?stmt.all(...args):(stmt.run(...args),[]);return {toArray:()=>rows}}};
       objects.set(n,new SourceCacheDesk({storage:{sql}}));
     }
     return {fetch:(url,opts)=>objects.get(n).fetch(new Request(url,opts))};
   }};
   const edgeA=memorySourceCache(),edgeB=memorySourceCache(),a=layeredSourceCache(edgeA,binding),b=layeredSourceCache(edgeB,binding);
   const request=(cache,key,load)=>cachedSource(cache,{key,load,valid:v=>Number.isInteger(v.code),freshSeconds:300,maxAgeSeconds:3600});
   for(const map of ["river","rain","sea"]){
     const result=await request(a,"flood-map-"+map,async()=>({code:0}));
     assert.deepEqual(result.source_cache.write_status,{edge:true,shared:true});
   }
   for(const map of ["river","rain","sea"]){
     const result=await request(b,"flood-map-"+map,async()=>{throw Error("cold edge must use shared result")});
     assert.equal(result.code,0);assert.equal(result.source_cache.tier,"shared");
   }
   const broken={match:async()=>{throw Error("edge down")},put:async()=>{throw Error("edge down")}};
   const result=await request(layeredSourceCache(broken,binding),"new-map",async()=>({code:2}));
   assert.deepEqual(result.source_cache.write_status,{edge:false,shared:true});
   assert.equal((await request(b,"new-map",async()=>{throw Error("shared write lost")})).code,2);
 }
 console.log("Shared source cache: all three map results survive cross-colo edge cold starts.");

{ // A slow publisher: a recent validated copy answers at once and the refresh finishes for the next question.
  const store=new Map(),later=[];let clock=1e12,loads=0,delay=0;
  const cache={waitUntil:p=>later.push(p),async match(u){const v=store.get(u);return v?new Response(v):undefined},async put(u,res){store.set(u,await res.text())}};
  const read=(extra={})=>cachedSource(cache,{key:"slow",freshSeconds:300,maxAgeSeconds:10800,patienceMs:20,patienceMaxAgeSeconds:1800,now:()=>clock,valid:v=>Number.isInteger(v.n),
    load:async()=>{const n=++loads;await new Promise(z=>setTimeout(z,delay));return{n}},...extra});
  assert.equal((await read()).n,1);
  clock+=600e3;delay=80;
  const quick=await read();
  assert.equal(quick.n,1);assert.equal(quick.source_cache.status,"cached_while_refresh_is_slow");assert.equal(quick.source_cache.cache_age_seconds,600);
  await Promise.all(later);
  assert.equal((await read()).n,2,"the background refresh was stored");
  clock+=3600e3;
  assert.equal((await read()).n,3,"a copy older than the limit is not served in place of a slow answer");
  clock+=600e3;delay=0;
  assert.equal((await read()).n,4,"a prompt refresh is used directly");
  clock+=600e3;
  assert.equal((await read({load:async()=>({error:"down"})})).source_cache.status,"last_known_good_after_refresh_failure");
}
console.log("slow source tests passed");
