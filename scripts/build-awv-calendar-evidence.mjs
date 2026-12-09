// Explicit, opt-in reproducible evidence build. Only already audited, exact
// source fingerprints are accepted. No full-file fetch on runtime requests.
import {createHash} from "node:crypto";
import {mkdir,writeFile} from "node:fs/promises";
import path from "node:path";
import {parseDelimitedText,createDelimitedAccumulator} from "../public/tabular-records-v1.mjs";
import {AWV_SCHEMA_SHA,inspectAwvReference} from "../public/awv-observation-v1.mjs";
import {awvReviewedMonthAudit,awvReviewedReferenceAudit,awvReviewedMonths} from "../public/awv-audit-evidence-v1.mjs";
import {createAwvCalendarAudit,AWV_DAILY_FIELDS,awvDailyShard} from "../public/awv-calendar-v1.mjs";
const root="https://opendata.apps.mow.vlaanderen.be/fietstellingen/";
async function stream(url,expected,limit,onChunk){
  const r=await fetch(url,{redirect:"error",signal:AbortSignal.timeout(90000),headers:{"user-agent":"Belgium-Data-Desk/3.1 (+https://data.vecture.be)","accept-encoding":"identity"}});
  if(r.status!==200||!r.body||r.headers.has("content-range"))throw Error("unexpected HTTP response "+r.status);
  const reader=r.body.getReader(),hash=createHash("sha256");let size=0;
  try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>limit)throw Error("byte budget exceeded");hash.update(value);onChunk(value)}}finally{await reader.cancel().catch(()=>{})}
  if(hash.digest("hex")!==expected.sha256||expected.bytes!=null&&size!==expected.bytes)throw Error("audited source fingerprint changed: "+url);
}
async function small(file,expected){const chunks=[];await stream(root+file,expected,256*1024,v=>chunks.push(v));return new TextDecoder("utf-8",{fatal:true}).decode(Buffer.concat(chunks))}
await small("README.md",{sha256:AWV_SCHEMA_SHA});
const sites=new Map(),directions=new Map();
for(const [role,file] of [["sites","sites.csv"],["directions","richtingen.csv"]]){
  const expected=awvReviewedReferenceAudit(role);
  const parsed=parseDelimitedText(await small(file,expected),{headerMode:"raw",sampleRows:0,inferRows:0,onRow(v){
    if(inspectAwvReference(v,role).length)throw Error("reference row mismatch");
    if(role==="sites"){
      if(sites.has(v[0]))throw Error("duplicate site reference");
      sites.set(v[0],{site_id:v[0],name:v[4],municipality:v[8],interval:Number(v[9]),first_measurement_date:v[10]||null});
    }else{
      const k=JSON.stringify(v.slice(0,2));if(directions.has(k)||!sites.has(v[0]))throw Error("invalid direction reference key");
      directions.set(k,v[2]);
    }
  }});
  if(parsed.malformedRows||parsed.rowCount!==expected.records)throw Error("reference count mismatch");
}
// Optional output directory for reproducible publication, rather than copying logs.
const cli=process.argv.slice(2),outputFlag=cli.find(x=>x.startsWith("--output-dir=")),outputDir=outputFlag?.slice("--output-dir=".length);
if(outputFlag&&!outputDir)throw Error("output directory must be nonempty");
const requested=cli.filter(x=>x!==outputFlag),selectedMonths=requested.length?requested:awvReviewedMonths();
if(outputDir)await mkdir(outputDir,{recursive:true});
if(selectedMonths.some(m=>!awvReviewedMonths().includes(m)))throw Error("Only independently audited analytical months are supported");
for(const month of selectedMonths){
  const expected=awvReviewedMonthAudit(month),audit=createAwvCalendarAudit(month,sites,{includeDaily:true});
  const parser=createDelimitedAccumulator(",",{headerMode:"raw",sampleRows:0,inferRows:0,onRow:v=>audit.observe(v)});
  const decoder=new TextDecoder("utf-8",{fatal:true});
  await stream(expected.source,expected,96*1024*1024,v=>parser.push(decoder.decode(v,{stream:true})));
  parser.push(decoder.decode());const parsed=parser.finish(),result=audit.finish();
  if(parsed.malformedRows||parsed.rowCount!==expected.records||result.rejected_records||result.other_count_type_records||result.rows.reduce((n,r)=>n+r[2],0)!==parsed.rowCount)throw Error("record reconciliation failed for "+month);
  const selectedSites=[...new Set(result.rows.map(r=>r[0]))].sort().map(id=>sites.get(id));
  const meta={version:1,reviewed_on:expected.reviewed_on,month,source:expected.source,source_sha256:expected.sha256,site_reference_sha256:expected.reference_join.site_reference_sha256,direction_reference_sha256:expected.reference_join.direction_reference_sha256,schema_sha256:AWV_SCHEMA_SHA,source_records:expected.records,fields:result.fields};
  if(outputDir){
    const rows=result.rows.map(row=>({row,direction_name:directions.get(JSON.stringify(row.slice(0,2)))||null}));
    const {version,reviewed_on,source_sha256,site_reference_sha256,direction_reference_sha256,schema_sha256}=meta;
    await writeFile(path.join(outputDir,"awv-calendar-"+month+".json"),JSON.stringify({...meta,sites:selectedSites,rows})+"\n");
    for(let shard=0;shard<4;shard++){
      const streams=result.daily.filter(s=>awvDailyShard(s.site_id)===shard);
      await writeFile(path.join(outputDir,"awv-daily-"+month+"-"+shard+".json"),JSON.stringify({version,reviewed_on,month,shard,source_sha256,site_reference_sha256,direction_reference_sha256,schema_sha256,fields:AWV_DAILY_FIELDS,streams})+"\n");
    }
  }
  // Separate short machine-readable log records, so the exact generated
  // evidence can be committed without copying numbers by hand.
  console.log("AWV_CAL_META "+JSON.stringify(meta));
  for(const s of selectedSites)console.log("AWV_CAL_SITE "+JSON.stringify({month,site:s}));
  for(const row of result.rows)console.log("AWV_CAL_ROW "+JSON.stringify({month,row,direction_name:directions.get(JSON.stringify(row.slice(0,2)))||null}));
  for(const daily of result.daily)console.log("AWV_DAILY_ROW "+JSON.stringify({month,...daily}));
  const full=result.rows.filter(r=>r[9]===0&&r[10]===0&&r[11]===0&&r[12]===0&&r[5]===0);
  console.log("AWV_CAL_SUMMARY "+JSON.stringify({month,streams:result.rows.length,complete_calendar_streams:full.length,missing_calendar_slots:result.rows.reduce((n,r)=>n+r[9],0),excess_calendar_slots:result.rows.reduce((n,r)=>n+r[10],0),off_grid_records:result.rows.reduce((n,r)=>n+r[11],0),ambiguous_records:result.rows.reduce((n,r)=>n+r[13],0),source_records:parsed.rowCount}));
}
