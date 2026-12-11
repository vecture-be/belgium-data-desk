import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {readFileSync} from "node:fs";
import {buildLegislativeQueryFacade} from "../lib/legislative-query-facade.mjs";
import {normalizeWalloonPublications} from "../lib/walloon-publications.mjs";
import {rows} from "../research/legislation/walloon-publications-sample.mjs";
import {dossier as editorial} from "../research/legislation/company-car-proposal.mjs";

const hash=x=>createHash("sha256").update(x).digest("hex");
const obs=raw=>({state:"present",raw});
const sample={id:"be:chamber:dossier:56:1580",jurisdiction:"be-federal",nativeReference:"56K1580",sourceDossierId:"036382",
  titles:{nl:"Synthetische aftrekbaarheid bedrijfsvoertuigen",fr:"Déductibilité véhicules société"},
  mainDocument:{number:"56K1580001",typeLabels:{nl:"WETSVOORSTEL",fr:"PROPOSITION DE LOI"},authors:[{familyName:"Synthetic"}]},
  fieldEvidence:{dossierReference:obs("56K1580"),nativeDossierId:obs("036382"),mainDocumentNumber:obs("56K1580001"),
    mainDocumentSequence:obs("1"),mainDocumentLegislature:obs("56")}};
const walloon=normalizeWalloonPublications(rows,{observedOn:"2026-12-10"});
const relationships=JSON.parse(readFileSync(new URL("../research/legislation/relationships/verified-controls.json",import.meta.url),"utf8"));
const articleId="be:flemish-codex:article:1327027";
// Real reviewed list interval controls, synthetic exact text and transport digests.
const versions=[[1483297,"2023-09-08","2024-06-26"],[1507241,"2024-06-27","2026-01-24"],
  [1537794,"2026-01-25","2026-09-07"],[1544788,"2026-09-08",null]].map(([Id,StartDatum,EindDatum])=>
  ({Id,StartDatum,EindDatum,StartDatumConditie:"SpecifiedDate",EindDatumConditie:"SpecifiedDate"}));
const evidence={observedOn:"2026-12-10",sha256:"a".repeat(64)};
const codex={article:1327027,envelope:{TotaalAantal:4,ResultatenLijst:versions},listEvidence:evidence,
  details:versions.slice(0,2).map(row=>{const Tekst="<p>Synthetic "+row.Id+"</p>\n";return {payload:{...row,Tekst},
    textSha256:hash(Tekst),evidence:{...evidence,sha256:hash(JSON.stringify({...row,Tekst}))}};})};
const input={chamber:[sample],walloon,editorial:[editorial],relationships,codex:[codex]};
const facade=buildLegislativeQueryFacade(input);
const id=facade.describe().snapshotId;
const search=(query,queryLanguage="nl")=>facade.search({query,queryLanguage,expectedSnapshotId:id});
const dossier=()=>facade.getDossier({id:sample.id,expectedSnapshotId:id});
const get=(asOf,language="nl")=>facade.getLegalVersion({articleId,asOf,language,expectedSnapshotId:id});
const compare=(before,after)=>facade.compareLegalVersions({articleId,before,after,language:"nl",expectedSnapshotId:id});
const node={institution:"be-walloon-parliament",kind:"event",nativeId:"28916"};
assert.match(id,/^[a-f0-9]{64}$/);
assert.equal(buildLegislativeQueryFacade(input).describe().snapshotId,id);
assert.equal(facade.describe().sourceCoherence,"independent_observations_not_atomic_publisher_snapshot");
assert.equal(search("DOC 56 1580/001","de").result.groups[0].match,"exact_document");
assert.equal(search("DOC 56 1580/002").result.returnedCount,0);
assert.equal(search("general expenditure budget","en").result.groups.find(g=>g.source==="walloon").results[0].record.nativeId,"53663");
assert.equal(dossier().result.metadata.id,sample.id);
assert.equal(dossier().result.status,"observed");
assert.equal(dossier().result.legalForce,"not_established");
assert.equal(dossier().result.mainDocument.authors,undefined);
assert.equal(dossier().result.coverage,"observed_dossier_fields_not_complete_history");
assert.equal(facade.getDossier({id:"be:chamber:dossier:56:9999"}).result.status,"not_found_in_supplied_dossiers");
assert.throws(()=>facade.getDossier({id:"DOC 56 1580/001"}));
const graph=facade.relationships({node});
assert.equal(graph.result.total,4);
assert.equal(graph.result.withheld,1);
assert.equal(facade.relationships({node,includeUnresolved:true}).result.total,5);
assert.equal(facade.relationships({node,limit:2}).result.truncated,true);
assert.equal(facade.traverse({node,depth:2,maxNodes:2}).result.truncated,true);
assert.equal(facade.relationships({node:{...node,institution:"be-pfwb"}}).result.nodeObservedInIndex,false);
assert.equal(get("2024-06-26").result.version.nativeVersionId,1483297);
assert.equal(get("2024-06-27").result.version.nativeVersionId,1507241);
assert.equal(get("2026-09-08").result.status,"detail_not_supplied");
assert.equal(get("2023-09-07").result.status,"not_found_in_supplied_versions");
assert.equal(get("2005-01-01").result.status,"historical_coverage_unverified");
assert.equal(get("2024-06-26","fr").result.status,"language_not_supported");
assert.equal(compare("2024-06-26","2024-06-27").result.status,"changed");
assert.equal(compare("2024-06-27","2024-06-28").result.status,"unchanged");
assert.equal(compare("2024-06-27","2026-09-08").result.status,"indeterminate");
assert.equal(compare("2024-06-26","2024-06-27").result.before.text,"<p>Synthetic 1483297</p>\n");
assert.throws(()=>compare("2026-09-08","2024-06-26"));
assert.throws(()=>get("2026-02-31"));
assert.throws(()=>facade.search({query:"budget",queryLanguage:"fr",expectedSnapshotId:"wrong"}));
assert.throws(()=>buildLegislativeQueryFacade({codex:[{...codex,details:[{...codex.details[0],textSha256:"b".repeat(64)}]}]}));
assert.throws(()=>buildLegislativeQueryFacade({codex:[codex,codex]}));
const partial=buildLegislativeQueryFacade({codex:[{...codex,envelope:{...codex.envelope,TotaalAantal:5}}]});
assert.equal(partial.getLegalVersion({articleId,asOf:"2024-06-26",language:"nl"}).result.status,"indeterminate_coverage");
const unavailable=buildLegislativeQueryFacade();
assert.equal(unavailable.getDossier({id:sample.id}).result.status,"source_unavailable");
assert.equal(unavailable.relationships({node}).result.status,"source_unavailable");
assert.equal(unavailable.getLegalVersion({articleId,asOf:"2024-06-26",language:"nl"}).result.status,"source_unavailable");
assert.equal(unavailable.search({query:"budget",queryLanguage:"fr"}).result.groups.every(g=>g.status==="unavailable"),true);
const changed=structuredClone(input);
changed.chamber[0].titles.nl="Different";
assert.notEqual(buildLegislativeQueryFacade(changed).describe().snapshotId,id);
input.chamber[0].titles.nl="Mutated";
const output=dossier();output.result.metadata.labels.nl="Mutation";
assert.notEqual(dossier().result.metadata.labels.nl,"Mutation");
assert.notEqual(dossier().result.metadata.labels.nl,"Mutated");
assert.equal(facade.describe().snapshotId,id);
// A caller must not accidentally compare results across local snapshots.
for(const call of [
  ()=>facade.getDossier({id:sample.id,expectedSnapshotId:"wrong"}),
  ()=>facade.relationships({node,expectedSnapshotId:"wrong"}),
  ()=>facade.traverse({node,expectedSnapshotId:"wrong"}),
  ()=>facade.getLegalVersion({articleId,asOf:"2024-06-26",language:"nl",expectedSnapshotId:"wrong"}),
  ()=>facade.compareLegalVersions({articleId,before:"2024-06-26",after:"2024-06-27",language:"nl",expectedSnapshotId:"wrong"})
])assert.throws(call,/snapshot mismatch/);
const hugeText="x".repeat(2*1024*1024);
const huge=buildLegislativeQueryFacade({codex:[{...codex,details:[{...codex.details[0],
  payload:{...codex.details[0].payload,Tekst:hugeText},textSha256:hash(hugeText)}]}]});
const over=huge.getLegalVersion({articleId,asOf:"2024-06-26",language:"nl"}).result;
assert.equal(over.status,"response_budget_exceeded");
assert.equal(over.complete,false);
assert.equal(over.version,undefined);
assert.ok(over.bytes>over.maxBytes);
assert.equal(buildLegislativeQueryFacade({chamber:[]}).getDossier({id:sample.id}).result.status,"not_found_in_supplied_dossiers");
assert.equal(buildLegislativeQueryFacade({codex:[]}).getLegalVersion({articleId,asOf:"2024-06-26",language:"nl"}).result.status,"not_found_in_supplied_articles");
console.log("Internal query facade: search/dossier/graph/version/compare, scope, coverage, pin, mutation and response budget controls passed");

if(process.argv.includes("--live-chamber")){
  const chunks=[];let size=0;
  for await(const chunk of process.stdin){size+=chunk.length;if(size>2*1024*1024)throw Error("Chamber report exceeds budget");chunks.push(chunk);}
  const report=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(Buffer.concat(chunks,size)));
  if(report.status!=="observed"){
    // Classify only; do not dump arbitrary source errors or retry denied access.
    const classes=(report.attempts??[]).map(a=>{
      const error=String(a.error??"");
      return /403|401|forbidden|unauthorized/i.test(error)?"access_denied":
        /429|too many requests/i.test(error)?"rate_limited":
        /timed out|timeout/i.test(error)?"timeout":
        /502|503|504/i.test(error)?"publisher_unavailable":"source_unavailable";
    });
    console.log(JSON.stringify({status:"live_chamber_unavailable",classes}));
    throw Error("Live Chamber evidence unavailable; no replay claimed");
  }
  assert.match(report.sha256,/^[a-f0-9]{64}$/);
  const api=buildLegislativeQueryFacade({chamber:[report.dossier],editorial:[editorial]});
  const pin=api.describe().snapshotId;
  const found=api.search({query:"DOC 56 1580/001",queryLanguage:"de",expectedSnapshotId:pin});
  assert.equal(found.result.groups[0].match,"exact_document");
  assert.equal(found.result.groups[0].results[0].record.id,"be:chamber:dossier:56:1580");
  const actual=api.getDossier({id:found.result.groups[0].results[0].record.id,expectedSnapshotId:pin});
  assert.equal(actual.result.metadata.sourceDossierId,"036382");
  assert.equal(actual.result.mainDocument.number,"56K1580001");
  assert.equal(actual.result.legalForce,"not_established");
  assert.ok(actual.result.events.length>0);
  assert.equal(api.search({query:"DOC 56 1580/002",queryLanguage:"en"}).result.returnedCount,0);
  console.log(JSON.stringify({status:"live_chamber_facade_verified",snapshotId:pin,sourceSha256:report.sha256,
    dossierId:actual.result.id,documentNumber:actual.result.mainDocument.number,eventCount:actual.result.events.length,
    committeeCount:actual.result.committees.length,legalForce:actual.result.legalForce}));
}
