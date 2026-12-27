import assert from "node:assert/strict";
import fs from "node:fs";
import { callerOf, callerAllowed } from "../lib/caller-limit.mjs";
import { handleMcp } from "../mcp-server.mjs";
import worker, { openaiAppsChallenge, isBlockedHostname, validateRelayTarget, requestedBytesFromRange, proxyDatasetFile, stampDeployment } from "../worker.mjs";

assert.equal(isBlockedHostname("localhost"),true);
assert.equal(isBlockedHostname("127.0.0.1"),true);
assert.equal(isBlockedHostname("10.0.0.5"),true);
assert.equal(isBlockedHostname("169.254.169.254"),true);
assert.equal(isBlockedHostname("192.168.1.2"),true);
assert.equal(isBlockedHostname("::1"),true);
assert.equal(isBlockedHostname("fd00::1"),true);
assert.equal(isBlockedHostname("data.example.org"),false);

const id="f_0123456789abcdef0123456789abcdef";
const entry={url:"https://data.example.org/file.csv",hosts:["data.example.org"],format:"CSV"};
assert.equal(validateRelayTarget(entry)?.hostname,"data.example.org");
assert.equal(validateRelayTarget(entry,"https://evil.example/file.csv"),null);
assert.equal(validateRelayTarget({url:"https://127.0.0.1/file.csv",hosts:["127.0.0.1"]}),null);
assert.equal(requestedBytesFromRange("bytes=0-1023"),1024);
assert.equal(requestedBytesFromRange("bytes=100-200"),null);
assert.equal(requestedBytesFromRange("bytes=0-999999999"),8*1024*1024);

let calls=[];
const fetchImpl=async(url,options)=>{
  calls.push({url:String(url),options});
  return new Response("id,name\n1,Alpha\n",{status:206,headers:{
    "content-type":"text/csv","content-range":"bytes 0-15/1000","content-length":"16",
    "set-cookie":"secret=1","x-private-header":"nope"
  }});
};
const limiter={limit:async()=>({success:true})};
const request=new Request("https://belgium-data-desk.example/api/dataset-file/"+id,{
  headers:{Range:"bytes=0-4095",Cookie:"session=secret",Authorization:"Bearer secret","X-Arbitrary":"do-not-forward"}
});
const response=await proxyDatasetFile(request,{DATASET_FILE_GLOBAL_RATE_LIMITER:limiter,DATASET_FILE_RATE_LIMITER:limiter},{index:{[id]:entry},fetchImpl});
assert.equal(response.status,206);
assert.equal(response.headers.get("x-bdd-relay"),"catalogue-id");
assert.equal(response.headers.get("x-bdd-relay-id"),id);
assert.equal(response.headers.get("x-bdd-upstream"),"data.example.org");
assert.equal(response.headers.get("set-cookie"),null);
assert.equal(response.headers.get("x-private-header"),null);
assert.equal(calls.length,1);
const forwarded=calls[0].options.headers;
assert.equal(forwarded.cookie,undefined);
assert.equal(forwarded.authorization,undefined);
assert.equal(forwarded["x-arbitrary"],undefined);
assert.equal(forwarded.range,"bytes=0-4095");
assert.match(forwarded.accept,/text\/csv/);

calls=[];
const arbitrary=await proxyDatasetFile(new Request("https://belgium-data-desk.example/api/dataset-file/"+id+"?url=https://evil.example/a.csv"),{}, {index:{[id]:entry},fetchImpl});
assert.equal(arbitrary.status,400);
assert.equal(calls.length,0);

const unknown=await proxyDatasetFile(new Request("https://belgium-data-desk.example/api/dataset-file/f_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"),{}, {index:{[id]:entry},fetchImpl});
assert.equal(unknown.status,404);

const crossSite=await proxyDatasetFile(new Request("https://belgium-data-desk.example/api/dataset-file/"+id,{headers:{"Sec-Fetch-Site":"cross-site"}}),{}, {index:{[id]:entry},fetchImpl});
assert.equal(crossSite.status,403);

let redirectCalls=0;
const redirect=await proxyDatasetFile(new Request("https://belgium-data-desk.example/api/dataset-file/"+id),{},{
  index:{[id]:entry},
  fetchImpl:async()=>{redirectCalls++;return new Response(null,{status:302,headers:{location:"https://evil.example/redirect.csv"}})}
});
assert.equal(redirect.status,502);
assert.equal(redirectCalls,1);

let limitedFetches=0;
const denied={limit:async()=>({success:false})};
const limited=await proxyDatasetFile(new Request("https://belgium-data-desk.example/api/dataset-file/"+id),{
  DATASET_FILE_GLOBAL_RATE_LIMITER:denied,DATASET_FILE_RATE_LIMITER:limiter
},{index:{[id]:entry},fetchImpl:async()=>{limitedFetches++;return new Response("never")}});
assert.equal(limited.status,429);
assert.equal(limitedFetches,0);

// A publisher's web page is never shown as a page of this website.
const relayed=async headers=>(await proxyDatasetFile(new Request("https://belgium-data-desk.example/api/dataset-file/"+id),{},{index:{[id]:entry},fetchImpl:async()=>new Response("<script>1</script>",{headers})})).headers;
for(const type of ["text/html;charset=utf-8","application/xhtml+xml","image/svg+xml","text/xml","application/xml","text/javascript","application/vnd.x+xml","application/pdf"]){
  const h=await relayed({"content-type":type,"content-disposition":'inline; filename="a.html"'});
  assert.equal(h.get("content-type"),"application/octet-stream",type);assert.match(h.get("content-disposition"),/^attachment/);assert.match(h.get("content-security-policy"),/sandbox/);
}
for(const type of ["text/csv; charset=utf-8","text/tab-separated-values","application/json","application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"])assert.equal((await relayed({"content-type":type})).get("content-type"),type);
assert.equal((await relayed({"content-type":"text/csv","content-disposition":'inline; filename="a.csv"'})).get("content-disposition"),'attachment; filename="a.csv"');

// Limits per caller: one counter per address or IPv6 network, one each for Claude and ChatGPT, and a refused call leaves the shared counter alone.
assert.deepEqual(callerOf("160.79.104.10"),{assistant:true,key:"claude"});
assert.deepEqual(callerOf("192.0.2.7"),{assistant:false,key:"192.0.2.7"});
assert.equal(callerOf("2001:db8:1:2:aaaa::1").key,callerOf("2001:0db8:1:2::9").key);
assert.notEqual(callerOf("2001:db8:1:2::1").key,callerOf("2001:db8:1:3::1").key);
assert.equal(callerOf(null).key,"unknown");
const counted=[],counter=(name,success)=>({limit:async({key})=>{counted.push(name+" "+key);return{success}}});
assert.equal(await callerAllowed({MCP_CALLER_LIMITER:counter("own",false)},"192.0.2.7","all"),false);
assert.equal(await callerAllowed({MCP_LIVE_ASSISTANT_LIMITER:counter("assistant",true)},"160.79.104.10","live"),true);
assert.deepEqual(counted,["own all:192.0.2.7","assistant live:claude"]);
assert.equal(await callerAllowed({MCP_CALLER_LIMITER:{limit:async()=>{throw Error("down")}}},"192.0.2.7","all"),true);
{
  const ask=(refuse,shared)=>handleMcp(new Request("https://x.example/mcp",{method:"POST",body:JSON.stringify({jsonrpc:"2.0",id:1,method:"tools/call",params:{name:"flood_risk",arguments:{address:"Grote Markt 1, Leuven"}}})}),{},
    {callerLimit:async kind=>kind!==refuse,dov:{fetchImpl:async()=>{throw Error("no network")},rateLimit:async()=>{shared.n++;return false}}}).then(r=>r.json());
  for(const [refuse,n,text] of [["all",0,/Too many requests from this connection/],["live",0,/from this connection/],["none",1,/Too many live-data requests right now/]]){
    const shared={n:0},r=await ask(refuse,shared);assert.match(r.result.content[0].text,text);assert.equal(shared.n,n);
  }
}
// The page policy names the exact files of the SQL engine and the chart studio: a new version there needs a new policy.
{
  const policy=fs.readFileSync(new URL("../public/_headers",import.meta.url),"utf8"),version=/DUCKDB_VERSION="([\d.]+)"/.exec(fs.readFileSync(new URL("../public/sql-lab-v1.mjs",import.meta.url),"utf8"))[1];
  for(const host of ["cdn.jsdelivr.net/npm","esm.sh"])assert.ok(policy.includes("https://"+host+"/@duckdb/duckdb-wasm@"+version+"/"),host);
  const studio=fs.readFileSync(new URL("../public/visual-data-studio-v1.mjs",import.meta.url),"utf8"),charts=/VERSION="([\d.]+)"/.exec(studio)[1];
  for(const [,part] of studio.matchAll(/CDN\+"([a-z-]+)@"/g))assert.ok(policy.includes("/@perspective-dev/"+part+"@"+charts+"/"),part);
  assert.ok(policy.split("\n").every(l=>l.length<2000));
}

console.log(JSON.stringify({ok:true,relay:"catalogue-id",blockedPrivate:true,headersForwarded:false,rateLimited:true}));

{
  const res=await worker.fetch(new Request("https://data.vecture.be/.well-known/openai-apps-challenge"),{OPENAI_APPS_CHALLENGE:"tok_123"});
  assert.equal(res.status,200);assert.equal(await res.text(),"tok_123");
  assert.ok(res.headers.get("content-type").startsWith("text/plain"));
  assert.equal(openaiAppsChallenge({}).status,404);
}

{
  const revision="a".repeat(40)+".123.2";
  const source=new Response(JSON.stringify({jsonrpc:"2.0",id:1,result:{}}),{status:200,headers:{"content-type":"application/json","access-control-allow-origin":"*"}});
  const stamped=stampDeployment(source,revision);
  assert.equal(stamped.headers.get("x-bdd-deployment-revision"),revision);
  assert.equal(stamped.headers.get("cache-control"),"no-store");
  assert.equal(stamped.headers.get("access-control-allow-origin"),"*");
  assert.deepEqual(await stamped.json(),{jsonrpc:"2.0",id:1,result:{}});
  const invalid=new Response(null,{status:204});
  assert.equal(stampDeployment(invalid,null),invalid);
  assert.equal(stampDeployment(invalid,"bad"),invalid);
  const local=await worker.fetch(new Request("https://data.vecture.be/mcp",{method:"POST",headers:{"content-type":"application/json","x-bdd-deployment-revision":revision},body:JSON.stringify({jsonrpc:"2.0",id:1,method:"ping"})}),{});
  assert.equal(local.headers.get("x-bdd-deployment-revision"),null,"request cannot spoof the bundled revision");
  assert.deepEqual(await local.json(),{jsonrpc:"2.0",id:1,result:{}});
}
