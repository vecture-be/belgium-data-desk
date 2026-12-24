const el=id=>document.getElementById(id),FILES=["./registrations-by-make-1955-2002-v1.json","./registrations-by-make-1996-2006-v1.json"],START=["Volkswagen (Germany)","VOLKSWAGEN"];
const TITLE={passenger_cars:"Cars",buses_coaches:"Buses, coaches",goods_vehicles:"Goods vehicles",road_tractors:"Road tractors",agricultural_tractors:"Farm tractors",special_vehicles:"Special vehicles",motorcycles:"Motorcycles",total:"Total"};
const loaded=[];let d,now;
const label=([kind,country,make])=>kind==="national"?"All makes, all countries":kind==="country"?country+" (all makes)":country?make+" ("+country+")":make;
const fold=s=>s.normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().trim();
function render(){
  const q=fold(el("series").value),find=t=>d.series.find(t);
  const s=find(s=>fold(label(s))===q)||find(s=>s[0]!=="country"&&fold(s[2])===q)||find(s=>s[0]==="country"&&fold(s[1])===q);
  if(!s){el("status").textContent="Choose a make or a country from the list.";return}
  now=s;el("results").replaceChildren();
  for(const r of s[3]){const tr=document.createElement("tr");
    for(const v of [String(r[0]),...r.slice(1,-1).map(v=>v==null?"–":v.toLocaleString("en-BE"))]){const td=document.createElement("td");td.textContent=v;tr.append(td)}
    const td=document.createElement("td"),a=document.createElement("a"),f=d.sources[r.at(-1)];a.href=d.source_base+f;a.target="_blank";a.rel="noopener noreferrer";a.textContent="volume "+f.slice(-8,-4);td.append(a);tr.append(td);el("results").append(tr)}
  el("status").textContent=label(s)+": "+s[3].length+" years";el("download").disabled=false}
async function open(i){
  el("status").textContent="Loading…";el("download").disabled=true;
  try{if(!loaded[i]){const r=await fetch(FILES[i]);if(!r.ok)throw Error();loaded[i]=await r.json()}
    d=loaded[i];el("head").replaceChildren(...["Year",...d.columns.map(c=>TITLE[c]),"Source"].map(t=>{const th=document.createElement("th");th.textContent=t;return th}));
    el("names").replaceChildren(...d.series.map(s=>new Option(label(s))));el("series").value=START[i];render()}
  catch{el("status").textContent="Data could not be loaded."}}
const quote=v=>/[",\n]/.test(v)?'"'+v.replaceAll('"','""')+'"':v;
function csv(){return [["year","country","make",...d.columns,"source_url"].join(","),...now[3].map(r=>[r[0],quote(now[1]),quote(now[2]),...r.slice(1,-1),d.source_base+d.sources[r.at(-1)]].join(","))].join("\n")}
el("filters").addEventListener("submit",e=>{e.preventDefault();render()});el("series").addEventListener("change",render);el("table").addEventListener("change",()=>open(+el("table").value));
el("download").addEventListener("click",()=>{const u=URL.createObjectURL(new Blob([csv()],{type:"text/csv;charset=utf-8"})),a=document.createElement("a");a.href=u;a.download="new-vehicles-"+fold(label(now)).replace(/[^a-z0-9]+/g,"-")+".csv";a.click();setTimeout(()=>URL.revokeObjectURL(u),1000)});
await open(0);
