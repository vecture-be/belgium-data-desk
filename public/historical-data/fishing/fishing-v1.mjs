const el=id=>document.getElementById(id);
let d,current=[];
const fmt=v=>typeof v==="number"?v.toLocaleString("en-BE"):v;
const isQty=m=>/qty/.test(m);
function render(){
  const c=el("cls").value,mq=el("measure").value,kind=el("kind").value,from=+el("from").value,to=+el("to").value;
  current=d.rows.filter(r=>(!c||r[0]===c)&&(!mq||(mq==="q")===isQty(r[1]))&&(!kind||(kind==="year")===(r[2].length===4))&&+r[2].slice(0,4)>=from&&+r[2].slice(0,4)<=to)
    .sort((a,b)=>a[2].localeCompare(b[2])||a[0].localeCompare(b[0])||a[1].localeCompare(b[1]));
  el("results").replaceChildren();
  for(const r of current.slice(0,1000)){const tr=document.createElement("tr"),m=d.measures[r[1]];
    for(const v of [r[2],d.grounds[r[0]][2],m[0],fmt(r[3]),m[1],r[4]==="a"?"checked":"consensus ("+r[5]+" PDFs)"]){const td=document.createElement("td");td.textContent=v;tr.append(td)}
    if(r[6]!==null)tr.children[3].title="Earlier issues printed the provisional figure "+fmt(r[6]);
    const td=document.createElement("td"),a=document.createElement("a"),pdf=d.sources[r[7]];a.href=d.source_base+pdf+"#page="+r[8];a.target="_blank";a.rel="noopener noreferrer";a.textContent=pdf.replace(/^S510\.A1[NF]_(Landbouwstat|Stat_agri)_/,"").replace(".pdf","")+" p."+r[8];td.append(a);tr.append(td);el("results").append(tr)}
  el("status").textContent=current.length.toLocaleString("en-BE")+" values"+(current.length>1000?" (first 1,000 shown; download for all)":"");
  el("download").disabled=!current.length}
function csv(){const esc=s=>'"'+String(s??"").replaceAll('"','""')+'"';
  return ["fishing_ground,measure,unit,period,value,basis,pdfs_agree,provisional_value,source_url",...current.map(r=>[r[0],d.measures[r[1]][0],d.measures[r[1]][1],r[2],r[3],r[4]==="a"?"checked":"consensus",r[5],r[6]??"",d.source_base+d.sources[r[7]]+"#page="+r[8]].map(esc).join(","))].join("\n")}
el("filters").addEventListener("submit",e=>{e.preventDefault();render()});
for(const id of ["cls","measure","kind"])el(id).addEventListener("change",render);
el("download").addEventListener("click",()=>{if(!current.length)return;const u=URL.createObjectURL(new Blob([csv()],{type:"text/csv;charset=utf-8"}));const a=document.createElement("a");a.href=u;a.download="fishing-grounds.csv";a.click();setTimeout(()=>URL.revokeObjectURL(u),1000)});
try{const r=await fetch("./fishing-grounds-v1.json");if(!r.ok)throw Error();d=await r.json();
  const s=el("cls");s.add(new Option("All grounds",""));for(const [k,v] of Object.entries(d.grounds))s.add(new Option(v[2]+" ("+v[0]+" / "+v[1]+")",k));
  s.value="total";render()}catch(e){el("status").textContent="Data could not be loaded."}
