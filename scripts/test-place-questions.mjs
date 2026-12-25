// Live and ranking questions that name a place, previews of reviewed records through the publisher's own record, and archive pointers that must stay away.
import assert from "node:assert/strict";
import fs from "node:fs";
import { placeRoute } from "../place-question.mjs";
import { PREVIEW_SOURCE_IDS, previewSource } from "../preview-source.mjs";
import { previewDataset, searchDatasets } from "../mcp-server.mjs";
import { answerSelection } from "../direct-answer.mjs";
import { layerOf } from "../public/layer-source-v1.mjs";

const PUB=new URL("../public",import.meta.url),reader={origin:"https://data.vecture.be",json:async p=>{const f=new URL(PUB.href+p);return fs.existsSync(f)?JSON.parse(fs.readFileSync(f,"utf8")):null}};
const route=async q=>{const r=await placeRoute(q,reader);return r?[r.name,r.address??r.station??(r.rank_by?[r.rank_by,r.within,r.order].join(","):"")].join(" ").trim():null};
const YES={
  "weer morgen Brugge":"weather brugge","weather Brussels":"weather brussels","Weather in De Haan tomorrow?":"weather de haan","météo Liège demain":"weather liege","weather Belgium":"weather","weather Flanders":"weather",
  "luchtkwaliteit Antwerpen":"air_quality antwerpen","fijnstof in Gent":"air_quality gent","qualité de l'air Liège":"air_quality liege","air quality in Ghent now":"air_quality ghent",
  "vertraging trein Gent":"train_punctuality gent","retards de train Bruxelles":"train_punctuality bruxelles","train delays Leuven":"train_punctuality leuven","treinvertragingen":"train_punctuality",
  "What is the richest municipality in Belgium?":"belgian_statistics income_per_inhabitant,belgium,highest","armste gemeente van Vlaanderen":"belgian_statistics income_per_inhabitant,vlaanderen,lowest",
  "commune la plus riche de Wallonie":"belgian_statistics income_per_inhabitant,wallonie,highest","most populous municipality in Hainaut":"belgian_statistics population,hainaut,highest"
};
for(const [q,want] of Object.entries(YES))assert.equal(await route(q),want,q);
// anything more specific stays a search for datasets
for(const q of ["weather stations Gent","weather radar","temperature of the North Sea","air quality measurements CSV Gent","train delays freight Leuven","richest municipality in Gent","richest families in Belgium","weather Atlantis","weather Gent Brugge","constructor",""])assert.equal(await route(q),null,q);

// every stand-in exists, is readable, and the reviewed record really has nothing of its own; map layers sit on hosts the server may ask
for(const id of PREVIEW_SOURCE_IDS){
  const s=previewSource(id);assert.ok(s.record||layerOf(s.file),id);assert.notEqual(s.record,id);
  if(s.record)assert.equal(previewSource(s.record),null,id);
}
assert.equal(previewSource("constructor"),null);

// with the built index: what a search answers and what a preview opens
const M=new URL("../public/mcp/manifest.json",import.meta.url);
if(fs.existsSync(M)&&JSON.parse(fs.readFileSync(M,"utf8")).records>1000){
  const search=async q=>searchDatasets(reader,{query:q,limit:5}),tool=async q=>(await search(q)).related_tool?.name??null;
  assert.deepEqual((({name,address})=>({name,address}))((await search("luchtkwaliteit Antwerpen")).related_tool),{name:"air_quality",address:"antwerpen"});
  for(const q of ["gasverbruik per gemeente","prison population","milk price"])assert.equal(await tool(q),null,q);
  assert.equal(await tool("melkophaling 1980"),"historical_statistics");assert.equal(await tool("nuclear production"),"electricity_grid");assert.equal(await tool("population"),"belgian_statistics");
  assert.deepEqual(answerSelection(await search("richest municipality in Belgium")),{name:"belgian_statistics",args:{rank_by:"income_per_inhabitant",within:"belgium",order:"highest"}});
  const asked=[],csv="CD_REFNIS|TOTAL\n11001|15\n11002|16\n";
  const file=async(id,max)=>{asked.push(id);return{bytes:new TextEncoder().encode(csv),totalBytes:csv.length,truncated:false}};
  file.layer=async(layer,n)=>{asked.push(layer.layer);return{text:JSON.stringify({type:"FeatureCollection",features:[{type:"Feature",geometry:{type:"Point",coordinates:[4,51]},properties:{status:"open"}}],numberMatched:9})}};
  const road=await previewDataset(reader,{id:"curated:wegenregister-ogc",rows:1},file);
  assert.equal(road.id,"curated:wegenregister-ogc");assert.equal(road.error,undefined);assert.equal(road.features_in_layer,9);assert.match(road.preview_source_note,/map service/);
  const load=await previewDataset(reader,{id:"curated:elia-ods001",rows:1},file);
  assert.equal(load.id,"curated:elia-ods001");assert.equal(load.previewed_record,"harvest:elia:ods001");assert.equal(load.error,undefined);assert.match(load.preview_source_note,/harvest:elia:ods001/);
  for(const id of ["curated:elia-ods087","national:https://opendata.elia.be/explore/dataset/ods087/"]){const n=asked.length,p=await previewDataset(reader,{id},file);assert.match(p.error,/discontinued.*harvest:elia:ods210/);assert.equal(asked.length,n)}
}
console.log("place question and preview source tests passed");
