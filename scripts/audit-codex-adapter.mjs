// Research-only live replay. Read publisher payloads through stdin, emit
// metadata and hashes only; never persist or print the publisher's article text.
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";
import { normalizeCodexVersionList, selectCodexVersion, attachCodexVersionDetail } from "../lib/codex-versions.mjs";
import { compareArticleVersions } from "../lib/legislation.mjs";

const hash=text=>createHash("sha256").update(text,"utf8").digest("hex");
const maxBytes=16*1024*1024;
const previousDay=day=>{
  const date=new Date(day+"T00:00:00Z");
  date.setUTCDate(date.getUTCDate()-1);
  return date.toISOString().slice(0,10);
};

export function replayCodexAdapter({article,envelope,listEvidence,details,queries}){
  if(!Array.isArray(details)||details.length>6||!Array.isArray(queries)||queries.length>20)
    throw new TypeError("Invalid bounded replay input");
  const list=normalizeCodexVersionList(article,envelope,listEvidence);
  const versions=new Map(list.versions.map(v=>[v.nativeVersionId,v]));
  const attached=new Map();
  for(const entry of details){
    const id=entry.payload?.Id;
    if(!versions.has(id)||attached.has(id))throw new Error("Unlisted or duplicate replay detail");
    const version=attachCodexVersionDetail(versions.get(id),entry.payload,entry.evidence);
    const textSha256=hash(version.text);
    if(textSha256!==entry.textSha256)throw new Error("Transport and adapter text hash disagree");
    attached.set(id,{version,textSha256});
  }
  const selection=queries.map(day=>{
    const result=selectCodexVersion(list,day);
    const nativeVersionId=result.version?.nativeVersionId??null;
    return {day,status:result.status,nativeVersionId,textSha256:attached.get(nativeVersionId)?.textSha256??null,
      detailObserved:nativeVersionId===null?null:attached.has(nativeVersionId)};
  });
  const listCountMatched=list.reportedTotal===versions.size;
  // Establish adjacency from the entire reported list, not the fetched subset.
  // Both boundary dates must select the expected version unambiguously; a
  // conditional/overlapping interval can invalidate an apparent transition.
  const chronological=list.versions.filter(v=>v.start.kind==="date")
    .sort((a,b)=>a.start.day.localeCompare(b.start.day));
  const comparisons=[];
  if(listCountMatched)for(let i=1;i<chronological.length;i++){
    const a=chronological[i-1],b=chronological[i];
    if(a.end.kind!=="date"||a.end.day!==b.start.day)continue;
    const before=attached.get(a.nativeVersionId),after=attached.get(b.nativeVersionId);
    if(!before||!after)continue;
    if(selectCodexVersion(list,previousDay(b.start.day)).version?.id!==a.id||
      selectCodexVersion(list,b.start.day).version?.id!==b.id)continue;
    const comparison=compareArticleVersions(before.version,after.version);
    comparisons.push({before:a.nativeVersionId,after:b.nativeVersionId,status:comparison.status,
      beforeSha256:before.textSha256,afterSha256:after.textSha256});
  }
  return {article,reportedTotal:list.reportedTotal,normalized:list.versions.length,
    attached:attached.size,coverage:list.sourceCoverage,dateConvention:list.dateConvention,
    listCountMatched,allReportedDetailsAttached:listCountMatched&&versions.size===attached.size,
    selections:selection,comparisons};
}

async function main(){
  const chunks=[];let size=0;
  for await(const chunk of process.stdin){
    size+=chunk.length;
    if(size>maxBytes)throw new RangeError("Codex replay input exceeds byte budget");
    chunks.push(chunk);
  }
  const payload=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(Buffer.concat(chunks,size)));
  console.log(JSON.stringify(replayCodexAdapter(payload)));
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)
  main().catch(()=>{console.error("Codex adapter replay failed (raw payload withheld)");process.exitCode=1;});
