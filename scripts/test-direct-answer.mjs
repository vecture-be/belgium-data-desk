// The figure above the website's search results: only for a selection the search itself completed.
import assert from "node:assert/strict";
import fs from "node:fs";
import { answerSelection, handleDirectAnswer } from "../direct-answer.mjs";

const pick=t=>answerSelection({related_tool:t});
assert.deepEqual(pick({name:"real_estate_prices",why:"x",places:["ghent"],year:2025,type:"house",verified_observation:{}}),{name:"real_estate_prices",args:{places:["ghent"],type:"house",year:2025}});
assert.deepEqual(pick({name:"belgian_statistics",topic:"prices"}),{name:"belgian_statistics",args:{topic:"prices"}});
assert.deepEqual(pick({name:"belgian_statistics",topic:"population",places:["Leuven"],year:2020}).args,{topic:"population",places:["Leuven"],year:2020});
// a pointer without a place or topic, or another tool, is no answer
for(const t of [{name:"belgian_statistics",why:"x"},{name:"belgian_statistics",topic:"population"},{name:"belgian_statistics",places:["Gent"]},{name:"real_estate_prices",places:[]},{name:"weather",places:["Gent"]},{name:"constructor",places:["Gent"]},undefined])assert.equal(pick(t),null);
assert.equal(answerSelection(null),null);

const env={ASSETS:{fetch:async()=>new Response("",{status:404})}},dov={fetchImpl:async()=>{throw new Error("no network in tests")}};
const ask=(q,e=env,init)=>handleDirectAnswer(new Request("https://x.example/api/answer"+q,init),e,{dov});
assert.equal((await ask("?q=x",env,{method:"POST"})).status,405);assert.equal((await ask("")).status,400);
let key;assert.equal((await ask("?q=x",{...env,ADDRESS_RATE_LIMITER:{limit:async k=>(key=k.key,{success:false})}})).status,429);assert.match(key,/^answer:/);
// with the built index: the figure and its source for an exact question, nothing for a general one
if(fs.existsSync(new URL("../public/mcp/manifest.json",import.meta.url))&&JSON.parse(fs.readFileSync(new URL("../public/mcp/manifest.json",import.meta.url),"utf8")).records>1000){
  const files={ASSETS:{fetch:async r=>{const f=new URL("../public"+decodeURIComponent(new URL(r.url||r).pathname),import.meta.url);return fs.existsSync(f)?new Response(fs.readFileSync(f)):new Response("",{status:404})}}},answer=async q=>(await(await ask("?q="+encodeURIComponent(q),files)).json()).answer;
  const a=await answer("median house price Ghent");assert.match(a.facts[0],/Gent.*median sale price in 20\d\d.*€/);assert.match(a.source.url,/^https:\/\/statbel/);assert.match(a.source.licence,/CC BY/);
  assert.match((await answer("population of Ghent")).facts[0],/Gent.*inhabitants/);
  const g=await answer("gdp Flanders 2023");assert.match(g.facts[0],/GDP/);assert.ok(g.source.name&&/^https:/.test(g.source.url));
  for(const q of ["soil map","house prices","bevolking"])assert.equal(await answer(q),null,q);
}
console.log("direct answer tests passed");
