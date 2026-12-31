// Which dataset and publisher pages have been published before. Search engines index these pages, so a page stays as long as its
// dataset exists, and an address that is no longer used redirects to the page that replaced it.
// The deployed site carries the memory (/dataset-pages.json); scripts/page-memory-seed.json is the fallback when it does not answer.
import fs from "node:fs";

export const MEMORY_FILE="dataset-pages.json";
export const MAX_REDIRECTS=950;   // two lines each; Cloudflare accepts 2,000 static rules
const START="# generated: replaced dataset pages",END="# /generated";

export const emptyMemory=()=>({pages:{},retired:{},publishers:[]});
const valid=m=>m&&typeof m==="object"&&m.pages&&m.retired&&Array.isArray(m.publishers);

export async function loadPageMemory({url=process.env.PAGE_MEMORY_URL,seed=new URL("./page-memory-seed.json",import.meta.url),tries=3,fetchImpl=fetch,wait=2000}={}){
  for(let i=0;url&&i<tries;i++){
    try{
      const r=await fetchImpl(url,{signal:AbortSignal.timeout(20000)});
      if(r.ok){const m=await r.json();if(valid(m)&&Object.keys(m.pages).length)return m;break}
      if(r.status===404)break;   // first deploy with a memory
    }catch{/* retry */}
    await new Promise(done=>setTimeout(done,wait));
  }
  if(url)console.warn("[seo] page memory not available from the live site; using the committed one");
  return JSON.parse(fs.readFileSync(seed,"utf8"));
}

const stemOf=slug=>slug.replace(/-[0-9a-f]{6}x*$/,""),hashOf=slug=>(slug.match(/-([0-9a-f]{6})x*$/)||[])[1];

/** Next memory and the redirects old slug -> current slug. records: the pages of this build; items: the whole catalogue. */
export function resolveMemory({memory,records,items,keyOf,hash6,publishers}){
  const pages={},byId=new Map(),byKey=new Map(),byStem=new Map();
  for(const r of records){
    pages[r.slug]=r.pubSlug;byId.set(hash6(r.it.id),r);byKey.set(keyOf(r.it),r);
    (byStem.get(stemOf(r.slug))||byStem.set(stemOf(r.slug),[]).get(stemOf(r.slug))).push(r);
  }
  const itemById=new Map(items.map(it=>[hash6(it.id),it]));
  const retired={},redirects=[];
  for(const [slug,pub] of [...Object.entries(memory.retired),...Object.entries(memory.pages)]){
    if(pages[slug]!==undefined)continue;
    retired[slug]=pub;
    const h=hashOf(slug),it=itemById.get(h);
    let to=byId.get(h)||(it&&byKey.get(keyOf(it)));
    if(!to&&!it){   // the publisher gave the dataset a new id: only when the title points to exactly one page of that publisher
      const same=(byStem.get(stemOf(slug))||[]).filter(r=>!pub||r.pubSlug===pub);
      if(same.length===1)to=same[0];
    }
    if(to)redirects.push([slug,to.slug]);
  }
  return{memory:{pages,retired,publishers:[...new Set([...memory.publishers,...publishers])].sort()},redirects};
}

/** Put the redirects in _redirects, after the hand-written rules. */
export function writeRedirects(text,redirects){
  const i=text.indexOf(START),j=text.indexOf(END);
  const own=(i>=0&&j>i?text.slice(0,i)+text.slice(j+END.length):text).trimEnd();
  if(!redirects.length)return own+"\n";
  const lines=redirects.slice(-MAX_REDIRECTS).flatMap(([a,b])=>["/datasets/"+a+"/ /datasets/"+b+"/ 301","/datasets/"+a+" /datasets/"+b+"/ 301"]);
  return own+"\n"+START+"\n"+lines.join("\n")+"\n"+END+"\n";
}
