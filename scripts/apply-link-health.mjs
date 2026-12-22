// Merge link-probe results (scripts/probe-links.mjs) into the built catalogue files.
//   node scripts/apply-link-health.mjs [--probe .cache/link-probe.jsonl]
// Idempotent and a no-op when no probe file exists. Only a successful probe can earn the READY tier.
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { accessTier, interpretProbe, probeIsConclusive } from "./curate.mjs";
import { groupPortalCopies } from "./metadata-clean.mjs";
import { currentProfile } from "../public/profile-evidence-v1.mjs";
import { binaryHeader, invalidTabularProfile, malformedTabularProfile } from "./tabular-profile.mjs";

const __dirname=path.dirname(fileURLToPath(import.meta.url)),pub=path.resolve(__dirname,"../public");

export function loadProbes(file){
  const byUrl=new Map();let newest="";
  if(!fs.existsSync(file))return{byUrl,at:""};
  for(const line of fs.readFileSync(file,"utf8").split("\n")){
    if(!line.trim())continue;
    let r;try{r=JSON.parse(line)}catch{continue}
    if(!r.url||!probeIsConclusive(r))continue;
    const h=r.ok!==undefined&&"formatMatch" in r?{ok:r.ok,formatMatch:r.formatMatch,cors:!!r.cors,range:!!r.range,total:r.total??null,status:r.status??null,error:r.error??null}:interpretProbe(r);
    const checkedAt=r.checkedAt||"",previous=byUrl.get(r.url);
    // Logs can be concatenated out of chronological order. Never let an
    // older record overwrite a newer conclusive observation.
    if(!previous||(!Number.isFinite(Date.parse(previous.checkedAt))&&Number.isFinite(Date.parse(checkedAt)))||Date.parse(checkedAt)>Date.parse(previous.checkedAt)||checkedAt===previous.checkedAt)byUrl.set(r.url,{...h,fmt:r.fmt||null,sniff:r.sniff||null,...(r.spatial&&!r.error&&r.status>=200&&r.status<300?{spatial:r.spatial,probe_url:r.probe_url||r.url}:{}),checkedAt,at:checkedAt.slice(0,10)});
    if(r.checkedAt&&r.checkedAt>newest)newest=r.checkedAt;
  }
  return{byUrl,at:newest.slice(0,10)};
}

/**
 * Column names read from the files by the weekly probe (first 256 KiB of a CSV/TSV) and the full check (whole file), by URL.
 * The full check wins. Only the header is used here: names and types, not values.
 */
export function loadColumns(files){
  const observations=new Map();
  for(const file of files){
    if(!file||!fs.existsSync(file))continue;
    for(const line of fs.readFileSync(file,"utf8").split("\n")){
      if(!line.trim())continue;let r;try{r=JSON.parse(line)}catch{continue}
      if(!r?.url||!Number.isFinite(Date.parse(r.checkedAt)))continue;
      const invalid=invalidTabularProfile(r);
      const cols=!invalid&&currentProfile(r?.profile)&&!r.last_error&&!r.error&&r.profile.rows>0?(r.profile.columns||[]).map(c=>({name:String(c.name||"").trim(),type:c.type||""})).filter(c=>c.name).slice(0,80):[];
      if(!invalid&&!cols.length)continue;
      const previous=observations.get(r.url),at=Date.parse(r.checkedAt);
      if(!previous||at>previous.at||(at===previous.at&&(invalid||(!previous.invalid&&r.full))))observations.set(r.url,{at,invalid,cols});
    }
  }
  return new Map([...observations].filter(([,v])=>!v.invalid).map(([url,v])=>[url,v.cols]));
}

/** Columns of files a plain header check cannot read (Excel, zipped tables, map layers), written by scripts/read-columns.mjs, and of the Access snapshot. */
export function loadReadColumns(file,accessFile){
  const out=new Map(),add=(url,cols)=>{const c=(cols||[]).filter(x=>x?.name).slice(0,80);if(c.length)out.set(url,c)};
  if(accessFile&&fs.existsSync(accessFile))for(const [url,t] of Object.entries(JSON.parse(fs.readFileSync(accessFile,"utf8")).files))add(url,t.columns.map(([name,type])=>({name,type})));
  if(file&&fs.existsSync(file))for(const line of fs.readFileSync(file,"utf8").split("\n")){let r;try{r=JSON.parse(line)}catch{continue}if(r?.url&&Array.isArray(r.cols))add(r.url,r.cols)}
  return out;
}

/** Latest positive format observation per distribution, independent of the
 * link-check summary. Timeouts and refusals do not establish file format. */
export function loadFormatEvidence(files){
  const byUrl=new Map();
  for(const file of files){
    if(!file||!fs.existsSync(file))continue;
    for(const line of fs.readFileSync(file,"utf8").split("\n")){
      let r;try{r=JSON.parse(line)}catch{continue}
      const at=r?.checkedAt;if(!r?.url||!Number.isFinite(Date.parse(at)))continue;
      let mismatch=null;
      if(malformedTabularProfile(r))continue; // a rejected CSV dialect is not evidence of a different file format
      if(invalidTabularProfile(r))mismatch=true;
      else if(r.full){
        if(!r.error&&!r.last_error&&r.profile&&!r.profile.error)mismatch=false;
      }else if(probeIsConclusive(r)){
        const h=r.ok!==undefined&&"formatMatch" in r?r:interpretProbe(r);
        if(h.ok&&typeof h.formatMatch==="boolean")mismatch=!h.formatMatch;
      }
      if(mismatch===null)continue;
      const previous=byUrl.get(r.url);
      if(!previous||Date.parse(at)>Date.parse(previous.at)||(at===previous.at&&mismatch))byUrl.set(r.url,{at,mismatch,expected_format:r.fmt||null,observed_signature:r.sniff||null});
    }
  }
  return byUrl;
}

// These exact Federal Planning Bureau language variants are alternate exports of
// the same indicator, not interchangeable evidence of a particular byte format.
// If one is observed to return the wrong format, hold unchecked siblings out of
// automatic CSV analysis until they have their own positive format observation.
export function indicatorExportKey(url){
  try{
    const u=new URL(url);
    if(u.protocol!=="https:"||!["indicators.be","www.indicators.be"].includes(u.hostname)||u.port||u.username||u.password||u.search||u.hash)return null;
    const m=/^\/(?:en|nl|fr)\/x\/([A-Z0-9_]+)\/download\+csv$/.exec(u.pathname);
    return m?m[1]:null;
  }catch{return null}
}
/** Adds a compact `probe` summary and an access `tier` to every item that has at least one probed distribution. */
export function annotateItems(items,byUrl,columnsByUrl=null,formatEvidence=null){
  let annotated=0;
  const health=Object.fromEntries([...byUrl].map(([u,h])=>[u,h]));
  for(const item of items){
    const tierHealth={};
    // a publisher that declares no columns: the ones read from its file, marked as observed (the site and get_dataset say so)
    const dists=item.distributions||[],currentUrls=new Set(dists.map(d=>d.url)),mismatchSet=new Set(item.formatMismatchUrls||[]),verified=new Set();
    // Preserve the actual per-distribution observation, not an aggregate
    // interpreted as proof that all advertised files were inspected.
    const observations={};
    for(const d of dists){
      const evidence=formatEvidence?.get(d.url),probe=byUrl.get(d.url);
      // A URL may appear in records declaring different formats. Never use a
      // positive check against one format as proof of the other declaration.
      const sameFormat=fmt=>!fmt||String(fmt).toUpperCase()===String(d.format||"").toUpperCase();
      const applies=evidence&&sameFormat(evidence.expected_format),linkMatch=probe?.ok&&sameFormat(probe.fmt)&&typeof probe.formatMatch==="boolean"?probe.formatMatch:null;
      const mismatch=applies?evidence.mismatch:linkMatch===null?null:!linkMatch;
      if(probe)tierHealth[d.url]={...probe,formatMatch:mismatch===null?null:!mismatch};
      if(probe||evidence)observations[d.url]={...(probe?{link:{checked_on:probe.at||null,status:probe.status??null,reachable:!!probe.ok,expected_format:probe.fmt||null,observed_signature:probe.sniff||null,format_match:probe.formatMatch??null,applies_to_declared_format:sameFormat(probe.fmt)&&typeof probe.formatMatch==="boolean"}}:{}),...(evidence?{format:{checked_on:evidence.at,match:!evidence.mismatch,expected_format:evidence.expected_format||null,observed_signature:evidence.observed_signature||null,applies_to_declared_format:!!applies}}:{}),...(probe?.spatial?{spatial_prefix:{...probe.spatial,checked_on:probe.checkedAt,probed_url:probe.probe_url,applies_to_declared_format:sameFormat(probe.fmt)}}:{})};
      if(mismatch===true)mismatchSet.add(d.url);
      else if(mismatch===false){mismatchSet.delete(d.url);verified.add(d.url)}
    }
    if(Object.keys(observations).length)item.distributionChecks=observations;else delete item.distributionChecks;
    const mismatches=dists.filter(d=>mismatchSet.has(d.url)).map(d=>d.url);
    if(mismatches.length)item.formatMismatchUrls=mismatches;else delete item.formatMismatchUrls;
    const affected=new Set(mismatches.map(indicatorExportKey).filter(Boolean));
    const unverified=dists.filter(d=>affected.has(indicatorExportKey(d.url))&&!mismatchSet.has(d.url)&&!verified.has(d.url)).map(d=>d.url);
    if(unverified.length)item.formatUnverifiedUrls=unverified;else delete item.formatUnverifiedUrls;
    const unavailable=new Set([...mismatches,...unverified]);
    for(const url of unavailable)if(tierHealth[url])tierHealth[url]={...tierHealth[url],formatMatch:false};
    const observedSource=item.fieldsFrom||item.tabularProfile?.sourceUrl;
    if((item.fields||[]).some(f=>binaryHeader(f.name||f.label))||
       (item.schemaOrigin==="observed-file-header"&&(!observedSource||!currentUrls.has(observedSource)||unavailable.has(observedSource)))){
      delete item.fields;delete item.schemaOrigin;delete item.fieldsFrom;
    }
    if(columnsByUrl&&!(item.fields||[]).length){
      const d=(item.distributions||[]).find(d=>!unavailable.has(d.url)&&columnsByUrl.has(d.url));
      if(d){item.fields=columnsByUrl.get(d.url).map(c=>({name:c.name,label:c.name,type:c.type,description:""}));item.schemaOrigin="observed-file-header";item.fieldsFrom=d.url}
    }
    const probed=(item.distributions||[]).filter(d=>byUrl.has(d.url));
    if(!probed.length){delete item.probe;delete item.streamCheck;item.tier=accessTier(item,tierHealth);continue}
    const hs=probed.map(d=>byUrl.get(d.url));
    item.probe={at:hs.map(h=>h.at).sort().pop()||"",n:hs.length,ok:hs.filter(h=>h.ok).length,mm:hs.filter(h=>h.ok&&h.formatMatch===false).length,matched:hs.filter(h=>h.ok&&h.formatMatch===true).length,uncheckedFormat:hs.filter(h=>h.ok&&h.formatMatch==null).length,oldest:hs.map(h=>h.at).filter(Boolean).sort()[0]||"",cors:hs.filter(h=>h.cors).length};
    item.tier=accessTier(item,tierHealth);
    // event streams: did each declared LDES endpoint answer as a stream (LDES/TREE vocabulary), answer otherwise, or not at all?
    const streams=probed.filter(d=>d.format==="LDES").map(d=>{const h=byUrl.get(d.url);
      return{url:d.url,at:h.at,result:h.ok?(h.fmt==="LDES"&&h.formatMatch===true?"stream":h.fmt==="LDES"&&h.formatMatch===false?"not_a_stream":"format_not_checked"):"unreachable",...(h.status?{status:h.status}:{}),...(h.error?{error:h.error}:{})}});
    if(streams.length)item.streamCheck=streams;else delete item.streamCheck;
    annotated++;
  }
  return annotated;
}

function sha(body){return createHash("sha256").update(body).digest("hex").slice(0,16)}
function main(){
  const args=process.argv.slice(2),i=args.indexOf("--probe");
  const file=path.resolve(i>=0?args[i+1]:path.join(__dirname,"../.cache/link-probe.jsonl"));
  const {byUrl,at}=loadProbes(file);
  const files=[file,path.join(path.dirname(file),"full-check.jsonl")];
  // a layer or archive that was opened also shows that its link works; the newest check of a link wins
  const readFile=path.join(path.dirname(file),"columns.jsonl");
  for(const [url,h] of loadProbes(readFile).byUrl)if(!byUrl.has(url)||Date.parse(h.checkedAt)>Date.parse(byUrl.get(url).checkedAt))byUrl.set(url,h);
  const columns=loadColumns(files),formatEvidence=loadFormatEvidence(files);
  for(const [url,cols] of loadReadColumns(readFile,path.join(pub,"previews/access-v1.json")))if(!columns.has(url))columns.set(url,cols);
  if(!byUrl.size)console.log("[link-health] no probe file at "+file+"; only grouping copies of portal datasets");
  const manifestPath=path.join(pub,"catalogue-manifest.json"),manifest=fs.existsSync(manifestPath)?JSON.parse(fs.readFileSync(manifestPath,"utf8")):{files:{}};
  let total=0;
  // load every catalogue file first: grouping copies of one portal dataset needs the national and harvested records together
  const indexPath=path.join(pub,"national-catalog.json"),hvPath=path.join(pub,"harvested-catalog.json");
  const index=fs.existsSync(indexPath)?JSON.parse(fs.readFileSync(indexPath,"utf8")):null;
  const pages=(index?.chunks||[]).map(c=>({c,fp:path.join(pub,c.file),page:JSON.parse(fs.readFileSync(path.join(pub,c.file),"utf8"))}));
  const hv=fs.existsSync(hvPath)?JSON.parse(fs.readFileSync(hvPath,"utf8")):null;
  if(byUrl.size||formatEvidence.size){for(const p of pages)total+=annotateItems(p.page.items||[],byUrl,columns,formatEvidence);if(hv)total+=annotateItems(hv.items||[],byUrl,columns,formatEvidence)}
  const grouped=groupPortalCopies([...pages.flatMap(p=>p.page.items||[]),...(hv?.items||[])]);
  for(const {c,fp,page} of pages){const body=JSON.stringify(page)+"\n";fs.writeFileSync(fp,body);c.bytes=Buffer.byteLength(body);c.sha256=sha(body)}
  if(index){
    if(byUrl.size)index.linkHealth={at,probedUrls:byUrl.size,ok:[...byUrl.values()].filter(h=>h.ok).length};
    const body=JSON.stringify(index)+"\n";fs.writeFileSync(indexPath,body);
    manifest.files["national-catalog.json"]={sha256:sha(body),bytes:Buffer.byteLength(body)};
  }
  if(hv){
    if(byUrl.size)hv.linkHealth={at,probedUrls:byUrl.size};
    const body=JSON.stringify(hv)+"\n";fs.writeFileSync(hvPath,body);
    manifest.files["harvested-catalog.json"]={sha256:sha(body),bytes:Buffer.byteLength(body)};
  }
  fs.writeFileSync(manifestPath,JSON.stringify(manifest)+"\n");
  console.log("[link-health] applied "+byUrl.size+" probe results (newest "+at+") to "+total+" catalogue records; "+grouped+" records grouped as copies of one portal dataset");
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))main();
