// Reads the column names of datasets that declare none and whose files a plain header check cannot open: Excel, zipped tables and map layers.
//   node scripts/read-columns.mjs [--out .cache/columns.jsonl] [--minutes 40] [--limit 0]
// Uses the same reader as preview_dataset on the index in public/mcp, two requests at a time per publisher. Resumable: a file read in the last 28 days,
// or tried without success in the last 7, is not asked again. A file that opened also counts as a working link (scripts/apply-link-health.mjs).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { layerOf } from "../public/layer-source-v1.mjs";
import { opensWithText,rankArchives } from "../zip-preview.mjs";

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"..");
const DAY=86400000,KEEP_DAYS=28,RETRY_DAYS=7,PER_HOST=2;

/** Names worth keeping: a table whose header was not recognised gives column_1, column_2 …, which say nothing. */
export function usableColumns(columns){
  const all=(columns||[]).map(c=>({name:String(c?.name||"").replace(/\s+/g," ").trim().slice(0,120),type:c?.type||""})).filter(c=>c.name),named=all.filter(c=>!/^column_\d+$/.test(c.name));
  return named.length>=2&&named.length*2>all.length||all.length===1&&named.length===1?named.slice(0,80):[];
}
/** The file preview_dataset would open for this index record, or null when it has columns already or nothing to open. */
export function columnTarget(d,x){
  if(d.k!=="dataset"||x.cols?.length||(x.files||[]).some(f=>f.r))return null;
  const all=x.files||[],zips=all.filter(f=>f.zr),f=zips.find(f=>opensWithText(f.u))||all.find(f=>f.xr)||all.find(f=>!f.ax&&layerOf(f))||rankArchives(zips)[0];
  return f?{id:d.id,url:f.u,fmt:f.f,host:new URL(f.u).hostname}:null;
}
/** A layer was asked for as GeoJSON: that proves the service, not a CSV or KML the record declares under the same address. */
export const formatSeen=t=>!layerOf({u:t.url})||/wfs|ogc api/i.test(t.fmt||"")?true:null;
export function dueTargets(targets,rows,now=Date.now()){
  const last=new Map();for(const r of rows)if(Date.parse(r.checkedAt)>(last.get(r.url)?.at||0))last.set(r.url,{at:Date.parse(r.checkedAt),ok:Array.isArray(r.cols)});
  const seen=new Set(),due=targets.filter(t=>{if(seen.has(t.url))return false;seen.add(t.url);const l=last.get(t.url);return!l||now-l.at>(l.ok?KEEP_DAYS:RETRY_DAYS)*DAY});
  return due.sort((a,b)=>(last.get(a.url)?.at||0)-(last.get(b.url)?.at||0));
}
const readRows=file=>!fs.existsSync(file)?[]:fs.readFileSync(file,"utf8").split("\n").flatMap(l=>{try{const r=JSON.parse(l);return r?.url?[r]:[]}catch{return[]}});

async function main(){
  const args=process.argv.slice(2),opt=(n,v)=>{const i=args.indexOf("--"+n);return i>=0?args[i+1]:v};
  const out=path.resolve(opt("out",path.join(root,".cache/columns.jsonl"))),until=Date.now()+Number(opt("minutes",40))*60000,limit=Number(opt("limit",0));
  const { makeReader,previewDataset }=await import("../mcp-server.mjs"),{ makePreviewFile }=await import("../worker.mjs");
  const file=p=>path.join(root,"public",p),env={ASSETS:{fetch:async r=>{const f=file(decodeURIComponent(new URL(r.url||r).pathname));return fs.existsSync(f)?new Response(fs.readFileSync(f)):new Response("",{status:404})}}};
  const part=k=>fs.readdirSync(file("mcp/"+k)).sort((a,b)=>parseInt(a)-parseInt(b)).flatMap(f=>JSON.parse(fs.readFileSync(file("mcp/"+k+"/"+f),"utf8")));
  const D=part("d"),X=part("x");if(D.length!==X.length)throw new Error("index parts disagree: "+D.length+" and "+X.length);
  const rows=readRows(out),live=new Set(),targets=D.map((d,i)=>{for(const f of X[i].files||[])live.add(f.u);return columnTarget(d,X[i])}).filter(Boolean);
  let due=dueTargets(targets,rows);if(limit)due=due.slice(0,limit);
  // rows of links that left the catalogue go; the newest row per link stays
  const newest=new Map();for(const r of rows)if(live.has(r.url)&&!(Date.parse(newest.get(r.url)?.checkedAt)>=Date.parse(r.checkedAt)))newest.set(r.url,r);
  const hosts=new Map(),stats={due:due.length,read:0,noHeader:0,failed:0,left:0},why={};for(const t of due)(hosts.get(t.host)||hosts.set(t.host,[]).get(t.host)).push(t);
  const reader=()=>makeReader(env,"https://data.vecture.be"),previewFile=makePreviewFile(env,{unpack:true});
  await Promise.all([...hosts].map(async([host,queue])=>{
    let silent=0;
    await Promise.all(Array.from({length:PER_HOST},async()=>{
      while(queue.length){
        if(Date.now()>until||silent>=10){stats.left+=queue.length;queue.length=0;return}
        const t=queue.shift(),p=await previewDataset(reader(),{id:t.id,rows:5},previewFile).catch(e=>({error:String(e?.message||e)}));
        const base={url:t.url,fmt:t.fmt,checkedAt:new Date().toISOString()};
        // the address that was opened must be the one the evidence is filed under
        if(p.error||p.file?.url!==t.url){silent=/timed out|HTTP (429|503|403)|fetch failed/i.test(p.error||"")?silent+1:0;stats.failed++;const k=host+": "+String(p.error||"another file was opened").slice(0,90);why[k]=(why[k]||0)+1;newest.set(t.url,{...base,tried:String(p.error||"").slice(0,160)});continue}
        silent=0;const cols=usableColumns(p.columns);cols.length?stats.read++:stats.noHeader++;
        newest.set(t.url,{...base,status:200,ok:true,formatMatch:formatSeen(t),cols});
      }
    }));
  }));
  fs.mkdirSync(path.dirname(out),{recursive:true});fs.writeFileSync(out,[...newest.values()].map(r=>JSON.stringify(r)).join("\n")+"\n");
  console.log("[columns] "+JSON.stringify(stats));for(const [k,n] of Object.entries(why).sort((a,b)=>b[1]-a[1]).slice(0,15))console.log("  "+n+" × "+k);
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))await main();
