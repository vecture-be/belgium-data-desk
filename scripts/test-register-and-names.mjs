// Health registers whose open files are paperwork, records their own portal dropped, merged municipalities with a suffixed name.
import assert from "node:assert/strict";
import fs from "node:fs";
import { registerFileRole, registerPaperwork } from "../public/register-files-v1.mjs";
import { accessTier } from "./curate.mjs";
import { shownFiles, toDocs } from "./build-mcp-index.mjs";
import { dropDelisted } from "./national-dcat.mjs";
import { reviewedSearchPlace } from "../statbel.mjs";
import { searchSubsurface } from "../dov-search.mjs";
import { previewDataset, searchDatasets } from "../mcp-server.mjs";

const B="https://hddc.blob.core.windows.net/hdfair/dataset/x/";
assert.equal(registerFileRole(B+"datauser_x.csv"),"who_may_use_the_data");assert.equal(registerFileRole(B+"HD_DCD_SPEC_HDBP0008_CRRD_v5.1.0.xlsx"),"list_of_variables");
for(const u of [B+"DOC_PH_data_2002.csv",B+"camelot_open_data_2.csv","https://example.org/hdfair/legal_x.csv","nonsense",null])assert.equal(registerFileRole(u),null);
assert.deepEqual(registerPaperwork([B+"legal_x.csv",B+"legal_x.json"]),["legal_basis"]);assert.equal(registerPaperwork([B+"legal_x.csv",B+"cases.csv"]),null);assert.equal(registerPaperwork([]),null);
const item=(...urls)=>({id:"national:t",title:"T",provider:"Sciensano",dataKind:"dataset",topic:"health",tier:"ready",formats:["CSV"],distributions:urls.map(url=>({url,format:"CSV"}))}),health=Object.fromEntries([B+"legal_x.csv",B+"cases.csv"].map(u=>[u,{ok:true,formatMatch:true}]));
assert.equal(accessTier(item(B+"legal_x.csv"),health),"metadata");assert.equal(accessTier(item(B+"legal_x.csv",B+"cases.csv"),health),"ready");

const nat=s=>({id:"national:"+s,officialUrl:"https://www.odwb.be/explore/dataset/"+s+"/information/"}),live=new Map([["https://www.odwb.be",new Set(["a","b","c","d","e"])]]),items=["a","b","c","d","gone"].map(nat).concat({id:"other",officialUrl:"https://example.org/explore/dataset/gone/"},{id:"none"});
assert.deepEqual(dropDelisted(items,live).dropped,["national:gone"]);assert.equal(dropDelisted(items,live).items.length,6);
assert.equal(dropDelisted(items,new Map()).dropped.length,0);
// a portal that answers with almost nothing is not evidence that the rest is gone
assert.equal(dropDelisted(["a","b","c","d","e","f","g","h"].map(nat),new Map([["https://www.odwb.be",new Set(["a"])]])).dropped.length,0);

// a data file listed after four web pages stays visible, and earlier files are not pushed out by it
const page=n=>({u:"p"+n,a:"landing_page"}),names=a=>shownFiles(a).map(f=>f.u).join();
assert.equal(names([page(1),page(2),page(3),page(4),{u:"csv",a:"download",r:"f"}]),"p1,p2,p3,csv");
assert.equal(names([page(1),page(2),page(3),{u:"zip",a:"download"},{u:"csv",a:"download",r:"f"}]),"p1,p2,csv,zip");
assert.equal(names([page(1),page(2),page(3),page(4),{u:"zip",a:"download"},{u:"csv",a:"download",r:"f"}]),"p1,p2,p3,csv");
assert.equal(names([{u:"csv",a:"download",r:"f"},page(2),page(3),page(4),{u:"zip",a:"download"}]),"csv,p2,p3,p4");
assert.equal(names([page(1),page(2),page(3),page(4),{u:"bad",a:"download",r:"f",fm:1}]),"p1,p2,p3,p4");

const PUB=new URL("../public",import.meta.url),reader={origin:"https://x.example",json:async p=>{const f=new URL(PUB.href+p);return fs.existsSync(f)?JSON.parse(fs.readFileSync(f,"utf8")):null}};
for(const [n,nis,from] of [["Beveren","46030","Beveren"],["Moerbeke","46029","Moerbeke"],["Zwijndrecht","46030","Zwijndrecht"],["Melle","44088","Melle"],["Tielt","37022",undefined],["Halle","23027",undefined]]){const p=await reviewedSearchPlace(reader,n);assert.equal(p?.nis_code,nis,n);assert.equal(p.merged_from,from,n)}
assert.doesNotMatch(String((await searchSubsurface(null,{record_type:"borehole",radius_m:5})).error),/record_type/);assert.match((await searchSubsurface(null,{record_type:"constructor"})).error,/record_type must be/);

const M=new URL("../public/mcp/manifest.json",import.meta.url);
if(fs.existsSync(M)&&JSON.parse(fs.readFileSync(M,"utf8")).records>1000){
  const id="national:1680c9b8-a01c-45ac-9253-828224eefb18",r=(await searchDatasets(reader,{query:"Shared Arthritis File for Electronic use",limit:5})).results.find(x=>x.id===id);
  assert.equal(r.access_tier,"metadata");assert.match(r.data_availability,/health data itself is not/);
  for(const q of ["castles in Belgium","organ donation Belgium"])assert.equal((await searchDatasets(reader,{query:q,limit:3})).related_tool,undefined,q);
  assert.equal((await searchDatasets(reader,{query:"second-hand cars Belgium",limit:3})).related_tool.name,"historical_statistics");
  const file=async()=>({bytes:new TextEncoder().encode("a,b\n1,2\n"),totalBytes:8,truncated:false});
  assert.match((await previewDataset(reader,{id},file)).data_availability,/list of variables/);
}
console.log("register file and place name tests passed");
