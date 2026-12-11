// Internal Node execution boundary; NOT imported by the public Worker or MCP registry.
// Only reviewed active editions. No network, source acquisition or review creation.
import {Worker,isMainThread,parentPort,workerData} from "node:worker_threads";
import {performance} from "node:perf_hooks";
import {openActiveLegislativeQueryFacade} from "../lib/legislative-query-facade.mjs";

const MAX_RESPONSE=256*1024, MAX_REQUEST=4096, TIMEOUT=15000, MAX_CONCURRENT=2;
let inFlight=0;
const allowed=(obj,keys)=>obj && Object.getPrototypeOf(obj)===Object.prototype &&
  Object.keys(obj).every(k=>keys.includes(k));
export function validateLegislativeRequest(request){
  if(!allowed(request,["operation","params"])||!allowed(request.params??{},["query","queryLanguage","limitPerSource","source","id"]))
    throw new TypeError("Invalid legislative request");
  const {operation,params={}}=request;
  if(operation==="describe"&&Object.keys(params).length===0)return {operation,params:{}};
  if(operation==="getPublication"&&allowed(params,["id"])&&typeof params.id==="string"&&/^be:walloon-parliament:publication:[0-9]{1,20}$/.test(params.id))
    return {operation,params:{id:params.id}};
  if(operation==="search"&&allowed(params,["query","queryLanguage","limitPerSource","source"])&&
    typeof params.query==="string"&&params.query.trim()&&params.query.length<=300&&
    ["nl","fr","en","de"].includes(params.queryLanguage)&&
    (params.source===undefined||params.source==="walloon")&&
    Number.isInteger(params.limitPerSource??10)&&(params.limitPerSource??10)>=1&&(params.limitPerSource??10)<=20)
    return {operation,params:{query:params.query,queryLanguage:params.queryLanguage,source:"walloon",limitPerSource:params.limitPerSource??10}};
  throw new TypeError("Unsupported or invalid legislative operation");
}
async function execute({directory,request,normalizerRevision}){
  const facade=await openActiveLegislativeQueryFacade(directory);
  const description=facade.describe();
  if(description.activation&&description.activation.evidence.normalizerRevision!==normalizerRevision)
    throw Error("Active edition normalizer revision differs from configured revision");
  const {operation,params}=validateLegislativeRequest(request);
  const result=facade[operation](params);
  // No reviewer identity/record IDs or unrelated raw fields at the proposed
  // interface boundary. This does NOT confer public reuse permission.
  if(result.activation){
    const {token,generation,editionId,activatedAt,evidence,review}=result.activation;
    result.activation={token,generation,editionId,activatedAt,
      sourceId:evidence.sourceId,normalizerRevision:evidence.normalizerRevision,
      attribution:review.rights.attribution,declaredLicenseUrl:evidence.declaredLicenseUrl};
  }
  const bytes=Buffer.byteLength(JSON.stringify(result));
  if(bytes>MAX_RESPONSE)throw RangeError("Legislative response exceeds byte budget");
  return {result,bytes};
}
if(!isMainThread&&workerData?.kind==="legislative-runtime"){
  try{parentPort.postMessage({ok:true,...await execute(workerData)});}
  catch{parentPort.postMessage({ok:false,code:"edition_or_query_failed"});}
}

// Directory/revision are trusted operator configuration, not query arguments.
// One bounded isolated worker per request; no stale cache or cross-generation
// mixing. A durable pointer is read at request start and revalidated.
export async function executeLegislativeRequest({directory,normalizerRevision,request,onMetric=()=>{}}={}){
  if(!isMainThread)throw Error("Runtime must be called from the main thread");
  if(typeof directory!=="string"||!directory||!/^[a-f0-9]{40}$/.test(normalizerRevision??"")||typeof onMetric!=="function")
    throw TypeError("Invalid trusted runtime configuration");
  const safe=validateLegislativeRequest(request);
  if(Buffer.byteLength(JSON.stringify(safe))>MAX_REQUEST)throw RangeError("Legislative request exceeds byte budget");
  if(inFlight>=MAX_CONCURRENT)return {status:"busy"};
  inFlight++;
  const start=performance.now();
  let worker,timer,code="worker_failed",bytes=0;
  try{
    worker=new Worker(new URL(import.meta.url),{workerData:{kind:"legislative-runtime",directory,normalizerRevision,request:safe},
      resourceLimits:{maxOldGenerationSizeMb:256,maxYoungGenerationSizeMb:32,stackSizeMb:4}});
    const response=await new Promise(resolve=>{
      worker.once("message",resolve);
      worker.once("error",()=>resolve({ok:false,code:"worker_failed"}));
      worker.once("exit",()=>resolve({ok:false,code:"worker_exit"}));
      timer=setTimeout(()=>resolve({ok:false,code:"time_budget_exceeded"}),TIMEOUT);
    });
    if(!response.ok){code=response.code;return {status:code};}
    code="ok";bytes=response.bytes;
    return {status:"ok",result:response.result};
  }finally{
    clearTimeout(timer);
    try{if(worker)await worker.terminate();}
    finally{
      inFlight--;
      // No request text, source content or reviewer identifiers in telemetry.
      try{onMetric({operation:safe.operation,status:code,elapsedMs:Math.round(performance.now()-start),responseBytes:bytes});}catch{}
    }
  }
}
