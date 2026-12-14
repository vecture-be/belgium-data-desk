// electricity_grid against a synthetic Elia Open Data: Brussels days around the clock change, the "now" quarter-hour that load, solar
// and wind all have, wind summed over regions while solar reads only the Belgian total, the complete border quarter-hour, imbalance
// state and range, mix shares, partial CO2 days, the forecast horizons, past-tense days and a service that does not answer.
import assert from "node:assert/strict";
import { makeDovClient } from "../dov.mjs";
import { ELIA_HOSTS, electricityGrid, dayStartUtc, localDay, localHM, addDays, co2Stats, currentBorderStats, dailyBorderStats, windRows, windCoverage, generationMixStats, energyReconciliation, reconcilePowerRows, reconcileImbalanceRows, selectCurrentMeasurements } from "../elia.mjs";
import { atTime } from "../lib/fixtures.mjs";
import { checkAnswer } from "../lib/tool-contract.mjs";

// ---- Brussels days
assert.equal(new Date(dayStartUtc("2026-11-16")).toISOString(),"2026-11-15T23:00:00.000Z","winter: UTC+1");
assert.equal(new Date(dayStartUtc("2026-06-21")).toISOString(),"2026-06-20T22:00:00.000Z","summer: UTC+2");
assert.equal((dayStartUtc("2026-03-30")-dayStartUtc("2026-03-29"))/36e5,23,"spring forward: a 23-hour day");
assert.equal((dayStartUtc("2026-10-26")-dayStartUtc("2026-10-25"))/36e5,25,"fall back: a 25-hour day");
assert.equal(localDay(Date.parse("2026-11-15T23:30:00Z")),"2026-11-16");assert.equal(localHM(Date.parse("2026-11-16T14:00:00Z")),"15:00");
assert.equal(addDays("2026-12-31",1),"2027-01-01");

// ---- a synthetic Elia
const NOW="2026-11-16T14:20:00Z";   // 15:20 in Brussels
const json=o=>new Response(JSON.stringify(o),{headers:{"content-type":"application/json"}});
const Q=15*60e3,at=s=>Date.parse(s);
const quarters=(from,to)=>{const o=[];for(let t=from;t<to;t+=Q)o.push(t);return o};
const isoZ=t=>new Date(t).toISOString().replace(".000Z","+00:00");
const hourUtc=t=>new Date(t).getUTCHours()+new Date(t).getUTCMinutes()/60;

function elia({down=[],omitLoad=0,partialImbalance=false,emptySolar=false,co2Mode="normal",partialWind=false,partialMix=false,extremeImbalance=false,missingSystemImbalance=false, conflictingPower=false, conflictingImbalance=false, missingLatestLoad=false, noImbalance=false, invalidForecastRange=false}={}){
  const calls=[];
  const fetchImpl=async url=>{
    const u=new URL(url),parts=u.pathname.split("/").filter(Boolean),ds=parts[parts.indexOf("datasets")+1],p=Object.fromEntries(u.searchParams),records=u.pathname.endsWith("/records");
    calls.push({ds,p});
    if(down.includes(ds))return new Response("busy",{status:503});
    const w=/datetime >= "([^"]+)" and datetime < "([^"]+)"/.exec(p.where||""),from=w?at(w[1]):null,to=w?at(w[2]):null;
    const out=rows=>records?json({total_count:rows.length,results:rows}):json(rows);
    const nowT=at(NOW);
    switch(ds){
      case"ods002":   // load today and tomorrow: measured up to the 14:00Z quarter-hour; tomorrow's peak at 10:30Z
        {const rows=quarters(from,to).map(t=>({datetime:isoZ(t),measured:t<=at("2026-11-16T14:00:00Z")&&!(missingLatestLoad&&t===at("2026-11-16T14:00:00Z"))?(t===at("2026-11-16T11:00:00Z")?11000:10000):null,
          mostrecentforecast:t===at("2026-11-17T10:30:00Z")?12500:9000,mostrecentconfidence10:t===at("2026-11-17T10:30:00Z")?12000:8500,mostrecentconfidence90:t===at("2026-11-17T10:30:00Z")?(invalidForecastRange?null:13000):9500}));
        if(conflictingPower){const row=rows.find(x=>Date.parse(x.datetime)===at("2026-11-16T14:00:00Z"));rows.push({...row,measured:20000})}
        return out(rows);}
      case"ods001":   // a past summer day: 8,000 MW, 9,000 at 10:00Z
        return out(quarters(from,to).slice(omitLoad).map(t=>({datetime:isoZ(t),totalload:t===at("2026-06-21T10:00:00Z")?9000:8000,mostrecentforecast:8000})));
      case"ods210":case"ods209":case"ods032":{   // solar: the Belgian total, and regional rows that must never be summed in
        if(emptySolar)return out([]);
        const belgiumOnly=/region = "Belgium"/.test(p.where)&&(ds==="ods032"||/gridconnectiontype = "Total"/.test(p.where));
        const rows=[];
        for(const t of quarters(from,to)){
          const day=hourUtc(t)>=8&&hourUtc(t)<15,meas=ds==="ods210"?(t<=at("2026-11-16T14:15:00Z")&&t>=at("2026-11-15T23:00:00Z")?(day?2000:0):null):(hourUtc(t)>=6&&hourUtc(t)<16?4000:0);
          rows.push({datetime:isoZ(t),region:"Belgium",measured:meas,mostrecentforecast:day?1000:(ds==="ods210"&&t>at("2026-11-23T00:00:00Z")&&hourUtc(t)>=8&&hourUtc(t)<15?500:0),monitoredcapacity:12625});
          if(!belgiumOnly)rows.push({datetime:isoZ(t),region:"Antwerpen",measured:meas,mostrecentforecast:500,monitoredcapacity:1500});
        }
        return out(rows);
      }
      case"ods086":case"ods031":{   // wind, grouped by quarter-hour and offshore/onshore as the API does it
        const hist=ds==="ods031",rows=[];
        for(const t of quarters(from,to)){
          const m=hist||t<=at("2026-11-16T14:15:00Z");
          const field=hist?"measured":"realtime";
          rows.push({datetime:isoZ(t),offshoreonshore:"Offshore",region:"Federal",gridconnectiontype:"Elia",[field]:m?(hist?200:1000):null,mostrecentforecast:1100,monitoredcapacity:2262});
          for(const region of ["Flanders","Wallonia"])for(const gridconnectiontype of ["Elia","DSO"]){
            const affected=partialWind&&region==="Wallonia"&&gridconnectiontype==="DSO";
            if(affected&&t===from+Q)continue;
            rows.push({datetime:isoZ(t),offshoreonshore:"Onshore",region,gridconnectiontype:hist&&gridconnectiontype==="DSO"?"Dso":gridconnectiontype,[field]:m&&!(affected&&t===from)?(hist?25:200):null,mostrecentforecast:225,monitoredcapacity:932.25});
          }
        }
        return out(rows);
      }
      case"ods160":   // the newest quarter-hour has only France so far; the one before is complete
        return out([{datetime:"2026-11-16T14:15:00+00:00",controlarea:"France",physicalflowatborder:450},
          ...[["France",500],["Netherlands",-2000],["Germany",-300],["United Kingdom",1000],["Luxembourg",100]].map(([c,v])=>({datetime:"2026-11-16T14:00:00+00:00",controlarea:c,physicalflowatborder:v}))]);
      case"ods026": // raw per-border quarter-hours; five modern borders, two historical ones
        return out(quarters(from,to).flatMap(t=>(from<at("2021-01-01T00:00:00Z")?["France","Netherlands"]:["France","Netherlands","Germany","Luxembourg","UnitedKingdom"]).map(c=>({datetime:isoZ(t),controlarea:c,physicalflowatborder:c==="France"?-4000/96:c==="Netherlands"?8000/96:0}))));
      case"ods162":
        {if(noImbalance)return out([]);
        const rows=quarters(from,Math.min(to,at("2026-11-16T14:15:00Z"))).map(t=>({datetime:isoZ(t),qualitystatus:extremeImbalance&&t===at("2026-11-16T12:30:00Z")?"DataIssue":"NotValidated",systemimbalance:t===at("2026-11-16T14:00:00Z")?(missingSystemImbalance?null:-150):20,
          imbalanceprice:t===at("2026-11-16T03:15:00Z")?-40:t===at("2026-11-16T12:30:00Z")?(extremeImbalance?14400:300):t===at("2026-11-16T14:00:00Z")?250:100}));
        if(conflictingImbalance){const last=rows.at(-1);rows.push({...last,qualitystatus:"DataIssue",systemimbalance:10},{...rows[0],imbalanceprice:9999})}
        return out(rows);}
      case"ods134":
        {const data=quarters(from,to).map((t,i)=>({datetime:isoZ(t),systemimbalance:10,imbalanceprice:i>=40&&i<45?-10:50}));
        return out(partialImbalance?[...data.slice(0,6),data[0],{...data[0],datetime:isoZ(from+1000)}]:data);}
      case"ods201":{
        if(!from)return out([{first:"2020-01-01"}]);
        const values=from<at("2026-07-01T00:00:00Z")?{Solar:160000,"Fossil Gas":40000}:{Nuclear:200000,"Fossil Gas":40000,"Wind Offshore":80000,Other:12000,Waste:8000};
        const components=[["Nuclear","Nuclear"],["Fossil Gas","Natural Gas"],["Fossil Oil","Other Fossil Fuels"],["Biomass","Biofuels"],["Hydro Run-of-river and poundage","Water"],["Hydro Pumped Storage","Water"],["Solar","Solar"],["Wind Offshore","Wind Offshore"],["Wind Onshore","Wind Onshore"],["Other","Other"],["Waste","Other"],["Energy Storage","Energy Storage"]];
        const ts=quarters(from,to);
        const rows=components.filter(([e])=>e!=="Energy Storage"||from>=dayStartUtc("2025-01-01")).flatMap(([e,p])=>ts.map(t=>({datetime:isoZ(t),resolutioncode:"PT15M",fueltypeentsoe:e,fueltypepublication:p,generatedpower:(values[e]||0)/ts.length})));
        if(partialMix){
          const pumped=rows.find(x=>x.fueltypeentsoe==="Hydro Pumped Storage");
          const nuclear=rows.find(x=>x.fueltypeentsoe==="Nuclear");
          return out([...rows.filter(x=>x!==nuclear&&x!==pumped),{...pumped,generatedpower:null}]);
        }
        return out(rows);
      }
      case"ods192":{   // hourly; yesterday published only to 18:00 UTC (20 of 24 hours), as Elia does
        const end=from<at("2026-07-01T00:00:00Z")?to:at("2026-11-15T19:00:00Z"),rows=[];
        for(let t=from;t<end;t+=36e5)rows.push({datetime:isoZ(t),production:100,consumption:t===at("2026-11-15T17:00:00Z")?80:120});
        if(co2Mode==="split")return out(rows.map((r,i)=>({...r,production:i%2===0?r.production:null,consumption:i%2===1?r.consumption:null})));
        if(co2Mode==="productionOnly")return out(rows.map(r=>({...r,consumption:null})));
        if(co2Mode==="empty")return out([]);
        return out(rows);
      }
    }
    return new Response("not mocked: "+ds,{status:404});
  };
  return{fetchImpl,calls};
}
const run=(args,opts)=>{const e=elia(opts);return atTime(NOW,async()=>({out:await electricityGrid(makeDovClient({fetchImpl:e.fetchImpl,hosts:ELIA_HOSTS,maxRequests:10}),args),calls:e.calls}))};

{ // now: the latest quarter-hour that load, solar and wind all have; wind summed, solar from the Belgian row only
  const {out,calls}=await run({});
  assert.deepEqual(checkAnswer(out),[]);
  assert.equal(calls.length,7);
  assert.equal(out.mode,"today");assert.equal(out.date,"2026-11-16");
  assert.deepEqual(out.now,{quarter_hour_start:"15:00",quarter_hour_start_utc:"2026-11-16T14:00:00Z",load_mw:10000,solar_mw:2000,wind_mw:1800,offshore_wind_mw:1000,onshore_wind_mw:800,
    solar_and_wind_share_of_load_pct:38,solar_capacity_mw:12625,wind_capacity_mw:5991});
  assert.match(out.key_facts[0],/^Belgian electricity system at 15:00 Brussels time today \(16 Nov, quarter-hour average\): consumption \(total load\) 10,000 MW; solar 2,000 MW and wind 1,800 MW \(1,000 offshore\), together 38 % of the load\.$/);
  // the border quarter-hour that is complete, not the newest one that only has France
  assert.equal(out.cross_border.quarter_hour_start,"15:00");assert.equal(out.cross_border.net_export_mw,-700);assert.equal(out.cross_border.borders.length,5);
  assert.match(out.key_facts[1],/^Cross-border flows at 15:00: Belgium is a net importer, 700 MW \(importing from the Netherlands 2,000 MW, exporting to the United Kingdom 1,000 MW, exporting to France 500 MW, importing from Germany 300 MW, exporting to Luxembourg 100 MW\)\.$/);
  // today: measured where measured, forecast after; tomorrow's peak with its 80 % band
  assert.equal(out.measurement_selection.selection,"latest_common_completed_interval");
  assert.equal(out.tomorrow.load.measured_quarter_hours,0);
  assert.equal(out.tomorrow.load.forecast_quarter_hours,96);
  assert.equal(out.today.load.peak_mw,11000);assert.equal(out.today.load.peak_time,"12:00");assert.equal(out.today.load.measured_until,"15:15");
  assert.deepEqual(out.tomorrow.load.peak_range_mw,[12000,13000]);assert.equal(out.tomorrow.load.peak_time,"11:30");
  assert.match(out.key_facts.find(f=>f.startsWith("Tomorrow")),/^Tomorrow \(Tuesday, 17 November, Elia's forecast\): peak load 12,500 MW around 11:30 \(80 % range 12,000–13,000 MW\), solar 7 GWh, wind 48 GWh\.$/);
  // imbalance: last quarter-hour, shortage, today's range and negative quarter-hours
  assert.deepEqual(out.imbalance.last_quarter_hour,{start:"15:00",start_utc:"2026-11-16T14:00:00Z",price_eur_mwh:250,system_imbalance_mw:-150,state:"shortage",quality:"NotValidated"});
  assert.equal(out.imbalance.today_so_far.negative_quarter_hours,1);assert.equal(out.imbalance.today_so_far.lowest.start,"04:15");assert.equal(out.imbalance.today_so_far.highest.eur_mwh,300);
  assert.equal(out.imbalance.today_so_far.highest.source_quality,"NotValidated");
  assert.equal(out.imbalance.today_so_far.highest.extreme_price,false);
  assert.equal(out.imbalance.today_so_far.extreme_price_count,0);
  assert.equal(out.imbalance.today_so_far.source_quality_counts.NotValidated,out.imbalance.today_so_far.quarter_hours);
  assert.match(out.key_facts.find(f=>f.startsWith("Imbalance")),/^Imbalance price for 15:00–15:15: €250\/MWh \(system short by 150 MW, Elia's quality flag: not validated\); today so far average €\d+, lowest -€40 at 04:15, highest €300 at 13:30, 1 quarter-hour below zero\.$/);
  // yesterday's mix: shares of the total, zero rows left out; CO2 says it covers 20 of 24 hours
  assert.equal(out.generation_mix_yesterday.total_gwh,85);
  assert.equal(out.generation_mix_yesterday.interval_coverage_complete,true);
  assert.equal(out.generation_mix_yesterday.expected_entsoe_components,12);
  assert.deepEqual(out.generation_mix_yesterday.by_fuel.map(f=>[f.fuel,f.gwh,f.share_pct]),[["nuclear",50,58.8],["offshore wind",20,23.5],["natural gas",10,11.8],["other",5,5.9]]);
  assert.match(out.key_facts.find(f=>f.startsWith("CO2")),/incomplete coverage\): 100 g CO2eq\/kWh for electricity produced in Belgium \(20 of 24 hours\); 118 g CO2eq\/kWh for electricity consumed in Belgium \(imports counted\) \(20 of 24 hours\); cleanest observed consumption hour from 18:00 \(80 g\)\./);
  assert.equal(out.co2_intensity_yesterday.production_hours,20);assert.equal(out.co2_intensity_yesterday.consumption_hours,20);
  assert.equal(out.co2_intensity_yesterday.complete,false);
  assert.ok(out.key_facts.some(f=>/no day-ahead electricity market price \(EPEX SPOT\)/.test(f)),"what Elia does not publish is said");
  assert.equal(out.complete,false);assert.equal(out.provenance.licence,"CC BY 4.0");assert.match(out.provenance.citation,/^Elia Transmission Belgium SA, Elia Open Data \(ods002, /);
}
{ // A gap at the minimum of latest timestamps is not a shared interval.
  const from=at("2026-11-16T00:00:00Z"),end=from+4*Q;
  const load=[{t:from,measured:100},{t:from+2*Q,measured:200},{t:from+3*Q,measured:300}];
  const solar=[{t:from,measured:0},{t:from+Q,measured:10}];
  const wind=[{t:from,measured:30},{t:from+3*Q,measured:50},{t:end,measured:500}];
  const aligned=selectCurrentMeasurements(load,solar,wind,from,end);
  assert.equal(aligned.t,from);
  assert.equal(aligned.sr.measured,0);
  assert.equal(aligned.evidence.latest_wind_start_utc,new Date(from+3*Q).toISOString().replace(".000Z","Z"));
  const partial=selectCurrentMeasurements(load,solar.slice(1),wind,from,end);
  assert.equal(partial.t,from+3*Q);assert.equal(partial.sr,undefined);
  assert.equal(partial.evidence.all_three_co_temporal,false);
  const none=selectCurrentMeasurements([],solar,wind,from,end);assert.equal(none.t,null);
  const rows=[{t:from,measured:100,forecast:90},{t:from,measured:110,forecast:90},{t:from+Q,measured:0},{t:from+Q,forecast:50},{t:end,measured:1000},{t:from+1,measured:1000}];
  const rec=reconcilePowerRows(rows,from,end);
  assert.equal(rec.rows[0].measured,null);assert.equal(rec.rows[0].forecast,90);
  assert.equal(rec.rows[1].measured,0);assert.equal(rec.rows[1].forecast,50);
  assert.equal(rec.integrity.conflicting_quarter_hours_by_field.measured,1);
  assert.equal(rec.integrity.invalid_or_outside_window_rows,2);
  assert.deepEqual(reconcilePowerRows([...rows].reverse(),from,end),rec);
  const prices=[{datetime:isoZ(from),imbalanceprice:100,qualitystatus:"DataIssue",systemimbalance:-20},{datetime:isoZ(from),imbalanceprice:100,qualitystatus:"NotValidated",systemimbalance:20},{datetime:isoZ(from+Q),imbalanceprice:1},{datetime:isoZ(from+Q),imbalanceprice:2},{datetime:isoZ(from+2*Q),imbalanceprice:0,systemimbalance:0}];
  const im=reconcileImbalanceRows(prices,from,end);
  assert.equal(im.rows.length,2);assert.equal(im.rows[0].qualitystatus,"conflicting_source_status");assert.equal(im.rows[0].systemimbalance,null);
  assert.equal(im.rows[1].imbalanceprice,0);assert.equal(im.rows[1].systemimbalance,0);
  assert.equal(im.integrity.conflicting_price_quarter_hours,1);assert.equal(im.integrity.conflicting_quality_quarter_hours,1);assert.equal(im.integrity.conflicting_system_imbalance_quarter_hours,1);
  assert.deepEqual(reconcileImbalanceRows([...prices].reverse(),from,end),im);
}
{ // Full response tests: conflicts are neither selected by source row order nor silently counted as observations.
  const {out}=await run({},{conflictingPower:true,conflictingImbalance:true,invalidForecastRange:true});
  assert.equal(out.now.quarter_hour_start,"14:45");
  assert.equal(out.power_observation_integrity.load.conflicting_quarter_hours_by_field.measured,1);
  assert.equal(out.imbalance.last_quarter_hour.quality,"conflicting_source_status");
  assert.equal(out.imbalance.last_quarter_hour.state,"not_reported");
  assert.equal(out.imbalance.today_so_far.complete,false);
  assert.equal(out.imbalance.today_so_far.observation_integrity.conflicting_price_quarter_hours,1);
  assert.equal(out.tomorrow.load.peak_range_mw,null);
  assert.ok(out.additional_facts?.some(f=>/estimates upscaled/.test(f))||out.key_facts.some(f=>/estimates upscaled/.test(f)));
  const missing=(await run({},{missingLatestLoad:true})).out;
  assert.equal(missing.now.quarter_hour_start,"14:45");
  const empty=(await run({},{noImbalance:true})).out;
  assert.equal(empty.complete,false);assert.equal(empty.imbalance,undefined);
  assert.match([...empty.key_facts,...(empty.additional_facts||[])].join(" "),/No valid completed imbalance-price interval/);
}
{ // Claude acceptance: an extreme earlier price retains its own source status.
  const {out}=await run({},{extremeImbalance:true});
  const s=out.imbalance.today_so_far;
  assert.equal(s.highest.eur_mwh,14400);
  assert.equal(s.highest.source_quality,"DataIssue");
  assert.equal(s.highest.extreme_price,true);
  assert.equal(s.extreme_price_count,1);
  assert.equal(s.extreme_prices[0].start,"13:30");
  assert.equal(s.source_quality_counts.DataIssue,1);
  assert.deepEqual(s.source_quality_groups.find(x=>x.source_quality==="DataIssue"),{source_quality:"DataIssue",quarter_hours:1,average_eur_mwh:14400});
  assert.equal(s.source_quality_groups.reduce((n,x)=>n+x.quarter_hours,0),s.quarter_hours);
  assert.ok(out.key_facts.some(f=>f.includes("intervals DataIssue")));
  assert.equal(out.imbalance.last_quarter_hour.quality,"NotValidated");
  assert.ok(out.key_facts.some(f=>f.includes("Extreme imbalance price: €14,400")));
}
{ // Missing system imbalance is unknown, never balanced.
  const {out}=await run({},{missingSystemImbalance:true});
  assert.equal(out.imbalance.last_quarter_hour.state,"not_reported");
  assert.notEqual(out.imbalance.last_quarter_hour.system_imbalance_mw,0);
  assert.match(out.key_facts.find(f=>f.startsWith("Imbalance")),/system imbalance not reported/);
}
{ // a service that does not answer is named, and the answer is marked partial
  const {out}=await run({},{down:["ods160"]});
  assert.equal(out.complete,false);assert.equal(out.cross_border,undefined);
  assert.match(out.key_facts.find(f=>f.startsWith("Incomplete")),/^Incomplete: Elia did not answer for cross-border flows just now; ask again in a minute for those\.$/);
  assert.match((await run({},{down:["ods002","ods210","ods086"]})).out.error,/^Elia Open Data did not answer .*try again in a minute\.$/);
}
{ // a past summer day: measurements only, energies in GWh, past tense, negative prices counted
  const {out,calls}=await run({date:"2026-06-21"});
  assert.deepEqual(checkAnswer(out),[]);
  assert.ok(calls.some(c=>c.ds==="ods032")&&!calls.some(c=>c.ds==="ods209"),"before 26 Oct 2026 solar history is ods032");
  assert.equal(out.wind_component_coverage.complete_measured_quarter_hours,96);
  assert.equal(out.load.gwh,192.3);assert.equal(out.load.peak_time,"12:00");assert.equal(out.solar.gwh,40);assert.equal(out.wind.gwh,7.2);assert.equal(out.wind.offshore_gwh,4.8);
  assert.match(out.key_facts[0],/^Sunday, 21 June 2026 \(Brussels time, Elia's measurements\): consumption \(total load\) 192\.3 GWh, peak 9,000 MW at 12:00; solar 40 GWh \(peak 4,000 MW at 08:00\), wind 7\.2 GWh \(4\.8 offshore\), together 25 % of consumption\.$/);
  assert.match(out.key_facts[1],/^Over the day, Belgium was a net exporter, 1 GWh \(exporting to the Netherlands 2 GWh, importing from France 1 GWh\)\.$/);
  assert.match(out.key_facts[2],/; 5 of 96 quarter-hours below zero\.$/);
  assert.equal(out.generation_mix.by_fuel[0].fuel,"solar");
}
{ // before the series start: said, not invented
  const {out}=await run({date:"2016-01-10"});
  assert.ok(out.key_facts.some(f=>/^Elia's dedicated solar-estimate series used here starts in October 2020/.test(f)));
  assert.equal(out.cross_border.expected_border_set_known,false);
  assert.equal(out.cross_border.net_export_gwh,undefined);
  assert.equal(out.cross_border.observed_net_flow_gwh,1);
  assert.ok(out.key_facts.some(f=>/current imbalance-price series starts on 22 May 2024/.test(f)));
  assert.ok(out.key_facts.some(f=>/CO2 intensity series starts in October 2024/.test(f)));
  assert.equal(out.solar,undefined);
}
{ // 8 days ahead: only solar is forecast that far; load and wind are named as beyond the horizon, and not asked
  const {out,calls}=await run({date:"2026-11-24"});
  assert.deepEqual(calls.map(c=>c.ds),["ods210"]);
  assert.equal(out.mode,"forecast");assert.equal(out.days_ahead,8);
  assert.match(out.key_facts.find(f=>f.startsWith("Elia does not forecast")),/^Elia does not forecast load \(up to 7 days ahead\), wind \(up to 6 days\) for 2026-11-24\.$/);
}
{ // D+1 in the current overview and explicitly selected tomorrow share a
  // forecast source and query cache key, not just the same nominal day.
  const current=await run({}),tomorrow=await run({date:"tomorrow"});
  assert.equal(tomorrow.out.mode,"forecast");
  assert.deepEqual(tomorrow.out.load,current.out.tomorrow.load);
  assert.deepEqual(tomorrow.out.solar,current.out.tomorrow.solar);
  assert.deepEqual(tomorrow.out.wind,current.out.tomorrow.wind);
  assert.deepEqual(tomorrow.out.forecast_provenance,current.out.forecast_provenance);
  assert.deepEqual(tomorrow.calls,current.calls.slice(0,3));
  assert.deepEqual(tomorrow.out.provenance.datasets,["ods002","ods210","ods086"]);
  const evidence=tomorrow.out.forecast_provenance;
  assert.equal(evidence.issue_time_status,"not_available_in_selected_fields");
  assert.equal(evidence.cache_age_status,"not_observed");
  assert.equal(evidence.series.load.dataset,"ods002");
  assert.equal(evidence.series.load.response_received_at_utc,NOW);
  assert.equal(evidence.series.load.configured_cache_ttl_seconds,300);
  assert.equal(evidence.series.load.status,"complete");
  assert.equal(evidence.series.load.forecast_quarter_hours,96);
  assert.equal(tomorrow.out.load.peak_time_utc,"2026-11-17T10:30:00Z");
  assert.equal(tomorrow.out.load.measured_until_utc,null);
  const longer=await run({date:"2026-11-22"});
  assert.equal(longer.out.forecast_provenance.series.load.dataset,"ods001");
  assert.equal(longer.out.forecast_provenance.series.wind.dataset,"ods086");
  assert.equal(longer.out.forecast_provenance.series.solar.dataset,"ods210");
  const unavailable=await run({date:"2026-11-24"},{down:["ods210"]});
  assert.match(unavailable.out.error,/Elia Open Data did not answer/);
  const missing=await run({date:"2026-11-26"},{emptySolar:true});
  assert.equal(missing.out.forecast_provenance.series.solar.status,"no_forecast_observations");
  assert.equal(missing.out.forecast_provenance.series.load.status,"beyond_horizon");
  assert.equal(missing.out.forecast_provenance.series.wind.status,"beyond_horizon");
  assert.deepEqual(missing.out.provenance.datasets,["ods209"]);
  assert.equal(missing.out.forecast_provenance.series.solar.dataset,"ods209");
  const mixed=await run({date:"tomorrow"},{down:["ods002"]});
  assert.equal(mixed.out.forecast_provenance.series.load.status,"source_error");
  assert.equal(mixed.out.forecast_provenance.series.solar.status,"complete");
  assert.equal(mixed.out.complete,false);
}
{ // dates people write, and dates out of range
  assert.equal((await run({date:"gisteren"})).out.date,"2026-11-15");
  assert.equal((await run({date:"Tomorrow"})).out.date,"2026-11-17");
  assert.match((await run({date:"next week"})).out.error,/^date: give a day as YYYY-MM-DD/);
  assert.match((await run({date:"2026-02-30"})).out.error,/^date: give a day as YYYY-MM-DD/);
  assert.match((await run({date:"2014-12-31"})).out.error,/starts on 1 January 2015/);
  assert.match((await run({date:"2026-11-27"})).out.error,/at most 10 days ahead/);
}

{ // A partial archive cannot support a full-day average or assertion about all negative intervals.
  const {out}=await run({date:"2026-06-21"},{partialImbalance:true,omitLoad:4});
  assert.equal(out.load.quarter_hours,92);
  assert.equal(out.load.expected_quarter_hours,96);
  assert.equal(out.load.complete,false);
  assert.equal(out.imbalance.quarter_hours,6,"duplicates and off-grid rows do not inflate coverage");
  assert.equal(out.imbalance.expected_quarter_hours,96);
  assert.equal(out.imbalance.complete,false);
  assert.equal(out.complete,false);
  assert.match(out.key_facts.join(" "),/6 of 96 quarter-hours only \(not a full-day average\)/);
  assert.match(out.key_facts.join(" "),/no observed quarter-hour below zero \(missing intervals unknown\)/);
  assert.match(out.key_facts.join(" "),/Partial energy coverage: load 92\/96/);
  assert.doesNotMatch(out.key_facts[0],/together .* % of consumption/);
}
{ // DST completeness is based on the actual local day, not the minimum possible day length.
  const spring=(await run({date:"2026-03-29"})).out;
  const fall=(await run({date:"2026-10-25"})).out;
  assert.equal(spring.load.quarter_hours,92);
  assert.equal(spring.load.expected_quarter_hours,92);
  assert.equal(spring.load.complete,true);
  assert.equal(fall.load.quarter_hours,100);
  assert.equal(fall.load.expected_quarter_hours,100);
  assert.equal(fall.load.complete,true);
  const partial=(await run({date:"2026-10-25"},{omitLoad:4})).out;
  assert.equal(partial.load.quarter_hours,96);
  assert.equal(partial.load.expected_quarter_hours,100);
  assert.equal(partial.load.complete,false);
}
{ // Solar within its horizon but not published is not a horizon rejection.
  const {out}=await run({date:"2026-11-26"},{emptySolar:true});
  assert.equal(out.complete,false);
  assert.match(out.key_facts.join(" "),/No forecast observations were returned for solar .*within the advertised horizon/);
  assert.doesNotMatch(out.key_facts.find(f=>f.startsWith("Elia does not forecast")),/solar/);
}
{ // A union covering every hour does not prove either measure is complete.
  const {out}=await run({date:"2026-06-21"},{co2Mode:"split"});
  const c=out.co2_intensity;
  assert.equal(c.hours,24);assert.equal(c.production_hours,12);assert.equal(c.consumption_hours,12);
  assert.equal(c.complete,false);assert.equal(out.complete,false);
  assert.match(out.key_facts.find(f=>f.startsWith("CO2")),/12 of 24 hours/);
}
{ // Production-only responses must not fabricate a zero consumption average or extreme.
  const {out}=await run({date:"2026-06-21"},{co2Mode:"productionOnly"});
  const c=out.co2_intensity;
  assert.equal(c.production_hours,24);assert.equal(c.consumption_hours,0);
  assert.equal(c.consumption_based_g_per_kwh,null);
  assert.equal(c.cleanest_hour,undefined);assert.equal(c.dirtiest_hour,undefined);
  assert.match(out.key_facts.find(f=>f.startsWith("CO2")),/0 of 24 hours/);
  assert.doesNotMatch(out.key_facts.find(f=>f.startsWith("CO2")),/cleanest|null g/);
}
{ // Duplicates, conflicting observations, invalid and out-of-window timestamps.
  const f=dayStartUtc("2026-06-21"),t=dayStartUtc("2026-06-22"),H=36e5;
  const r=(h,p,c)=>({datetime:isoZ(f+h*H),production:p,consumption:c});
  const c=co2Stats([r(0,100,10),r(0,100,10),r(1,200,20),r(1,300,20),r(2,null,30),r(3,0,null),r(0.5,999,999),r(-1,999,999),r(24,999,999),{datetime:"invalid",production:999,consumption:999}],f,t);
  assert.equal(c.hours,3);assert.equal(c.production_hours,1);assert.equal(c.consumption_hours,3);
  assert.deepEqual(c.nonpositive_hours_rejected,{production:1,consumption:0});
  assert.equal(c.production_based_g_per_kwh,100);assert.equal(c.consumption_based_g_per_kwh,20);
  assert.equal(c.cleanest_hour.start_utc,new Date(f).toISOString().replace(".000Z","Z"));
  assert.equal(c.complete,false);
  assert.deepEqual(co2Stats([],f,t),{none:true});
  const empty=(await run({date:"2026-06-21"},{co2Mode:"empty"})).out;
  assert.equal(empty.complete,false);assert.match(empty.key_facts.join(" "),/No CO2 intensity observations were returned/);
}
for(const [date,hours] of [["2026-03-29",23],["2026-10-25",25]]){
  const f=dayStartUtc(date),t=dayStartUtc(addDays(date,1)),rows=[];
  for(let h=f;h<t;h+=36e5)rows.push({datetime:isoZ(h),production:100,consumption:120});
  const c=co2Stats(rows,f,t);
  assert.equal(c.hours_in_day,hours);assert.equal(c.production_hours,hours);assert.equal(c.consumption_hours,hours);assert.equal(c.complete,true);
}
{ // Duplicate border identities cannot substitute for missing borders.
  const f=dayStartUtc("2026-06-21"),t=dayStartUtc("2026-06-22");
  const names=["France","Netherlands","Germany","Luxembourg","UnitedKingdom"];
  const row=(time,controlarea,physicalflowatborder)=>({datetime:isoZ(time),controlarea,physicalflowatborder});
  const all=names.map((n,i)=>row(f,n,i===0?0:100));
  const recent=[...names.slice(0,4).map(n=>row(f+Q,n,100)),row(f+Q,"France",100)];
  const current=currentBorderStats([...all,...recent],f,t);
  assert.equal(current.complete,true);assert.equal(current.quarter_hour_start_utc,new Date(f).toISOString().replace(".000Z","Z"));
  assert.equal(current.net_export_mw,400);assert.equal(current.borders.find(b=>b.border==="France").direction,"balanced");
  const partial=currentBorderStats([...recent,row(f+Q,"France",200)],f,t);
  assert.equal(partial.complete,false);assert.equal(partial.net_export_mw,undefined);
  assert.equal(partial.observed_borders,3);assert.deepEqual(partial.missing_borders,["France","United Kingdom"]);
  assert.equal(partial.observed_net_flow_mw,300);
  const unknown=currentBorderStats([...all,row(f,"Unknown",100)],f,t);
  assert.equal(unknown.complete,false);assert.equal(unknown.unrecognised_border_rows,1);
  assert.equal(currentBorderStats([row(f+1000,"France",100)],f,t),null);
  const rows=quarters(f,t).flatMap(h=>names.map(n=>row(h,n,100)));
  const cleanDay=dailyBorderStats([...rows,row(f,"United Kingdom",100)],f,t,"2026-06-21");
  assert.equal(cleanDay.complete,true);assert.equal(cleanDay.net_export_gwh,12);
  const missing=dailyBorderStats(rows.filter(r=>r.controlarea!=="Germany"),f,t,"2026-06-21");
  assert.equal(missing.complete,false);assert.equal(missing.net_export_gwh,undefined);
  assert.equal(missing.observed_net_flow_gwh,9.6);
  assert.equal(missing.borders.find(b=>b.border==="Germany").quarter_hours,0);
  assert.equal(missing.borders.find(b=>b.border==="Germany").net_flow_gwh,undefined);
  const conflict=dailyBorderStats([...rows,row(f,"France",999)],f,t,"2026-06-21");
  assert.equal(conflict.complete,false);assert.equal(conflict.borders.find(b=>b.border==="France").quarter_hours,95);
  for(const [date,count] of [["2026-03-29",92],["2026-10-25",100]]){
    const from=dayStartUtc(date),to=dayStartUtc(addDays(date,1));
    const dst=dailyBorderStats(quarters(from,to).flatMap(h=>names.map(n=>row(h,n,100))),from,to,date);
    assert.equal(dst.expected_quarter_hours,count);assert.equal(dst.complete,true);
  }
}
{ // A missing component cannot turn into zero or a mixed measured/forecast sum.
  const f=dayStartUtc("2026-06-21"),t=dayStartUtc("2026-06-22");
  const parts=[["Offshore","Federal","Elia"],["Onshore","Flanders","Elia"],["Onshore","Flanders","DSO"],["Onshore","Wallonia","Elia"],["Onshore","Wallonia","DSO"]];
  const row=(time,i,m,forecast)=>({datetime:isoZ(time),offshoreonshore:parts[i][0],region:parts[i][1],gridconnectiontype:parts[i][2],measured:m,mostrecentforecast:forecast,monitoredcapacity:100});
  const first=parts.map((_,i)=>row(f,i,i===0?0:10,20)).map(x=>({...x,gridconnectiontype:x.gridconnectiontype==="DSO"?"Dso":x.gridconnectiontype}));
  const second=parts.map((_,i)=>row(f+Q,i,i===4?null:10,20));
  const third=parts.slice(0,4).map((_,i)=>row(f+2*Q,i,10,20));
  const fourth=parts.map((_,i)=>row(f+3*Q,i,10,20));
  const fifth=parts.map((_,i)=>row(f+4*Q,i,10,20));
  const invalid={...row(f+4*Q,0,10,20),region:"Unknown"};
  const result=windRows([...first,first[0],{...first[2],gridconnectiontype:"DSO"},...second,...third,...fourth,row(f+3*Q,0,999,20),...fifth,invalid,row(f+1000,0,999,999),row(t,0,999,999)],f,t,"measured");
  assert.equal(result.length,5);assert.equal(result[0].measured,40);assert.equal(result[0].offshore,0);assert.equal(result[0].forecast,100);assert.equal(result[0].capacity,500);
  assert.equal(result[1].measured,null);assert.equal(result[1].forecast,100);
  assert.equal(result[2].measured,null);assert.equal(result[2].forecast,null);
  assert.equal(result[3].measured,null);assert.equal(result[3].forecast,100);
  assert.equal(result[4].measured,null);assert.equal(result[4].forecast,null);
  const c=windCoverage(result,f,t);
  assert.equal(c.expected_quarter_hours,96);assert.equal(c.complete_measured_quarter_hours,1);
  assert.equal(c.complete_forecast_quarter_hours,3);assert.equal(c.complete_either_quarter_hours,3);
  assert.equal(c.unrecognised_component_rows,1);
  assert.equal(c.components.find(x=>x.component==="Onshore|Wallonia|DSO").measured_quarter_hours,3);
  assert.equal(c.components.find(x=>x.component==="Offshore|Federal|Elia").measured_quarter_hours,4);
}
{ // Historical energy must never fill a missing measurement with a forecast.
  const {out}=await run({date:"2026-06-21"},{partialWind:true});
  assert.equal(out.wind.quarter_hours,94);assert.equal(out.wind.complete,false);
  assert.equal(out.wind_component_coverage.complete_measured_quarter_hours,94);
  assert.equal(out.wind_component_coverage.complete_forecast_quarter_hours,95);
  assert.equal(out.complete,false);
  assert.match(out.key_facts.join(" "),/wind 94\/96/);
  assert.doesNotMatch(out.key_facts[0],/together .* % of consumption/);
}
{ // Real source grain: two Water and two Other components, not ten interchangeable labels.
  const f=dayStartUtc("2026-06-21"),t=dayStartUtc("2026-06-22");
  const parts=[["Nuclear","Nuclear"],["Fossil Gas","Natural Gas"],["Fossil Oil","Other Fossil Fuels"],["Biomass","Biofuels"],["Hydro Run-of-river and poundage","Water"],["Hydro Pumped Storage","Water"],["Solar","Solar"],["Wind Offshore","Wind Offshore"],["Wind Onshore","Wind Onshore"],["Other","Other"],["Waste","Other"],["Energy Storage","Energy Storage"]];
  const row=(time,[e,p],v)=>({datetime:isoZ(time),resolutioncode:"PT15M",fueltypeentsoe:e,fueltypepublication:p,generatedpower:v});
  const rows=quarters(f,t).flatMap(h=>parts.map((p,i)=>row(h,p,i===6?0:100)));
  const full=generationMixStats([...rows,rows[0]],f,t);
  assert.equal(full.interval_coverage_complete,true);assert.equal(full.total_gwh,26.4);
  assert.equal(full.expected_component_slots,1152);assert.equal(full.reported_component_slots,1152);assert.equal(full.valid_component_slots,1152);assert.equal(full.complete_component_quarter_hours,96);
  assert.equal(full.reporting_era,"2025_onward");
  assert.equal(full.component_coverage.find(c=>c.entsoe_fuel_type==="Solar").observed_gwh,0);
  assert.equal(full.fuel_coverage.find(c=>c.elia_fuel_type==="Water").observed_gwh,4.8);
  assert.equal(full.fuel_coverage.find(c=>c.elia_fuel_type==="Other").quarter_hours,96);
  const pumped=rows.find(x=>x.fueltypeentsoe==="Hydro Pumped Storage"),other=rows.find(x=>x.fueltypeentsoe==="Waste");
  const partial=generationMixStats([...rows.filter(x=>x!==pumped&&x!==other),{...pumped,generatedpower:null},rows[0]],f,t);
  assert.equal(partial.interval_coverage_complete,false);assert.equal(partial.total_gwh,undefined);
  assert.equal(partial.component_coverage.find(c=>c.entsoe_fuel_type==="Hydro Pumped Storage").reported_quarter_hours,96);
  assert.equal(partial.component_coverage.find(c=>c.entsoe_fuel_type==="Hydro Pumped Storage").quarter_hours,95);
  assert.equal(partial.fuel_coverage.find(c=>c.elia_fuel_type==="Water").quarter_hours,95);
  assert.equal(partial.fuel_coverage.find(c=>c.elia_fuel_type==="Other").quarter_hours,95);
  assert.equal(partial.component_coverage.find(c=>c.entsoe_fuel_type==="Hydro Pumped Storage").null_or_non_numeric_quarter_hours,1);
  assert.equal(partial.component_coverage.find(c=>c.entsoe_fuel_type==="Waste").missing_row_quarter_hours,1);
  assert.equal(partial.reported_component_slots,1151);assert.equal(partial.valid_component_slots,1150);assert.equal(partial.complete_component_quarter_hours,95);
  assert.equal(partial.by_fuel.find(c=>c.elia_fuel_type==="Nuclear").daily_gwh,2.4);
  assert.equal(partial.by_fuel.find(c=>c.elia_fuel_type==="Water").daily_gwh,undefined);
  assert.ok(partial.by_fuel.every(x=>x.share_pct===undefined));
  assert.ok(partial.by_fuel.every(x=>Number.isFinite(x.observed_share_pct)));
  assert.ok(Math.abs(partial.by_fuel.reduce((a,x)=>a+x.observed_share_pct,0)-100)<1);
  const signed=generationMixStats(rows.filter(x=>x!==pumped).map((x,i)=>i===0?{...x,generatedpower:-10}:x),f,t);
  assert.ok(signed.by_fuel.every(x=>x.observed_share_pct===undefined));
  const conflict=generationMixStats([...rows,{...rows[0],generatedpower:999}],f,t);
  assert.equal(conflict.component_coverage[0].conflicting_quarter_hours,1);assert.equal(conflict.component_coverage[0].null_or_non_numeric_quarter_hours,0);assert.equal(conflict.interval_coverage_complete,false);
  const wrong=generationMixStats([...rows,{...rows[0],resolutioncode:"PT60M"},{...rows[0],fueltypeentsoe:"Unknown"},{...rows[0],fueltypepublication:"Water"},{...rows[0],datetime:isoZ(f+1000)}],f,t);
  assert.equal(wrong.unrecognised_or_wrong_resolution_rows,3);assert.equal(wrong.invalid_timestamp_rows,1);assert.equal(wrong.interval_coverage_complete,false);
  assert.deepEqual(generationMixStats([],f,t),{none:true});
  for(const [date,count] of [["2026-03-29",92],["2026-10-25",100]]){
    const from=dayStartUtc(date),to=dayStartUtc(addDays(date,1));
    const dst=generationMixStats(quarters(from,to).flatMap(h=>parts.map(p=>row(h,p,100))),from,to);
    assert.equal(dst.expected_quarter_hours,count);assert.equal(dst.interval_coverage_complete,true);
  }
  // Reviewed historical footprint: the first 11 component series predate
  // Energy Storage in ods201. Absence of that series does not imply zero MW.
  for(const date of ["2020-05-01","2024-12-31","2025-01-01"]){
    const from=dayStartUtc(date),to=dayStartUtc(addDays(date,1)),modern=date>="2025-01-01";
    const rows=quarters(from,to).flatMap(h=>parts.filter(p=>modern||p[0]!=="Energy Storage").map(p=>row(h,p,100)));
    const era=generationMixStats(rows,from,to);
    assert.equal(era.interval_coverage_complete,true);
    assert.equal(era.expected_entsoe_components,modern?12:11);
    assert.equal(era.expected_component_slots,96*(modern?12:11));
    const storage=era.component_coverage.find(x=>x.entsoe_fuel_type==="Energy Storage");
    assert.equal(storage.expected_for_era,modern);
    if(!modern){
      assert.equal(storage.coverage_status,"not_published_in_reviewed_era");
      assert.equal(storage.observed_gwh,undefined);
      assert.equal(storage.complete,null);
      const unexpected=generationMixStats([...rows,row(from,["Energy Storage","Energy Storage"],100)],from,to);
      assert.equal(unexpected.interval_coverage_complete,false);assert.equal(unexpected.unexpected_era_rows,1);
      assert.equal(unexpected.observed_gwh,26.4);
    }else{
      const missing=generationMixStats(rows.filter(x=>x.fueltypeentsoe!=="Energy Storage"),from,to);
      assert.equal(missing.interval_coverage_complete,false);assert.equal(missing.component_coverage.find(x=>x.entsoe_fuel_type==="Energy Storage").missing_row_quarter_hours,96);
    }
  }
  const oldFrom=dayStartUtc("2019-12-31"),oldTo=dayStartUtc("2020-01-01");
  const old=generationMixStats(quarters(oldFrom,oldTo).flatMap(h=>parts.map(p=>row(h,p,100))),oldFrom,oldTo);
  assert.equal(old.interval_coverage_complete,false);assert.equal(old.reporting_footprint_verified,false);
  assert.equal(energyReconciliation({complete:true,gwh:40},{complete:true,net_export_gwh:-5},full).load_minus_generation_and_net_imports_gwh,8.6);
  assert.equal(energyReconciliation({complete:true,gwh:40},{complete:true,net_export_gwh:-5},partial).available,false);
}
{
  const {out}=await run({date:"2026-06-21"},{partialMix:true});
  assert.equal(out.generation_mix.interval_coverage_complete,false);
  assert.equal(out.generation_mix.total_gwh,undefined);
  assert.equal(out.generation_mix.fuel_coverage.find(x=>x.elia_fuel_type==="Water").quarter_hours,95);
  assert.equal(out.energy_reconciliation.available,false);
  assert.equal(out.complete,false);
  assert.match(out.key_facts.join(" "),/full-day total and shares withheld/);
}
console.log(JSON.stringify({ok:true,tests:"electricity_grid: Brussels days, now, flows, imbalance, mix, CO2, past, forecast horizons, partial answers"}));
