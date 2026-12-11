// Read-only research audit. Do not publish, deploy, or promote source data.
import { createHash } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { parseWalloonPublicationExport, SOURCE } from "../lib/walloon-publications.mjs";
import { buildPublicationIndex } from "../lib/legislative-publication-index.mjs";
import { searchWalloonPublicationMetadata } from "../lib/walloon-metadata-search.mjs";
import { auditWalloonEventCollections } from "../lib/walloon-event-links.mjs";
import { buildLegislativeQueryFacade } from "../lib/legislative-query-facade.mjs";
import { chamberDossierRelationshipClaims } from "../lib/chamber-graph-binding.mjs";
import { bindPfwbReport } from "./check-pfwb-relationship-binding.mjs";
import { bindFlemishReport,verifyFlemishBinding } from "./check-flemish-parliament-binding.mjs";
import { dossier as editorial } from "../research/legislation/company-car-proposal.mjs";
import { auditFederatedEdition } from "./check-federated-legislative-edition.mjs";
import { parseDelimitedText } from "../public/tabular-records-v1.mjs";

const maxBytes=20*1024*1024;
const metadataUrl="https://www.odwb.be/api/explore/v2.1/catalog/datasets/pw_publicationsdetail";
const countUrl=metadataUrl+"/records?limit=1";
const hash=bytes=>createHash("sha256").update(bytes).digest("hex");
const increment=(counts,key)=>counts.set(key,(counts.get(key)||0)+1);
const sorted=counts=>Object.fromEntries([...counts].sort(([a],[b])=>a<b?-1:a>b?1:0));

// A matching row count alone cannot identify a stable source edition.
// Compare only bounded, explicitly captured publisher declarations. Null values
// are missing evidence, not proof that the publisher's content is unchanged.
export function comparePublisherMetadata(before,after) {
  if(!before||!after)return {status:"unverified",changedFields:[]};
  const keys=["datasetId","dataProcessed","metadataProcessed","modified","license","licenseUrl","attributions","publisher","sourceDataset","sourceDomain","recordsCount","modifiedOnDataChange","modifiedOnMetadataChange"];
  const changedFields=keys.filter(key=>JSON.stringify(before[key]??null)!==JSON.stringify(after[key]??null));
  return {status:changedFields.length?"changed":before.dataProcessed&&after.dataProcessed?"matched_declarations":"unverified",changedFields};
}

// Reviewed, source-metadata smoke cases from the six unclipped live sample rows
// (2026-12-10). Fixed dates and kinds make the expected native IDs inspectable.
// Equality with the French query measures translation fidelity, not recall.
function multilingualProbes(index) {
  const cases=[
    {nativeId:"53663",kind:"budget_document",date:"2026-12-04",
      fr:"budget général des dépenses 2027",nl:"algemene uitgavenbegroting 2027",en:"general expenditure budget 2027"},
    {nativeId:"53660",kind:"questions_answers_bulletin",date:"2026-12-07",
      fr:"questions et réponses",nl:"vragen en antwoorden",en:"questions and answers"},
    {nativeId:"53584",kind:"agenda",date:"2026-12-11",
      fr:"aménagement du territoire pouvoirs locaux",nl:"ruimtelijke ordening lokale besturen",en:"spatial planning local authorities"}
  ];
  const results=cases.flatMap(({nativeId,kind,date,fr,...queries})=>{
    const filters={kind,from:date,to:date,limit:50};
    const baseline=searchWalloonPublicationMetadata(index,{...filters,query:fr});
    const ids=baseline.results.map(r=>r.id);
    return Object.entries(queries).map(([queryLanguage,query])=>{
      const hit=searchWalloonPublicationMetadata(index,{...filters,query,queryLanguage});
      const resultIds=hit.results.map(r=>r.id);
      return {queryLanguage,query,kind,sourceDate:date,expectedNativeId:nativeId,
        literalTotal:hit.queryEvidence.literalTotal,total:hit.total,
        equivalentToFrench:hit.total===baseline.total&&JSON.stringify(resultIds)===JSON.stringify(ids),
        targetReturned:hit.results.some(r=>r.nativeId===nativeId),executedQuery:hit.queryEvidence.executedQuery};
    });
  });
  const negative=searchWalloonPublicationMetadata(index,{query:"general expenditure budget zyxnonexistent",queryLanguage:"en"});
  return {cases:results,negativeTotal:negative.total};
}

// Feed the existing reconciliation pass into the graph, never a second source
// capture or an unbounded log of raw rows. Audit observations are not reviewed editions.
function graphObservation({recordedAt},eventCollections,detailSha256){
  if(typeof recordedAt!=="string"||!Number.isFinite(Date.parse(recordedAt))||new Date(recordedAt).toISOString()!==recordedAt)
    throw Error("Invalid graph observation timestamp");
  const reports=[], scopes=new Map(), required=["pw_agenda","pw_publications"];
  const observationId="walloon-audit:"+hash(JSON.stringify([recordedAt,detailSha256,eventCollections.map(s=>[s.sourceCollection,s.rawSha256??null]).sort()]));
  for(const source of eventCollections){
    if(!required.includes(source.sourceCollection)||scopes.has(source.sourceCollection))throw Error("Invalid graph source scope");
    if(source.status==="observed"&&(!/^[a-f0-9]{64}$/.test(source.rawSha256??"")||
      source.sourceUrl!=="https://www.odwb.be/explore/dataset/"+source.sourceCollection+"/download/?format=csv"))
      throw Error("Invalid graph source provenance");
    scopes.set(source.sourceCollection,source);
  }
  return {
    onReport(report,source){
      const evidence={scope:source.sourceCollection,observationId,recordedAt,sources:[
        {role:"event_export",url:source.sourceUrl,sha256:source.rawSha256,observedAt:null},
        {role:"detail_export",url:SOURCE.url,sha256:detailSha256,observedAt:null}
      ]};
      reports.push({report,evidence});
    },
    finish(eventAudit,walloon,chamberReport,pfwbReport,flemishReport){
      const binding=chamberReport?.status==="observed"?chamberDossierRelationshipClaims([{reference:chamberReport.dossier.nativeReference,report:chamberReport}]):null;
      const pfwbBinding=pfwbReport===null?null:bindPfwbReport(pfwbReport);
      const flemishBinding=flemishReport===null?null:bindFlemishReport(flemishReport);
      const started=performance.now();
      const facade=buildLegislativeQueryFacade({walloon,chamber:binding?[chamberReport.dossier]:null,editorial:binding?[editorial]:[],relationshipReports:{walloon:reports,pfwb:pfwbBinding?.pfwb??[],reviewedClaims:[...(binding?.claims??[]),...(flemishBinding?.claims??[])]}});
      const buildMs=Math.round((performance.now()-started)*1000)/1000;
      const summary=facade.graphSummary();
      const flemishReplay=flemishBinding?verifyFlemishBinding(facade,flemishBinding):null;
      if(binding){
        const result=facade.getDossierRelationships({id:chamberReport.dossier.id,direction:"out",scope:"chamber_dossier_xml"});
        if(result.status!=="observed"||result.graph.total!==binding.claims.length||result.graph.relationships.some(e=>e.observations[0].evidence.sources[0].sha256!==chamberReport.sha256))throw Error("Chamber dossier graph/provenance replay failed");
      }
      if(pfwbBinding){
        let positive=0,unresolved=0;
        for(const {event,evidence} of pfwbBinding.pfwb){
          const node={institution:"be-pfwb",kind:"event",nativeId:event.eventId};
          const result=facade.relationships({node,scope:evidence.scope,observationId:evidence.observationId,direction:"out",includeUnresolved:true,limit:100});
          if(result.total!==(event.explicitCommissionIds??[]).length||result.truncated)throw Error("PFWB graph membership replay failed");
          positive+=result.statusCounts.corroborated;unresolved+=result.statusCounts.unresolved;
          for(const edge of result.relationships){
            const reverse=facade.relationships({node:edge.to,scope:evidence.scope,observationId:evidence.observationId,direction:"in",includeUnresolved:true,limit:100});
            if(!reverse.relationships.some(e=>e.id===edge.id))throw Error("PFWB reverse graph replay failed");
          }
        }
        if(positive!==pfwbBinding.expectedPositive||unresolved!==pfwbBinding.expectedUnresolved)throw Error("PFWB graph status reconciliation failed");
      }
      const scopeStats=required.map(scope=>{
        const observed=eventAudit.collections.find(c=>c.sourceCollection===scope);
        const selected=reports.filter(e=>e.evidence.scope===scope);
        let corroboratedObservations=0;
        for(const {report} of selected){
          const expected=report.corroboratedLinks.length+report.embeddedCorroboratedLinks.length;
          const found=facade.relationships({node:{institution:"be-walloon-parliament",kind:"event",nativeId:report.eventId},direction:"out",scope,observationId,limit:1});
          if(found.total!==expected)throw Error("Scoped graph replay disagrees with event reconciliation");
          corroboratedObservations+=found.total;
        }
        if(!observed||observed.status!=="observed")return {scope,status:"unavailable",eventsReplayed:0,corroboratedObservations:0};
        const skippedOversized=observed.anomalies.oversized_event_group??0;
        if(selected.length!==observed.uniqueEvents-skippedOversized||
          corroboratedObservations!==observed.flatCorroborated+observed.embeddedOnlyCorroborated)
          throw Error("Graph collection replay count mismatch");
        const complete=observed.countCorroboration==="matched"&&observed.invalidEventRows===0&&skippedOversized===0;
        return {scope,status:complete?"replayed":"incomplete",eventsReplayed:selected.length,
          corroboratedObservations,invalidEventRows:observed.invalidEventRows,skippedOversized};
      });
      const measured=scopeStats.every(s=>s.status==="replayed")&&scopeStats.some(s=>s.corroboratedObservations>0);
      // The publisher's current edition can legitimately change. Independently
      // derive exact inbound controls from current corroborated reconciliation,
      // not from the graph being tested. Keep the historical control visible,
      // but never require an old association to be present in a new observation.
      const inboundReplay=[];
      for(const scope of required){
        const expected=new Map();
        for(const {report,evidence} of reports.filter(e=>e.evidence.scope===scope)){
          for(const link of [...report.corroboratedLinks,...report.embeddedCorroboratedLinks]){
            const links=expected.get(link.publicationId)??new Set();
            links.add(report.eventId);expected.set(link.publicationId,links);
          }
        }
        const historicalId="be:walloon-parliament:publication:53583";
        const historicalEvent="32036";
        const historicalCorroborated=expected.get(historicalId)?.has(historicalEvent)??false;
        const controls=[...expected].filter(([,events])=>events.size===1).sort(([a],[b])=>a.localeCompare(b)).slice(0,2);
        if(historicalCorroborated&&!controls.some(([id])=>id===historicalId))
          controls.push([historicalId,expected.get(historicalId)]);
        for(const [id,events] of controls){
          const publication=facade.getPublicationRelationships({id,direction:"in",scope,observationId,limit:100});
          if(publication.status!=="observed"||publication.graph.total!==events.size||
            publication.graph.truncated||publication.graph.relationships.length!==events.size||
            publication.graph.relationships.some(e=>!events.has(e.from.nativeId))||
            new Set(publication.graph.relationships.map(e=>e.from.nativeId)).size!==events.size)
            throw Error("Walloon publication-to-event scoped facade replay failed: "+scope);
        }
        if(expected.size&&!controls.length)throw Error("No bounded current inbound replay control: "+scope);
        inboundReplay.push({scope,controls:controls.length,
          historicalControl:historicalCorroborated?"corroborated_and_replayed":"not_corroborated_in_current_observation",
          historicalPublicationId:historicalId,historicalEventId:historicalEvent});
      }
      return {facade,buildMs,report:{status:measured?"measured":"incomplete",observationId,recordedAt,scopeStats,graph:summary,facadeBuildMs:buildMs,
        inboundReplay,chamberMainDocumentClaims:binding?.claims.length??null,pfwbEventCount:pfwbBinding?.pfwb.length??null,pfwbCorroborated:pfwbBinding?.expectedPositive??null,pfwbUnresolved:pfwbBinding?.expectedUnresolved??null,flemishReplay,reviewState:"audit_observation_only",coverage:"not_established"}};
    }
  };
}

// Transport integrity and row-count corroboration are not historical coverage.
// Counts must come from the same unfiltered collection, before and after export.
export function auditExport(bytes,{observedOn,publisherProcessingDate=null,countBefore=null,countAfter=null,inputScope="local_export",publisherMetadata=null,publisherMetadataAfter=null,eventCollections=[],chamberReport=null,relationshipObservation=null,pfwbReport=null,flemishReport=null}={}) {
  if(!(bytes instanceof Uint8Array)||!bytes.length||bytes.length>maxBytes)throw new RangeError("Export exceeds byte budget or is empty");
  for(const count of [countBefore,countAfter])if(count!==null&&(!Number.isSafeInteger(count)||count<0))throw new TypeError("Invalid source count");
  const csv=new TextDecoder("utf-8",{fatal:true}).decode(bytes);
  const normalized=parseWalloonPublicationExport(csv,{observedOn,publisherProcessingDate,inputScope});
  const {coverage,records,conflicts,rejected}=normalized;
  const countsMatch=countBefore!==null&&countBefore===countAfter&&countBefore===coverage.inputRows;
  const metadataComparison=comparePublisherMetadata(publisherMetadata,publisherMetadataAfter);
  if(chamberReport!==null&&(!countsMatch||metadataComparison.status!=="matched_declarations"||coverage.rejectedRows||coverage.conflictingPublications))
    throw Error("Federated source replay requires count and declaration corroboration without quarantine");
  if(relationshipObservation!==null&&(inputScope!=="publisher_export"||!countsMatch||metadataComparison.status!=="matched_declarations"||coverage.rejectedRows||coverage.conflictingPublications))
    throw Error("Relationship graph requires a count/declaration-corroborated publication export without quarantine");
  const kinds=new Map(), conflictFields=new Map(), sourceTypes=new Map(), unclassifiedLabels=new Map(), rejectedFields=new Map();
  let futureDates=0,mediaVariants=0,unresolvedMedia=0,missingDocumentUrls=0,missingTitles=0,nonIdentifyingReferences=0;
  let earliest=null,latest=null;
  for(const r of records){
    increment(kinds,r.kind);increment(sourceTypes,r.sourceType);
    if(r.kind==="unclassified_publication")increment(unclassifiedLabels,JSON.stringify([r.sourceType,r.sourceTypeLabel]));
    if(r.sourceDate<earliest||earliest===null)earliest=r.sourceDate;
    if(r.sourceDate>latest||latest===null)latest=r.sourceDate;
    if(r.dateEvidence==="future_source_date")futureDates++;
    if(r.sourceRowCount>1)mediaVariants++;
    unresolvedMedia+=r.unresolvedMediaReferenceCount;
    if(!r.documentUrl)missingDocumentUrls++;
    if(!r.title)missingTitles++;
    if(r.referenceQuality==="non_identifying")nonIdentifyingReferences++;
  }
  for(const c of conflicts){
    for(const field of Object.keys(c.fields))increment(conflictFields,field);
    if(c.reason)increment(conflictFields,c.reason);
  }
  for(const row of rejected)for(const field of row.invalidFields)increment(rejectedFields,field);
  const index=buildPublicationIndex(records);
  const referenceDiagnostics=index.referenceDiagnostics();
  let idFailures=0,referenceFailures=0,referenceReplayTruncated=0,
    scopedReferencesReplayed=0,scopedReferenceFailures=0,scopedReplayTruncated=0;
  for(const r of records){
    const byId=index.search({query:r.id});
    if(byId.match!=="exact_id"||byId.total!==1||byId.results[0]?.id!==r.id)idFailures++;
    if(r.reference){
      const byRef=index.search({query:r.reference,limit:50});
      if(!byRef.results.some(hit=>hit.id===r.id)){
        if(byRef.truncated)referenceReplayTruncated++;else referenceFailures++;
      }
      if(r.legislatureId&&r.sessionId){
        scopedReferencesReplayed++;
        const scoped=index.search({query:r.reference,jurisdiction:r.jurisdiction,
          legislatureId:r.legislatureId,sessionId:r.sessionId,limit:50});
        if(!scoped.results.some(hit=>hit.id===r.id)){
          if(scoped.truncated)scopedReplayTruncated++;else scopedReferenceFailures++;
        }
      }
    }
  }
  const searchExamples=[
    {query:"budget général",kind:"budget_document"},
    {query:"règlement d'ordre intérieur",kind:"rules_of_procedure_amendment_proposal"},
    {query:"ODJC 69 (2026-2027)"},
    {query:"budget zyxnonexistent"}
  ].map(request=>{
    const hit=index.search({...request,limit:3});
    return {request,total:hit.total,match:hit.match,firstIds:hit.results.map(r=>r.id)};
  });
  const rawSha256=hash(bytes);
  const graphReplay=relationshipObservation===null?null:graphObservation(relationshipObservation,eventCollections,rawSha256);
  const eventRelationshipAudit=auditWalloonEventCollections(eventCollections,records,
    {onReport:graphReplay?.onReport??null});
  const graphResult=graphReplay?.finish(eventRelationshipAudit,normalized,chamberReport,pfwbReport,flemishReport)??null;
  return {
    retrieval:{indexed:index.size,idFailures,referenceFailures,referenceReplayTruncated,
      scopedReferencesReplayed,scopedReferenceFailures,scopedReplayTruncated,
      ...referenceDiagnostics,searchExamples,multilingualSearch:multilingualProbes(index)},
    eventRelationshipAudit,
    ...(graphReplay===null?{}:{relationshipGraphAudit:graphResult.report}),
    ...(chamberReport===null?{}:{federatedRetrievalAudit:auditFederatedEdition(chamberReport,normalized,graphResult)}),
    source:normalized.source, rawSha256, bytes:bytes.length,
    normalizedRecordsSha256:hash(JSON.stringify(records)),
    // DateEvidence depends on observation date, not just publisher content.
    publicationContentSha256:hash(JSON.stringify(records.map(({dateEvidence,...record})=>record))),
    publisherMetadata,publisherMetadataAfter,metadataComparison,
    coverage:{...coverage, countBefore,countAfter, countCorroboration:countsMatch?"matched":"unverified_or_changed"},
    quality:{kinds:sorted(kinds),sourceTypes:sorted(sourceTypes),conflictFields:sorted(conflictFields),rejectedFields:sorted(rejectedFields),
      unclassifiedTypeLabels:[...unclassifiedLabels].sort(([a],[b])=>a<b?-1:a>b?1:0).map(([key,count])=>{const [sourceType,sourceTypeLabel]=JSON.parse(key);return {sourceType,sourceTypeLabel,count};}),futureDates,
      multiRowPublications:mediaVariants,unresolvedMediaReferences:unresolvedMedia,missingDocumentUrls,missingTitles,nonIdentifyingReferences,earliestSourceDate:earliest,latestSourceDate:latest},
    // No implicit promotion, even when counts agree: rights, scope and
    // reconciliation of conflicts still require review.
    reviewRequired:true,
    integrity:coverage.rejectedRows||coverage.conflictingPublications?"quarantine_required":metadataComparison.status==="changed"?"edition_changed_during_export":countsMatch?"count_corroborated":"coverage_unverified"
  };
}
async function boundedDownload(url,limit,fetchImpl=fetch) {
  const signal=AbortSignal.timeout(45_000);
  let current=new URL(url);
  for(let i=0;i<4;i++){
    if(current.origin!=="https://www.odwb.be"||current.username||current.password)throw Error("Unexpected source origin");
    const r=await fetchImpl(current.href,{redirect:"manual",signal,headers:{accept:"*/*"}});
    if([301,302,303,307,308].includes(r.status)){
      const location=r.headers.get("location");
      await r.body?.cancel();
      if(!location)throw Error("Source redirect missing location");
      current=new URL(location,current);continue;
    }
    if(!r.ok||r.status===206||!r.body)throw Error("Source did not return a complete successful response: "+r.status);
    const length=r.headers.get("content-length");
    if(length!==null&&Number(length)>limit)throw Error("Source response exceeds byte budget");
    const reader=r.body.getReader(), chunks=[];
    let size=0;
    try{
      while(true){
        const {done,value}=await reader.read();if(done)break;
        size+=value.byteLength;if(size>limit)throw Error("Source response exceeds byte budget");
        chunks.push(Buffer.from(value));
      }
    }finally{await reader.cancel();reader.releaseLock();}
    return Buffer.concat(chunks,size);
  }
  throw Error("Source redirect limit exceeded");
}
async function readCount(url=countUrl){
  const data=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(await boundedDownload(url,1024*1024)));
  if(!Number.isSafeInteger(data.total_count)||data.total_count<0)throw Error("Unexpected count response");
  return data.total_count;
}
// Metadata inspection is deliberately separate from actual publication or update dates.
// Only bounded, declared fields from the exact collection are retained.
async function readPublisherMetadata(){
  const data=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(await boundedDownload(metadataUrl,1024*1024)));
  if(data.dataset_id!=="pw_publicationsdetail"||!data.metas?.default||typeof data.metas.default!=="object")throw Error("Unexpected metadata response");
  const m=data.metas.default;
  const text=key=>typeof m[key]==="string"&&m[key].length<=300?m[key]:null;
  return {datasetId:data.dataset_id,fields:Object.keys(m).sort(),
    dataProcessed:text("data_processed"),metadataProcessed:text("metadata_processed"),
    modified:text("modified"),license:text("license"),licenseUrl:text("license_url"),
    attributions:text("attributions"),publisher:text("publisher"),sourceDataset:text("source_dataset"),
    sourceDomain:text("source_domain"),
    recordsCount:Number.isSafeInteger(m.records_count)&&m.records_count>=0?m.records_count:null,
    modifiedOnDataChange:typeof m.modified_updates_on_data_change==="boolean"?m.modified_updates_on_data_change:null,
    modifiedOnMetadataChange:typeof m.modified_updates_on_metadata_change==="boolean"?m.modified_updates_on_metadata_change:null};
}
// Both event datasets were whole-file profiled at ~2.6 MB; bound each at 8 MiB.
async function readEventCollection(sourceCollection){
  const sourceUrl="https://www.odwb.be/explore/dataset/"+sourceCollection+"/download/?format=csv";
  const countEndpoint="https://www.odwb.be/api/explore/v2.1/catalog/datasets/"+sourceCollection+"/records?limit=1";
  try{
    let countBefore=null,countAfter=null;
    try{countBefore=await readCount(countEndpoint);}catch{}
    const bytes=await boundedDownload(sourceUrl,8*1024*1024);
    try{countAfter=await readCount(countEndpoint);}catch{}
    const csv=new TextDecoder("utf-8",{fatal:true}).decode(bytes),rows=[];
    const required=["event_id","event_count_pub_event","event_publications","publication_pub_type","publication_pub_lien",
      sourceCollection==="pw_agenda"?"publication":"publication_pub_id"];
    const parsed=parseDelimitedText(csv.replace(/^\uFEFF/,""),{delimiter:";",sampleRows:0,inferRows:0,
      onRow:(values,headers)=>rows.push(Object.fromEntries(headers.map((h,i)=>[h,values[i]])))});
    if(parsed.malformedRows||parsed.headerSuspect||new Set(parsed.originalHeaders).size!==parsed.originalHeaders.length||
      required.some(k=>!parsed.originalHeaders.includes(k))||!parsed.rowCount||rows.length>10000)throw Error("Unusable event export");
    return {status:"observed",sourceCollection,sourceUrl,rawSha256:hash(bytes),bytes:bytes.length,countBefore,countAfter,rows};
  }catch(e){return {status:"unavailable",sourceCollection,sourceUrl,error:e.message};}
}
async function main(){
  const args=process.argv.slice(2);
  const local=args.length===2&&args[0]==="--file";
  const retain=args.length===4&&args[0]==="--retain-dir"&&args[2]==="--revision"&&/^[a-f0-9]{40}$/.test(args[3]);
  const combined=args.length===1&&args[0]==="--federated-combined";
  const federated=combined||args.length===1&&args[0]==="--federated-chamber";
  if(args.length&&!local&&!retain&&!federated)throw Error("Usage: node scripts/audit-walloon-publications.mjs [--file local.csv | --retain-dir private-directory --revision git-sha | --federated-chamber | --federated-combined]");
  let chamberReport=null,pfwbReport=null,flemishReport=null;
  if(federated){
    const chunks=[];let size=0;
    for await(const chunk of process.stdin){
      size+=chunk.length;if(size>2*1024*1024)throw Error("Chamber report exceeds byte budget");
      chunks.push(chunk);
    }
    const input=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(Buffer.concat(chunks,size)));
    if(combined){chamberReport=input.chamber;pfwbReport=input.pfwb;flemishReport=input.flemish;if(!pfwbReport||!Array.isArray(flemishReport))throw Error("Combined source report missing");}
    else chamberReport=input;
    if(chamberReport?.status!=="observed")throw Error("Chamber source unavailable for federated audit");
  }
  if(retain&&process.env.GITHUB_ACTIONS==="true")throw Error("Private retention is disabled in GitHub Actions");
  let retentionDirectory=null;
  if(retain){
    const {realpath}=await import("node:fs/promises");
    const {fileURLToPath}=await import("node:url");
    const {relative,isAbsolute,sep}=await import("node:path");
    retentionDirectory=await realpath(args[1]);
    const checkout=await realpath(fileURLToPath(new URL("../",import.meta.url)));
    const rel=relative(checkout,retentionDirectory);
    if(!rel||(!isAbsolute(rel)&&rel!==".."&&!rel.startsWith(".."+sep)))throw Error("Retention directory must be outside the repository");
  }
  const startedAt=new Date().toISOString();
  const observedOn=startedAt.slice(0,10);
  let bytes,countBefore=null,countAfter=null,publisherMetadata=null,publisherMetadataAfter=null,publisherProcessingDate=null;
  if(local){
    if((await stat(args[1])).size>maxBytes)throw Error("Local export exceeds byte budget");
    bytes=await readFile(args[1]);
  }else{
    // One count probe on each side, no paging or repeated bulk downloads.
    try{countBefore=await readCount();}catch(e){console.error("Count before unavailable:",e.message);}
    try{publisherMetadata=await readPublisherMetadata();}catch(e){console.error("Publisher metadata unavailable:",e.message);}
    bytes=await boundedDownload(SOURCE.url,maxBytes);
    try{publisherMetadataAfter=await readPublisherMetadata();}catch(e){console.error("Publisher metadata after unavailable:",e.message);}
    try{countAfter=await readCount();}catch(e){console.error("Count after unavailable:",e.message);}
  }
  const processing=comparePublisherMetadata(publisherMetadata,publisherMetadataAfter).status==="matched_declarations"?publisherMetadata.dataProcessed:null;
  if(typeof processing==="string"&&/^\d{4}-\d{2}-\d{2}(?:T|$)/.test(processing)&&
    Number.isFinite(Date.parse(processing))&&new Date(processing.slice(0,10)).toISOString().slice(0,10)===processing.slice(0,10)){
    publisherProcessingDate=processing.slice(0,10);
  }
  // Retention binds only the publication detail export. Independent event
  // editions need their own capture/manifest; never mix them into this replay.
  const eventCollections=local||retain?[]:await Promise.all(["pw_agenda","pw_publications"].map(readEventCollection));
  const completedAt=new Date().toISOString();
  const evidence={observedOn,countBefore,countAfter,publisherMetadata,publisherMetadataAfter,publisherProcessingDate,inputScope:local?"local_export":"publisher_export"};
  const report=auditExport(bytes,{...evidence,eventCollections,chamberReport,
    relationshipObservation:federated?{recordedAt:completedAt}:null,pfwbReport,flemishReport});
  if(retain){
    const {retainWalloonEdition}=await import("./legislative-edition-store.mjs");
    const retained=await retainWalloonEdition(retentionDirectory,bytes,{startedAt,completedAt,evidence,normalizerRevision:args[3]});
    console.log(JSON.stringify({...report,retained},null,2));
  }else {
    console.log(JSON.stringify(report,null,2));
    if(federated&&report.relationshipGraphAudit.status!=="measured"){
      console.error("Relationship graph source replay incomplete");process.exitCode=1;
    }
  }
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  main().catch(e=>{console.error("Walloon publication audit failed:",e.message);process.exitCode=1;});
}
