import assert from 'node:assert/strict';
import { reconcileGazettePublication as reconcile } from '../lib/gazette-publication-evidence.mjs';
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
