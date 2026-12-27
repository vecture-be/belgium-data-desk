// Limits per caller for the MCP tools, so that one busy caller cannot use up what everyone shares. An ordinary address gets its own counter;
// Claude and ChatGPT call for many people from a few published addresses, so each of them has one larger counter.
// The address is only the key of a counter: it is not stored or logged.
import { RANGES } from "./assistant-ranges.mjs";
const number=ip=>{const m=/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(ip);return m&&m.slice(1).every(x=>+x<256)?((+m[1]<<24)|(+m[2]<<16)|(+m[3]<<8)|+m[4])>>>0:null};
const NETS=Object.entries(RANGES).flatMap(([who,list])=>list.map(c=>{const [a,bits]=c.split("/"),size=2**(32-bits),from=Math.floor(number(a)/size)*size;return{who,from,to:from+size-1}}));
/** One IPv6 connection owns a whole /64, so that is what is counted. */
const network=ip=>{
  if(!ip.includes(":"))return ip;
  const [head,tail]=ip.toLowerCase().split("::"),h=head?head.split(":"):[],t=tail?tail.split(":"):[];
  const full=tail===undefined?h:[...h,...Array(Math.max(0,8-h.length-t.length)).fill("0"),...t];
  return full.slice(0,4).map(x=>x.replace(/^0+(?=.)/,"")).join(":")+"::/64";
};
export function callerOf(ip){
  const address=String(ip||"").trim(),n=number(address),who=n===null?null:NETS.find(r=>n>=r.from&&n<=r.to)?.who;
  return who?{assistant:true,key:who}:{assistant:false,key:address?network(address):"unknown"};
}
/** kind: "all" for every tool call, "live" for the tools that ask a publisher at that moment. A counter that fails never blocks an answer. */
export async function callerAllowed(env,ip,kind){
  const c=callerOf(ip),binding=kind==="live"?(c.assistant?env?.MCP_LIVE_ASSISTANT_LIMITER:env?.MCP_LIVE_CALLER_LIMITER):(c.assistant?env?.MCP_ASSISTANT_LIMITER:env?.MCP_CALLER_LIMITER);
  if(!binding?.limit)return true;
  try{return(await binding.limit({key:kind+":"+c.key}))?.success!==false}catch{return true}
}
