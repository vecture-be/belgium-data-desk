// ZIP previews: the file list, the choice of table, each form of table, publishers with and without byte ranges, and archives without a table.
import assert from "node:assert/strict";
import { preparedName,withPrepared } from "./build-mcp-index.mjs";
import { mergeRows,within,zipKey } from "./read-zip-previews.mjs";
import fs from "node:fs";
import { randomBytes } from "node:crypto";
import { deflateRawSync, inflateSync } from "node:zlib";
import { closingList, describeContents, nameScores, openingFiles, opensWithText, rankArchives, readDbf, readGeoJsonStart, readGmlStart, readSqliteStart, tableKind, tablesIn } from "../zip-preview.mjs";
import { getDataset, previewDataset } from "../mcp-server.mjs";
import { buildRelayIndex, relayId } from "./relay-index-lib.mjs";
import { toDocs } from "./build-mcp-index.mjs";
import { makePreviewFile } from "../worker.mjs";
import { columnTarget } from "./read-columns.mjs";
import { NO_TABLE } from "../archive-contents.mjs";

const zip=files=>{
  const parts=[],dir=[];let at=0;
  for(const [name,text] of Object.entries(files)){
    const n=Buffer.from(name),raw=Buffer.from(text),d=deflateRawSync(raw),l=Buffer.alloc(30),c=Buffer.alloc(46);
    l.writeUInt32LE(0x04034b50,0);l.writeUInt16LE(8,8);l.writeUInt32LE(d.length,18);l.writeUInt32LE(raw.length,22);l.writeUInt16LE(n.length,26);
    c.writeUInt32LE(0x02014b50,0);c.writeUInt16LE(8,10);c.writeUInt32LE(d.length,20);c.writeUInt32LE(raw.length,24);c.writeUInt16LE(n.length,28);c.writeUInt32LE(at,42);
    parts.push(l,n,d);dir.push(c,n);at+=30+n.length+d.length;
  }
  const cd=Buffer.concat(dir),e=Buffer.alloc(22),k=Object.keys(files).length;e.writeUInt32LE(0x06054b50,0);e.writeUInt16LE(k,8);e.writeUInt16LE(k,10);e.writeUInt32LE(cd.length,12);e.writeUInt32LE(at,16);
  return new Uint8Array(Buffer.concat([...parts,cd,e]));
};
const dbf=(fields,rows)=>{
  const len=1+fields.reduce((n,f)=>n+f[2],0),h=Buffer.alloc(33+32*fields.length);h[0]=3;h.writeUInt32LE(rows.length,4);h.writeUInt16LE(h.length,8);h.writeUInt16LE(len,10);
  fields.forEach(([n,t,l],i)=>{h.write(n,32+32*i,"latin1");h[43+32*i]=t.charCodeAt(0);h[48+32*i]=l});h[h.length-1]=13;
  return Buffer.concat([h,...rows.map(r=>Buffer.concat([Buffer.from(r.deleted?"*":" "),...fields.map(([n,,l])=>{const b=Buffer.alloc(l,32);Buffer.from(r[n]??"").copy(b);return b})])),Buffer.from([26])]);
};
const noise=randomBytes;   // does not compress

const T=dbf([["NAAM","C",12],["PRIJS","N",8],["DAG","D",8],["OPEN","L",1]],[{NAAM:"Liège",PRIJS:"  12.5",DAG:"20260131",OPEN:"T"},{NAAM:"weg",deleted:true},{NAAM:Buffer.from("Li\xe8ge","latin1"),PRIJS:"********",OPEN:"?"}]);
const t=readDbf(new Uint8Array(T),5);
assert.deepEqual(t.rows,[{NAAM:"Liège",PRIJS:12.5,DAG:"2026-01-31",OPEN:true},{NAAM:"Liège",PRIJS:null,DAG:null,OPEN:null}]);assert.equal(t.total,3);assert.deepEqual(t.columns.map(c=>c.type),["string","number","date","boolean"]);
assert.throws(()=>readDbf(new Uint8Array(80),5),/damaged/);

const feature=(p,g="Point")=>JSON.stringify({type:"Feature",geometry:{type:g,coordinates:[1,2]},properties:p}),geo='{"type":"FeatureCollection","features":['+[feature({a:1,b:'x}"{'}),feature({a:2,c:null})].join(",\n");
assert.deepEqual(readGeoJsonStart(geo+',{"type":"Feat',9).rows,[{a:1,b:'x}"{'},{a:2,c:null}]);assert.throws(()=>readGeoJsonStart('{"features":[{"type":',9),/larger than/);assert.throws(()=>readGeoJsonStart('{"x":1}',9),/not a list/);

const gml=`<?xml version="1.0"?><wfs:FeatureCollection><gml:boundedBy><gml:Envelope><gml:lowerCorner>1 2</gml:lowerCorner></gml:Envelope></gml:boundedBy>
<gml:featureMember><us:Site gml:id="s1"><us:id><base:Identifier><base:localId>007</base:localId></base:Identifier></us:id><us:geometry><gml:Point srsName="x"><gml:pos>1 2</gml:pos></gml:Point></us:geometry><us:name>A &amp; B</us:name><us:area uom="m2">12.5</us:area><us:type xlink:href="http://x/y"/></us:Site></gml:featureMember>
<gml:featureMember><us:Site gml:id="s2"><us:name>C</us:name><us:area>3</us:area></us:Site></gml:featureMember><gml:featureMember><us:Site gml:id="s3"><us:na`;
assert.deepEqual(readGmlStart(gml,9).rows,[{gml_id:"s1",localId:"007",name:"A & B",area:12.5,type:"http://x/y"},{gml_id:"s2",name:"C",area:3}]);assert.equal(readGmlStart(gml,9).feature_type,"Site");
assert.throws(()=>readGmlStart("<a><gml:featureMember><lc:GridCoverage><n>1</n></lc:GridCoverage></gml:featureMember></a>",3),/image map/);assert.throws(()=>readGmlStart("<a/>",3),/no complete/);

const db=new Uint8Array(inflateSync(Buffer.from(fs.readFileSync(new URL("./fixtures/geopackage.b64",import.meta.url),"utf8"),"base64"))),q=readSqliteStart(db,3);
assert.equal(q.table,"main table");assert.deepEqual(q.other_tables,["cl_code"]);assert.deepEqual(q.rows,[{fid:1,"naam, vol":"Plaats é 0",n:0,aantal:0},{fid:2,"naam, vol":"Plaats é 1",n:.5,aantal:-70000},{fid:3,"naam, vol":"Plaats é 2",n:1,aantal:-140000}]);
assert.equal(readSqliteStart(db,99).rows.length,30);assert.ok(readSqliteStart(db.subarray(0,40000),99).rows.length<30);assert.throws(()=>readSqliteStart(new Uint8Array(200),3),/not a SQLite/);

// file list and choice
const z=zip({"READ_ME.txt":"hi","map.shp":noise(300),"small.dbf":T,"big.dbf":Buffer.concat([T,noise(900)]),"map.shp.xml":"<x/>","LICENCE.csv":"a"}),l=closingList(z);
assert.equal(l.complete,true);assert.deepEqual(openingFiles(z).map(m=>m.name),l.members.map(m=>m.name));assert.deepEqual(tablesIn(l.members).map(m=>m.name),["big.dbf","small.dbf"]);
assert.deepEqual(describeContents(l.members,true).file_types,{txt:1,shp:1,dbf:2,xml:1,csv:1});assert.equal(tableKind("__MACOSX/a.csv"),null);
assert.deepEqual(tablesIn(closingList(zip({"agency.txt":"a","stop_times.txt":"b".repeat(99),"stops.txt":"c"})).members)[0].name,"stops.txt");
assert.deepEqual(rankArchives(["X_FILEGDB.zip","X_GML.zip","X.zip","X_SHAPE.zip"].map(u=>({u:"https://a.be/"+u}))).map(f=>f.u.slice(13)),["X_SHAPE.zip","X.zip","X_GML.zip","X_FILEGDB.zip"]);
assert.equal(opensWithText("https://statbel.fgov.be/a/TF_X.zip"),true);assert.equal(opensWithText("https://statbel.fgov.be/a/x.shp.zip"),false);

// one archive for several datasets: the table named like the record comes first, and the answer says it was a choice
const shared=closingList(zip({"aanduidingen.dbf":noise(900),"unesco_buffer.dbf":T})).members;assert.equal(tablesIn(shared)[0].name,"aanduidingen.dbf");assert.equal(tablesIn(shared,"Unesco werelderfgoed - buffers")[0].name,"unesco_buffer.dbf");
assert.deepEqual(nameScores(["MajorRailwayNoise","AirportNoise"],"INSPIRE - Strategic railway noise map 2021"),[9.5,2.5]);assert.deepEqual(nameScores(["a_2021"],"Kaart 2021"),[0]);
{const n=["archeologierapporten","eindverslagen","notas"],r=nameScores(n,"Eindverslagen archeologisch onderzoek");assert.ok(r[1]>r[0]);assert.ok(nameScores(["bes_arch_site","aanduidingen"],"Beschermde archeologische sites")[0]>1);const o=nameScores(["erfgoedls","bes_overgangszone"],"Overgangszones bij beschermd onroerend erfgoed");assert.ok(o[1]>o[0])}
// through the record index and the Worker: with byte ranges, without them, and with a publisher that stops sending
const serve=(files,{ranges=true}={})=>{const asked=[];return{asked,fetchImpl:async(u,o)=>{const b=files[u];if(!b)return new Response("x",{status:404});const [,from,to]=/^bytes=(\d+)-(\d+)$/.exec(o.headers.range).map(Number);asked.push([from,to]);
  if(!ranges)return new Response(b,{status:200,headers:{"content-length":String(b.length)}});const e=Math.min(to,b.length-1);return new Response(b.subarray(from,e+1),{status:206,headers:{"content-range":`bytes ${from}-${e}/${b.length}`}})}}};
const open=(files,o={})=>{
  const list=Object.keys(files).map(url=>({name:"d",format:o.format||"ZIP",url})),it={id:"one",title:o.title||"One",provider:"SPW",dataKind:"dataset",distributions:list},{index}=buildRelayIndex([it]),{light,detail}=toDocs(it,index),s=serve(files,o);
  const reader={origin:"https://data.vecture.be",json:async p=>p.startsWith("/mcp/i/")?{one:0}:p.startsWith("/mcp/d/")?[light]:p.startsWith("/mcp/x/")?[detail]:null};
  return{...s,index,light,detail,reader,run:(rows=5)=>previewDataset(reader,{id:"one",rows},makePreviewFile({},{index,fetchImpl:s.fetchImpl,unpack:true,...o}))}};
const U="https://geo.example.be/MAP_SHAPE_31370.zip",deep=zip({"map.shp":noise(3e6),"map.dbf":T,"notes.pdf":"x"});
{const a=open({[U]:deep}),p=await a.run();assert.equal(p.error,undefined);assert.equal(p.file.file_in_archive,"map.dbf");assert.equal(p.file.size_bytes,deep.length);assert.equal(p.rows_in_table,3);assert.deepEqual(p.rows[0],{NAAM:"Liège",PRIJS:12.5,DAG:"2026-01-31",OPEN:true});
 assert.deepEqual(p.archive_contents.file_types,{shp:1,dbf:1,pdf:1});assert.ok(a.asked.some(([f])=>f>2.9e6));assert.equal((await getDataset(a.reader,{id:"one"})).preview_available,true);assert.equal(columnTarget({k:"dataset",id:"one"},a.detail).url,U)}
{const p=await open({[U]:deep},{ranges:false}).run();assert.equal(p.error,undefined);assert.equal(p.file.file_in_archive,"map.dbf")}
{const p=await open({"https://geo.example.be/x.zip":zip({"db/a.gpkg":db})}).run(2);assert.equal(p.table,"main table");assert.match(p.table_choice,/2 tables.*'main table'/);assert.equal(p.rows.length,2);assert.equal(p.columns.length,4)}
{const p=await open({"https://geo.example.be/x.zip":zip({"readme.txt":"no","t.csv":"a;b\n1;2\n3;4\n"})}).run();assert.equal(p.error,undefined);assert.equal(p.file.file_in_archive,"t.csv");assert.deepEqual(p.columns.map(c=>c.name),["a","b"]);assert.equal(p.rows.length,2)}
// the table named like the record is damaged: no other table is shown in its place
{const p=await open({"https://geo.example.be/x.zip":zip({"readme.txt":"-","wells.dbf":new Uint8Array(80),"other.dbf":T})},{title:"Wells"}).run();assert.match(p.error,/damaged/)}
// a file listed as CSV that is a ZIP
{const p=await open({"https://geo.example.be/t.csv":zip({"t.dbf":T})},{format:"CSV"}).run();assert.equal(p.error,undefined);assert.equal(p.file.file_in_archive,"t.dbf")}
// the second archive is tried when the first holds no table; without any, the answer says what is inside
{const p=await open({"https://geo.example.be/a.zip":zip({"a.tif":"x"}),"https://geo.example.be/b.zip":zip({"b.dbf":T})}).run();assert.equal(p.file.file_in_archive,"b.dbf")}
{const p=await open({"https://geo.example.be/a.zip":zip({"a.tif":"x","b.tif":"y","c.pdf":"z"})}).run();assert.match(p.error,/holds no table.*2 \.tif, 1 \.pdf/);assert.equal(p.archive_contents.files,3)}
{const p=await open({"https://geo.example.be/a.zip":new TextEncoder().encode("<html>moved, please look elsewhere</html>")}).run();assert.match(p.error,/web page/)}
{const a=open({"https://geo.example.be/a.zip":deep});const pf=makePreviewFile({},{index:a.index,unpack:true,bodyTimeoutMs:30,fetchImpl:async()=>new Response(new ReadableStream({pull(){return new Promise(()=>{})}}),{status:200})});
 assert.match((await previewDataset(a.reader,{id:"one"},pf)).error,/stopped sending/)}
// the live service never unpacks these archives (10 ms of CPU per request): it hands out rows prepared by read-zip-previews.mjs, or promises no preview
{const a=open({"https://geo.example.be/a.zip":zip({"one.dbf":T,"x.pdf":"p"})}),answer=await a.run(20);assert.equal(answer.error,undefined);let asked=0;
 const live=makePreviewFile({},{index:a.index,fetchImpl:async()=>{asked++;return new Response("")}}),key=zipKey("one",a.detail.files),checkedAt="2026-12-20T03:00:00Z";
 const none=withPrepared({id:"one"},a.detail,new Map());assert.ok(none.files.every(f=>!f.zr));assert.equal(none.zp,undefined);
 const x=withPrepared({id:"one"},a.detail,new Map([["one",{key,checkedAt,answer}]]));assert.equal(x.zp,preparedName(key));
 const read=(d,json)=>({...a.reader,json:async p=>p.startsWith("/mcp-preview/")?json:p.includes("/x/")?[d]:a.reader.json(p)});
 const p=await previewDataset(read(x,{checkedAt,answer}),{id:"one",rows:1},live);assert.equal(p.error,undefined);assert.equal(p.rows.length,1);assert.equal(p.preview_read_on,"2026-12-20");assert.match(p.note,/^Read on 2026-12-20/);assert.equal(p.archive_contents.files,2);
 assert.match((await previewDataset(read(x,null),{id:"one"},live)).error,/could not be shown right now/);
 assert.match((await previewDataset(read(none,null),{id:"one"},live)).error,/No previewable/);assert.equal(asked,0);
 assert.equal(withPrepared({id:"one"},a.detail,new Map([["one",{key,checkedAt,answer:{...answer,file:{url:"https://geo.example.be/old.zip"}}}]])).zp,undefined)}
{const t=Date.now(),r=readGmlStart("<c><member><Zone id=\"z\"><name>A</name>"+"<part>x</part>".repeat(100000)+"</Zone></member></c>",5);assert.equal(r.rows.length,1);assert.ok(Object.keys(r.rows[0]).length<15);assert.ok(Date.now()-t<4000,"repeated fields must not take long")}
{const now=Date.parse("2026-12-25"),row=(d,answer)=>({id:"a",key:"a u",checkedAt:d,...(answer?{answer:{rows:[answer]}}:{tried:"x"})}),one=(...r)=>mergeRows(r,now)[0];
 assert.equal(one(row("2026-12-01",1),row("2026-12-20")).answer.rows[0],1);assert.equal(one(row("2026-12-20",2),row("2026-12-01",1)).answer.rows[0],2);assert.equal(one(row("2026-03-01",1)).answer,undefined);
 // declared as GeoJSON, found to be a ZIP by the link check: still an archive; found to be a web page: not
 const u="https://geo.example.be/a.geojson.zip",it=sig=>({id:"one",title:"One",provider:"P",dataKind:"dataset",distributions:[{format:"GeoJSON",url:u}],formatMismatchUrls:[u],distributionChecks:{[u]:{link:{observed_signature:sig}}}}),{index}=buildRelayIndex([{...it("zip"),formatMismatchUrls:[]}]);
 assert.ok(toDocs(it("zip"),index).detail.files[0].zr);assert.equal(toDocs(it("html"),index).detail.files[0].zr,undefined)}
await assert.rejects(within(20,new Promise(()=>{})),/timed out/);assert.equal(await within(1000,Promise.resolve(3)),3);
assert.ok(NO_TABLE.size>30);
console.log("zip preview tests passed");
