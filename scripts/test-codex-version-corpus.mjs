import assert from "node:assert/strict";
import {mkdtemp,readFile,writeFile,rm,readdir} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {captureArticle,captureBatch,replayCandidate,lookup,publisherReader,sha} from "./capture-codex-version-corpus.mjs";

const row=(Id,StartDatum,EindDatum)=>({Id,StartDatum,EindDatum,StartDatumConditie:"SpecifiedDate",EindDatumConditie:"SpecifiedDate",WetgevingArtikelId:42,ArtikelNummer:"1"});
const a=row(1,"2023-01-01","2024-06-26"),b=row(2,"2024-06-27",null);
const list={TotaalAantal:2,ResultatenLijst:[a,b]};
const wrap=payload=>({payload,observedOn:"2026-12-10",sha256:sha(JSON.stringify(payload))});
const plan={scope:"flemish.codex.api.text",articles:[42],normalizerRevision:"a".repeat(40),policySha256:"b".repeat(64)};
const text="Synthetic normative text";
function reader({after=list,detail,first=list}={}){
  let reads=0;
  return async path=>path.endsWith("/Versies")?wrap(++reads===1?first:after):
    wrap(detail?detail(path):{...path.endsWith("/1")?a:b,Tekst:text,excluded:"not retained"});
}
const reviewed={...plan,reviewedText:{"42:1":{textSha256:sha(text),reviewRecordId:"synthetic-control"}}};
const candidate=await captureArticle(42,plan,{read:reader({after:{...list,ResultatenLijst:[b,a]}})});
assert.equal(candidate.content.details.length,2);
assert.ok(!JSON.stringify(candidate).includes(text));
assert.ok(!JSON.stringify(candidate).includes("not retained"));
assert.equal(lookup(candidate,plan,"2024-06-26").version.nativeVersionId,1);
assert.equal(lookup(candidate,plan,"2024-06-27").version.nativeVersionId,2);
assert.equal(lookup(candidate,plan,"2024-06-27").status,"metadata_only");
assert.equal(lookup(candidate,plan,"2022-12-31").status,"not_found_in_supplied_versions");
assert.equal(lookup(candidate,plan,"2000-01-01").status,"historical_coverage_unverified");
const retained=await captureArticle(42,reviewed,{read:reader()});
assert.equal(lookup(retained,reviewed,"2024-06-26").version.text,text);
assert.equal(lookup(retained,reviewed,"2024-06-27").version.text,undefined);
assert.equal(lookup(retained,reviewed,"2024-06-26").status,"retained_text");
assert.throws(()=>replayCandidate(retained,plan));
const tampered=structuredClone(candidate);
tampered.content.details[0].textSha256="0".repeat(64);
assert.throws(()=>replayCandidate(tampered,plan));
const rehash=c=>{c.candidateSha256=sha(JSON.stringify(c.content));return c;};
const foreign=structuredClone(candidate);
foreign.content.details[0].projection.Id=999;
assert.throws(()=>replayCandidate(rehash(foreign),plan));
const unreviewed=structuredClone(candidate);
unreviewed.content.details[0].text=text;
assert.throws(()=>replayCandidate(rehash(unreviewed),plan));
await assert.rejects(captureArticle(42,plan,{read:reader({after:{...list,ResultatenLijst:[a,{...b,EindDatum:"2027-01-01"}]}})}));
await assert.rejects(captureArticle(42,plan,{read:reader({first:{...list,TotaalAantal:3}})}));
await assert.rejects(captureArticle(42,plan,{read:reader({first:{...list,ResultatenLijst:[a,a]}})}));
await assert.rejects(captureArticle(42,plan,{read:reader({detail:()=>({...a,Id:999,Tekst:text})})}));
await assert.rejects(captureArticle(42,reviewed,{read:reader({detail:path=>({...path.endsWith("/1")?a:b,Tekst:"changed"})})}));
const directory=await mkdtemp(join(tmpdir(),"codex-corpus-"));
try{
  const result=await captureBatch(directory,plan,{read:reader()});
  assert.equal(result[0].status,"captured");
  const original=await readFile(join(directory,"42.json"),"utf8");
  const resumed=await captureBatch(directory,plan,{read:()=>{throw Error("unexpected network");}});
  assert.equal(resumed[0].status,"resumed");
  assert.equal(resumed[0].digest,result[0].digest);
  assert.deepEqual(await readdir(directory),["42.json"]);
  await writeFile(join(directory,"42.json"),original.replace('"activationEligible":false','"activationEligible":true'));
  await assert.rejects(captureBatch(directory,plan,{read:()=>{throw Error("unexpected network");}}));
}finally{await rm(directory,{recursive:true,force:true});}
const partial=await mkdtemp(join(tmpdir(),"codex-partial-"));
try{
  await assert.rejects(captureBatch(partial,plan,{read:reader({detail:()=>{throw Error("unavailable");}})}));
  assert.deepEqual(await readdir(partial),[]);
  assert.equal((await captureBatch(partial,plan,{read:reader()}))[0].status,"captured");
}finally{await rm(partial,{recursive:true,force:true});}
console.log("Codex full-version capture: offline controls passed");
if(process.argv.includes("--live")){
  // Policy digest refers to the exact inventory file at #478, not an approval.
  const policySha256=process.env.CODEX_POLICY_SHA256;
  const normalizerRevision=process.env.CODEX_NORMALIZER_REVISION;
  const actualPlan={...plan,articles:[1327027,1249379,1370373],policySha256,normalizerRevision};
  const dir=await mkdtemp(join(tmpdir(),"codex-live-"));
  try{
    const first=await captureBatch(dir,actualPlan,{read:publisherReader()});
    const second=await captureBatch(dir,actualPlan,{read:()=>{throw Error("unexpected network on replay");}});
    assert.deepEqual(first.map(x=>x.digest),second.map(x=>x.digest));
    assert.ok(second.every(x=>x.status==="resumed"));
    const stored=JSON.parse(await readFile(join(dir,"1327027.json"),"utf8"));
    for(const [date,id] of [["2024-06-26",1483297],["2024-06-27",1507241],["2026-01-24",1507241],["2026-01-25",1537794],["2026-09-07",1537794],["2026-09-08",1544788]]){
      const selection=lookup(stored,actualPlan,date);
      assert.equal(selection.status,"metadata_only");
      assert.equal(selection.version.nativeVersionId,id);
    }
    assert.ok(first[0].versions>=4);
    console.log(JSON.stringify({status:"actual_metadata_capture_restart_replay",capture:first,replay:second,publicActivation:false,durableBeyondRunner:false,rawResponseReplay:false}));
  }finally{await rm(dir,{recursive:true,force:true});}
}
