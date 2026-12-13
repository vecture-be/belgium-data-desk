const el=id=>document.getElementById(id);let d,current=[];
const fmt=v=>typeof v==="number"?v.toLocaleString("en-BE"):v;
const label=c=>{const x=d.descriptions[c]||{};return x.nl||x.fr||""};
function render(){const q=el("q").value.trim().toLowerCase(),from=el("from").value||"0000",to=el("to").value||"9999";
  current=d.rows.filter(r=>{const p=r[3].length===4?r[3]+"-00":r[3];return p>=from.slice(0,7)&&p<=to.slice(0,7)+"z"&&(!q||r[1].startsWith(q)||(label(r[1])+" "+((d.descriptions[r[1]]||{}).fr||"")).toLowerCase().includes(q))})
    .sort((a,b)=>a[1].localeCompare(b[1])||a[3].localeCompare(b[3]));
  el("results").replaceChildren();
  for(const r of current.slice(0,1000)){const tr=document.createElement("tr");
    for(const v of [r[3],r[1],label(r[1]),fmt(r[4]),d.units[r[2]]||r[2]]){const td=document.createElement("td");td.textContent=v;tr.append(td)}
    if(r[6]!==null)tr.children[3].title="An earlier issue printed the provisional figure "+fmt(r[6]);
    const td=document.createElement("td"),a=document.createElement("a"),pdf=d.sources[r[7]];a.href=d.source_base+pdf+"#page="+r[8];a.target="_blank";a.rel="noopener noreferrer";a.textContent=pdf.replace(/^S600\.A2[NF]_/,"").replace(".pdf","")+" p."+r[8];td.append(a);tr.append(td);el("results").append(tr)}
  el("status").textContent=current.length.toLocaleString("en-BE")+" values"+(current.length>1000?" (first 1,000 shown; download for all)":"");el("download").disabled=!current.length}
function csv(){const esc=s=>'"'+String(s??"").replaceAll('"','""')+'"';return ["code,product_as_printed,period,value,unit,provisional_value,source_url",...current.map(r=>[r[1],label(r[1]),r[3],r[4],d.units[r[2]]||r[2],r[6]??"",d.source_base+d.sources[r[7]]+"#page="+r[8]].map(esc).join(","))].join("\n")}
el("filters").addEventListener("submit",e=>{e.preventDefault();render()});
el("download").addEventListener("click",()=>{if(!current.length)return;const u=URL.createObjectURL(new Blob([csv()],{type:"text/csv;charset=utf-8"}));const a=document.createElement("a");a.href=u;a.download="prodcom.csv";a.click();setTimeout(()=>URL.revokeObjectURL(u),1000)});
try{const r=await fetch("./prodcom-v1.json");if(!r.ok)throw Error();d=await r.json();el("q").value="15";render()}catch(e){el("status").textContent="Data could not be loaded."}
