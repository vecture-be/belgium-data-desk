// Addresses the way people type them, and the ones that must still be refused.
import assert from "node:assert/strict";
import { _dov, makeDovClient, numbersNear, orderAddress, splitAddress, splitStreet } from "../dov.mjs";
import { placeWithin } from "../place-names.mjs";
import { withPrecision } from "../mcp-server.mjs";
import { matchStation, spokenStation } from "../trains.mjs";

// ---- order only, never a name
for(const [a,b] of [["Grote Markt 1, 3000 Leuven, Belgium","Grote Markt 1, 3000 Leuven"],["16 Rue de la Loi, 1000 Bruxelles","Rue de la Loi 16, 1000 Bruxelles"],["1000 Bruxelles, Rue de la Loi 16","Rue de la Loi 16, 1000 Bruxelles"],
  ["11 Novemberlaan, Gent","11 Novemberlaan, Gent"],["Korenmarkt 10, 9000 Gent","Korenmarkt 10, 9000 Gent"],["Rue de Belgique","Rue de Belgique"]])assert.equal(orderAddress(a),b);
assert.deepEqual(splitAddress("Bondgenotenlaan 10 Leuven"),{street:"Bondgenotenlaan",number:"10",postcode:null,municipality:"Leuven"});
assert.deepEqual(splitStreet("Veldstraat, 9000 Gent"),{street:"Veldstraat",postcode:"9000",municipality:"Gent"});
for(const a of ["Korenmarkt 10, Gent","1000 Bruxelles, Liège","Gent"])assert.equal(splitStreet(a),null,a);
assert.equal(placeWithin("Berchem","Antwerpen").place.nis,"11002");assert.equal(placeWithin("Berchem","Gent"),null);
assert.deepEqual(numbersNear(["30","3","3A","5","4","12"],"1",3),["3","4","5"]);

// ---- both registers behind one fake client
const hit=(number,street,municipality,zip,x=104675)=>({Housenumber:number,Thoroughfarename:street,Municipality:municipality,Zipcode:zip,FormattedAddress:street+(number?" "+number:"")+", "+(number?zip+" ":"")+municipality,Location:{X_Lambert72:x,Y_Lambert72:194021,Lat_WGS84:51.05,Lon_WGS84:3.72}});
const entry=(number,{street="Korenmarkt",town="Gent",zip="9000",x=104675,id="70762",box}={})=>({status:"current",houseNumber:number,...(box?{boxNumber:box}:{}),hasPostalInfo:{postCode:zip},hasStreetName:{id:"s/"+id+"/v1",name:{nl:street}},hasMunicipality:{name:{nl:town},nisCode:"44021"},addressPosition:{lambert72:{x,y:194021},wgs84:{lat:51.05,long:3.72}}});
const find=(address,{hits=[],best=[],down=false,...o}={})=>_dov.resolveLocation(makeDovClient({hosts:["geo.api.vlaanderen.be","best.pr.fedservices.be"],maxRequests:4,fetchImpl:async url=>{const u=new URL(url);
  if(u.hostname.startsWith("geo."))return new Response(JSON.stringify({LocationResult:hits}),{headers:{"content-type":"application/json"}});
  if(down)return new Response("",{status:503});
  const n=u.searchParams.get("houseNumber");return new Response(JSON.stringify({items:best.filter(i=>!n||i.houseNumber===n)}),{headers:{"content-type":"application/json"}})}}),{address},{area:"belgium",...o});

assert.equal((await find("Veldstraat, Gent",{hits:[hit(null,"Veldstraat","Gent","9000")]})).loc.precision,"street");
assert.equal((await find("Bondgenotenlaan 10 Leuven",{hits:[hit("10","Bondgenotenlaan","Leuven","3000")]})).loc.precision,"building");
assert.ok((await find("Veldstraat, Gent",{hits:[hit(null,"Heiveldstraat","Gent","9000")]})).error,"a look-alike street is not the street");
assert.ok((await find("Veldstraat, Gent",{hits:[{...hit(null,"Heiveldstraat","Gent","9000"),FormattedAddress:"Veldstraat, Gent"}]})).error,"fields that contradict each other prove nothing outside Brussels");
assert.equal((await find("Avenue Louise, Bruxelles",{hits:[{...hit(null,"Louizalaan","Brussel","1050"),FormattedAddress:"Avenue Louise, Bruxelles"}]})).loc.precision,"street","the French name of a Brussels street");
// part-towns and Brussels postcodes, only together with a confirmed postcode
assert.ok((await find("Statiestraat 10, 2600 Berchem",{hits:[hit("10","Statiestraat","Antwerpen","2600")]})).loc);
assert.ok((await find("Statiestraat 10, Berchem",{hits:[hit("10","Statiestraat","Antwerpen","2000")]})).error);
assert.ok((await find("Statiestraat 10, 2600 Berchem",{hits:[hit("10","Statiestraat","Antwerpen","2000")]})).error);
assert.ok((await find("Grote Markt 1, 2000 Gent",{hits:[hit("1","Grote Markt","Antwerpen","2000")]})).error);
assert.ok((await find("Avenue Louise 100, 1050 Ixelles",{best:[entry("100",{street:"Avenue Louise",town:"Brussel",zip:"1050"})]})).loc);
assert.ok((await find("Avenue Louise 100, 1050 Namur",{best:[entry("100",{street:"Avenue Louise",town:"Brussel",zip:"1050"})]})).error);

// ---- a house number that does not exist
const street=[entry("3"),entry("4",{x:104680}),entry("12",{x:104690})];
let r=await find("Korenmarkt 1, 9000 Gent",{best:street});
assert.match(r.error,/House number 1 is not registered in Korenmarkt, 9000 Gent\. Registered numbers include 3, 4, 12\./);assert.equal(r.loc,undefined,"never a neighbour's address for one spot");
r=await find("Korenmarkt 1, 9000 Gent",{best:street,approximate:true});
assert.equal(r.loc.precision,"street");assert.equal(r.loc.house_number_not_found,"1");
const said=withPrecision({key_facts:["rain"],location:r.loc},"weather").key_facts;assert.equal(said[0],"rain");assert.match(said.at(-1),/House number 1 is not registered/);
assert.match((await find("Korenmarkt 1, 9000 Gent",{best:street,down:true,approximate:true})).error,/did not answer/,"a silent register is not a missing number");
assert.match((await find("Kerkstraat, Namur",{best:[entry("1",{street:"Kerkstraat",town:"Namur",zip:"5000"}),entry("2",{street:"Kerkstraat",town:"Namur",zip:"5100",id:"9"})]})).error,/several streets.*5000, 5100/);
// flats of one building are one address; two buildings with one number are not
assert.ok((await find("Korenmarkt 3, 9000 Gent",{best:[entry("3"),entry("3",{box:"1",x:104680})]})).loc);
assert.match((await find("Korenmarkt 3, 9000 Gent",{best:[entry("3"),entry("3",{x:104690})]})).error,/several distinct/);

// ---- station names as spoken
const stops=[["ANTWERPEN-CENTRAAL","ANTWERPEN-CENTRAAL"],["ANTWERPEN-BERCHEM","ANTWERPEN-BERCHEM"],["GENT-SINT-PIETERS","GENT-SINT-PIETERS"],["BRUSSELS AIRPORT - ZAVENTEM","BRUSSELS AIRPORT - ZAVENTEM"],["BRUSSEL-ZUID","BRUXELLES-MIDI"],["BRUSSEL-CENTRAAL","BRUXELLES-CENTRAL"],["LEUVEN","LEUVEN"],["LOUVAIN-LA-NEUVE","LOUVAIN-LA-NEUVE"],["CHARLEROI-CENTRAL","CHARLEROI-CENTRAL"]].map(([nl,fr],i)=>({id:i,nl,fr,en:nl,tel:100-i}));
for(const [q,want] of Object.entries({"Antwerp Central":"ANTWERPEN-CENTRAAL","Antwerp Berchem":"ANTWERPEN-BERCHEM","Ghent St Peter's":"GENT-SINT-PIETERS","Zaventem airport":"BRUSSELS AIRPORT - ZAVENTEM","Brussels Midi":"BRUSSEL-ZUID","Leuven station":"LEUVEN","Louvain-la-Neuve":"LOUVAIN-LA-NEUVE","Charleroi South":"CHARLEROI-CENTRAL"}))assert.equal(matchStation(stops,q).stop?.nl,want,q);
for(const q of ["Nowhere Central","Paris airport","Ostend airport","Charleroi airport"])assert.ok(matchStation(stops,q).error,q);
assert.match(matchStation(stops,"Brussel").error,/several stations/);assert.deepEqual(spokenStation("leuven"),[]);
console.log("loose address and station tests passed");
