// Internal retrieval across supplied, separately evidenced metadata editions.
// Do not compare source-specific ranking scores or infer cross-source relations.
import { searchChamberDossiers } from "./chamber-dossier-search.mjs";
import { buildPublicationIndex } from "./legislative-publication-index.mjs";
import { searchWalloonPublicationMetadata } from "./walloon-metadata-search.mjs";
import { searchDossiers } from "./legislation.mjs";

const sources = ["chamber", "walloon"];
const languages = ["nl", "fr", "en", "de"];
const scope = {chamber:"be-federal",walloon:"be-wallonia"};
const explicitIdentity = q => {
  const match = /^be:([^:]+):/i.exec(q.trim());
  return match ? ({chamber:"chamber","walloon-parliament":"walloon"}[match[1].toLowerCase()] ?? "unsupported") : null;
};
const exact = mode => ["exact_dossier","exact_document","exact_id","exact_reference"].includes(mode);

export function buildFederatedLegislativeSearch({chamber=null,walloon=null,editorial=[]}={}) {
  if (chamber !== null && !Array.isArray(chamber)) throw new TypeError("Invalid Chamber edition");
  if (walloon !== null && (!Array.isArray(walloon.records) || !walloon.source ||
      walloon.coverage?.publicationCount !== walloon.records.length ||
      walloon.records.some(r=>r.jurisdiction!==scope.walloon ||
        !/^be:walloon-parliament:publication:[0-9]+$/.test(r.id))))
    throw new TypeError("Invalid Walloon edition");
  if (!Array.isArray(editorial)) throw new TypeError("Invalid editorial records");
  const dossiers = structuredClone(chamber), edition = structuredClone(walloon);
  const index = edition ? buildPublicationIndex(edition.records) : null;
  // Validate all dossier identities before exposing the engine, not just hits.
  if (dossiers) searchChamberDossiers(dossiers,"be:chamber:dossier:00:0000");
  const reviewed = new Map();
  for (const e of editorial) {
    // Editorial labels are optional and distinct from publisher titles. Join
    // only through a corroborated, observed main document, never a title.
    if (!dossiers || e?.labelType!=="editorial_search_labels" ||
        typeof e.labels?.en!=="string" || !e.labels.en.trim() ||
        !e.source?.url || e.source.url!==e.document?.url ||
        !e.document?.id || !e.document.languages?.includes("nl") ||
        !e.document.languages?.includes("fr")) throw new TypeError("Invalid editorial evidence");
    const hit=searchChamberDossiers(dossiers,e.document.id);
    if (hit.match!=="exact_document" || hit.total!==1 ||
        hit.results[0].id!==e.id || e.jurisdiction!==scope.chamber ||
        reviewed.has(e.id)) throw new Error("Uncorroborated or duplicate editorial identity");
    reviewed.set(e.id,structuredClone(e));
  }
  return {
    search({query,queryLanguage,source,limitPerSource=20}={}) {
      if(typeof query!=="string" || !query.trim() || query.length>300 ||
         !languages.includes(queryLanguage) ||
         (source!==undefined&&!sources.includes(source)) ||
         !Number.isInteger(limitPerSource)||limitPerSource<1||limitPerSource>50)
        throw new TypeError("Invalid federated query");
      const identity=explicitIdentity(query), groups=[];
      for(const name of sources) {
        if(source && name!==source) continue;
        if(identity && identity!==name) continue;
        const base={source:name,jurisdiction:scope[name],historicalCoverage:"not_established"};
        if(name==="chamber") {
          if(!dossiers){groups.push({...base,status:"unavailable",results:[]});continue;}
          const result=searchChamberDossiers(dossiers,query,{language:queryLanguage,limit:50});
          const isExact=exact(result.match);
          // An absent or malformed explicit Chamber reference must not become
          // an editorial topic. Only run editorial labels on ordinary English.
          const referenceLike=/^(?:be:|doc\s+[0-9]|[0-9]{2}k[0-9]|[0-9]{2}\s+[0-9]{4}(?:\s|\/|$))/i.test(query.trim());
          let hits=result.results.map(record=>({record,matchEvidence:{mode:result.match,languages:record.matchedLanguages??[]}}));
          if(queryLanguage==="en" && !isExact && !referenceLike) {
            hits=searchDossiers([...reviewed.values()].map(e=>({id:e.id,labels:{en:e.labels.en}})),query,{limit:50})
              .map(({id})=>{
                const record=searchChamberDossiers(dossiers,id).results[0], e=reviewed.get(id);
                return {record,matchEvidence:{mode:"reviewed_editorial_label",language:"en",label:e.labels.en,source:e.source,documentId:e.document.id}};
              });
          }
          const lowerBound=hits.length;
          // The existing Chamber lexical adapter caps at 50 before reporting
          // results. Do not invent a total if that cap was reached.
          const total=isExact?result.total:lowerBound===50?null:lowerBound;
          groups.push({...base,status:!isExact&&!referenceLike&&queryLanguage==="de"?"language_not_supported":
            !isExact&&!referenceLike&&queryLanguage==="en"&&!reviewed.size?"language_not_supported":"searched",
            coverage:"supplied_dossiers_only",suppliedCount:dossiers.length,
            ...(queryLanguage==="en"?{editorialCoverageCount:reviewed.size}:{}),
            match:isExact?result.match:hits.length?(queryLanguage==="en"?"editorial_metadata":"metadata"):"none",
            total,lowerBound,truncated:total===null||lowerBound>limitPerSource,results:hits.slice(0,limitPerSource)});
        } else {
          if(!index){groups.push({...base,status:"unavailable",results:[]});continue;}
          const literal=index.search({query,limit:limitPerSource});
          // Exact references and IDs are language-independent; German topic
          // translation is not implemented. Do not call it a zero-hit search.
          const isExact=exact(literal.match)||Object.hasOwn(literal,"referenceTotalBeforeFilters");
          if(queryLanguage==="de"&&!isExact&&!identity){
            groups.push({...base,status:"language_not_supported",coverage:edition.coverage,results:[]});continue;
          }
          const result=queryLanguage==="de"?literal:searchWalloonPublicationMetadata(index,{query,queryLanguage,limit:limitPerSource});
          groups.push({...base,status:"searched",coverage:edition.coverage,editionSource:edition.source,
            match:result.match,total:result.total,truncated:!!result.truncated,
            ...(Object.hasOwn(result,"referenceTotalBeforeFilters")?{
              referenceTotalBeforeFilters:result.referenceTotalBeforeFilters,
              referenceAmbiguous:result.referenceAmbiguous,referenceNonIdentifying:result.referenceNonIdentifying}:{}),
            results:result.results.map(record=>({record,matchEvidence:result.queryEvidence??{mode:"native_identity_or_reference"}}))});
        }
      }
      return structuredClone({query,queryLanguage,coverage:"supplied_metadata_only",
        identityScope:identity,groups,returnedCount:groups.reduce((n,g)=>n+g.results.length,0),
        // No global total or ranking; unavailable sources are not empty.
        exhaustive:false});
    }
  };
}
