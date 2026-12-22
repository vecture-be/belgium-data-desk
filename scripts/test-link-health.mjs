import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { annotateItems, loadProbes, loadFormatEvidence } from "./apply-link-health.mjs";
import { carryForward, createHostGate, limiter, retryAfterMs, runProbes } from "./probe-links.mjs";

const dir=fs.mkdtempSync(path.join(os.tmpdir(),"lh-")),file=path.join(dir,"p.jsonl");
const rows=[
  {url:"https://a.example/ok.csv",fmt:"CSV",status:206,sniff:"delimited",cors:"*",checkedAt:"2026-10-02T01:00:00Z"},
  {url:"https://a.example/page.csv",fmt:"CSV",status:200,sniff:"html",checkedAt:"2026-10-02T01:00:01Z"},
  {url:"https://a.example/gone.csv",fmt:"CSV",status:404,checkedAt:"2026-10-02T01:00:02Z"}
];
fs.writeFileSync(file,rows.map(r=>JSON.stringify(r)).join("\n")+"\nnot json\n");
const {byUrl,at}=loadProbes(file);
assert.equal(byUrl.size,3);assert.equal(at,"2026-10-02");
assert.equal(byUrl.get("https://a.example/ok.csv").ok,true);
assert.equal(byUrl.get("https://a.example/page.csv").formatMatch,false);
assert.equal(loadProbes(path.join(dir,"missing.jsonl")).byUrl.size,0);
// Only answers about the link itself count: a probe that was blocked, throttled or timed out says nothing about the file.
const file2=path.join(dir,"p2.jsonl");
fs.writeFileSync(file2,[
  {url:"https://b.example/timeout.csv",fmt:"CSV",error:"TimeoutError"},
  {url:"https://b.example/reset.csv",fmt:"CSV",error:"ECONNRESET"},
  {url:"https://b.example/forbidden.csv",fmt:"CSV",status:403},
  {url:"https://b.example/throttled.csv",fmt:"CSV",status:429},
  {url:"https://b.example/down.csv",fmt:"CSV",status:503},
  {url:"https://b.example/gone.csv",fmt:"CSV",status:410},
  {url:"https://nohost.example/x.csv",fmt:"CSV",error:"ENOTFOUND"},
  // a line already interpreted by probe-links.mjs keeps its raw status and error, so the rule still applies
  {url:"https://b.example/interpreted-timeout.csv",fmt:"CSV",error:"TimeoutError",ok:false,formatMatch:null}
].map(r=>JSON.stringify(r)).join("\n")+"\n");
assert.deepEqual([...loadProbes(file2).byUrl.keys()].sort(),["https://b.example/gone.csv","https://nohost.example/x.csv"],"inconclusive probes are left out");

const d=(url,format="CSV")=>({url,format});
const items=[
  {id:"1",distributions:[d("https://a.example/ok.csv")]},
  {id:"2",distributions:[d("https://a.example/page.csv")]},
  {id:"3",distributions:[d("https://a.example/gone.csv")]},
  {id:"4",distributions:[d("https://b.example/never-probed.csv")]},
  {id:"5",distributions:[d("https://c.example/map","WMS")]},
  {id:"6",distributions:[d("https://a.example/gone.csv"),d("https://a.example/ok.csv")]}
];
assert.equal(annotateItems(items,byUrl),4);
const by=Object.fromEntries(items.map(i=>[i.id,i]));
assert.equal(by[1].tier,"ready");assert.equal(by[1].probe.ok,1);assert.equal(by[1].probe.cors,1);
assert.equal(by[2].tier,"download","HTML served as CSV must not earn READY");assert.equal(by[2].probe.mm,1);
assert.equal(by[3].tier,"broken");
assert.equal(by[4].tier,"download");assert.equal(by[4].probe,undefined,"unprobed records carry no probe claim");
assert.equal(by[5].tier,"service");
assert.equal(by[6].tier,"ready","one working file is enough");assert.equal(by[6].probe.n,2);assert.equal(by[6].probe.ok,1);
annotateItems(items,byUrl);assert.equal(by[1].probe.n,1,"idempotent");
{
  const same="https://a.example/ok.csv",item={id:"different-format",distributions:[d(same,"XLSX")]};
  annotateItems([item],byUrl,null,new Map([[same,{at:"2026-12-01",mismatch:false,expected_format:"CSV"}]]));
  assert.equal(item.tier,"download");assert.equal(item.distributionChecks[same].link.applies_to_declared_format,false);
  assert.equal(item.distributionChecks[same].format.applies_to_declared_format,false);
}
{
  const {loadColumns}=await import("./apply-link-health.mjs");
  const p1=path.join(dir,"schema-new.jsonl"),p2=path.join(dir,"schema-old.jsonl"),url="https://p.example/s.csv",invalid="https://p.example/invalid.csv";
  const row=(url,at,name)=>({url,checkedAt:at,profile:{profile_version:"2",rows:2,columns:[{name}]}});
  fs.writeFileSync(p1,[row(url,"2026-12-08T01:00:00Z","new"),{url:invalid,checkedAt:"2026-12-08T01:00:00Z",error:"non-delimited payload: ZIP/XLSX"}].map(JSON.stringify).join("\n"));
  fs.writeFileSync(p2,[{...row(url,"2026-12-07T01:00:00Z","old"),full:true},row(invalid,"2026-12-07T01:00:00Z","obsolete")].map(JSON.stringify).join("\n"));
  for(const order of [[p1,p2],[p2,p1]]){const columns=loadColumns(order);assert.equal(columns.get(url)[0].name,"new");assert.equal(columns.has(invalid),false)}
}
// A PAGE reachability probe is not a verified file signature. Out-of-order
// probe logs and a later format check retain separate evidence dates.
{
  const url="https://p.example/table.xlsx",csv="https://p.example/old.csv",now="https://p.example/new.csv",pfile=path.join(dir,"ordered.jsonl");
  fs.writeFileSync(pfile,[
    {url,fmt:"PAGE",status:200,sniff:"html",checkedAt:"2026-12-06T01:00:00Z"},
    {url,fmt:"XLSX",status:404,checkedAt:"2026-12-01T01:00:00Z"},
    {url,fmt:"XLSX",status:403,checkedAt:"2026-12-08T01:00:00Z"}
  ].map(JSON.stringify).join("\n"));
  const p=loadProbes(pfile).byUrl;
  assert.equal(p.get(url).at,"2026-12-06");
  assert.equal(p.get(url).formatMatch,null);
  const x={id:"page",distributions:[d(url,"XLSX")],fields:[{name:"obsolete"}],schemaOrigin:"observed-file-header",fieldsFrom:csv};
  annotateItems([x],p,null,new Map([[url,{at:"2026-12-07T01:00:00Z",mismatch:true}]]));
  assert.equal(x.probe.matched,0);assert.equal(x.probe.uncheckedFormat,1);
  assert.equal(x.fields,undefined,"removed distribution cannot support current column list");
  assert.equal(x.distributionChecks[url].link.expected_format,"PAGE");
  assert.equal(x.distributionChecks[url].link.format_match,null);
  assert.equal(x.distributionChecks[url].format.match,false);
  assert.deepEqual(x.formatMismatchUrls,[url]);
  x.distributions=[d(now)];x.streamCheck=[{url}];
  annotateItems([x],p);
  assert.equal(x.distributionChecks,undefined);assert.equal(x.probe,undefined);
  assert.equal(x.streamCheck,undefined);assert.equal(x.formatMismatchUrls,undefined);
}
// File format and link availability are independent; compare positive evidence by time.
{
  const url="https://a.example/indicator.csv", recovered="https://a.example/recovered.csv",
        gone="https://a.example/gone-now.csv", unseen="https://a.example/unprobed.csv";
  const probePath=path.join(dir,"format-probe.jsonl"),fullPath=path.join(dir,"format-full.jsonl");
  const write=(file,rows)=>fs.writeFileSync(file,rows.map(r=>JSON.stringify(r)).join("\n")+"\n");
  write(probePath,[
    {url,fmt:"CSV",status:200,sniff:"delimited",checkedAt:"2026-11-29T01:00:00Z"},
    {url:recovered,fmt:"CSV",status:200,sniff:"delimited",checkedAt:"2026-12-05T05:00:00Z"},
    {url:gone,fmt:"CSV",status:404,checkedAt:"2026-12-05T05:00:00Z"},
  ]);
  write(fullPath,[
    {url,fmt:"CSV",full:true,checkedAt:"2026-12-05T02:00:00Z",profile:{rows:49,columns:[{name:"PK\u0003\u0004"}]}},
    {url:recovered,fmt:"CSV",full:true,checkedAt:"2026-12-05T02:00:00Z",error:"non-delimited payload: ZIP/XLSX"},
    {url:gone,fmt:"CSV",full:true,checkedAt:"2026-12-04T02:00:00Z",profile:{rows:2,columns:[{name:"year"}]}},
    {url:unseen,fmt:"CSV",full:true,checkedAt:"2026-12-05T02:00:00Z",error:"non-delimited payload: ZIP/XLSX"},
    {url,fmt:"CSV",full:true,checkedAt:"2026-12-05T06:00:00Z",error:"timeout"},
  ]);
  const evidence=loadFormatEvidence([probePath,fullPath]);
  assert.equal(evidence.get(url).mismatch,true);
  assert.equal(evidence.get(recovered).mismatch,false);
  assert.equal(evidence.get(unseen).mismatch,true);
  const items=[{id:"bad",distributions:[d(url)],fields:[{name:"old"}],schemaOrigin:"observed-file-header",fieldsFrom:url},
    {id:"recovered",distributions:[d(recovered)],formatMismatchUrls:[recovered]},
    {id:"gone",distributions:[d(gone)]},{id:"unseen",distributions:[d(unseen)]}];
  annotateItems(items,loadProbes(probePath).byUrl,new Map(),evidence);
  assert.deepEqual(items[0].formatMismatchUrls,[url]);assert.equal(items[0].fields,undefined);
  assert.equal(items[0].probe.mm,0,"original link probe history stays intact");
  assert.notEqual(items[0].tier,"ready");
  assert.equal(items[1].formatMismatchUrls,undefined);assert.equal(items[1].tier,"ready");
  assert.equal(items[2].tier,"broken","older good format does not revive a gone link");
  assert.deepEqual(items[3].formatMismatchUrls,[unseen]);assert.equal(items[3].probe,undefined);
}
// Do not propagate a format assertion across unchecked locale alternatives.
{
  const en="https://indicators.be/en/x/G10_POV/download+csv",nl="https://indicators.be/nl/x/G10_POV/download+csv",fr="https://indicators.be/fr/x/G10_POV/download+csv";
  const other="https://indicators.be/nl/x/G04_DSK/download+csv",foreign="https://other.example/nl/x/G10_POV/download+csv",query=en+"?v=2";
  const item={id:"indicator",distributions:[en,nl,fr,other,foreign,query].map(u=>d(u)),fields:[{name:"old"}],schemaOrigin:"observed-file-header",fieldsFrom:nl};
  const positive=new Map([[en,{at:"2026-12-07",mismatch:true}],[fr,{at:"2026-12-07",mismatch:false}]]);
  annotateItems([item],new Map(),new Map([[nl,[{name:"old"}]]]),positive);
  assert.deepEqual(item.formatMismatchUrls,[en]);
  assert.deepEqual(item.formatUnverifiedUrls,[nl]);
  assert.equal(item.fields,undefined);
  annotateItems([item],new Map(),null,new Map([...positive,[nl,{at:"2026-12-08",mismatch:false}]]));
  assert.equal(item.formatUnverifiedUrls,undefined,"independent positive evidence releases the hold");
  annotateItems([item],new Map(),null,new Map([[en,{at:"2026-12-09",mismatch:false}]]));
  assert.equal(item.formatMismatchUrls,undefined);
  assert.equal(item.formatUnverifiedUrls,undefined);
}
console.log("link health tests passed");
// LDES endpoints: answered with stream vocabulary, answered otherwise, gone, or (timeout) no claim at all
{
  const f3=path.join(dir,"p3.jsonl");
  fs.writeFileSync(f3,[
    {url:"https://s.example/ldes/a",fmt:"LDES",status:200,sniff:"ldes",checkedAt:"2026-11-10T01:00:00Z"},
    {url:"https://s.example/ldes/b",fmt:"LDES",status:200,sniff:"json",checkedAt:"2026-11-10T01:00:00Z"},
    {url:"https://s.example/ldes/c",fmt:"LDES",status:404,checkedAt:"2026-11-10T01:00:00Z"},
    {url:"https://s.example/ldes/d",fmt:"LDES",error:"UND_ERR_CONNECT_TIMEOUT",checkedAt:"2026-11-10T01:00:00Z"}
  ].map(r=>JSON.stringify(r)).join("\n")+"\n");
  const items=["a","b","c","d"].map(k=>({id:k,distributions:[{url:"https://s.example/ldes/"+k,format:"LDES"}]}));
  annotateItems(items,loadProbes(f3).byUrl);
  assert.deepEqual(items.map(i=>i.streamCheck?.[0]?.result??null),["stream","not_a_stream","unreachable",null]);
  assert.equal(items[2].streamCheck[0].status,404);
}
console.log("ldes stream check tests passed");

// probe-links: transient retry, short-circuiting error bodies, and host-refusal circuit breaker
{
  let flakyHits=0,errBodyDrained=0,refusedHits=0;
  const srv=http.createServer((req,res)=>{
    if(req.url==="/flaky.csv"){
      flakyHits++;
      if(flakyHits===1){res.writeHead(503);return res.end("busy")}
      res.writeHead(200,{"content-type":"text/csv"});return res.end("a,b\n1,2\n");
    }
    if(req.url==="/missing.csv"){
      res.writeHead(404,{"content-type":"text/html"});
      res.write("<html>not found</html>");
      errBodyDrained++;
      return res.end();
    }
    if(req.url.startsWith("/refuse/")){
      refusedHits++;
      res.writeHead(403);
      return res.end("forbidden");
    }
    res.writeHead(404);res.end();
  });
  await new Promise(r=>srv.listen(0,"127.0.0.1",r));
  const base="http://127.0.0.1:"+srv.address().port;
  try{
    const g=createHostGate({after:2});
    g.record("a.be",{status:403});
    assert.equal(g.refused("a.be"),null);
    g.record("a.be",{status:403});
    assert.equal(g.refused("a.be"),"HTTP 403");
    g.record("b.be",{status:200});
    for(let i=0;i<3;i++)g.record("b.be",{status:403});
    assert.equal(g.refused("b.be"),null,"a host that succeeded is never written off");

    const {stats,results}=await runProbes(
      [
        {url:base+"/flaky.csv",fmt:"CSV",ds:"d1",prov:"P"},
        {url:base+"/missing.csv",fmt:"CSV",ds:"d2",prov:"P"},
      ],
      {retryDelayMs:0,concurrency:1}
    );
    assert.equal(flakyHits,2,"transient 503 is retried once");
    assert.equal(stats.retried,1);
    assert.equal(stats.ok,1);
    assert.equal(stats.broken,1);
    assert.equal(errBodyDrained,1);
    assert.equal(results.find(r=>r.url.endsWith("/missing.csv")).sniff,null,"error responses skip body sniffing");

    const refusedWork=Array.from({length:6},(_,i)=>({url:base+"/refuse/"+i+".csv",fmt:"CSV",ds:"r"+i,prov:"P"}));
    const r2=await runProbes(refusedWork,{retryDelayMs:0,refuseAfter:2,concurrency:1});
    assert.equal(refusedHits,2,"host gate stops requesting after threshold");
    assert.equal(r2.stats.hostRefused,4);
    assert.equal(r2.stats.inconclusive,6);
    assert.deepEqual(loadProbesFromMemory(r2.results).size,0,"host_refused probes stay inconclusive");
  }finally{srv.closeAllConnections?.();srv.close()}
}

// Spatial format evidence describes inspected bytes, never complete data.
{
 const {spatialPrefixEvidence}=await import("./spatial-prefix-evidence.mjs");
 const {interpretProbe}=await import("./curate.mjs");
 const {probe,curatedProbeUrl}=await import("./probe-links.mjs");
 const db=Buffer.alloc(100);db.write("SQLite format 3\0",0,"ascii");db.writeUInt32BE(0x47504b47,68);
 assert.equal(spatialPrefixEvidence(db).kind,"geopackage_header");
 db.writeUInt32BE(0,68);assert.equal(spatialPrefixEvidence(db).kind,"sqlite_header");
 const shp=Buffer.alloc(100);shp.writeInt32BE(9994,0);shp.writeInt32LE(1000,28);shp.writeInt32LE(5,32);
 assert.equal(spatialPrefixEvidence(shp).shape_type_code,5);
 const tiff=Buffer.alloc(64);tiff.write("II");tiff.writeUInt16LE(42,2);tiff.writeUInt32LE(8,4);tiff.writeUInt16LE(3,8);
 for(const [i,tag,value] of [[0,256,320],[1,257,200],[2,34735,1]]){
  const offset=10+12*i;tiff.writeUInt16LE(tag,offset);tiff.writeUInt16LE(4,offset+2);tiff.writeUInt32LE(1,offset+4);tiff.writeUInt32LE(value,offset+8);
 }
 const raster=spatialPrefixEvidence(tiff);
 assert.equal(raster.image_width,320);assert.equal(raster.image_height,200);assert.equal(raster.geotiff_tag_seen,true);
 assert.equal(spatialPrefixEvidence(tiff.subarray(0,8)).image_width,undefined);
 const zip=Buffer.alloc(40);zip.writeUInt32LE(0x04034b50,0);zip.writeUInt16LE(10,26);zip.write("a/data.shp",30);
 assert.deepEqual(spatialPrefixEvidence(zip).member_extensions_seen,["shp"]);
 const wfs='<wfs:WFS_Capabilities xmlns:wfs="http://www.opengis.net/wfs/2.0" version="2.0.0"><wfs:FeatureTypeList>';
 const exception='<ows:ExceptionReport xmlns:ows="http://www.opengis.net/ows/1.1"><ows:Exception/></ows:ExceptionReport>';
 const gml='<gml:FeatureCollection xmlns:gml="http://www.opengis.net/gml/3.2"></gml:FeatureCollection>';
 assert.equal(spatialPrefixEvidence(Buffer.from(gml)).kind,"gml_feature_collection");

 const capabilities='<wfs:WFS_Capabilities xmlns:wfs="http://www.opengis.net/wfs/2.0"><wfs:FeatureTypeList><!-- <wfs:FeatureType><wfs:Name>fake</wfs:Name></wfs:FeatureType> --><wfs:FeatureType><wfs:Name>water:stations</wfs:Name></wfs:FeatureType><wfs:FeatureType><wfs:Name>water:unfinished</wfs:Name>';
 assert.deepEqual(spatialPrefixEvidence(Buffer.from(capabilities)).advertised_feature_type_names_seen,["water:stations"]);
 const schema='<xsd:schema xmlns:xsd="http://www.w3.org/2001/XMLSchema"><xsd:element name="station" type="water:StationType"/><xsd:element name="level" type="xsd:double"/><!--<xsd:element name="fake"/>-->';
 assert.deepEqual(spatialPrefixEvidence(Buffer.from(schema)).element_declarations_seen,[{name:"station",declared_type:"water:StationType"},{name:"level",declared_type:"xsd:double"}]);
 const crs=gml.replace("</gml:FeatureCollection>",'<gml:Point srsName="urn:ogc:def:crs:EPSG::31370"/><!-- srsName="EPSG:9999" --></gml:FeatureCollection>');
 assert.deepEqual(spatialPrefixEvidence(Buffer.from(crs)).declared_srs_names_seen,["urn:ogc:def:crs:EPSG::31370"]);

 assert.equal(spatialPrefixEvidence(Buffer.from('<root><wfs:WFS_Capabilities/></root>')),null);
 assert.equal(spatialPrefixEvidence(Buffer.from('<!DOCTYPE root SYSTEM "example"><root/>')),null);
 const url="https://spatial.example/ows?SERVICE=WFS";
 const probeUrl=curatedProbeUrl(url);
 assert.equal(new URL(probeUrl).searchParams.get("request"),"GetCapabilities");
 assert.equal(curatedProbeUrl("https://spatial.example/ows?SERVICE=WFS&REQUEST=DescribeFeatureType"),"https://spatial.example/ows?SERVICE=WFS&REQUEST=DescribeFeatureType");
 const input={url,probeUrl,fmt:"WFS",ds:"test:spatial"};
 const result=await probe(input,{fetchImpl:async()=>new Response(wfs,{headers:{"content-type":"text/xml"}})});
 assert.equal(result.spatial.kind,"ogc_capabilities");assert.equal(result.spatial.service,"WFS");
 assert.equal(result.probe_url,probeUrl);assert.equal(interpretProbe(result).formatMatch,true);
 assert.equal(interpretProbe({...result,fmt:"WMS"}).formatMatch,false);
 const bad=await probe(input,{fetchImpl:async()=>new Response(exception)});
 assert.equal(bad.spatial.kind,"ogc_exception");assert.equal(interpretProbe(bad).formatMatch,false);
 assert.equal(interpretProbe({fmt:"GML",status:200,sniff:"xml"}).formatMatch,null);
 const file=path.join(dir,"spatial-probe.jsonl");
 fs.writeFileSync(file,JSON.stringify(result)+"\n");
 const item={id:"test:spatial",distributions:[{url,format:"WFS"}]};
 annotateItems([item],loadProbes(file).byUrl);
 assert.equal(item.distributionChecks[url].spatial_prefix.service,"WFS");
 assert.equal(item.distributionChecks[url].spatial_prefix.probed_url,probeUrl);
 assert.equal(item.distributionChecks[url].spatial_prefix.checked_on,result.checkedAt);
}

function loadProbesFromMemory(rows){
  const f=path.join(os.tmpdir(),"lh-mem-"+process.pid+".jsonl");
  fs.writeFileSync(f,rows.map(r=>JSON.stringify(r)).join("\n")+"\n");
  try{return loadProbes(f).byUrl}finally{fs.rmSync(f,{force:true})}
}
console.log("probe-links resilience tests passed");

{
  const {probe}=await import("./probe-links.mjs");
  const w={url:"https://example.org/records.csv",fmt:"CSV",ds:"fixture",prov:"fixture"};
  const body='a;b\n1;ok\n2;"first\nsecond';
  const p=await probe(w,{fetchImpl:async()=>new Response(body,{status:206,headers:{"content-type":"text/csv","content-range":"bytes 0-"+(Buffer.byteLength(body)-1)+"/*"}})});
  assert.equal(p.complete,false);
  assert.equal(p.profile.rows,1);assert.equal(p.profile.rows_exact,false);
  const wrong=await probe(w,{fetchImpl:async()=>new Response(body,{status:206,headers:{"content-range":"bytes 10-99/100"}})});
  assert.match(wrong.error,/unverified initial/);assert.equal(wrong.profile,undefined);
  const full=await probe(w,{fetchImpl:async()=>new Response("a;b\n1;2",{status:200,headers:{"content-type":"text/csv"}})});
  assert.equal(full.complete,true);assert.equal(full.profile.rows,1);assert.equal(full.profile.rows_exact,true);
}

{
  const {loadColumns,loadFormatEvidence}=await import("./apply-link-health.mjs");
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"profile-evidence-")),file=path.join(dir,"profiles.jsonl");
  const url="https://example.org/legacy.csv",fresh="https://example.org/new.csv",bad="https://example.org/malformed.csv";
  try{
    fs.writeFileSync(file,[
      {url,full:true,checkedAt:"2026-12-05T00:00:00Z",profile:{rows:5,columns:[{name:"old"}]}},
      {url:fresh,full:true,checkedAt:"2026-12-06T00:00:00Z",profile:{profile_version:"2",rows:5,columns:[{name:"new"}]}},
      {url:bad,full:true,checkedAt:"2026-12-06T00:00:00Z",error:"malformed delimited records: 1 invalid records; no exact profile"}
    ].map(r=>JSON.stringify(r)).join("\n"));
    const cols=loadColumns([file]);assert.equal(cols.has(url),false);assert.equal(cols.get(fresh)[0].name,"new");
    assert.equal(loadFormatEvidence([file]).has(bad),false);
  }finally{fs.rmSync(dir,{recursive:true,force:true})}
}

// probe-links: throttling slows a host down, silence gets a second pass, load is bounded, good results outlive a bad week
{
  assert.equal(retryAfterMs("3"),3000);assert.equal(retryAfterMs(null),null);assert.equal(retryAfterMs("soon"),null);
  assert.equal(retryAfterMs("Tue, 22 Dec 2026 10:00:05 GMT",Date.parse("2026-12-22T10:00:00Z")),5000);
  const csv=()=>new Response("a,b\n1,2\n",{status:200,headers:{"content-type":"text/csv"}});
  const links=(host,n)=>Array.from({length:n},(_,i)=>({url:"https://"+host+"/"+i+".csv",fmt:"CSV",ds:"d"+i,prov:"P"}));

  // a host that throttles more first requests than the refusal threshold is still read completely
  let hits=0,active=0,peakAfterThrottle=0;
  const throttled=await runProbes(links("busy.example",30),{retryDelayMs:1,refuseAfter:3,fetchImpl:async()=>{
    hits++;active++;if(hits>12)peakAfterThrottle=Math.max(peakAfterThrottle,active);
    await new Promise(r=>setTimeout(r,1));active--;
    return hits<=10?new Response("slow down",{status:429,headers:{"retry-after":"0"}}):csv();
  }});
  assert.equal(throttled.stats.ok,30);assert.equal(throttled.stats.hostRefused,0);
  assert.ok(throttled.stats.throttledHosts["busy.example"]>=5);
  assert.equal(peakAfterThrottle,1,"a throttled host continues one request at a time");

  // Retry-After is respected
  const times=[];
  await runProbes(links("wait.example",1),{retryDelayMs:0,fetchImpl:async()=>{times.push(Date.now());return times.length===1?new Response("",{status:429,headers:{"retry-after":"1"}}):csv()}});
  assert.ok(times[1]-times[0]>=950,"waited "+(times[1]-times[0])+" ms");

  // a host that throttles for ever is given up on, not hammered
  let never=0;
  const closed=await runProbes(links("closed.example",200),{retryDelayMs:0,refuseAfter:3,fetchImpl:async()=>{never++;return new Response("",{status:429})}});
  assert.equal(closed.results.length,200);assert.equal(closed.stats.ok,0);assert.equal(closed.stats.refusedWith["closed.example"],"HTTP 429");
  assert.ok(never<=60,"requests to a closed host: "+never);

  // silence at the start of the run does not write off a host that answers later
  let tries=0;const timeout=()=>{throw Object.assign(new Error("x"),{cause:{code:"UND_ERR_CONNECT_TIMEOUT"}})};
  const late=await runProbes(links("late.example",20),{retryDelayMs:0,refuseAfter:3,fetchImpl:async()=>{tries++;return tries<=10?timeout():csv()}});
  assert.equal(late.stats.ok,20);assert.equal(late.results.length,20,"every link is recorded exactly once");
  assert.equal(new Set(late.results.map(r=>r.url)).size,20);assert.equal(late.stats.secondPassHosts,1);
  const dead=await runProbes(links("dead.example",20),{retryDelayMs:0,refuseAfter:3,fetchImpl:async()=>timeout()});
  assert.equal(dead.results.length,20);assert.equal(dead.stats.inconclusive,20);assert.equal(dead.stats.refusedWith["dead.example"],"UND_ERR_CONNECT_TIMEOUT");

  // total load is bounded over all hosts
  let now=0,peak=0;
  await runProbes(Array.from({length:40},(_,i)=>links("h"+i+".example",2)).flat(),{retryDelayMs:0,maxConcurrent:5,fetchImpl:async()=>{now++;peak=Math.max(peak,now);await new Promise(r=>setTimeout(r,2));now--;return csv()}});
  assert.ok(peak<=5,"peak "+peak);
  const one=limiter(1);await assert.rejects(one(async()=>{throw Error("x")}));assert.equal(await one(async()=>7),7,"a failure frees its place");

  // out of time: recorded as not checked, never as broken
  const none=await runProbes(links("z.example",3),{deadlineMs:0,fetchImpl:async()=>csv()});
  assert.equal(none.stats.notChecked,3);assert.equal(none.stats.broken,0);assert.equal(loadProbesFromMemory(none.results).size,0);

  // the last conclusive result survives with its own date; a fresh verdict always wins; old evidence expires
  const at=Date.parse("2026-12-20T03:00:00Z"),good=(url,checkedAt)=>({url,fmt:"CSV",status:200,sniff:"delimited",ok:true,formatMatch:true,checkedAt});
  const kept=carryForward(
    [{url:"u:1",error:"host_refused"},{url:"u:2",status:404,checkedAt:"2026-12-20T02:00:00Z"},{url:"u:3",error:"host_refused"},{url:"u:4",status:429}],
    [good("u:1","2026-12-06T02:00:00Z"),good("u:1","2026-12-13T02:00:00Z"),good("u:2","2026-12-13T02:00:00Z"),good("u:3","2026-11-01T02:00:00Z"),{url:"u:4",status:503,checkedAt:"2026-12-13T02:00:00Z"},good("u:gone","2026-12-13T02:00:00Z")],{now:at});
  assert.deepEqual(kept.map(r=>[r.url,r.checkedAt,r.carried]),[["u:1","2026-12-13T02:00:00Z",true]]);
  assert.equal(loadProbesFromMemory([{url:"u:1",error:"host_refused",checkedAt:"2026-12-20T02:00:00Z"},...kept]).get("u:1").at,"2026-12-13");
}
console.log("probe-links pacing and carry-forward tests passed");

// A host with a rate limit is slowed down, then sped up again: early objections must not cost the rest of the run.
{
  const {runProbes,oldestFirst}=await import("./probe-links.mjs");
  let calls=0;
  const limited=async()=>++calls<=12&&calls%2?new Response("",{status:429}):new Response("a;b\n1;2\n",{status:200,headers:{"content-type":"text/csv"}});
  const work=Array.from({length:200},(_,i)=>({url:"https://limited.example/"+i+".csv",fmt:"CSV",ds:"x"+i}));
  const t0=Date.now(),r=await runProbes(work,{fetchImpl:limited,retryDelayMs:80,maxBackoffMs:400,maxGapMs:400,deadlineMs:8000});
  assert.equal(r.stats.notChecked,0,"a briefly throttled host is still checked in full");
  assert.equal(r.stats.ok,200);
  assert.ok(Date.now()-t0<8000);
  // links nobody could judge last time come first, then the oldest results
  const row=(url,checkedAt,status=200)=>({url,fmt:"CSV",status,sniff:"delimited",checkedAt});
  const order=oldestFirst(["new","old","never","failed"].map(url=>({url})),[row("new","2026-12-20T00:00:00Z"),row("old","2026-12-01T00:00:00Z"),{url:"failed",fmt:"CSV",error:"not_checked",checkedAt:"2026-12-21T00:00:00Z"}]);
  assert.deepEqual(order.map(w=>w.url),["never","failed","old","new"]);
  console.log("pace recovery and oldest-first tests passed");
}

// A refusal keeps the host's own explanation, and a catch-up run knows which links it can leave alone.
{
  const {runProbes,recentRows}=await import("./probe-links.mjs");
  const r=await runProbes([{url:"https://quota.example/a.csv",fmt:"CSV"}],{retryDelayMs:1,maxBackoffMs:2,fetchImpl:async()=>new Response("<b>Too many</b> requests",{status:429,headers:{"x-ratelimit-remaining":"0"}})});
  assert.equal(r.stats.objections["quota.example"],"requests left 0; Too many requests");
  const now=Date.parse("2026-12-23T00:00:00Z"),row=(url,checkedAt,extra={})=>({url,fmt:"CSV",status:200,sniff:"delimited",checkedAt,...extra});
  const kept=recentRows([row("a","2026-12-21T00:00:00Z"),row("a","2026-12-22T00:00:00Z"),row("old","2026-12-10T00:00:00Z"),{url:"b",fmt:"CSV",error:"host_refused",checkedAt:"2026-12-22T00:00:00Z"}],4,now);
  assert.deepEqual([...kept].map(([u,x])=>[u,x.checkedAt]),[["a","2026-12-22T00:00:00Z"]]);
  console.log("objection and catch-up tests passed");
}

// A used-up daily quota stops the requests to that host at once; a quota on one dataset skips only that dataset.
{
  const {runProbes,quotaOf}=await import("./probe-links.mjs");
  const body=(error)=>JSON.stringify({error,reset_time:new Date(Date.now()+6*3600000).toISOString(),call_limit:5000,limit_time_unit:"day"});
  const run=async error=>{let asked=0;
    const r=await runProbes(Array.from({length:40},(_,i)=>({url:"https://quota.example/"+i+".csv",fmt:"CSV"})),{retryDelayMs:1,maxBackoffMs:5,fetchImpl:async u=>{asked++;
      return error&&(error.includes("dataset")?String(u).endsWith("/3.csv"):true)?new Response(body(error),{status:429}):new Response("a;b\n1;2\n3;4\n",{status:200,headers:{"content-type":"text/csv"}})}});
    return{asked,...r};
  };
  const host=await run("You have exceeded the requests limit for anonymous users.");
  assert.ok(host.asked<=3,"asked "+host.asked);
  assert.equal(host.stats.notChecked,40);assert.equal(host.stats.hostRefused,0);assert.equal(host.stats.broken,0);
  assert.ok(host.stats.quotaUsedUp["quota.example"]);assert.ok(host.results.every(r=>r.quota_reset));
  const one=await run("You have exceeded your quota of 150 api calls per day on this dataset.");
  assert.equal(one.asked,40);assert.equal(one.stats.ok,39);assert.equal(one.stats.notChecked,1);assert.deepEqual(one.stats.quotaUsedUp,{});
  assert.equal(quotaOf("<html>busy</html>"),null);
  console.log("daily quota tests passed");
}
