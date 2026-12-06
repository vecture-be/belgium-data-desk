// Row-level change tracking for the full-file check (scripts/full-check.mjs).
//
// Each run keeps, per file, the sorted 64-bit hashes of its distinct rows (createColumnProfiler keepRowHashes). The next run
// compares its own hashes with them: rows added and removed since the previous check, without keeping any of the data itself.
// Hashes are stored per shard as a pack of two files, rows-<shard>.json (index) and rows-<shard>.bin (little-endian uint64),
// which the workflow keeps as release assets so they outlive the Actions cache.
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";

export const rowKey=url=>createHash("sha1").update(url).digest("hex").slice(0,16);

// The index and binary are separate release assets. Equal sizes do not
// prove they belong to the same run. Bind every offset and timestamp to
// the actual bytes, and reject the entire pack on corruption.
const digest=(files,buf)=>createHash("sha256").update(JSON.stringify(files)).update(buf).digest("hex");
const validTime=t=>typeof t==="string"&&Number.isFinite(Date.parse(t));
const validHashes=a=>a instanceof BigUint64Array&&a.every((v,i)=>i===0||v>a[i-1]);
export function readRowPack(dir,name){
  const out=new Map(),ix=path.join(dir,name+".json"),bin=path.join(dir,name+".bin");
  if(!fs.existsSync(ix)||!fs.existsSync(bin))return out;
  try{
    const index=JSON.parse(fs.readFileSync(ix,"utf8")),buf=fs.readFileSync(bin);
    if(index?.v!==2||index.bytes!==buf.length||!index.files||typeof index.files!=="object"||Array.isArray(index.files)||digest(index.files,buf)!==index.sha256)return out;
    let end=0;
    for(const [k,e] of Object.entries(index.files)){
      if(!e||!Number.isSafeInteger(e.off)||e.off!==end||!Number.isSafeInteger(e.n)||e.n<0||e.n>(buf.length-end)/8||!validTime(e.checkedAt))return new Map();
      const a=new BigUint64Array(e.n);
      for(let i=0;i<e.n;i++)a[i]=buf.readBigUInt64LE(end+i*8);
      if(!validHashes(a))return new Map();
      end+=e.n*8;out.set(k,{hashes:a,checkedAt:e.checkedAt});
    }
    return end===buf.length?out:new Map();
  }catch{return new Map()}
}
/** Carry over only compatible, valid and unexpired baselines. */
export function writeRowPack(dir,name,current,previous=new Map(),{now=Date.now(),maxAgeDays=56}={}){
  fs.mkdirSync(dir,{recursive:true});
  const all=new Map(previous);for(const [k,v] of current)all.set(k,v);
  const files=Object.create(null),parts=[];let off=0;
  for(const [k,{hashes,checkedAt}] of all){
    if(!validTime(checkedAt)||!validHashes(hashes))continue;
    if(!current.has(k)&&now-Date.parse(checkedAt)>maxAgeDays*86400000)continue;
    const b=Buffer.alloc(hashes.length*8);for(let i=0;i<hashes.length;i++)b.writeBigUInt64LE(hashes[i],i*8);
    files[k]={off,n:hashes.length,checkedAt};parts.push(b);off+=b.length;
  }
  const buf=Buffer.concat(parts);
  fs.writeFileSync(path.join(dir,name+".json"),JSON.stringify({v:2,bytes:off,files,sha256:digest(files,buf)}));
  fs.writeFileSync(path.join(dir,name+".bin"),buf);
  return Object.keys(files).length;
}

/** Distinct rows added and removed between two sorted hash arrays. */
export function diffSorted(before,after){
  let i=0,j=0,kept=0;
  while(i<before.length&&j<after.length){
    if(before[i]===after[j]){kept++;i++;j++}else if(before[i]<after[j])i++;else j++;
  }
  return{added:after.length-kept,removed:before.length-kept,kept};
}

/** What changed between the previous and the current whole-file profile of a file, as plain numbers. */
export function describeChange(prev,cur,diff=null){
  const pc=new Map((prev.profile?.columns||[]).map(c=>[c.name,c])),cc=new Map((cur.profile?.columns||[]).map(c=>[c.name,c]));
  const added=[...cc.keys()].filter(k=>!pc.has(k)),removed=[...pc.keys()].filter(k=>!cc.has(k));
  // where dated columns now end (or start), the usual sign of new periods; and numeric ranges that moved
  const coverage=[],ranges=[];
  for(const [name,c] of cc){
    const p=pc.get(name);if(!p)continue;
    if(c.to!=null&&p.to!=null&&(c.to!==p.to||c.from!==p.from))coverage.push({column:name,before:[p.from,p.to],after:[c.from,c.to]});
    else if((c.type==="number"||c.type==="integer")&&p.min!=null&&(c.min!==p.min||c.max!==p.max))ranges.push({column:name,before:[p.min,p.max],after:[c.min,c.max]});
  }
  const before=prev.profile?.rows??null,after=cur.profile?.rows??null;
  // changes that usually mean something broke rather than new data arrived
  const alerts=[];
  if(before>0&&after===0)alerts.push("emptied");
  else if(before>=20&&after!=null&&after<before*0.7)alerts.push("rows_dropped");
  if(removed.length)alerts.push("columns_removed");
  if(coverage.some(v=>v.after[1]<v.before[1]))alerts.push("coverage_shrank");
  return{
    ...(alerts.length?{alerts}:{}),
    since:prev.checkedAt,
    rows:{before:prev.profile?.rows??null,after:cur.profile?.rows??null},
    ...(diff?{distinct_rows_added:diff.added,distinct_rows_removed:diff.removed}:{}),
    ...(added.length||removed.length?{columns_added:added,columns_removed:removed}:{}),
    ...(coverage.length?{coverage:coverage.slice(0,5)}:{}),
    ...(ranges.length?{ranges:ranges.slice(0,5)}:{}),
  };
}
