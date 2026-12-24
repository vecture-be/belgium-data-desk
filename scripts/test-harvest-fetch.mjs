// The harvest's catalogue requests: a passing problem is retried, a real one is not, and a real timeout is reported as one.
import assert from "node:assert/strict";
import http from "node:http";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { getJsonOnce, getJsonRetry, transient, odsAttachments, restoreNational, retryTransient } from "./harvest-fetch.mjs";

const URL_="https://bruxellesdata.opendatasoft.com/api/explore/v2.1/catalog/datasets?limit=100&offset=0";
const err=(o,msg="x")=>Object.assign(new Error(msg),o);
function fake(script){   // each call takes the next outcome: an Error to throw, anything else to return
  const calls=[];
  return{calls,fetchOnce:async(url,{ms})=>{calls.push(ms);const r=script[calls.length-1];if(r instanceof Error)throw r;return r}};
}
const quiet={sleep:async()=>{},log:()=>{}};

{ // what counts as passing
  assert.equal(transient(err({timeout:true})),true);
  assert.equal(transient(err({status:503})),true);
  assert.equal(transient(err({status:429})),true);
  assert.equal(transient(Object.assign(new TypeError("fetch failed"))),true,"a dropped connection");
  assert.equal(transient(err({status:404})),false);
  assert.equal(transient(new SyntaxError("Unexpected token <")),false,"an HTML page instead of JSON will not get better");
}
{ // the 16 Nov case: the first page times out once, the second try answers, with a longer timeout
  const f=fake([err({timeout:true},"timed out after 20 s"),{results:[1,2]}]),logs=[];
  const j=await getJsonRetry(URL_,{...quiet,log:m=>logs.push(m),fetchOnce:f.fetchOnce});
  assert.deepEqual(j,{results:[1,2]});
  assert.deepEqual(f.calls,[20000,30000]);
  assert.match(logs[0],/^\[harvest\] retry 1\/2 bruxellesdata\.opendatasoft\.com: timed out after 20 s$/);
}
{ // a server error that persists: three tries, then the error says so
  const f=fake([err({status:502},"502 Bad Gateway"),err({status:502},"502 Bad Gateway"),err({status:502},"502 Bad Gateway")]);
  await assert.rejects(getJsonRetry(URL_,{...quiet,fetchOnce:f.fetchOnce}),/^Error: 502 Bad Gateway \(after 3 tries\)$/);
  assert.deepEqual(f.calls,[20000,30000,45000]);
}
{ // a 404 is not retried
  const f=fake([err({status:404},"404 Not Found")]);
  await assert.rejects(getJsonRetry(URL_,{...quiet,fetchOnce:f.fetchOnce}),/^Error: 404 Not Found$/);
  assert.equal(f.calls.length,1);
}
{ // the pause between tries grows
  const waits=[],f=fake([err({timeout:true}),err({timeout:true}),{ok:1}]);
  await getJsonRetry(URL_,{log:()=>{},sleep:async ms=>{waits.push(ms)},fetchOnce:f.fetchOnce});
  assert.deepEqual(waits,[2000,5000]);
}
{ // the real fetch: a slow server becomes a timeout error with .timeout; a 500 carries .status; JSON is parsed
  const srv=http.createServer((q,r)=>{
    if(q.url==="/slow")return setTimeout(()=>{r.end("{}")},1500);
    if(q.url==="/boom"){r.statusCode=500;return r.end("no")}
    r.setHeader("content-type","application/json");r.end(JSON.stringify({ua:q.headers["user-agent"]}));
  });
  await new Promise(r=>srv.listen(0,"127.0.0.1",r));
  const base="http://127.0.0.1:"+srv.address().port;
  try{
    await assert.rejects(getJsonOnce(base+"/slow",{ms:200}),e=>e.timeout===true&&/^timed out after 0 s$/.test(e.message));
    await assert.rejects(getJsonOnce(base+"/boom",{ms:2000}),e=>e.status===500);
    assert.deepEqual(await getJsonOnce(base+"/ok",{ms:2000,ua:"T/1"}),{ua:"T/1"});
    const slowThenFine=await getJsonRetry(base+"/ok",{...quiet,timeouts:[2000]});
    assert.ok(slowThenFine.ua.startsWith("Belgium-Data-Desk/"));
  }finally{srv.closeAllConnections?.();srv.close()}
}
console.log(JSON.stringify({ok:true,tests:"harvest catalogue fetch: retries, timeouts, what is passing"}));

{
  const host="https://opendata.fluvius.be",prefix=host+"/api/v2/catalog/datasets/sample/attachments/";
  const a=odsAttachments({attachments:[
    {href:prefix+"part_1",metas:{"mime-type":"application/zip",title:"part1.zip"}},
    {href:prefix+"part_2",metas:{"mime-type":"application/octet-stream",title:"part2.zip"}},
    {href:prefix+"legend",metas:{"mime-type":"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",title:"legend.xlsx"}},
    {href:prefix+"part_1"}, {href:"https://other.example/file.zip"}, {href:"http://opendata.fluvius.be/file.zip"}, {href:"javascript:alert(1)"}, {}
  ]},host);
  assert.deepEqual(a.map(x=>x.format),["ZIP","ZIP","XLSX"]);
  assert.deepEqual(a.map(x=>x.url),[prefix+"part_1",prefix+"part_2",prefix+"legend"]);
  assert.deepEqual(odsAttachments({attachments:[]},host),[]);
}

{ // a whole download is tried again after a passing error only
  let n=0;assert.equal(await retryTransient(async()=>{if(++n<3)throw err({status:503});return "ok"},quiet),"ok");assert.equal(n,3);
  n=0;await assert.rejects(retryTransient(async()=>{n++;throw err({},"unhealthy national catalogue")},quiet),/unhealthy/);assert.equal(n,1);
}
{ // the 24 Dec case: the national feed answers 503 on a fresh checkout, which has the index but not its chunk files
  const sha=b=>createHash("sha256").update(b).digest("hex").slice(0,16),LIVE="https://desk.example/harvested-catalog.json";
  const make=(names,at)=>{
    const files={},chunks=names.map((id,i)=>{const file=`national-catalog-00${i+1}.json`,body=JSON.stringify({items:[{id,title:"Stéphanie"}]})+"\n";files[file]=body;return{file,count:1,sha256:sha(body)}});
    files["national-catalog.json"]=JSON.stringify({generatedAt:at,health:{ok:true},chunks});return files;
  };
  const getText=files=>async url=>{const f=files[new URL(url).pathname.slice(1)];if(!f)throw err({status:404},"404");return f};
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"national-")),read=()=>Object.fromEntries(fs.readdirSync(dir).sort().map(f=>[f,fs.readFileSync(path.join(dir,f),"utf8")]));
  const live=make(["a","b"],"new"),old=make(["x","y","z"],"old");
  try{
    fs.writeFileSync(path.join(dir,"national-catalog.json"),old["national-catalog.json"]);
    await assert.rejects(restoreNational(dir,{}),/no complete earlier copy \(local snapshot: ENOENT/,"an index without its files is no fallback");
    const broken={...live,"national-catalog-002.json":live["national-catalog-001.json"]},before=read();
    await assert.rejects(restoreNational(dir,{liveUrl:LIVE,getText:getText(broken),log:()=>{}}),/002\.json does not match its index/);
    assert.deepEqual(read(),before,"a failed fallback changes nothing");
    for(const [f,b] of Object.entries(old))fs.writeFileSync(path.join(dir,f),b);
    const local=await restoreNational(dir,{liveUrl:LIVE,getText:getText({}),log:()=>{}});
    assert.deepEqual([local.from,local.items.map(x=>x.id)],["the local snapshot",["x","y","z"]]);
    const kept=await restoreNational(dir,{liveUrl:LIVE,getText:getText(live)});
    assert.deepEqual([kept.from,kept.index.generatedAt,kept.items.map(x=>x.id)],["the live site","new",["a","b"]]);
    assert.deepEqual(Object.keys(read()),["national-catalog-001.json","national-catalog-002.json","national-catalog.json"],"no chunk of the older copy is left");
  }finally{fs.rmSync(dir,{recursive:true,force:true})}
}
