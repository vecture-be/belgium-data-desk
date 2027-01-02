// Splits the released digitized CSV files into small shards for the historical_statistics tool.
//   node scripts/build-historical-answers.mjs [OUT_DIR]     default public/mcp-history (generated, not committed)
// The files run to 24 MB, a Worker request has about 10 ms of CPU: an answer reads one index and one or a few shards.
// Every figure is copied from the released CSV with its source page. Two national series are completed from a second released
// table, only after checking here that the two agree in every shared year; the build stops if they no longer do.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { HISTORICAL_TABLES as T, areaShard, normText as norm } from "../lib/historical-tables-config.mjs";

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"../public/historical-data");
const out=path.resolve(process.argv[2]||path.join(root,"../mcp-history"));
const V="vehicles/";
function* csv(file){
  const s=fs.readFileSync(path.join(root,file),"utf8").replace(/^\ufeff/,"");
  let row=[],cell="",q=false,head=null;
  const end=()=>{row.push(cell);cell="";const r=row;row=[];if(r.length===1&&!r[0])return null;if(!head){head=r;return null}
    assert.equal(r.length,head.length,file+": uneven row");return Object.fromEntries(head.map((h,i)=>[h,r[i]]))};
  for(let i=0;i<s.length;i++){const c=s[i];
    if(q){if(c==='"'){if(s[i+1]==='"'){cell+='"';i++}else q=false}else cell+=c}
    else if(c==='"')q=true;else if(c===","){row.push(cell);cell=""}
    else if(c==="\n"){const r=end();if(r)yield r}else if(c!=="\r")cell+=c;}
  if(cell||row.length){const r=end();if(r)yield r}
}
const tables={};
for(const [id,t] of Object.entries(T))tables[id]={def:t,sources:new Map(),units:new Map(),series:new Map(),dynamic:new Map(),notes:new Map(),points:0};
const idx=(m,k)=>{if(!m.has(k))m.set(k,m.size);return m.get(k)};
/** One figure. `value` "" with a note is a figure the source prints but that is not released; "" without a note is skipped. */
function add(id,dims,period,value,r,{unit,note=""}={}){
  if(value===""&&!note||value===undefined)return;
  const t=tables[id];unit??=t.def.unit;assert.ok(unit,id+": no unit");
  if(value!=="")assert.ok(Number.isFinite(Number(value)),id+": bad value "+value);
  assert.match(period,/^\d{4}(-\d\d|Q[1-4])?$/);// A place whose figure is the sum of its parts has no page of its own; the two tables by make name the volume, not the page.
  const summed=!r.source_pdf&&["country","region","province","arrondissement"].includes(r.area_type);const page=r.source_page||r.source_pages;assert.ok(summed||r.source_pdf&&(page||r.source_page===undefined),id+": no source");
  assert.equal(dims.length,t.def.dims.length);
  t.def.dims.forEach((d,i)=>{if(!d.fromData&&!d.inShard)assert.ok(d.options.some(o=>o[0]===dims[i]),id+": unknown "+d.key+" "+dims[i])});
  const key=dims.join("|")+"|"+idx(t.units,unit);
  if(!t.series.has(key))t.series.set(key,new Map());
  const s=t.series.get(key);
  if(s.has(period)){assert.equal(s.get(period).value,value,id+" "+key+" "+period+": two values");return}
  s.set(period,{value,src:idx(t.sources,summed?"":r.source_pdf),page:summed?"":String(page||""),note:note?idx(t.notes,note):""});t.points++;
}
/** Registers an option found in the data: id, label, type, words. */
function option(id,dim,key,label,words,type=""){
  const m=tables[id].dynamic;if(!m.has(dim))m.set(dim,new Map());
  const o=m.get(dim),e=o.get(key)||{label,type,words:new Set()};for(const w of words)if(norm(w))e.words.add(norm(w));e.label=label;o.set(key,e);
}
const CATS=["passenger_cars","buses_coaches","goods_vehicles","road_tractors","agricultural_tractors","special_vehicles","motorcycles","motorcycles_250cc_and_over","motorcycles_under_250cc","goods_and_special_vehicles","total"];
const noteFor=(r,c)=>{const n=r.note||"";return n.startsWith(c+":")||n.startsWith(c+" ")?n.replace(/^[a-z_0-9]+:? ?/,""):""};
const PROVINCE_EN={"10000":["Antwerp"],"20000":["Brabant"],"20001":["Flemish Brabant"],"20002":["Walloon Brabant"],"30000":["West Flanders"],"40000":["East Flanders"],"50000":["Hainaut"],"60000":["Liège"],"70000":["Limburg"],"80000":["Luxembourg"],"90000":["Namur"]};
// English city names that differ from the Dutch and French ones; "Antwerp" alone is the city, as in belgian_statistics.
const TOWN_EN={"11002":"Antwerp","21004":"City of Brussels","24062":"Louvain","31005":"Bruges","33011":"Ypres","35013":"Ostend","44021":"Ghent"};
const REGION={"02000":["Flanders","Vlaanderen","Flandre","Flemish region"],"03000":["Wallonia","Wallonië","Wallonie","Walloon region"],"04000":["Brussels","Brussels region","Brussels capital region","Brussels gewest","région bruxelloise"]};
function place(id,r){
  if(r.area_nis==="01000")return"01000";
  // Municipalities that disappeared before 1970 have no NIS code: their name and arrondissement identify them.
  const key=r.area_nis||"x-"+norm(r.area_nl+" "+r.arrondissement).replace(/ /g,"-");
  const label=r.area_nl+(r.area_fr&&r.area_fr!==r.area_nl?" / "+r.area_fr:"")+(r.area_type==="municipality"?"":" ("+r.area_type+")")+(r.area_nis?"":" (arr. "+r.arrondissement+", no NIS code)");
  // Where the province is in the table too, "Limburg" is the province, not the town of 4,000 people near Verviers.
  const town=["population_movement","taxable_income"].includes(id)&&key==="63046";
  option(id,"area",key,town?label+" (municipality in Liège)":label,town?["gemeente Limburg","stad Limburg","commune de Limbourg","ville de Limbourg","town of Limbourg"]:[r.area_nl,r.area_fr,...(r.area_type==="municipality"?[TOWN_EN[key]].filter(Boolean):[r.area_type+" "+r.area_nl,r.area_type+" "+r.area_fr]),...(r.area_type==="province"?["provincie "+r.area_nl,"province de "+r.area_fr,"province d'"+r.area_fr,...PROVINCE_EN[r.area_nis].flatMap(n=>[n,n+" province","province "+n])]:[]),...(r.area_type==="region"?REGION[r.area_nis]:[])],r.area_type);
  return key;
}

// ---- vehicles on the road, new registrations: one row per place and year
for(const [id,files] of [["vehicle_stock",[V+"vehicle-stock-v1.csv",V+"vehicle-stock-1953-1976-v1.csv"]],["vehicle_registrations",[V+"registrations/registrations-1977-2006-v1.csv",V+"registrations/registrations-1955-1976-v1.csv"]]])
  for(const f of files)for(const r of csv(f)){const a=place(id,r);for(const c of CATS)if(r[c]!==undefined)add(id,[a,c],r.year,r[c],r)}
/** Completes the national series from another released table where that is proven to count the same thing. */
function completeNational(id,rows,cats,{except=[]}={}){
  let shared=0,filled=0;
  for(const c of cats)for(const r of rows){
    const s=tables[id].series.get("01000|"+c+"|0"),have=s?.get(r.year);if(r[c]===""||r[c]===undefined)continue;
    if(have){if(except.includes(r.year))continue;assert.equal(have.value,r[c],id+" "+c+" "+r.year+": the two national tables differ");shared++}
    else{add(id,["01000",c],r.year,r[c],r);filled++}
  }
  assert.ok(shared>=15*3,id+": too few shared figures to join the tables");return{shared,filled};
}
const fuelRows=[...csv(V+"fuel-and-age/vehicles-by-fuel-1974-2005-v1.csv")];
const make1=[...csv(V+"makes/registrations-by-make-1955-2002-v1.csv")],make2=[...csv(V+"makes/registrations-by-make-1996-2006-v1.csv")];
const joined={stock:completeNational("vehicle_stock",fuelRows.filter(r=>r.fuel==="all"),CATS.slice(0,7).concat("total"),{except:["2005"]}),
  registrations:completeNational("vehicle_registrations",make1.filter(r=>r.row_type==="national"),["passenger_cars","buses_coaches","road_tractors","agricultural_tractors","total"])};

for(const r of fuelRows)for(const c of CATS)if(r[c]!==undefined)add("vehicles_by_fuel",[r.fuel,c],r.year,r[c],r,{note:noteFor(r,c)});
for(const [id,f,first] of [["vehicles_by_age",V+"fuel-and-age/vehicles-by-age-1970-2005-v1.csv","vehicle_type"],["cars_by_engine_size",V+"fuel-and-age/cars-by-fuel-and-engine-size-1975-2002-v1.csv","fuel"]])
  for(const r of csv(f))for(const [c] of T[id].dims[1].options)add(id,[r[first],c],r.year,r[c],r,{note:noteFor(r,c)});
for(const [id,f] of [["vehicle_registrations_by_fuel",V+"registrations/registrations-by-fuel-2005-2006-v1.csv"],["second_hand_by_fuel",V+"second-hand/second-hand-by-fuel-2005-2006-v1.csv"]])
  for(const r of csv(f))for(const c of CATS)if(r[c]!==undefined)add(id,[r.fuel,r.area_nis,c],r.year,r[c],r);

// ---- by make
const makeKey=s=>norm(s).replace(/ /g,"-")||"x";
for(const [rows,table] of [[make1,"1955_2002"],[make2,"1996_2006"]])for(const r of rows){
  const id="vehicle_registrations_by_make",all=r.row_type==="national",country=r.row_type==="country";
  const key=all?"all makes":(country?"country-"+makeKey(r.country):makeKey(r.make)+(table==="1955_2002"?"."+makeKey(r.country):""));
  if(!all)option(id,"make",key,country?"All makes from "+r.country:r.make+(r.country?" ("+r.country+")":""),country?[r.country]:[r.make],country?"country":"make");
  for(const c of CATS)if(r[c]!==undefined)add(id,[key,table,c],r.year,r[c],r);
}
const PROV={brussels:"04000",antwerp:"10000",flemish_brabant:"20001",limburg:"70000",east_flanders:"40000",west_flanders:"30000",flanders:"02000",walloon_brabant:"20002",hainaut:"50000",liege:"60000",luxembourg:"80000",namur:"90000",wallonia:"03000",belgium:"01000"};
const TYPE={cars:"passenger_cars","buses and coaches":"buses_coaches","goods vehicles":"goods_vehicles","road tractors":"road_tractors","farm tractors":"agricultural_tractors"};
const makeOption=(id,name)=>{if(name==="All makes")return"all makes";const k=makeKey(name);option(id,"make",k,tables[id].dynamic.get("make")?.get(k)?.label||name,[name],"make");return k};
for(const r of csv(V+"second-hand/second-hand-by-make-and-province-2000-2004-v1.csv")){const k=makeOption("second_hand_by_make",r.make);
  for(const [c,nis] of Object.entries(PROV))add("second_hand_by_make",[k,TYPE[r.vehicle_type],nis],r.year,r[c],r)}
const MONTHS=["january","february","march","april","may","june","july","august","september","october","november","december"];
for(const r of csv(V+"second-hand/second-hand-cars-by-make-2005-2006-v1.csv")){const k=makeOption("second_hand_by_make",r.make),d=[k,"passenger_cars","01000"];
  add("second_hand_by_make",d,r.year,r.whole_year,r);MONTHS.forEach((m,i)=>add("second_hand_by_make",d,r.year+"-"+String(i+1).padStart(2,"0"),r[m],r))}
for(const r of csv(V+"second-hand/second-hand-car-models-by-province-2000-2002-v1.csv")){const id="second_hand_car_models",k=makeKey(r.make);option(id,"make",k,r.make,[r.make],"make");
  for(const [c,nis] of Object.entries(PROV))add(id,[k,nis,r.model.replaceAll("|","/")],r.year,r[c],r)}
// ---- cars by year of first registration
const PROV_OLD={...PROV,brabant:"20000"};
for(const r of csv(V+"first-registration/cars-by-first-registration-1974-2005-v1.csv"))for(const [c,nis] of Object.entries(PROV_OLD))
  add("cars_by_first_registration",[r.fuel,nis,r.car_type==="all"?"all_cars":r.car_type,r.age],r.year,r[c],r,{note:c==="brussels"?r.note.replace(/^brussels: /,""):""});
// ---- second-hand by place. The two tables equal each other for Belgium, except that the province table's total has no motorcycles.
for(const r of csv(V+"second-hand/second-hand-by-municipality-2005-2006-v1.csv")){const a=place("second_hand_vehicles",r);for(const c of CATS)if(r[c]!==undefined)add("second_hand_vehicles",[a,c],r.year,r[c],r)}
for(const r of csv(V+"second-hand/second-hand-by-province-1994-2006-v1.csv"))for(const c of CATS)if(r[c]!==undefined)add("second_hand_vehicles",[r.area_nis,c==="total"?"total_without_motorcycles":c],r.year,r[c],r);

// ---- population. A misprinted national or provincial total stays empty, with a note on what is printed.
const COUNTS={births:"births",deaths:"deaths",marriages:"marriages",divorces:"divorces"};
for(const r of csv("population/population-movement-1966-1991-v1.csv")){const a=place("population_movement",r),notes=Object.fromEntries(r.note.split("; ").filter(Boolean).map(n=>n.split(/: (.*)/s)));
  for(const [c] of T.population_movement.dims[1].options)add("population_movement",[a,c],r.year,r[c],r,{unit:COUNTS[c.replace(/_(fe)?male$/,"")]||"persons",note:notes[c]||""})}

// ---- taxable income. Money in the currency of the year, so francs and euro are two series. 1975 once per place: on the map it kept in 1977.
{const rows=[...csv("income/taxable-income-1969-2004-v1.csv")],kept=new Set(rows.filter(r=>r.income_year==="1975"&&r.municipal_map.startsWith("since")).map(r=>r.area_type+r.area_nis));
for(const r of rows){if(r.income_year==="1975"&&r.municipal_map.startsWith("before")&&r.area_nis&&kept.has(r.area_type+r.area_nis))continue;
  const a=place("taxable_income",r);for(const [c] of T.taxable_income.dims[1].options)add("taxable_income",[a,c],r.income_year,r[c],r,{unit:c==="declarations"?"tax returns":c==="interquartile_coefficient"?"percent of the median":r.currency==="EUR"?"euro":"Belgian francs",note:r.note})}}

// ---- agriculture, fishing, industry
for(const ch of ["total","public-abattoirs","private-abattoirs","private-shops","emergency","condemned"])for(const r of csv("slaughter/slaughter-"+ch+"-v1.csv"))add("slaughter",[r.species,r.channel,r.measure,r.area_nis],r.period,r.value,r,{unit:r.unit});
for(const r of csv("dairy/milk-collection-v1.csv"))add("milk_collection",[r.product,r.measure],r.period,r.value,r,{unit:r.unit});
for(const r of csv("fishing/fishing-grounds-v1.csv"))add("sea_fishing",[r.fishing_ground,r.measure],r.period,r.value,r,{unit:r.unit});
for(const f of ["industry/prodcom-annual-v1.csv","industry/prodcom-v1.csv"])for(const r of csv(f)){
  option("industrial_production","product",r.code,r.code+" "+r.description_nl_as_printed+" / "+r.description_fr_as_printed,[r.description_nl_as_printed,r.description_fr_as_printed]);
  add("industrial_production",[r.code,r.table],r.period,r.value,r,{unit:r.unit})}
for(const r of csv("industry-activity/industry-activity-v1.csv")){const k=r.survey+":"+r.nace_code;
  option("industry_activity","activity",k,r.nace_code+" "+r.activity_nl+" / "+r.activity_fr+(r.survey==="other"?" (separate survey)":""),[r.activity_nl,r.activity_fr]);
  add("industry_activity",[k,r.measure],r.year,r.value,r,{unit:r.unit,note:r.status==="confidential"?"confidential in the source":""})}

// ---- write
fs.rmSync(out,{recursive:true,force:true});fs.mkdirSync(out,{recursive:true});
const manifest={},big=[];let files=0;
const put=(name,v)=>{const s=JSON.stringify(v);fs.mkdirSync(path.dirname(path.join(out,name)),{recursive:true});fs.writeFileSync(path.join(out,name),s);files++;if(s.length>700000)big.push(name+" "+s.length)};
for(const [id,t] of Object.entries(tables)){
  const dims=t.def.dims,shards=new Map(),years=new Set();
  const shardOf=d=>{const s=t.def.shard;if(!s)return"all";if(s.hash)return areaShard(d[0],s.n);if(s.prefix)return d[0].slice(0,s.prefix).toLowerCase();return s.by.map(k=>d[dims.findIndex(x=>x.key===k)]).join(".")};
  let subannual=0;
  for(const [key,points] of t.series){
    const name=shardOf(key.split("|"));
    for(const part of ["y","s"]){
      const p=[...points].filter(([k])=>(k.length===4)===(part==="y")).sort((a,b)=>a[0]<b[0]?-1:1);if(!p.length)continue;
      if(part==="s")subannual+=p.length;
      const f=part+"-"+name;if(!shards.has(f))shards.set(f,{});
      shards.get(f)[key]=p.map(([k,x])=>[k,x.value,x.src,x.page,...(x.note===""?[]:[x.note])].join("~")).join(";");
      for(const [k] of p)years.add(Number(k.slice(0,4)));
    }
  }
  for(const [f,v] of shards)put(id+"/"+f+".json",v);
  const options={};
  for(const d of dims){if(d.inShard)continue;
    const fixed=new Set(d.options.map(o=>o[0]));
    const lines=d.options.map(o=>[o[0],o[1],"",[...new Set([o[1],...o.slice(2)].map(norm))]]);
    for(const [k,e] of t.dynamic.get(d.key)||[])if(!fixed.has(k))lines.push([k,e.label,e.type,[...e.words]]);
    options[d.key]="\n"+lines.map(l=>l[0]+"\t"+l[1]+"\t"+l[2]+"\t|"+l[3].join("|")+"|").join("\n")+"\n";
  }
  const years_=[...years].sort((a,b)=>a-b);
  put(id+"/index.json",{id,years:years_,subannual:subannual>0,options,sources:[...t.sources.keys()],units:[...t.units.keys()],notes:[...t.notes.keys()]});
  manifest[id]={years:[years_[0],years_.at(-1)],figures:t.points,files:shards.size};
}
put("manifest.json",{tables:manifest,joined});
assert.deepEqual(big,[],"shards too large for a Worker request");
console.log("[history] "+files+" files, "+Object.values(manifest).reduce((n,x)=>n+x.figures,0)+" figures; national series joined on "+joined.stock.shared+" and "+joined.registrations.shared+" equal figures");
if(process.argv.includes("--list"))console.table(manifest);
