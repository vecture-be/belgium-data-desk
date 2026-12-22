// Right after a deploy, Cloudflare can still route some requests to the previous Worker version for a few seconds. A tool that the
// new version lists in tools/list can then come back as "Unknown tool" from an old instance. That is a rollout in progress, not a
// broken deploy, so the smoke test asks again (a few times, a few seconds apart). Every other error still fails at once.

/** True when the answer is the JSON-RPC "Unknown tool" error for a tool the server has just listed. */
export const isRolloutMiss=(r,name,listed)=>listed.includes(name)&&r?.body?.error?.code===-32602&&/^Unknown tool/.test(String(r.body.error.message||""));

/** Calls `call()` until it is not a rollout miss, at most waits.length extra times; says each retry through `log`. */
export async function callThroughRollout(call,name,listed,{waits=[5000,5000,5000,5000,5000,5000],sleep=ms=>new Promise(r=>setTimeout(r,ms)),log=console.log}={}){
  let r=await call();
  for(let i=0;i<waits.length&&isRolloutMiss(r,name,listed);i++){
    log("RETRY "+name+": the server listed it but an instance did not know it yet (deploy still rolling out); asking again in "+waits[i]/1000+" s");
    await sleep(waits[i]);r=await call();
  }
  return r;
}

// A publisher timeout is not evidence that the worker failed to deploy. Prove
// the preview route using a second independent publisher, without masking
// malformed responses, unsupported formats, or internal worker errors.
export function isPreviewPublisherTimeout(r){
  if(r?.status!==200||r.body?.error||r.body?.result?.isError!==true)return false;
  let p;try{p=JSON.parse(r.body.result.content[0].text)}catch{return false}
  return /^The publisher's file could not be read: Publisher fetch timed out\.?$/i.test(String(p?.error||""));
}
export async function callPreviewWithFallback(call,ids,{log=console.log}={}){
  if(!ids.length)throw Error("No preview smoke fixtures configured");
  let r;
  for(let i=0;i<ids.length;i++){
    r=await call(ids[i]);
    if(!isPreviewPublisherTimeout(r))return r;
    if(i+1<ids.length)log("WARN preview_dataset: publisher timeout for "+ids[i]+"; testing independent publisher "+ids[i+1]);
  }
  return r; // Both time out: retain the failure, do not claim a successful preview.
}

// A fixed public tool version cannot identify internal builds. Check every
// response, including errors, before interpreting its contents. Only a
// revision mismatch is retried here; a correct-build wrong answer must fail.
// 22 December 2026: a good deploy still got the previous version 30 seconds after publishing, so this waits up to two minutes.
export const ROLLOUT_WAITS=[...Array(6).fill(5000),...Array(9).fill(10000)];
export async function callExpectedDeployment(call,expected,{waits=ROLLOUT_WAITS,sleep=ms=>new Promise(r=>setTimeout(r,ms)),log=console.log}={}){
  if(expected&&!/^[a-f0-9]{40}\.[0-9]+\.[0-9]+$/.test(expected))throw Error("Invalid expected deployment revision");
  let response=await call();
  if(!expected)return response;
  for(let i=0;response.revision!==expected&&i<waits.length;i++){
    log("RETRY deployment revision: expected "+expected+", received "+(response.revision||"missing")+"; asking again in "+waits[i]/1000+" s");
    await sleep(waits[i]);response=await call();
  }
  if(response.revision!==expected)throw Error("Deployment revision mismatch: expected "+expected+", received "+(response.revision||"missing"));
  return response;
}
