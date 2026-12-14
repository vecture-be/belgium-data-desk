// Rebuild the audit CSV from the committed, verified evidence and official shards.
// This is an audit export only; none of its rows is promoted into the PDF preview.
import fs from "node:fs";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {compareRecoveredReadings,readingAgreementStatus} from "../lib/regional-count-evidence.mjs";
const pub=new URL("../public/",import.meta.url);
const sha=b=>createHash("sha256").update(b).digest("hex");
const bytes=p=>fs.readFileSync(new URL(p,pub));
const root="structured-data/property-counts/";
const evidenceBytes=bytes("historical-data/regional-count-evidence-v1.json");
assert.equal(sha(evidenceBytes),"ee5771bc717c7051cdc2f56bdebdbfad0552bd55aafdf6a41e2a5e7c8d55048f");
const e=JSON.parse(evidenceBytes),mb=bytes(root+"manifest.json"),m=JSON.parse(mb);
assert.equal(sha(mb),e.structured_manifest_sha256);
assert.equal(m.version,e.structured_version);
const districts=m.datasets["national:NodeID674"].areas;
const cache=new Map(),seen=new Set(),counts={};
const csv=v=>{const s=String(v??"");return /[",\r\n]/.test(s)?'"'+s.replaceAll('"','""')+'"':s};
const lines=[["area","area_name_nl","area_name_fr","year","scope","status","structured_xlsx","structured_zip","pdf_reading_count","pdf_readings","structured_shard_sha256","release_status","source_artifact","structured_version"]];
for(const [a,year,s,readings] of e.rows){
  const area=String(a)+"000",scope=e.scopes[s],key=[area,year,scope].join(":");
  assert.ok(districts[area]&&!seen.has(key),key);seen.add(key);
  const meta=districts[area];
  if(!cache.has(area)){
    const b=bytes(root+area+".json");assert.equal(sha(b),meta.sha256,area);
    const shard=JSON.parse(b);assert.equal(shard.version,m.version);assert.equal(shard.area,area);cache.set(area,shard);
  }
  const series=cache.get(area).counts[scope],i=(year-m.first_year)*m.periods.length+m.periods.indexOf("Y");
  const x=series.xlsx[i],z=Object.hasOwn(series.zip_overrides,i)?series.zip_overrides[i]:x;
  const status=compareRecoveredReadings(readings.map(([,v])=>v),x,z);
  counts[status]=(counts[status]||0)+1;
  lines.push([area,meta.name_nl,meta.name_fr,year,scope,readingAgreementStatus(status,readings,e.sources),x,z,readings.filter(([,v])=>v!==null).length,JSON.stringify(readings.map(([id,reading])=>({reading,...e.sources[id]}))),meta.sha256,"withheld_from_pdf_preview",e.source_artifact,e.structured_version]);
}
assert.equal(seen.size,252);assert.deepEqual(counts,e.audit);
const output="\uFEFF"+lines.map(row=>row.map(csv).join(",")).join("\r\n")+"\r\n";
fs.mkdirSync(new URL("downloads/",pub),{recursive:true});
fs.writeFileSync(new URL("downloads/regional-count-audit-252.csv",pub),output);
console.log("Regional count audit CSV: "+JSON.stringify({rows:seen.size,counts,sha256:sha(output)}));
