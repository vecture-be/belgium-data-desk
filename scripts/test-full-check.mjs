// Offline tests for the full-file check (scripts/full-check.mjs) against a local HTTP server, and the streaming column profiler.
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { checkFile, contentHistory, createHostGate, headerCheck, inShard, loadWork, mergeRuns, targetedWork } from "./full-check.mjs";
import { refusedHosts } from "./change-log.mjs";
import { createColumnProfiler, profileColumns, setNisReference, buildCard } from "./dataset-card.mjs";
import { mergeFull, backfillDocs, buildCards } from "./build-cards.mjs";
import { renderCard } from "../public/dataset-card-panel-v3.mjs";
import { trustSummary } from "../mcp-server.mjs";
import { encodingFor } from "./tabular-profile.mjs";

const pub=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"../public");
setNisReference(JSON.parse(fs.readFileSync(path.join(pub,"statbel/places-v1.json"),"utf8")).places);

// a municipal table of 3,000 rows with 25 repeated rows, dates running to 2025-06-30
const rows=Array.from({length:3000},(_,i)=>["44021",new Date(Date.UTC(2020,0,1)+((i%2000)*86400000)).toISOString().slice(0,10),i<25?"7":String(i)].join(";"));
for(let i=0;i<25;i++)rows[2975+i]=rows[i];
const csv="NIS;datum;waarde\n"+rows.join("\n")+"\n";

// 1. streaming in odd-sized pieces gives the same profile as one string, plus duplicate rows
const whole=profileColumns(csv,{bytesRead:csv.length,totalBytes:csv.length});
const p=createColumnProfiler(";");for(let i=0;i<csv.length;i+=777)p.push(csv.slice(i,i+777));
const streamed=p.finish({exact:true});
assert.equal(streamed.rows,3000);assert.equal(streamed.rows_exact,true);
assert.deepEqual(streamed.columns,whole.columns,"chunked and whole-string profiles agree");
assert.equal(streamed.duplicate_rows,25,"rows 2975..2999 repeat rows 0..24");
assert.equal(whole.duplicate_rows,streamed.duplicate_rows);
const partial=profileColumns(csv.slice(0,4000),{bytesRead:4000,totalBytes:csv.length});
assert.equal(partial.duplicate_rows,undefined,"a partial read makes no duplicate claim");
// the row-set fingerprint ignores row order but not content, nor the header
const lines=csv.trim().split("\n"),shuffled=[lines[0],...lines.slice(1).reverse()].join("\n")+"\n";
const prof=t=>profileColumns(t,{bytesRead:t.length,totalBytes:t.length});
assert.equal(prof(shuffled).row_set,whole.row_set,"same rows in another order");
assert.notEqual(prof(csv.replace("44021;2020-01-01","44021;2020-01-02")).row_set,whole.row_set,"one value changed");
assert.notEqual(prof(csv.replace("NIS;datum","NIS;date")).row_set,whole.row_set,"header renamed");
assert.equal(partial.row_set,undefined);

// 2. HTTP: always a full read (no conditional request), size cap, HTML error page, 404; headers judged, not trusted
const big="a,b\n"+"1,2\n".repeat(300000);
let conditional=0;
const server=http.createServer((req,res)=>{
  if(req.headers["if-none-match"]||req.headers["if-modified-since"])conditional++;
  if(req.url==="/data.csv"){res.writeHead(200,{"content-type":"text/csv",etag:'"v1"',"last-modified":"Tue, 01 Jul 2025 08:00:00 GMT"});return res.end(csv)}
  // generated on request: Last-Modified is "now"
  if(req.url==="/live.csv"){res.writeHead(200,{"content-type":"text/csv","last-modified":new Date().toUTCString()});return res.end(csv)}
  if(req.url==="/big.csv"){res.writeHead(200,{"content-type":"text/csv","content-length":Buffer.byteLength(big)});return res.end(big)}
  if(req.url==="/stream.csv"){res.writeHead(200,{"content-type":"text/csv"});return res.end(big)}   // chunked, no length
  if(req.url==="/page.csv"){res.writeHead(200,{"content-type":"text/html"});return res.end("<!doctype html><html><body>Login</body></html>")}
  // UTF-8 whose first network chunk ends inside the two bytes of "è" (C3 | A8)
  if(req.url==="/split.csv"){res.writeHead(200,{"content-type":"text/csv"});const b=Buffer.from(accented),cut=b.indexOf(0xc3)+1;
    res.write(b.subarray(0,cut));return setTimeout(()=>res.end(b.subarray(cut)),50)}
  res.writeHead(404);res.end();
});
const accented="province;n\nProvince de Liège;1\nProvince de Namur;2\n";
await new Promise(r=>server.listen(0,"127.0.0.1",r));
const base="http://127.0.0.1:"+server.address().port;
try{
  const first=await checkFile({url:base+"/data.csv",fmt:"CSV",ds:"x"});
  assert.equal(first.profile.rows,3000);assert.equal(first.profile.rows_exact,true);assert.equal(first.etag,'"v1"');
  assert.equal(first.bytes,Buffer.byteLength(csv));assert.match(first.sha256,/^[0-9a-f]{32}$/);assert.match(first.sha256_full,/^[0-9a-f]{64}$/);assert.equal(first.sha256_full.slice(0,32),first.sha256);
  assert.deepEqual(first.header_check.issues,[]);assert.equal(first.header_check.last_modified,"plausible");assert.equal(first.header_check.last_modified_usable,true);
  assert.equal(first.content_since,first.checkedAt);assert.equal(first.content_changed_at,null,"first sight is no change");
  const again=await checkFile({url:base+"/data.csv",fmt:"CSV",ds:"x"},{previous:{...first,checkedAt:"2025-07-20T00:00:00Z",content_since:"2025-07-13T00:00:00Z",observed_since:"2025-07-06T00:00:00Z"}});
  assert.equal(again.status,200,"downloaded again even though an ETag was known");assert.equal(conditional,0,"no If-None-Match / If-Modified-Since sent");
  assert.equal(again.unchanged,true);assert.equal(again.content_since,"2025-07-13T00:00:00Z","same bytes: unchanged since the first run that saw them");
  assert.equal(again.observed_since,"2025-07-06T00:00:00Z");
  const live=await checkFile({url:base+"/live.csv",fmt:"CSV"});
  assert.deepEqual(live.header_check.issues,["last_modified_is_request_time"]);assert.equal(live.header_check.last_modified_usable,false);
  const capped=await checkFile({url:base+"/big.csv",fmt:"CSV"},{maxBytes:100000});
  assert.equal(capped.too_large,true);assert.equal(capped.profile,undefined);
  const cappedStream=await checkFile({url:base+"/stream.csv",fmt:"CSV"},{maxBytes:100000});
  assert.equal(cappedStream.too_large,true,"a file without Content-Length is cut off at the cap too");
  const ok=await checkFile({url:base+"/stream.csv",fmt:"CSV"});assert.equal(ok.profile.rows,300000);
  assert.equal((await checkFile({url:base+"/page.csv",fmt:"CSV"})).error,"html instead of a table");
  // An upstream CSV label and MIME do not make a ZIP workbook a table.
  const binary=Uint8Array.from([0x50,0x4b,3,4,0,0,0,0,10,44,10]);
  const chunked=chunks=>async()=>new Response(new ReadableStream({start(controller){for(const chunk of chunks)controller.enqueue(chunk);controller.close()}}),{headers:{"content-type":"text/csv"}});
  const bad=await checkFile({url:base+"/bad.csv",fmt:"CSV"},{fetchImpl:chunked([binary.slice(0,1),binary.slice(1,3),binary.slice(3)])});
  assert.equal(bad.error,"non-delimited payload: ZIP/XLSX");assert.equal(bad.profile,undefined);
  const old={...first,url:bad.url,profile:{...first.profile,columns:[{name:"PK\u0003\u0004"}]}};
  const corrected=await checkFile({url:bad.url,fmt:"CSV"},{fetchImpl:chunked([Buffer.from("a;b\n1;2\n")]),previous:old,prevRows:[]});
  assert.equal(corrected.profile.rows,1);assert.equal(corrected.content_changed_at,null);assert.equal(corrected.change,undefined);
  assert.equal(mergeRuns(new Map([[bad.url,old]]),[new Map([[bad.url,bad]])]).get(bad.url).profile,undefined);
  assert.equal(mergeFull(new Map([[bad.url,first]]),new Map([[bad.url,bad]])).has(bad.url),false);
  assert.equal(mergeFull(new Map(),new Map([[bad.url,old]])).has(bad.url),false);
  const utf16=Buffer.concat([Buffer.from([255,254]),Buffer.from("nom;valeur\nLiège;1\n","utf16le")]);
  const good=await checkFile({url:base+"/utf16.csv",fmt:"CSV"},{fetchImpl:chunked([utf16.slice(0,1),utf16.slice(1,3),utf16.slice(3)])});
  assert.equal(good.profile.rows,1);assert.equal(good.profile.columns[0].name,"nom");

  // a chunk boundary inside "è" must not switch the file to windows-1252 (it did: "LiÃ¨ge", and a false change of every such row)
  const b=Buffer.from(accented);
  assert.equal(encodingFor(b.subarray(0,b.indexOf(0xc3)+1)).encoding,"utf-8","a sample cut inside a character is still UTF-8");
  assert.equal(encodingFor(Buffer.from([0x4c,0x69,0xe8,0x67,0x65,0x0a])).encoding,"windows-1252","a real Latin-1 byte still is not");
  const split=await checkFile({url:base+"/split.csv",fmt:"CSV"}),whole1=profileColumns(accented,{bytesRead:b.length,totalBytes:b.length});
  assert.deepEqual(split.profile.columns[0].top?.[0]??split.profile.columns[0],whole1.columns[0].top?.[0]??whole1.columns[0]);
  assert.equal(split.profile.row_set,whole1.row_set,"same rows whatever the chunking");
  assert.equal((await checkFile({url:base+"/missing.csv",fmt:"CSV"})).error,"HTTP 404");

  // 3. the card says whole file and duplicates; full results replace the probe's partial profile
  const card=buildCard({id:"x",frequency:"ANNUAL",updatedAt:"2025-07-01"},first.profile,{now:"2025-08-01T00:00:00Z",file:{url:base+"/data.csv",bytesRead:first.bytes,totalBytes:first.total,sha256:first.sha256}});
  assert.equal(card.file.read,"whole file");assert.equal(card.quality.duplicate_rows,25);assert.equal(card.file.sha256,first.sha256);
  assert.ok(card.facts.some(f=>/25 of the 3,000 rows \(0\.8 %\) repeat an earlier row exactly/.test(f.text)),card.facts.map(f=>f.text).join("\n"));
  assert.ok(card.facts[0].text.endsWith("columns."),"no 'in the part read' qualifier for a whole file");
  const probe=new Map([[base+"/data.csv",{url:base+"/data.csv",profile:partial}],[base+"/other.csv",{url:base+"/other.csv",profile:partial}]]);
  const merged=mergeFull(probe,new Map([[base+"/data.csv",first],[base+"/other.csv",{url:base+"/other.csv",error:"timeout"}]]));
  assert.equal(merged.get(base+"/data.csv").profile.rows_exact,true);assert.equal(merged.get(base+"/other.csv").profile,partial,"a failed full check keeps the probe profile");
}finally{server.close()}

// 4. header truth against content, run over run
{
  const prev={sha256:"aaa",checkedAt:"2026-11-07T01:00:00Z",lastModified:"Mon, 03 Nov 2026 10:00:00 GMT",etag:'"e1"',content_since:"2026-10-17T01:00:00Z",profile:{row_set:"rs1"}};
  const at="2026-11-14T01:00:00Z",date="Sat, 14 Nov 2026 01:00:00 GMT";
  // same bytes, Last-Modified and ETag moved: misleading
  let h=headerCheck({sha256:"aaa",checkedAt:at,serverDate:date,lastModified:"Thu, 13 Nov 2026 10:00:00 GMT",etag:'"e2"'},prev);
  assert.deepEqual(h.issues,["last_modified_moved_content_same","etag_moved_content_same"]);assert.equal(h.last_modified_usable,false);
  // bytes changed, headers stayed: stale
  h=headerCheck({sha256:"bbb",checkedAt:at,serverDate:date,lastModified:prev.lastModified,etag:'W/"e1"',profile:{row_set:"rs2"}},prev);
  assert.deepEqual(h.issues,["content_changed_last_modified_same","content_changed_etag_same"],"a weak ETag of the same value counts as the same");
  // bytes changed, headers moved with them: fine
  h=headerCheck({sha256:"bbb",checkedAt:at,serverDate:date,lastModified:"Thu, 13 Nov 2026 10:00:00 GMT",etag:'"e2"',profile:{row_set:"rs2"}},prev);
  assert.deepEqual(h.issues,[]);assert.equal(h.last_modified_usable,true);
  assert.deepEqual(headerCheck({sha256:"x",checkedAt:at,serverDate:date,lastModified:"Mon, 01 Jan 2030 00:00:00 GMT"},null).issues,["last_modified_in_future"]);
  assert.equal(headerCheck({sha256:"x",checkedAt:at},null).last_modified,"missing");
  const withRows=(r,rs)=>({...r,profile:{row_set:rs}}),{profile:_p,...prevNoRows}=prev;
  const ch=contentHistory(withRows({sha256:"bbb",checkedAt:at},"rs2"),withRows(prev,"rs1"));
  assert.deepEqual([ch.content_since,ch.content_changed_at,ch.changed_after],[at,at,prev.checkedAt]);
  // a previous run without row fingerprints: no change claimed either way
  const old=contentHistory(withRows({sha256:"bbb",checkedAt:at},"rs2"),prevNoRows);
  assert.deepEqual([old.content_changed_at,old.content_since,old.unchanged],[null,at,undefined]);
  // same rows, other order: not a change, flagged; headers judged neither way
  const pr={...prev,profile:{row_set:"rs1"}},re={sha256:"ccc",checkedAt:at,serverDate:date,lastModified:"Thu, 13 Nov 2026 10:00:00 GMT",etag:'"e2"',profile:{row_set:"rs1"}};
  const rh=contentHistory(re,pr);
  assert.equal(rh.unchanged,true);assert.equal(rh.row_order_unstable,true);assert.equal(rh.content_since,prev.content_since);assert.equal(rh.content_changed_at,null);
  assert.deepEqual(headerCheck(re,pr).issues,[]);
  // the flag sticks on later identical runs
  assert.equal(contentHistory({sha256:"ccc",checkedAt:"2026-11-21T01:00:00Z",profile:{row_set:"rs1"}},{...re,...rh}).row_order_unstable,true);
}

// 5. cards from the content: misleading headers are ignored, a catalogue date the file never followed does not count
{
  const rec={id:"r",frequency:"MONTHLY",updatedAt:"2026-11-10"},prof=profileColumns("a;b\n1;2\n",{bytesRead:8,totalBytes:8});
  const base={url:"u",bytesRead:8,totalBytes:8};
  // catalogue says updated 10 Nov, bytes identical since 1 Sep, Last-Modified generated per request
  let card=buildCard(rec,prof,{now:"2026-11-14T00:00:00Z",file:{...base,lastModified:"Sat, 14 Nov 2026 01:00:00 GMT",headerCheck:{last_modified:"request_time",issues:["last_modified_is_request_time"],last_modified_usable:false},
    content:{since:"2026-09-01T01:00:00Z",observedSince:"2026-08-01T01:00:00Z",lastModifiedUsable:false}}});
  assert.equal(card.freshness.metadata_date_not_reflected_in_file,true);assert.equal(card.freshness.file_changed,null);assert.equal(card.freshness.file_header_ignored,"2026-11-14");
  assert.equal(card.freshness.status,"overdue");assert.equal(card.freshness.at_least,true);assert.equal(card.freshness.last_change,"2026-09-01");
  const texts=card.facts.map(f=>f.text).join("\n");
  assert.match(texts,/Catalogue last updated: 2026-11-10/);
  assert.ok(!card.disagreements.some(d=>d.kind==="catalogue_date_not_in_file"));
  assert.match(texts,/Data content unchanged in checks since at least 2026-09-01 \(29 days beyond/);
  assert.match(texts,/Last-Modified date is the time of each request/);
  // unchanged only since our first sight and nothing else: never "current"
  card=buildCard({id:"r",frequency:"ANNUAL"},prof,{now:"2026-11-14T00:00:00Z",file:{...base,content:{since:"2026-11-07T01:00:00Z",observedSince:"2026-11-07T01:00:00Z"}}});
  assert.equal(card.freshness.status,"unknown");
  // a change seen by the check counts as a change
  card=buildCard({id:"r",frequency:"MONTHLY",updatedAt:"2026-06-01"},prof,{now:"2026-11-14T00:00:00Z",file:{...base,content:{since:"2026-11-14T01:00:00Z",changedAt:"2026-11-14T01:00:00Z",changedAfter:"2026-11-07T01:00:00Z",observedSince:"2026-10-01T01:00:00Z"}}});
  assert.equal(card.freshness.status,"current");assert.equal(card.freshness.last_change_basis,"content change seen");
  assert.match(card.facts.map(f=>f.text).join("\n"),/content changed between 2026-11-07 and 2026-11-14/);
}

// A catalogue edit is not a data-quality warning, even for a historical dataset.
{
  const csv="year;value\n2018;1\n2019;2\n",prof=profileColumns(csv,{bytesRead:csv.length,totalBytes:csv.length});
  const card=buildCard({id:"r",updatedAt:"2026-11-23"},prof,{now:"2026-11-24T00:00:00Z",file:{content:{since:"2026-11-16T00:00:00Z",rowOrderUnstable:true}}});
  assert.deepEqual(card.disagreements,[]);
  const html=renderCard(card);
  assert.match(html,/Catalogue last updated: 2026-11-23/);
  assert.match(html,/Data content unchanged in checks since at least 2026-11-16/);
  assert.doesNotMatch(html,/card-disagree|byte-for-byte/);
  const docs=[{id:"r",dg:2}];backfillDocs(docs,new Map([["r",card]]));
  assert.equal(docs[0].dg,undefined);
  const trust=trustSummary({u:"2026-11-23"},{},card,card.coverage.time);
  assert.equal(trust.disagreements,undefined);
  assert.ok(trust.checked_by_this_service.some(t=>t.includes("unchanged in checks since at least 2026-11-16")));
  assert.ok(trust.stated_by_publisher_only.includes("Catalogue last updated: 2026-11-23."));
  const mismatch=buildCard({id:"r",declaredPeriod:{s:"2025",e:"2026"}},prof);
  assert.ok(mismatch.disagreements.some(d=>d.kind==="declared_period_not_in_file"));
}

// 6. merging runs: a failure keeps last week's profile; stale profiles expire
{
  const now=Date.parse("2026-11-20T00:00:00Z"),ok={url:"u1",profile:{rows:1},checkedAt:"2026-11-13T00:00:00Z"};
  const m=mergeRuns(new Map([["u1",ok],["u2",{url:"u2",profile:{rows:2},checkedAt:"2026-08-01T00:00:00Z"}]]),
    [new Map([["u1",{url:"u1",error:"timeout",checkedAt:"2026-11-20T00:00:00Z"}]]),new Map([["u3",{url:"u3",too_large:true}]])],{now});
  assert.equal(m.get("u1").profile.rows,1);assert.equal(m.get("u1").last_error,"timeout");
  assert.equal(m.has("u2"),false,"a profile older than eight weeks is dropped");assert.equal(m.get("u3").too_large,true);
}

// 8. slow but steady streams finish; a stalled one is given up; hosts that refuse the checker are not hammered
{
  const rowsCsv="a;b\n"+Array.from({length:40},(_,i)=>i+";x").join("\n")+"\n";
  const srv=http.createServer((req,res)=>{
    res.writeHead(200,{"content-type":"text/csv"});
    if(req.url==="/slow.csv"){let i=0;const t=setInterval(()=>{res.write(rowsCsv.slice(i,i+20));i+=20;if(i>=rowsCsv.length){clearInterval(t);res.end()}},40);return}
    if(req.url==="/stall.csv"){res.write("a;b\n1;x\n");return}   // never ends
    res.end(rowsCsv);
  });
  await new Promise(r=>srv.listen(0,"127.0.0.1",r));
  const b="http://127.0.0.1:"+srv.address().port;
  try{
    // ~1 s in total, never more than 150 ms between bytes: a 300 ms idle limit lets it finish, an old-style total limit would not
    const slow=await checkFile({url:b+"/slow.csv",fmt:"CSV"},{idleMs:300,timeoutMs:20000});
    assert.equal(slow.profile?.rows,40,"steady stream read to the end");
    const stall=await checkFile({url:b+"/stall.csv",fmt:"CSV"},{idleMs:300,timeoutMs:20000});
    assert.equal(stall.error,"stalled");
    const total=await checkFile({url:b+"/slow.csv",fmt:"CSV"},{idleMs:5000,timeoutMs:300});
    assert.equal(total.error,"timeout");
  }finally{srv.closeAllConnections?.();srv.close()}

  const g=createHostGate({after:3});
  for(let i=0;i<2;i++)g.record("a.be",{error:"HTTP 503"});
  assert.equal(g.refused("a.be"),null,"two refusals are not yet a pattern");
  g.record("a.be",{error:"HTTP 503"});assert.equal(g.refused("a.be"),"HTTP 503");
  g.record("b.be",{});for(let i=0;i<5;i++)g.record("b.be",{error:"UND_ERR_CONNECT_TIMEOUT"});
  assert.equal(g.refused("b.be"),null,"a host that answered once is never written off");
  for(let i=0;i<2;i++)g.record("c.be",{error:"HTTP 403"});g.record("c.be",{error:"HTTP 404"});g.record("c.be",{error:"HTTP 403"});
  assert.equal(g.refused("c.be"),null,"refusals must be in a row");
  const rh=refusedHosts([{url:"https://a.be/1",error:"HTTP 503"},{url:"https://a.be/2",error:"host_refused",refused_with:"HTTP 503"},{url:"https://a.be/3",profile:{}},{url:"https://z.be/1",error:"HTTP 404"}]);
  assert.deepEqual(rh,{"a.be":{files:2,refusal:"HTTP 503"}});
}

// 7. one file per dataset, public URLs only, shards split by host
const work=loadWork([
  {id:"a",distributions:[{format:"JSON",url:"https://x.be/a.json"},{format:"CSV",url:"https://x.be/a.csv"},{format:"CSV",url:"https://x.be/a_nl.csv"}]},
  {id:"b",distributions:[{format:"CSV",url:"http://127.0.0.1/b.csv"}]},
  {id:"c",tier:"broken",distributions:[{format:"CSV",url:"https://y.be/c.csv"}]},
]);
assert.deepEqual(work.map(w=>w.url),["https://x.be/a_nl.csv"]);
const n=4,urls=Array.from({length:40},(_,i)=>"https://h"+i+".be/f.csv");
for(const u of urls)assert.equal([1,2,3,4].filter(i=>inShard(u,[i,n])).length,1,"every host lands in exactly one shard");
assert.equal(inShard("https://h1.be/a.csv",[2,n]),inShard("https://h1.be/b.csv",[2,n]),"same host, same shard");

console.log(JSON.stringify({ok:true,"full-check":"stream/row-set/headers/history/cap/html/cards/merge/shards",duplicates:streamed.duplicate_rows}));

{
  const bad='a;b\n1;ok\n2;"unfinished\n';

  for(const [body,kind] of [["<ServiceException>Access denied</ServiceException>","XML"],["[1,2]\n[3,4]\n","JSON"]]){
    const rejected=await checkFile({url:"https://example.org/error.csv",fmt:"CSV",ds:"fixture",prov:"fixture"},{fetchImpl:async()=>new Response(body,{headers:{"content-type":"text/csv"}})});
    assert.match(rejected.error,new RegExp(kind+" document"));
    assert.equal(rejected.profile,undefined);
    assert.equal(rejected.sha256,undefined);
  }
  const w={url:"https://example.org/evidence.csv",fmt:"CSV",ds:"fixture",prov:"fixture"};
  const result=await checkFile(w,{fetchImpl:async()=>new Response(bad)});
  assert.match(result.error,/malformed delimited records/);
  assert.equal(result.profile,undefined);assert.equal(result.sha256,undefined);
  const partial=await checkFile(w,{fetchImpl:async()=>new Response("a;b\n1;2\n",{status:206,headers:{"content-range":"bytes 0-7/100"}})});
  assert.match(partial.error,/partial HTTP/);assert.equal(partial.profile,undefined);
  const short=await checkFile(w,{fetchImpl:async()=>new Response("a;b\n1;2\n",{headers:{"content-length":"100"}})});
  assert.match(short.error,/incomplete HTTP body/);
  const bounded=profileColumns(bad,{bytesRead:bad.length,totalBytes:bad.length+100});
  assert.equal(bounded.rows,1);assert.equal(bounded.rows_exact,false);
  assert.equal(bounded.parse_evidence.partial_tail_discarded,true);
}

{
  const w={url:"https://example.org/migration.csv",fmt:"CSV",ds:"migration",prov:"fixture"};
  const csv="year;value\n2024;1\n2025;2\n";
  const fresh=await checkFile(w,{fetchImpl:async()=>new Response(csv)});
  const legacy={...fresh,checkedAt:"2026-12-05T00:00:00Z",sha256:"old-bytes",profile:{...fresh.profile,profile_version:undefined,rows:100},change:{seen_at:"2026-12-05T00:00:00Z",alerts:["rows_dropped"]}};
  const reset=await checkFile(w,{fetchImpl:async()=>new Response(csv),previous:legacy});
  assert.equal(reset.profile.profile_version,"2");
  assert.equal(reset.baseline_reset.reason,"profile_parser_version_changed");
  assert.equal(reset.change,undefined);
  assert.equal(reset.content_changed_at,null);
  assert.equal(reset.header_check.compared_with,undefined);
  const rec={id:"migration",distributions:[{url:w.url,format:"CSV"}]};
  const old=buildCards([rec],new Map([[w.url,legacy]]),new Map()).get(rec.id);
  assert.equal(old.validation.status,"historical_unvalidated");
  assert.equal(old.file.historical_rows,100);
  assert.equal(old.file.rows_exact,false);
  assert.equal(old.coverage.time,null);
  assert.equal(old.last_change_seen,undefined);
  assert.match(renderCard(old),/Historical file inspection/);
  const docs=[{id:rec.id,y:[2020,2026],ym:1,fy:[2020,2026],ld:"2026-01-01",dg:1}];
  backfillDocs(docs,new Map([[rec.id,old]]));
  assert.deepEqual(docs,[{id:rec.id}]);
  const current=buildCards([rec],new Map([[w.url,fresh]]),new Map([[w.url,legacy]])).get(rec.id);
  assert.equal(current.validation.status,"validated");
  assert.equal(current.file.rows,2);assert.equal(current.schema.changed_since,undefined);
  // A verified old profile must not resurrect a currently held distribution.
  const alternative="https://example.org/verified-alternative.csv",profiles=new Map([[w.url,fresh],[alternative,{...fresh,url:alternative}]]);
  for(const flags of [{fm:1},{fu:1},{format_warning:"observed mismatch"},{a:"service"}]){
    const held={...rec,distributions:[{url:w.url,format:"CSV",...flags}]};
    assert.equal(buildCards([held],profiles,new Map()).has(rec.id),false);
    const fallback={...held,distributions:[...held.distributions,{url:alternative,format:"CSV"}]};
    assert.equal(buildCards([fallback],profiles,new Map()).get(rec.id).file.url,alternative);
  }
  const rejected={...fresh,error:"non-delimited payload: JSON document"};
  assert.equal(buildCards([rec],new Map([[w.url,rejected]]),new Map()).has(rec.id),false);

  const prefix={...fresh,profile:profileColumns(csv,{bytesRead:csv.length,totalBytes:csv.length+100})};
  assert.equal(mergeFull(new Map([[w.url,prefix]]),new Map([[w.url,legacy]])).get(w.url),prefix);
  const malformed={url:w.url,error:"malformed delimited records: 1 invalid records; no exact profile",checkedAt:fresh.checkedAt};
  assert.equal(mergeRuns(new Map([[w.url,legacy]]),[new Map([[w.url,malformed]])]).get(w.url).profile,undefined);
  assert.equal(mergeFull(new Map([[w.url,malformed]]),new Map([[w.url,legacy]])).has(w.url),false);
  const failed={...fresh,last_attempt:"2026-12-07T00:00:00Z",last_error:"timeout"};
  const retained=buildCards([rec],new Map([[w.url,failed]]),new Map()).get(rec.id);
  assert.equal(retained.validation.status,"validated_historical_read");
  assert.match(renderCard(retained),/latest attempt failed/);
}

// A full-file monitor must not interpret a limited service sample as a baseline.
{
  const result=await checkFile({url:"https://example.org/wfs?service=WFS&request=GetFeature&Count=10",fmt:"CSV"},{fetchImpl:async()=>{throw new Error("must not fetch")}});
  assert.match(result.error,/limited API distribution/);
  assert.equal(result.profile,undefined);
}


{
  const a={id:"harvest:a",distributions:[{format:"CSV",url:"https://x.be/a.csv"}]},b={id:"harvest:b",distributions:[{format:"CSV",url:"https://x.be/b.csv"}]};
  const alias={...a,id:"national:alias"};
  assert.deepEqual(targetedWork([a,b,alias],"national:alias").map(x=>[x.ds,x.url]),[["national:alias","https://x.be/a.csv"]]);
  assert.equal(targetedWork([a,b],"").length,2);
  assert.throws(()=>targetedWork([a,b],"https://x.be/a.csv"),/Unknown catalogue dataset ID/);
  assert.throws(()=>targetedWork([a,b],"harvest:a,harvest:a"),/distinct/);
  assert.throws(()=>targetedWork([a,b,{id:"missing"}],"missing"),/No eligible tabular distribution/);
  const now=Date.parse("2026-12-10T00:00:00Z");
  const old={url:"https://x.be/a.csv",profile:{rows:10},checkedAt:"2026-12-06T00:00:00Z"};
  const unrelated={url:"https://x.be/b.csv",profile:{rows:4},checkedAt:"2026-01-01T00:00:00Z"};
  const refused={url:"https://y.be/c.csv",error:"HTTP 403"};
  const fresh={...old,profile:{rows:11},checkedAt:"2026-12-10T00:00:00Z"};
  const previous=new Map([old,unrelated,refused].map(x=>[x.url,x]));
  const result=mergeRuns(previous,[new Map([[fresh.url,fresh]])],{now,preserveUnselected:true});
  assert.equal(result.get(old.url).profile.rows,11);
  assert.deepEqual(result.get(unrelated.url),unrelated);
  assert.deepEqual(result.get(refused.url),refused);
  assert.equal(mergeRuns(previous,[new Map([[fresh.url,fresh]])],{now}).has(unrelated.url),false);
  const failure={url:old.url,error:"HTTP 503",checkedAt:fresh.checkedAt};
  assert.equal(mergeRuns(previous,[new Map([[failure.url,failure]])],{now,preserveUnselected:true}).get(old.url).last_error,"HTTP 503");
}
