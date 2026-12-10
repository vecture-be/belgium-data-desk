// Read-only research audit. Do not publish, deploy, or promote source data.
import { createHash } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { parseWalloonPublicationExport, SOURCE } from "../lib/walloon-publications.mjs";
import { buildPublicationIndex } from "../lib/legislative-publication-index.mjs";

const maxBytes=20*1024*1024;
const countUrl="https://www.odwb.be/api/explore/v2.1/catalog/datasets/pw_publicationsdetail/records?limit=1";
const hash=bytes=>createHash("sha256").update(bytes).digest("hex");
const increment=(counts,key)=>counts.set(key,(counts.get(key)||0)+1);
const sorted=counts=>Object.fromEntries([...counts].sort(([a],[b])=>a<b?-1:a>b?1:0));

// Transport integrity and row-count corroboration are not historical coverage.
// Counts must come from the same unfiltered collection, before and after export.
export function auditExport(bytes,{observedOn,publisherProcessingDate=null,countBefore=null,countAfter=null,inputScope="local_export"}={}) {
  if(!(bytes instanceof Uint8Array)||!bytes.length||bytes.length>maxBytes)throw new RangeError("Export exceeds byte budget or is empty");
  for(const count of [countBefore,countAfter])if(count!==null&&(!Number.isSafeInteger(count)||count<0))throw new TypeError("Invalid source count");
  const csv=new TextDecoder("utf-8",{fatal:true}).decode(bytes);
  const normalized=parseWalloonPublicationExport(csv,{observedOn,publisherProcessingDate,inputScope});
  const {coverage,records,conflicts,rejected}=normalized;
  const countsMatch=countBefore!==null&&countBefore===countAfter&&countBefore===coverage.inputRows;
  const kinds=new Map(), conflictFields=new Map(), sourceTypes=new Map(), unclassifiedLabels=new Map(), rejectedFields=new Map();
  let futureDates=0,mediaVariants=0,unresolvedMedia=0,missingDocumentUrls=0,missingTitles=0;
  let earliest=null,latest=null;
  for(const r of records){
    increment(kinds,r.kind);increment(sourceTypes,r.sourceType);
    if(r.kind==="unclassified_publication")increment(unclassifiedLabels,JSON.stringify([r.sourceType,r.sourceTypeLabel]));
    if(r.sourceDate<earliest||earliest===null)earliest=r.sourceDate;
    if(r.sourceDate>latest||latest===null)latest=r.sourceDate;
    if(r.dateEvidence==="future_source_date")futureDates++;
    if(r.sourceRowCount>1)mediaVariants++;
    unresolvedMedia+=r.unresolvedMediaReferenceCount;
    if(!r.documentUrl)missingDocumentUrls++;
    if(!r.title)missingTitles++;
  }
  for(const c of conflicts){
    for(const field of Object.keys(c.fields))increment(conflictFields,field);
    if(c.reason)increment(conflictFields,c.reason);
  }
  for(const row of rejected)for(const field of row.invalidFields)increment(rejectedFields,field);
  const index=buildPublicationIndex(records);
  // Replay every indexed ID and reference, including records without titles.
  let idFailures=0,referenceFailures=0,ambiguousReferences=0;
  for(const r of records){
    const byId=index.search({query:r.id});
    if(byId.total!==1||byId.results[0]?.id!==r.id)idFailures++;
    if(r.reference){
      const byRef=index.search({query:r.reference,limit:50});
      if(byRef.total>1)ambiguousReferences++;
      if(!byRef.results.some(hit=>hit.id===r.id))referenceFailures++;
    }
  }
  return {
    retrieval:{indexed:index.size,idFailures,referenceFailures,recordsWithAmbiguousReference:ambiguousReferences},
    source:normalized.source, rawSha256:hash(bytes), bytes:bytes.length,
    normalizedRecordsSha256:hash(JSON.stringify(records)),
    coverage:{...coverage, countBefore,countAfter, countCorroboration:countsMatch?"matched":"unverified_or_changed"},
    quality:{kinds:sorted(kinds),sourceTypes:sorted(sourceTypes),conflictFields:sorted(conflictFields),rejectedFields:sorted(rejectedFields),
      unclassifiedTypeLabels:[...unclassifiedLabels].sort(([a],[b])=>a<b?-1:a>b?1:0).map(([key,count])=>{const [sourceType,sourceTypeLabel]=JSON.parse(key);return {sourceType,sourceTypeLabel,count};}),futureDates,
      multiRowPublications:mediaVariants,unresolvedMediaReferences:unresolvedMedia,missingDocumentUrls,missingTitles,earliestSourceDate:earliest,latestSourceDate:latest},
    // No implicit promotion, even when counts agree: rights, scope and
    // reconciliation of conflicts still require review.
    reviewRequired:true,
    integrity:coverage.rejectedRows||coverage.conflictingPublications?"quarantine_required":countsMatch?"count_corroborated":"coverage_unverified"
  };
}
async function boundedDownload(url,limit,fetchImpl=fetch) {
  const signal=AbortSignal.timeout(45_000);
  let current=new URL(url);
  for(let i=0;i<4;i++){
    if(current.origin!=="https://www.odwb.be"||current.username||current.password)throw Error("Unexpected source origin");
    const r=await fetchImpl(current.href,{redirect:"manual",signal,headers:{accept:"*/*"}});
    if([301,302,303,307,308].includes(r.status)){
      const location=r.headers.get("location");
      await r.body?.cancel();
      if(!location)throw Error("Source redirect missing location");
      current=new URL(location,current);continue;
    }
    if(!r.ok||r.status===206||!r.body)throw Error("Source did not return a complete successful response: "+r.status);
    const length=r.headers.get("content-length");
    if(length!==null&&Number(length)>limit)throw Error("Source response exceeds byte budget");
    const reader=r.body.getReader(), chunks=[];
    let size=0;
    try{
      while(true){
        const {done,value}=await reader.read();if(done)break;
        size+=value.byteLength;if(size>limit)throw Error("Source response exceeds byte budget");
        chunks.push(Buffer.from(value));
      }
    }finally{await reader.cancel();reader.releaseLock();}
    return Buffer.concat(chunks,size);
  }
  throw Error("Source redirect limit exceeded");
}
async function readCount(){
  const data=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(await boundedDownload(countUrl,1024*1024)));
  if(!Number.isSafeInteger(data.total_count)||data.total_count<0)throw Error("Unexpected count response");
  return data.total_count;
}
async function main(){
  const args=process.argv.slice(2);
  if(args.length&&!(args.length===2&&args[0]==="--file"))throw Error("Usage: node scripts/audit-walloon-publications.mjs [--file local.csv]");
  const observedOn=new Date().toISOString().slice(0,10);
  let bytes,countBefore=null,countAfter=null;
  if(args.length){
    if((await stat(args[1])).size>maxBytes)throw Error("Local export exceeds byte budget");
    bytes=await readFile(args[1]);
  }else{
    // One count probe on each side, no paging or repeated bulk downloads.
    try{countBefore=await readCount();}catch(e){console.error("Count before unavailable:",e.message);}
    bytes=await boundedDownload(SOURCE.url,maxBytes);
    try{countAfter=await readCount();}catch(e){console.error("Count after unavailable:",e.message);}
  }
  const report=auditExport(bytes,{observedOn,countBefore,countAfter,inputScope:args.length?"local_export":"publisher_export"});
  console.log(JSON.stringify(report,null,2));
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  main().catch(e=>{console.error("Walloon publication audit failed:",e.message);process.exitCode=1;});
}
