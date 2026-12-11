import assert from 'node:assert/strict';
import { reconcileGazettePublication as reconcile, reconcileNormalizedChamberDossier as bridge, reconcileCapturedGazetteRows as replay } from '../lib/gazette-publication-evidence.mjs';
const origin='https://www.ejustice.just.fgov.be';
function sample({reference,numac,actDate,publicationDate,summaryDate,actLabel,title,page,edition,footnote}) {
  const articleUrl=origin+'/cgi/article.pl?language=nl&lg_txt=n&numac_search='+numac+'&sum_date='+publicationDate;
  return {dossier:{reference,actDate,publicationDate,outcome:'adopted'}, evidence:{numac,observedOn:'2026-12-10',
    summary:{url:origin+'/cgi/summary.pl?language=nl&s_editie='+edition+'&sum_date='+publicationDate+'&view_numac=',
      heading:'Belgisch Staatsblad van '+summaryDate,edition,numac,entry:actLabel+'. - '+title+', bl. '+page+'.',articleUrl},
    article:{url:articleUrl,heading:actLabel.toUpperCase()+'. - '+title+' (1)',chamberReferences:[footnote]}}};
}
// Manually reviewed metadata from official Gazette HTML, not fabricated live payloads.
const tax=sample({reference:'56K1243',numac:'2026005724',actDate:'2026-07-15',publicationDate:'2026-07-29',summaryDate:'29 juli 2026',actLabel:'15 juli 2026',title:'Wet tot hervorming van de personenbelasting',page:40196,edition:1,footnote:'K56-1243'});
const program=sample({reference:'56K1378',numac:'2026003986',actDate:'2026-05-30',publicationDate:'2026-06-01',summaryDate:'1 juni 2026',actLabel:'30 mei 2026',title:'Programmawet',page:29687,edition:2,footnote:'56 1378'});
const police=sample({reference:'56K1240',numac:'2026007479',actDate:'2026-05-13',publicationDate:'2026-10-14',summaryDate:'14 oktober 2026',actLabel:'13 mei 2026',title:'Wet tot wijziging van de wet van 26 april 2002 houdende de essentiële elementen van het statuut van de personeelsleden van de politiediensten en houdende diverse andere bepalingen met betrekking tot de politiediensten, inzake de bevordering in de graad van hoofdcommissaris van politie',page:55101,edition:1,footnote:'56-1240/5'});
for (const {dossier,evidence} of [tax,program,police]) {
  const x=reconcile(dossier,evidence);
  assert.equal(x.status,'publication_observed');
  assert.equal(x.publication.numac,evidence.numac);
  assert.equal(x.publication.publicationDate,dossier.publicationDate);
  assert.equal(x.legalForce,'not_established');
  assert.equal(x.publication.authenticPdfVerified,false);
}
const swapped={...tax.dossier,actDate:'2026-07-29',publicationDate:'2026-07-15'};
const corrected=reconcile(swapped,tax.evidence);
assert.equal(corrected.status,'publication_observed_chamber_disagreement');
assert.equal(corrected.dateSwapObserved,true);
assert.equal(corrected.discrepancies.length,2);
assert.equal(corrected.chamberReported.actDate,'2026-07-29');
assert.equal(corrected.publication.actDate,'2026-07-15');
assert.equal(reconcile({...tax.dossier,reference:'56K0146',outcome:'rejected'},tax.evidence).publication,null);
assert.equal(reconcile(tax.dossier,null).status,'unverified');
for (const change of [
  e=>e.article.chamberReferences=[],
  e=>e.article.chamberReferences.push('56 1378'),
  e=>e.article.heading='15 JULI 2026. - Wet tot hervorming van een ander onderwerp',
  e=>e.summary.heading='Belgisch Staatsblad van 30 februari 2026',
  e=>e.summary.edition=2,
  e=>e.summary.numac='2026003986',
  e=>e.summary.articleUrl=e.summary.articleUrl.replace('2026005724','2026003986'),
  e=>e.article.url=e.article.url.replace('www.ejustice.just.fgov.be','unofficial.example'),
  e=>e.article.url+='&numac_search=2026005724',
  e=>e.observedOn='2026-07-28',
  e=>e.summary.entry=e.summary.entry.replace('40196','0'),
]) {
  const e=structuredClone(tax.evidence); change(e);
  assert.equal(reconcile(tax.dossier,e).publication,null);
}
assert.equal(reconcile({...tax.dossier,outcome:'rejected'},tax.evidence).discrepancies[0].field,'outcome');
console.log('Gazette reconciliation: 3 reviewed source controls, swapped dates and 11 negative controls passed');

const normalized = {
  id:'be:chamber:dossier:56:1243', nativeReference:'56K1243',
  sourceDossierId:'036053', jurisdiction:'be-federal',
  publicationEvidence:{lawDate:{raw:'20260729',date:'2026-07-29'},
    gazetteDate:{raw:'20260715',date:'2026-07-15'},gazetteNumber:'167'},
  proceduralEvidence:{chamberStatus:'adopted_by_chamber',publicationFields:'chronology_inconsistent'}
};
const before=structuredClone(normalized);
const bridged=bridge(normalized,tax.evidence);
assert.equal(bridged.publication.numac,'2026005724');
assert.equal(bridged.dateSwapObserved,true);
assert.equal(bridged.chamberSourceDossierId,'036053');
assert.equal(bridged.chamberReportedRaw.gazetteNumber,'167');
assert.equal(bridged.chamberPublicationFields,'chronology_inconsistent');
assert.deepEqual(normalized,before);
assert.equal(bridge({...normalized,id:'be:chamber:dossier:56:1240'},tax.evidence).publication,null);
assert.equal(bridge({...normalized,jurisdiction:'be-wallonia'},tax.evidence).publication,null);
assert.equal(bridge({...normalized,sourceDossierId:null},tax.evidence).publication,null);
const unknown=structuredClone(normalized);
unknown.proceduralEvidence.chamberStatus='unclassified';
unknown.publicationEvidence.lawDate={date:'2026-07-29',raw:'20260715'};
unknown.publicationEvidence.gazetteDate={date:null,raw:'00000000'};
const independent=bridge(unknown,tax.evidence);
assert.equal(independent.status,'publication_observed');
assert.equal(independent.chamberReported.actDate,null);
assert.equal(independent.chamberReported.publicationDate,null);
assert.equal(independent.chamberReportedRaw.actDate,'20260715');
assert.equal(independent.chamberReportedRaw.publicationDate,'00000000');
assert.equal(independent.chamberSourceStatus,'unclassified');
assert.equal(independent.discrepancies.length,0);
assert.equal(reconcile({...tax.dossier,outcome:'unclassified'},tax.evidence).status,'publication_observed');
assert.equal(bridge({...normalized,proceduralEvidence:{chamberStatus:'rejected_by_chamber'}},tax.evidence).discrepancies.some(x=>x.field==='outcome'),true);
console.log('Normalized Chamber bridge: identity, unknown fields, raw evidence and status controls passed');

const captured={...normalized, source:{sha256:'a'.repeat(64),bytes:900,observedAt:'2026-12-11T00:00:00Z'},
  fieldEvidence:{dossierReference:{state:'present',raw:'56K1243'},
    nativeDossierId:{state:'present',raw:'036053'}},mainDocument:{number:null},titles:{}};
const audit={...tax,hashes:{summary:'b'.repeat(64),article:'c'.repeat(64)}};
const replayed=replay([captured],[audit])[0];
assert.equal(replayed.dateSwapObserved,true);
assert.equal(replayed.status,'publication_observed_chamber_disagreement');
assert.equal(replayed.chamberReported.actDate,'2026-07-29');
assert.equal(replayed.sourceHashes.chamber,'a'.repeat(64));
assert.equal(replayed.publication.numac,'2026005724');
assert.equal(replayed.legalForce,'not_established');
assert.equal(replay([], [audit])[0].reason,'dossier_not_observed');
assert.equal(replay([captured], [{...audit,hashes:{}}])[0].reason,'gazette_capture_unavailable_or_unbound');
assert.equal(replay([captured], [audit,audit]).every(x=>x.reason==='contested_gazette_identity'),true);
assert.equal(replay([{...captured,fieldEvidence:{}}], [audit])[0].reason,'uncorroborated_chamber_identity');
assert.equal(replay([captured,{...captured,nativeReference:'56K1240'}],[audit])[0].reason,'contested_chamber_identity');
assert.equal(replay([{...captured,source:null}],[audit])[0].reason,'unbound_chamber_capture');
assert.equal(replay([captured],[{...audit,evidence:{...audit.evidence,article:{...audit.evidence.article,chamberReferences:['56K1240']}}}])[0].reason,'missing_or_conflicting_chamber_reference');
console.log('Federal capture bridge: exact source identity, conflict, unavailable and immutable date controls passed');
