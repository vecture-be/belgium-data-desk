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
assert.equal(unavailable(by("flood"),"Vlaams Gewest"),null);assert.match(unavailable(by("flood"),"Waals Gewest"),/Flanders/);assert.match(unavailable(by("zoning"),"Brussels Hoofdstedelijk Gewest"),/Flanders/);
assert.equal(unavailable(by("water"),"Brussels Hoofdstedelijk Gewest"),null);assert.ok(unavailable(by("water"),"Waals Gewest"));assert.equal(unavailable(by("air"),"Waals Gewest"),null);
assert.match(reportText("T",[{name:"Air",data:{...c}},{name:"Flood",data:{off:"No"}}],"2026-12-22"),/Air\n- NO2 20[\s\S]*did not answer in full\.\nSource: C\n\nFlood\n- No/);
// the page never puts source text into the page as markup
assert.doesNotMatch(fs.readFileSync(new URL("../public/address/address-v1.mjs",import.meta.url),"utf8"),/innerHTML|insertAdjacentHTML/);
JSON.parse(fs.readFileSync(new URL("../public/.well-known/glama.json",import.meta.url),"utf8"));
console.log("address check tests passed");
