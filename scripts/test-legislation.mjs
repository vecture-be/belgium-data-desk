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
  return n;
}
console.log(`Legislation: ${runTests()} assertions passed`);
