// Optional publisher-source audit. Fixed public URLs, bounded reads, no user
// input. Review outputs are evidence for maintainers, not automatic schema
// promotion or a dependency of the production analytical interface.
import {createHash} from "node:crypto";
import {parseDelimitedText} from "../public/tabular-records-v1.mjs";
const root="https://opendata.apps.mow.vlaanderen.be/fietstellingen/";
const files=["README.md","sites.csv","richtingen.csv"];
for(const file of files){
  try{
    const response=await fetch(root+file,{redirect:"error",signal:AbortSignal.timeout(15000),headers:{"user-agent":"Belgium-Data-Desk/3.1 (+https://data.vecture.be)"}});
    if(response.status!==200||!response.body)throw Error("HTTP "+response.status);
    const reader=response.body.getReader(),parts=[];let size=0;
    try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>256*1024)throw Error("source exceeds review budget");parts.push(value)}}finally{await reader.cancel().catch(()=>{})}
    const bytes=Buffer.concat(parts),text=bytes.toString("utf8").replace(/^\uFEFF/,"");
    if(/^\s*<(?:!doctype|html|error)/i.test(text))throw Error("markup instead of source content");
    const sha256=createHash("sha256").update(bytes).digest("hex");
    if(file==="README.md"){console.log(JSON.stringify({file,bytes:size,sha256,documentation:text.slice(0,10000)}));continue}
    const p=parseDelimitedText(text,{headerMode:"raw",sampleRows:4,inferRows:0});
    if(p.malformedRows||!p.rowCount)throw Error("invalid positional records");
    console.log(JSON.stringify({file,bytes:size,sha256,records:p.rowCount,width:p.headers.length,samples:p.samples.map(r=>p.headers.map(k=>r[k])),distinct_first_column:new Set(p.samples.map(r=>r.field_1)).size}));
  }catch(e){console.log(JSON.stringify({file,status:"unavailable",reason:String(e.message||e)}))}
}
