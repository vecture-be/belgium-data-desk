// Accept existing bounded Chamber probe reports; emit aggregate evidence only.
import assert from "node:assert/strict";
import {TextDecoder} from "node:util";
import {chamberDossierRelationshipClaims,CHAMBER_GRAPH_SCOPE} from "../lib/chamber-graph-binding.mjs";
import {buildRelationshipIndexFromReports} from "../lib/legislative-relationship-index.mjs";
const chunks=[];let bytes=0;
for await(const chunk of process.stdin){
  bytes+=chunk.length;
  if(bytes>16*1024*1024)throw Error("Chamber graph replay input too large");
  chunks.push(chunk);
}
const reports=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(Buffer.concat(chunks)));
const {claims,diagnostics,coverage}=chamberDossierRelationshipClaims(reports);
// Expected identities observed in foundation job 149765869765. These are
// prior same-publisher controls, not independent legal authority.
const expected={
  "56K1580":["036382","56K1580001"],"56K1197":["035999","56K1197001"],
  "56K1378":["036192","56K1378001"],"56K0146":["034933","56K0146001"],
  "56K1492":["036292","56K1492001"],"56K1351":["036151","56K1351001"],
  "55K3730":["034470","55K3730001"],"56K0877":["035664","56K0877001"],
  "56K1240":["036040","56K1240001"],"56K1243":["036053","56K1243001"]
};
const controlChecks=diagnostics.map(d=>({reference:d.reference,
  status:d.status==="observed_main_document"&&expected[d.reference]?.[0]===d.sourceDossierId&&
    expected[d.reference]?.[1]===d.mainDocumentNumber?"matched":"unverified_or_changed"}));
console.log(JSON.stringify({requested:reports.length,diagnostics,controlChecks}));
assert.equal(reports.length,Object.keys(expected).length,"Unexpected live control count");
const graph=buildRelationshipIndexFromReports({reviewedClaims:claims});
const summary=graph.summary();
assert.equal(summary.relationships,claims.length);
assert.equal(summary.statusCounts.corroborated,claims.length);
assert.equal(summary.nodes,claims.length*2);
for(const claim of claims){
  for(const [from,to,direction] of [[claim.from,claim.to,"out"],[claim.to,claim.from,"in"]]){
    const result=graph.query(from,{direction,scope:CHAMBER_GRAPH_SCOPE,observationId:claim.evidence.observationId});
    assert.equal(result.total,1);
    assert.deepEqual(result.relationships[0][direction==="out"?"to":"from"],to);
    assert.equal(result.relationships[0].observations[0].evidence.sources[0].sha256,claim.evidence.sources[0].sha256);
  }
}
console.log(JSON.stringify({coverage,requested:reports.length,summary,bidirectionalChecks:claims.length*2}));
assert.ok(controlChecks.every(x=>x.status==="matched"),"Incomplete or changed reviewed Chamber identity controls");
