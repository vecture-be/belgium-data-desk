// Candidate-only Codex corpus capture; no production imports or activation.
import {createHash,randomUUID} from "node:crypto";
import {mkdir,readFile,open,link,unlink,lstat} from "node:fs/promises";
import {join,resolve} from "node:path";
import {pathToFileURL} from "node:url";
import {normalizeCodexVersionList,attachCodexVersionDetail,selectCodexVersion} from "../lib/codex-versions.mjs";

const origin="https://codex.opendata.api.vlaanderen.be";
const scope="flemish.codex.api.text";
export const sha=value=>createHash("sha256").update(value).digest("hex");
const digest=value=>sha(JSON.stringify(value));
const isHash=s=>typeof s==="string"&&/^[a-f0-9]{64}$/.test(s);
const positive=n=>Number.isSafeInteger(n)&&n>0;
const day=s=>typeof s==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s;
const listPath=id=>"/api/WetgevingArtikel/"+id+"/Versies";
const detailPath=id=>"/api/WetgevingArtikelVersie/"+id;
const maxVersions=128, maxRecord=32*1024*1024;
const dateFields=["StartDatum","EindDatum","StartDatumConditie","EindDatumConditie"];
const fieldKeys=["Id","WetgevingArtikelId","ArtikelNummer","ArtikelType",...dateFields];
const pick=(row,keys)=>Object.fromEntries(keys.filter(k=>Object.hasOwn(row,k)).map(k=>[k,row[k]]));
function projectList(payload){
  if(!payload||!Array.isArray(payload.ResultatenLijst))throw Error("Invalid list");
  return {TotaalAantal:payload.TotaalAantal,ResultatenLijst:payload.ResultatenLijst.map(row=>{
    if(!row||typeof row!=="object")throw Error("Invalid list row");
    const result=pick(row,fieldKeys);
    for(const k of Object.keys(result)){
      const v=result[k];
      if(v!==null&&typeof v!=="string"&&typeof v!=="number")throw Error("Non-scalar list field");
      if(typeof v==="string"&&v.length>256)throw Error("List field exceeds budget");
    }
    return result;
  }).sort((a,b)=>a.Id-b.Id)};
}
function observed(r){
  if(!r||!day(r.observedOn)||!isHash(r.sha256))throw Error("Missing observation evidence");
  return {observedOn:r.observedOn,sha256:r.sha256};
}
function complete(article,projection,evidence){
  const list=normalizeCodexVersionList(article,projection,evidence);
  if(list.versions.length!==list.reportedTotal||list.versions.length>maxVersions||!list.versions.length)
    throw Error("Incomplete, empty or over-budget version list");
  return list;
}
// Only exact version text hashes explicitly reviewed by the operator may be
// retained. A scope review must establish the text is normative and excludes
// editorial/third-party content; a hash alone is not rights authentication.
export function validatePlan(p){
  if(!p||p.scope!==scope||!Array.isArray(p.articles)||!p.articles.length||p.articles.length>32||
    p.articles.some(id=>!positive(id))||new Set(p.articles).size!==p.articles.length||
    !/^[a-f0-9]{40}$/.test(p.normalizerRevision??"")||!isHash(p.policySha256))
    throw Error("Invalid capture plan");
  const reviewedText=p.reviewedText??{};
  if(!reviewedText||typeof reviewedText!=="object"||Array.isArray(reviewedText))throw Error("Invalid text scope");
  for(const [key,record] of Object.entries(reviewedText)){
    if(!/^[1-9]\d*:[1-9]\d*$/.test(key)||!p.articles.includes(Number(key.split(":")[0]))||
      !isHash(record?.textSha256)||typeof record.reviewRecordId!=="string"||
      !record.reviewRecordId.trim()||record.reviewRecordId.length>256)
      throw Error("Invalid exact text review reference");
  }
  return {scope,articles:[...p.articles],normalizerRevision:p.normalizerRevision,
    policySha256:p.policySha256,reviewedText:Object.fromEntries(Object.entries(reviewedText).sort(([a],[b])=>a.localeCompare(b)))};
}
export async function captureArticle(article,plan,{read}){
  plan=validatePlan(plan);
  if(!plan.articles.includes(article)||typeof read!=="function")throw Error("Article outside plan");
  const before=await read(listPath(article)), beforeEvidence=observed(before);
  const projection=projectList(before.payload), list=complete(article,projection,beforeEvidence);
  const details=[];
  let retainedBytes=0;
  for(const v of list.versions){
    const r=await read(detailPath(v.nativeVersionId)), evidence=observed(r);
    const attached=attachCodexVersionDetail(v,r.payload,evidence);
    const textSha256=sha(attached.text),review=plan.reviewedText[article+":"+v.nativeVersionId];
    if(review&&review.textSha256!==textSha256)throw Error("Reviewed text hash changed");
    const item={id:v.nativeVersionId,evidence,textSha256,
      projection:pick(r.payload,["Id","WetgevingArtikelId",...dateFields])};
    if(review){
      retainedBytes+=Buffer.byteLength(attached.text);
      if(retainedBytes>maxRecord/2)throw Error("Retained text budget exceeded");
      item.text=attached.text;
      item.reviewRecordId=review.reviewRecordId;
    }
    details.push(item);
  }
  const after=await read(listPath(article)), afterEvidence=observed(after);
  const afterProjection=projectList(after.payload);
  complete(article,afterProjection,afterEvidence);
  if(digest(projection)!==digest(afterProjection))throw Error("Version list changed during capture");
  const content={format:"codex-version-candidate-v1",article,planSha256:digest(plan),
    scope,normalizerRevision:plan.normalizerRevision,policySha256:plan.policySha256,
    beforeEvidence,afterEvidence,projection,afterProjection,details,activationEligible:false,
    coverage:"complete_returned_article_list_only",legalForce:"not_established"};
  return {candidateSha256:digest(content),content};
}
// Reconstruct from retained allowed fields, not from original response bytes.
// Text hashes without text remain observed provenance, not replayed raw bytes.
export function replayCandidate(candidate,plan){
  plan=validatePlan(plan);
  const c=candidate?.content;
  if(!c||!isHash(candidate.candidateSha256)||digest(c)!==candidate.candidateSha256||
    c.format!=="codex-version-candidate-v1"||!plan.articles.includes(c.article)||
    c.planSha256!==digest(plan)||c.scope!==scope||c.normalizerRevision!==plan.normalizerRevision||
    c.policySha256!==plan.policySha256||c.activationEligible!==false||
    c.coverage!=="complete_returned_article_list_only"||c.legalForce!=="not_established")
    throw Error("Invalid candidate identity or digest");
  observed(c.beforeEvidence);observed(c.afterEvidence);
  if(c.beforeEvidence.observedOn>c.afterEvidence.observedOn||
    digest(projectList(c.projection))!==digest(c.projection)||
    digest(projectList(c.afterProjection))!==digest(c.afterProjection)||
    digest(c.projection)!==digest(c.afterProjection))throw Error("Invalid list evidence");
  const list=complete(c.article,c.projection,c.beforeEvidence);
  complete(c.article,c.afterProjection,c.afterEvidence);
  if(!Array.isArray(c.details)||c.details.length!==list.versions.length)throw Error("Missing detail");
  const versions=list.versions.map((v,i)=>{
    const d=c.details[i],review=plan.reviewedText[c.article+":"+v.nativeVersionId];
    if(d?.id!==v.nativeVersionId||!isHash(d.textSha256))throw Error("Invalid detail identity");
    observed(d.evidence);
    if(d.evidence.observedOn<c.beforeEvidence.observedOn||d.evidence.observedOn>c.afterEvidence.observedOn)
      throw Error("Invalid detail observation order");
    if(review){
      if(typeof d.text!=="string"||sha(d.text)!==d.textSha256||d.textSha256!==review.textSha256||
        d.reviewRecordId!==review.reviewRecordId)throw Error("Invalid retained text");
    }else if(Object.hasOwn(d,"text")||Object.hasOwn(d,"reviewRecordId"))throw Error("Unreviewed text retained");
    if(!d.projection||digest(pick(d.projection,["Id","WetgevingArtikelId",...dateFields]))!==digest(d.projection))
      throw Error("Unexpected detail projection");
    // A nonempty placeholder is used solely to invoke canonical identity/date
    // validation when no text was retained. Never expose it as legal text.
    const attached=attachCodexVersionDetail(v,{...d.projection,Tekst:review?d.text:"[metadata replay only]"},d.evidence);
    const {text,textRepresentation,...metadata}=attached;
    return {...metadata,...(review?{text,textRepresentation}:{}),textSha256:d.textSha256,
      textRetained:Boolean(review),rawResponseReplay:false};
  });
  return {article:c.article,list,versions,candidateSha256:candidate.candidateSha256,
    activationEligible:false,legalForce:"not_established"};
}
export function lookup(candidate,plan,asOf){
  const replay=replayCandidate(candidate,plan), selected=selectCodexVersion(replay.list,asOf);
  if(selected.status!=="matched")return selected;
  const version=replay.versions.find(v=>v.nativeVersionId===selected.version.nativeVersionId);
  return {...selected,status:version.textRetained?"retained_text":"metadata_only",version};
}
async function load(path){
  const st=await lstat(path);
  if(!st.isFile()||st.size>maxRecord)throw Error("Unsafe or oversized candidate file");
  return JSON.parse(await readFile(path,"utf8"));
}
async function publish(path,candidate){
  const raw=JSON.stringify(candidate);
  if(Buffer.byteLength(raw)>maxRecord)throw Error("Candidate exceeds byte budget");
  const temp=path+"."+randomUUID()+".tmp";
  const file=await open(temp,"wx",0o600);
  try{
    try{await file.writeFile(raw);await file.sync();}finally{await file.close();}
    // Hard link is atomic and refuses to replace an existing checkpoint.
    await link(temp,path);
    const dir=await open(resolve(path,".."),"r");
    try{await dir.sync();}finally{await dir.close();}
  }finally{await unlink(temp);}
}
export async function captureBatch(directory,plan,{read}){
  plan=validatePlan(plan);
  await mkdir(directory,{recursive:true,mode:0o700});
  const st=await lstat(directory);
  if(!st.isDirectory()||(st.mode&0o077)!==0)throw Error("Private staging directory required");
  const report=[];
  for(const article of plan.articles){
    const path=join(directory,article+".json");
    let existing;
    try{existing=await load(path);}catch(e){if(e.code!=="ENOENT")throw e;}
    if(existing){
      const replay=replayCandidate(existing,plan);
      if(replay.article!==article)throw Error("Checkpoint filename identity mismatch");
      report.push({article,status:"resumed",versions:replay.versions.length,digest:replay.candidateSha256});
      continue;
    }
    const candidate=await captureArticle(article,plan,{read});
    replayCandidate(candidate,plan);
    await publish(path,candidate);
    const replay=replayCandidate(await load(path),plan);
    report.push({article,status:"captured",versions:replay.versions.length,digest:replay.candidateSha256});
  }
  return report;
}
export function publisherReader(){
  let requests=0,totalBytes=0;
  return async path=>{
    if(!/^\/api\/(?:WetgevingArtikel\/[1-9]\d*\/Versies|WetgevingArtikelVersie\/[1-9]\d*)$/.test(path)||
       ++requests>512)throw Error("Publisher request budget exceeded");
    const r=await fetch(origin+path,{redirect:"error",signal:AbortSignal.timeout(15000),headers:{accept:"application/json"}});
    if(r.status!==200||!r.body){await r.body?.cancel();throw Error("Publisher response unavailable");}
    const reader=r.body.getReader(), chunks=[];
    let size=0;
    try{
      while(true){
        const {done,value}=await reader.read();if(done)break;
        size+=value.byteLength;totalBytes+=value.byteLength;
        if(size>2*1024*1024||totalBytes>64*1024*1024)throw Error("Publisher byte budget exceeded");
        chunks.push(Buffer.from(value));
      }
    }finally{await reader.cancel();reader.releaseLock();}
    const raw=Buffer.concat(chunks,size);
    return {payload:JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(raw)),
      observedOn:new Date().toISOString().slice(0,10),sha256:sha(raw)};
  };
}
async function main(){
  const [mode,directory,planPath]=process.argv.slice(2);
  if(mode!=="capture"||!directory||!planPath)throw Error("Usage: capture <private-directory> <plan.json>");
  const plan=JSON.parse(await readFile(planPath,"utf8"));
  console.log(JSON.stringify(await captureBatch(directory,plan,{read:publisherReader()})));
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)
  main().catch(()=>{console.error("Codex candidate capture failed; source payload withheld; previous checkpoints unchanged");process.exitCode=1;});
