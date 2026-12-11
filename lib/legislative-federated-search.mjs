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
  const dossiers = structuredClone(chamber);
  // The publication index already owns a clone of every record. Keep only the
  // detached edition evidence here; avoid cloning the full corpus twice.
  const edition = walloon ? structuredClone({source:walloon.source,coverage:walloon.coverage}) : null;
  const index = walloon ? buildPublicationIndex(walloon.records) : null;
  // Validate all dossier identities before exposing the engine, not just hits.
  if (dossiers) searchChamberDossiers(dossiers,"be:chamber:dossier:00:0000");
  const reviewed = new Map();
  for (const e of editorial) {
    // Editorial labels are optional and distinct from publisher titles. Join
    // only through a corroborated, observed main document, never a title.
    if (!dossiers || e?.labelType!=="editorial_search_labels" ||
        !e.labels || !["nl","fr","en"].some(lang=>typeof e.labels[lang]==="string"&&e.labels[lang].trim()) ||
        !e.source?.url || e.source.url!==e.document?.url ||
        !e.document?.id || !e.document.languages?.includes("nl") ||
        !e.document.languages?.includes("fr")) throw new TypeError("Invalid editorial evidence");
    const hit=searchChamberDossiers(dossiers,e.document.id);
    if (hit.match!=="exact_document" || hit.total!==1 ||
        hit.results[0].id!==e.id || e.jurisdiction!==scope.chamber ||
        reviewed.has(e.id)) throw new Error("Uncorroborated or duplicate editorial identity");
    reviewed.set(e.id,{editorial:structuredClone(e),record:structuredClone(hit.results[0])});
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
          const hits=result.results.map(record=>({record,matchEvidence:{mode:result.match,languages:record.matchedLanguages??[]}}));
          const editorialCandidates=[...reviewed.values()].filter(({editorial:e})=>
            typeof e.labels[queryLanguage]==="string"&&e.labels[queryLanguage].trim());
          let editorialCount=0;
          // Native matches retain their ranking and original label evidence.
          // Reviewed same-language labels can recover known vocabulary misses,
          // without merging terms across official and editorial titles.
          if(!isExact&&!referenceLike&&editorialCandidates.length) {
            const byId=new Map(hits.map(hit=>[hit.record.id,hit]));
            const editorialHits=searchDossiers(editorialCandidates.map(({editorial:e})=>({
              id:e.id,labels:{[queryLanguage]:e.labels[queryLanguage]}})),query,{limit:50});
            editorialCount=editorialHits.length;
            for(const {id} of editorialHits) {
              const {record,editorial:e}=reviewed.get(id);
              const evidence={mode:"reviewed_editorial_label",language:queryLanguage,label:e.labels[queryLanguage],
                source:e.source,documentId:e.document.id};
              const prior=byId.get(id);
              if(prior)prior.additionalMatchEvidence=[evidence];
              else hits.push({record,matchEvidence:evidence});
            }
          }
          const lowerBound=hits.length;
          // Either adapter can cap its own result list; never turn that cap
          // into an exact combined count. Identity matches remain exact.
          const total=isExact?result.total:result.results.length===50||editorialCount===50?null:lowerBound;
          const unsupported=!isExact&&!referenceLike&&!["nl","fr"].includes(queryLanguage)&&!editorialCandidates.length;
          const editorialOnly=hits.length&&hits.every(hit=>hit.matchEvidence.mode==="reviewed_editorial_label");
          groups.push({...base,status:unsupported?"language_not_supported":"searched",
            coverage:"supplied_dossiers_only",suppliedCount:dossiers.length,
            editorialCoverageCount:editorialCandidates.length,
            languageCoverage:{nativeMetadataLanguages:["nl","fr"],queryLanguage,
              topicMode:["nl","fr"].includes(queryLanguage)?"native_and_optional_reviewed_labels":
                editorialCandidates.length?"reviewed_labels_only":"not_supported",
              comprehensiveTranslation:false},
            match:isExact?result.match:hits.length?(editorialOnly?"editorial_metadata":"metadata"):"none",
            total,lowerBound,truncated:total===null||lowerBound>limitPerSource,results:hits.slice(0,limitPerSource)});
        } else {
          if(!index){groups.push({...base,status:"unavailable",results:[]});continue;}
          // For supported languages the existing wrapper already performs the
          // literal lookup before mapping. Do not repeat that lookup here.
          const result=queryLanguage==="de"?index.search({query,limit:limitPerSource}):
            searchWalloonPublicationMetadata(index,{query,queryLanguage,limit:limitPerSource});
          const isExact=exact(result.match)||Object.hasOwn(result,"referenceTotalBeforeFilters");
          const languageCoverage={nativeMetadataLanguages:["fr"],queryLanguage,
            topicMode:queryLanguage==="de"?"not_supported":queryLanguage==="fr"?"native_metadata":"reviewed_phrases_and_literal",
            comprehensiveTranslation:false};
          if(queryLanguage==="de"&&!isExact&&!identity){
            groups.push({...base,status:"language_not_supported",coverage:edition.coverage,editionSource:edition.source,languageCoverage,results:[]});continue;
          }
          groups.push({...base,status:"searched",coverage:edition.coverage,editionSource:edition.source,languageCoverage,
            match:result.match,total:result.total,truncated:!!result.truncated,
            ...(Object.hasOwn(result,"referenceTotalBeforeFilters")?{
              referenceTotalBeforeFilters:result.referenceTotalBeforeFilters,
              referenceAmbiguous:result.referenceAmbiguous,referenceNonIdentifying:result.referenceNonIdentifying}:{}),
            results:result.results.map(record=>({record,matchEvidence:result.queryEvidence??{mode:"native_identity_or_reference"}}))});
        }
      }
      return structuredClone({query,queryLanguage,coverage:"supplied_metadata_only",
        identityScope:identity,routing:identity==="unsupported"?"unsupported_identity_source":
          identity&&source&&identity!==source?"source_identity_conflict":"routed",groups,returnedCount:groups.reduce((n,g)=>n+g.results.length,0),
        // No global total or ranking; unavailable sources are not empty.
        exhaustive:false});
    }
  };
}
