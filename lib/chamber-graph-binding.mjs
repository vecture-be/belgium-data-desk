// Research-only bridge. The existing Chamber normalizer/search and graph own
// identity and edge semantics. No acquisition, persistence or legal inference.
import {searchChamberDossiers} from "./chamber-dossier-search.mjs";

export const CHAMBER_GRAPH_SCOPE="chamber_dossier_xml";
const institution="be-chamber";
const node=(kind,nativeId)=>({institution,kind,nativeId});
const fieldPaths={
  dossierReference:"/DOSSIER/SDOCNAME",
  nativeDossierId:"/DOSSIER/ID",
  mainDocumentNumber:"/DOSSIER/BICAM/MAINDOC/DOCNR",
  mainDocumentSequence:"/DOSSIER/BICAM/MAINDOC/MAIN_VOLGNR",
  mainDocumentLegislature:"/DOSSIER/BICAM/MAINDOC/LEGISL"
};

export function chamberDossierRelationshipClaims(reports){
  if(!Array.isArray(reports)||reports.length>5000)throw Error("Invalid Chamber observation batch");
  const refs=new Set(), nativeIds=new Set(), claims=[], diagnostics=[];
  for(const entry of reports){
    const reference=entry?.reference;
    if(typeof reference!=="string"||!/^\d{2}K\d{4}$/.test(reference)||refs.has(reference))
      throw Error("Invalid or duplicate requested Chamber reference");
    refs.add(reference);
    const report=entry.report;
    if(report?.status==="unavailable"){
      diagnostics.push({reference,status:"source_unavailable"});
      continue;
    }
    if(report?.status!=="observed")throw Error("Invalid Chamber observation status");
    const d=report.dossier;
    const source=d?.source;
    const prefix="https://www.dekamer.be/";
    const suffix=reference.slice(0,2)+"/"+reference+".xml";
    if(!source||![prefix+"flwb/xml/"+suffix,prefix+"doc/flwb/xml/"+suffix].includes(source.url)||
      source.url!==report.url||source.sha256!==report.sha256||!/^[a-f0-9]{64}$/.test(source.sha256??"")||
      !Number.isSafeInteger(source.bytes)||source.bytes<1||source.bytes!==report.bytes||
      typeof source.observedAt!=="string"||!Number.isFinite(Date.parse(source.observedAt)))
      throw Error("Unbound Chamber XML observation provenance");
    if(d.nativeReference!==reference)throw Error("Chamber request and dossier disagree");
    for(const [field,path] of Object.entries(fieldPaths))
      if(d.fieldEvidence?.[field]?.path!==path)throw Error("Unbound Chamber identity field");
    // Use the canonical exact-reference check rather than a second identity parser.
    const found=searchChamberDossiers([d],reference);
    if(found.match!=="exact_dossier"||found.total!==1)throw Error("Uncorroborated Chamber dossier");
    const record=found.results[0];
    if(nativeIds.has(record.sourceDossierId))throw Error("Chamber native dossier ID collision");
    nativeIds.add(record.sourceDossierId);
    if(!record.mainDocumentNumber){
      // A malformed or ambiguous number is not a document entity. Do not
      // synthesize /001, identify a PDF by filename, or guess from a title.
      const identityFields=Object.fromEntries(["mainDocumentNumber","mainDocumentSequence","mainDocumentLegislature"].map(key=>{
        const field=d.fieldEvidence[key];
        return [key,{state:field.state,raw:typeof field.raw==="string"&&/^[0-9K]{1,20}$/.test(field.raw)?field.raw:null}];
      }));
      diagnostics.push({reference,sourceDossierId:record.sourceDossierId,status:"document_identity_unestablished",identityFields});
      continue;
    }
    claims.push({
      from:node("dossier",record.sourceDossierId),
      to:node("document",record.mainDocumentNumber),
      type:"publisher_lists_document_for_dossier",
      state:"corroborated",
      basis:"publisher_dossier_maindoc_docnr",
      reason:"exact_dossier_and_explicit_main_document_number",
      evidence:{scope:CHAMBER_GRAPH_SCOPE,observationId:"chamber-xml:"+source.sha256,
        recordedAt:source.observedAt,sources:[{url:source.url,sha256:source.sha256,
          role:"dossier_xml",observedAt:source.observedAt}]}
    });
    diagnostics.push({reference,sourceDossierId:record.sourceDossierId,
      mainDocumentNumber:record.mainDocumentNumber,status:"observed_main_document"});
  }
  return {claims,diagnostics,coverage:"supplied_dossier_main_documents_only"};
}
