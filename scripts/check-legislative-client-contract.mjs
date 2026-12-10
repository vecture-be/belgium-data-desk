#!/usr/bin/env node
// Research release gate. No production mutation, credentials, or legislative tool calls.
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {readFileSync} from "node:fs";
import {performance} from "node:perf_hooks";
import {pathToFileURL} from "node:url";
import {manifest,digest,compareTools,sourceToolsList} from "./mcp-contract-drift.mjs";
import {handleMcp,MCP_VERSION} from "../mcp-server.mjs";

const readJson = path => JSON.parse(readFileSync(new URL(path,import.meta.url),"utf8"));
const lock = readJson("../mcp-public-contract.lock.json");
const listing = readJson("../server.json");
const sha = bytes => createHash("sha256").update(bytes).digest("hex");
const PROTOCOLS = ["2025-06-18","2025-03-26","2024-11-05"];
const MAX_BYTES = 1024*1024;
const MAX_MS = 15000;

export function verifyFrozenSource(tools, registry=listing, frozen=lock, version=MCP_VERSION) {
  const declarations=manifest(tools);
  assert.equal(declarations.length,frozen.count,"frozen tool count");
  assert.deepEqual(declarations.map(t=>t.name).sort(),[...frozen.names].sort(),"frozen tool names");
  assert.equal(digest(declarations),frozen.sha256,"frozen declaration digest");
  assert.equal(registry.name,frozen.server_name,"registry identity");
  assert.deepEqual(registry.remotes,[{type:"streamable-http",url:frozen.endpoint}],"registry endpoint/transport/auth");
  assert.equal(registry.version,frozen.baseline_version,"registry source version");
  assert.equal(version,frozen.baseline_version,"runtime source version");
  return {count:declarations.length,sha256:digest(declarations),version,endpoint:frozen.endpoint};
}

// Read actual bytes under a hard cap, not response.text() followed by a size check.
async function boundedBody(response) {
  const length=response.headers.get("content-length");
  if(length!==null && Number(length)>MAX_BYTES) {
    await response.body?.cancel();
    throw new Error("declared response exceeds byte budget");
  }
  if(!response.body)return new Uint8Array();
  const reader=response.body.getReader(), chunks=[];
  let size=0;
  try {
    while(true) {
      const {done,value}=await reader.read();
      if(done)break;
      size+=value.byteLength;
      if(size>MAX_BYTES)throw new Error("streamed response exceeds byte budget");
      chunks.push(value);
    }
    const body=new Uint8Array(size);
    let offset=0;
    for(const chunk of chunks){body.set(chunk,offset);offset+=chunk.byteLength;}
    return body;
  }finally{await reader.cancel();reader.releaseLock();}
}
function parseRpc(raw,contentType,id) {
  const body=new TextDecoder("utf-8",{fatal:true}).decode(raw);
  let messages;
  if(contentType.includes("text/event-stream")) {
    // A data event may span several data lines; comments/heartbeats are ignored.
    messages=body.split(/\r?\n\r?\n/).flatMap(event=>{
      const data=event.split(/\r?\n/).filter(line=>line.startsWith("data:")).map(line=>line.slice(5).replace(/^ /,"")).join("\n");
      return data?[JSON.parse(data)]:[];
    });
  }else if(contentType.includes("application/json"))messages=[JSON.parse(body)];
  else throw new Error("unexpected RPC media type");
  const matches=messages.filter(m=>m?.id===id);
  assert.equal(matches.length,1,"exactly one matching RPC response");
  const msg=matches[0];
  assert.equal(msg.jsonrpc,"2.0","JSON-RPC version");
  assert.ok(!msg.error && msg.result && typeof msg.result==="object","RPC result required");
  return msg.result;
}

function clientTransport(protocol,fetchImpl) {
  assert.ok(PROTOCOLS.includes(protocol),"unsupported test protocol");
  let session=null,seq=0,negotiated=protocol;
  const observations=[];
  async function rpc(method,params={},notification=false) {
    const id=++seq,started=performance.now();
    const headers={"content-type":"application/json",accept:"application/json, text/event-stream"};
    if(method!=="initialize")headers["mcp-protocol-version"]=negotiated;
    if(session)headers["mcp-session-id"]=session;
    const request={jsonrpc:"2.0",method,params,...(notification?{}:{id})};
    const response=await fetchImpl(lock.endpoint,{method:"POST",headers,redirect:"error",signal:AbortSignal.timeout(MAX_MS),body:JSON.stringify(request)});
    if(response.status===401||response.status===403){await response.body?.cancel();throw new Error("anonymous access denied HTTP "+response.status);}
    if(!response.ok){await response.body?.cancel();throw new Error(method+" HTTP "+response.status);}
    const raw=await boundedBody(response);
    const ms=Math.round(performance.now()-started);
    assert.ok(ms<=MAX_MS,"request latency budget exceeded");
    const revision=response.headers.get("x-bdd-deployment-revision")||null;
    const returnedSession=response.headers.get("mcp-session-id");
    if(returnedSession){assert.ok(!session||session===returnedSession,"session changed");session=returnedSession;}
    const evidence={method,...(method==="tools/call"?{tool:params.name}:{}),status:response.status,bytes:raw.byteLength,ms,sha256:sha(raw),revision};
    observations.push(evidence);
    if(notification){assert.equal(response.status,202,"initialized notification status");assert.equal(raw.byteLength,0,"notification body");return;}
    assert.equal(response.status,200,"RPC status");
    return parseRpc(raw,response.headers.get("content-type")||"",id);
  }
  async function initialize(){
    const init=await rpc("initialize",{protocolVersion:protocol,capabilities:{},clientInfo:{name:"bdd-legislative-contract",version:"1"}});
  assert.equal(init.protocolVersion,protocol,"existing protocol negotiation");
  negotiated=init.protocolVersion;
  assert.equal(init.serverInfo?.name,"belgium-open-data","server runtime identity");
  assert.equal(init.serverInfo?.version,lock.baseline_version,"deployed runtime version");
  assert.equal(init.capabilities?.tools?.listChanged,false,"existing discovery behavior");
    await rpc("notifications/initialized",{},true);
    return init;
  }
  function summary(){
    const revisions=[...new Set(observations.map(o=>o.revision).filter(Boolean))];
    assert.ok(revisions.length<=1,"deployment changed during client lifecycle");
    return {sessionIssued:session!==null,revision:revisions[0]??null,observations};
  }
  return {initialize,rpc,summary};
}

export async function inspectClient(protocol,fetchImpl=fetch) {
  const client=clientTransport(protocol,fetchImpl);
  const init=await client.initialize();
  const result=await client.rpc("tools/list");
  assert.ok(result.nextCursor==null,"unexpected pagination; completeness not established");
  const tools=manifest(result.tools);
  assert.equal(tools.length,lock.count,"deployed tool count");
  assert.equal(digest(tools),lock.sha256,"deployed declarations drift");
  const summary=client.summary();
  assert.equal(summary.sessionIssued,false,"existing stateless transport");
  return {protocol,version:init.serverInfo.version,count:tools.length,sha256:digest(tools),...summary,tools};
}

function parseAnswer(result) {
  assert.ok(!result?.isError,"tool returned isError");
  const value=result?.structuredContent??JSON.parse(result?.content?.[0]?.text??"null");
  assert.ok(value&&typeof value==="object"&&!value.error,"tool answer missing or errored");
  return value;
}
// Reuse the repository's full all-tool smoke for behavioral breadth. This gate intentionally
// issues just two small, non-personal, read-only calls through an initialized client.
export async function probeBehavior(fetchImpl=fetch) {
  const client=clientTransport(PROTOCOLS[0],fetchImpl);
  await client.initialize();
  const call=client.rpc;
  const overview=parseAnswer(await call("tools/call",{name:"catalogue_overview",arguments:{}}));
  assert.ok(Number.isInteger(overview.records)&&overview.records>0,"catalogue count");
  const search=parseAnswer(await call("tools/call",{name:"search_datasets",arguments:{query:"bevolking per gemeente",limit:1}}));
  assert.equal(search.results?.length,1,"bounded search result");
  assert.equal(search.results[0].publisher,"Statbel","authoritative population result");
  assert.equal(search.results[0].authoritative_source,true);
  const summary=client.summary();
  assert.equal(summary.sessionIssued,false,"existing stateless transport");
  return {...summary,records:overview.records,populationId:search.results[0].id};
}

// Existing stateless clients historically issue tools/list without a session handshake.
export async function inspectStateless(fetchImpl=fetch) {
  const client=clientTransport(PROTOCOLS[0],fetchImpl);
  const result=await client.rpc("tools/list");
  assert.ok(result.nextCursor==null,"unexpected pagination");
  const tools=manifest(result.tools);
  assert.equal(tools.length,lock.count);
  assert.equal(digest(tools),lock.sha256,"stateless declarations drift");
  const summary=client.summary();
  assert.equal(summary.sessionIssued,false,"existing stateless transport");
  return {count:tools.length,sha256:digest(tools),...summary};
}

// Historical evidence remains explicitly historical. Verify its internal completeness
// against the freeze; it cannot substitute for a fresh deployed observation.
export function checkHistoricalEvidence(evidence,frozen=lock) {
  const d=evidence.deployment,c=evidence.current_connector;
  assert.equal(d.conclusion,"success");
  assert.equal(d.smoke,"all passed");
  assert.equal(d.source_count,frozen.count);
  assert.equal(d.deployed_count,frozen.count);
  assert.equal(d.canonical_tools_sha256,frozen.sha256);
  assert.equal(d.source_version,frozen.baseline_version);
  assert.equal(d.deployed_version,frozen.baseline_version);
  assert.equal(d.raw_body_sha256,null,"historical canonical hash is not a raw body hash");
  assert.deepEqual(d.individual_logged_calls.map(x=>x.tool).sort(),[...frozen.names].sort());
  assert.ok(d.individual_logged_calls.every(x=>Number.isInteger(x.elapsed_ms)&&x.elapsed_ms>=0&&Number.isInteger(x.answer_characters)&&x.answer_characters>0));
  assert.deepEqual([...c.available_tool_names].sort(),[...frozen.names].sort());
  assert.equal(c.authoritative_source,true);
  return {observedAt:d.checked_at,run:d.run,callCount:d.individual_logged_calls.length,
    minElapsedMs:Math.min(...d.individual_logged_calls.map(x=>x.elapsed_ms)),
    maxElapsedMs:Math.max(...d.individual_logged_calls.map(x=>x.elapsed_ms)),
    maxAnswerCharacters:Math.max(...d.individual_logged_calls.map(x=>x.answer_characters)),
    rawBody:"not_observed",marketplace:"not_verified"};
}

async function selfTest(source) {
  const makeFetch=(modify=(x)=>x)=>async(url,options)=>{
    assert.equal(url,lock.endpoint);
    assert.equal(options.redirect,"error");
    assert.ok(!options.headers.authorization);
    const req=JSON.parse(options.body);
    let result;
    if(req.method==="initialize")result={protocolVersion:req.params.protocolVersion,serverInfo:{name:"belgium-open-data",version:lock.baseline_version},capabilities:{tools:{listChanged:false}}};
    else if(req.method==="notifications/initialized")return new Response(null,{status:202});
    else if(req.method==="tools/list")result={tools:source};
    else if(req.params.name==="catalogue_overview")result={structuredContent:{records:1}};
    else result={structuredContent:{results:[{publisher:"Statbel",authoritative_source:true,id:"fixture"}]}};
    return modify(Response.json({jsonrpc:"2.0",id:req.id,result}),req,result);
  };
  const local=(url,options)=>handleMcp(new Request(url,options),{},{});
  for(const protocol of PROTOCOLS){
    assert.equal((await inspectClient(protocol,makeFetch())).count,24);
    assert.ok(compareTools(source,(await inspectClient(protocol,local)).tools).equal,"actual local server lifecycle");
  }
  assert.equal((await inspectStateless(local)).count,24);
  assert.equal((await probeBehavior(makeFetch())).records,1);
  assert.throws(()=>verifyFrozenSource(source.slice(1)),/count/);
  assert.throws(()=>verifyFrozenSource(source,{...listing,version:"0.0.0"}),/version/);
  await assert.rejects(inspectClient(PROTOCOLS[0],makeFetch((res,req,result)=>req.method==="tools/list"?Response.json({jsonrpc:"2.0",id:req.id,result:{tools:source.slice(1)}}):res)),/count/);
  await assert.rejects(inspectClient(PROTOCOLS[0],async()=>new Response(null,{status:401})),/anonymous access denied/);
  await assert.rejects(inspectClient(PROTOCOLS[0],async()=>new Response(new Uint8Array(MAX_BYTES+1),{headers:{"content-type":"application/json"}})),/byte budget/);
  await assert.rejects(inspectClient(PROTOCOLS[0],makeFetch((res,req,result)=>req.method==="tools/list"?Response.json({jsonrpc:"2.0",id:req.id,result:{tools:source,nextCursor:"more"}}):res)),/pagination/);
  await assert.rejects(inspectClient(PROTOCOLS[0],makeFetch((res,req,result)=>req.method==="tools/list"?Response.json({jsonrpc:"2.0",id:req.id,result:{tools:source.map((t,i)=>i===0?{...t,description:"changed schema description"}:t)}}):res)),/declarations drift/);
  await assert.rejects(inspectClient(PROTOCOLS[0],makeFetch((res,req,result)=>Response.json({jsonrpc:"2.0",id:req.id+100,result}))),/matching RPC response/);
  await assert.rejects(inspectClient(PROTOCOLS[0],makeFetch((res,req,result)=>Response.json({jsonrpc:"2.0",id:req.id,result},{headers:{"x-bdd-deployment-revision":req.method}}))),/deployment changed/);
  await assert.rejects(inspectClient(PROTOCOLS[0],makeFetch((res,req,result)=>Response.json({jsonrpc:"2.0",id:req.id,result},{headers:{"mcp-session-id":"synthetic-session"}}))),/stateless transport/);
  const sse=makeFetch((res,req,result)=>new Response("data: "+JSON.stringify({jsonrpc:"2.0",id:req.id,result})+"\n\n",{headers:{"content-type":"text/event-stream"}}));
  assert.equal((await inspectClient(PROTOCOLS[0],sse)).count,24);
  console.log("PASS frozen source + local and mocked lifecycle, SSE, drift, auth, pagination and streamed size controls");
}

async function main(){
  const args=process.argv.slice(2);
  assert.ok(args.every(a=>a==="--live"),"usage: node scripts/check-legislative-client-contract.mjs [--live]");
  const source=await sourceToolsList();
  const offline=verifyFrozenSource(source);
  const historical=checkHistoricalEvidence(readJson("../research/legislation/client-contract/observed-2026-12-10.json"));
  await selfTest(source);
  console.log(JSON.stringify({source:offline,mode:"offline",historical,marketplace:"not_verified"}));
  if(!args.includes("--live"))return;
  const discovery=[];
  for(const protocol of PROTOCOLS){
    const {tools,...observed}=await inspectClient(protocol);
    assert.ok(compareTools(source,tools).equal,"source/deployed tool comparison");
    discovery.push(observed);
  }
  const stateless=await inspectStateless();
  const behavior=await probeBehavior();
  const revisions=new Set([...discovery.map(d=>d.revision),stateless.revision,behavior.revision].filter(Boolean));
  assert.ok(revisions.size<=1,"deployment changed across probes");
  console.log(JSON.stringify({mode:"live",observedAt:new Date().toISOString(),source:offline,discovery,stateless,behavior,
    marketplace:"not_verified",freshChatGPT:"not_exercised",freshClaude:"not_exercised",releaseApproved:false}));
}
if(process.argv[1] && pathToFileURL(process.argv[1]).href===import.meta.url)await main();
