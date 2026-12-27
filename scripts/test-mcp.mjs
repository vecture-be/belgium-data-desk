import assert from "node:assert/strict";
import {createHmac} from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildIndex, inheritCuratedLicences, reviewedCoverage, writeIndex, loadCuratedItems } from "./build-mcp-index.mjs";
import { handleMcp, idShard, prefixKey, publicOrigin, tokenize, tokenShard, withPrecision, normalizeSearchIntent, stripDownstreamContext, historicalQueryHint, mcpTrafficClass, researchHits, researchDocument } from "../mcp-server.mjs";
import worker, { makePreviewFile } from "../worker.mjs";
import { AUTHORITIES, authoritiesFor, vatStatisticsIntent, municipalPvIntent, PV_REGIONAL_SOURCES } from "../public/dataset-authority-v1.mjs";
import { expandWord } from "../public/dataset-synonyms-v1.mjs";

assert.deepEqual(tokenize("Bevolking per gemeente — population of the Région"),["bevolking","gemeente","population","region"]);
assert.equal(normalizeSearchIntent("How many people live in Gent?"),"population Gent");
assert.equal(normalizeSearchIntent("How many residents are there in Leuven?"),"population Leuven");
assert.equal(normalizeSearchIntent("number of people living in Brugge"),"population Brugge");
assert.equal(normalizeSearchIntent("Live train arrivals in Gent"),"Live train arrivals in Gent");
for(const query of ["ventes immobilières arrondissement","verkoop onroerende goederen arrondissement","ventes de biens immobiliers par arrondissement","verkopen van onroerende goederen per arrondissement"]){
  assert.deepEqual(tokenize(normalizeSearchIntent(query)),["sales","real","estate","district"]);
}
assert.equal(normalizeSearchIntent("vente de biens immobiliers par commune"),"vente de biens immobiliers par commune");
assert.equal(normalizeSearchIntent("inventaire du patrimoine immobilier par arrondissement"),"inventaire du patrimoine immobilier par arrondissement");
assert.equal(normalizeSearchIntent("verkoop onroerende goederen"),"verkoop onroerende goederen");
assert.deepEqual(tokenize(normalizeSearchIntent("ventes immobilières arrondissement Namur")),["sales","real","estate","district","namur"]);
assert.equal(prefixKey("bevolking"),"~bevolk");assert.equal(prefixKey("gas"),null);
for(const [plural,singular] of [["reports","report"],["rapports","rapport"],["verslagen","verslag"],["jaarverslagen","jaarverslag"]]){
  assert.ok(expandWord(plural).includes(singular));
  assert.ok(expandWord(singular).includes(plural));
}
assert.ok(!expandWord("reporting").includes("report"),"reporting process is not the same as report");
assert.ok(!expandWord("zonnepanelen").includes("solar"),"solar irradiance is not a photovoltaic installation");
assert.ok(expandWord("zonnepanelen").includes("photovoltaic"));
{
 const {topicOf,catalogueTopicOf}=await import("../public/dataset-taxonomy-v1.mjs");
 const refnis={title:"REFNIS code table — 2025",topic:"transport",curated:true,euThemes:["TRAN"]};
 assert.equal(topicOf(refnis),"places");
 assert.equal(catalogueTopicOf(refnis),"places");
}
assert.equal(tokenShard("~bevolk"),"be");assert.equal(idShard("national:x").length,2);
// a hand-reviewed record without a licence takes the licence of a record of the same publisher that links the same dataset
{const [cur]=inheritCuratedLicences([{id:"curated:x",curated:true,provider:"Publisher Example",license:"",officialUrl:"https://p.example/ds/a/?flg=en",distributions:[]},{id:"harvest:x",provider:"Publisher Example",license:"CC BY 4.0",licenseFamily:"open",officialUrl:"https://p.example/ds/a/"},{id:"harvest:y",license:"CC0",officialUrl:"https://p.example/ds/b/"}]);
 assert.equal(cur.license,"CC BY 4.0");assert.equal(cur.licenseFrom,"harvest:x");}

// Publisher-level frequency is not a dataset licence; identical resource IDs
// with contradictory labels are also not sufficient evidence for open reuse.
{
 const majority=Array.from({length:20},(_,i)=>({id:"harvest:majority-"+i,provider:"Publisher Example",license:"CC BY 4.0",licenseFamily:"open",officialUrl:"https://p.example/ds/"+i}));
 const cur={id:"curated:generic",curated:true,title:"Example reference",provider:"Publisher Example",license:"",officialUrl:"https://p.example/en/open-data",distributions:[]};
 const built=buildIndex([cur,...majority]);
 const x=built.docs.find(d=>d.id===cur.id);
 assert.equal(x.lf,"unknown");assert.equal(x.l,"");assert.equal(x.ls.share_pct,100);assert.equal(x.ls.records_checked,20);
 const a={...cur,officialUrl:"https://p.example/ds?id=one"},b={...majority[0],officialUrl:"https://p.example/ds?id=two"};
 assert.equal(inheritCuratedLicences([a,b])[0].license,"","query parameters may identify different datasets");
 const conflict=inheritCuratedLicences([a,{...b,officialUrl:a.officialUrl},{...b,id:"harvest:other",officialUrl:a.officialUrl,license:"CC BY-NC 4.0",licenseFamily:"non-commercial"}])[0];
 assert.equal(conflict.license,"");assert.equal(conflict.licenceConflict.length,2);
}
// Distinguish access instructions from downloadable file data.
{
 const {distributionKind}=await import("./distribution-kind.mjs");
 const {buildRelayIndex,relayId}=await import("./relay-index-lib.mjs");
 const kbo="https://economie.fgov.be/en/themes/enterprises/crossroads-bank-enterprises/services-everyone/public-data-available-reuse/cbe-open-data";
 const csv="https://example.be/explore/dataset/a/download/?format=csv";
 const wfs="https://geo.example.be/wfs?service=WFS&request=GetFeature&outputFormat=csv";
 const bounded="https://example.be/api/records?limit=20";
 assert.equal(distributionKind({name:"Complete CSV",format:"bulk file",url:kbo,access:"registration + terms"},true),"restricted_access");
 assert.equal(distributionKind({format:"CSV",url:"https://statbel.fgov.be/en/open-data"},true),"landing_page");
 assert.equal(distributionKind({format:"CSV",url:csv},true),"download");
 assert.equal(distributionKind({format:"WFS CSV",url:wfs},true),"download");
 assert.equal(distributionKind({format:"JSON",url:bounded}),"service");
  assert.equal(distributionKind({format:"JSON",url:"https://geo.example.be/collections/pfas/queryables?f=json"}),"service");
  assert.equal(distributionKind({format:"JSON Schema",url:"https://geo.example.be/schema.json"}),"service");
 const {index}=buildRelayIndex([{id:"curated:restricted",distributions:[["Complete CSV","bulk file","daily","registration + terms",kbo]]},{id:"real",distributions:[{name:"CSV",format:"CSV",url:csv}]}]);
 assert.ok(!index[relayId(kbo)]);assert.ok(index[relayId(csv)]);
}
{
 const {toDocs}=await import("./build-mcp-index.mjs");
 const {freshness}=await import("./dataset-card.mjs");
 const r={id:"harvest:ods:date-roles",title:"Parking",provider:"City of Ghent",dataProcessedAt:"2026-12-09T10:00:00Z",metadataProcessedAt:"2026-10-01",catalogueModifiedAt:"2026-09-01",updatedAt:"2026-12-09",description:"Description ".repeat(100)};
 const {light,detail}=toDocs(r,{});
 assert.equal(light.u,"2026-12-09");assert.equal(light.ub,"data_processing");
 assert.deepEqual(detail.pd,{data_processed_at:"2026-12-09",metadata_processed_at:"2026-10-01",catalogue_modified_at:"2026-09-01"});
 assert.equal(detail.dt,1);assert.ok(detail.d.length<=600);
 const fr=freshness(r);assert.equal(fr.metadata_updated,"2026-09-01");assert.equal(fr.data_processed_at,"2026-12-09");
 assert.equal(freshness({...r,catalogueModifiedAt:null}).metadata_updated,null);
 const meta=toDocs({...r,dataProcessedAt:null,updatedAt:"2026-10-01"},{});assert.equal(meta.light.ub,"metadata_processing");
}
{
 const {publisherDescriptionEvidence,descriptionUpdateCycle}=await import("../public/publisher-description-evidence-v1.mjs");
 const {toDocs}=await import("./build-mcp-index.mjs");
 const empty={update_cycle:"not declared by the publisher",update_cycle_declared:false};
 const parking=publisherDescriptionEvidence("Gegevens over de parkings en hun bezetting in realtime. Deze dataset wordt om de 3 minuten geüpdatet.");
 assert.deepEqual([parking.refresh_interval.count,parking.refresh_interval.unit],[3,"minute"]);
 assert.equal(descriptionUpdateCycle(empty,parking).update_cycle,"every 3 minutes");
 const trees=publisherDescriptionEvidence("Op dit portaal wordt deze dataset normaal gezien iedere dag vernieuwd. Bij de Groendienst loopt een nieuw beheertraject waardoor de data momenteel niet wordt vernieuwd. Belangrijk om te weten is dat deze inventaris nog niet compleet is!");
 assert.equal(trees.refresh_interval.normal_only,true);assert.ok(trees.suspension);assert.ok(trees.incomplete_inventory);
 assert.equal(descriptionUpdateCycle(empty,trees).update_cycle_status,"publisher_reports_suspension");
 assert.equal(descriptionUpdateCycle({update_cycle:"daily",update_cycle_code:"DAILY"},trees).update_cycle,"daily");
 assert.equal(publisherDescriptionEvidence("Measurements are grouped every 5 minutes."),null);
 assert.equal(publisherDescriptionEvidence("This dataset is not updated daily."),null);
 assert.equal(publisherDescriptionEvidence("No Data waarde: NaN Van 19 tot en met 21 maart is er geen data vanwege een defect.").missing_value_marker.value,"NaN");
 assert.equal(publisherDescriptionEvidence("Deze query wordt dagelijks uitgevoerd om deze dataset up te daten.").refresh_interval.unit,"day");
 assert.equal(publisherDescriptionEvidence("Cette base est mise à jour toutes les 5 minutes.").refresh_interval.count,5);
 assert.equal(publisherDescriptionEvidence("Updated every 5 minutes. Refreshed every hour.").refresh_interval_ambiguous,true);
 assert.equal(publisherDescriptionEvidence("Updates are not suspended."),null);
 assert.equal(publisherDescriptionEvidence("Measurements are collected every 5 minutes and updated monthly."),null);
 const record={id:"test:desc",title:"parking",provider:"Test",description:"Unrelated text. ".repeat(45)+"Deze dataset wordt om de 3 minuten geüpdatet."};
 const {detail}=toDocs(record,{});assert.equal(detail.de.refresh_interval.count,3);assert.equal(detail.dt,1);assert.ok(detail.d.length<=600);
}
const d=(format,url)=>({format,url,name:format});
const items=[
  {id:"national:1",title:"Bevolking per gemeente",provider:"Statbel",description:"Population by municipality",dataKind:"dataset",topic:"population",licenseFamily:"open",license:"CC BY",tier:"ready",probe:{at:"2026-10-02",n:1,ok:1,mm:0,cors:1},distributions:[d("CSV","https://statbel.example/pop.csv")],formats:["CSV"],fields:[{name:"nis"},{name:"pop"}]},
  {id:"national:2",title:"Bevolkingsaantal historiek",provider:"Statbel",description:"",dataKind:"publication",topic:"population",licenseFamily:"unknown",distributions:[d("PDF","https://statbel.example/h.pdf")],formats:["PDF"]},
  {id:"national:3",title:"Luchtkwaliteit stations",provider:"VMM",description:"Air quality stations",dataKind:"dataset",topic:"environment",licenseFamily:"non-commercial",license:"CC BY-NC",tier:"download",distributions:[d("CSV","https://vmm.example/air.csv")],formats:["CSV"]},
  {id:"national:5",title:"Census 2021 - Bevolking naar leeftijd",provider:"Statbel",dataKind:"dataset",topic:"population",licenseFamily:"open",seriesId:"series:census",distributions:[d("CSV","https://statbel.example/c1.csv")],formats:["CSV"]},
  {id:"national:6",title:"Census 2021 - Bevolking naar geslacht",provider:"Statbel",dataKind:"dataset",topic:"population",licenseFamily:"open",seriesId:"series:census",distributions:[d("CSV","https://statbel.example/c2.csv")],formats:["CSV"]},
  {id:"national:7",title:"Municipal council election results",provider:"FPS Interior",description:"Results by municipality",dataKind:"dataset",topic:"government",licenseFamily:"open",tier:"ready",distributions:[d("CSV","https://ibz.example/e.csv")],formats:["CSV"]},
  {id:"national:8",title:"Same title",provider:"Pub",dataKind:"dataset",topic:"other",distributions:[d("CSV","https://p.example/1.csv")]},
  {id:"national:9",title:"Same title",provider:"Pub",dataKind:"dataset",topic:"other",distributions:[d("CSV","https://p.example/2.csv")]},
  {id:"national:4",title:"Bevolking kaartlaag",provider:"NGI",dataKind:"map-service",topic:"places",licenseFamily:"open",distributions:[d("WMS","https://ngi.example/wms")],formats:["WMS"]}
];
const relay={["f_"+"0".repeat(32)]:{}};
const dir=fs.mkdtempSync(path.join(os.tmpdir(),"mcp-"));
const built=buildIndex(items,{relay});
const {datasetTopicCounts}=await import("./build-mcp-index.mjs");
const scoped=buildIndex([...items,{id:"national:api",title:"Data API",provider:"Example",dataKind:"service",topic:"economy",distributions:[d("API","https://example.be/api")]}]);
const [dsStart,dsEnd]=scoped.ranges.datasets;
assert.equal(Object.values(datasetTopicCounts(scoped)).reduce((a,b)=>a+b,0),dsEnd-dsStart,"topic totals reconcile to the search scope, not the literal dataKind");
assert.equal(Object.values(datasetTopicCounts(built)).reduce((a,b)=>a+b,0),built.ranges.datasets[1]-built.ranges.datasets[0]);

writeIndex(path.join(dir,"mcp"),built,{records:items.length,ranges:built.ranges,scopes:{datasets:{count:2}},links_last_checked:"2026-10-02"});
let reads=0;
const env={ASSETS:{fetch:async req=>{reads++;const f=path.join(dir,new URL(req.url).pathname);return fs.existsSync(f)?new Response(fs.readFileSync(f),{headers:{"content-type":"application/json"}}):new Response("nf",{status:404})}}};
const rpc=async(method,params,id=1)=>{
  const r=await worker.fetch(new Request("https://desk.example/mcp",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({jsonrpc:"2.0",id,method,params})}),env);
  return{status:r.status,body:r.status===202?null:await r.json()};
};

const init=await rpc("initialize",{protocolVersion:"2025-03-26",capabilities:{},clientInfo:{name:"t",version:"1"}});
assert.equal(init.body.result.protocolVersion,"2025-03-26");assert.ok(init.body.result.capabilities.tools);
const note=await worker.fetch(new Request("https://desk.example/mcp",{method:"POST",body:JSON.stringify({jsonrpc:"2.0",method:"notifications/initialized"})}),env);
assert.equal(note.status,202);

{ // Only the holder of a configured test secret may sign short-lived self-test requests.
  const secret="unit-test-token-0123456789abcdef0123456789";
  const timestamp=String(Math.floor(Date.now()/1000));
  const body=JSON.stringify({jsonrpc:"2.0",id:13,method:"tools/call",
    params:{name:"search_datasets",arguments:{query:"bevolking"}}});
  const request=(at=timestamp,signingKey=secret)=>new Request("https://desk.example/mcp",{
    method:"POST",body,headers:{
      "x-bdd-test-timestamp":at,
      "x-bdd-test-signature":createHmac("sha256",signingKey).update(at+"\n"+body).digest("hex")
    }
  });
  assert.equal(await mcpTrafficClass(request(),{MCP_TEST_TOKEN:secret},body),"self_test");
  assert.equal(await mcpTrafficClass(request(),{},body),"unclassified");
  assert.equal(await mcpTrafficClass(request(),{MCP_TEST_TOKEN:"short"},body),"unclassified");
  assert.equal(await mcpTrafficClass(request(timestamp,"wrong-key"),{MCP_TEST_TOKEN:secret},body),"unclassified");
  assert.equal(await mcpTrafficClass(request(String(Number(timestamp)-600)),{MCP_TEST_TOKEN:secret},body),"unclassified");
  assert.equal(await mcpTrafficClass(request(),{MCP_TEST_TOKEN:secret},body+"altered"),"unclassified");
  const points=[],logs=[],oldInfo=console.info;
  try{
    console.info=(...parts)=>logs.push(parts.join(" "));
    const tracked={...env,MCP_TEST_TOKEN:secret,MCP_DIAGNOSTICS_SAMPLE_RATE:"1",
      MCP_USAGE:{writeDataPoint:point=>points.push(point)}};
    const signedResponse=await handleMcp(request(),tracked);
    assert.equal(signedResponse.status,200);
    const signedResult=(await signedResponse.json()).result;
    const unsignedResponse=await handleMcp(new Request("https://desk.example/mcp",{method:"POST",body}),tracked);
    assert.equal(unsignedResponse.status,200);
    const unsignedResult=(await unsignedResponse.json()).result;
    assert.deepEqual(points.map(x=>x.blobs[5]),["self_test","unclassified"]);
    assert.deepEqual(points.map(x=>x.doubles[3]),[signedResult,unsignedResult].map(r=>r.content.filter(c=>c.type==="text").reduce((n,c)=>n+Buffer.byteLength(c.text,"utf8"),0)));
    assert.ok(points.every(x=>x.doubles[3]>0));
    assert.ok(points.every(x=>!JSON.stringify(x).includes("bevolking")&&!JSON.stringify(x).includes(secret)),"usage metrics contain no raw query or secret");
    assert.ok(logs.some(x=>x.includes("bdd.mcp.tool")&&x.includes('"tool":"search_datasets"')));
    assert.ok(logs.every(x=>!x.includes("bevolking")&&!x.includes(secret)),"diagnostic logs never expose the query or secret");
  }finally{console.info=oldInfo}
}
const list=await rpc("tools/list");
assert.deepEqual(list.body.result.tools.map(t=>t.name).sort(),["air_quality","bankruptcy_statistics","belgian_statistics","catalogue_overview","contact_publisher","electricity_grid","fetch","flood_risk","get_dataset","get_subsurface_record","heritage_at_location","historical_statistics","preview_dataset","query_structured_dataset","real_estate_prices","river_levels","search","search_datasets","search_subsurface","send_feedback","subsurface_at_location","train_punctuality","vat_enterprise_statistics","weather","zoning_at_location"]);
// Anthropic directory requirements: every tool has a title, readOnlyHint/destructiveHint annotations and a name of at most 64 characters.
assert.ok(list.body.result.tools.every(t=>t.title&&t.annotations.title&&t.annotations.readOnlyHint===(t.name!=="send_feedback")&&t.annotations.destructiveHint===false&&t.name.length<=64));
// only preview_dataset (a publisher's server) and the two DOV tools (DOV's services) reach outside (openWorldHint); the rest answer from the static index
assert.deepEqual(list.body.result.tools.filter(t=>t.annotations.openWorldHint).map(t=>t.name),["preview_dataset","subsurface_at_location","get_subsurface_record","search_subsurface","belgian_statistics","air_quality","flood_risk","heritage_at_location","zoning_at_location","river_levels","weather","train_punctuality","electricity_grid"]);
// a subsurface question in search points to the live DOV tool; other searches do not
assert.equal((await rpc("tools/call",{name:"search_datasets",arguments:{query:"grondwater boringen"}})).body.result.structuredContent.related_tool.name,"subsurface_at_location");
assert.equal((await rpc("tools/call",{name:"search_datasets",arguments:{query:"bevolking"}})).body.result.structuredContent.related_tool.name,"belgian_statistics");
assert.equal((await rpc("tools/call",{name:"search_datasets",arguments:{query:"luchtkwaliteit"}})).body.result.structuredContent.related_tool.name,"air_quality");
assert.equal((await rpc("tools/call",{name:"search_datasets",arguments:{query:"census"}})).body.result.structuredContent.related_tool,undefined);

// default scope is datasets: the publication and map layer with the same word are excluded, ranking puts the checked dataset first
const s1=(await rpc("tools/call",{name:"search_datasets",arguments:{query:"bevolking"}})).body.result.structuredContent;
assert.equal(s1.results[0].id,"national:1");
assert.equal(s1.results.filter(r=>/Census/.test(r.title)).length,1,"series members collapse to one result");
assert.equal(s1.results.find(r=>/Census/.test(r.title)).more_in_collection,1);
assert.equal(s1.results[0].access_tier,"ready");
// inflection / compound words are found through the prefix fallback
const s2=(await rpc("tools/call",{name:"search_datasets",arguments:{query:"bevolkingsaantal",scope:"publications"}})).body.result.structuredContent;
assert.equal(s2.results[0].id,"national:2");
// description words, scope=all, filters
const s3=(await rpc("tools/call",{name:"search_datasets",arguments:{query:"bevolking",scope:"all"}})).body.result.structuredContent;
assert.equal(s3.results.length,4);assert.equal(s3.results[0].id,"national:1");
const s4=(await rpc("tools/call",{name:"search_datasets",arguments:{query:"air quality",open_licence_only:true}})).body.result.structuredContent;
assert.equal(s4.results.length,0,"non-commercial licence is excluded by open_licence_only");
{ // Strict search must exclude conflict evidence even for an otherwise open record.
 const cdir=fs.mkdtempSync(path.join(os.tmpdir(),"mcp-licence-")),b=buildIndex([
  {id:"national:conflict",title:"Special reference alpha",provider:"Pub",dataKind:"dataset",license:"CC BY",licenseFamily:"open",licenceConflict:["CC BY","CC BY-NC"]},
  {id:"national:confirmed",title:"Special reference beta",provider:"Pub",dataKind:"dataset",license:"CC BY",licenseFamily:"open"}]);
 writeIndex(path.join(cdir,"mcp"),b,{records:2,ranges:b.ranges});
 const ce={ASSETS:{fetch:async req=>{const p=path.join(cdir,new URL(req.url).pathname);return fs.existsSync(p)?new Response(fs.readFileSync(p)):new Response("",{status:404})}}};
 const req=async args=>(await (await handleMcp(new Request("https://desk.example/mcp",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({jsonrpc:"2.0",id:1,method:"tools/call",params:{name:"search_datasets",arguments:args}})}),ce)).json()).result.structuredContent;
 assert.deepEqual((await req({query:"special reference",open_licence_only:true})).results.map(x=>x.id),["national:confirmed"]);
 assert.equal((await req({query:"special reference"})).results.find(x=>x.id==="national:conflict").licence_conflict,true);
 fs.rmSync(cdir,{recursive:true,force:true});
}

// A solar radiation monitoring map is not a map of photovoltaic installations.
{
 const cdir=fs.mkdtempSync(path.join(os.tmpdir(),"mcp-pv-"));
 try{
  const b=buildIndex([
   {id:"harvest:solar",title:"SUVIM station network INSPIRE (WMS)",description:"Solar ultraviolet visible irradiance monitoring network",provider:"NGI",dataKind:"map-service",topic:"energy"},
   {id:"harvest:pv",title:"Photovoltaic installations",description:"Installed photovoltaic panels",provider:"Example",dataKind:"map-service",topic:"energy"},
   {id:"harvest:prefix",title:"Zonnestraling en zonnepaneelonderzoek",description:"Solar radiation",provider:"Example",dataKind:"map-service",topic:"energy"},
   {id:"harvest:pv-fr",title:"Installations photovoltaïques",description:"Puissance installée par commune",provider:"Example",dataKind:"map-service",topic:"energy"},
   {id:"harvest:pv-nl",title:"Zonnepanelen per gemeente",description:"Geïnstalleerd vermogen",provider:"Example",dataKind:"map-service",topic:"energy"},
   {id:"harvest:advert",title:"Panneaux publicitaires par commune",provider:"Example",dataKind:"map-service",topic:"places"},
   {id:"harvest:pv-proces",title:"PV des infractions par commune",provider:"Example",dataKind:"map-service",topic:"government"}
  ]);
  writeIndex(path.join(cdir,"mcp"),b,{records:b.docs.length,ranges:b.ranges});
  const ce={ASSETS:{fetch:async req=>{const p=path.join(cdir,new URL(req.url).pathname);return fs.existsSync(p)?new Response(fs.readFileSync(p)):new Response("",{status:404})}}};
  for(const query of ["zonnepanelen","solar panels","panneaux photovoltaïques","installed photovoltaic capacity municipality"]){
    const res=(await (await handleMcp(new Request("https://desk.example/mcp",{method:"POST",body:JSON.stringify({jsonrpc:"2.0",id:1,method:"tools/call",params:{name:"search_datasets",arguments:{query,scope:"maps"}}})}),ce)).json()).result.structuredContent;
    assert.deepEqual(res.results.map(x=>x.id).sort(),["harvest:pv","harvest:pv-fr","harvest:pv-nl"],query);
  }
 }finally{fs.rmSync(cdir,{recursive:true,force:true})}
}
// Reviewed regional source discovery: different stock measures, geographies and
// reporting-year evidence must not collapse into an apparent national total.
{
  const cdir=fs.mkdtempSync(path.join(os.tmpdir(),"mcp-pv-regions-"));
  try{
    const base={dataKind:"dataset",topic:"energy",license:"CC BY",licenseFamily:"open"};
    const pvSources=Object.values(PV_REGIONAL_SOURCES).flat();
    const b=buildIndex([...pvSources.map(s=>({...base,id:s.id,title:"Reviewed "+s.region+" "+s.measure,provider:s.region,temporal:{start:s.region==="flanders"?"2026-01-01":"2025-01-01",end:s.region==="flanders"?"2026-12-31":"2025-12-31"},...(s.region==="flanders"?{license:"Custom Fluvius terms",licenseFamily:"custom"}:{})})),
      {...base,id:"national:forecast",title:"Photovoltaic forecast by municipality",provider:"Elia"},
      {...base,id:"national:potential",title:"Photovoltaic potential by municipality",provider:"Example"},
      {...base,id:"national:subsidy",title:"Photovoltaic subsidy by municipality",provider:"Example"},
      {...base,id:"national:recycling",title:"Photovoltaic recycling by municipality",provider:"Example"}]);
    writeIndex(path.join(cdir,"mcp"),b,{records:b.docs.length,ranges:b.ranges});
    const ce={ASSETS:{fetch:async req=>{const p=path.join(cdir,new URL(req.url).pathname);return fs.existsSync(p)?new Response(fs.readFileSync(p)):new Response("",{status:404})}}};
    const req=async args=>(await (await handleMcp(new Request("https://desk.example/mcp",{method:"POST",body:JSON.stringify({jsonrpc:"2.0",id:1,method:"tools/call",params:{name:"search_datasets",arguments:args}})}),ce)).json()).result.structuredContent;
    const all=await req({query:"photovoltaic installations Belgium municipality"});
    assert.equal(all.regional_coverage.national_completeness_established,false);
    assert.equal(all.regional_coverage.observation_verified,false);
    assert.deepEqual(all.results.map(x=>x.id),pvSources.map(x=>x.id));
    assert.deepEqual(researchHits(all,all.query),[]);
    assert.equal(all.results.find(x=>x.reviewed_source_scope.measure==="producer_client_count").source_role,"related_measure");
    const limit=await req({query:"zonnepanelen per gemeente",limit:1});
    assert.equal(limit.regional_coverage.omitted_for_limit,3);
    const br=await req({query:"panneaux photovoltaïques commune Bruxelles"});
    assert.deepEqual(br.results.map(x=>x.id),[PV_REGIONAL_SOURCES.brussels[0].id]);
    const capacity=await req({query:"puissance photovoltaïque par commune en Wallonie"});
    assert.deepEqual(capacity.results.map(x=>x.id),[PV_REGIONAL_SOURCES.wallonia[0].id]);
    const count=await req({query:"number of photovoltaic installations municipality Wallonia"});
    assert.deepEqual(count.results.map(x=>x.source_role),["related_measure"]);
    const excluded=await req({query:"photovoltaic capacity municipality Flanders",covers_year:2025});
    assert.equal(excluded.results.length,0);
    assert.match(excluded.regional_coverage.excluded_sources[0].reasons.join(" "),/coverage year/);
    const open=await req({query:"photovoltaic installations Belgium municipality",open_licence_only:true});
    assert.ok(open.results.every(x=>x.reviewed_source_scope.region!=="flanders"));
    assert.equal(open.regional_coverage.excluded_sources.length,1);
    assert.match((await req({query:"photovoltaic installations municipality 2025",covers_year:2026})).error,/conflicts/);
    for(const [query,id] of [["municipal photovoltaic recycling","national:recycling"],["solar panel subsidy municipality","national:subsidy"]]){
      const r=await req({query});
      assert.equal(r.regional_coverage,undefined);
      assert.deepEqual(r.results.map(x=>x.id),[id]);
    }
  }finally{fs.rmSync(cdir,{recursive:true,force:true})}
}
// Exact titles can identify many reporting editions, even when the lexical
// candidate pool is exhausted by an older edition or an unrelated title.
{
  const cdir=fs.mkdtempSync(path.join(os.tmpdir(),"mcp-editions-"));
  try{
    const title="Annual population by residence and age";
    const base={title,provider:"Example Statistics",dataKind:"dataset",topic:"population",license:"CC BY",licenseFamily:"open"};
    const editions=[
      ...Array.from({length:65},(_,i)=>({...base,id:"national:edition-"+i,temporal:{start:(1950+i)+"-01-01",end:(1950+i)+"-12-31"},tier:"ready"})),
      {...base,id:"national:2026",temporal:{start:"2026-01-01",end:"2026-12-31"},tier:"download"},
      {...base,id:"national:2026-copy",temporal:{start:"2026-01-01",end:"2026-12-31"},tier:"metadata"},
      {...base,id:"national:2025-h1",temporal:{start:"2025-01-01",end:"2025-06-30"},tier:"download"},
      {...base,id:"national:2025-h2",temporal:{start:"2025-07-01",end:"2025-12-31"},tier:"download"},
      {...base,id:"national:unknown",updatedAt:"2026-12-08",tier:"ready"},
      {...base,id:"national:foreign",provider:"Other publisher",temporal:{start:"2024-01-01",end:"2024-12-31"}},
      {...base,id:"national:publication",dataKind:"publication",temporal:{start:"2026-01-01",end:"2026-12-31"}},
      {...base,id:"national:other",title:title+" forecast",temporal:{start:"2030-01-01",end:"2030-12-31"}}];
    const b=buildIndex(editions);
    writeIndex(path.join(cdir,"mcp"),b,{records:b.docs.length,ranges:b.ranges});
    const ce={ASSETS:{fetch:async req=>{const p=path.join(cdir,new URL(req.url).pathname);return fs.existsSync(p)?new Response(fs.readFileSync(p)):new Response("",{status:404})}}};
    const req=async args=>(await (await handleMcp(new Request("https://desk.example/mcp",{method:"POST",body:JSON.stringify({jsonrpc:"2.0",id:1,method:"tools/call",params:{name:"search_datasets",arguments:{query:title,...args}}})}),ce)).json()).result.structuredContent;
    const all=await req({limit:3});
    assert.equal(all.match_status,"exact_title");
    assert.deepEqual(all.results.map(x=>x.id),["national:2026","national:2025-h2","national:2025-h1"]);
    assert.equal(all.edition_selection.same_title_records,72);
    assert.equal(all.edition_selection.grouped_same_period_records,1);
    assert.equal(all.edition_selection.unreadable_records,0);
    assert.equal(all.edition_selection.not_evaluated_due_to_budget,0);
    assert.equal(all.edition_selection.eligible_records_evaluated,71);
    assert.equal(all.edition_selection.omitted_eligible_editions,67);
    assert.equal(all.edition_selection.excluded_reasons["outside requested scope"],1);
    assert.equal(all.results[0].edition_period.to,"2026-12-31");
    assert.deepEqual(researchHits(all,title).map(x=>x.id),all.results.map(x=>x.id));
    const historical=await req({covers_year:1950});
    assert.deepEqual(historical.results.map(x=>x.id),["national:edition-0"]);
    const halves=await req({covers_year:2025});
    assert.deepEqual(halves.results.map(x=>x.id),["national:2025-h2","national:2025-h1"]);
    const publication=await req({scope:"publications"});
    assert.deepEqual(publication.results.map(x=>x.id),["national:publication"]);
    const none=await req({covers_year:2030});
    assert.equal(none.match_status,"no_results");
    assert.equal(none.results.length,0);
    const exactId=await req({query:"national:edition-0"});
    assert.equal(exactId.results[0].id,"national:edition-0");
    assert.equal(exactId.results[0].match_basis,"exact_id");
  }finally{fs.rmSync(cdir,{recursive:true,force:true})}
}
// The 60-candidate ceiling must be applied AFTER every requested facet.
{
  const cdir=fs.mkdtempSync(path.join(os.tmpdir(),"mcp-facet-pool-"));
  try{
    const base={provider:"Example",dataKind:"dataset",tier:"ready",license:"CC BY",licenseFamily:"open"};
    const distractors=Array.from({length:75},(_,i)=>({...base,id:"national:noise-"+i,title:"Frost calibration "+i,topic:"energy",license:"CC BY-NC",licenseFamily:"non-commercial",languages:["fr"],temporal:{start:"2025-01-01",end:"2025-12-31"}}));
    const conflict={...base,id:"national:conflict",title:"Frost calibration conflict",topic:"economy",licenceConflict:["CC BY","CC BY-NC"],languages:["nl"],temporal:{start:"2024-01-01",end:"2024-12-31"}};
    const target={...base,id:"national:target",title:"Frost calibrations",topic:"economy",languages:["nl"],temporal:{start:"2024-01-01",end:"2024-12-31"},tier:"download"};
    const b=buildIndex([...distractors,conflict,target]);
    writeIndex(path.join(cdir,"mcp"),b,{records:b.docs.length,ranges:b.ranges});
    const ce={ASSETS:{fetch:async req=>{const p=path.join(cdir,new URL(req.url).pathname);return fs.existsSync(p)?new Response(fs.readFileSync(p)):new Response("",{status:404})}}};
    const req=async args=>(await (await handleMcp(new Request("https://desk.example/mcp",{method:"POST",body:JSON.stringify({jsonrpc:"2.0",id:1,method:"tools/call",params:{name:"search_datasets",arguments:{query:"frost calibration",limit:1,...args}}})}),ce)).json()).result.structuredContent;
    for(const filters of [{topic:"economy",open_licence_only:true},{open_licence_only:true},{covers_year:2024,language:"nl",open_licence_only:true},{topic:"economy",language:"nl",covers_year:2024,open_licence_only:true}]){
      assert.equal((await req(filters)).results[0]?.id,"national:target",JSON.stringify(filters));
    }
    assert.equal((await req({topic:"health"})).results.length,0);
    // Exact IDs still use the authoritative document-level filter.
    assert.equal((await req({query:"national:conflict",open_licence_only:true})).results.length,0);
  }finally{fs.rmSync(cdir,{recursive:true,force:true})}
}

// Unknown ends must behave consistently in exact-ID and keyword search.
{
  const cdir=fs.mkdtempSync(path.join(os.tmpdir(),"mcp-coverage-evidence-"));
  try{
    const base={provider:"IWEPS",dataKind:"dataset",topic:"population",tier:"download"};
    const items=[
      {...base,id:"national:census",title:"CENSUS 2011 : Taux de chômage administratif",temporal:{start:"2011-01-01",end:null}},
      {...base,id:"curated:continuing",title:"Continuing employment indicator",curated:true,temporal:{start:"2011-01-01",end:null,ongoing:true}},
      {...base,id:"national:measured",title:"Measured employment indicator",temporal:{start:"2011-01-01",end:null}},
      {...base,id:"national:planned",title:"Planning validity indicator",temporal:{start:"2011-01-01",end:"9999-01-01"}}
    ];
    const b=buildIndex(items);
    b.docs[b.ids.get("national:measured")].fy=[2020,2024];

    b.docs[b.ids.get("national:measured")].fyv=[2020,2024];
    const declared=b.docs[b.ids.get("curated:continuing")];
    declared.fyv=[2020,2024];
    writeIndex(path.join(cdir,"mcp"),b,{records:items.length,ranges:b.ranges});
    const ce={ASSETS:{fetch:async req=>{const p=path.join(cdir,new URL(req.url).pathname);return fs.existsSync(p)?new Response(fs.readFileSync(p)):new Response("",{status:404})}}};
    const call=async(name,args)=>(await (await handleMcp(new Request("https://desk.example/mcp",{method:"POST",body:JSON.stringify({jsonrpc:"2.0",id:1,method:"tools/call",params:{name,arguments:args}})}),ce)).json()).result.structuredContent;
    const search=async(query,covers_year)=>call("search_datasets",{query,covers_year});
    const old=await search("national:census",2011);
    assert.deepEqual(old.results[0].covers_years,[2011,2011]);assert.equal(old.results[0].coverage_basis,"start_only");
    assert.match(old.results[0].coverage_note,/end unknown/);
    const excluded=await search("national:census",2024);
    assert.equal(excluded.results.length,0);assert.deepEqual(excluded.excluded_exact_record.reasons,["requested coverage year not established"]);
    assert.ok(!(await search("CENSUS 2011",2024)).results.some(r=>r.id==="national:census"));
    assert.ok((await search("CENSUS 2011",2011)).results.some(r=>r.id==="national:census"));
    assert.equal((await search("curated:continuing",2024)).results[0].coverage_basis,"ongoing_description");
    assert.ok((await search("Continuing employment indicator",2024)).results.some(r=>r.id==="curated:continuing"));
    for(const q of ["national:measured","Measured employment indicator"]){
      const res=await search(q,2024),r=res.results.find(x=>x.id==="national:measured");
      assert.deepEqual(r.covers_years,[2011,2011]);assert.deepEqual(r.file_observed_years,[2020,2024]);
    }
    assert.equal((await search("national:measured",2015)).results.length,0);

    for(const q of ["national:measured","Measured employment indicator"]){
      assert.ok(!(await search(q,2022)).results.some(r=>r.id==="national:measured"),"gap in measured labels");
      assert.equal((await search(q,2024)).results.find(r=>r.id==="national:measured").requested_year_evidence.status,"observed_label");
    }
    const declaredGap=(await search("curated:continuing",2022)).results[0].requested_year_evidence;
    assert.equal(declaredGap.status,"declared_period");
    assert.equal(declaredGap.selected_file_label_not_observed,true);
    assert.equal((await search("national:planned",2024)).results.length,0);
    const detail=await call("get_dataset",{id:"national:planned"});
    assert.equal(detail.period.to,null);assert.equal(detail.period.planned_end,"9999-01-01");
    assert.equal(detail.period.coverage_basis,"start_only");
  }finally{fs.rmSync(cdir,{recursive:true,force:true})}
}

// Reviewed ZIP extends district coverage into 2018; the declared catalogue period must remain intact.
{
  const cdir=fs.mkdtempSync(path.join(os.tmpdir(),"mcp-reviewed-coverage-"));
  try{
    const manifest=JSON.parse(fs.readFileSync(new URL("../public/structured-data/property-counts/manifest.json",import.meta.url),"utf8"));
    const coverage=reviewedCoverage(manifest);
    fs.mkdirSync(path.join(cdir,"structured-data/property-counts"),{recursive:true});
    fs.writeFileSync(path.join(cdir,"structured-data/property-counts/manifest.json"),JSON.stringify(manifest));
    for(const area of ["44000","23000","11000"])fs.copyFileSync(new URL("../public/structured-data/property-counts/"+area+".json",import.meta.url),path.join(cdir,"structured-data/property-counts",area+".json"));
    const district="national:NodeID674",national="national:NodeID671";
    const mk=(id,title)=>({id,title,provider:"Statbel",dataKind:"dataset",topic:"economy",license:"CC BY",tier:"ready",
      temporal:{start:"1973-01-01",end:"2017-12-31"},distributions:[d("ZIP","https://statbel.example/"+id+".zip")]});
    const b=buildIndex([mk(district,"Sales of real estate by district"),mk(national,"Sales of real estate Belgium")],{observedCoverage:coverage});
    writeIndex(path.join(cdir,"mcp"),b,{records:2,ranges:b.ranges});
    const ce={ASSETS:{fetch:async req=>{const p=path.join(cdir,new URL(req.url).pathname);return fs.existsSync(p)?new Response(fs.readFileSync(p)):new Response("",{status:404})}}};
    const req=async args=>(await (await handleMcp(new Request("https://desk.example/mcp",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({jsonrpc:"2.0",id:1,method:"tools/call",params:{name:"search_datasets",arguments:args}})}),ce)).json()).result.structuredContent;
    for(const query of [district,"sales real estate district"]){
      const res=await req({query,covers_year:2018});
      assert.deepEqual(res.results.map(x=>x.id),[district]);
      assert.deepEqual(res.results[0].covers_years,[1973,2017]);
      assert.deepEqual(res.results[0].reviewed_distribution_years,{xlsx:[1973,2017],zip:[1973,2018]});
      assert.match(res.results[0].reviewed_coverage_note,/not a guarantee/);
      assert.equal((await req({query,covers_year:2019})).results.length,0);
    }
    assert.equal((await req({query:national,covers_year:2018})).results.length,0);
    assert.equal((await req({query:district,covers_year:2017})).results.length,1);
    for(const [query,area] of [
      ["verkopen van onroerende goederen per arrondissement Gent","44000"],
      ["ventes de biens immobiliers par arrondissement de Gand","44000"],
      ["sales of real estate by district Ghent","44000"],
      ["sales real estate district 44000","44000"],
      ["ventes immobilières arrondissement d'Anvers","11000"],
      ["sales real estate district Marche-en-Famenne","83000"],
      ["verkoop onroerende goederen arrondissement Halle-Vilvoorde","23000"]
    ]){
      const res=await req({query,covers_year:2018});
      assert.equal(res.results[0].id,district,query);
      assert.equal(res.related_tool.name,"query_structured_dataset",query);
      assert.equal(res.related_tool.dataset_id,district);assert.equal(res.related_tool.area,area,query);
      assert.equal(res.related_tool.year_from,2018);assert.equal(res.related_tool.year_to,2018);
      assert.equal(res.results[0].reviewed_geography.area,area,query);
      assert.equal(res.words_not_matched,undefined,query);
      assert.equal((await req({query,covers_year:2019})).results.length,0);
    }
    for(const [query,area,category,first,last] of [
      ["historische verkoop woonhuizen arrondissement Gent 1973 2018","44000","houses",1973,2018],
      ["aantal verkochte appartementen arrondissement Halle-Vilvoorde 2005","23000","apartments",2005,2005],
      ["ventes de maisons arrondissement de Gand 1973 à 2017","44000","houses",1973,2017],
      ["house transactions in Ghent district 1973-2017","44000","houses",1973,2017],
      ["ventes de terrains à bâtir arrondissement d'Anvers 2001","11000","building_land",2001,2001],
      ["villa sales in district 44000 1990","44000","villas",1990,1990]
    ]){
      const res=await req({query,limit:1});
      assert.equal(res.results[0]?.id,district,query);
      assert.equal(res.results[0].match_basis,"reviewed_district_count_intent");
      assert.equal(res.related_tool.name,"query_structured_dataset",query);
      assert.equal(res.related_tool.area,area,query);
      assert.equal(res.related_tool.scope,category,query);
      assert.equal(res.related_tool.year_from,first,query);
      assert.equal(res.related_tool.year_to,last,query);
      assert.equal(res.related_tool.edition,undefined);
      assert.equal(res.related_tool.period,undefined);
      assert.match(res.related_tool.why,/observations may be missing/);
    }
    const q1=await req({query:"house transactions in Ghent district 2018 Q1 ZIP"});
    assert.equal(q1.related_tool.area,"44000");assert.equal(q1.related_tool.period,"Q1");assert.equal(q1.related_tool.edition,"zip");
    assert.equal(q1.related_tool.year_from,2018);assert.equal(q1.related_tool.year_to,2018);
    assert.equal(q1.district_observation.status,"complete_selected_edition");
    assert.deepEqual(q1.district_observation.coverage[0].xlsx_observed_years,[]);
    assert.deepEqual(q1.district_observation.coverage[0].zip_observed_years,[2018]);
    const q1xlsx=await req({query:"house transactions in Ghent district 2018 Q1 xlsx"});
    assert.equal(q1xlsx.related_tool,undefined);
    assert.equal(q1xlsx.district_observation.status,"no_matching_observations");
    const q1compare=await req({query:"house transactions in Ghent district 2018 Q1 compare"});
    assert.equal(q1compare.district_observation.status,"partial_edition_coverage");
    const annual=await req({query:"house transactions in Ghent district 2018 annual"});
    assert.equal(annual.related_tool,undefined);
    assert.equal(annual.district_observation.status,"no_matching_observations");
    const unspecified=await req({query:"house transactions in Ghent district 2018"});
    assert.equal(unspecified.district_observation.status,"selection_required");
    assert.equal(unspecified.district_observation.coverage.length,7);
    assert.equal(unspecified.related_tool.period,undefined);
    assert.equal(unspecified.related_tool.edition,undefined);
    const difference=await req({query:"apartment transactions in Halle-Vilvoorde district 2005 annual compare"});
    assert.equal(difference.district_observation.status,"complete_both_editions");
    assert.deepEqual(difference.district_observation.coverage[0].differing_years,[2005]);

    const unknown=await req({query:"house transactions in Zottegem district 1973-2017"});
    assert.match(unknown.reviewed_query_note,/could not be verified/);assert.equal(unknown.related_tool,undefined);
    const explicit="house transactions in Ghent district 1973-2017";
    for(const args of [
      {query:"house prices in Ghent district 1973-2017"},
      {query:"house transactions in Ghent municipality 1973-2017"},
      {query:"house transactions in Zottegem district 1973-2017"},
      {query:"new house transactions in Ghent district 1973-2017"},
      {query:"house transactions in Ghent district 1973-2017 Q5"},
      {query:"house transactions in Ghent district 1973-2020"},
      {query:"house transactions in Ghent district 2017-1973"},
      {query:explicit,covers_year:2018},
      {query:explicit,scope:"maps"},
      {query:explicit,topic:"population"},
      {query:explicit,language:"fr"}
    ]){
      const res=await req(args);
      assert.notEqual(res.results?.[0]?.match_basis,"reviewed_district_count_intent",JSON.stringify(args));
    }
    for(const query of ["sales real estate district Zottegem","sales real estate district Gent median prices","sales real estate district Unknown","sales real estate district 2018"]){
      const res=await req({query,covers_year:2018});
      assert.equal(res.results[0]?.reviewed_geography,undefined,query);
      assert.notEqual(res.related_tool?.name,"query_structured_dataset",query);
    }
  }finally{fs.rmSync(cdir,{recursive:true,force:true})}
}

const s5=(await rpc("tools/call",{name:"search_datasets",arguments:{query:"air quality"}})).body.result.structuredContent;
const fabricContext=(await rpc("tools/call",{name:"search_datasets",arguments:{query:"air quality for Microsoft Fabric"}})).body.result.structuredContent;
assert.equal(fabricContext.results[0].id,s5.results[0].id);
assert.equal(fabricContext.normalized_query,"air quality");
assert.equal(fabricContext.query_terms_not_ranked,undefined);
assert.equal(stripDownstreamContext("Microsoft Fabric: population annual census municipality Belgium"),"population annual census municipality Belgium");
assert.equal(stripDownstreamContext("population annual census municipality Belgium for Microsoft Fabric"),"population annual census municipality Belgium");
assert.equal(stripDownstreamContext("textile fabric"),"textile fabric");
assert.equal(stripDownstreamContext("air quality AND Microsoft Fabric"),"air quality AND Microsoft Fabric");
assert.equal(stripDownstreamContext("Microsoft Fabric"),"Microsoft Fabric");
assert.equal(s5.results[0].id,"national:3");
assert.equal((await rpc("tools/call",{name:"search_datasets",arguments:{query:"???"}})).body.result.isError,true);

const g=(await rpc("tools/call",{name:"get_dataset",arguments:{id:"national:1"}})).body.result.structuredContent;
assert.equal(g.files[0].access_kind,"download");assert.equal(g.analysis.download_kind,"download");
assert.equal(g.publisher,"Statbel");assert.equal(g.source_links.publisher_landing_page,g.landing_page);assert.equal(g.source_links.catalogue_record,g.web_url);assert.equal(g.hand_reviewed,false);assert.equal(g.link_check.files_ok,1);assert.deepEqual(g.columns,["nis","pop"]);assert.equal(g.files[0].url,"https://statbel.example/pop.csv");assert.equal(g.preview_available,false);
assert.equal(g.update_cycle,"not declared by the publisher");assert.deepEqual(g.not_declared_by_publisher.fields,["update cycle","contact","update date","period covered"]);assert.match(g.not_declared_by_publisher.note,/not faults in this tool/);assert.equal(g.licence.label,"CC BY");assert.equal(g.analysis.download,"https://statbel.example/pop.csv");assert.deepEqual(g.analysis.hosts_to_allow,["statbel.example"]);assert.equal(g.field_notes.columns,undefined);assert.equal(g.field_notes.link_check,undefined);
assert.equal(g.column_evidence.basis,"catalogue_declared");assert.match(g.trust.checked_by_this_service.join(" "),/positive format-match counts are not recorded/);assert.doesNotMatch(g.trust.checked_by_this_service.join(" "),/bytes matched the declared format/);
assert.equal((await rpc("tools/call",{name:"get_dataset",arguments:{id:"nope"}})).body.result.isError,true);
// a query word no record matches is named instead of silently dropped
const sb=(await rpc("tools/call",{name:"search_datasets",arguments:{query:"bevolking batterijen"}})).body.result.structuredContent;
assert.deepEqual(sb.words_not_matched,["batterijen"]);assert.match(sb.words_note,/No record in the catalogue matches 'batterijen'/);
assert.equal(s1.words_not_matched,undefined);
{
  const req=async args=>(await rpc("tools/call",{name:"search_datasets",arguments:args})).body.result.structuredContent;
  const long=await req({query:"bevolking unicorn breeding annual census xyzzy"});
  assert.deepEqual(long.query_terms_not_ranked,["xyzzy"]);
  assert.equal(long.match_status,"query_not_fully_ranked");
  assert.match(long.query_budget_note,/not verified/);
  const partial=await req({query:"bevolking batterijen",scope:"all"});
  assert.equal(partial.match_status,"partial_matches_only");
  assert.match(partial.match_note,/not substitutes/);
  for(const q of ["water annual reports","jaarverslagen drinkwater","rapport annuel eau"]){
    const r=await req({query:q});assert.equal(r.scope_suggestion.scope,"publications",q);
    assert.equal((await req({query:q,scope:"publications"})).scope_suggestion,undefined,q);
  }
  for(const scope of ["maps","publications","research","metadata"]){
    const r=await req({query:"bevolking",scope});
    assert.equal(r.related_tool,undefined,scope);
  }
  const exact=await req({query:"national:1",scope:"datasets"});
  assert.equal(exact.results[0].id,"national:1");
  const over=await req({query:"bevolking "+"x".repeat(220)});
  assert.equal(over.query_truncated,true);
  assert.match(over.query_length_note,/200 characters/);
}
fs.writeFileSync(path.join(dir,"catalogue-sanity.json"),JSON.stringify({checked:"2026-10-02",counts:{records:25},gates:[{ok:true}],notes:{no_licence:{count:5,pct:20}}}));
const ov=(await rpc("tools/call",{name:"catalogue_overview",arguments:{}})).body.result.structuredContent;
assert.equal(ov.catalogue_checks.records_checked,25);assert.equal(ov.catalogue_checks.issues.no_licence.pct,20);assert.match(ov.catalogue_checks.denominator_note,/raw national and harvested/);
assert.equal(ov.links_last_checked,"2026-10-02");assert.match(ov.note,/Evidence, not correctness/);

// cross-language: a Dutch query finds an English-titled record (concept groups), and near-duplicate titles collapse
const nl=(await rpc("tools/call",{name:"search_datasets",arguments:{query:"verkiezingen uitslag"}})).body.result.structuredContent;
assert.equal(nl.results[0].id,"national:7","Dutch 'verkiezingen uitslag' must find 'election results'");
const fr=(await rpc("tools/call",{name:"search_datasets",arguments:{query:"resultats elections commune"}})).body.result.structuredContent;
assert.equal(fr.results[0].id,"national:7");
const dup=(await rpc("tools/call",{name:"search_datasets",arguments:{query:"same title"}})).body.result.structuredContent;
assert.equal(dup.results.length,1);assert.equal(dup.results[0].more_in_collection,1);
assert.ok((await rpc("tools/call",{name:"get_dataset",arguments:{id:"national:1"}})).body.result.structuredContent.web_url.endsWith("/?dataset=national%3A1"));

// ChatGPT deep-research compatibility: search -> [{id,title,url}], fetch(id) -> {id,title,text,url,metadata}
const cs=JSON.parse((await rpc("tools/call",{name:"search",arguments:{query:"bevolking"}})).body.result.content[0].text);
assert.ok(cs.results.length>=1&&cs.results.every(r=>r.id&&r.title&&r.url));
const cf=JSON.parse((await rpc("tools/call",{name:"fetch",arguments:{id:cs.results[0].id}})).body.result.content[0].text);
assert.equal(cf.id,cs.results[0].id);assert.match(cf.text,/Publisher: Statbel/);assert.ok(cf.metadata.licence_family);
assert.equal(cf.metadata.publisher_url,g.landing_page);assert.equal(cf.metadata.catalogue_url,g.web_url);assert.equal(cf.metadata.url_role,g.landing_page?"publisher_landing_page":"catalogue_metadata");
assert.equal((await rpc("tools/call",{name:"fetch",arguments:{id:"nope"}})).body.result.isError,true);
assert.deepEqual(Object.keys(cs).sort(),["results"]);
assert.ok(cs.results.every(r=>Object.keys(r).sort().join(",")==="id,title,url"));
assert.deepEqual(Object.keys(cf).sort(),["id","metadata","text","title","url"]);
assert.match(cf.text,/This document describes a catalogue entry/);
for(const query of ["bevolking unicorn","bevolking unicorn breeding annual census xyzzy"]){
  const res=JSON.parse((await rpc("tools/call",{name:"search",arguments:{query}})).body.result.content[0].text);
  assert.deepEqual(res.results,[],query);
}
{
  const full={id:"full",title:"water report"},partial={id:"partial",title:"water records",matches_only:["water"]};
  const authority={id:"authority",title:"reviewed source",authoritative_source:true};
  const reviewed={id:"reviewed",title:"reviewed archive",match_basis:"reviewed_district_count_intent"};
  assert.deepEqual(researchHits({results:[partial,full]},"water annual report"),[full]);
  assert.deepEqual(researchHits({results:[authority,partial]},"school directory Wallonia"),[authority]);
  assert.deepEqual(researchHits({results:[authority],words_not_matched:["unicorn"]},"school directory unicorn"),[]);
  assert.deepEqual(researchHits({results:[{...authority,authority_qualifiers_not_established:["mars"]}]},"population Mars"),[]);
  assert.deepEqual(researchHits({results:[{...authority,match_basis:"authoritative_component",source_role:"numerator"}]},"bankruptcy rate"),[]);

  assert.deepEqual(researchHits({results:[full],query_terms_not_ranked:["xyzzy"]},"water report xyzzy"),[]);
  assert.deepEqual(researchHits({results:[full],query_truncated:true},"water report"),[]);
  assert.deepEqual(researchHits({results:[partial,full],query_terms_not_ranked:["report"]},"water report"),[full],"verified exact title covers unranked words");
  assert.deepEqual(researchHits({results:[reviewed]},"sales of houses in district Ghent 1998"),[reviewed]);
  const district={...reviewed,id:"national:NodeID674"};
  for(const status of ["no_matching_observations","snapshot_unavailable","selection_required","partial_selected_edition","partial_edition_coverage"]){
    assert.deepEqual(researchHits({results:[district,full],district_observation:{status,period:"Y",edition:"xlsx"}},"house transactions"),[],status);
  }
  for(const status of ["complete_selected_edition","complete_both_editions"]){
    assert.deepEqual(researchHits({results:[district,full],district_observation:{status,period:"Y",edition:status==="complete_both_editions"?"compare":"xlsx"}},"house transactions"),[district],status);
  }
  assert.deepEqual(researchHits({results:[district],district_observation:{status:"complete_selected_edition"}},"house transactions"),[]);
  const bankruptcy={id:"national:NodeID4027",title:"Bankruptcies",match_basis:"reviewed_bankruptcy_count_intent"};
  for(const status of ["no_matching_observations","partial_monthly_coverage","place_not_established","observation_not_established"]){
    assert.deepEqual(researchHits({results:[bankruptcy,full],bankruptcy_observation:{status}},"bankruptcies"),[],status);
  }
  assert.deepEqual(researchHits({results:[bankruptcy,full],bankruptcy_observation:{status:"complete_monthly_coverage"}},"bankruptcies"),[bankruptcy]);
  for(const key of ["population_observation","income_observation","property_observation"]){
    assert.deepEqual(researchHits({results:[full],[key]:{status:"verified_snapshot_observation"}},"water report"),[],key);
  }
  const exactNeg={id:"neg",title:"Water with salt",matches_only:["water","salt"]};
  assert.deepEqual(researchHits({results:[exactNeg]},"Water without salt"),[]);
  assert.deepEqual(researchHits({results:[exactNeg],query_terms_not_ranked:["salt"]},"Water with salt salt"),[]);
  assert.deepEqual(researchHits({results:[exactNeg]},"Salt with water"),[]);
  assert.deepEqual(researchHits({results:[exactNeg]},"WATER WITH SALT"),[exactNeg]);

  const doc=researchDocument({id:"test",title:"Test",publisher:"P",kind:"dataset",access_tier:"download",licence:{label:"CC BY",family:"open",conflict:"CC BY versus restricted"},files:[],columns:[],preview_available:false});
  assert.match(doc.text,/Licence conflict: CC BY versus restricted/);
  assert.equal(doc.metadata.licence_conflict,true);
  const archiveDoc=researchDocument({id:"archive",title:"Archive",publisher:"Statbel",kind:"dataset",structured_access:{tool:"query_structured_dataset",snapshot_version:"fixture",distributions:{xlsx:{observed_last_year:2017},zip:{observed_last_year:2018}}}});
  assert.match(archiveDoc.text,/no search-query context/);
  assert.match(archiveDoc.text,/Missing observations are not zero/);
  assert.match(archiveDoc.text,/observed_last_year":2017/);

}

// budget: no query may exceed the asset-read allowance (free-plan subrequest cap is 50)
reads=0;await rpc("tools/call",{name:"search_datasets",arguments:{query:"bevolking gemeente luchtkwaliteit census",scope:"all",limit:20}});
assert.ok(reads<=30,"asset reads per query must stay within budget, got "+reads);
{ // A request that expands several synonyms into the same shard fetches it just once,
  // even when several Promise.all branches request that shard simultaneously.
  const fetchedPaths=new Map();
  const isolated={ASSETS:{fetch:async req=>{
    const name=new URL(req.url).pathname;
    fetchedPaths.set(name,(fetchedPaths.get(name)||0)+1);
    await Promise.resolve();
    const file=path.join(dir,name);
    return fs.existsSync(file)?new Response(fs.readFileSync(file)):new Response("nf",{status:404});
  }}};
  const req=new Request("https://desk.example/mcp",{method:"POST",body:JSON.stringify({
    jsonrpc:"2.0",id:42,method:"tools/call",
    params:{name:"search_datasets",arguments:{query:"bevolking gemeente luchtkwaliteit census",scope:"all",limit:20}}
  })});
  assert.equal((await handleMcp(req,isolated)).status,200);
  assert.ok(fetchedPaths.size>=2,"fixture should exercise multiple search shards");
  assert.deepEqual([...fetchedPaths].filter(([,n])=>n!==1),[],
    "concurrent synonyms must not refetch an in-flight index shard");
}

// protocol hygiene
assert.equal((await rpc("nope")).body.error.code,-32601);
assert.equal((await rpc("tools/call",{name:"fetch_url",arguments:{url:"http://127.0.0.1"}})).body.error.code,-32602);
const get=await worker.fetch(new Request("https://desk.example/mcp"),env);assert.equal(get.status,405);
const bad=await worker.fetch(new Request("https://desk.example/mcp",{method:"POST",body:"{"}),env);assert.equal((await bad.json()).error.code,-32700);
const big=await worker.fetch(new Request("https://desk.example/mcp",{method:"POST",body:"x".repeat(20000)}),env);assert.equal((await big.json()).error.code,-32600);
const opt=await worker.fetch(new Request("https://desk.example/mcp",{method:"OPTIONS"}),env);assert.equal(opt.status,204);

// Public address: PUBLIC_ORIGIN overrides the request host (data.vecture.be proxies to workers.dev); invalid or non-https values are ignored
{
  const req=new Request("https://belgium-data-desk.example.workers.dev/mcp");
  assert.equal(publicOrigin({PUBLIC_ORIGIN:"https://data.vecture.be/"},req),"https://data.vecture.be");
  assert.equal(publicOrigin({},req),"https://belgium-data-desk.example.workers.dev");
  assert.equal(publicOrigin({PUBLIC_ORIGIN:"http://data.vecture.be"},req),"https://belgium-data-desk.example.workers.dev");
  assert.equal(publicOrigin({PUBLIC_ORIGIN:"not a url"},req),"https://belgium-data-desk.example.workers.dev");
  const r=await worker.fetch(new Request("https://belgium-data-desk.example.workers.dev/mcp",{method:"POST",body:JSON.stringify({jsonrpc:"2.0",id:1,method:"tools/call",params:{name:"get_dataset",arguments:{id:"national:1"}}})}),{...env,PUBLIC_ORIGIN:"https://data.vecture.be"});
  assert.equal((await r.json()).result.structuredContent.web_url,"https://data.vecture.be/?dataset=national%3A1");
}

// Concept expansion: multi-word members are not split into stray words ("air quality" must not make "air" match "quality")
assert.ok(!expandWord("air").includes("quality"));assert.ok(!expandWord("poverty").includes("of"));
assert.ok(expandWord("solar").includes("photovoltaic")&&!expandWord("solar").includes("gas"));
for(const q of ["solar panels installed by municipality","zonnepanelen per gemeente","panneaux photovoltaïques commune"]){assert.equal(authoritiesFor(tokenize(normalizeSearchIntent(q)))[0]?.ids[0],"curated:fluvius-local-production-municipality",q)}
for(const q of ["panneaux photovoltaïques commune Wallonie","photovoltaic capacity by municipality Wallonia"]){assert.match(authoritiesFor(tokenize(normalizeSearchIntent(q)))[0]?.ids[0],/ores-electricite-puissance/,q)}
for(const q of ["solar panel recycling","municipal photovoltaic recycling","solar panel subsidies Flanders municipality","photovoltaic installations Brussels municipality","photovoltaic capacity Belgium municipality","solar thermal radiation"]){assert.ok(!authoritiesFor(tokenize(normalizeSearchIntent(q))).some(a=>a.ids.includes("harvest:elia:ods210")||a.ids.includes("curated:fluvius-local-production-municipality")),q)}

for(const q of ["photovoltaic production municipality","municipal photovoltaic recycling","solar panel subsidies Flanders municipality","photovoltaic capacity Ghent municipality","photovoltaic installations 2024 2025 municipality","photovoltaic installations Wallonia Flanders municipality"]){assert.equal(municipalPvIntent(tokenize(normalizeSearchIntent(q))),null,q)}
const mcpCall=(e,opts)=>async(name,args)=>(await (await handleMcp(new Request("https://desk.example/mcp",{method:"POST",body:JSON.stringify({jsonrpc:"2.0",id:1,method:"tools/call",params:{name,arguments:args}})}),e,opts)).json()).result;
const dirEnv=dir=>({ASSETS:{fetch:async req=>{const f=path.join(dir,new URL(req.url).pathname);return fs.existsSync(f)?new Response(fs.readFileSync(f)):new Response("nf",{status:404})}}});

// Local civic discovery: exact phrases, acronym collisions and limit invariance.
{
  const {catalogueTopicOf}=await import("../public/dataset-taxonomy-v1.mjs");
  assert.equal(catalogueTopicOf({title:"Criminaliteitscijfers per wijk per maand Gent (2025)",topic:"health"}),"government");
  assert.equal(catalogueTopicOf({title:"Publiek sanitair Gent",topic:"environment"}),"places");
  assert.equal(normalizeSearchIntent("Chapelle-lez-Herlaimont"),"Chapelle-lez-Herlaimont");
  const local=(id,title,description="")=>({id:"harvest:local:"+id,title,description,provider:"City of Ghent",dataKind:"dataset",topic:"places",tier:"ready",distributions:[d("CSV","https://publisher.example/"+id+".csv")]});
  const rows=[
    local("toilets","Publiek sanitair Gent"),local("lez","Lage Emissie Zone Gent"),
    {...local("chapelle","Chapelle-lez-Herlaimont - Liaisons RCP"),provider:"Commune de Chapelle-lez-Herlaimont"},
    local("parking","Locaties openbare parkings Gent"),
    ...Array.from({length:5},(_,i)=>local("exact"+i,"Gent metingen "+i,"sensorwaarden")),
    ...Array.from({length:8},(_,i)=>local("prefix"+i,"Gent sensorwaarderapport "+i))
  ];
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),"mcp-local-"));
  try{
    const b=buildIndex(rows);writeIndex(path.join(tmp,"mcp"),b,{records:rows.length,ranges:b.ranges});
    const call=mcpCall(dirEnv(tmp));
    for(const q of ["Gent openbare toiletten","Ghent public toilets","Gand toilettes publiques"]){
      const r=(await call("search_datasets",{query:q,limit:5})).structuredContent;
      assert.equal(r.results[0]?.id,"harvest:local:toilets",q);
    }
    const lez=(await call("search_datasets",{query:"Gent LEZ",limit:5})).structuredContent;
    assert.equal(lez.results[0]?.id,"harvest:local:lez");
    assert.ok(!lez.results.some(x=>x.id==="harvest:local:chapelle"),"a place-name particle is not LEZ evidence");
    const ranks=[];
    for(const limit of [1,5,10,20])ranks.push((await call("search_datasets",{query:"Gent sensorwaarden",limit})).structuredContent.results.map(x=>x.id));
    assert.ok(ranks[3].length>5);
    for(const r of ranks.slice(0,3))assert.deepEqual(r,ranks[3].slice(0,r.length),"limit only truncates the same ranking");
  }finally{fs.rmSync(tmp,{recursive:true,force:true});}
}
// Municipal civic intent: strict geography, language aliases, edition selection,
 // no accidental national or shared-bike substitution, bounded result ordering.
{
  const {localCivicIntent,civicSubjectKeys}=await import("../public/local-civic-discovery-v1.mjs");
  assert.equal(localCivicIntent("bike counts"),null);
  assert.equal(localCivicIntent("Ghent bicycle counts 2025").year,2025);
  assert.equal(localCivicIntent("bike counts Ghent and Leuven"),null);
  assert.equal(localCivicIntent("Chapelle-lez-Herlaimont"),null);
  assert.deepEqual(civicSubjectKeys("Blue Bike deelfietsen Gent"),[]);
  const make=(id,title,provider="City of Ghent",topic="transport")=>({id,title,provider,topic,dataKind:"dataset",tier:"ready",distributions:[d("CSV","https://publisher.example/"+id+".csv")]});
  const rows=[
    make("harvest:bike:2024","Fietstelpaal Bataviabrug 2024 Gent"),
    make("harvest:bike:2025","Fietstelpaal Coupure-Links 2025 Gent"),
    make("harvest:bike:2026","Fietstelpaal Dampoort 2026 Gent"),
    make("harvest:share","Blue Bike deelfietsen Gent"),
    make("harvest:counter-inventory","Locaties fietstelpalen Gent"),
    make("harvest:liege-counts","Bornes de comptage cyclistes et piétons - Chiffres","City of Liège"),
    make("harvest:liege-inventory","Bornes de comptage cyclistes et piétons - Emplacements","City of Liège"),
    {...make("harvest:mons","Comptage vélos à tube","City of Mons"),description:"Ce jeu de données localise les points de comptage à tube réalisé deux fois par an."},
    make("curated:awv-bike-counts-monthly","Automatic bicycle counts — monthly CSV archive","Agentschap Wegen en Verkeer"),
    make("harvest:crime","Criminaliteitscijfers per wijk per maand Gent (2025)","City of Ghent","government"),
    make("harvest:crime-other","Crime statistics Leuven","City of Leuven","government"),
    make("harvest:parking","Fietsenstallingen Gent"),
    make("harvest:toilets","Publiek sanitair Gent"),
    make("harvest:toilets-other","Toilettes publiques","City of Liège"),
    make("harvest:antwerp","Fietstellingen Antwerpen","Stad Antwerpen")
  ];
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),"mcp-civic-"));
  try{
    fs.mkdirSync(path.join(tmp,"statbel"),{recursive:true});
    fs.copyFileSync(new URL("../public/statbel/places-v1.json",import.meta.url),path.join(tmp,"statbel/places-v1.json"));
    const b=buildIndex(rows);writeIndex(path.join(tmp,"mcp"),b,{records:rows.length,ranges:b.ranges,pins:Object.fromEntries(b.docs.map((d,i)=>[d.id,i]))});
    const call=mcpCall(dirEnv(tmp));
    const query=async(query,extra={})=>(await call("search_datasets",{query,limit:5,...extra})).structuredContent;
    for(const q of ["Gent fietstellingen","Ghent bicycle counts","Gand comptages vélos","bicycle counts in Ghent"]){
      const r=await query(q);assert.deepEqual(r.results.map(v=>v.id),["harvest:bike:2026","harvest:bike:2025","harvest:bike:2024"],q);
      assert.equal(r.municipal_discovery.nis_code,"44021");
    }
    assert.deepEqual((await query("Ghent bicycle counts 2025")).results.map(v=>v.id),["harvest:bike:2025"]);
    assert.ok((await query("Ghent bicycle counters")).results.some(v=>v.id==="harvest:counter-inventory"));
    assert.deepEqual((await query("Liège bicycle counts")).results.map(v=>v.id),["harvest:liege-counts"]);
    assert.deepEqual((await query("Mons bicycle counts")).results,[]);
    assert.deepEqual((await query("Mons bicycle counters")).results.map(v=>v.id),["harvest:mons"]);
    assert.equal((await query("Ghent bicycle counts 2025",{covers_year:2024})).error,"Requested civic edition year conflicts with covers_year.");
    assert.deepEqual((await query("Ghent crime statistics")).results.map(v=>v.id),["harvest:crime"]);
    assert.deepEqual((await query("Gent fietsparkings")).results.map(v=>v.id),["harvest:parking"]);
    assert.deepEqual((await query("Gand toilettes publiques")).results.map(v=>v.id),["harvest:toilets"]);
    assert.deepEqual((await query("Antwerp bicycle counts")).results.map(v=>v.id),["harvest:antwerp"]);
    assert.deepEqual((await query("Zottegem bicycle counts")).results,[]);
    assert.deepEqual((await query("Ghent bicycle counts",{topic:"health"})).results,[]);
    assert.deepEqual((await query("Ghent bicycle counts",{open_licence_only:true})).results,[]);
    assert.deepEqual((await query("Ghent bicycle counts",{limit:1})).results.map(v=>v.id),["harvest:bike:2026"]);
  }finally{fs.rmSync(tmp,{recursive:true,force:true});}
}
// AWV partition listing and lifecycle evidence are shared between the
// catalogue, MCP discovery, research fetch and the web inspector.
{
  const {archiveEvidence,archivePartition,archiveMonthIntent,AWV_ARCHIVE_ID}=await import("../public/dataset-archive-v1.mjs");
  const {datasetLifecycle,lifecycleRank,lifecycleSearchIntent}=await import("../public/dataset-lifecycle-v1.mjs");
  const archive=archiveEvidence(AWV_ARCHIVE_ID);
  assert.equal(archive.listed_partitions,89);
  assert.equal(archive.listed_from,"2019-08");assert.equal(archive.listed_through,"2026-12");
  assert.equal(archive.latest_ended_calendar_month.month,"2026-11");
  assert.equal(archive.latest_listed.calendar_status,"month_in_progress_at_review");
  assert.equal(archive.latest_ended_calendar_month.observation_completeness,"not_verified");
  assert.equal(archivePartition(AWV_ARCHIVE_ID,"2026-13"),null);
  const missing=archivePartition(AWV_ARCHIVE_ID,"2027-01");assert.equal(missing.status,"not_listed_at_review");assert.equal(missing.url,undefined);
  assert.equal(archiveMonthIntent("fietstellingen Zottegem 2026-11"),null);
  assert.equal(archiveMonthIntent("bicycle counts 2026-11"),null);
  assert.equal(archiveMonthIntent("AWV bicycle counts 2026-11").month,"2026-11");
  const current="national:bf074674-ee4c-46aa-b018-dbea38ec6084",historic="national:7a744336-c0e9-4f81-ac61-e2a66a5a5739";
  assert.equal(datasetLifecycle(historic).status,"historical_archive");
  assert.equal(datasetLifecycle(current).status,"current_derived_layer");
  assert.equal(lifecycleRank(historic,null,lifecycleSearchIntent("actuele snelheidslimieten")),1);
  assert.equal(lifecycleRank(current,null,lifecycleSearchIntent("actuele snelheidslimieten")),0);
  assert.equal(lifecycleRank(historic,null,lifecycleSearchIntent("historische snelheidslimieten")),0);
  const items=(await loadCuratedItems()).filter(r=>r.id===AWV_ARCHIVE_ID||r.id==="curated:awv-vdv");
  assert.equal(items.length,2);
  assert.ok(items.find(r=>r.id===AWV_ARCHIVE_ID).distributions.every(d=>!/(?:sites|richtingen)\.csv$/.test(d.url)));
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"mcp-awv-archive-")),b=buildIndex(items);
  writeIndex(path.join(dir,"mcp"),b,{records:items.length,ranges:b.ranges});
  const call=mcpCall(dirEnv(dir));
  const result=(await call("search_datasets",{query:"Fietstellingen AWV 2026-11"})).structuredContent;
  assert.equal(result.match_status,"reviewed_partition_listing");
  assert.match(result.archive_selection.url,/data-2026-11\.csv$/);
  assert.equal(result.results[0].catalogue_not_observation_evidence,true);
  // Same public MCP methods accept a virtual ID returned by exact month
  // discovery. The first record is retained, whether data or a header.
  fs.mkdirSync(path.join(dir,"relationships"),{recursive:true});
  for(const month of ["2026-07","2026-08","2026-09","2026-10","2026-11"])fs.copyFileSync(new URL("../public/relationships/awv-calendar-"+month+".json",import.meta.url),path.join(dir,"relationships","awv-calendar-"+month+".json"));
  for(const month of ["2026-07","2026-08","2026-09","2026-10","2026-11"])for(let shard=0;shard<4;shard++){
    const name="awv-daily-"+month+"-"+shard+".json";
    fs.copyFileSync(new URL("../public/relationships/"+name,import.meta.url),path.join(dir,"relationships",name));
  }
  const july=(await call("search_datasets",{query:"AWV fietstellingen site 100038932 IN 2026-07"})).structuredContent;
  assert.equal(july.awv_observation.rows[0].published_count_sum,74580);
  const julyDaily=(await call("search_datasets",{query:"AWV fietstellingen site 100038932 IN 2026-07 per dag"})).structuredContent;
  assert.equal(julyDaily.awv_observation.daily_series.length,31);assert.equal(julyDaily.awv_observation.daily_series.reduce((n,r)=>n+r[1],0),74580);
  const historicalPartition=(await call("get_dataset",{id:AWV_ARCHIVE_ID+"@2026-06"})).structuredContent;
  assert.equal(historicalPartition.reviewed_observation_audit.blank_count_fields,11134);assert.equal(historicalPartition.reviewed_analytical_access,undefined);
  assert.equal(historicalPartition.reviewed_observation_audit.reference_join.status,"historical_namespace_mapping_not_available");
  const exactDay=(await call("search_datasets",{query:"AWV fietstellingen site 100038932 IN 2026-10-25"})).structuredContent;
  assert.equal(exactDay.match_status,"reviewed_daily_stream_evidence");assert.equal(exactDay.awv_observation.rows[0].published_count_sum,989);
  assert.deepEqual(exactDay.awv_observation.autumn_02_start_multiplicity,[1,1,1,1]);assert.equal(exactDay.awv_observation.rows[0].missing_calendar_slots,4);
  const dailySeries=(await call("search_datasets",{query:"AWV fietstellingen site 100038932 IN 2026-11 per dag"})).structuredContent;
  assert.equal(dailySeries.match_status,"reviewed_daily_stream_evidence");assert.equal(dailySeries.awv_observation.daily_series.length,30);
  const missingDay=(await call("search_datasets",{query:"AWV fietstellingen site 300026110 IN 2026-11-27"})).structuredContent;
  assert.equal(missingDay.awv_observation.rows[0].published_count_sum,null);assert.equal(missingDay.awv_observation.rows[0].matched_calendar_slots,0);
  const invalidDate=(await call("search_datasets",{query:"AWV fietstellingen site 100038932 IN 2026-11-31"})).structuredContent;
  assert.equal(invalidDate.match_status,"no_results");assert.equal(invalidDate.awv_observation.status,"invalid_calendar_date");
  const exact=(await call("search_datasets",{query:"AWV fietstellingen site 100038932 IN 2026-11"})).structuredContent;
  assert.equal(exact.match_status,"reviewed_stream_count_evidence");assert.equal(exact.awv_observation.rows[0].published_count_sum,58866);assert.equal(exact.awv_observation.rows[0].coverage_pct,100);
  const unknown=(await call("search_datasets",{query:"AWV fietstellingen site 999999999999 2026-11"})).structuredContent;
  assert.equal(unknown.match_status,"no_results");assert.equal(unknown.awv_observation.status,"no_matching_observed_stream");assert.deepEqual(unknown.results,[]);
  const conflict=(await call("search_datasets",{query:"AWV fietstellingen site 100038932 IN 2026-11",covers_year:2025})).structuredContent;
  assert.match(conflict.error,/conflicts/);
  const part=result.archive_selection.partition_id;
  assert.equal(part,"curated:awv-bike-counts-monthly@2026-11");
  assert.equal(result.results[0].partition_id,part);
  const selected=(await call("get_dataset",{id:part})).structuredContent;
  assert.equal(selected.id,part);assert.equal(selected.preview_available,true);
  assert.deepEqual(selected.columns,["site_id","richting","type","van","tot","aantal"]);assert.equal(selected.schema_evidence.header_present,false);
  assert.equal(selected.reviewed_observation_audit.records,827164);assert.equal(selected.reviewed_observation_audit.reference_join.unmatched_direction_records,4826);
  assert.equal(selected.reviewed_observation_audit.scope,"dated_whole_partition");assert.equal(selected.analysis.duckdb,undefined);
  assert.equal(selected.files[0].url,result.archive_selection.url);
  const requested=[];
  const rawCall=mcpCall(dirEnv(dir),{previewFile:makePreviewFile({},{index:{},fetchImpl:async(url,init)=>{
    requested.push([url,init.headers.range]);
    return new Response("counter;2026-11-01T00:00:00;0\nnext;2026-11-01T00:15:00;\n",{headers:{"content-type":"text/csv"}});
  }})});
  const raw=(await rawCall("preview_dataset",{id:part,rows:2})).structuredContent;
  assert.equal(raw.header_status,"unverified_first_record_preserved");
  assert.deepEqual(raw.raw_records,[["counter","2026-11-01T00:00:00","0"],["next","2026-11-01T00:15:00",""]]);
  assert.equal(raw.raw_records_read,2);assert.equal(raw.rows_read,undefined);assert.equal(raw.whole_series_read,false);
  assert.deepEqual(requested,[[result.archive_selection.url,"bytes=0-65535"]]);
  const invalid=(await rawCall("preview_dataset",{id:"curated:awv-bike-counts-monthly@2027-01"})).structuredContent;
  assert.match(invalid.error,/not listed/);assert.equal(requested.length,1);
  const noArbitraryUrl=(await rawCall("preview_dataset",{id:"https://example.org/data.csv"})).structuredContent;
  assert.match(noArbitraryUrl.error,/Unknown dataset/);assert.equal(requested.length,1);
  const sourceCall=mcpCall(dirEnv(dir),{previewFile:makePreviewFile({},{index:{},fetchImpl:async(url)=>{
    const csv=url.endsWith("sites.csv")?"100038932,100038932,3.26286,50.83066,Eco Display Classic Budastraat,Vlaamse Overheid A. Wegen enVerkeer,,,Kortrijk,15,2017-09-26\n":url.endsWith("richtingen.csv")?"100038932,IN,Cyclists IN\n100038932,OUT,Cyclists OUT\n":"100038932,IN,FIETSERS,2026-11-01 00:00:00.0,2026-11-01 00:15:00.0,6\n100038932,IN,FIETSERS,2026-11-01 00:15:00.0,2026-11-01 00:30:00.0,0\n";
    return new Response(csv,{headers:{"content-type":"text/csv"}});
  }})});
  const obs=(await sourceCall("preview_dataset",{id:part,rows:2})).structuredContent;
  assert.equal(obs.header_status,"publisher_documented_headerless");
  assert.deepEqual(obs.columns,selected.columns);
  assert.equal(obs.observation_evidence.records_conforming,2);assert.equal(obs.observation_evidence.explicit_zero_count_fields,1);
  assert.equal(obs.raw_records[0][5],"6");
  const sitesId=AWV_ARCHIVE_ID+"@sites",directionsId=AWV_ARCHIVE_ID+"@directions";
  const sitesMeta=(await sourceCall("get_dataset",{id:sitesId})).structuredContent;
  assert.equal(sitesMeta.reference_selection.role,"site_reference");assert.equal(sitesMeta.columns.length,11);assert.equal(sitesMeta.reviewed_reference_audit.records,150);
  const sitesPreview=(await sourceCall("preview_dataset",{id:sitesId,rows:1})).structuredContent;
  assert.equal(sitesPreview.distribution_scope,"reference_table");assert.equal(sitesPreview.reference_evidence.scope,"whole_reference_file");
  assert.equal(sitesPreview.raw_records_read,1);assert.equal(sitesPreview.raw_records[0][8],"Kortrijk");
  const directionsPreview=(await sourceCall("preview_dataset",{id:directionsId,rows:2})).structuredContent;
  assert.equal(directionsPreview.reference_evidence.distinct_keys,2);assert.equal(directionsPreview.header_status,"publisher_documented_headerless");
  const absent=(await call("search_datasets",{query:"AWV fietstellingen 2027-01"})).structuredContent;
  assert.equal(absent.match_status,"no_results");assert.equal(absent.archive_selection.url,undefined);
  const g=(await call("get_dataset",{id:AWV_ARCHIVE_ID})).structuredContent;
  assert.equal(g.preview_available,false);assert.equal(g.data_profile,undefined);assert.equal(g.period,undefined);assert.equal(g.analysis.duckdb,undefined);
  assert.equal(g.archive_evidence.listed_partitions,89);
  assert.match(researchDocument(g).text,/Publisher directory listing \(not observed data coverage\)/);
  const portal=(await call("get_dataset",{id:"curated:awv-vdv"})).structuredContent;
  assert.equal(portal.preview_available,false);assert.equal(portal.files[0].access_kind,"restricted_access");
  assert.match(portal.files[0].access_conditions,/digital key/);
  const html=(await import("../public/dataset-card-panel-v3.mjs")).renderReviewedSource(AWV_ARCHIVE_ID);
  assert.match(html,/data-2026-11\.csv/);assert.match(html,/completeness not verified/);
  fs.rmSync(dir,{recursive:true,force:true});
  // Shared service roots do not identify a dataset for licence inheritance.
  const source="https://publisher.example/geo/wfs";
  const cur={id:"curated:a",curated:true,provider:"Publisher Example",license:"",officialUrl:"https://publisher.example/dataset/a",distributions:[{url:source}]};
  const other={id:"national:b",provider:"Publisher Example",license:"CC BY",licenseFamily:"open",officialUrl:"https://publisher.example/dataset/b",distributions:[{url:source}]};
  assert.equal(inheritCuratedLicences([cur,other])[0].license,"");
}

// Publisher-confirmed lifecycle and cross-language search regressions.
{
  const {datasetLifecycle,lifecycleRank,lifecycleSearchIntent,datasetTemporalSemantics,observeSeriesTime,seriesTimeEvidence,reviewedObservationCoverage,historicalSolarYear}=await import("../public/dataset-lifecycle-v1.mjs");
  const sourceCard=(await import("../public/dataset-card-panel-v3.mjs")).renderReviewedSource;
  assert.match(sourceCard("elia-ods087"),/Discontinued source/);
  assert.match(sourceCard("harvest:elia:ods032"),/not full-year coverage/);
  assert.match(sourceCard("harvest:elia:ods209"),/forecast validity/);
  assert.equal(sourceCard("unrelated"),"");
  const reviewed=reviewedObservationCoverage("harvest:elia:ods032");
  assert.deepEqual(reviewed.observed_years,[2020,2021,2022,2023,2024,2025,2026]);
  assert.equal(reviewed.samples.find(s=>s.date==="2024-07-01").observed_quarter_hours,95);
  for(const q of ["historical photovoltaic production 2025","historische zonneproductie 2025","production photovoltaïque 2025"])assert.equal(historicalSolarYear(q)?.year,2025,q);
  for(const q of ["photovoltaic installed capacity 2025","solar production by municipality 2025","solar production 2025 2026","solar production subsidy 2025"])assert.equal(historicalSolarYear(q),null,q);
  const capabilityLimit=(await import("../mcp-server.mjs")).electricityCapabilityLimit;
  for(const q of ["Belgian day-ahead electricity price","prix spot électricité Belgique","dagvooruitprijs elektriciteit","prix de l'électricité EPEX","electricity day ahead price Belgium"]){
    assert.equal(capabilityLimit(q)?.measure,"day_ahead_market_price",q);
  }
  for(const q of ["Belgium household electricity tariffs","elektriciteitstarieven huishoudens","tarifs électricité ménages"]){
    assert.equal(capabilityLimit(q)?.measure,"retail_electricity_tariff",q);
  }
  for(const q of ["electricity outages","stroompanne","coupure de courant électricité"]){
    assert.equal(capabilityLimit(q)?.measure,"electricity_outage",q);
  }
  for(const q of ["day ahead electricity load forecast","Elia imbalance prices","Belgian electricity consumption","household electricity consumption","electricity generation mix"]){
    assert.equal(capabilityLimit(q),null,q);
  }
  const pv=datasetLifecycle("curated:elia-ods087");
  assert.equal(pv.status,"discontinued");
  assert.equal(pv.successor,"harvest:elia:ods210");
  assert.equal(datasetLifecycle("national:https://opendata.elia.be/explore/dataset/ods087/").status,"discontinued");
  assert.equal(datasetLifecycle("unrelated:ods087","https://other.example/ods087/"),null);
  assert.equal(lifecycleRank("harvest:elia:ods212",null,lifecycleSearchIntent("Elia imbalance prices")),1);
  assert.equal(lifecycleRank("harvest:elia:ods212",null,lifecycleSearchIntent("simulated imbalance prices")),0);
  assert.equal(lifecycleRank("harvest:elia:ods032",null,lifecycleSearchIntent("historical solar production 2025")),0);
  for(const q of ["solar power","production photovoltaïque Belgique","zonneproductie elektriciteit"]){
    assert.equal(authoritiesFor(tokenize(normalizeSearchIntent(q)))[0]?.ids[0],"harvest:elia:ods210",q);
  }
  for(const q of ["historical photovoltaic production 2025","production photovoltaïque historique","historische zonneproductie"]){
    assert.ok(!authoritiesFor(tokenize(normalizeSearchIntent(q))).some(a=>a.ids.includes("harvest:elia:ods210")),q);
  }
  for(const q of ["Belgian electricity consumption","consommation électrique Belgique","Belgisch elektriciteitsverbruik"]){
    assert.equal(authoritiesFor(tokenize(normalizeSearchIntent(q)))[0]?.ids[0],"curated:elia-ods001",q);
  }
  const sem=datasetTemporalSemantics("harvest:elia:ods209"),state={};
  const headers=["datetime","measured_upscaled","mostrecentforecast","dayplustenforecast"];
  observeSeriesTime(state,sem,headers,["2026-12-08","0","2",""],"2026-12-08");
  observeSeriesTime(state,sem,headers,["2026-12-18","","","3"],"2026-12-18");
  observeSeriesTime(state,sem,headers,["2026-12-19","NA","",""],"2026-12-19");
  const evidence=seriesTimeEvidence(state,sem,{wholeFile:false,rowsRead:3});
  assert.equal(evidence.latest_measured_date,"2026-12-08");
  assert.equal(evidence.latest_forecast_valid_date,"2026-12-18");
  assert.equal(evidence.latest_valid_time_date,"2026-12-19");
  assert.equal(evidence.measured_rows,1);assert.equal(evidence.forecast_rows,2);
  assert.equal(datasetTemporalSemantics("national:unrelated"),null);
  const records=[
    {id:"curated:elia-ods087",title:"Photovoltaic production estimation & forecast — near real-time",provider:"Elia",curated:true},
    {id:"harvest:elia:ods210",title:"Photovoltaic power production estimation and forecast on Belgian grid (Near real-time)",provider:"Elia"},
    {id:"harvest:elia:ods032",title:"Photovoltaic power production estimation and forecast (Historical archive)",provider:"Elia"},
    {id:"harvest:elia:ods209",title:"Photovoltaic power production estimation and forecast (Historical)",provider:"Elia"},
    {id:"harvest:elia:ods211",title:"[Simulated] Imbalance prices per minute",provider:"Elia"},
    {id:"harvest:elia:ods212",title:"[Simulated] Imbalance prices per quarter-hour",provider:"Elia"},
    {id:"harvest:elia:ods134",title:"Imbalance prices per quarter-hour (Historical)",provider:"Elia"},
    {id:"harvest:elia:ods162",title:"Imbalance prices per quarter-hour (Near real-time)",provider:"Elia"},
    {id:"curated:elia-ods001",title:"Measured and forecasted total load on the Belgian grid, historical",provider:"Elia",curated:true},
    {id:"curated:fluvius-consumption-street",title:"Electricity consumption by street",provider:"Fluvius",curated:true}
  ].map(d=>({...d,dataKind:"dataset",topic:"energy",description:d.provider==="Elia"?"Belgian electricity system.":"Electricity consumption."}));
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"mcp-elia-lifecycle-")),b=buildIndex(records);
  try{
    writeIndex(path.join(dir,"mcp"),b,{records:records.length,ranges:b.ranges,pins:Object.fromEntries(AUTHORITIES.flatMap(a=>a.ids).filter(id=>b.ids.has(id)).map(id=>[id,b.ids.get(id)]))});
    const call=mcpCall(dirEnv(dir)),query=async q=>(await call("search_datasets",{query:q,limit:10})).structuredContent;
    for(const q of ["historical photovoltaic production 2025","historische zonneproductie 2025","production photovoltaïque 2025"]){
      const res=await query(q);
      assert.equal(res.results[0]?.id,"harvest:elia:ods032",q);
      assert.equal(res.results[0]?.requested_year_evidence.status,"reviewed_observation_sample",q);
      assert.ok(!res.results.some(x=>x.id==="harvest:elia:ods209"),q);
    }
    const selected=(await call("search_datasets",{query:"historical photovoltaic production",covers_year:2025,limit:10})).structuredContent;
    assert.equal(selected.results[0]?.id,"harvest:elia:ods032");
    const conflict=(await call("search_datasets",{query:"historical photovoltaic production 2025",covers_year:2026})).structuredContent;
    assert.match(conflict.error,/conflicts/);
    const detail=(await call("get_dataset",{id:"harvest:elia:ods032"})).structuredContent;
    assert.equal(detail.reviewed_observation_coverage.edition_end,"2026-10-25");
    for(const q of ["Belgian day-ahead electricity price","prix spot électricité Belgique","Belgium household electricity tariffs"]){
      const res=await query(q);
      assert.notEqual(res.related_tool?.name,"electricity_grid",q);
      assert.equal(res.analytical_capability_limit.status,"unsupported_measure",q);
    }
    const solar=await query("solar power");
    assert.equal(solar.results[0]?.id,"harvest:elia:ods210");
    assert.equal(solar.results[0]?.dataset_lifecycle.status,"current_near_real_time_series");
    const old=(await call("get_dataset",{id:"curated:elia-ods087"})).structuredContent;
    assert.equal(old.dataset_lifecycle.successor,"harvest:elia:ods210");
    for(const q of ["Elia imbalance prices","onbalansprijs elektriciteit","prix de déséquilibre Elia"]){
      const response=await query(q),ids=response.results.map(v=>v.id);
      assert.ok(ids.includes("harvest:elia:ods134")||ids.includes("harvest:elia:ods162"),q+":"+JSON.stringify(ids));
      assert.ok(["harvest:elia:ods134","harvest:elia:ods162"].includes(ids[0]),q+":"+JSON.stringify(ids));
    }
    const exact=await query("[Simulated] Imbalance prices per quarter-hour");
    assert.equal(exact.results[0]?.id,"harvest:elia:ods212");
    assert.equal(exact.results[0]?.dataset_lifecycle.status,"simulated");
    assert.equal((await query("Belgian electricity consumption")).results[0]?.id,"curated:elia-ods001");
  }finally{fs.rmSync(dir,{recursive:true,force:true});}
}
// Authoritative sources: matching rules, and an index fixture where a weaker keyword match must not outrank the pinned source
assert.equal(authoritiesFor(["population","municipality"])[0].need,"population counts");
for(const query of ["construction price index","industrial price index","index of industrial production","house price index","afzetprijsindex bouwnijverheid","indice des prix de production dans la construction","construction inflation","industrial inflation","housing inflation"]){
  assert.ok(!authoritiesFor(tokenize(query)).some(a=>a.need==="consumer prices and inflation"),query);
}
for(const query of ["inflation","inflatie","cpi","consumptieprijsindex","gezondheidsindex","indexering","indexation"]){
  assert.equal(authoritiesFor(tokenize(query))[0]?.need,"consumer prices and inflation",query);
}

for(const words of [["bevolking","gemeente"],["bevolkingsaantal","gemeente"],["population","commune"],["inwoners","gemeente"]])assert.equal(authoritiesFor(words)[0]?.need,"population counts",words.join(" "));
for(const words of [["bevolkingsdichtheid","gemeente"],["bevolkingsdichtheden","gemeente"],["population","densities"],["densites","population"]])assert.equal(authoritiesFor(words)[0]?.need,"municipal population density",words.join(" "));
const LOCAL_RATE_ID="harvest:geo-be:9701fc80-842c-11ec-92f0-7478273ff935",BENEFIT_ID="curated:onem-unemployment-municipality";
for(const words of [["unemployment","rate","municipality"],["werkloosheidsgraad","gemeente"],["werkloosheidspercentage","gemeente"],["taux","chomage","commune"]])
  assert.equal(authoritiesFor(words)[0]?.ids[0],LOCAL_RATE_ID,words.join(" "));
assert.equal(authoritiesFor(["unemployment","benefits","municipality"])[0]?.ids[0],BENEFIT_ID);
for(const words of [["werkloosheid","gemeente"],["werkloosheidsuitkeringen","gemeente"],["chomage","commune"],["unemployment","municipality"]])assert.equal(authoritiesFor(words)[0]?.ids[0],BENEFIT_ID,words.join(" "));
// No configured exclusion should match a literal positive trigger via reverse prefix.
const prefixClose=(a,b)=>a===b||(a.length>=5&&b.length>=5&&(a.startsWith(b)||b.startsWith(a)));
for(const a of AUTHORITIES)for(const w of a.when.flat())for(const u of a.unless||[])assert.ok(!prefixClose(w,u),a.need+": positive "+w+" collides with exclusion "+u);
for(const words of [["unemployment","rate","Belgium"],["taux","chomage","administratif","commune"],["werkloosheidsgraad","gemeente","administratief"]])
  assert.ok(!authoritiesFor(words).some(a=>a.ids.includes(LOCAL_RATE_ID)||a.ids.includes(BENEFIT_ID)),words.join(" "));
assert.equal(authoritiesFor(["btw","nummer"])[0].need,"enterprise register (enterprise numbers)");
for(const words of [["faillissementen","gemeente","sector","ondernemingen"],["faillissements","commune","secteur"],["business","bankruptcies","municipality","industry"]])assert.equal(authoritiesFor(words)[0]?.ids[0],"national:NodeID4027",words.join(" "));
assert.ok(!authoritiesFor(["weekly","bankruptcies","sector"]).some(a=>a.need==="business bankruptcy statistics"));
assert.equal(authoritiesFor(["fietsongevallen","gemeente"])[0]?.need,"road traffic accidents");
assert.equal(authoritiesFor(["annual","accounts","companies"])[0].need,"company annual accounts","'unless' keeps KBO out of annual-account queries");
assert.equal(authoritiesFor(["bike","counts"])[0].need,"bicycle counts");
assert.equal(authoritiesFor(["nitraat","oppervlaktewater","landbouwgebied"]).length,0,"a nitrate-water-quality query must not pin agricultural parcels");
assert.equal(authoritiesFor(["nitrates","eaux","surface","agricole"]).length,0,"the same source-selection guard applies in French");
assert.equal(authoritiesFor(["landbouwgebruikspercelen"])[0].need,"agricultural parcels","parcel searches still pin the agricultural register");
assert.equal(authoritiesFor(["bike"]).length,0,"two-part needs need both parts");
assert.match(authoritiesFor(["annuaire","ecoles","fase"])[0].need,/FASE/);
for(const [query,need] of [
  ["liste des écoles en Wallonie","French Community school directory"],["school directory Wallonia","French Community school directory"],
  ["lijst scholen Vlaanderen","Flemish Community school directory"],["school directory Flanders","Flemish Community school directory"],
  ["liste des écoles","school directories by education community"],["school directory Belgium","school directories by education community"],
  ["annuaire écoles Bruxelles","school directories by education community"]
])assert.equal(authoritiesFor(tokenize(query))[0]?.need,need,query);
for(const query of ["school directory Wallonia pupils","liste écoles Wallonie financement","liste écoles germanophones Wallonie","school directory Wallonia accessibility","school directory Ghent","school directory Wallonia unicorn","annuaire écoles FASE ETER","nombre écoles Wallonie","school directory university"]){
  assert.ok(!authoritiesFor(tokenize(query)).some(a=>/school director/.test(a.need)),query);
}
assert.ok(!authoritiesFor(["fase","eter","correspondance"]).some(a=>a.need.includes("FASE")));
assert.equal(authoritiesFor(["energy"]).length,0,"one word cannot satisfy both groups of a two-part need");
for(const words of [["child","poverty","i02"],["children","poverty"],["child","health"]])assert.ok(!authoritiesFor(words).some(a=>a.need==="childcare"),words.join(" "));
assert.equal(authoritiesFor(["childcare","capacity"])[0]?.need,"childcare");
assert.equal(authoritiesFor(["kinderopvangplaatsen","gemeente"])[0]?.need,"childcare");

for(const a of AUTHORITIES){assert.ok(a.ids.length&&a.why&&a.need&&a.when.length,a.need);for(const id of a.ids)assert.match(id,/^(curated|harvest|national):/,a.need)}
{
  // Phrase subjects and exact publisher aliases are distinct from generic token overlap.
  {
    const records=[
      {id:"national:food",title:"List of operators",provider:"Federal Agency for the Safety of the Food Chain",description:"Operators registered with the FASFC."},
      {id:"national:smiley",title:"Smiley List",provider:"Federal Agency for the Safety of the Food Chain",description:"A reliable self-checking system certified by an independent body."},
      {id:"national:slaughter",title:"Animal slaughtering",provider:"Statbel",description:"Number and weight of animals slaughtered."},
      {id:"national:heat",title:"Sterfte door hitte naar geslacht",provider:"Statbel",description:"Death statistics by sex."},
      {id:"national:bikes",title:"Stationnement vélo sécurisé",provider:"City",description:"Sécurité et alimentation électrique."},
      {id:"national:vector",title:"FASFC - exotic vector surveillance",provider:"Institute of Tropical Medicine",description:"FASFC study."},
      {id:"national:water",title:"Quality of water intended for human consumption",provider:"Bruxelles Environnement"},
      {id:"national:river",title:"Surface water quality",provider:"VMM"}
    ].map(r=>({...r,dataKind:"dataset",topic:"other",tier:"ready",distributions:[d("CSV","https://publisher.example/"+r.id+".csv")]}));
    const sdir=fs.mkdtempSync(path.join(os.tmpdir(),"mcp-phrases-")),b=buildIndex(records);
    writeIndex(path.join(sdir,"mcp"),b,{records:records.length,ranges:b.ranges});
    const call=mcpCall(dirEnv(sdir));
    const query=async(q)=>(await call("search_datasets",{query:q,limit:10})).structuredContent;
    for(const q of ["FAVV","AFSCA","FASFC","Agence fédérale pour la sécurité de la chaîne alimentaire","Lebensmittelsicherheit","sécurité alimentaire","voedselveiligheid","food safety"]){
      const r=await query(q);assert.deepEqual(r.results.map(v=>v.id).sort(),["national:food","national:smiley"],q);
      assert.equal(r.match_status,"reviewed_concepts_matched",q);
    }
    for(const q of ["Schlachtstatistik","slaughter statistics","statistiques d'abattage","slachtstatistieken"])assert.deepEqual((await query(q)).results.map(v=>v.id),["national:slaughter"],q);
    assert.deepEqual((await query("autocontrole")).results.map(v=>v.id),["national:smiley"]);
    assert.deepEqual((await query("operator registrations")).results.map(v=>v.id),["national:food"]);
    assert.deepEqual((await query("food hygiene inspections")).results,[]);
    assert.deepEqual((await query("food safety inspections")).results,[]);
    assert.equal((await query("FASFC - exotic vector surveillance")).results[0]?.id,"national:vector");
    assert.deepEqual((await query("Trinkwasserqualität")).results.map(v=>v.id),["national:water"]);
    assert.equal(normalizeSearchIntent("Zugpünktlichkeit"),"train punctuality");
    assert.equal(normalizeSearchIntent("Bevölkerung nach Gemeinde"),"population by municipality");
    assert.equal(normalizeSearchIntent("Luftqualität"),"luchtkwaliteit");
    fs.rmSync(sdir,{recursive:true,force:true});
  }
  // Full-file relationship evidence is version-scoped, not a claim about a
  // newer live file. The exact distribution must still be selected.
  {
    const audit=JSON.parse(fs.readFileSync(new URL("../public/relationships/favv-2026-12-07.json",import.meta.url),"utf8"));
    const dir=fs.mkdtempSync(path.join(os.tmpdir(),"mcp-relationship-"));
    const ids=["national:favv-afsca-operators","national:fasfc-activity-codes","national:afsca-smiley"];
    const keys=["operators","pap","smiley"];
    const records=ids.map((id,i)=>({id,title:"Reviewed record "+i,provider:"FASFC",dataKind:"dataset",topic:"health",tier:"ready",distributions:[d("CSV",audit.files[keys[i]].source_url)]}));
    const b=buildIndex(records);
    writeIndex(path.join(dir,"mcp"),b,{records:records.length,ranges:b.ranges});
    fs.mkdirSync(path.join(dir,"relationships"),{recursive:true});
    const reportPath=path.join(dir,"relationships/favv-2026-12-07.json");
    fs.writeFileSync(reportPath,JSON.stringify(audit));
    const call=mcpCall(dirEnv(dir));
    const result=async id=>(await call("get_dataset",{id})).structuredContent;
    const r=(await result(ids[0])).relationship_evidence;
    assert.equal(r.reference_date,"2026-12-07");
    assert.equal(r.status,"dated_whole_file_audit");
    assert.equal(r.provenance.length,3);
    assert.equal(r.operator_grain.activity_rows,audit.files.operators.rows);
    assert.equal(r.relationships[0].unmatched_activity_rows,15);
    assert.equal(r.relationships[1].matched_distinct_raw_ids,3471);
    assert.match(r.note,/not a live join/);
    assert.equal((await result(ids[1])).relationship_evidence.relationships.length,1);
    assert.equal((await result(ids[2])).relationship_evidence.relationships[0].status,"candidate_key_overlap_not_confirmed_identity");
    const {relationshipEvidence,compareReviewedProfile}=await import("../lib/relationship-evidence.mjs");
    const cached={validation:{status:"validated"},profiled_at:"2026-12-06",file:{url:audit.files.operators.source_url,rows:311784,rows_exact:true}};
    const comparison=compareReviewedProfile(cached,r,ids[0]);
    assert.equal(comparison.row_count_difference_snapshot_minus_profile,133);
    assert.equal(comparison.reviewed_snapshot.rows,311917);
    assert.equal(comparison.cached_profile.rows,311784);
    assert.match(comparison.note,/Do not combine column statistics/);
    assert.equal(compareReviewedProfile({...cached,file:{...cached.file,rows_exact:false}},r,ids[0]),null);
    assert.equal(compareReviewedProfile({...cached,file:{...cached.file,url:"https://example.test/other.csv"}},r,ids[0]),null);
    assert.equal(compareReviewedProfile({...cached,file:{...cached.file,rows:311917}},r,ids[0]),null);
    assert.equal(await relationshipEvidence({json:async()=>audit},ids[0],"https://example.test/other.csv"),null);
    const wrong={...audit,extraction_dates_aligned:false};
    assert.equal(await relationshipEvidence({json:async()=>wrong},ids[0],audit.files.operators.source_url),null);
    const corrupt=structuredClone(audit);corrupt.files.pap.extraction_date_evidence.dates={"2026-12-08":394};
    assert.equal(await relationshipEvidence({json:async()=>corrupt},ids[0],audit.files.operators.source_url),null);
    const municipal=JSON.parse(fs.readFileSync(new URL("../public/relationships/favv-municipalities-2026-12-07-v3.json",import.meta.url),"utf8"));
    fs.writeFileSync(path.join(dir,"relationships/favv-municipalities-2026-12-07-v3.json"),JSON.stringify(municipal));
    fs.mkdirSync(path.join(dir,"statbel"),{recursive:true});
    fs.copyFileSync(new URL("../public/statbel/places-v1.json",import.meta.url),path.join(dir,"statbel/places-v1.json"));
    assert.equal((await result(ids[0])).municipal_snapshot.reference_date,"2026-12-07");
    assert.equal((await result(ids[0])).municipal_snapshot.snapshot_version,3);
    assert.equal((await result(ids[0])).municipal_snapshot.locality_reference.edition,"2024/3");
    assert.equal(municipal.baseline_coverage.operator_entity_resolution.unique_candidate_municipality,196079);
    assert.equal(municipal.coverage.operator_entity_resolution.unique_candidate_municipality,211680);
    assert.equal(municipal.previous_snapshot.coverage.operator_entity_resolution.unique_candidate_municipality,211182);
    assert.equal(municipal.additional_locality_references[1].index_coverage.boundary_change_rows_excluded,18);
    assert.equal(municipal.coverage.smiley_entity_resolution.unique_candidate_municipality,3402);
    assert.equal((await result(ids[1])).municipal_snapshot,undefined);
    const query=async query=>(await call("search_datasets",{query})).structuredContent;
    const z=await query("FAVV operator IDs in Zottegem");
    assert.equal(z.favv_municipal_observation.status,"verified_partial_snapshot_count");
    assert.equal(z.favv_municipal_observation.count,686);
    assert.equal(z.favv_municipal_observation.complete_municipal_population,false);
    // Guard actual JSON bytes, not an assumed tokenizer or UI billing.
    const bytes=v=>Buffer.byteLength(JSON.stringify(v),"utf8");
    assert.ok(bytes(z.favv_municipal_observation)<=2400,"Municipality observation exceeds compact evidence budget");
    assert.ok(bytes(z)<=3700,"Municipality search exceeds compact response budget");
    assert.equal(z.favv_municipal_observation.sources.operators.sha256,municipal.sources.operators.sha256);
    assert.equal(z.favv_municipal_observation.sources.pap,undefined);
    assert.deepEqual(z.favv_municipal_observation.coverage.operator_entity_resolution,municipal.coverage.operator_entity_resolution);
    assert.equal(z.favv_municipal_observation.coverage.smiley_entity_resolution,undefined);
    assert.match(z.favv_municipal_observation.snapshot_url,/favv-municipalities-2026-12-07-v3\.json$/);
    assert.match(z.favv_municipal_observation.note,/not a complete municipal population/);
    const detail=(await result(ids[0])).municipal_snapshot;
    assert.ok(bytes(detail)<=3650,"Municipality metadata exceeds compact evidence budget");
    assert.equal(detail.locality_reference.sha256,municipal.locality_reference.sha256);
    assert.equal(detail.sources.operators.sha256,municipal.sources.operators.sha256);
    assert.equal(detail.baseline_coverage.operator_entity_resolution.unique_candidate_municipality,196079);
    const smileyObs=(await query("FAVV Smiley IDs in Zottegem")).favv_municipal_observation;
    assert.deepEqual(smileyObs.coverage.smiley_entity_resolution,municipal.coverage.smiley_entity_resolution);
    assert.match(smileyObs.note,/not inspection/);
    assert.ok(bytes(smileyObs)<=2400);
    const rowObs=(await query("FAVV activity rows in Zottegem")).favv_municipal_observation;
    assert.deepEqual(rowObs.coverage.operator_row_resolution,municipal.coverage.operator_row_resolution);
    assert.ok(bytes(rowObs)<=2800);

    assert.equal(z.results[0].id,ids[0]);
    assert.deepEqual(researchHits(z,"FAVV operator IDs in Zottegem"),[]);
    assert.equal((await query("AFSCA opérateurs à Zottegem")).favv_municipal_observation.count,686);
    assert.equal((await query("FASFC activity rows in Zottegem")).favv_municipal_observation.count,954);
    assert.equal((await query("FAVV Smiley IDs in Zottegem")).favv_municipal_observation.count,14);
    assert.equal((await query("FAVV operator IDs in Gent")).favv_municipal_observation.count,4690);
    assert.equal((await query("FAVV Smiley IDs in Gent")).favv_municipal_observation.count,97);
    assert.equal((await query("FAVV operators in Zottegem 2025")).favv_municipal_observation.status,"reference_date_not_supported");
    assert.equal((await query("FAVV operators in Belgium")).favv_municipal_observation.status,"municipality_not_established");
    assert.equal((await query("FAVV operators in Melle")).favv_municipal_observation.status,"municipality_not_established");
    assert.equal((await query("FAVV restaurants in Zottegem")).favv_municipal_observation,undefined);
    const batch=await query("FAVV operators in Zottegem and Gent");
    const bobs=batch.favv_municipal_observation;
    assert.equal(bobs.status,"verified_partial_snapshot_counts");
    assert.deepEqual(bobs.observations.map(x=>x.count),[686,4690]);
    assert.equal(bobs.count,undefined);
    assert.equal(bobs.complete_municipal_population,false);
    assert.equal(batch.results.length,1);
    assert.deepEqual(researchHits(batch,"FAVV operators in Zottegem and Gent"),[]);
    assert.ok(bytes(batch)<=4300,"Two-place count duplicates evidence");
    const mixed=(await query("FAVV operators in Zottegem and Paris")).favv_municipal_observation;
    assert.equal(mixed.status,"partially_resolved_municipality_selection");
    assert.equal(mixed.observations[0].count,686);
    assert.equal(mixed.observations[1].status,"municipality_not_established");
    assert.equal(mixed.observations[1].count,undefined);
    const dupe=(await query("FAVV operators in Ghent and Gent")).favv_municipal_observation;
    assert.equal(dupe.observations[1].status,"duplicate_municipality");
    const fr=(await query("AFSCA opérateurs à Zottegem et Gand")).favv_municipal_observation;
    assert.deepEqual(fr.observations.map(x=>x.count),[686,4690]);
    const hyphen=(await query("FAVV operators in La Roche-en-Ardenne")).favv_municipal_observation;
    assert.equal(hyphen.status,"verified_partial_snapshot_count");
    assert.equal(hyphen.place.type,"municipality");
    const max=(await query("FAVV operators in Zottegem, Gent, Brugge, Aalst, Leuven, Antwerpen")).favv_municipal_observation;
    assert.equal(max.status,"municipality_selection_limit");
    assert.equal(max.observations,undefined);
    assert.equal((await query("FAVV operators in Zottegem or Gent")).favv_municipal_observation.status,"alternative_or_comparison_not_supported");
    const y26=(await call("search_datasets",{query:"FAVV operators in Zottegem",covers_year:2026})).structuredContent;
    assert.equal(y26.favv_municipal_observation.count,686);
    assert.equal(y26.favv_municipal_observation.reference_date,"2026-12-07");
    assert.equal(y26.favv_municipal_observation.requested_coverage_year,2026);
    const y25=(await call("search_datasets",{query:"FAVV operators in Zottegem",covers_year:2025})).structuredContent;
    assert.equal(y25.favv_municipal_observation.status,"reference_year_not_supported");
    assert.deepEqual(y25.results,[]);
    const conflict=(await call("search_datasets",{query:"FAVV operators in Zottegem on 2026-12-07",covers_year:2025})).structuredContent;
    assert.equal(conflict.favv_municipal_observation.status,"reference_year_conflict");
    assert.equal((await query("FAVV operators in Zottegem today")).favv_municipal_observation.status,"current_observation_not_supported");
    for(const wording of ["How many FAVV operators are there in Zottegem?","Hoeveel FAVV-operatoren zijn er in Zottegem?","Combien d’opérateurs AFSCA à Zottegem ?","Wie viele FASFC Betriebe gibt es in Zottegem?"]){const v=await query(wording);assert.equal(v.favv_municipal_observation?.count,686,wording);}
    assert.equal((await query("FASFC registered establishments in Ghent")).favv_municipal_observation,undefined);
    assert.equal((await query("FAVV operators in Zottegem 2026-12-07")).favv_municipal_observation.count,686);
    const filtered=(await call("search_datasets",{query:"FAVV operators in Zottegem",topic:"energy"})).structuredContent;
    assert.equal(filtered.favv_municipal_observation.status,"source_excluded");assert.deepEqual(filtered.results,[]);
    assert.equal(Object.keys(municipal.municipalities).length,557);
    assert.equal(Object.values(municipal.municipalities).reduce((n,v)=>n+(v[0]||0),0),municipal.coverage.operator_entity_resolution.unique_candidate_municipality);
    assert.equal(Object.values(municipal.municipalities).reduce((n,v)=>n+(v[3]||0),0),municipal.coverage.smiley_entity_resolution.unique_candidate_municipality);
    assert.equal(Object.values(municipal.municipalities).reduce((n,v)=>n+(v[4]||0),0),municipal.coverage.smiley_operator_geo_overlap.same_candidate_municipality);
    fs.rmSync(dir,{recursive:true,force:true});
  }
  // AWV publisher identity and transportation measures must not be inferred
  // from generic road, traffic, work or safety token overlap.
  {
    const records=[
      {id:"national:awv-miv",title:"Meten-in-Vlaanderen: minuutwaarden verkeersmetingen",provider:"Agentschap Wegen en Verkeer",dataKind:"dataset",topic:"transport"},
      {id:"national:awv-work",title:"DATEX2 feed",description:"Actuele wegenwerken en incidenten",provider:"Agentschap Wegen en Verkeer",dataKind:"dataset",topic:"transport"},
      {id:"national:other",title:"Road traffic accidents",provider:"Statbel",dataKind:"dataset",topic:"transport"},
      {id:"national:energy",title:"Energy consumption by street",provider:"Fluvius",dataKind:"dataset",topic:"energy"}
    ];
    const sdir=fs.mkdtempSync(path.join(os.tmpdir(),"mcp-awv-")),b=buildIndex(records);
    writeIndex(path.join(sdir,"mcp"),b,{records:records.length,ranges:b.ranges});
    const call=mcpCall(dirEnv(sdir));
    const query=async(q)=>(await call("search_datasets",{query:q,scope:"all",limit:10})).structuredContent;
    for(const q of ["AWV","Agentschap Wegen en Verkeer","Flemish roads agency"]){
      const r=await query(q);assert.ok(r.results.length,q);assert.ok(r.results.every(x=>x.publisher==="Agentschap Wegen en Verkeer"),q);
    }
    for(const q of ["verkeerstellingen","traffic counts","comptages routiers"]){
      const r=await query(q);assert.equal(r.results[0]?.id,"national:awv-miv",q);
    }
    for(const q of ["wegenwerken","roadworks","travaux routiers"]){
      const r=await query(q);assert.equal(r.results[0]?.id,"national:awv-work",q);
    }
    fs.rmSync(sdir,{recursive:true,force:true});
  }
  // Environmental search: translated compound subjects must retain region,
  // publisher identity, public accessibility, and observation-year semantics.
  {
    const {regionalCatalogueEvidence,mapEditionEvidence,regionBlocksTool,regionalToolBlocked,environmentalRegionIntent,environmentalGeographyNote,geospatialAccess}=await import("../public/environment-discovery-v1.mjs");
    const {reviewedSearchQuery,reviewedConceptKeys}=await import("../public/dataset-synonyms-v1.mjs");
    const {distributionKind}=await import("./distribution-kind.mjs");
    assert.equal(reviewedSearchQuery("Leefmilieu Brussel"),"brusselsenvironmentpublisher");
    assert.ok(!reviewedConceptKeys({title:"Mention of Leefmilieu Brussel",publisher:"City of Ghent"}).includes("~publisherbrusselsenvironment"));
    assert.deepEqual(regionalCatalogueEvidence({geography:"Wallonia",title:"Noise in Brussels",publisher:"SPW ARNE"}),["wallonia"]);
    assert.deepEqual(regionalCatalogueEvidence({title:"Road traffic noise",publisher:"Brussels Environment"}),["brussels"]);
    assert.deepEqual(regionalCatalogueEvidence({title:"Waste",publisher:"Open Data Wallonie-Bruxelles"}),[]);
    assert.equal(regionBlocksTool("brussels","flood_risk"),true);
    assert.equal(regionBlocksTool("wallonia","subsurface_at_location"),true);
    assert.equal(regionBlocksTool("brussels","air_quality"),false);
    assert.equal(mapEditionEvidence("Flood hazard 2025",[2013,2013]).differs_from_indexed_coverage,true);
    assert.equal(mapEditionEvidence("Law of 2025",null),null);
    assert.equal(distributionKind({format:"GML",url:"https://example.be/data.gml"}),"download");
    assert.equal(distributionKind({format:"XML",url:"https://example.be/service.xml?REQUEST=GetCapabilities"}),"service");
    assert.equal(distributionKind({format:"CSV",url:"https://example.be/export.csv?REQUEST=GetFeature&BBOX=1,2,3,4"}),"service");
    assert.equal(distributionKind({format:"CSV",url:"https://example.be/export.csv?REQUEST=GetFeature&COUNT=10"}),"service");
    assert.equal(regionalToolBlocked("flood risk Brussels and Flanders","flood_risk"),true);
    assert.equal(environmentalRegionIntent("flood hazard outside Brussels",["floodhazardconcept","brussels"]),null);
    assert.ok(environmentalGeographyNote("flood hazard outside Brussels",["floodhazardconcept","brussels"]));
    assert.equal(geospatialAccess([{f:"WFS",u:"https://example.be/wfs?SERVICE=WFS&REQUEST=GetCapabilities"}]).options[0].role,"service_metadata");
    assert.equal(geospatialAccess([{f:"WMS",u:"https://example.be/wms"}]).options[0].role,"rendered_map_service");
    assert.equal(geospatialAccess([{f:"GEOTIFF",u:"https://example.be/a.tif"}]).options[0].role,"raster_file");
    assert.equal(geospatialAccess([{f:"GeoPackage",u:"https://example.be/a.gpkg"}]).options[0].role,"spatial_container");
    assert.equal(geospatialAccess([{f:"GeoJSON",u:"https://example.be/a.geojson",fm:1}]),null);
    const records=[
      {id:"national:br-noise",title:"INSPIRE - Strategic road traffic noise map 2021 - Lden",provider:"Bruxelles Environnement",dataKind:"dataset",topic:"environment"},
      {id:"national:wa-noise",title:"Bruit routier",provider:"SPW ARNE",geoCoverage:"Wallonia",dataKind:"dataset",topic:"environment"},
      {id:"national:fl-noise",title:"Geluidsbelastingskaart 2021 wegverkeer",provider:"Departement Omgeving",geoCoverage:"Flanders",dataKind:"dataset",topic:"environment"},
      {id:"national:br-soil",title:"Soil condtion inventory",provider:"Bruxelles Environnement",dataKind:"dataset",topic:"geology"},
      {id:"national:br-flood",title:"Flood hazard 2025",description:"Revised methodology compared with 2019 and 2024 studies.",provider:"Bruxelles Environnement",geoCoverage:"Brussels-Capital",temporal:{start:"2013-01-01",end:"2013-12-31"},dataKind:"dataset",topic:"water"},
      {id:"national:2f75f24b-961a-45f1-a2ca-0eed6b55d812",title:"Flood hazard 2019",provider:"Bruxelles Environnement",geoCoverage:"Brussels-Capital",temporal:{start:"2013-01-01",end:"2013-12-31"},dataKind:"dataset",topic:"water"},
      {id:"national:br-flood-risk",title:"Flood risk 2019",provider:"Bruxelles Environnement",geoCoverage:"Brussels-Capital",dataKind:"dataset",topic:"water"},
      {id:"national:br-trees",title:"Arbres gérés par la Ville de Bruxelles",provider:"Brussels Open Data",dataKind:"dataset",topic:"environment"},
      {id:"national:wa-trees",title:"Inventaire des arbres publics",provider:"SPW ARNE",dataKind:"dataset",topic:"environment"},
      {id:"national:br-groundwater",title:"Groundwater level monitoring network",provider:"Bruxelles Environnement",dataKind:"dataset",topic:"water"},
      {id:"national:br-groundwater-quality",title:"Groundwater quality monitoring network",provider:"Bruxelles Environnement",dataKind:"dataset",topic:"water"},
      {id:"national:br-permit",title:"Environmental permit applications in the Brussels-Capital Region",provider:"Paradigm",dataKind:"dataset",topic:"environment"},
      {id:"national:br-planning",title:"Urban planning permit applications in the Brussels-Capital Region",provider:"Paradigm",dataKind:"dataset",topic:"places"},
      {id:"national:wa-flood",title:"Aléa d'inondation",provider:"SPW ARNE",geoCoverage:"Wallonia",dataKind:"dataset",topic:"water"},
      {id:"national:br-green",title:"INSPIRE - Public green spaces",provider:"Bruxelles Environnement",dataKind:"dataset",topic:"environment"},
      {id:"national:br-private",title:"Private green spaces",provider:"Bruxelles Environnement",dataKind:"dataset",topic:"environment"},
      {id:"national:br-heat",title:"Urban heat islands",provider:"Bruxelles Environnement",dataKind:"dataset",topic:"environment"},
      {id:"national:br-impervious",title:"Impervious surfaces",provider:"Bruxelles Environnement",dataKind:"dataset",topic:"environment"},
      {id:"national:noise-incidental",title:"Traffic noise in Brussels",provider:"City of Ghent",geoCoverage:"Flanders",dataKind:"dataset",topic:"transport"},
      {id:"national:br-bike",title:"Brussels bicycle counters",provider:"Brussels Mobility",temporal:{start:"2025-01-01",end:"2025-12-31"},dataKind:"dataset",topic:"transport"},
      ...(await loadCuratedItems()).filter(a=>/^curated:brussels-(?:peb-statistics|peb-register|municipal-waste|bruwater|flowbru|noisemonitoring|brugeotool|environment-geodata)$/.test(a.id))
    ];
    const sdir=fs.mkdtempSync(path.join(os.tmpdir(),"mcp-environment-regions-")),b=buildIndex(records);
    try{
      writeIndex(path.join(sdir,"mcp"),b,{records:records.length,ranges:b.ranges});
      const call=mcpCall(dirEnv(sdir));
      const query=async(q,extra={})=>(await call("search_datasets",{query:q,limit:10,...extra})).structuredContent;
      for(const q of ["Leefmilieu Brussel","Bruxelles Environnement","Brussels Environment"]){
        const r=await query(q);assert.ok(r.results.length,q);assert.ok(r.results.every(x=>x.publisher==="Bruxelles Environnement"),q);
      }
      for(const [q,id] of [
        ["geluidsoverlast wegverkeer Brussel","national:br-noise"],["bruit routier Bruxelles","national:br-noise"],["road traffic noise Brussels","national:br-noise"],
        ["bruit routier Wallonie","national:wa-noise"],["road traffic noise Flanders","national:fl-noise"],
        ["inventaire état du sol Bruxelles","national:br-soil"],["inventaris bodemtoestand Brussel","national:br-soil"],
        ["aléa inondation Bruxelles","national:br-flood"],["overstromingsgevaar Brussel","national:br-flood"],["flood hazard Wallonia","national:wa-flood"],
        ["espaces verts accessibles au public Bruxelles","national:br-green"],["openbare groene ruimten Brussel","national:br-green"],
        ["îlots de chaleur Bruxelles","national:br-heat"],["urban heat island Brussels","national:br-heat"],
        ["imperméabilisation sols Bruxelles","national:br-impervious"],["impervious surfaces Brussels","national:br-impervious"],
        ["BruWater","curated:brussels-bruwater"],["Flowbru","curated:brussels-flowbru"],["WebNoise","curated:brussels-noisemonitoring"]
      ]){
        const r=await query(q);assert.equal(r.results[0]?.id,id,q+" "+JSON.stringify(r.results.map(v=>v.id)));
      }
      assert.equal((await query("aléa inondation Région de Bruxelles-Capitale")).results[0]?.id,"national:br-flood");
      assert.equal((await query("flood hazard Brussels 2019")).results[0]?.id,"national:2f75f24b-961a-45f1-a2ca-0eed6b55d812");
      assert.equal((await query("flood risk Brussels")).results[0]?.id,"national:br-flood-risk");
      assert.equal((await query("bomeninventaris Brussel")).results[0]?.id,"national:br-trees");
      assert.equal((await query("inventaire des arbres Wallonie")).results[0]?.id,"national:wa-trees");
      assert.equal((await query("grondwaterkwaliteit Brussel")).results[0]?.id,"national:br-groundwater-quality");
      assert.ok((await query("grondwaterstanden Brussel")).results.some(r=>r.id==="national:br-groundwater"));
      assert.ok((await query("grondwaterstanden Brussel")).results.every(r=>r.id!=="national:br-groundwater-quality"));
      assert.equal((await query("milieuvergunningen Brussel")).results[0]?.id,"national:br-permit");
      assert.ok((await query("flood hazard Brussels and Flanders")).geographic_query_note);
      assert.ok((await query("flood hazard outside Brussels")).geographic_query_note);
      assert.equal((await query("flood hazard Brussels 2024")).results.length,0);
      const publicGreen=await query("espaces verts accessibles au public Bruxelles");
      assert.ok(publicGreen.results.every(r=>r.id!=="national:br-private"));
      const wrongRegion=await query("urban heat island Wallonia");assert.deepEqual(wrongRegion.results,[]);
      const flood=await query("flood hazard Brussels",{covers_year:2025});assert.deepEqual(flood.results,[]);
      assert.equal(flood.excluded_map_editions?.[0]?.id,"national:br-flood");
      const selectedEdition=await query("flood hazard Brussels 2025");
      assert.equal(selectedEdition.results[0]?.map_edition?.title_edition_year,2025);
      assert.equal(selectedEdition.requested_map_edition?.year,2025);
      assert.ok((await query("flood hazard Brussels 2019")).results.every(r=>r.map_edition?.title_edition_year===2019));
      const application=(await call("get_dataset",{id:"curated:brussels-bruwater"})).structuredContent;
      assert.equal(application.preview_available,false);
      assert.equal(application.analysis?.download,undefined);
      assert.equal(application.analysis?.access_links?.[0]?.kind,"landing_page");
      assert.equal((await query("BrugeoTool",{scope:"all"})).results[0]?.id,"curated:brussels-brugeotool");
      assert.ok((await query("BrugeoTool")).alternate_scopes?.scopes.includes("maps"));
      assert.equal((await query("certificats PEB Bruxelles",{scope:"publications"})).results[0]?.id,"curated:brussels-peb-statistics");
      assert.equal((await query("déchets ménagers Bruxelles",{scope:"publications"})).results[0]?.id,"curated:brussels-municipal-waste");
      const detail=(await call("get_dataset",{id:"national:br-flood"})).structuredContent;
      assert.equal(detail.period.from,"2013-01-01");assert.equal(detail.map_edition.title_edition_year,2025);
      const {comparePreviewCard}=await import("../mcp-server.mjs");
      const file={u:"https://example.be/inventory.csv"},cached={file:{url:file.u,rows:1,rows_exact:true},coverage:{time:null,refresh_time:{column:"date_refreshed",from:"2026-12-05",to:"2026-12-05"}}};
      const comparison=comparePreviewCard(cached,file,1,false,new Map([["date_refreshed","2026-12-09"]]),new Map());
      assert.equal(comparison.differences[0].field,"latest_record_refresh");
    }finally{fs.rmSync(sdir,{recursive:true,force:true});}
  }
  // A named publisher is not a synonym for the entire energy domain.
  {
    const records=[
      {id:"national:operator",title:"Energy consumption",description:"Annual municipality and street electricity and gas consumption.",provider:"Fluvius",dataKind:"dataset",topic:"energy"},
      {id:"national:production",title:"Local electricity production by municipality",provider:"Fluvius",dataKind:"dataset",topic:"energy"},
      {id:"national:storage",title:"Energy storage systems connected to the distribution grid",provider:"Fluvius",dataKind:"dataset",topic:"energy"},
      {id:"national:wastebattery",title:"Used battery collection and recycling",provider:"Fluvius",dataKind:"dataset",topic:"energy"},
      {id:"national:otherstorage",title:"Energy storage systems",provider:"ORES",dataKind:"dataset",topic:"energy"},
      {id:"national:gasnetwork",title:"Gas grid operators by municipality",provider:"Fluvius",dataKind:"dataset",topic:"energy"},
      {id:"national:statconsumption",title:"Verbruiksgegevens per NACE sector",description:"Hoofdgemeente, verbruik.",provider:"Fluvius",dataKind:"dataset",topic:"energy"},
      {id:"national:ev",title:"Aangemelde private laadpunten voor elektrische voertuigen",provider:"Fluvius",dataKind:"dataset",topic:"energy"},
      {id:"national:foreign",title:"Electricity capacity",provider:"Elia",description:"Fluvius capacity",dataKind:"dataset",topic:"energy"},
      {id:"national:cityev",title:"Laadpalen",provider:"City of Ghent",dataKind:"dataset",topic:"energy"},
      ...(await loadCuratedItems()).filter(a=>a.id==="curated:fluvius-capaciteitswijzer"||a.id==="curated:fluvius-netcongestie-kaarten")
    ];
    const sdir=fs.mkdtempSync(path.join(os.tmpdir(),"mcp-energy-publisher-")),b=buildIndex(records);
    writeIndex(path.join(sdir,"mcp"),b,{records:records.length,ranges:b.ranges});
    const call=mcpCall(dirEnv(sdir));
    const query=async(q,scope="all")=>(await call("search_datasets",{query:q,scope,limit:10})).structuredContent;
    assert.ok((await query("Fluvius")).results.every(r=>r.publisher==="Fluvius"));
    for(const q of ["Fluvius laadpalen","Fluvius charging points","Fluvius bornes de recharge","Fluvius Ladepunkte"]){
      const r=await query(q);assert.deepEqual(r.results.map(v=>v.id),["national:ev"],q);
      assert.equal(r.related_tool,undefined,q);
    }
    for(const q of ["Fluvius gemeentelijk elektriciteitsverbruik","Fluvius electricity consumption","Fluvius consommation d’électricité","Fluvius Stromverbrauch"]){
      const r=await query(q);assert.ok(r.results.length,q);
      assert.ok(r.results.every(v=>["national:operator","national:statconsumption"].includes(v.id)),q+" returned "+JSON.stringify(r.results.map(v=>v.id)));
    }
    for(const q of ["Fluvius netcapaciteit","Fluvius grid congestion","Fluvius Netzkapazität"]){
      const r=await query(q);assert.ok(r.results.length,q);
      assert.ok(r.results.every(v=>v.id==="curated:fluvius-capaciteitswijzer"||v.id==="curated:fluvius-netcongestie-kaarten"),q);
    }
    for(const q of ["Fluvius thuisbatterijen","Fluvius home batteries","Fluvius batteries domestiques","Fluvius Heimspeicher","Fluvius energieopslag","Fluvius stockage d’énergie"]){
      const r=await query(q);assert.deepEqual(r.results.map(v=>v.id),["national:storage"],q);
      assert.equal(r.related_tool,undefined,q);
    }
    assert.notEqual((await query("Fluvius used battery collection")).results[0]?.id,"national:storage");
    const map=await query("Fluvius Capaciteitswijzer","maps");
    assert.equal(map.results[0]?.id,"curated:fluvius-capaciteitswijzer");
    const scoped=await query("Fluvius Capaciteitswijzer","datasets");
    assert.deepEqual(scoped.results,[]);
    assert.equal(scoped.scope_suggestion.scope,"maps");
    const detail=(await call("get_dataset",{id:"curated:fluvius-capaciteitswijzer"})).structuredContent;
    assert.equal(detail.kind,"map-service");assert.equal(detail.preview_available,false);
    assert.equal(detail.analysis.download,undefined);assert.equal(detail.analysis.duckdb,undefined);
    assert.equal(detail.licence.family,"unknown");
    fs.rmSync(sdir,{recursive:true,force:true});
  }
  const curatedAssets=await loadCuratedItems();
  const popAsset=curatedAssets.find(a=>a.id==="curated:statbel-pop-residence-2026");
  assert.deepEqual(popAsset.temporal,{start:"2026-01-01",end:"2026-01-01"});
  assert.equal(popAsset.distributions.length,2);
  assert.ok(popAsset.distributions.some(d=>d.format==="ZIP"&&d.url.endsWith("/TF_SOC_POP_STRUCT_2026.zip")));
  assert.ok(popAsset.distributions.some(d=>d.format==="XLSX"&&d.url.endsWith("/TF_SOC_POP_STRUCT_2026.xlsx")));
  assert.ok(popAsset.distributions.every(d=>d.url!==popAsset.officialUrl));
  const {curatedPeriod}=await import("./build-mcp-index.mjs");
  assert.deepEqual(curatedPeriod({time:"reference date 2024-02-29"}),{start:"2024-02-29",end:"2024-02-29"});
  assert.equal(curatedPeriod({time:"reference date 2025-02-29"}),null);
  assert.deepEqual(curatedPeriod({time:"reference year 2026"}),{start:"2026-01-01",end:"2026-12-31"});
  const popDir=fs.mkdtempSync(path.join(os.tmpdir(),"mcp-pop-distributions-")),popBuilt=buildIndex([popAsset]);
  try{
    writeIndex(path.join(popDir,"mcp"),popBuilt,{records:1,ranges:popBuilt.ranges});
    const detail=(await mcpCall(dirEnv(popDir))("get_dataset",{id:popAsset.id})).structuredContent;
    assert.equal(detail.period.from,"2026-01-01");
    assert.equal(detail.period.to,"2026-01-01");
    assert.equal(detail.files.length,2);
    assert.ok(detail.files.every(f=>f.access_kind==="download"||f.access_kind==="declared_download"));
    assert.ok(detail.analysis.download.endsWith("/TF_SOC_POP_STRUCT_2026.zip")||detail.analysis.download.endsWith("/TF_SOC_POP_STRUCT_2026.xlsx"));
    assert.equal(detail.preview_available,false);
  }finally{fs.rmSync(popDir,{recursive:true,force:true})}

  const reports=curatedAssets.filter(a=>a.id.startsWith("curated:vmm-")&&a.dataKind==="publication");
  assert.equal(reports.filter(a=>a.topic==="water").length,5);
  assert.equal(reports.filter(a=>a.id.includes("financieel-jaarverslag")).length,3);
  const rd=fs.mkdtempSync(path.join(os.tmpdir(),"mcp-vmm-")),rb=buildIndex([...reports,...items]);
  try{
    writeIndex(path.join(rd,"mcp"),rb,{records:rb.docs.length,ranges:rb.ranges});
    const req=mcpCall(dirEnv(rd));
    for(const report of reports){
      const year=Number(report.temporal.start.slice(0,4));
      for(const scope of ["publications","all"]){
        const res=(await req("search_datasets",{query:report.title,scope,covers_year:year,language:"nl",limit:1})).structuredContent;
        assert.equal(res.results[0]?.id,report.id,report.title+" "+scope);
        assert.equal(res.match_status,"exact_title");
        assert.equal(res.related_tool,undefined);
      }
      const compat=JSON.parse((await req("search",{query:report.title})).content[0].text);
      assert.equal(compat.results[0]?.id,report.id,report.title);
      assert.equal(compat.results.length,1,"exact report identity excludes distractors");
      const byId=JSON.parse((await req("search",{query:report.id})).content[0].text);
      assert.equal(byId.results[0]?.id,report.id);
      const citation=JSON.parse((await req("fetch",{id:report.id})).content[0].text);
      if(report.issuedAt)assert.match(citation.text,new RegExp("First published: "+report.issuedAt));
      else assert.doesNotMatch(citation.text,/First published:/);
      assert.match(citation.text,new RegExp("Reference period: "+year+"-01-01 to "+year+"-12-31"));
      assert.match(citation.text,/Preview available: no/);
      assert.match(citation.text,/linked report\/file itself was not read by fetch/);
      assert.equal(citation.metadata.kind,"publication");
      assert.equal(citation.metadata.url_role,"publisher_landing_page");
      assert.equal(citation.metadata.publisher_url,citation.url);
      assert.equal(citation.metadata.licence_family,"unknown");
      const detail=(await req("get_dataset",{id:report.id})).structuredContent;
      assert.equal(detail.kind,"publication");
      assert.equal(detail.first_published,report.issuedAt||undefined);
      assert.equal(detail.period.from,year+"-01-01");
      assert.equal(detail.period.to,year+"-12-31");
      assert.equal(detail.licence.family,"unknown");
      assert.equal(detail.preview_available,false);
      if(report.distributions.length){assert.equal(detail.files[0].format,"PDF");assert.equal(detail.files[0].access_kind,"download");}
      else{assert.equal((detail.files??[]).length,0);assert.match(citation.text,/direct PDF URL and contents not verified/)}
      assert.equal(detail.access_tier,"document");
      for(const filters of [{scope:"datasets"},{scope:"all",covers_year:year+1},{scope:"all",language:"fr"},{scope:"all",open_licence_only:true}]){
        const excluded=(await req("search_datasets",{query:report.id,...filters})).structuredContent;
        assert.equal(excluded.results.length,0,JSON.stringify(filters));
      }
    }
    for(const query of ["jaarverslag VMM","annual report Vlaamse Milieumaatschappij","rapport annuel VMM"]){
      const r=(await req("search_datasets",{query,scope:"publications",limit:5})).structuredContent;
      assert.equal(r.publisher_constraint.publisher,"Flanders Environment Agency",query);
      assert.ok(r.results.length,query);
      assert.ok(r.results.every(x=>x.publisher==="Flanders Environment Agency"&&!x.matches_only),query);
      assert.equal(r.related_tool,undefined,query);
      assert.equal(r.results[0].covers_years[1],2025,query);
    }
    const financial=(await req("search_datasets",{query:"financieel jaarverslag VMM 2024",scope:"all"})).structuredContent;
    assert.deepEqual(financial.results.map(x=>x.id),["curated:vmm-financieel-jaarverslag-2024"]);
    const noReports=(await req("search_datasets",{query:"jaarverslag VMM",scope:"publications",covers_year:2035})).structuredContent;
    assert.equal(noReports.results.length,0);
    const datasetReport=(await req("search_datasets",{query:"jaarverslag VMM"})).structuredContent;
    assert.equal(datasetReport.results.length,0);assert.equal(datasetReport.scope_suggestion.scope,"publications");
    // Coverage order is a hard invariant across the lexical portion, even
    // when the partial match has stronger title or rarity weights.
    const all=(await req("search_datasets",{query:"water annual reports",scope:"all",limit:10})).structuredContent;
    assert.ok(all.results[0].id.startsWith("curated:vmm-"));
    assert.ok(!all.results[0].matches_only);
    const coverage=all.results.map(r=>r.matches_only?.length??3);
    assert.deepEqual(coverage,[...coverage].sort((a,b)=>b-a));
    for(const query of ["water annual reports","jaarverslag drinkwater","rapport annuel eau potable"]){
      const r=(await req("search_datasets",{query,scope:"publications",limit:3})).structuredContent;
      assert.ok(r.results.some(x=>x.id.startsWith("curated:vmm-")),query);
      assert.equal(r.related_tool,undefined);
      if(query==="water annual reports")assert.ok(r.results.some(x=>x.id.startsWith("curated:vmm-")&&!x.matches_only),query+" must match all three ranked terms");
    }
  }finally{fs.rmSync(rd,{recursive:true,force:true})}

  const vatRegional=curatedAssets.find(a=>a.id==="curated:statbel-vat-region-sector-2025");
  assert.ok(vatRegional);
  assert.equal(vatRegional.topic,"economy");
  assert.deepEqual(vatRegional.temporal,{start:"2025-01-01",end:"2025-12-31"});
  const vatAssets=curatedAssets.filter(a=>a.id==="curated:statbel-vat-legal-form-2025"||a.id==="curated:statbel-vat-employer-class-2025");
  assert.equal(vatAssets.length,2);
  for(const a of vatAssets){
    assert.equal(a.topic,"economy",a.id);
    assert.deepEqual(a.temporal,{start:"2025-01-01",end:"2025-12-31"});
    assert.equal(a.distributions.length,2);
    assert.ok(a.distributions.some(d=>d.url.includes("Nace2008_2025.zip")));
    assert.ok(a.distributions.some(d=>d.url.includes("Nace2025_2025.zip")));
  }
  const FASE_ID="harvest:open-data-wallonie-bruxelles:fwb-age-fichier-signaletique-des-etablissements-d-enseignement-de-la-federation-";
  const schoolAssets=curatedAssets.filter(x=>["curated:onderwijs-instellingen-v2","curated:onderwijs-locations-v1"].includes(x.id));
  assert.equal(schoolAssets.length,2);
  const adi=curatedAssets.find(a=>a.id==="curated:statbel-administrative-disposable-income-municipality");
  assert.ok(adi);assert.deepEqual(adi.temporal,{start:"2015-01-01",end:"2024-12-31"});assert.equal(adi.topic,"economy");
  assert.equal(adi.distributions.length,2);assert.ok(adi.distributions.every(d=>/TF_SOC_ADI_MUNTY/.test(d.url)));
  const sector2026=curatedAssets.find(a=>a.id==="curated:statbel-pop-sector-2026-new");
  assert.ok(sector2026);assert.deepEqual(sector2026.temporal,{start:"2026-01-01",end:"2026-12-31"});
  assert.match(sector2026.provenance,/22 October 2026/);
  const pinItems=[
    {...sector2026,provider:"Statbel"},{id:"national:NodeID5761",title:"Population by Statistical sector - 2024",provider:"Statbel",dataKind:"dataset",topic:"population",temporal:{start:"2024-01-01",end:"2024-12-31"}},{id:"national:NodeID6475",title:"Population by Statistical sector",provider:"Statbel",dataKind:"dataset",topic:"population",temporal:{start:"2025-01-01",end:"2025-12-31"}},
    adi,...vatAssets,vatRegional,...schoolAssets,
    {id:FASE_ID,title:"FWB AGE Fichier signalétique des établissements d'enseignement de la Fédération Wallonie-Bruxelles (FASE) 2027",provider:"Fédération Wallonie-Bruxelles",dataKind:"dataset",topic:"education",license:"CC BY",tier:"ready",distributions:[]},
    {id:"national:audiovisual",title:"Les opérateurs audiovisuels soutenus par la Fédération Wallonie-Bruxelles",provider:"Fédération Wallonie-Bruxelles",dataKind:"dataset",topic:"culture",tier:"ready",distributions:[]},
    {"id":"harvest:dov:series:g3dv2","title":"G3Dv2 – Geologisch 3D-model van de Vlaamse ondergrond, versie 2","provider":"Databank Ondergrond Vlaanderen (DOV)","dataKind":"dataset","topic":"geology","tier":"download","distributions":[]},
    {"id":"harvest:dov:series:g3dv3","title":"G3Dv3 – Geologisch 3D-model van de Vlaamse ondergrond, versie 3","provider":"Databank Ondergrond Vlaanderen (DOV)","dataKind":"dataset","topic":"geology","tier":"download","distributions":[]},
    {"id":"harvest:dov:series:g3dv3_1","title":"G3Dv3.1 – Geologisch 3D-model van de Vlaamse ondergrond, versie 3.1","provider":"Databank Ondergrond Vlaanderen (DOV)","dataKind":"dataset","topic":"geology","tier":"download","distributions":[]},
    {"id":"harvest:dov:series:h3d","title":"H3Dv2 – Hydrogeologisch 3D-model van de Vlaamse ondergrond, versie 2","provider":"Databank Ondergrond Vlaanderen (DOV)","dataKind":"dataset","topic":"geology","tier":"download","distributions":[]},
    {"id":"harvest:dov:series:h3dv2_1","title":"H3Dv2.1 – Hydrogeologisch 3D-model van de Vlaamse ondergrond, versie 2.1","provider":"Databank Ondergrond Vlaanderen (DOV)","dataKind":"dataset","topic":"geology","tier":"download","distributions":[]},
    {id:"national:NodeID2796",title:"Datalab - Maandevolutie van de btw-plichtige ondernemingen volgens NACE",provider:"Statbel",dataKind:"dataset",topic:"economy",temporal:{start:"2019-01-01",end:"2020-12-31"},tier:"download",distributions:[]},
    {id:"national:NodeID6890",title:"Maandevolutie van de btw-plichtige ondernemingen volgens NACE 2025",provider:"Statbel",dataKind:"dataset",topic:"economy",temporal:{start:"2025-01-01",end:"2026-12-31"},tier:"download",distributions:[]},
    {id:"national:cd04cf969202dc08d00382e22c3fda4a3d8cfd2e",title:"Statistics on the number of VAT units (monthly)",provider:"Statbel",dataKind:"dataset",topic:"economy",tier:"download",distributions:[]},
    {id:"national:19e34047ba5f0c72d4100b5b0c38e987c15c61bf",title:"Monthly evolution VAT-registered enterprises, 30 days by activity",provider:"Statbel",dataKind:"dataset",topic:"economy",tier:"download",distributions:[]},
    {id:"national:historic-vat",title:"Enterprises subject to VAT according to legal form",provider:"Statbel",dataKind:"dataset",topic:"economy",temporal:{start:"2024-01-01",end:"2024-12-31"},tier:"download",distributions:[]},
    {id:LOCAL_RATE_ID,title:"Localized unemployment rates of 15-64 year olds in the ILO sense - Belgium",provider:"IWEPS",description:"LFS calibrated local rates by municipality",dataKind:"dataset",topic:"energy",euThemes:["ENER"],temporal:{start:"1999-01-01",end:"2019-01-01"},tier:"download",distributions:[]},
    {id:BENEFIT_ID,title:"Monthly benefit statistics by status, municipality, arrondissement and province",provider:"ONEM",dataKind:"dataset",topic:"economy",curated:true,tier:"ready",distributions:[]},
    {id:"curated:statbel-pop-residence-2026",title:"Population by place of residence",description:"Population by municipality",provider:"Statbel",dataKind:"dataset",topic:"population",curated:true,tier:"download",distributions:[d("CSV","https://statbel.example/r.csv")]},
    {id:"curated:statbel-pop-sector-2025-new",title:"Population by statistical sector",provider:"Statbel",dataKind:"dataset",topic:"population",curated:true,tier:"download",distributions:[d("CSV","https://statbel.example/sector.csv")]},
    {id:"curated:statbel-population-density-municipality",title:"Population density by municipality — 1992–2026",provider:"Statbel",dataKind:"dataset",topic:"population",curated:true,temporal:{start:"1992-01-01",end:"2026-12-31"},tier:"download",distributions:[d("XLSX","https://statbel.example/density.xlsx")]},
    {id:"national:p1",title:"City population by municipality and district",provider:"City of Somewhere",description:"population municipality",dataKind:"dataset",topic:"population",licenseFamily:"open",tier:"ready",distributions:[d("CSV","https://city.example/p.csv")]},
    {id:"curated:kbo-open-full-active",title:"Complete active-entity Open Data file",provider:"FPS Economy",dataKind:"dataset",topic:"economy",curated:true,tier:"download",distributions:[]},
    {id:"national:indicator-poverty",title:"Child poverty (i02)",provider:"Federal Planning Bureau",dataKind:"dataset",topic:"economy",tier:"download",distributions:[]},
    {id:"curated:opgroeien-childcare-capacity-2026",title:"Childcare places and locations",provider:"Opgroeien",dataKind:"dataset",topic:"education",curated:true,tier:"download",distributions:[]},
    {id:"national:NodeID1675",title:"Real estate sales according to the nature of the property in the deed of sale - Belgium",description:"Sales of real estate, number of transactions, median prices by municipality",provider:"Statbel",dataKind:"dataset",topic:"economy",tier:"ready",distributions:[d("XLSX","https://statbel.example/modern-property.xlsx")]},
    {id:"national:NodeID674",title:"Sales of real estate by district according to the nature of the property in the land register",provider:"Statbel",dataKind:"dataset",topic:"economy",license:"CC BY",tier:"ready",distributions:[d("XLSX","https://statbel.example/property.xlsx")]},
    {id:"national:NodeID4027",title:"Monthly evolution of bankruptcies according to NACE",provider:"Statbel",dataKind:"dataset",topic:"economy",license:"CC BY",tier:"ready",distributions:[]},
    {id:"curated:ircel-rio-commune",title:"RIO annual/daily results by commune",provider:"IRCEL-CELINE",dataKind:"dataset",topic:"environment",curated:true,tier:"download",distributions:[]}
  ];
  const pdir=fs.mkdtempSync(path.join(os.tmpdir(),"mcp-pin-")),pb=buildIndex(pinItems);
  writeIndex(path.join(pdir,"mcp"),pb,{records:pinItems.length,ranges:pb.ranges,pins:{"national:NodeID1675":pb.ids.get("national:NodeID1675"),[FASE_ID]:pb.ids.get(FASE_ID),...Object.fromEntries(schoolAssets.map(x=>[x.id,pb.ids.get(x.id)])),"harvest:dov:series:g3dv3_1":pb.ids.get("harvest:dov:series:g3dv3_1"),"harvest:dov:series:h3dv2_1":pb.ids.get("harvest:dov:series:h3dv2_1"),[LOCAL_RATE_ID]:pb.ids.get(LOCAL_RATE_ID),[BENEFIT_ID]:pb.ids.get(BENEFIT_ID),"curated:statbel-pop-residence-2026":pb.ids.get("curated:statbel-pop-residence-2026"),"curated:statbel-pop-sector-2025-new":pb.ids.get("curated:statbel-pop-sector-2025-new"),"curated:statbel-population-density-municipality":pb.ids.get("curated:statbel-population-density-municipality"),"curated:kbo-open-full-active":pb.ids.get("curated:kbo-open-full-active"),"curated:statbel-vat-legal-form-2025":pb.ids.get("curated:statbel-vat-legal-form-2025"),"curated:statbel-vat-region-sector-2025":pb.ids.get("curated:statbel-vat-region-sector-2025"),"curated:statbel-vat-employer-class-2025":pb.ids.get("curated:statbel-vat-employer-class-2025"),"national:NodeID6890":pb.ids.get("national:NodeID6890"),"national:NodeID2796":pb.ids.get("national:NodeID2796"),"national:cd04cf969202dc08d00382e22c3fda4a3d8cfd2e":pb.ids.get("national:cd04cf969202dc08d00382e22c3fda4a3d8cfd2e"),"national:19e34047ba5f0c72d4100b5b0c38e987c15c61bf":pb.ids.get("national:19e34047ba5f0c72d4100b5b0c38e987c15c61bf"),"curated:ircel-rio-commune":pb.ids.get("curated:ircel-rio-commune"),"national:NodeID4027":pb.ids.get("national:NodeID4027"),"curated:opgroeien-childcare-capacity-2026":pb.ids.get("curated:opgroeien-childcare-capacity-2026")}});
  fs.mkdirSync(path.join(pdir,"statbel"),{recursive:true});
  fs.writeFileSync(path.join(pdir,"statbel","places-v1.json"),JSON.stringify({meta:{mergers_2025:{"44040":{to:"44088",nl:"Melle",fr:"Melle"}},population:{years:[2019,2026]},income:{years:[2005,2024]},boundaries:"2025 municipalities",built:"fixture"},places:{
    "44088":{nl:"Merelbeke-Melle",fr:"Merelbeke-Melle",pop:38000,prov:"40000",prov_nl:"Oost-Vlaanderen",prov_fr:"Flandre orientale",region:"02000",region_nl:"Vlaams Gewest",region_fr:"Région flamande"},
    "44021":{nl:"Gent",fr:"Gand",pop:270000,prov:"40000",prov_nl:"Oost-Vlaanderen",prov_fr:"Flandre orientale",region:"02000",region_nl:"Vlaams Gewest",region_fr:"Région flamande"},
    "41081":{nl:"Zottegem",fr:"Zottegem",pop:28085,prov:"40000",prov_nl:"Oost-Vlaanderen",prov_fr:"Flandre orientale",region:"02000",region_nl:"Vlaams Gewest",region_fr:"Région flamande"},
    "21004":{nl:"Brussel",fr:"Bruxelles",pop:198000,prov:"04000",region:"04000",region_nl:"Brussels Hoofdstedelijk Gewest",region_fr:"Région de Bruxelles-Capitale"}
  }}));
  fs.writeFileSync(path.join(pdir,"statbel","m-40000-v1.json"),JSON.stringify({"44021":{pop:[
    [2023,100,49,51,20,60,20,5,10],
    [2024,110,54,56,22,66,22,5,10],
    [2025,120,59,61,24,72,24,5,10],
    [2025,120,59,61,24,72,24,5,10],
    [2026,130,60,60,26,78,26,5,10]
  ],income:[
    [2019,0,100,100000,1000],
    [2020,50,100,1000000,200000],
    [2021,50,100,1000000,200000],
    [2021,50,100,1000000,200000],
    [2022,150,100,1000000,200000],
    [2023,55,110,2200000,400000]
  ]}}));
  fs.writeFileSync(path.join(pdir,"statbel","immo-areas-v1.json"),JSON.stringify({meta:{years:[2010,2024],boundaries:"2025 municipalities",built:"fixture"},areas:{}}));
  fs.writeFileSync(path.join(pdir,"statbel","immo-m-40000-v1.json"),JSON.stringify({"44021":{annual:{
    apartment:[[2020,15,100000,120000,150000],[2021,40,null,null,null],[2022,40,150000,100000,200000],[2023,40,100000,150000,200000],[2023,40,100000,150000,200000],[2024,59,175000,225000,279000]],
    house:[[2024,100,200000,300000,400000]]
  }}}));
  fs.mkdirSync(path.join(pdir,"structured-data/bankruptcy"),{recursive:true});
  for(const name of ["manifest.json","municipality-44.json","municipality-41.json","country-01.json"]){
    fs.copyFileSync(new URL("../public/structured-data/bankruptcy/"+name,import.meta.url),path.join(pdir,"structured-data/bankruptcy",name));
  }
  const call=mcpCall(dirEnv(pdir));
  for(const [query,area,sector] of [["bankruptcies Gent October 2026","44021","ALL"],["bankruptcies in Ghent in October 2026","44021","ALL"],["faillissementen in Gent in oktober 2026","44021","ALL"],["faillissementen gemeente Gent oktober 2026","44021","ALL"],["faillites Gand octobre 2026 NACE I","44021","I"],["bankruptcies Belgium 2026-10","01000","ALL"]]){
    const res=(await call("search_datasets",{query,limit:2})).structuredContent;
    assert.equal(res.related_tool?.name,"bankruptcy_statistics",query+" "+JSON.stringify(res));
    assert.equal(res.related_tool.area,area,query);
    assert.equal(res.related_tool.nace_section,sector,query);
    assert.equal(res.related_tool.month_from,"2026-10",query);
    assert.equal(res.bankruptcy_observation.status,"complete_monthly_coverage",query);
    assert.deepEqual(res.bankruptcy_observation.observed_months,["2026-10"],query);
  }
  const sparseBankruptcy=(await call("search_datasets",{query:"bankruptcies Gent 2026-01 to 2026-10 NACE I"})).structuredContent;
  assert.equal(sparseBankruptcy.bankruptcy_observation.status,"partial_monthly_coverage");
  assert.deepEqual(sparseBankruptcy.bankruptcy_observation.missing_months,["2026-08"]);
  assert.equal(sparseBankruptcy.related_tool.name,"bankruptcy_statistics");
  for(const [query,status] of [["bankruptcies Zottegem October 2026 NACE A","no_matching_observations"],["bankruptcies Mars October 2026","place_not_established"],["bankruptcies Gent December 2026","observation_not_established"]]){
    const res=(await call("search_datasets",{query})).structuredContent;
    assert.equal(res.bankruptcy_observation?.status,status,query+" "+JSON.stringify(res));
    assert.equal(res.related_tool,undefined,query);
  }
  for(const query of ["bankruptcy rate Gent October 2026","bankruptcies Gent October 2026 per inhabitant","bankruptcies Gent October 2026 NACE Z"]){
    const res=(await call("search_datasets",{query})).structuredContent;
    assert.equal(res.bankruptcy_observation,undefined,query);
    assert.notEqual(res.related_tool?.name,"bankruptcy_statistics",query);
  }
  for(const query of ["house prices by municipality","vastgoedprijzen per gemeente","prix immobilier par commune","median apartment sale prices by municipality"]){
    const res=(await call("search_datasets",{query,limit:2})).structuredContent;
    assert.equal(res.results[0]?.id,"national:NodeID1675",query+" "+JSON.stringify(res));
    assert.equal(res.results[0]?.authoritative_source,true,query);
    assert.equal(res.results[0]?.authority_qualifiers_not_established,undefined,query);
    assert.equal(researchHits(res,query)[0]?.id,"national:NodeID1675",query);
  }
  for(const query of ["rental prices by municipality","house price index by municipality","average house prices by municipality","prix immobilier par commune m2","historical house prices by municipality 1975","house prices by municipality excluding apartments"]){
    assert.ok(!authoritiesFor(tokenize(normalizeSearchIntent(query))).some(a=>a.ids.includes("national:NodeID1675")),query);
  }
  // Genuine broad population intent retains the live shortcut.
  const populationOnly=(await call("search_datasets",{query:"population",limit:1})).structuredContent;
  assert.equal(populationOnly.match_status,"authoritative_topic_match");
  assert.equal(populationOnly.related_tool?.name,"belgian_statistics");
  const municipal=(await call("search_datasets",{query:"population by municipality",limit:2})).structuredContent;
  assert.equal(municipal.results[0].id,"curated:statbel-pop-residence-2026");
  assert.equal(municipal.results[0].authority_qualifiers_not_established,undefined);
  assert.ok(municipal.results[1].authority_qualifiers_not_established?.includes("municipality"));
  assert.equal(municipal.match_status,"authoritative_topic_match");
  assert.equal(municipal.related_tool?.name,"belgian_statistics");


  for(const [query,code,type] of [["population Gent","44021","municipality"],["how many people live in Gand?","44021","municipality"],["population of Brussels","04000","region"],["population City of Brussels","21004","municipality"]]){
    const res=(await call("search_datasets",{query,limit:1})).structuredContent;
    assert.equal(res.related_tool?.name,"belgian_statistics",query);
    assert.equal(res.related_tool?.verified_place?.nis_code,code,query);
    assert.equal(res.related_tool?.verified_place?.type,type,query);
    assert.equal(res.match_status,"authoritative_topic_partial",query);
  }
  for(const query of ["population Mars","population Gent excluding fictional xyzzy","population Gent sensor calibration","population Mars 2024","population Gent 2025","population Gent 2026","population Gent 2018","population Gent excluding children 2024","population of Ghent as of 2 January 2024","population of Ghent 2024 and 2025","population of Ghent 2024 excluding children"]){
    const res=(await call("search_datasets",{query,limit:1})).structuredContent;
    assert.equal(res.related_tool,undefined,query);
  }

  for(const query of ["population Gent 2024","population Gand in 2024","how many people live in Gent in 2024?","population Ghent 2024","population of Ghent as of 1 January 2024","bevolking Gent op 1 januari 2024","population Gand au 1 janvier 2024"]){
    const res=(await call("search_datasets",{query,limit:2})).structuredContent;
    assert.equal(res.related_tool?.name,"belgian_statistics",query);
    assert.equal(res.related_tool?.year,2024,query);
    assert.equal(res.related_tool?.verified_observation?.reference_date,"2024-01-01",query);
    assert.equal(res.related_tool?.verified_observation?.place?.nis_code,"44021",query);
    assert.equal(res.population_observation.status,"verified_snapshot_observation");
    assert.match(res.population_observation.source_distribution,/TF_SOC_POP_STRUCT_2024\.zip$/);
  }
  for(const [query,status] of [["population Gent 2025","observation_not_established"],["population Gent 2026","observation_not_established"],["population Gent 2018","year_not_established"],["population Mars 2024","place_not_established"]]){
    const res=(await call("search_datasets",{query,limit:2})).structuredContent;
    assert.equal(res.population_observation.status,status,query);
    assert.equal(res.related_tool,undefined,query);
  }
  for(const [query,field,status] of [["population Mars 2024","population_observation","place_not_established"],["population of Mars","population_observation","place_not_established"],["population of Ghent as of 2 January 2024","population_observation","selection_not_supported"],["population of Ghent 2024 and 2025","population_observation","selection_not_supported"],["population of Ghent 2024 excluding children","population_observation","selection_not_supported"],["fiscal income Mars 2023","income_observation","place_not_established"],["median apartment sale price Mars 2024","property_observation","place_not_established"]]){
    const r=(await call("search_datasets",{query,limit:5})).structuredContent;
    assert.equal(r[field]?.status,status,query);assert.deepEqual(r.results,[],query);assert.equal(r.related_tool,undefined,query);
    assert.match(r.reviewed_query_note,/not|could not|multiple/);
  }
  const combined=(await call("search_datasets",{query:"population AND air quality",limit:5})).structuredContent;
  assert.equal(combined.related_tool,undefined);assert.ok(combined.results.every(x=>!x.matches_only&&!x.authoritative_source));assert.match(combined.conjunction_note,/same catalogue record/);
  const exactYear=(await call("search_datasets",{query:"population Gent",covers_year:2024,limit:2})).structuredContent;
  assert.equal(exactYear.related_tool?.verified_observation?.reference_date,"2024-01-01");
  const conflicting=(await call("search_datasets",{query:"population Gent 2024",covers_year:2023})).structuredContent;
  assert.match(conflicting.error,/conflicts/);
  const fiscalCases=[
    ["fiscal income Gent 2023","fiscal_income"],
    ["average net taxable income per inhabitant Gent 2023","average_net_taxable_income_per_inhabitant"],["average taxable income per inhabitant Ghent 2023","average_net_taxable_income_per_inhabitant"],["average net taxable income per inhabitant in Ghent in 2023","average_net_taxable_income_per_inhabitant"],
    ["average net taxable income per declaration Gent 2023","average_net_taxable_income_per_declaration"],
    ["gemiddeld netto belastbaar inkomen per inwoner Gent 2023","average_net_taxable_income_per_inhabitant"],
    ["revenu moyen net imposable par habitant Gand 2023","average_net_taxable_income_per_inhabitant"]
  ];
  for(const [query,measure] of fiscalCases){
    const res=(await call("search_datasets",{query,limit:2})).structuredContent;
    assert.equal(res.related_tool?.name,"belgian_statistics",query);
    assert.equal(res.related_tool?.income_year,2023,query);
    assert.equal(res.related_tool?.verified_observation?.measure,measure,query);
    assert.equal(res.income_observation.assessment_year,2024,query);
    assert.equal(res.income_observation.fiscal_residents_reference_date,"2024-01-01",query);
  }
  for(const [query,status] of [
    ["fiscal income Gent 2021","observation_not_established"],
    ["fiscal income Gent 2022","observation_not_established"],
    ["fiscal income Gent 2024","observation_not_established"],
    ["fiscal income Gent 2025","year_not_established"],
    ["fiscal income Mars 2023","place_not_established"],
    ["average net taxable income per declaration Gent 2019","measure_not_established"]
  ]){
    const res=(await call("search_datasets",{query,limit:2})).structuredContent;
    assert.equal(res.income_observation?.status,status,query);
    assert.equal(res.related_tool,undefined,query);
  }
  for(const query of ["median income Gent 2023","median taxable income Gent 2023","disposable income Gent 2023","gross salary Gent 2023"]){
    const res=(await call("search_datasets",{query,limit:2})).structuredContent;
    assert.notEqual(res.related_tool?.name,"belgian_statistics",query);
  }
  const fiscalExplicit=(await call("search_datasets",{query:"fiscal income Gent",covers_year:2023})).structuredContent;
  assert.equal(fiscalExplicit.related_tool?.income_year,2023);
  assert.match((await call("search_datasets",{query:"fiscal income Gent 2023",covers_year:2022})).structuredContent.error,/conflicts/);
  for(const [query,type] of [
    ["median apartment sale price Gent 2024","apartment"],["median sale price of apartments in Ghent in 2024","apartment"],["median price of apartments in Ghent 2024","apartment"],["median apartment sale price in Ghent","apartment"],["median house price Gent 2024","house"],
    ["mediane verkoopprijs appartementen Gent 2024","apartment"],["prix de vente median des appartements Gand 2024","apartment"]
  ]){
    const res=(await call("search_datasets",{query,limit:2})).structuredContent;
    assert.equal(res.related_tool?.name,"real_estate_prices",query+" "+JSON.stringify(res));
    assert.equal(res.related_tool?.year,2024,query);
    assert.equal(res.related_tool?.type,type,query);
    assert.equal(res.property_observation?.status,"verified_snapshot_observation",query);
    assert.equal(res.filters?.covers_year,2024,query);
    assert.ok(res.results.every(x=>x.requested_year_evidence?.requested_year===2024),query);
  }
  for(const [query,status] of [
    ["median apartment sale price Gent 2020","observation_not_established"],
    ["median apartment sale price Gent 2021","observation_not_established"],
    ["median apartment sale price Gent 2022","observation_not_established"],
    ["median apartment sale price Gent 2023","observation_not_established"],
    ["median apartment sale price Gent 2025","year_not_established"],
    ["median apartment sale price Mars 2024","place_not_established"]
  ]){
    const res=(await call("search_datasets",{query,limit:2})).structuredContent;
    assert.equal(res.property_observation?.status,status,query);
    assert.equal(res.related_tool,undefined,query);
  }
  for(const query of ["apartment rent Ghent","apartment construction permits Brussels","average apartment sale price Belgium","house price index Belgium","unemployment rate Zottegem 2024","employment rate Antwerp province","inflation Belgium 2019","unemployment rate Flanders age 20 64","inflation Gent","median terraced houses sale price Gent 2024","inflation in Belgium 2020","employment rate Flanders age 20 64"]){
    const res=(await call("search_datasets",{query,limit:2})).structuredContent;
    assert.ok(!["real_estate_prices","belgian_statistics"].includes(res.related_tool?.name),query);
  }
  for(const [query,topic] of [["unemployment","labour"],["employment rate Flanders","labour"],["inflation","prices"]]){
    const res=(await call("search_datasets",{query,limit:2})).structuredContent;
    assert.equal(res.related_tool?.name,"belgian_statistics",query);
    assert.equal(res.related_tool?.topic,topic,query);
  }
  for(const [query,topic,place] of [["inflation in Belgium","prices",null],["inflation rate Belgium","prices",null],["current CPI Belgium","prices",null],["unemployment rate in Flanders","labour","flanders"],["taux de chômage en Wallonie","labour","wallonie"]]){
    const res=(await call("search_datasets",{query,limit:2})).structuredContent;
    assert.equal(res.related_tool?.name,"belgian_statistics",query);
    assert.equal(res.related_tool.topic,topic,query);
    if(place)assert.deepEqual(res.related_tool.places,[place],query);
  }
  for(const query of ["median disposable income Gent 2024","mediaan beschikbaar inkomen Gent 2024","revenu disponible median Gand 2024"]){
    const r=(await call("search_datasets",{query,limit:5})).structuredContent;
    assert.deepEqual(r.results.map(x=>x.id),[adi.id],query);
    assert.equal(r.income_measure_source.status,"source_discovery_only",query);
    assert.equal(r.income_measure_source.observation_verified,false,query);
    assert.equal(r.income_measure_source.place.nis_code,"44021",query);
    assert.equal(r.related_tool,undefined,query);
    assert.deepEqual(researchHits(r,query),[],query);
  }
  for(const [query,status] of [["median disposable income Gent 2025","source_coverage_not_established"],["median disposable income Mars 2024","place_not_established"],["median disposable income Belgium 2024","geographic_scope_not_established"],["median disposable income Melle 2024","geographic_scope_not_established"]]){
    const r=(await call("search_datasets",{query})).structuredContent;
    assert.equal(r.income_measure_source.status,status,query);assert.deepEqual(r.results,[],query);assert.equal(r.related_tool,undefined,query);
  }
  for(const [query,id,year] of [["population by statistical sector 2026",sector2026.id,2026],["bevolking statistische sector 2026",sector2026.id,2026],["population par secteur statistique 2026",sector2026.id,2026],["population by statistical sector 2025","national:NodeID6475",2025],["population by statistical sector 2024","national:NodeID5761",2024]]){
    const r=(await call("search_datasets",{query})).structuredContent;
    assert.deepEqual(r.results.map(x=>x.id),[id],query);assert.equal(r.sector_population_source.selected_year,year);assert.equal(r.sector_population_source.observation_verified,false);assert.equal(r.related_tool,undefined);assert.deepEqual(researchHits(r,query),[]);
  }
  const edition=(await call("search_datasets",{query:"Population by Statistical sector",limit:5})).structuredContent;
  assert.equal(edition.results[0].id,sector2026.id);assert.equal(edition.related_tool,undefined);
  const futureSector=(await call("search_datasets",{query:"population by statistical sector 2027"})).structuredContent;
  assert.deepEqual(futureSector.results,[]);assert.equal(futureSector.sector_population_source.status,"source_coverage_not_established");
  assert.match((await call("search_datasets",{query:"population by statistical sector 2026",covers_year:2025})).structuredContent.error,/conflicts/);
  const detailSector=(await call("get_dataset",{id:sector2026.id})).structuredContent;
  assert.equal(detailSector.preview_available,false);assert.equal(detailSector.column_evidence.basis,"hand_reviewed_conceptual_schema");assert.match(detailSector.lineage,/22 October 2026/);
  const missingLatest=(await call("search_datasets",{query:"fiscal income Ghent"})).structuredContent;
  assert.equal(missingLatest.income_observation.status,"observation_not_established");
  assert.equal(missingLatest.related_tool,undefined,"do not silently choose earlier income year");
  const dated=(await call("search_datasets",{query:"population Gent 2024",limit:5})).structuredContent;
  assert.ok(dated.results.every(r=>r.requested_year_evidence?.requested_year===2024),"dated lookup must constrain catalogue editions independently");

  for(const query of ["liste des écoles en Wallonie","school directory Wallonia"]){
    const res=(await call("search_datasets",{query,limit:3})).structuredContent;
    assert.equal(res.results[0].id,FASE_ID,query);
    assert.equal(res.results[0].authoritative_source,true);
    assert.match(res.guidance.caveat,/German-speaking Community/);
    assert.equal(res.related_tool,undefined);
  }
  for(const query of ["liste des écoles","school directory Belgium","school directory Brussels"]){
    const res=(await call("search_datasets",{query,limit:3})).structuredContent;
    assert.deepEqual(new Set(res.results.map(x=>x.id)),new Set([FASE_ID,...schoolAssets.map(x=>x.id)]),query);
    assert.match(res.guidance.caveat,/not a complete national or Brussels register/);
  }
  const fl=(await call("search_datasets",{query:"lijst scholen Vlaanderen",limit:2})).structuredContent;
  assert.ok(fl.results.every(x=>schoolAssets.some(a=>a.id===x.id)));
  const filtered=(await call("search_datasets",{query:"school directory Belgium",limit:3,open_licence_only:true})).structuredContent;
  // the Flemish data catalogue states the model licence for both directories (scripts/licence-reviewed.mjs), so the filter keeps all three
  assert.deepEqual(new Set(filtered.results.map(x=>x.id)),new Set([FASE_ID,...schoolAssets.map(x=>x.id)]));
  assert.equal(filtered.guidance.excluded_sources,undefined);
  for(const [query,id] of [
    ["geologisch 3D model Vlaanderen","g3dv3_1"],["geological 3D model Flanders","g3dv3_1"],["modèle géologique 3D Flandre","g3dv3_1"],
    ["hydrogeologisch 3D model Vlaanderen","h3dv2_1"],["hydrogeological 3D model Flanders","h3dv2_1"],["modèle hydrogéologique 3D Flandre","h3dv2_1"]]){
    const res=(await call("search_datasets",{query,limit:1})).structuredContent;
    assert.equal(res.results[0]?.id,"harvest:dov:series:"+id,query);
    assert.equal(res.results[0].authoritative_source,true);
    assert.equal(res.related_tool,undefined);
    assert.match(res.guidance.caveat,/regional/);
  }
  for(const [query,id] of [["G3Dv2","g3dv2"],["G3Dv3","g3dv3"],["G3Dv3.1","g3dv3_1"],["H3Dv2","h3d"],["H3Dv2.1","h3dv2_1"]]){
    const res=(await call("search_datasets",{query})).structuredContent;
    assert.equal(res.results.length,1,query);
    assert.equal(res.results[0].id,"harvest:dov:series:"+id,query);
    assert.equal(res.results[0].match_basis,"exact_model_version");
  }
  const unknownModel=(await call("search_datasets",{query:"G3Dv9.1"})).structuredContent;
  assert.deepEqual(unknownModel.results,[]);
  assert.match(unknownModel.lookup_note,/other versions are not substitutes/);
  for(const args of [{topic:"population"},{scope:"maps"},{covers_year:2025}]){
    const res=(await call("search_datasets",{query:"G3Dv3.1",...args})).structuredContent;
    assert.deepEqual(res.results,[]);
    assert.equal(res.excluded_exact_record.id,"harvest:dov:series:g3dv3_1");
  }
  for(const query of ["geologisch 3D model Vlaanderen klei","geological 3D model Flanders Dinantian","geological hydrogeological 3D model Flanders","geological 3D model Flanders G3Dv3"]){
    const res=(await call("search_datasets",{query})).structuredContent;
    assert.ok(!res.results.some(r=>r.authoritative_source&&r.id.startsWith("harvest:dov:series:")),query);
  }

  for(const query of ["unemployment rate by municipality Belgium","werkloosheidsgraad per gemeente","taux de chômage par commune"]){
    const res=(await call("search_datasets",{query,limit:5})).structuredContent;
    assert.equal(res.results[0].id,LOCAL_RATE_ID,query);
    assert.equal(res.results[0].topic,"economy");
    const economic=(await call("search_datasets",{query,topic:"economy",limit:1})).structuredContent;
    assert.equal(economic.results[0]?.id,LOCAL_RATE_ID,query);
    const energy=(await call("search_datasets",{query,topic:"energy",limit:3})).structuredContent;
    assert.ok(!energy.results.some(r=>r.id===LOCAL_RATE_ID),query);
    assert.equal(energy.guidance.excluded_sources[0].id,LOCAL_RATE_ID);
    assert.match(res.guidance.caveat,/1999–2019/);
    assert.equal(res.related_tool,undefined);
    assert.equal(res.results.some(r=>r.id===BENEFIT_ID&&r.authoritative_source),false);
    const excluded=(await call("search_datasets",{query,covers_year:2024})).structuredContent;
    assert.ok(!excluded.results.some(r=>r.id===LOCAL_RATE_ID));
    assert.equal(excluded.guidance.excluded_sources[0].id,LOCAL_RATE_ID);
    assert.match(excluded.guidance.filter_note,/not substitutes/);
  }
  {
    const title="Localized unemployment rates of 15-64 year olds in the ILO sense Belgium";
    const exact=(await call("search_datasets",{query:title,limit:3})).structuredContent;
    assert.equal(exact.results[0].id,LOCAL_RATE_ID);
    assert.equal(exact.match_status,"exact_title");
    assert.equal(exact.related_tool,undefined);
    assert.match(exact.reviewed_query_note,/1999–2019/);
  }
  assert.equal((await call("search_datasets",{query:"unemployment benefits municipality"})).structuredContent.results[0].id,BENEFIT_ID);
  for(const query of ["werkloosheid per gemeente","chômage par commune","unemployment by municipality"]){
    const ans=(await call("search_datasets",{query,limit:2})).structuredContent;
    assert.equal(ans.results[0].id,BENEFIT_ID,query);
    assert.equal(ans.results[0].authoritative_source,true,query);
    assert.match(ans.guidance.caveat,/not the ILO unemployment rate/);
  }
  for(const query of ["population density by municipality 2026","bevolkingsdichtheid per gemeente 2026","densité de population par commune 2026"]){
    const res=(await call("search_datasets",{query,covers_year:2026,limit:1})).structuredContent;
    assert.equal(res.results[0].id,"curated:statbel-population-density-municipality",query);
    assert.deepEqual(res.results[0].covers_years,[1992,2026]);
    assert.equal(res.related_tool,undefined,query);
    assert.equal(res.guidance.need,"municipal population density");
    assert.match(res.guidance.caveat,/not independently verified row coverage/);
    const excluded=(await call("search_datasets",{query,covers_year:2027,limit:1})).structuredContent;
    assert.equal(excluded.results.some(r=>r.id==="curated:statbel-population-density-municipality"),false);
    assert.equal(excluded.related_tool,undefined);
    assert.equal(excluded.guidance.excluded_sources[0].id,"curated:statbel-population-density-municipality");
  }
  const sectorDensity=(await call("search_datasets",{query:"population density by statistical sector"})).structuredContent;
  assert.equal(sectorDensity.related_tool,undefined);
  assert.match(sectorDensity.reviewed_query_note,/not a statistical-sector/);
  assert.ok(!sectorDensity.results.some(r=>r.authoritative_source&&r.id==="curated:statbel-population-density-municipality"));
  for(const query of ["bankruptcy rate by municipality 2025","faillissementsgraad per gemeente 2025","taux de faillite par commune 2025"]){
    const res=(await call("search_datasets",{query,limit:1})).structuredContent;
    assert.equal(res.results[0].id,"national:NodeID4027",query);
    assert.equal(res.results[0].source_role,"numerator");
    assert.equal(res.results[0].match_basis,"authoritative_component");
    assert.equal(res.results[0].authoritative_source,undefined);
    assert.match(res.results[0].structured_query.why,/not rates/);
    assert.equal(res.related_tool,undefined);
    assert.equal(res.guidance.measure_status,"requested_rate_not_available");
    assert.match(res.guidance.related_source.role,/compatibility not established/);
  }
  for(const query of ["bevolking per gemeente","bevolkingsaantal per gemeente","population par commune","inwoners per gemeente"]){
    const ans=(await call("search_datasets",{query,limit:3})).structuredContent;
    assert.equal(ans.results[0].id,"curated:statbel-pop-residence-2026",query);
    assert.equal(ans.results[0].authoritative_source,true,query);
    assert.equal(ans.guidance.need,"population counts",query);
  }
  const ps=(await call("search_datasets",{query:"population by municipality"})).structuredContent;
  assert.equal(ps.results[0].id,"curated:statbel-pop-residence-2026");assert.equal(ps.results[0].authoritative_source,true);
  const poverty=(await call("search_datasets",{query:"Child poverty (i02)",limit:1})).structuredContent;
  assert.equal(poverty.results[0].id,"national:indicator-poverty");assert.equal(poverty.guidance,undefined);
  const cityExact=(await call("search_datasets",{query:"City population by municipality and district",limit:1})).structuredContent;
  assert.equal(cityExact.results[0].id,"national:p1");assert.equal(cityExact.guidance,undefined);
  const childcare=(await call("search_datasets",{query:"childcare capacity",limit:1})).structuredContent;
  assert.equal(childcare.results[0].id,"curated:opgroeien-childcare-capacity-2026");assert.equal(childcare.results[0].authoritative_source,true);
  const regionalID="curated:statbel-vat-region-sector-2025";
  for(const query of ["VAT registered enterprises by region and sector 2025","btw-plichtige ondernemingen per gewest en sector 2025","entreprises assujetties TVA par région et secteur 2025"]){
    const ans=(await call("search_datasets",{query,covers_year:2025,limit:1})).structuredContent;
    assert.equal(ans.results[0]?.id,regionalID,query);
    assert.equal(ans.results[0].authoritative_source,true);
    assert.equal(ans.related_tool.name,"vat_enterprise_statistics");
    assert.equal(ans.related_tool.year,2025);
    assert.equal(ans.related_tool.nace_vintage,2025);
  }
  for(const query of ["VAT registered enterprises municipality region sector 2025","VAT registered enterprises region NACE 62 2025","VAT registered enterprises region sector NACE 2008 2025","VAT registered enterprises region sector growth rate 2025","VAT registered enterprises region sector 2024","monthly VAT registered enterprises region sector 2025","VAT registered enterprises region sector employer class 2025"]){
    const ans=(await call("search_datasets",{query,limit:3})).structuredContent;
    assert.notEqual(ans.related_tool?.name,"vat_enterprise_statistics",query);
    assert.ok(!ans.results.some(r=>r.id===regionalID&&r.authoritative_source),query);
  }
  const exactVat=(await call("search_datasets",{query:regionalID,limit:1})).structuredContent;
  assert.equal(exactVat.related_tool.name,"vat_enterprise_statistics");
  assert.match(exactVat.related_tool.why,/Not municipal/);
  const filteredVat=(await call("search_datasets",{query:"VAT registered enterprises region sector",covers_year:2024,limit:3})).structuredContent;
  assert.ok(!filteredVat.results.some(r=>r.id===regionalID));
  const vatLegal="curated:statbel-vat-legal-form-2025",vatEmployer="curated:statbel-vat-employer-class-2025";
  for(const query of ["VAT registered enterprises 2025","btw-plichtige ondernemingen gemeente 2025","entreprises assujetties TVA commune 2025","number of VAT registered enterprises by municipality","Enterprises subject to VAT according to legal form","VAT registered enterprises legal form NACE 2008 2025","VAT registered enterprises legal form NACE 2025 2025"]){
    const ans=(await call("search_datasets",{query,covers_year:2025,limit:2})).structuredContent;
    assert.ok([vatLegal,vatEmployer].includes(ans.results[0]?.id),query);
    assert.ok(ans.results[0].authoritative_source,query);
    assert.match(ans.guidance.need,/annual VAT enterprise statistics/);
    assert.equal(ans.related_tool,undefined);
    assert.ok(!ans.results.some(r=>r.id==="curated:kbo-open-full-active"));
  }
  for(const query of ["Enterprises subject to VAT according to employer class 2025","btw-plichtige ondernemingen werknemersklasse 2025","entreprises assujetties TVA classe employeur 2025"]){
    const ans=(await call("search_datasets",{query,limit:1})).structuredContent;
    assert.equal(ans.results[0]?.id,vatEmployer,query);
  }
  for(const query of ["monthly evolution VAT registered enterprises 2025","maandevolutie btw-plichtige ondernemingen 2025","évolution mensuelle entreprises assujetties TVA 2025"]){
    const ans=(await call("search_datasets",{query,covers_year:2025,limit:1})).structuredContent;
    assert.equal(ans.results[0]?.id,"national:NodeID6890",query);
  }
  for(const query of ["monthly VAT registered enterprises","statistics on the number of VAT units monthly","maandevolutie van de btw-plichtigen","évolution mensuelle des assujettis TVA"]){
    const ans=(await call("search_datasets",{query,covers_year:2025,limit:1})).structuredContent;
    assert.equal(ans.results[0]?.id,"national:NodeID6890",query);
  }
  const oldNace=(await call("search_datasets",{query:"monthly VAT registered enterprises NACE 2008",limit:1})).structuredContent;
  assert.equal(oldNace.results[0]?.id,"national:cd04cf969202dc08d00382e22c3fda4a3d8cfd2e");
  const early=(await call("search_datasets",{query:"monthly VAT registered enterprises 30 days",limit:1})).structuredContent;
  assert.equal(early.results[0]?.id,"national:19e34047ba5f0c72d4100b5b0c38e987c15c61bf");
  assert.match(early.guidance.caveat,/not a current 30-day feed/);
  const pilot2020=(await call("search_datasets",{query:"monthly VAT registered enterprises 30 days",covers_year:2020,limit:1})).structuredContent;
  assert.equal(pilot2020.results[0]?.id,"national:NodeID2796");
  const pilot2025=(await call("search_datasets",{query:"monthly VAT registered enterprises 30 days",covers_year:2025,limit:2})).structuredContent;
  assert.ok(!pilot2025.results.some(r=>r.authoritative_source));
  assert.match(pilot2025.guidance.filter_note,/not substitutes/);
  const old=(await call("search_datasets",{query:"enterprises subject to VAT according to legal form 2024",limit:5})).structuredContent;
  assert.ok(!old.results.some(r=>r.id===vatLegal||r.id===vatEmployer));
  assert.equal(old.guidance.excluded_sources[0].id,vatLegal);
  const conflict=(await call("search_datasets",{query:"VAT registered enterprises 2025",covers_year:2024})).structuredContent;
  assert.match(conflict.error,/conflicts/);
  const multi=(await call("search_datasets",{query:"VAT registered enterprises 2015 2025",limit:2})).structuredContent;
  assert.match(multi.reviewed_query_note,/multiple reference years/);
  assert.ok(!multi.results.some(r=>r.authoritative_source&&r.id==="curated:kbo-open-full-active"));
  for(const query of ["VAT registered enterprise number","VAT number","btw nummer","numéro TVA","banque carrefour des entreprises"]){
    const ans=(await call("search_datasets",{query,limit:1})).structuredContent;
    assert.equal(ans.results[0]?.id,"curated:kbo-open-full-active",query);
  }
  assert.equal(vatStatisticsIntent(["VAT","registered","enterprises","NACE","2025","2025"]).year,2025);
  assert.equal(vatStatisticsIntent(["VAT","registered","enterprises","NACE","2008"]).year,null);
  assert.equal(vatStatisticsIntent(["VAT","registered","enterprises","survival"]),null);
  assert.equal(vatStatisticsIntent(["unit","price","including","VAT"]),null);
  assert.equal(vatStatisticsIntent(["VAT","unit","number"]),null);
  assert.equal(vatStatisticsIntent(["VAT","registered","enterprises","bankruptcy","rate"]),null);
  const kbo=(await call("search_datasets",{query:"banque carrefour des entreprises"})).structuredContent;
  assert.equal(kbo.results[0].id,"curated:kbo-open-full-active");assert.ok(!kbo.words_not_matched?.includes("carrefour"));
  for(const query of ["faillissementen per gemeente sector ondernemingen","faillissements par commune secteur","business bankruptcies by municipality and industry"]){
    const answer=(await call("search_datasets",{query,limit:1})).structuredContent;
    assert.equal(answer.results[0].id,"national:NodeID4027",query);
    assert.equal(answer.results[0].authoritative_source,true);
  }
  for(const query of ["national:NodeID674","Sales of real estate by district according to the nature of the property in the land register"]){
    const structured=(await call("search_datasets",{query,limit:1})).structuredContent;
    assert.equal(structured.results[0].id,"national:NodeID674");
    assert.equal(structured.results[0].structured_query.name,"query_structured_dataset");
    assert.equal(structured.related_tool.name,"query_structured_dataset");
  }
  for(const [query,dataset] of [
    ["historical inland navigation freight 1965 2006","inland_navigation"],
    ["television registrations 1973 1986","television_registrations"],
    ["historische vastgoedverkopen 1980","property_sales"],
    ["ventes de biens immobiliers par arrondissement 1995","property_sales_regional"]
  ]){
    const r=(await call("search_datasets",{query})).structuredContent;
    assert.equal(r.related_tool?.name,"historical_statistics",query);
    assert.equal(r.related_tool?.dataset,dataset,query);
  }
  for(const query of ["historical population 1900 1950","historical television registrations 1900 1950","television sales 2026","house prices 2026","historical property sales municipality 1980","historical electricity consumption 1990"]){
    assert.equal(historicalQueryHint(query),null,query);
  }
  assert.equal(historicalQueryHint("historical inland navigation freight",{topic:"health"}),null);
  assert.equal(historicalQueryHint("historical inland navigation freight 1966"),null);
  assert.equal(historicalQueryHint("property sales by arrondissement 1980"),null);
  assert.equal(historicalQueryHint("television registrations 1973 1986",{year:2020}),null);
  assert.equal(historicalQueryHint("television registrations 1973",{scope:"publications"}),null);
  assert.equal(historicalQueryHint("television registrations 1973",{lang:"fr"}),null);
  const structuredPreview=(await call("preview_dataset",{id:"national:NodeID674"})).structuredContent;
  assert.match(structuredPreview.error,/query_structured_dataset/);
  assert.equal(structuredPreview.related_tool.name,"query_structured_dataset");
  const workbook=(await call("get_dataset",{id:"national:NodeID674"})).structuredContent;
  assert.equal(workbook.preview_available,false);
  assert.equal(workbook.analysis.web_sql,undefined);
  assert.equal(workbook.analysis.duckdb,undefined);
  assert.match(workbook.analysis.whole_file,/cannot read this workbook directly/);
  assert.match(workbook.analysis.whole_file,/preview_dataset is not available/);
  const delimited=(await call("get_dataset",{id:"national:p1"})).structuredContent;
  assert.ok(delimited.analysis.web_sql);
  assert.match(delimited.analysis.whole_file,/source access and size limits apply/);

  assert.equal((await call("search_datasets",{query:"national:NodeID674",topic:"population"})).structuredContent.related_tool,undefined);
  const filteredKbo=(await call("search_datasets",{query:"banque carrefour des entreprises",open_licence_only:true})).structuredContent;
  assert.ok(!filteredKbo.results.some(x=>x.id==="curated:kbo-open-full-active"));
  assert.equal(filteredKbo.guidance.excluded_sources[0].id,"curated:kbo-open-full-active");
  assert.deepEqual(filteredKbo.guidance.excluded_sources[0].reasons,["no verified open licence"]);
  assert.match(filteredKbo.guidance.filter_note,/not substitutes/);
  const exact=(await call("search_datasets",{query:"national:p1"})).structuredContent;
  assert.equal(exact.results.length,1);assert.equal(exact.results[0].id,"national:p1");assert.equal(exact.results[0].match_basis,"exact_id");
  const filteredId=(await call("search_datasets",{query:"national:p1",topic:"economy"})).structuredContent;
  assert.deepEqual(filteredId.results,[]);assert.deepEqual(filteredId.excluded_exact_record.reasons,["topic"]);
  const unknownId=(await call("search_datasets",{query:"national:missing"})).structuredContent;
  assert.deepEqual(unknownId.results,[]);assert.match(unknownId.lookup_note,/Unknown dataset id/);
  assert.match((await call("search_datasets",{query:"population",topic:"not-a-topic"})).structuredContent.error,/topic must be one of/);
  const qual=(await call("search_datasets",{query:"entreprises chocolat"})).structuredContent;
  assert.ok(qual.words_not_matched?.includes("chocolat"),"unverified qualifiers remain unmatched");
  for(const query of ["qualité de l’air par commune","qualité de l'air par commune","air quality by municipality","luchtkwaliteit per gemeente"]){
    const air=(await call("search_datasets",{query,limit:1})).structuredContent;
    assert.equal(air.results[0].id,"curated:ircel-rio-commune",query);
    assert.equal(air.results[0].match_basis,"authoritative_curated");
    assert.ok(!air.words_not_matched?.some(w=>["air","quality","qualite","luchtkwaliteit","commune","municipality","gemeente"].includes(w)),query+JSON.stringify(air.words_not_matched));
  }
  const qualifier=(await call("search_datasets",{query:"qualité de l’air chocolat",limit:1})).structuredContent;
  assert.ok(qualifier.words_not_matched?.includes("chocolat"));assert.match(qualifier.words_note,/lexical\/alias coverage/);
  assert.equal(qualifier.match_status,"authoritative_topic_partial");
  assert.ok(qualifier.results[0].authority_qualifiers_not_established.includes("chocolat"));
  assert.equal(qualifier.related_tool,undefined);
  for(const query of ["population by municipality excluding fictional xyzzy","air quality sensor calibration"]){
    const uncertain=(await call("search_datasets",{query,limit:1})).structuredContent;
    assert.ok(uncertain.results[0].authority_qualifiers_not_established?.length,query);
    assert.equal(uncertain.related_tool,undefined,query);
    const compat=JSON.parse((await call("search",{query})).content[0].text);
    assert.ok(!compat.results.some(x=>x.id===uncertain.results[0].id),query);
  }

  assert.match(ps.guidance.authoritative_source,/Statbel/);assert.match(ps.guidance.caveat,/2025/);
  assert.equal(ps.results.filter(r=>r.id==="curated:statbel-pop-residence-2026").length,1,"a pinned record is not repeated");
  assert.equal((await call("search_datasets",{query:"population by municipality",scope:"maps"})).structuredContent.guidance,undefined,"no pinning outside dataset scope");
  assert.match((await call("get_dataset",{id:"curated:statbel-pop-residence-2026"})).structuredContent.authoritative_source.why,/National Register/);
  assert.match((await call("preview_dataset",{id:"national:p1"})).structuredContent.error,/No previewable CSV/);

  // PFAS quarantine: an indexed ammonia URL must never be exposed as PFAS data.
  {
    const id="national:87d9fa1f-59f8-4276-8a98-940f36f189d9", ammonia="national:21d07e5a-e354-47de-bc97-923b20edf0f4";
    const bad="https://vmm.vlaanderen.be/feiten-cijfers/lucht/overzicht-per-vervuilende-stof/stikstof/indicator-concentratie-ammoniak/nh3-daggemiddelden/@@download/csv";
    const base={provider:"VMM",dataKind:"dataset",topic:"environment",tier:"ready",formats:["CSV"],distributions:[d("CSV",bad)],fields:[{name:"NH3"}]};
    const qdir=fs.mkdtempSync(path.join(os.tmpdir(),"mcp-quarantine-"));
    const b=buildIndex([{...base,id,title:"Concentratie PFAS",officialUrl:"https://vmm.vlaanderen.be/pfas"},{...base,id:ammonia,title:"Concentratie ammoniak"}]);
    writeIndex(path.join(qdir,"mcp"),b,{records:2,ranges:b.ranges});
    const call=mcpCall(dirEnv(qdir),{previewFile:async()=>{throw new Error("quarantined file must not be fetched")}});
    const light=b.docs.find(x=>x.id===id),detail=b.details[b.docs.indexOf(light)];
    assert.equal(light.tier,"metadata");assert.match(light.qw,/ammonia/);
    assert.deepEqual(light.f,[]);assert.deepEqual(detail.files,[]);assert.deepEqual(detail.cols,[]);
    for(const query of [id,"Concentratie PFAS"]){
      const res=(await call("search_datasets",{query})).structuredContent;
      const found=res.results.find(x=>x.id===id);
      assert.equal(found.access_tier,"metadata");assert.match(found.data_quality_warning,/ammonia/);
      assert.deepEqual(found.formats,[]);
    }
    const q=(await call("get_dataset",{id})).structuredContent;
    assert.match(q.data_quality_warning,/ammonia/);
    assert.deepEqual(q.files,[]);assert.deepEqual(q.columns,[]);assert.equal(q.card,undefined);
    assert.equal(q.preview_available,false);assert.equal(q.analysis,undefined);
    assert.equal(q.access_tier,"metadata");assert.equal(q.web_url,undefined);
    assert.match((await call("preview_dataset",{id})).structuredContent.error,/quarantined/);
    const control=(await call("get_dataset",{id:ammonia})).structuredContent;
    assert.equal(control.data_quality_warning,undefined);assert.equal(control.files[0].url,bad);
    const controlSearch=(await call("search_datasets",{query:ammonia})).structuredContent.results[0];
    assert.equal(controlSearch.access_tier,"ready");assert.equal(controlSearch.data_quality_warning,undefined);
    // Corrected publisher distribution must not remain quarantined.
    const corrected="https://vmm.vlaanderen.be/pfas/measurements.csv";
    const fixed=buildIndex([{...base,id,title:"Concentratie PFAS",distributions:[d("CSV",corrected)]}]);
    assert.equal(fixed.docs[0].tier,"ready");assert.equal(fixed.docs[0].qw,undefined);
    assert.equal(fixed.details[0].files[0].u,corrected);
    // A pre-fix index is still safe when opened by ID.
    const legacy={...b,docs:b.docs.map(x=>x.id===id?{...x,qw:undefined,tier:"ready",f:["CSV"]}:x),
      details:b.details.map((x,i)=>b.docs[i].id===id?{...x,files:[{u:bad,f:"CSV"}],cols:["NH3"]}:x)};
    writeIndex(path.join(qdir,"mcp"),legacy,{records:2,ranges:b.ranges});
    const oldCall=mcpCall(dirEnv(qdir));
    const old=(await oldCall("get_dataset",{id})).structuredContent;
    assert.match(old.data_quality_warning,/ammonia/);assert.deepEqual(old.files,[]);
    fs.rmSync(qdir,{recursive:true,force:true});
  }
  // preview_dataset through the real worker preview path: catalogue relay id only, Belgian CSV dialect, bounded read
  const pv=[{id:"national:pv",title:"Gemeentelijke cijfers",provider:"Statbel",dataKind:"dataset",topic:"population",tier:"ready",updatedAt:"2019-01-21",frequency:"b6d53d524c494e5a9b37bec45c748bf71265-3958c17a2fbfa500",distributions:[d("CSV","https://statbel.example/gem.csv")]}];
  const {createHash}=await import("node:crypto");
  const rid="f_"+createHash("sha256").update("https://statbel.example/gem.csv").digest("hex").slice(0,32);
  const index={[rid]:{url:"https://statbel.example/gem.csv",hosts:["statbel.example"]}};
  const vdir=fs.mkdtempSync(path.join(os.tmpdir(),"mcp-pv-")),vb=buildIndex(pv,{relay:{[rid]:{}}});
  writeIndex(path.join(vdir,"mcp"),vb,{records:1,ranges:vb.ranges});
  const venv=dirEnv(vdir);
  const csv="﻿REFNIS;Gemeente;Inwoners;Dichtheid;TIMESTAMP_EXTRACT\n11001;Aartselaar;14.512;1.340,5;2026-11-01 03:00:00\n11002;Antwerpen;536.079;2.623,1;2026-11-01 03:00:00\n11004;Boechout;13.749;670,2;2026-10-01\n";
  const seen=[];
  const fetchImpl=async(url,init)=>{seen.push({url,range:init.headers.range});return new Response(csv,{status:200,headers:{"content-type":"text/csv","content-length":String(new TextEncoder().encode(csv).length)}})};
  const vcall=mcpCall(venv,{previewFile:makePreviewFile({},{index,fetchImpl})});
  const gv=(await vcall("get_dataset",{id:"national:pv"})).structuredContent;
  assert.equal(gv.preview_available,true);
  // an unresolved blank-node frequency is "not declared", and empty fields say why they are empty
  assert.equal(gv.update_cycle,"not declared by the publisher");assert.ok(gv.not_declared_by_publisher.fields.includes("licence"));assert.equal(gv.licence.label,"not declared by the publisher");assert.ok(gv.analysis.download_via_relay.startsWith("https://desk.example/api/dataset-file/f_"));assert.deepEqual(gv.analysis.hosts_to_allow,["statbel.example","desk.example"]);assert.equal(gv.update_cycle_note,undefined,"a blank-node frequency id is dropped at index build (scripts/metadata-clean.mjs)");
  assert.match(gv.field_notes.columns,/preview_dataset reads the real columns/);assert.match(gv.field_notes.link_check,/not a sign of a broken link/);assert.match(gv.field_notes.updated,/not necessarily when the data was refreshed/);
  const p=(await vcall("preview_dataset",{id:"national:pv",rows:2})).structuredContent;
  assert.equal(p.delimiter,"semicolon");assert.equal(p.decimal_separator,"comma");assert.equal(p.whole_file_read,true);
  assert.deepEqual(p.columns.map(c=>c.name),["REFNIS","Gemeente","Inwoners","Dichtheid","TIMESTAMP_EXTRACT"]);
  // dates in the file later than the catalogue date are reported; numeric columns come with a units warning
  assert.equal(p.freshness.latest_date_in_rows_read,"2026-11-01");assert.equal(p.freshness.column,"TIMESTAMP_EXTRACT");assert.equal(p.freshness.data_newer_than_catalogue_date,true);
  assert.match(p.units,/Inwoners/);assert.match(p.units,/not declared rather than guessing/);
  assert.equal(p.rows.length,2);assert.equal(p.rows[1].Gemeente,"Antwerpen");assert.equal(p.rows_read,3);
  assert.equal(p.display_evidence.returned_rows,2);assert.equal(p.display_evidence.cells_truncated,0);assert.equal(p.source_links.publisher_landing_page,p.landing_page);
  assert.equal(seen[0].url,"https://statbel.example/gem.csv");assert.equal(seen[0].range,"bytes=0-65535","reads only the first 64 KiB");
  // A complete response with a publisher-side WFS count is still a sample.
  {
    const url="https://statbel.example/wfs?SERVICE=WFS&REQUEST=GetFeature&Count=10&outputFormat=CSV";
    const rid2="f_"+createHash("sha256").update(url).digest("hex").slice(0,32);
    const dir=fs.mkdtempSync(path.join(os.tmpdir(),"mcp-wfs-sample-"));
    const b=buildIndex([{...pv[0],id:"national:wfs-sample",distributions:[d("CSV",url)]}],{relay:{[rid2]:{}}});
    writeIndex(path.join(dir,"mcp"),b,{records:1,ranges:b.ranges});
    const call=mcpCall(dirEnv(dir),{previewFile:makePreviewFile({},{index:{[rid2]:{url,hosts:["statbel.example"]}},fetchImpl:async()=>new Response("id;fabricage_jaar\n1;2018\n2;2020\n",{headers:{"content-type":"text/csv"}})})});
    const g=(await call("get_dataset",{id:"national:wfs-sample"})).structuredContent;
    assert.equal(g.analysis.download_kind,"limited_api_sample");assert.equal(g.analysis.duckdb,undefined);
    const sample=(await call("preview_dataset",{id:"national:wfs-sample",rows:2})).structuredContent;
    assert.equal(sample.rows_read,2);assert.equal(sample.whole_file_read,false);assert.equal(sample.whole_response_read,true);
    assert.equal(sample.distribution_scope,"limited_api_sample");assert.equal(sample.card_comparison,undefined);assert.equal(sample.freshness,undefined);
    fs.rmSync(dir,{recursive:true,force:true});
  }
  // Geometry evidence is bounded, structural and independent of display rows.
  {
    const {createSpatialSample}=await import("../public/spatial-sample-v1.mjs");
    const {environmentalSourceEvidence}=await import("../public/environment-source-evidence-v1.mjs");
    const {identifierKind,semanticColumn}=await import("../public/column-semantics-v1.mjs");
    const {publisherDescriptionEvidence}=await import("../public/publisher-description-evidence-v1.mjs");
    assert.equal(identifierKind("gid"),"spatial_feature_identifier");
    assert.equal(identifierKind("objectid"),"spatial_feature_identifier");
    assert.equal(identifierKind("object_count"),null);
    assert.equal(semanticColumn({name:"geo_shape",type:"string"}).semantic_basis,"column_label_only");
    assert.equal(semanticColumn({name:"easting",type:"number"}).semantic_role,"projected_coordinate_candidate");
    assert.ok(publisherDescriptionEvidence("Les acteurs poursuivent la complétion de l'inventaire. Celui-ci n'est pas encore complet.").incomplete_inventory);
    assert.equal(publisherDescriptionEvidence("La réunion est prévue. Celui-ci n'est pas encore complet."),null);
    const station=environmentalSourceEvidence("harvest:brussels-open-data:capteurs-de-bruit-en-region-de-bruxelles-capitale");
    assert.equal(station.role,"monitoring_station_inventory");
    assert.equal(station.related[0].dataset_id,"curated:brussels-noisemonitoring");
    assert.equal(station.relationship_status,"discovery_only_no_validated_join");
    assert.equal(environmentalSourceEvidence("national:unrelated"),null);
    const sample=createSpatialSample();
    const headers=["geo_point_2d","geo_shape"];
    sample.observe(["50.84,4.35",JSON.stringify({type:"Point",coordinates:[4.35,50.84]})],headers);
    sample.observe(["50.85,4.36",JSON.stringify({type:"Point",coordinates:[4.36,50.85]})],headers);
    sample.observe(["",JSON.stringify({type:"Point",coordinates:[null,50.85]})],headers);
    const evidence=sample.result({wholeFile:true,rowsRead:3});
    assert.equal(evidence.scope,"all_rows_of_read_file");
    assert.equal(evidence.paired_point_axis_evidence[0].reversed_axis_order,2);
    assert.equal(evidence.columns[1].parse_counts.malformed_coordinate_structure,1);
    assert.deepEqual(evidence.columns[1].raw_coordinate_bounds_xy,[4.35,50.84,4.36,50.85]);
    for(let i=0;i<100;i++)sample.observe(["",null],headers);
    assert.equal(sample.result({wholeFile:true,rowsRead:103}).rows_inspected,64);
    assert.equal(sample.result({wholeFile:true,rowsRead:103}).scope,"bounded_sample");
    const csvCell=v=>'"'+String(v).replaceAll('"','""')+'"';
    const spatialCsv="gid;geo_point_2d;geo_shape\n12;"+csvCell("50.84,4.35")+";"+csvCell(JSON.stringify({type:"Point",coordinates:[4.35,50.84]}))+"\n13;"+csvCell("50.85,4.36")+";"+csvCell(JSON.stringify({type:"Point",coordinates:[4.36,50.85]}))+"\n";
    const preview=(await mcpCall(venv,{previewFile:makePreviewFile({},{index,fetchImpl:async()=>new Response(spatialCsv,{headers:{"content-type":"text/csv"}})})})("preview_dataset",{id:"national:pv",rows:1})).structuredContent;
    assert.equal(preview.rows.length,1);
    assert.equal(preview.spatial_sample.rows_inspected,2);
    assert.equal(preview.spatial_sample.paired_point_axis_evidence[0].reversed_axis_order,2);
    assert.equal(preview.columns[0].semantic_kind,"spatial_feature_identifier");
    assert.equal(preview.columns[0].type,"string");
  }
  // Row-level units and real calendar dates are source evidence, not inferred measures.
  const unitCsv="annee;unité;value;date\n2026;Pourcentage;86;2026-02-31\n2026;Nombre;12;2026-02-28\n";
  const unit=(await mcpCall(venv,{previewFile:makePreviewFile({},{index,fetchImpl:async()=>new Response(unitCsv,{headers:{"content-type":"text/csv"}})})})("preview_dataset",{id:"national:pv"})).structuredContent;
  assert.deepEqual(unit.unit_columns,["unité"]);assert.match(unit.units,/each measure and row/);assert.equal(unit.rows[0]["unité"],"Pourcentage");assert.equal(unit.rows[1]["unité"],"Nombre");
  assert.equal(unit.freshness.latest_date_in_rows_read,"2026-02-28","invalid calendar dates must not count as freshness evidence");
  const validityCsv="aa_id;datefin_1;reporting_date\n1;2026-11-30;2025-01-31\n2;2031-06-30;2025-02-28\n";
  const validPreview=async csv=>(await mcpCall(venv,{previewFile:makePreviewFile({},{index,fetchImpl:async()=>new Response(csv,{headers:{"content-type":"text/csv"}})})})("preview_dataset",{id:"national:pv"})).structuredContent;
  const idsPreview=await validPreview("OP Uniek Nr Id;LNO Uniek Nr;PAP Id;PC Postcode;Vestiging Uniek nr.;amount;Datum vandaag\n2000000045;0123456749;001;0900;2000000045;12.5;2026/12/07 04:14:17\n");
  assert.deepEqual(idsPreview.columns.slice(0,5).map(c=>c.type),Array(5).fill("string"));
  assert.equal(idsPreview.columns[3].semantic_kind,"postal_code");
  assert.equal(idsPreview.rows[0]["LNO Uniek Nr"],"0123456749");
  assert.equal(idsPreview.columns[5].type,"number");
  assert.match(idsPreview.units,/amount/);
  assert.doesNotMatch(idsPreview.units,/Postcode/);
  assert.equal(idsPreview.extraction_date_evidence.columns[0].to,"2026-12-07");
  assert.equal(idsPreview.freshness.date_role,"extraction_timestamp");
  const erk=await validPreview("ERK Begindatum;Datum vandaag;value\n2026-12-07;2026/12/07 04:14:17;12\n");
  assert.equal(erk.freshness.column,"Datum vandaag");
  assert.equal(erk.freshness.date_role,"extraction_timestamp");
  const vp=await validPreview(validityCsv);
  assert.equal(vp.freshness.column,"reporting_date");assert.equal(vp.freshness.latest_date_in_rows_read,"2025-02-28");
  assert.equal(vp.rows[1].datefin_1,"2031-06-30","validity dates remain visible as raw values");
  const noPeriod=await validPreview("aa_id;datefin_1\n1;2026-11-30\n2;2031-06-30\n");
  assert.equal(noPeriod.freshness,undefined);

  // A spatial CSV may have a GeoJSON polygon longer than the normal 64 KiB preview.
  // Retry only that case; an oversized first record must never look like zero data.
  const wideCsv="Key;Geometry\n1;"+"a".repeat(80000)+"\n2;ok\n",ranges=[];
  const wp=makePreviewFile({},{index,fetchImpl:async(url,init)=>{
    ranges.push(init.headers.range);
    return new Response(wideCsv,{status:200,headers:{"content-type":"text/csv"}});
  }});
  const wide=(await mcpCall(venv,{previewFile:wp})("preview_dataset",{id:"national:pv",rows:2})).structuredContent;
  assert.equal(wide.rows.length,2,"wide first row is recovered");
  assert.equal(wide.rows[0].Key,"1");assert.equal(wide.rows[1].Key,"2");
  assert.equal(wide.display_evidence.cells_truncated,1);assert.match(wide.rows[0].Geometry,/…$/);assert.match(wide.display_evidence.note,/clipped cell text/);
  const hdr=Array.from({length:40},(_,i)=>"field"+i).join(";");
  const emojiRow=Array(40).fill("😀".repeat(200)).join(";");
  const utf=await validPreview(hdr+"\n"+emojiRow+"\n");
  assert.equal(utf.rows.length,1,"wide multibyte row keeps a display sample");
  assert.equal(utf.display_evidence.cells_truncated,40);assert.ok(utf.display_evidence.max_display_cell_characters<160);
  assert.ok(new TextEncoder().encode(JSON.stringify(utf)).byteLength<=14000);
  assert.match(utf.rows[0].field0,/^(?:😀)+…$/u);
  const asciiRow=Array(40).fill("a".repeat(200)).join(";");
  const bounded=await validPreview(hdr+"\n"+Array(6).fill(asciiRow).join("\n")+"\n");
  assert.equal(bounded.display_evidence.sample_rows_available,6);
  assert.ok(bounded.display_evidence.cells_truncated>0);
  assert.ok(bounded.display_evidence.max_display_cell_characters<=80);
  assert.equal(bounded.display_evidence.returned_rows+bounded.display_evidence.omitted_rows_for_response_budget,6);
  assert.ok(new TextEncoder().encode(JSON.stringify(bounded)).byteLength<=14000);
  assert.deepEqual(ranges,["bytes=0-65535","bytes=0-262143"],"wide file gets one bounded retry");
  const partialWideCsv="Key;Geometry\n1;"+"a".repeat(80000)+"\n"+"2;ok\n".repeat(50000);
  const partialWide=(await mcpCall(venv,{previewFile:makePreviewFile({},{index,fetchImpl:async()=>new Response(partialWideCsv,{status:200,headers:{"content-type":"text/csv"}})})})("preview_dataset",{id:"national:pv",rows:2})).structuredContent;
  assert.equal(partialWide.rows.length,2);
  assert.equal(partialWide.whole_file_read,false);
  assert.match(partialWide.note,/first 256 KiB/,"the note reports the actual expanded preview budget");
  const giantCsv="Key;Geometry\n1;"+"a".repeat(350000)+"\n";
  const giant=(await mcpCall(venv,{previewFile:makePreviewFile({},{index,fetchImpl:async()=>new Response(giantCsv,{status:200,headers:{"content-type":"text/csv"}})})})("preview_dataset",{id:"national:pv",rows:2})).structuredContent;
  assert.match(giant.error,/first data record exceeds the bounded preview size/i);
  assert.ok(giant.analysis?.download,"oversized records offer a whole-file route");
  // a web page instead of CSV, an unknown id, an id outside the relay index: actionable errors, no crash
  const ph=await mcpCall(venv,{previewFile:makePreviewFile({},{index,fetchImpl:async()=>new Response("<!doctype html><p>moved",{headers:{"content-type":"text/html"}})})})("preview_dataset",{id:"national:pv"});
  assert.equal(ph.isError,true);assert.match(ph.structuredContent.error,/web page instead of a CSV/);
  const zip=await mcpCall(venv,{previewFile:makePreviewFile({},{index,fetchImpl:async()=>new Response(Uint8Array.from([80,75,3,4,0,0,10,44]),{headers:{"content-type":"text/csv"}})})})("preview_dataset",{id:"national:pv"});
  assert.equal(zip.isError,true);assert.match(zip.structuredContent.error,/ZIP\/XLSX instead of delimited CSV/);

  for(const [body,kind] of [["<Error>Unavailable</Error>","XML"],["[1,2]\n[3,4]\n","JSON"]]){
    const res=await mcpCall(venv,{previewFile:makePreviewFile({},{index,fetchImpl:async()=>new Response(body,{headers:{"content-type":"text/csv"}})})})("preview_dataset",{id:"national:pv"});
    assert.equal(res.isError,true);assert.match(res.structuredContent.error,new RegExp(kind+" document"));
    assert.equal(res.structuredContent.rows_read,undefined);
  }
  const mismatchDir=fs.mkdtempSync(path.join(os.tmpdir(),"mcp-format-mismatch-"));
  const mismatch=buildIndex([{...pv[0],formatMismatchUrls:[pv[0].distributions[0].url]}],{relay:{[rid]:{}}});
  writeIndex(path.join(mismatchDir,"mcp"),mismatch,{records:1,ranges:mismatch.ranges});
  const mismatchCall=mcpCall(dirEnv(mismatchDir),{previewFile:async()=>{throw Error("known mismatch must not be fetched")}});
  const metadata=(await mismatchCall("get_dataset",{id:"national:pv"})).structuredContent;
  assert.equal(metadata.preview_available,false);assert.equal(metadata.analysis.download,undefined);
  assert.match(metadata.files[0].format_warning,/format mismatch/);
  assert.match((await mismatchCall("preview_dataset",{id:"national:pv"})).structuredContent.error,/format mismatch/);
  const alternate="https://indicators.be/nl/x/G10_POV/download+csv",confirmed="https://indicators.be/en/x/G10_POV/download+csv";
  const indicator={...pv[0],distributions:[d("CSV",confirmed),d("CSV",alternate)],formatMismatchUrls:[confirmed],formatUnverifiedUrls:[alternate]};
  const held=buildIndex([indicator],{relay:{["f_"+(await import("node:crypto")).createHash("sha256").update(confirmed).digest("hex").slice(0,32)]:{},["f_"+(await import("node:crypto")).createHash("sha256").update(alternate).digest("hex").slice(0,32)]:{}}});
  writeIndex(path.join(mismatchDir,"mcp"),held,{records:1,ranges:held.ranges});
  const heldCall=mcpCall(dirEnv(mismatchDir),{previewFile:async()=>{throw Error("unverified sibling must not be fetched")}});
  const heldMetadata=(await heldCall("get_dataset",{id:"national:pv"})).structuredContent;
  assert.equal(heldMetadata.preview_available,false);
  assert.equal(heldMetadata.analysis.download,undefined);
  assert.equal(heldMetadata.analysis.duckdb,undefined);
  assert.equal(heldMetadata.analysis.web_sql,undefined);
  assert.match(heldMetadata.files[0].format_warning,/format mismatch/);
  assert.match(heldMetadata.files[1].format_warning,/not independently been verified/);
  const research=JSON.parse((await heldCall("fetch",{id:"national:pv"})).content[0].text);
  assert.match(research.text,/Preview available: no/);
  assert.match(research.text,/WARNING: A file check found a format mismatch/);
  assert.match(research.text,/not independently been verified/);
  assert.equal(research.metadata.preview_available,false);
  assert.match((await heldCall("preview_dataset",{id:"national:pv"})).structuredContent.error,/alternate language exports have not independently been verified/);
  fs.rmSync(mismatchDir,{recursive:true,force:true});

  assert.match((await vcall("preview_dataset",{id:"nope"})).structuredContent.error,/Unknown dataset id/);
  assert.match((await makePreviewFile({},{index:{}})("f_"+"1".repeat(32),1024)).error,/not in the catalogue relay index/);
  // a large file is cut at the budget and labelled as partial
  const bigCsv="a;b\n"+"1;2\n".repeat(40000);
  const big2=(await mcpCall(venv,{previewFile:makePreviewFile({},{index,fetchImpl:async()=>new Response(bigCsv,{status:200})})})("preview_dataset",{id:"national:pv"})).structuredContent;
  assert.equal(big2.whole_file_read,false);assert.match(big2.note,/first 64 KiB/);assert.ok(big2.rows_read<40000);
  // A quoted physical newline is not a record boundary. A byte-limited
  // preview must not invent a row or reporting date from its unfinished tail.
  const multiline='a;note;date\n1;ok;2025-01-01\n2;"'+("x\n".repeat(40000))+'";2026-01-01\n';
  const ml=await validPreview(multiline);
  assert.equal(ml.rows_read,1);assert.equal(ml.whole_file_read,false);
  assert.equal(ml.parse_evidence.partial_tail_discarded,true);
  assert.equal(ml.freshness.latest_date_in_rows_read,"2025-01-01");
  const malformed=await validPreview('a;b\n1;2\n3;"unfinished\n');
  assert.match(malformed.error,/Malformed delimited records/);
  assert.equal(malformed.rows_read,undefined);
  const collisions=await validPreview('a;a;a_2;__proto__\n1;2;3;4\n');
  assert.deepEqual(collisions.rows[0],JSON.parse('{"a":"1","a_3":"2","a_2":"3","__proto__":"4"}'));
  assert.equal(collisions.parse_evidence.header_mapping[1].original,"a");
  const bytes="a;b\n1;2\n",n=bytes.length;
  const range=async(headers,status=206,body=bytes)=>makePreviewFile({},{index,fetchImpl:async()=>new Response(body,{status,headers})})(rid,1024);
  assert.equal((await range({"content-range":"bytes 0-"+(n-1)+"/*"})).truncated,true);
  assert.equal((await range({"content-range":"bytes 0-"+(n-1)+"/"+n})).truncated,false);
  assert.equal((await range({"content-range":"bytes 0-"+(n-1)+"/100"})).truncated,true);
  for(const h of [{},{"content-range":"bytes 10-17/100"},{"content-range":"bytes 0-7/4"},{"content-range":"bytes 0-10/100"},{"content-range":"bytes 0-7/100","content-length":"9"}])
    assert.ok((await range(h)).error,JSON.stringify(h));
  assert.ok((await range({"content-length":"99"},200)).error);
  assert.equal((await range({},200,"x".repeat(1024))).truncated,false);
  assert.equal((await range({},200,"x".repeat(1025))).truncated,true);

  // A full live preview can disagree with the previous quality card without
  // requiring a byte hash, which would be sensitive to publisher row reordering.
  const cached={profiled_at:"2026-11-28",file:{profile_version:"2",url:"https://statbel.example/gem.csv",rows:3,rows_exact:true},
    coverage:{time:{column:"peildatum",from:"2026-10-01",to:"2026-10-01"}}};
  fs.mkdirSync(path.join(vdir,"cards"),{recursive:true});
  fs.writeFileSync(path.join(vdir,"cards",idShard("national:pv")+".json"),JSON.stringify({"national:pv":cached}));
  // Distribution-specific profile beats catalogue ordering. The large
  // profiled file stays previewable (bounded range) but not relay-downloadable.
  {
    const fr="https://statbel.example/gem-fr.csv",nl="https://statbel.example/gem.csv";
    const frid="f_"+createHash("sha256").update(fr).digest("hex").slice(0,32);
    const multiDir=fs.mkdtempSync(path.join(os.tmpdir(),"mcp-distribution-"));
    const multi=buildIndex([{...pv[0],distributions:[d("CSV",fr),d("CSV",nl)]}],{relay:{[frid]:{},[rid]:{}}});
    writeIndex(path.join(multiDir,"mcp"),multi,{records:1,ranges:multi.ranges});
    fs.mkdirSync(path.join(multiDir,"cards"),{recursive:true});
    const profiled={...cached,file:{...cached.file,total_bytes:90*1024*1024},columns:[{name:"Gemeente",type:"text"}]};
    fs.writeFileSync(path.join(multiDir,"cards",idShard("national:pv")+".json"),JSON.stringify({"national:pv":profiled}));
    const requested=[];
    const largePreview=async(r)=>{requested.push(r);return{bytes:new TextEncoder().encode("Gemeente;waarde\nGent;1\n"),truncated:true,totalBytes:90*1024*1024}};
    const multiCall=mcpCall(dirEnv(multiDir),{previewFile:largePreview});
    const g=(await multiCall("get_dataset",{id:"national:pv"})).structuredContent;
    assert.equal(g.analysis.download,nl);
    assert.equal(g.analysis.selection_basis,"profiled_distribution");
    assert.equal(g.analysis.download_via_relay,undefined);
    assert.equal(g.analysis.web_sql,undefined);
    assert.ok(g.analysis.duckdb.includes(nl));
    assert.deepEqual(g.analysis.hosts_to_allow,["statbel.example"]);
    assert.match(g.analysis.whole_file,/row count is exact for that version/);
    const p=(await multiCall("preview_dataset",{id:"national:pv"})).structuredContent;
    assert.deepEqual(requested,[rid]);
    assert.equal(p.file.url,nl);
    assert.equal(p.analysis.download,nl);
    assert.equal(p.analysis.download_via_relay,undefined);
    assert.equal(p.analysis.web_sql,undefined);
    assert.ok(p.analysis.duckdb.includes("all_varchar=true"));
    fs.rmSync(multiDir,{recursive:true,force:true});
  }
  const legacy={...cached,file:{...cached.file,profile_version:undefined},facts:[{text:"The file has 3 rows."}]};
  fs.writeFileSync(path.join(vdir,"cards",idShard("national:pv")+".json"),JSON.stringify({"national:pv":legacy}));
  const historical=(await mcpCall(dirEnv(vdir))("get_dataset",{id:"national:pv"})).structuredContent;
  assert.equal(historical.data_profile.validation.status,"historical_unvalidated");
  assert.equal(historical.data_profile.historical_reported_rows,3);
  assert.equal(historical.data_profile.rows,undefined);
  assert.equal(historical.card.coverage.time,null);
  assert.match(historical.analysis.whole_file,/not been revalidated/);
  assert.doesNotMatch(historical.trust.checked_by_this_service.join(" "),/Whole file read on/);
  fs.writeFileSync(path.join(vdir,"cards",idShard("national:pv")+".json"),JSON.stringify({"national:pv":{...cached,file:{...cached.file,url:"https://statbel.example/removed.csv"}}}));
  const orphan=(await mcpCall(dirEnv(vdir))("get_dataset",{id:"national:pv"})).structuredContent;
  assert.equal(orphan.card,undefined);assert.equal(orphan.data_profile,undefined);assert.doesNotMatch(orphan.trust.checked_by_this_service.join(" "),/Whole file read on/);
  fs.writeFileSync(path.join(vdir,"cards",idShard("national:pv")+".json"),JSON.stringify({"national:pv":cached}));
  // A bounded live preview must describe the matching historical profile, not
  // pretend the current read covered the whole file or a sibling distribution.
  const boundedWithCard=()=>mcpCall(dirEnv(vdir),{previewFile:makePreviewFile({},{index,fetchImpl:async()=>new Response(bigCsv,{status:200})})})("preview_dataset",{id:"national:pv"});
  const withCard=(await boundedWithCard()).structuredContent;
  assert.equal(withCard.whole_file_read,false);
  assert.match(withCard.analysis.whole_file,/row count is exact for that version/);
  assert.match(withCard.analysis.whole_file,/reads a bounded portion/);
  assert.equal(withCard.analysis.download,withCard.file.url);
  fs.writeFileSync(path.join(vdir,"cards",idShard("national:pv")+".json"),JSON.stringify({"national:pv":{...cached,file:{...cached.file,url:"https://statbel.example/removed.csv"}}}));
  assert.match((await boundedWithCard()).structuredContent.analysis.whole_file,/No whole-file profile is available/);
  fs.writeFileSync(path.join(vdir,"cards",idShard("national:pv")+".json"),JSON.stringify({"national:pv":legacy}));
  assert.match((await boundedWithCard()).structuredContent.analysis.whole_file,/not been revalidated/);
  fs.writeFileSync(path.join(vdir,"cards",idShard("national:pv")+".json"),JSON.stringify({"national:pv":cached}));
  const monthlyCsv="peildatum;value\n2026-11;1\n2026-11;2\n";
  const updated=(await mcpCall(dirEnv(vdir),{previewFile:makePreviewFile({},{index,fetchImpl:async()=>new Response(monthlyCsv,{headers:{"content-type":"text/csv"}})})})("preview_dataset",{id:"national:pv"})).structuredContent;
  assert.equal(updated.whole_file_read,true);
  assert.deepEqual(updated.card_comparison.differences,[
    {field:"row_count",cached:3,live:2,live_scope:"whole file"},
    {field:"latest_reporting_month",column:"peildatum",cached:"2026-10",live:"2026-11",live_scope:"whole file"}
  ]);
  assert.match(updated.card_comparison.note,/not a content fingerprint comparison/);
  const {comparePreviewCard}=await import("../mcp-server.mjs");
  const file={u:cached.file.url};
  assert.equal(comparePreviewCard(cached,file,3,false,new Map(),new Map([["peildatum","2026-10"]])),null,"equal counts and period do not prove a change");
  assert.equal(comparePreviewCard(cached,file,1,true,new Map(),new Map([["peildatum","2026-10"]])),null,"partial row count is not comparable");
  assert.equal(comparePreviewCard(cached,{u:"https://example.be/other.csv"},2,false,new Map(),new Map([["peildatum","2026-11"]])),null,"different distributions are not comparable");
  const earlier=new Map([["peildatum","2026-09-01"]]);
  assert.equal(comparePreviewCard(cached,file,3,true,earlier,new Map()),null,"bounded preview cannot establish a lost period");
  assert.deepEqual(comparePreviewCard(cached,file,3,false,earlier,new Map()).differences,[{field:"latest_reporting_date",column:"peildatum",cached:"2026-10-01",live:"2026-09-01",live_scope:"whole file"}]);
  assert.equal(comparePreviewCard({...cached,file:{...cached.file,rows_exact:false}},file,3,false,earlier,new Map()),null,"bounded cached profile cannot establish a lost period");
  assert.deepEqual(comparePreviewCard(cached,file,3,false,new Map(),new Map([["peildatum","2026-09"]])).differences,[{field:"latest_reporting_month",column:"peildatum",cached:"2026-10",live:"2026-09",live_scope:"whole file"}]);
  const yearly={...cached,coverage:{time:{column:"jaar",from:"2020",to:"2025"}}};
  fs.writeFileSync(path.join(vdir,"cards",idShard("national:pv")+".json"),JSON.stringify({"national:pv":yearly}));
  const yearPreview=await validPreview("jaar;value\n2020;1\n2023;2\n2024;3\n");
  assert.equal(yearPreview.whole_file_read,true);
  assert.deepEqual(yearPreview.card_comparison.differences,[{field:"latest_reporting_year",column:"jaar",cached:"2025",live:"2024",live_scope:"whole file"}]);
  assert.equal(comparePreviewCard(yearly,file,3,true,new Map(),new Map(),new Map([["jaar","2024"]])),null);
  assert.equal(comparePreviewCard(yearly,file,3,true,new Map(),new Map(),new Map([["jaar","2026"]])).differences[0].live,"2026");
  assert.equal(comparePreviewCard(yearly,file,3,false,new Map(),new Map(),new Map([["jaar","2025"]])),null);
  const forecast={...cached,file:{...cached.file,rows:2},coverage:{time:{column:"forecast_valid_time",from:"2090-01-01",to:"2090-01-02"}}};
  fs.writeFileSync(path.join(vdir,"cards",idShard("national:pv")+".json"),JSON.stringify({"national:pv":forecast}));
  // Recreate the asset reader after replacing the cached card.
  const forecastPreview=async csv=>(await mcpCall(dirEnv(vdir),{previewFile:makePreviewFile({},{index,fetchImpl:async()=>new Response(csv,{headers:{"content-type":"text/csv"}})})})("preview_dataset",{id:"national:pv"})).structuredContent;
  const future=await forecastPreview("forecast_valid_time;value\n2090-01-01;1\n2090-01-02;2\n");
  assert.equal(future.freshness,undefined,"forecast labels are not freshness evidence");
  assert.equal(future.card_comparison,undefined,"unchanged forecast endpoint must not appear to regress");
  const extended=await forecastPreview("forecast_valid_time;value\n2090-01-01;1\n2090-01-03;2\n");
  assert.equal(extended.card_comparison.differences[0].live,"2090-01-03");
  const placeholder=await forecastPreview("forecast_valid_time;value\n2090-01-02;1\n2090-01-03;\n");
  assert.equal(placeholder.card_comparison,undefined,"blank placeholder is not reporting evidence");
  const eventPreview=await validPreview("maand_in_dienst;capacity\n2020-05;1\n2021-12;2\n");
  assert.equal(eventPreview.freshness,undefined);
  assert.deepEqual(eventPreview.event_date_evidence.columns,[{column:"maand_in_dienst",role:"commissioning_event",from:"2020-05",to:"2021-12",recognised_rows:2}]);
  const eventYear=await validPreview("jaartal_indienstname;capacity\n2000;1\n2025;2\n");
  assert.equal(eventYear.event_date_evidence.columns[0].to,"2025");
  assert.equal(eventYear.freshness,undefined);
  const past=await validPreview("reporting_date;value\n2025-01-01;1\n2025-02-01;\n");
  assert.equal(past.freshness.latest_date_in_rows_read,"2025-01-01");



}

// Every pinned id must exist in the real built index (only when public/mcp was built from a harvested catalogue)
const realManifest=path.join(path.dirname(fileURLToPath(import.meta.url)),"../public/mcp/manifest.json");
if(fs.existsSync(realManifest)){
  const m=JSON.parse(fs.readFileSync(realManifest,"utf8"));
  if(m.records>1000)assert.deepEqual(AUTHORITIES.flatMap(a=>a.ids).filter(id=>!(id in (m.pins||{}))),[],"authority ids missing from the index");
}

// an address without a house number: the first key fact says the answer is street-level and approximate
const sp=withPrecision({key_facts:["Class A."],location:{precision:"street",matched_address:"Kapellestraat, Zottegem"}});
assert.match(sp.key_facts[0],/^Street-level, approximate: 'Kapellestraat, Zottegem' matched a street/);assert.equal(sp.key_facts[1],"Class A.");
assert.equal(withPrecision({key_facts:["x"],location:{precision:"building"}}).key_facts.length,1);
// home batteries point to the Fluvius storage register; used-battery collection does not
assert.equal(authoritiesFor(["home","battery"])[0]?.ids[0],"curated:fluvius-storage-systems");assert.equal(authoritiesFor(["thuisbatterij"])[0]?.ids[0],"curated:fluvius-storage-systems");
assert.notEqual(authoritiesFor(["used","batteries","collection"])[0]?.ids[0],"curated:fluvius-storage-systems");
// website JSON API: same search and records as the MCP tools, GET only
{const get=p=>worker.fetch(new Request("https://desk.example"+p),env);
 const s=await get("/api/search?q=bevolking");assert.equal(s.status,200);const sb=await s.json();assert.ok(sb.results.length>=1&&sb.results.every(r=>r.id&&r.title));
 assert.equal((await get("/api/search?q=")).status,400);
 const one=await get("/api/dataset?id="+encodeURIComponent(sb.results[0].id));assert.equal(one.status,200);assert.equal((await one.json()).id,sb.results[0].id);
 assert.equal((await get("/api/dataset?id=nope")).status,404);
 assert.equal((await (await get("/api/overview")).json()).records,items.length);
 assert.equal((await worker.fetch(new Request("https://desk.example/api/search?q=x",{method:"POST"}),env)).status,405);}
// Regression: the MCP still exposes existing measured file evidence and change history.
{
 const id="national:1",fn=path.join(dir,"cards",idShard(id)+".json");
 fs.mkdirSync(path.dirname(fn),{recursive:true});
 fs.writeFileSync(fn,JSON.stringify({[id]:{
   id,profiled_at:"2026-11-20",facts:[],freshness:{status:"unknown"},coverage:{time:null,keys:[]},
   quality:{},schema:{fingerprint:"fixture"},file:{profile_version:"2",url:"https://statbel.example/pop.csv",read:"whole file",rows_exact:true,rows:2,bytes_read:16,sha256:"samplefingerprint"},columns:[],
   last_change_seen:{distinct_rows_added:2,seen_at:"2026-11-20T00:00:00Z"}
 }}));
 const card=(await rpc("tools/call",{name:"get_dataset",arguments:{id}})).body.result.structuredContent.card;
 assert.equal(card?.file?.sha256,"samplefingerprint","original file hash is visible through MCP");
 assert.equal(card?.last_change_seen?.distinct_rows_added,2,"existing change evidence is visible through MCP");
 assert.equal(card?.version_passport,undefined,"no redundant passport");
 assert.equal(card?.lineage,undefined,"no synthetic graph payload");
 assert.equal(card?.change_impact,undefined,"no duplicate impact decision");
}
console.log(JSON.stringify({ok:true,mcp:"search/get/preview/overview/authority",tools:12}));

// Dated aggregate evidence is tied to the exact selected publisher distribution.
{
  const {fluviusEvidence}=await import("../lib/fluvius-evidence.mjs");
  const report=JSON.parse(fs.readFileSync(new URL("../public/relationships/fluvius-2026-12-08.json",import.meta.url),"utf8"));
  const reader={origin:"https://example.test",json:async()=>report};
  for(const d of report.datasets){
    const url="https://opendata.fluvius.be/explore/dataset/"+d.slug+"/download/?format=csv";
    for(const id of d.ids){const e=await fluviusEvidence(reader,id,url);assert.equal(e.rows,d.rows);assert.equal(e.sha256,d.sha256);assert.equal(e.status,"dated_whole_file_audit");assert.equal(await fluviusEvidence(reader,id,url+"x"),null);}
  }
  const street=report.datasets.find(d=>d.slug.startsWith("1_03"));
  const e=await fluviusEvidence(reader,street.ids[0],"https://opendata.fluvius.be/explore/dataset/"+street.slug+"/download/?format=csv");
  assert.equal(e.invalid_measures.afname_kwh,114);assert.equal(e.incomplete_measure_groups,100);assert.equal(e.source_grain_evidence.duplicate_key_rows,62);
  const invalid=structuredClone(report);invalid.datasets[2].source_grain_evidence.duplicate_key_rows=63;
  assert.equal(await fluviusEvidence({...reader,json:async()=>invalid},street.ids[0],e.distribution),null);
  assert.equal(await fluviusEvidence(reader,"unrelated",e.distribution),null);
}

{
  const {consumptionReconciliation}=await import("../lib/fluvius-consumption-evidence.mjs");
  const report=JSON.parse(fs.readFileSync(new URL("../public/relationships/fluvius-consumption-2026-12-09.json",import.meta.url),"utf8"));
  const reader={origin:"https://example.test",json:async()=>report};
  for(const d of report.datasets){
    for(const id of d.ids){
      const e=await consumptionReconciliation(reader,id,d.distribution);
      assert.equal(e.source.rows,d.rows);assert.equal(e.source.sha256,d.sha256);
      assert.ok(e.comparisons.every(c=>c.left===d.key||c.right===d.key));
      assert.equal(await consumptionReconciliation(reader,id,d.distribution+"x"),null);
    }
  }
  const d=report.datasets[0],e=await consumptionReconciliation(reader,d.ids[0],d.distribution);
  assert.equal(e.comparisons[0].offtake.different_with_abs_delta_over_1000_kwh,2370);
  const corrupted=structuredClone(report);corrupted.comparisons[0].matched++;
  assert.equal(await consumptionReconciliation({...reader,json:async()=>corrupted},d.ids[0],d.distribution),null);
  const bad=structuredClone(report);bad.audit_commit=null;
  assert.equal(await consumptionReconciliation({...reader,json:async()=>bad},d.ids[0],d.distribution),null);
  assert.equal(await consumptionReconciliation(reader,"unrelated",d.distribution),null);
}


{
  const {groupCivicRecords}=await import("../public/local-civic-discovery-v1.mjs");
  const direct={id:"harvest:city-of-li-ge:counts",p:"City of Liège",t:"Bornes de comptage cyclistes - Chiffres",w:"https://opendata.liege.be/explore/dataset/bornes-comptage-cyclistes-chiffres/",l:"CC BY"};
  const mirror={...direct,id:"national:mirror",w:"https://www.odwb.be/explore/dataset/bornes-comptage-cyclistes-chiffres/information/",y:[2021,2026],ym:1};
  const groups=groupCivicRecords([{d:mirror},{d:direct}]);
  assert.equal(groups.length,1);assert.equal(groups[0].d.id,direct.id);assert.equal(groups[0].related[0].id,mirror.id);
  assert.deepEqual(groups[0].related[0].covers_years,[2021,2026]);
  assert.equal(groupCivicRecords([{d:{...direct,y:[2020,2020]}},{d:{...mirror,y:[2021,2021],ym:0}}]).length,2);
  assert.equal(groupCivicRecords([{d:direct},{d:{...mirror,l:"CC0"}}]).length,2);
  assert.equal(groupCivicRecords([{d:direct},{d:{...mirror,p:"City of Mons"}}]).length,2);
  const {publisherDescriptionEvidence}=await import("../public/publisher-description-evidence-v1.mjs");
  const evidence=publisherDescriptionEvidence("De metingen zijn per 5 minuten gegroepeerd. "+("Description of measures ".repeat(20))+"No Data waarde: NaN Van 19 tot en met 21 maart en van 29/10 tot en met 4/11 is er geen data vanwege een defect.");
  assert.match(evidence.observation_gap.excerpt,/19 tot en met 21 maart/);
  assert.match(evidence.observation_gap.excerpt,/geen data vanwege een defect/);
}

{const {reviewedColumn}=await import("../mcp-server.mjs");
const id="harvest:brussels-open-data:bornes-de-recharge-pour-voitures-electriques-rbc",url="https://bruxellesdata.opendatasoft.com/explore/dataset/bornes-de-recharge-pour-voitures-electriques-rbc/download/?format=csv",col={name:"power",type:"integer",min:230,max:1000};
const c=reviewedColumn(id,col,url);assert.equal(c.unit,"V");assert.equal(c.type,"string");assert.equal(c.max,undefined);assert.equal(reviewedColumn(id,col,"https://other.example/file"),col);}

{ // Feature preview is not part of the production lock. Full is exact.
  const {toolsFor}=await import("../mcp-server.mjs");
  const {projectDetail}=await import("../lib/response-detail.mjs");
  const previewEnv={...env,MCP_RESPONSE_DETAIL_PREVIEW:"1"};
  const baseline=toolsFor(env),candidate=toolsFor(previewEnv);
  assert.equal(candidate.length,baseline.length);
  assert.equal(baseline.find(t=>t.name==="electricity_grid").inputSchema.properties.detail,undefined);
  assert.deepEqual(candidate.find(t=>t.name==="electricity_grid").inputSchema.properties.detail.enum,["summary","full"]);
  assert.ok(candidate.find(t=>t.name==="weather").description.length<baseline.find(t=>t.name==="weather").description.length);
  assert.equal(candidate.find(t=>t.name==="fetch").inputSchema.properties.detail,undefined);
  const component={complete:true,expected_for_era:true,quarter_hours:96,expected_quarter_hours:96,missing_row_quarter_hours:0,null_or_non_numeric_quarter_hours:0,conflicting_quarter_hours:0};
  const partial={...component,complete:false,quarter_hours:32,null_or_non_numeric_quarter_hours:64};
  const full={complete:false,key_facts:["64 intervals missing"],provenance:{source:"Elia"},generation_mix:{interval_coverage_complete:false,observed_gwh:210.9,component_coverage:[...Array.from({length:18},()=>({...component})),partial],fuel_coverage:[component,partial],by_fuel:[{fuel:"Water",observed_share_pct:1}]}};
  const before=JSON.stringify(full),summary=projectDetail("electricity_grid",full);
  assert.equal(JSON.stringify(full),before);assert.equal(projectDetail("electricity_grid",full,"full"),full);
  assert.equal(summary.complete,false);assert.deepEqual(summary.key_facts,full.key_facts);assert.deepEqual(summary.provenance,full.provenance);
  assert.deepEqual(summary.generation_mix.component_coverage,[partial]);assert.equal(summary.generation_mix.component_coverage_summary.complete_rows_omitted,18);
  assert.equal(summary.generation_mix.observed_gwh,210.9);assert.deepEqual(summary.generation_mix.by_fuel,full.generation_mix.by_fuel);
  assert.ok(JSON.stringify(summary).length<before.length*0.5,"representative component-heavy fixture should shrink by >50%");
  const issue={duplicate_rows:1};assert.equal(projectDetail("electricity_grid",{imbalance_observation_integrity:issue}).imbalance_observation_integrity,issue);
  const err={error:"upstream unavailable"};assert.equal(projectDetail("electricity_grid",err),err);
  const card={card:{columns:[{name:"power",type:"string",unit:"V",multi_value:{separator:";"},min:230,max:1000}],facts:[{text:"publisher evidence"}]},licence:{label:"CC BY"},analysis:{download:"https://example.org/data.csv",duckdb:"SELECT *"}};
  const c=projectDetail("get_dataset",card);assert.equal(c.card.columns[0].unit,"V");assert.equal(c.card.columns[0].max,undefined);
  assert.deepEqual(c.card.facts,card.card.facts);assert.equal(c.analysis.download,card.analysis.download);assert.equal(c.analysis.duckdb,undefined);
  const q={query:"population"};
  const old=await mcpCall(env)("search_datasets",q),explicit=await mcpCall(previewEnv)("search_datasets",{...q,detail:"full"});
  assert.deepEqual(explicit,old);
  const compact=await mcpCall(previewEnv)("search_datasets",q);
  assert.equal(compact.structuredContent.detail,"summary");
  assert.deepEqual(compact.structuredContent.results,old.structuredContent.results);
  assert.equal((await mcpCall(previewEnv)("search_datasets",{...q,detail:"invalid"})).isError,true);
}

{ // Explicit compact endpoint; legacy clients receive identical tool metadata and full answers.
  const call=async(profile,method,params)=>(await (await worker.fetch(new Request("https://desk.example/mcp"+(profile?"?profile="+profile:""),{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({jsonrpc:"2.0",id:1,method,params})}),env)).json()).result;
  const legacy=await call(null,"tools/list",{}),compact=await call("compact","tools/list",{});
  assert.equal(legacy.tools.length,25);assert.equal(compact.tools.length,25);
  assert.equal(legacy.tools.find(t=>t.name==="electricity_grid").inputSchema.properties.detail,undefined);
  assert.equal(compact.tools.find(t=>t.name==="electricity_grid").inputSchema.properties.detail.default,"summary");
  const args={name:"get_dataset",arguments:{id:"national:1"}};
  const full=await call(null,"tools/call",args),short=await call("compact","tools/call",args);
  assert.equal(short.structuredContent.detail,"summary");
  assert.deepEqual(await call("compact","tools/call",{...args,arguments:{...args.arguments,detail:"full"}}),full);
  assert.deepEqual(await call("unknown","tools/call",args),full);
  const {projectDetail}=await import("../lib/response-detail.mjs");
  const partial={rolling_12_months:{complete:false},last_13_months:[{month:"2026-01",on_time_pct:90}]};
  assert.deepEqual(projectDetail("train_punctuality",partial).last_13_months,partial.last_13_months);
}
