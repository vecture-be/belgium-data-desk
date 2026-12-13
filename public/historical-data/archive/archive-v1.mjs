const el=id=>document.getElementById(id);
const cache={};let current=[];
const title=r=>r.t.nl||r.t.fr||"";
const hdr=r=>(r.h.nl||r.h.fr||"").replaceAll(" / "," · ");
const year=r=>Number(String(r.l).slice(0,4));
async function load(col){if(!cache[col]){el("status").textContent="Loading…";const res=await fetch("./"+col+"-v1.json");if(!res.ok)throw Error("HTTP "+res.status);cache[col]=await res.json()}return cache[col]}
function cell(v,m){return v===null?"·":v+(m?" "+m:"")}
async function render(){
  const col=el("col").value,q=el("q").value.trim().toLowerCase(),from=Number(el("from").value),to=Number(el("to").value);
  let d;try{d=await load(col)}catch(e){el("status").textContent="Data could not be loaded.";return}
  el("full").href="./"+col+"-v1.json";
  current=d.rows.filter(r=>{const y=year(r);return y>=from&&y<=to&&(!q||(title(r)+" "+(r.t.fr||"")+" "+hdr(r)).toLowerCase().includes(q))});
  const shown=current.slice(0,500);el("results").replaceChildren();
  for(const r of shown){const tr=document.createElement("tr");
    for(const t of [title(r),hdr(r),r.l]){const td=document.createElement("td");td.textContent=t;tr.append(td)}
    const tv=document.createElement("td");tv.textContent=r.v.map((v,i)=>cell(v,r.m[i])).join(" | ");tr.append(tv);
    const ts=document.createElement("td");for(const [pdf,page] of r.src){const a=document.createElement("a");a.href=d.base_url+pdf+"#page="+page;a.textContent=pdf.replace(/^S\d+\.A\d[NF]_/,"")+" p."+page;a.target="_blank";a.rel="noopener noreferrer";ts.append(a," ")}tr.append(ts);
    el("results").append(tr)}
  el("status").textContent=current.length.toLocaleString("en-BE")+" rows"+(current.length>shown.length?" (first 500 shown; download for all)":"");
  el("download").disabled=!current.length}
function csv(){const esc=s=>'"'+String(s??"").replaceAll('"','""')+'"';const n=Math.max(...current.map(r=>r.v.length));
  const head=["collection","table","columns","period","period_kind",...Array.from({length:n},(_,i)=>"value_"+(i+1)),...Array.from({length:n},(_,i)=>"method_"+(i+1)),"sources"];
  return [head.join(","),...current.map(r=>[r.c,title(r),hdr(r),r.l,r.p,...Array.from({length:n},(_,i)=>r.v[i]??""),...Array.from({length:n},(_,i)=>r.m[i]??""),r.src.map(s=>s.join(" p")).join("; ")].map(esc).join(","))].join("\n")}
el("filters").addEventListener("submit",e=>{e.preventDefault();render()});
el("col").addEventListener("change",render);
el("download").addEventListener("click",()=>{if(!current.length)return;const u=URL.createObjectURL(new Blob([csv()],{type:"text/csv;charset=utf-8"}));const a=document.createElement("a");a.href=u;a.download=el("col").value+"-tables.csv";a.click();setTimeout(()=>URL.revokeObjectURL(u),1000)});
render();
