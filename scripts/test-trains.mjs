// Offline tests for train_punctuality: station names, the measurement rules and the judgements that keep its answers true, on synthetic
// answers shaped like Infrabel's Explore API v2.1 (the recorded fixture covers the real shapes).
import assert from "node:assert/strict";
import { makeDovClient } from "../dov.mjs";
import { trainPunctuality, matchStation, normIc, fmtRel, connections, connectionEvidence, reconcileTrainPoints, clockTime, TRAIN_HOSTS } from "../trains.mjs";
import { atTime } from "../lib/fixtures.mjs";
import { checkAnswer } from "../lib/tool-contract.mjs";

// ---- names
const S=(nl,fr,en,tel)=>({nl,fr:fr||nl,en:en||nl,tel});
const stops=[S("LEUVEN","LOUVAIN","LEUVEN",11000),S("LOUVAIN-LA-NEUVE",null,null,2000),S("LIEGE-GUILLEMINS",null,null,11000),S("LIEGE-CARRE",null,null,6000),
  S("BRUSSEL-ZUID","BRUXELLES-MIDI","BRUSSELS-SOUTH",27000),S("BRUSSEL-NOORD","BRUXELLES-NORD","BRUSSELS-NORTH",27000),S("ANTWERPEN-CENTRAAL","ANVERS-CENTRAL",null,12000),
  S("ANTWERPEN-BERCHEM","ANVERS-BERCHEM",null,9000),S("MONS",null,null,5000),S("GENT-SINT-PIETERS",null,null,12000),S("GENT-DAMPOORT",null,null,5000)];
const nameOf=q=>matchStation(stops,q).stop?.nl;
assert.equal(nameOf("Louvain"),"LEUVEN");
assert.equal(nameOf("Gand-Saint-Pierre"),"GENT-SINT-PIETERS");
// as in Infrabel's real table: Leuven's French name is LEUVEN, so "Louvain" only reaches it through the exonym list,
// and must not first be taken as the start of LOUVAIN-LA-NEUVE (caught by the golden fact after the first deploy)
const real=[S("LEUVEN","LEUVEN","LEUVEN",11701),S("LOUVAIN-LA-NEUVE",null,null,1319)];
assert.equal(matchStation(real,"Louvain").stop.nl,"LEUVEN");assert.equal(matchStation(real,"Louvain-la-Neuve").stop.nl,"LOUVAIN-LA-NEUVE");
assert.equal(nameOf("Louvain-la-Neuve"),"LOUVAIN-LA-NEUVE","a real name that starts with an exonym is not translated");
assert.equal(nameOf("Luik-Guillemins"),"LIEGE-GUILLEMINS");assert.equal(nameOf("Liège"),"LIEGE-GUILLEMINS");
assert.equal(nameOf("Brussels South"),"BRUSSEL-ZUID");assert.equal(nameOf("Bruxelles-Midi"),"BRUSSEL-ZUID");
assert.equal(nameOf("Antwerp"),"ANTWERPEN-CENTRAAL");assert.equal(nameOf("Bergen"),"MONS");assert.equal(nameOf("Gand"),"GENT-SINT-PIETERS");
assert.match(matchStation(stops,"Brussel").error,/several stations: Brussel-Zuid, Brussel-Noord/,"Brussels is not guessed");
assert.match(matchStation(stops,"Atlantis").error,/No passenger station/);
assert.equal(normIc("ic3"),"IC 03");assert.equal(normIc("IC 16-1"),"IC 16-1");assert.equal(normIc("ICE"),null);
assert.equal(fmtRel("IC 03: GENK -> BLANKENBERGE"),"IC 03 Genk → Blankenberge");

// ---- a synthetic Infrabel
const NOW="2026-11-15T14:20:00Z";
const json=o=>new Response(JSON.stringify(o),{headers:{"content-type":"application/json"}});
const recs=rows=>json({total_count:rows.length,results:rows});
// yesterday's rows at LEUVEN and GROOT. Stops have different planned arrival and departure (or only one of them, at a terminus);
// the ICE passes both without stopping (arrival = departure) and must not count; train 500 runs past midnight.
const R=(train_no,relation,at,{arr,dep,da,dd,date="2026-11-14",arrDate=date})=>({datdep:"2026-11-14",train_no,relation:relation.split(":")[0],relation_direction:relation,train_serv:"SNCB/NMBS",ptcar_lg_nm_nl:at,
  planned_date_arr:arr?arrDate:null,planned_time_arr:arr?arr+":00":null,delay_arr:arr?da:null,planned_date_dep:dep?date:null,planned_time_dep:dep?dep+":00":null,delay_dep:dep?dd:null});
const PAIR=[
  R("100","S1: LEUVEN -> GROOT","LEUVEN",{dep:"08:00",dd:60}),R("100","S1: LEUVEN -> GROOT","GROOT",{arr:"08:30",da:420}),
  R("200","IC 01: X -> Y","LEUVEN",{arr:"08:13",da:0,dep:"08:15",dd:0}),R("200","IC 01: X -> Y","GROOT",{arr:"08:40",da:120,dep:"08:42",dd:120}),
  R("300","ICE: FRANKFURT -> BRUSSEL-ZUID","LEUVEN",{arr:"08:20",da:30,dep:"08:20",dd:30}),R("300","ICE: FRANKFURT -> BRUSSEL-ZUID","GROOT",{arr:"08:45",da:30,dep:"08:45",dd:30}),
  R("400","S1: GROOT -> LEUVEN","GROOT",{dep:"17:00",dd:0}),R("400","S1: GROOT -> LEUVEN","LEUVEN",{arr:"17:30",da:30}),
  R("500","IC 01: X -> Y","LEUVEN",{arr:"23:48",da:0,dep:"23:50",dd:0}),R("500","IC 01: X -> Y","GROOT",{arr:"00:20",da:1000,arrDate:"2026-11-15"}),
  R("800","L: LEUVEN -> Z","LEUVEN",{dep:"09:00",dd:0})];
function infrabel({train="local",pair=PAIR,alter=null}={}){
  return async url=>{
    const u=new URL(url),ds=u.pathname.split("/datasets/")[1].split("/")[0],p=Object.fromEntries(u.searchParams),isExport=u.pathname.endsWith("/exports/json");
    const override=alter?.(ds,p,isExport);if(override)return override;
    if(ds==="maandelijkse-stiptheid-per-stopplaats"){
      if(p.select==="max(datum) as last")return recs([{last:"2026-10-01T00:00:00+00:00"}]);
      if(isExport){
        if(p.where==="datum = date'2026-11-01'")return json([]); // the requested month has not been published
        assert.equal(p.where,"datum = date'2026-10-01'");
        // 3 stops: an all-stops average must weight by trains (92.9 %), not average the percentages (88.3 %)
        return json([{ptcar_no:715,installatienaam_nederlands:"LEUVEN",installatienaam_frans:"LOUVAIN",installatienaam_engels:"LEUVEN",stiptheid:90,sumoftel:1000,sumofreg:900,geo_point_2d:{lat:50.881,lon:4.716}},
          {ptcar_no:1,installatienaam_nederlands:"GROOT",installatienaam_frans:"GROOT",installatienaam_engels:"GROOT",stiptheid:95,sumoftel:2000,sumofreg:1900,geo_point_2d:{lat:51,lon:4}},
          {ptcar_no:2,installatienaam_nederlands:"KLEIN",installatienaam_frans:"KLEIN",installatienaam_engels:"KLEIN",stiptheid:80,sumoftel:100,sumofreg:80,geo_point_2d:{lat:50.9,lon:4.7}}]);}
      if(p.group_by==="datum")return recs([{datum:"2026-10-01",reg:2880,tel:3100},{datum:"2026-09-01",reg:2900,tel:3000}]);
      return recs([{datum:"2026-10-01",stiptheid:90,sumoftel:1000,sumofreg:900},{datum:"2026-09-01",stiptheid:92,sumoftel:1000,sumofreg:920}]);
    }
    if(ds==="belangrijkste-incidenten"){
      const inc=[{month:"2026-10-01",date:"2026-10-07",lijn:"36",plaats:"LEUVEN",aard_van_incident:"Schade rollend materieel",incident_desciption:"Damage rolling stock",min_delay:3594,sup:134},
        {month:"2026-10-01",date:"2026-10-23",lijn:"-",plaats:"-",aard_van_incident:"Uitzonderlijke weersomstandigheden",incident_desciption:"Exceptional weather conditions",min_delay:17468,sup:468},
        {month:"2026-09-01",date:"2026-09-02",lijn:"50",plaats:"GENT-SINT-PIETERS",incident_desciption:"Disturbance with signalling",min_delay:1992,sup:34}];
      if(p.where?.startsWith("plaats in")){assert.match(p.where,/^plaats in \("[A-Z-]+"(,"[A-Z-]+")*\) and month >= date'\d{4}-\d\d-01'$/);return recs(inc.filter(r=>p.where.includes('"'+r.plaats+'"')))}
      return recs([...inc].sort((a,b)=>b.month.localeCompare(a.month)||b.min_delay-a.min_delay));
    }
    if(ds==="ruwe-gegevens-van-stiptheid-d-1"){
      if(isExport){assert.equal(p.where,'ptcar_lg_nm_nl in ("LEUVEN","GROOT")');return json(pair)}
      if(p.where?.startsWith("train_no")){
        if(train==="abroad")return recs([
          {datdep:"2026-11-14",relation:"IC 16-1",relation_direction:"IC 16-1: BRUSSEL-ZUID -> LUXEMBOURG",train_serv:"SNCB/NMBS",ptcar_lg_nm_nl:"BRUSSEL-ZUID",planned_date_dep:"2026-11-14",planned_time_dep:"12:03:00",delay_dep:30},
          {datdep:"2026-11-14",relation:"IC 16-1",relation_direction:"IC 16-1: BRUSSEL-ZUID -> LUXEMBOURG",train_serv:"SNCB/NMBS",ptcar_lg_nm_nl:"BRUSSEL-CENTRAAL",planned_date_arr:"2026-11-14",planned_time_arr:"12:06:00",delay_arr:55,planned_date_dep:"2026-11-14",planned_time_dep:"12:07:00",delay_dep:107},
          // arrives early at NAMUR, leaves on time after its dwell: the dwell is not "time lost"
          {datdep:"2026-11-14",relation:"IC 16-1",relation_direction:"IC 16-1: BRUSSEL-ZUID -> LUXEMBOURG",train_serv:"SNCB/NMBS",ptcar_lg_nm_nl:"NAMUR",planned_date_arr:"2026-11-14",planned_time_arr:"13:00:00",delay_arr:-180,planned_date_dep:"2026-11-14",planned_time_dep:"13:03:00",delay_dep:60},
          {datdep:"2026-11-14",relation:"IC 16-1",relation_direction:"IC 16-1: BRUSSEL-ZUID -> LUXEMBOURG",train_serv:"SNCB/NMBS",ptcar_lg_nm_nl:"JAMBES-EST",planned_date_arr:"2026-11-14",planned_time_arr:"13:06:00",delay_arr:120,planned_date_dep:"2026-11-14",planned_time_dep:"13:06:00",delay_dep:120},
          {datdep:"2026-11-14",relation:"IC 16-1",relation_direction:"IC 16-1: BRUSSEL-ZUID -> LUXEMBOURG",train_serv:"SNCB/NMBS",ptcar_lg_nm_nl:"ARLON",planned_date_arr:"2026-11-14",planned_time_arr:"14:30:00",delay_arr:600}]);
        return recs([]);
      }
      if(p.select?.startsWith("max(datdep)"))return recs([{day:"2026-11-14T00:00:00+00:00",first_day:"2026-11-14T00:00:00+00:00",passes:120,arrivals:100,avg_arr:150,departures:110}]);
      if(p.group_by?.startsWith("train_serv"))return recs([{train_serv:"SNCB/NMBS",band:"[*, 59]",n:60},{train_serv:"SNCB/NMBS",band:"[60, 359]",n:30},{train_serv:"SNCB/NMBS",band:"[360, 899]",n:2},
        {train_serv:"EUROSTAR",band:"[900, *]",n:8}]);
      return recs([{train_no:"9316",relation_direction:"EURST: AMSTERDAM CENTRAAL -> PARIS-NORD",train_serv:"EUROSTAR",planned_time_arr:"09:06:00",delay_arr:19080}]);
    }
    if(ds==="data_punctualite_trainic"){
      if(p.where.includes("IC 99"))return recs([]);
      return recs([{maand:"2026-10-01",relatie:"IC 01",op_stat:"OOSTENDE",regelmaat:88,tel:1000,reg:880,min_rt:1},{maand:"2026-10-01",relatie:"IC 01",op_stat:"EUPEN",regelmaat:84,tel:500,reg:420,min_rt:1}]);
    }
    if(ds==="stiptheid-van-ic-relatie-per-moment")return recs([{maand:"2026-10-01",relatie:"IC 01",op_stat:"EUPEN",moment_of_day:"Weekends",regelmaat:80,tel:100},{maand:"2026-10-01",relatie:"IC 01",op_stat:"EUPEN",moment_of_day:"Morning peak hour",regelmaat:95,tel:100}]);
    if(ds==="nationale-stiptheid-per-maand")return recs(Array.from({length:13},(_,i)=>({maand:new Date(Date.UTC(2026,9-i,1)).toISOString().slice(0,7),regelmaat:i===12?89.8:91.2,regelmaatneutralisatie:94.3,tel:118108,reg:107723,min_rt:226808,regelmaat_ytd:92.9})));
    if(ds==="nationale-stiptheid-met-afgeschafte-treinen")return recs([{maand2:"2026-10",id:88.3,tel:121000}]);
    if(ds==="data_punctualite_typedetrain")return recs([{maand:"2026-10",rel:"IC",regelmaat:88.7,tel:48969},{maand:"2026-10",rel:"L",regelmaat:93.1,tel:62604}]);
    if(ds==="oorzaken-vertraging-per-maand")return recs([{jaar_maand:"2026-10",responsible:"Infrabel",stiptheidsverlies:1.14,aandeel:12.9},{jaar_maand:"2026-10",responsible:"SNCB/NMBS",stiptheidsverlies:3.46,aandeel:39.4}]);
    if(ds==="maandelijks-afgeschafte-treinen-per-operator")return recs([{maand:"2026-10",operator_en:"SNCB",enigetreinen:100000,sups:2000,totaal:1500,partieel:500,sup0:2}]);
    if(ds==="realtime-stiptheid")return recs([{uur:"2026-11-15T14:15:39+00:00",tot_aantalmetingen:1347,tot_aantal_6:1302,stiptheid:96.66}]);
    if(ds==="stiptheid-van-vandaag-per-uur")return recs([{intervallehoraire:"[08h-09h]",aantalmetingen:150,uur_stiptheid:95.3},{intervallehoraire:"[05h-06h]",aantalmetingen:20,uur_stiptheid:90}]);
    throw new Error("unexpected "+url);
  };
}
const run=(args,opts)=>atTime(NOW,()=>trainPunctuality(makeDovClient({fetchImpl:infrabel(opts),hosts:[...TRAIN_HOSTS,"geo.api.vlaanderen.be","best.pr.fedservices.be"],maxRequests:12}),args));

{ // An unpublished month must not turn a valid station into an unknown name.
  const missing=await run({station:"Leuven",month:"2026-11"});
  assert.match(missing.error,/not published.*November 2026.*October 2026/i);
  assert.doesNotMatch(missing.error,/No passenger station/);
  assert.match((await run({station:"Groot",month:"2026-11"})).error,/not published.*October 2026/i);
}


{ // station: weighted all-stops average, rank only among stops with >= 500 trains, SNCB share beside an international disaster
  const out=await run({station:"Louvain"});
  assert.deepEqual(checkAnswer(out),[]);
  assert.equal(out.month.all_stops_pct,92.9,"weighted by trains, not the mean of percentages");
  assert.equal(out.month.rank,2);assert.equal(out.month.ranked_stops,2,"the 100-train stop is not ranked");
  assert.equal(out.yesterday.on_time,90);assert.equal(out.yesterday.arrivals_measured,100);
  assert.match(out.key_facts.find(f=>f.startsWith("Yesterday")),/90 of 100 measured arrivals on time \(90 %; SNCB trains only: 97\.8 % of 92\)/);
  assert.match(out.key_facts.find(f=>f.startsWith("Most delayed")),/train 9316 \(EURST Amsterdam Centraal → Paris-Nord, due 09:06\) 318 min late/);
  assert.match(out.key_facts.at(-1),/not comparable with the national figure/);
}
{ // Exact source numerators, missing/duplicate months, and partial daily bands.
  const history=Array.from({length:13},(_,i)=>({datum:new Date(Date.UTC(2026,9-i,1)).toISOString().slice(0,10),sumoftel:10000,sumofreg:9005,stiptheid:90}));
  const alterHistory=rows=>(ds,p,isExport)=>{
    if(ds!=="maandelijkse-stiptheid-per-stopplaats")return null;
    if(isExport)return json([{ptcar_no:715,installatienaam_nederlands:"LEUVEN",installatienaam_frans:"LOUVAIN",stiptheid:90,sumoftel:10000,sumofreg:9005}]);
    return p.select?.startsWith("datum,stiptheid")?recs(rows):null;
  };
  const exact=await run({station:"Leuven"},{alter:alterHistory(history)});
  assert.equal(exact.rolling_12_months.on_time_trains,108060);
  assert.equal(exact.rolling_12_months.trains,120000);
  assert.equal(exact.rolling_12_months.on_time_pct,90.1);
  assert.equal(exact.last_13_months.at(-1).on_time_trains,9005);
  assert.equal(exact.yesterday.records_without_measured_arrival,20);
  assert.match(exact.key_facts.join(' '),/20 source records had no measured arrival and are excluded/);
  assert.equal(exact.yesterday.trains_starting_here,undefined);
  assert.equal(exact.daily_evidence.complete,true);
  const inconsistent=await run({station:"Leuven"},{alter:alterHistory(history.map((r,i)=>i===0?{...r,sumofreg:9004}:r))});
  assert.equal(inconsistent.rolling_12_months.latest_month_reconciles,false);
  assert.equal(inconsistent.rolling_12_months.complete,false);
  for(const rows of [history.filter((_,i)=>i!==3),history.map((r,i)=>i===3?{...r,sumofreg:null}:r),history.map((r,i)=>i===3?history[4]:r)]){
    const out=await run({station:"Leuven"},{alter:alterHistory(rows)});
    assert.equal(out.rolling_12_months.complete,false);assert.equal(out.rolling_12_months.on_time_pct,undefined);
    assert.ok(out.rolling_12_months.missing_months.length);
  }
  for(const meta of [{day:"2026-11-15",first_day:"2026-11-15"},{day:"2026-10-20",first_day:"2026-10-20"},{day:"2026-11-14",first_day:"2026-11-13"},{arrivals:101},{arrivals:null},{passes:99}]){
    const out=await run({station:"Leuven"},{alter:(ds,p)=>ds==="ruwe-gegevens-van-stiptheid-d-1"&&p.select?.startsWith("max(datdep)")?recs([{day:"2026-11-14",first_day:"2026-11-14",passes:120,arrivals:100,avg_arr:150,...meta}]):null});
    assert.equal(out.yesterday,undefined,JSON.stringify(meta));assert.equal(out.daily_evidence.complete,false);
    assert.match(out.key_facts.join(" "),/punctuality share withheld/);
  }
  { // Infrabel is a day late: the one published day is answered under its own date, never as yesterday
    const asked=[],late=await run({station:"Leuven"},{alter:(ds,p)=>{if(ds!=="ruwe-gegevens-van-stiptheid-d-1")return null;
      if(p.select?.startsWith("max(datdep)"))return recs([{day:"2026-11-13",first_day:"2026-11-13",passes:120,arrivals:100,avg_arr:150}]);
      asked.push(p.where.match(/date'([^']+)'/)[1]);return p.where.includes("2026-11-13")?null:recs([])}});
    assert.equal(late.yesterday,undefined);assert.equal(late.complete,false);
    assert.equal(late.latest_service_day.date,"2026-11-13");assert.equal(late.latest_service_day.on_time_pct,90);
    assert.equal(late.daily_evidence.current_day_verified,false);assert.ok(asked.includes("2026-11-13"));
    const text=late.key_facts.join("\n");
    assert.match(text,/has not published yesterday's trains \(Saturday 14 November\) yet.*Friday 13 November, the latest day available, not for yesterday/);
    assert.match(text,/On Friday 13 November: 90 of 100/);assert.doesNotMatch(text,/^Yesterday|there yesterday/m);
  }
  const badBand=await run({station:"Leuven"},{alter:(ds,p)=>ds==="ruwe-gegevens-van-stiptheid-d-1"&&p.group_by?.startsWith("train_serv")?recs([{train_serv:"SNCB/NMBS",band:"[*, 59]",n:100},{train_serv:"SNCB/NMBS",band:"unknown",n:0}]):null});
  assert.equal(badBand.yesterday,undefined);
  const invalidBenchmark=await run({station:"Leuven"},{alter:(ds,p,isExport)=>ds==="maandelijkse-stiptheid-per-stopplaats"&&isExport?json([{ptcar_no:715,installatienaam_nederlands:"LEUVEN",installatienaam_frans:"LOUVAIN",stiptheid:90,sumoftel:1000,sumofreg:900},{ptcar_no:1,installatienaam_nederlands:"GROOT",stiptheid:95,sumoftel:2000,sumofreg:null}]):null});
  assert.equal(invalidBenchmark.month.benchmark_complete,false);
  assert.equal(invalidBenchmark.month.all_stops_pct,undefined);
  assert.equal(invalidBenchmark.month.rank,undefined);
  assert.equal(invalidBenchmark.month.on_time_pct,90);
}
{ // a train to Luxembourg: the last Belgian point is not its destination, so no on-time verdict there; a dwell after an early arrival is not lost time
  const out=await run({train_number:"2112"},{train:"abroad"});
  assert.equal(out.train.on_time_at_destination,undefined);assert.equal(out.train.continues_abroad_to,"Luxembourg");assert.equal(out.train.last_belgian_point_delay_min,10);
  assert.match(out.key_facts[0],/passed Arlon, its last point on the Belgian network \(it continues to Luxembourg/);
  assert.doesNotMatch(out.key_facts[0],/6-minute rule/);
  assert.match(out.key_facts[1],/Brussel-Centraal, its first Brussels North-South junction stop/);
  assert.equal(out.train.largest_loss.between,"Jambes-Est and Arlon","Namur's early arrival (-3 min) then a punctual departure is not a 5-minute loss");
}
{ // unknown train, invalid inputs
  assert.match((await run({train_number:"99999"})).error,/does not appear in Infrabel's data for yesterday/);
  assert.match((await run({train_number:"IC 21-12"})).error,/digits only/);
  assert.deepEqual((await run({train_number:"IC 2112"})).key_facts,(await run({train_number:"2112"})).key_facts);
  assert.match((await run({month:"2026-13"})).error,/2026-10/);
  assert.match((await run({ic_line:"ICE"})).error,/IC 01/);
  assert.match((await run({ic_line:"IC 99"})).error,/no punctuality for IC 99/);
}
{ // An explicit month must never silently become an earlier published month.
  for(const month of ["2026-11","2027-01"]){
    assert.match((await run({month})).error,/no national punctuality.*October 2026/);
    assert.match((await run({ic_line:"IC 01",month})).error,/no IC punctuality.*October 2026/);
  }
  assert.equal((await run({month:"2026-10"})).month,"2026-10");
  assert.equal((await run({ic_line:"IC 01",month:"2026-10"})).month,"2026-10");
}
{ // IC line: per direction, ordered moments, national context
  const out=await run({ic_line:"ic1"});
  assert.match(out.key_facts[0],/^IC 01 in October 2026: 86\.7 % of 1,500 trains arrived less than 6 minutes late \(national figure 91\.2 %\); towards Oostende 88 %, towards Eupen 84 %\.$/);
  assert.match(out.key_facts[1],/^By time of day: morning peak hour 95 %, weekends 80 %\.$/);
}
{ // national: cancellations, a year earlier, causes, today with the hours sorted
  const out=await run({});
  assert.match(out.key_facts[0],/91\.2 % of 118,108 trains .*88\.3 % when cancelled trains count as late/);
  assert.match(out.key_facts[1],/A year earlier \(October 2025\): 89\.8 %/);
  assert.match(out.key_facts.find(f=>f.startsWith("Punctuality lost")),/SNCB\/NMBS 3\.46 points, Infrabel 1\.14 points \(of 8\.8 points lost in total\)/);
  assert.deepEqual(out.today.by_hour.map(h=>h.hour),["[05h-06h]","[08h-09h]"]);
  assert.match(out.key_facts.find(f=>f.startsWith("Today")),/to 15:15 Brussels time/);
}
{ // connections: stops only (a train passing through does not connect), in order, past midnight
  const go=connections(PAIR,"LEUVEN","GROOT"),back=connections(PAIR,"GROOT","LEUVEN");
  assert.deepEqual(go.map(x=>x.train_no),["100","200","500"],"the ICE passing both stations without stopping is not a connection");
  assert.deepEqual(back.map(x=>x.train_no),["400"]);
  assert.equal(go[2].planned_min,30,"23:50 -> 00:20 the next day is 30 minutes");
  assert.equal(go[0].actual_min,36,"30 min planned, left 1 min late, arrived 7 min late");
}
{ // Infrabel's midnight: "1899-12-30 00:00:00" is 00:00 on the row's own date (seen on train 545, Leuven, 2026-11-15)
  assert.equal(clockTime("1899-12-30 00:00:00"),"00:00:00");assert.equal(clockTime("23:40:00"),"23:40:00");assert.equal(clockTime(""),"");
  const rows=[{datdep:"2026-11-15",train_no:"545",ptcar_lg_nm_nl:"LEUVEN",planned_date_arr:"2026-11-15",planned_time_arr:"23:40:00",planned_date_dep:"2026-11-16",planned_time_dep:clockTime("1899-12-30 00:00:00"),delay_arr:204,delay_dep:186},
    {datdep:"2026-11-15",train_no:"545",ptcar_lg_nm_nl:"BRUSSEL-CENTRAAL",planned_date_arr:"2026-11-16",planned_time_arr:"00:22:00",planned_date_dep:"2026-11-16",planned_time_dep:"00:23:00",delay_arr:120,delay_dep:120}];
  const [c]=connections(rows,"LEUVEN","BRUSSEL-CENTRAAL");
  assert.equal(c.dep,"00:00 (after midnight)");assert.equal(c.planned_min,22);
}
{ // Duplicate visits, source ordering, repeated station visits and conflicting service identities.
  const a=PAIR[0],b=PAIR[1];
  const duplicate=[a,b,{...a},{...b}];
  const same=connectionEvidence(duplicate,"LEUVEN","GROOT");
  assert.equal(same.trains.length,1);assert.equal(same.integrity.duplicate_rows,2);
  assert.equal(same.trains[0].arr_delay_s,420);
  const conflict=[a,b,{...b,delay_arr:0},{...a,delay_dep:180}];
  const actual=connectionEvidence(conflict,"LEUVEN","GROOT");
  assert.equal(actual.trains.length,1);assert.equal(actual.trains[0].arr_delay_s,null);assert.equal(actual.trains[0].dep_delay_s,null);
  assert.equal(actual.trains[0].actual_min,null);assert.equal(actual.integrity.conflicting_arrival_delays,1);
  assert.deepEqual(connectionEvidence([...conflict].reverse(),"LEUVEN","GROOT"),actual);
  const repeated=connectionEvidence([a,b,{...b,planned_time_arr:"08:50:00"}],"LEUVEN","GROOT");
  assert.equal(repeated.trains.length,0);assert.equal(repeated.integrity.complete,false);
  assert.equal(repeated.integrity.excluded_services[0].reason,"multiple plausible scheduled visits");
  const mixed=connectionEvidence([a,{...b,relation_direction:"S1: X -> Y"}],"LEUVEN","GROOT");
  assert.equal(mixed.trains.length,0);assert.equal(mixed.integrity.excluded_services[0].reason,"conflicting service identity");
  for(const time of ["25:10:00","bad","08:61:00"]){
    const invalid=connectionEvidence([a,{...b,planned_time_arr:time}],"LEUVEN","GROOT");
    assert.equal(invalid.trains.length,0);assert.equal(invalid.integrity.invalid_point_rows,1);
  }
  const negative=connectionEvidence([{...a,delay_dep:4000},{...b,delay_arr:0}],"LEUVEN","GROOT");
  assert.equal(negative.trains[0].arr_delay_s,0);assert.equal(negative.trains[0].actual_min,null);assert.equal(negative.integrity.invalid_actual_durations,1);
  assert.equal(reconcileTrainPoints([a,{...a,delay_dep:"60"}]).rows[0].delay_dep,60);
  const busy=await run({from_station:"Leuven",to_station:"Groot"},{pair:[...PAIR,{...b,planned_time_arr:"08:50:00"}]});
  assert.equal(busy.outbound.trains,2);assert.equal(busy.journey_observation_integrity.outbound.excluded_ambiguous_services,1);
  assert.match(busy.key_facts[0],/only the matched observations/);
  const ambiguous=await run({from_station:"Leuven",to_station:"Groot"},{pair:[a,b,{...b,planned_time_arr:"08:50:00"}]});
  assert.match(ambiguous.error,/not evidence that no trains ran/);
}
{ // Individual train results must establish the complete ordered source list.
  const [a,b]=PAIR;
  const override=rows=>({alter:(ds,p)=>ds==="ruwe-gegevens-van-stiptheid-d-1"&&p.where?.startsWith("train_no")?rows:null});
  const truncated=await run({train_number:"100"},override(json({total_count:101,results:[a,b]})));
  assert.match(truncated.error,/complete point list.*could not be established/);
  const noTotal=await run({train_number:"100"},override(json({results:[a,b]})));
  assert.match(noTotal.error,/source total not supplied/);
  const valid=await run({train_number:"100"},override(recs([a,b,{...b}])));
  assert.equal(valid.train.points,2);assert.equal(valid.train.final_arrival_delay_min,7);assert.equal(valid.point_observation_integrity.duplicate_rows,1);
  const conflict=await run({train_number:"100"},override(recs([a,b,{...b,delay_arr:0}])));
  assert.equal(conflict.train.on_time_at_destination,undefined);
  assert.equal(conflict.point_observation_integrity.conflicting_arrival_delays,1);
  const noArrival=await run({train_number:"100"},override(recs([a,{...b,delay_arr:null,delay_dep:0}])));
  assert.equal(noArrival.train.on_time_at_destination,undefined);
}
{ // between two stations: on time judged on arrival at the second; peak split; return direction; monthly figures; incidents
  const out=await run({from_station:"Louvain",to_station:"Groot"});
  assert.deepEqual(checkAnswer(out),[]);
  assert.equal(out.mode,"journey");
  assert.equal(out.outbound.trains,3);assert.equal(out.outbound.on_time,1);assert.equal(out.outbound.late_15_plus,1);assert.equal(out.outbound.late_6_to_15,1);
  assert.equal(out.outbound.scheduled_minutes_median,30);assert.equal(out.outbound.scheduled_minutes_fastest,25);assert.equal(out.outbound.actual_minutes_median,36);
  assert.deepEqual(out.outbound.by_period,[{period:"morning hours (departing 06:00-08:59)",trains:2,on_time_pct:50}]);   // 14 November 2026 is a Saturday: no commuter peak
  assert.match(out.key_facts[0],/^Leuven → Groot yesterday \(Saturday 14 November\): 3 direct trains stopped at both; 1 of 3 \(33\.3 %\) arrived at Groot less than 6 minutes late, average arrival delay 8\.6 min, 1 at least 15 minutes late\.$/);
  assert.match(out.key_facts.find(f=>f.startsWith("Most delayed")),/^Most delayed on arrival at Groot: train 500 \(IC 01 X → Y, 23:50 from Leuven\) 16\.7 min late; train 100/);
  assert.match(out.key_facts.find(f=>f.startsWith("Return direction")),/Groot → Leuven: 1 direct train, 100 % arrived less than 6 minutes late/);
  assert.match(out.key_facts.find(f=>f.startsWith("For comparison")),/90 % at Leuven and 95 % at Groot/);
  assert.match(out.key_facts.find(f=>f.startsWith("Major incidents")),/2026-10-07 Damage rolling stock at Leuven \(line 36\): 3,594 delay minutes, 134 trains cancelled/);
  assert.match(out.key_facts.at(-1),/cancelled train leaves no trace/);
  assert.equal(out.outbound.trains_list[0].on_time,false);assert.equal(out.outbound.trains_list[1].on_time,true);
}
{ // No direct train on a Saturday says nothing about working days.
  const out=await run({from_station:"Leuven",to_station:"Groot"},{pair:PAIR.filter(r=>r.ptcar_lg_nm_nl==="LEUVEN")});
  assert.match(out.error,/^No train stopped at both Leuven and Groot yesterday.*Saturday 14 November fell in a weekend: there may be direct trains on working days/);
}
{ // A busy corridor must not silently lose later trains; compact table has all matched rows.
  const pair=Array.from({length:61},(_,i)=>[
    R(String(1000+i),"S1: LEUVEN -> GROOT","LEUVEN",{dep:"08:00",dd:0}),
    R(String(1000+i),"S1: LEUVEN -> GROOT","GROOT",{arr:"08:30",da:i%2?360:0})
  ]).flat().concat(PAIR.filter(r=>r.train_no==="500"));
  const out=await run({from_station:"Leuven",to_station:"Groot"},{pair});
  const leg=out.outbound,t=leg.all_trains;
  assert.equal(leg.trains,62);assert.equal(leg.list_returned,5);assert.equal(leg.trains_list.length,5);assert.equal(leg.list_truncated,true);
  assert.deepEqual(checkAnswer(out,{maxBytes:20000}),[]);
  assert.equal(t.row_count,62);assert.equal(t.rows.length,62);assert.equal(new Set(t.rows.map(r=>r[0])).size,62);
  assert.equal(t.rows.filter(r=>r[5]!=null&&r[5]<360).length,leg.on_time);
  assert.deepEqual(t.columns,["train_no","service","departs","arrives","departure_delay_seconds","arrival_delay_seconds"]);
  assert.equal(t.service_day,"2026-11-14");assert.ok(t.rows.every(r=>t.services[r[1]]?.length===3),"every row names a listed service");
  assert.ok(JSON.stringify(t.rows).length/t.row_count<48,"bytes per train: "+JSON.stringify(t.rows).length/t.row_count);
  assert.equal(t.rows.at(-1)[0],"500");assert.deepEqual(t.rows.at(-1),["500",t.rows.at(-1)[1],"23:50","00:20+1",0,1000]);assert.deepEqual(t.services[t.rows.at(-1)[1]],["IC 01","IC 01 X → Y","SNCB/NMBS"]);
  assert.equal(leg.trains_list[0].planned_departure_local,"2026-11-14T08:00:00");
  assert.match(out.definitions.journey,/scheduled local times/);
}
{ // A stale or mixed D-1 feed must not be presented as yesterday.
  const args={from_station:"Leuven",to_station:"Groot"};
  const good=await run(args);
  assert.deepEqual(good.daily_evidence,{expected_service_day:"2026-11-14",source_service_days:["2026-11-14"],verified:true});
  for(const pair of [PAIR.map(r=>({...r,datdep:"2026-11-15"})),PAIR.map(r=>({...r,datdep:"2026-10-20"})),[...PAIR,{...PAIR[0],datdep:"2026-11-13"}],PAIR.map(r=>({...r,datdep:null}))]){
    const rejected=await run(args,{pair});
    assert.match(rejected.error,/service day could not be verified as yesterday/);
    assert.equal(rejected.outbound,undefined);
  }
  const rejected=await run({train_number:"2112"},{alter:(ds,p)=>ds==="ruwe-gegevens-van-stiptheid-d-1"&&p.where?.startsWith("train_no")?recs([{...PAIR[0],datdep:"2026-10-20"}]):null});
  assert.match(rejected.error,/service day could not be verified as yesterday/);
  // one complete earlier day is answered under its own date
  const late=await run(args,{pair:PAIR.map(r=>({...r,datdep:"2026-11-13"}))});
  assert.equal(late.complete,false);assert.equal(late.journey.date,"2026-11-13");assert.equal(late.daily_evidence.verified,false);assert.equal(late.daily_evidence.latest_published_day,"2026-11-13");
  assert.match(late.key_facts[0],/has not published yesterday's trains \(Saturday 14 November\) yet.*not for yesterday/);
  assert.match(late.key_facts[1],/^Leuven → Groot on Friday 13 November: 3 direct trains/);assert.doesNotMatch(late.key_facts.slice(1).join(" "),/yesterday/i);
  const lateTrain=await run({train_number:"100"},{alter:(ds,p)=>ds==="ruwe-gegevens-van-stiptheid-d-1"&&p.where?.startsWith("train_no")?recs(PAIR.slice(0,2).map(r=>({...r,datdep:"2026-11-13",planned_date_arr:r.planned_date_arr&&"2026-11-13",planned_date_dep:r.planned_date_dep&&"2026-11-13"}))):null});
  assert.equal(lateTrain.train.date,"2026-11-13");assert.equal(lateTrain.complete,false);assert.match(lateTrain.key_facts[0],/latest day available, not for yesterday/);
  const lateMissing=await run({train_number:"99999"},{alter:(ds,p)=>ds==="ruwe-gegevens-van-stiptheid-d-1"&&p.select==="max(datdep) as day"?recs([{day:"2026-11-13"}]):null});
  assert.match(lateMissing.error,/latest day Infrabel has published \(Friday 13 November\).*not published yet/);
  const individual=await run({train_number:"2112"},{train:"abroad"});
  assert.equal(individual.daily_evidence.verified,true);
}
{ // journey inputs
  assert.match((await run({station:"Gent-Sint-Pieters",address:"Grote Markt 1, 3000 Leuven"})).error,/Choose one mode/);
  assert.match((await run({longitude:4.4025})).error,/both latitude and longitude/);
  assert.match((await run({from_station:"Leuven",to_station:"Groot",month:"2025-01"})).error,/yesterday/);
  assert.match((await run({train_number:"2112",month:"2025-01"})).error,/yesterday/);

  assert.match((await run({from_station:"Leuven"})).error,/both from_station and to_station/);
  assert.match((await run({from_station:"Leuven",to_station:"Louvain"})).error,/the same station \(Leuven\)/);
  assert.match((await run({from_station:"Leuven",to_station:"Atlantis"})).error,/^to_station: No passenger station called 'Atlantis'/);
}
{ // national and station answers name the major incidents
  const nat=await run({});
  assert.match(nat.key_facts.find(f=>f.startsWith("Major incidents")),/^Major incidents in October 2026 \(Infrabel's list, 2\): 2026-10-23 Exceptional weather conditions: 17,468 delay minutes, 468 trains cancelled; 2026-10-07 Damage rolling stock at Leuven/);
  assert.equal(nat.major_incidents.count,2);assert.equal(nat.major_incidents.trains_cancelled,602);
  const st=await run({station:"Leuven"});
  assert.equal(st.major_incidents.length,1);assert.equal(st.major_incidents[0].incident_nl,"Schade rollend materieel");
}
console.log(JSON.stringify({ok:true,tests:"train_punctuality names, measurement rules, judgements, journeys, incidents"}));
