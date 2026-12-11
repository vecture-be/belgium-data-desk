// Internal research composition only. No public registration, network or activation.
import {createHash} from "node:crypto";
import {buildFederatedLegislativeSearch} from "./legislative-federated-search.mjs";
import {buildRelationshipIndexFromReports} from "./legislative-relationship-index.mjs";
import {normalizeCodexVersionList,selectCodexVersion,attachCodexVersionDetail} from "./codex-versions.mjs";
import {compareArticleVersions} from "./legislation.mjs";

const hash=value=>createHash("sha256").update(value).digest("hex");
const day=value=>typeof value==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(Date.parse(value))&&new Date(value).toISOString().slice(0,10)===value;
const digest=value=>typeof value==="string"&&/^[a-f0-9]{64}$/.test(value);
const bounded=(value,max)=>Array.isArray(value)&&value.length<=max;
const copy=structuredClone;
const MAX_RESPONSE_BYTES=2*1024*1024;
const exactDossier=/^be:chamber:dossier:[0-9]{2}:[0-9]{4}$/;
const exactArticle=/^be:flemish-codex:article:[1-9][0-9]*$/;

export function buildLegislativeQueryFacade({chamber=null,walloon=null,editorial=[],relationships=null,codex=null}={}){
  if(chamber!==null&&!bounded(chamber,20000)||!bounded(editorial,20000)||
      walloon!==null&&!bounded(walloon.records,100000)||
      codex!==null&&!bounded(codex,2000))throw new TypeError("Invalid or oversized query snapshot");
  // Content fingerprint is a local in-memory pin, not a publisher digest,
  // authenticated rights review, official historical edition or activation ID.
  const serialized=JSON.stringify({chamber,walloon,editorial,relationships,codex});
  if(Buffer.byteLength(serialized)>64*1024*1024)throw new RangeError("Query snapshot byte budget exceeded");
  const snapshotId=hash(serialized);
  ({chamber,walloon,editorial,relationships,codex}=JSON.parse(serialized));
  const engine=buildFederatedLegislativeSearch({chamber,walloon,editorial});
  const graph=relationships===null?null:buildRelationshipIndexFromReports(relationships);
  const dossiers=new Map((chamber??[]).map(d=>[d.id,d]));
  const articles=new Map();
  for(const entry of codex??[]){
    if(!digest(entry?.listEvidence?.sha256)||!bounded(entry?.details,1000)||
      !bounded(entry?.envelope?.ResultatenLijst,1000))throw new TypeError("Invalid Codex snapshot evidence");
    const list=normalizeCodexVersionList(entry.article,entry.envelope,entry.listEvidence);
    if(articles.has(list.articleId))throw new Error("Duplicate article snapshot");
    const byId=new Map(list.versions.map(v=>[v.nativeVersionId,v]));
    const details=new Map();
    for(const detail of entry.details){
      const id=detail?.payload?.Id;
      if(!byId.has(id)||details.has(id)||!digest(detail?.evidence?.sha256)||
        !digest(detail?.textSha256))throw new Error("Unlisted, duplicate or unverified Codex detail");
      const version=attachCodexVersionDetail(byId.get(id),detail.payload,detail.evidence);
      if(hash(version.text)!==detail.textSha256)throw new Error("Codex text digest mismatch");
      details.set(id,version);
    }
    articles.set(list.articleId,{list,details});
  }
  const coverage={chamber:chamber===null?"unavailable":"supplied_dossiers_only",
    walloon:walloon===null?"unavailable":"supplied_publications_only",
    relationships:graph?"supplied_observations_only":"unavailable",
    codex:codex===null?"unavailable":"supplied_article_lists_only"};
  const envelope=(operation,result)=>{
    const base={snapshotId,operation,reviewState:"not_established",historicalCoverage:"not_established"};
    // Never truncate exact text or silently return an incomplete graph page.
    // The local API is not the public MCP payload contract.
    const wire=JSON.stringify({...base,result});
    const bytes=Buffer.byteLength(wire);
    if(bytes>MAX_RESPONSE_BYTES)return {...base,result:{status:"response_budget_exceeded",
      bytes,maxBytes:MAX_RESPONSE_BYTES,complete:false}};
    return JSON.parse(wire);
  };
  const pin=expected=>{if(expected!==undefined&&expected!==snapshotId)throw new Error("Query snapshot mismatch");};
  const sourceState=()=>({snapshotId,coverage:copy(coverage),reviewState:"not_established",
    sourceCoherence:"independent_observations_not_atomic_publisher_snapshot",legalForce:"not_established"});
  function version(articleId,asOf,language){
    if(typeof articleId!=="string"||!exactArticle.test(articleId)||!day(asOf)||
      !["nl","fr","en","de"].includes(language))throw new TypeError("Invalid exact article, date or language");
    const base={articleId,asOf,language,legalForce:"not_established"};
    if(language!=="nl")return {...base,status:"language_not_supported"};
    if(codex===null)return {...base,status:"source_unavailable"};
    const article=articles.get(articleId);
    if(!article)return {...base,status:"not_found_in_supplied_articles"};
    const selected=selectCodexVersion(article.list,asOf);
    if(selected.status!=="matched")return {...base,...selected};
    const detail=article.details.get(selected.version.nativeVersionId);
    const {version:metadata,...selection}=selected;
    return detail?{...base,...selection,status:"retrieved",version:detail}:
      {...base,...selection,status:"detail_not_supplied",selectedVersionId:metadata.id,metadata};
  }
  return Object.freeze({
    describe:sourceState,
    search({expectedSnapshotId,...query}={}){
      pin(expectedSnapshotId);return envelope("search",engine.search(query));
    },
    getDossier({id,expectedSnapshotId}={}){
      pin(expectedSnapshotId);
      if(typeof id!=="string"||!exactDossier.test(id))throw new TypeError("Expected canonical Chamber dossier ID");
      if(chamber===null)return envelope("dossier",{id,status:"source_unavailable"});
      const hit=dossiers.get(id);
      if(!hit)return envelope("dossier",{id,status:"not_found_in_supplied_dossiers"});
      // Return the observed lifecycle, never synthesize documents from a number.
      // Personal author/mandate data remain outside this research facade.
      const match=engine.search({query:id,queryLanguage:"nl",source:"chamber",limitPerSource:1});
      const record=match.groups[0].results[0]?.record;
      if(!record||record.id!==id)throw new Error("Dossier identity replay mismatch");
      const {authors,...mainDocument}=hit.mainDocument??{};
      return envelope("dossier",{id,status:"observed",metadata:record,mainDocument,
        sourceSituation:hit.sourceSituation??null,events:hit.events??[],committees:hit.committees??[],
        proceduralEvidence:hit.proceduralEvidence??null,publicationEvidence:hit.publicationEvidence??null,
        fieldEvidence:hit.fieldEvidence,source:hit.source??null,
        coverage:"observed_dossier_fields_not_complete_history",legalForce:"not_established",
        relationships:"query_separately_by_exact_graph_identity"});
    },
    relationships({node,expectedSnapshotId,...options}={}){
      pin(expectedSnapshotId);
      return envelope("relationships",graph?{status:"searched",...graph.query(node,options)}:{status:"source_unavailable"});
    },
    traverse({node,expectedSnapshotId,...options}={}){
      pin(expectedSnapshotId);
      return envelope("traverse",graph?{status:"searched",...graph.traverse(node,options)}:{status:"source_unavailable"});
    },
    getLegalVersion({articleId,asOf,language,expectedSnapshotId}={}){
      pin(expectedSnapshotId);return envelope("legal_version",version(articleId,asOf,language));
    },
    compareLegalVersions({articleId,before,after,language,expectedSnapshotId}={}){
      pin(expectedSnapshotId);
      if(!day(before)||!day(after)||before>after)throw new TypeError("Invalid comparison dates");
      const a=version(articleId,before,language),b=version(articleId,after,language);
      if(a.status!=="retrieved"||b.status!=="retrieved")
        return envelope("legal_comparison",{status:"indeterminate",before:{day:before,status:a.status},after:{day:after,status:b.status},legalForce:"not_established"});
      return envelope("legal_comparison",{...compareArticleVersions(a.version,b.version),beforeDate:before,afterDate:after,
        interpretation:"exact_publisher_representation_not_substantive_legal_change",legalForce:"not_established"});
    }
  });
}
