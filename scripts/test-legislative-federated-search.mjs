import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildFederatedLegislativeSearch } from "../lib/legislative-federated-search.mjs";
import { auditFederatedEdition, benchmarkFederatedEdition } from "./check-federated-legislative-edition.mjs";
import { normalizeWalloonPublications } from "../lib/walloon-publications.mjs";
import { rows } from "../research/legislation/walloon-publications-sample.mjs";
import { dossier as editorial } from "../research/legislation/company-car-proposal.mjs";

const walloon=normalizeWalloonPublications(rows,{observedOn:"2026-12-10"});
const observed=raw=>({state:"present",raw});
const sample={
  id:"be:chamber:dossier:56:1580",jurisdiction:"be-federal",nativeReference:"56K1580",sourceDossierId:"036382",
  titles:{nl:"Synthetische aftrekbaarheid bedrijfsvoertuigen",fr:"Déductibilité véhicules société"},
  mainDocument:{number:"56K1580001",typeLabels:{nl:"WETSVOORSTEL",fr:"PROPOSITION DE LOI"}},
  fieldEvidence:{dossierReference:observed("56K1580"),nativeDossierId:observed("036382"),
    mainDocumentNumber:observed("56K1580001"),mainDocumentSequence:observed("1"),mainDocumentLegislature:observed("56")}
};
const ask=(engine,query,queryLanguage="nl",extra={})=>engine.search({query,queryLanguage,...extra});
const get=(result,source)=>result.groups.find(g=>g.source===source);
const engine=buildFederatedLegislativeSearch({chamber:[sample],walloon,editorial:[editorial]});
const reference=ask(engine,"be:chamber:document:56:1580:001","de");
assert.equal(reference.groups.length,1);
assert.equal(reference.groups[0].match,"exact_document");
assert.equal(reference.groups[0].results[0].record.id,sample.id);
assert.equal(ask(engine,"DOC 56 1580/002","en").returnedCount,0);
assert.equal(ask(engine,"be:codex:article:1327027","nl").routing,"unsupported_identity_source");
assert.equal(ask(engine,"be:chamber:dossier:56:1580","nl",{source:"walloon"}).routing,"source_identity_conflict");

const nl=ask(engine,"aftrekbaarheid bedrijfsvoertuigen");
assert.equal(get(nl,"chamber").results[0].matchEvidence.mode,"metadata");
assert.deepEqual(get(nl,"chamber").results[0].matchEvidence.languages,["nl"]);
assert.equal(ask(engine,"aftrekbaarheid véhicules").returnedCount,0);
const commonDutch=get(ask(engine,"fiscale aftrekbaarheid bedrijfswagens"),"chamber");
assert.equal(commonDutch.match,"editorial_metadata");
assert.equal(commonDutch.results[0].matchEvidence.language,"nl");
const both=get(ask(engine,"aftrekbaarheid"),"chamber");
assert.equal(both.total,1);
assert.equal(both.results[0].matchEvidence.mode,"metadata");
assert.equal(both.results[0].additionalMatchEvidence[0].mode,"reviewed_editorial_label");
assert.equal(ask(engine,"bedrijfsvoertuigen bedrijfswagens").returnedCount,0);
const english=ask(engine,"company car tax deductibility","en");
const e=get(english,"chamber").results[0];
assert.equal(e.matchEvidence.mode,"reviewed_editorial_label");
assert.equal(e.matchEvidence.documentId,editorial.document.id);
assert.equal(e.record.labels.en,undefined);
assert.equal(ask(engine,"company car tax deductibility nonsense","en").returnedCount,0);
assert.throws(()=>buildFederatedLegislativeSearch({chamber:[sample],editorial:[{...editorial,document:{...editorial.document,id:"be:chamber:document:56:1580:002"}}]}),/Uncorroborated/);

for(const [query,language] of [["algemene uitgavenbegroting","nl"],["general expenditure budget","en"],["budget général des dépenses","fr"]]){
  const g=get(ask(engine,query,language),"walloon");
  assert.equal(g.results[0].record.nativeId,"53663");
  assert.equal(g.coverage.sourceCoverage,"not_established");
  assert.equal(g.results[0].record.legalForce,"not_established");
  assert.equal(g.results[0].matchEvidence.mode,language==="fr"?"literal_only":"reviewed_phrase_mapping");
}
const w=ask(engine,"ODJC 69 (2026-2027)","de");
assert.equal(get(w,"walloon").match,"exact_reference");
assert.equal(get(w,"walloon").referenceTotalBeforeFilters,1);
assert.equal(get(ask(engine,"tierwohl","de"),"walloon").status,"language_not_supported");
assert.equal(get(ask(engine,"tierwohl","de"),"chamber").status,"language_not_supported");
assert.equal(get(ask(buildFederatedLegislativeSearch({walloon}),"budget","fr"),"chamber").status,"unavailable");
assert.equal(get(ask(buildFederatedLegislativeSearch({chamber:[]}),"budget","fr"),"chamber").status,"searched");
assert.equal(get(ask(buildFederatedLegislativeSearch({chamber:[sample]}),"company car","en"),"chamber").status,"language_not_supported");
assert.equal(ask(engine,"budget","fr").exhaustive,false);
assert.throws(()=>ask(engine,"budget","xx"));
assert.throws(()=>buildFederatedLegislativeSearch({walloon:{...walloon,records:[]}}));
const many=Array.from({length:53},(_,i)=>{
  const num=String(i+1).padStart(4,"0"), ref="56K"+num, native=String(i+1);
  return {...sample,id:"be:chamber:dossier:56:"+num,nativeReference:ref,sourceDossierId:native,
    mainDocument:{number:ref+"001",typeLabels:sample.mainDocument.typeLabels},
    fieldEvidence:{...sample.fieldEvidence,dossierReference:observed(ref),nativeDossierId:observed(native),
      mainDocumentNumber:observed(ref+"001")}};
});
const capped=get(ask(buildFederatedLegislativeSearch({chamber:many}),"bedrijfsvoertuigen","nl",{limitPerSource:2}),"chamber");
assert.deepEqual([capped.total,capped.lowerBound,capped.truncated,capped.results.length],[null,50,true,2]);
const mutable=ask(engine,"be:chamber:dossier:56:1580");
mutable.groups[0].results[0].record.labels.nl="altered";
assert.notEqual(ask(engine,"be:chamber:dossier:56:1580").groups[0].results[0].record.labels.nl,"altered");
const editionGate=auditFederatedEdition({status:"observed",sha256:"a".repeat(64),dossier:sample},walloon);
assert.equal(editionGate.walloonPublicationCount,walloon.records.length);
assert.equal(editionGate.checks.length,8);
const benchmark=editionGate.benchmark;
assert.equal(benchmark.status,"measured",JSON.stringify(benchmark.failures));
assert.equal(benchmark.results.length,26);
assert.equal(benchmark.boundaryCounts.outsideSample,2);
assert.equal(benchmark.boundaryCounts.unsupported,2);
assert.equal(benchmark.boundaryCounts.unavailable,0);
assert.equal(benchmark.metricsBySourceLanguageKind["chamber:de:identity"].knownTargetRecallAt[1],1);
assert.equal(benchmark.metricsBySourceLanguageKind["walloon:de:boundary"].knownTargetRecallAt[50],null);
assert.ok(benchmark.results.filter(r=>r.score!==null).every(r=>r.score[1]<=r.score[5]&&r.score[5]<=r.score[10]&&r.score[10]<=r.score[50]));
assert.ok(Number.isFinite(benchmark.buildMs));
assert.equal(benchmark.editionEvidence.reviewState,"not_established_by_retrieval_benchmark");
const unavailable=benchmarkFederatedEdition(buildFederatedLegislativeSearch({chamber:[sample],editorial:[editorial]}),{walloonScope:"sample"});
assert.equal(unavailable.status,"incomplete");
assert.ok(unavailable.boundaryCounts.unavailable>0);
assert.ok(unavailable.results.filter(r=>r.status==="unavailable").every(r=>r.score===null));
// Synthetic collision only tests evaluator semantics; never pass it as actual
// full-export evidence or substitute it for the two reviewed ambiguity cases.
const collisionRows=[{...rows[0],pub_id:"1",pub_type:"DOC",pub_typecomplet:"Document",pub_reference:"DOC 0 (test)"},
  {...rows[0],pub_id:"2",pub_type:"DOC",pub_typecomplet:"Document",pub_reference:"DOC 0 (test)"}];
const collision=normalizeWalloonPublications(collisionRows,{observedOn:"2026-12-10"});
const collisionControl={id:"synthetic-collision",source:"walloon",language:"de",query:"DOC 0 (test)",kind:"ambiguity",
  expect:"searched",mode:"exact_reference",targets:["be:walloon-parliament:publication:1","be:walloon-parliament:publication:2"],observedMultiplicity:2};
const collisionBench=benchmarkFederatedEdition(buildFederatedLegislativeSearch({walloon:collision}),{walloonScope:"sample",controls:[collisionControl]});
assert.equal(collisionBench.status,"measured");
assert.deepEqual(collisionBench.results[0].score,{1:.5,5:1,10:1,50:1});
assert.equal(collisionBench.results[0].multiplicityChanged,false);
const detached=structuredClone(walloon), detachedEngine=buildFederatedLegislativeSearch({walloon:detached});
detached.records[0].title="mutated";detached.source.observedOn="2000-01-01";detached.coverage.publicationCount=0;
const detachedHit=get(ask(detachedEngine,walloon.records[0].id,"de"),"walloon");
assert.equal(detachedHit.results[0].record.title,walloon.records[0].title);
assert.equal(detachedHit.editionSource.observedOn,"2026-12-10");
assert.equal(detachedHit.coverage.publicationCount,walloon.records.length);
assert.equal(get(ask(engine,"tierwohl","de"),"walloon").languageCoverage.topicMode,"not_supported");
assert.equal(get(ask(engine,"company car tax deductibility","en"),"chamber").languageCoverage.topicMode,"reviewed_labels_only");
assert.equal(get(ask(engine,"algemene uitgavenbegroting","nl"),"walloon").languageCoverage.comprehensiveTranslation,false);
assert.throws(()=>auditFederatedEdition({status:"unavailable"},walloon),/Federated edition gate/);
console.log("Federated retrieval: identity, language, editorial provenance, scope, coverage, caps, isolation and edition gate passed");

if(process.argv.includes("--live-chamber")){
  const report=JSON.parse(readFileSync(0,"utf8"));
  assert.equal(report.status,"observed","live Chamber source unavailable");
  const live=buildFederatedLegislativeSearch({chamber:[report.dossier],walloon,editorial:[editorial]});
  const cases=[
    ["DOC 56 1580/001","en","chamber","exact_document",sample.id],
    ["aftrekbaarheid bedrijfsvoertuigen","nl","chamber","metadata",sample.id],
    ["déductibilité véhicules société","fr","chamber","metadata",sample.id],
    ["company car tax deductibility","en","chamber","editorial_metadata",sample.id],
    ["fiscale aftrekbaarheid bedrijfswagens","nl","chamber","editorial_metadata",sample.id],
    ["general expenditure budget","en","walloon","metadata","be:walloon-parliament:publication:53663"],
    ["algemene uitgavenbegroting","nl","walloon","metadata","be:walloon-parliament:publication:53663"]
  ];
  const results=cases.map(([query,lang,source,mode,id])=>{
    const g=get(ask(live,query,lang),source);
    assert.equal(g.match,mode);
    assert.ok(g.results.some(hit=>hit.record.id===id));
    return {query,lang,source,mode,id};
  });
  assert.equal(ask(live,"DOC 56 1580/002","en").returnedCount,0);
  assert.equal(ask(live,"aftrekbaarheid véhicules","nl").returnedCount,0);
  console.log(JSON.stringify({status:"observed",chamberSha256:report.sha256,walloonScope:"reviewed source sample",results,negativeControls:2}));
}
