// GET /api/answer?q= for the website's search: when the catalogue search has settled on one exact place, period and measure, the figure itself,
// from the same answer tool an AI assistant would call. The selection comes from the search made here, never from the caller.
import { callTool, makeReader, publicOrigin, recordUsage, searchDatasets } from "./mcp-server.mjs";
import { card } from "./address-check.mjs";

const FIELDS={belgian_statistics:["topic","places","year","income_year","rank_by","within","order"],real_estate_prices:["places","type","year","market"]};
/** Tool and arguments for a search answer whose selection is complete, else null: a bare pointer to a tool is not an answer. */
export function answerSelection(found){
  const t=found?.related_tool,fields=Object.hasOwn(FIELDS,t?.name||"")?FIELDS[t.name]:null;if(!fields)return null;
  const args=Object.fromEntries(fields.filter(k=>t[k]!=null).map(k=>[k,t[k]])),places=Array.isArray(args.places)&&args.places.length>0;
  return(t.name==="real_estate_prices"?places:args.topic==="prices"||!!args.rank_by||!!args.topic&&places)?{name:t.name,args}:null;
}
const reply=(body,status=200,cache="no-store")=>new Response(JSON.stringify(body),{status,headers:{"content-type":"application/json; charset=utf-8","cache-control":cache,"x-content-type-options":"nosniff"}});
export async function handleDirectAnswer(request,env,{dov}){
  if(request.method!=="GET")return reply({error:"Method not allowed."},405);
  const query=(new URL(request.url).searchParams.get("q")||"").trim().slice(0,200);if(!query)return reply({error:"Give a question."},400);
  const limiter=env?.ADDRESS_RATE_LIMITER;
  if(limiter?.limit&&(await limiter.limit({key:"answer:"+(request.headers.get("cf-connecting-ip")||"unknown")}).catch(()=>({success:false})))?.success===false)return reply({error:"Too many questions right now. Try again in a minute."},429);
  const origin=publicOrigin(env,request),found=await searchDatasets(makeReader(env,origin),{query,scope:"datasets",limit:1}),cached="public, max-age=300";
  // regional GDP: the search answers with the figures itself
  if(found?.gdp_figures?.status==="ok")return reply({answer:{facts:found.key_facts.filter(f=>!/^Source:/.test(f)),source:{name:found.gdp_figures.source,url:found.gdp_figures.url}}},200,cached);
  const pick=answerSelection(found);if(!pick)return reply({answer:null},200,cached);
  const started=Date.now();let out;
  try{out=JSON.parse((await callTool(env,origin,pick.name,pick.args,{dov})).content[0].text)}catch{out={error:"failed"}}
  recordUsage(env,{method:"site/answer",tool:pick.name,status:out.error?"error":"ok",durationMs:Date.now()-started});
  if(out.error||!out.key_facts?.length)return reply({answer:null});
  const c=card(out),url=c.source.url||out.provenance?.datasets?.[0]?.page||null;
  return reply({answer:{facts:c.facts.slice(0,4),source:{name:c.source.name,licence:c.source.licence,url}}},200,cached);
}
