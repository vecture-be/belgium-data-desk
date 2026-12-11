import assert from 'node:assert/strict';
import {federalCorpusRelationshipClaims as project} from '../lib/federal-corpus-graph-binding.mjs';
import {buildLegislativeRelationshipIndex} from '../lib/legislative-relationship-index.mjs';
import {buildLegislativeQueryFacade} from '../lib/legislative-query-facade.mjs';
const now='2026-12-11T00:00:00Z',ref='56K1243',id='be:chamber:dossier:56:1243',native='036053';
const fields=(reference,sourceDossierId)=>Object.fromEntries([
  ['dossierReference','/DOSSIER/SDOCNAME',reference],['nativeDossierId','/DOSSIER/ID',sourceDossierId],
  ['mainDocumentNumber','/DOSSIER/BICAM/MAINDOC/DOCNR',reference+'001'],
  ['mainDocumentSequence','/DOSSIER/BICAM/MAINDOC/MAIN_VOLGNR','1'],
  ['mainDocumentLegislature','/DOSSIER/BICAM/MAINDOC/LEGISL',reference.slice(0,2)]
].map(([key,path,raw])=>[key,{state:'present',path,raw}]));
function fixture(reference=ref,sourceDossierId=native,archive=false){
  const canonical='be:chamber:dossier:'+reference.replace('K',':');
  const source={url:'https://www.dekamer.be/flwb/xml/'+reference.slice(0,2)+'/'+reference+'.xml',
    sha256:'a'.repeat(64),bytes:900,observedAt:now};
  if(archive)Object.assign(source,{url:'https://www.dekamer.be/FLWB/xml/FLWB_'+reference.slice(0,2)+'_xml.tgz',
    archiveSha256:'d'.repeat(64),archiveMember:reference+'.xml',reviewReference:'test:synthetic',
    observationMethod:'caller_supplied_archive_capture'});
  return {id:canonical,nativeReference:reference,sourceDossierId,jurisdiction:'be-federal',titles:{nl:'Synthetic control'},
    source,fieldEvidence:fields(reference,sourceDossierId),mainDocument:{number:reference+'001',typeLabels:{nl:'WETSVOORSTEL'}},
    publicationEvidence:{lawDate:{raw:'20260729',date:'2026-07-29'},gazetteDate:{raw:'20260715',date:'2026-07-15'},gazetteNumber:'167'},
    proceduralEvidence:{chamberStatus:'adopted_by_chamber',publicationFields:'chronology_inconsistent'},
    subdocumentMembership:{dossierId:canonical,nativeReference:reference,sourceDossierId,source:{...source},
      containerState:'present',observedRows:1,quarantined:[],records:[{
        documentId:canonical.replace(':dossier:',':document:')+':002',nativeDocumentNumber:reference+'002',
        dossierId:canonical,sourceDossierId,membership:{state:'explicit_xml_membership',
          sourcePath:'/DOSSIER/BICAM/MAINDOC/SUBDOCS/SUBDOC',row:1,nativeNumberEvidence:{state:'present',raw:'002'}}
      }]}};
}
const origin='https://www.ejustice.just.fgov.be';
const article=origin+'/cgi/article.pl?language=nl&lg_txt=n&numac_search=2026005724&sum_date=2026-07-29';
const audit={dossier:{reference:ref,actDate:'2026-07-15',publicationDate:'2026-07-29'},hashes:{summary:'b'.repeat(64),article:'c'.repeat(64)},
  evidence:{numac:'2026005724',observedOn:'2026-12-11',
    summary:{url:origin+'/cgi/summary.pl?language=nl&s_editie=1&sum_date=2026-07-29',heading:'Belgisch Staatsblad van 29 juli 2026',
      edition:1,numac:'2026005724',entry:'15 juli 2026. - Wet tot hervorming van de personenbelasting, bl. 40196.',articleUrl:article},
    article:{url:article,heading:'15 JULI 2026. - Wet tot hervorming van de personenbelasting (1)',chamberReferences:['K56-1243']}}};
const d=fixture(), before=structuredClone(d);
const projected=project([d],[audit],{recordedAt:now});
assert.equal(projected.claims.length,3);
assert.equal(projected.gazette[0].dateSwapObserved,true);
assert.deepEqual(d,before);
const facade=buildLegislativeQueryFacade({chamber:[d],relationshipReports:{reviewedClaims:projected.claims}});
const result=facade.getDossierRelationships({id});
assert.equal(result.graph.total,2);
assert.equal(result.graph.withheld,1);
assert.deepEqual(result.graph.relationships.map(x=>x.to.nativeId).sort(),[ref+'001',ref+'002']);
const expanded=facade.getDossierRelationships({id,includeUnresolved:true});
const act=expanded.graph.relationships.find(x=>x.to.kind==='act');
assert.equal(act.to.nativeId,'2026005724');
assert.equal(act.status,'unresolved');
assert.equal(act.observations[0].evidence.sources.filter(s=>s.role.startsWith('gazette_')).every(s=>s.observedAt===null),true);
assert.equal(expanded.legalForce,'not_established');
const reverse=facade.relationships({node:{institution:'be-chamber',kind:'document',nativeId:ref+'002'}});
assert.equal(reverse.total,1);
assert.equal(reverse.relationships[0].from.nativeId,native);
const archive=fixture('55K2376','001234',true);
const local=project([archive],[],{recordedAt:now});
const index=buildLegislativeRelationshipIndex(local.claims);
assert.equal(index.summary().statusCounts.unresolved,2);
assert.equal(index.query({institution:'be-chamber',kind:'dossier',nativeId:'001234'}).total,0);
assert.equal(local.claims.every(c=>c.evidence.sources.length===2),true);
const invalid=fixture();
invalid.subdocumentMembership.source.sha256='f'.repeat(64);
assert.equal(project([invalid],[],{recordedAt:now}).claims.length,1);
const foreign=fixture();
foreign.subdocumentMembership.records[0].nativeDocumentNumber='55K2376002';
assert.equal(project([foreign],[],{recordedAt:now}).claims.length,1);
const reused=project([fixture(),fixture('55K2376',native,true)],[audit],{recordedAt:now});
assert.equal(reused.claims.length,0);
assert.equal(reused.diagnostics.graph_native_id_collision,2);
assert.equal(reused.gazette[0].publication.numac,'2026005724');
assert.throws(()=>project([d],[],{recordedAt:'2026-12-11'}));
console.log('Federal canonical graph/facade: membership, reverse traversal, unresolved Gazette/archive, identity collisions and immutability passed');
