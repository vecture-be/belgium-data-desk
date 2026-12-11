import { selfTest as testCodexRetrieval } from "./audit-codex-retrieval.mjs";
import { createHash } from "node:crypto";
import { replayCodexAdapter } from "./audit-codex-adapter.mjs";
import { normalizeCodexVersionList, selectCodexVersion, attachCodexVersionDetail } from "../lib/codex-versions.mjs";
import { selectArticleVersion, selectArticleVersionMetadata, compareArticleVersions, searchDossiers } from "../lib/legislation.mjs";
import { dossier } from "../research/legislation/company-car-proposal.mjs";

function runTests() {
  let n=0;
  function check(condition,message){if(!condition)throw new Error(message);n++;}
  function rejects(fn,message){let threw=false;try{fn()}catch{threw=true}check(threw,message);}
  const source={url:"https://example.invalid/synthetic",observedOn:"2026-12-10"};
  const a={id:"v1",articleId:"synthetic:article:1",language:"nl",text:"A.\n",start:{kind:"date",day:"2020-01-01"},end:{kind:"date",day:"2027-01-01"},source};
  const b={...a,id:"v2",text:"A. ",start:{kind:"date",day:"2027-01-01"},end:{kind:"open"}};
  check(selectArticleVersion([a,b],"2026-12-31").version.id==="v1","historical version");
  check(selectArticleVersion([a,b],"2027-01-01").version.id==="v2","future boundary");
  check(selectArticleVersion([a,b],"2019-12-31").status==="not_found_in_supplied_versions","no fallback");
  check(selectArticleVersion([a,{...b,start:{kind:"date",day:"2026-01-01"}}],"2026-12-10").status==="conflict","overlap");
  check(selectArticleVersion([a,{...b,start:{kind:"conditional",condition:"ministerial order"}}],"2026-12-10").status==="indeterminate","unresolved condition");
  check(selectArticleVersion([{...a,end:{kind:"unknown"}}],"2026-12-10").status==="indeterminate","unknown is not open");
  check(selectArticleVersion([{...a,start:{kind:"unknown"}}],"2027-01-01").status==="not_found_in_supplied_versions","known exclusion");
  rejects(()=>selectArticleVersion([a],"2026-02-30"),"invalid date");
  rejects(()=>selectArticleVersion([a,a],"2026-01-01"),"duplicate");
  rejects(()=>selectArticleVersion([a,{...b,language:"fr"}],"2026-01-01"),"mixed language");
  rejects(()=>selectArticleVersion([{...a,end:{kind:"date",day:"2020-01-01"}}],"2026-01-01"),"empty interval");
  // The documented Codex list contains intervals but no article text.
  const metadata=[a,b].map(({text,...row})=>row);
  const selected=selectArticleVersionMetadata(metadata,"2026-12-10",{reportedTotal:2});
  check(selected.status==="matched"&&selected.version.id==="v1"&&selected.listCoverage==="reported_count_matched","metadata first, text fetched separately");
  check(selectArticleVersionMetadata([metadata[0]],"2026-12-10",{reportedTotal:2}).status==="indeterminate_coverage","partial list cannot resolve a definite match");
  check(selectArticleVersionMetadata([],"2026-12-10").status==="indeterminate_coverage","unknown count is not evidence of absence");
  check(selectArticleVersionMetadata([],"2026-12-10",{reportedTotal:0}).status==="not_found_in_supplied_versions","explicit empty reported list");
  rejects(()=>selectArticleVersionMetadata(metadata,"2026-12-10",{reportedTotal:1}),"inconsistent reported count");
  rejects(()=>selectArticleVersion(metadata,"2026-12-10"),"legacy text selection still requires exact text");
  check(compareArticleVersions(a,b).status==="changed"&&compareArticleVersions(a,b).before.text==="A.\n","exact whitespace preserved");
  check(compareArticleVersions(a,{...b,text:a.text}).status==="unchanged","identical text");
  rejects(()=>compareArticleVersions(a,{...b,articleId:"another"}),"different article");
  rejects(()=>compareArticleVersions(a,{...a,text:"changed"}),"same ID conflict");
  for(const q of ["bedrijfSWagens","déductibilité véhicules société","company vehicles tax","DOC 56 1580/001","56K1580001"])check(searchDossiers([dossier],q)[0]?.id===dossier.id,"search: "+q);
  check(searchDossiers([dossier],"unrelated pensions").length===0,"no unrelated match");
  check(searchDossiers([dossier],"company vehicles",{jurisdiction:"be-flanders"}).length===0,"jurisdiction filter");
  check(dossier.proceduralStatus.value==="unknown"&&dossier.proposedEffect.year===2028&&dossier.relationships[0].kind==="proposes_amendment_to","proposal is not law");

  // Reviewed actual list metadata: audit 48649863288, article 1327027.
  // Detail text below is synthetic, not a quotation of the legal article.
  const codexRows=[
    [1483297,"2023-09-08","2024-06-26"],
    [1507241,"2024-06-27","2026-01-24"],
    [1537794,"2026-01-25","2026-09-07"],
    [1544788,"2026-09-08",null]
  ].map(([Id,start,end])=>({Id,StartDatum:start+"T00:00:00",EindDatum:end?end+"T00:00:00":null,StartDatumConditie:"SpecifiedDate",EindDatumConditie:"SpecifiedDate"}));
  const evidence={observedOn:"2026-12-10"};
  const codex=normalizeCodexVersionList(1327027,{TotaalAantal:4,ResultatenLijst:codexRows},evidence);
  for(const [date,id] of [["2024-06-26",1483297],["2024-06-27",1507241],["2026-01-24",1507241],["2026-01-25",1537794],["2026-09-07",1537794],["2026-09-08",1544788]]){
    const hit=selectCodexVersion(codex,date);
    check(hit.status==="matched"&&hit.version.nativeVersionId===id&&hit.legalForce==="not_established","actual Codex list boundary "+date);
  }
  check(selectCodexVersion(codex,"2023-09-07").status==="not_found_in_supplied_versions","no prior-version fallback");
  check(selectCodexVersion(codex,"2005-01-01").status==="historical_coverage_unverified","pre-versioning cutoff");
  const incomplete=normalizeCodexVersionList(1327027,{TotaalAantal:5,ResultatenLijst:codexRows},evidence);
  check(selectCodexVersion(incomplete,"2026-12-10").status==="indeterminate_coverage","partial Codex list");
  const special={...codexRows[3],StartDatum:"2900-01-01T00:00:00",StartDatumConditie:"DateToBeDeterminedByMinister"};
  const conditional=normalizeCodexVersionList(1327027,{TotaalAantal:1,ResultatenLijst:[special]},evidence);
  check(conditional.versions[0].start.kind==="conditional"&&selectCodexVersion(conditional,"2026-12-10").status==="indeterminate","magic date with condition");
  const legacy=normalizeCodexVersionList(1327027,{TotaalAantal:1,ResultatenLijst:[{...special,StartDatumConditie:"SpecifiedDate"}]},evidence);
  check(legacy.versions[0].start.kind==="unknown","legacy magic date must not become literal");
  const detail={...codexRows[3],Tekst:"<p>Synthetic exact source representation.</p>\n"};
  const exact=attachCodexVersionDetail(codex.versions[3],detail,evidence);
  check(exact.text===detail.Tekst&&exact.textRepresentation==="publisher_Tekst_exact"&&exact.source.notOfficialGazette,"raw publisher representation retained");
  rejects(()=>attachCodexVersionDetail(codex.versions[3],{...detail,Id:1537794},evidence),"detail identity mismatch");
  rejects(()=>attachCodexVersionDetail(codex.versions[3],{...detail,EindDatum:"2027-01-01"},evidence),"detail date mismatch");
  rejects(()=>selectCodexVersion({...codex,nativeArticleId:1249379},"2026-12-10"),"list identity must agree with native article");
  rejects(()=>selectCodexVersion({...codex,versions:[{...codex.versions[3],articleId:"be:flemish-codex:article:1249379"}]},"2026-12-10"),"foreign version must not resolve under list identity");
  const altered={...codex.versions[3],start:{kind:"date",day:"2020-01-01"}};
  rejects(()=>attachCodexVersionDetail(altered,detail,evidence),"derived date must agree with source fields");
  rejects(()=>selectCodexVersion({...codex,versions:[{...codex.versions[3],id:"forged"}]},"2026-12-10"),"version identity must agree with native ID");
  // Actual list boundaries, synthetic text. Replay must never compare across
  // incomplete coverage or a competing version on either boundary day.
  const entries=codexRows.map(row=>{
    const payload={...row,Tekst:"Synthetic version "+row.Id};
    return {payload,evidence,textSha256:createHash("sha256").update(payload.Tekst).digest("hex")};
  });
  const replay=(rows,total,details=entries)=>replayCodexAdapter({article:1327027,
    envelope:{TotaalAantal:total,ResultatenLijst:rows},listEvidence:evidence,
    details,queries:["2026-09-08"]});
  const complete=replay(codexRows,4);
  check(complete.allReportedDetailsAttached&&complete.comparisons.length===3&&
    complete.selections[0].detailObserved,"complete live replay chronology");
  const partialReplay=replay(codexRows,5);
  check(!partialReplay.listCountMatched&&partialReplay.comparisons.length===0&&
    partialReplay.selections[0].status==="indeterminate_coverage","partial list must not imply adjacent changes");
  const missingDetail=replay(codexRows,4,entries.slice(0,3));
  check(!missingDetail.allReportedDetailsAttached&&missingDetail.comparisons.length===2&&
    missingDetail.selections[0].detailObserved===false,"missing detail differs from missing selection");
  const competing={...codexRows[3],Id:999,StartDatumConditie:"DateToBeDeterminedByMinister"};
  check(replay([...codexRows,competing],5).comparisons.length===0,"conditional competing version prevents definite transition");
  return n;
}
console.log(`Legislation: ${runTests()} assertions passed`);

await testCodexRetrieval();
console.log("Codex selected retrieval: offline edition and transport checks passed");
