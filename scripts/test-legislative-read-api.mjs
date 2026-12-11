import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {readFileSync} from "node:fs";
import {mkdtemp,rm,writeFile} from "node:fs/promises";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {createResearchLegislativeReadApi,openActiveLegislativeReadApi} from "../lib/legislative-read-api.mjs";
import {normalizeWalloonPublications} from "../lib/walloon-publications.mjs";
import {headers,rows} from "../research/legislation/walloon-publications-sample.mjs";
import {dossier as editorial} from "../research/legislation/company-car-proposal.mjs";
import {retainWalloonEdition,replayWalloonEdition,readActiveWalloonEdition,activateWalloonEdition} from "./legislative-edition-store.mjs";
import {reviewManifest,reviewEvidenceSha256} from "../lib/legislative-edition-manifest.mjs";

const hash=x=>createHash("sha256").update(x).digest("hex");
const walloon=normalizeWalloonPublications(rows,{observedOn:"2026-12-10"});
const relationshipReports=JSON.parse(readFileSync(new URL("../research/legislation/relationships/verified-controls.json",import.meta.url),"utf8"));
const source={url:"https://www.dekamer.be/flwb/xml/56/56K1580.xml",sha256:"a".repeat(64),observedAt:"2026-12-10T21:21:49Z"};
const obs=raw=>({state:"present",raw});
// Synthetic dossier shape; only the separate live probe is official replay.
const dossier={id:"be:chamber:dossier:56:1580",jurisdiction:"be-federal",nativeReference:"56K1580",sourceDossierId:"036382",
  titles:{nl:"Synthetische aftrekbaarheid bedrijfsvoertuigen",fr:"Déductibilité véhicules société"},
  mainDocument:{number:"56K1580001",typeLabels:{nl:"WETSVOORSTEL",fr:"PROPOSITION DE LOI"}},
  fieldEvidence:{dossierReference:obs("56K1580"),nativeDossierId:obs("036382"),
    mainDocumentNumber:obs("56K1580001"),mainDocumentSequence:obs("1"),mainDocumentLegislature:obs("56")},
  source};
const report={status:"observed",url:source.url,sha256:source.sha256,dossier};
const row=(Id,StartDatum,EindDatum)=>({Id,StartDatum,EindDatum,StartDatumConditie:"SpecifiedDate",EindDatumConditie:"SpecifiedDate"});
const a=row(1,"2023-01-01","2024-06-26"),b=row(2,"2024-06-27",null);
const list={TotaalAantal:2,ResultatenLijst:[a,b]};
const calls=[];
const response=payload=>({payload,observedOn:"2026-12-10",sha256:hash(JSON.stringify(payload))});
const read=async path=>{
  calls.push(path);
  return response(path.endsWith("/Versies")?list:{...path.endsWith("/1")?a:b,Tekst:"<p>Synthetic "+path+"</p>"});
};
const options={chamberReports:[report,{status:"unavailable"}],walloon,editorial:[editorial],relationshipReports,codexRead:read};
const api=createResearchLegislativeReadApi(options);
const search=api.search({query:"DOC 56 1580/001",queryLanguage:"de"});
assert.equal(search.groups[0].match,"exact_document");
assert.equal(search.groups[0].observationCoverage.unavailableCount,1);
const id=search.groups[0].results[0].record.id;
assert.deepEqual(api.getDossier({id}).dossier,dossier);
assert.equal(api.getDossier({id:"be:chamber:dossier:56:9999"}).status,"not_found_in_supplied_dossiers");
assert.throws(()=>api.getDossier({id:"DOC 56 1580/001"}),/canonical/);
assert.throws(()=>createResearchLegislativeReadApi({chamberReports:[{...report,sha256:"b".repeat(64)}]}),/evidence mismatch/);
assert.throws(()=>createResearchLegislativeReadApi({chamberReports:[report,report]}),/Duplicate/);
assert.equal(createResearchLegislativeReadApi({chamberReports:[{status:"unavailable"}]}).getDossier({id}).status,"unavailable");
assert.equal(createResearchLegislativeReadApi({chamberReports:[]}).getDossier({id}).status,"not_found_in_supplied_dossiers");
const budget=api.search({query:"general expenditure budget",queryLanguage:"en",source:"walloon"});
assert.equal(budget.groups[0].results[0].record.nativeId,"53663");
assert.equal(budget.groups[0].activation,null);
assert.equal(api.search({query:"tierwohl",queryLanguage:"de",source:"walloon"}).groups[0].status,"language_not_supported");
assert.equal(api.describe().commonEdition,"not_established");
assert.equal(api.describe().publicReleaseApproved,false);
const node={institution:"be-walloon-parliament",kind:"event",nativeId:"28916"};
const links=api.getRelationships({node,options:{includeUnresolved:true,scope:"pw_agenda"}});
assert.equal(links.total,5);
assert.ok(links.relationships.every(e=>e.observations.every(o=>o.evidence.scope==="pw_agenda")));
assert.equal(links.editionBinding,"independent_observations_only");
assert.equal(api.traverseRelationships({node,options:{depth:1,maxEdges:1}}).truncated,true);
assert.equal(api.getRelationships({node:{...node,institution:"be-pfwb"}}).nodeObservedInIndex,false);
assert.equal(createResearchLegislativeReadApi().getRelationships({node}).status,"unavailable");
const versions=await api.getLegalVersions({articleId:42,dates:["2022-12-31","2024-06-26","2024-06-27","2024-06-28"]});
assert.deepEqual(versions.results.map(r=>r.status),["not_found_in_supplied_versions","retrieved","retrieved","retrieved"]);
assert.equal(calls.length,4);
const comparison=await api.compareLegalVersions({articleId:42,before:"2024-06-26",after:"2024-06-27"});
assert.equal(comparison.comparison.status,"changed");
assert.equal(comparison.legalForce,"not_established");
assert.equal((await api.compareLegalVersions({articleId:42,before:"2022-12-31",after:"2024-06-27"})).comparisonStatus,"indeterminate");
assert.equal((await createResearchLegislativeReadApi().getLegalVersions({articleId:42,dates:["2024-06-26"]})).results[0].status,"unavailable");
await assert.rejects(api.getLegalVersions({articleId:42,dates:["2024-02-31"]}));
let count=0;
const changed=createResearchLegislativeReadApi({codexRead:async path=>path.endsWith("/Versies")?
  response(++count===1?list:{...list,TotaalAantal:3}):response({...a,Tekst:"synthetic"})});
assert.equal((await changed.compareLegalVersions({articleId:42,before:"2024-06-26",after:"2024-06-26"})).comparison,null);
const d=api.getDossier({id});d.dossier.titles.nl="mutation";
options.chamberReports[0].dossier.titles.nl="mutation of input";
assert.notEqual(api.getDossier({id}).dossier.titles.nl,"mutation");
assert.notEqual(api.getDossier({id}).dossier.titles.nl,"mutation of input");
const info=api.describe();info.chamber.observations[0].sha256="mutation";
assert.equal(api.describe().chamber.observations[0].sha256,source.sha256);

// Existing edition store, actual source metadata sample but explicitly
// synthetic bracketing/rights controls. No real approval or capture is created.
const quote=s=>'"'+s.replaceAll('"','""')+'"';
const bytes=Buffer.from([headers.join(";"),...rows.map(r=>headers.map(h=>quote(r[h])).join(";"))].join("\r\n"));
const meta={datasetId:"pw_publicationsdetail",publisher:"Parlement de Wallonie",dataProcessed:"2026-12-10T11:32:26Z",
  license:"CC BY",licenseUrl:"https://creativecommons.org/licenses/by/4.0/",recordsCount:rows.length};
const revision="b684798ba0b26cece9bb9d22dee8b34c8d36fd53";
const capture={startedAt:"2026-12-10T21:00:00.000Z",completedAt:"2026-12-10T21:00:03.000Z",normalizerRevision:revision,
  evidence:{observedOn:"2026-12-10",publisherProcessingDate:"2026-12-10",countBefore:rows.length,countAfter:rows.length,
    inputScope:"publisher_export",publisherMetadata:meta,publisherMetadataAfter:{...meta}}};
const root=await mkdtemp(join(tmpdir(),"bdd-read-api-"));
try{
  assert.equal((await openActiveLegislativeReadApi(root)).describe().walloon.status,"unavailable");
  const activate=async(c,expectedCurrent,operation="refresh",editionId=null)=>{
    const retained=editionId?{editionId}:await retainWalloonEdition(root,bytes,c);
    const replay=await replayWalloonEdition(root,retained.editionId,{normalizerRevision:revision});
    const manifest=reviewManifest(replay,{decision:"approved_internal_activation",evidenceSha256:reviewEvidenceSha256(replay),
      reviewer:"synthetic reviewer",recordId:"synthetic review",reviewedAt:"2026-12-10T21:02:00.000Z",
      rights:{decision:"approved_private_retention_and_internal_use",licenseUrl:meta.licenseUrl,
        basis:"synthetic fixture only",attribution:"Parlement de Wallonie",recordId:"synthetic rights"}});
    return activateWalloonEdition(root,{manifest,expectedCurrent,operation,activatedAt:"2026-12-10T21:03:00.000Z"});
  };
  const first=await activate(capture,null);
  const old=await openActiveLegislativeReadApi(root);
  const query={query:walloon.records[0].id,queryLanguage:"fr"};
  assert.equal(old.search(query).groups[0].activation.token,first.token);
  assert.equal(old.describe().walloon.activation.generation,1);
  assert.equal(old.describe().chamber.status,"unavailable");
  const second=await activate({...capture,startedAt:"2026-12-10T21:01:00.000Z",completedAt:"2026-12-10T21:01:03.000Z"},first.token);
  const current=await openActiveLegislativeReadApi(root);
  assert.equal(current.describe().walloon.activation.generation,2);
  assert.equal(old.search(query).groups[0].activation.token,first.token);
  const back=await activate(capture,second.token,"rollback",first.pointer.manifest.evidence.editionId);
  assert.equal((await openActiveLegislativeReadApi(root)).describe().walloon.activation.generation,3);
  assert.equal(back.pointer.manifest.evidence.editionId,first.pointer.manifest.evidence.editionId);
  assert.notEqual(back.token,first.token);
  const pointer=await readActiveWalloonEdition(root);
  await writeFile(join(root,pointer.pointer.manifest.evidence.editionId+".json"),"corrupted",{mode:0o600});
  await assert.rejects(openActiveLegislativeReadApi(root),/content hash mismatch/);
}finally{await rm(root,{recursive:true,force:true});}
console.log("Internal legislative read API: canonical source composition, isolation, partial states, selected-version comparison and pinned activation/rollback passed");

if(process.argv.includes("--live-chamber")){
  const reports=JSON.parse(readFileSync(0,"utf8"));
  assert.equal(reports.length,3);
  assert.ok(reports.every(r=>r.status==="observed"));
  const live=createResearchLegislativeReadApi({chamberReports:reports,editorial:[editorial]});
  const controls=[["56K1580","036382"],["56K0877","035664"],["56K0146","034933"]];
  for(const [reference,native] of controls){
    const hit=live.search({query:reference,queryLanguage:"de",source:"chamber"});
    assert.equal(hit.groups[0].match,"exact_dossier");
    assert.equal(hit.groups[0].total,1);
    const id=hit.groups[0].results[0].record.id;
    const dossier=live.getDossier({id});
    assert.equal(dossier.status,"observed");
    assert.equal(dossier.dossier.sourceDossierId,native);
    assert.equal(dossier.legalForce,"not_established");
    assert.equal(dossier.dossier.source.sha256,reports.find(r=>r.dossier.id===id).sha256);
  }
  assert.equal(live.search({query:"company car tax deductibility",queryLanguage:"en",source:"chamber"}).groups[0].match,"editorial_metadata");
  assert.equal(live.getDossier({id:"be:chamber:dossier:56:9999"}).status,"not_found_in_supplied_dossiers");
  console.log(JSON.stringify({liveChamberControls:controls.length,observations:live.describe().chamber.observations,
    coverage:"supplied_dossiers_only",legalForce:"not_established"}));
}
