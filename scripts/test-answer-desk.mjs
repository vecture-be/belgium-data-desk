// Heavy answers go to a Durable Object; every failure there is answered by the Worker itself.
import assert from "node:assert/strict";
import worker, { AnswerDesk } from "../worker.mjs";
import { ANSWER_DESKS, answerAtDesk, heavyCall } from "../lib/answer-desk.mjs";
const assets={fetch:async()=>new Response("page",{status:404})};
const names=[],hints=[];
const env={ASSETS:assets,PUBLIC_ORIGIN:"https://example.test"};
env.ANSWER_DESK={idFromName:n=>n,get:(n,o)=>{names.push(n);hints.push(o?.locationHint);return{fetch:r=>new AnswerDesk({waitUntil(){}},env).fetch(r)}}};
const rpc=(method,params)=>new Request("https://example.test/mcp",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({jsonrpc:"2.0",id:7,method,params})});
const call=()=>rpc("tools/call",{name:"catalogue_overview",arguments:{}});
{ // a tool call and the site API run at a desk
  const r=await worker.fetch(call(),env,{});assert.equal(r.headers.get("x-bdd-ran-in"),"desk");assert.equal((await r.json()).id,7);
  assert.equal((await worker.fetch(new Request("https://example.test/api/search?q=water"),env,{})).headers.get("x-bdd-ran-in"),"desk");
  assert.equal(names.length,2);assert.ok(hints.every(h=>h==="weur"));
}
{ // cheap requests and pages do not
  names.length=0;
  for(const r of [rpc("initialize",{}),rpc("tools/list"),rpc("ping"),new Request("https://example.test/mcp"),new Request("https://example.test/mcp",{method:"OPTIONS"}),new Request("https://example.test/")])assert.equal((await worker.fetch(r,env,{})).headers.get("x-bdd-ran-in"),null);
  assert.equal(names.length,0);
}
{ // an object that throws, for instance when the daily allowance is used up: the Worker answers, with the same body
  const warn=console.warn;let logged="";console.warn=(...a)=>{logged=a.join(" ")};
  const down={...env,ANSWER_DESK:{idFromName:n=>n,get:()=>({fetch:async r=>{await r.text();throw new Error("Exceeded allowed duration in Durable Objects free tier.")}})}};
  const r=await worker.fetch(call(),down,{});console.warn=warn;
  assert.equal(r.status,200);assert.equal(r.headers.get("x-bdd-ran-in"),null);assert.equal((await r.json()).id,7);assert.match(logged,/fallback/);assert.doesNotMatch(logged,/catalogue_overview/);
}
{ // no binding: as before
  const {ANSWER_DESK,...bare}=env;assert.equal((await (await worker.fetch(call(),bare,{})).json()).id,7);
}
{ // the pool is bounded, a report is never tried twice, an oversized body is refused by the Worker
  const seen=new Set();for(const x of [0,.3,.6,.9999])await answerAtDesk(call(),{ANSWER_DESK:{idFromName:n=>{seen.add(n);return n},get:()=>({fetch:async()=>new Response("")})}},()=>assert.fail("not here"),{pick:()=>x});
  assert.equal(seen.size,ANSWER_DESKS);
  assert.equal(heavyCall('{"method":"tools/call","params":{"name":"report_data_issue"}}'),false);assert.equal(heavyCall('{"method":"tools/call","params":{"name":"send_feedback"}}'),false);assert.equal(heavyCall('"tools/call"'+"x".repeat(17000)),false);
}
console.log("Answer desk: tests passed.");
