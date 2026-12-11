// Internal research API. Compose existing engines, never register MCP tools here.
import {buildFederatedLegislativeSearch} from "./legislative-federated-search.mjs";
import {buildRelationshipIndexFromReports} from "./legislative-relationship-index.mjs";
import {retrieveCodexVersions} from "./codex-retrieval.mjs";
import {compareArticleVersions} from "./legislation.mjs";

const day = value => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0,10) === value;
const scope = Object.freeze({reviewState:"not_established", historicalCoverage:"not_established",
  editionBinding:"independent_observations", legalForce:"not_established"});
const envelope = result => ({...scope,...result});
const exactId = (id, pattern) => {
  if(typeof id!=="string" || !pattern.test(id)) throw new TypeError("Expected exact canonical identity");
  return id;
};
const article = id => {
  exactId(id,/^be:flemish-codex:article:[1-9][0-9]{0,15}$/);
  const number=Number(id.split(":").at(-1));
  if(!Number.isSafeInteger(number))throw new TypeError("Invalid native article ID");
  return number;
};
const language = value => {
  if(!["nl","fr","en","de"].includes(value))throw new TypeError("Explicit supported query language required");
};

// All metadata and graph evidence are supplied by existing audited adapters.
// Graph observations and metadata editions may have different dates/scope;
// this context must not be interpreted as a transactionally activated edition.
// No default Codex transport: the caller must explicitly supply the existing
// bounded fixed-origin transport or an approved replay transport.
export function buildLegislativeQueryFacade(options={}) {
  return createFacade(options,null);
}
function createFacade({chamber=null,walloon=null,editorial=[],relationshipReports=null,codexRead=null}={},activeWalloon) {
  if(codexRead!==null && typeof codexRead!=="function")throw new TypeError("Invalid Codex transport");
  const dossiers=structuredClone(chamber);
  const resultEnvelope=result=>envelope(activeWalloon?{...result,editionBinding:"reviewed_walloon_edition_only",activation:structuredClone(activeWalloon)}:result);
  const searchEngine=buildFederatedLegislativeSearch({chamber:dossiers,walloon,editorial});
  const graph=relationshipReports===null?null:buildRelationshipIndexFromReports(relationshipReports);
  const byId=new Map((dossiers??[]).map(d=>[d.id,d]));
  const lookup=(id,source,mode)=>{
    const result=searchEngine.search({query:id,queryLanguage:"nl",source,limitPerSource:2});
    const group=result.groups[0];
    if(!group || group.status==="unavailable")return envelope({status:"source_unavailable",identity:id,coverage:group?.coverage??null});
    if(group.match!==mode || group.total!==1 || group.results.length!==1 ||
      group.results[0].record.id!==id)
      return envelope({status:group.total>1?"ambiguous":"not_found_in_supplied_metadata",identity:id,coverage:group.coverage});
    return envelope({status:"observed",identity:id,coverage:group.coverage,record:group.results[0].record,
      ...(group.editionSource?{editionSource:group.editionSource}:{})});
  };
  const getDossier=({id}={})=>{
    exactId(id,/^be:chamber:dossier:[0-9]{2}:[0-9]{4}$/);
    const result=lookup(id,"chamber","exact_dossier");
    if(result.status!=="observed")return result;
    // The existing search adapter validates identity but projects out procedure
    // and document evidence. Recover that same observed normalized dossier.
    const dossier=structuredClone(byId.get(id));
    // Personal author/mandate data require a separate privacy review.
    if(dossier.mainDocument)delete dossier.mainDocument.authors;
    return {...result,dossier,dossierCoverage:"supplied_normalized_observation_only"};
  };
  const getPublication=({id}={})=>resultEnvelope(lookup(exactId(id,/^be:walloon-parliament:publication:[0-9]+$/),"walloon","exact_id"));
  const relationships=({node,...options}={})=>graph
    ?envelope({status:"observed_index",...graph.query(node,options)})
    :envelope({status:"source_unavailable",coverage:"not_established",relationships:[]});
  const traverseRelationships=({node,...options}={})=>graph
    ?envelope({status:"observed_index",...graph.traverse(node,options)})
    :envelope({status:"source_unavailable",coverage:"not_established",nodes:[],relationships:[]});
  // A publication graph document uses the SAME observed Walloon native
  // publication ID, not a title, reference string or inferred legal act.
  // Both independent observation scopes remain visible in the response.
  const getPublicationRelationships=({id,...options}={})=>{
    const publication=getPublication({id});
    if(publication.status!=="observed")return envelope({status:publication.status,publication,graph:null});
    const nativeId=publication.record.nativeId;
    if(typeof nativeId!=="string"||id!=="be:walloon-parliament:publication:"+nativeId)
      throw new Error("Publication native identity mismatch");
    const graphNode={institution:"be-walloon-parliament",kind:"document",nativeId};
    return envelope({status:"observed",publication,graph:relationships({...options,node:graphNode})});
  };
  const getDossierRelationships=({id,...options}={})=>{
    const dossier=getDossier({id});
    if(dossier.status!=="observed")return envelope({status:dossier.status,dossier,graph:null});
    const nativeId=dossier.dossier.sourceDossierId;
    if(typeof nativeId!=="string"||!/^\d+$/.test(nativeId))throw Error("Invalid observed native dossier ID");
    return envelope({status:"observed",dossier,graph:relationships({...options,node:{institution:"be-chamber",kind:"dossier",nativeId}})});
  };
  const retrieve=async(id,dates,lang)=>{
    const native=article(id);
    language(lang);
    if(!Array.isArray(dates)||dates.length<1||dates.length>8||!dates.every(day))throw new TypeError("Expected bounded ISO calendar dates");
    if(lang!=="nl")return envelope({status:"language_not_supported",articleId:id,language:lang,results:[]});
    if(codexRead===null)return envelope({status:"source_unavailable",articleId:id,language:lang,results:[]});
    // Only classify an initial transport exception as source unavailable.
    // Malformed returned evidence remains a validation error, not absence.
    let first=true,initialUnavailable=false;
    const read=async path=>{
      const initial=first;first=false;
      try{return await codexRead(path);}
      catch(error){if(initial)initialUnavailable=true;throw error;}
    };
    let result;
    try{result=await retrieveCodexVersions(native,dates,{read});}
    catch(error){
      if(!initialUnavailable)throw error;
      return envelope({status:"source_unavailable",articleId:id,language:lang,
        results:dates.map(day=>({day,status:"source_unavailable"}))});
    }
    return envelope({...result,articleId:id,language:lang,editionBinding:"publisher_list_bracket_only"});
  };
  return Object.freeze({
    describe:()=>resultEnvelope({publicReleaseApproved:false,commonEdition:"not_established",chamber:dossiers===null?"unavailable":"supplied_dossiers_only",walloon:walloon===null?"unavailable":"supplied_publications_only",relationships:graph?"supplied_observations_only":"unavailable",codex:codexRead?"readable_on_request":"unavailable"}),
    search:params=>resultEnvelope(searchEngine.search(params)),
    getDossier,getDossierRelationships,getPublication,getPublicationRelationships,relationships,traverseRelationships,
    graphSummary:()=>graph?envelope({status:"observed_index",...graph.summary()}):envelope({status:"source_unavailable"}),
    getLegalText:({articleId,asOf,language:lang}={})=>retrieve(articleId,[asOf],lang),
    getLegalVersions:({articleId,dates,language:lang}={})=>retrieve(articleId,dates,lang),
    async compareLegalVersions({articleId,before,after,language:lang}={}){
      if(!day(before)||!day(after)||before>after)throw new TypeError("Expected ordered ISO calendar dates");
      // Both dates share ONE list bracket and deduplicated detail requests.
      // Never compare independent live snapshots or fall back to latest text.
      const result=await retrieve(articleId,[before,after],lang);
      const [a,b]=result.results;
      if(result.status!=="observed"||a?.status!=="retrieved"||b?.status!=="retrieved")
        return {...result,comparison:null,comparisonStatus:"withheld"};
      return {...result,comparison:compareArticleVersions(a.version,b.version),
        comparisonStatus:"exact_representation_only"};
    }
  });
}

// Open a previously activated, explicitly reviewed private edition. Never mix
// unrelated research observations into a reviewed view. Pin the immutable
// edition and generation at open time, including across refresh and rollback.
export async function openActiveLegislativeQueryFacade(directory){
  const {readActiveWalloonEdition,replayWalloonEdition}=await import("../scripts/legislative-edition-store.mjs");
  const {verifyManifest}=await import("./legislative-edition-manifest.mjs");
  const {parseWalloonPublicationExport}=await import("./walloon-publications.mjs");
  const current=await readActiveWalloonEdition(directory);
  if(!current)return createFacade({},null);
  const manifest=current.pointer.manifest;
  const replay=await replayWalloonEdition(directory,manifest.evidence.editionId,{normalizerRevision:manifest.evidence.normalizerRevision});
  verifyManifest(replay,manifest);
  const walloon=parseWalloonPublicationExport(new TextDecoder("utf-8",{fatal:true}).decode(replay.bytes),replay.capture.evidence);
  return createFacade({walloon},{token:current.token,generation:current.pointer.generation,editionId:replay.editionId,activatedAt:current.pointer.activatedAt,evidence:manifest.evidence,review:manifest.review});
}
