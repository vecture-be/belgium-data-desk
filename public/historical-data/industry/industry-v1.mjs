const el=id=>document.getElementById(id);let d,current=[];const loaded=new Map();
const fmt=v=>typeof v==="number"?v.toLocaleString("en-BE"):v;
const label=c=>{const x=d.codes[c]||[];return x[0]||x[1]||(c==="total"?"All products":"")};
const unit=u=>d.units[u]||u;
const division=c=>c==="total"?"total":c.slice(0,2);
async function load(div){if(!loaded.has(div)){const r=await fetch("./division/"+div+"-v1.json");if(!r.ok)throw Error();const x=await r.json();for(const row of x.rows)row[8]=x.sources[row[8]];loaded.set(div,x.rows)}return loaded.get(div)}
function find(q){const codes=Object.keys(d.codes);if(!q)return codes.filter(c=>c.length===2||c==="total");
  if(/^\d/.test(q))return codes.filter(c=>c.toLowerCase().startsWith(q));
  return codes.filter(c=>c===q||d.codes[c].join(" ").toLowerCase().includes(q))}
async function render(){
  const q=el("q").value.trim().toLowerCase(),kind=el("kind").value,table=el("table").value,from=+el("from").value||0,to=+el("to").value||9999;
  el("status").textContent="Loading…";el("download").disabled=true;
  const codes=new Set(find(q)),divs=[...new Set([...codes].map(division))];
  let rows=[];
  try{for(const part of await Promise.all(divs.map(load)))rows=rows.concat(part)}catch{el("status").textContent="Data could not be loaded.";return}
  current=rows.filter(r=>codes.has(r[1])&&(!table||r[0]===table)&&(!kind||(kind==="year")===(r[3].length===4))&&+r[3].slice(0,4)>=from&&+r[3].slice(0,4)<=to)
    .sort((a,b)=>a[1].localeCompare(b[1])||(a[0]<b[0]?1:a[0]>b[0]?-1:0)||a[2].localeCompare(b[2])||a[3].localeCompare(b[3]));
  el("results").replaceChildren();
  for(const r of current.slice(0,1000)){const tr=document.createElement("tr");
    for(const v of [r[3],r[1],label(r[1]),fmt(r[4]),unit(r[2])]){const td=document.createElement("td");td.textContent=v;tr.append(td)}
    if(r[7]!==null)tr.children[3].title="An earlier issue printed the provisional figure "+fmt(r[7]);
    const td=document.createElement("td"),a=document.createElement("a"),pdf=r[8];a.href=d.source_base+pdf+"#page="+r[9];a.target="_blank";a.rel="noopener noreferrer";
    a.textContent=pdf.replace(/^S600\.A2[NF]_/,"").replace(".pdf","")+" p."+r[9];td.append(a);tr.append(td);el("results").append(tr)}
  el("status").textContent=current.length.toLocaleString("en-BE")+" values"+(current.length>1000?" (first 1,000 shown; download for all)":"");el("download").disabled=!current.length}
function csv(){const esc=s=>'"'+String(s??"").replaceAll('"','""')+'"';return ["code,product_as_printed,measure,period,value,unit,provisional_value,source_url",...current.map(r=>[r[1],label(r[1]),r[0]==="value"?"value of deliveries":"quantity",r[3],r[4],unit(r[2]),r[7]??"",d.source_base+r[8]+"#page="+r[9]].map(esc).join(","))].join("\n")}
el("filters").addEventListener("submit",e=>{e.preventDefault();render()});
for(const id of ["kind","table"])el(id).addEventListener("change",render);
el("download").addEventListener("click",()=>{if(!current.length)return;const u=URL.createObjectURL(new Blob([csv()],{type:"text/csv;charset=utf-8"}));const a=document.createElement("a");a.href=u;a.download="prodcom.csv";a.click();setTimeout(()=>URL.revokeObjectURL(u),1000)});
try{const r=await fetch("./index-v1.json");if(!r.ok)throw Error();d=await r.json();render()}catch(e){el("status").textContent="Data could not be loaded."}
