// Contract tests for every live answer tool in tools/index.mjs, offline. For each tool:
//   - the definition passed lib/tool-contract.mjs (checked at import) and shows up in tools/list with read-only annotations
//   - its recorded example (tools/fixtures/<tool>.json) replays to a valid answer: key_facts, provenance, size, no undefined/NaN
//   - the replay stays within the tool's declared hosts and request budget
//   - its search routing words do not overlap another tool's
// The platform itself (allow-list enforcement, contract rules) is tested at the end with deliberately broken tools.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { LIVE_TOOLS, ROUTING } from "../tools/index.mjs";
import vatEnterpriseStatistics, {validateVatSnapshot,vatEvidence,VAT_ID} from "../tools/vat-enterprise-statistics.mjs";
import { makeDovClient } from "../dov.mjs";
import { checkAnswer, checkArgs, defineTool, toMcpTool } from "../lib/tool-contract.mjs";
import { atTime, readFixture, replayFetch } from "../lib/fixtures.mjs";
import { handleMcp } from "../mcp-server.mjs";

const pub=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"../public");
const assets={json:async p=>{try{return JSON.parse(fs.readFileSync(path.join(pub,p),"utf8"))}catch{return null}}};
const env={ASSETS:{fetch:async r=>{try{return new Response(fs.readFileSync(path.join(pub,new URL(r.url).pathname)))}catch{return new Response("",{status:404})}}}};

const listed=(await (await handleMcp(new Request("https://x.test/mcp",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({jsonrpc:"2.0",id:1,method:"tools/list"})}),env,{})).json()).result.tools;
// Archived recordings predate the new coverage request. Only supplement the exact
// known fixture points with an explicitly synthetic boundary response; do not
// modify the recorded upstream responses. New recordings take precedence.
function fixtureReplay(tool,fx){
  const replay=replayFetch(fx);
  const known={heritage_at_location:["70079.03 211646.43","31005"],zoning_at_location:["174803.87 173560.34","24062"]}[tool.name];
  return async (url,init)=>{
    const u=new URL(url);
    if(known&&u.hostname==="geo.api.vlaanderen.be"&&u.pathname==="/VRBG2025/wfs"&&u.searchParams.get("typeNames")==="VRBG2025:Refgem"&&u.searchParams.get("cql_filter")==="INTERSECTS(SHAPE,POINT("+known[0]+"))"&&!fx.calls.some(c=>c.url===String(url))){
      return new Response(JSON.stringify({type:"FeatureCollection",features:[{properties:{NISCODE:known[1]}}]}));
    }
    // The original train recording predates service-day checks. Do not invent
    // dates or relabel historical bytes as a new query. Replay the monthly
    // evidence unchanged and explicitly simulate unavailable new daily calls.
    if(tool.name==="train_punctuality"&&u.pathname.includes("/ruwe-gegevens-van-stiptheid-d-1/")&&!fx.calls.some(c=>c.url===String(url))){
      const select=u.searchParams.get("select")||"",where=u.searchParams.get("where")||"";
      if(select.includes("min(datdep) as first_day")||where.includes(" and datdep = date'"))return new Response("Unrecorded daily query; refresh source fixture",{status:503});
    }
    // Geocoder candidate count increased from one to five; archived fixtures
    // provide the original single candidate, not synthetic new matches.
    if(u.pathname==="/geolocation/v4/Location"&&u.searchParams.get("c")==="5"&&!fx.calls.some(c=>c.url===String(url))){
      u.searchParams.set("c","1");
      if(fx.calls.some(c=>c.url===u.href))return replay(u.href,init);
    }
    return replay(url,init);
  };
}

const report=[];
for(const tool of LIVE_TOOLS){
  const where="tool "+tool.name;
  assert.deepEqual(listed.find(t=>t.name===tool.name),toMcpTool(tool),where+": tools/list shows the definition");
  const fx=readFixture(tool.name);
  assert.ok(fx,where+": no fixture; record one with: npm run tool:record -- "+tool.name);
  assert.deepEqual(checkArgs(tool.inputSchema,fx.args),[],where+": fixture arguments no longer fit the schema; record again");
  const client=makeDovClient({fetchImpl:fixtureReplay(tool,fx),hosts:tool.hosts,maxRequests:tool.maxRequests});
  const t0=performance.now();
  const out=await atTime(fx.recordedAt,()=>tool.run(client,fx.args,{assets}));
  const ms=performance.now()-t0;
  assert.ok(!out?.error,where+": replay answered an error: "+out?.error);
  assert.deepEqual(checkAnswer(out),[],where+": answer contract");
  assert.ok(client.used<=tool.maxRequests,where+": used "+client.used+" upstream requests, budget "+tool.maxRequests);
  for(const c of fx.calls)assert.ok(tool.hosts.includes(new URL(c.url).hostname),where+": fixture calls undeclared host "+new URL(c.url).hostname);
  // Replay the same recorded example through JSON-RPC, not only the direct tool
  // call: the dispatcher must supply the shared static-asset reader as context.
  const req=new Request("https://x.test/mcp",{method:"POST",headers:{"content-type":"application/json"},
    body:JSON.stringify({jsonrpc:"2.0",id:1,method:"tools/call",params:{name:tool.name,arguments:fx.args}})});
  const response=await atTime(fx.recordedAt,()=>handleMcp(req,env,{dov:{fetchImpl:fixtureReplay(tool,fx)}}));
  assert.equal(response.status,200,where+": MCP HTTP status");
  const rpc=(await response.json()).result;
  assert.equal(rpc?.isError,false,where+": MCP replay failed: "+JSON.stringify(rpc?.content));
  assert.deepEqual(checkAnswer(rpc.structuredContent),[],where+": MCP answer contract");
  // A successful answer alone can hide a missing municipality context.
  if(out.place)assert.deepEqual(rpc.structuredContent.place,out.place,where+": MCP place context");
  if(tool.name==="belgian_statistics")assert.deepEqual(rpc.structuredContent.places,out.places,where+": MCP statistics tables");
  report.push(tool.name+" "+client.used+"/"+tool.maxRequests+" req "+ms.toFixed(1)+" ms");
}

// External Claude acceptance regressions, against the committed official tables.
{
  const stat=LIVE_TOOLS.find(t=>t.name==="belgian_statistics");
  const mixed=await stat.run(null,{places:["Melle","Brussel","Narnia"]},{assets});
  assert.equal(mixed.partial_success,true);
  assert.equal(mixed.places.filter(p=>p.role==="requested").length,2);
  assert.equal(mixed.requested_places[0].requested,"Melle");
  assert.equal(mixed.requested_places[1].nis_code,"04000");
  assert.equal(mixed.place_errors[0].requested,"Narnia");
  assert.match(mixed.place_errors[0].error,/Unknown place/);
  assert.ok((await stat.run(null,{places:["Narnia"]},{assets})).error);
  const estate=LIVE_TOOLS.find(t=>t.name==="real_estate_prices");
  const ranked=await estate.run(null,{rank_by:"median_price",within:"Limburg",type:"apartment",limit:5},{assets});
  assert.ok(ranked.excluded_municipalities.length>0);
  assert.equal(ranked.excluded_municipalities.length,ranked.excluded_low_sales+ranked.excluded_unavailable);
  assert.equal(new Set(ranked.excluded_municipalities.map(x=>x.nis_code)).size,ranked.excluded_municipalities.length);
  assert.ok(ranked.excluded_municipalities.every(x=>x.municipality&&x.nis_code&&x.reason));
  const national=await estate.run(null,{rank_by:"median_price",within:"Belgium",type:"apartment",min_sales:500,limit:5},{assets});
  const table=national.excluded_municipalities_table;
  assert.equal(table.rows.length,table.row_count);
  assert.equal(table.row_count,national.excluded_low_sales+national.excluded_unavailable);
  assert.equal(table.row_count+national.municipalities_compared,565);
  assert.equal(new Set(table.rows.map(r=>r[1])).size,table.row_count);
  assert.deepEqual(checkAnswer(national),[]);
  const compare=await estate.run(null,{places:["Gent","Brugge","Antwerpen","Leuven","Mechelen","Zottegem"]},{assets});
  assert.deepEqual(checkAnswer(compare),[]);
  assert.equal(compare.places.length,6);
  assert.ok(compare.places.every(p=>p.latest_half_year));
  assert.ok(compare.key_facts.length<=10);
  assert.ok(compare.additional_facts.length>0);
  assert.ok(compare.key_facts.some(f=>f.startsWith("Zottegem,")));
  assert.equal(compare.provenance.read_mode,"reviewed_snapshot");
  const mixedEstate=await estate.run(null,{places:["Gent","Narnia"]},{assets});
  assert.equal(mixedEstate.partial_success,true);
  assert.equal(mixedEstate.place_errors[0].requested,"Narnia");
  assert.deepEqual(checkAnswer(mixedEstate),[]);
  assert.equal(mixed.provenance.read_mode,"reviewed_snapshot");
  assert.ok(mixed.provenance.source_distributions.some(d=>d.url.endsWith("TF_SOC_POP_STRUCT_2026.zip")));
}
// Actual reviewed VAT snapshot, not an upstream mock. Enforce grain, published
// total, NACE 2025 semantics, null-versus-zero and corruption rejection.
{
  const path="/structured-data/vat-enterprises/2025.json",s=await assets.json(path);
  assert.ok(validateVatSnapshot(s),"reviewed crosstables reconcile at all dimensions");
  const e=await vatEvidence(assets,VAT_ID);
  assert.equal(e.published_cell_positions,432);
  const {createHash}=await import("node:crypto");
  const raw=fs.readFileSync(new URL("../public/structured-data/vat-enterprises/2025.json",import.meta.url));
  assert.equal(e.source_json_audit.snapshot_sha256,createHash("sha256").update(raw).digest("hex"));
  assert.equal(e.source_json_audit.matched,432);assert.equal(e.source_json_audit.distributions.length,3);
  assert.equal(Object.values(s.tables).flatMap(t=>Object.values(t).flat()).filter(v=>v===null).length,e.null_cells);
  assert.equal(await vatEvidence(assets,"curated:statbel-vat-legal-form-2025"),null);
  const q=(args={},a=assets)=>vatEnterpriseStatistics.run(null,{year:2025,nace_vintage:2025,...args},{assets:a});
  const all=await q();
  assert.equal(all.rows.length,23);assert.equal(all.provenance.source_json_audit.matched,432);
  assert.ok(!all.rows.some(r=>r.nace_section==="ALL"));
  assert.equal(all.published_total.active,1202139);
  assert.equal(all.published_total.registrations,119189);
  assert.equal(all.published_total.deregistrations,104869);
  assert.equal(all.published_total.registration_balance,14320);
  assert.equal(all.rows.find(r=>r.nace_section==="N").active,242306);
  assert.match(all.rows.find(r=>r.nace_section==="N").sector,/Professional/);
  assert.match(all.rows.find(r=>r.nace_section==="K").sector,/computer programming/);
  const f=(await q({geography:"flanders",nace_section:"F"})).rows[0];
  assert.deepEqual([f.active,f.registrations,f.deregistrations,f.registration_balance],[101665,9980,9290,690]);
  const br=(await q({geography:"brussels",nace_section:"ALL"})).rows[0];
  assert.deepEqual([br.active,br.registrations,br.deregistrations,br.registration_balance],[125226,14659,11364,3295]);
  const foreign=(await q({geography:"foreign",nace_section:"ALL"})).rows[0];
  assert.equal(foreign.active,16826);
  const unknown=(await q({geography:"unknown",nace_section:"F"})).rows[0];
  assert.deepEqual([unknown.active,unknown.registrations,unknown.deregistrations,unknown.registration_balance],[1,0,0,0]);
  const blank=(await q({geography:"unknown",nace_section:"B"})).rows[0];
  assert.deepEqual([blank.active,blank.registrations,blank.deregistrations,blank.registration_balance],[null,null,null,null]);
  for(const args of [{year:2024},{nace_vintage:2008},{geography:"Gent"},{nace_section:"43.21"}])assert.ok((await q(args)).error,JSON.stringify(args));
  for(const mutate of [x=>x.tables.active.F[0]++,x=>delete x.tables.active.UNKNOWN,x=>x.tables.active.B[4]=-1,x=>x.tables.active.B[4]=0,x=>x.reference_year=2026,x=>x.sources.active.view_id="other"]){
    const broken=structuredClone(s);mutate(broken);
    assert.equal(validateVatSnapshot(broken),false);
    assert.match((await q({}, {json:async()=>broken})).error,/could not be verified/);
  }
  assert.deepEqual(checkAnswer(all),[]);
}

// One query word must lead to one tool: every literal word of a tool's routing must not match another tool's routing.
for(const [re,name] of ROUTING){
  const words=re.source.replace(/^\^\(|\)$/g,"").split("|");
  for(const [re2,name2] of ROUTING)if(name2!==name)for(const w of words)assert.ok(!re2.test(w),"routing word '"+w+"' of "+name+" also matches "+name2);
}

// The platform guards, with throwaway definitions.
const base={name:"demo_tool",title:"Demo",description:"A demonstration tool that answers nothing useful; it exists only to test the contract checks of the platform.",
  inputSchema:{type:"object",properties:{place:{type:"string",description:"A place name"}}},source:{publisher:"Nobody",licence:"CC0",url:"https://example.org"},
  hosts:["example.org"],run:async()=>({key_facts:["x"],provenance:{source:"y"}}),examples:[{args:{place:"Gent"},note:"a"},{args:{place:"Liège"},note:"b"}]};
assert.doesNotThrow(()=>defineTool(base));
assert.throws(()=>defineTool({...base,name:"Bad-Name"}),/lower_snake_case/);
assert.throws(()=>defineTool({...base,inputSchema:{type:"object",properties:{source_url:{type:"string",description:"where to read"}}}}),/looks like a URL/);
assert.throws(()=>defineTool({...base,inputSchema:{type:"object",properties:{place:{type:"string"}}}}),/needs a description/);
assert.throws(()=>defineTool({...base,hosts:["https://example.org/"]}),/bare hostnames/);
assert.throws(()=>defineTool({...base,examples:[{args:{place:"Gent"},note:"a"}]}),/two examples/);
assert.throws(()=>defineTool({...base,examples:[{args:{town:"Gent"},note:"a"},{args:{place:"x"},note:"b"}]}),/unknown argument 'town'/);
assert.throws(()=>defineTool({...base,maxRequests:50}),/maxRequests/);
assert.deepEqual(checkAnswer({key_facts:["Population: undefined"],provenance:{source:"s"}}),["answer contains undefined, NaN or [object Object]"]);
assert.match(checkAnswer({provenance:{source:"s"}})[0],/key_facts/);
// a tool's client refuses every host it did not declare, and stops at its budget
const refused=await makeDovClient({fetchImpl:async()=>new Response("{}"),hosts:["geo.irceline.be"]}).get("https://www.dov.vlaanderen.be/geoserver/wfs");
assert.equal(refused.error,"upstream host not allowed");
const small=makeDovClient({fetchImpl:async()=>new Response("{}"),hosts:["geo.irceline.be"],maxRequests:1});
await small.get("https://geo.irceline.be/a");assert.match((await small.get("https://geo.irceline.be/b")).error,/budget/);

console.log(JSON.stringify({ok:true,tools:LIVE_TOOLS.length,replays:report}));

// A map service that does not answer must not be reported as "not flood-prone": replay flood_risk with the river map failing.
{
  const flood=LIVE_TOOLS.find(t=>t.name==="flood_risk"),fx=readFixture("flood_risk"),replay=fixtureReplay(flood,fx);
  const fetchImpl=async url=>{if(/fluviaal/.test(url))throw Object.assign(new Error("timeout"),{name:"TimeoutError"});return replay(url)};
  const out=await atTime(fx.recordedAt,()=>flood.run(makeDovClient({fetchImpl,hosts:flood.hosts}),fx.args,{assets}));
  assert.doesNotMatch(out.key_facts[0],/any of the three/,"must not claim all three maps");
  assert.match(out.key_facts.join(" "),/Not established: flooding from rivers.*not ruled out/);
  assert.equal(out.highest_class,undefined);assert.equal(out.complete,false);
}
console.log(JSON.stringify({ok:true,partial_answers:"flood_risk"}));

// Outside Flanders but inside the broad Lambert box: no map query may turn absent coverage into class A.
{
  const flood=LIVE_TOOLS.find(t=>t.name==="flood_risk");
  for(const [latitude,longitude] of [[50.8466,4.3528],[50.715,4.4]]){
    const calls=[];
    const fetchImpl=async url=>{
      calls.push(url);
      assert.match(url,/VRBG2025\/wfs/,"out-of-region points must be rejected before flood-map requests");
      return new Response(JSON.stringify({type:"FeatureCollection",features:[]}));
    };
    const out=await flood.run(makeDovClient({fetchImpl,hosts:flood.hosts}),{latitude,longitude},{assets});
    assert.match(out.error,/outside the Flemish Region/);
    assert.equal(calls.length,1);
    assert.equal(out.highest_class,undefined);
  }
  const fetchImpl=async url=>{
    if(url.includes("/VRBG2025/wfs"))return new Response(JSON.stringify({type:"FeatureCollection",features:[{properties:{NISCODE:"24062"}}]}));
    if(url.includes("/MapServer/identify"))return new Response(JSON.stringify({results:[]}));
    throw new Error("Unexpected flood-risk URL "+url);
  };
  const inside=await flood.run(makeDovClient({fetchImpl,hosts:flood.hosts}),{latitude:50.879379,longitude:4.700655},{assets});
  assert.equal(inside.highest_class,"A","verified Flemish coordinates retain valid no-flood classification");
}
console.log(JSON.stringify({ok:true,jurisdiction:"flood_risk"}));
