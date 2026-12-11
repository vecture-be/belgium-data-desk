import assert from 'node:assert/strict';
import { bindPfwbReport, verifyPfwbGraph } from './check-pfwb-relationship-binding.mjs';
import { buildRelationshipIndexFromReports } from '../lib/legislative-relationship-index.mjs';

const base='https://back.pfwb.be/opendata/';
const committee='498003', stamp='2026-12-11T05:26:16.765096+00:00';
const list=base+'event/list?_format=json&type=186&limit=5&commissionId='+committee+'&year=2026';
const detail=id=>base+'event/'+id+'?_format=json';
const source=(url,observedAt=stamp,sha256='a'.repeat(64))=>({url,observedAt,sha256,bytes:100});
const event=(id,ids=[committee],typeFilter='matched')=>({eventId:id,eventSourceId:'pfwb:event:'+id,typeFilter,commissionField:ids===null?'absent':ids.length?'declared':'explicit_empty',committeeFilter:ids===null?'unverified':ids.includes(committee)?'matched':ids.length?'disagrees':'explicit_empty',explicitCommissionIds:ids,explicitCommissionSourceIds:ids?.map(x=>'pfwb:commission:'+x)??null});
function fixture(events=[event('1'),event('2'),event('3',null),event('4',['99']),event('5',[])], details={'1':{identity:'matched',relations:'matched'}}) {
  const counts=field=>Object.fromEntries([...new Set(events.map(e=>e[field]))].map(k=>[k,events.filter(e=>e[field]===k).length]));
  return {reuseClearance:'unverified',committeeFilteredEventControl:{requestedCommitteeId:committee,websitePublicationYear:2026,scope:'bounded_sample_only',rows:events.length,events,typeFilterCounts:counts('typeFilter'),committeeFilterCounts:counts('committeeFilter'),commissionFieldCounts:counts('commissionField')},eventDetailControls:details,observations:[source(list),...Object.keys(details).map(id=>source(detail(id),'2026-12-11T05:26:17.776754+00:00','b'.repeat(64)))]};
}
let tests=0;
const test=(name,fn)=>{fn();tests++;console.log('PASS '+name);};
const rejects=(name,mutate)=>test(name,()=>{const f=fixture();mutate(f);assert.throws(()=>verifyPfwbGraph(f));});
test('positive, unresolved, explicit-empty and absent remain distinct',()=>{
  const result=verifyPfwbGraph(fixture());
  assert.equal(result.sampleEvents,5);
  assert.equal(result.relationships,3);
  assert.equal(result.statusCounts.corroborated,1);
  assert.equal(result.statusCounts.unresolved,2);
  assert.equal(result.eventsWithoutExplicitCommittee,2);
  assert.equal(result.replayedRelationships,3);
  assert.equal(result.distinctCommittees,2);
  assert.equal(result.reuseClearance,'unverified');
});
test('multiple explicit IDs survive without inferred positive edges',()=>{
  const f=fixture([event('1',[committee,'99']),event('2',[committee,'88'])]);
  const result=verifyPfwbGraph(f);
  assert.equal(result.relationships,4);
  assert.equal(result.statusCounts.corroborated,2);
  assert.equal(result.statusCounts.unresolved,2);
});
test('detail set disagreement withholds positive claims',()=>{
  const f=fixture([event('1')],{'1':{identity:'matched',relations:'disagrees'}});
  assert.equal(verifyPfwbGraph(f).statusCounts.unresolved,1);
});
test('type mismatch remains unresolved even with corroborated detail',()=>{
  const f=fixture([event('1',[committee],'disagrees')]);
  assert.equal(verifyPfwbGraph(f).statusCounts.unresolved,1);
});
test('zero events reports only bounded coverage, never institutional absence',()=>{
  const result=verifyPfwbGraph(fixture([],{}));
  assert.equal(result.relationships,0);
  assert.equal(result.sourceCoverage,'not_established');
});
test('exact observation identity isolates changes in source bytes',()=>{
  const f=fixture();
  const a=bindPfwbReport(f);
  f.observations[0].sha256='c'.repeat(64);
  const b=bindPfwbReport(f);
  assert.notEqual(a.pfwb[0].evidence.observationId,b.pfwb[0].evidence.observationId);
  const g=buildRelationshipIndexFromReports({pfwb:[...a.pfwb,...b.pfwb]});
  assert.equal(g.summary().relationships,3);
  assert.equal(g.summary().observations,6);
  assert.equal(g.query({institution:'be-pfwb',kind:'event',nativeId:'1'},{observationId:a.pfwb[0].evidence.observationId}).total,1);
});
rejects('missing list digest',f=>delete f.observations[0].sha256);
rejects('wrong exact list scope',f=>f.observations[0].url=list.replace('year=2026','year=2025'));
rejects('duplicate observation',f=>f.observations.push(f.observations[0]));
rejects('missing detail provenance',f=>f.observations.pop());
rejects('wrong detail identity',f=>f.observations[1].url=detail('2'));
rejects('detail earlier than list',f=>f.observations[1].observedAt='2026-12-10T00:00:00Z');
rejects('orphaned detail control',f=>f.eventDetailControls['99']={identity:'matched',relations:'matched'});
rejects('unmatched identity with matched relations',f=>f.eventDetailControls['1'].identity='disagrees');
rejects('duplicate event',f=>f.committeeFilteredEventControl.events[1]=f.committeeFilteredEventControl.events[0]);
rejects('false committee filter match',f=>f.committeeFilteredEventControl.events[3].committeeFilter='matched');
rejects('source ID mismatch',f=>f.committeeFilteredEventControl.events[0].explicitCommissionSourceIds=['pfwb:commission:99']);
rejects('row count mismatch',f=>f.committeeFilteredEventControl.rows=4);
rejects('summary count mismatch',f=>f.committeeFilteredEventControl.typeFilterCounts.matched=999);
rejects('absent field with injected identities',f=>f.committeeFilteredEventControl.events[2].explicitCommissionIds=[committee]);
rejects('invalid timestamp',f=>f.observations[0].observedAt='2026-02-30T00:00:00Z');
rejects('unexpected approved status',f=>f.reuseClearance='approved');
console.log(tests+' PFWB binding tests passed');
