// Run actual normalized XML through the search adapter, without a second fetch.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { searchChamberDossiers } from "../lib/chamber-dossier-search.mjs";

const observed=raw=>({state:"present",raw});
const sample={
  id:"be:chamber:dossier:56:1580",jurisdiction:"be-federal",nativeReference:"56K1580",sourceDossierId:"036382",
  titles:{nl:"Synthetische aftrekbaarheid bedrijfsvoertuigen",fr:"Déductibilité véhicules société"},
  mainDocument:{number:"56K1580001",typeLabels:{nl:"WETSVOORSTEL",fr:"PROPOSITION DE LOI"}},
  fieldEvidence:{dossierReference:observed("56K1580"),nativeDossierId:observed("036382"),
    mainDocumentNumber:observed("56K1580001"),mainDocumentSequence:observed("1"),mainDocumentLegislature:observed("56")}
};
assert.equal(searchChamberDossiers([sample],"DOC 56 1580").match,"exact_dossier");
assert.equal(searchChamberDossiers([sample],"DOC 56 1580/001").match,"exact_document");
assert.equal(searchChamberDossiers([sample],"56K1580002").match,"none");
assert.equal(searchChamberDossiers([sample],"aftrekbaarheid véhicules").match,"none");
assert.equal(searchChamberDossiers([sample],"déductibilité",{language:"nl"}).match,"none");
assert.equal(searchChamberDossiers([{...sample,mainDocument:{...sample.mainDocument,number:"56K1580002"}}],"DOC 56 1580/002").match,"none");
assert.throws(()=>searchChamberDossiers([{...sample,sourceDossierId:"123"}],"DOC 56 1580"));
assert.throws(()=>searchChamberDossiers([sample,sample],"DOC 56 1580"));
const ambiguous={...sample,fieldEvidence:{...sample.fieldEvidence,mainDocumentSequence:{state:"multiple",occurrences:2}}};
assert.equal(searchChamberDossiers([ambiguous],"DOC 56 1580/001").match,"none");
if(process.argv.includes("--self-test")){
  console.log("Chamber search: nine focused offline assertions passed");
}else{
  const report=JSON.parse(readFileSync(0,"utf8"));
  if(report?.status!=="observed"||!report.dossier){
    console.log(JSON.stringify({status:"source_unavailable",offlineAssertions:9}));
  }else{
    const cases=[
      ["56K1580","exact_dossier"],["DOC 56 1580","exact_dossier"],
      ["56K1580001","exact_document"],["DOC 56 1580/001","exact_document"],
      ["DOC 56 1580/002","none"],["aftrekbaarheid bedrijfsvoertuigen","metadata"],
      ["déductibilité véhicules société","metadata"],["aftrekbaarheid véhicules","none"]
    ];
    const checks=cases.map(([query,expected])=>{
      const hit=searchChamberDossiers([report.dossier],query);
      assert.equal(hit.match,expected,"unexpected source replay for "+query);
      if(expected!=="none")assert.equal(hit.results[0]?.id,"be:chamber:dossier:56:1580");
      return {query,match:hit.match,ids:hit.results.map(r=>r.id),languages:hit.results[0]?.matchedLanguages??null};
    });
    console.log(JSON.stringify({status:"observed",offlineAssertions:9,sourceSha256:report.sha256,checks}));
  }
}
