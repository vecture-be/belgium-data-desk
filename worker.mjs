import { LAYER_BYTES } from "./layer-preview.mjs";
import { archivePartitionId, archiveReferenceId } from "./public/dataset-archive-v1.mjs";
import { RELAY_INDEX } from "./relay-index.mjs";
import { DEPLOYMENT_REVISION } from "./deployment-revision.mjs";
import { handleMcp, handleSiteApi, publicOrigin } from "./mcp-server.mjs";
import { handleFeedbackHttp, runDigest } from "./feedback.mjs";
import { cleanFeedback } from "./user-feedback.mjs";
import { handleAddressCheck } from "./address-check.mjs";
import { handleDirectAnswer } from "./direct-answer.mjs";
// The report queue (feedback.mjs): a Durable Object class must be exported from the Worker's main module.
export { FeedbackDesk } from "./feedback.mjs";
export { SourceCacheDesk } from "./lib/durable-source-cache.mjs";
import {layeredSourceCache} from "./lib/durable-source-cache.mjs";
import { answerAtDesk, ranIn } from "./lib/answer-desk.mjs";
import { callerAllowed } from "./lib/caller-limit.mjs";

const MAX_RELAY_BYTES=8*1024*1024,MAX_PART_BYTES=2*1024*1024;
const PREVIEW_RELAY_BYTES=512*1024;
const UPSTREAM_TIMEOUT_MS=20000;
const EDGE_TTL_SECONDS=300;
const MAX_REDIRECTS=3;
const FIXED_ACCEPT="text/csv,text/tab-separated-values,text/plain,application/octet-stream;q=0.8,*/*;q=0.1";

const normalizeHost=value=>String(value||"").toLowerCase().replace(/^\[|\]$/g,"").replace(/\.$/,"");
const ipv4Parts=host=>{
  if(!/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host))return null;
  const p=host.split(".").map(Number);return p.every(x=>x>=0&&x<=255)?p:null;
};
const blockedIpv4=p=>{
  const [a,b,c]=p;
  return a===0||a===10||a===127||a>=224||
    (a===100&&b>=64&&b<=127)||
    (a===169&&b===254)||
    (a===172&&b>=16&&b<=31)||
    (a===192&&b===168)||
    (a===192&&b===0&&(c===0||c===2))||
    (a===198&&(b===18||b===19))||
    (a===198&&b===51&&c===100)||
    (a===203&&b===0&&c===113);
};
export function isBlockedHostname(value){
  const h=normalizeHost(value);
  if(!h||h==="localhost"||h.endsWith(".localhost")||h.endsWith(".local")||h.endsWith(".internal")||h.endsWith(".home")||h.endsWith(".lan"))return true;
  const p=ipv4Parts(h);if(p)return blockedIpv4(p);
  if(h.includes(":")){
    const v=h.toLowerCase();
    if(v==="::"||v==="::1"||v.startsWith("fc")||v.startsWith("fd")||/^fe[89ab]/.test(v)||v.startsWith("ff")||v.startsWith("2001:db8:"))return true;
    const mapped=v.match(/^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/);if(mapped){const mp=ipv4Parts(mapped[1]);return !mp||blockedIpv4(mp)}
  }
  return false;
}
export function validateRelayTarget(entry,value=entry?.url){
  try{
    const u=new URL(String(value||"")),host=normalizeHost(u.hostname);
    if(u.protocol!=="https:"||u.username||u.password||isBlockedHostname(host))return null;
    const allowed=new Set((entry?.hosts||[]).map(normalizeHost).filter(Boolean));
    if(!allowed.size||!allowed.has(host))return null;
    return u;
  }catch{return null}
}
export function requestedBytesFromRange(value){
  if(!value)return PREVIEW_RELAY_BYTES;
  const m=String(value).trim().match(/^bytes=0-(\d+)$/i);if(!m)return null;
  const n=Number(m[1]);if(!Number.isSafeInteger(n)||n<0)return null;
  return Math.min(MAX_RELAY_BYTES,Math.max(1024,n+1));
}
function boundedBody(body,maxBytes){
  if(!body)return null;
  const reader=body.getReader();let sent=0;
  return new ReadableStream({
    async pull(controller){
      const {done,value}=await reader.read();if(done){controller.close();return}
      const remaining=maxBytes-sent;if(remaining<=0){await reader.cancel().catch(()=>{});controller.close();return}
      const chunk=value.length>remaining?value.slice(0,remaining):value;sent+=chunk.length;controller.enqueue(chunk);
      if(sent>=maxBytes){await reader.cancel().catch(()=>{});controller.close()}
    },
    cancel(){return reader.cancel().catch(()=>{})}
  });
}
// Files this service hosts itself (digitized archive tables) are read from its own static assets: a Worker fetching its
// own hostname over the network is refused by the edge (HTTP 522). Same Range header, no network, other hosts unchanged.
export const OWN_HOSTS=new Set(["data.vecture.be"]);
export function ownAssetFetch(env,fetchImpl=fetch){
  return(url,init={})=>{
    let host="";try{host=new URL(String(url)).hostname.toLowerCase()}catch{}
    if(env?.ASSETS&&OWN_HOSTS.has(host)){const{cf,signal,redirect,...rest}=init;return env.ASSETS.fetch(new Request(String(url),{...rest,redirect:"manual"}))}
    return fetchImpl(url,init);
  };
}
async function fetchPublisher(entry,method,requestedBytes,fetchImpl,from=0){
  let current=validateRelayTarget(entry);if(!current)throw Object.assign(new Error("Relay target is not a valid approved public HTTPS URL."),{status:502});
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),UPSTREAM_TIMEOUT_MS);
  try{
    for(let i=0;i<=MAX_REDIRECTS;i++){
      const headers={accept:FIXED_ACCEPT,"user-agent":"Belgium-Data-Desk/5.0",range:"bytes="+from+"-"+(from+requestedBytes-1)};
      const currentUrl=String(current),cacheKey=currentUrl+(currentUrl.includes("?")?"&":"?")+"__bdd_relay_bytes="+requestedBytes;
      let r;
      try{
        r=await fetchImpl(currentUrl,{method,headers,redirect:"manual",signal:controller.signal,cf:method==="GET"&&!from?{cacheEverything:true,cacheTtl:EDGE_TTL_SECONDS,cacheKey}:undefined});
      }catch(e){
        if(e?.name==="AbortError")throw Object.assign(new Error("Publisher fetch timed out."),{status:504});
        throw Object.assign(new Error("Publisher fetch failed."),{status:502});
      }
      if(![301,302,303,307,308].includes(r.status))return{response:r,finalUrl:current};
      if(i===MAX_REDIRECTS)throw Object.assign(new Error("Too many publisher redirects."),{status:508});
      const location=r.headers.get("location");if(!location)throw Object.assign(new Error("Publisher redirect had no destination."),{status:502});
      const next=validateRelayTarget(entry,new URL(location,current).href);
      if(!next)throw Object.assign(new Error("Publisher redirect left the approved host set or targeted a non-public address."),{status:502});
      current=next;
    }
    throw Object.assign(new Error("Too many publisher redirects."),{status:508});
  }finally{clearTimeout(timer)}
}
async function rateLimit(env,id){
  for(const [binding,key] of [[env?.DATASET_FILE_GLOBAL_RATE_LIMITER,"dataset-file"],[env?.DATASET_FILE_RATE_LIMITER,id]]){
    if(!binding?.limit)continue;
    try{
      const result=await binding.limit({key});
      if(result?.success===false)return false;
    }catch{return false}
  }
  return true;
}
const errorResponse=(message,status,extra={})=>new Response(message,{status,headers:{"cache-control":"no-store","x-content-type-options":"nosniff",...extra}});

// A publisher's file is data for the page that asked for it, never a page of this website: a type a browser could run or draw becomes plain
// bytes, and opening the address itself only downloads the file.
const DATA_TYPE=/^(?:text\/(?:csv|tab-separated-values|plain)|application\/(?:csv|json|geo\+json|zip|gzip|x-gzip|octet-stream|vnd\.[\w.-]+))\s*(?:;|$)/i;
export function relayFileHeaders(upstream){
  const type=upstream.get("content-type")||"",given=upstream.get("content-disposition")||"",name=given.includes(";")?given.slice(given.indexOf(";")):"";
  return{"content-type":DATA_TYPE.test(type)?type:"application/octet-stream","content-disposition":"attachment"+name,"content-security-policy":"default-src 'none'; sandbox; frame-ancestors 'none'"};
}
export async function proxyDatasetFile(request,env={},options={}){
  if(!["GET","HEAD"].includes(request.method))return errorResponse("Method not allowed.",405,{Allow:"GET, HEAD"});
  const url=new URL(request.url);
  if(url.search)return errorResponse("Query parameters are not accepted on dataset relay URLs.",400);
  if(request.headers.get("sec-fetch-site")==="cross-site")return errorResponse("Cross-site use is not allowed.",403);
  const origin=request.headers.get("origin");if(origin&&origin!==url.origin)return errorResponse("Cross-origin use is not allowed.",403);
  const m=url.pathname.match(/^\/api\/dataset-file\/(f_[a-f0-9]{32})$/i);if(!m)return errorResponse("Unknown dataset relay.",404);
  const id=m[1].toLowerCase(),index=options.index||RELAY_INDEX,entry=index[id];
  if(!entry||entry.workbook||entry.archive)return errorResponse("Unknown dataset relay.",404);
  if(!validateRelayTarget(entry))return errorResponse("Dataset relay target is not safe.",502);
  const requestedBytes=requestedBytesFromRange(request.headers.get("range"));
  if(requestedBytes===null)return errorResponse("Only a single range starting at byte 0 is supported.",416);
  if(!(await rateLimit(env,id)))return errorResponse("Dataset relay rate limit exceeded.",429,{"retry-after":"60"});
  let upstream,finalUrl;
  try{
    const result=await fetchPublisher(entry,request.method,requestedBytes,ownAssetFetch(env,options.fetchImpl||fetch));upstream=result.response;finalUrl=result.finalUrl;
  }catch(e){return errorResponse(e?.message||"Publisher fetch failed.",Number(e?.status)||502)}
  const contentRange=upstream.headers.get("content-range")||"",rangeTotal=Number(contentRange.match(/\/(\d+)$/)?.[1])||0;
  const reported=rangeTotal||Number(upstream.headers.get("content-length"))||0;
  const headers=new Headers;
  for(const h of ["last-modified","etag","content-range","accept-ranges"])if(upstream.headers.has(h))headers.set(h,upstream.headers.get(h));
  for(const [h,v] of Object.entries(relayFileHeaders(upstream.headers)))headers.set(h,v);
  if(reported)headers.set("x-bdd-upstream-size",String(reported));
  headers.set("x-bdd-range-bytes",String(requestedBytes));
  headers.set("cache-control","public, max-age="+EDGE_TTL_SECONDS);
  headers.set("cross-origin-resource-policy","same-origin");
  headers.set("x-content-type-options","nosniff");
  headers.set("x-bdd-relay","catalogue-id");
  headers.set("x-bdd-relay-id",id);
  headers.set("x-bdd-upstream",normalizeHost(finalUrl?.hostname));
  const body=request.method==="HEAD"?null:boundedBody(upstream.body,requestedBytes);
  return new Response(body,{status:upstream.status,statusText:upstream.statusText,headers});
}

/** For the MCP preview_dataset tool: the first maxBytes of a catalogue-indexed file, with the same host, redirect, timeout and rate limits as
 *  the browser relay. Only an opaque relay id from the generated index is accepted, never a URL. */
/** A reader that gives up when the publisher stops sending: the fetch timeout only covers the wait for its answer to begin. */
function patientReader(body,ms=UPSTREAM_TIMEOUT_MS){
  const reader=body?.getReader();if(!reader)return null;const until=Date.now()+ms;
  return{cancel:()=>reader.cancel(),read(){let t;const late=new Promise((_,no)=>{t=setTimeout(()=>no(new Error("the publisher stopped sending the file (timed out).")),Math.max(1,until-Date.now()))});return Promise.race([reader.read(),late]).finally(()=>clearTimeout(t))}};
}
async function readAll(response,limit,ms){
  const reader=patientReader(response.body,ms),parts=[];let size=0;
  for(;reader;){const {done,value}=await reader.read().catch(e=>{reader.cancel().catch(()=>{});throw e});if(done)break;parts.push(value);size+=value.length;if(size>limit){await reader.cancel().catch(()=>{});break}}
  const bytes=new Uint8Array(size);let o=0;for(const p of parts){bytes.set(p,o);o+=p.length}
  return bytes;
}
export function makePreviewFile(env={},options={}){
  const get=ownAssetFetch(env,options.fetchImpl||fetch);
  /** A byte range of an indexed Excel or ZIP file that is too large to read whole (workbook-preview.mjs, zip-preview.mjs). */
  const part=async(relayId,from,to,total)=>{
    const entry=(options.index||RELAY_INDEX)[relayId];
    if(!entry||!(from>=0&&to>from&&to<=total&&to-from<=MAX_PART_BYTES))return{error:"the requested part is not available."};
    try{
      const r=(await fetchPublisher(entry,"GET",to-from,get,from)).response;
      if(r.status!==206||r.headers.get("content-range")!=="bytes "+from+"-"+(to-1)+"/"+total){await r.body?.cancel().catch(()=>{});return{error:"the publisher does not serve parts of files."}}
      const bytes=await readAll(r,to-from,options.bodyTimeoutMs);return bytes.length===to-from?{bytes}:{error:"the publisher's answer was incomplete."};
    }catch(e){return{error:String(e?.message||"Publisher fetch failed.")}}
  };
  /** A few features of a map layer named in the published index (layer-preview.mjs checks the host). */
  const layer=async(l,count)=>{
    if(!(await rateLimit(env,"layer:"+l.host)))return{error:"the preview rate limit for this service was reached; try again in a minute."};
    try{
      const r=(await fetchPublisher({url:l.request(count),hosts:[l.host]},"GET",LAYER_BYTES,get)).response;
      if(![200,206].includes(r.status)){await r.body?.cancel().catch(()=>{});return{error:"it answered HTTP "+r.status+"."}}
      const bytes=await readAll(r,LAYER_BYTES,options.bodyTimeoutMs),cutOff=/^bytes \d+-(\d+)\/(\d+)$/.exec(r.headers.get("content-range")||"");
      return{text:new TextDecoder().decode(bytes),truncated:bytes.length>LAYER_BYTES||!!cutOff&&Number(cutOff[1])+1<Number(cutOff[2])};
    }catch(e){return{error:String(e?.message||"Publisher fetch failed.")}}
  };
  return Object.assign(async(relayId,maxBytes)=>{
    const id=String(relayId||"").toLowerCase();
    const partition=archivePartitionId(id),reference=archiveReferenceId(id);
    // Virtual archive IDs resolve only through the publisher directory
    // snapshot; never accept arbitrary user URLs or add browser relay routes.
    const entry=reference||partition?.status==="listed_at_review"?{url:(reference||partition).url,hosts:["opendata.apps.mow.vlaanderen.be"]}:/^f_[a-f0-9]{32}$/.test(id)?(options.index||RELAY_INDEX)[id]:null;
    if(!entry||!validateRelayTarget(entry))return{error:"this file is not in the catalogue relay index."};
    if(!(await rateLimit(env,id)))return{error:"the preview rate limit for this file was reached; try again in a minute."};
    const budget=Math.max(1024,Math.min(MAX_RELAY_BYTES,maxBytes));
    let upstream;
    try{upstream=(await fetchPublisher(entry,"GET",budget,ownAssetFetch(env,options.fetchImpl||fetch))).response}
    catch(e){return{error:String(e?.message||"Publisher fetch failed.")}}
    if(![200,206].includes(upstream.status)){await upstream.body?.cancel().catch(()=>{});return{error:"the publisher answered HTTP "+upstream.status+"."}}
    const reader=patientReader(upstream.body,options.bodyTimeoutMs),parts=[];let size=0,truncated=false;
    const reject=async error=>{reader?.cancel().catch(()=>{});return{error}};
    const identity=!upstream.headers.get("content-encoding")||upstream.headers.get("content-encoding")==="identity";
    const rawLength=upstream.headers.get("content-length"),declared=rawLength!==null&&/^\d+$/.test(rawLength)&&Number.isSafeInteger(Number(rawLength))?Number(rawLength):null;
    let total=identity?declared:null,rangeLength=null;
    if(upstream.status===206){
      const m=/^bytes (\d+)-(\d+)\/(\d+|\*)$/i.exec(upstream.headers.get("content-range")||"");
      if(!m||!identity||Number(m[1])!==0||!Number.isSafeInteger(Number(m[2])))return reject("publisher returned a partial response without a verified initial byte range.");
      rangeLength=Number(m[2])+1;total=m[3]==="*"?null:Number(m[3]);
      if(!Number.isSafeInteger(rangeLength)||rangeLength<1||total!==null&&(!Number.isSafeInteger(total)||total<rangeLength)||declared!==null&&declared!==rangeLength)
        return reject("publisher returned contradictory Content-Range metadata.");
    }else if(upstream.headers.has("content-range"))return reject("unexpected Content-Range on a whole-response status.");
    try{
      if(reader)for(;;){
        const {done,value}=await reader.read();if(done)break;
        const room=budget-size;
        if(value.length>room){if(room>0)parts.push(value.slice(0,room));size+=room;truncated=true;await reader.cancel().catch(()=>{});break}
        if(value.length){parts.push(value);size+=value.length}
        // When size equals budget, read once more to distinguish actual EOF
        // from a longer file; do not retain any extra bytes.
      }
    }catch(e){return reject(/timed out/.test(e?.message||"")?e.message:"publisher response body could not be read completely.")}
    const expected=rangeLength??(identity?declared:null);
    if(expected!==null&&(size>expected||!truncated&&size!==expected))return reject("publisher response body length disagrees with its HTTP metadata.");
    if(upstream.status===206&&(total===null||rangeLength<total))truncated=true;
    const bytes=new Uint8Array(size);let o=0;for(const p of parts){bytes.set(p,o);o+=p.length}
    return{bytes,truncated,totalBytes:total,contentType:upstream.headers.get("content-type")||""};
  },{part,layer,unpack:!!options.unpack});
}

/** For the DOV tools: one rate-limit check per tool call (key "dov"), on top of the per-answer request budget in dov.mjs. */
export async function dovRateLimit(env){
  const binding=env?.DOV_RATE_LIMITER;if(!binding?.limit)return true;
  try{return (await binding.limit({key:"dov"}))?.success!==false}catch{return false}
}

/** For send_feedback: a few notes a minute per connection. The address is only the key of a counter; it is not stored with the note. */
export async function feedbackRateLimit(request,env){
  const binding=env?.FEEDBACK_RATE_LIMITER;if(!binding?.limit)return true;
  try{return (await binding.limit({key:request.headers.get("cf-connecting-ip")||"unknown"}))?.success!==false}catch{return false}
}

/** Domain verification for the OpenAI Apps directory: plain-text token from the OPENAI_APPS_CHALLENGE var, 404 when unset. */
export function openaiAppsChallenge(env){
  const token=String(env?.OPENAI_APPS_CHALLENGE||"").trim();
  if(!token)return new Response("Not found",{status:404,headers:{"content-type":"text/plain; charset=utf-8"}});
  return new Response(token,{headers:{"content-type":"text/plain; charset=utf-8","cache-control":"no-store"}});
}

// The header belongs to the bundled code, not a mutable environment variable,
// request header, or current catalogue asset. Local builds omit it.
export function stampDeployment(response,revision){
  if(typeof revision!=="string"||! /^[a-f0-9]{40}\.[0-9]+\.[0-9]+$/.test(revision))return response;
  const headers=new Headers(response.headers);
  headers.set("x-bdd-deployment-revision",revision);
  headers.set("cache-control","no-store");
  return new Response(response.body,{status:response.status,statusText:response.statusText,headers});
}

/** Everything that is computed: the MCP tools and the website's own API. Runs in an answer desk, or in the Worker itself (lib/answer-desk.mjs). */
async function computeAnswer(request,env,ctx){
  const url=new URL(request.url);
  const sourceCache=()=>layeredSourceCache(globalThis.caches?.default,env.SOURCE_CACHE,{waitUntil:ctx?.waitUntil?p=>ctx.waitUntil(p):null});
  if(url.pathname==="/api/answer")return handleDirectAnswer(request,env,{dov:{fetchImpl:(u,init)=>fetch(u,init),sourceCache:sourceCache()}});
  if(url.pathname==="/api/address")return handleAddressCheck(request,env,{dov:{fetchImpl:(u,init)=>fetch(u,init),sourceCache:sourceCache()}});
  if(url.pathname==="/mcp"){
    const mcpEnv=url.searchParams.get("profile")==="compact"?{...env,MCP_RESPONSE_DETAIL_PREVIEW:"1"}:env;
    const response=await handleMcp(request,mcpEnv,{previewFile:makePreviewFile(env),dov:{fetchImpl:(u,init)=>fetch(u,init),sourceCache:sourceCache(),rateLimit:()=>dovRateLimit(env)},feedbackLimit:()=>feedbackRateLimit(request,env),callerLimit:kind=>callerAllowed(env,request.headers.get("cf-connecting-ip"),kind)});
    return stampDeployment(response,DEPLOYMENT_REVISION);
  }
  return handleSiteApi(request,env,{previewFile:makePreviewFile(env)});
}
const COMPUTED=new Set(["/mcp","/api/answer","/api/address","/api/search","/api/dataset","/api/overview","/api/preview"]);
/** One of a few interchangeable objects that compute answers (lib/answer-desk.mjs). Only this Worker can reach them. */
export class AnswerDesk{
  constructor(ctx,env){this.ctx=ctx;this.env=env}
  async fetch(request){return ranIn(await computeAnswer(request,this.env,this.ctx),"desk")}
}

export default{
  async fetch(request,env,ctx){
    const url=new URL(request.url);
    if(url.pathname==="/.well-known/openai-apps-challenge")return openaiAppsChallenge(env);
    if(url.pathname.startsWith("/api/dataset-file/"))return proxyDatasetFile(request,env);
    if(COMPUTED.has(url.pathname))return answerAtDesk(request,env,r=>computeAnswer(r,env,ctx));
    if(url.pathname==="/api/publisher-file")return errorResponse("This URL-based proxy has been removed. Use a catalogue-backed dataset relay ID.",410);
    if(url.pathname.startsWith("/feedback/"))return handleFeedbackHttp(request,env);
    return env.ASSETS.fetch(request);
  },
  // Weekly (wrangler.jsonc triggers): delete old user notes (user-feedback.mjs), clean up the report queue and send the publisher digests when FEEDBACK_DIGEST=send.
  async scheduled(event,env,ctx){
    ctx.waitUntil(cleanFeedback(env).catch(e=>console.error("bdd.feedback_cleanup",String(e?.message||e).slice(0,160))));
    ctx.waitUntil(runDigest(env,{origin:publicOrigin(env,new Request("https://data.vecture.be/"))}).catch(()=>null));
  }
};
