const el=id=>document.getElementById(id),KIND={country:"Country",arrondissement:"Arrondissement",municipality:"Municipality"};
const BASIS=["adds up with the arrondissement","same in Dutch and French volume","sum of its parts","adds up, readings agree","digital volume"];
// the page names its two data files and its download: stock (default) or new registrations
const{late:LATE="./vehicle-stock-v1.json",early:EARLY="./vehicle-stock-1953-1976-v1.json",file:FILE="vehicles"}=document.body?.dataset??{};
let d,area;
const label=a=>(a[2]===a[3]?a[2]:a[2]+" / "+a[3])+(a[6]?a[6]:a[0]==="municipality"?(!a[1]&&a[5]?" (arr. "+a[5]+")":""):" ("+KIND[a[0]].toLowerCase()+")");
const num=v=>v==null?"–":v.toLocaleString("en-BE");
const fold=s=>s.normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase();
function render(){
  const q=fold(el("area").value.trim()),by=t=>d.areas.find(t);
  const next=by(a=>fold(label(a))===q)||by(a=>fold(a[2])===q||fold(a[3])===q);
  if(!next){el("status").textContent="Choose a place from the list.";return}
  area=next;el("results").replaceChildren();
  for(const r of area[4]){const tr=document.createElement("tr");
    for(const v of [r[0],...r.slice(1,9).map(num),BASIS[r[9]]]){const td=document.createElement("td");td.textContent=v;tr.append(td)}
    const td=document.createElement("td");if(r[10]>=0){const a=document.createElement("a");a.href=d.source_base+d.sources[r[10]]+"#page="+r[11];a.target="_blank";a.rel="noopener noreferrer";a.textContent="p. "+r[11];td.append(a)}
    tr.append(td);el("results").append(tr)}
  el("status").textContent=label(area)+(area[1]?" · NIS "+area[1]:"")+": "+area[4].length+" years";el("download").disabled=false}
function csv(){return ["year,area_nis,area,passenger_cars,buses_coaches,goods_vehicles,road_tractors,agricultural_tractors,special_vehicles,motorcycles,total,source_url",
  ...area[4].map(r=>[r[0],area[1],'"'+label(area)+'"',...r.slice(1,9),r[10]>=0?d.source_base+d.sources[r[10]]+"#page="+r[11]:""].join(","))].join("\n")}
el("filters").addEventListener("submit",e=>{e.preventDefault();render()});el("area").addEventListener("change",render);
el("download").addEventListener("click",()=>{const u=URL.createObjectURL(new Blob([csv()],{type:"text/csv;charset=utf-8"})),a=document.createElement("a");a.href=u;a.download=FILE+"-"+(area[1]||fold(area[2]))+".csv";a.click();setTimeout(()=>URL.revokeObjectURL(u),1000)});
try{const [late,early]=await Promise.all([LATE,EARLY].map(async u=>{const r=await fetch(u);if(!r.ok)throw Error();return r.json()}));
  // one list of places: the volumes before 1977 come first in each table
  const at=late.sources.length,known=new Map(late.areas.filter(a=>a[1]).map(a=>[a[0]+a[1],a]));d=late;d.sources.push(...early.sources);
  for(const [kind,nis,nl,fr,arr,rows] of early.areas){for(const r of rows)r[10]+=at;const a=nis&&known.get(kind+nis);
    if(a)a[4]=rows.concat(a[4]);else d.areas.push([kind,nis,nl,fr,rows,arr])}
  const twice=new Map();for(const a of d.areas)twice.set(label(a),(twice.get(label(a))||0)+1);
  for(const a of d.areas)if(twice.get(label(a))>1){const y=a[4].map(r=>r[0]);a[6]=" ("+(a[5]?"arr. "+a[5]+", ":"")+y[0]+"–"+y.at(-1)+")"} // same name, other code
  for(const a of d.areas)el("areas").append(new Option(label(a)));
  el("area").value=label(d.areas[0]);render()}catch{el("status").textContent="Data could not be loaded."}
