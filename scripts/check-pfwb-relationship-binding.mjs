// Research-only bridge: existing PFWB audit -> existing canonical graph.
// No HTTP, source persistence, rights decision or public registration.
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { buildRelationshipIndexFromReports } from '../lib/legislative-relationship-index.mjs';

const BASE = 'https://back.pfwb.be/opendata/';
const SCOPE = 'pfwb_committee_event_controls';
const fail = message => { throw new Error(message); };
const check = (condition, message) => { if (!condition) fail(message); };
const native = x => typeof x === 'string' && /^[0-9]{1,20}$/.test(x) && /[1-9]/.test(x);
const iso = x => typeof x === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,9})?(?:Z|[+-]\d\d:\d\d)$/.test(x) && Number.isFinite(Date.parse(x)) && new Date(x.slice(0,10)+'T00:00:00Z').toISOString().slice(0,10) === x.slice(0,10);
const count = (rows, field) => Object.fromEntries([...new Set(rows.map(x=>x[field]))].sort().map(k=>[k,rows.filter(x=>x[field]===k).length]));
const equalCounts = (a,b) => a && typeof a==='object' && !Array.isArray(a) && Object.keys(a).length===Object.keys(b).length && Object.keys(b).every(k=>Object.hasOwn(a,k)&&a[k]===b[k]);

export function bindPfwbReport(report) {
  const sample=report?.committeeFilteredEventControl, details=report?.eventDetailControls;
  check(sample?.scope==='bounded_sample_only' && native(sample.requestedCommitteeId) && Number.isInteger(sample.websitePublicationYear) && sample.websitePublicationYear>=1900 && sample.websitePublicationYear<=2100,'Invalid filtered sample scope');
  check(Array.isArray(sample.events) && sample.events.length<=5 && sample.rows===sample.events.length,'Invalid filtered row count');
  check(details && typeof details==='object' && !Array.isArray(details) && Object.keys(details).length<=2,'Invalid detail controls');
  check(report.reuseClearance==='unverified','Unexpected reuse state: research-only bridge');
  check(Array.isArray(report.observations) && report.observations.length<=18,'Invalid observation budget');
  const observations=new Map();
  for(const o of report.observations) {
    check(o && typeof o.url==='string' && o.url.startsWith(BASE) && !observations.has(o.url) && /^[a-f0-9]{64}$/.test(o.sha256) && iso(o.observedAt) && Number.isInteger(o.bytes) && o.bytes>0 && o.bytes<=2*1024*1024,'Invalid or duplicate source observation');
    observations.set(o.url,o);
  }
  const listUrl=BASE+'event/list?_format=json&type=186&limit=5&commissionId='+sample.requestedCommitteeId+'&year='+sample.websitePublicationYear;
  const list=observations.get(listUrl);
  check(list,'Missing exact filtered-list observation');
  const asSource=(o,role)=>({url:o.url,sha256:o.sha256,observedAt:o.observedAt,role});
  const events=new Map();
  for(const event of sample.events) {
    check(native(event?.eventId) && !events.has(event.eventId) && event.eventSourceId==='pfwb:event:'+event.eventId,'Invalid or duplicate event identity');
    check(['matched','disagrees','unverified'].includes(event.typeFilter) && ['declared','explicit_empty','absent','unverified_shape'].includes(event.commissionField),'Invalid event evidence state');
    const ids=event.explicitCommissionIds;
    if(event.commissionField==='declared'||event.commissionField==='explicit_empty') {
      check(Array.isArray(ids)&&ids.length<=64&&ids.every(native)&&new Set(ids).size===ids.length&&Array.isArray(event.explicitCommissionSourceIds)&&event.explicitCommissionSourceIds.length===ids.length&&ids.every((id,i)=>event.explicitCommissionSourceIds[i]==='pfwb:commission:'+id),'Invalid explicit committee identities');
      check((event.commissionField==='declared')===(ids.length>0),'Invalid commission field state');
    } else check(ids===null&&event.explicitCommissionSourceIds===null,'Unverified field carries identities');
    const expected=ids===null?'unverified':ids.includes(sample.requestedCommitteeId)?'matched':ids.length?'disagrees':'explicit_empty';
    check(event.committeeFilter===expected,'Committee filter evidence mismatch');
    events.set(event.eventId,event);
  }
  for(const [field,counts] of [['typeFilter','typeFilterCounts'],['committeeFilter','committeeFilterCounts'],['commissionField','commissionFieldCounts']]) check(equalCounts(sample[counts],count(sample.events,field)),'Inconsistent report counts');
  for(const [id,detail] of Object.entries(details)) {
    check(events.has(id)&&events.get(id).committeeFilter==='matched'&&detail&&['matched','disagrees','absent','unverified_shape','unverified'].includes(detail.identity)&&['matched','disagrees','unverified'].includes(detail.relations),'Invalid or orphaned detail control');
    check(detail.identity==='matched'||detail.relations==='unverified','Detail relation without matched identity');
  }
  for(const url of observations.keys()) if(url.startsWith(BASE+'event/')&&!url.startsWith(BASE+'event/list?')&&url!==BASE+'event/types?_format=json') {
    const id=url.slice((BASE+'event/').length).split('?')[0];
    check(Object.hasOwn(details,id)&&url===BASE+'event/'+id+'?_format=json','Unbound event detail observation');
  }
  const pfwb=[];
  let expectedPositive=0, expectedUnresolved=0, noExplicit=0;
  for(const [id,event] of events) {
    const detailControl=Object.hasOwn(details,id)?details[id]:null;
    const sources=[asSource(list,'filtered_event_list')];
    let recordedAt=list.observedAt;
    if(detailControl) {
      const detail=observations.get(BASE+'event/'+id+'?_format=json');
      check(detail&&Date.parse(detail.observedAt)>=Date.parse(list.observedAt),'Missing or out-of-order detail observation');
      sources.push(asSource(detail,'event_detail'));
      recordedAt=detail.observedAt;
    }
    const observationId=createHash('sha256').update(JSON.stringify([SCOPE,id,sources])).digest('hex');
    pfwb.push({event,detailControl,evidence:{scope:SCOPE,observationId,recordedAt,sources}});
    if(event.commissionField!=='declared') { noExplicit++; continue; }
    const n=event.explicitCommissionIds.length;
    if(event.typeFilter==='matched'&&event.committeeFilter==='matched'&&detailControl?.identity==='matched'&&detailControl?.relations==='matched') expectedPositive+=n;
    else expectedUnresolved+=n;
  }
  return {pfwb,expectedPositive,expectedUnresolved,noExplicit};
}

export function verifyPfwbGraph(report) {
  const binding=bindPfwbReport(report);
  const graph=buildRelationshipIndexFromReports({pfwb:binding.pfwb});
  const summary=graph.summary();
  check(summary.statusCounts.corroborated===binding.expectedPositive&&summary.statusCounts.unresolved===binding.expectedUnresolved&&summary.relationships===binding.expectedPositive+binding.expectedUnresolved,'Graph count reconciliation failed');
  const committees=new Map();
  let replayed=0;
  for(const {event,evidence} of binding.pfwb) {
    const node={institution:'be-pfwb',kind:'event',nativeId:event.eventId};
    const options={scope:SCOPE,observationId:evidence.observationId,direction:'out',limit:100};
    const all=graph.query(node,{...options,includeUnresolved:true});
    const visible=graph.query(node,options);
    const expected=event.explicitCommissionIds??[];
    check(all.total===expected.length&&all.relationships.every(edge=>expected.includes(edge.to.nativeId)&&edge.observations.length===1&&edge.observations[0].evidence.observationId===evidence.observationId),'Event identity replay failed');
    check(visible.total===all.statusCounts.corroborated&&visible.withheld===all.statusCounts.unresolved,'Default visibility failed');
    check(graph.query({...node,institution:'be-walloon-parliament'},options).total===0,'Institution scope leak');
    for(const edge of all.relationships) {
      const reverse=graph.query(edge.to,{scope:SCOPE,observationId:evidence.observationId,direction:'in',includeUnresolved:true});
      check(reverse.total===1&&reverse.relationships[0].id===edge.id,'Reverse identity replay failed');
      committees.set(edge.to.nativeId,edge.to);
      replayed++;
    }
  }
  // Aggregate only. Do not output event IDs, source payloads or retained editions.
  return {sampleCoverage:'bounded_sample_only',reuseClearance:'unverified',sampleEvents:binding.pfwb.length,eventsWithoutExplicitCommittee:binding.noExplicit,distinctCommittees:committees.size,replayedRelationships:replayed,...summary,sourceCoverage:'not_established'};
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  try {
    let input='';
    for await(const chunk of process.stdin) {
      input+=chunk;
      check(Buffer.byteLength(input)<=1024*1024,'Report input budget exceeded');
    }
    console.log(JSON.stringify(verifyPfwbGraph(JSON.parse(input)),null,2));
  } catch(error) {
    console.error('PFWB relationship binding withheld: '+error.message);
    process.exitCode=1;
  }
}
