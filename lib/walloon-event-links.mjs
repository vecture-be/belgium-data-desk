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
export function reconcileWalloonEvent(eventId,rows,records,{reportedTotal,sourceCollection="pw_publications"}={}){
  if(!id(eventId)||!Array.isArray(rows)||rows.length>100||!Array.isArray(records))throw Error("Invalid event input");
  if(!["pw_publications","pw_agenda"].includes(sourceCollection))throw Error("Unknown event collection");
  eventId=id(eventId);
  const detail=new Map(records.map(r=>[r.nativeId,r]));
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
  return {eventId,sourceCollection,reportedTotal:reportedTotal??null,inputRows:rows.length,declaredPublicationCount:declaration,
    embeddedPublicationCount:embedded?.size??null,flatPublicationCount:flat.size,completeResponse:complete,
    corroboratedLinks:links,unresolved,embeddedOnly,embeddedOnlyEvidence,anomalies:Object.fromEntries([...anomalies].sort()),coverage:"not_established"};
}
