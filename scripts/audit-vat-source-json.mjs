// Compare the immutable PDF-derived snapshot against the publisher's structured
// be.STAT export, using exact dimensions, including null values and totals.
// No writes to the snapshot; source revision or transport failure fails closed.
import {readFile} from "node:fs/promises";
import {createHash} from "node:crypto";
import {validateVatSnapshot} from "../tools/vat-enterprise-statistics.mjs";
const snapshot=JSON.parse(await readFile(new URL("../public/structured-data/vat-enterprises/2025.json",import.meta.url),"utf8"));
if(!validateVatSnapshot(snapshot))throw Error("Invalid reviewed snapshot");
const measures={active:"Number of ent. subject to vat",registrations:"Number of registrations",deregistrations:"Number of deregistrations"};
const regions=["Flanders region","Brussels-Capital region","Walloon region","Foreigner","Unknown",null];
const sections=[..."ABCDEFGHIJKLMNOPQRSTUV","UNKNOWN","ALL"];
const hash=bytes=>createHash("sha256").update(bytes).digest("hex");
async function fetchBounded(url){
  const res=await fetch(url,{headers:{accept:"application/json"},redirect:"error",signal:AbortSignal.timeout(20000)});
  if(!res.ok)throw Error("HTTP "+res.status);
  const limit=2*1024*1024;
  if(Number(res.headers.get("content-length"))>limit)throw Error("Response too large");
  const reader=res.body.getReader(),chunks=[];let size=0;
  try{for(;;){const {value,done}=await reader.read();if(done)break;size+=value.length;if(size>limit)throw Error("Response too large");chunks.push(value)}}
  finally{await reader.cancel().catch(()=>{});}
  return Buffer.concat(chunks,size);
}
export function compareFacts(facts,table,field){
  if(!Array.isArray(facts)||facts.length!==sections.length*regions.length)throw Error("Unexpected fact count");
  const seen=new Set(),mismatches=[];
  for(const f of facts){
    if(f.Year!=="2025"||f["All economic activities"]!=="All economic activities"||f["All localities"]!=="All localities")throw Error("Unexpected year or dimensions");
    const sec=f.Section===null?"ALL":/^(?:Unknown|Unkown) economic activity$/i.test(f.Section)?"UNKNOWN":typeof f.Section==="string"?/^([A-V])\s/.exec(f.Section)?.[1]:undefined;
    const col=regions.indexOf(f.Region);
    if(!sections.includes(sec)||col<0||!Object.hasOwn(f,field))throw Error("Unexpected section, region or measure: "+JSON.stringify(Object.keys(f)));
    const k=sec+":"+col,v=f[field];
    if(seen.has(k)||v!==null&&(!Number.isSafeInteger(v)||v<0))throw Error("Duplicate or invalid cell "+k);
    seen.add(k);
    if(table[sec][col]!==v)mismatches.push({section:sec,region:regions[col],snapshot:table[sec][col],publisher:v});
  }
  return {cells:seen.size,matched:seen.size-mismatches.length,mismatches};
}
const evidence=await Promise.all(Object.entries(measures).map(async([name,field])=>{
  const source=snapshot.sources[name].pdf.replace(/\/PDF$/,"/JSON");
  try{
    const bytes=await fetchBounded(source),obj=JSON.parse(bytes.toString("utf8"));
    return{name,source,retrieved_at:new Date().toISOString(),bytes:bytes.length,sha256:hash(bytes),...compareFacts(obj.facts,snapshot.tables[name],field)};
  }catch(e){return{name,source,error:String(e.message||e)}}
}));
const result={snapshot_version:snapshot.version,snapshot_sha256:hash(await readFile(new URL("../public/structured-data/vat-enterprises/2025.json",import.meta.url))),results:evidence};
console.log(JSON.stringify(result,null,2));
if(evidence.some(x=>x.error||x.mismatches.length))process.exitCode=1;
