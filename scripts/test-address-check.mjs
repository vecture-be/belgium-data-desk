import assert from "node:assert/strict";
import fs from "node:fs";
import { card, handleAddressCheck, TOPICS } from "../address-check.mjs";
import { CARDS, reportText, unavailable } from "../public/address/address-v1.mjs";
import { liveTool } from "../tools/index.mjs";

const post=(body,headers={"content-type":"application/json"})=>new Request("https://x.example/api/address",{method:"POST",headers,body:typeof body==="string"?body:JSON.stringify(body)});
let upstream=0;const points=[],env={MCP_USAGE:{writeDataPoint:p=>points.push(p)}},dov={fetchImpl:async()=>{upstream++;return new Response("down",{status:503})}};
const ask=async(req,e=env)=>{const r=await handleAddressCheck(req,e,{dov});return{status:r.status,headers:r.headers,...await r.json()}};

// every card has a tool, every tool exists
assert.deepEqual(CARDS.map(c=>c.topic).sort(),Object.keys(TOPICS).sort());
for(const t of Object.values(TOPICS))assert.ok(liveTool(t),t);
// refused before anything is asked upstream
assert.equal((await ask(new Request("https://x.example/api/address"))).status,405);
assert.equal((await ask(post({topic:"flood",address:"a"},{"content-type":"text/plain"}))).status,415);
assert.equal((await ask(post("{"))).status,400);assert.equal((await ask(post("null"))).status,400);
assert.equal((await ask(post({topic:"toString",address:"a"}))).status,400);
assert.equal((await ask(post({topic:"flood"}))).status,400);
assert.equal((await ask(post({topic:"prices",nis_code:"../x"}))).status,400);
assert.equal((await ask(post({topic:"flood",address:"x".repeat(3000)}))).status,413);
const no={...env,ADDRESS_RATE_LIMITER:{limit:async()=>({success:false})}};
assert.equal((await ask(post({topic:"flood",address:"Kerkstraat 1, 9000 Gent"}),no)).status,429);
assert.equal(upstream,0);assert.equal(points.length,0);
// a source that is down gives an error card, and usage never holds the address
const down=await ask(post({topic:"flood",address:"Kerkstraat 1, 9000 Gent"}));
assert.equal(down.status,200);assert.ok(down.error);assert.ok(upstream>0);
assert.equal(down.headers.get("access-control-allow-origin"),null);assert.equal(down.headers.get("cache-control"),"no-store");
assert.equal(points.at(-1).blobs[0],"site/address");assert.doesNotMatch(JSON.stringify(points),/Kerkstraat|Gent/);
// caveats survive, an incomplete answer says so
const c=card({key_facts:["Black carbon: withheld","NO2 20"],additional_facts:["more"],complete:false,provenance:{source:"S",citation:"C",url:"javascript:alert(1)",services:"https://s.example/"}});
assert.deepEqual(c.facts,["NO2 20","more","Black carbon: withheld"]);assert.equal(c.complete,false);assert.equal(c.source.url,"https://s.example/");
// regions
const by=t=>CARDS.find(x=>x.topic===t);
assert.equal(unavailable(by("flood"),"Vlaams Gewest"),null);assert.match(unavailable(by("flood"),"Waals Gewest"),/Flanders/);assert.equal(unavailable(by("zoning"),"Brussels Hoofdstedelijk Gewest"),null);assert.match(unavailable(by("soil"),"Brussels Hoofdstedelijk Gewest"),/Flanders/);
assert.equal(unavailable(by("water"),"Brussels Hoofdstedelijk Gewest"),null);assert.ok(unavailable(by("water"),"Waals Gewest"));assert.equal(unavailable(by("air"),"Waals Gewest"),null);
assert.match(reportText("T",[{name:"Air",data:{...c}},{name:"Flood",data:{off:"No"}}],"2026-12-22"),/Air\n- NO2 20[\s\S]*did not answer in full\.\nSource: C\n\nFlood\n- No/);
// Brussels: its own registers, only inside the region, and a silent source is never a "no"
{
  const {ZONES,worstHazard}=await import("../brussels.mjs");
  const at={topic:"flood",latitude:50.8242,longitude:4.3554,nis_code:"21013"};
  const run=async(topic,answer)=>{
    const seen=[],fetchImpl=async u=>{const q=new URL(u).searchParams,layer=q.get("typeNames")||q.get("typeName"),near=/buffer|DWITHIN/.test(q.get("exp_filter")||q.get("cql_filter"));seen.push(layer);
      const f=/Regional_boundary/.test(layer)?answer.outside?[]:[{ID:1}]:answer[layer.split(":").pop()+(near?"@":"")]??[];
      return f==="down"?new Response("<ServiceExceptionReport/>",{status:200}):new Response(JSON.stringify({type:"FeatureCollection",features:f.map(properties=>({properties}))}))};
    const r=await handleAddressCheck(post({...at,topic}),env,{dov:{fetchImpl}});return{...await r.json(),seen};
  };
  let r=await run("flood",{"flood_hazardmap_combined_2025@":[{class:"T1000"},{class:"T100"}],"flood_hazardmap_pluvial_2025@":[{class:"T100"}]});
  assert.match(r.facts[0],/not in a flood hazard zone/);assert.match(r.facts[1],/Within 25 m.*medium flood hazard zone \(about once in 100 years/);assert.match(r.facts[2],/heavy rain/);assert.equal(r.complete,true);
  r=await run("flood",{flood_hazardmap_combined_2025:[{class:"T25"}],"flood_hazardmap_combined_2025@":[{class:"T25"}]});assert.match(r.facts[0],/in a high flood hazard zone/);assert.ok(!r.facts.some(f=>/Within 25 m/.test(f)));
  r=await run("flood",{flood_hazardmap_combined_2025:"down"});assert.match(r.error,/nothing can be said/);assert.equal(r.facts,undefined);
  assert.equal(worstHazard([{class:"T7"}])[1],"unclassified");assert.equal(worstHazard([]),null);
  r=await run("zoning",{outside:true});assert.match(r.error,/outside the Brussels/);assert.equal(r.seen.length,1);
  const home={AFFECTATION:"AfZHabitat",NAME_FR:"zones d'habitation",NAME_NL:"typisch woongebieden",URL_P_FR:"https://perspective.brussels/x"};
  r=await run("zoning",{A10_AF_AFFECT:[home]});assert.match(r.facts[0],/typical residential area \(zones d'habitation/);assert.equal(r.source.url,"https://perspective.brussels/x");
  r=await run("zoning",{"A10_AF_AFFECT@":[home,home]});assert.match(r.facts[0],/usually on a street.*typical residential/);
  assert.equal(Object.keys(ZONES).length,21);
  r=await run("heritage",{Heritage:[{ID_DOSSIER:1,BENAMING_FR:"Maison A",TYPE_VRIJWARING_FR:"Classement AG2",DATUM_AG2:"1963-10-16"}],Protection_area:[{ID_DOSSIER:1,BENAMING_FR:"Maison A"},{ID_DOSSIER:2,BENAMING_FR:"Maison B"}]});
  assert.match(r.facts[0],/protected heritage at this point: 'Maison A' \(decision of 1963-10-16/);assert.match(r.facts[1],/'Maison B'/);assert.doesNotMatch(r.facts[1],/Maison A/);
  r=await run("heritage",{Heritage:[{BENAMING_FR:"C",TYPE_VRIJWARING_FR:"Classement AG1"}],Protection_area:"down"});assert.match(r.facts[0],/procedure has been opened for 'C'/);assert.equal(r.complete,false);
  assert.equal(points.at(-1).blobs[1],"brussels_heritage");
}
// the page never puts source text into the page as markup
assert.doesNotMatch(fs.readFileSync(new URL("../public/address/address-v1.mjs",import.meta.url),"utf8"),/innerHTML|insertAdjacentHTML/);
JSON.parse(fs.readFileSync(new URL("../public/.well-known/glama.json",import.meta.url),"utf8"));
console.log("address check tests passed");
