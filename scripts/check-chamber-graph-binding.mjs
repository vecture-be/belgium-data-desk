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
assert.ok(reports.length>0&&claims.length===reports.length,"Incomplete live Chamber graph coverage");
const graph=buildRelationshipIndexFromReports({reviewedClaims:claims});
const summary=graph.summary();
assert.equal(summary.relationships,reports.length);
assert.equal(summary.statusCounts.corroborated,reports.length);
assert.equal(summary.nodes,reports.length*2);
for(const claim of claims){
  for(const [from,to,direction] of [[claim.from,claim.to,"out"],[claim.to,claim.from,"in"]]){
    const result=graph.query(from,{direction,scope:CHAMBER_GRAPH_SCOPE,observationId:claim.evidence.observationId});
    assert.equal(result.total,1);
    assert.deepEqual(result.relationships[0][direction==="out"?"to":"from"],to);
    assert.equal(result.relationships[0].observations[0].evidence.sources[0].sha256,claim.evidence.sources[0].sha256);
  }
}
console.log(JSON.stringify({coverage,requested:reports.length,diagnostics,summary,bidirectionalChecks:claims.length*2}));
