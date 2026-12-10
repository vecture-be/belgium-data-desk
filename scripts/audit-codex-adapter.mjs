// Research-only live replay. Read publisher payloads through stdin, emit
// metadata and hashes only; never persist or print the publisher's article text.
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { normalizeCodexVersionList, selectCodexVersion, attachCodexVersionDetail } from "../lib/codex-versions.mjs";
import { compareArticleVersions } from "../lib/legislation.mjs";

const hash=text=>createHash("sha256").update(text,"utf8").digest("hex");
const maxBytes=16*1024*1024;
const input=readFileSync(0);
if(input.length>maxBytes)throw new RangeError("Codex replay input exceeds byte budget");
const {article,envelope,listEvidence,details,queries}=JSON.parse(input.toString("utf8"));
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
  return {day,status:result.status,nativeVersionId,textSha256:attached.get(nativeVersionId)?.textSha256??null};
});
// Compare only adjacent normalized versions with exact detail text. Conditional
// or incomplete intervals are not an established chronological sequence.
const chronological=[...attached.values()].filter(({version:v})=>v.start.kind==="date")
  .sort((a,b)=>a.version.start.day.localeCompare(b.version.start.day));
const comparisons=[];
for(let i=1;i<chronological.length;i++){
  const before=chronological[i-1],after=chronological[i];
  if(before.version.end.kind!=="date"||before.version.end.day!==after.version.start.day)continue;
  const comparison=compareArticleVersions(before.version,after.version);
  comparisons.push({before:before.version.nativeVersionId,after:after.version.nativeVersionId,status:comparison.status,
    beforeSha256:before.textSha256,afterSha256:after.textSha256});
}
console.log(JSON.stringify({article,reportedTotal:list.reportedTotal,normalized:list.versions.length,
  attached:attached.size,coverage:list.sourceCoverage,dateConvention:list.dateConvention,
  selections:selection,comparisons}));
