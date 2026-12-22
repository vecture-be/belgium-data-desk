// Answer-level regression checks: questions with officially known answers (eval-relevance/golden-facts.json) asked to a running
// server through MCP, as an assistant would. Run after every deploy; a failure means an answer changed, whether through our code or
// a source that changed meaning, format or figures.
//   node scripts/check-golden.mjs [origin]        default https://data.vecture.be; exit code 1 on any failed check
// Each fact: {question, tool, args, expect: [{path, equals | between: [lo, hi] | matches: "regex"}], optional max_bytes, source, why}.
import fs from "node:fs";
import { callExpectedDeployment } from "./smoke-retry.mjs";
import { testHeaders } from "./test-signature.mjs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const origin=(process.argv[2]||"https://data.vecture.be").replace(/\/$/,"");
const file=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"../eval-relevance/golden-facts.json");
const facts=JSON.parse(fs.readFileSync(file,"utf8"));
const EXPECTED=process.env.BDD_EXPECTED_DEPLOYMENT||"";
const get=(o,p)=>p.split(".").reduce((v,k)=>v==null?v:v[/^\d+$/.test(k)?Number(k):k],o);

export function checkExpect(answer,expect){
  const problems=[];
  for(const e of expect){
    // {any:[[...], [...]]}: one of several correct answers (a source that changes what it keeps); holds when one group holds
    if(e.any){
      const tried=e.any.map(g=>checkExpect(answer,g));
      if(tried.every(p=>p.length))problems.push("none of the accepted answers holds: "+tried.map(p=>p.join("; ")).join(" | "));
      continue;
    }
    const v=get(answer,e.path);
    if("equals" in e&&v!==e.equals)problems.push(e.path+" is "+JSON.stringify(v)+", expected "+JSON.stringify(e.equals));
    if(e.between&&!(typeof v==="number"&&v>=e.between[0]&&v<=e.between[1]))problems.push(e.path+" is "+JSON.stringify(v)+", expected between "+e.between.join(" and "));
    if(e.matches&&!new RegExp(e.matches,"i").test(String(v??"")))problems.push(e.path+" is "+JSON.stringify(v)+", expected to match /"+e.matches+"/");
  }
  return problems;
}

async function main(){
  let failed=0,warned=0;
  for(const f of facts){
    let answer;
    try{
      const r=await callExpectedDeployment(async()=>{
        const body=JSON.stringify({jsonrpc:"2.0",id:1,method:"tools/call",params:{name:f.tool,arguments:f.args}});
        const response=await fetch(origin+"/mcp",{method:"POST",headers:{"content-type":"application/json",accept:"application/json, text/event-stream","mcp-protocol-version":"2025-06-18",...testHeaders(body)},body});
        return {revision:response.headers.get("x-bdd-deployment-revision"),body:await response.text()};
      },EXPECTED);
      answer=JSON.parse(JSON.parse(r.body).result.content[0].text);
    }catch(e){
      if(/^Deployment revision mismatch:|^Invalid expected deployment revision/.test(e.message))throw e;
      answer={error:"no answer: "+e.message};
    }
    // The official service being down (or only partly answering, complete: false) says nothing about our answer: warn, don't fail.
    // A network failure or a non-JSON reply from the source ("The weather service…" from Meteoalarm, Elia "fetch failed") is the source
    // being down too; a wrong value is still a failure.
    const upstream=(answer.error&&/did not answer|could not be reached|try again in a minute|answered HTTP 5\d\d|fetch failed|is not valid JSON|ECONNRESET|ETIMEDOUT|EAI_AGAIN|UND_ERR|timed? ?out|aborted/i.test(answer.error))||answer.complete===false;
    const problems=upstream?[]:answer.error?["answered an error: "+answer.error]:checkExpect(answer,f.expect);
    // Byte budgets count the parsed tool JSON once, not the duplicate envelope
    // or host-specific token consumption. Do not skip verified static facts.
    if(!upstream&&Number.isSafeInteger(f.max_bytes)&&f.max_bytes>0){
      const bytes=Buffer.byteLength(JSON.stringify(answer),"utf8");
      if(bytes>f.max_bytes)problems.push("serialized answer exceeds byte budget: "+bytes+" > "+f.max_bytes);
    }
    console.log((upstream?"WARN ":problems.length?"FAIL ":"PASS ")+f.question+(upstream?" (the source did not answer in full; not checked)":"")+(problems.length?"\n     "+problems.join("\n     ")+"\n     source: "+f.source:""));
    if(upstream)warned++;else if(problems.length)failed++;
  }
  console.log(facts.length-failed-warned+"/"+facts.length+" golden facts hold on "+origin+(warned?"; "+warned+" not checked (source down)":""));
  process.exit(failed?1:0);
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))main();
