// Research-only comparison of two normalized Walloon publication observations.
// This compares metadata, not PDF bytes, legal versions, publication events or removals.
export function comparePublicationEditions(before, after, {limit=50}={}) {
  const collectionId="harvest:open-data-wallonie-bruxelles:pw_publicationsdetail";
  const fields=["sourceType","sourceTypeLabel","number","reference","sourceDate","eventDate",
    "legislatureId","sessionId","title","documentUrl","committeeId"];
  const day=s=>typeof s==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s;
  const count=n=>Number.isSafeInteger(n)&&n>=0;
  const order=(a,b)=>a<b?-1:a>b?1:0;
  if(!Number.isInteger(limit)||limit<1||limit>100)throw new RangeError("Invalid change limit");
  function inspect(edition){
    // A caller-supplied normalizer revision identifies the implementation used
    // for both replays; it is not an independently verified Git attestation.
    if(!edition||typeof edition.normalizerRevision!=="string"||!/^[a-f0-9]{40}$/.test(edition.normalizerRevision))
      throw new TypeError("Expected the pinned normalization revision");
    const {source,coverage,records,conflicts,rejected}=edition.normalized??{};
    if(source?.collectionId!==collectionId||!day(source.observedOn)||
      !["sample","local_export","publisher_export"].includes(coverage?.inputScope)||
      coverage.sourceCoverage!=="not_established"||!Array.isArray(records)||!records.length||
      !Array.isArray(conflicts)||conflicts.length||!Array.isArray(rejected)||rejected.length||
      coverage.conflictingPublications!==0||coverage.rejectedRows!==0||
      coverage.publicationCount!==records.length||!count(coverage.inputRows)||coverage.acceptedRows!==coverage.inputRows)
      throw new Error("Unusable or quarantined publication edition");
    const byId=new Map();
    let rowCount=0;
    for(const r of records){
      if(!r||typeof r.nativeId!=="string"||!/^\d{1,20}$/.test(r.nativeId)||
        r.id!=="be:walloon-parliament:publication:"+r.nativeId||
        r.jurisdiction!=="be-wallonia"||r.language!=="fr"||byId.has(r.id)||
        !day(r.sourceDate)||(r.eventDate!==null&&!day(r.eventDate))||
        typeof r.sourceType!=="string"||!r.sourceType.trim()||
        fields.some(f=>!Object.hasOwn(r,f)||(r[f]!==null&&typeof r[f]!=="string"))||
        !Array.isArray(r.mediaReferences)||r.mediaReferences.some(x=>typeof x!=="string"||!x)||
        new Set(r.mediaReferences).size!==r.mediaReferences.length||
        !count(r.sourceRowCount)||r.sourceRowCount<1||
        !count(r.unresolvedMediaReferenceCount)||r.mediaReferences.length+r.unresolvedMediaReferenceCount>r.sourceRowCount)
        throw new Error("Invalid or duplicate normalized publication");
      rowCount+=r.sourceRowCount;
      byId.set(r.id,r);
    }
    if(rowCount!==coverage.inputRows)throw new Error("Normalized row accounting does not reconcile");
    return {source,coverage,byId,revision:edition.normalizerRevision};
  }
  const a=inspect(before),b=inspect(after);
  if(a.revision!==b.revision||a.coverage.inputScope!==b.coverage.inputScope)
    throw new Error("Replay both editions with the same normalizer and input scope");
  if(a.source.observedOn>b.source.observedOn)throw new RangeError("Observation order reversed");
  const totals={newlyObserved:0,noLongerObserved:0,metadataChanged:0,representationOnlyChanged:0,unchanged:0};
  const changes=[];
  function append(change){if(changes.length<limit)changes.push(change);}
  for(const id of [...new Set([...a.byId.keys(),...b.byId.keys()])].sort(order)){
    const old=a.byId.get(id),next=b.byId.get(id);
    if(!old){totals.newlyObserved++;append({id,kind:"newly_observed"});continue;}
    if(!next){totals.noLongerObserved++;append({id,kind:"no_longer_observed"});continue;}
    const changedFields=fields.filter(f=>old[f]!==next[f]);
    if(JSON.stringify([...old.mediaReferences].sort(order))!==JSON.stringify([...next.mediaReferences].sort(order)))
      changedFields.push("mediaReferences");
    const representationFields=["sourceRowCount","unresolvedMediaReferenceCount"].filter(f=>old[f]!==next[f]);
    // Do not compare derived dateEvidence, kind, legalForce or proceduralStatus.
    // These are not source events. A changed link is not a changed PDF.
    if(changedFields.length){
      totals.metadataChanged++;append({id,kind:"observed_metadata_changed",changedFields,representationFields});
    }else if(representationFields.length){
      totals.representationOnlyChanged++;append({id,kind:"representation_only_changed",representationFields});
    }else totals.unchanged++;
  }
  const totalChanges=totals.newlyObserved+totals.noLongerObserved+totals.metadataChanged+totals.representationOnlyChanged;
  return {collectionId,normalizerRevision:a.revision,inputScope:a.coverage.inputScope,
    observations:{before:a.source.observedOn,after:b.source.observedOn,
      ordering:a.source.observedOn===b.source.observedOn?"same_day_order_unverified":"ordered_by_observation_day"},
    coverage:"not_established",legalStatus:"not_established",
    beforeCount:a.byId.size,afterCount:b.byId.size,totals,totalChanges,changes,truncated:changes.length<totalChanges};
}
