// Proposed additive MCP interface. Inactive: no registry import, no tool
// declaration in the public contract, no authorization inferred from private review.
import {executeLegislativeRequest} from "./legislative-runtime.mjs";
export const proposedLegislativeSearch=Object.freeze({
  name:"legislative_search",
  description:"Find parliamentary publication metadata by topic or exact native identity in reviewed source editions. Not legal advice, current law or full-text search.",
  inputSchema:{type:"object",additionalProperties:false,required:["query","queryLanguage"],properties:{
    query:{type:"string",minLength:1,maxLength:300},queryLanguage:{type:"string",enum:["nl","fr","en","de"]},
    limit:{type:"integer",minimum:1,maximum:20,default:10}
  }}
});
function project(record){
  // Exclude authors, media, linked PDF content, raw rows, review identities
  // and internal committee IDs. Preserve publisher-native dates and identity.
  const {id,title,reference,kind,sourceDate,language,documentUrl,referenceQuality,dateEvidence}=record;
  return {id,title,reference,kind,sourceDate,language,documentUrl,referenceQuality,dateEvidence,legalForce:"not_established"};
}
// INTERNAL PREVIEW ONLY. No release-ready claim or live registration.
// Private internal approval is NOT public metadata reuse permission.
export async function previewLegislativeSearch(configuration,args){
  if(!args||Object.getPrototypeOf(args)!==Object.prototype||Object.keys(args).some(k=>!["query","queryLanguage","limit"].includes(k)))
    throw TypeError("Invalid legislative search arguments");
  const response=await executeLegislativeRequest({...configuration,request:{operation:"search",params:{
    query:args.query,queryLanguage:args.queryLanguage,limitPerSource:args.limit??10}}});
  if(response.status!=="ok")return {status:response.status,publicReleaseApproved:false};
  const {activation,groups,routing,returnedCount}=response.result;
  return {status:"internal_preview",publicReleaseApproved:false,routing,returnedCount,
    coverage:"reviewed_supplied_metadata_only",historicalCoverage:"not_established",legalForce:"not_established",
    edition:activation?{id:activation.editionId,generation:activation.generation,sourceId:activation.sourceId,
      attribution:activation.attribution,declaredLicenseUrl:activation.declaredLicenseUrl}:null,
    groups:groups.map(g=>({source:g.source,status:g.status,coverage:g.coverage??null,
      publisherProcessingDate:g.editionSource?.publisherProcessingDate??null,
      observedOn:g.editionSource?.observedOn??null,publisher:g.editionSource?.publisher??null,
      sourceUrl:g.editionSource?.url??null,match:g.match??null,total:g.total??null,truncated:g.truncated??false,
      referenceAmbiguous:g.referenceAmbiguous??null,languageCoverage:g.languageCoverage??null,
      results:g.results.map(hit=>project(hit.record))}))};
}
