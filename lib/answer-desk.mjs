// Where an answer is computed. A Worker request has a small CPU allowance; a Durable Object request has a far larger one. Tool calls and the
// website's own searches therefore run in a small pool of objects near the publishers, and everything else (pages, files, handshakes) stays in
// the Worker. The objects store nothing: they only keep the parsed catalogue shards in memory, like the Worker does.
// No binding (tests, forks), an object that fails, or a used-up daily allowance: the Worker answers itself, as it did before.
export const ANSWER_DESKS=4,MAX_CALL_CHARS=16*1024;
const HEAVY_PATHS=new Set(["/api/answer","/api/address","/api/search","/api/dataset","/api/overview","/api/preview"]);
export const RAN_IN="x-bdd-ran-in";
/** Handshakes and notifications cost next to nothing. A report is sent only once, so it must never be tried a second time after a failure. */
export const heavyCall=text=>text.length<=MAX_CALL_CHARS&&/"tools\/call"/.test(text)&&!/report_data_issue|send_feedback/.test(text);
export async function answerAtDesk(request,env,answer,{pick=Math.random}={}){
  const {pathname}=new URL(request.url),mcp=pathname==="/mcp"&&request.method==="POST";
  if(!env?.ANSWER_DESK||!mcp&&!HEAVY_PATHS.has(pathname))return answer(request);
  // The body is read once and kept, so that the Worker can still answer when the object does not.
  const body=request.method==="GET"||request.method==="HEAD"?undefined:await request.text();
  const copy=()=>new Request(request.url,{method:request.method,headers:request.headers,...(body===undefined?{}:{body})});
  if(mcp&&!heavyCall(body))return answer(copy());
  try{
    const desk=env.ANSWER_DESK,name="answers-v1-"+Math.floor(pick()*ANSWER_DESKS);
    return await desk.get(desk.idFromName(name),{locationHint:"weur"}).fetch(copy());
  }catch(e){
    console.warn("bdd.answer_desk",JSON.stringify({fallback:true,reason:String(e?.message||e).slice(0,160)}));
    return answer(copy());
  }
}
export function ranIn(response,place){const headers=new Headers(response.headers);headers.set(RAN_IN,place);return new Response(response.body,{status:response.status,statusText:response.statusText,headers})}
