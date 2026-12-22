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
// Map services and spatial files are checked for hand-reviewed records only: adding every harvested one
// would multiply the requests to the same publisher hosts. Pass --formats to check them all.
const BULK_FORMATS=new Set((args.formats||"CSV,TSV,JSON,GeoJSON,XLSX,XLS,Parquet,XML,LDES").split(","));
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
const NEVER_ASK=new Set(["www.sodha.be","datasets.omgeving.vlaanderen.be"]);   // they refuse automated requests
/** One link that shows whether a dataset without table files is reachable: a data file first, else its own page. Map services are left to the column reader. */
export function fallbackLink(item){
  const rank=f=>/^(gml|kml|geopackage|shapefile|geotiff|zip|dwca)$/i.test(f)?0:/^(html|pdf|esri rest)$/i.test(f)?1:9,out=[];
  for(const d of item.distributions||[]){
    let u;try{u=new URL(d?.url||"")}catch{continue}
    const r=rank(String(d.format||"").trim());
    if(u.protocol!=="https:"||NEVER_ASK.has(u.hostname)||r>1||u.pathname.length<2||/[{}]/.test(d.url)||/\/wms\b|service=w|request=/i.test(d.url))continue;
    out.push([r,{url:d.url,probeUrl:d.url,fmt:"PAGE",ds:item.id,prov:item.provider}]);
  }
  return out.sort((a,b)=>a[0]-b[0])[0]?.[1]||null;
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
    if(!fmt||!BULK_FORMATS.has(fmt))continue;
    const probeUrl=spatialFormats.has(fmt)?curatedProbeUrl(d.url):d.url;
    if(probeUrl)seen.set(d.url,{url:d.url,probeUrl,fmt,ds:it.id,prov:it.provider});
  }
  // a dataset with no file of the kinds above: check one link, so that every dataset has an answer to "does it work?"
  for(const it of items){
    if(it.dataKind&&it.dataKind!=="dataset"||(it.distributions||[]).some(d=>seen.has(d?.url)))continue;
    const w=fallbackLink(it);if(w)seen.set(w.url,w);
  }
  for(const w of await loadCuratedWork())if(!seen.has(w.url))seen.set(w.url,w);
  return [...seen.values()];
}
const SNIFF_BYTES=32768,PROFILE_BYTES=256*1024;
const LDES_ACCEPT="application/ld+json, text/turtle;q=0.9, */*;q=0.1",LDES_TERMS=/w3id\.org\/(ldes|tree)|ldes#|\bldes:EventStream|"EventStream"|\btree:(relation|member|view|node|Node)/;
const TRANSIENT=/^(ERR_SSL_TLSV1_ALERT_INTERNAL_ERROR|UND_ERR_CONNECT_TIMEOUT|ECONNRESET|ECONNREFUSED|ETIMEDOUT|EAI_AGAIN|UND_ERR_SOCKET|TimeoutError|AbortError|HTTP 429|HTTP 502|HTTP 503|HTTP 504)$/;
const REFUSAL=/^(ERR_SSL_TLSV1_ALERT_INTERNAL_ERROR|UND_ERR_CONNECT_TIMEOUT|ECONNREFUSED|ETIMEDOUT|EAI_AGAIN|UND_ERR_SOCKET|TimeoutError|AbortError|HTTP 401|HTTP 403|HTTP 429|HTTP 503)$/,REFUSE_AFTER=8;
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

/** Retry-After as milliseconds (seconds or an HTTP date), null when absent or unusable. */
export function retryAfterMs(value,now=Date.now()){
  const v=String(value??"").trim();if(!v)return null;
  const ms=/^\d+$/.test(v)?Number(v)*1000:Date.parse(v)-now;
  return Number.isFinite(ms)?Math.max(0,ms):null;
}

/** Opendatasoft portals say when a used-up daily quota comes back, and whether it covers the portal or only one dataset. Null for anything else. */
export function quotaOf(text){
  let j;try{j=JSON.parse(text)}catch{return null}
  const resetAt=Date.parse(j?.reset_time);
  return Number.isFinite(resetAt)&&Number(j.call_limit)>0?{scope:/on this dataset/i.test(String(j.error))?"dataset":"host",resetAt}:null;
}
/** What a host says when it asks us to slow down: its quota headers and the start of its message, so a refusal can be explained afterwards. */
async function objection(res,r){
  const left=res.headers.get("x-ratelimit-remaining"),reset=res.headers.get("x-ratelimit-reset"),retry=res.headers.get("retry-after");let text="";
  try{const reader=res.body?.getReader();if(reader){const {value}=await reader.read();const raw=new TextDecoder().decode((value||new Uint8Array()).subarray(0,2000));r.quota=quotaOf(raw);text=raw.slice(0,600).replace(/<[^>]*>/g," ").replace(/\s+/g," ").trim().slice(0,200);await reader.cancel()}}catch{}
  r.objection=[left!==null&&"requests left "+left,reset&&"reset "+reset,retry&&"retry after "+retry,text].filter(Boolean).join("; ")||"no reason given";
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
    if(res.status===429||res.status===503){const wait=retryAfterMs(res.headers.get("retry-after"));if(wait!==null)r.retryAfterMs=wait}
    r.range=res.status===206;r.lastModified=res.headers.get("last-modified")||null;r.cors=res.headers.get("access-control-allow-origin")||null;
    if(!res.ok){
      if(res.status===429||res.status===503)await objection(res,r);
      else try{await res.body?.cancel()}catch{}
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

const THROTTLED=/^HTTP (429|503)$/,DENIED=/^HTTP (401|403)$/;
const sleepMs=ms=>new Promise(z=>setTimeout(z,ms));
/** At most `max` holders at a time. Connecting to every host at once starved the event loop and made healthy hosts look unreachable. */
export function limiter(max){
  let free=max;const waiting=[];
  return async fn=>{
    if(free>0)free--;else await new Promise(z=>waiting.push(z));
    try{return await fn()}finally{const next=waiting.shift();if(next)next();else free++}
  };
}

/**
 * Probe every link, politely.
 * - at most `maxConcurrent` requests in total and `concurrency` per host;
 * - a throttled host (429/503) is slowed down for the rest of the run: wait as long as it asks (Retry-After, capped) or back off, then
 *   continue one request at a time. The gap between requests grows with each objection and shrinks again while the host answers. Throttling is an instruction to slow down, not a refusal;
 * - a host that never answers is set aside after `refuseAfter` failures and tried once more at the end, one request at a time.
 *   Only 401/403 is taken as a final no on the first pass;
 * - nothing starts after `deadlineMs`: what is left is recorded as not_checked, which says nothing about the link.
 */
export async function runProbes(work,{outStream=null,fetchImpl=fetch,timeoutMs=20000,retryDelayMs=2000,refuseAfter=REFUSE_AFTER,concurrency=3,maxConcurrent=24,maxBackoffMs=60000,maxGapMs=8000,throttleRetries=4,deadlineMs=Infinity,onProgress=null}={}){
  const byHost=new Map(),startedAt=Date.now(),slot=limiter(maxConcurrent),orderOf=new WeakMap();
  for(const w of work){const h=hostOf(w.url);(byHost.get(h)||byHost.set(h,[]).get(h)).push(w)}
  const stats={probed:0,retried:0,ok:0,formatMismatch:0,broken:0,inconclusive:0,hostRefused:0,notChecked:0,throttled:0,secondPassHosts:0,refused:{},refusedWith:{},throttledHosts:{},quotaUsedUp:{},objections:{},inconclusiveWith:{}};
  const recordLine=raw=>{
    const row={...raw,...interpretProbe(raw),url:raw.url,fmt:raw.fmt};
    if(outStream)outStream.write(JSON.stringify(row)+"\n");
    stats.probed++;
    if(raw.retried)stats.retried++;
    if(row.ok){stats.ok++;if(row.formatMatch===false)stats.formatMismatch++}
    else if(raw.error==="host_refused"){stats.hostRefused++;stats.inconclusive++;const h=hostOf(raw.url);stats.refused[h]=(stats.refused[h]||0)+1;stats.refusedWith[h]=raw.refused_with}
    else if(raw.error==="not_checked"){stats.notChecked++;stats.inconclusive++}
    else if(probeIsConclusive(raw))stats.broken++;
    else{stats.inconclusive++;const k=failureKey(raw);stats.inconclusiveWith[k]=(stats.inconclusiveWith[k]||0)+1}
    if(onProgress)onProgress(stats.probed);
    return row;
  };
  const results=[],emit=r=>results.push(recordLine(r));
  const skipped=(w,error,extra={})=>({url:w.url,fmt:w.fmt,ds:w.ds,prov:w.prov,error,...extra,ms:0,checkedAt:new Date().toISOString()});
  const late=()=>Date.now()-startedAt>=deadlineMs;

  async function runHost(h,queue,{lanes,final}){
    const gate=createHostGate({after:refuseAfter});
    const pace={gapMs:0,nextAt:0,strikes:0,slow:false,answered:0,slowedAt:-1},setAside=[],failures=new Set();
    const turn=async()=>{   // reserve this host's next start time, then wait for it
      const at=Math.max(Date.now(),pace.nextAt);pace.nextAt=at+pace.gapMs;
      if(at>Date.now())await sleepMs(at-Date.now());
    };
    let asked=0,quotaUntil=0;
    const oneAtATime=limiter(1);
    const send=async w=>{await turn();const order=++asked,r=await slot(()=>probe(w,{fetchImpl,timeoutMs}));orderOf.set(r,order);return r};
    // once a host has objected, retries from the lanes that were already running queue up too
    const ask=w=>pace.slow?oneAtATime(()=>send(w)):send(w);
    const throttle=r=>{
      stats.throttled++;stats.objections[h]??=r.objection;stats.throttledHosts[h]=(stats.throttledHosts[h]||0)+1;pace.slow=true;pace.answered=0;
      // requests already under way when the host first objected are one objection, not several
      const fresh=orderOf.get(r)>pace.slowedAt;if(fresh){pace.strikes++;pace.slowedAt=asked}
      const wait=Math.min(maxBackoffMs,r.retryAfterMs??retryDelayMs*2**(pace.strikes-1));
      if(fresh)pace.gapMs=Math.min(maxGapMs,Math.max(retryDelayMs/8,pace.gapMs*2));
      pace.nextAt=Math.max(pace.nextAt,Date.now()+wait);
    };
    const usedUp=r=>!!r.quota&&r.quota.resetAt-Date.now()>maxBackoffMs;
    const lane=async n=>{
      while(queue.length){
        if(pace.slow&&n>0)return;   // a throttled host continues in one lane
        const w=queue.shift();
        if(late()){emit(skipped(w,"not_checked"));continue}
        if(Date.now()<quotaUntil){emit(skipped(w,"not_checked",{quota_reset:new Date(quotaUntil).toISOString()}));continue}
        const refusedWith=gate.refused(h);
        if(refusedWith){
          if(final||[...failures].every(k=>DENIED.test(k)))emit(skipped(w,"host_refused",{refused_with:refusedWith}));
          else setAside.push(w);
          continue;
        }
        let r=await ask(w),k=failureKey(r),retried=false;
        for(let i=0;k&&THROTTLED.test(k)&&i<throttleRetries&&!usedUp(r)&&!gate.refused(h)&&!late();i++){throttle(r);retried=true;r=await ask(w);k=failureKey(r)}
        // a quota that only returns hours from now: nothing to wait for, and it says nothing about the link
        if(usedUp(r)){
          const reset=new Date(r.quota.resetAt).toISOString();
          stats.throttled++;stats.throttledHosts[h]=(stats.throttledHosts[h]||0)+1;stats.objections[h]??=r.objection;
          if(r.quota.scope==="host"){quotaUntil=r.quota.resetAt;stats.quotaUsedUp[h]=reset}
          emit(skipped(w,"not_checked",{quota_reset:reset}));continue;
        }
        if(k&&TRANSIENT.test(k)&&!retried){
          if(retryDelayMs>0)await sleepMs(retryDelayMs);
          retried=true;r=await ask(w);k=failureKey(r);
        }
        if(!k){pace.strikes=0;if(pace.gapMs&&++pace.answered%10===0)pace.gapMs*=0.75;if(retried)r.retried=true}else failures.add(k);
        gate.record(h,r);
        // an unanswered link of a silent host is asked again in the second pass rather than recorded now
        if(k&&!final&&REFUSAL.test(k)&&!DENIED.test(k))setAside.push(w);
        else emit(r);
      }
    };
    await Promise.all(Array.from({length:lanes},(_,n)=>lane(n)));
    return setAside;
  }

  const again=[];
  await Promise.all([...byHost].map(async([h,q])=>{const left=await runHost(h,q,{lanes:concurrency,final:false});if(left.length)again.push([h,left])}));
  stats.secondPassHosts=again.length;
  await Promise.all(again.map(([h,q])=>runHost(h,q,{lanes:1,final:true})));
  return{stats,results};
}

/**
 * Keep the last conclusive result of links this run could not judge (host silent, throttled, not reached), with its original date.
 * Results older than `maxAgeDays` are dropped: a link nobody has seen working for that long is unknown again.
 */
export function carryForward(currentRows,previousRows,{now=Date.now(),maxAgeDays=35}={}){
  const known=new Set(),asked=new Set(),best=new Map();
  for(const r of currentRows){asked.add(r.url);if(probeIsConclusive(r))known.add(r.url)}
  for(const r of previousRows){
    if(!asked.has(r.url)||known.has(r.url)||!probeIsConclusive(r))continue;
    const at=Date.parse(r.checkedAt),old=best.get(r.url);
    if(!Number.isFinite(at)||at>now||now-at>maxAgeDays*86400000)continue;
    if(!old||at>Date.parse(old.checkedAt))best.set(r.url,{...r,carried:true});
  }
  return [...best.values()];
}
/** Links without a recent conclusive answer first, then the oldest: a run that ends early never skips the same links every week. */
export function oldestFirst(work,previousRows){
  const seen=new Map();
  for(const r of previousRows){const at=probeIsConclusive(r)?Date.parse(r.checkedAt):NaN;if(at>(seen.get(r.url)||0))seen.set(r.url,at)}
  return work.map((w,i)=>[seen.get(w.url)||0,i,w]).sort((a,b)=>a[0]-b[0]||a[1]-b[1]).map(x=>x[2]);
}
/** Rows with a conclusive answer younger than `days`, one per link (the newest): a catch-up run keeps these instead of asking again. */
export function recentRows(previousRows,days,now=Date.now()){
  const best=new Map();
  for(const r of previousRows){
    const at=Date.parse(r.checkedAt);
    if(!probeIsConclusive(r)||!Number.isFinite(at)||at>now||now-at>days*86400000)continue;
    if(!best.has(r.url)||at>Date.parse(best.get(r.url).checkedAt))best.set(r.url,r);
  }
  return best;
}
const readRows=file=>!file||!fs.existsSync(file)?[]:fs.readFileSync(file,"utf8").split("\n").flatMap(l=>{try{const r=JSON.parse(l);return r?.url?[r]:[]}catch{return[]}});

async function main(){
  fs.mkdirSync(path.dirname(outFile),{recursive:true});
  // municipality code list for NIS detection in column profiles (committed with the Statbel tables)
  setNisReference(JSON.parse(fs.readFileSync(path.join(pub,"statbel/places-v1.json"),"utf8")).places);
  const done=new Set();
  if(fs.existsSync(outFile))for(const l of fs.readFileSync(outFile,"utf8").split("\n")){try{const r=JSON.parse(l);if(!r.carried)done.add(r.url)}catch{}}
  // --curated-only checks just the hand-reviewed links (a quick run after the atlas changes)
  let work=(args["curated-only"]?[...new Map((await loadCuratedWork()).map(w=>[w.url,w])).values()]:await loadWork()).filter(w=>!done.has(w.url));
  if(args.previous)work=oldestFirst(work,readRows(path.resolve(args.previous)));
  if(limit)work=work.slice(0,limit);
  // --missing-only DAYS: a catch-up run asks only for links without a conclusive answer in that time and keeps the others as they were
  const kept=args["missing-only"]&&args.previous?recentRows(readRows(path.resolve(args.previous)),Number(args["missing-only"])||4):new Map();
  const keep=work.filter(w=>kept.has(w.url)).map(w=>({...kept.get(w.url),carried:true}));work=work.filter(w=>!kept.has(w.url));
  if(keep.length)fs.appendFileSync(outFile,keep.map(r=>JSON.stringify(r)).join("\n")+"\n");
  const out=fs.createWriteStream(outFile,{flags:"a"});
  const {stats}=await runProbes(work,{
    outStream:out,
    deadlineMs:Number(args["deadline-minutes"]||90)*60000,
    onProgress:n=>{if(n%500===0)console.error(n+"/"+work.length)},
  });
  await new Promise(r=>out.end(r));stats.keptRecent=keep.length;
  if(args.previous){
    const rows=readRows(outFile),already=new Set(rows.filter(r=>r.carried).map(r=>r.url));
    const kept=carryForward(rows,readRows(path.resolve(args.previous))).filter(r=>!already.has(r.url));
    if(kept.length)fs.appendFileSync(outFile,kept.map(r=>JSON.stringify(r)).join("\n")+"\n");
    stats.carriedForward=kept.length;
  }
  console.log("probed "+stats.probed+" URLs -> "+outFile);
  console.log("[link-health] "+JSON.stringify(stats));
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))main();
