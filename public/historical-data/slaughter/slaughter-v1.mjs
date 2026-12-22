const el=id=>document.getElementById(id);
let meta,current=[];const cache={};
function fill(id,entries,all){const s=el(id);s.replaceChildren();if(all)s.add(new Option(all,""));for(const [v,l] of entries)s.add(new Option(l,v))}
async function table(t){if(!cache[t]){const r=await fetch("./"+t+"-v1.json");if(!r.ok)throw Error("HTTP "+r.status);cache[t]=await r.json()}return cache[t]}
const fmt=v=>typeof v==="number"?v.toLocaleString("en-BE"):v;
async function render(){
  const t=el("table").value,sp=el("species").value,me=el("measure").value,ar=el("area").value,kind=el("kind").value,from=+el("from").value,to=+el("to").value;
  let d;try{d=await table(t)}catch(e){el("status").textContent="Data could not be loaded.";return}
  current=d.rows.filter(r=>(!sp||r[0]===sp)&&(!me||r[1]===me)&&(!ar||r[3]===ar)&&(!kind||(kind==="year")===(r[2].length===4))&&+r[2].slice(0,4)>=from&&+r[2].slice(0,4)<=to)
    .sort((a,b)=>a[2].localeCompare(b[2])||a[3].localeCompare(b[3])||a[0].localeCompare(b[0]));
  el("results").replaceChildren();
  for(const r of current.slice(0,1000)){const tr=document.createElement("tr");const m=meta.measures[r[1]];
    for(const v of [r[2].replace("Q"," Q"),meta.areas[r[3]],meta.species[r[0]][2],m[2],fmt(r[4]),m[3],r[5]==="a"?"checked":"consensus ("+r[6]+" PDFs)"]){const td=document.createElement("td");td.textContent=v;tr.append(td)}
    if(r[7]!==null)tr.children[4].title="Earlier issues printed the provisional figure "+fmt(r[7]);
    const td=document.createElement("td"),a=document.createElement("a"),pdf=d.sources[r[8]];a.href=meta.source_base+pdf+"#page="+r[9];a.target="_blank";a.rel="noopener noreferrer";a.textContent=pdf.replace(/^S510\.A1[NF]_(Landbouwstat|Stat_agri)_/,"").replace(".pdf","")+" p."+r[9];td.append(a);tr.append(td);el("results").append(tr)}
  el("status").textContent=current.length.toLocaleString("en-BE")+" values"+(current.length>1000?" (first 1,000 shown; download for all)":"")+" · "+meta.tables[t][2];
  el("download").disabled=!current.length}
function csv(){const t=el("table").value,d=cache[t],esc=s=>'"'+String(s??"").replaceAll('"','""')+'"';
  return ["table,species,measure,unit,period,area_nis,area,value,basis,pdfs_agree,provisional_value,source_url",...current.map(r=>[t,r[0],r[1],meta.measures[r[1]][3],r[2],r[3],meta.areas[r[3]],r[4],r[5]==="a"?"checked":"consensus",r[6],r[7]??"",meta.source_base+d.sources[r[8]]+"#page="+r[9]].map(esc).join(","))].join("\n")}
el("filters").addEventListener("submit",e=>{e.preventDefault();render()});
for(const id of ["table","species","measure","area","kind"])el(id).addEventListener("change",render);
el("download").addEventListener("click",()=>{if(!current.length)return;const u=URL.createObjectURL(new Blob([csv()],{type:"text/csv;charset=utf-8"}));const a=document.createElement("a");a.href=u;a.download="slaughter-"+el("table").value+".csv";a.click();setTimeout(()=>URL.revokeObjectURL(u),1000)});
try{const r=await fetch("./meta-v1.json");if(!r.ok)throw Error();meta=await r.json();
  fill("table",Object.entries(meta.tables).map(([k,v])=>[k,v[2]]));fill("species",Object.entries(meta.species).map(([k,v])=>[k,v[2]+" ("+v[0]+" / "+v[1]+")"]),"All species");
  fill("measure",Object.entries(meta.measures).map(([k,v])=>[k,v[2]]),"All measures");fill("area",Object.entries(meta.areas).map(([k,v])=>[k,v]),"All areas");
  el("species").value="pigs";el("measure").value="head";el("area").value="01000";render()}catch(e){el("status").textContent="Data could not be loaded."}
