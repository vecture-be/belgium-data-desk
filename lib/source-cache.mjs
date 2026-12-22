// Cache only validated public-source payloads, never whole user requests or errors.
// Cache API entries are local to the serving Cloudflare data centre and evictable.
// Freshness of a cached payload is distinct from freshness of its measurements.
const MAX_BYTES=2*1024*1024;
const encoder=new TextEncoder();
const hex=bytes=>Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,"0")).join("");
export async function cachedSource(cache,{key,load,valid,freshSeconds,maxAgeSeconds,patienceMs=null,patienceMaxAgeSeconds=maxAgeSeconds,now=Date.now}){
  if(!cache)return load();
  const validResult=value=>{try{return !!value&&!value.error&&valid(value)}catch{return false}};
  let url,previous=null,tier=null,readError=null;
  try{
    url="https://data.vecture.be/__bdd-source-cache/v2/"+hex(await crypto.subtle.digest("SHA-256",encoder.encode(key)));
    const response=await cache.match(url,{freshSeconds,maxAgeSeconds,now,validResult});
    tier=response?.headers.get("x-source-cache-tier")||"edge";
    if(response){
      const size=Number(response.headers.get("content-length"));
      if(!size||size<=MAX_BYTES){
        const body=await response.text();
        if(encoder.encode(body).byteLength<=MAX_BYTES){
          const record=JSON.parse(body),age=now()-record.checked_at_ms;
          if(Number.isFinite(record.checked_at_ms)&&age>=0&&age<=maxAgeSeconds*1000&&validResult(record.value))previous=record;
        }
      }
    }
  }catch(e){readError=String(e).slice(0,200);/* cache availability must not affect source availability */}
  const evidence=(record,status,error)=>({
    status,source_checked_at:new Date(record.checked_at_ms).toISOString(),
    cache_age_seconds:Math.floor((now()-record.checked_at_ms)/1000),
    ...(cache.report?{tier}:{}),
    ...(error?{refresh_error:String(error).slice(0,200)}:{})
  });
  if(previous&&now()-previous.checked_at_ms<freshSeconds*1000)
    return {...previous.value,source_cache:evidence(previous,"cached_within_refresh_window")};
  // patienceMs: with a recent validated copy at hand, do not make the caller wait for a slow publisher. The refresh keeps running
  // (waitUntil) and stores its result for the next question; the answer says how old the copy is.
  if(patienceMs!==null&&previous&&cache.waitUntil&&now()-previous.checked_at_ms<=patienceMaxAgeSeconds*1000){
    const refresh=settle(cache,url,{load,validResult,maxAgeSeconds,previous,evidence,readError,now});
    let timer;const slow=new Promise(z=>{timer=setTimeout(()=>z(null),patienceMs)});
    const first=await Promise.race([refresh,slow]);clearTimeout(timer);
    if(first)return first;
    try{cache.waitUntil(refresh.catch(()=>null))}catch{/* the answer does not depend on it */}
    return {...previous.value,source_cache:evidence(previous,"cached_while_refresh_is_slow")};
  }
  return settle(cache,url,{load,validResult,maxAgeSeconds,previous,evidence,readError,now});
}
async function settle(cache,url,{load,validResult,maxAgeSeconds,previous,evidence,readError,now}){
  const value=await load();
  if(validResult(value)){
    const record={checked_at_ms:now(),value};
    let writes=null;
    try{
      const payload=JSON.stringify(record),size=encoder.encode(payload).byteLength;
      if(url&&size<=MAX_BYTES)writes=await cache.put(url,new Response(payload,{headers:{"content-type":"application/json","cache-control":"public, max-age="+maxAgeSeconds,"content-length":String(size)}}));
    }catch{/* best effort; never fail a validated upstream result */}
    return cache.report?{...value,source_cache:{status:"live_validated",source_checked_at:new Date(record.checked_at_ms).toISOString(),cache_age_seconds:0,write_status:writes??"unavailable",...(readError?{cache_read_error:readError}:{})}}:value;
  }
  if(previous&&value?.error&&now()-previous.checked_at_ms<=maxAgeSeconds*1000)
    return {...previous.value,source_cache:evidence(previous,"last_known_good_after_refresh_failure",value?.error||"Source response failed validation")};
  return cache.report?{...value,source_cache:{status:value?.error?"miss_refresh_failed":"live_not_cacheable",...(readError?{cache_read_error:readError}:{}),...(value?.error?{refresh_error:String(value.error).slice(0,200)}:{})}}:value;
}
