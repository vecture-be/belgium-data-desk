import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

// Fetching for the catalogue harvest. A source is all or nothing: if its listing cannot be read, the harvest keeps last
// week's records for it. So a catalogue-level request gets three tries with growing timeouts; per-dataset requests do not.

/** One GET of a JSON document (or text, with as:"text"). Throws with .timeout or .status so the caller can tell a passing problem from a real one. */
export async function getJsonOnce(url,{ms=14000,ua="Belgium-Data-Desk/2.0 (+https://data.vecture.be)",as="json"}={}){
  const c=new AbortController(),t=setTimeout(()=>c.abort(),ms);
  try{
    const r=await fetch(url,{headers:{"user-agent":ua,accept:as==="text"?"application/xml,text/xml,*/*":"application/json"},signal:c.signal});
    if(!r.ok)throw Object.assign(new Error(`${r.status} ${r.statusText}`),{status:r.status});
    return as==="text"?await r.text():await r.json();
  }catch(e){
    if(c.signal.aborted)throw Object.assign(new Error(`timed out after ${Math.round(ms/1000)} s`),{timeout:true});
    // "fetch failed" alone says nothing: name the network cause (ECONNRESET, UND_ERR_SOCKET, ...)
    if(e?.name==="TypeError"&&e.cause?.code&&!e.message.includes(e.cause.code))e.message+=" ("+e.cause.code+")";
    throw e;
  }finally{clearTimeout(t)}
}

/** Worth another try: a timeout, a dropped connection, rate limiting or a server error. Not a 4xx, not a body that is not JSON. */
export const transient=e=>!!(e?.timeout||e?.status===429||e?.status>=500||(e?.status==null&&e?.name==="TypeError"));

/** Up to `tries` attempts with growing timeouts and a pause between them; the final error says how many tries it took. */
export async function getJsonRetry(url,{tries=3,timeouts=[20000,30000,45000],backoff=[2000,5000],ua,as,
  fetchOnce=getJsonOnce,sleep=ms=>new Promise(r=>setTimeout(r,ms)),log=console.warn}={}){
  for(let i=0;;i++){
    try{return await fetchOnce(url,{ms:timeouts[Math.min(i,timeouts.length-1)],ua,...(as?{as}:{})})}
    catch(e){
      if(i>=tries-1||!transient(e))throw new Error(e.message+(i?` (after ${i+1} tries)`:""));
      log(`[harvest] retry ${i+1}/${tries-1} ${new URL(url).host}: ${e.message}`);
      await sleep(backoff[Math.min(i,backoff.length-1)]);
    }
  }
}

// ODS asset records can describe downloads without a queryable table. Only
// retain publisher-declared attachment URLs; never construct a file URL from a title.
export function odsAttachments(payload,host){
  const origin=new URL(host).origin,seen=new Set(),out=[];
  const mimeFormats={"application/zip":"ZIP","application/x-zip-compressed":"ZIP","text/csv":"CSV","text/tab-separated-values":"TSV","application/vnd.openxmlformats-officedocument.spreadsheetml.sheet":"XLSX","application/vnd.ms-excel":"XLS","application/pdf":"PDF","application/json":"JSON","application/gzip":"GZ"};
  for(const a of Array.isArray(payload?.attachments)?payload.attachments:[]){
    if(typeof a?.href!=="string"||!a.href.trim())continue;
    let u;try{u=new URL(a.href,origin)}catch{continue}
    if(u.protocol!=="https:"||u.origin!==origin||u.username||u.password||u.hash||seen.has(u.href))continue;
    const name=String(a.metas?.title||"Publisher attachment").trim().slice(0,200);
    const mime=String(a.metas?.["mime-type"]||"").split(";")[0].trim().toLowerCase();
    const extension=/\.(zip|csv|tsv|xlsx|xls|pdf|json|gz|parquet)$/i.exec(name)?.[1]?.toUpperCase();
    const format=mimeFormats[mime]||((!mime||mime==="application/octet-stream")&&extension)||"";
    seen.add(u.href);out.push({name,format,url:u.href});
  }
  return out;
}

/** The contact an OpenDataSoft portal states for a dataset: in the "dcat" block on most portals, where some give a contact page instead of an address.
 *  The portal's supplier and free mailboxes are not the publisher, and the names of individual staff are left at the source. */
export function odsContact(metas={},m={}){
  const d=metas.dcat||{},text=v=>String(Array.isArray(v)?v[0]??"":v??"").trim();
  const given=[m.contact_email,m.email,metas.contact_email,d.contact_email].map(text).filter(Boolean);
  const email=given.find(v=>/^[^\s@<>,;]+@[^\s@<>,;]+\.[a-z]{2,}$/i.test(v)&&!/@(?:.+\.)?(?:huwise|opendatasoft|gmail|hotmail|outlook|yahoo)\.[a-z.]+$/i.test(v))||"";
  const url=[m.contact_url,...given].map(text).find(v=>/^https?:\/\/[^\s]+$/i.test(v))||text(m.publisher_url||m.website);
  return{contactName:text(m.contact_name||m.contact||m.publisher),contactEmail:email.toLowerCase(),contactUrl:url};
}

/** Up to `tries` runs of a whole download (one that is read as a stream, so getJsonRetry does not fit); only passing problems are tried again. */
export async function retryTransient(run,{tries=3,backoff=[5000,20000],label="download",sleep=ms=>new Promise(r=>setTimeout(r,ms)),log=console.warn}={}){
  for(let i=0;;i++){
    try{return await run()}
    catch(e){
      if(i>=tries-1||!transient(e))throw e;
      log(`[harvest] retry ${i+1}/${tries-1} ${label}: ${e.message}`);
      await sleep(backoff[Math.min(i,backoff.length-1)]);
    }
  }
}

// The national catalogue is an index plus chunk files. Only the index is committed, so on a fresh checkout it names files that
// are not there: a fallback is usable only when every chunk is present and holds what the index says.
const CHUNK=/^national-catalog-\d{3}\.json$/;
const sha256=body=>createHash("sha256").update(body).digest("hex");
async function readNational(readIndex,readChunk){
  const index=JSON.parse(await readIndex()),chunks=index?.chunks;
  if(!index?.health?.ok||!Array.isArray(chunks)||!chunks.length)throw new Error("no healthy index");
  const files=[],items=[];
  for(const c of chunks){
    if(!CHUNK.test(c.file))throw new Error("unexpected chunk name "+c.file);
    const body=await readChunk(c.file),rows=JSON.parse(body).items;
    if(!Array.isArray(rows)||rows.length!==c.count||!c.sha256||!sha256(body).startsWith(c.sha256))throw new Error(c.file+" does not match its index");
    files.push([c.file,body]);items.push(...rows);
  }
  return{index,files,items};
}
/** What the harvest uses when the national feed does not answer: the live site's copy, else a complete copy in `dir`. Leaves a complete set
 *  of files in `dir`, or changes nothing and throws. `liveUrl` is the live harvested-catalog.json; the national files are next to it. */
export async function restoreNational(dir,{liveUrl="",ua,getText=url=>getJsonRetry(url,{ua,as:"text",timeouts:[30000,60000],tries:2}),log=console.warn}={}){
  const failed=[];
  if(liveUrl){
    try{
      const live=await readNational(()=>getText(new URL("national-catalog.json",liveUrl).href),file=>getText(new URL(file,liveUrl).href));
      for(const name of fs.readdirSync(dir))if(CHUNK.test(name))fs.unlinkSync(path.join(dir,name));
      for(const [file,body] of live.files)fs.writeFileSync(path.join(dir,file),body);
      fs.writeFileSync(path.join(dir,"national-catalog.json"),JSON.stringify(live.index)+"\n");
      return{index:live.index,items:live.items,from:"the live site"};
    }catch(e){failed.push("live site: "+e.message);log("[harvest-national] live copy not usable ("+e.message+"); trying the local one")}
  }
  try{
    const read=file=>fs.readFileSync(path.join(dir,file),"utf8"),local=await readNational(()=>read("national-catalog.json"),read);
    return{index:local.index,items:local.items,from:"the local snapshot"};
  }catch(e){failed.push("local snapshot: "+e.message)}
  throw new Error("no complete earlier copy ("+failed.join("; ")+")");
}
