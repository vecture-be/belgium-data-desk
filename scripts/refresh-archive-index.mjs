// Refresh a fixed publisher directory once per deployment, never per MCP call.
// The parser accepts only exact, same-directory filenames in HTML links.
import fs from "node:fs/promises";
import {fileURLToPath,pathToFileURL} from "node:url";
import {createHash} from "node:crypto";
import fallback from "../public/dataset-archive-snapshot-v1.mjs";
const SOURCE="https://opendata.apps.mow.vlaanderen.be/fietstellingen/index.html";
const PREVIOUS="https://data.vecture.be/dataset-archive-snapshot-v1.mjs";
const MAX_BYTES=512*1024,MAX_ENTRIES=1200;
const validMonth=s=>/^(?:19|20)\d{2}-(?:0[1-9]|1[0-2])$/.test(String(s));
const validDay=s=>/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s;
export function validateSnapshot(s){
  if(!s||s.version!==1||s.source!==SOURCE||!validDay(s.reviewed_on)||!["reviewed_listing","refreshed_listing","retained_listing"].includes(s.status)||!Array.isArray(s.entries)||s.entries.length<1||s.entries.length>MAX_ENTRIES)return null;
  let previous="";
  for(const e of s.entries){
    if(!e||!validMonth(e.month)||e.month<=previous||e.month>s.reviewed_on.slice(0,7)||e.display_size!=null&&!/^\d+(?:[.,]\d+)?\s*(?:B|KB|MB|GB|KiB|MiB|GiB)$/i.test(e.display_size)||e.publisher_creation_date!=null&&!validDay(e.publisher_creation_date))return null;
    previous=e.month;
  }
  if(!Array.isArray(s.references)||s.references.length!==2||!s.references.includes("sites.csv")||!s.references.includes("richtingen.csv")||s.documentation!=="README.md")return null;
  return {version:1,source:SOURCE,reviewed_on:s.reviewed_on,status:s.status,entries:s.entries.map(e=>({month:e.month,...(e.display_size?{display_size:e.display_size}:{}),...(e.publisher_creation_date?{publisher_creation_date:e.publisher_creation_date}:{})})),references:["sites.csv","richtingen.csv"],documentation:"README.md",...(validDay(s.last_attempt||"")?{last_attempt:s.last_attempt}:{}),...(/^[a-f0-9]{64}$/.test(s.listing_sha256||"")?{listing_sha256:s.listing_sha256}:{})};
}
const strip=s=>s.replace(/<[^>]*>/g,"").replace(/&nbsp;|&#160;/gi," ").trim();
export function parseDirectory(html,reviewedOn){
  if(typeof html!=="string"||html.length>MAX_BYTES||!validDay(reviewedOn)||!/fietstellingen/i.test(html))throw Error("unrecognized publisher directory");
  const entries=new Map(),references=new Set();let documentation=false;
  for(const m of html.matchAll(/<a\b[^>]*\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))[^>]*>([\s\S]*?)<\/a\s*>/gi)){
    const href=m[1]??m[2]??m[3],label=strip(m[4]);let u;
    try{u=new URL(href,SOURCE)}catch{continue}
    const base=new URL(SOURCE);
    if(u.origin!==base.origin||u.search||u.hash||u.username||u.password||!u.pathname.startsWith("/fietstellingen/"))continue;
    const filename=u.pathname.slice("/fietstellingen/".length);
    if(label!==filename)continue;
    if(filename==="README.md"){documentation=true;continue}
    if(filename==="sites.csv"||filename==="richtingen.csv"){references.add(filename);continue}
    const month=/^data-((?:19|20)\d{2}-(?:0[1-9]|1[0-2]))\.csv$/.exec(filename)?.[1];
    if(!month||month>reviewedOn.slice(0,7))continue;
    if(entries.has(month))throw Error("duplicate partition link: "+month);
    // Size and creation date are directory labels, not exact byte counts,
    // revision hashes or observation timestamps.
    const tail=html.slice(m.index+m[0].length).split(/<\/tr\s*>|<a\b/i)[0].slice(0,1000);
    const cells=[...tail.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td\s*>/gi)].map(x=>strip(x[1]));
    const size=cells.find(x=>/^\d+(?:[.,]\d+)?\s*(?:B|KB|MB|GB|KiB|MiB|GiB)$/i.test(x));
    const date=cells.find(validDay);
    entries.set(month,{month,...(size?{display_size:size}:{}),...(date?{publisher_creation_date:date}:{})});
  }
  const result=validateSnapshot({version:1,source:SOURCE,reviewed_on:reviewedOn,status:"refreshed_listing",entries:[...entries.values()].sort((a,b)=>a.month.localeCompare(b.month)),references:[...references],documentation:documentation?"README.md":null,listing_sha256:createHash("sha256").update(html).digest("hex")});
  if(!result)throw Error("incomplete or invalid directory listing");
  return result;
}
export function preserveHistory(next,previous){
  const months=new Set(next.entries.map(e=>e.month));
  // Disappearing historical links could be a truncated/changed page. Retain
  // dated previous evidence until a human reviews a real removal.
  if(previous.entries.some(e=>!months.has(e.month)))throw Error("directory lost previously listed months");
  return next;
}
export function decodePrevious(text){
  const m=/^export default (\{[\s\S]*\});\s*$/.exec(text.trim());
  if(!m)return null;
  try{return validateSnapshot(JSON.parse(m[1]))}catch{return null}
}
async function boundedText(url,fetchImpl){
  const response=await fetchImpl(url,{redirect:"error",signal:AbortSignal.timeout(12000),headers:{"user-agent":"Belgium-Data-Desk/3.1 (+https://data.vecture.be)"}});
  if(!response.ok||response.status!==200||!response.body)throw Error("directory HTTP "+response.status);
  const reader=response.body.getReader(),decoder=new TextDecoder();let n=0,text="";
  try{while(true){const {done,value}=await reader.read();if(done)break;n+=value.byteLength;if(n>MAX_BYTES)throw Error("directory exceeds byte budget");text+=decoder.decode(value,{stream:true})}return text+decoder.decode()}finally{await reader.cancel().catch(()=>{})}
}
export async function refreshArchive({fetchImpl=fetch,now=new Date().toISOString().slice(0,10),previous=fallback}={}){
  let base=validateSnapshot(previous);if(!base)throw Error("invalid committed fallback");
  try{
    const deployed=decodePrevious(await boundedText(PREVIOUS,fetchImpl));
    if(deployed&&deployed.reviewed_on<=now&&deployed.reviewed_on>=base.reviewed_on&&base.entries.every(e=>deployed.entries.some(d=>d.month===e.month)))base=deployed;
  }catch{}
  try{return preserveHistory(parseDirectory(await boundedText(SOURCE,fetchImpl),now),base)}
  catch(e){return {...base,status:"retained_listing",last_attempt:now}}
}
export async function main(){
  const snapshot=await refreshArchive();
  const file=fileURLToPath(new URL("../public/dataset-archive-snapshot-v1.mjs",import.meta.url));
  await fs.writeFile(file+".tmp","export default "+JSON.stringify(snapshot)+";\n");
  await fs.rename(file+".tmp",file);
  console.log("[archive-index]",snapshot.status,snapshot.reviewed_on,snapshot.entries.length,"monthly files",snapshot.last_attempt||"");
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url)await main();
