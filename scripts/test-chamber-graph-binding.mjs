import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {chamberDossierRelationshipClaims,CHAMBER_GRAPH_SCOPE} from "../lib/chamber-graph-binding.mjs";
import {buildRelationshipIndexFromReports} from "../lib/legislative-relationship-index.mjs";
const make=(reference="56K1580",native="036382",sequence="001")=>{
  const [leg,num]=reference.split("K"), number=reference+sequence;
  const source={url:"https://www.dekamer.be/flwb/xml/"+leg+"/"+reference+".xml",
    sha256:"a".repeat(64),bytes:100,observedAt:"2026-12-10T00:00:00Z"};
  const field=(path,raw)=>({path:"/DOSSIER/"+path,state:"present",raw});
  return {reference,report:{status:"observed",...source,dossier:{
    id:"be:chamber:dossier:"+leg+":"+num,sourceDossierId:native,nativeReference:reference,
    jurisdiction:"be-federal",mainDocument:{number},source,fieldEvidence:{
      dossierReference:field("SDOCNAME",reference),nativeDossierId:field("ID",native),
      mainDocumentNumber:field("BICAM/MAINDOC/DOCNR",number),
      mainDocumentSequence:field("BICAM/MAINDOC/MAIN_VOLGNR",String(Number(sequence))),
      mainDocumentLegislature:field("BICAM/MAINDOC/LEGISL",leg)
    }}}};
};
const node=(kind,nativeId,institution="be-chamber")=>({institution,kind,nativeId});
const input=[make(),make("55K3730","034470","002")];
const result=chamberDossierRelationshipClaims(input);
assert.equal(result.claims.length,2);
assert.equal(result.coverage,"supplied_dossier_main_documents_only");
const graph=buildRelationshipIndexFromReports({reviewedClaims:result.claims});
assert.equal(graph.summary().relationships,2);
assert.equal(graph.query(node("dossier","036382"),{scope:CHAMBER_GRAPH_SCOPE,direction:"out"}).relationships[0].to.nativeId,"56K1580001");
assert.equal(graph.query(node("document","55K3730002"),{direction:"in"}).relationships[0].from.nativeId,"034470");
assert.equal(graph.query(node("dossier","36382")).nodeObservedInIndex,false);
assert.equal(graph.query(node("dossier","036382","be-walloon-parliament")).total,0);
assert.equal(graph.query(node("document","55K3730001")).total,0);
assert.equal(graph.query(node("dossier","036382"),{scope:"pw_agenda"}).total,0);
assert.equal(graph.traverse(node("document","56K1580001")).nodes.length,2);
assert.equal(result.claims[0].evidence.sources[0].sha256,"a".repeat(64));
assert.equal(chamberDossierRelationshipClaims([{reference:"56K1580",report:{status:"unavailable"}}]).diagnostics[0].status,"source_unavailable");
const absent=make();absent.report.dossier.mainDocument.number=null;
assert.equal(chamberDossierRelationshipClaims([absent]).claims.length,0);
const sequence=make();sequence.report.dossier.fieldEvidence.mainDocumentSequence.raw="2";
assert.equal(chamberDossierRelationshipClaims([sequence]).diagnostics[0].status,"document_identity_unestablished");
const other=make();other.report.dossier.fieldEvidence.mainDocumentNumber.raw="56K1581001";
assert.equal(chamberDossierRelationshipClaims([other]).claims.length,0);
const duplicate=make();duplicate.report.dossier.fieldEvidence.mainDocumentNumber.state="multiple";
assert.equal(chamberDossierRelationshipClaims([duplicate]).claims.length,0);
const malformed=make();malformed.report.dossier.fieldEvidence.mainDocumentNumber.path="/DOSSIER/TITLE";
assert.throws(()=>chamberDossierRelationshipClaims([malformed]),/field/);
const hash=make();hash.report.sha256="b".repeat(64);
assert.throws(()=>chamberDossierRelationshipClaims([hash]),/provenance/);
const url=make();url.report.url=url.report.dossier.source.url="https://www.dekamer.be/flwb/xml/56/56K1581.xml";
assert.throws(()=>chamberDossierRelationshipClaims([url]),/provenance/);
assert.throws(()=>chamberDossierRelationshipClaims([make(),make()]),/duplicate/);
assert.throws(()=>chamberDossierRelationshipClaims([make(),make("56K1581")]),/collision/);
const wrong=make();wrong.report.dossier.fieldEvidence.nativeDossierId.raw="123";
assert.throws(()=>chamberDossierRelationshipClaims([wrong]),/identity/);
input[0].report.dossier.source.sha256="b".repeat(64);
assert.equal(graph.query(node("dossier","036382")).relationships[0].observations[0].evidence.sources[0].sha256,"a".repeat(64));
// Compose with existing verified Walloon/PFWB controls, not a second graph.
const otherInstitutions=JSON.parse(readFileSync(new URL("../research/legislation/relationships/verified-controls.json",import.meta.url),"utf8"));
const baseline=buildRelationshipIndexFromReports(otherInstitutions);
const combined=buildRelationshipIndexFromReports({...otherInstitutions,reviewedClaims:result.claims});
assert.equal(combined.summary().relationships,baseline.summary().relationships+2);
assert.equal(combined.summary().nodes,baseline.summary().nodes+4);
const walloon={institution:"be-walloon-parliament",kind:"event",nativeId:"28916"};
const pfwb={institution:"be-pfwb",kind:"committee",nativeId:"498003"};
assert.deepEqual(combined.query(walloon,{includeUnresolved:true}),baseline.query(walloon,{includeUnresolved:true}));
assert.deepEqual(combined.query(pfwb,{includeUnresolved:true}),baseline.query(pfwb,{includeUnresolved:true}));
assert.equal(combined.query(node("dossier","036382")).total,1);
assert.equal(combined.query(walloon,{scope:CHAMBER_GRAPH_SCOPE}).total,0);
assert.deepEqual(combined.summary().observedScopes,[...baseline.summary().observedScopes,CHAMBER_GRAPH_SCOPE].sort());
console.log("Chamber graph binding: offline identity, failure, provenance and cross-institution composition assertions passed");

// Exact identity-only subset of the successful source job 149765869765,
// observed 2026-12-11. No raw XML or personal records. This is replay, not live access.
const verified={
  "reference": "56K1580",
  "report": {
    "status": "observed",
    "url": "https://www.dekamer.be/flwb/xml/56/56K1580.xml",
    "sha256": "83fcef793bf3fde281faab9ab6b3b21ecca8659633c9746a74763e4e77055451",
    "bytes": 9476,
    "dossier": {
      "id": "be:chamber:dossier:56:1580",
      "nativeReference": "56K1580",
      "sourceDossierId": "036382",
      "jurisdiction": "be-federal",
      "mainDocument": {
        "number": "56K1580001"
      },
      "source": {
        "url": "https://www.dekamer.be/flwb/xml/56/56K1580.xml",
        "sha256": "83fcef793bf3fde281faab9ab6b3b21ecca8659633c9746a74763e4e77055451",
        "bytes": 9476,
        "observedAt": "2026-12-11T05:26:10.754697+00:00"
      },
      "fieldEvidence": {
        "dossierReference": {
          "path": "/DOSSIER/SDOCNAME",
          "state": "present",
          "raw": "56K1580"
        },
        "nativeDossierId": {
          "path": "/DOSSIER/ID",
          "state": "present",
          "raw": "036382"
        },
        "mainDocumentNumber": {
          "path": "/DOSSIER/BICAM/MAINDOC/DOCNR",
          "state": "present",
          "raw": "56K1580001"
        },
        "mainDocumentSequence": {
          "path": "/DOSSIER/BICAM/MAINDOC/MAIN_VOLGNR",
          "state": "present",
          "raw": "1"
        },
        "mainDocumentLegislature": {
          "path": "/DOSSIER/BICAM/MAINDOC/LEGISL",
          "state": "present",
          "raw": "56"
        }
      }
    }
  }
};
const verifiedClaims=chamberDossierRelationshipClaims([verified]).claims;
assert.equal(verifiedClaims.length,1);
const verifiedGraph=buildRelationshipIndexFromReports({...otherInstitutions,reviewedClaims:verifiedClaims});
assert.equal(verifiedGraph.summary().relationships,baseline.summary().relationships+1);
const observed=verifiedGraph.query(node("dossier","036382"),{scope:CHAMBER_GRAPH_SCOPE}).relationships[0];
assert.equal(observed.to.nativeId,"56K1580001");
assert.equal(observed.observations[0].evidence.recordedAt,"2026-12-11T05:26:10.754697+00:00");
assert.equal(observed.observations[0].evidence.sources[0].sha256,"83fcef793bf3fde281faab9ab6b3b21ecca8659633c9746a74763e4e77055451");
assert.deepEqual(verifiedGraph.query(walloon,{includeUnresolved:true}),baseline.query(walloon,{includeUnresolved:true}));
assert.deepEqual(verifiedGraph.query(pfwb,{includeUnresolved:true}),baseline.query(pfwb,{includeUnresolved:true}));
console.log("Previously verified Chamber XML identity replay and three-institution graph composition passed");
