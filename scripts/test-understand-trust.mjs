// Columns read from files, one checked link per dataset, the plain verdict, and the website's preview endpoint.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { columnTarget, dueTargets, formatSeen, usableColumns } from "./read-columns.mjs";
import { annotateItems, loadProbes, loadReadColumns } from "./apply-link-health.mjs";
import { fallbackLink } from "./probe-links.mjs";
import { trustChecks, trustVerdict } from "../public/dataset-trust-v1.mjs";
import { layerOf, serverPreviewKind } from "../public/layer-source-v1.mjs";
import { handleSiteApi } from "../mcp-server.mjs";

const L="https://www.dov.vlaanderen.be/geoserver/gw/wfs?service=WFS&typeName=gw:wells",X="https://statbel.fgov.be/a.xlsx",NOW=Date.parse("2026-12-22T12:00:00Z"),day=n=>new Date(NOW-n*86400000).toISOString();
// column names: unrecognised headers are not stored
assert.deepEqual(usableColumns([{name:" a  b "},{name:"c",type:"integer"}]),[{name:"a b",type:""},{name:"c",type:"integer"}]);
assert.deepEqual(usableColumns([{name:"column_1"},{name:"column_2"},{name:"Total"},{name:"x"}]),[]);assert.deepEqual(usableColumns([]),[]);
// which file is read, and when again
const d={id:"r",k:"dataset"};assert.equal(columnTarget(d,{files:[{u:L,f:"WFS"},{u:X,f:"XLSX",xr:"f_1"}]}).url,X);assert.equal(columnTarget(d,{files:[{u:L,f:"WFS"}]}).host,"www.dov.vlaanderen.be");
assert.equal(columnTarget(d,{cols:["a"],files:[{u:L}]}),null);assert.equal(columnTarget(d,{files:[{u:L},{u:"x",r:"f_2"}]}),null);assert.equal(columnTarget({...d,k:"map-service"},{files:[{u:L}]}),null);
const t=u=>({url:u});assert.deepEqual(dueTargets([t("new"),t("new"),t("fresh"),t("old"),t("failed"),t("failedOld")],[{url:"fresh",checkedAt:day(5),cols:[]},{url:"old",checkedAt:day(30),cols:[]},{url:"failed",checkedAt:day(2)},{url:"failedOld",checkedAt:day(8)}],NOW).map(x=>x.url),["new","old","failedOld"]);
assert.equal(formatSeen({url:L,fmt:"CSV"}),null);assert.equal(formatSeen({url:L,fmt:"WFS"}),true);assert.equal(formatSeen({url:X,fmt:"XLSX"}),true);
// into the catalogue: columns marked as read from the file, a working link, declared columns untouched
const dir=fs.mkdtempSync(path.join(os.tmpdir(),"bdd-")),file=path.join(dir,"columns.jsonl");
fs.writeFileSync(file,[{url:L,fmt:"WFS",checkedAt:day(1),status:200,ok:true,formatMatch:true,cols:[{name:"depth",type:"number"}]},{url:X,fmt:"XLSX",checkedAt:day(1),tried:"HTTP 404"}].map(x=>JSON.stringify(x)).join("\n"));
const cols=loadReadColumns(file),probes=loadProbes(file).byUrl;assert.deepEqual([...cols.keys()],[L]);assert.deepEqual([...probes.keys()],[L]);
const items=[{id:"a",distributions:[{url:L,format:"WFS"}]},{id:"b",fields:[{name:"own"}],schemaOrigin:"publisher-schema",distributions:[{url:L,format:"WFS"}]},{id:"c",distributions:[{url:X,format:"XLSX"}]}];annotateItems(items,probes,cols);
assert.equal(items[0].fields[0].name,"depth");assert.equal(items[0].schemaOrigin,"observed-file-header");assert.equal(items[0].probe.ok,1);assert.equal(items[1].fields[0].name,"own");assert.equal(items[2].fields,undefined);assert.equal(items[2].probe,undefined);
assert.ok(loadReadColumns(null,new URL("../public/previews/access-v1.json",import.meta.url)).size>=38);fs.rmSync(dir,{recursive:true});
// one link for datasets without table files: data first, never a home page, a template, a map request or a host that refuses
const f=(...l)=>fallbackLink({id:"i",distributions:l.map(([format,url])=>({format,url}))})?.url??null;
assert.equal(f(["HTML","https://a.be/page"],["GeoPackage","https://a.be/x.gpkg"]),"https://a.be/x.gpkg");assert.equal(f(["HTML","https://a.be/"],["HTML","https://a.be/p"]),"https://a.be/p");
assert.equal(f(["WMS","https://a.be/wms?service=WMS"],["KML","https://a.be/wms/kml?layers=x"],["GML","https://a.be/{id}.gml"],["ZIP","https://datasets.omgeving.vlaanderen.be/x.zip"]),null);assert.equal(fallbackLink({}),null);
// the verdict names problems first, what is known, then what is not; it never says the figures are right
const base={title:"T",provider:"P",officialUrl:"https://a.be",license:"CC BY 4.0",contactEmail:"a@a.be",frequency:"ANNUAL",updatedAt:day(20),fields:[{name:"x"}],distributions:[{url:X,format:"XLSX"}],probe:{at:"2026-12-20",n:1,ok:1,mm:0,matched:1}},verdict=x=>trustVerdict(trustChecks({...base,...x},{now:NOW}));
assert.equal(verdict({}).level,"known");assert.match(verdict({}).text,/licence allows reuse.*link works.*columns are known/);
assert.equal(verdict({license:""}).level,"check");assert.match(verdict({license:""}).text,/^No licence is stated/);
assert.equal(verdict({probe:{at:"x",n:1,ok:0,mm:0}}).level,"check");assert.match(verdict({probe:{at:"x",n:2,ok:1,mm:0}}).text,/^A link did not answer/);
const bare=verdict({probe:null,fields:[]});assert.equal(bare.level,"partly");assert.match(bare.text,/Not known: whether the link works and which columns it has\./);assert.equal(verdict({updatedAt:day(900)}).level,"partly");
// a link whose content was not compared with its format says nothing about the format
const format=probe=>trustChecks({...base,probe},{now:NOW}).find(c=>c.id==="format")?.status;assert.equal(format({at:"x",n:1,ok:1,mm:0,matched:0}),undefined);assert.equal(format({at:"x",n:1,ok:1,mm:0,matched:1}),"pass");assert.equal(format({at:"x",n:1,ok:1,mm:1,matched:0}),"warn");
// what the page offers to open
assert.equal(serverPreviewKind({url:L}),"map layer");assert.equal(serverPreviewKind({format:"XLSX",url:X}),"Excel");assert.equal(serverPreviewKind({format:"ZIP",url:"https://statbel.fgov.be/a.zip"}),"ZIP");
for(const x of [{format:"ZIP",url:"https://a.be/a.zip"},{format:"XLSX",url:"https://www.sodha.be/a.xlsx"},{format:"PDF",url:"https://a.be/a.pdf"},{url:"no"}])assert.equal(serverPreviewKind(x),null);
assert.equal(layerOf({u:"https://www.mercator.vlaanderen.be/x/ogc/features/v1/collections/us:a"}).request(2),"https://www.mercator.vlaanderen.be/x/ogc/features/v1/collections/us:a/items?f=application%2Fgeo%2Bjson&limit=2");
// the endpoint: limited per visitor, errors not cached
const ask=async env=>{const r=await handleSiteApi(new Request("https://data.vecture.be/api/preview?id=nope"),{ASSETS:{fetch:async()=>new Response("",{status:404})},...env});return[r.status,r.headers.get("cache-control"),await r.json()]};
let key="";const[s429]=await ask({ADDRESS_RATE_LIMITER:{limit:async k=>(key=k.key,{success:false})}});assert.equal(s429,429);assert.match(key,/^preview:/);
const[ok,cc,body]=await ask({});assert.equal(ok,200);assert.ok(body.error);assert.doesNotMatch(cc||"",/max-age=300/);
console.log("columns, link and verdict tests passed");
