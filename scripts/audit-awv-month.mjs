// Opt-in full-file validation for maintainers. This is deliberately not a
// runtime query or a daily ingest: selected real files can exceed 50 MiB.
import {createHash} from "node:crypto";
import {createDelimitedAccumulator,parseDelimitedText} from "../public/tabular-records-v1.mjs";
import {AWV_SCHEMA_SHA,AWV_CUTOVER,inspectAwvReference,inspectAwvObservation,createAwvObservationAudit} from "../public/awv-observation-v1.mjs";
import {archivePartition,AWV_ARCHIVE_ID} from "../public/dataset-archive-v1.mjs";
const ROOT="https://opendata.apps.mow.vlaanderen.be/fietstellingen/";
async function streamFile(url,maxBytes,onChunk){
  const r=await fetch(url,{redirect:"error",signal:AbortSignal.timeout(90000),headers:{"user-agent":"Belgium-Data-Desk/3.1 (+https://data.vecture.be)","accept-encoding":"identity"}});
  if(r.status!==200||!r.body||r.headers.has("content-range"))throw Error("unexpected publisher response: "+r.status);
  const identity=!r.headers.get("content-encoding")||r.headers.get("content-encoding")==="identity";
  const length=r.headers.get("content-length"),declared=identity&&length!==null&&/^\d+$/.test(length)?Number(length):null;
  if(declared!==null&&declared>maxBytes){await r.body.cancel();throw Error("publisher file exceeds byte budget")}
  const reader=r.body.getReader(),hash=createHash("sha256");let bytes=0;
  try{for(;;){const {done,value}=await reader.read();if(done)break;bytes+=value.length;if(bytes>maxBytes)throw Error("publisher file exceeds byte budget");hash.update(value);onChunk(value)}}finally{await reader.cancel().catch(()=>{})}
  if(declared!==null&&bytes!==declared)throw Error("publisher content length mismatch");
  return {bytes,sha256:hash.digest("hex"),content_length_verified:declared!==null,etag:r.headers.get("etag")||null};
}
async function small(file){
  const parts=[];const meta=await streamFile(ROOT+file,256*1024,v=>parts.push(v));
  return {...meta,text:new TextDecoder("utf-8",{fatal:true}).decode(Buffer.concat(parts))};
}
async function refs(){
  const doc=await small("README.md");if(doc.sha256!==AWV_SCHEMA_SHA)throw Error("publisher schema changed; review before full audit");
  const sites=new Map(),directions=new Set(),results={};let valid=true;
  for(const [role,file] of [["sites","sites.csv"],["directions","richtingen.csv"]]){
    const {text,...meta}=await small(file);let repeated=0,invalid=0,orphans=0;
    const parsed=parseDelimitedText(text,{headerMode:"raw",sampleRows:0,inferRows:0,onRow(v){
      if(inspectAwvReference(v,role).length){invalid++;return}
      if(role==="sites"){if(sites.has(v[0]))repeated++;else sites.set(v[0],Number(v[9]))}
      else{const k=JSON.stringify(v.slice(0,2));if(directions.has(k))repeated++;else directions.add(k);if(!sites.has(v[0]))orphans++}
    }});
    results[role]={url:ROOT+file,...meta,records:parsed.rowCount,malformed_records:parsed.malformedRows,invalid_records:invalid,repeated_keys:repeated,orphan_site_keys:orphans};
    if(parsed.malformedRows||invalid||repeated||orphans||!parsed.rowCount)valid=false;
  }
  return {sites,directions,results,valid};
}
async function audit(month,reference){
  const p=archivePartition(AWV_ARCHIVE_ID,month);
  if(p?.status!=="listed_at_review")throw Error("month not in reviewed directory");
  const evidence=createAwvObservationAudit(month,{maxKeys:1250000});
  const eligible=month>=AWV_CUTOVER&&reference.valid,joins={matched_site_records:0,matched_direction_records:0,unmatched_site_records:0,unmatched_direction_records:0,ordinary_interval_mismatch_records:0},unmatchedSites=new Set(),unmatchedDirections=new Set(),typeRows=new Map();
  const parser=createDelimitedAccumulator(",",{headerMode:"raw",sampleRows:0,inferRows:0,onRow(v){
    evidence.observe(v);
    const rec=inspectAwvObservation(v,month);if(rec.issues.length)return;
    typeRows.set(rec.type,(typeRows.get(rec.type)||0)+1);
    if(!eligible)return;
    const site=reference.sites.get(rec.site),key=JSON.stringify([rec.site,rec.direction]);
    if(site!==undefined){joins.matched_site_records++;if(!rec.transition&&rec.wallMinutes!==site)joins.ordinary_interval_mismatch_records++}
    else{joins.unmatched_site_records++;unmatchedSites.add(rec.site)}
    if(reference.directions.has(key))joins.matched_direction_records++;else{joins.unmatched_direction_records++;unmatchedDirections.add(key)}
  }});
  const decoder=new TextDecoder("utf-8",{fatal:true});
  const meta=await streamFile(p.url,96*1024*1024,v=>parser.push(decoder.decode(v,{stream:true})));
  parser.push(decoder.decode());const parsed=parser.finish();
  return {month,url:p.url,...meta,raw_records:parsed.rowCount,malformed_records:parsed.malformedRows,field_count:parsed.headers.length,observation_evidence:evidence.result({wholeFile:true}),
    conforming_records_by_count_type:Object.fromEntries(typeRows),
    reference_join:eligible?{status:"checked_against_dated_current_reference_files",...joins,unmatched_site_ids:[...unmatchedSites].slice(0,20),unmatched_direction_keys:[...unmatchedDirections].slice(0,20)}:{status:month<AWV_CUTOVER?"historical_namespace_mapping_not_available":"reference_validation_failed"},
    note:"Complete response bytes checked; not proof of complete expected observations, uptime, official report inclusion or disjoint direction totals."};
}
try{
  const reference=await refs();console.log(JSON.stringify({kind:"awv_reference_audit",valid:reference.valid,files:reference.results}));
  for(const month of (process.argv.slice(2).length?process.argv.slice(2):["2026-10","2026-11"])){
    try{console.log(JSON.stringify({kind:"awv_month_audit",...await audit(month,reference)}))}
    catch(e){console.log(JSON.stringify({kind:"awv_month_audit",month,status:"unavailable",reason:String(e.message||e)}))}
  }
}catch(e){console.log(JSON.stringify({kind:"awv_reference_audit",status:"unavailable",reason:String(e.message||e)}))}
