// Map-layer, Access-snapshot and long-series answers: which addresses are asked, what is reported, and that nothing is invented.
import assert from "node:assert/strict";
import fs from "node:fs";
import { layerOf, readFeatures, LAYER_BYTES } from "../layer-preview.mjs";
import { compactMonths, getDataset, previewDataset } from "../mcp-server.mjs";
import { toDocs } from "./build-mcp-index.mjs";
import { makePreviewFile } from "../worker.mjs";

const W="https://www.dov.vlaanderen.be/geoserver/gw/wfs?SERVICE=WFS&version=2.0.0&request=GetFeature&count=1&typeName=gw:wells",O="https://geo.api.vlaanderen.be/Adpf/ogc/features/v1/collections/Adpf/items";
const w=layerOf({u:W}),q=new URL(w.request(5)).searchParams;
assert.equal(w.layer,"gw:wells");assert.deepEqual([q.get("typeNames"),q.get("count"),q.get("request"),q.get("outputFormat")],["gw:wells","5","GetFeature","application/json"]);
assert.equal(layerOf({u:O}).request(3),O+"?f=application%2Fgeo%2Bjson&limit=3");
assert.match(layerOf({u:W+"&CQL_FILTER=year%3D2020"}).request(1),/CQL_FILTER=year%3D2020/);
for(const u of ["https://example.be/wfs?typeName=a","http://www.dov.vlaanderen.be/geoserver/wfs?typeName=a","https://www.dov.vlaanderen.be:8443/geoserver/wfs?typeName=a","https://www.dov.vlaanderen.be/geoserver/wfs?request=GetCapabilities&service=WFS","https://www.dov.vlaanderen.be/geoserver/wfs?typeName=a,b","https://www.dov.vlaanderen.be/geoserver/wms?service=WMS&typeName=a","nonsense"])assert.equal(layerOf({u}),null,u);

const feature=(properties,type="Point")=>({type:"Feature",geometry:{type,coordinates:[4,51]},properties});
const answer=JSON.stringify({type:"FeatureCollection",numberMatched:303,features:[feature({id:1,name:"A",depth:1.5,on:"2024-01-02Z",none:null}),feature({id:2,name:"",depth:2,on:"2024-02-02Z",extra:{a:1}})]});
const g=readFeatures(answer);assert.equal(g.total,303);assert.deepEqual(g.geometry,["Point"]);
assert.deepEqual(g.columns,[["id","integer"],["name","string"],["depth","number"],["on","date"],["none","string"],["extra","string"]].map(([name,type])=>({name,type})));
assert.equal(readFeatures('{"type":"FeatureCollection","features":[],"numberMatched":"unknown"}').total,null);
assert.throws(()=>readFeatures("<ows:ExceptionReport/>"),/error instead of features/);assert.throws(()=>readFeatures("{"),/could not be read/);assert.throws(()=>readFeatures('{"a":1}'),/did not return features/);

const one=(rec)=>{const {light,detail}=toDocs(rec,{});return{origin:"https://data.vecture.be",json:async p=>p.startsWith("/mcp/i/")?{one:0}:p.startsWith("/mcp/d/")?[light]:p.startsWith("/mcp/x/")?[detail]:p.startsWith("/previews/")?JSON.parse(fs.readFileSync(new URL("../public"+p,import.meta.url),"utf8")):null}};
const rec=distributions=>({id:"one",title:"Wells",provider:"DOV",dataKind:"dataset",distributions}),reader=one(rec([{name:"Wells",format:"WFS",url:W}]));
const live=(body,status=200)=>makePreviewFile({},{fetchImpl:async(url,o)=>{assert.equal(new URL(url).hostname,"www.dov.vlaanderen.be");assert.equal(o.method,"GET");return new Response(typeof body==="function"?body(url):body,{status})}});
const p=await previewDataset(reader,{id:"one",rows:5},live(answer));
assert.equal(p.error,undefined);assert.equal(p.features_in_layer,303);assert.equal(p.rows.length,2);assert.equal(p.rows[1].extra,'{"a":1}');assert.equal(p.rows[0].none,"");assert.equal(p.whole_file_read,false);assert.match(p.sample_url,/count=5/);
assert.equal((await getDataset(reader,{id:"one"})).preview_available,true);
const silent=await previewDataset(reader,{id:"one"},live('{"type":"FeatureCollection","features":[]}'));assert.equal(silent.features_in_layer,undefined);assert.match(silent.note,/returned no features/);assert.match(silent.note,/does not report how many/);
assert.match((await previewDataset(reader,{id:"one"},live("no",500))).error,/HTTP 500/);assert.match((await previewDataset(reader,{id:"one"},live("<x>denied</x>"))).error,/error instead/);
assert.match((await previewDataset(reader,{id:"one"},live(answer.replace("303","5000")))).note,/own limit/);assert.doesNotMatch(p.note,/own limit/);
// a layer with very large shapes: one feature is tried, then said plainly
const heavy=" ".repeat(LAYER_BYTES+1);assert.equal((await previewDataset(reader,{id:"one"},live(u=>/count=1(&|$)/.test(u)?answer:heavy))).rows.length,2);assert.match((await previewDataset(reader,{id:"one"},live(heavy))).error,/larger than a preview reads/);
// long cells and rows never exceed the answer size
const fat=await previewDataset(reader,{id:"one",rows:20},live(JSON.stringify({type:"FeatureCollection",features:Array.from({length:20},(_,i)=>feature(Object.fromEntries(Array.from({length:30},(_,k)=>["c"+k,"é".repeat(400)]))))})));assert.ok(fat.rows.length>=1);assert.ok(Buffer.byteLength(JSON.stringify(fat))<15000);

// Access databases: the dated snapshot, with its date and the table's real row count
const S=JSON.parse(fs.readFileSync(new URL("../public/previews/access-v1.json",import.meta.url),"utf8")),[url,t]=Object.entries(S.files)[0];assert.ok(Object.keys(S.files).length>=38);
for(const [u,f] of Object.entries(S.files)){assert.match(u,/^https:\/\/statbel\.fgov\.be\//);assert.ok(f.rows_total>=f.rows.length&&f.rows.length>0);assert.ok(f.rows.every(r=>r.length===f.columns.length))}
const db=await previewDataset(one(rec([{name:"mdb",format:"ZIP",url}])),{id:"one",rows:3},null);
assert.equal(db.error,undefined);assert.equal(db.rows.length,3);assert.equal(db.rows_in_table,t.rows_total);assert.equal(db.read_on,S.read_on);assert.match(db.note,/not just now/);assert.equal(db.columns[0].name,t.columns[0][0]);

// long monthly series: every month and value stays, the names are given once
const rows=Array.from({length:40},(_,i)=>({month:"m"+i,value:i,note:i===3?null:"x"})),c=compactMonths({a:1,rows,z:2});
assert.deepEqual(Object.keys(c),["a","row_columns","rows","z"]);assert.deepEqual(c.rows.map(r=>Object.fromEntries(c.row_columns.map((k,i)=>[k,r[i]]))),rows);
const short={rows:rows.slice(0,36)};assert.equal(compactMonths(short),short);assert.equal(compactMonths(null),null);
console.log("layer, Access and long-series tests passed");
