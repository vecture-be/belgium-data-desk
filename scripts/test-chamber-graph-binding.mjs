import assert from "node:assert/strict";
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
console.log("Chamber graph binding: 23 offline assertions passed");
