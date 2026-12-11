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
export function buildLegislativeQueryFacade({chamber=null,walloon=null,editorial=[],relationshipReports=null,codexRead=null}={}) {
  if(codexRead!==null && typeof codexRead!=="function")throw new TypeError("Invalid Codex transport");
  const dossiers=structuredClone(chamber);
  const searchEngine=buildFederatedLegislativeSearch({chamber:dossiers,walloon,editorial});
  const graph=relationshipReports===null?null:buildRelationshipIndexFromReports(relationshipReports);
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
    const dossier=dossiers.find(d=>d.id===id);
    return {...result,dossier:structuredClone(dossier),dossierCoverage:"supplied_normalized_observation_only"};
  };
  const getPublication=({id}={})=>lookup(exactId(id,/^be:walloon-parliament:publication:[0-9]+$/),"walloon","exact_id");
  const relationships=({node,...options}={})=>graph
    ?envelope({status:"observed_index",...graph.query(node,options)})
    :envelope({status:"source_unavailable",coverage:"not_established",relationships:[]});
  const traverseRelationships=({node,...options}={})=>graph
    ?envelope({status:"observed_index",...graph.traverse(node,options)})
    :envelope({status:"source_unavailable",coverage:"not_established",nodes:[],relationships:[]});
  const retrieve=async(id,dates,lang)=>{
    const native=article(id);
    language(lang);
    if(!dates.every(day))throw new TypeError("Expected ISO calendar dates");
    if(lang!=="nl")return envelope({status:"language_not_supported",articleId:id,language:lang,results:[]});
    if(codexRead===null)return envelope({status:"source_unavailable",articleId:id,language:lang,results:[]});
    const result=await retrieveCodexVersions(native,dates,{read:codexRead});
    return envelope({...result,articleId:id,language:lang,editionBinding:"publisher_list_bracket_only"});
  };
  return Object.freeze({
    search:params=>envelope(searchEngine.search(params)),
    getDossier,getPublication,relationships,traverseRelationships,
    graphSummary:()=>graph?envelope({status:"observed_index",...graph.summary()}):envelope({status:"source_unavailable"}),
    getLegalText:({articleId,asOf,language:lang}={})=>retrieve(articleId,[asOf],lang),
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
