// Internal end-to-end gate over the supplied, normalized source editions.
// Source capture remains owned by the existing bounded audit adapters.
import { buildLegislativeQueryFacade } from "../lib/legislative-query-facade.mjs";
import { dossier as editorial } from "../research/legislation/company-car-proposal.mjs";
import { benchmarkEvidence, cases } from "../research/legislation/retrieval/reviewed-controls.mjs";

const requireCheck=(ok,label)=>{if(!ok)throw new Error("Federated edition gate: "+label);};
const dossierId="be:chamber:dossier:56:1580";
const publicationId="be:walloon-parliament:publication:53663";

// Each query is evaluated against independently observed target IDs. This is
// known-target recall, not recall over all relevant documents. No global
// ranking, no conflation of unsupported/unavailable with negative controls.
const cutoffs=[1,5,10,50];
const quantile=(values,p)=>values.length?[...values].sort((a,b)=>a-b)[Math.ceil(values.length*p)-1]:null;
const round=n=>n===null?null:Math.round(n*1000)/1000;
const ids=g=>g.results.map(h=>h.record.id);
const metrics=rows=>{
  const scored=rows.filter(r=>r.score!==null);
  return {cases:rows.length,scored:scored.length,unscored:rows.length-scored.length,
    knownTargetRecallAt:Object.fromEntries(cutoffs.map(k=>[k,scored.length?
      round(scored.reduce((sum,r)=>sum+r.score[k],0)/scored.length):null])),
    queryMs:{p50:round(quantile(rows.map(r=>r.queryMs).filter(Number.isFinite),.5)),
      p95:round(quantile(rows.map(r=>r.queryMs).filter(Number.isFinite),.95))}};
};
export function benchmarkFederatedEdition(engine,{walloonScope,controls=cases}={}){
  const results=[],equivalence=new Map(), failures=[];
  for(const c of controls){
    if(c.fullExport&&walloonScope!=="publisher_export"){
      results.push({id:c.id,source:c.source,language:c.language,kind:c.kind,status:"not_in_sample_scope",score:null});
      continue;
    }
    const request={query:c.query,queryLanguage:c.language,source:c.source};
    const started=performance.now();
    const response=engine.search({...request,limitPerSource:50});
    const queryMs=performance.now()-started;
    const g=response.groups.find(v=>v.source===c.source);
    const base={id:c.id,source:c.source,language:c.language,kind:c.kind,query:c.query,
      evidence:c.evidence,queryMs:round(queryMs),expected:c.expect};
    if(!g||g.status==="unavailable"){
      results.push({...base,status:"unavailable",score:null});
      continue;
    }
    const returned=ids(g), result={...base,status:g.status,match:g.match??null,total:g.total??null,
      returnedCount:returned.length,score:null};
    const fail=reason=>failures.push({id:c.id,reason});
    if(c.expect==="language_not_supported"){
      if(g.status!==c.expect||returned.length!==0)fail("unsupported_language_contract");
    }else if(c.expect==="searched_zero"){
      if(g.status!=="searched"||returned.length!==0||g.total!==0)fail("negative_control_contract");
    }else if(g.status!=="searched"){
      fail("expected_supported_query");
    }else {
      result.ranks=c.targets.map(id=>({id,rank:returned.includes(id)?returned.indexOf(id)+1:null}));
      result.score=Object.fromEntries(cutoffs.map(k=>[k,result.ranks.filter(r=>r.rank!==null&&r.rank<=k).length/c.targets.length]));
      if(c.kind==="identity"&&(result.score[1]!==1||g.match!==c.mode))fail("exact_identity_not_first");
      if(c.mode&&returned.length&&c.kind==="topic"&&!g.results.some(hit=>hit.matchEvidence?.mode===c.mode))
        fail("missing_reviewed_match_evidence");
      if(c.kind==="ambiguity"){
        result.observedMultiplicity=c.observedMultiplicity;
        result.currentMultiplicity=g.referenceTotalBeforeFilters??null;
        result.multiplicityChanged=result.currentMultiplicity!==c.observedMultiplicity;
        if(g.match!=="exact_reference"||g.referenceAmbiguous!==true||g.referenceNonIdentifying!==true||
          !(g.referenceTotalBeforeFilters>1))fail("ambiguous_reference_not_preserved");
      }
      // Prefix integrity at an actual lower limit, not a second ranking.
      const narrow=engine.search({...request,limitPerSource:1}).groups.find(v=>v.source===c.source);
      if(!narrow||JSON.stringify(ids(narrow))!==JSON.stringify(returned.slice(0,1))||
        narrow.total!==g.total||(returned.length>1&&narrow.truncated!==true))
        fail("limit_changes_identity_or_count");
      if(c.kind==="ambiguity"&&(narrow?.referenceAmbiguous!==true||
        narrow?.referenceTotalBeforeFilters!==g.referenceTotalBeforeFilters))fail("ambiguity_lost_under_limit");
      if(c.equivalence){
        const signature=JSON.stringify([g.status,g.total,g.truncated,returned]);
        const prior=equivalence.get(c.equivalence);
        if(prior!==undefined&&prior!==signature)fail("reviewed_phrase_equivalence");
        else equivalence.set(c.equivalence,signature);
      }
    }
    results.push(result);
  }
  const strata=[...new Set(results.map(r=>r.source+":"+r.language))].sort();
  return {status:failures.length?"failed":results.some(r=>r.status==="unavailable")?"incomplete":"measured",evidence:benchmarkEvidence,
    scope:"known_targets_in_supplied_metadata_only",cutoffs,walloonScope,
    metricsBySourceLanguage:Object.fromEntries(strata.map(key=>[key,metrics(results.filter(r=>r.source+":"+r.language===key))])),
    metricsBySourceLanguageKind:Object.fromEntries([...new Set(results.map(r=>r.source+":"+r.language+":"+r.kind))].sort()
      .map(key=>[key,metrics(results.filter(r=>r.source+":"+r.language+":"+r.kind===key))])),
    boundaryCounts:{unavailable:results.filter(r=>r.status==="unavailable").length,
      outsideSample:results.filter(r=>r.status==="not_in_sample_scope").length,
      unsupported:results.filter(r=>r.status==="language_not_supported").length},
    failures,results};
}

export function auditFederatedEdition(chamberReport,walloon,existing=null){
  requireCheck(chamberReport?.status==="observed"&&
    typeof chamberReport.sha256==="string"&&/^[a-f0-9]{64}$/.test(chamberReport.sha256)&&
    chamberReport.dossier?.id===dossierId,"observed Chamber identity and digest");
  requireCheck(walloon?.coverage?.publicationCount===walloon?.records?.length&&
    walloon.coverage.sourceCoverage==="not_established"&&walloon.records.length>0&&
    !walloon.conflicts?.length&&!walloon.rejected?.length,"non-quarantined Walloon edition");
  const buildStarted=performance.now();
  const engine=existing?.facade??buildLegislativeQueryFacade({chamber:[chamberReport.dossier],walloon,editorial:[editorial]});
  const buildMs=existing?.buildMs??round(performance.now()-buildStarted);
  const ask=(query,queryLanguage,source)=>engine.search({query,queryLanguage,source,limitPerSource:50});
  const group=(q,l,s)=>ask(q,l,s).groups.find(g=>g.source===s);
  const checks=[];
  for(const [query,language,mode] of [
    ["DOC 56 1580/001","en","exact_document"],
    ["aftrekbaarheid bedrijfsvoertuigen","nl","metadata"],
    ["déductibilité véhicules société","fr","metadata"],
    ["company car tax deductibility","en","editorial_metadata"],
    ["fiscale aftrekbaarheid bedrijfswagens","nl","editorial_metadata"]]){
    const g=group(query,language,"chamber");
    requireCheck(g.status==="searched"&&g.match===mode&&g.total===1&&g.results[0]?.record.id===dossierId,
      "Chamber "+mode+" "+language);
    checks.push({source:"chamber",query,language,mode,id:dossierId});
  }
  const dossier=engine.getDossier({id:dossierId});
  requireCheck(dossier.status==="observed"&&dossier.dossier.source?.sha256===chamberReport.dossier.source?.sha256,"exact dossier and source replay");
  const exact=group(publicationId,"de","walloon");
  requireCheck(exact.match==="exact_id"&&exact.total===1&&exact.results[0]?.record.id===publicationId&&
    exact.results[0].record.legalForce==="not_established","Walloon canonical identity and status");
  requireCheck(engine.getPublication({id:publicationId}).record?.id===publicationId,"search to publication flow");
  checks.push({source:"walloon",query:publicationId,language:"de",mode:"exact_id",id:publicationId});
  const baseline=group("budget général des dépenses 2027","fr","walloon");
  const ids=g=>g.results.map(h=>h.record.id);
  requireCheck(baseline.status==="searched"&&baseline.total>0&&ids(baseline).includes(publicationId),"reviewed French topic control");
  for(const [query,language] of [["algemene uitgavenbegroting 2027","nl"],["general expenditure budget 2027","en"]]){
    const g=group(query,language,"walloon");
    requireCheck(g.status==="searched"&&g.total===baseline.total&&g.truncated===baseline.truncated&&
      JSON.stringify(ids(g))===JSON.stringify(ids(baseline))&&
      g.results[0]?.matchEvidence.mode==="reviewed_phrase_mapping","full-edition language equivalence "+language);
    checks.push({source:"walloon",query,language,mode:"reviewed_phrase_mapping",total:g.total,id:publicationId});
  }
  requireCheck(group("DOC 56 1580/002","en","chamber").total===0,"missing exact document");
  requireCheck(group("aftrekbaarheid véhicules","nl","chamber").total===0,"mixed language negative");
  requireCheck(group("general expenditure budget zyxnonexistent","en","walloon").total===0,"unrelated topic negative");
  requireCheck(group("tierwohl","de","walloon").status==="language_not_supported","unsupported language is not absence");
  const combined=ask("budget","fr");
  requireCheck(combined.groups.length===2&&combined.exhaustive===false&&!Object.hasOwn(combined,"total"),
    "independent source scopes, no false global total");
  const benchmark=benchmarkFederatedEdition(engine,{walloonScope:walloon.coverage.inputScope});
  requireCheck(benchmark.status==="measured","benchmark contract failures "+JSON.stringify(benchmark.failures));
  return {status:"passed",benchmark:{...benchmark,buildMs,editionEvidence:{
    chamberSha256:chamberReport.sha256,chamberSource:chamberReport.dossier.source??null,
    walloonSource:walloon.source,walloonCoverage:walloon.coverage,
    reviewState:"not_established_by_retrieval_benchmark"}},chamberSha256:chamberReport.sha256,chamberSuppliedCount:1,
    walloonPublicationCount:walloon.records.length,walloonInputScope:walloon.coverage.inputScope,
    sourceCoverage:"supplied_metadata_only",historicalCoverage:"not_established",
    checks,negativeAndBoundaryControls:5};
}
