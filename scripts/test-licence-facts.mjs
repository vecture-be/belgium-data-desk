// Licence evidence end to end: reviewed terms, per-file licences of transportdata.be, and what get_dataset and fetch tell an assistant.
import assert from "node:assert/strict";
import fs from "node:fs";
import { LICENSE_FAMILY_NOTE, normalizeLicense } from "../public/dataset-licence-v1.mjs";
import { trustChecks } from "../public/dataset-trust-v1.mjs";
import { LICENCE_REVIEWED } from "./licence-reviewed.mjs";
import { LICENCE_TWINS } from "./licence-twins.mjs";
import { transportLicence } from "./metadata-clean.mjs";
import { inheritCuratedLicences, loadCuratedItems, mergeItems } from "./build-mcp-index.mjs";
import worker, { makePreviewFile } from "../worker.mjs";

// every reviewed entry: a real record, a known label, an https page, a statement and a date; never two sources for one record
const curated=new Set((await loadCuratedItems()).map(x=>x.id));
for(const [id,r] of Object.entries(LICENCE_REVIEWED)){
  assert.ok(curated.has(id),id);assert.ok(!LICENCE_TWINS[id],id);assert.notEqual(normalizeLicense(r.license).id,"other",id+": "+r.license);
  assert.match(r.url,/^https:\/\//);assert.ok(r.says.length>30);assert.match(r.checked,/^\d{4}-\d\d-\d\d$/);assert.ok(LICENSE_FAMILY_NOTE[normalizeLicense(r.license).family]);
}
const fam=x=>normalizeLicense(x).family;
assert.deepEqual(["free reuse with source","use with source credit","personal use only","prior permission required","agreement required"].map(x=>fam("Publisher's own terms: "+x)),["open","custom","non-commercial","custom","custom"]);
assert.equal(fam("Elia Open Data Licence"),"open");assert.equal(normalizeLicense("http://publications.europa.eu/resource/authority/licence/ODC_BL").id,"odbl");

// a catalogue record's own statement wins over the page we read
const cur={id:"curated:x",curated:true,provider:"Publisher Example",license:"",officialUrl:"https://p.example/a"},rev={"curated:x":{license:"Publisher's own terms: personal use only",url:"https://p.example/terms",says:"Personal use only.",checked:"2026-12-24"}};
const read=inheritCuratedLicences([cur],{},rev)[0];assert.equal(read.licenseFamily,"non-commercial");assert.equal(read.licenseReviewed.url,"https://p.example/terms");
const cat=inheritCuratedLicences([cur,{id:"harvest:x",provider:"Publisher Example",license:"CC BY",licenseFamily:"open",officialUrl:"https://p.example/a"}],{},rev)[0];assert.equal(cat.licenseFrom,"harvest:x");assert.equal(cat.licenseReviewed,undefined);
assert.match(trustChecks({...read,licenseSays:"Personal use only.",licenseChecked:"2026-12-24"}).find(c=>c.id==="licence").detail,/2026-12-24.*Personal use only/);

// transportdata.be: the licence is stated per file
const eu="http://publications.europa.eu/resource/authority/licence/",f=(t,u="licence-provided")=>({license_type:t&&eu+t,conditions_usage:[u&&"https://w3id.org/x/"+u]});
const id=p=>normalizeLicense(transportLicence(p)).id;
assert.equal(id({resources:[f("ODC_BY"),f("ODC_BY")]}),"odc-by");
assert.equal(id({license_title:"Not specified",resources:[f("CC_BY_4_0")]}),"cc-by");
assert.equal(id({license_id:"cc-nc",license_title:"Creative Commons Non-Commercial (Any)",resources:[f("CC_BY_4_0")]}),"cc-by-nc","the dataset's own licence wins");
assert.equal(id({resources:[f("CC0"),f("CC_BY_4_0")]}),"","files that differ give none");
assert.equal(id({resources:[f("CC0"),f("")]}),"");assert.equal(id({resources:[]}),"");
assert.equal(id({resources:[f("","contractual-arrangement")]}),"own-agreement");

assert.equal(mergeItems([{id:"national:t",title:"oswb test synchro",provider:"P"}],[]).length,0);

// in the built index: the assistant reads what it may do, where that is stated and how it is known
const M=new URL("../public/mcp/manifest.json",import.meta.url),PUB=new URL("../public",import.meta.url);
if(fs.existsSync(M)&&JSON.parse(fs.readFileSync(M,"utf8")).records>1000){
  const env={ASSETS:{fetch:async r=>{const u=new URL(PUB.href+decodeURIComponent(new URL(r.url||r).pathname));return fs.existsSync(u)?new Response(fs.readFileSync(u)):new Response("",{status:404})}}};
  const call=async(name,args)=>{const r=await worker.fetch(new Request("https://desk.example/mcp",{method:"POST",headers:{"content-type":"application/json",accept:"application/json, text/event-stream"},body:JSON.stringify({jsonrpc:"2.0",id:1,method:"tools/call",params:{name,arguments:args}})}),env);
    const t=await r.text(),j=JSON.parse(t.startsWith("{")?t:t.split("data: ")[1]);return j.result.structuredContent||JSON.parse(j.result.content[0].text)};
  const [police,elia,kbo]=await Promise.all(["federal-police-recorded-crime","elia-ods001","kbo-reuse-full"].map(x=>call("get_dataset",{id:"curated:"+x})));
  assert.match(police.licence.allows,/prior written permission/);assert.equal(police.licence.terms_url,"https://www.police.be/statistiques/fr/disclaimer");assert.match(police.licence.source,/2026-12-24/);
  assert.equal(elia.licence.family,"open");assert.match(elia.licence.allows,/commercial too/);assert.match(kbo.licence.allows,/agreement/);
  assert.match((await call("fetch",{id:"curated:federal-police-recorded-crime"})).text,/What the licence allows: Only with the publisher's prior written permission/);
}
console.log("licence facts tests passed");
