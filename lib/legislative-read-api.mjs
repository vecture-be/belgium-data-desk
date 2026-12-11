// Private/internal only. This module is not a public MCP tool or rights grant.
// Compose the established engines; no second search, graph or version resolver.
import {buildFederatedLegislativeSearch} from "./legislative-federated-search.mjs";
import {buildRelationshipIndexFromReports} from "./legislative-relationship-index.mjs";
import {retrieveCodexVersions} from "./codex-retrieval.mjs";
import {compareArticleVersions} from "./legislation.mjs";
import {verifyManifest} from "./legislative-edition-manifest.mjs";
import {parseWalloonPublicationExport} from "./walloon-publications.mjs";
import {readActiveWalloonEdition,replayWalloonEdition} from "../scripts/legislative-edition-store.mjs";

const clone=structuredClone;
const digest=x=>typeof x==="string"&&/^[a-f0-9]{64}$/.test(x);
const dossierId=x=>typeof x==="string"&&/^be:chamber:dossier:\d{2}:\d{4}$/.test(x);
const validDay=s=>typeof s==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s;
const unavailable=()=>({status:"unavailable",coverage:"not_established"});
function observedChamber(reports){
  if(reports===null)return {dossiers:null,evidence:unavailable()};
  if(!Array.isArray(reports)||reports.length>100000)throw TypeError("Invalid Chamber observation batch");
  const dossiers=[], observed=[];
  let unavailableCount=0;
  for(const report of reports){
    if(report?.status==="unavailable"){unavailableCount++;continue;}
    const d=report?.dossier;
    if(report?.status!=="observed"||!dossierId(d?.id)||!digest(report.sha256)||
      d.source?.sha256!==report.sha256||d.source?.url!==report.url||
      !Number.isFinite(Date.parse(d.source?.observedAt)))
      throw Error("Chamber observation evidence mismatch");
    dossiers.push(clone(d));
    observed.push({id:d.id,sha256:report.sha256,url:report.url,observedAt:d.source.observedAt});
  }
  return {dossiers:reports.length&&!dossiers.length?null:dossiers,
    evidence:{status:!dossiers.length&&unavailableCount?"unavailable":"observed",
      coverage:"supplied_dossiers_only",observedCount:dossiers.length,unavailableCount,
      observations:observed,historicalCoverage:"not_established"}};
}
function create({chamberReports=null,walloon=null,editorial=[],relationshipReports=null,codexRead=null,
  activeWalloon=null,mode}){
  if(codexRead!==null&&typeof codexRead!=="function")throw TypeError("Invalid Codex reader");
  const chamber=observedChamber(chamberReports);
  // Federation validates the exact normalized Chamber identities and Walloon
  // edition scope. The map only retrieves already-validated full dossiers.
  const federation=buildFederatedLegislativeSearch({chamber:chamber.dossiers,walloon,editorial});
  const dossiers=new Map((chamber.dossiers??[]).map(d=>[d.id,d]));
  const graph=relationshipReports===null?null:buildRelationshipIndexFromReports(relationshipReports);
  const walloonEvidence=walloon?{status:"observed",source:clone(walloon.source),coverage:clone(walloon.coverage),
    activation:activeWalloon?clone(activeWalloon):null}:unavailable();
  // No common snapshot date or cross-source completeness is implied.
  const evidence={mode,publicReleaseApproved:false,commonEdition:"not_established",
    chamber:chamber.evidence,walloon:walloonEvidence,
    relationships:graph?{status:"observed",editionBinding:"independent_observations_only",...graph.summary()}:unavailable(),
    codex:codexRead?{status:"readable_on_request",editionBinding:"per_request_list_bracket"}:unavailable()};
  const wrap=(source,result)=>({source,mode,evidence:clone(evidence[source]),...result});
  // Search already exposes per-source evidence and scope. Attach only
  // activation metadata and partial-capture counts, not the whole corpus.
  const search=request=>{
    const result=federation.search(request);
    return {...result,mode,commonEdition:"not_established",
      groups:result.groups.map(g=>g.source==="chamber"?{...g,
        observationCoverage:{observedCount:chamber.evidence.observedCount??null,
          unavailableCount:chamber.evidence.unavailableCount??null}}:
        {...g,activation:activeWalloon?clone(activeWalloon):null})};
  };
  const getDossier=({id}={})=>{
    if(!dossierId(id))throw TypeError("Expected canonical Chamber dossier ID from search");
    const dossier=dossiers.get(id);
    return {source:"chamber",mode,id,coverage:"supplied_dossiers_only",
      observationCoverage:{observedCount:chamber.evidence.observedCount??null,
        unavailableCount:chamber.evidence.unavailableCount??null},
      status:!chamber.dossiers?"unavailable":dossier?"observed":"not_found_in_supplied_dossiers",
      dossier:dossier?clone(dossier):null,legalForce:"not_established"};
  };
  const getRelationships=({node,options}={})=>graph?
    {source:"relationships",mode,status:"observed",editionBinding:"independent_observations_only",...graph.query(node,options)}:
    {source:"relationships",mode,...unavailable(),relationships:[]};
  const traverseRelationships=({node,options}={})=>graph?
    {source:"relationships",mode,status:"observed",editionBinding:"independent_observations_only",...graph.traverse(node,options)}:
    {source:"relationships",mode,...unavailable(),nodes:[],relationships:[]};
  const getLegalVersions=async({articleId,dates}={})=>{
    if(!Number.isSafeInteger(articleId)||articleId<1||!Array.isArray(dates)||
      dates.length<1||dates.length>8||!dates.every(validDay))throw TypeError("Invalid bounded legal version request");
    if(!codexRead)return wrap("codex",{articleId,...unavailable(),legalForce:"not_established",
      results:dates.map(day=>({day,status:"unavailable"}))});
    // A selected-detail failure and a changed list remain distinct. An initial
    // publisher read failure propagates from the canonical resolver (not zero hits).
    return wrap("codex",{articleId,...await retrieveCodexVersions(articleId,dates,{read:codexRead})});
  };
  const compareLegalVersions=async({articleId,before,after}={})=>{
    if(!validDay(before)||!validDay(after)||before>after)throw TypeError("Expected ordered calendar dates");
    const retrieval=await getLegalVersions({articleId,dates:[before,after]});
    const [a,b]=retrieval.results;
    if(a.status!=="retrieved"||b.status!=="retrieved")
      return {...retrieval,comparisonStatus:"indeterminate",comparison:null};
    return {...retrieval,comparisonStatus:"exact_representation_comparison",
      comparison:compareArticleVersions(a.version,b.version)};
  };
  return Object.freeze({describe:()=>clone(evidence),search,getDossier,getRelationships,
    traverseRelationships,getLegalVersions,compareLegalVersions});
}

// Only trusted internal callers can supply observations and source readers.
// No caller-supplied rights approval, arbitrary URL fetching, or retention.
export function createResearchLegislativeReadApi({chamberReports=null,walloon=null,editorial=[],
  relationshipReports=null,codexRead=null}={}){
  return create({chamberReports,walloon,editorial,relationshipReports,codexRead,mode:"unreviewed_internal_research"});
}

// Open one already activated, rights-reviewed Walloon edition. Use the store's
// verified immutable replay; pin the pointer token/generation at open time.
// Do not combine independent research observations into this reviewed view.
export async function openActiveLegislativeReadApi(directory){
  const current=await readActiveWalloonEdition(directory);
  if(!current)return create({mode:"reviewed_active_walloon_only"});
  const manifest=current.pointer.manifest;
  const replay=await replayWalloonEdition(directory,manifest.evidence.editionId,
    {normalizerRevision:manifest.evidence.normalizerRevision});
  verifyManifest(replay,manifest);
  const walloon=parseWalloonPublicationExport(new TextDecoder("utf-8",{fatal:true}).decode(replay.bytes),replay.capture.evidence);
  return create({mode:"reviewed_active_walloon_only",walloon,
    activeWalloon:{token:current.token,generation:current.pointer.generation,
      editionId:replay.editionId,activatedAt:current.pointer.activatedAt,
      evidence:manifest.evidence,review:manifest.review}});
}
