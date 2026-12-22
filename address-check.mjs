// "Check an address" (public/address/): the official answers about one place, side by side. Each card is one existing answer tool, so the
// website and an AI assistant give the same answer from the same source, with the same caveats. Flood, zoning and heritage in Brussels have no
// answer tool; brussels.mjs reads the Brussels registers for this page.
//   POST /api/address {topic, address | latitude+longitude, nis_code?}
// POST, so an address never becomes part of a URL (request logs, browser history, referrers). Nothing about the address is stored.
import { callTool, publicOrigin, recordUsage } from "./mcp-server.mjs";
import { _dov, makeDovClient } from "./dov.mjs";
import { placeContext } from "./place.mjs";
import { GEOCODER_HOSTS } from "./lib/tool-contract.mjs";
import { makeReader } from "./mcp-server.mjs";
import { BRUSSELS_TOPICS, brusselsAnswer } from "./brussels.mjs";

export const TOPICS=Object.freeze({
  flood:"flood_risk",zoning:"zoning_at_location",heritage:"heritage_at_location",soil:"subsurface_at_location",
  air:"air_quality",water:"river_levels",trains:"train_punctuality",prices:"real_estate_prices"
});
const reply=(body,status=200)=>new Response(JSON.stringify(body),{status,headers:{"content-type":"application/json; charset=utf-8","cache-control":"no-store","x-content-type-options":"nosniff"}});
const allowed=async(binding,key)=>{if(!binding?.limit)return true;try{return (await binding.limit({key}))?.success!==false}catch{return false}};

/** What the page shows of an answer: the facts with their caveats, whether it is complete, and the source to cite. */
export function card(out){
  if(out.error)return{error:String(out.error)};
  const facts=[...(out.key_facts||[]),...(out.additional_facts||[])].map(String);
  // a source-quality note is kept, but does not stand between the readings
  const notes=facts.filter(f=>/^Black carbon:/.test(f)),p=out.provenance||{};
  return{facts:[...facts.filter(f=>!notes.includes(f)),...notes],complete:out.complete!==false,note:typeof out.note==="string"?out.note:null,
    source:{name:p.source||null,licence:p.licence||null,citation:p.citation||null,url:[p.url,p.services].find(u=>/^https:\/\//.test(String(u||"")))||null}};
}

export async function handleAddressCheck(request,env,{dov}){
  if(request.method!=="POST")return reply({error:"Use POST with a JSON body."},405);
  // a JSON body makes browsers ask permission before another site can send one, and none is given
  if(!/^application\/json\b/i.test(request.headers.get("content-type")||""))return reply({error:"Send JSON."},415);
  const text=await request.text();if(text.length>2048)return reply({error:"Request too large."},413);
  let b;try{b=JSON.parse(text)}catch{return reply({error:"Unreadable JSON."},400)}
  if(!b||typeof b!=="object"||Array.isArray(b))return reply({error:"Unreadable JSON."},400);
  const topic=String(b.topic||"");
  if(topic!=="place"&&!Object.hasOwn(TOPICS,topic))return reply({error:"Unknown topic."},400);
  const args={};
  if(typeof b.address==="string"&&b.address.trim())args.address=b.address.trim().slice(0,200);
  else if(typeof b.latitude==="number"&&typeof b.longitude==="number"){args.latitude=b.latitude;args.longitude=b.longitude}
  else if(topic!=="prices")return reply({error:"Give an address."},400);
  if(!(await allowed(env?.ADDRESS_RATE_LIMITER,request.headers.get("cf-connecting-ip")||"unknown"))||!(await allowed(env?.ADDRESS_GLOBAL_RATE_LIMITER,"all")))
    return reply({error:"Too many checks right now. Try again in a minute."},429);
  const origin=publicOrigin(env,request);
  if(topic==="place"){
    const client=makeDovClient({fetchImpl:dov.fetchImpl,sourceCache:dov.sourceCache,hosts:GEOCODER_HOSTS,maxRequests:6});
    const where=await _dov.resolveLocation(client,args,{area:"belgium"});
    // the tools' wording speaks to an assistant that can pass coordinates; a visitor can only correct the address
    if(where.error)return reply({error:/not found|no exact match/i.test(where.error)?"This address was not found. Check the street, house number and postcode."+(where.error.match(/Registered candidates to check: .*$/)?.[0]?" "+where.error.match(/Registered candidates to check: .*$/)[0].replace("Registered candidates to check","Did you mean"):""):where.error});
    const l=where.loc,place=await placeContext(client,makeReader(env,origin),l).catch(()=>null);
    return reply({location:{latitude:l.latitude,longitude:l.longitude,matched_address:l.matched_address||null,precision:l.precision||null},
      place:place?{municipality:place.municipality,nis_code:place.nis_code,province:place.province||null,region:place.region,population:place.population,population_date:place.population_date,
        income_per_inhabitant_eur:place.income_per_inhabitant_eur,income_year:place.income_year}:null});
  }
  if(topic==="prices"){
    if(!/^\d{5}$/.test(String(b.nis_code||"")))return reply({error:"The municipality is not known."},400);
    delete args.address;delete args.latitude;delete args.longitude;args.places=[String(b.nis_code)];
  }
  // the municipality only picks the register; brussels.mjs tests the point against the regional boundary itself
  const brussels=/^21\d{3}$/.test(String(b.nis_code||""))&&Object.hasOwn(BRUSSELS_TOPICS,topic);
  const started=Date.now();let out;
  try{out=brussels?await brusselsAnswer(topic,args,dov):JSON.parse((await callTool(env,origin,TOPICS[topic],args,{dov})).content[0].text)}
  catch{out={error:"This answer failed on our side. Try again in a minute."}}
  recordUsage(env,{method:"site/address",tool:brussels?"brussels_"+topic:TOPICS[topic],status:out.error?"error":"ok",durationMs:Date.now()-started});
  return reply(card(out));
}
