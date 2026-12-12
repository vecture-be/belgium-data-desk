// Isolated operator CLI; never activates or uploads an edition.
import {spawnSync} from "node:child_process";
import {mkdir,open,link,unlink,readFile,lstat} from "node:fs/promises";
import {join,resolve,dirname} from "node:path";
import {fileURLToPath,pathToFileURL} from "node:url";
import {randomUUID} from "node:crypto";
import {captureCodexHistoricalEdition,replayCodexHistoricalEdition} from "../lib/codex-historical-edition.mjs";
const root=resolve(dirname(fileURLToPath(import.meta.url)),"..");
const bridge=`
import sys,json,importlib.util,datetime
spec=importlib.util.spec_from_file_location("source_audit",sys.argv[1])
m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
import re
path=sys.argv[2]
if not re.fullmatch(r"/api/WetgevingArtikel/[1-9][0-9]*/Versies",path): raise ValueError("unexpected path")
raw,e=m.read(m.CODEX+path,"codex.opendata.api.vlaanderen.be")
def unique(pairs):
    out={}
    for k,v in pairs:
        if k in out: raise ValueError("duplicate key")
        out[k]=v
    return out
def invalid(_): raise ValueError("invalid constant")
print(json.dumps({"payload":json.loads(raw.decode("utf-8"),object_pairs_hook=unique,parse_constant=invalid),"sha256":e["sha256"],"observedOn":datetime.datetime.now(datetime.timezone.utc).date().isoformat()},allow_nan=False))
`;
export async function readPublisher(path){
  const r=spawnSync("python3",["-c",bridge,join(root,"scripts/audit-legislative-sources.py"),path],{encoding:"utf8",timeout:60000,maxBuffer:16*1024*1024});
  if(r.error||r.status!==0)throw Error("canonical publisher reader unavailable; stopped");
  return JSON.parse(r.stdout);
}
// Filesystem persistence is a staging interface, not the #440 activation store.
export async function retainPrivateEdition(dir,edition){
  replayCodexHistoricalEdition(edition,edition.editionId);
  dir=resolve(dir);
  await mkdir(dir,{recursive:true,mode:0o700});
  const st=await lstat(dir);
  if(!st.isDirectory()||st.isSymbolicLink()||(st.mode&0o077)!==0)throw Error("private directory required");
  const target=join(dir,edition.editionId+".json"), temp=join(dir,"."+randomUUID()+".tmp");
  let f;
  try {
    f=await open(temp,"wx",0o600);
    await f.writeFile(JSON.stringify(edition));await f.sync();await f.close();f=null;
    try{await link(temp,target);}catch(e){if(e.code!=="EEXIST")throw e;await loadPrivateEdition(dir,edition.editionId);}
    const d=await open(dir,"r");try{await d.sync();}finally{await d.close();}
  }finally{if(f)await f.close();await unlink(temp).catch(e=>{if(e.code!=="ENOENT")throw e;});}
  return target;
}
export async function loadPrivateEdition(dir,editionId){
  if(typeof editionId!=="string"||! /^[a-f0-9]{64}$/.test(editionId))throw Error("invalid edition ID");
  const file=join(dir,editionId+".json"),st=await lstat(file);
  if(!st.isFile()||st.isSymbolicLink()||(st.mode&0o077)!==0||st.size>32*1024*1024)throw Error("invalid private edition file");
  return replayCodexHistoricalEdition(JSON.parse(await readFile(file,"utf8")),editionId);
}
async function main(){
  // Live dry run only. Retention for actual source editions is deliberately
  // delegated to an operator after #478 conditions evidence is bound by #440.
  const args=process.argv.slice(2);
  if(args[0]!=="--observe"||args.length<2||args.slice(1).some(x=>! /^[1-9][0-9]*$/.test(x)))throw Error("usage: --observe ARTICLE_ID ... (no retention)");
  const e=await captureCodexHistoricalEdition(args.slice(1).map(Number),{read:readPublisher});
  const r=replayCodexHistoricalEdition(e,e.editionId);
  console.log(JSON.stringify({editionId:r.editionId,articles:r.articles,versions:r.versions,persistent:false,activationEligible:false}));
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)main().catch(e=>{console.error(e.message);process.exitCode=1;});
