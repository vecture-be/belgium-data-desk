const el=id=>document.getElementById(id);
// a page can name its own tables and its download: second-hand vehicles (default) or vehicles by fuel and age
const{tables,file:FILE="second-hand",row:ROW="Year"}=document.body?.dataset??{};
const TABLES=tables?JSON.parse(tables):[["second-hand-by-municipality-2005-2006-v1","België / Belgique","Municipality or arrondissement"],["second-hand-by-province-1994-2006-v1","België / Belgique","Country, region or province"],["second-hand-cars-by-make-2005-2006-v1","VOLKSWAGEN","Make"],["second-hand-by-fuel-2005-2006-v1","België / Belgique, diesel","Area and fuel"],["second-hand-by-make-and-province-2000-2004-v1","Volkswagen, cars","Make and vehicle type"],["second-hand-car-models-by-province-2000-2002-v1","Volkswagen GOLF","Make and model"]];
const TITLE={passenger_cars:"Cars",buses_coaches:"Buses, coaches",goods_vehicles:"Goods vehicles",goods_and_special_vehicles:"Goods and special vehicles",road_tractors:"Road tractors",agricultural_tractors:"Farm tractors",special_vehicles:"Special vehicles",motorcycles:"Motorcycles",total:"Total",whole_year:"Year total",brussels:"Brussels",antwerp:"Antwerp",brabant:"Brabant",flemish_brabant:"Flemish Brabant",limburg:"Limburg",east_flanders:"East Flanders",west_flanders:"West Flanders",flanders:"Flanders",walloon_brabant:"Walloon Brabant",hainaut:"Hainaut",liege:"Liège",luxembourg:"Luxembourg",namur:"Namur",wallonia:"Wallonia",belgium:"Belgium",age_0:"Same year",age_17_plus:"17 or more",age_unknown:"Not stated",cc_0_899:"Under 900 cc",cc_2000_plus:"2000 cc or more",engine_unknown:"Not stated"};
const title=c=>TITLE[c]??(/^age_\d+$/.test(c)?c.slice(4):/^cc_/.test(c)?c.split("_").slice(1).join("–")+" cc":c.slice(0,3).replace(/^./,x=>x.toUpperCase()));
const loaded=[];let d,at=0,now;
const fold=s=>s.normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().trim();
function render(){
  const q=fold(el("series").value),find=t=>d.series.find(t);
  const s=find(s=>fold(s[0])===q)||find(s=>s[0].split(" / ").some(n=>fold(n)===q))||(q&&find(s=>fold(s[0]).startsWith(q)));
  if(!s){el("status").textContent="Choose a name from the list.";return}
  now=s;el("results").replaceChildren();
  for(const r of s[1]){const tr=document.createElement("tr");
    for(const v of [String(r[0]),...r.slice(1,-2).map(v=>v===null?"not available":v.toLocaleString("en-BE"))]){const td=document.createElement("td");td.textContent=v;tr.append(td)}
    const td=document.createElement("td");
    if(r.at(-2)<0)td.textContent="sum of its municipalities";else{const a=document.createElement("a");a.href=d.source_base+d.sources[r.at(-2)]+"#page="+r.at(-1);a.target="_blank";a.rel="noopener noreferrer";a.textContent="p. "+r.at(-1);td.append(a)}
    tr.append(td);el("results").append(tr)}
  el("status").textContent=s[0]+": "+s[1].length+(ROW!=="Year"?" rows":s[1].length===1?" year":" years");el("download").disabled=false}
async function open(i){
  at=i;el("status").textContent="Loading…";el("download").disabled=true;
  try{if(!loaded[i]){const r=await fetch("./"+TABLES[i][0]+".json");if(!r.ok)throw Error();loaded[i]=await r.json()}
    if(at!==i)return;
    d=loaded[i];el("series-label").textContent=TABLES[i][2];el("head").replaceChildren(...[ROW,...d.columns.map(title),"Source page"].map(t=>{const th=document.createElement("th");th.textContent=t;return th}));
    el("names").replaceChildren(...d.series.map(s=>new Option(s[0])));el("series").value=TABLES[i][1];render()}
  catch{el("status").textContent="Data could not be loaded."}}
const quote=v=>/[",\n]/.test(v)?'"'+v.replaceAll('"','""')+'"':v;
function csv(){return [[fold(ROW).replaceAll(" ","_"),"name",...d.columns,"source_url"].join(","),...now[1].map(r=>[r[0],quote(now[0]),...r.slice(1,-2),r.at(-2)<0?"":d.source_base+d.sources[r.at(-2)]+"#page="+r.at(-1)].join(","))].join("\n")}
el("filters").addEventListener("submit",e=>{e.preventDefault();render()});el("series").addEventListener("change",render);el("table").addEventListener("change",()=>open(+el("table").value));
el("download").addEventListener("click",()=>{const u=URL.createObjectURL(new Blob([csv()],{type:"text/csv;charset=utf-8"})),a=document.createElement("a");a.href=u;a.download=FILE+"-"+fold(now[0]).replace(/[^a-z0-9]+/g,"-")+".csv";a.click();setTimeout(()=>URL.revokeObjectURL(u),1000)});
await open(0);
