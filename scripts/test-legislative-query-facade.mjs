import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {createHash} from "node:crypto";
import {buildLegislativeQueryFacade} from "../lib/legislative-query-facade.mjs";
import {normalizeWalloonPublications} from "../lib/walloon-publications.mjs";
import {rows} from "../research/legislation/walloon-publications-sample.mjs";
import {dossier as editorial} from "../research/legislation/company-car-proposal.mjs";

const dossierId="be:chamber:dossier:56:1580", publicationId="be:walloon-parliament:publication:53663";
const articleId="be:flemish-codex:article:1327027";
const observed=raw=>({state:"present",raw});
const sample={id:dossierId,jurisdiction:"be-federal",nativeReference:"56K1580",sourceDossierId:"036382",
  titles:{nl:"Synthetische aftrekbaarheid bedrijfsvoertuigen",fr:"Déductibilité véhicules société"},
  mainDocument:{number:"56K1580001",typeLabels:{nl:"WETSVOORSTEL",fr:"PROPOSITION DE LOI"}},
  fieldEvidence:{dossierReference:observed("56K1580"),nativeDossierId:observed("036382"),
    mainDocumentNumber:observed("56K1580001"),mainDocumentSequence:observed("1"),mainDocumentLegislature:observed("56")}};
const walloon=normalizeWalloonPublications(rows,{observedOn:"2026-12-10"});
const relationshipReports=JSON.parse(readFileSync(new URL("../research/legislation/relationships/verified-controls.json",import.meta.url),"utf8"));
const node={institution:"be-walloon-parliament",kind:"event",nativeId:"28916"};
const sha=payload=>createHash("sha256").update(JSON.stringify(payload)).digest("hex");
// Synthetic transport fixtures are NOT real article text. Native IDs and
// boundary days correspond to the existing independently audited Codex control.
const a={Id:1483297,StartDatum:"2023-09-08",EindDatum:"2024-06-26",StartDatumConditie:"SpecifiedDate",EindDatumConditie:"SpecifiedDate"};
const b={...a,Id:1507241,StartDatum:"2024-06-27",EindDatum:null};
const list={TotaalAantal:2,ResultatenLijst:[a,b]};
const wrap=payload=>({payload,observedOn:"2026-12-10",sha256:sha(payload)});
function transport({after=list,missing=false,mismatch=false}={}){
  const calls=[];let reads=0;
  return {calls,read:async path=>{
    calls.push(path);
    if(path.endsWith("/Versies"))return wrap(++reads===1?list:after);
    if(missing)throw Error("synthetic transport failure");
    const row=path.endsWith("/1483297")?a:b;
    return wrap({...row,Id:mismatch?999:row.Id,Tekst:"<p>Synthetic "+row.Id+"</p>\n"});
  }};
}
const dates={articleId,before:"2024-06-26",after:"2024-06-27",language:"nl"};
let count=0;
const eq=(a,b)=>{assert.deepEqual(a,b);count++;};
const ok=a=>{assert.ok(a);count++;};
const throws=fn=>{assert.throws(fn);count++;};
const rejects=async fn=>{await assert.rejects(fn);count++;};
const engine=buildLegislativeQueryFacade({chamber:[sample],walloon,editorial:[editorial],relationshipReports});
const found=engine.search({query:"DOC 56 1580/001",queryLanguage:"de"});
eq(found.groups[0].match,"exact_document");
eq(found.groups[0].results[0].record.id,dossierId);
eq(found.editionBinding,"independent_observations");
eq(found.reviewState,"not_established");
eq(engine.getDossier({id:dossierId}).dossier.fieldEvidence.mainDocumentNumber.raw,"56K1580001");
eq(engine.getDossier({id:"be:chamber:dossier:56:9999"}).status,"not_found_in_supplied_metadata");
throws(()=>engine.getDossier({id:"DOC 56 1580/001"}));
throws(()=>engine.getDossier({id:"be:chamber:document:56:1580:001"}));
eq(engine.getDossierRelationships({id:dossierId}).graph.nodeObservedInIndex,false);
eq(engine.getDossierRelationships({id:"be:chamber:dossier:56:9999"}).graph,null);
const hit=engine.getDossier({id:dossierId});
hit.dossier.titles.nl="mutation";
eq(engine.getDossier({id:dossierId}).dossier.titles.nl,sample.titles.nl);
const withAuthors=structuredClone(sample);withAuthors.mainDocument.authors=[{name:"synthetic person"}];
eq(buildLegislativeQueryFacade({chamber:[withAuthors]}).getDossier({id:dossierId}).dossier.mainDocument.authors,undefined);
const pub=engine.getPublication({id:publicationId});
eq(pub.status,"observed");
eq(pub.record.id,publicationId);
eq(pub.legalForce,"not_established");
eq(engine.getPublication({id:"be:walloon-parliament:publication:999999999"}).status,"not_found_in_supplied_metadata");
const unavailable=buildLegislativeQueryFacade();
eq(unavailable.getDossier({id:dossierId}).status,"source_unavailable");
eq(unavailable.getPublication({id:publicationId}).status,"source_unavailable");
eq(unavailable.relationships({node}).status,"source_unavailable");
eq(unavailable.graphSummary().status,"source_unavailable");
eq(buildLegislativeQueryFacade({chamber:[]}).getDossier({id:dossierId}).status,"not_found_in_supplied_metadata");
eq(engine.relationships({node}).total,4);
eq(engine.relationships({node}).withheld,1);
eq(engine.relationships({node,includeUnresolved:true}).total,5);
eq(engine.relationships({node:{...node,institution:"be-pfwb"}}).nodeObservedInIndex,false);
eq(engine.relationships({node,limit:1}).truncated,true);
eq(engine.traverseRelationships({node,maxNodes:2}).truncated,true);
eq(engine.graphSummary().relationships,11);
const joined=engine.getPublicationRelationships({id:"be:walloon-parliament:publication:53583",direction:"in"});
eq(joined.status,"observed");
eq(joined.editionBinding,"independent_observations");
eq(joined.graph.total,1);
eq(joined.graph.relationships[0].from.nativeId,"32036");
eq(joined.graph.relationships[0].to.nativeId,"53583");
eq(engine.getPublicationRelationships({id:"be:walloon-parliament:publication:999999999"}).graph,null);
eq(buildLegislativeQueryFacade({walloon}).getPublicationRelationships({id:"be:walloon-parliament:publication:53583"}).graph.status,"source_unavailable");
eq(engine.getPublicationRelationships({id:"be:walloon-parliament:publication:53583",scope:"pw_publications"}).graph.nodeObservedInSelection,false);
const mutable=engine.relationships({node});
mutable.relationships[0].observations[0].reason="mutation";
ok(engine.relationships({node}).relationships[0].observations[0].reason!=="mutation");
const input=structuredClone(sample), detached=buildLegislativeQueryFacade({chamber:[input]});
input.titles.nl="changed";
eq(detached.getDossier({id:dossierId}).dossier.titles.nl,sample.titles.nl);

const t=transport(), api=buildLegislativeQueryFacade({codexRead:t.read});
const compared=await api.compareLegalVersions(dates);
eq(compared.comparisonStatus,"exact_representation_only");
eq(compared.comparison.status,"changed");
eq(compared.comparison.before.id,"be:flemish-codex:article-version:1483297");
eq(compared.comparison.after.id,"be:flemish-codex:article-version:1507241");
eq(compared.legalForce,"not_established");
eq(compared.editionBinding,"publisher_list_bracket_only");
eq(t.calls,["/api/WetgevingArtikel/1327027/Versies","/api/WetgevingArtikelVersie/1483297","/api/WetgevingArtikelVersie/1507241","/api/WetgevingArtikel/1327027/Versies"]);
const same=transport(), sameApi=buildLegislativeQueryFacade({codexRead:same.read});
eq((await sameApi.compareLegalVersions({...dates,before:"2024-06-27",after:"2024-06-28"})).comparison.status,"unchanged");
eq(same.calls.length,3);
const changed=transport({after:{...list,ResultatenLijst:[a,{...b,EindDatum:"2027-01-01"}]}});
const indeterminate=await buildLegislativeQueryFacade({codexRead:changed.read}).compareLegalVersions(dates);
eq(indeterminate.status,"indeterminate_edition");eq(indeterminate.comparison,null);
ok(indeterminate.results.every(r=>!r.version));
for(const [options,status] of [[{missing:true},"detail_unavailable"],[{mismatch:true},"detail_evidence_mismatch"]]){
  const broken=transport(options);
  const result=await buildLegislativeQueryFacade({codexRead:broken.read}).compareLegalVersions(dates);
  eq(result.comparisonStatus,"withheld");eq(result.results[0].status,status);
}
const p=transport(), partial=buildLegislativeQueryFacade({codexRead:p.read});
eq((await partial.getLegalText({articleId,asOf:"2005-01-01",language:"nl"})).results[0].status,"historical_coverage_unverified");
eq(p.calls.length,2);
const noRead=transport(), unsupported=buildLegislativeQueryFacade({codexRead:noRead.read});
eq((await unsupported.getLegalText({articleId,asOf:"2024-06-27",language:"fr"})).status,"language_not_supported");
eq(noRead.calls.length,0);
eq((await unavailable.getLegalText({articleId,asOf:"2024-06-27",language:"nl"})).status,"source_unavailable");
const initialOutage=buildLegislativeQueryFacade({codexRead:async()=>{throw Error("synthetic transport outage");}});
const unavailableComparison=await initialOutage.compareLegalVersions(dates);
eq(unavailableComparison.status,"source_unavailable");
eq(unavailableComparison.comparison,null);
eq(unavailableComparison.results.map(r=>r.status),["source_unavailable","source_unavailable"]);
await rejects(()=>buildLegislativeQueryFacade({codexRead:async()=>wrap({notAList:true})}).getLegalText({articleId,asOf:"2024-06-27",language:"nl"}));
await rejects(()=>api.getLegalText({articleId:"https://example.org",asOf:"2024-06-27",language:"nl"}));
await rejects(()=>api.getLegalText({articleId,asOf:"2024-02-31",language:"nl"}));
await rejects(()=>api.compareLegalVersions({...dates,before:"2025-01-01"}));
await rejects(()=>api.getLegalText({articleId,asOf:"2024-06-27"}));
console.log(JSON.stringify({offlineAssertions:count,graph:engine.graphSummary(),sourceText:"synthetic Codex controls only"}));

if(process.argv.includes("--live-chamber")){
  const report=JSON.parse(readFileSync(0,"utf8"));
  if(report.status!=="observed"){
    // Expose bounded transport diagnostics, never raw source body.
    const attempts=(report.attempts??[]).map(a=>({path:a.path,error:String(a.error??"unknown").slice(0,200)}));
    console.error(JSON.stringify({liveChamber:report.status,attempts}));
    const absent=buildLegislativeQueryFacade({walloon,relationshipReports});
    assert.equal(absent.getDossier({id:dossierId}).status,"source_unavailable");
    throw Error("Live Chamber evidence unavailable; do not mark source gate verified");
  }
  assert.match(report.sha256,/^[a-f0-9]{64}$/);
  const live=buildLegislativeQueryFacade({chamber:[report.dossier],walloon,editorial:[editorial],relationshipReports});
  const result=live.getDossier({id:dossierId});
  assert.equal(result.status,"observed");
  assert.equal(result.dossier.sourceDossierId,"036382");
  assert.equal(result.dossier.mainDocument.number,"56K1580001");
  assert.equal(live.search({query:"DOC 56 1580/001",queryLanguage:"de"}).groups[0].results[0].record.id,dossierId);
  assert.equal(live.getDossier({id:"be:chamber:dossier:56:9999"}).status,"not_found_in_supplied_metadata");
  assert.equal(live.getPublication({id:publicationId}).status,"observed");
  assert.equal(live.relationships({node}).total,4);
  console.log(JSON.stringify({liveChamber:"observed",dossierId,sourceSha256:report.sha256,
    graphScope:"previously verified bounded controls",walloonScope:"reviewed sample",reviewState:result.reviewState}));
}
