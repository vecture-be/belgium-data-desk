// Polite link + format probe for catalogue distributions.
//   node scripts/probe-links.mjs [--out .cache/link-probe.jsonl] [--limit 500] [--formats CSV,TSV,...] [--curated-only]
// Reads the harvested catalogue from public/, fetches the first 32 KiB of each file (256 KiB for CSV/TSV, which also yields the column profile behind the dataset
// cards, scripts/dataset-card.mjs) with a Range GET, and records
// whether the link answers, what the bytes look like, and which browser-relevant headers it sends.
// Resumable: URLs already present in --out are skipped. Intended for the self-hosted runner or a laptop, never a Worker.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { interpretProbe, probeIsConclusive } from "./curate.mjs";
import { encodingFor } from "./tabular-profile.mjs";
import { profileColumns, setNisReference } from "./dataset-card.mjs";
import { loadCuratedItems } from "./build-mcp-index.mjs";
import { canonicalFormat } from "./national-dcat.mjs";
import {spatialPrefixEvidence} from "./spatial-prefix-evidence.mjs";

const __dirname=path.dirname(fileURLToPath(import.meta.url)),pub=path.resolve(__dirname,"../public");
const args=Object.fromEntries(process.argv.slice(2).reduce((a,x,i,all)=>x.startsWith("--")?[...a,[x.slice(2),all[i+1]&&!all[i+1].startsWith("--")?all[i+1]:"1"]]:a,[]));
const outFile=path.resolve(args.out||path.join(__dirname,"../.cache/link-probe.jsonl")),limit=Number(args.limit||0);
const FORMATS=new Set((args.formats||"CSV,TSV,JSON,GeoJSON,XLSX,XLS,Parquet,XML,LDES,GML,KML,GeoPackage,Shapefile,GEOTIFF,ZIP,WFS,WMS,WMTS,WCS").split(","));
const UA="Belgium-Data-Desk-QA/1.0 (+https://data.vecture.be)";

export function sniff(buf){
  const head=Buffer.from(buf.subarray(0,16)),text=Buffer.from(buf.subarray(0,2048)).toString("utf8"),lead=text.trimStart().slice(0,300).toLowerCase();
  if(head[0]===0x50&&head[1]===0x4b)return"zip/xlsx";
  if(head.subarray(0,4).toString()==="PAR1")return"parquet";
  if(head[0]===0xd0&&head[1]===0xcf)return"ole/xls";
  if(/^<!doctype html|^<html|<head|<body/.test(lead))return"html";
  if(/^<\?xml|^<[a-z]/.test(lead))return"xml";
  if(/^[[{]/.test(lead))return"json";
  if(/^%pdf/.test(lead))return"pdf";
  if(text.includes("\n")&&/[,;\t|]/.test(text.split("\n")[0]))return"delimited";
  return"text/other";
}
// Hand-reviewed links are often landing pages or APIs rather than files: those are checked for answering only (format "PAGE").
// A declared format counts only when the URL is a file (extension or download/format parameter): the atlas lists landing pages
// such as ".../fietstellingen/index.html" under "CSV", and their HTML is not a format mismatch.
const FILE_URL=/\.(csv|tsv|json|geojson|xlsx?|zip|parquet|xml|gml|kml|gpkg|shp|tiff?)(\?|$)|[?&](format|f|outputformat)=|\/download\b|@@download/i;
const spatialFormats=new Set(["WFS","WMS","WMTS","WCS"]);
export const curatedFormat=(f,url)=>{const c=canonicalFormat(f||"",url||"");return FORMATS.has(c)&&(FILE_URL.test(url||"")||spatialFormats.has(c))?c:"PAGE"};
/** The URL to check for a hand-reviewed link: never an API template ("…/{objectId}"); an OGC service is asked for its capabilities. */
export function curatedProbeUrl(url){
  if(/[{}]/.test(url))return null;
  try{
    const u=new URL(url),q=new Map([...u.searchParams].map(([k,v])=>[k.toLowerCase(),v]));
    const svc=(q.get("service")||/\/(wfs|wms|wmts|wcs)(?:\/|$)/i.exec(u.pathname)?.[1]||/\/(WFS|WMS)Server(?:\/|$)/i.exec(u.pathname)?.[1]||"").toUpperCase();
    if(spatialFormats.has(svc)&&!q.has("request")){
      if(!q.has("service"))u.searchParams.set("service",svc);
      u.searchParams.set("request","GetCapabilities");
      return u.toString();
    }
  }catch{}
  return url;
}
export async function loadCuratedWork(){
  const out=[];
  for(const it of await loadCuratedItems())for(const d of it.distributions||[]){
    const u=d?.url&&/^https:\/\//i.test(d.url)?curatedProbeUrl(d.url):null;
    if(u)out.push({url:d.url,probeUrl:u,fmt:curatedFormat(d.format,d.url),ds:it.id,prov:it.provider});
  }
  return out;
}
async function loadWork(){
  const items=[];
  const idx=path.join(pub,"national-catalog.json");
  if(fs.existsSync(idx)){
    const index=JSON.parse(fs.readFileSync(idx,"utf8"));
    for(const c of index.chunks||[])items.push(...JSON.parse(fs.readFileSync(path.join(pub,c.file),"utf8")).items||[]);
  }
  const hv=path.join(pub,"harvested-catalog.json");
  if(fs.existsSync(hv))items.push(...(JSON.parse(fs.readFileSync(hv,"utf8")).items||[]));
  const seen=new Map();
  for(const it of items)for(const d of it.distributions||[]){
    if(!d?.url||!/^https:\/\//i.test(d.url)||seen.has(d.url))continue;
    const fmt=FORMATS.has(d.format)?d.format:/^(?:geo ?tiff?|tiff?)$/i.test(d.format||"")?"GEOTIFF":null;
    if(!fmt||!FORMATS.has(fmt))continue;
    const probeUrl=spatialFormats.has(fmt)?curatedProbeUrl(d.url):d.url;
    if(probeUrl)seen.set(d.url,{url:d.url,probeUrl,fmt,ds:it.id,prov:it.provider});
  }
  for(const w of await loadCuratedWork())if(!seen.has(w.url))seen.set(w.url,w);
  return [...seen.values()];
}
const SNIFF_BYTES=32768,PROFILE_BYTES=256*1024;
const LDES_ACCEPT="application/ld+json, text/turtle;q=0.9, */*;q=0.1",LDES_TERMS=/w3id\.org\/(ldes|tree)|ldes#|\bldes:EventStream|"EventStream"|\btree:(relation|member|view|node|Node)/;
const TRANSIENT=/^(UND_ERR_CONNECT_TIMEOUT|ECONNRESET|ECONNREFUSED|ETIMEDOUT|EAI_AGAIN|UND_ERR_SOCKET|TimeoutError|AbortError|HTTP 429|HTTP 502|HTTP 503|HTTP 504)$/;
const REFUSAL=/^(UND_ERR_CONNECT_TIMEOUT|ECONNREFUSED|ETIMEDOUT|EAI_AGAIN|UND_ERR_SOCKET|TimeoutError|AbortError|HTTP 401|HTTP 403|HTTP 429|HTTP 503)$/,REFUSE_AFTER=8;
const failureKey=r=>r.error||(r.status>=400?"HTTP "+r.status:null);
const hostOf=u=>{try{return new URL(u).host}catch{return"bad"}};

/** Tracks consecutive host refusals so cloud-blocked or rate-limited hosts are not hammered. */
export function createHostGate({after=REFUSE_AFTER}={}){
  const s=new Map();
  return{
    record(host,r){
      const x=s.get(host)||{n:0,ok:false,first:null};
      const k=failureKey(r);
      if(!k)x.ok=true;
      else if(REFUSAL.test(k)){x.n++;x.first=x.first||k}
      else x.n=0;
      s.set(host,x);
    },
    refused(host){const x=s.get(host);return x&&!x.ok&&x.n>=after?x.first:null},
  };
}

export async function probe(w,{fetchImpl=fetch,timeoutMs=20000}={}){
  const t0=Date.now(),r={url:w.url,fmt:w.fmt,ds:w.ds,prov:w.prov,...(w.probeUrl&&w.probeUrl!==w.url?{probe_url:w.probeUrl}:{})};
  // LDES pages can put their stream vocabulary after large JSON-LD contexts or members: read 128 KiB
  const want=w.fmt==="CSV"||w.fmt==="TSV"?PROFILE_BYTES:w.fmt==="LDES"?128*1024:SNIFF_BYTES;
  try{
    const res=await fetchImpl(w.probeUrl||w.url,{headers:{range:"bytes=0-"+(want-1),"user-agent":UA,accept:w.fmt==="LDES"?LDES_ACCEPT:"*/*"},redirect:"follow",signal:AbortSignal.timeout(timeoutMs)});
    r.status=res.status;r.finalHost=new URL(res.url||w.probeUrl||w.url).host;
    r.ct=(res.headers.get("content-type")||"").split(";")[0].trim().toLowerCase();
    const cr=res.headers.get("content-range"),cl=res.headers.get("content-length"),identity=!res.headers.get("content-encoding")||res.headers.get("content-encoding")==="identity";
    const m=/^bytes (\d+)-(\d+)\/(\d+|\*)$/i.exec(cr||""),rangeLength=m?Number(m[2])+1:null,rangeTotal=m&&m[3]!=="*"?Number(m[3]):null;
    const validRange=!!m&&identity&&Number(m[1])===0&&Number.isSafeInteger(rangeLength)&&rangeLength>0&&(rangeTotal===null||Number.isSafeInteger(rangeTotal)&&rangeTotal>=rangeLength)&&(!cl||Number(cl)===rangeLength);
    r.total=res.status===206&&validRange?rangeTotal:res.status===200&&identity&&cl?Number(cl):null;
    r.range=res.status===206;r.lastModified=res.headers.get("last-modified")||null;r.cors=res.headers.get("access-control-allow-origin")||null;
    if(!res.ok){
      try{await res.body?.cancel()}catch{}
      r.ms=Date.now()-t0;r.checkedAt=new Date().toISOString();
      return r;
    }
    if(res.status===206&&!validRange){await res.body?.cancel().catch(()=>{});r.error="unverified initial Content-Range";r.ms=Date.now()-t0;r.checkedAt=new Date().toISOString();return r}
    const reader=res.body.getReader(),chunks=[];let n=0,eof=false;
    while(n<=want){const {done,value}=await reader.read();if(done){eof=true;break}const keep=Math.min(want-n,value.length);if(keep>0)chunks.push(value.subarray(0,keep));n+=value.length;if(n>want)break}
    const expected=res.status===206?rangeLength:r.total;
    if(expected!==null&&expected!==undefined&&(n>expected||eof&&n!==expected)){await reader.cancel().catch(()=>{});r.error="incomplete or inconsistent HTTP body";r.ms=Date.now()-t0;r.checkedAt=new Date().toISOString();return r}
    r.complete=eof&&(res.status===200||res.status===206&&rangeTotal!==null&&rangeLength===rangeTotal);
    try{await reader.cancel()}catch{}
    const buf=Buffer.concat(chunks.map(c=>Buffer.from(c))).subarray(0,want);r.bytes=buf.length;r.sniff=sniff(buf);
    // Record independent bounded evidence even for a mislabeled distribution.
    const spatial=spatialPrefixEvidence(buf,{complete:r.complete});
    if(spatial)r.spatial=spatial;
    // an LDES endpoint answers with a stream description: LDES or TREE vocabulary (https://w3id.org/ldes, https://w3id.org/tree)
    if(w.fmt==="LDES"&&LDES_TERMS.test(buf.toString("utf8")))r.sniff="ldes";
    if(r.sniff==="delimited"){
      const first=buf.toString("utf8").split(/\r?\n/).filter(Boolean)[0]||"";
      const best=[",",";","\t","|"].map(d=>[d,first.split(d).length]).sort((a,b)=>b[1]-a[1])[0];r.delim=best[0];r.cols=best[1];
      if(res.status>=200&&res.status<300)r.profile=profileFile(buf,r,w);
    }
  }catch(e){r.error=String(e.cause?.code||e.name||"error")}
  r.ms=Date.now()-t0;r.checkedAt=new Date().toISOString();return r;
}
function profileFile(buf,r,w){
  try{
    const {encoding,skip}=encodingFor(buf),text=new TextDecoder(encoding).decode(buf.subarray(skip));
    // the whole file was read when the server sent less than asked and no larger total
    const total=r.complete?buf.length:null;
    return profileColumns(text,{url:w.url,format:w.fmt,bytesRead:buf.length,totalBytes:total});
  }catch(e){return{error:String(e.message||e).slice(0,120)}}
}

export async function runProbes(work,{outStream=null,fetchImpl=fetch,timeoutMs=20000,retryDelayMs=2000,refuseAfter=REFUSE_AFTER,concurrency=3,onProgress=null}={}){
  const byHost=new Map();
  for(const w of work){const h=hostOf(w.url);(byHost.get(h)||byHost.set(h,[]).get(h)).push(w)}
  const gate=createHostGate({after:refuseAfter});
  const stats={probed:0,retried:0,ok:0,formatMismatch:0,broken:0,inconclusive:0,hostRefused:0,refused:{}};
  const recordLine=raw=>{
    const row={...raw,...interpretProbe(raw),url:raw.url,fmt:raw.fmt};
    if(outStream)outStream.write(JSON.stringify(row)+"\n");
    stats.probed++;
    if(raw.retried)stats.retried++;
    if(row.ok){stats.ok++;if(row.formatMatch===false)stats.formatMismatch++}
    else if(raw.error==="host_refused"){stats.hostRefused++;stats.inconclusive++;const h=hostOf(raw.url);stats.refused[h]=(stats.refused[h]||0)+1}
    else if(probeIsConclusive(raw))stats.broken++;
    else stats.inconclusive++;
    if(onProgress)onProgress(stats.probed);
    return row;
  };
  const results=[];
  const lane=async(h,q)=>{
    while(q.length){
      const w=q.shift();
      const refusedWith=gate.refused(h);
      if(refusedWith){
        results.push(recordLine({url:w.url,fmt:w.fmt,ds:w.ds,prov:w.prov,error:"host_refused",refused_with:refusedWith,ms:0,checkedAt:new Date().toISOString()}));
        continue;
      }
      let r=await probe(w,{fetchImpl,timeoutMs});
      const fk=failureKey(r);
      if(fk&&TRANSIENT.test(fk)){
        if(retryDelayMs>0)await new Promise(z=>setTimeout(z,retryDelayMs));
        const r2=await probe(w,{fetchImpl,timeoutMs});
        if(!failureKey(r2))r2.retried=true;
        r=r2;
      }
      gate.record(h,r);
      results.push(recordLine(r));
    }
  };
  const lanes=[];for(const [h,q] of byHost)for(let i=0;i<concurrency;i++)lanes.push(lane(h,q));   // at most N concurrent requests per host
  await Promise.all(lanes);
  return{stats,results};
}

async function main(){
  fs.mkdirSync(path.dirname(outFile),{recursive:true});
  // municipality code list for NIS detection in column profiles (committed with the Statbel tables)
  setNisReference(JSON.parse(fs.readFileSync(path.join(pub,"statbel/places-v1.json"),"utf8")).places);
  const done=new Set();
  if(fs.existsSync(outFile))for(const l of fs.readFileSync(outFile,"utf8").split("\n")){try{done.add(JSON.parse(l).url)}catch{}}
  // --curated-only checks just the hand-reviewed links (a quick run after the atlas changes)
  let work=(args["curated-only"]?[...new Map((await loadCuratedWork()).map(w=>[w.url,w])).values()]:await loadWork()).filter(w=>!done.has(w.url));
  if(limit)work=work.slice(0,limit);
  const out=fs.createWriteStream(outFile,{flags:"a"});
  const {stats}=await runProbes(work,{
    outStream:out,
    onProgress:n=>{if(n%500===0)console.error(n+"/"+work.length)},
  });
  await new Promise(r=>out.end(r));
  console.log("probed "+stats.probed+" URLs -> "+outFile);
  console.log("[link-health] "+JSON.stringify(stats));
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))main();
