// Questions as people ask them: a town name instead of an address, a Brussels address, and summaries that contain the figures.
import assert from "node:assert/strict";
import fs from "node:fs";
import { barePlace, findPlace } from "../place-names.mjs";
import { MUNICIPALITIES, PARTS } from "../place-centres.mjs";
import { _dov, lambert72ToWgs84, makeDovClient } from "../dov.mjs";
import { callTool, withPrecision } from "../mcp-server.mjs";

// ---- the table
const places=JSON.parse(fs.readFileSync(new URL("../public/statbel/places-v1.json",import.meta.url),"utf8")).places;
assert.deepEqual(MUNICIPALITIES.map(m=>m[0]).sort(),Object.keys(places).sort(),"the same municipalities as the statistics tool");
assert.ok(PARTS.length>1900);
for(const [,, , ,,x,y] of MUNICIPALITIES)assert.ok(x>20000&&x<300000&&y>20000&&y<250000);
const near=(name,lat,lon,km=3)=>{const {place}=findPlace(name),[a,b]=lambert72ToWgs84(place.x,place.y),d=Math.hypot((a-lat)*111,(b-lon)*70);assert.ok(d<km,name+" is "+d.toFixed(1)+" km off")};
near("Namur",50.4649,4.8650);near("Liège",50.6412,5.5718);near("Oostende",51.2300,2.9200);near("Louvain-la-Neuve",50.6690,4.6120);near("Brussels",50.8467,4.3525);near("Laeken",50.8790,4.3560);near("Charleroi",50.4110,4.4440);near("Heverlee",50.8600,4.6950);

// ---- names
const nis=q=>findPlace(q)?.place?.nis;
assert.equal(nis("Luik"),"62063");assert.equal(nis("Namur, Belgique"),"92094");assert.equal(nis("Mons"),nis("Bergen"));
assert.equal(nis("Berchem"),"11002");assert.equal(nis("9690 Berchem"),"45060","the postcode picks the namesake");
assert.ok(findPlace("Saint-Nicolas").ambiguous.length===2);assert.ok(findPlace("Limburg").ambiguous);
assert.equal(findPlace("Nergenshuizen"),null);assert.equal(barePlace("Markt 1, 8000 Brugge"),null);assert.equal(findPlace("Rue de Namur, 1000 Bruxelles"),null);

// ---- a street with the town's name never wins
const geo=hits=>makeDovClient({fetchImpl:async()=>new Response(JSON.stringify({LocationResult:hits}),{headers:{"content-type":"application/json"}}),hosts:["geo.api.vlaanderen.be"],maxRequests:2});
const hit=(m,street,x,y)=>({Municipality:m,Thoroughfarename:street,Housenumber:null,FormattedAddress:street?street+", "+m:m,Location:{X_Lambert72:x,Y_Lambert72:y,Lat_WGS84:51.21,Lon_WGS84:2.92}});
let r=await _dov.resolveLocation(geo([hit("Oostende",null,49016,212175),hit("Oudenburg","Oostende",50000,209000)]),{address:"Oostende"},{area:"belgium"});
assert.equal(r.loc.x,49016,"the municipality, not the street");
r=await _dov.resolveLocation(geo([hit("Vorselaar","Mons",190000,210000)]),{address:"Mons"},{area:"belgium"});
assert.equal(r.loc.nis_code,"53053");assert.equal(r.loc.precision,"municipality");assert.equal(r.loc.geocoded,"statbel");
r=await _dov.resolveLocation(geo([]),{address:"Saint-Nicolas"},{area:"belgium"});assert.match(r.error,/2 places in Belgium.*NIS 62093/);

// ---- what a town-level answer says
const w=withPrecision({key_facts:["NOW 8 °C"],location:{precision:"municipality",matched_address:"Namen / Namur"}},"weather");
assert.equal(w.key_facts[0],"NOW 8 °C");assert.match(w.key_facts[1],/centre of Namen/);
assert.match(withPrecision({key_facts:["x"],location:{precision:"municipality",matched_address:"Gent"}},"flood_risk").key_facts[0],/^Municipality-level/);

// ---- Brussels and Wallonia behind the regional tools
const reader={json:async p=>{try{return JSON.parse(fs.readFileSync(new URL("../public"+p,import.meta.url),"utf8"))}catch{return null}}};
const ask=async(name,args,inBrussels,down=false)=>JSON.parse((await callTool({},"https://x.example",name,args,{reader,dov:{fetchImpl:async u=>{
  const q=new URL(u).searchParams,layer=q.get("typeNames")||q.get("typeName")||"";
  if(down&&/flood|AFFECT|Heritage/.test(layer))return new Response("busy",{status:503});
  return new Response(JSON.stringify({type:"FeatureCollection",features:/Regional_boundary/.test(layer)&&inBrussels?[{properties:{ID:1}}]:[],items:[]}),{headers:{"content-type":"application/json"}});
}}})).content[0].text);
const point={latitude:50.8242,longitude:4.3554};
for(const name of ["flood_risk","heritage_at_location","zoning_at_location"]){
  const b=await ask(name,point,true);assert.equal(b.region,"Brussels-Capital Region",name+": "+b.error);assert.ok(b.key_facts.length&&b.provenance.citation&&b.location.latitude);
  const wal=await ask(name,{latitude:50.6326,longitude:5.5797},false);assert.match(wal.error,/WalOnMap/);assert.equal(wal.key_facts,undefined);
  assert.match((await ask(name,point,true,true)).error,/did not answer/,"a silent register is never a no");
}

// ---- summaries carry figures
const bank=await callTool({},"https://x.example","bankruptcy_statistics",{},{reader,dov:{fetchImpl:fetch}}).then(x=>JSON.parse(x.content[0].text));
assert.ok(bank.rows.length>=262&&JSON.stringify(bank).length<22000);   // every month, with the column names given once
const last=bank.rows.slice(-12).reduce((a,x)=>a+x[bank.row_columns.indexOf("bankruptcies")],0);
assert.ok(bank.key_facts.some(f=>f.startsWith("Twelve months to ")&&f.includes(last.toLocaleString("en-US"))));assert.ok(bank.key_facts.some(f=>/^A year earlier/.test(f)));
const old=await callTool({},"https://x.example","historical_statistics",{dataset:"property_sales",scope:"houses",metric:"average_price_1000_bef"},{reader,dov:{fetchImpl:fetch}}).then(x=>JSON.parse(x.content[0].text));
assert.match(old.key_facts[0],/758 in 1975, 2,896 in 1998/);
const rank=await callTool({},"https://x.example","belgian_statistics",{rank_by:"income_per_inhabitant",within:"Vlaams-Brabant",limit:10},{reader,dov:{fetchImpl:fetch}}).then(x=>JSON.parse(x.content[0].text));
assert.match(rank.key_facts[0],/€35,324.*10\. /);
// ---- everyday search topics reach their official source, and never a namesake
const {authoritiesFor,officialElsewhere}=await import("../public/dataset-authority-v1.mjs"),{tokenize}=await import("../mcp-server.mjs");
const need=q=>authoritiesFor(tokenize(q))[0]?.need;
for(const [q,n] of [["wages by sector",/^wages/],["lonen per sector",/^wages/],["salaires par secteur",/^wages/],["postcodes Belgium",/^postcodes/],["codes postaux belges",/^postcodes/],["postal codes",/^postcodes/],["soil pollution",/Flanders/],["bodemverontreiniging",/Flanders/],
  ["sols pollués wallonie",/BDES/],["pollution des sols",/BDES/],["waterkwaliteit zwemwater",/^bathing/],["PFAS measurements",/^PFAS/],["statistical sector boundaries",/^municipality codes/]])assert.match(need(q)||"",n,q);
for(const q of ["gender wage gap","minimum wage","soil map","sol argileux","air pollution","post office locations"])assert.ok(!/wages|soil|postcodes/.test(need(q)||""),q+" -> "+need(q));
assert.match(officialElsewhere(tokenize("asylum applications")).url,/cgrs/);assert.match(officialElsewhere(tokenize("minimum wage")).url,/minimum/);assert.match(officialElsewhere(tokenize("aantal elektrische auto's per gemeente")).url,/statbel/);
assert.equal(officialElsewhere(tokenize("electric car charging stations")),null);assert.equal(officialElsewhere(tokenize("population by municipality")),null);
// ---- a part of a town names its municipality; a misnamed argument never turns into a national answer
const {partOf}=await import("../place-names.mjs"),{readArguments,callTool:call}=await import("../mcp-server.mjs");
assert.deepEqual(partOf("Berchem"),["Antwerpen","Kluisbergen"]);assert.deepEqual(partOf("Jambes"),["Namen"]);assert.deepEqual(partOf("Nergensdorp"),[]);
const P1={places:{},rank_by:{},within:{},year:{}},P2={address:{},latitude:{},longitude:{}};
assert.deepEqual(readArguments(P1,{municipality:"Gent"}).args,{places:["Gent"]});
assert.deepEqual(readArguments(P1,{places:["Gent"],city:"Brugge"}),{args:{places:["Gent"]},read_as:null,unused:["city"]});
assert.deepEqual(readArguments(P1,{rank_by:"population",city:"Gent"}).unused,["city"]);
assert.deepEqual(readArguments(P2,{city:"Namur"}).args,{address:"Namur"});
assert.deepEqual(readArguments(P2,{latitude:50,longitude:4,place:"x"}).unused,["place"]);
assert.deepEqual(readArguments({municipality:{}},{municipality:"Leuven"}).args,{municipality:"Leuven"});
// ---- topics whose figures sit partly outside the catalogue: the right region, never the wrong one
const where=q=>officialElsewhere(tokenize(q))?.url||"";
assert.match(need("GDP per capita Flanders"),/^GDP/);assert.match(where("hospital beds"),/general-hospitals/);assert.match(where("ziekenhuisbedden"),/general-hospitals/);assert.match(where("nombre de lits d'hôpital"),/general-hospitals/);
assert.match(where("huisartsen per gemeente"),/workforce-distribution/);assert.match(where("finances communales Bruxelles"),/ibsa/);assert.match(where("gemeentefinanciën"),/statistiek-vlaanderen/);
assert.equal(officialElsewhere(tokenize("municipal finances")).also.length,1);assert.equal(where("dette des communes wallonnes"),"");
for(const q of ["budget participatif commune","huisartsen Gent","BBP plan Brussel","finances communales Bruxelles"])assert.ok(!/GDP|finances|GPs/.test(need(q)||""),q+" -> "+need(q));
// ---- regional GDP: the figures themselves, for the area and year asked, or a plain no
const {gdpAnswer,gdpIntent,AREAS}=await import("../regional-gdp.mjs"),{build,rows}=await import("./build-regional-gdp.mjs"),fsx=await import("node:fs");
const G=JSON.parse(fsx.readFileSync(new URL("../public/nbb/regional-gdp-v1.json",import.meta.url),"utf8")),gr={json:async()=>G},gdp=async q=>(await gdpAnswer(q,gr)),v=(c,y,k="gdp")=>G.areas[c][k][y-G.years[0]];
assert.equal(Object.keys(G.areas).length,56);assert.ok(Object.values(G.areas).every(a=>a.gdp.length===G.years[1]-G.years[0]+1&&[...a.gdp,...a.per].every(x=>x>0)));
for(let y=G.years[0];y<=G.years[1];y++)for(const p of ["200","300","210","230","320","330"]){const s=Object.keys(AREAS).filter(c=>AREAS[c].parent===p).reduce((t,c)=>t+v(c,y),0);assert.ok(Math.abs(s-v(p,y))<=1,p+" "+y)}
const list=await gdp("bbp per provincie");assert.equal(list.gdp_figures.areas.length,11);assert.equal(list.gdp_figures.areas[0].gdp_million_eur,v("210",G.years[1]));assert.match((await gdp("bbp per inwoner per provincie")).key_facts[0],/per inhabitant/);
assert.equal((await gdp("PIB Hainaut 2020")).gdp_figures.areas[0].gdp_per_inhabitant_eur,v("320",2020,"per"));assert.equal((await gdp("GDP by district in West Flanders")).gdp_figures.areas.length,8);
assert.deepEqual((await gdp("GDP Antwerp")).gdp_figures.areas.map(a=>a.level),["province","district"]);assert.deepEqual((await gdp("bbp provincie Luik")).gdp_figures.areas.map(a=>a.nis_code),["60000"]);
assert.match((await gdp("GDP Aalter")).key_facts[0],/not published for Aalter/);assert.equal((await gdp("GDP Belgium 1995")).gdp_figures.status,"year_not_available");assert.equal((await gdp("GDP Brussels vs Flanders 2008")).gdp_figures.areas.length,2);
for(const q of ["GDP France","government debt GDP","BBP plan Brussel","population of Gent","quarterly GDP Belgium","GDP by sector"])assert.equal(gdpIntent(q),null,q);
assert.throws(()=>rows("<html>\r\n<body>"),/did not send the table/);assert.throws(()=>build([],[],"x"));
// ---- historical sales by district: a name works, the figures are in the facts, and the two editions are never chosen between
{const q=(await import("../tools/query-structured-dataset.mjs")).default,assets={json:async p=>{try{return JSON.parse(fsx.readFileSync(new URL("../public"+p,import.meta.url),"utf8"))}catch{return null}}},run=a=>q.run(null,{dataset_id:"national:NodeID674",edition:"xlsx",scope:"houses",...a},{assets});
const byName=await run({area:"Gent",year_from:2010}),byCode=await run({area:"44000",year_from:2010});assert.deepEqual(byName.rows,byCode.rows);assert.ok(byName.key_facts[1].includes(byName.rows[0].year+": "+byName.rows[0].transactions.toLocaleString("en-US")));
assert.match((await run({area:"Aalter"})).error,/GENT 44000/);assert.match((await run({area:"Gent",edition:undefined})).error,/^Give edition/);}
console.log("answer quality tests passed");
