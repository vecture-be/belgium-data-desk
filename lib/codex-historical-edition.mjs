import {createHash} from "node:crypto";
import {normalizeCodexVersionList, selectCodexVersion} from "./codex-versions.mjs";
const hash = value => createHash("sha256").update(value).digest("hex");
const id = n => Number.isSafeInteger(n) && n > 0;
const day = s => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && Number.isFinite(Date.parse(s)) && new Date(s).toISOString().slice(0,10) === s;
const hex = s => typeof s === "string" && /^[a-f0-9]{64}$/.test(s);
const source = "https://codex.opendata.api.vlaanderen.be";
export const scope = "flemish.codex.api.text";
// Source-specific evidence input to #440, not an authenticated review or release grant.
// Narrow factual projection under the statutory assessment, excluding all text.
const policy = Object.freeze({
  assessmentCommit:"a88ffc13e46061073f6c8a463a23e14fe812a955",
  scope, legalBasis:"statutory_reuse", fieldScope:"native_identity_and_temporal_facts_only",
  conditionsReviewOn:"2026-12-12",
  publisherNotice:"https://codex.vlaanderen.be/",
  statutoryReference:"https://codex.vlaanderen.be/PrintDocument.ashx?H1109616=&id=1030009",
  conditionsReference:"https://www.vlaanderen.be/digitaal-vlaanderen/recht-op-hergebruik-van-overheidsinformatie",
  reviewLimitation:"public API offering and general statutory conditions checked; Swagger page not independently extracted; not an authenticated edition review",
  authenticity:"unofficial_consolidation", releaseApproved:false
});
function validInstant(s,d){
  return typeof s==="string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(s) &&
    Number.isFinite(Date.parse(s)) && new Date(s).toISOString()===s && s.slice(0,10)===d;
}
const dateFields = ["StartDatum","EindDatum","StartDatumConditie","EindDatumConditie"];
function canonical(value) {
  if (Array.isArray(value)) return "["+value.map(canonical).join(",")+"]";
  if (value && typeof value === "object") return "{"+Object.keys(value).sort().map(k=>JSON.stringify(k)+":"+canonical(value[k])).join(",")+"}";
  return JSON.stringify(value);
}
function projected(row, article) {
  if (!row || !id(row.Id) || (row.WetgevingArtikelId != null && row.WetgevingArtikelId !== article)) throw Error("invalid version identity");
  const out = {Id:row.Id};
  if (row.WetgevingArtikelId != null) out.WetgevingArtikelId=article;
  for (const k of dateFields) if (Object.hasOwn(row,k)) {
    const v=row[k];
    if (v !== null && (typeof v !== "string" || v.length>100 || !/^[A-Za-z0-9:.+_-]+$/.test(v))) throw Error("unexpected date representation");
    out[k]=v;
  }
  // Persist only identity and temporal metadata. No Tekst, names, attachments,
  // arbitrary labels or publisher response bytes.
  return out;
}
function listProjection(article, envelope) {
  if (!envelope || !Number.isSafeInteger(envelope.TotaalAantal) || !Array.isArray(envelope.ResultatenLijst) ||
      envelope.TotaalAantal!==envelope.ResultatenLijst.length || envelope.TotaalAantal>500) throw Error("partial or excessive source list");
  return {TotaalAantal:envelope.TotaalAantal,ResultatenLijst:envelope.ResultatenLijst.map(r=>projected(r,article)).sort((a,b)=>a.Id-b.Id)};
}
function observed(r, article) {
  if (!r || !hex(r.sha256) || !day(r.observedOn) || !validInstant(r.observedAt,r.observedOn)) throw Error("missing source evidence");
  const payload=listProjection(article,r.payload);
  normalizeCodexVersionList(article,payload,{observedOn:r.observedOn,sha256:r.sha256});
  return {payload,observation:{url:source+"/api/WetgevingArtikel/"+article+"/Versies",sha256:r.sha256,observedOn:r.observedOn,observedAt:r.observedAt}};
}
function seal(body){return {editionId:hash(canonical(body)),body};}
// An injected canonical publisher reader is the only acquisition boundary.
export async function captureCodexHistoricalEdition(articles,{read}={}) {
  if (!Array.isArray(articles)||!articles.length||articles.length>50||articles.some(a=>!id(a))||new Set(articles).size!==articles.length||typeof read!=="function") throw Error("invalid bounded article request");
  const entries=[];
  const globallySeen=new Set();
  for(const article of [...articles].sort((a,b)=>a-b)){
    const path="/api/WetgevingArtikel/"+article+"/Versies";
    const before=observed(await read(path),article);
    const after=observed(await read(path),article);
    if(after.observation.observedAt<before.observation.observedAt)throw Error("reversed capture timestamps");
    if(canonical(before.payload)!==canonical(after.payload)) throw Error("source list changed during capture");
    for(const row of before.payload.ResultatenLijst){
      if(globallySeen.has(row.Id))throw Error("version identity collision across articles");
      globallySeen.add(row.Id);
    }
    entries.push({article,payload:before.payload,before:before.observation,after:after.observation});
  }
  return seal({schema:1,scope,publisher:"Vlaamse Codex",coverage:"explicit_article_ids_only",legalForce:"not_established",activationEligible:false,policy,entries});
}
export function replayCodexHistoricalEdition(edition,expectedId) {
  if(!hex(expectedId)||!edition||edition.editionId!==expectedId||!edition.body||hash(canonical(edition.body))!==expectedId) throw Error("edition digest mismatch");
  const b=edition.body;
  if(b.schema!==1||b.scope!==scope||b.publisher!=="Vlaamse Codex"||b.coverage!=="explicit_article_ids_only"||b.legalForce!=="not_established"||b.activationEligible!==false||canonical(b.policy)!==canonical(policy)||!Array.isArray(b.entries)||!b.entries.length||b.entries.length>50)throw Error("invalid edition envelope");
  const lists=new Map(), versions=new Set();
  for(const e of b.entries){
    if(!id(e.article)||lists.has(e.article))throw Error("invalid or duplicate article");
    const path=source+"/api/WetgevingArtikel/"+e.article+"/Versies";
    for(const o of [e.before,e.after])if(!o||o.url!==path||!hex(o.sha256)||!day(o.observedOn)||!validInstant(o.observedAt,o.observedOn))throw Error("invalid citation evidence");
    if(e.after.observedAt<e.before.observedAt)throw Error("reversed capture timestamps");
    if(canonical(listProjection(e.article,e.payload))!==canonical(e.payload))throw Error("unexpected persisted fields");
    const list=normalizeCodexVersionList(e.article,e.payload,{observedOn:e.before.observedOn,sha256:e.before.sha256});
    for(const v of list.versions){if(versions.has(v.nativeVersionId))throw Error("cross-article version collision");versions.add(v.nativeVersionId);}
    lists.set(e.article,list);
  }
  return {editionId:expectedId,articles:lists.size,versions:versions.size,
    select(article,asOf){
      if(!lists.has(article))return {status:"article_not_in_edition",editionId:expectedId};
      return {...selectCodexVersion(lists.get(article),asOf),editionId:expectedId,legalForce:"not_established"};
    }};
}
