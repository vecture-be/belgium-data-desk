import assert from "node:assert/strict";
import fs from "node:fs";
import {createHash} from "node:crypto";
import {gunzipSync} from "node:zlib";
import tool,{bankruptcyEvidence,decodeBankruptcyArea} from "../tools/bankruptcy-statistics.mjs";
const root=new URL("../public/structured-data/bankruptcy/",import.meta.url);
const read=name=>JSON.parse(fs.readFileSync(new URL(name,root),"utf8"));
const m=read("manifest.json"),lock=JSON.parse(fs.readFileSync(new URL("../research/bankruptcy/source-lock-v1.json",import.meta.url),"utf8"));
for(const k of Object.keys(lock))if(k!=="areas")assert.deepEqual(m[k],lock[k],k);
assert.equal(Object.keys(m.areas).length,lock.areas);
assert.equal(Object.keys(m.areas).length,621);
assert.equal(m.comparison.shared_keys,lock.facts);
assert.equal(m.comparison.xlsx_only,0);assert.equal(m.comparison.zip_only,0);assert.equal(m.comparison.different_measure_rows,0);
assert.equal(m.anchors.length,13);assert.ok(m.anchors.every(a=>a.matches));
const LAST=(+lock.last_month.slice(0,4)-2005)*12+ +lock.last_month.slice(5)-1;assert.equal(LAST,262);
const files=new Map(),levelCounts={},months=new Map(),allRows=[];
let count=0;
for(const [key,meta] of Object.entries(m.areas)){
  const [level,area]=key.split(":");
  assert.equal(meta.file,level+"-"+area.slice(0,2)+".json");
  if(!files.has(meta.file))files.set(meta.file,read(meta.file));
  const b64=files.get(meta.file)[area];
  const raw=gunzipSync(Buffer.from(b64,"base64"),{maxOutputLength:512*1024});
  assert.equal(raw.length,meta.raw_bytes);
  assert.equal(createHash("sha256").update(raw).digest("hex"),meta.sha256);
  const rows=JSON.parse(raw);
  assert.equal(rows.length,meta.rows);count+=rows.length;
  levelCounts[level]=(levelCounts[level]??0)+1;
  let previous=-1;
  for(const r of rows){
    assert.equal(r.length,7);assert.ok(r.every(v=>Number.isSafeInteger(v)&&v>=0));
    assert.ok(r[0]<=LAST&&r[1]<m.sectors.length&&r[2]>0);assert.equal(r[3]+r[4]+r[5],r[6]);
    const k=r[0]*m.sectors.length+r[1];assert.ok(k>previous);previous=k;
    const yr=2005+Math.floor(r[0]/12),mo=String(r[0]%12+1).padStart(2,"0");
    allRows.push([yr+"-"+mo,level,area,m.sectors[r[1]],...r.slice(2)]);
    if(level==="country"&&m.sectors[r[1]]==="ALL")months.set(yr+"-"+mo,r[2]);
  }
}
assert.deepEqual(levelCounts,{country:1,district:43,municipality:564,province:10,region:3});
assert.equal(count,lock.aggregate_keys);assert.equal(count,333212);assert.equal(months.size,LAST+1);
// Prove sparse municipality facts exhaust each published district ALL total;
// also reject orphan municipality contributions with no matching district.
const districtTotals=new Map(),municipalityTotals=new Map();
for(const [month,level,area,sector,count] of allRows){
 if(sector!=="ALL")continue;
 if(level==="district")districtTotals.set(month+":"+area,count);
 if(level==="municipality"){const key=month+":"+area.slice(0,2)+"000";municipalityTotals.set(key,(municipalityTotals.get(key)||0)+count);}
}
assert.ok(districtTotals.size>10000);
for(const [key,count] of districtTotals)assert.equal(municipalityTotals.get(key)||0,count,"district additivity "+key);
for(const [key,count] of municipalityTotals)assert.equal(districtTotals.get(key),count,"district coverage "+key);
for(const a of m.anchors)assert.equal(months.get(a.month),a.expected);
const official=JSON.parse(fs.readFileSync(new URL("../research/bankruptcy/official-regional-anchors-v1.json",import.meta.url),"utf8"));
assert.equal(official.months.length,13);assert.equal(official.months.at(-1),lock.last_month);
// the live smoke test reads its expected job losses from here
const nationalJobs=new Map(allRows.filter(r=>r[1]==="country"&&r[3]==="ALL").map(r=>[r[0],r[8]]));assert.equal(official.national_job_losses.values.length,13);
official.months.forEach((x,i)=>assert.equal(nationalJobs.get(x),official.national_job_losses.values[i],"job losses "+x));
const regionTotals=new Map(allRows.filter(r=>r[1]==="region"&&r[3]==="ALL").map(r=>[r[0]+":"+r[2],r[4]]));
for(const [area,series] of Object.entries(official.regions)){
  assert.equal(series.length,13);
  for(let i=0;i<series.length;i++)assert.equal(regionTotals.get(official.months[i]+":"+area),series[i],"regional official anchor "+area+" "+official.months[i]);
}

assert.deepEqual(fs.readdirSync(root).sort(),[...files.keys(),"manifest.json"].sort());
// Rebuild the exact original aggregate artifact, including ordering and full measures.
allRows.sort((a,b)=>{for(let i=0;i<4;i++){if(a[i]<b[i])return -1;if(a[i]>b[i])return 1}return 0});
const reconstructed=JSON.stringify({grain:["month","geography_level","area","nace_section"],measures:m.measures,rows:allRows})+"\n";
assert.equal(createHash("sha256").update(reconstructed).digest("hex"),lock.aggregate_sha256);
const places=JSON.parse(fs.readFileSync(new URL("../public/statbel/places-v1.json",import.meta.url),"utf8"));
const assets={json:async p=>{try{return p==="/statbel/places-v1.json"?places:read(p.split("/").at(-1))}catch{return null}}};
const run=args=>tool.run(null,args,{assets});
// Figures from be.STAT's two independent monthly views (counts and job losses), read 2026-12-23.
const oct=await run({month_from:"2026-10",month_to:"2026-10"});
assert.deepEqual(oct.rows,[{month:"2026-10",bankruptcies:1131,full_time_workers:1339,part_time_workers:630,estimated_salaried_employer_losses:867,workers_total:2836}]);
const nov=await run({month_from:"2026-11",month_to:"2026-11"});
assert.deepEqual(nov.rows,[{month:"2026-11",bankruptcies:1045,full_time_workers:1329,part_time_workers:613,estimated_salaried_employer_losses:844,workers_total:2786}]);
assert.equal((await run({month_from:"2026-09",month_to:"2026-09"})).publication_vintages[0].revision_from_initial,37);
assert.match(oct.methodology.note,/March 2025/);
assert.equal(oct.provenance.publisher,"Statbel");
assert.equal(oct.provenance.processed_by,"Belgium Data Desk");
assert.ok(!oct.provenance.citation.includes("Vecture"));
assert.equal(oct.provenance.inspected_on,m.inspected_on);
assert.match(oct.provenance.retrieved_on,/^\d{4}-\d{2}-\d{2}$/);
assert.match(oct.key_facts.at(-1),/not a live publisher-file query/);
assert.match(oct.key_facts[0],/^2026-10: 1,131 bankruptcies and 2,836 associated job losses/);
assert.match(oct.methodology.legacy_alias.self_employed_workers,/do not add twice/);
assert.equal(Object.hasOwn(oct.rows[0],"self_employed_workers"),false);
assert.equal((await run({})).rows.length,LAST+1);
// a name does what its code does, says which area it was read as, and is never swapped for another level
const same=async(x,y)=>assert.deepEqual((await run(x)).rows,(await run(y)).rows);
await same({area:"Gent",month_from:"2026-01"},{geography_level:"municipality",area:"44021",month_from:"2026-01"});
await same({geography_level:"province",area:"Liège",month_from:"2026-01"},{geography_level:"province",area:"60000",month_from:"2026-01"});
await same({geography_level:"region",area:"Vlaanderen",nace_section:"I"},{geography_level:"region",area:"02000",nace_section:"I"});
await same({area:"arrondissement Leuven"},{geography_level:"district",area:"24000"});await same({area:"44000"},{geography_level:"district",area:"44000"});await same({area:"België"},{});
assert.match((await run({area:"Gent",nace_section:"I"})).key_facts[0],/^2026-11 in Gent \/ Gand, accommodation and food service: /);assert.equal((await run({area:"44000"})).area_name,"Ghent district");
for(const [args,why] of [[{geography_level:"province",area:"Gent"},/is a municipality, not a province/],[{geography_level:"district",area:"Aalter"},/No arrondissement/],[{geography_level:"municipality",area:"Wondelgem"},/part of Gent/],[{geography_level:"municipality",area:"Vlaanderen"},/not a municipality/],[{area:"Atlantis"},/Unknown place/],[{geography_level:"district"},/Give area/],[{geography_level:"planet",area:"44021"},/geography_level must be/]]){const r=await run(args);assert.match(r.error,why);assert.equal(r.rows,undefined)}
const herstappe=await run({geography_level:"municipality",area:"73028",month_from:"2026-09",month_to:"2026-10"});
assert.equal(herstappe.coverage_status,"valid_current_municipality_without_source_facts");
assert.deepEqual(herstappe.rows,[]);
assert.deepEqual(herstappe.missing_months,["2026-09","2026-10"]);assert.deepEqual(herstappe.implied_zero_months,["2026-09","2026-10"]);
assert.equal(herstappe.current_municipality.name_nl,"Herstappe");
assert.equal(herstappe.provenance.area_sha256,undefined);
assert.ok((await run({geography_level:"municipality",area:"99999"})).error);


// A partially covered request retains the observed intersection and identifies
// out-of-snapshot months separately from unpublished combinations.
const partial=await run({month_from:"2026-01",month_to:"2026-12"});
assert.equal(partial.rows.length,11);
assert.equal(partial.partial_success,true);
assert.deepEqual(partial.outside_snapshot_months,["2026-12"]);
assert.deepEqual(partial.missing_months,["2026-12"]);
assert.deepEqual(partial.missing_within_snapshot,[]);
assert.deepEqual(partial.observation_coverage,{requested_months:12,observed_months:11,missing_within_snapshot:0,outside_snapshot:1,complete:false,snapshot_from:"2005-01",snapshot_to:"2026-11"});
assert.deepEqual(partial.rows.at(-1),nov.rows[0]);
assert.deepEqual(partial.methodology.canonical_job_loss_components,["full_time_workers","part_time_workers","estimated_salaried_employer_losses"]);
assert.equal(partial.methodology.alias_fields.self_employed_workers,"estimated_salaried_employer_losses");
for(const row of partial.rows)assert.equal(row.workers_total,partial.methodology.canonical_job_loss_components.reduce((sum,key)=>sum+row[key],0));
const early=await run({month_from:"2004-11",month_to:"2005-02"});
assert.deepEqual(early.outside_snapshot_months,["2004-11","2004-12"]);
assert.deepEqual(early.rows.map(r=>r.month),["2005-01","2005-02"]);
const late=await run({month_from:"2026-12",month_to:"2027-01"});
assert.match(late.error,/do not intersect/);
assert.match((await run({month_from:"1900-01",month_to:"2026-12"})).error,/at most 600 months/);
const local={geography_level:"municipality",area:"44021",nace_section:"I",month_from:"2026-01",month_to:"2026-10"};
const gent=await run(local);assert.equal(gent.coverage_status,"observations_available");assert.equal(gent.current_municipality.name_nl,"Gent");assert.equal(gent.rows.length,9);assert.deepEqual(gent.missing_months,["2026-08"]);assert.equal(gent.rows.at(-1).bankruptcies,2);
 const gentPartial=await run({...local,month_to:"2026-12"});
 assert.deepEqual(gentPartial.missing_months,["2026-08","2026-12"]);
 assert.deepEqual(gentPartial.missing_within_snapshot,["2026-08"]);
 assert.deepEqual(gentPartial.outside_snapshot_months,["2026-12"]);
assert.equal((await run({...local,geography_level:"district",area:"44000",month_from:"2026-10"})).rows[0].bankruptcies,8);
assert.equal((await run({...local,geography_level:"region",area:"02000",nace_section:"ALL",month_from:"2026-10"})).rows[0].bankruptcies,662);
for(const args of [{...local,area:"44000"},{...local,area:"../xx"},{...local,nace_section:"Z"},{...local,month_from:"2026-12",month_to:"2026-12"},{...local,month_from:"2026-1"},{...local,month_from:"2026-10",month_to:"2026-09"}])assert.ok((await run(args)).error);
const meta=m.areas["country:01000"],payload=files.get(meta.file)["01000"];
await assert.rejects(decodeBankruptcyArea(payload,{...meta,sha256:"0".repeat(64)},LAST),/integrity/);
await assert.rejects(decodeBankruptcyArea(payload,{...meta,raw_bytes:2},LAST),/size/);
await assert.rejects(decodeBankruptcyArea("x".repeat(150000),meta,LAST),/bounds/);
const ev=await bankruptcyEvidence(assets,"national:NodeID4027");assert.equal(ev.source_facts,lock.facts);assert.equal(ev.geography_identifiers,621);
console.log("Bankruptcy snapshot: every aggregate reconstructed byte-for-byte; 621 geography IDs, 333212 aggregates, 52 independent national/regional anchors, strict input and decompression bounds.");
