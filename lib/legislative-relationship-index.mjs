// Research only. No relation implies legal force, meeting completion, or historical coverage.
export function buildLegislativeRelationshipIndex(claims) {
  const signatures = {
    publisher_lists_document_for_event: ["event","document",true],
    publisher_lists_committee_for_event: ["event","committee",true],
    publisher_lists_document_for_dossier: ["dossier","document",true],
    publisher_lists_event_for_dossier: ["dossier","event",true],
    publisher_links_dossier_to_act: ["dossier","act",false],
    publisher_lists_version_for_act: ["act","version",true],
    publisher_links_initiative_to_initiative: ["initiative","initiative",true]
  };
  const kinds = new Set(["dossier","document","event","committee","act","version","initiative"]);
  const states = new Set(["corroborated","unresolved","contradicted"]);
  const cmp=(a,b)=>a<b?-1:a>b?1:0;
  const copy=x=>JSON.parse(JSON.stringify(x));
  const requireText=(x,max=500)=>{if(typeof x!=="string"||!x.length||x.length>max||x.trim()!==x||/[\u0000-\u001f\u007f]/u.test(x))throw Error("Invalid relationship text");return x;};
  const identity=x=>{
    if(!x||!kinds.has(x.kind))throw Error("Invalid relationship entity kind");
    const institution=requireText(x.institution,100);
    if(!/^[a-z0-9][a-z0-9-]*$/.test(institution))throw Error("Invalid institution namespace");
    return {institution,kind:x.kind,nativeId:requireText(x.nativeId,200)};
  };
  const key=x=>JSON.stringify([x.institution,x.kind,x.nativeId]);
  const date=x=>{
    if(typeof x!=="string"||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,9})?(?:Z|[+-]\d\d:\d\d)$/.test(x)||!Number.isFinite(Date.parse(x)))throw Error("Invalid observation timestamp");
    const day=x.slice(0,10), parsedDay=new Date(day+"T00:00:00Z");
    if(!Number.isFinite(parsedDay.getTime())||parsedDay.toISOString().slice(0,10)!==day||Number(x.slice(11,13))>23)throw Error("Invalid observation calendar date");
    return x;
  };
  const provenance=x=>{
    if(!x||!Array.isArray(x.sources)||!x.sources.length||x.sources.length>8)throw Error("Missing relationship evidence");
    const sources=x.sources.map(s=>{
      const url=requireText(s.url,2048);
      // Source locators are opaque HTTPS evidence, never network request targets.
      if(!/^https:\/\/(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\/[^\s\\]*)?$/i.test(url))throw Error("Invalid evidence URL");
      if(typeof s.sha256!=="string"||!/^[a-f0-9]{64}$/.test(s.sha256))throw Error("Missing source digest");
      return {url,sha256:s.sha256,role:requireText(s.role,80),observedAt:s.observedAt==null?null:date(s.observedAt)};
    }).sort((a,b)=>cmp(JSON.stringify(a),JSON.stringify(b)));
    return {scope:requireText(x.scope,200),observationId:requireText(x.observationId,200),recordedAt:date(x.recordedAt),sources};
  };
  if(!Array.isArray(claims)||claims.length>200000)throw Error("Invalid or oversized relationship claims");
  const edges=new Map(), adjacent=new Map(), nodes=new Map();
  for(const claim of claims){
    const from=identity(claim?.from),to=identity(claim?.to),type=claim?.type;
    const signature=typeof type==="string"&&Object.hasOwn(signatures,type)?signatures[type]:null;
    if(!signature||from.kind!==signature[0]||to.kind!==signature[1]||(signature[2]&&from.institution!==to.institution)||key(from)===key(to))throw Error("Relationship identity/type mismatch");
    if(!states.has(claim.state))throw Error("Invalid relationship observation state");
    const reason=requireText(claim.reason,250),basis=requireText(claim.basis,100),evidence=provenance(claim.evidence);
    const id=JSON.stringify([key(from),type,key(to)]);
    if(!edges.has(id))edges.set(id,{from,to,type,observations:new Map()});
    const observation={state:claim.state,basis,reason,evidence}, group=edges.get(id).observations;
    group.set(JSON.stringify(observation),observation);
    if(group.size>128)throw Error("Relationship evidence exceeds per-edge edition budget");
    nodes.set(key(from),from);nodes.set(key(to),to);
  }
  // A missing detail is not counter-evidence. Explicit disagreement can
  // conflict with a corroborated observation; no "latest wins" inference.
  const statusOf=observations=>{
    const seen=new Set(observations.map(x=>x.state));
    return seen.has("corroborated")&&seen.has("contradicted")?"conflicting_observations":seen.has("contradicted")?"contradicted":seen.has("corroborated")?"corroborated":"unresolved";
  };
  const counts={corroborated:0,unresolved:0,contradicted:0,conflicting_observations:0};
  const scopes=new Set();let observationCount=0;
  for(const [id,edge] of [...edges].sort(([a],[b])=>cmp(a,b))){
    const observations=[...edge.observations.values()].sort((a,b)=>cmp(JSON.stringify(a),JSON.stringify(b)));
    const status=statusOf(observations);
    counts[status]++;observationCount+=observations.length;
    for(const o of observations)scopes.add(o.evidence.scope);
    edges.set(id,{id,from:edge.from,to:edge.to,type:edge.type,status,observations});
    for(const [node,direction] of [[edge.from,"out"],[edge.to,"in"]]){
      const k=key(node);if(!adjacent.has(k))adjacent.set(k,[]);
      adjacent.get(k).push({id,direction});
    }
  }
  const bound=(x,min,max)=>{if(!Number.isSafeInteger(x)||x<min||x>max)throw Error("Invalid relationship query bound");return x;};
  const selection=(scope,observationId)=>({
    scope:scope===null?null:requireText(scope,200),
    observationId:observationId===null?null:requireText(observationId,200)
  });
  const selected=(edge,filter)=>{
    if(filter.scope===null&&filter.observationId===null)return edge;
    const observations=edge.observations.filter(o=>(filter.scope===null||o.evidence.scope===filter.scope)&&(filter.observationId===null||o.evidence.observationId===filter.observationId));
    return observations.length?{...edge,status:statusOf(observations),observations}:null;
  };
  const query=(node,{direction="both",type=null,scope=null,observationId=null,includeUnresolved=false,limit=25,offset=0}={})=>{
    const k=key(identity(node)),filter=selection(scope,observationId);
    bound(limit,1,100);bound(offset,0,200000);
    if(!["in","out","both"].includes(direction)||typeof includeUnresolved!=="boolean"||(type!==null&&(typeof type!=="string"||!Object.hasOwn(signatures,type))))throw Error("Invalid relationship query");
    let total=0,nodeObservedInSelection=false;
    const relationships=[],statusCounts={corroborated:0,unresolved:0,contradicted:0,conflicting_observations:0};
    for(const entry of adjacent.get(k)||[]){
      const edge=selected(edges.get(entry.id),filter);
      if(!edge)continue;
      nodeObservedInSelection=true;
      if((direction!=="both"&&entry.direction!==direction)||(type!==null&&edge.type!==type))continue;
      statusCounts[edge.status]++;
      if(!includeUnresolved&&edge.status!=="corroborated")continue;
      if(total>=offset&&relationships.length<limit)relationships.push(copy({...edge,direction:entry.direction}));
      total++;
    }
    return {nodeObservedInIndex:nodes.has(k),nodeObservedInSelection,selection:filter,coverage:"not_established",total,statusCounts,withheld:includeUnresolved?0:statusCounts.unresolved+statusCounts.contradicted+statusCounts.conflicting_observations,offset,limit,truncated:offset+limit<total,relationships};
  };
  const traverse=(start,{depth=2,maxNodes=100,maxEdges=200,scope=null,observationId=null}={})=>{
    bound(depth,0,3);bound(maxNodes,1,500);bound(maxEdges,1,1000);
    const root=key(identity(start)),filter=selection(scope,observationId);
    const rootObserved=(adjacent.get(root)||[]).some(a=>selected(edges.get(a.id),filter)!==null);
    const visited=new Set(rootObserved?[root]:[]),seenEdges=new Set(),queue=rootObserved?[[root,0]]:[],result=[];
    let truncated=false,examined=0;
    traversal:for(let i=0;i<queue.length;i++){
      const [current,level]=queue[i];if(level>=depth)continue;
      for(const entry of adjacent.get(current)||[]){
        if(++examined>10000){truncated=true;break traversal;}
        if(seenEdges.has(entry.id))continue;
        const edge=selected(edges.get(entry.id),filter);
        if(!edge||edge.status!=="corroborated")continue;
        const next=entry.direction==="out"?key(edge.to):key(edge.from);
        if(result.length>=maxEdges||(!visited.has(next)&&visited.size>=maxNodes)){truncated=true;continue;}
        seenEdges.add(entry.id);result.push(copy(edge));
        if(!visited.has(next)){visited.add(next);queue.push([next,level+1]);}
      }
    }
    return {nodeObservedInIndex:nodes.has(root),nodeObservedInSelection:rootObserved,selection:filter,coverage:"not_established",depth,truncated,nodes:[...visited].map(k=>copy(nodes.get(k))),relationships:result};
  };
  return Object.freeze({query,traverse,summary:()=>({coverage:"not_established",nodes:nodes.size,relationships:edges.size,observations:observationCount,statusCounts:{...counts},observedScopes:[...scopes].sort(cmp)})});
}

export function walloonEventRelationshipClaims(report,evidence) {
  const native=x=>{if(typeof x!=="string"||!/^\d{1,20}$/.test(x))throw Error("Invalid Walloon native identity");return x;};
  if(!report||!["pw_agenda","pw_publications"].includes(report.sourceCollection)||evidence?.scope!==report.sourceCollection||!Array.isArray(evidence.sources))throw Error("Walloon evidence scope mismatch");
  const source=(role,collection)=>{
    const matches=evidence.sources.filter(s=>s.role===role);
    return matches.length===1&&matches[0].url==="https://www.odwb.be/explore/dataset/"+collection+"/download/?format=csv";
  };
  if(!source("event_export",report.sourceCollection)||!source("detail_export","pw_publicationsdetail"))throw Error("Walloon evidence source mismatch");
  const institution="be-walloon-parliament",from={institution,kind:"event",nativeId:native(report.eventId)},type="publisher_lists_document_for_event";
  const claims=[],confirmed=new Set();
  const add=(id,state,basis,reason)=>claims.push({from,to:{institution,kind:"document",nativeId:native(id)},type,state,basis,reason,evidence});
  if(!Array.isArray(report.embeddedPublicationIds)||report.embeddedPublicationIds.length>500)throw Error("Invalid Walloon membership identities");
  const members=new Set(report.embeddedPublicationIds.map(native));
  const valid=report.completeResponse===true&&report.eventEvidence==="consistent_source_list"&&members.size===report.embeddedPublicationIds.length&&members.size===report.embeddedPublicationCount&&members.size===report.declaredPublicationCount;
  for(const [field,basis] of [["corroboratedLinks","flat_embedded_detail"],["embeddedCorroboratedLinks","embedded_detail"]]){
    if(!Array.isArray(report[field])||report[field].length>500)throw Error("Invalid Walloon reconciliation output");
    for(const link of report[field]){
      const prefix="be:walloon-parliament:publication:";
      if(link.eventId!=="be:walloon-parliament:event:"+report.eventId||link.relation!==type||typeof link.publicationId!=="string"||!link.publicationId.startsWith(prefix))throw Error("Walloon relationship identity mismatch");
      const id=native(link.publicationId.slice(prefix.length));
      if(!valid||!members.has(id))throw Error("Unverified Walloon positive relationship");
      confirmed.add(id);add(id,"corroborated",basis,"publisher_id_type_url_match");
    }
  }
  const disagreements=new Set(["embedded_type_mismatch","embedded_url_mismatch","detail_type_mismatch","detail_url_mismatch","type_mismatch","url_mismatch","not_in_embedded_list"]);
  for(const [field,basis] of [["unresolved","flat_observation"],["embeddedOnlyEvidence","embedded_observation"]]){
    if(!Array.isArray(report[field])||report[field].length>500)throw Error("Invalid Walloon unresolved output");
    for(const entry of report[field]){
      const id=native(entry.nativePublicationId);
      const issues=field==="unresolved"?entry.issues:[entry.detailEvidence];
      if(!Array.isArray(issues)||!issues.length||issues.length>20||issues.some(i=>typeof i!=="string"))throw Error("Invalid Walloon unresolved reason");
      // Embedded-only positive links are already represented above. Missing
      // detail is not negative evidence; disagreements remain explicit.
      if(field==="embeddedOnlyEvidence"&&confirmed.has(id)&&entry.detailEvidence==="id_type_url_match")continue;
      for(const issue of issues)add(id,disagreements.has(issue)?"contradicted":"unresolved",basis,issue);
      if(!valid&&!issues.includes("event_evidence_unverified"))add(id,"unresolved",basis,"event_evidence_unverified");
    }
  }
  return claims;
}

export function pfwbCommitteeRelationshipClaims(event,detailControl,evidence) {
  const native=x=>{if(typeof x!=="string"||!/^\d{1,20}$/.test(x))throw Error("Invalid PFWB native identity");return x;};
  if(!event||evidence?.scope!=="pfwb_committee_event_controls"||!Array.isArray(evidence.sources))throw Error("PFWB evidence scope mismatch");
  const lists=evidence.sources.filter(x=>x.role==="filtered_event_list");
  const prefix="https://back.pfwb.be/opendata/event/list?";
  if(lists.length!==1||typeof lists[0].url!=="string"||!lists[0].url.startsWith(prefix))throw Error("PFWB list evidence source mismatch");
  const committeeParameters=lists[0].url.slice(prefix.length).split("&").filter(x=>x.startsWith("commissionId="));
  if(committeeParameters.length!==1)throw Error("PFWB committee filter scope missing");
  const requestedCommittee=native(committeeParameters[0].slice("commissionId=".length));
  const id=native(event.eventId);
  if(event.eventSourceId!=="pfwb:event:"+id)throw Error("PFWB event identity mismatch");
  if(event.commissionField!=="declared")return [];
  if(!Array.isArray(event.explicitCommissionIds)||event.explicitCommissionIds.length>100||!Array.isArray(event.explicitCommissionSourceIds)||event.explicitCommissionSourceIds.length!==event.explicitCommissionIds.length)throw Error("Invalid PFWB committee evidence");
  const institution="be-pfwb",from={institution,kind:"event",nativeId:id};
  if(new Set(event.explicitCommissionIds).size!==event.explicitCommissionIds.length)throw Error("Duplicate PFWB committee identities");
  if(event.committeeFilter==="matched"&&!event.explicitCommissionIds.includes(requestedCommittee))throw Error("PFWB committee scope/identity mismatch");
  const details=evidence.sources.filter(x=>x.role==="event_detail");
  if(details.length>1||(details.length===1&&details[0].url!=="https://back.pfwb.be/opendata/event/"+id+"?_format=json"))throw Error("PFWB event detail evidence identity mismatch");
  if(detailControl?.identity==="matched"&&detailControl?.relations==="matched"&&details.length!==1)throw Error("Missing PFWB matched detail provenance");
  const matched=event.typeFilter==="matched"&&event.committeeFilter==="matched"&&detailControl?.identity==="matched"&&detailControl?.relations==="matched"&&details.length===1;
  // A set-level or filter disagreement does not establish which individual edge
  // is false; preserve it as unresolved rather than inventing a negative claim.
  const reason=matched?"list_detail_identity_and_relation_match":event.typeFilter==="disagrees"?"event_type_filter_disagrees":event.committeeFilter==="disagrees"?"committee_filter_disagrees":detailControl?.relations==="disagrees"?"detail_relation_set_disagrees":detailControl?.identity==="disagrees"?"detail_identity_disagrees":"detail_corroboration_not_established";
  return event.explicitCommissionIds.map((value,i)=>{
    const nativeId=native(value);
    if(event.explicitCommissionSourceIds[i]!=="pfwb:commission:"+nativeId)throw Error("PFWB committee identity mismatch");
    return {from,to:{institution,kind:"committee",nativeId},type:"publisher_lists_committee_for_event",state:matched?"corroborated":"unresolved",basis:"explicit_commission_ids",reason,evidence};
  });
}

// Compose existing normalized source outputs. Does not fetch, retain or approve editions.
export function buildRelationshipIndexFromReports({walloon=[],pfwb=[],reviewedClaims=[]}={}) {
  if(!Array.isArray(walloon)||!Array.isArray(pfwb)||!Array.isArray(reviewedClaims)||walloon.length+pfwb.length>20000||reviewedClaims.length>200000)throw Error("Invalid relationship report batch");
  const claims=[...reviewedClaims];
  const append=items=>{if(claims.length+items.length>200000)throw Error("Relationship claim budget exceeded");claims.push(...items);};
  for(const entry of walloon)append(walloonEventRelationshipClaims(entry?.report,entry?.evidence));
  for(const entry of pfwb)append(pfwbCommitteeRelationshipClaims(entry?.event,entry?.detailControl,entry?.evidence));
  return buildLegislativeRelationshipIndex(claims);
}
