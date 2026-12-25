// Builds relay-index.mjs: the allow-list of CSV/TSV files the Worker may fetch for the browser relay and the MCP preview_dataset tool.
// Each approved HTTPS URL gets an opaque id (f_ + 32 hex of its SHA-256); clients only ever send that id, never a URL.
// Shared by scripts/harvest.mjs (after a fresh harvest) and scripts/snapshot.mjs (after downloading a deployed catalogue).
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { distributionKind,isPreviewableService } from "./distribution-kind.mjs";
import { fileURLToPath } from "node:url";
import { isWorkbookFile } from "../workbook-preview.mjs";
import { NO_TABLE } from "../archive-contents.mjs";
import { ASSETS } from "../public/dataset-atlas-v1.mjs";
import { EXTRA_ATLAS_ASSETS } from "../public/dataset-atlas-extra-v1.mjs";
import { COMPLETENESS_ASSETS } from "../public/dataset-atlas-completeness-v1.mjs";
import { COMPLETENESS_ASSETS_V2 } from "../public/dataset-atlas-completeness-v2.mjs";
import { COMPLETENESS_ASSETS_V3 } from "../public/dataset-atlas-completeness-v3.mjs";
import { COMPLETENESS_ASSETS_V4 } from "../public/dataset-atlas-completeness-v4.mjs";

const __dirname=path.dirname(fileURLToPath(import.meta.url));
export const RELAY_INDEX_PATH=path.resolve(__dirname,"../relay-index.mjs");
export const CURATED_RELAY_ASSETS=[...ASSETS,...EXTRA_ATLAS_ASSETS,...COMPLETENESS_ASSETS,...COMPLETENESS_ASSETS_V2,...COMPLETENESS_ASSETS_V3,...COMPLETENESS_ASSETS_V4];

const clean=s=>String(s??"").replace(/\s+/g," ").trim();
export const relayId=url=>"f_"+createHash("sha256").update(String(url)).digest("hex").slice(0,32);
const relayDistributionParts=d=>Array.isArray(d)
  ?{name:d[0]||"",format:d[1]||"",access:d[3]||"",url:d[4]||"",byteSize:Number.isFinite(Number(d[5]))?Number(d[5]):null}
  :{name:d?.name||"",format:d?.format||"",access:d?.access||"",url:d?.url||"",byteSize:Number.isFinite(Number(d?.byteSize))?Number(d.byteSize):null};
const safeRelayUrl=value=>{
  try{
    const u=new URL(String(value||""));
    if(u.protocol!=="https:"||u.username||u.password)return null;
    const h=u.hostname.toLowerCase().replace(/^\[|\]$/g,"").replace(/\.$/,"");
    if(!h||h==="localhost"||h.endsWith(".localhost")||h.endsWith(".local")||h.endsWith(".internal"))return null;
    return u;
  }catch{return null}
};
const relayableDistribution=d=>{
  const x=relayDistributionParts(d),u=safeRelayUrl(x.url);if(!u||(!["download","declared_download"].includes(distributionKind(x,Array.isArray(d)))&&!isPreviewableService(x)))return false;
  const hay=(x.name+" "+x.format+" "+u.pathname).toLowerCase();
  return /\b(?:csv|tsv)\b|file-type\/(?:csv|tsv)|\.(?:csv|tsv)$/.test(hay);
};
// These hosts refuse automated requests; do not add their files.
const REFUSING_HOSTS=new Set(["www.sodha.be","datasets.omgeving.vlaanderen.be"]);
// Excel files are read only by preview_dataset on the server, and only for records without a CSV/TSV file; the browser relay does not serve them.
const workbookDistribution=d=>{
  const x=relayDistributionParts(d),u=safeRelayUrl(x.url);return !!u&&!REFUSING_HOSTS.has(u.hostname)&&["download","declared_download"].includes(distributionKind(x,Array.isArray(d)))&&isWorkbookFile(x);
};
// Forms without a table a preview can show, when the file name says so (Esri databases, images, CAD drawings, Access).
const NO_TABLE_NAME=/file_?gdb|fgdb|[._]gdb|geo_?tiff?|[._-]tiff?(?![a-z])|\becw|coverage|accdb|\.mdb|netex|[._]dwg|[._]dxf/i;
// ZIP files: the table inside is read on the server (zip-preview.mjs). Archives checked to hold no table (images, Esri databases) are left out.
const ACCESS=new Set(Object.keys(JSON.parse(fs.readFileSync(path.resolve(__dirname,"../public/previews/access-v1.json"),"utf8")).files));
const archiveDistribution=(d,item)=>{
  const x=relayDistributionParts(d),u=safeRelayUrl(x.url);if(!u||REFUSING_HOSTS.has(u.hostname)||!["download","declared_download"].includes(distributionKind(x,Array.isArray(d)))||!(/^(?:zip|application\/zip)$/i.test(clean(x.format))&&!/\.(?!zip$)[a-z0-9]{2,5}$/i.test(u.pathname)||/\.zip$/i.test(u.pathname)))return false;
  return !NO_TABLE_NAME.test(u.pathname)&&!NO_TABLE.has(u.href)&&!NO_TABLE.has(x.url)&&!ACCESS.has(x.url);
};
function relayHosts(host){
  const h=String(host||"").toLowerCase().replace(/\.$/,"");
  if(h==="pensionstat.be")return[h,"www."+h]; // its files redirect to the www address
  return h?[h]:[];
}

/** Items are catalogue records with `distributions` (objects, or the thin national array form). Returns the sorted index object. */
export function buildRelayIndex(items){
  const entries=new Map(),datasets=new Set();
  for(const item of items||[]){
    let matched=false;const all=item?.distributions||[],delimited=all.some(relayableDistribution);
    for(const d of all){
      const workbook=!delimited&&workbookDistribution(d),archive=!delimited&&!workbook&&archiveDistribution(d,item);if(!workbook&&!archive&&!relayableDistribution(d))continue;
      const {url,format,byteSize}=relayDistributionParts(d),u=safeRelayUrl(url),id=relayId(url);
      if(!u)continue;matched=true;
      const existing=entries.get(id);
      if(existing&&existing.url!==String(url))throw new Error("relay id collision for "+id);
      const knownSizes=[existing?.byteSize,byteSize].filter(x=>Number.isFinite(x)&&x>=0);
      entries.set(id,{url:String(url),hosts:relayHosts(u.hostname),format:clean(format||existing?.format||"CSV"),byteSize:knownSizes.length?Math.max(...knownSizes):null,...(workbook&&(!existing||existing.workbook)?{workbook:true}:{}),...(archive&&(!existing||existing.archive)?{archive:true}:{})});
    }
    if(matched)datasets.add(item.id||item.datasetId||item.title);
  }
  let knownSmall=0,knownLarge=0,unknownSize=0;
  for(const entry of entries.values())entry.byteSize==null?unknownSize++:entry.byteSize<=8*1024*1024?knownSmall++:knownLarge++;
  return{index:Object.fromEntries([...entries.entries()].sort(([a],[b])=>a.localeCompare(b))),stats:{entries:entries.size,datasets:datasets.size,knownSmall,knownLarge,unknownSize}};
}

export function writeRelayIndex(items,file=RELAY_INDEX_PATH){
  const {index,stats}=buildRelayIndex([...CURATED_RELAY_ASSETS,...(items||[])]);
  fs.writeFileSync(file,"// Generated by scripts/relay-index-lib.mjs. Do not edit manually.\nexport const RELAY_INDEX=Object.freeze("+JSON.stringify(index)+");\n");
  console.log("[relay-index] wrote "+stats.entries+" unique approved CSV/TSV relay targets across "+stats.datasets+" catalogue records; unique known ≤8 MiB "+stats.knownSmall+", unique known >8 MiB "+stats.knownLarge+", unique unknown size "+stats.unknownSize);
  return stats;
}
