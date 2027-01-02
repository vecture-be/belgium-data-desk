// historical_statistics on the digitized archive tables. Expected figures are read from the released CSV files by an independent
// reader here, never from the shards; plus the refusals that keep an answer from being about something else.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import tool from "../tools/historical-statistics.mjs";
import { checkAnswer, checkArgs } from "../lib/tool-contract.mjs";
import { HISTORICAL_TABLES, TABLE_OF_RECORD } from "../lib/historical-tables-config.mjs";
import { digitizedAnswer, exampleSelect, tableFor } from "../lib/historical-tables.mjs";

const pub=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"../public");
let reads=0;const cache=new Map();
const freeze=v=>{if(v&&typeof v==="object"&&!Object.isFrozen(v)){Object.freeze(v);for(const k in v)freeze(v[k])}return v};
const assets={json:async p=>{reads++;if(!cache.has(p)){let v=null;try{v=freeze(JSON.parse(fs.readFileSync(path.join(pub,p),"utf8")))}catch{}cache.set(p,v)}return cache.get(p)}};
const ask=async(dataset,args={})=>{const a={dataset,...args};assert.deepEqual(checkArgs(tool.inputSchema,a),[]);reads=0;const r=await tool.run(null,a,{assets});
  assert.deepEqual(checkAnswer(r),[],dataset+" "+JSON.stringify(args));assert.ok(reads<=16,"asset reads "+reads);return r};
/** Independent, simple CSV reader. */
const rows=f=>{const lines=fs.readFileSync(path.join(pub,"historical-data",f),"utf8").replace(/^\ufeff/,"").trim().split(/\r?\n/).map(l=>[...l.matchAll(/("(?:[^"]|"")*"|[^,]*)(?:,|$)/g)].map(m=>m[1].replace(/^"|"$/g,"").replaceAll('""','"')));
  const h=lines[0].slice(0,-1);return lines.slice(1).map(l=>Object.fromEntries(h.map((k,i)=>[k,l[i]])))};
const value=(r,period,match={})=>{const s=r.series.filter(s=>Object.entries(match).every(([k,v])=>String(s[k]).includes(v)));assert.equal(s.length,1,"one series for "+JSON.stringify(match)+", got "+s.length);return s[0].values.find(v=>v[0]===String(period))?.[1]};
const V="vehicles/";

// every table answers, with sources that resolve to a Statbel PDF
for(const [id,t] of Object.entries(HISTORICAL_TABLES)){
  assert.ok(tool.inputSchema.properties.dataset.enum.includes(id));
  const r=await ask(id,{select:exampleSelect(id)});assert.ok(!r.error,id+": "+r.error);
  assert.ok(Object.values(r.sources).every(u=>/^https:\/\/doc\.statbel\.fgov\.be\/publications\/S\d{3}\.A\d\/[^/]+\.pdf$/.test(u)),id);
  assert.ok(fs.existsSync(path.join(pub,t.page,"index.html")),id+": page");
}
const atlas=fs.readFileSync(path.join(pub,"dataset-atlas-completeness-v4.mjs"),"utf8");
for(const id of Object.keys(TABLE_OF_RECORD))assert.ok(atlas.includes('"'+id.replace("curated:","")+'"'),id+" is a catalogue record");
for(const m of atlas.matchAll(/"id": "(vecture-digitized-[^"]+)"/g))assert.ok(TABLE_OF_RECORD["curated:"+m[1]],m[1]+": a digitized record without a queryable table");

// figures against the released files
const stock=rows(V+"vehicle-stock-v1.csv"),gent=stock.find(r=>r.year==="1985"&&r.area_nis==="44021");
let r=await ask("vehicle_stock",{select:"cars",area:"Gent",year_from:1985,year_to:1985});
assert.equal(value(r,1985),Number(gent.passenger_cars));assert.equal(r.series[0].values[0][3],Number(gent.source_page));assert.match(r.sources[r.series[0].values[0][2]],new RegExp(gent.source_pdf));
assert.ok(r.key_facts.some(f=>f.includes("arrondissement")&&f.includes("44000")),"the other Gent is named");
r=await ask("vehicle_stock",{select:"personenwagens arrondissement Gent 1980"});assert.equal(value(r,1980),Number(stock.find(x=>x.year==="1980"&&x.area_nis==="44000").passenger_cars));
// a sample of places and years, every vehicle type
for(let i=7;i<stock.length;i+=1499){const x=stock[i];if(!x.area_nis)continue;const a=await ask("vehicle_stock",{area:x.area_nis,year_from:Number(x.year),year_to:Number(x.year)});
  for(const [c,l] of [["passenger_cars","Passenger cars"],["buses_coaches","Buses"],["motorcycles","Motorcycles"],["total","All vehicles"]])if(x[c]!=="")assert.equal(value(a,x.year,{vehicle:l}),Number(x[c]),x.area_nl+" "+x.year+" "+c)}
const fuel=rows(V+"fuel-and-age/vehicles-by-fuel-1974-2005-v1.csv");
r=await ask("vehicles_by_fuel",{select:"diesel, petrol, cars"});
for(const x of fuel.filter(x=>["diesel","petrol"].includes(x.fuel)))assert.equal(value(r,x.year,{fuel:x.fuel==="diesel"?"Diesel":"Petrol"}),Number(x.passenger_cars));
r=await ask("vehicles_by_fuel",{select:"diesel farm tractors 1976"});assert.equal(r.series[0].values[0][1],null,"a misprint stays empty");assert.match(JSON.stringify(r.key_facts),/printed 59468/);
// national years that come from the fuel table; 2005, where Statbel's own tables differ, keeps the municipality table
r=await ask("vehicle_stock",{select:"cars",area:"Belgium"});assert.equal(value(r,1975),2613835);assert.equal(value(r,2005),4918619);
r=await ask("vehicle_registrations",{select:"goods vehicles",area:"Belgium",year_from:1970,year_to:2006});assert.ok(value(r,1970)===undefined&&value(r,2006)===63651,"goods vehicles are not joined to the other table");
const first=rows(V+"first-registration/cars-by-first-registration-1974-2005-v1.csv");
r=await ask("cars_by_first_registration",{select:"diesel cars, total, Limburg"});
for(const x of first.filter(x=>x.age==="total"&&x.fuel==="diesel"&&x.car_type==="all"))assert.equal(value(r,x.year),Number(x.limburg));
r=await ask("cars_by_first_registration",{select:"station wagons, benzine, provincies, 5 jaar",year_from:1990,year_to:1990});assert.equal(r.series.length,9,"Brabant is a province until 1994");
assert.equal(value(r,1990,{area:"Brabant"}),Number(first.find(x=>x.year==="1990"&&x.age==="5"&&x.fuel==="petrol"&&x.car_type==="station_wagons").brabant));
r=await ask("cars_by_first_registration",{select:"total",area:"Brussels",year_from:1995,year_to:1995});assert.match(JSON.stringify(r.key_facts),/printed 2 too high/);
r=await ask("vehicle_stock",{select:"cars",area:"64000",year_from:1975,year_to:1975});assert.equal(value(r,1975),15908);
r=await ask("vehicle_registrations",{select:"cars",area:"72041",year_from:1987,year_to:1987});assert.equal(value(r,1987),595,"a town printed on two lines counts both");
r=await ask("vehicle_registrations",{select:"total",area:"Malle",year_from:1977,year_to:1983});assert.equal(value(r,1978),451);assert.equal(value(r,1982),411,"printed as Westmalle or without a name");
r=await ask("vehicle_stock",{select:"cars",area:"Gembloux",year_from:1977,year_to:1982});assert.equal(value(r,1980),5805);
r=await ask("vehicle_registrations",{select:"cars",area:"Veurne",year_from:1977,year_to:1977});assert.equal(value(r,1977),414,"the town, not the arrondissement");
r=await ask("vehicle_stock",{select:"cars",area:"Antwerpen",year_from:1982,year_to:1984});assert.equal(value(r,1983),81510);
r=await ask("vehicle_stock",{select:"cars",area:"Sambreville",year_from:1978,year_to:1982});assert.equal(value(r,1980),8145,"printed as Basse-Sambre");
r=await ask("vehicle_registrations",{select:"total",area:"Hasselt",year_from:1988,year_to:1988});assert.equal(value(r,1988),3338);
r=await ask("second_hand_car_models",{select:"Volkswagen Golf 2002, Hainaut"});assert.equal(value(r,2002),6243);
r=await ask("second_hand_by_make",{year_from:2004,year_to:2004});assert.equal(r.ranking[0].rows[0][0],"Volkswagen");assert.equal(r.ranking[0].printed_total,Number(rows(V+"second-hand/second-hand-by-make-and-province-2000-2004-v1.csv").find(x=>x.year==="2004"&&x.make==="All makes"&&x.vehicle_type==="cars").belgium));
r=await ask("second_hand_by_make",{select:"BMW",frequency:"month"});assert.equal(r.series[0].values.length,24);
const pigs=rows("slaughter/slaughter-total-v1.csv").filter(x=>x.species==="pigs"&&x.measure==="head");
r=await ask("slaughter",{select:"varkens, provincies",year_from:2000,year_to:2000});assert.equal(r.series.length,pigs.filter(x=>x.period==="2000"&&/^([1-9]0000|2000[12])$/.test(x.area_nis)).length);
assert.equal(value(r,2000,{area:"West"}),Number(pigs.find(x=>x.period==="2000"&&x.area_nis==="30000").value));
r=await ask("milk_collection",{select:"milk",year_from:1984,year_to:1984});assert.equal(value(r,1984),Number(rows("dairy/milk-collection-v1.csv").find(x=>x.product==="total"&&x.measure==="quantity"&&x.period==="1984").value));
r=await ask("industrial_production",{select:"1596, value"});assert.deepEqual(r.series.map(s=>s.unit).sort(),["1000 BEF","EUR"],"currencies are never one series");assert.equal(value(r,2004,{unit:"EUR"}),1456803426);
r=await ask("industry_activity",{select:"15.2 persons employed"});assert.equal(value(r,2004),1409);

// taxable income: a sample of places and every measure, francs and euro apart, 1975 on one map, words in three languages
const inc=rows("income/taxable-income-1969-2004-v1.csv"),INC={average_per_declaration:/^Average income per tax return$/,median:/^Median income/,average_per_inhabitant:/^Average income per inhabitant$/,total_income:/^Total net/,declarations:/^Tax returns$/,interquartile_coefficient:/^Interquartile coefficient/};
for(let i=7;i<inc.length;i+=1033){const x=inc[i];if(!x.area_nis||x.income_year==="1975")continue;const a=await ask("taxable_income",{area:x.area_nis,year_from:Number(x.income_year),year_to:Number(x.income_year)});
  for(const [c,re] of Object.entries(INC)){const s=a.series.filter(s=>re.test(s.measure));if(x[c]===""){assert.ok(!s.length||s[0].values[0][1]===null,x.area_nl+" "+c);continue}
    assert.equal(s.length,1);assert.equal(s[0].values[0][1],Number(x[c]),x.area_nl+" "+x.income_year+" "+c);if(c==="median")assert.equal(s[0].unit,x.currency==="EUR"?"euro":"Belgian francs")}}
for(const [q,nis,c,y] of [["average income Gent 1985","44021","average_per_declaration","1985"],["mediaan inkomen Lasne 1996","25119","median","1996"],["revenu moyen Namur 1971","92094","average_per_declaration","1971"],["inkomen per inwoner Hasselt 1990","71022","average_per_inhabitant","1990"],["average income Flanders 2004","02000","average_per_declaration","2004"],["gemiddeld inkomen provincie Limburg 1980","70000","average_per_declaration","1980"],["tax returns Belgium 1969","01000","declarations","1969"]]){
  r=await ask("taxable_income",{select:q});assert.equal(r.series.length,1,q);assert.equal(r.series[0].values[0][1],Number(inc.find(x=>x.area_nis===nis&&x.income_year===y)[c]),q)}
r=await ask("taxable_income",{select:"average income Gent"});assert.deepEqual(r.series.map(s=>s.unit).sort(),["Belgian francs","euro"]);assert.match(JSON.stringify(r.key_facts),/No released figure for 1970, 1972, 1974, 1998/);assert.match(JSON.stringify(r.key_facts),/merger, not more income/);
for(const [en,nis] of [["Ghent","44021"],["Antwerp","11002"],["Bruges","31005"],["Ostend","35013"],["Louvain","24062"],["Ypres","33011"],["City of Brussels","21004"]])for(const a of [{select:"average income in "+en+" in 1985"},{area:en,select:"average income",year_from:1985,year_to:1985}]){
  r=await ask("taxable_income",a);assert.equal(r.series?.length,1,en);assert.equal(r.series[0].values[0][1],Number(inc.find(x=>x.area_nis===nis&&x.income_year==="1985").average_per_declaration),en)}
r=await ask("taxable_income",{select:"average income Belgium 1969"});assert.equal(r.series[0].values[0][2],"sum of its parts in this table");

// population: every measure of a sample of places, misprinted totals, provinces, men and women
const pop=rows("population/population-movement-1966-1991-v1.csv"),POP={population:/^Population on 31 December$/,births:/^Births$/,births_female:/^Births, women$/,deaths_male:/^Deaths, men$/,arrivals:/^Arrivals \(.*\)$/,departures:/^Departures \(.*\)$/,marriages:/^Marriages$/,divorces:/^Divorces$/};
for(let i=5;i<pop.length;i+=1031){const x=pop[i],a=await ask("population_movement",{area:x.area_nis,year_from:Number(x.year),year_to:Number(x.year)});
  for(const [c,re] of Object.entries(POP))if(x[c]!==""){const s=a.series.filter(s=>re.test(s.measure));assert.equal(s.length,1);assert.equal(s[0].values[0][1],Number(x[c]),x.area_nl+" "+x.year+" "+c)}}
r=await ask("population_movement",{select:"births, deaths",area:"Belgium",year_from:1975,year_to:1975});assert.deepEqual(r.series.map(s=>s.values[0][1]),[119273,119273]);
r=await ask("population_movement",{select:"marriages 1974"});assert.equal(r.series[0].values[0][1],null);assert.match(JSON.stringify(r.key_facts),/printed 73363 here/);
for(const [q,nis,c,y] of [["geboorten Gent 1980","44021","births","1980"],["naissances provincie Limburg 1985","70000","births","1985"],["births Limburg 1985","70000","births","1985"],["geboorten stad Limburg 1985","63046","births","1985"],["inwoners arrondissement Leuven 1978","24000","population","1978"],["female births Hainaut 1972","50000","births_female","1972"],["divorces Liège province 1987","60000","divorces","1987"]]){
  r=await ask("population_movement",{select:q});assert.equal(r.series.length,1,q);assert.equal(r.series[0].values[0][1],Number(pop.find(x=>x.area_nis===nis&&x.year===y)[c]),q)}
for(const [q,v] of [["population Belgium 1966",9556380],["population Belgium 1991",10021997],["births Belgium 1990",123554],["divorces Belgium 1968",6158]]){r=await ask("population_movement",{select:q});assert.equal(r.series[0].values[0][1],v,q)}
r=await ask("population_movement",{select:"marriages",area:"Gent",year_from:1987,year_to:1990});assert.deepEqual(r.series.flatMap(s=>s.values.filter(v=>v[1]!==null).map(v=>String(v[0]))),["1987"],"not printed from 1988: missing, not zero");
r=await ask("population_movement",{select:"population",area:"Gent"});assert.match(JSON.stringify(r.key_facts),/merger, not more people/);

// refusals: nothing is dropped silently, nothing outside the tables is estimated
for(const [id,args,re] of [["vehicles_by_fuel",{select:"hybrid cars"},/Not understood.*hybrid.*Diesel/],["vehicle_stock",{area:"Atlantis"},/No area/],["vehicle_stock",{area:"Gent",year_from:2010},/1953 to 2005/],
  ["vehicles_by_fuel",{area:"Gent"},/no areas/],["industrial_production",{select:"bier"},/1596 Bier van mout/],["industrial_production",{},/Say which/],["vehicle_stock",{scope:"total"},/select/],["vehicles_by_age",{frequency:"month"},/yearly/],
  ["second_hand_car_models",{select:"Volkswagen Zeppelin"},/No model/],["property_sales",{select:"houses"},/scope and metric/],["vehicle_stock",{year_from:2000,year_to:1990},/after/]]){
  const e=await ask(id,args);assert.match(e.error||"no error",re,id+" "+JSON.stringify(args));}
r=await ask("vehicle_stock",{select:"cars per gemeente 1985"});assert.ok(r.key_facts.some(f=>/figure for Belgium/.test(f)));
r=await ask("vehicle_stock",{select:"cars",area:"44021"});assert.ok(r.key_facts.some(f=>/1 January 1977/.test(f)));
r=await ask("vehicle_registrations_by_make",{select:"Volkswagen cars"});assert.ok(r.series.length===2&&r.series[0].table!==r.series[1].table,"two tables, two series");

r=await ask("vehicle_registrations_by_make",{select:"opel, cars",year_from:2004,year_to:2006});assert.deepEqual(r.series.flatMap(s=>s.values.map(v=>v[0])).sort(),["2004","2005","2006"],"names as printed belong to their make");

// from a search to the right table
for(const [q,t] of [["aantal dieselwagens per provincie 1995","cars_by_first_registration"],["age of cars in Limburg 1990","cars_by_first_registration"],["diesel trucks Limburg 1990","vehicles_by_fuel"],["cars by year of first registration 1980","cars_by_first_registration"],["aantal personenwagens per gemeente 1985","vehicle_stock"],["new cars registered 1990","vehicle_registrations"],["tweedehandswagens per merk 2001","second_hand_by_make"],["voitures diesel 1990","vehicles_by_fuel"],["age of cars 1980","vehicles_by_age"],["slachtingen varkens 1990","slaughter"],["zeevisserij 1975","sea_fishing"],["population 1980","population_movement"],["gemiddeld inkomen Gent 1985","taxable_income"],["revenus par commune 1990","taxable_income"],["milk price 1990",null]])assert.equal(tableFor(q),t,q);
const hit=[{id:"curated:vecture-digitized-statbel-vehicle-stock-1977-2005"}];
r=await digitizedAnswer(assets,"How many cars were there in Gent in 1985?",hit);assert.match(r.digitized_answer.key_facts[0],/76,921/);assert.equal(r.related_tool.dataset,"vehicle_stock");
r=await digitizedAnswer(assets,"purple cars 1985",hit);assert.ok(!r.digitized_answer&&r.related_tool,"an unknown word gives the tool, not a figure");
r=await digitizedAnswer(assets,"electric cars Belgium",[{id:"curated:vecture-digitized-statbel-vehicle-stock-by-fuel-1974-2005"}]);assert.ok(!r.digitized_answer&&/recent years/.test(r.related_tool.why),"an undated question gets no old figure");
r=await digitizedAnswer(assets,"Volkswagen Golf second-hand 2002",[{id:"curated:vecture-digitized-statbel-second-hand-vehicles-car-models-by-province-2000-2002"}]);assert.match(r.digitized_answer.key_facts[0],/50,886/);
r=await digitizedAnswer(assets,"Volkswagen 2002",[{id:"curated:vecture-digitized-statbel-second-hand-vehicles-car-models-by-province-2000-2002"}]);assert.ok(!r.digitized_answer,"used or new is not decided silently");
r=await digitizedAnswer(assets,"most popular car brands 1970",hit);assert.match(r.digitized_answer.key_facts[0],/Ford/);
r=await digitizedAnswer(assets,"How many births were there in Gent in 1980?",[]);assert.match(r.digitized_answer.key_facts[0],/Births/);assert.equal(r.related_tool.dataset,"population_movement");
for(const q of ["Average income per tax return since 1969: in which year did Flanders pass Brussels?","average income Flanders Brussels 1969 2004"]){
  r=await digitizedAnswer(assets,q,[]);const fr=r.digitized_answer.series.filter(s=>s.unit==="Belgian francs"),by=n=>fr.find(s=>s.area.includes(n)).values,fl=by("Vlaams"),br=by("Brussel");
  assert.equal(Object.keys(fl).find(y=>fl[y]>br[y]),"1991",q);assert.equal(Object.keys(fl).length,27,q);assert.match(r.digitized_answer.missing_years,/1970/)}
r=await digitizedAnswer(assets,"average income in Gent in 1985",[]);assert.equal(r.digitized_answer.series,undefined,"one figure needs no series");assert.match(r.digitized_answer.key_facts[0],/625,300 \(Belgian francs\)/);
for(const q of ["income per municipality 2023","average income Gent","population of Gent 1995","population by municipality","bevolking per gemeente 2024","births 1960"])assert.equal(await digitizedAnswer(assets,q,[]),null,q+": not a question for the archive table");
assert.equal(await digitizedAnswer(assets,"cars per municipality 2024",hit),null);assert.equal(await digitizedAnswer(assets,"cars per municipality",[{id:"national:x"}]),null);
console.log("historical tables ok: "+Object.keys(HISTORICAL_TABLES).length+" tables, "+cache.size+" shards read");
