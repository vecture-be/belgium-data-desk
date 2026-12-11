// Research-only claim projection into the existing relationship graph.
// No second graph, downloader, edition activation or public tool declaration.
import {searchChamberDossiers} from './chamber-dossier-search.mjs';
import {chamberDossierRelationshipClaims} from './chamber-graph-binding.mjs';
import {reconcileCapturedGazetteRows} from './gazette-publication-evidence.mjs';

const digest=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
const time=s=>typeof s==='string'&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,9})?(?:Z|[+-]\d\d:\d\d)$/.test(s)&&Number.isFinite(Date.parse(s));
const node=(kind,nativeId,institution='be-chamber')=>({institution,kind,nativeId});
const prefix='https://www.dekamer.be/';
const membershipPath='/DOSSIER/BICAM/MAINDOC/SUBDOCS/SUBDOC';
const sourceKeys=['url','sha256','bytes','observedAt','archiveSha256','archiveMember','reviewReference','observationMethod'];

function capture(d) {
  const ref=d.nativeReference,s=d.source;
  if(!s||!digest(s.sha256)||!time(s.observedAt)||!Number.isSafeInteger(s.bytes)||s.bytes<1||s.bytes>2097152)return null;
  const legislature=ref.slice(0,2);
  if(s.observationMethod==='caller_supplied_archive_capture'){
    const member=typeof s.archiveMember==='string'?s.archiveMember.replace(/^\.\//,''):'';
    if(!/^5[0-5]$/.test(legislature)||s.url!==prefix+'FLWB/xml/FLWB_'+legislature+'_xml.tgz'||
      !digest(s.archiveSha256)||!new RegExp('^(?:[A-Za-z0-9_-]+/){0,4}'+ref+'\\.xml$').test(member)||
      typeof s.reviewReference!=='string'||! /^[A-Za-z0-9_.:/#-]{1,160}$/.test(s.reviewReference))return null;
    return {state:'unresolved',scope:'chamber_caller_archive_capture',
      observationId:'chamber-archive:'+s.archiveSha256+':'+s.sha256,
      recordedAt:s.observedAt,sources:[
        {url:s.url,sha256:s.archiveSha256,role:'archive_capture',observedAt:s.observedAt},
        {url:s.url,sha256:s.sha256,role:'archive_member_'+ref,observedAt:s.observedAt}]};
  }
  if(sourceKeys.slice(4).some(k=>Object.hasOwn(s,k))||
    ![prefix+'flwb/xml/'+legislature+'/'+ref+'.xml',prefix+'doc/flwb/xml/'+legislature+'/'+ref+'.xml'].includes(s.url))return null;
  return {state:'corroborated',scope:'chamber_dossier_xml',
    observationId:'chamber-xml:'+s.sha256,recordedAt:s.observedAt,
    sources:[{url:s.url,sha256:s.sha256,role:'dossier_xml',observedAt:s.observedAt}]};
}
function membership(d,main){
  const r=d.subdocumentMembership;
  if(!r)return {records:[],status:'membership_not_observed'};
  if(r.dossierId!==d.id||r.sourceDossierId!==d.sourceDossierId||r.nativeReference!==d.nativeReference||
    sourceKeys.some(k=>r.source?.[k]!==d.source?.[k])||
    !['present','empty'].includes(r.containerState)||!Array.isArray(r.records)||!Array.isArray(r.quarantined)||
    r.records.length+r.quarantined.length!==r.observedRows||r.observedRows>500||
    (r.containerState==='empty')!==(r.observedRows===0))
    return {records:[],status:'membership_unbound_or_incomplete'};
  const seen=new Set(),ordinals=new Set();
  for(const record of r.records){
    const number=record?.nativeDocumentNumber, e=record?.membership?.nativeNumberEvidence;
    const seq=typeof number==='string'?number.slice(-3):'';
    const raw=e?.raw;
    if(typeof number!=='string'||!number.startsWith(d.nativeReference)||number.length!==10||
      !/^\d{3}$/.test(seq)||seq==='000'||number===main||seen.has(number)||
      record.dossierId!==d.id||record.sourceDossierId!==d.sourceDossierId||
      record.documentId!==d.id.replace(':dossier:',':document:')+':'+seq||
      record.membership?.state!=='explicit_xml_membership'||record.membership.sourcePath!==membershipPath||
      !Number.isSafeInteger(record.membership.row)||record.membership.row<1||record.membership.row>r.observedRows||
      ordinals.has(record.membership.row)||e?.state!=='present'||
      !(raw===number||(typeof raw==='string'&&/^\d{1,3}$/.test(raw)&&raw.padStart(3,'0')===seq)))
      return {records:[],status:'membership_identity_conflict'};
    seen.add(number);ordinals.add(record.membership.row);
  }
  return {records:r.records,status:'membership_observed'};
}

export function federalCorpusRelationshipClaims(dossiers,gazetteRows=[],{recordedAt}={}){
  if(!Array.isArray(dossiers)||dossiers.length>6000||!time(recordedAt))throw Error('Invalid bounded federal graph replay');
  const claims=[],counts={},refs=new Map(),nativeIds=new Map(),eligible=new Map();
  const note=state=>{counts[state]=(counts[state]??0)+1;};
  for(const d of dossiers){
    const ref=d?.nativeReference,id=d?.sourceDossierId;
    if(typeof ref!=='string'||!/^\d{2}K\d{4}$/.test(ref)||refs.has(ref))throw Error('Invalid or duplicate Chamber reference');
    refs.set(ref,d);nativeIds.set(id,(nativeIds.get(id)??0)+1);
  }
  const add=claim=>{if(claims.length>=200000)throw Error('Federal relationship claim budget exceeded');claims.push(claim);};
  for(const d of dossiers){
    const ref=d.nativeReference;
    // The existing graph namespace uses native dossier ID without a
    // legislature. A cross-legislature reuse must not collapse graph nodes.
    if(nativeIds.get(d.sourceDossierId)!==1){note('graph_native_id_collision');continue;}
    let found;
    try{found=searchChamberDossiers([d],ref);}catch{note('dossier_identity_unverified');continue;}
    if(found.match!=='exact_dossier'||found.total!==1){note('dossier_identity_unverified');continue;}
    const source=capture(d);
    if(!source){note('capture_unbound');continue;}
    const {state,...evidence}=source,from=node('dossier',d.sourceDossierId);
    eligible.set(ref,{d,source,from});
    const main=found.results[0].mainDocumentNumber;
    if(!main||main.endsWith('000')){note('main_document_identity_unestablished');continue;}
    if(state==='corroborated'){
      // Reuse the canonical main-document claim projection; never reimplement it.
      const result=chamberDossierRelationshipClaims([{reference:ref,report:{status:'observed',
        dossier:d,url:d.source.url,sha256:d.source.sha256,bytes:d.source.bytes}}]);
      for(const claim of result.claims)add(claim);
    }else{
      add({from,to:node('document',main),type:'publisher_lists_document_for_dossier',
        state:'unresolved',basis:'caller_supplied_archive_maindoc',reason:'archive_publisher_authentication_not_established',evidence});
    }
    const sub=membership(d,main);
    note(sub.status);
    for(const record of sub.records)add({from,to:node('document',record.nativeDocumentNumber),
      type:'publisher_lists_document_for_dossier',state,basis:'explicit_xml_subdocument_membership',
      reason:state==='corroborated'?'explicit_source_native_subdocnr':'archive_publisher_authentication_not_established',
      evidence:{...evidence,observationId:evidence.observationId+':subdoc'}});
  }
  const gazette=reconcileCapturedGazetteRows(dossiers,gazetteRows);
  for(const result of gazette){
    if(!result.publication){note('gazette_unverified');continue;}
    const bound=eligible.get(result.reference);
    if(!bound){note('gazette_graph_identity_withheld');continue;}
    const publication=result.publication;
    // The audit JSON has only a reported observation day and claimed hashes.
    // Do not fabricate precise Gazette fetch timestamps or promote an
    // independently reviewed metadata row to authenticated source evidence.
    add({from:bound.from,to:node('act',publication.numac,'be-gazette'),
      type:'publisher_links_dossier_to_act',state:'unresolved',
      basis:'explicit_gazette_chamber_footnote',
      reason:'caller_supplied_gazette_metadata_requires_source_verification',
      evidence:{scope:'gazette_caller_audit_metadata',
        observationId:'gazette:'+result.sourceHashes.summary+':'+result.sourceHashes.article,
        recordedAt,sources:[...bound.source.sources,
          {url:publication.summaryUrl,sha256:result.sourceHashes.summary,role:'gazette_summary',observedAt:null},
          {url:publication.articleUrl,sha256:result.sourceHashes.article,role:'gazette_article',observedAt:null}]}});
    note('gazette_identity_observed_metadata_only');
  }
  return {claims,diagnostics:counts,gazette,legalForce:'not_established',historicalCoverage:'not_established'};
}
