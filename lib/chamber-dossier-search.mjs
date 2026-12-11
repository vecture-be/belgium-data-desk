// Research-only search over normalized Chamber XML observations. Dossier and
// document identity are separate; an unobserved document is never a topic hit.
import { searchDossiers } from "./legislation.mjs";

const raw=(d,key)=>d.fieldEvidence?.[key]?.state==="present"?d.fieldEvidence[key].raw:null;
const missing=(d,key)=>["absent","blank"].includes(d.fieldEvidence?.[key]?.state);
const text=value=>typeof value==="string"&&value.trim()?value:null;
const compare=(a,b)=>a<b?-1:a>b?1:0;

function searchRecord(d){
  const m=/^([0-9]{2})K([0-9]{4})$/.exec(d?.nativeReference??"");
  if(!m||d.id!==`be:chamber:dossier:${m[1]}:${m[2]}`||d.jurisdiction!=="be-federal"||
    !/^[0-9]{1,20}$/.test(d.sourceDossierId??"")||raw(d,"dossierReference")!==d.nativeReference||
    raw(d,"nativeDossierId")!==d.sourceDossierId)
    throw new TypeError("Uncorroborated Chamber dossier identity");
  const document=d.mainDocument?.number;
  const sequence=raw(d,"mainDocumentSequence");
  const legislature=raw(d,"mainDocumentLegislature");
  // DOCNR is the publisher's observed full document number. Never synthesize
  // /001 or another subdocument from a dossier reference or a PDF filename.
  const docMatch=typeof document==="string"&&document.startsWith(d.nativeReference)&&
    /^[0-9]{3}$/.test(document.slice(d.nativeReference.length))&&
    raw(d,"mainDocumentNumber")===document&&
    (missing(d,"mainDocumentSequence")||(typeof sequence==="string"&&/^[0-9]{1,3}$/.test(sequence)&&sequence.padStart(3,"0")===document.slice(-3)))&&
    (missing(d,"mainDocumentLegislature")||legislature===m[1]);
  return {id:d.id,jurisdiction:d.jurisdiction,nativeReference:d.nativeReference,
    sourceDossierId:d.sourceDossierId,mainDocumentNumber:docMatch?document:null,
    labels:{nl:text(d.titles?.nl),fr:text(d.titles?.fr)},
    typeLabels:{nl:text(d.mainDocument?.typeLabels?.nl),fr:text(d.mainDocument?.typeLabels?.fr)},
    source:d.source,coverage:"observed_dossier_metadata"};
}

function parseReference(query){
  const q=query.trim().toUpperCase();
  let m=/^BE:CHAMBER:(DOSSIER|DOCUMENT):([0-9]{2}):([0-9]{4})(?::([0-9]{3}))?$/.exec(q);
  if(m){
    if((m[1]==="DOCUMENT")!==!!m[4])return {invalid:true};
    return {kind:m[1]==="DOCUMENT"?"document":"dossier",value:m[2]+"K"+m[3]+(m[4]??"")};
  }
  m=/^(?:DOC\s+)?([0-9]{2})K([0-9]{4})([0-9]{3})?$/.exec(q)
    ??/^(?:DOC\s+)?([0-9]{2})\s+([0-9]{4})(?:\s*\/\s*([0-9]{3}))?$/.exec(q);
  if(m)return {kind:m[3]?"document":"dossier",value:m[1]+"K"+m[2]+(m[3]??"")};
  // A malformed explicit reference must not fall through to lexical matching.
  if(/^BE:CHAMBER:|^DOC\s+[0-9]|^[0-9]{2}K[0-9]|^[0-9]{2}\s+[0-9]{4}(?:\s|\/|$)/.test(q))return {invalid:true};
  return null;
}

export function searchChamberDossiers(dossiers,query,{language,limit=20}={}){
  if(!Array.isArray(dossiers)||typeof query!=="string"||!query.trim()||query.length>300||
    !Number.isInteger(limit)||limit<1||limit>50||
    (language!==undefined&&!["nl","fr","en","de"].includes(language)))throw new TypeError("Invalid Chamber search");
  const records=dossiers.map(searchRecord),ids=new Set();
  for(const record of records){
    if(ids.has(record.id))throw new Error("Duplicate dossier identity");
    ids.add(record.id);
  }
  const reference=parseReference(query);
  if(reference){
    if(reference.invalid)return {match:"none",results:[],coverage:"supplied_dossiers_only"};
    const hits=records.filter(r=>(reference.kind==="document"?r.mainDocumentNumber:r.nativeReference)===reference.value)
      .sort((a,b)=>compare(a.id,b.id));
    return {match:hits.length?"exact_"+reference.kind:"none",total:hits.length,
      results:hits.slice(0,limit),coverage:"supplied_dossiers_only"};
  }
  const hits=new Map();
  // Do not create a multilingual synthetic title or translate unsupported
  // language queries. Every lexical match is grounded in one source language.
  for(const lang of language?[language]:["nl","fr"]){
    const candidates=records.filter(r=>r.labels[lang]||r.typeLabels[lang])
      .map(r=>({id:r.id,labels:{[lang]:r.labels[lang]??""},keywords:[r.typeLabels[lang]??""]}));
    for(const result of searchDossiers(candidates,query,{limit:50})){
      const match=hits.get(result.id)??[];match.push(lang);hits.set(result.id,match);
    }
  }
  const matches=records.filter(r=>hits.has(r.id)).sort((a,b)=>compare(a.id,b.id));
  return {match:matches.length?"metadata":"none",results:matches.slice(0,limit).map(r=>({...r,matchedLanguages:hits.get(r.id)})),
    coverage:"supplied_dossiers_only"};
}
