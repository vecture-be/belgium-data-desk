const el=id=>document.getElementById(id);let d,current=[];
// row: survey, code, measure, unit, year, value (null = confidential), earlier value, source, page
const fmt=v=>v===null?"confidential":v.toLocaleString("en-BE");
const name=r=>{const n=d.names[r[0]+"|"+r[1]]||["",""];return n[0]||n[1]};
const link=r=>d.source_base+d.sources[r[7]]+"#page="+r[8];
function render(){const q=el("q").value.trim().toLowerCase(),m=el("measure").value,s=el("survey").value,from=+el("from").value||0,to=+el("to").value||9999;
  const hit=r=>!q||r[1].toLowerCase().startsWith(q)||(d.names[r[0]+"|"+r[1]]||[]).join(" ").toLowerCase().includes(q);
  current=d.rows.filter(r=>(!s||r[0]===s)&&(!m||r[2]===m)&&+r[4]>=from&&+r[4]<=to&&hit(r));
  el("results").replaceChildren();
  for(const r of current.slice(0,1000)){const tr=document.createElement("tr");
    for(const v of [r[4],r[1],name(r),d.measures[r[2]],fmt(r[5]),r[3]]){const td=document.createElement("td");td.textContent=v;tr.append(td)}
    if(r[6]!==null)tr.children[4].title="An earlier book printed "+fmt(r[6]);
    const td=document.createElement("td"),a=document.createElement("a");a.href=link(r);a.target="_blank";a.rel="noopener noreferrer";
    a.textContent=d.sources[r[7]].replace(/^S600\.A2[NF]_Prodcom_non-prodcom_/,"").replace("_01","").replace(".pdf","")+" p."+r[8];td.append(a);tr.append(td);el("results").append(tr)}
  el("status").textContent=current.length.toLocaleString("en-BE")+" figures"+(current.length>1000?" (first 1,000 shown; download for all)":"");el("download").disabled=!current.length}
function csv(){const esc=s=>'"'+String(s??"").replaceAll('"','""')+'"';return ["survey,nace_code,activity,measure,unit,year,value,earlier_value,source_url",...current.map(r=>[r[0],r[1],name(r),d.measures[r[2]],r[3],r[4],r[5]===null?"confidential":r[5],r[6],link(r)].map(esc).join(","))].join("\n")}
el("filters").addEventListener("submit",e=>{e.preventDefault();render()});
for(const id of ["measure","survey"])el(id).addEventListener("change",render);
el("download").addEventListener("click",()=>{if(!current.length)return;const u=URL.createObjectURL(new Blob([csv()],{type:"text/csv;charset=utf-8"}));const a=document.createElement("a");a.href=u;a.download="industry-activity.csv";a.click();setTimeout(()=>URL.revokeObjectURL(u),1000)});
try{const r=await fetch("./industry-activity-v1.json");if(!r.ok)throw Error();d=await r.json();
  for(const [k,v] of Object.entries(d.measures))el("measure").add(new Option(v,k));el("measure").add(new Option("All measures",""));el("measure").value="persons";render()}catch(e){el("status").textContent="Data could not be loaded."}
