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
