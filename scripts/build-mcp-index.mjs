// Build the static search shards served by the MCP endpoint (mcp-server.mjs).
//   node scripts/build-mcp-index.mjs            (run after harvest + apply-link-health)
// Output (public/mcp/): manifest.json, d/<n>.json light documents (search results), x/<n>.json detail documents (get_dataset),
// t/<xx>.json token postings, i/<hh>.json id -> document index.
// Documents are ordered by scope (datasets, maps, publications, research, metadata) and then by evidence rank, so a scope is a
// contiguous index range and the best-evidenced records come first. Hand-curated assets outrank everything else.
import { registerPaperwork } from "../public/register-files-v1.mjs";
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { mergeDiscoveredAssets } from "../public/dataset-discovery-v1.mjs";
import { SCOPES, catalogueTopicOf, scopeCounts, scopeOf, TOPIC_LABELS, topicOf } from "../public/dataset-taxonomy-v1.mjs";
import { LICENCE_TWINS } from "./licence-twins.mjs";
import { LICENCE_REVIEWED } from "./licence-reviewed.mjs";
import { canonicalPublisher, cityGeography, cleanFrequency, cleanPeriod, cutText, groupPortalCopies, htmlToText, httpsLink, isTestRecord, unifyPublisherNames, validUpdated } from "./metadata-clean.mjs";
import { normalizeLicense } from "../public/dataset-licence-v1.mjs";
import { annotateItems, loadProbes, loadFormatEvidence } from "./apply-link-health.mjs";
import { inferPublishers } from "./national-dcat.mjs";
import { AUTHORITIES } from "../public/dataset-authority-v1.mjs";
import { reviewedObservationCoverage } from "../public/dataset-lifecycle-v1.mjs";
import { PV_CONCEPT_KEY, photovoltaicEvidence, reviewedConceptKeys } from "../public/dataset-synonyms-v1.mjs";
import {regionalCatalogueEvidence,regionPostingKey,mapEditionEvidence} from "../public/environment-discovery-v1.mjs";
import {civicSubjectKeys} from "../public/local-civic-discovery-v1.mjs";
import {publisherDescriptionEvidence} from "../public/publisher-description-evidence-v1.mjs";
import { opensWithText } from "../zip-preview.mjs";
import { loadPrepared } from "./read-zip-previews.mjs";
import { distributionKind,isPreviewableService } from "./distribution-kind.mjs";
import { REVIEWED_PUBLICATIONS, REVIEWED_APPLICATIONS } from "./reviewed-publications.mjs";
import { DETAIL_CHUNK, DOC_CHUNK, idShard, prefixKey, tokenShard, tokenize, titleIdentity, isVmmPublisher, semanticQuarantine } from "../mcp-server.mjs";

const __dirname=path.dirname(fileURLToPath(import.meta.url)),pub=path.resolve(__dirname,"../public");
const clean=s=>String(s??"").replace(/\s+/g," ").trim();
const accessPreviews=new Set(Object.keys(JSON.parse(fs.readFileSync(new URL("../public/previews/access-v1.json",import.meta.url),"utf8")).files));
const relayIdFor=url=>"f_"+createHash("sha256").update(url).digest("hex").slice(0,32);
/** Some catalogues declare a format as a vocabulary URI; show the last path segment. */
// One label per format: ISO and DCAT records spell them "ESRI Shapefile (.shp)", "CSV CSV", "TIFF (.tif, .tiff)", "application/xml", "x c"…
const FORMAT_FIX=[
  [/shapefile|\.shp\b/i,"Shapefile"],[/geopackage|\.gpkg\b/i,"GeoPackage"],[/file ?geodatabase|\bfgdb\b|\.gdb\b/i,"File Geodatabase"],
  [/^geo ?tiff?\b|^tiff?\b|\(\.tiff?/i,"GEOTIFF"],[/^gml\b|\(\.gml\)/i,"GML"],[/comma.separated|^csv\b/i,"CSV"],[/^(application|text)\/xml$|^xml\b/i,"XML"],
  [/octet.?stream/i,"BIN"],[/^x[ -](c|tcl|python|r)$|^text\/x-/i,"Source code"],[/^(application\/)?zip\b/i,"ZIP"],[/^(application\/)?pdf\b/i,"PDF"],
  [/^geo ?json\b/i,"GeoJSON"],[/^(application\/)?json\b/i,"JSON"],[/^kml\b|\.kmz?\b/i,"KML"],[/^png\b|image\/png/i,"PNG"],[/^txt\b|text\/plain/i,"TXT"]
];
export function formatLabel(f){
  let s=clean(f);if(/^https?:\/\//i.test(s))s=s.split(/[/#]/).filter(Boolean).pop()||s;
  s=s.replace(/^(.+?)\s+\1$/i,"$1");   // "TIFF TIFF"
  for(const [re,label] of FORMAT_FIX)if(re.test(s))return label;
  return s;
}

// The same de-duplication the browser applies, so the MCP index and the UI agree on what a "dataset" is.
export function mergeItems(nationalAll,harvestedAll){
  // trial records of a publisher, also when a source fell back to an older harvest
  const national=nationalAll.filter(x=>!isTestRecord(x)),harvested=harvestedAll.filter(x=>!isTestRecord(x));
  const toAsset=(h,discovery)=>({id:h.id,depth:h.enrichment?.schemaOrigin==="publisher-schema"&&(h.fields||[]).length?"structured":"harvested",provider:h.provider,product:h.provider,title:h.title,
    datasetId:h.datasetId||h.id,sourceRecord:h.sourceRecord||null,evidence:[h.officialUrl].filter(Boolean),discovery,discoverySources:[discovery],license:h.license||"",themes:h.themes||[],
    distributions:(h.distributions||[]).map(x=>[x.name,x.format,"","",x.url||h.officialUrl])});
  const byId=new Map(),assets=[];
  for(const h of harvested){byId.set(h.id,h);assets.push(toAsset(h,"publisher"))}
  for(const h of national){byId.set(h.id,{...h,discovery:"data.gov.be"});assets.push(toAsset(h,"data.gov.be"))}
  // keep the ids merged into each record (aliases) so get_dataset still answers for them
  return mergeDiscoveredAssets(assets).map(a=>{const h=byId.get(a.id);return h&&a.aliases?.length?{...h,aliases:a.aliases}:h}).filter(Boolean);
}

/** Hand-reviewed atlas assets share the catalogue item shape so they are searchable too — they are the best-evidenced records. */
export function curatedToItems(assets,sources){
  const bySource=new Map(sources.map(s=>[s.id,s]));
  return assets.map(a=>{
    const s=bySource.get(a.sourceId)||{};
    const item={id:"curated:"+a.id,title:a.title,provider:s.org||s.name||a.product||"",description:[a.kind,a.grain,a.caveat].filter(Boolean).join(". "),dataKind:"dataset",
      license:a.licence||"",...(a.licenceUri?{licenseUri:a.licenceUri}:{}),officialUrl:a.evidence?.[0]||s.url||"",updatedAt:"",frequency:/^[a-z]+$/i.test(a.cadence||"")?String(a.cadence).toUpperCase():"",
      formats:[...new Set((a.distributions||[]).map(d=>d[1]).filter(Boolean))].slice(0,5),themes:s.topics||[],fields:(a.schema||[]).map(f=>({name:f[0]})),curated:true,
      distributions:(a.distributions||[]).filter(d=>/^https:/i.test(d[4]||"")).map(d=>({name:d[0],format:d[1],url:d[4],access:d[3]})),tier:"download",
      temporal:curatedPeriod(a),...(a.versioning?{provenance:a.versioning}:{})};
    // The source's topic list covers everything that publisher does (Statbel: population, economy, mobility...); judge the asset by its own title first.
    const own=topicOf({...item,themes:[]});
    item.topic=own!=="other"?own:topicOf(item);
    return item;
  });
}

/**
 * The period a hand-reviewed asset covers, from its written time field ("reference year 2026", "2019–2026", "since 2019"),
 * else from a year in its title ("…, 2026", "— 2017–2024"). Years in the description are not used: they are often
 * reference or legal years ("index base 1920", "law of 2004").
 */
export function curatedPeriod(a){
  // A stock observation explicitly reviewed as of a specific day is not an
  // annual flow or evidence of observations throughout the whole year.
  const day=/^reference date ((?:18|19|20)\d{2}-\d{2}-\d{2})$/i.exec(String(a?.time||"").trim())?.[1];
  if(day){
    const date=new Date(day+"T00:00:00Z");
    if(Number.isFinite(date.getTime())&&date.toISOString().slice(0,10)===day)return{start:day,end:day};
    return null;
  }
  const parse=raw=>{
    // revision and metadata dates say when the record changed, not what the data covers
    const s=String(raw||"").replace(/(last )?revision[^;]*|metadata (updated|modified)[^;]*/gi," ");
    if(/\b(through|until|up to|tot en met|jusqu)\b/i.test(s)&&!/\b(from|since|vanaf|depuis)\b/i.test(s))return null;   // an end with no start
    const ys=(s.match(/\b(?:18|19|20)\d{2}\b/g)||[]).map(Number).filter(y=>y<=new Date().getUTCFullYear()+1);if(!ys.length)return null;
    if(/\bscenario|horizon|projection|forecast\b/i.test(s))return null;
    const lo=Math.min(...ys),hi=Math.max(...ys);
    // A finite "from 2005 to 2024" range is not an ongoing assertion.
    const finite=/\b(?:18|19|20)\d{2}\s*(?:to|through|until|tot(?: en met)?|jusqu.?a|[-–—])\s*(?:18|19|20)\d{2}\b/i.test(s);
    const open=!finite&&(/\b(since|vanaf|sinds|depuis|onwards|ongoing|to date|present|current|latest|live|real-?time)\b|[–-]\s*$/i.test(s)||ys.length===1&&/\bfrom\b/i.test(s));
    return{start:lo+"-01-01",end:open?null:hi+"-12-31",...(open?{ongoing:true}:{})};
  };
  return parse(a?.time)||parse(String(a?.title||"").match(/(?:,|—|–|-|\bin\b)\s*((?:\d{1,2} \w+ )?(?:18|19|20)\d{2}(?:\s*[–-]\s*(?:18|19|20)\d{2})?)\s*\)?$/)?.[1])||null;
}

/** Only explicitly ongoing periods extend to the present. A single known
 * boundary supports that boundary year, not every intervening year. */
export function periodYears(t){
  const y=v=>{const m=String(v||"").match(/^(\d{4})/);return m?Number(m[1]):null};
  const a=y(t?.start),b=y(t?.end);
  if(a==null&&b==null)return null;
  if(a!=null&&b!=null&&a>b)return null;
  return[a??b,b??(t.ongoing===true?Math.max(a,new Date().getUTCFullYear()):a)];
}

const TIER_RANK={ready:5,download:4,service:3,document:2,metadata:1,broken:0};
const SCOPE_ORDER=Object.fromEntries(SCOPES.filter(s=>s.id!=="all").map((s,i)=>[s.id,i]));
const rankOf=it=>(5-SCOPE_ORDER[scopeOf(it)])*10000+(it.curated?5000:0)+(TIER_RANK[it.tier]??2)*100+(["open","open-sharealike"].includes(it.licenseFamily)?20:0)+((it.fields||[]).length?10:0)+(it.probe?.ok?5:0)+(it.description?2:0)-(it.successor?1:0);   // a superseded model version ranks just below its peers

function quarantineItem(it){
  const urls=(it.distributions||[]).map(d=>d?.url);
  const warning=[it.id,...(it.aliases||[])].map(id=>semanticQuarantine(id,urls,it.fields)).find(Boolean);
  return warning?{...it,quarantineWarning:warning,distributions:[],fields:[],formats:[],probe:null,streamCheck:null,schemaOrigin:null,tier:"metadata"}:it;
}
// Four links per record keep the index small. The publisher's first four are kept, but a record whose table or download comes later
// (behind web pages and services) must not look as if it had none: the first such file then takes the last place that holds neither.
const MAX_FILES=4,readable=f=>!!f.zr||!f.fm&&!f.fu&&!!(f.r||f.xr||f.ax),downloadable=f=>!f.fm&&!f.fu&&(f.a==="download"||readable(f));
export function shownFiles(all){
  const shown=all.slice(0,MAX_FILES);
  for(const wanted of [readable,downloadable]){
    if(shown.some(wanted))continue;
    const later=all.slice(MAX_FILES).find(wanted);if(!later)continue;
    let at=MAX_FILES-1;while(at>0&&downloadable(shown[at]))at--;
    shown[downloadable(shown[at])?MAX_FILES-1:at]=later;
  }
  return shown;
}
/** Previews of tables inside ZIP files, read ahead by read-zip-previews.mjs. Without one, an archive promises no preview (unless its table is quick to reach). */
export const preparedName=key=>createHash("sha256").update(key).digest("hex").slice(0,16);
export function withPrepared(light,detail,prepared){
  const zips=detail.files.filter(f=>f.zr);if(!zips.length)return detail;
  // the rows count as long as the record still links the file they came from
  const row=prepared.get(light.id);
  if(row&&zips.some(f=>f.u===row.answer.file?.url))return{...detail,zp:preparedName(row.key)};
  return{...detail,files:detail.files.map(f=>{if(!f.zr||opensWithText(f.u))return f;const {zr,...rest}=f;return rest})};
}
export function toDocs(it,relay){
  it=quarantineItem(it);
  const paperwork=!!registerPaperwork((it.distributions||[]).map(d=>d?.url));if(paperwork)it={...it,tier:"metadata"};
  // One label per licence: harvested records keep the publisher's spelling ("Modellicentie Gratis Hergebruik", "CC0 1.0"); show the canonical one.
  const norm=normalizeLicense(it.licenseUri||it.license),lic=norm.raw?norm:{label:"",family:it.licenseFamily||"unknown"};
  const desc=htmlToText(it.description),formats=[...new Set((it.formats||[]).map(formatLabel).filter(Boolean))].slice(0,5);
  const tc=cleanPeriod(it.temporal),period=periodYears(tc);
  const yearBasis=tc?.ongoing?"ongoing_description":tc?.start&&!tc.end?"start_only":tc?.end&&!tc.start?"end_only":null;
  // a licence written out as a paragraph (geo.be, Metawal: ~220 records) is named as the publisher's own terms; the text stays in the detail
  const termsText=["other","own-non-commercial"].includes(lic.id)&&lic.raw&&!/^https?:\/\//i.test(lic.raw)&&lic.raw.length>60;
  const licLabel=termsText&&lic.id==="other"?"Publisher's own terms (see source)":lic.label||"";
  // Portal processing timestamps are not catalogue modification or observation dates.
  const dp=validUpdated(it.dataProcessedAt),mp=validUpdated(it.metadataProcessedAt),cm=validUpdated(it.catalogueModifiedAt),up=validUpdated(it.updatedAt);
  const updatedBasis=dp?"data_processing":up&&mp===up?"metadata_processing":up&&cm===up?"catalogue_modification":null;
  const light={id:it.id,t:clean(it.title),p:canonicalPublisher(it.provider),k:it.dataKind||"dataset",tp:catalogueTopicOf(it),f:formats,l:licLabel,lf:lic.family||"unknown",
    u:dp||up,...(updatedBasis?{ub:updatedBasis}:{}),tier:it.tier||"",...(it.quarantineWarning?{qw:it.quarantineWarning}:{}),...(paperwork?{rp:1}:{}),sid:it.seriesId||"",s:cutText(desc,160),w:httpsLink(it.officialUrl||""),...(it.curated?{c:1}:{}),...(it.licenceConflict?{lc:1}:{}),...(it.licenseSuggestion?{ls:it.licenseSuggestion}:{}),
    // search filters: years the data covers (declared), languages, and access other than public
    ...(period?{y:period,...(yearBasis?{yb:yearBasis}:{})}:{}),...(it.languages?.length?{lg:it.languages.slice(0,4)}:{}),...(it.accessRights&&it.accessRights!=="PUBLIC"?{ar:it.accessRights}:{})};
  const seen=new Set();
  const allFiles=(it.distributions||[]).filter(d=>d?.url&&/^https:/i.test(d.url)&&!seen.has(d.url)&&seen.add(d.url)).map(d=>{
    const r=relayIdFor(d.url);
    const kind=distributionKind({...d,format:formatLabel(d.format||"")},!!it.curated);
    const mismatch=(it.formatMismatchUrls||[]).includes(d.url),unverified=!mismatch&&(it.formatUnverifiedUrls||[]).includes(d.url);
    // declared as GeoJSON or a shapefile, but the check found a ZIP: that is what the archive reader is for
    const zipSeen=mismatch&&!!relay?.[r]?.archive&&/zip/i.test(it.distributionChecks?.[d.url]?.link?.observed_signature||"");
    return{f:formatLabel(d.format||""),u:d.url,a:kind,...(it.distributionChecks?.[d.url]?{check:it.distributionChecks[d.url]}:{}),...(mismatch?{fm:1}:{}),...(unverified?{fu:1}:{}),...(d.access?{ac:d.access}:{}),...(d.byteSize?{s:d.byteSize}:{}),...(!mismatch&&!unverified&&accessPreviews.has(d.url)?{ax:1}:{}),...((!mismatch||zipSeen)&&!unverified&&relay&&relay[r]&&(["download","declared_download"].includes(kind)||isPreviewableService({...d,format:formatLabel(d.format||"")}))?(relay[r].workbook?{xr:r}:relay[r].archive?{zr:r}:{r}):{})};
  }),files=shownFiles(allFiles);
  const descriptionEvidence=publisherDescriptionEvidence(desc);
  const detail={fq:cleanFrequency(it.frequency),...(descriptionEvidence?{de:descriptionEvidence}:{}),g:cityGeography(it.provider,it.geoCoverage),url:httpsLink(it.officialUrl||""),ce:it.contactEmail||"",cu:it.contactUrl||"",d:cutText(desc,600),...(desc.length>600||/…$/.test(desc)?{dt:1}:{}),...(dp||mp||cm?{pd:{...(dp?{data_processed_at:dp}:{}),...(mp?{metadata_processed_at:mp}:{}),...(cm?{catalogue_modified_at:cm}:{})}}:{}),
    ...(termsText?{lt:cutText(lic.raw,400)}:{}),
    cols:(it.fields||[]).slice(0,30).map(f=>f.name||f.label).filter(Boolean),...(it.schemaOrigin==="observed-file-header"&&(it.fields||[]).length?{cm:1,...(it.fieldsFrom?{cf:it.fieldsFrom}:{})}:it.curated&&(it.fields||[]).length?{cm:2}:{}),...(it.licenseFrom?{lsrc:it.licenseFrom}:{}),...(it.licenseReviewed?{lrev:it.licenseReviewed}:{}),...(it.licenceConflict?{lcf:it.licenceConflict}:{}),...(it.licenseShare?{lshare:it.licenseShare}:{}),
    ...(tc?{tc:{s:tc.start||null,e:tc.end||null,...(tc.plannedEnd?{pe:tc.plannedEnd}:{}),...(tc.ongoing?{o:true}:{})}}:{}),...(it.languages?.length?{lang:it.languages}:{}),
    ...(it.accessRights?{ar:it.accessRights}:{}),...(it.provenance?{prov:cutText(htmlToText(it.provenance),400)}:{}),...(it.crs?.length?{crs:it.crs}:{}),
    ...(it.spatialResolutionM?{res:it.spatialResolutionM}:{}),...(it.hvdCategories?.length?{hvd:it.hvdCategories}:{}),...(it.standards?.length?{std:it.standards.slice(0,4)}:{}),
    ...(it.contactName?{cn:clean(it.contactName).slice(0,120)}:{}),...(it.publisherInferredFrom?{pinf:it.publisherInferredFrom}:{}),
    ...(it.issuedAt?{iss:it.issuedAt}:{}),...(it.probe?{pr:it.probe}:{}),...(it.streamCheck?{sc:it.streamCheck}:{}),files,distribution_count:new Set((it.distributions||[]).filter(d=>d?.url&&/^https:/i.test(d.url)).map(d=>d.url)).size};
  return{light,detail};
}

/** Same-title records can be distinct reporting editions. Group only within the
 * same publisher, scope, geography and declared period; grouping is not proof
 * that files are identical. Keep distinct dates even within one calendar year. */
function markSameTitle(items){
  const key=it=>JSON.stringify([titleIdentity(it.provider),titleIdentity(it.title),scopeOf(it),titleIdentity(cityGeography(it.provider,it.geoCoverage)),cleanPeriod(it.temporal)||null]);
  const groups=new Map();
  for(const it of items)if(!it.seriesId){const k=key(it);(groups.get(k)||groups.set(k,[]).get(k)).push(it)}
  return items.map(it=>{
    if(it.seriesId)return it;
    const g=groups.get(key(it));
    return g&&g.length>1?{...it,seriesId:"same:"+createHash("sha1").update(key(it)).digest("hex").slice(0,10)}:it;
  });
}

/** Hand-reviewed records carry no licence of their own; when a harvested record points at the same landing page or file, its licence
 *  is the publisher's, so the curated record shows it too (with where it came from). */
const pubKey=s=>String(s||"").normalize("NFKD").replace(/[̀-ͯ]/g,"").toLowerCase().replace(/[^a-z0-9]+/g," ").trim();
/** The catalogue's name for a hand-reviewed asset's publisher ("Statbel, Belgian statistical office" -> "Statbel"), when one clearly matches. */
export function catalogueNameFor(name,names){
  const k=pubKey(name);if(!k)return"";
  let best="";
  for(const n of names){const nk=pubKey(n);if(nk.length>=4&&(k===nk||k.startsWith(nk+" "))&&nk.length>pubKey(best).length)best=n}
  return best;
}
// geo.be and Metawal name the record after the "#": without it every record there would be one page, and a search page is no dataset.
const geonetworkRecord=p=>!/\/catalog\.search$/i.test(p.pathname)?null:/^#\/metadata\/./i.test(p.hash)?p.host.toLowerCase()+decodeURIComponent(p.hash).toLowerCase():"";
// One dataset page has several addresses: a portal's tabs (/explore/dataset/ods001/api/) and transportdata.be's language prefix.
const datasetPath=p=>p.pathname.replace(/^(\/explore\/dataset\/[^/]+)\/(?:api|export|information|table|map|analyze)\/?$/i,"$1")
  .replace(/^\/(?:en|nl|fr|de)(?=\/dataset\/.)/i,m=>p.host==="transportdata.be"?"":m).replace(/\/+$/,"");
/**
 * Hand-reviewed assets carry no licence of their own. Take it from a catalogue record of the SAME publisher that links the same page or file,
 * else retain what the publisher states on nearly all records (>= 90 % of >= 20 records) as a suggestion, not a licence. A record of another catalogue that happens to
 * link the page (a geo.be record of a Statbel table said "open-data") is not evidence of the publisher's licence.
 */
export function inheritCuratedLicences(items,twins=LICENCE_TWINS,reviewed=LICENCE_REVIEWED){
  const key=u=>{try{const p=new URL(u),path=datasetPath(p);if(!path||/^\/(?:[a-z]{2}\/)?open-data$/i.test(path))return"";for(const k of [...p.searchParams.keys()])if(k==="flg"||k.startsWith("utm_"))p.searchParams.delete(k);p.searchParams.sort();if(/\/(?:wfs|wms|ows|wmts)\/?$/i.test(path)&&![...p.searchParams.keys()].some(k=>/^(?:typename|typenames|layers|layer)$/i.test(k)))return"";const page=geonetworkRecord(p);if(page!==null)return page;return p.host.toLowerCase()+path+p.search}catch{return""}};
  const known=x=>{const f=x.licenseFamily||normalizeLicense(x.licenseUri||x.license).family;return f&&f!=="unknown"};
  const byUrl=new Map(),byPublisher=new Map(),names=new Set(),byId=new Map(items.map(x=>[x.id,x]));
  for(const x of items){
    if(x.curated)continue;
    names.add(x.provider);
    if(!(x.license||x.licenseUri)||!known(x))continue;
    for(const u of [x.officialUrl,...(x.distributions||[]).map(d=>d?.url)])if(key(u))(byUrl.get(key(u))||byUrl.set(key(u),[]).get(key(u))).push(x);
    const lab=normalizeLicense(x.licenseUri||x.license).label;
    const m=byPublisher.get(x.provider)||byPublisher.set(x.provider,new Map()).get(x.provider);m.set(lab,(m.get(lab)||[]).concat(x));
  }
  let total=new Map();for(const x of items)if(!x.curated)total.set(x.provider,(total.get(x.provider)||0)+1);
  return items.map(x=>{
    if(!x.curated||x.license)return x;
    const pub=catalogueNameFor(x.provider,names);
    const sameUrl=[x.officialUrl,...(x.distributions||[]).map(d=>d?.url)].map(key).filter(Boolean).flatMap(k=>byUrl.get(k)||[]);
    const matches=sameUrl.filter(r=>pub&&r.provider===pub);
    const labels=new Set(matches.map(r=>normalizeLicense(r.licenseUri||r.license).label));
    if(labels.size>1||matches.some(r=>r.licenceConflict))return{...x,licenceConflict:[...new Set(matches.flatMap(r=>r.licenceConflict||[(normalizeLicense(r.licenseUri||r.license).label||r.license)+" ("+r.id+")"]))]};
    // else the publisher's own record of the same dataset, matched by hand (its address differs)
    const twin=twins[x.id]&&byId.get(twins[x.id]);
    const m=matches[0]||(twin&&(twin.provider===pub||canonicalPublisher(twin.provider)===canonicalPublisher(x.provider))&&!twin.licenceConflict&&known(twin)?twin:null);
    if(m)return{...x,license:m.license||"",licenseUri:m.licenseUri||"",licenseFamily:m.licenseFamily||"",licenseFrom:m.id};
    // else the terms on the publisher's own page, read by hand
    const page=reviewed[x.id];
    if(page)return{...x,license:page.license,licenseUri:"",licenseFamily:normalizeLicense(page.license).family,licenseReviewed:{url:page.url,says:page.says,checked:page.checked}};
    if(pub&&byPublisher.has(pub)){
      const [lab,recs]=[...byPublisher.get(pub)].sort((a,b)=>b[1].length-a[1].length)[0];
      const n=total.get(pub)||0;
      if(recs.length>=20&&recs.length>=0.9*n)return{...x,licenseSuggestion:{label:lab,publisher:pub,share_pct:Math.round(100*recs.length/n),records:recs.length,records_checked:n}};
    }
    return x;
  });
}

// Column names make a dataset findable by what it holds ("code_postal", "nace", "refnis"). Names every geo or portal export has
// (geo_point_2d, id, geometry, objectid…) say nothing about the content and would match thousands of records.
const GENERIC_COLUMN=/^(geo ?point ?2d|geo ?shape|geometry|geom|the ?geom|shape|id|fid|gid|objectid|object ?id|uuid|ogc ?fid|x|y|lat|lon|lng|latitude|longitude|name|nom|naam|type|code|description|omschrijving|libelle|label|value|waarde|valeur|date|datum|record ?id|recordid|timestamp|record ?timestamp|wkt|the_geom)$/i;
export function columnTokens(cols){
  const names=(cols||[]).map(c=>String(c||"").replace(/[_.]+/g," ").trim()).filter(c=>c&&!GENERIC_COLUMN.test(c));
  return tokenize(names.join(" "),{cap:24});
}

// Topic totals must use exactly the same scope as search and catalogue counts.
export function datasetTopicCounts(built){
  const [start,end]=built.ranges.datasets||[0,0],topics={};
  for(const d of built.docs.slice(start,end)){const key=Object.hasOwn(TOPIC_LABELS,d.tp)?d.tp:"other";topics[key]=(topics[key]||0)+1}
  return topics;
}
// Source-edition coverage is separate from the publisher-declared catalogue period.
export function reviewedCoverage(manifest){
  const out={};
  for(const [id,d] of Object.entries(manifest?.datasets||{})){
    const editions={};
    for(const [edition,source] of Object.entries(d.sources||{})){
      const a=source.observed_first_year,b=source.observed_last_year;
      if(Number.isInteger(a)&&Number.isInteger(b)&&a<=b)editions[edition]=[a,b];
    }
    if(Object.keys(editions).length)out[id]=editions;
  }
  return out;
}
export function buildIndex(rawItems,{relay=null,observedCoverage={}}={}){
  const items=markSameTitle(inheritCuratedLicences(rawItems.map(quarantineItem)));
  const ranked=items.slice().sort((a,b)=>rankOf(b)-rankOf(a)||String(a.title).localeCompare(String(b.title)));
  const built=ranked.map(it=>toDocs(it,relay)),docs=built.map(b=>b.light),details=built.map(b=>b.detail),postings=new Map(),ids=new Map();
  docs.forEach((d,i)=>{
    if(Object.hasOwn(observedCoverage,d.id))d.oy=observedCoverage[d.id];
    const reviewed=reviewedObservationCoverage(d.id,d.w);
    if(reviewed)d.ry=reviewed.observed_years;
    ids.set(d.id,i);for(const alias of ranked[i].aliases||[])if(!ids.has(alias))ids.set(alias,i);
    const toks=new Set([...tokenize(d.t,{cap:30}),...tokenize(d.p,{cap:6}),...tokenize(details[i].d.slice(0,240),{cap:20}),...tokenize(TOPIC_LABELS[d.tp]||"",{cap:4}),...columnTokens(details[i].cols)]);
    // Exact publisher alias: do not infer VMM from a description mentioning it.
    if(isVmmPublisher(d.p))toks.add("vmm");
    for(const key of reviewedConceptKeys({title:d.t,description:details[i].d,publisher:d.p}))toks.add(key);
    const mapEdition=mapEditionEvidence(d.t,d.y);
    if(mapEdition)toks.add("~mapedition"+mapEdition.title_edition_year);
    for(const region of regionalCatalogueEvidence({geography:details[i].g,title:d.t,publisher:d.p}))toks.add(regionPostingKey(region));
    for(const key of civicSubjectKeys(d.t))toks.add(key);
    if([...toks].some(t=>photovoltaicEvidence(t,d.tp)))toks.add(PV_CONCEPT_KEY);
    for(const t of [...toks]){const pk=prefixKey(t);if(pk&&!t.startsWith("~"))toks.add(pk)}
    for(const t of toks){let l=postings.get(t);if(!l)postings.set(t,l=[]);l.push(i)}
  });
  // contiguous [start,end) range per scope, valid because documents are ordered by scope first
  const ranges={};let start=0;
  for(const s of SCOPES.filter(x=>x.id!=="all")){
    const n=ranked.filter(it=>scopeOf(it)===s.id).length;ranges[s.id]=[start,start+n];start+=n;
  }
  return{docs,details,postings,ids,ranges,ranked};
}

/**
 * Per-record filter facets in index order (public/mcp/f.json): years covered ([first,last] or 0) and languages (bits nl=1 fr=2 en=4 de=8).
 * One small file lets search filter every candidate before it picks which documents to read.
 */
export const LANG_BITS={nl:1,fr:2,en:4,de:8};
export const facetsOf=docs=>{
  const oy=Object.fromEntries(docs.flatMap((d,i)=>d.oy?[[i,d.oy]]:[]));
  const fy=Object.fromEntries(docs.flatMap((d,i)=>d.fy?[[i,d.fy]]:[]));
  const fyv=Object.fromEntries(docs.flatMap((d,i)=>d.fyv?[[i,d.fyv]]:[]));
  const ym=Object.fromEntries(docs.flatMap((d,i)=>d.ym?[[i,1]]:[]));
  const ry=Object.fromEntries(docs.flatMap((d,i)=>d.ry?[[i,d.ry]]:[]));
  // Topic and verified open-licence flags must participate before the
  // candidate cap, just like language and year. Encode one integer per record.
  const topicCodes=Object.fromEntries(Object.keys(TOPIC_LABELS).map((t,i)=>[t,i+1]));
  return {y:docs.map(d=>d.y||0),...(Object.keys(oy).length?{oy}:{}),...(Object.keys(fy).length?{fy}:{}),...(Object.keys(fyv).length?{fyv}:{}),...(Object.keys(ym).length?{ym}:{}),...(Object.keys(ry).length?{ry}:{}),lg:docs.map(d=>(d.lg||[]).reduce((b,l)=>b|(LANG_BITS[l]||0),0)),
    tc:topicCodes,tp:docs.map(d=>topicCodes[d.tp]||0),ol:docs.map(d=>!d.lc&&(d.lf==="open"||d.lf==="open-sharealike")?1:0)};
};
function writeJson(file,obj){fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,JSON.stringify(obj))}

export function writeIndex(outDir,{docs,details,postings,ids},meta){
  fs.rmSync(outDir,{recursive:true,force:true});
  for(let i=0;i*DOC_CHUNK<docs.length;i++)writeJson(path.join(outDir,"d",i+".json"),docs.slice(i*DOC_CHUNK,(i+1)*DOC_CHUNK));
  for(let i=0;i*DETAIL_CHUNK<details.length;i++)writeJson(path.join(outDir,"x",i+".json"),details.slice(i*DETAIL_CHUNK,(i+1)*DETAIL_CHUNK));
  const shards=new Map();
  for(const [t,l] of postings){const k=tokenShard(t);let s=shards.get(k);if(!s)shards.set(k,s={});s[t]=l}
  for(const [k,s] of shards)writeJson(path.join(outDir,"t",k+".json"),s);
  const idShards=new Map();
  for(const [id,i] of ids){const k=idShard(id);let s=idShards.get(k);if(!s)idShards.set(k,s={});s[id]=i}
  for(const [k,s] of idShards)writeJson(path.join(outDir,"i",k+".json"),s);
  writeJson(path.join(outDir,"f.json"),facetsOf(docs));
  // Exact repeated-title edition lookup is independent of the lexical candidate
  // ceiling. Build only groups with distinct known period boundaries; do not
  // treat a metadata update or an unknown period as the newest observation.
  const titleGroups=new Map(),editionShards=new Map();
  docs.forEach((d,i)=>{const key=titleIdentity(d.t);if(!key||!key.includes(" "))return;const tc=details[i]?.tc||{};const rows=titleGroups.get(key)||titleGroups.set(key,[]).get(key);rows.push([i,tc.s||null,tc.e||null,!!tc.o]);});
  for(const [key,rows] of titleGroups){
    const publisherPeriods=new Map();
    for(const row of rows){if(!row[1]&&!row[2])continue;const d=docs[row[0]],pub=titleIdentity(d.p),periods=publisherPeriods.get(pub)||publisherPeriods.set(pub,new Set()).get(pub);periods.add(JSON.stringify(row.slice(1)));}
    if(![...publisherPeriods.values()].some(p=>p.size>1))continue;
    rows.sort((a,b)=>(b[2]||b[1]||"").localeCompare(a[2]||a[1]||"")||(b[1]||"").localeCompare(a[1]||"")||a[0]-b[0]);
    const shard=idShard(key),bucket=editionShards.get(shard)||editionShards.set(shard,Object.create(null)).get(shard);bucket[key]=rows;
  }
  for(const [shard,entries] of editionShards)writeJson(path.join(outDir,"e",shard+".json"),entries);
  writeJson(path.join(outDir,"manifest.json"),{...meta,edition_title_buckets:[...editionShards.keys()].sort()});
  return{docChunks:Math.ceil(docs.length/DOC_CHUNK),tokenShards:shards.size,idShards:idShards.size};
}

/**
 * Copies of one dataset (seriesId copy:…) in different catalogues: a copy that states no licence takes the one another copy states
 * (marked licenseFrom), and copies that state different licence families are all marked with the conflict, so nobody reuses the data
 * on the strength of the more permissive one without checking.
 */
export function copyLicences(items){
  const groups=new Map();for(const x of items)if(String(x.seriesId||"").startsWith("copy:"))(groups.get(x.seriesId)||groups.set(x.seriesId,[]).get(x.seriesId)).push(x);
  let filled=0,conflicts=0;
  for(const xs of groups.values()){
    const fam=x=>normalizeLicense(x.licenseUri||x.license).family,licensed=xs.filter(x=>(x.license||x.licenseUri)&&fam(x)!=="unknown");
    if(!licensed.length)continue;
    const families=new Set(licensed.map(fam));
    if(families.size>1){const list=licensed.map(x=>(normalizeLicense(x.licenseUri||x.license).label||x.license)+" ("+x.id+")");for(const x of xs)x.licenceConflict=list;conflicts++;continue}
    const src=licensed[0];
    for(const x of xs)if(!(x.license||x.licenseUri)||fam(x)==="unknown"){x.license=src.license||"";x.licenseUri=src.licenseUri||"";x.licenseFamily=src.licenseFamily||fam(src);x.licenseFrom=src.id;filled++}
  }
  return{filled,conflicts};
}

/** The hand-reviewed atlas assets as catalogue items (also read by scripts/probe-links.mjs). */
export async function loadCuratedItems(){
  const [{ASSETS},{EXTRA_ATLAS_ASSETS},{COMPLETENESS_ASSETS},{COMPLETENESS_ASSETS_V2},{COMPLETENESS_ASSETS_V3},{COMPLETENESS_ASSETS_V4},{SOURCES},{EXTRA_SOURCES}]=await Promise.all([
    import("../public/dataset-atlas-v1.mjs"),import("../public/dataset-atlas-extra-v1.mjs"),import("../public/dataset-atlas-completeness-v1.mjs"),import("../public/dataset-atlas-completeness-v2.mjs"),
    import("../public/dataset-atlas-completeness-v3.mjs"),import("../public/dataset-atlas-completeness-v4.mjs"),import("../public/data.mjs"),import("../public/deep-data.mjs")]);
  return [...curatedToItems([...ASSETS,...EXTRA_ATLAS_ASSETS,...COMPLETENESS_ASSETS,...COMPLETENESS_ASSETS_V2,...COMPLETENESS_ASSETS_V3,...COMPLETENESS_ASSETS_V4],[...SOURCES,...EXTRA_SOURCES]),...[...REVIEWED_PUBLICATIONS,...REVIEWED_APPLICATIONS].map(x=>structuredClone(x))];
}

async function main(){
  const idx=path.join(pub,"national-catalog.json"),national=[];
  if(fs.existsSync(idx))for(const c of JSON.parse(fs.readFileSync(idx,"utf8")).chunks||[])national.push(...JSON.parse(fs.readFileSync(path.join(pub,c.file),"utf8")).items||[]);
  const hvPath=path.join(pub,"harvested-catalog.json"),hv=fs.existsSync(hvPath)?JSON.parse(fs.readFileSync(hvPath,"utf8")):{items:[]};
  if(!national.length&&!hv.items.length)throw new Error("no catalogue files in public/; run harvest first");
  const items=mergeItems(national,hv.items||[]);
  const curated=await loadCuratedItems();
  // the weekly link check covers hand-reviewed links too (scripts/probe-links.mjs); a probe never demotes them except to "broken"
  const probeFile=path.resolve(pub,"../.cache/link-probe.jsonl");
  const fullFile=path.resolve(pub,"../.cache/full-check.jsonl");
  if(fs.existsSync(probeFile)||fs.existsSync(fullFile)){
    const {byUrl}=loadProbes(probeFile),formatEvidence=loadFormatEvidence([probeFile,fullFile]);
    const before=new Map(curated.map(it=>[it.id,it.tier]));
    annotateItems(curated,byUrl,null,formatEvidence);
    for(const it of curated)if(it.tier!=="broken"&&it.tier!=="ready"&&!it.formatMismatchUrls?.length)it.tier=before.get(it.id);
  }
  items.push(...curated);
  // one spelling per publisher across all sources (national, portals, curated)
  for(const it of items)it.provider=canonicalPublisher(it.provider);
  // a national record without a publisher can now be named from the portals too (a Fluvius file on opendata.fluvius.be)
  inferPublishers(items);
  unifyPublisherNames(items);
  // hand-reviewed assets name their publisher as the catalogue does ("Statbel, Belgian statistical office" -> "Statbel")
  const catalogueNames=new Set(items.filter(x=>!x.curated).map(x=>x.provider));
  for(const it of items)if(it.curated)it.provider=catalogueNameFor(it.provider,catalogueNames)||it.provider;
  // one portal dataset listed by several catalogues (and hand-reviewed) shows once in search, with "more in collection"
  groupPortalCopies(items);
  copyLicences(items);
  const {RELAY_INDEX}=await import("../relay-index.mjs");
  const reviewedPath=path.join(pub,"structured-data/property-counts/manifest.json");
  const observedCoverage=fs.existsSync(reviewedPath)?reviewedCoverage(JSON.parse(fs.readFileSync(reviewedPath,"utf8"))):{};
  const built=buildIndex(items,{relay:RELAY_INDEX,observedCoverage});
  const counts=scopeCounts(items),topics=datasetTopicCounts(built);
  // Quantify the changed policy on the actual merged catalogue, before file
  // evidence is backfilled. Counts are records, not verified observations.
  const currentYear=new Date().getUTCFullYear(),uncertain=built.docs.filter(d=>d.yb==="start_only");
  const affected=uncertain.filter(d=>d.y[0]<currentYear);
  const publisherCounts={};for(const d of affected)publisherCounts[d.p]=(publisherCounts[d.p]||0)+1;
  console.log("[coverage-audit] "+JSON.stringify({records:built.docs.length,start_only:uncertain.length,
    end_only:built.docs.filter(d=>d.yb==="end_only").length,explicit_ongoing:built.docs.filter(d=>d.yb==="ongoing_description").length,
    previously_inferred_current_year:affected.length,top_affected_publishers:Object.entries(publisherCounts).sort((a,b)=>b[1]-a[1]).slice(0,8)}));
  const indexJson=fs.existsSync(idx)?JSON.parse(fs.readFileSync(idx,"utf8")):{};
  const meta={server:"belgium-open-data",catalogue_built:hv.generatedAt||indexJson.generatedAt||null,records:built.docs.length,publishers:new Set(built.docs.map(d=>d.p).filter(Boolean)).size,curated_records:curated.length,ranges:built.ranges,
    scopes:Object.fromEntries(SCOPES.map(s=>[s.id,{label:s.label,hint:s.hint,count:counts[s.id]||0}])),
    dataset_topics_scope:"datasets",
    dataset_topics:Object.fromEntries(Object.entries(topics).sort((a,b)=>b[1]-a[1]).map(([id,n])=>[id,{label:TOPIC_LABELS[id],count:n}])),
    links_last_checked:indexJson.linkHealth?.at||hv.linkHealth?.at||null,
    // positions of the records search pins for common needs (public/dataset-authority-v1.mjs), so pinning costs no id-shard reads
    pins:Object.fromEntries(AUTHORITIES.flatMap(a=>a.ids).filter(id=>built.ids.has(id)).map(id=>[id,built.ids.get(id)])),
    tiers:Object.fromEntries(["ready","download","service","document","metadata","broken"].map(t=>[t,built.docs.filter(d=>d.tier===t).length]))};
  // ZIP_CANDIDATES=all: the index for read-zip-previews.mjs, which needs every archive that may hold a table
  if(process.env.ZIP_CANDIDATES!=="all"){
    const prepared=new Map(loadPrepared(path.resolve(__dirname,"../.cache/zip-previews.jsonl")).filter(r=>r.answer?.rows).sort((a,b)=>Date.parse(a.checkedAt)-Date.parse(b.checkedAt)).map(r=>[r.id,r])),dir=path.join(pub,"mcp-preview");
    built.details=built.details.map((x,i)=>withPrepared(built.docs[i],x,prepared));
    fs.rmSync(dir,{recursive:true,force:true});fs.mkdirSync(dir,{recursive:true});
    const byName=new Map([...prepared.values()].map(r=>[preparedName(r.key),r]));let n=0;
    for(const x of built.details)if(x.zp){const {checkedAt,answer}=byName.get(x.zp);fs.writeFileSync(path.join(dir,x.zp+".json"),JSON.stringify({checkedAt,answer}));n++}
    console.log("[mcp-index] "+n+" prepared ZIP previews");
  }
  const stats=writeIndex(path.join(pub,"mcp"),built,meta);
  // The website renders hand-reviewed assets from the atlas modules; give it the facts the index adds (licence, period, publisher name).
  const facts={};
  for(const it of built.ranked)if(it.curated)facts[it.id.replace(/^curated:/,"")]={publisher:it.provider,
    ...(it.license?{license:normalizeLicense(it.licenseUri||it.license).label||it.license,licenseFamily:normalizeLicense(it.licenseUri||it.license).family,licenseFrom:it.licenseFrom||"",...(it.licenseReviewed?{licenseUrl:it.licenseReviewed.url,licenseSays:it.licenseReviewed.says,licenseChecked:it.licenseReviewed.checked}:{}),...(it.licenseShare?{licenseShare:it.licenseShare}:{})}:{}),
    ...(it.temporal?{period:it.temporal}:{}),...(it.probe?{probe:it.probe}:{})};
  fs.writeFileSync(path.join(pub,"curated-facts.json"),JSON.stringify(facts));
  const bytes=fs.readdirSync(path.join(pub,"mcp"),{recursive:true}).reduce((n,f)=>{const p=path.join(pub,"mcp",f);return n+(fs.statSync(p).isFile()?fs.statSync(p).size:0)},0);
  console.log("[mcp-index] "+built.docs.length+" records ("+curated.length+" curated), "+stats.docChunks+" doc chunks, "+stats.tokenShards+" token shards, "+stats.idShards+" id shards, "+(bytes/1048576).toFixed(1)+" MiB");
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))main();
