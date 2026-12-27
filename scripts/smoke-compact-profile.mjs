// Production compact profile verification; no extra live upstream requests.
// Compare the exact same immutable catalogue record over both endpoints.
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import {createHmac} from "node:crypto";
import {callExpectedDeployment} from "./smoke-retry.mjs";
const origin=process.argv[2]||"https://data.vecture.be",expected=process.env.BDD_EXPECTED_DEPLOYMENT||"",token=process.env.BDD_TEST_TOKEN||"";
async function rpc(profile,method,params){
  const u=new URL("/mcp",origin);if(profile)u.searchParams.set("profile",profile);
  const x=await callExpectedDeployment(async()=>{
    const body=JSON.stringify({jsonrpc:"2.0",id:1,method,params}),timestamp=String(Math.floor(Date.now()/1000));
    const proof=token?{"x-bdd-test-timestamp":timestamp,"x-bdd-test-signature":createHmac("sha256",token).update(timestamp+"\n"+body).digest("hex")}:{};
    const res=await fetch(u,{method:"POST",headers:{"content-type":"application/json",accept:"application/json, text/event-stream",...proof},body,signal:AbortSignal.timeout(20000),redirect:"error"});
    return {revision:res.headers.get("x-bdd-deployment-revision"),status:res.status,body:await res.text()};
  },expected);
  assert.equal(x.status,200);const j=JSON.parse(x.body);assert.ok(j.result&&!j.error,JSON.stringify(j.error));return {result:j.result,bytes:Buffer.byteLength(x.body)};
}
const legacy=(await rpc(null,"tools/list",{})).result.tools,compact=(await rpc("compact","tools/list",{})).result.tools;
assert.deepEqual(legacy.map(t=>t.name),compact.map(t=>t.name));assert.equal(legacy.length,JSON.parse(readFileSync(new URL("../mcp-public-contract.lock.json",import.meta.url),"utf8")).count);
const supported=["electricity_grid","get_dataset","train_punctuality","search_datasets","catalogue_overview","preview_dataset"];
for(const n of supported){assert.equal(legacy.find(t=>t.name===n).inputSchema.properties.detail,undefined);assert.deepEqual(compact.find(t=>t.name===n).inputSchema.properties.detail.enum,["summary","full"])}
const args={id:"harvest:brussels-open-data:bornes-de-recharge-pour-voitures-electriques-rbc"},call=(profile,arguments_)=>rpc(profile,"tools/call",{name:"get_dataset",arguments:arguments_});
const a=await call(null,args),b=await call("compact",args),c=await call("compact",{...args,detail:"full"});
assert.equal(a.result.isError,false);assert.equal(b.result.isError,false);assert.deepEqual(c.result,a.result);
const x=a.result.structuredContent,y=b.result.structuredContent;
assert.equal(y.detail,"summary");assert.deepEqual(y.licence,x.licence);assert.deepEqual(y.card.facts,x.card.facts);assert.deepEqual(y.source_links,x.source_links);
assert.deepEqual(y.card.columns.find(c=>c.name==="power")?.unit_evidence,x.card.columns.find(c=>c.name==="power")?.unit_evidence);
assert.ok(y.detail_omitted.length>0);assert.ok(b.bytes<a.bytes);
console.log(JSON.stringify({profile:"compact",dataset:args.id,legacy_bytes:a.bytes,summary_bytes:b.bytes,full_bytes:c.bytes,reduction_pct:Math.round((1-b.bytes/a.bytes)*100),legacy_contract_unchanged:true,full_equivalent:true}));
