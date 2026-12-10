// Internal end-to-end gate over the supplied, normalized source editions.
// Source capture remains owned by the existing bounded audit adapters.
import { buildFederatedLegislativeSearch } from "../lib/legislative-federated-search.mjs";
import { dossier as editorial } from "../research/legislation/company-car-proposal.mjs";

const requireCheck=(ok,label)=>{if(!ok)throw new Error("Federated edition gate: "+label);};
const dossierId="be:chamber:dossier:56:1580";
const publicationId="be:walloon-parliament:publication:53663";

export function auditFederatedEdition(chamberReport,walloon){
  requireCheck(chamberReport?.status==="observed"&&
    typeof chamberReport.sha256==="string"&&/^[a-f0-9]{64}$/.test(chamberReport.sha256)&&
    chamberReport.dossier?.id===dossierId,"observed Chamber identity and digest");
  requireCheck(walloon?.coverage?.publicationCount===walloon?.records?.length&&
    walloon.coverage.sourceCoverage==="not_established"&&walloon.records.length>0&&
    !walloon.conflicts?.length&&!walloon.rejected?.length,"non-quarantined Walloon edition");
  const engine=buildFederatedLegislativeSearch({chamber:[chamberReport.dossier],walloon,editorial:[editorial]});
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
  const exact=group(publicationId,"de","walloon");
  requireCheck(exact.match==="exact_id"&&exact.total===1&&exact.results[0]?.record.id===publicationId&&
    exact.results[0].record.legalForce==="not_established","Walloon canonical identity and status");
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
  return {status:"passed",chamberSha256:chamberReport.sha256,chamberSuppliedCount:1,
    walloonPublicationCount:walloon.records.length,walloonInputScope:walloon.coverage.inputScope,
    sourceCoverage:"supplied_metadata_only",historicalCoverage:"not_established",
    checks,negativeAndBoundaryControls:5};
}
