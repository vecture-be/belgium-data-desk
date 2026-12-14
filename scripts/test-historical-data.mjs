import assert from "node:assert/strict";
import fs from "node:fs";
import {queryHistorical,asCsv} from "../public/historical-data/query-v1.mjs";
const data=JSON.parse(fs.readFileSync(new URL("../public/historical-data/observations-v1.json",import.meta.url),"utf8"));
const count=d=>data.rows.filter(r=>r.dataset===d).length;
assert.equal(count("inland_navigation")+count("television_registrations"),78);
const handChecked=data.rows.filter(r=>r.dataset==="property_sales"&&r.method!=="automatic");
const automatic=data.rows.filter(r=>r.method==="automatic");
assert.equal(handChecked.length,380);
assert.equal(automatic.length,494);
for(const r of automatic){assert.ok(r.agreeing_pdfs>=2);assert.ok(["commercial_buildings","industrial_buildings","industrial_land","farmland","pasture"].includes(r.scope))}
assert.equal(new Set(data.rows.map(r=>[r.dataset,r.year,r.scope,r.metric].join(":"))).size,data.rows.length);
for(const row of data.rows){
  // Counts and money totals are integers; euro per m² is printed with two decimals.
  assert.ok(Number.isFinite(row.value)&&row.value>=0&&Math.abs(Math.round(row.value*100)-row.value*100)<1e-6);
  if(!row.metric.endsWith("_per_m2"))assert.ok(Number.isSafeInteger(row.value),row.metric);
  assert.ok(data.datasets[row.dataset].scopes.includes(row.scope));
  assert.ok(Object.hasOwn(data.datasets[row.dataset].metrics,row.metric));
  const source=data.sources[row.source];
  assert.ok(source.url.startsWith("https://doc.statbel.fgov.be/publications/"));
  assert.match(source.sha256,/^[a-f0-9]{64}$/);
  assert.ok(source.page>=1&&source.edition>=row.year);
  if(row.dataset==="property_sales"){
    // One currency per period, as printed: francs to 1998, euro from 1999.
    const money=row.metric!=="sales"&&row.metric!=="area_are";
    assert.equal(/_bef/.test(row.metric),money&&row.year<=1998);
    assert.equal(/_eur/.test(row.metric),money&&row.year>=1999);
    for(const e of row.corroborated_by)assert.ok(Number(e)>source.edition&&Number(e)>=row.year);
  }
}
const result=queryHistorical(data,{dataset:"inland_navigation",year_from:2006,year_to:2006,scope:"total",metric:"goods_1000_t"});
assert.equal(result.rows.length,1);assert.equal(result.rows[0].value,166447);
assert.equal(result.sources[result.rows[0].source].page,10);
assert.match(asCsv(result),/166447/);assert.match(asCsv(result),/source_sha256/);
assert.equal(queryHistorical(data,{dataset:"television_registrations",year_from:1987,year_to:1987}).rows.length,0);
assert.ok(queryHistorical(data,{dataset:"__proto__"}).error);
assert.ok(queryHistorical(data,{dataset:"inland_navigation",scope:"belgium"}).error);
assert.ok(queryHistorical(data,{dataset:"inland_navigation",year_from:2000,year_to:1999}).error);
assert.equal(queryHistorical(data,{dataset:"inland_navigation",year_from:2001,year_to:2001}).rows.length,0);
assert.equal(queryHistorical(data,{dataset:"television_registrations",year_from:1977,year_to:1977}).rows[0].value,2811169);

// Property sales: values as printed, checked across editions and currencies.
const prop=a=>queryHistorical(data,{dataset:"property_sales",...a}).rows;
for(const [scope,label] of [["building_land","building land"],["industrial_land","industrial land"],["farmland","farmland"],["pasture","pasture"]]){
  const result=queryHistorical(data,{dataset:"property_sales",scope,year_from:1998,year_to:1999});
  for(const metric of ["area_are","average_price_bef_per_m2","average_price_eur_per_m2"]){
    const rows=result.rows.filter(r=>r.metric===metric);assert.ok(rows.length,scope+" "+metric);
    assert.ok(rows.every(r=>r.unit.includes("of "+label)),scope+" unit");
  }
  assert.ok(asCsv(result).includes("are (100 m²) of "+label+" sold"));
}
const h75=prop({scope:"houses",metric:"average_price_1000_bef",year_from:1975,year_to:1975})[0];
assert.equal(h75.value,758);assert.deepEqual(h75.corroborated_by,["1988","1995","1998","2001","2004"]); // last two in euro, after conversion
assert.equal(prop({scope:"houses",metric:"average_price_eur",year_from:2004,year_to:2004})[0].value,101300);
assert.equal(prop({scope:"building_land",metric:"average_price_eur_per_m2",year_from:2004,year_to:2004})[0].value,62.94);
// The 1988 edition misprints the 1988 house average (1,445 = 1987); the 1995 edition's consistent value is used.
const h88=prop({scope:"houses",metric:"average_price_1000_bef",year_from:1988,year_to:1988})[0];
assert.equal(h88.value,1538);assert.equal(data.sources[h88.source].edition,1995);
// Rows whose printed average contradicts printed totals are withheld, not repaired.
assert.equal(prop({scope:"houses",year_from:1992,year_to:1992}).length,0);
assert.equal(prop({scope:"houses",year_from:1989,year_to:1989}).length,0);
assert.equal(prop({scope:"building_land",year_from:1986,year_to:1986}).length,0);
assert.equal(prop({scope:"apartments",metric:"sales"}).length,30);
assert.ok(queryHistorical(data,{dataset:"property_sales",scope:"total"}).error);
assert.match(asCsv(queryHistorical(data,{dataset:"property_sales",scope:"villas",year_from:1996,year_to:1996})),/corroborating_editions[\s\S]*2001/);
console.log(`Historical query tests passed: ${data.rows.length} unique source-linked observations (380 hand-checked + ${automatic.length} automatic property sales), missing values not invented, CSV provenance retained`);

// Regional property sales: separate file, merged on demand.
import {mergeData,EXTRA_FILES} from "../public/historical-data/query-v1.mjs";
const regional=JSON.parse(fs.readFileSync(new URL("../public/historical-data/"+EXTRA_FILES.property_sales_regional,import.meta.url),"utf8"));
const all=mergeData(data,regional);
const reg=regional.rows;
const regionalQuery=queryHistorical(all,{dataset:"property_sales_regional",scope:"houses",area:"63000",metric:"sales",year_from:1995,year_to:1995});
assert.equal(regionalQuery.version,regional.version);
for(const field of ["review_note","rights_note","attribution","licence","licence_evidence","status"]){
  assert.equal(regionalQuery[field],regional[field],field+" must refer to the queried dataset");
  assert.equal(queryHistorical(all,{dataset:"property_sales"})[field],data.dataset_metadata.property_sales[field],"national "+field);
}
assert.match(regionalQuery.review_note,/OCR without hand transcription/);
const nationalQuery=queryHistorical(all,{dataset:"property_sales",scope:"pasture",year_from:1998,year_to:1999});
assert.match(nationalQuery.review_note,/automatic extraction without hand transcription/);
assert.match(nationalQuery.review_note,/No independent human review/);
assert.match(nationalQuery.notes.join(" "),/cross-currency checks apply where both/);
assert.ok(nationalQuery.rows.every(r=>r.method==="automatic"&&r.agreeing_pdfs>=2));
assert.doesNotMatch(nationalQuery.rights_note,/four PDFs/);
for(const dataset of ["inland_navigation","television_registrations"]){
  const r=queryHistorical(all,{dataset});
  assert.equal(r.review_note,data.dataset_metadata[dataset].review_note);
  assert.match(r.review_note,/OCR-only values are excluded/);
}

assert.match(asCsv(regionalQuery),/Values extracted automatically from historical publications/);
assert.doesNotMatch(asCsv(regionalQuery),/Vecture BV/);
assert.doesNotMatch(asCsv(nationalQuery),/Vecture BV/);
assert.throws(()=>mergeData(data,{...regional,sources:{...regional.sources,[Object.keys(data.sources)[0]]:{url:"different"}}}),/Conflicting historical source/);
assert.throws(()=>mergeData(data,data),/Duplicate historical dataset/);

assert.equal(reg.length,1901);
const ds=regional.datasets.property_sales_regional;
for(const r of reg){
  assert.ok(Number.isSafeInteger(r.value)&&r.value>=0);
  assert.ok(Object.hasOwn(ds.areas,r.area),r.area);
  assert.ok(["agreed","checked"].includes(r.check));
  assert.match(regional.sources[r.source].sha256,/^[a-f0-9]{64}$/);
}
// Spot values read off the 1995 scans by hand (tables 1 + 3, pages 16 and 26).
const one=(area,metric)=>queryHistorical(all,{dataset:"property_sales_regional",scope:"houses",area,metric,year_from:1995,year_to:1995}).rows[0].value;
assert.equal(one("44000","sales"),3813);assert.equal(one("44000","proceeds_1000_bef"),9048822);
assert.equal(one("41000","sales"),1843);assert.equal(one("40000","proceeds_1000_bef"),23582717);
 // Independent Statbel structured-district check exposed a key transposition;
 // sum checks alone cannot detect swapped units in the same province.
 assert.equal(ds.areas["63000"].name_fr,"Arrondissement Verviers");
 assert.equal(ds.areas["64000"].name_fr,"Arrondissement Waremme");
 assert.equal(one("63000","sales"),1462);
 assert.equal(one("64000","sales"),539);
 assert.equal(one("63000","proceeds_1000_bef"),3576643);
 assert.equal(one("64000","proceeds_1000_bef"),1266687);

// Arrondissements add up to their province in the released data where all are present (counts exact).
const sales=queryHistorical(all,{dataset:"property_sales_regional",scope:"houses",metric:"sales",year_from:1996,year_to:1996}).rows;
const v=Object.fromEntries(sales.map(r=>[r.area,r.value]));
assert.equal(["41000","42000","43000","44000","45000","46000"].reduce((s,a)=>s+v[a],0),v["40000"]);
assert.ok(queryHistorical(all,{dataset:"property_sales_regional",area:"99999"}).error);
assert.ok(queryHistorical(data,{dataset:"property_sales",area:"44000"}).error);
console.log(`Regional property sales: ${reg.length} values, ${Object.keys(ds.areas).length} areas, sums and hand spot checks hold`);

 // Coverage reflects the preview and explicitly distinguishes withheld observations.
 const tv=queryHistorical(data,{dataset:"television_registrations",year_from:1970,year_to:1990});
 assert.deepEqual(tv.coverage.available_years,Array.from({length:14},(_,i)=>1973+i));
 assert.deepEqual(tv.coverage.missing_years,[1970,1971,1972,1987,1988,1989,1990]);
 assert.deepEqual(tv.coverage.series[0].missing_ranges,[
   {year_from:1970,year_to:1972,status:"outside_preview"},
   {year_from:1987,year_to:1987,status:"withheld_source_disagreement"},
   {year_from:1988,year_to:1990,status:"outside_preview"}
 ]);
 const bef=queryHistorical(data,{dataset:"property_sales",scope:"apartments",metric:"average_price_1000_bef",year_from:1997,year_to:2000});
 assert.deepEqual(bef.coverage.series[0].missing_ranges,[{year_from:1999,year_to:2000,status:"currency_not_applicable"}]);
 assert.deepEqual(bef.coverage.available_years,[1997,1998]);
 const withheld=queryHistorical(data,{dataset:"property_sales",scope:"houses",metric:"sales",year_from:1989,year_to:1989});
 assert.equal(withheld.coverage.series[0].missing_ranges[0].status,"withheld_source_disagreement");
 const gap=queryHistorical(data,{dataset:"inland_navigation",year_from:2001,year_to:2001,scope:"total",metric:"goods_1000_t"});
 assert.equal(gap.coverage.series[0].missing_ranges[0].status,"no_verified_observation");
 assert.equal(gap.coverage.year_presence_complete,false);
 assert.equal(queryHistorical(data,{dataset:"television_registrations"}).coverage.year_from,1973);
 assert.equal(queryHistorical(data,{dataset:"television_registrations",year_from:1990}).coverage.year_to,1990);
 assert.equal(queryHistorical(all,{dataset:"property_sales_regional",scope:"houses",area:"63000",metric:"sales",year_from:1995,year_to:1995}).coverage.area,"63000");
 assert.equal(queryHistorical(data,{dataset:"property_sales",scope:"houses",metric:"area_are",year_from:1995,year_to:1995}).coverage.series[0].missing_ranges[0].status,"series_not_established");
 console.log("Historical coverage: missing years, withheld values, currencies and regional filters checked");

 // Recover and audit formerly unchecked regional transaction counts. The
 // exact bytes are locked to the original Dec 1 artifact-derived output.
 import {createHash} from "node:crypto";
 import historicalTool from "../tools/historical-statistics.mjs";
 import {compareRecoveredReadings,regionalCountEvidence} from "../lib/regional-count-evidence.mjs";
 const evidenceBytes=fs.readFileSync(new URL("../public/historical-data/regional-count-evidence-v1.json",import.meta.url));
 assert.equal(createHash("sha256").update(evidenceBytes).digest("hex"),"ee5771bc717c7051cdc2f56bdebdbfad0552bd55aafdf6a41e2a5e7c8d55048f");
 const evidence=JSON.parse(evidenceBytes);
 assert.equal(evidence.rows.length,252);
 const pubRoot=new URL("../public/",import.meta.url);
 const assets={json:async p=>{try{return JSON.parse(fs.readFileSync(new URL(p.replace(/^\//,""),pubRoot),"utf8"))}catch{return null}}};
 const officialManifestBytes=fs.readFileSync(new URL("structured-data/property-counts/manifest.json",pubRoot));
 assert.equal(createHash("sha256").update(officialManifestBytes).digest("hex"),evidence.structured_manifest_sha256);
 const officialManifest=JSON.parse(officialManifestBytes),districts=officialManifest.datasets["national:NodeID674"].areas;
 const releasedKeys=new Set(reg.filter(r=>r.metric==="sales").map(r=>[r.area,r.year,r.scope].join(":")));
 const candidates=JSON.parse(fs.readFileSync(new URL("../research/pdf-pilots/property-sales-regional/regional-candidates.json",import.meta.url)));
 const candidateKeys=new Set(candidates.filter(r=>r.status==="unchecked"&&r.unit[0]==="arrondissement").map(r=>[String(r.unit[1])+"000",r.year,r.category].join(":")));
 const groups=new Map(),seen=new Set(),audit={};
 for(const [a,year,s,readings] of evidence.rows){
   const area=String(a)+"000",scope=evidence.scopes[s],key=[area,year,scope].join(":");
   assert.ok(districts[area]&&candidateKeys.has(key)&&!releasedKeys.has(key),key);
   assert.ok(!seen.has(key));seen.add(key);
   const ids=new Set();
   for(const [id,count] of readings){
     const src=evidence.sources[id];assert.match(src.sha256,/^[a-f0-9]{64}$/);assert.match(src.url,/^https:\/\/doc\.statbel\.fgov\.be\/publications\/S440\.A1\//);
     assert.ok(src.edition>=year&&src.pages.every(p=>Number.isSafeInteger(p)&&p>0));assert.ok(!ids.has(src.sha256));ids.add(src.sha256);
     assert.ok(count===null||Number.isSafeInteger(count)&&count>=0);
   }
   const group=area+":"+scope;if(!groups.has(group))groups.set(group,[]);groups.get(group).push(year);
 }
 for(const [group,years] of groups){
   const [area,scope]=group.split(":");const s=await assets.json("/structured-data/property-counts/"+area+".json"),series=s.counts[scope];
   const structuredRows=years.map(year=>{const i=(year-officialManifest.first_year)*officialManifest.periods.length;const x=series.xlsx[i];return {year,xlsx:x,zip:Object.hasOwn(series.zip_overrides,i)?series.zip_overrides[i]:x};});
   const result=await regionalCountEvidence(assets,{area,scope,yearFrom:Math.min(...years),yearTo:Math.max(...years),structuredVersion:officialManifest.version,structuredRows,publishedRows:[]});
   assert.equal(result.rows.length,years.length);
   for(const row of result.rows){assert.equal(row.release_status,"withheld_from_pdf_preview");const status=row.status==="match_both_language_editions"?"match_two_pdf":row.status;audit[status]=(audit[status]||0)+1;}
 }
 assert.deepEqual(audit,evidence.audit);
 assert.equal(compareRecoveredReadings([100,101],100,100),"ocr_disagrees");
 assert.equal(compareRecoveredReadings([null],100,100),"no_numeric_reading");
 assert.equal(compareRecoveredReadings([100],100,null),"structured_missing_or_disagree");
 const gentEvidence=await historicalTool.run(null,{dataset:"property_sales_regional",scope:"houses",metric:"sales",area:"44000",year_from:1983,year_to:2000},{assets});
 assert.equal(gentEvidence.rows.length,3,"reconciliation must never substitute unreleased OCR into the PDF rows");
 const gent83=gentEvidence.reconciliation.recovered_pdf_count_evidence.rows.find(r=>r.year===1983);
 assert.equal(gent83.status,"match_one_pdf");assert.equal(gent83.structured_xlsx,2711);assert.equal(gent83.readings[0].pdf_reading,2711);
 assert.equal(gentEvidence.reconciliation.recovered_pdf_count_evidence.rows.find(r=>r.year===1998).status,"no_numeric_reading");
 assert.ok(gentEvidence.reconciliation.structured_provenance.distributions.xlsx);
 const antwerpEvidence=await historicalTool.run(null,{dataset:"property_sales_regional",scope:"apartments",metric:"sales",area:"11000",year_from:1983,year_to:1983},{assets});
 assert.equal(antwerpEvidence.reconciliation.recovered_pdf_count_evidence.rows[0].status,"match_both_language_editions");
 assert.equal(antwerpEvidence.rows.length,0);
 console.log("Recovered regional count evidence: 252 original withheld candidates, 202 matches, 6 conflicts and 44 unreadable; PDF release unchanged.");

 // The original audit artifact is now retained independently of Actions retention.
 const {gunzipSync}=await import("node:zlib");
 const archived=gunzipSync(fs.readFileSync(new URL("../research/pdf-pilots/property-sales-regional/archive/regional-readings-2026-12-01.json.gz",import.meta.url)));
 assert.equal(createHash("sha256").update(archived).digest("hex"),evidence.readings_sha256);
 assert.equal(JSON.parse(archived).length,2161);
 const offsetAudit=JSON.parse(fs.readFileSync(new URL("../research/pdf-pilots/property-sales-regional/archive/reading-offset-audit-v1.json",import.meta.url)));
 assert.equal(offsetAudit.raw_sha256,evidence.readings_sha256);
 assert.equal(offsetAudit.comparable_readings,1493);
 assert.equal(offsetAudit.component_traces.length,12);
 const nonVilla=offsetAudit.plus_five.filter(r=>r.scope!=="villas");
 assert.equal(nonVilla.length,7);
 for(const r of nonVilla){
   const t=offsetAudit.component_traces.find(t=>t.area===r.area&&t.year===r.year&&t.scope===r.scope&&t.pdf===r.pdf);
   assert.equal(t.sum,r.reading);
   assert.equal(t.sha256,r.sha256);
   assert.equal(t.parts.reduce((n,p)=>n+p.sales,0),r.reading);
 }
 console.log("Archived raw OCR hash and seven non-villa component traces verified.");

 // Edition adjudication: all rejected readings remained unpublished.
 const decisions=offsetAudit.interpretation.cases;
 assert.equal(decisions.length,7);
 assert.ok(nonVilla.every(r=>r.checked===false));
 assert.ok(decisions.every(r=>r.original_reading_released===false));
 const resolved=decisions.filter(r=>r.decision==="resolved_by_passing_language_edition");
 assert.equal(resolved.length,3);
 assert.deepEqual(resolved.map(r=>r.selected_count).sort((a,b)=>a-b),[81,145,226]);
 for(const r of resolved){
   const t=offsetAudit.component_traces.find(t=>t.area===r.area&&t.year===r.year&&t.scope===r.scope&&t.pdf===r.selected_pdf);
   assert.ok(t.parts.every(p=>p.hierarchy_pass===true));
   assert.equal(t.sum,r.selected_count);
   const rejected=offsetAudit.component_traces.find(t=>t.area===r.area&&t.year===r.year&&t.scope===r.scope&&t.pdf===r.rejected_pdf);
   assert.deepEqual(t.parts[1].cells,rejected.parts[1].cells);
 }
 const unresolved=decisions.filter(r=>r.decision==="unresolved_visual_review");
 assert.equal(unresolved.length,4);
 assert.ok(unresolved.every(r=>!Object.hasOwn(r,"selected_count")));
 assert.equal(offsetAudit.by_scope.villas.checked_mismatches,71);
 assert.equal(offsetAudit.by_scope.houses.checked_mismatches,2);
