// Isolated metadata-first retrieval. The caller supplies a bounded publisher
// transport; no runtime network dependency or public MCP registration here.
import {normalizeCodexVersionList,selectCodexVersion,attachCodexVersionDetail} from "./codex-versions.mjs";

const positiveId=n=>Number.isSafeInteger(n)&&n>0;
const validDay=s=>typeof s==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s;
const listPath=id=>"/api/WetgevingArtikel/"+id+"/Versies";
const detailPath=id=>"/api/WetgevingArtikelVersie/"+id;
// Compare the fields consumed by selection and detail association, independent
// of source row order, raw serialization, and observation timestamp.
function listKey(list){
  return JSON.stringify([list.articleId,list.reportedTotal,[...list.versions]
    .sort((a,b)=>a.nativeVersionId-b.nativeVersionId)
    .map(v=>[v.nativeVersionId,v.sourceDates,v.articleNumber,v.articleType])]);
}
function evidence(result){
  if(!result||!validDay(result.observedOn)||typeof result.sha256!=="string"||
    !/^[a-f0-9]{64}$/.test(result.sha256))throw new TypeError("Missing source observation evidence");
  return {observedOn:result.observedOn,sha256:result.sha256};
}

export async function retrieveCodexVersions(article, dates, {read}={}){
  if(!positiveId(article)||!Array.isArray(dates)||!dates.length||dates.length>8||
     dates.some(d=>!validDay(d))||typeof read!=="function")throw new TypeError("Invalid bounded retrieval request");
  const loadList=async()=>{
    const r=await read(listPath(article));
    return {list:normalizeCodexVersionList(article,r.payload,evidence(r)),evidence:evidence(r)};
  };
  const initial=await loadList();
  const selections=dates.map(d=>selectCodexVersion(initial.list,d));
  const selected=new Map();
  for(const s of selections)if(s.status==="matched")selected.set(s.version.nativeVersionId,s.version);
  const details=new Map();
  for(const [id,version] of selected){
    let r;
    try{r=await read(detailPath(id));}
    catch{details.set(id,{status:"detail_unavailable"});continue;}
    try{details.set(id,{status:"retrieved",version:attachCodexVersionDetail(version,r.payload,evidence(r))});}
    catch{details.set(id,{status:"detail_evidence_mismatch"});}
  }
  // An unrelated detail failure must not invalidate other selections. A
  // changed/unavailable version list, however, invalidates the edition.
  let final, consistency="matched";
  try{
    final=await loadList();
    if(listKey(initial.list)!==listKey(final.list))consistency="changed";
  }catch{consistency="unverified";}
  const listEvidence={before:initial.evidence,after:final?.evidence??null,consistency};
  if(consistency!=="matched")return {status:"indeterminate_edition",listEvidence,
    results:dates.map(day=>({day,status:"indeterminate_edition"})),legalForce:"not_established"};
  return {status:"observed",listEvidence,legalForce:"not_established",sourceCoverage:"publisher_list_only",
    results:selections.map(s=>{
      if(s.status!=="matched")return s;
      const d=details.get(s.version.nativeVersionId);
      return d.status==="retrieved"?{...s,status:"retrieved",version:d.version}:
        {...s,status:d.status,version:s.version};
    })};
}
