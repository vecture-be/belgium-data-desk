// Research-only reconciliation of explicit publisher event/publication IDs.
// A linked document is not proof of debate, adoption, attendance or legal force.
const id=v=>typeof v==="string"&&/^\d{1,20}$/.test(v)?v:Number.isSafeInteger(v)&&v>=0?String(v):null;
const count=v=>id(v)!==null&&Number.isSafeInteger(Number(v))?Number(v):null;
const sorted=values=>[...values].sort();
function decode(value){
  if(typeof value==="string"){
    if(value.length>1024*1024)throw Error("Oversized embedded publication value");
    return JSON.parse(value);
  }
  return value;
}
function list(value){
  value=decode(value);
  if(!Array.isArray(value)||value.length>500)throw Error("Invalid embedded publication list");
  const items=new Map();
  for(const item of value){
    const key=id(item?.pub_id);
    if(!key||items.has(key))throw Error("Invalid or duplicate embedded publication ID");
    items.set(key,{sourceType:typeof item.pub_type==="string"?item.pub_type:null,documentUrl:typeof item.pub_lien==="string"?item.pub_lien:null});
  }
  return items;
}
export function reconcileWalloonEvent(eventId,rows,records,options={}){
  if(!Array.isArray(records))throw Error("Invalid detail records");
  return reconcileEvent(eventId,rows,new Map(records.map(r=>[r.nativeId,r])),options);
}
function reconcileEvent(eventId,rows,detail,{reportedTotal,sourceCollection="pw_publications",rowCountBasis="event_api_total"}={}){
  if(!id(eventId)||!Array.isArray(rows)||rows.length>100)throw Error("Invalid event input");
  if(!["pw_publications","pw_agenda"].includes(sourceCollection))throw Error("Unknown event collection");
  eventId=id(eventId);
  const flat=new Map(), anomalies=new Map(), embeddedVariants=new Set(), declaredCounts=new Set();
  const inc=k=>anomalies.set(k,(anomalies.get(k)||0)+1);
  let embedded=null;
  for(const row of rows){
    if(id(row?.event_id)!==eventId){inc("event_identity_mismatch");continue;}
    const n=count(row.event_count_pub_event);
    if(n===null)inc("invalid_declared_count");else declaredCounts.add(n);
    try{
      const items=list(row.event_publications);
      embeddedVariants.add(JSON.stringify([...items].sort(([a],[b])=>a<b?-1:a>b?1:0)));
      if(embedded===null)embedded=items;
    }catch{inc("invalid_embedded_list");}
    let pubId=id(row.publication_pub_id);
    if(sourceCollection==="pw_agenda"){
      try{
        const publication=decode(row.publication);
        pubId=id(publication?.pub_id);
        if(publication?.pub_type!==row.publication_pub_type){inc("agenda_flat_type_mismatch");continue;}
      }catch{inc("invalid_agenda_publication");continue;}
    }
    if(!pubId){inc("missing_flat_publication_id");continue;}
    const evidence={sourceType:row.publication_pub_type??null,documentUrl:row.publication_pub_lien??null};
    const old=flat.get(pubId);
    if(old&&JSON.stringify(old)!==JSON.stringify(evidence)){inc("conflicting_flat_publication");}
    else if(!old)flat.set(pubId,evidence);
  }
  const declaration=declaredCounts.size===1?[...declaredCounts][0]:null;
  if(!rows.length)inc("no_rows_observed");
  else {
    if(declaredCounts.size!==1)inc("inconsistent_declared_count");
    if(embeddedVariants.size!==1)inc("inconsistent_embedded_lists");
  }
  if(embedded&&declaration!==embedded.size)inc("embedded_count_mismatch");
  // A contradictory flat row invalidates source-list reconciliation. Missing
  // detail records are a separate coverage gap, not a contradiction.
  for(const [pubId,entry] of flat){
    const declared=embedded?.get(pubId);
    if(!declared)inc("flat_not_in_embedded_list");
    else if(declared.sourceType!==entry.sourceType||
      (declared.documentUrl&&declared.documentUrl!==entry.documentUrl))inc("flat_embedded_disagreement");
  }
  const complete=Number.isSafeInteger(reportedTotal)&&reportedTotal===rows.length;
  // Do not select one conflicting list or promote links from a partial response.
  const structural=complete&&rows.length>0&&anomalies.size===0;
  const links=[],unresolved=[];
  for(const pubId of sorted(flat.keys())){
    const entry=flat.get(pubId),record=detail.get(pubId),issues=[];
    if(!embedded?.has(pubId))issues.push("not_in_embedded_list");
    else {
      const declared=embedded.get(pubId);
      if(declared.sourceType!==entry.sourceType)issues.push("embedded_type_mismatch");
      if(declared.documentUrl&&declared.documentUrl!==entry.documentUrl)issues.push("embedded_url_mismatch");
    }
    if(!record)issues.push("detail_not_observed");
    else {
      if(record.sourceType!==entry.sourceType)issues.push("detail_type_mismatch");
      if(!entry.documentUrl||record.documentUrl!==entry.documentUrl)issues.push("detail_url_mismatch");
    }
    if(!structural)issues.push("event_evidence_unverified");
    if(issues.length){for(const issue of issues)inc(issue);unresolved.push({nativePublicationId:pubId,issues});}
    else links.push({eventId:"be:walloon-parliament:event:"+eventId,publicationId:record.id,relation:"publisher_lists_document_for_event"});
  }
  const embeddedOnly=embedded?sorted([...embedded.keys()].filter(k=>!flat.has(k))):[];
  // Embedded-only IDs are independently observed links in the source list,
  // but not flat-row corroborated. Report their detail coverage separately.
  const embeddedOnlyEvidence=embeddedOnly.map(nativePublicationId=>{
    const item=embedded.get(nativePublicationId),record=detail.get(nativePublicationId);
    return {nativePublicationId,detailEvidence:!record?"not_observed":record.sourceType!==item.sourceType?"type_mismatch":
      item.documentUrl&&record.documentUrl!==item.documentUrl?"url_mismatch":item.documentUrl?"id_type_url_match":"id_type_match_no_embedded_url"};
  });
  const embeddedCorroboratedLinks=structural?embeddedOnlyEvidence.filter(e=>e.detailEvidence==="id_type_url_match")
    .map(e=>({eventId:"be:walloon-parliament:event:"+eventId,publicationId:detail.get(e.nativePublicationId).id,relation:"publisher_lists_document_for_event"})):[];
  return {eventId,sourceCollection,reportedTotal:rowCountBasis==="event_api_total"?reportedTotal??null:null,rowCountBasis,inputRows:rows.length,declaredPublicationCount:declaration,
    eventEvidence:structural?"consistent_source_list":"unverified",embeddedPublicationIds:embedded?sorted(embedded.keys()):[],
    embeddedPublicationCount:embedded?.size??null,flatPublicationCount:flat.size,completeResponse:complete,
    corroboratedLinks:links,embeddedCorroboratedLinks,unresolved,embeddedOnly,embeddedOnlyEvidence,anomalies:Object.fromEntries([...anomalies].sort()),coverage:"not_established"};
}

// Full-collection diagnostics. Build detail lookup once and retain bounded
// aggregate evidence; never infer that unmatched IDs were deleted.
export function auditWalloonEventCollections(collections,records,{onReport=null}={}){
  if(onReport!==null&&typeof onReport!=="function")throw Error("Invalid event report consumer");
  const detail=new Map(records.map(r=>[r.nativeId,r])),reports=[],byCollection=new Map();
  for(const source of collections){
    if(source.status!=="observed"){reports.push(source);continue;}
    const {sourceCollection,rows,countBefore,countAfter}=source;
    if(!["pw_publications","pw_agenda"].includes(sourceCollection)||!Array.isArray(rows)||rows.length>10000||byCollection.has(sourceCollection))throw Error("Invalid event collection");
    const countMatched=Number.isSafeInteger(countBefore)&&countBefore===countAfter&&countBefore===rows.length;
    const groups=new Map(), anomalies=new Map(), detailEvidence=new Map();
    const inc=(map,key,n=1)=>map.set(key,(map.get(key)||0)+n);
    let invalidEventRows=0;
    for(const row of rows){
      const eventId=id(row.event_id);
      if(!eventId){invalidEventRows++;continue;}
      const group=groups.get(eventId)||[];group.push(row);groups.set(eventId,group);
    }
    const events=new Map(),linkedPublications=new Set();
    let consistentEvents=0,embeddedRelations=0,flatCorroborated=0,embeddedOnlyCorroborated=0;
    for(const eventId of sorted(groups.keys())){
      const group=groups.get(eventId);
      if(group.length>100){inc(anomalies,"oversized_event_group");continue;}
      const r=reconcileEvent(eventId,group,detail,{reportedTotal:countMatched&&!invalidEventRows?group.length:undefined,sourceCollection,rowCountBasis:"collection_count_matched_group_size"});
      events.set(eventId,r);
      if(onReport)onReport(r,{sourceCollection,sourceUrl:source.sourceUrl,rawSha256:source.rawSha256});
      if(r.eventEvidence==="consistent_source_list")consistentEvents++;
      embeddedRelations+=r.embeddedPublicationCount??0;
      flatCorroborated+=r.corroboratedLinks.length;
      embeddedOnlyCorroborated+=r.embeddedCorroboratedLinks.length;
      for(const edge of [...r.corroboratedLinks,...r.embeddedCorroboratedLinks])linkedPublications.add(edge.publicationId);
      for(const [key,n] of Object.entries(r.anomalies))inc(anomalies,key,n);
      for(const e of r.embeddedOnlyEvidence)inc(detailEvidence,e.detailEvidence);
    }
    byCollection.set(sourceCollection,events);
    const {rows:ignored,...metadata}=source;
    reports.push({...metadata,inputRows:rows.length,countCorroboration:countMatched?"matched":"unverified_or_changed",
      uniqueEvents:groups.size,invalidEventRows,consistentEvents,embeddedRelations,
      flatCorroborated,embeddedOnlyCorroborated,distinctLinkedPublications:linkedPublications.size,
      embeddedOnlyDetailEvidence:Object.fromEntries([...detailEvidence].sort()),anomalies:Object.fromEntries([...anomalies].sort()),
      examples:["32035","32036","28916"].filter(key=>events.has(key)).map(key=>events.get(key)),coverage:"not_established"});
  }
  const a=byCollection.get("pw_agenda"),b=byCollection.get("pw_publications");
  let crossCollection=null;
  if(a&&b){
    let sharedEvents=0,comparableEvents=0,equalMembership=0,differingMembership=0;
    const examples=[];
    for(const [eventId,left] of a){
      const right=b.get(eventId);if(!right)continue;
      sharedEvents++;
      if(left.eventEvidence!=="consistent_source_list"||right.eventEvidence!=="consistent_source_list")continue;
      comparableEvents++;
      const l=new Set(left.embeddedPublicationIds),r=new Set(right.embeddedPublicationIds);
      const agendaOnly=sorted([...l].filter(k=>!r.has(k))),publicationsOnly=sorted([...r].filter(k=>!l.has(k)));
      if(!agendaOnly.length&&!publicationsOnly.length)equalMembership++;
      else {differingMembership++;if(examples.length<5)examples.push({eventId,agendaOnlyCount:agendaOnly.length,publicationsOnlyCount:publicationsOnly.length});}
    }
    crossCollection={sharedEvents,comparableEvents,equalMembership,differingMembership,agendaOnlyEvents:a.size-sharedEvents,publicationsOnlyEvents:b.size-sharedEvents,examples};
  }
  return {collections:reports,crossCollection,coverage:"not_established"};
}
