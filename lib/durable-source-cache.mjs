// Internal binding only: no route exposes these objects to callers.
// Hash-only keys; no addresses, request headers, or user identities stored.
// 16 shards × 128 entries × 1 MiB maximum. Expiry is enforced on reads.
const LIMIT=1048576,MAX_ENTRIES=128;
export class SourceCacheDesk{
  constructor(ctx){
    this.sql=ctx.storage.sql;
    this.sql.exec("CREATE TABLE IF NOT EXISTS cache (key TEXT PRIMARY KEY, expires INTEGER NOT NULL, checked INTEGER NOT NULL, payload TEXT NOT NULL)");
  }
  async fetch(request){
    const key=new URL(request.url).pathname.slice(1);
    if(!/^[a-f0-9]{64}$/.test(key))return new Response(null,{status:400});
    const now=Date.now();
    if(request.method==="GET"){
      const row=this.sql.exec("SELECT payload, expires FROM cache WHERE key = ? AND expires > ?",key,now).toArray()[0];
      return row?new Response(row.payload,{headers:{"content-type":"application/json","cache-control":"public, max-age="+Math.max(1,Math.floor((row.expires-now)/1000))}}):new Response(null,{status:404});
    }
    if(request.method!=="PUT")return new Response(null,{status:405});
    const seconds=Number(request.headers.get("x-cache-seconds"));
    if(!Number.isInteger(seconds)||seconds<1||seconds>30*86400)return new Response(null,{status:400});
    if(Number(request.headers.get("content-length"))>LIMIT)return new Response(null,{status:413});
    const body=await request.text();if(new TextEncoder().encode(body).length>LIMIT)return new Response(null,{status:413});
    let record;try{record=JSON.parse(body)}catch{return new Response(null,{status:400})}
    if(!Number.isFinite(record.checked_at_ms)||record.checked_at_ms>now+5000||record.checked_at_ms+seconds*1000<=now||!record.value||record.value.error)return new Response(null,{status:400});
    this.sql.exec("DELETE FROM cache WHERE expires <= ?",now);
    this.sql.exec("INSERT INTO cache(key,expires,checked,payload) VALUES(?,?,?,?) ON CONFLICT(key) DO UPDATE SET expires=excluded.expires,checked=excluded.checked,payload=excluded.payload WHERE excluded.checked >= cache.checked",key,record.checked_at_ms+seconds*1000,record.checked_at_ms,body);
    this.sql.exec("DELETE FROM cache WHERE key IN (SELECT key FROM cache ORDER BY checked DESC,key LIMIT -1 OFFSET ?)",MAX_ENTRIES);
    return new Response(null,{status:204});
  }
}
export function layeredSourceCache(edge,binding,{waitUntil=null}={}){
  if(!binding)return edge;
  const target=url=>{
    const hash=new URL(url).pathname.split("/").at(-1);
    if(!/^[a-f0-9]{64}$/.test(hash))throw Error("Invalid cache key");
    return {stub:binding.get(binding.idFromName("source-v1-"+hash[0])),url:"https://source-cache.internal/"+hash};
  };
  return {
    report:true,
    ...(waitUntil?{waitUntil}:{}),
    async match(url,{freshSeconds=0,maxAgeSeconds=30*86400,now=Date.now,validResult=()=>true}={}){
      const inspect=async response=>{
        if(!response)return null;
        try{const r=await response.clone().json(),age=now()-r.checked_at_ms;
          return Number.isFinite(r.checked_at_ms)&&age>=0&&age<=maxAgeSeconds*1000&&validResult(r.value)?{response,checked:r.checked_at_ms,age}:null;
        }catch{return null}
      };
      let local=null;
      try{local=await inspect(await edge?.match(url));if(local&&local.age<freshSeconds*1000)return local.response}catch{}
      try{
        const t=target(url),res=await t.stub.fetch(t.url);
        if(res.status===404)return local?.response;
        if(!res.ok)throw Error("Shared cache read HTTP "+res.status);
        const h=new Headers(res.headers);h.set("x-source-cache-tier","shared");
        const hit=new Response(res.body,{headers:h}),shared=await inspect(hit);
        if(!shared||local&&local.checked>shared.checked)return local?.response;
        try{await edge?.put(url,hit.clone())}catch{}
        return hit;
      }catch(e){if(local)return local.response;throw e}
    },
    async put(url,response){
      const seconds=Number(response.headers.get("cache-control")?.match(/max-age=(\d+)/)?.[1]);
      let edgeOk=false,sharedOk=false;
      const t=target(url),body=await response.clone().text();
      // Independent writes: failure of one tier must not prevent the other.
      await Promise.all([
        (async()=>{try{if(edge){await edge.put(url,response);edgeOk=true}}catch{}})(),
        (async()=>{try{const res=await t.stub.fetch(t.url,{method:"PUT",headers:{"x-cache-seconds":String(seconds),"content-type":"application/json"},body});sharedOk=res.ok}catch{}})()
      ]);
      return {edge:edgeOk,shared:sharedOk};
    }
  };
}
