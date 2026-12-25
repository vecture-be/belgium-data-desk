// Prepares the previews of tables inside ZIP files. Unpacking an archive costs far more CPU than a live request may use (Workers free plan:
// 10 ms), so it happens here, in read-columns.yml, and the live service only hands out the result.
//   node scripts/read-zip-previews.mjs [--out .cache/zip-previews.jsonl] [--minutes 15] [--limit 0]
// Needs an index built with ZIP_CANDIDATES=all. Resumable: an archive read in the last 28 days, or tried without success in the last 7, is not asked again.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { opensWithText } from "../zip-preview.mjs";
import { dueTargets } from "./read-columns.mjs";

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"..");
const PER_HOST=2,ROWS=20,RECORD_MS=60000,KEEP=180*86400000;
/** The weekly job's results together with the published state: some publishers (geoservices.wallonie.be) do not answer GitHub's machines, so their
 *  archives are read elsewhere and published in the "zip-previews-state" release (docs/operations.md). Per record the newest answer of the last
 *  180 days counts; a failed attempt never replaces it. */
export function mergeRows(rows,now=Date.now()){
  const best=new Map(),at=r=>Date.parse(r.checkedAt)||0,good=r=>!!r.answer?.rows&&now-at(r)<KEEP;
  for(const r of rows){const b=best.get(r.key);if(!b||good(r)>good(b)||good(r)===good(b)&&at(r)>at(b))best.set(r.key,r)}
  return[...best.values()].map(r=>r.answer&&!good(r)?{id:r.id,key:r.key,checkedAt:r.checkedAt,tried:"the rows read earlier are too old"}:r);
}
export const loadPrepared=(file,now)=>mergeRows([file,file.replace(/\.jsonl$/,"-state.jsonl")].flatMap(readRows),now);
/** One archive that never answers must not hold up the others. */
export function within(ms,work){let timer;return Promise.race([work,new Promise((_,no)=>{timer=setTimeout(()=>no(new Error("timed out after "+ms/1000+" s")),ms)})]).finally(()=>clearTimeout(timer))}
export const readRows=file=>!fs.existsSync(file)?[]:fs.readFileSync(file,"utf8").split("\n").flatMap(l=>{try{const r=JSON.parse(l);return r?.id&&r.key?[r]:[]}catch{return[]}});
/** The archives of a record that need preparing; one key per record and its links, so a changed link is read again. */
export function zipTarget(d,x){
  if(d.k!=="dataset"||(x.files||[]).some(f=>f.r))return null;
  const files=(x.files||[]).filter(f=>f.zr);
  return files.length&&!files.some(f=>opensWithText(f.u))?{id:d.id,url:zipKey(d.id,files),host:new URL(files[0].u).hostname}:null;
}
export const zipKey=(id,files)=>id+" "+files.map(f=>f.u).sort().join(" ");

async function main(){
  const args=process.argv.slice(2),opt=(n,v)=>{const i=args.indexOf("--"+n);return i>=0?args[i+1]:v};
  const out=path.resolve(opt("out",path.join(root,".cache/zip-previews.jsonl"))),until=Date.now()+Number(opt("minutes",15))*60000,limit=Number(opt("limit",0));
  const { makeReader,previewDataset }=await import("../mcp-server.mjs"),{ makePreviewFile }=await import("../worker.mjs");
  const file=p=>path.join(root,"public",p),env={ASSETS:{fetch:async r=>{const f=file(decodeURIComponent(new URL(r.url||r).pathname));return fs.existsSync(f)?new Response(fs.readFileSync(f)):new Response("",{status:404})}}};
  const part=k=>fs.readdirSync(file("mcp/"+k)).sort((a,b)=>parseInt(a)-parseInt(b)).flatMap(f=>JSON.parse(fs.readFileSync(file("mcp/"+k+"/"+f),"utf8")));
  const D=part("d"),X=part("x"),targets=D.map((d,i)=>zipTarget(d,X[i])).filter(Boolean),wanted=new Set(targets.map(t=>t.url));
  const newest=new Map(loadPrepared(out).filter(r=>wanted.has(r.key)).map(r=>[r.key,r]));
  let due=dueTargets(targets,[...newest.values()].map(r=>({url:r.key,checkedAt:r.checkedAt,cols:r.answer?[]:null})));if(limit)due=due.slice(0,limit);
  const hosts=new Map(),stats={due:due.length,read:0,failed:0,left:0},why={};for(const t of due)(hosts.get(t.host)||hosts.set(t.host,[]).get(t.host)).push(t);
  const previewFile=makePreviewFile(env,{unpack:true});let done=0;
  const save=()=>{fs.mkdirSync(path.dirname(out),{recursive:true});fs.writeFileSync(out,[...newest.values()].map(r=>JSON.stringify(r)).join("\n")+"\n")};
  await Promise.all([...hosts].map(async([host,queue])=>{
    let silent=0;
    await Promise.all(Array.from({length:PER_HOST},async()=>{
      while(queue.length){
        if(Date.now()>until||silent>=10){stats.left+=queue.length;queue.length=0;return}
        const t=queue.shift(),p=await within(RECORD_MS,previewDataset(makeReader(env,"https://data.vecture.be"),{id:t.id,rows:ROWS},previewFile)).catch(e=>({error:String(e?.message||e)}));
        if(++done%25===0)save();
        const base={id:t.id,key:t.url,checkedAt:new Date().toISOString()},old=newest.get(t.url);
        if(p.error){silent=/timed out|stopped sending|HTTP (429|503|403)|fetch failed/i.test(p.error)?silent+1:0;stats.failed++;const k=host+": "+p.error.slice(0,110);why[k]=(why[k]||0)+1;
          if(!old?.answer)newest.set(t.url,{...base,tried:p.error.slice(0,160)});continue}
        silent=0;
        // a map layer or an Excel file answered: that is read live, nothing to prepare
        if(!p.archive_contents){newest.set(t.url,{...base,tried:"another file answered"});continue}
        stats.read++;newest.set(t.url,{...base,answer:p});
      }
    }));
  }));
  save();
  console.log("[zip previews] "+JSON.stringify(stats));for(const [k,n] of Object.entries(why).sort((a,b)=>b[1]-a[1]).slice(0,20))console.log("  "+n+" × "+k);
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){await main();process.exit(0)}   // an abandoned request must not keep the job alive
