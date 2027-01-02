const el=id=>document.getElementById(id);
const num=v=>v==null?"–":v.toLocaleString("en-BE"),fold=s=>s.normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase();
let d,area;
const base=a=>(a[2]===a[3]?a[2]:a[2]+" / "+a[3])+(a[0]==="municipality"?"":" ("+a[0]+")"),label=a=>a[6]||base(a);
const link=r=>r[8]==null?"":d.source_base+d.sources[r[8]]+"#page="+r[9];
// columns of a row: year, returns, income, average, median, per inhabitant, difference, coefficient, source, page, old map, note
const money=y=>y<2000?"BEF":"EUR",map=r=>r[0]===1975?(r[10]?" (old map)":" (new map)"):"";
const cells=r=>[r[0]+map(r),money(r[0]),num(r[1]),num(r[2]),num(r[3]),num(r[3]==null?null:r[0]<2000?Math.round(r[3]/40.3399):r[3]),num(r[4]),num(r[5]),num(r[6]),num(r[7])];
function render(){
  const q=fold(el("area").value.trim()),next=d.areas.find(a=>fold(label(a))===q)||d.areas.find(a=>a[0]==="municipality"&&(fold(a[2])===q||fold(a[3])===q))||d.areas.find(a=>fold(a[2])===q||fold(a[3])===q);
  if(!next){el("status").textContent="Choose a place from the list.";return}
  area=next;el("results").replaceChildren();const notes=new Map();
  for(const r of area[5]){const tr=document.createElement("tr");
    for(const v of cells(r)){const td=document.createElement("td");td.textContent=v;tr.append(td)}
    const td=document.createElement("td");if(link(r)){const a=document.createElement("a");a.href=link(r);a.target="_blank";a.rel="noopener noreferrer";a.textContent="p. "+r[9];td.append(a)}else td.textContent="sum";tr.append(td);el("results").append(tr);
    if(r[11]){const n=r[11];notes.set(n,[...(notes.get(n)||[]),r[0]])}}
  el("status").textContent=label(area)+(area[1]?" · NIS "+area[1]:"")+": "+new Set(area[5].map(r=>r[0])).size+" years. "+[...notes].map(([n,y])=>(y.length>2&&y.at(-1)-y[0]===y.length-1?y[0]+"–"+y.at(-1):y.join(", "))+": "+n+".").join(" ");el("download").disabled=false}
const csv=()=>[["income_year","municipal_map","area_nis","area","currency",...d.columns,"source_url"].join(","),...area[5].map(r=>[r[0],r[10]?"before the mergers of 1977":"since the mergers of 1977",area[1],'"'+label(area)+'"',money(r[0]),...r.slice(1,d.columns.length+1).map(v=>v??""),link(r)].join(","))].join("\n");
el("filters").addEventListener("submit",e=>{e.preventDefault();render()});el("area").addEventListener("change",render);
el("download").addEventListener("click",()=>{const u=URL.createObjectURL(new Blob([csv()],{type:"text/csv;charset=utf-8"})),a=document.createElement("a");a.href=u;a.download="income-"+(area[1]||fold(area[2]))+".csv";a.click();setTimeout(()=>URL.revokeObjectURL(u),1000)});
try{const r=await fetch("./taxable-income-1969-2004-v1.json");if(!r.ok)throw Error();d=await r.json();
  const twice=new Map();for(const a of d.areas)twice.set(base(a),(twice.get(base(a))||0)+1);
  for(const a of d.areas){if(twice.get(base(a))>1)a[6]=base(a)+" ("+(a[4]?"arr. "+a[4]+", ":"")+a[5][0][0]+"–"+a[5].at(-1)[0]+")";el("areas").append(new Option(label(a)))}
  el("area").value=label(d.areas[0]);render()}catch{el("status").textContent="Data could not be loaded."}
