// Offline tests for dataset cards (scripts/dataset-card.mjs): column profiles, Belgian key detection, freshness, facts, drift.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildCard, createColumnProfiler, freshness, profileColumns, setNisReference, validEnterpriseNumber } from "./dataset-card.mjs";

const pub=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"../public");
setNisReference(JSON.parse(fs.readFileSync(path.join(pub,"statbel/places-v1.json"),"utf8")).places);

// enterprise numbers: 97 - (first 8 digits mod 97) = last 2 digits
const kbo=b=>{const s=String(b).padStart(8,"0")+String(97-(b%97)).padStart(2,"0");return s.slice(0,4)+"."+s.slice(4,7)+"."+s.slice(7)};
assert.equal(validEnterpriseNumber("0403.170.701"),true,"a real enterprise number");
assert.equal(validEnterpriseNumber("0403.170.702"),false);
assert.equal(validEnterpriseNumber("BE0403170701"),true);

// 1. municipality table: NIS codes (two pre-2025), a year column, a measure, a sparse column and a constant
const nisRows=["11002","44021","21004","62063","92094","71022","44040","11001","23088","57081"];
const csv1="CD_REFNIS;jaar;inwoners;opmerking;bron\n"+nisRows.map((n,i)=>[n,2019+(i%5),String(1000*(i+1)).replace(/(\d)(\d{3})$/,"$1.$2"),i===3?"herzien":"","Statbel"].join(";")).join("\n")+"\n";
const p1=profileColumns(csv1,{bytesRead:csv1.length,totalBytes:csv1.length});
assert.equal(p1.rows,10);assert.equal(p1.rows_exact,true);assert.equal(p1.delimiter,";");
const c=Object.fromEntries(p1.columns.map(x=>[x.name,x]));
assert.equal(c.CD_REFNIS.key.kind,"nis_code");assert.equal(c.CD_REFNIS.key.pre_2025_codes_pct,20,"Hasselt-old 71022 and Melle 44040 are pre-2025");
assert.deepEqual([c.jaar.type,c.jaar.from,c.jaar.to],["year","2019","2023"]);

assert.deepEqual(c.jaar.observed_years,[2019,2020,2021,2022,2023]);
{
  const check=csv=>buildCard({id:"test:coverage"},profileColumns(csv,{bytesRead:csv.length,totalBytes:csv.length}));
  const card=check("jaar;waarde\n2019;1\n2021;2\n2024;\n");
  assert.deepEqual(card.coverage.observed_years.years,[2019,2021]);
  assert.equal(card.coverage.observed_years.whole_file,true);
  assert.deepEqual(check("reporting_date;value\n2019-01-01;1\n2021-12-31;2\n2024-01-01;\n").coverage.observed_years.years,[2019,2021]);
  assert.equal(check("reporting_date;value\n2020-02-31;1\n2021-01-01;2\n").coverage.observed_years,undefined);
  assert.equal(check("Data,waarde\n2019-2020,1\n2022-2023,2\n").coverage.observed_years,undefined,"period spans are not calendar-year labels");
  const bounded=buildCard({id:"test:bounded"},profileColumns("jaar;waarde\n2019;1\n2021;2\n"));
  assert.equal(bounded.coverage.observed_years.whole_file,false);
}
assert.deepEqual([c.inwoners.type,c.inwoners.min,c.inwoners.max],["integer",1000,10000],"1.000 is a thousand, not one");
assert.equal(c.opmerking.filled_pct,10);assert.equal(c.bron.distinct,1);
// numeric exports lose the leading zero of region codes (02000 -> 2000) or add decimals; padded only for a NIS-named column
assert.equal(profileColumns("NIS_CODE;x\n2000;1\n11001.0;2\n44088;3\n").columns[0].key?.kind,"nis_code");
assert.equal(profileColumns("postcode;x\n2000;1\n9000;2\n1000;3\n").columns[0].key?.kind,"postcode","4-digit postcodes stay postcodes");

// 2. companies: enterprise numbers, European dates, coordinates, a truncated read
const csv2="ondernemingsnummer,startdatum,lat,lon,sector\n"+Array.from({length:40},(_,i)=>[kbo(4000000+i*7919),(i%28+1)+"/0"+(i%9+1)+"/20"+(10+i%15),(50.5+i/100).toFixed(4),(4.3+i/100).toFixed(4),i%3?"retail":"horeca"].join(",")).join("\n")+"\n0999.";
const p2=profileColumns(csv2,{bytesRead:csv2.length,totalBytes:csv2.length*10});
assert.equal(p2.rows_exact,false);assert.equal(p2.rows,40,"the partial last line is dropped");
const c2=Object.fromEntries(p2.columns.map(x=>[x.name,x]));
assert.equal(c2.ondernemingsnummer.key.kind,"enterprise_number");
assert.equal(c2.startdatum.type,"date");assert.equal(c2.startdatum.from,"2010-01-01");
assert.equal(c2.lat.key.kind,"latitude");assert.equal(c2.lon.key.kind,"longitude");
assert.deepEqual(c2.sector.top[0],["retail",26]);

// 3. freshness against the declared EU frequency code
const now="2026-11-10T09:00:00Z";
assert.equal(freshness({frequency:"MONTHLY",updatedAt:"2026-10-20"},{now}).status,"unknown","a catalogue date is not evidence of a content change");
const late=freshness({frequency:"MONTHLY",updatedAt:"2025-01-01"},{fileLastModified:"Tue, 01 Apr 2025 10:00:00 GMT",now});
assert.equal(late.status,"overdue");assert.equal(late.last_change,"2025-04-01");assert.equal(late.overdue_days,543);
assert.equal(freshness({frequency:"IRREG",updatedAt:"2020-01-01"},{now}).status,"unknown","irregular data is never overdue");

// 4. the card: facts carry their evidence, no undefined/NaN, schema drift against the previous card
const rec={id:"national:test-pop",frequency:"ANNUAL",updatedAt:"2024-03-01"};
const card=buildCard(rec,p1,{now,file:{url:"https://example.be/pop.csv",format:"CSV",bytesRead:csv1.length,totalBytes:csv1.length}});
assert.equal(card.freshness.status,"unknown");
assert.equal(card.freshness.last_change,null);
assert.ok(card.facts.length>=5);for(const f of card.facts)assert.ok(f.text.length<300&&f.evidence,"fact with evidence: "+f.text);
const text=card.facts.map(f=>f.text).join(" ");
assert.match(text,/10 rows and 5 columns/);assert.match(text,/from 2019 to 2023/);assert.match(text,/NIS municipality codes \(8 of 10 values read match the 2025 list; 2 are pre-2025 codes/,"few values: counts, not percentages");
assert.match(text,/'opmerking' is empty in 90 %/);assert.match(text,/'bron' has a single value/);
assert.doesNotMatch(JSON.stringify(card),/undefined|NaN|\[object Object\]/);
assert.ok(JSON.stringify(card).length<8000,"cards stay small");
const csv3=csv1.replace("opmerking;bron","remark;source");
const card2=buildCard(rec,profileColumns(csv3,{bytesRead:csv3.length,totalBytes:csv3.length}),{previous:card,now:"2026-11-17T09:00:00Z",file:{}});
assert.deepEqual([card2.schema.added,card2.schema.removed],[["remark","source"],["opmerking","bron"]]);
assert.match(card2.facts.map(f=>f.text).join(" "),/columns changed since 2026-11-10/);
const card3=buildCard(rec,p1,{previous:card,now:"2026-11-17T09:00:00Z",file:{}});
assert.equal(card3.schema.stable_since,"2026-11-10");

console.log(JSON.stringify({ok:true,cards:"profile/keys/freshness/facts/drift",facts:card.facts.length}));

// time coverage is the period the data describes: a record timestamp or a birth date never wins over a reporting year
{
  const csv="datecreation;build_year;jaar;dob;waarde\n2020-01-05;1850;2015;1950-03-01;1\n2026-02-01;1990;2023;1999-12-31;2\n";
  const card=buildCard({id:"t"},profileColumns(csv,{bytesRead:csv.length,totalBytes:csv.length}),{now:"2026-11-10T00:00:00Z",file:{}});
  assert.deepEqual(card.coverage.time,{from:"2015",to:"2023",column:"jaar"});
  const only="created_at;x\n2024-01-01;1\n2024-02-01;2\n";
  assert.equal(buildCard({id:"u"},profileColumns(only,{bytesRead:only.length,totalBytes:only.length}),{now:"2026-11-10T00:00:00Z",file:{}}).coverage.time,null,"a creation timestamp alone gives no coverage");
}
{
  const {isValidityDateColumn}=await import("./tabular-profile.mjs");
  for(const name of ["datefin_1","date_de_fin_2","dateDébut","expiry_date","valid_until","expiryDate","date_expiration","vervaldatum","geldig_tot","einddatum","approval_end_date","date_fin_agrement","start_date","end_date"]){
    assert.equal(isValidityDateColumn(name),true,name);
  }
  for(const name of ["date","period_end_date","reporting_period_start","jaar","peildatum","forecast_valid_time","forecast_valid_from","forecast_target_date"]){
    assert.equal(isValidityDateColumn(name),false,name);
  }
  const csv="aa_id;categ_abrege_1;datefin_1;categ_abrege_2;datefin_2\n1;A;2026-12-24;B;2030-01-01\n2;B;2031-06-30;A;2027-01-01\n";
  const p=profileColumns(csv,{bytesRead:csv.length,totalBytes:csv.length});
  const card=buildCard({id:"approval",frequency:"MONTHLY"},p,{now:"2026-12-06T00:00:00Z",file:{}});
  assert.equal(card.coverage.time,null);
  assert.equal(card.freshness.latest_data_age_days,undefined);
  assert.equal(card.columns.find(c=>c.name==="datefin_1").to,"2031-06-30","raw column evidence is retained");
  const actual="reporting_period_end;datefin_1;value\n2025-01-31;2031-06-30;1\n2025-02-28;2031-12-31;2\n";
  const actualCard=buildCard({id:"actual"},profileColumns(actual,{bytesRead:actual.length,totalBytes:actual.length}),{now:"2026-12-06T00:00:00Z",file:{}});
  assert.deepEqual(actualCard.coverage.time,{from:"2025-01-31",to:"2025-02-28",column:"reporting_period_end"});
  const forecast="forecast_valid_time;value\n2026-12-07;1\n2026-12-08;2\n";
  const fc=buildCard({id:"forecast"},profileColumns(forecast,{bytesRead:forecast.length,totalBytes:forecast.length}),{now:"2026-12-06T00:00:00Z",file:{}});
  assert.deepEqual(fc.coverage.time,{from:"2026-12-07",to:"2026-12-08",column:"forecast_valid_time"});
}
{
  const csv="hindrancestart;hindranceend;created_at;total;total_cum\n2025-01-01;2099-12-31;2025-01-01;1;1\n2027-04-18;2027-05-01;2025-01-02;2;3\n";
  const c=buildCard({id:"workzone",frequency:"DAILY"},profileColumns(csv,{bytesRead:csv.length,totalBytes:csv.length}),{now:"2026-12-10T00:00:00Z"});
  assert.equal(c.coverage.time,null);
  assert.equal(c.freshness.latest_data_age_days,undefined);
  assert.deepEqual(c.coverage.event_validity_bounds.map(x=>x.column),["hindrancestart","hindranceend"]);
  assert.deepEqual(c.quality.potential_cumulative_columns,["total_cum"]);
}
console.log(JSON.stringify({ok:true,coverage:"reporting periods only"}));

// row grain: the label columns that together identify a row, tested on the file
{
  const lines=["maand,postcode,sector,regime,aantal"];let k=0;
  for(const m of ["2024-01","2024-02"])for(const p of ["9300","1000","2000"])for(const s of ["Elektriciteit","Gas"])for(const r of ["Digitaal","Klassiek"])lines.push([m,p,s,r,100+(k++)].join(","));
  const text=lines.join("\n")+"\n",prof=profileColumns(text,{bytesRead:text.length,totalBytes:text.length});
  assert.equal(prof.grain.unique,true);
  assert.deepEqual([...prof.grain.columns].sort(),["maand","postcode","regime","sector"],"the count column is a measure, not a label");
  const card=buildCard({id:"g"},prof,{now:"2026-11-17T00:00:00Z",file:{}});
  assert.ok(card.facts.some(f=>/^Each row is one combination of .* \(tested on all 24 rows\)\.$/.test(f.text)));
  assert.equal(card.coverage.grain.columns.length,4);
  const bad="gemeente,jaar,waarde\n"+[..."ABCDEF"].flatMap((g,i)=>[g+",2020,"+i+".5",g+",2020,"+i+".25"]).join("\n")+"\n";
  const pb=profileColumns(bad,{bytesRead:bad.length,totalBytes:bad.length});
  assert.equal(pb.grain.unique,false);
  assert.ok(buildCard({id:"h"},pb,{now:"2026-11-17T00:00:00Z",file:{}}).facts.some(f=>/^No combination of its label columns identifies each row: by 'gemeente', 6 rows still share their labels/.test(f.text)));
  const tiny="id,naam\n1,a\n2,b\n";
  assert.ok(!buildCard({id:"t"},profileColumns(tiny,{bytesRead:tiny.length,totalBytes:tiny.length}),{now:"2026-11-17T00:00:00Z",file:{}}).facts.some(f=>/combination|label columns/.test(f.text)),"no grain sentence for a handful of rows");
  console.log(JSON.stringify({ok:true,grain:"tested on the file"}));
}


// Regression #56: a publisher can pre-create future months with no measured value.
// Such placeholders must not extend the actual coverage of a time series.
{
  const csv="empty;totaal\n2026-12;\n2026-11;\n2026-10;106591\n2026-09;103297\n";
  const p=profileColumns(csv,{bytesRead:csv.length,totalBytes:csv.length});
  const card=buildCard({id:"harvest:infrabel:total-tractie-permaand"},p);
  assert.deepEqual(card.coverage.time,{from:"2026-09",to:"2026-10",column:"empty"});
  assert.match(card.facts.map(f=>f.text).join(" "),/to 2026-10/);
  const streaming=createColumnProfiler(";");
  streaming.push(csv.slice(0,19));streaming.push(csv.slice(19,41));streaming.push(csv.slice(41));
  assert.deepEqual(buildCard({id:"train"},streaming.finish({exact:true})).coverage.time,card.coverage.time);
  const dateOnly="month\n2026-11\n2026-12\n";
  const justDates=profileColumns(dateOnly,{bytesRead:dateOnly.length,totalBytes:dateOnly.length});
  assert.equal(justDates.columns[0].to,"2026-12","single-column date data must remain valid");
}

// Regression #57: VMM agricultural reporting years use '2002-2003' rather than ISO dates.
{
  const csv="Data,gemiddelde nitraatconcentratie\n2002-2003,23.37\n2003-2004,23.46\n2024-2025,16.1\n";
  const p=profileColumns(csv,{bytesRead:csv.length,totalBytes:csv.length});
  assert.equal(p.columns[0].type,"period");
  assert.deepEqual(buildCard({id:"national:vmm-nitrate"},p).coverage.time,{from:"2002",to:"2025",column:"Data"});
  const notPeriod="Data,waarde\n2002-2005,1\n2004-2008,2\n";
  assert.equal(buildCard({id:"other"},profileColumns(notPeriod)).coverage.time,null,"nonconsecutive year-like codes are not assumed to be reporting years");
}
console.log(JSON.stringify({ok:true,regressions:"blank future periods and reporting-year ranges"}));

// "3.775" / "98,125": one separator and three digits is a decimal or a thousands group; the column decides (found on live cards:
// Ghent longitudes read as 3775, Infrabel punctuality as 98125 %)
{
  const col=(csv,name)=>profileColumns(csv).columns.find(c=>c.name===name);
  const csv="id;lon;lat;pct;cnt;amt\n1;3.775;51.075;98,125;1.234;1.000\n2;3.7751234;51.0123;71,59;999;12.500\n3;3.70001;50.99;80,1;12.345.678;3.750\n";
  assert.deepEqual([col(csv,"lon").min,col(csv,"lon").max],[3.70001,3.7751234],"a longitude column keeps 3.775 a decimal");
  assert.equal(col(csv,"lat").max,51.075);assert.equal(col(csv,"pct").max,98.125);
  assert.deepEqual([col(csv,"cnt").type,col(csv,"cnt").max],["integer",12345678],"grouped counts stay thousands");
  assert.deepEqual([col(csv,"amt").type,col(csv,"amt").min,col(csv,"amt").max],["integer",1000,12500],"1.000 is a thousand");
  assert.equal(col("id;x\n1;1 234\n2;5.678\n","x").max,5678,"space-grouped numbers mark the column as grouped");
  assert.equal(col("id;latitude;longitude\n1;51.075;3.775\n2;51.0123;3.7751\n","latitude").key?.kind,"latitude","three-decimal degrees are coordinates");
}
// repairs: values written wrongly are read the way they were meant, and the card says what was changed
{
  const card=buildCard({id:"x"},profileColumns("id;lat;long;floors;lengte\n1;4.21;50.52;-999;11240\n2;4.27;50.57;3;5\n3;4.25;50.55;2;7\n"));
  assert.deepEqual(card.repairs.coordinates.how,{swapped:3},"Seneffe-style swapped axes are read swapped back");
  assert.deepEqual(card.repairs.missing_codes,[{column:"floors",codes:[-999],rows:1}]);
  assert.deepEqual([card.columns.find(c=>c.name==="floors").min,card.columns.find(c=>c.name==="floors").max],[2,3],"ranges leave the code out");
  assert.equal(card.quality.suspect_values,undefined,"the repairs replace the min/max flags; 'lengte' is a length, not a longitude");
  assert.ok(card.facts.some(f=>/100 % of the 3 rows can be mapped, 0 % as published and 100 % latitude and longitude swapped back/.test(f.text)));
  assert.ok(card.facts.some(f=>/'floors' uses -999 for a missing value in 1 row/.test(f.text)));
  const lambert=buildCard({id:"y"},profileColumns("id;latitude;longitude\n1;150234.5;170123.2\n2;151000.1;171000.9\n"));
  assert.equal(lambert.repairs.coordinates.how.lambert72,2,"Lambert 72 metres in degree columns are converted");
  assert.equal(buildCard({id:"z"},profileColumns("id;lat;lon\n1;50.85;4.35\n2;51.2;4.4\n")).repairs,undefined,"nothing to repair, nothing said");
  assert.equal(buildCard({id:"c"},profileColumns("id;code;v\n1;99999;1\n2;45;2\n")).repairs,undefined,"a code column keeps 99999");
  assert.deepEqual(buildCard({id:"e"},profileColumns("id;price\n1;-999\n2;-500\n3;254\n")).columns[1].min,-999,"-999 near the rest of the column is a value");
  // old profiles (no row-level repairs) keep the min/max flags, minus 'not in degrees' before the decimal fix
  const old={...profileColumns("id;latitude;longitude\n1;150234.5;170123.2\n2;151000.1;171000.9\n")};delete old.repairs;
  assert.equal(buildCard({id:"y"},old).quality.suspect_values[0].kind,"not_degrees");
  assert.equal(buildCard({id:"y"},old,{now:"2026-11-17T09:00:00Z"}).quality.suspect_values,undefined,"profiles from before the decimal fix may hold 3775 for 3.775");
}
console.log(JSON.stringify({ok:true,numbers:"ambiguous separators per column; suspect values"}));
// postcodes a numeric export wrote as 9000.0 are still postcodes (Ghent school finder)
assert.equal(profileColumns("id;postcode\n1;9000.0\n2;9050.0\n3;9031.0\n").columns[1].key?.kind,"postcode");


// Explicit observation markers are different from empty CSV cells and
// legitimate categorical text. Keep physical completeness unchanged.
{
  const csv="ins_quartier;periode;valeur;category;value_status\n"+
    "009209400105;2013-2020;120000;non diffusé;non disponible\n"+
    "009209400205;2013-2020;non diffusé;120;1\n"+
    "009209400305;2013-2020;non disponible;retail;2\n"+
    "009209400405;2013-2020;0;non disponible;3\n"+
    "009209400505;2013-2020;;retail;4\n"+
    "009209400605;2013-2020;unknown;retail;5\n";
  const p=profileColumns(csv,{bytesRead:csv.length,totalBytes:csv.length});
  const cols=Object.fromEntries(p.columns.map(c=>[c.name,c]));
  assert.equal(p.semantic_profile_version,"1");
  assert.equal(cols.ins_quartier.role,"identifier");
  assert.equal(cols.valeur.filled_pct,83.3);
  assert.deepEqual(cols.valeur.observation_availability,{version:"1",rows_read:6,suppressed_rows:1,unavailable_rows:1,blank_rows:1,other_nonempty_rows:3,recognized_unavailable_pct:33.3,scope:"whole_file"});
  assert.equal(cols.category.observation_availability,undefined);
  assert.equal(cols.value_status.observation_availability,undefined);
  assert.deepEqual(cols.periode.reporting_intervals.labels,["2013-2020"]);
  assert.equal(cols.periode.observed_years,undefined);
  const card=buildCard({id:"test:semantic"},p);
  assert.equal(card.quality.observation_availability[0].column,"valeur");
  assert.equal(card.coverage.reporting_intervals[0].column,"periode");
  assert.equal(card.coverage.observed_years,undefined);
  assert.ok(!card.facts.some(f=>f.text.startsWith("'ins_quartier' ranges")));
  assert.ok(card.facts.some(f=>/1 suppressed and 1 unavailable/.test(f.text)));
  const streaming=createColumnProfiler(";");
  streaming.push(csv.slice(0,89));streaming.push(csv.slice(89));
  assert.deepEqual(streaming.finish({exact:true}).columns,p.columns);
  const old=buildCard({id:"test:old"},{...p,semantic_profile_version:undefined,columns:p.columns.map(({observation_availability,reporting_intervals,role,...c})=>c)});
  assert.equal(old.quality.observation_availability,undefined);
  assert.equal(old.coverage.reporting_intervals,undefined);
  assert.equal(old.semantic_profile_version,undefined);
  const unrelated=profileColumns("identifier;value\n2013-2020;1\n2014-2022;2\n",{bytesRead:39,totalBytes:39});
  assert.equal(unrelated.columns[0].reporting_intervals,undefined);
}
{
  const csv="jaar;jaar_maand;totaal;tegenrichting;label\n2025;2025-01;0;1;NaN\n2025;2025-02;NaN;NaN;unknown\n2025;2025-04;12;4;other\n";
  const profile=profileColumns(csv,{bytesRead:csv.length,totalBytes:csv.length});
  const cols=Object.fromEntries(profile.columns.map(c=>[c.name,c]));
  assert.equal(cols.totaal.observation_availability.unavailable_rows,1);
  assert.equal(cols.totaal.observation_availability.blank_rows,0);
  assert.equal(cols.tegenrichting.observation_availability.unavailable_rows,1);
  assert.equal(cols.label.observation_availability,undefined);
  assert.deepEqual(cols.jaar_maand.month_labels,["2025-01","2025-02","2025-04"]);
  const rec={title:"Criminaliteitscijfers per wijk per maand Gent (2025)"};
  const card=buildCard(rec,profile);
  assert.equal(card.coverage.monthly_label_coverage[0].title_year_month_labels_not_present.length,9);
  assert.ok(card.coverage.monthly_label_coverage[0].title_year_month_labels_not_present.includes("2025-03"));
  const partial=buildCard(rec,profileColumns(csv));
  assert.equal(partial.coverage.monthly_label_coverage[0].whole_file,false);
  assert.equal(partial.coverage.monthly_label_coverage[0].title_year_month_labels_not_present,undefined);
}
console.log(JSON.stringify({ok:true,semantic_profile:"suppressed/unavailable markers, identifier role, explicit interval labels"}));

{
  const csv="OP Uniek Nr Id;LNO Uniek Nr;Vestiging Uniek nr.;PC Postcode;Amount;Datum vandaag\n2000000045;0123456749;2000000045;0900;12.5;2026/12/07 04:14:17\n2000000099;0431667618;2000000099;9000;13.5;2026/12/07 05:14:17\n";
  const p=profileColumns(csv,{bytesRead:csv.length,totalBytes:csv.length});
  assert.deepEqual(p.columns.slice(0,4).map(c=>c.type),Array(4).fill("text"));
  assert.ok(p.columns.slice(0,4).every(c=>c.role==="identifier"&&c.min===undefined&&c.max===undefined));
  assert.equal(p.columns[4].type,"number");
  assert.equal(p.columns[5].to,"2026-12-07");
  assert.equal(buildCard({id:"test:export"},p).coverage.time,null);
  assert.ok(!buildCard({id:"test:export"},p).facts.some(f=>/Uniek Nr.*ranges/.test(f.text)));
}

// Explicit compound reporting years are not identifiers. Older verified
// whole-file profiles retain year bounds without inventing label membership.
{
  const {timeCoverage}=await import("./dataset-card.mjs");
  const csv="verbruiksjaar;waarde\n2018;2\n2025;3\n";
  const card=buildCard({id:"test:consumption"},profileColumns(csv,{bytesRead:csv.length,totalBytes:csv.length}));
  assert.deepEqual(card.coverage.time,{from:"2018",to:"2025",column:"verbruiksjaar"});
  assert.deepEqual(card.coverage.observed_years.years,[2018,2025]);
  const column={name:"verbruiksjaar",type:"integer",min:2018,max:2025,filled_pct:100};
  assert.deepEqual(timeCoverage({rows_exact:true,columns:[column]}),{from:"2018",to:"2025",column:"verbruiksjaar"});
  assert.equal(timeCoverage({rows_exact:false,columns:[column]}),null);
  assert.equal(timeCoverage({rows_exact:true,columns:[{...column,name:"postcode"}]}),null);
  assert.equal(timeCoverage({rows_exact:true,columns:[{...column,name:"bouwjaar"}]}),null);
}

// Inventory refresh fields are maintenance labels, never reporting periods.
{
  const {timeCoverage}=await import("./dataset-card.mjs");
  const {isRefreshDateColumn,semanticColumn}=await import("../public/column-semantics-v1.mjs");
  const csv="id;species;date_refreshed\nA;Platanus;2026-12-05\nB;Tilia;2026-12-09\n";
  const p=profileColumns(csv,{bytesRead:csv.length,totalBytes:csv.length});
  const card=buildCard({id:"test:tree-inventory"},p);
  assert.equal(card.coverage.time,null);
  assert.equal(card.coverage.observed_years,undefined);
  assert.equal(card.coverage.refresh_time?.column,"date_refreshed");
  assert.equal(card.coverage.refresh_time?.to,"2026-12-09");
  assert.equal(card.coverage.refresh_time?.role,"record_refresh_timestamp");
  assert.equal(isRefreshDateColumn("observation_date"),false);
  assert.equal(semanticColumn({name:"date_refreshed",type:"date"}).semantic_role,"record_refresh_timestamp");
  const mixed={rows_exact:true,columns:[{name:"date_refreshed",from:"2026-12-09",to:"2026-12-09",filled_pct:100},{name:"reporting_date",from:"2023-01-01",to:"2024-12-31",filled_pct:100}]};
  assert.equal(timeCoverage(mixed).column,"reporting_date");
}

// Source month precision must survive both card generation and freshness.
{
  const exact=csv=>profileColumns(csv,{bytesRead:csv.length,totalBytes:csv.length});
  const monthly=buildCard({id:"test:month",frequency:"MONTHLY"},exact("peildatum;value\n2026-09;1\n2026-11;2\n"),{now:"2026-12-08T00:00:00Z"});
  assert.deepEqual(monthly.coverage.time,{from:"2026-09",to:"2026-11",column:"peildatum"});
  assert.equal(monthly.freshness.latest_data_age_days,8);
  const mixed=buildCard({id:"test:mixed"},exact("reporting_date;value\n2026-09-17;1\n2026-11;2\n"));
  assert.deepEqual(mixed.coverage.time,{from:"2026-09",to:"2026-11",column:"reporting_date"});
  const registrations=buildCard({id:"test:register",frequency:"MONTHLY"},exact("jaartal_indienstname;vermogen_kva\n2000;7.4\n2020;22\n"),{now:"2026-12-08T00:00:00Z"});
  assert.equal(registrations.coverage.time,null);
  assert.deepEqual([registrations.coverage.event_time.from,registrations.coverage.event_time.to,registrations.coverage.event_time.role],["2000","2020","commissioning_event"]);
  assert.equal(registrations.coverage.observed_years,undefined);
  assert.equal(registrations.freshness.cadence_not_met,undefined,"commissioning dates do not establish refresh cadence");
  const storage=buildCard({id:"test:storage",frequency:"MONTHLY"},exact("maand_in_dienst;capaciteit_kwh\n2020-05;10\n2020-07;20\n"),{now:"2026-12-08T00:00:00Z"});
  assert.equal(storage.freshness.cadence_not_met,undefined);
  assert.equal(storage.coverage.time,null);
  assert.deepEqual([storage.coverage.event_time.from,storage.coverage.event_time.to],["2020-05","2020-07"]);
  assert.equal(monthly.coverage.time_role,"snapshot_reference");
  const both=buildCard({id:"test:both"},exact("commissioning_year;peildatum;capacity\n2000;2026-11;1\n2020;2026-11;2\n"));
  assert.equal(both.coverage.time.column,"peildatum");assert.equal(both.coverage.event_time.column,"commissioning_year");
  const legacy=buildCard({id:"test:legacy"}, {rows:2,rows_exact:true,column_count:1,columns:[{name:"jaartal_indienstname",type:"integer",min:2000,max:2026,filled_pct:100}]});
  assert.equal(legacy.coverage.time,null);
  assert.deepEqual([legacy.coverage.event_time.from,legacy.coverage.event_time.to],["2000","2026"]);
  assert.equal(legacy.coverage.observed_years,undefined,"bounds are not proof of every year label");
}

{
  const csv="ERK Begindatum;Datum vandaag;Amount\n2026-12-07;2026/12/07 04:14:17;12\n";
  const p=profileColumns(csv,{bytesRead:csv.length,totalBytes:csv.length});
  assert.equal(buildCard({id:"test:favv-validity"},p).coverage.time,null);
}

// Manufacture and inspection dates describe assets, not reporting periods.
{
  const csv="FID;fabricage_jaar;Opnamedatum;Wijzigingsdatum;datum_plaatsing\nA;2018;2025-10-10;2025-10-22;2019-01-08\n";
  const p=profileColumns(csv,{bytesRead:csv.length,totalBytes:csv.length});
  const c=buildCard({id:"test:asset-inventory",frequency:"DAILY"},p,{now:"2026-12-09"});
  assert.equal(c.coverage.time,null);
  assert.equal(c.freshness.cadence_not_met,undefined);
}


// High-cardinality keys, blanks, lexical leading zeros, geometry exclusion.
{
  const csv="geometry;gis_id;value\n"+Array.from({length:68240},(_,i)=>"POINT_"+i+";"+String(i).padStart(8,"0")+";"+(i%5)).join("\n")+"\n";
  const prof=profileColumns(csv,{bytesRead:csv.length,totalBytes:csv.length});
  assert.deepEqual(prof.grain.columns,["gis_id"]);
  assert.equal(prof.grain.unique,true);
  assert.equal(prof.grain.keys,68240);
  assert.equal(prof.grain.missing_key_rows,0);
  assert.equal(prof.grain.identifier_evidence,"complete_distinct_lexical_values");
  const dup=profileColumns("geometry;wijknr;value\np1;01;1\np2;01;2\np3;02;3\n");
  assert.notEqual(dup.grain?.unique,true,"geometry is not a record key");
  const blank=profileColumns("wijknr;value\n01;1\n;2\n02;3\n");
  assert.equal(blank.grain.unique,true);
  assert.equal(blank.grain.missing_key_rows,1);
  assert.equal(blank.grain.identifier_evidence,undefined);
  assert.equal(profileColumns("wijknr;value\n01;1\n1;2\n").grain.keys,2,"identifiers preserve lexical zeros");
}

{const csv="id,power\n"+Array.from({length:300},(_,i)=>i+",230").join("\n")+'\n301,"230;400"\n';
const p=profileColumns(csv,{bytesRead:csv.length,totalBytes:csv.length});const c=p.columns.find(x=>x.name==="power");
assert.equal(c.type,"string");assert.equal(c.multi_value.rows_observed,1);assert.equal(c.min,undefined);}
