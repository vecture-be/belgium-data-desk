// Read-only live audit bridge. Raw article text is processed via stdin and never
// written to stdout, artifacts, or repository files.
import { createHash } from "node:crypto";
import { normalizeCodexVersionList, selectCodexVersion, attachCodexVersionDetail } from "../lib/codex-versions.mjs";

const maxInput=16*1024*1024;
const hash=value=>createHash("sha256").update(value,"utf8").digest("hex");

export function replayCodexAdapter({article,envelope,listEvidence,details,asOf}){
  const list=normalizeCodexVersionList(article,envelope,listEvidence);
  const versions=new Map(list.versions.map(v=>[v.nativeVersionId,v]));
  const attached=new Set(), checks=[];
  for(const entry of details){
    const id=entry?.detail?.Id;
    if(!versions.has(id)||attached.has(id))throw Error("Unlisted or duplicate detail");
    const version=attachCodexVersionDetail(versions.get(id),entry.detail,entry.evidence);
    const textHash=hash(version.text);
    if(textHash!==entry.expectedTextSha256)throw Error("Exact source text hash mismatch");
    attached.add(id);
    checks.push({id,textSha256:textHash});
  }
  const dates=new Set([asOf]);
  for(const version of list.versions){
    if(version.start.kind==="date")dates.add(version.start.day);
  }
  const selections=[...dates].sort().map(day=>{
    const selection=selectCodexVersion(list,day);
    const selectedVersionId=selection.version?.nativeVersionId??null;
    return {day,status:selection.status,selectedVersionId,
      selectedTextObserved:selectedVersionId===null?null:attached.has(selectedVersionId)};
  });
  return {status:"replayed",article,reportedTotal:list.reportedTotal,listed:versions.size,
    attached:attached.size,allReportedDetailsAttached:list.reportedTotal===versions.size&&versions.size===attached.size,
    details:checks,selections,legalForce:"not_established",dateConvention:list.dateConvention};
}

async function main(){
  const chunks=[];let size=0;
  for await(const chunk of process.stdin){
    size+=chunk.length;
    if(size>maxInput)throw Error("Input exceeds audit budget");
    chunks.push(chunk);
  }
  const data=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(Buffer.concat(chunks,size)));
  console.log(JSON.stringify(replayCodexAdapter(data)));
}
main().catch(()=>{console.error("Codex JS adapter replay failed (raw payload withheld)");process.exitCode=1;});
