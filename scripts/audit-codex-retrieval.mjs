// Read-only live retrieval audit. Source text stays in memory; logs only
// contain version IDs, hashes and coverage/status evidence.
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {pathToFileURL} from "node:url";
import {retrieveCodexVersions} from "../lib/codex-retrieval.mjs";
import {compareArticleVersions} from "../lib/legislation.mjs";
import {buildLegislativeQueryFacade} from "../lib/legislative-query-facade.mjs";

const origin="https://codex.opendata.api.vlaanderen.be";
const maxBytes=2*1024*1024;
const hash=value=>createHash("sha256").update(value).digest("hex");
async function readPublisher(path){
  if(!/^\/api\/(?:WetgevingArtikel\/[1-9]\d*\/Versies|WetgevingArtikelVersie\/[1-9]\d*)$/.test(path))
    throw new TypeError("Unexpected publisher path");
  const response=await fetch(origin+path,{redirect:"error",signal:AbortSignal.timeout(15000),headers:{accept:"application/json"}});
  if(response.status!==200||!response.body)throw new Error("Publisher response unavailable");
  if(Number(response.headers.get("content-length"))>maxBytes){await response.body.cancel();throw new Error("Publisher response too large");}
  const reader=response.body.getReader(), chunks=[];
  let bytes=0;
  try{
    while(true){
      const {done,value}=await reader.read();
      if(done)break;
      bytes+=value.byteLength;
      if(bytes>maxBytes)throw new Error("Publisher response too large");
      chunks.push(Buffer.from(value));
    }
  }finally{await reader.cancel();reader.releaseLock();}
  const raw=Buffer.concat(chunks,bytes);
  return {payload:JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(raw)),sha256:hash(raw),
    observedOn:new Date().toISOString().slice(0,10)};
}

export async function selfTest(){
  // Synthetic transport responses; exact source interval examples are tested
  // separately in test-legislation.mjs.
  const row=(Id,StartDatum,EindDatum)=>({Id,StartDatum,EindDatum,StartDatumConditie:"SpecifiedDate",EindDatumConditie:"SpecifiedDate"});
  const a=row(1,"2023-01-01","2024-06-26"),b=row(2,"2024-06-27",null);
  const list={TotaalAantal:2,ResultatenLijst:[a,b]};
  const wrap=payload=>({payload,observedOn:"2026-12-10",sha256:hash(JSON.stringify(payload))});
  const dates=["2022-12-31","2024-06-26","2024-06-27","2024-06-28"];
  const calls=[];
  let reads=0;
  const read=async path=>{
    calls.push(path);
    if(path.endsWith("/Versies"))return wrap(++reads===1?list:{...list,ResultatenLijst:[b,a]});
    return wrap({...path.endsWith("/1")?a:b,Tekst:"<p>Synthetic source "+path+"</p>\n"});
  };
  const result=await retrieveCodexVersions(42,dates,{read});
  assert.equal(result.listEvidence.consistency,"matched");
  assert.notEqual(result.listEvidence.before.sha256,result.listEvidence.after.sha256);
  assert.deepEqual(result.results.map(r=>r.status),["not_found_in_supplied_versions","retrieved","retrieved","retrieved"]);
  assert.deepEqual(calls,["/api/WetgevingArtikel/42/Versies","/api/WetgevingArtikelVersie/1","/api/WetgevingArtikelVersie/2","/api/WetgevingArtikel/42/Versies"]);
  assert.equal(result.results[2].version.text,result.results[3].version.text);
  const makeRead=(after,detail)=>{let n=0;return async path=>path.endsWith("/Versies")?wrap(++n===1?list:after):detail(path);};
  const changed=await retrieveCodexVersions(42,dates,{read:makeRead({...list,ResultatenLijst:[a,{...b,EindDatum:"2027-01-01"}]},async()=>wrap({...a,Tekst:"synthetic"}))});
  assert.equal(changed.status,"indeterminate_edition");
  assert.ok(changed.results.every(r=>!r.version));
  const failures=await retrieveCodexVersions(42,dates,{read:makeRead(list,async path=>{
    if(path.endsWith("/1"))throw Error("transport failure");
    return wrap({...b,Id:999,Tekst:"wrong detail"});
  })});
  assert.deepEqual(failures.results.map(r=>r.status),["not_found_in_supplied_versions","detail_unavailable","detail_evidence_mismatch","detail_evidence_mismatch"]);
  let partialCalls=0;
  const partial=await retrieveCodexVersions(42,["2024-06-26"],{read:async path=>{
    assert.ok(path.endsWith("/Versies"));partialCalls++;return wrap({...list,TotaalAantal:3});
  }});
  assert.equal(partialCalls,2);
  assert.equal(partial.results[0].status,"indeterminate_coverage");
  let listReads=0;
  const lost=await retrieveCodexVersions(42,["2024-06-26"],{read:async path=>{
    if(path.endsWith("/Versies")){if(++listReads===2)throw Error("second list unavailable");return wrap(list);}
    return wrap({...a,Tekst:"synthetic"});
  }});
  assert.equal(lost.status,"indeterminate_edition");
  assert.equal(lost.listEvidence.consistency,"unverified");
  assert.ok(!lost.results[0].version);
}

async function main(){
  await selfTest();
  if(process.argv.includes("--test")){console.log("Codex retrieval: focused transport and edition regressions passed");return;}
  const article=1327027;
  const expected=new Map([["2023-09-07",null],["2024-06-26",1483297],["2024-06-27",1507241],["2024-06-28",1507241]]);
  const api=buildLegislativeQueryFacade({codexRead:readPublisher});
  const result=await api.getLegalVersions({articleId:"be:flemish-codex:article:"+article,dates:[...expected.keys()],language:"nl"});
  const results=result.results.map(r=>({day:r.day,status:r.status,id:r.version?.nativeVersionId??null,
    textSha256:r.status==="retrieved"?hash(r.version.text):null,
    detailSha256:r.status==="retrieved"?r.version.source.sha256:null,
    matchesReviewedMetadata:(r.version?.nativeVersionId??null)===expected.get(r.day)}));
  const before=result.results[1],after=result.results[2];
  const comparison=before.status==="retrieved"&&after.status==="retrieved"?
    compareArticleVersions(before.version,after.version).status:null;
  console.log(JSON.stringify({article,status:result.status,listEvidence:result.listEvidence,results,comparison,
    legalForce:result.legalForce,coverage:"publisher_list_only; dated endpoint not independently verified"},null,2));
  if(result.status!=="observed"||results[0].status!=="not_found_in_supplied_versions"||
    results.slice(1).some(r=>r.status!=="retrieved"||!r.matchesReviewedMetadata)||comparison!=="changed")
    throw Error("Live selected-version retrieval did not match reviewed control");
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  main().catch(error=>{console.error("Codex retrieval audit:",error.message);process.exitCode=1;});
}
