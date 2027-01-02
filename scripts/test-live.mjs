import { pointScopeLabel } from "../lib/tool-kit.mjs";
// Offline tests for belgian_statistics, air_quality and flood_risk (statbel.mjs, air.mjs, flood.mjs, place.mjs). Statistics run on the
// committed Statbel tables; upstream services are faked with answers shaped like the real ones (scripts/live-dov.mjs checks the real ones).
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";
import { lambert72ToWgs84, makeDovClient, splitAddress, wgs84ToLambert72 } from "../dov.mjs";
import { belgianStatistics, municipalitySummary, unzipFirst, parseCpi, parseLabour } from "../statbel.mjs";
import { airQuality, blackCarbonConsistency } from "../air.mjs";
import { floodRisk, interpretFloodIdentify } from "../flood.mjs";
import { realEstatePrices } from "../realestate.mjs";

const pub=path.join(path.dirname(fileURLToPath(import.meta.url)),"..","public");
const assets={json:async p=>{try{return JSON.parse(fs.readFileSync(path.join(pub,p),"utf8"))}catch{return null}}};

// ---------- coordinates and addresses ----------
const [x,y]=wgs84ToLambert72(50.6448139,5.5743764),[la,lo]=lambert72ToWgs84(x,y);
// within 1.5 m of BeSt's own Lambert 72 position (BeSt's transformation differs from the 7-parameter Helmert by under a metre in
// Wallonia; the Flemish geolocation service agrees with ours to the centimetre, see test-dov.mjs)
assert.ok(Math.abs(x-235267.50)<1.5&&Math.abs(y-148934.59)<1.5,"Liège matches BeSt's Lambert 72 position");
assert.ok(Math.abs(la-50.6448139)<1e-6&&Math.abs(lo-5.5743764)<1e-6,"round trip");
assert.deepEqual(splitAddress("Place Saint-Lambert 1, 4000 Liège"),{street:"Place Saint-Lambert",number:"1",postcode:"4000",municipality:"Liège"});
assert.deepEqual(splitAddress("Rue de Fer 12b, Namur"),{street:"Rue de Fer",number:"12b",postcode:null,municipality:"Namur"});
assert.equal(splitAddress("Leuven"),null);

// ---------- the Statbel tables themselves ----------
const T=await assets.json("/statbel/totals-v1.json"),P=await assets.json("/statbel/places-v1.json");
assert.equal(Object.keys(P.places).length,565,"565 municipalities since 1 January 2025");
for(const yr of T.BE.pop.map(r=>r[0]))assert.equal(["02000","03000","04000"].reduce((s,k)=>s+T[k].pop.find(r=>r[0]===yr)[1],0),T.BE.pop.find(r=>r[0]===yr)[1],"regions add up in "+yr);
assert.equal(T.BE.pop.find(r=>r[0]===2026)[1],11867634,"Belgium on 1 January 2026, as on be.STAT");
assert.equal(T.BE.income.find(r=>r[0]===2023)[1],6846186,"declarations 2023, as on be.STAT");

// ---------- belgian_statistics ----------
const S=a=>belgianStatistics(makeDovClient({fetchImpl:async()=>new Response("",{status:599})}),a,{assets});
const leuven=await S({places:["Leuven"]});
assert.deepEqual(leuven.places.map(p=>p.place.split(" / ")[0]),["Leuven","Provincie Vlaams-Brabant","Vlaams Gewest","Belgium"],"a municipality comes with its context");
assert.equal(leuven.places[0].nis_code,"24062");assert.equal(leuven.places[0].pop.reference_date,"2026-01-01");
assert.match(leuven.key_facts[0],/^Leuven \/ Louvain: 105,357 inhabitants on 2026-01-01/);
assert.match(leuven.provenance.citation,/^Statbel, .* CC BY 4\.0; reviewed snapshot built \d{4}-\d{2}-\d{2}, retrieved from Belgium Data Desk \d{4}-\d{2}-\d{2}\.$/);
assert.equal(leuven.provenance.read_mode,"reviewed_snapshot");
assert.equal(leuven.provenance.publisher,"Statbel");
assert.equal(leuven.provenance.processed_by,"Belgium Data Desk");
assert.match(leuven.provenance.retrieval_note,/not a new publisher download/);
// pre-merger names, both languages, NIS codes, dedup, the City vs the Region of Brussels, province vs namesake municipality
const m=await S({places:["Melle"],topic:"population",with_context:false});assert.equal(m.places[0].nis_code,"44088");assert.match(m.places[0].note,/Melle merged into this municipality on 1 January 2025/);
assert.equal((await S({places:["Liège","Luik","62063"],topic:"population",with_context:false})).places.length,1);
{
  const aliases=await S({places:["Liège","Luik","62063"],topic:"population",with_context:false});
  assert.deepEqual(aliases.requested_places.map(r=>[r.requested,r.nis_code,r.result_index,r.deduplicated]),[["Liège","62063",0,false],["Luik","62063",0,true],["62063","62063",0,true]]);
  assert.equal(aliases.places[0].role,"requested");
  assert.match(aliases.key_facts.join(" "),/shown only once/);
  const former=await S({places:["Merelbeke-Melle","Melle","Merelbeke"],topic:"population",year:2024});
  assert.deepEqual(former.requested_places.map(r=>r.requested),["Merelbeke-Melle","Melle","Merelbeke"]);
  assert.ok(former.requested_places.every(r=>r.nis_code==="44088"&&r.result_index===0));
  assert.equal(former.requested_places[1].merged_from,"Melle");
  assert.equal(former.requested_places[2].merged_from,"Merelbeke");
  assert.equal(former.requested_places[1].merger_date,"2025-01-01");
  assert.equal(former.places[0].pop.population,37210);
  assert.deepEqual(former.places.map(r=>r.role),["requested","context","context","context"]);
  assert.match(former.key_facts.join(" "),/separate historical constituent figures are not returned/);
  const noContext=await S({places:["Melle","Merelbeke"],topic:"population",year:2024,with_context:false});
  assert.equal(noContext.places.length,1);
  assert.equal(noContext.requested_places.length,2);
  const distinct=await S({places:["Brussels","City of Brussels"],topic:"population"});
  assert.deepEqual(distinct.requested_places.map(r=>[r.nis_code,r.result_index,r.deduplicated]),[["04000",0,false],["21004",1,false]]);
  assert.deepEqual(distinct.places.map(r=>r.role),["requested","requested"]);
  assert.deepEqual((await S({places:["Belgium"],topic:"population"})).requested_places.map(r=>r.nis_code),["01000"]);
}
assert.equal((await S({places:["Brussels"],topic:"population",with_context:false})).places[0].type,"region");
assert.equal((await S({places:["City of Brussels"],topic:"population",with_context:false})).places[0].nis_code,"21004");
const lim=await S({places:["Limburg"],topic:"population",with_context:false});assert.equal(lim.places[0].type,"province");assert.match(lim.places[0].note,/NIS 63046/);
assert.equal((await S({places:["gemeente Limburg"],topic:"population",with_context:false})).places[0].nis_code,"63046");
assert.equal((await S({places:["Antwerpen"],topic:"population",with_context:false})).places[0].type,"municipality");
// a merged municipality's history is the sum of its parts (Merelbeke 25,229 + Melle 11,981 on 1 January 2024)
assert.deepEqual(m.places[0].pop.series.find(r=>r[0]===2024),[2024,37210]);
// rankings: income per inhabitant in the province of Limburg (Hasselt includes Kortessem, merged in 2025)
const rk=await S({rank_by:"income_per_inhabitant",within:"Limburg",limit:3});
assert.equal(rk.within,"Provincie Limburg / Province de Limbourg");assert.equal(rk.municipalities_compared,Object.values(P.places).filter(p=>p.prov==="70000").length);
assert.ok(rk.results[0].value>=rk.results[1].value);
const has=(await S({places:["Hasselt"],topic:"income",income_year:2023,with_context:false})).places[0].income;
assert.equal(has.average_net_taxable_income_per_inhabitant_eur,26226,"(2,127,572,222 + 221,885,020) / (80,828 + 8,757)");
const latestIncome=await S({places:["Belgium","Hasselt"],topic:"income",with_context:false});
assert.equal(latestIncome.places[0].income.income_year,2024);
assert.match(latestIncome.earlier_years,/1969–2004.*taxable_income/);
assert.equal(latestIncome.places[0].income.average_net_taxable_income_per_inhabitant_eur,24246);
assert.equal(latestIncome.places[1].income.average_net_taxable_income_per_inhabitant_eur,27192);
assert.equal(rk.reference,"income year 2024");
assert.deepEqual(T.BE.income.find(r=>r[0]===2024),[2024,6856941,11825551,286717565381,65321680551]);
for(const [bad,re] of [[{places:["Leuvn"]},/Did you mean: Leuven/],[{places:["Leuven"],year:2010},/available for 2019/],[{rank_by:"wealth"},/rank_by must be/],[{rank_by:"population",within:"Leuven"},/within must be/],[{topic:"weather"},/topic must be/]])
  assert.match((await S(bad)).error,re,JSON.stringify(bad));
for(const [bad,re] of [
  [{rank_by:"population",year:2017},/population is available for 2019/],
  [{rank_by:"income_per_inhabitant",income_year:2010},/income is available for 2014/],
  [{topic:"income",places:["Gent"],income_year:1985},/2014–2024.*historical_statistics \(dataset taxable_income/],
  [{rank_by:"population_growth_pct",year:2019},/after the baseline 2019/],
  [{topic:"population",year:2017},/population is available for 2019/]
])assert.match((await S(bad)).error,re,JSON.stringify(bad));
const historicRank=await S({rank_by:"population_growth_pct",year:2020,limit:3});
assert.equal(historicRank.reference,"change from 1 January 2019 to 1 January 2020");
assert.equal(historicRank.results.length,3);
// no places: 'population' ranks Belgium's municipalities by population, 'income' by income per inhabitant, the default profile is Belgium's
// Selector combinations must not silently switch subject, location or period.
for(const [args,expected] of [
  [{topic:"prices",places:["Gent"]},/CPI is national only/],
  [{topic:"prices",year:2023},/latest published period only/],
  [{topic:"income",rank_by:"population"},/different indicators/],
  [{topic:"population",rank_by:"income_per_inhabitant"},/different indicators/],
  [{places:["Gent"],rank_by:"population",within:"Limburg"},/not both/],
  [{places:["Gent"],within:"Limburg"},/require a ranking/],
  [{topic:"population",places:["Gent"],income_year:2023},/use year/],
  [{topic:"income",places:["Gent"],year:2025},/use income_year/],
  [{topic:"labour",year:2025},/latest published period only/],
  [{topic:"labour",within:"Limburg"},/cannot be ranked/]
])assert.match((await S(args)).error,expected,JSON.stringify(args));
const natPop=await S({topic:"population"});assert.equal(natPop.topic,"ranking");assert.match(natPop.defaulted_to,/by population/);assert.equal(natPop.results[0].municipality.split(" / ")[0],"Antwerpen");
assert.ok(natPop.results[0].value>=natPop.results[1].value);
assert.match((await S({topic:"income"})).defaulted_to,/income per inhabitant/);
const prof=await S({});assert.equal(prof.places[0].type,"country");assert.ok(!prof.defaulted_to);
const sum=await municipalitySummary(assets,"Brussel");assert.equal(sum.nis_code,"21004","a geocoder's municipality name is the municipality");

// Explicit municipality qualifiers never fall back to provinces or regions.
// Bare Brussels remains a regional alias, as documented in the public tool.
for(const name of ["gemeente Brussel","municipality of Brussels","commune de Bruxelles","Ville de Bruxelles","stad Brussel","City of Brussels"]){
  const out=await S({places:[name],topic:"population",with_context:false});
  assert.equal(out.places[0].nis_code,"21004",name);
  assert.equal(out.places[0].pop.population,198674,name);
}
assert.equal((await S({places:["commune d'Anvers"],with_context:false})).places[0].nis_code,"11002");
for(const name of ["gemeente Vlaanderen","municipality of Wallonia","commune de Belgique","gemeente 04000"])
  assert.match((await S({places:[name]})).error,/cannot be substituted/,name);
assert.equal((await S({places:["01000"],with_context:false})).places[0].type,"country");
const cityEstate=await realEstatePrices(null,{places:["gemeente Brussel"],year:2025},{assets});
assert.equal(cityEstate.places[0].nis_code,"21004");
{ // Historical series end at their requested reference dates.
  const pop=(await S({places:["Zottegem"],topic:"population",year:2019,with_context:false})).places[0].pop;
  assert.deepEqual(pop.series,[[2019,26582]]);
  for(const y of [2014,2019,2024]){
    const f=(await S({places:["Zottegem"],topic:"income",income_year:y,with_context:false})).places[0].income;
    assert.equal(f.series.at(-1)[0],y);
    assert.ok(f.series.every(r=>r[0]<=y));
    assert.equal(f.assessment_year,y+1);
    assert.equal(f.fiscal_residents_reference_date,(y+1)+"-01-01");
    assert.equal(f.average_net_taxable_income_per_inhabitant_eur,Math.round(f.total_net_taxable_income_eur/f.fiscal_residents));
  }
  assert.match((await S({places:["Gent"],year:2020.5})).error,/whole year/);
  const rank=await S({rank_by:"income_per_inhabitant",income_year:2014,limit:3});
  for(const r of rank.results){
    const f=(await S({places:[r.nis_code],topic:"income",income_year:2014,with_context:false})).places[0].income;
    assert.equal(r.population,f.fiscal_residents);
    assert.equal(r.population_reference_date,"2015-01-01");
    assert.equal(r.value,f.average_net_taxable_income_per_inhabitant_eur);
  }
  const exact=await S({rank_by:"income_per_inhabitant",income_year:2024,limit:3});
  assert.equal(exact.results[0].municipality,"Knokke-Heist");
  assert.equal(exact.results[0].value,36243);
  assert.equal(exact.results[0].population_reference_date,"2025-01-01");
}
{ // Rank ties at the reported display precision, with explicit truncation.
  const raw=await assets.json("/statbel/rank-v1.json"),col=raw.fields.indexOf("share_65_plus_pct");
  const ordered=raw.rows.filter(r=>Number.isFinite(r[col])).sort((a,b)=>b[col]-a[col]||a[0].localeCompare(b[0]));
  const tie=ordered.slice(0,24).findIndex((r,i)=>i>0&&r[col]===ordered[i-1][col]);
  if(tie>0){
    const r=await S({rank_by:"share_65_plus_pct",limit:tie+1});
    assert.equal(r.results[tie].rank,r.results[tie-1].rank);
    const cut=await S({rank_by:"share_65_plus_pct",limit:tie});
    assert.ok(cut.cutoff_ties_not_shown>0);
  }
}
{ // Invalid or absent current rows cannot turn into a different reference year.
  const modified=mutate=>({json:async url=>{
    const v=await assets.json(url);if(url==="/statbel/m-40000-v1.json")mutate(v["41081"]);return v;
  }});
  for(const edit of [a=>a.pop.pop(),a=>a.pop.push(a.pop.at(-1)),a=>a.pop.at(-1)[2]++]){
    const r=await belgianStatistics(null,{places:["Zottegem"],topic:"population",with_context:false},{assets:modified(edit)});
    assert.ok(r.places[0].pop.error);
    assert.match(r.key_facts.join(" "),/population for 2026 is unavailable/);
  }
  const r=await belgianStatistics(null,{places:["Zottegem"],topic:"income",with_context:false},{assets:modified(a=>a.income.at(-1)[2]=0)});
  assert.ok(r.places[0].income.error);
  assert.match(r.key_facts.join(" "),/income for 2024 is unavailable/);
  const partial=await belgianStatistics(null,{places:["Zottegem","Gent"],topic:"population",year:2026,with_context:false},{assets:modified(a=>a.pop.pop())});
  assert.equal(partial.partial_success,true);
  assert.equal(partial.observation_coverage.requested_observations,2);
  assert.equal(partial.observation_coverage.available_observations,1);
  assert.equal(partial.observation_coverage.unavailable_observations,1);
  assert.equal(partial.observation_errors[0].result_index,0);
  assert.equal(partial.observation_errors[0].year,2026);
  assert.ok(partial.places[0].pop.error);
  assert.equal(partial.places[1].pop.reference_date,"2026-01-01");
  const mixedMeasure=await belgianStatistics(null,{places:["Zottegem"],year:2026,income_year:2024,with_context:false},{assets:modified(a=>a.pop.pop())});
  assert.equal(mixedMeasure.partial_success,true);
  assert.equal(mixedMeasure.places[0].income.income_year,2024);
  assert.equal(mixedMeasure.observation_coverage.available_observations,1);
  const none=await belgianStatistics(null,{places:["Zottegem"],topic:"population",year:2026,with_context:false},{assets:modified(a=>a.pop.pop())});
  assert.match(none.error,/No usable observations/);
  assert.equal(none.observation_coverage.available_observations,0);
  const contextMissing={json:async url=>url==="/statbel/totals-v1.json"?null:assets.json(url)};
  const context=await belgianStatistics(null,{places:["Zottegem"],topic:"population",year:2026},{assets:contextMissing});
  assert.equal(context.observation_coverage.complete,true);
  assert.equal(context.observation_coverage.context_observations_unavailable,3);
  assert.equal(context.places[0].pop.reference_date,"2026-01-01");
  assert.ok(context.observation_errors.every(e=>e.role==="context"));
}
// Exact resident denominators reconcile against the following January's
// population in every overlapping municipality/year, not merely within 0.2%.
{
  const keys=new Set(Object.values(P.places).map(p=>p.prov||p.region));
  let n=0;
  for(const key of keys){
    const shard=await assets.json("/statbel/m-"+key+"-v1.json");
    for(const [id,m] of Object.entries(shard))for(const r of m.income){
      const pop=m.pop.find(p=>p[0]===r[0]+1);
      if(pop){assert.equal(r[2],pop[1],id+" income "+r[0]);n++}
    }
  }
  assert.equal(n,Object.keys(P.places).length*(P.meta.income.years[1]-Math.max(P.meta.income.years[0],P.meta.population.years[0]-1)+1));
}

// Place aliases, a current NIS code and its pre-merger name must be one price observation.
const estate=await realEstatePrices(null,{places:["Melle","Merelbeke-Melle","44088"],type:"h4",year:2025},{assets});
assert.equal(estate.places.length,1,"do not count Merelbeke-Melle three times");
assert.equal(estate.places[0].nis_code,"44088");
assert.equal(estate.places[0].by_type["detached houses (4+ facades)"].sales,119);
assert.deepEqual(estate.requested_places.map(p=>[p.requested,p.nis_code,p.result_index,p.deduplicated]),[["Melle","44088",0,false],["Merelbeke-Melle","44088",0,true],["44088","44088",0,true]]);
assert.equal(estate.requested_places[0].merged_from,"Melle");
assert.equal(estate.observation_coverage.annual.requested,1);
assert.equal(estate.observation_coverage.annual.published,1);
assert.equal(estate.observation_coverage.complete,true);
const emptyEstate=await realEstatePrices(null,{rank_by:"median_price",within:"Limburg",year:2010,min_sales:1000000},{assets});
assert.equal(emptyEstate.year,2010);assert.equal(emptyEstate.ranking.length,0);assert.match(emptyEstate.key_facts[0],/2010/);assert.doesNotMatch(JSON.stringify(emptyEstate),/undefined/);
assert.match((await realEstatePrices(null,{rank_by:"median_price",places:["Gent"],within:"Limburg"},{assets})).error,/not both/);
assert.match((await realEstatePrices(null,{rank_by:"median_price",within:"Leuven"},{assets})).error,/within must/);
for(const selector of [{order:"lowest"},{limit:3},{min_sales:500}])
  assert.match((await realEstatePrices(null,{places:["Gent"],...selector},{assets})).error,/require rank_by/,JSON.stringify(selector));

assert.equal((await realEstatePrices(null,{places:["Zottegem","41081","ZOTTEGEM"],type:"house",year:2025},{assets})).places.length,1);

// Real estate: a requested historical year must never leak a later semester.
{
  const args={places:["Belgium","Zottegem"],type:"all"};
  const old=await realEstatePrices(null,{...args,year:2020},{assets});
  assert.equal(old.reference_year,2020);
  assert.ok(old.places.every(p=>!p.latest_half_year&&Object.values(p.by_type).every(f=>f.year===2020)));
  assert.equal(old.places[1].by_type["houses (all)"].median_eur,241000);
  assert.doesNotMatch(old.key_facts.join(" "),/first half|second half/);
  const recent=await realEstatePrices(null,args,{assets});
  const meta=(await assets.json("/statbel/immo-areas-v1.json")).meta;
  assert.equal(recent.reference_year,meta.years[1]);
  if(meta.latest_half_year==="2026-S1"){
    assert.equal(recent.places[0].latest_half_year.apartments.median_eur,257000);
    assert.equal(recent.places[1].latest_half_year["houses (all)"].median_eur,310000);
    assert.match(recent.key_facts.join(" "),/2026 first half \(separate half-year\)/);
  }
  const suppressed=await realEstatePrices(null,{places:["Arendonk"],type:"apartment",year:2024},{assets});
  assert.equal(suppressed.places[0].by_type.apartments.sales,20);
  assert.equal(suppressed.places[0].by_type.apartments.observation_status,"price not published");
  assert.doesNotMatch(suppressed.key_facts.join(" "),/too few sales/);
  assert.match(suppressed.key_facts.join(" "),/valid-price sample size is not supplied/);
  assert.equal(suppressed.observation_coverage.complete,false);
  assert.equal(suppressed.observation_coverage.annual.published,0);
  assert.equal(suppressed.observation_errors[0].status,"price not published");
  assert.equal(suppressed.observation_errors[0].reported_sales,20);
  assert.notEqual(suppressed.partial_success,true);
  const mixed=await realEstatePrices(null,{places:["Arendonk","Gent","Narnia","Gand"],type:"apartment",year:2024},{assets});
  assert.equal(mixed.partial_success,true);
  assert.equal(mixed.observation_coverage.annual.requested,2);
  assert.equal(mixed.observation_coverage.annual.published,1);
  assert.equal(mixed.observation_coverage.unknown_place_requests,1);
  assert.equal(mixed.requested_places[3].result_index,1);
  assert.equal(mixed.requested_places[3].deduplicated,true);
}
{ // Missing/duplicate/corrupt periods do not fall back to another year or semester.
  const path="/statbel/immo-m-40000-v1.json",meta=(await assets.json("/statbel/immo-areas-v1.json")).meta,y=meta.years[1],p=meta.latest_half_year;
  const edited=async mutate=>({json:async url=>{
    const v=await assets.json(url);if(url!==path)return v;
    mutate(v["41081"]);return v;
  }});
  for(const [mutate,status] of [
    [a=>{a.annual.apartment=a.annual.apartment.filter(r=>r[0]!==y)},"source observation unavailable"],
    [a=>{a.annual.apartment.push(a.annual.apartment.find(r=>r[0]===y))},"duplicate source period; price withheld"],
    [a=>{a.annual.apartment.find(r=>r[0]===y)[2]=999999999},"invalid source price evidence; price withheld"]
  ]){
    const out=await realEstatePrices(null,{places:["Zottegem"]},{assets:await edited(mutate)});
    const f=out.places[0].by_type.apartments;
    assert.equal(f.year,y);assert.equal(f.observation_status,status);assert.equal(f.median_eur,undefined);
    assert.equal(out.places[0].by_type["houses (all)"].year,y);
    assert.equal(out.partial_success,true);
    assert.equal(out.observation_coverage.annual.unavailable,1);
    assert.equal(out.observation_errors.find(e=>e.period===String(y)&&e.property_type==="apartment").status,status);
  }
  const out=await realEstatePrices(null,{places:["Zottegem"]},{assets:await edited(a=>{a.half.apartment=a.half.apartment.filter(r=>r[0]!==p)})});
  if(Number(p.slice(0,4))>y){
    assert.equal(out.places[0].latest_half_year.apartments.observation_status,"source observation unavailable");
    assert.equal(out.places[0].latest_half_year.apartments.median_eur,undefined);
  }
}
{ // Competition ranks, deterministic display and explicit cutoff ties.
  const opts={rank_by:"median_price",within:"Limburg",type:"all",year:2025};
  const out=await realEstatePrices(null,{...opts,limit:3},{assets});
  assert.deepEqual(out.ranking.map(r=>r.rank),[1,2,2]);
  assert.equal(out.ranking[1].median_eur,out.ranking[2].median_eur);
  assert.match(out.type_selection_note,/excluding apartments/);
  const clipped=await realEstatePrices(null,{...opts,limit:2},{assets});
  assert.ok(clipped.cutoff_ties_not_shown>=1);
  assert.match(clipped.key_facts.join(" "),/result limit cuts the tie/);
  assert.doesNotMatch(clipped.key_facts.join(" "),/undefined/);
  assert.ok(out.ranking.every(r=>r.comparison_5y_base.year===2020));
}
// Snapshot audit: every municipality's published rows use distinct periods,
// retain nulls, and reconcile available reported counts to national totals.
// This is an arithmetic check, not an assertion that suppressed counts are zero.
{
  const immo=await assets.json("/statbel/immo-areas-v1.json"),municipalities=P.places;
  const shardKeys=new Set(Object.values(municipalities).map(p=>p.prov||p.region));
  const seen=new Set(),sums=new Map(),types=["house","h23","h4","apartment"];
  for(const key of shardKeys){
    const shard=await assets.json("/statbel/immo-m-"+key+"-v1.json");
    for(const [id,a] of Object.entries(shard)){
      assert.ok(municipalities[id]&&!seen.has(id),id);seen.add(id);
      assert.equal(municipalities[id].prov||municipalities[id].region,key);
      for(const grain of ["annual","half"])for(const t of types){
        const periods=new Set();
        for(const row of a[grain][t]){
          const [period,n,p25,m,p75]=row;
          assert.equal(row.length,5);assert.ok(!periods.has(period),id+" "+t+" "+period);periods.add(period);
          assert.ok(n===null||Number.isSafeInteger(n)&&n>=0);
          assert.ok([p25,m,p75].every(x=>x===null)||n>=16&&[p25,m,p75].every(x=>Number.isFinite(x)&&x>0)&&p25<=m&&m<=p75,id+" invalid quantiles");
          const k=JSON.stringify([grain,t,period]);if(n!==null)sums.set(k,(sums.get(k)||0)+n);
          if(t==="house"){
            const n23=a[grain].h23.find(r=>r[0]===period)?.[1],n4=a[grain].h4.find(r=>r[0]===period)?.[1];
            if(n!=null&&n23!=null&&n4!=null)assert.equal(n,n23+n4,id+" "+period);
          }
        }
      }
    }
  }
  assert.equal(seen.size,Object.keys(municipalities).length);
  for(const grain of ["annual","half"])for(const t of types)for(const [period,n] of immo.areas["01000"][grain][t])
    assert.equal(sums.get(JSON.stringify([grain,t,period])),n,grain+" "+t+" "+period+" available municipal count sum");
  if(immo.meta.latest_half_year==="2026-S1")for(const [t,median] of [["h23",285000],["h4",402400],["apartment",257000]])
    assert.equal(immo.areas["01000"].half[t].find(r=>r[0]==="2026-S1")[3],median,"Statbel 22 Sep 2026 release "+t);
}

// prices: Statbel's CPI file (a zip), current base = the one with the published inflation rate for the latest month
function zip(name,text){
  const data=zlib.deflateRawSync(Buffer.from(text)),n=Buffer.from(name);
  const local=Buffer.alloc(30);local.writeUInt32LE(0x04034b50,0);local.writeUInt16LE(8,8);local.writeUInt32LE(data.length,18);local.writeUInt16LE(n.length,26);
  const cd=Buffer.alloc(46);cd.writeUInt32LE(0x02014b50,0);cd.writeUInt16LE(8,10);cd.writeUInt32LE(data.length,20);cd.writeUInt16LE(n.length,28);cd.writeUInt32LE(0,42);
  const cdOff=30+n.length+data.length,eocd=Buffer.alloc(22);eocd.writeUInt32LE(0x06054b50,0);eocd.writeUInt32LE(46+n.length,12);eocd.writeUInt32LE(cdOff,16);
  return Buffer.concat([local,n,data,cd,n,eocd]);
}
const CPI="﻿NM_YR|NM_MTH|MS_CPI_IDX|MS_CPI_INFL|MS_WT_CPI|MS_HLTH_IDX|_FREQ_|NM_BASE_YR|MS_WTHOUT_ENE_IDX|MS_WITHOUT_PTRL_IDX|MS_SMOOTH_IDX\n"+
  "2026|9|142.10000000|.|1000|141.50000000|.|2013|140.00000000|143.00000000|137.50000000\n2026|9|105.00000000|5.10%|1000|104.30000000|.|2025|103.00000000|104.00000000|101.50000000\n"+
  "2026|10|174.50000000|.|1000|171.39000000|.|2004|.|.|.\n2026|10|142.57000000|.|1000|141.91000000|.|2013|140.31000000|143.28000000|137.90000000\n2026|10|105.37000000|5.26%|1000|104.68000000|.|2025|103.17000000|104.36000000|101.72000000\n";
assert.equal(await unzipFirst(new Uint8Array(zip("CPI.txt",CPI))),CPI.slice(1),"zip reader, BOM removed");
const fake=routes=>async(url)=>{const u=new URL(url);for(const [test,body] of routes)if(test(u))return typeof body==="function"?body(u):new Response(body,{status:200});return new Response("nf",{status:404})};
const pr=await belgianStatistics(makeDovClient({fetchImpl:fake([[u=>u.hostname==="statbel.fgov.be",zip("CPI All base years.txt",CPI)]])}),{topic:"prices"},{assets});
assert.equal(pr.latest_month,"2026-10");assert.equal(pr.inflation_pct,5.26);assert.deepEqual(pr.cpi,{value:105.37,base:"2025=100"});assert.equal(pr.smoothed_health_index,101.72);
assert.deepEqual(pr.last_13_months.map(r=>r.month),["2026-09","2026-10"]);
assert.match(pr.definition,/multiplied by 0\.98/);
// only Statbel's open-data folder may be read on statbel.fgov.be (its web pages sit behind a bot check)
assert.match((await makeDovClient({fetchImpl:fake([])}).get("https://statbel.fgov.be/en/open-data")).error,/not allowed/);
// labour: be.STAT quarterly view, both-sexes rows, latest quarter, Belgium total
const LAB={facts:[{Region:"Flanders region",Quarter:"1st quarter 2026",Gender:null,"Employment rate":0.715,"Unemployment rate":0.044,"Activity rate":0.748},
  {Region:"Flanders region",Quarter:"2nd quarter 2026",Gender:null,"Employment rate":0.717,"Unemployment rate":0.04,"Activity rate":0.747},
  {Region:null,Quarter:"2nd quarter 2026",Gender:null,"Employment rate":0.672,"Unemployment rate":0.061,"Activity rate":0.716},
  {Region:"Flanders region",Quarter:"2nd quarter 2026",Gender:"Males","Employment rate":0.749,"Unemployment rate":0.041,"Activity rate":0.78}].map(f=>({Belgium:"Belgium",Total:"Total",...f}))};
const lb=await belgianStatistics(makeDovClient({fetchImpl:fake([[u=>u.hostname==="bestat.statbel.fgov.be",JSON.stringify(LAB)]])}),{topic:"labour"},{assets});
assert.equal(lb.latest_quarter,"2nd quarter 2026");assert.deepEqual(lb.by_area.map(a=>[a.area,a.unemployment_rate_pct]),[["Belgium",6.1],["Flanders region",4]]);
assert.match(lb.key_facts[0],/^Belgium: unemployment 6.1 %/);
assert.equal(lb.age_group,"15–64");assert.match(lb.key_facts[0],/ages 15–64/);assert.match(lb.definition,/headline employment rate for ages 20–64/);
const missingLab={facts:[{Belgium:"Belgium",Total:"Total",Region:null,Quarter:"2nd quarter 2026",Gender:null,"Employment rate":null,"Unemployment rate":null,"Activity rate":0.716}]};
const missing=await belgianStatistics(makeDovClient({fetchImpl:fake([[u=>u.hostname==="bestat.statbel.fgov.be",JSON.stringify(missingLab)]])}),{topic:"labour"},{assets});
assert.equal(missing.by_area[0].employment_rate_pct,null);assert.equal(missing.by_area[0].unemployment_rate_pct,null);assert.match(missing.key_facts[0],/unemployment not published, employment rate not published/);
const emptyLab=await belgianStatistics(makeDovClient({fetchImpl:fake([[u=>u.hostname==="bestat.statbel.fgov.be",JSON.stringify({facts:[]})]])}),{topic:"labour"},{assets});
assert.match(emptyLab.error,/no quarterly Labour Force Survey observations/);

const reg=await belgianStatistics(makeDovClient({fetchImpl:fake([[u=>u.hostname==="bestat.statbel.fgov.be",JSON.stringify(LAB)]])}),{topic:"labour",places:["Flanders"]},{assets});
assert.deepEqual(reg.by_area.map(x=>x.area),["Flanders region"],"a regional labour request only returns that region");
assert.match(reg.key_facts[0],/^Flanders region: unemployment 4 %/);
assert.match((await S({topic:"labour",places:["Zottegem"]})).error,/not for municipalities or provinces/);
assert.match((await S({topic:"labour",places:["Limburg"]})).error,/not for municipalities or provinces/);
const labourMixed=await belgianStatistics(makeDovClient({fetchImpl:fake([[u=>u.hostname==="bestat.statbel.fgov.be",JSON.stringify(LAB)]])}),{topic:"labour",places:["Flanders","Zottegem","Belgium","constructor"]},{assets});
assert.equal(labourMixed.partial_success,true);
assert.deepEqual(labourMixed.place_errors.map(x=>x.requested),["Zottegem","constructor"]);
assert.deepEqual(labourMixed.by_area.map(x=>x.area),["Belgium","Flanders region"]);
const cpiMixed=await belgianStatistics(makeDovClient({fetchImpl:fake([[u=>u.hostname==="statbel.fgov.be",zip("CPI All base years.txt",CPI)]])}),{topic:"prices",places:["Belgium","Gent"]},{assets});
assert.equal(cpiMixed.partial_success,true);
assert.equal(cpiMixed.place_errors[0].requested,"Gent");
assert.equal(cpiMixed.cpi.value,pr.cpi.value);

// Compare with the official 2025-base HTML view, checked 2026-12-06:
// 86586e27-90ac-47c6-87ce-64b63194e605. These are publisher observations,
// not a reconstruction of the raw ZIP.
{
  const published=[
    [2025,11,100.67,2.4,100.68,98.16],[2025,12,100.73,2.06,100.82,98.35],
    [2026,1,101.17,1.1,101.33,98.73],[2026,2,101.72,1.45,101.84,99.14],
    [2026,3,101.84,1.65,101.63,99.38],[2026,4,103.34,4.01,102.77,99.85],
    [2026,5,103.26,4.08,102.69,100.19],[2026,6,102.95,3.4,102.59,100.37],
    [2026,7,103.60,3.56,103.24,100.77],[2026,8,104.01,3.97,103.49,100.94],
    [2026,9,104.42,4.69,103.76,101.2],[2026,10,105.37,5.26,104.68,101.72],
    [2026,11,105.79,5.09,105.41,102.25]
  ];
  const head=CPI.split("\n")[0],line=([y,m,cpi,i,h,s],base=2025)=>[y,m,cpi,i+"%",1000,h,".",base,103.48,105,s].join("|");
  const rows=published.map(r=>line(r)),date=new Date("2026-12-06T12:00Z");
  const parse=r=>parseCpi([head,...r].join("\n"),date);
  const x=parse([rows.at(-1),...rows.slice(0,-1).reverse(),rows[0]]);
  assert.equal(x.latest_month,"2026-11");
  assert.deepEqual(x.cpi,{value:105.79,base:"2025=100"});
  assert.equal(x.inflation_pct,5.09);
  assert.equal(x.history_coverage.complete,true);
  assert.equal(x.last_13_months.length,13);
  assert.equal(x.inflation_reconciliation,"published rate reconciles with rounded same-base CPI");
  const missing=parse(rows.filter((_,i)=>i!==3));
  assert.deepEqual(missing.history_coverage.missing_months,["2026-02"]);
  assert.equal(missing.history_coverage.complete,false);
  const duplicate=parse([...rows,line([2026,6,999,3.4,102.59,100.37])]);
  assert.deepEqual(duplicate.history_coverage.conflicting_months,["2026-06"]);
  assert.equal(duplicate.last_13_months.length,12);
  assert.match(parse([...rows,line([2026,11,999,5.09,105.41,102.25])]).error,/conflicting/);
  assert.match(parse([...rows,line([2026,11,105.79,".",105.41,102.25],2026)]).error,/latest month\/base/);
  assert.match(parse(rows.map((r,i)=>i===12?line([2026,11,105.79,8,105.41,102.25]):r)).error,/do not reconcile/);
  assert.match(parseCpi(head.replace("NM_BASE_YR","UNKNOWN")+"\n"+rows.join("\n"),date).error,/header/);
  const future=parse([...rows,line([2027,1,200,30,200,200])]);
  assert.equal(future.latest_month,"2026-11");assert.equal(future.source_invalid_rows,1);
}
// Exact source dimensions and reconciliation. Missing dimensions must
// never create a national or combined-sex observation.
{
  const date=new Date("2026-12-06T12:00Z"),q="2nd quarter 2026";
  const mk=(Region,Quarter=q,e=.672,u=.061,a=.716)=>({Belgium:"Belgium",Total:"Total",Region,Quarter,Gender:null,"Employment rate":e,"Unemployment rate":u,"Activity rate":a});
  const rows=[mk(null),mk("Flanders region",q,.717,.04,.747),mk("Walloon region",q,.62,.08,.674),mk("Brussels-Capital region",q,.594,.127,.681)];
  const result=parseLabour(rows,date);
  assert.equal(result.by_area.length,4);
  assert.equal(result.coverage.filter(x=>x.status==="reported").length,4);
  assert.equal(result.coverage.filter(x=>x.status==="missing").length,12);
  const conflict=parseLabour([...rows,mk("Flanders region",q,.6,.1,.667)],date);
  assert.equal(conflict.by_area.some(x=>x.area==="Flanders region"),false);
  assert.equal(conflict.coverage.find(x=>x.area==="Flanders region"&&x.quarter===q).status,"conflicting");
  const bad={...mk(null)};delete bad.Region;
  const bad2={...mk("Flanders region")};delete bad2.Gender;
  assert.match(parseLabour([bad,bad2],date).error,/no quarterly/);
  const inconsistent=parseLabour([...rows,mk("Walloon region",q,.9,.08,.674)],date);
  assert.equal(inconsistent.by_area.some(x=>x.area==="Walloon region"),false);
  const future=parseLabour([...rows,mk(null,"1st quarter 2027")],date);
  assert.equal(future.latest_quarter,q);
  const next={...mk(null,"3rd quarter 2026"),Gender:"Males"};
  assert.match(parseLabour([...rows,next],date).error,/Latest Labour Force Survey quarter/);
  const mixed=await belgianStatistics(makeDovClient({fetchImpl:fake([[u=>u.hostname==="bestat.statbel.fgov.be",JSON.stringify({facts:[rows[0],rows[1]]})]])}),{topic:"labour",places:["Flanders","Wallonia"]},{assets});
  assert.equal(mixed.coverage_complete,false);
  assert.ok(mixed.coverage.some(x=>x.area==="Walloon region"&&x.quarter===q&&x.status==="missing"));
  assert.match(mixed.key_facts.join(" "),/coverage is incomplete/);
}

// ---------- air_quality ----------
const geo=JSON.stringify({LocationResult:[{Municipality:"Leuven",Housenumber:"1",FormattedAddress:"Grote Markt 1, 3000 Leuven",Location:{Lat_WGS84:50.879379,Lon_WGS84:4.700655,X_Lambert72:173358.14,Y_Lambert72:174387.29}}]});
const now=Date.now();
const wms=u=>{const L=u.searchParams.get("query_layers").split(",");
  const props=l=>/_hmean$/.test(l)?{timestamp:"2026-11-06T18:00:00Z",value:{"rio:no2_hmean":29.6,"rio:pm25_hmean":27.5,"rio:pm10_hmean":40.7,"rio:o3_hmean":7.6,"rio:bc_hmean":0.4}[l]}
    :/_24hmean$/.test(l)?{timestamp:new Date(now-3600e3).toISOString(),value:/pm25/.test(l)?21.7:30}:/anmean_be$/.test(l)?{year:"2025-12-31Z",value:{"rio:no2_anmean_be":12.4,"rio:pm25_anmean_be":9.2,"rio:pm10_anmean_be":16.7}[l]}
    :/atmostreet/.test(l)?{GRAY_INDEX:/no2/.test(l)?21.3:/pm25/.test(l)?10.3:19.6}:/belaqi_d(\d)/.test(l)?{GRAY_INDEX:[6,5,4,5][Number(l.match(/d(\d)/)[1])]}:{};
  return new Response(JSON.stringify({features:L.map(l=>({properties:props(l)}))}),{status:200})};
const SOS_ST=JSON.stringify([{properties:{id:1,label:"FAR - station"},geometry:{coordinates:[4.515,50.916]}},{properties:{id:2,label:"NEAR - stale station"},geometry:{coordinates:[4.701,50.881]}}]);
const sos=u=>new Response(JSON.stringify(u.searchParams.get("station")==="2"?[{parameters:{phenomenon:{label:"Nitrogen dioxide"}},uom:"µg/m³",lastValue:{timestamp:now-200*24*3600e3,value:7.5}}]
  :[{parameters:{phenomenon:{label:"Nitrogen dioxide"}},uom:"µg/m³",lastValue:{timestamp:now-3600e3,value:24}},{parameters:{phenomenon:{label:"Particulate Matter < 2.5 µm"}},uom:"µg/m³",lastValue:{timestamp:now-3600e3,value:22.9}}]),{status:200});
const vrbg=JSON.stringify({features:[{properties:{NISCODE:"24062",NAAM:"Leuven"}}]});
const airFetch=fake([[u=>u.pathname.startsWith("/geolocation"),geo],[u=>u.hostname==="geo.irceline.be"&&u.pathname==="/wms",wms],[u=>u.pathname.endsWith("/stations"),SOS_ST],[u=>u.pathname.endsWith("/timeseries"),sos],[u=>u.pathname==="/VRBG2025/wfs",vrbg]]);
const aq=await airQuality(makeDovClient({fetchImpl:airFetch}),{address:"Grote Markt 1, 3000 Leuven"},{assets});
assert.equal(aq.now.no2_ugm3,29.6);assert.equal(aq.forecast_belaqi[0].label,"poor");assert.equal(aq.forecast_belaqi.length,4);
assert.deepEqual(aq.annual_street_level.no2,{ugm3:21.3,times_who_2021:2.13,above_who_2021:true,above_eu_limit_now:false,above_eu_limit_2030:true});
assert.equal(aq.place.nis_code,"24062");
// stations sorted by real distance; a stale nearest station is named but the key fact uses the nearest one measuring now
assert.equal(aq.nearest_stations[0].station,"NEAR - stale station");assert.match(aq.nearest_stations[0].latest.no2.stale,/h old/);
assert.ok(aq.key_facts.some(f=>/^Distant current station observations \(regional context only, not local measurements\): FAR - station/.test(f)));
assert.equal(aq.nearest_current_by_pollutant.no2.spatial_scope,"regional_context");
assert.equal(aq.nearest_local_by_pollutant.no2,undefined);
assert.ok(aq.station_pollutants_without_current_local_observation.includes("no2"));
assert.deepEqual(aq.station_search,{candidate_count:2,checked_count:2,search_radius_km:30,all_candidates_checked:true,lookup_status:"ok",raw_count:2,rejected_rows:{invalid_identifier:0,invalid_coordinates:0},outside_radius_rows:0,duplicate_id_rows:0,conflicting_ids:0});
// A fourth candidate is not checked: the bounded search must not claim global coverage.
const fourStations=JSON.stringify([1,2,3,4].map((id,i)=>({properties:{id,label:"station "+id},geometry:{coordinates:[4.701+i*0.01,50.881]}})));
const four=await airQuality(makeDovClient({fetchImpl:fake([[u=>u.pathname.startsWith("/geolocation"),geo],[u=>u.hostname==="geo.irceline.be"&&u.pathname==="/wms",wms],[u=>u.pathname.endsWith("/stations"),fourStations],[u=>u.pathname.endsWith("/timeseries"),sos],[u=>u.pathname==="/VRBG2025/wfs",vrbg]])}),{address:"Grote Markt 1, 3000 Leuven"},{assets});
assert.equal(four.nearest_stations.length,4);
assert.deepEqual(four.station_search,{candidate_count:4,checked_count:4,search_radius_km:30,all_candidates_checked:true,lookup_status:"ok",raw_count:4,rejected_rows:{invalid_identifier:0,invalid_coordinates:0},outside_radius_rows:0,duplicate_id_rows:0,conflicting_ids:0});
assert.equal(four.nearest_current_by_pollutant.no2.station,"station 1");
{
  const valid=JSON.parse(SOS_ST)[1],outside={properties:{id:99},geometry:{coordinates:[2.9,51.2]}};
  const lookup=async rows=>airQuality(makeDovClient({fetchImpl:fake([[u=>u.pathname.startsWith("/geolocation"),geo],[u=>u.hostname==="geo.irceline.be"&&u.pathname==="/wms",wms],[u=>u.pathname.endsWith("/stations"),JSON.stringify(rows)],[u=>u.pathname.endsWith("/timeseries"),sos],[u=>u.pathname==="/VRBG2025/wfs",vrbg]])}),{address:"Grote Markt 1, 3000 Leuven"},{assets});
  const empty=await lookup([]);
  assert.equal(empty.station_search.lookup_status,"empty_response");
  assert.equal(empty.station_search.raw_count,0);
  assert.equal(empty.station_search.all_candidates_checked,false);
  assert.match(empty.key_facts.join(" "),/does not establish that no stations exist/);
  const malformed=await lookup([null,{properties:{id:7},geometry:{coordinates:["invalid",50.88]}}]);
  assert.equal(malformed.station_search.lookup_status,"malformed_response");
  assert.deepEqual(malformed.station_search.rejected_rows,{invalid_identifier:1,invalid_coordinates:1});
  assert.equal(malformed.station_search.candidate_count,0);
  // Actual SOS geometry variants: decimal strings and optional altitude.
  const formats=await lookup([
    {...valid,geometry:{type:"Point",coordinates:[4.701,50.881,"NaN"]}},
    {...valid,geometry:{type:"Point",coordinates:["4.701","50.881",100]}},
    {properties:{id:3,label:"third station"},geometry:{type:"Point",coordinates:["4.71","50.88"]}}
  ]);
  assert.equal(formats.station_search.lookup_status,"ok");
  assert.equal(formats.station_search.candidate_count,2);
  assert.equal(formats.station_search.duplicate_id_rows,1);
  assert.equal(formats.station_search.conflicting_ids,0);
  assert.equal(formats.nearest_stations[0].station,valid.properties.label);
  for(const geometry of [
    {coordinates:[null,50.88]},{coordinates:["",50.88]},{coordinates:[true,50.88]},
    {coordinates:["0x04",50.88]},{coordinates:["NaN",50.88]},
    {coordinates:[4.7,91]},{coordinates:[181,50.88]},
    {coordinates:[4.7,50.88,0,0]},{type:"LineString",coordinates:[4.7,50.88]}
  ]){
    const bad=await lookup([{...valid,geometry}]);
    assert.equal(bad.station_search.lookup_status,"malformed_response",JSON.stringify(geometry));
    assert.equal(bad.station_search.rejected_rows.invalid_coordinates,1);
  }
  const mixed=await lookup([valid,null,outside]);
  assert.equal(mixed.station_search.lookup_status,"partial_invalid");
  assert.equal(mixed.station_search.candidate_count,1);
  assert.equal(mixed.station_search.outside_radius_rows,1);
  assert.equal(mixed.station_search.all_candidates_checked,false);
  assert.ok(mixed.missing_or_not_current.includes("station observations"));
  const noRadius=await lookup([outside]);
  assert.equal(noRadius.station_search.lookup_status,"no_in_radius");
  const conflict=await lookup([valid,{...valid,geometry:{coordinates:[4.8,50.9]}}]);
  assert.equal(conflict.station_search.lookup_status,"malformed_response");
  assert.equal(conflict.station_search.conflicting_ids,1);
  assert.equal(conflict.station_search.candidate_count,0);
  const wrongShape=await lookup({features:[valid]});
  assert.equal(wrongShape.station_search.lookup_status,"malformed_response");
  assert.equal(wrongShape.station_search.candidate_count,undefined);
}
assert.ok(aq.last_24h.above_who_24h.includes("fine particulate matter (PM2.5)"),"21.7 > 15");
assert.ok(!aq.key_facts.some(f=>/^This hour.*WHO/.test(f)),"hourly values are never compared with annual standards");
// Missing and invalid concentrations are not zeros or guideline exceedances;
// mixed or stale layer timestamps cannot describe a common current hour.
const partialWms=async u=>{
 const body=await wms(u).json(),L=u.searchParams.get("query_layers").split(",");
 for(let i=0;i<L.length;i++){
   const l=L[i],p=body.features[i].properties;
   if(l==="rio:no2_hmean")p.timestamp=new Date(now-3600e3).toISOString();
   if(l==="rio:pm25_hmean"){p.value=null;delete p.timestamp}
   if(l==="rio:pm10_hmean")p.timestamp=new Date(now-7200e3).toISOString();
   if(l==="rio:pm25_24hmean")p.value=9999;
   if(l==="rioifdm:pm25_anmean_2025_atmostreet_vl")p.GRAY_INDEX=-9999;
   if(l==="forecast:belaqi_d2")p.GRAY_INDEX=5.5;
 }
 return new Response(JSON.stringify(body),{status:200});
};
const mixed=await airQuality(makeDovClient({fetchImpl:fake([[u=>u.pathname.startsWith("/geolocation"),geo],[u=>u.hostname==="geo.irceline.be"&&u.pathname==="/wms",partialWms],[u=>u.pathname.endsWith("/stations"),SOS_ST],[u=>u.pathname.endsWith("/timeseries"),sos],[u=>u.pathname==="/VRBG2025/wfs",vrbg]])}),{address:"Grote Markt 1, 3000 Leuven"},{assets});
assert.equal(mixed.complete,false);assert.equal(mixed.now.pm25_ugm3,undefined);assert.equal(mixed.now.hour_utc,undefined);
assert.match(mixed.key_facts[0],/not necessarily current/);assert.doesNotMatch(mixed.key_facts.join(" "),/undefined|NaN|PM2\.5 9999/);
assert.ok(!mixed.last_24h.above_who_24h?.includes("fine particulate matter (PM2.5)"));
assert.ok(!mixed.forecast_belaqi[2].belaqi);assert.ok(mixed.missing_or_not_current.includes("BelAQI forecast"));

const lowBC=async u=>{
 const body=await wms(u).json(),L=u.searchParams.get("query_layers").split(",");
 body.features=body.features.map((f,i)=>({...f,id:L[i].split(":").at(-1)+".fid-test",properties:{...f.properties,...(L[i]==="rio:bc_hmean"?{value:0.0196}:{})}})).reverse();
 return new Response(JSON.stringify(body),{status:200});
};
const bc=await airQuality(makeDovClient({fetchImpl:fake([[u=>u.pathname.startsWith("/geolocation"),geo],[u=>u.hostname==="geo.irceline.be"&&u.pathname==="/wms",lowBC],[u=>u.pathname.endsWith("/stations"),SOS_ST],[u=>u.pathname.endsWith("/timeseries"),sos],[u=>u.pathname==="/VRBG2025/wfs",vrbg]])}),{address:"Grote Markt 1, 3000 Leuven"},{assets});
assert.equal(bc.now.bc_ugm3,0.0196,"positive source black-carbon values must not round to zero");
assert.equal(bc.now.no2_ugm3,29.6,"named vector layers must be mapped by identity even when returned in reverse order");
assert.doesNotMatch(bc.key_facts[0],/BC 0\.0196/);assert.equal(bc.bc_model_quality.verification_status,"suspect_pending_publisher_confirmation");
const flaggedSos=()=>new Response(JSON.stringify([{parameters:{phenomenon:{label:"Black Carbon"}},uom:"µg/m³",lastValue:{timestamp:Date.parse("2026-11-06T18:00:00Z"),value:2}}]));
const flagged=await airQuality(makeDovClient({fetchImpl:fake([[u=>u.pathname.startsWith("/geolocation"),geo],[u=>u.hostname==="geo.irceline.be"&&u.pathname==="/wms",lowBC],[u=>u.pathname.endsWith("/stations"),SOS_ST],[u=>u.pathname.endsWith("/timeseries"),flaggedSos],[u=>u.pathname==="/VRBG2025/wfs",vrbg]])}),{address:"Grote Markt 1, 3000 Leuven"},{assets});
assert.equal(flagged.now.bc_ugm3,0.0196);assert.ok(flagged.bc_model_quality);
assert.doesNotMatch(flagged.key_facts[0],/BC 0\.0196/);assert.match(flagged.key_facts.join(" "),/withheld from this summary/);
// Temporal and unit evidence: reproduce publisher timestamps and integer
// years, with mixed-year, stale-window and threshold-edge controls.
const edgeWms=async u=>{
  const body=await wms(u).json(),L=u.searchParams.get("query_layers").split(",");
  for(let i=0;i<L.length;i++){
    const l=L[i],p=body.features[i].properties;
    if(l==="rio:pm25_24hmean"){p.value=15.01;p.timestamp=new Date(now-25*3600e3).toISOString()}
    if(l==="rio:pm10_24hmean"){p.value=45.01;delete p.timestamp}
    if(l==="rio:no2_anmean_be"){p.year=2025;p.value=20.01}
    if(l==="rio:pm25_anmean_be"){p.year=2024;p.value=10.01}
    if(l==="rio:pm10_anmean_be"){p.year=null;p.value=40.01}
    if(l.includes("atmostreet"))p.GRAY_INDEX=-9999;
  }
  return new Response(JSON.stringify(body));
};
const edgeSos=u=>new Response(JSON.stringify([
  {parameters:{phenomenon:{label:"Nitrogen dioxide"}},uom:"µg/m³",lastValue:{timestamp:now-7*3600e3,value:7}},
  {parameters:{phenomenon:{label:"Nitrogen dioxide"}},uom:"ng/m³",lastValue:{timestamp:now-3600e3,value:23000}},
  {parameters:{phenomenon:{label:"Black Carbon"}},uom:"mg/m³",lastValue:{timestamp:now-3600e3,value:0.00042}},
  {parameters:{phenomenon:{label:"Particulate Matter < 2.5 µm"}},uom:"ppb",lastValue:{timestamp:now-3600e3,value:20}},
  ...[12,17].map(value=>({parameters:{phenomenon:{label:"Ozone"}},uom:"µg/m³",lastValue:{timestamp:now-3600e3,value}}))
]));
const edge=await airQuality(makeDovClient({fetchImpl:fake([[u=>u.pathname.startsWith("/geolocation"),geo],[u=>u.hostname==="geo.irceline.be"&&u.pathname==="/wms",edgeWms],[u=>u.pathname.endsWith("/stations"),SOS_ST],[u=>u.pathname.endsWith("/timeseries"),edgeSos],[u=>u.pathname==="/VRBG2025/wfs",vrbg]])}),{address:"Grote Markt 1, 3000 Leuven"},{assets});
assert.equal(edge.last_24h.pm25_ugm3,15.01);
assert.equal(edge.last_24h.pm10_ugm3,45.01);
assert.equal(edge.last_24h.window_end_utc,undefined);
assert.match(edge.last_24h.freshness,/not a current common/);
assert.match(edge.key_facts.join(" "),/LATEST AVAILABLE 24-HOUR MODEL \(not necessarily current\)/);
assert.doesNotMatch(edge.key_facts.join(" "),/The last 24 hours are above|undefined|NaN/);
assert.equal(edge.annual_background.year,undefined);
assert.deepEqual(edge.annual_background.years_by_pollutant,{no2:"2025",pm25:"2024",pm10:null});
assert.equal(edge.annual_background.no2.ugm3,20.01);
assert.equal(edge.annual_background.no2.above_eu_limit_2030,true);
assert.equal(edge.annual_background.pm25.ugm3,10.01);
assert.equal(edge.annual_background.pm25.above_eu_limit_2030,true);
assert.equal(edge.annual_background.pm10.above_eu_limit_now,undefined);
assert.match(edge.annual_background.pm10.comparison_status,/withheld/);
const edgeStation=edge.nearest_stations[0];
assert.equal(edgeStation.latest.no2.value,23);
assert.equal(edgeStation.latest.no2.unit,"µg/m³");
assert.equal(edgeStation.latest.no2.stale,undefined);
assert.equal(edgeStation.latest.bc.value,0.42);
assert.equal(edgeStation.latest.o3,undefined);
assert.equal(edgeStation.latest.pm25,undefined);
assert.deepEqual(edgeStation.conflicting_latest_pollutants,["o3"]);
assert.deepEqual(edgeStation.unsupported_unit_pollutants,["pm25"]);
assert.equal(edge.complete,false);
assert.ok(aq.last_24h.window_end_utc);
assert.equal(aq.last_24h.freshness,"recent");

// a mismatched multi-layer answer (fewer values than layers) is refused, not misread
const short=fake([[u=>u.pathname.startsWith("/geolocation"),geo],[u=>u.hostname==="geo.irceline.be"&&u.pathname==="/wms",new Response(JSON.stringify({features:[{properties:{GRAY_INDEX:5}}]}),{status:200})]]);
const aq2=await airQuality(makeDovClient({fetchImpl:short}),{address:"Grote Markt 1, 3000 Leuven"},{assets});
assert.match(aq2.error,/did not answer/,"every multi-layer answer was short: refused, nothing misread");

const bcHour="2026-12-11T07:00Z";
const bcModel={bc_ugm3:0.0032,timestamps_utc:{bc:bcHour}};
const bcStation={station:"44R703",distance_km:0.5,latest:{bc:{value:0.2,measured:bcHour}}};
const quality=blackCarbonConsistency(bcModel,[bcStation]);
assert.equal(quality.model_ugm3,0.0032);
assert.equal(quality.comparisons[0].station_to_model_ratio,62.5);
assert.equal(blackCarbonConsistency(bcModel,[{...bcStation,latest:{bc:{value:0.2,measured:"2026-12-11T08:00Z"}}}]),null);
assert.equal(blackCarbonConsistency(bcModel,[{...bcStation,latest:{bc:{value:0.004,measured:bcHour}}}]),null);

// ---------- flood_risk ----------
assert.equal(pointScopeLabel({precision:"municipality",matched_address:"Gent"}),'The approximate municipality-level point returned for "Gent"');
assert.equal(pointScopeLabel({precision:"street",matched_address:"Grote Markt"}),'The approximate street-level point returned for "Grote Markt"');
assert.equal(pointScopeLabel({precision:"building",matched_address:"Grote Markt 1"}),null);
const ident=u=>{const svc=u.pathname.split("/")[5];const code={overstromingsgevoelige_gebieden_fluviaal:3,overstromingsgevoelige_gebieden_pluviaal:null,overstromingsgevoelige_gebieden_vanuit_de_zee:1}[svc];
  return new Response(JSON.stringify({results:code==null?[]:[{attributes:{gridcode:String(code)}},{attributes:{gridcode:"2"}}]}),{status:200})};
const fl=await floodRisk(makeDovClient({fetchImpl:fake([[u=>u.pathname.startsWith("/geolocation"),geo],[u=>u.hostname==="inspirepub.waterinfo.be",ident],[u=>u.pathname==="/VRBG2025/wfs",vrbg]])}),{address:"Grote Markt 1, 3000 Leuven"},{assets});
assert.deepEqual(Object.fromEntries(Object.entries(fl.maps).map(([k,v])=>[k,v.class])),{river:"D",rain:"A",sea:"C"},"no feature = A; overlapping polygons: the highest class");
assert.equal(fl.highest_class,"D");assert.match(fl.key_facts[0],/class D \(medium chance of flooding\) from rivers/);
const municipalGeo=JSON.stringify({LocationResult:[{Municipality:"Leuven",FormattedAddress:"Leuven",LocationType:"basisregisters_gemeente",Location:{Lat_WGS84:50.879379,Lon_WGS84:4.700655,X_Lambert72:173358.14,Y_Lambert72:174387.29}}]});
const streetHit={Municipality:"Zottegem",Thoroughfarename:"Markt",Zipcode:"9620",FormattedAddress:"Markt, 9620 Zottegem",LocationType:"basisregisters_straat",Location:{Lat_WGS84:50.8693,Lon_WGS84:3.8105,X_Lambert72:110703.87,Y_Lambert72:173360.97}};
const streetClient=hit=>makeDovClient({fetchImpl:fake([[u=>u.pathname.startsWith("/geolocation"),JSON.stringify({LocationResult:[hit]})],[u=>u.hostname==="inspirepub.waterinfo.be",ident],[u=>u.pathname==="/VRBG2025/wfs",vrbg]])});
const streetFlood=await floodRisk(streetClient(streetHit),{address:"Markt, 9620 Zottegem"},{assets});
assert.equal(streetFlood.location.precision,"street");
assert.match(streetFlood.key_facts[0],/^The approximate street-level point/);
for(const hit of [{...streetHit,Zipcode:"9000"},{...streetHit,Municipality:"Gent"},{...streetHit,Thoroughfarename:"Andere straat"},{...streetHit,Housenumber:"1"}])
  assert.ok((await floodRisk(streetClient(hit),{address:"Markt, 9620 Zottegem"},{assets})).error);
const municipalFlood=await floodRisk(makeDovClient({fetchImpl:fake([[u=>u.pathname.startsWith("/geolocation"),municipalGeo],[u=>u.hostname==="inspirepub.waterinfo.be",ident],[u=>u.pathname==="/VRBG2025/wfs",vrbg]])}),{address:"Leuven"},{assets});
assert.match(municipalFlood.key_facts[0],/^No single class holds for Leuven .*The one point checked in the centre: class D/);   // a town has no single class
assert.match((await floodRisk(makeDovClient({fetchImpl:fake([])}),{latitude:50.6326,longitude:5.5797},{assets})).error,/outside the Flemish Region, which these maps cover/);
// a map that times out is asked once more; the error names VMM (not DOV) and the answer says how to retry
const timeout=()=>{const e=new Error("timed out");e.name="TimeoutError";throw e};
let riverCalls=0;const flaky=u=>{if(u.pathname.includes("fluviaal")&&++riverCalls===1)timeout();return ident(u)};
const fr=await floodRisk(makeDovClient({fetchImpl:fake([[u=>u.pathname.startsWith("/geolocation"),geo],[u=>u.hostname==="inspirepub.waterinfo.be",flaky],[u=>u.pathname==="/VRBG2025/wfs",vrbg]])}),{latitude:50.879,longitude:4.701},{assets});
assert.equal(riverCalls,2);assert.equal(fr.maps.river.class,"D");assert.equal(fr.complete,undefined);
const down=u=>{if(u.pathname.includes("fluviaal"))timeout();return ident(u)};
const fd=await floodRisk(makeDovClient({fetchImpl:fake([[u=>u.pathname.startsWith("/geolocation"),geo],[u=>u.hostname==="inspirepub.waterinfo.be",down],[u=>u.pathname==="/VRBG2025/wfs",vrbg]])}),{latitude:50.879,longitude:4.701},{assets});
assert.equal(fd.complete,false);assert.match(fd.maps.river.error,/^VMM's map service \(waterinfo\.be\) did not answer within 7 s \(asked twice\)$/);
assert.deepEqual(fd.retry.maps,["river"]);assert.equal(fd.highest_class,undefined,"observed C is not the maximum when a map is missing");
assert.equal(fd.highest_observed_class,"C");assert.equal(fd.highest_class_verified,false);
assert.deepEqual(fd.highest_class_range,{minimum:"C",maximum:"D"});
assert.match(fd.key_facts.join(" "),/overall point class could be C or D/);
assert.equal(fl.highest_class_verified,true);assert.deepEqual(fl.highest_class_range,{minimum:"D",maximum:"D"});
assert.equal(fl.maps.rain.evidence,"no_intersection");assert.equal(fl.maps.rain.matched_features,0);
assert.equal(fl.maps.river.evidence,"mapped_gridcode");assert.equal(fl.maps.river.matched_features,2);
assert.match(fl.assessment_scope,/not an official parcel/);
// Only a successful empty results array, or an explicit numeric 0, means A.
const hit=v=>({layerId:0,attributes:{gridcode:v}});
for(const invalid of [null,undefined,{},false,{results:null},{results:{}},{results:[],exceededTransferLimit:true},{results:[{}]},
  ...[null,"",false,true," 0","0.0","NaN",4,-1,1.5,undefined,[]].map(v=>({results:[hit(v)]})),
  {results:[hit(2),hit(null)]},{results:[{layerId:1,attributes:{gridcode:0}}]},{results:[hit(3)],exceededTransferLimit:true}]){
  const res=interpretFloodIdentify(invalid);
  assert.ok(res.error,JSON.stringify(invalid));assert.equal(res.code,undefined);
}
assert.deepEqual(interpretFloodIdentify({results:[]}),{code:0,evidence:"no_intersection",features:0});
assert.deepEqual(interpretFloodIdentify({results:[hit(0)]}),{code:0,evidence:"mapped_gridcode",features:1});
assert.deepEqual(interpretFloodIdentify({results:[hit("1"),hit(3)]}),{code:3,evidence:"mapped_gridcode",features:2});
const floodWith=async values=>floodRisk(makeDovClient({fetchImpl:fake([
  [u=>u.pathname.startsWith("/geolocation"),geo],[u=>u.hostname==="inspirepub.waterinfo.be",u=>{
    const i=u.pathname.includes("fluviaal")?0:u.pathname.includes("pluviaal")?1:2;
    return new Response(JSON.stringify(values[i]));
  }],[u=>u.pathname==="/VRBG2025/wfs",vrbg]
])}),{latitude:50.879,longitude:4.701},{assets});
for(const code of [0,1,2,3]){
  const cls="ABCD"[code],r=await floodWith([{results:[hit(code)]},{results:[]},{results:[hit(null)]}]);
  assert.equal(r.complete,false);
  assert.equal(r.highest_observed_class,cls);
  assert.equal(r.highest_class,code===3?"D":undefined);
  assert.equal(r.highest_class_verified,code===3);
  assert.deepEqual(r.highest_class_range,{minimum:cls,maximum:"D"});
  assert.ok(r.maps.sea.error);assert.equal(r.maps.sea.class,undefined);
  assert.doesNotMatch(r.key_facts.join(" "),/Not flood-prone on any of the three/);
}
const none=await floodWith([{}, {results:[hit(false)]}, {results:[],exceededTransferLimit:true}]);
assert.equal(none.complete,false);assert.ok(none.error);assert.equal(none.highest_class,undefined);
assert.deepEqual(Object.keys(none.map_errors),["river","rain","sea"]);
assert.equal(none.retry_after_seconds,undefined);
const allDown=await floodRisk(makeDovClient({fetchImpl:fake([[u=>u.pathname.startsWith("/geolocation"),geo],[u=>u.hostname==="inspirepub.waterinfo.be",timeout],[u=>u.pathname==="/VRBG2025/wfs",vrbg]])}),{latitude:50.879,longitude:4.701},{assets});
assert.match(allDown.error,/did not answer after retry/);
assert.equal(allDown.retry_after_seconds,60);

console.log(JSON.stringify({ok:true,live:"coordinates/addresses/statbel-tables/statistics/prices/labour/air/flood"}));

 // A stale first six must not prevent a current BC/O3 station later in the list.
 {
   const inventory=JSON.stringify(Array.from({length:24},(_,i)=>({properties:{id:i+1,label:"adaptive "+(i+1)},geometry:{coordinates:[4.701-i*.003,50.881]}})));
   const phenomena=["Nitrogen dioxide","Particulate Matter < 2.5","Particulate Matter < 10","Ozone","Black Carbon"];
   const data=u=>new Response(JSON.stringify(phenomena.map(label=>({parameters:{phenomenon:{label}},uom:"µg/m³",lastValue:{timestamp:Number(u.searchParams.get("station"))===21?now-600e3:now-7*86400e3,value:1}}))));
   const result=await airQuality(makeDovClient({maxRequests:36,fetchImpl:fake([[u=>u.pathname.startsWith("/geolocation"),geo],[u=>u.hostname==="geo.irceline.be"&&u.pathname==="/wms",wms],[u=>u.pathname.endsWith("/stations"),inventory],[u=>u.pathname.endsWith("/timeseries"),data],[u=>u.pathname==="/VRBG2025/wfs",vrbg]])}),{address:"Grote Markt 1, 3000 Leuven"},{assets});
   assert.equal(result.nearest_current_by_pollutant.bc.station,"adaptive 21");
   assert.equal(result.nearest_current_by_pollutant.o3.station,"adaptive 21");
   assert.equal(result.station_search.checked_count,24);
   assert.equal(result.bc_model_quality.verification_status,"suspect_pending_publisher_confirmation");
 }

 // Regression from Liège, Namur and Charleroi: shared 3.7 h delayed local
 // readings beat geographically remote current ozone, without redefining current.
 {
   const inventory=JSON.stringify([
     {properties:{id:1,label:"near delayed"},geometry:{coordinates:[4.711,50.879379]}},
     {properties:{id:2,label:"second delayed"},geometry:{coordinates:[4.749,50.879379]}},
     {properties:{id:3,label:"distant current"},geometry:{coordinates:[5.075,50.879379]}},
     {properties:{id:4,label:"near stale"},geometry:{coordinates:[4.701,50.879379]}}
   ]);
   const all=["Nitrogen dioxide","Particulate Matter < 2.5","Particulate Matter < 10","Ozone","Black Carbon"];
   const data=u=>{
     const id=Number(u.searchParams.get("station"));
     const phenomena=id===1?all.filter(p=>p!=="Ozone"):id===3?["Ozone"]:all;
     const age=id===4?12:id===3?1:3.7;
     return new Response(JSON.stringify(phenomena.map(label=>({parameters:{phenomenon:{label}},uom:"µg/m³",lastValue:{timestamp:now-age*3600e3,value:1}}))));
   };
   const run=(fetchData)=>airQuality(makeDovClient({maxRequests:36,fetchImpl:fake([[u=>u.pathname.startsWith("/geolocation"),geo],[u=>u.hostname==="geo.irceline.be"&&u.pathname==="/wms",wms],[u=>u.pathname.endsWith("/stations"),inventory],[u=>u.pathname.endsWith("/timeseries"),fetchData],[u=>u.pathname==="/VRBG2025/wfs",vrbg]])}),{address:"Grote Markt 1, 3000 Leuven"},{assets});
   const result=await run(data);
   for(const p of ["no2","pm25","pm10","bc"]){
     const x=result.nearest_local_by_pollutant[p];
     assert.equal(x.station,"near delayed");assert.equal(x.freshness,"delayed");assert.equal(x.age_hours,3.7);
     assert.equal(x.stale,undefined);assert.equal(x.spatial_scope,"local");
     assert.equal(result.nearest_current_by_pollutant[p],undefined);
   }
   assert.equal(result.nearest_local_by_pollutant.o3.station,"second delayed");
   assert.equal(result.nearest_current_by_pollutant.o3.station,"distant current");
   assert.equal(result.nearest_current_by_pollutant.o3.spatial_scope,"regional_context");
   assert.ok(result.key_facts.some(f=>/Latest available local station observations \(delayed, not current\): near delayed.*3\.7 h old.*NO2 1.*PM2\.5 1.*PM10 1/.test(f)));
   assert.ok(!result.key_facts.some(f=>f.includes("distant current")));
   assert.equal(result.station_reporting_delay_evidence.cohorts[0].local_station_count,2);
   assert.equal(result.station_pollutants_without_current_local_observation.length,5);
   assert.match(result.station_pollutants_without_current_observation_scope,/all checked stations/);
   assert.deepEqual(result.station_pollutants_without_recent_local_observation,[]);
   assert.equal(result.complete,false);
   // A local current NO2 observation takes priority over an otherwise closer
   // delayed station for the same pollutant; a 12 h old value is never promoted.
   const mixedLocal=await run(async u=>{
     const response=await data(u),rows=await response.json();
     if(u.searchParams.get("station")==="2")for(const row of rows)if(row.parameters.phenomenon.label==="Nitrogen dioxide")row.lastValue.timestamp=now-3600e3;
     return new Response(JSON.stringify(rows));
   });
   assert.equal(mixedLocal.nearest_local_by_pollutant.no2.station,"second delayed");
   assert.equal(mixedLocal.nearest_local_by_pollutant.no2.freshness,"current");
   assert.equal(mixedLocal.nearest_local_by_pollutant.pm25.station,"near delayed");
   assert.ok(mixedLocal.key_facts.some(f=>f.startsWith("Current local station observations")));
 }
