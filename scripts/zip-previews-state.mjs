// Fetches the published ZIP previews into .cache/zip-previews-state.jsonl, or publishes the ones read here (--publish). Needs the gh command line tool.
// A missing release is not an error: the previews of the weekly job are then all there is.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { gunzipSync,gzipSync } from "node:zlib";
import { fileURLToPath } from "node:url";
import { loadPrepared } from "./read-zip-previews.mjs";

const cache=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"../.cache"),TAG="zip-previews-state",NAME="zip-previews.jsonl.gz";
const REPO=process.env.GITHUB_REPOSITORY||"vecture-be/belgium-data-desk",gh=(...a)=>execFileSync("gh",[...a,"-R",REPO],{stdio:["ignore","pipe","pipe"]});
fs.mkdirSync(cache,{recursive:true});
if(process.argv.includes("--publish")){
  const rows=loadPrepared(path.join(cache,"zip-previews.jsonl")).filter(r=>r.answer?.rows);if(rows.length<100)throw new Error("only "+rows.length+" previews here: not publishing");
  fs.writeFileSync(path.join(cache,NAME),gzipSync(rows.map(r=>JSON.stringify(r)).join("\n")+"\n"));
  try{gh("release","view",TAG)}catch{gh("release","create",TAG,"--prerelease","--title","ZIP preview state","--notes","First rows of tables inside publishers' ZIP files, read ahead for previews. Used by the deploy; not a data release.")}
  gh("release","upload",TAG,path.join(cache,NAME),"--clobber");console.log("[zip previews] published "+rows.length);
}else try{
  gh("release","download",TAG,"-p",NAME,"-D",cache,"--clobber");
  const text=gunzipSync(fs.readFileSync(path.join(cache,NAME)));fs.writeFileSync(path.join(cache,"zip-previews-state.jsonl"),text);console.log("[zip previews] published state: "+(text.toString().split("\n").length-1)+" rows");
}catch(e){console.log("[zip previews] no published state: "+String(e.stderr||e.message).trim().slice(0,160))}
