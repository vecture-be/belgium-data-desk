import { parseDelimitedText } from "../public/tabular-records-v1.mjs";

// ODWB's publication-detail export: publication identity is pub_id, not a row.
// This adapter never infers legal force, a dossier ID, or that a meeting occurred.
export const SOURCE = Object.freeze({
  publisher: "Parlement de Wallonie",
  collectionId: "harvest:open-data-wallonie-bruxelles:pw_publicationsdetail",
  url: "https://www.odwb.be/explore/dataset/pw_publicationsdetail/download/?format=csv",
  reuseTerms: "https://www.parlement-wallonie.be/opendata/"
});
const required = ["pub_id","pub_type","pub_typecomplet","pub_numero","pub_reference","pub_datum","event_datetime","pub_id_leg","pub_id_ses","pub_titre","pub_lien","ag_id_com","pub_audiovideo"];
const fields = {
  sourceType:"pub_type", sourceTypeLabel:"pub_typecomplet", number:"pub_numero",
  reference:"pub_reference", sourceDate:"pub_datum", eventDate:"event_datetime",
  legislatureId:"pub_id_leg", sessionId:"pub_id_ses", title:"pub_titre",
  documentUrl:"pub_lien", committeeId:"ag_id_com"
};
const kinds = Object.freeze({
  ODJS:"agenda", ODJC:"agenda", QA:"current_question", CRA:"preliminary_debate_report",
  CRAC:"preliminary_debate_report", CRI:"full_debate_report", CRIC:"full_debate_report",
  BT:"proceedings_bulletin", BUDGET:"budget_document", DECRET:"draft_or_proposal",
  COCC:"audit_court_observations", DOC:"miscellaneous_document", DPR:"regional_policy_statement",
  REPERTOIRE:"legislative_reference_collection", MOTION:"motion", PARCHEMIN:"adopted_text_transmitted", RES:"resolution_proposal",
  PETITION:"petition_bulletin", RAPPORT:"parliamentary_report", QR:"questions_answers_bulletin"
});
// Additional ODWB codes were verified against the actual sourceType/sourceTypeLabel
// pairs in audit 48645871525. Unseen labels remain unclassified.
const observedKinds = new Map([
  ["ACCORD|Accord de coopération entre assemblées","interassembly_cooperation_agreement"],
  ["ARRET|Arrêt de la Cour constitutionnelle/Cour d'Arbitrage","constitutional_court_decision"],
  ["AVIS RECTIFICATIFS|Avis rectificatifs","correction_notice"],
  ["COMMU|Communiqué","communication"],
  ["COMMUBUR|Communiqué du Bureau","bureau_communication"],
  ["COMMUMI|Communiqué des missions","mission_communication"],
  ["DOCUMENTS RECTIFIES|Documents rectifiés","corrected_document"],
  ["QU|Question urgente","urgent_question"],
  ["REGLEMENT|Règlement","regulation_document"],
  ["ROI|Proposition de modification du Règlement d'ordre intérieur","rules_of_procedure_amendment_proposal"],
  ["ROI|Règlement d'ordre intérieur","rules_of_procedure_document"],
  ["RSCC|Rapports spécifiques de la Cour des comptes","audit_court_report"],
  ["SUGGESTION|Suggestion de commission délibérative","deliberative_committee_suggestion"]
]);
function day(value) {
  return typeof value==="string" && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0,10)===value;
}
function numericId(value) { return typeof value==="string" && /^\d{1,20}$/.test(value); }
function unique(values) { return [...new Set(values.filter(v=>v!==null&&v!==""))].sort(); }
// Observed non-identifying display references: missing report number or
// zero miscellaneous-document number. Preserve raw reference and native ID.
function referenceQuality(record) {
  if(!record.reference)return "missing";
  if((record.sourceType==="RAPPORT"&&/^RAPPORT\s+\([^()]+\)$/u.test(record.reference.trim()))||
     (record.sourceType==="DOC"&&/^DOC\s+0\s+\([^()]+\)$/u.test(record.reference.trim())))return "non_identifying";
  return "not_assessed_unique";
}
function sourceLink(value) {
  if (!value) return null;
  try {
    const u=new URL(value);
    return ["http:","https:"].includes(u.protocol)&&!u.username&&!u.password&&!u.port&&
      ["nautilus.parlement-wallon.be","www.parlement-wallonie.be","parlement-wallonie.be"].includes(u.hostname)
      ? value : null;
  } catch { return null; }
}
export function normalizeWalloonPublications(rows, {observedOn, publisherProcessingDate=null, inputScope="sample"}={}) {
  if (!day(observedOn) || (publisherProcessingDate!==null&&!day(publisherProcessingDate))) throw new TypeError("Invalid evidence date");
  if (!["sample","local_export","publisher_export"].includes(inputScope)||!Array.isArray(rows)) throw new TypeError("Invalid input scope or rows");
  const groups=new Map(), rejected=[], tainted=new Set();
  for (const [index,row] of rows.entries()) {
    const invalidFields=required.filter(k=>typeof row?.[k]!=="string");
    const addInvalid=(key,valid)=>{if(!valid&&!invalidFields.includes(key))invalidFields.push(key);};
    addInvalid("pub_id",numericId(row?.pub_id));
    addInvalid("pub_type",typeof row?.pub_type==="string"&&!!row.pub_type.trim());
    addInvalid("pub_datum",day(row?.pub_datum));
    addInvalid("event_datetime",row?.event_datetime===""||day(row?.event_datetime));
    for(const key of ["pub_id_leg","pub_id_ses","ag_id_com"])addInvalid(key,row?.[key]===""||numericId(row?.[key]));
    if(invalidFields.length) {
      const nativeId=numericId(row?.pub_id)?row.pub_id:null;
      if(nativeId)tainted.add(nativeId);
      rejected.push({row:index+1,nativeId,reason:"invalid_schema_or_value",invalidFields:invalidFields.sort()}); continue;
    }
    const group=groups.get(row.pub_id)||[];
    group.push(row);groups.set(row.pub_id,group);
  }
  const records=[], conflicts=[];
  for (const [id,group] of [...groups].sort(([a],[b])=>a<b?-1:a>b?1:0)) {
    const record={id:"be:walloon-parliament:publication:"+id,jurisdiction:"be-wallonia",language:"fr",nativeId:id};
    if(tainted.has(id)) {
      conflicts.push({id:record.id,reason:"invalid_row_for_same_publication",fields:{}});
      continue;
    }
    const disagreements={};
    for (const [target,key] of Object.entries(fields)) {
      const values=unique(group.map(row=>row[key].trim()?row[key]:""));
      if (values.length>1) disagreements[target]=values;
      record[target]=values.length===1?values[0]:null;
    }
    if (Object.keys(disagreements).length) {
      conflicts.push({id:record.id,fields:disagreements});
      continue; // never choose a conflicting publication's first row
    }
    record.kind=observedKinds.get(record.sourceType+"|"+record.sourceTypeLabel)??(Object.hasOwn(kinds,record.sourceType)?kinds[record.sourceType]:"unclassified_publication");
    record.metadataQuality=record.title?"title_present":"title_missing";
    record.referenceQuality=referenceQuality(record);
    record.documentUrl=sourceLink(record.documentUrl);
    record.mediaReferences=unique(group.map(r=>r.pub_audiovideo)).map(sourceLink).filter(Boolean);
    record.unresolvedMediaReferenceCount=unique(group.map(r=>r.pub_audiovideo)).filter(v=>!sourceLink(v)).length;
    record.sourceRowCount=group.length;
    record.dateEvidence=record.sourceDate>observedOn?"future_source_date":"source_date_not_future";
    record.proceduralStatus="unknown";
    record.legalForce="not_established";
    records.push(record);
  }
  return {
    source:{...SOURCE,observedOn,publisherProcessingDate,sourceLanguage:"fr",
      attribution:"Parlement de Wallonie; publisher processing date "+(publisherProcessingDate??"not supplied")+"; observed "+observedOn},
    coverage:{inputScope,sourceCoverage:"not_established",inputRows:rows.length,acceptedRows:rows.length-rejected.length,
      publicationCount:records.length,conflictingPublications:conflicts.length,rejectedRows:rejected.length},
    records,conflicts,rejected
  };
}
export function parseWalloonPublicationExport(csv, evidence) {
  if(typeof csv!=="string"||csv.length>20*1024*1024)throw new RangeError("Expected bounded UTF-8 CSV");
  const rows=[];
  const parsed=parseDelimitedText(csv.replace(/^\uFEFF/,""),{delimiter:";",sampleRows:0,inferRows:0,
    onRow:(values,headers)=>rows.push(Object.fromEntries(headers.map((h,i)=>[h,values[i]])))});
  if(parsed.malformedRows||parsed.headerSuspect||new Set(parsed.originalHeaders).size!==parsed.originalHeaders.length||
    required.some(k=>!parsed.originalHeaders.includes(k))||!parsed.rowCount) throw new Error("Unusable publication export; preserve previous edition");
  return normalizeWalloonPublications(rows,{...evidence,inputScope:evidence?.inputScope??"local_export"});
}
