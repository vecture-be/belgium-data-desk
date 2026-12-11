import assert from "node:assert/strict";
import {bindFlemishReport,verifyFlemishBinding} from "./check-flemish-parliament-binding.mjs";
import {buildLegislativeQueryFacade} from "../lib/legislative-query-facade.mjs";
const key=n=>"vlaams-parlement:pi:"+n;
const ref={session:"2026-2027",number:"1",sequence:"2"};
const ev=n=>({url:"https://ws.vlpar.be/e/opendata/pi/"+n,sha256:"a".repeat(64),bytes:10,observed_at:"2026-12-11T00:00:00+00:00"});
const rel=(n,path="basis-initiatief")=>({target_id:key(n),target_native_id:n,source_path:path,source_role:null,self_reference:n===1,reference:{...ref}});
const link=(n,path,state)=>({source_id:key(1),target_id:key(n),source_path:path,source_role:null,state,...(n===1?{}:{compared_fields:["session","number","sequence"],disagreements:[]})});
const fixture=()=>[{evidence:ev(1),normalized:{id:key(1),reference:{...ref},reference_matches_page:true,legal_force:"not_established",relations:[rel(1,"parlementair-initiatief"),rel(2),rel(2,"parlementair-initiatief")]}},{relation_audit:{coverage:"one_hop_sample_only",target_failures:0,target_fetches:1,distinct_external_targets:1,unfetched_budget:0,fetched_targets:[{target_native_id:2,source:ev(2),reference:{...ref}}],checks:[link(1,"parlementair-initiatief","self_membership_not_edge"),link(2,"basis-initiatief","reference_confirmed"),link(2,"parlementair-initiatief","reference_confirmed")]}},{coverage:"purposeful_sample_only",sample_count:1,failures:0}];
const build=b=>buildLegislativeQueryFacade({relationshipReports:{reviewedClaims:b.claims}});
const binding=bindFlemishReport(fixture());
assert.equal(binding.selfMemberships,1);assert.equal(binding.claims.length,2);
assert.equal(build(binding).graphSummary().relationships,1);
assert.equal(build(binding).graphSummary().observations,2);
assert.equal(verifyFlemishBinding(build(binding),binding).linkOccurrences,2);
assert.equal(build(binding).relationships({node:{institution:"be-chamber",kind:"initiative",nativeId:"1"}}).total,0);
for(const mutate of [x=>x[0].evidence.url+="?x=1",x=>x[1].relation_audit.checks[1].state="reference_conflict",x=>x[1].relation_audit.fetched_targets[0].reference.sequence="3",x=>x[1].relation_audit.checks.pop(),x=>x[2].failures=1]){
  const x=fixture();mutate(x);assert.throws(()=>bindFlemishReport(x));
}
const partial=fixture();delete partial[0].normalized.relations[1].reference.sequence;
partial[1].relation_audit.checks[1].state="identity_confirmed_partial_reference";partial[1].relation_audit.checks[1].compared_fields=["session","number"];
assert.equal(bindFlemishReport(partial).claims[0].state,"unresolved");
const conflict=fixture();conflict[0].normalized.relations[1].reference.sequence="9";
conflict[1].relation_audit.checks[1].state="reference_conflict";conflict[1].relation_audit.checks[1].disagreements=["sequence"];
const c=bindFlemishReport(conflict);assert.equal(build(c).graphSummary().statusCounts.conflicting_observations,1);
console.log("Flemish initiative binding: source identity, conflict, partial evidence, provenance, deduplication and reverse replay passed");
