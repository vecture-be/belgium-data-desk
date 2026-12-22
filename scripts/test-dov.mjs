// Offline tests for the DOV subsurface tools (dov.mjs): coordinates, id parsing, XML layers, upstream guards and the two tool answers,
// against recorded-shape fixtures. scripts/live-dov.mjs runs the same questions against the real services.
import assert from "node:assert/strict";
import { _dov, wfsCountEvidence, recordDistance, keyFacts, columnFromBands, getSubsurfaceRecord, isbt, makeDovClient, operatorName, permitAggregate, boreholeDepthEvidence, recordFacts, parseRecordId, sbtClass, subsurfaceAtLocation, summariseLevels, wgs84ToLambert72, xmlLayers } from "../dov.mjs";
import { searchSubsurface, isDate, fullDate } from "../dov-search.mjs";
import { handleMcp } from "../mcp-server.mjs";

// Bad calendar dates must not reach DOV, and month-end expansion is leap-year aware.
for(const d of ["2026-02-31","2026-13-01","2025-02-29","2024-04-31","2026-00-01","2026-11-00"])
  assert.equal(isDate(d),false,d);
for(const d of ["2024-02-29","2024-02","2026-11","2026"])
  assert.equal(isDate(d),true,d);
assert.equal(fullDate("2024-02",true),"2024-02-29");
assert.equal(fullDate("2025-02",true),"2025-02-28");
assert.equal(fullDate("2026-04",true),"2026-04-30");
for(const [a,re] of [
  [{record_type:"boreholes",date_from:"2026-02-31"},/date_from must be/],
  [{record_type:"boreholes",date_from:"2026-13-01"},/date_from must be/],
  [{record_type:"boreholes",date_from:"2026-11-01",date_to:"2026-01-01"},/date_from must be on or before/],
  [{record_type:"boreholes",min_depth_m:-500},/non-negative/],
  [{record_type:"boreholes",min_depth_m:30,max_depth_m:10},/min_depth_m must/],
  [{record_type:"boreholes",latitude:50.87938},/Give both latitude and longitude/],
  [{record_type:"boreholes",longitude:4.7},/Give both latitude and longitude/],
  [{record_type:"boreholes",x_lambert72:173358.14},/Give both x_lambert72 and y_lambert72/],
  [{record_type:"boreholes",y_lambert72:174387.3},/Give both x_lambert72 and y_lambert72/],
  [{record_type:"boreholes",municipality:"Gent",longitude:4.7},/not both/],
  [{record_type:"boreholes",radius_m:25},/radius_m requires/],
  [{record_type:"soil_profiles",municipality:"Zottegem",radius_m:25},/radius_m requires/]
])assert.match((await searchSubsurface(null,a)).error,re,JSON.stringify(a));

// Lambert 72 against the Flemish geolocation service (which returns both systems for an address): centimetre agreement.
assert.deepEqual(wgs84ToLambert72(50.879379482656915,4.7006545962260091),[173358.14,174387.29]);   // Grote Markt 1, Leuven

// Shared location guard: no authoritative parcel/air/flood result for a fuzzy house number or a different city.
const geoHit=(house,municipality,street,formatted)=>({Housenumber:house,Municipality:municipality,Thoroughfarename:street,FormattedAddress:formatted,
  Location:{X_Lambert72:104675.59,Y_Lambert72:194021.93,Lat_WGS84:51.05458,Lon_WGS84:3.722312}});
const geocodeResponse=h=>new Response(JSON.stringify({LocationResult:[h]}),{headers:{"content-type":"application/json"}});
for(const [addr,hit] of [
  ["Korenmarkt 1, 9000 Gent",geoHit("10","Gent","Korenmarkt","Korenmarkt 10, 9000 Gent")],
  ["Liège",geoHit(null,"Anderlecht","Boulevard Prince de Liège","Boulevard Prince de Liège, Anderlecht")],
  ["Namur",geoHit(null,"Elsene","Galerie Porte de Namur","Galerie Porte de Namur, Ixelles")],
  ["Bruges",geoHit(null,"Molenbeek","Rue de Bruges","Rue de Bruges, Molenbeek")]
]){
  const client=makeDovClient({fetchImpl:async()=>geocodeResponse(hit),hosts:["geo.api.vlaanderen.be"],maxRequests:2});
  const result=await _dov.resolveLocation(client,{address:addr},{area:"flanders"});
  // a town is never read as a street that carries its name: Walloon towns are known (and lie outside Flanders), Bruges is the city itself
  if(addr==="Bruges"){assert.equal(result.loc.nis_code,"31005");continue}
  assert.match(result.error,/resolver|place|outside the Flemish Region/i,"reject mismatched address "+addr);
}
for(const addr of ["Korenmarkt 10, 9000 Gent","Gent","Bruxelles"]){
  // Some official municipality results provide only FormattedAddress, not Municipality.
  const hit=addr==="Gent"?geoHit(null,"Gent",null,"Gent"):addr==="Bruxelles"?geoHit(null,null,null,"Bruxelles"):geoHit("10","Gent","Korenmarkt","Korenmarkt 10, 9000 Gent");
  const client=makeDovClient({fetchImpl:async()=>geocodeResponse(hit),hosts:["geo.api.vlaanderen.be"],maxRequests:2});
  const result=await _dov.resolveLocation(client,{address:addr});
  assert.equal(result.error,undefined,"accept exact match "+addr);
}
{ // English aliases must resolve to their target city, not a street named after the city elsewhere.
  const client=makeDovClient({fetchImpl:async url=>{
    assert.equal(new URL(url).searchParams.get("q"),"Brussel");
    return geocodeResponse(geoHit(null,"Brussel",null,"Brussel"));
  },hosts:["geo.api.vlaanderen.be"],maxRequests:2});
  const result=await _dov.resolveLocation(client,{address:"Brussels"},{area:"belgium"});
  assert.equal(result.loc?.municipality,"Brussel");
}

// Postal code and house number alone do not prove the street and locality.
for(const [addr,hit] of [
  ["Grote Markt 1, 3000 Gent",geoHit("1","Leuven","Grote Markt","Grote Markt 1, 3000 Leuven")],
  ["Korenmarkt 10, 9000 Gent",geoHit("10","Gent","Vrijdagmarkt","Vrijdagmarkt 10, 9000 Gent")],
  ["Korenmarkt 99 9000 Gent",geoHit("10","Gent","Korenmarkt","Korenmarkt 10, 9000 Gent")],
  ["Korenmarkt 99 Gent",geoHit("10","Gent","Korenmarkt","Korenmarkt 10, 9000 Gent")]
]){
  const client=makeDovClient({fetchImpl:async()=>geocodeResponse(hit),hosts:["geo.api.vlaanderen.be"],maxRequests:2});
  assert.match((await _dov.resolveLocation(client,{address:addr})).error,/resolver/);
}
for(const addr of ["Korenmarkt 10 9000 Gent","Korenmarkt 10, 9000 Gand"]){
 const client=makeDovClient({fetchImpl:async()=>geocodeResponse(geoHit("10","Gent","Korenmarkt","Korenmarkt 10, 9000 Gent")),hosts:["geo.api.vlaanderen.be"],maxRequests:2});
 assert.ok((await _dov.resolveLocation(client,{address:addr})).loc);
}
for(const addr of ["Korenmarkt 10 bus 2, 9000 Gent","Korenmarkt 10 b2, 9000 Gent","Korenmarkt 10/2, 9000 Gent","Korenmarkt 10 boîte 2, 9000 Gent"]){
 const exact=geoHit("10","Gent","Korenmarkt","Korenmarkt 10, 9000 Gent");
 const client=makeDovClient({fetchImpl:async url=>{
   assert.equal(new URL(url).searchParams.get("q"),"Korenmarkt 10, 9000 Gent");
   return new Response(JSON.stringify({LocationResult:[geoHit("20","Gent","Korenmarkt","Korenmarkt 20, 9000 Gent"),exact]}),{headers:{"content-type":"application/json"}});
 },hosts:["geo.api.vlaanderen.be"],maxRequests:2});
 const result=await _dov.resolveLocation(client,{address:addr});
 assert.equal(result.loc?.requested_box,"2");
 assert.equal(result.loc?.matched_address,exact.FormattedAddress);
}
// Federal fallback must independently validate the street, locality, and identity.
const bestHit={status:"current",houseNumber:"1",hasPostalInfo:{postCode:"4000",name:{fr:"Liège"}},hasStreetName:{name:{fr:"Place Saint-Lambert"}},hasMunicipality:{name:{fr:"Liège",nl:"Luik"},nisCode:"62063"},addressPosition:{lambert72:{x:235267.5,y:148934.59},wgs84:{lat:50.644814,long:5.574376}}};
const federal=items=>makeDovClient({hosts:["geo.api.vlaanderen.be","best.pr.fedservices.be"],maxRequests:2,fetchImpl:async url=>new Response(JSON.stringify(new URL(url).hostname==="geo.api.vlaanderen.be"?{LocationResult:[]}:{items}),{headers:{"content-type":"application/json"}})});
assert.equal((await _dov.resolveLocation(federal([bestHit]),{address:"Place Saint-Lambert 1, 4000 Luik"},{area:"belgium"})).loc.nis_code,"62063");
for(const addr of ["Place Saint-Lambert 1, 4000 Namur","Rue de Fer 1, 4000 Liège","Place Saint-Lambert 2, 4000 Liège"])
 assert.ok((await _dov.resolveLocation(federal([bestHit]),{address:addr},{area:"belgium"})).error);
assert.ok((await _dov.resolveLocation(federal([bestHit,{...bestHit,addressPosition:{...bestHit.addressPosition,lambert72:{x:235280,y:148940}}}]),{address:"Place Saint-Lambert 1, 4000 Liège"},{area:"belgium"})).error,"distinct exact matches are ambiguous");
// Competing location representations and partial coordinate pairs must fail before any geocoding.
for(const [args,re] of [
  [{address:"Grote Markt 1, 3000 Leuven",latitude:51.2194,longitude:4.4025},/only one location representation/],
  [{latitude:50.879,longitude:4.701,x_lambert72:173358,y_lambert72:174387},/only one location representation/],
  [{address:"Leuven",longitude:4.701},/both latitude and longitude/],
  [{x_lambert72:173358},/both x_lambert72 and y_lambert72/]
]){
  const result=await _dov.resolveLocation({get:()=>assert.fail("invalid inputs must not reach upstream")},args);
  assert.match(result.error,re);
}
// Record ids: only kind/permkey (or the DOV URI for it) pass, so nothing a caller sends reaches a URL or a CQL filter unchecked.
assert.deepEqual(parseRecordId("boring/2021-183767"),{kind:"boring",key:"2021-183767"});
assert.deepEqual(parseRecordId("https://www.dov.vlaanderen.be/data/filter/2019-108888.xml"),{kind:"filter",key:"2019-108888"});
for(const bad of ["boring/2021-183767' OR '1'='1","https://evil.example/data/boring/2021-183767","put/2022-104525","boring/../x","",null])assert.equal(parseRecordId(bad),null);

// XML layers: leaves with dotted paths for nesting, entities decoded, repeated leaves joined.
assert.deepEqual(xmlLayers("<x><laag><van>0.00</van><tot>3.40</tot><hoofdnaam><grondsoort>MZ</grondsoort></hoofdnaam><beschrijving>sable &amp; argile</beschrijving></laag><laag><van>3.4</van><tot>4</tot><leeg/></laag></x>"),
  [{van:"0.00",tot:"3.40","hoofdnaam.grondsoort":"MZ",beschrijving:"sable & argile"},{van:"3.4",tot:"4"}]);

// Water levels: duplicates counted once, unreliable readings excluded, yearly means.
const lv=summariseLevels([{datum:"2024-01-10",peilMtaw:10},{datum:"2024-01-10",peilMtaw:10},{datum:"2024-06-10",peilMtaw:"12"},{datum:"2025-01-10",peilMtaw:11,betrouwbaarheid:"SLECHT"},{datum:"2025-02-10",peilMtaw:9,diepteTovReferentiepunt:2.5},{datum:"bad"}]);
assert.equal(lv.measurements,3);assert.equal(lv.excluded_unreliable,1);assert.deepEqual(lv.latest,{date:"2025-02-10",level_m_taw:9,depth_below_reference_m:2.5});
assert.deepEqual(lv.highest,{date:"2024-06-10",level_m_taw:12});assert.deepEqual(lv.yearly_means,[{year:2024,mean_m_taw:11,measurements:2},{year:2025,mean_m_taw:9,measurements:1}]);
assert.equal(summariseLevels([]),null);

// Robertson (2010) SBT index: textbook points (qc 10 MPa, Rf 0.5 % -> sand; qc 0.5 MPa, Rf 5 % -> clay); no fs, no class.
assert.equal(sbtClass(isbt(10,50)).split(":")[0],"sand");assert.equal(sbtClass(isbt(0.5,25)).split(":")[0],"clay");
assert.equal(sbtClass(isbt(0.2,20)).split(":")[0],"organic soil");assert.equal(isbt(10,null),null);assert.equal(sbtClass(null),null);
assert.equal(columnFromBands({g_A_b:3},{prefix:"g_"}),null,"no ground level, no column");

// ---------- fixtures: a fake DOV that answers by layer / path ----------
const fc=rows=>JSON.stringify({type:"FeatureCollection",features:rows.map(properties=>({type:"Feature",geometry:null,properties})),numberMatched:rows.length});
const LAYERS={
  "bodemkaart:bodemtypes":[{Bodemtype:"Zbg",Beknopte_omschrijving_bodemserie:"Droge zandgronden",Textuurklasse:"Zand",Drainageklasse:"droog"}],
  "neo_paleo:tertiair_50k":[{code:"Br",formatie:"Formatie van Brussel",lid:null,beschrijving:"bleekgrijs fijn zand"}],
  "quartair:quartair_200k":[{type:"1",profiel:"Geen Holocene afzettingen"}],
  "gw_beleid:gwlv2_grondwaterlichamen":[{Grondwaterlichaam_code:"BEVLS_A0600_1",Grondwaterlichaam_naam:"Ledo Paniseliaan Brusseliaan zuid",horizonten:"2,3"}],
  "gw_bescherming:beschermingszones":[],
  "dov-pub:Boringen":[
    {boornummer:"B-far",fiche:"https://www.dov.vlaanderen.be/data/boring/1900-000002",diepte_tot_m:170,X_mL72:173558,Y_mL72:174387,formele_stratigrafie:true,lithologische_beschrijving:false},
    {boornummer:"B-near",fiche:"https://www.dov.vlaanderen.be/data/boring/2016-000001",diepte_tot_m:10,datum_aanvang:"2016-01-01",X_mL72:173368,Y_mL72:174387,Z_mTAW:21,formele_stratigrafie:true,lithologische_beschrijving:true}
  ],
  "dov-pub:Sonderingen":[],
  "gw_meetnetten:grondwaterlocaties":[{GW_ID:"1-0311",filternummer:"1",filterfiche:"https://www.dov.vlaanderen.be/data/filter/1978-006372",X_mL72:173400,Y_mL72:174387,onderkant_filter_m:15.5,Aquifer_HCOVv2:"A0620 - Zand van Brussel",meetnet:"meetnet 1",peilmetingen_van:"1978-04-06",peilmetingen_tot:"2026-04-14"}],
  "gw_varia:stand_freatisch":[{Putnummer:"3006-076",Filternummer:1,Filterfiche:"https://www.dov.vlaanderen.be/data/filter/1993-000004",Datum:"2026-11-02",Relatief_percentiel:"<P10",Trend:"gestegen",X:176977,Y:170130}],
  "interpretaties:formele_stratigrafie":[{Interpretatiefiche:"https://www.dov.vlaanderen.be/data/interpretatie/2004-000010",Datum:"2004-09-15",Betrouwbaarheid:"goed"},{Interpretatiefiche:"https://www.dov.vlaanderen.be/data/interpretatie/1993-000011",Datum:"1993-01-01",Betrouwbaarheid:"goed"}],
  "interpretaties:lithologische_beschrijvingen":[{Interpretatiefiche:"https://www.dov.vlaanderen.be/data/interpretatie/1876-000012",Datum:"1876-06-09",Betrouwbaarheid:"goed"}],
  "gw_meetnetten:grondwatermonsters":[
    {monster:"M2021",monster_link:"https://www.dov.vlaanderen.be/data/monster/2021-000001",permkey_monster:"2021-000001",bemonsteringsdatum:"2021-08-13",gekoppeld_aan:"|filter:1978-006372|"},
    {monster:"M2025",monster_link:"https://www.dov.vlaanderen.be/data/monster/2025-000002",permkey_monster:"2025-000002",bemonsteringsdatum:"2025-03-14",gekoppeld_aan:"|filter:1978-006372|"}
  ],
  "gw_meetnetten:grondwaterobservaties":[
    {gekoppeld_aan_link:"https://www.dov.vlaanderen.be/data/monster/2025-000002",parameter:"Nitraat (NO3)",parametergroep:"Anionen",resultaat:"14.384",eenheid:"mg/l",fenomeentijd:"2025-03-14"},
    {gekoppeld_aan_link:"https://www.dov.vlaanderen.be/data/monster/2025-000002",parameter:"Arseen (As)",parametergroep:"Zware metalen",resultaat:"5.000",eenheid:"µg/l",detectieconditie:"<",fenomeentijd:"2025-03-14"},
    {gekoppeld_aan_link:"https://www.dov.vlaanderen.be/data/monster/2021-000001",parameter:"Nitraat (NO3)",parametergroep:"Anionen",resultaat:"16.744",eenheid:"mg/l",fenomeentijd:"2021-08-13"}
  ],
  "gw_vergunningen:huidige_verg":[
    {id:1,installatie:"https://www.dov.vlaanderen.be/data/installatie/2024-000001",vergunning:"https://www.dov.vlaanderen.be/data/vergunning/2024-000001",exploitant_naam:"INBEV BELGIUM",exploitant_KBOnr:"0433666709",vergund_jaardebiet:2424000,aquifer_HCOVv2_vergunning:"A0620: Zand van Brussel",vergunde_diepte_m:28,installatie_X_mL72:173800,installatie_Y_mL72:175100,IIOA_nacebelcode:"1105: Vervaardiging van bier"},
    {id:2,installatie:"https://www.dov.vlaanderen.be/data/installatie/2024-000002",vergunning:"https://www.dov.vlaanderen.be/data/vergunning/2024-000002",exploitant_naam:"Janssens Jan",exploitant_KBOnr:null,vergund_jaardebiet:5000,aquifer_HCOVv2_vergunning:"A0100: Quartaire Aquifersystemen",installatie_X_mL72:173400,installatie_Y_mL72:174387,IIOA_nacebelcode:"0146: Fokken van varkens"},
    {id:3,installatie:"https://www.dov.vlaanderen.be/data/installatie/2024-000003",vergunning:"https://www.dov.vlaanderen.be/data/vergunning/2024-000003",exploitant_naam:"Stad Leuven",exploitant_KBOnr:null,vergund_jaardebiet:3500,aquifer_HCOVv2_vergunning:"A0620: Zand van Brussel",installatie_X_mL72:172583,installatie_Y_mL72:174270,IIOA_nacebelcode:"0000: onbekend"}
  ],
  "bodem:bodemlocaties":[{Naam:"KART_PROF_031W/08",Bodemlocatiefiche:"https://www.dov.vlaanderen.be/data/bodemlocatie/1964-007478",Type:"profielput",Datum:"1964-11-18",X_mL72:173500,Y_mL72:174500,Aantal_observaties:142,Aantal_monsters:6,Bodemstreek:"Kempen"}],
  "bodem:bodemdiepteintervallen":[
    {Nr:2,Naam:"B2h",Diepteintervalfiche:"https://www.dov.vlaanderen.be/data/bodemdiepteinterval/2019-000002",Bovengrens1:22,Ondergrens1:42,Beschrijving:"zwarte humusaanrijkingshorizont",Bodemlocatiefiche:"https://www.dov.vlaanderen.be/data/bodemlocatie/1964-007478"},
    {Nr:1,Naam:"A1",Diepteintervalfiche:"https://www.dov.vlaanderen.be/data/bodemdiepteinterval/2019-000001",Bovengrens1:0,Ondergrens1:22,Beschrijving:"De beschrijving is opgenomen in de observaties",Bodemlocatiefiche:"https://www.dov.vlaanderen.be/data/bodemlocatie/1964-007478"}
  ],
  "bodem:bodemclassificaties":[{Classificatietype:"Algemene Belgische classificatie",Bodemtype:"Zbg",Bodemlocatiefiche:"https://www.dov.vlaanderen.be/data/bodemlocatie/1964-007478"},{Classificatietype:"WRB 2014 classificatie",Bodemtype:"Albic Podzol",Bodemlocatiefiche:"https://www.dov.vlaanderen.be/data/bodemlocatie/1964-007478"}],
  "bodem:bodemobservaties":[
    {Aan:"bodemlocatie",Parameter:"Diepte (grond)watertafel t.o.v. maaiveld",Waarde:"90",Bodemlocatiefiche:"https://www.dov.vlaanderen.be/data/bodemlocatie/1964-007478"},
    {Aan:"bodemlocatie",Parameter:"Drainage Aardewerk - klasse",Waarde:"Dk4 - goed gedraineerd",Bodemlocatiefiche:"https://www.dov.vlaanderen.be/data/bodemlocatie/1964-007478"},
    {Aan:"bodemdiepteinterval",Parentfiche:"https://www.dov.vlaanderen.be/data/bodemdiepteinterval/2019-000001",Parameter:"Kleur volgens Munsell - HUE_getal (kleur1)",Waarde:"10.0",Bodemlocatiefiche:"https://www.dov.vlaanderen.be/data/bodemlocatie/1964-007478"},
    {Aan:"bodemdiepteinterval",Parentfiche:"https://www.dov.vlaanderen.be/data/bodemdiepteinterval/2019-000001",Parameter:"Kleur volgens Munsell - HUE_letters (kleur1)",Waarde:"YR",Bodemlocatiefiche:"https://www.dov.vlaanderen.be/data/bodemlocatie/1964-007478"},
    {Aan:"bodemdiepteinterval",Parentfiche:"https://www.dov.vlaanderen.be/data/bodemdiepteinterval/2019-000001",Parameter:"Kleur volgens Munsell - VALUE (kleur1)",Waarde:"3.0",Bodemlocatiefiche:"https://www.dov.vlaanderen.be/data/bodemlocatie/1964-007478"},
    {Aan:"bodemdiepteinterval",Parentfiche:"https://www.dov.vlaanderen.be/data/bodemdiepteinterval/2019-000001",Parameter:"Kleur volgens Munsell - CHROMA (kleur1)",Waarde:"1.0",Bodemlocatiefiche:"https://www.dov.vlaanderen.be/data/bodemlocatie/1964-007478"},
    {Aan:"bodemmonster",Diepte_van:0,Diepte_tot:22,Parameter:"Organische C - percentage",Waarde:"3.2",Bodemlocatiefiche:"https://www.dov.vlaanderen.be/data/bodemlocatie/1964-007478"},
    {Aan:"bodemmonster",Diepte_van:25,Diepte_tot:35,Parameter:"pH KCl",Waarde:"3.65",Bodemlocatiefiche:"https://www.dov.vlaanderen.be/data/bodemlocatie/1964-007478"},
    {Aan:"bodemmonster",Diepte_van:0,Diepte_tot:22,Parameter:"pH KCl",Waarde:"9.9",Bodemlocatiefiche:"https://www.dov.vlaanderen.be/data/bodemlocatie/2000-999999"}   // another profile at the same point
  ]
};
LAYERS["bodemkaart:bodemtypes"].push({Bodemtype:"Zbg",Textuurklasse:"zand",Drainageklasse:"droog",Profielontwikkelingsgroep:"met duidelijke humus en/of ijzer B horizont"});
// One pixel of each 3D model, as GetFeatureInfo returns it (absent units are null or -9999).
const PIXEL={
  "g3dv3_1:g3dv3_1_multiband":{g_Topografie:26.68,g_A_b:-9999,g_010103Q_GtDi_GtTi_GtOg_b:22.78,g_0310PA_Br_b:4.06,g_031603PA_KoOr_b:-27.42,g_0201NE_Me_b:null,g_0402KR_Ne_Do_Gu_Va_Be_Vg_Es_Ms_b:-133.18,g_10SI_11OR_12CM_t:-133.18},
  "h3dv2_1:h3dv2_1_multiband":{Topografie:26.68,A0152:22.78,A0620:4.06,A0110:null,A1103:-133.18,A1340:-133.18}
};
const XSD_HCOV='<xs:simpleType name="AquiferHCOVv2EnumType"><xs:restriction><xs:enumeration value="A0620"><xs:annotation><xs:documentation>Zand van Brussel</xs:documentation></xs:annotation></xs:enumeration><xs:enumeration value="A1340"><xs:annotation><xs:documentation>Cambro-Siluur Massief van Brabant</xs:documentation></xs:annotation></xs:enumeration></xs:restriction></xs:simpleType>';
const CPT_JSON=JSON.stringify({sondering:[{sondeernummer:"S1",sondeonderzoek:{penetratietest:{meetdata:[
  {lengte:1.12,diepte:1.1,qc:"12.000",fs:"60"},{lengte:1.52,diepte:1.5,qc:"10.000",fs:"50"},   // sand: Rf 0.5 %
  {lengte:2.22,diepte:2.2,qc:"0.500",fs:"25"},{lengte:2.62,diepte:2.6,qc:"0.600",fs:"30"}      // clay: Rf 5 %
]}}}]});
const XML={
  "2004-000010":"<interpretaties><formelestratigrafie><boring>B-near</boring><datum>2004-09-15</datum><laag><van>8</van><tot>10</tot><lid1>P1</lid1></laag></formelestratigrafie></interpretaties>",
  "1993-000011":"<interpretaties><formelestratigrafie><boring>B-near</boring><datum>1993-01-01</datum><laag><van>0</van><tot>6</tot><lid1>Br</lid1></laag><laag><van>6</van><tot>10</tot><lid1>XX</lid1></laag></formelestratigrafie></interpretaties>",
  "1876-000012":"<interpretaties><lithologischebeschrijving><boring>B-near</boring><laag><van>0</van><tot>10</tot><beschrijving>sable</beschrijving></laag></lithologischebeschrijving></interpretaties>"
};
const XSD_FORMAL='<xs:simpleType name="FormeleStratigrafieLedenEnumType"><xs:restriction><xs:enumeration value="Br"><xs:annotation><xs:documentation>Formatie van Brussel</xs:documentation></xs:annotation></xs:enumeration><xs:enumeration value="P1"><xs:annotation><xs:documentation>Groep van Onder Paleozoïcum</xs:documentation></xs:annotation></xs:enumeration></xs:restriction></xs:simpleType>';
const FILTER_JSON=JSON.stringify({filter:[{identificatie:"1",ligging:{regime:"FREATISCH"}}],filtermeting:[{referentiepunt:[{datum:"2009-09-16",meetpunt:30.12,referentie:"BOVENKANT_VAN_DE_PEILBUIS"}],peilmetingOrWaarnemingOrOnderkantPeilbuis:[{datum:"2026-03-16",peilMtaw:25.45,diepteTovReferentiepunt:4.67},{datum:"2026-04-14",peilMtaw:25.43,diepteTovReferentiepunt:4.69}]}]});
const seen=[];
const fakeFetch=async(url,init)=>{
  const u=new URL(url);seen.push({url:u,init});
  assert.equal(init.redirect,"manual");assert.equal(init.headers.accept,"*/*");assert.ok(init.signal);
  if(u.hostname==="geo.api.vlaanderen.be"&&u.pathname==="/VRBG2025/wfs"){
    if(u.searchParams.get("typeNames")==="VRBG2025:Refgem"){
      const q=u.searchParams.get("cql_filter");
      const inside=/POINT\((?:173358(?:\.\d+)? 174387(?:\.\d+)?|173726(?:\.\d+)? 174699(?:\.\d+)?)\)/.test(q);
      return new Response(JSON.stringify({features:inside?[{properties:{NAAM:"Leuven",NISCODE:"24062"}}]:[]}),{status:200});
    }
    assert.equal(u.searchParams.get("typeNames"),"VRBG2025:RefgemG100");
    if(u.searchParams.get("cql_filter")!=="NAAM='Leuven'")return new Response(JSON.stringify({features:[]}),{status:200});
    return new Response(JSON.stringify({features:[{properties:{NAAM:"Leuven",NISCODE:"24062"},geometry:{type:"Polygon",coordinates:[[[169120.4,168239.8],[178264.9,168239.8],[178264.9,181580.5],[169120.4,181580.5],[169120.4,168239.8]]]}}]}),{status:200});
  }
  if(u.hostname==="geo.api.vlaanderen.be"){
    const q=u.searchParams.get("q");
    if(q==="Leuven")return new Response(JSON.stringify({LocationResult:[{Municipality:"Leuven",LocationType:"basisregisters_gemeente",Location:{X_Lambert72:173726,Y_Lambert72:174699}}]}),{status:200});
    if(q==="Brussel")return new Response(JSON.stringify({LocationResult:[{Municipality:"Brussel",FormattedAddress:"Brussel",LocationType:"basisregisters_gemeente",Location:{Lat_WGS84:50.855128,Lon_WGS84:4.375421,X_Lambert72:148820,Y_Lambert72:171634}}]}),{status:200});
    if(q==="Waterloo")return new Response(JSON.stringify({LocationResult:[{Municipality:"Sint-Truiden"}]}),{status:200});
    if(q==="Namur")return new Response(JSON.stringify({LocationResult:[{Municipality:"Elsene"}]}),{status:200});
    return new Response(JSON.stringify({LocationResult:/Leuven/.test(q)?[{Municipality:"Leuven",Housenumber:"1",FormattedAddress:"Grote Markt 1, 3000 Leuven",LocationType:"basisregisters_huisnummer",Location:{Lat_WGS84:50.879379,Lon_WGS84:4.700655,X_Lambert72:173358.14,Y_Lambert72:174387.29}}]:[]}),{status:200});
  }
  if(u.pathname==="/geoserver/wfs"){
    const t=u.searchParams.get("typeNames"),cql=u.searchParams.get("cql_filter");
    assert.ok(!/geom\b/.test(u.searchParams.get("propertyName")),"polygon geometry is never requested");
    let rows=LAYERS[t];if(!rows)return new Response("unknown layer",{status:400});
    const m=cql.match(/^(fiche|filterfiche|Proeffiche|gekoppeld_aan|gekoppeld_aan_link|Bodemlocatiefiche|Bodemtype)='([^']+)'$/);
    if(m)rows=m[1]==="Proeffiche"?(m[2].endsWith("2016-000001")?rows:[]):rows.filter(r=>r[m[1]]===m[2]);
    else if(/^gekoppeld_aan_link IN \(/.test(cql))rows=rows.filter(r=>cql.includes("'"+r.gekoppeld_aan_link+"'")&&cql.includes("'"+r.parameter+"'"));
    // Apply the aquifer filter to the fixture, including the full code and explicit prefixes.
    const aquiferFilters=[...cql.matchAll(/(aquifer_HCOVv2_vergunning|Aquifer_HCOVv2) LIKE '(A\d{2,4})%'/g)];
    if(aquiferFilters.length)rows=rows.filter(r=>aquiferFilters.some(([,field,prefix])=>String(r[field]??"").startsWith(prefix)));
    return new Response(fc(rows),{status:200});
  }
  if(u.pathname==="/geoserver/wms"){
    assert.equal(u.searchParams.get("request"),"GetFeatureInfo");assert.equal(u.searchParams.get("width"),"1");
    const p=PIXEL[u.searchParams.get("query_layers")];
    return new Response(JSON.stringify({type:"FeatureCollection",features:p?[{type:"Feature",properties:p}]:[]}),{status:200});
  }
  if(u.pathname.endsWith("HydrogeologischeStratigrafieDataCodes.xsd"))return new Response(XSD_HCOV,{status:200});
  if(u.pathname==="/xdov/proxy/export/json/sondering/2015-000003")return new Response(CPT_JSON,{status:200});
  const ex=u.pathname.match(/^\/xdov\/proxy\/export\/interpretatie\/(\d{4}-\d{6})$/);
  if(ex)return XML[ex[1]]?new Response(XML[ex[1]],{status:200}):new Response("",{status:404});
  if(u.pathname==="/xdov/proxy/export/json/filter/1978-006372")return new Response(FILTER_JSON,{status:200});
  if(u.pathname.endsWith("FormeleStratigrafieDataCodes.xsd"))return new Response(XSD_FORMAL,{status:200});
  return new Response("not found",{status:404});
};

// ---------- subsurface_at_location ----------
const loc=await subsurfaceAtLocation(makeDovClient({fetchImpl:fakeFetch}),{address:"Grote Markt 1, 3000 Leuven"});
assert.equal(loc.location.matched_address,"Grote Markt 1, 3000 Leuven");assert.equal(loc.location.x_lambert72,173358.14);
assert.equal(loc.at_point.tertiary_geology.formation,"Formatie van Brussel");assert.equal(loc.at_point.soil.texture,"Zand");
assert.deepEqual(loc.at_point.drinking_water_protection_zone,[]);
assert.equal(loc.nearby.boreholes.count,2);assert.equal(loc.nearby.boreholes.nearest[0].id,"boring/2016-000001");assert.equal(loc.nearby.boreholes.nearest[0].distance_m,10);
assert.equal(loc.nearby.boreholes.with_stratigraphy,2);assert.equal(loc.nearby.groundwater_wells.nearest[0].id,"filter/1978-006372");
// modelled column: one GetFeatureInfo per model, units top-down with depths below the model ground, absent and zero-thickness units dropped,
// G3D names from the generated table (KR_... is Cretaceous, not the Paleogene unit with the same short code), H3D names from the HCOV list
const mc=loc.modelled_column;
assert.deepEqual(mc.geology.map(u=>[u.from_m,u.to_m??null,u.unit]),[[0,3.9,"010103Q_GtDi_GtTi_GtOg"],[3.9,22.6,"0310PA_Br"],[22.6,54.1,"031603PA_KoOr"],[54.1,159.9,"0402KR_Ne_Do_Gu_Va_Be_Vg_Es_Ms"],[159.9,null,"10SI_11OR_12CM"]]);
assert.equal(mc.geology[1].name,"Formatie van Brussel");assert.equal(mc.geology[3].era,"Cretaceous");assert.match(mc.geology[3].name,/Nevele/);
assert.deepEqual(mc.hydrogeology.map(u=>[u.from_m,u.to_m??null,u.unit,u.name??null]),[[0,3.9,"A0152",null],[3.9,22.6,"A0620","Zand van Brussel"],[22.6,159.9,"A1103",null],[159.9,null,"A1340","Cambro-Siluur Massief van Brabant"]]);
assert.equal(mc.ground_level_m_taw,26.68);assert.equal(mc.max_depth_m,300);assert.equal(mc.deeper_units,undefined);
const shallow=(await subsurfaceAtLocation(makeDovClient({fetchImpl:fakeFetch}),{address:"Grote Markt 1, 3000 Leuven",max_depth_m:50})).modelled_column;
assert.deepEqual(shallow.geology.map(u=>u.unit),["010103Q_GtDi_GtTi_GtOg","0310PA_Br","031603PA_KoOr"]);
assert.deepEqual(shallow.deeper_units.geology,{units:2,deepest_from_m:159.9});
assert.equal(loc.groundwater_status_nearest.trend,"rising");assert.match(loc.groundwater_status_nearest.level_class,/very low/);
assert.match(loc.provenance.citation,/^Databank Ondergrond Vlaanderen – .*Boringen.* – geraadpleegd op \d\d\/\d\d\/\d{4}, op https:\/\/www\.dov\.vlaanderen\.be$/);
assert.match(loc.provenance.geocoding,/Digitaal Vlaanderen/);
const dw=seen.find(s=>s.url.searchParams.get("typeNames")==="dov-pub:Boringen").url.searchParams.get("cql_filter");
assert.equal(dw,"DWITHIN(geom,POINT(173358.14 174387.29),250,meters)");
// inputs are numbers only, clamped, and checked against Flanders before anything is requested
seen.length=0;
const r2=await subsurfaceAtLocation(makeDovClient({fetchImpl:fakeFetch}),{latitude:50.879379482656915,longitude:4.7006545962260091,radius_m:99999});
assert.equal(r2.radius_m,500);assert.equal(r2.location.y_lambert72,174387.29);
assert.ok(seen.some(s=>s.url.searchParams.get("typeNames")==="VRBG2025:Refgem"),"coordinates require real Flemish-boundary verification");
assert.ok(seen.every(s=>!s.url.pathname.includes("/geolocation/")),"coordinates never need address geocoding");
seen.length=0;
assert.match((await subsurfaceAtLocation(makeDovClient({fetchImpl:fakeFetch}),{latitude:50.6326,longitude:5.5797})).error,/outside the Flemish Region/);   // Liège
// PR #96 protected coordinate input but accidentally skipped the regional boundary for address inputs.
// 'Brussels' resolves to a genuine Belgian city in the shared geocoder, not a place in Flanders.
assert.match((await subsurfaceAtLocation(makeDovClient({fetchImpl:fakeFetch}),{address:"Brussels",radius_m:25})).error,/outside the Flemish Region/);
assert.match((await searchSubsurface(makeDovClient({fetchImpl:fakeFetch}),{record_type:"boreholes",address:"Brussel",radius_m:25})).error,/outside the Flemish Region/);
assert.equal((await _dov.verifyDovCoverage(makeDovClient({fetchImpl:fakeFetch}),{input:"address",x:173358.14,y:174387.29})),null,"valid Flemish building remains allowed");
seen.length=0; // the following malformed-coordinate cases must be rejected without any upstream calls
assert.match((await subsurfaceAtLocation(makeDovClient({fetchImpl:fakeFetch}),{latitude:48.85,longitude:2.35})).error,/outside Belgium/);
assert.match((await subsurfaceAtLocation(makeDovClient({fetchImpl:fakeFetch}),{x_lambert72:"1 1)) OR (1=1",y_lambert72:5})).error,/Give both x_lambert72 and y_lambert72 as valid coordinates/);
assert.equal(seen.length,0,"rejected inputs make no upstream request");
seen.length=0;
const brussels={latitude:50.8466,longitude:4.3528};
assert.match((await subsurfaceAtLocation(makeDovClient({fetchImpl:fakeFetch}),brussels)).error,/outside the Flemish Region/);
assert.match((await searchSubsurface(makeDovClient({fetchImpl:fakeFetch}),{record_type:"boreholes",...brussels,radius_m:200})).error,/outside the Flemish Region/);
assert.ok(seen.every(x=>!x.url.pathname.startsWith("/geoserver/")),"out-of-region points never reach DOV data layers");
seen.length=0;
assert.match((await subsurfaceAtLocation(makeDovClient({fetchImpl:fakeFetch}),{address:"Nergensstraat 9, 9999 Nergens"})).error,/Address not found/);

// ---------- get_subsurface_record ----------
const b=await getSubsurfaceRecord(makeDovClient({fetchImpl:fakeFetch}),{id:"https://www.dov.vlaanderen.be/data/boring/2016-000001"});
assert.equal(b.name,"B-near");
// of two formal stratigraphies the one that covers more depth (1993, 0-10 m) wins over the newer partial one (2004, 8-10 m)
assert.equal(b.interpretations[0].id,"interpretatie/1993-000011");assert.equal(b.interpretations[0].layers[0].lid1_meaning,"Formatie van Brussel");
assert.equal(b.interpretations[0].layers[1].lid1_meaning,undefined,"unknown codes stay raw");
assert.equal(b.interpretations[1].layers[0].description,"sable");
assert.deepEqual(b.other_interpretations.map(i=>i.id),["interpretatie/2004-000010"]);
assert.equal(b.depth_integrity.status,"no_discrepancy_in_returned_layers");
const inconsistent=boreholeDepthEvidence(10.4,[
  {id:"interpretatie/formal",type:"formal stratigraphy",layers:[{from_m:0,to_m:10.4}]},
  {id:"interpretatie/log",type:"lithological description",layers:[{from_m:0,to_m:10.4},{from_m:10.4,to_m:10.5}]}
]);
assert.equal(inconsistent.status,"discrepancy");
assert.equal(inconsistent.interpretations[0].status,"no_discrepancy_in_returned_layers");
assert.deepEqual(inconsistent.interpretations[1].issues,[{layer_index:2,status:"beyond_declared_depth",from_m:10.4,to_m:10.5,excess_m:0.1}]);
assert.match(recordFacts({kind:"borehole",id:"boring/example",depth_m:10.4,depth_integrity:inconsistent}).join(" "),/10\.5 m.*10\.4 m.*0\.1 m/);
assert.equal(boreholeDepthEvidence(null,[{layers:[{from_m:0,to_m:1}]}]).status,"not_fully_checked");
assert.equal(boreholeDepthEvidence(10,[{layers:[{from_m:0,to_m:10}],layers_omitted:1}]).status,"not_fully_checked");
assert.deepEqual(boreholeDepthEvidence(10,[{layers:[{from_m:3,to_m:2},{from_m:null,to_m:1}]}]).interpretations[0].issues.map(i=>i.status),["reversed_interval","missing_or_invalid_endpoint"]);
assert.equal(boreholeDepthEvidence(0.3,[{layers:[{from_m:0,to_m:0.1+0.2}]}]).status,"no_discrepancy_in_returned_layers");

const cpt=await getSubsurfaceRecord(makeDovClient({fetchImpl:fakeFetch}),{id:"sondering/2015-000003"});
assert.deepEqual(cpt.profile_per_metre.map(r=>[r.from_m,r.soil_behaviour.split(":")[0],r.fs_mean_kpa]),[[1,"sand",55],[2,"clay",27.5]]);
assert.equal(cpt.profile_per_metre[1].friction_ratio_pct,5);assert.match(cpt.note,/fs sleeve friction in kPa/);
const f=await getSubsurfaceRecord(makeDovClient({fetchImpl:fakeFetch}),{id:"filter/1978-006372"});
// groundwater quality: latest sample in full (grouped, detection limits marked), indicator trend over the samples in date order
const gq=f.groundwater_quality;
assert.equal(gq.latest_sample.id,"monster/2025-000002");assert.equal(gq.latest_sample.results.Anionen[0].value,14.384);
assert.equal(gq.latest_sample.results["Zware metalen"][0].below_detection_limit,true);
assert.deepEqual(gq.trends["Nitraat (NO3)"].values,[{date:"2021-08-13",value:16.744},{date:"2025-03-14",value:14.384}]);
const ws=seen.find(s=>s.url.searchParams.get("typeNames")==="gw_meetnetten:grondwatermonsters").url;
assert.equal(ws.searchParams.get("cql_filter"),"gekoppeld_aan='|filter:1978-006372|'");assert.equal(ws.searchParams.get("sortBy"),"bemonsteringsdatum DESC");
assert.equal(f.regime,"freatisch");assert.equal(f.water_levels.latest.level_m_taw,25.43);assert.equal(f.reference_point.height_m_taw,30.12);
assert.match((await getSubsurfaceRecord(makeDovClient({fetchImpl:fakeFetch}),{id:"boring/2000-999999"})).error,/No public DOV borehole/);
assert.match((await getSubsurfaceRecord(makeDovClient({fetchImpl:fakeFetch}),{id:"https://evil.example/x"})).error,/Pass an id/);

// HTTP 200 without a feature or export record is not evidence of existence.
const emptyExport=async url=>new Response(JSON.stringify(new URL(url).pathname.includes("/geoserver/wfs")?{type:"FeatureCollection",features:[]}:{}));
for(const [id,re] of [["filter/0000-000000",/No public DOV groundwater screen/],["sondering/0000-000000",/No public DOV cone penetration test/]]){
  assert.match((await getSubsurfaceRecord(makeDovClient({fetchImpl:emptyExport}),{id})).error,re);
  assert.match((await getSubsurfaceRecord(makeDovClient({fetchImpl:async()=>new Response("",{status:503})}),{id})).error,/could not verify/);
}
const metadataOnly=async url=>{
  const u=new URL(url),layer=u.searchParams.get("typeNames");
  return new Response(JSON.stringify(u.pathname.includes("/geoserver/wfs")?{type:"FeatureCollection",features:layer==="gw_meetnetten:grondwaterlocaties"?[{properties:{GW_ID:"known",filternummer:"1"}}]:[]} : {}));
};
const noLevels=await getSubsurfaceRecord(makeDovClient({fetchImpl:metadataOnly}),{id:"filter/1978-006372"});
assert.equal(noLevels.well,"known");assert.match(noLevels.key_facts[0],/no water-level measurements returned/);
const nitrateFacts=values=>recordFacts({id:"filter/test",kind:"groundwater screen",groundwater_quality:{trends:{"Nitraat (NO3)":{values}}}}).join(" ");
assert.match(nitrateFacts([{date:"2026-01-01",value:5,below_detection_limit:true}]),/Nitrate <5 mg\/l.*no quantified concentration/);
assert.match(nitrateFacts([{date:"2026-01-01",value:10},{date:"2026-02-01",value:100,below_detection_limit:true}]),/indeterminate.*highest quantified concentration 10 mg\/l/);
assert.match(nitrateFacts([{date:"2026-01-01",value:50}]),/at the 50 mg\/l standard/);

// ---------- upstream guards ----------
const c=makeDovClient({fetchImpl:fakeFetch});
assert.match((await c.get("https://evil.example/geoserver/wfs")).error,/not allowed/);
assert.match((await c.get("http://www.dov.vlaanderen.be/x")).error,/not allowed/);
assert.match((await c.get("https://user:pw@www.dov.vlaanderen.be/x")).error,/not allowed/);
const redirect=makeDovClient({fetchImpl:async()=>new Response(null,{status:302,headers:{location:"https://evil.example/"}})});
assert.match((await redirect.get("https://www.dov.vlaanderen.be/data/boring/1")).error,/HTTP 302/,"redirects are not followed");
const huge=makeDovClient({fetchImpl:async()=>new Response(new Uint8Array(3<<20),{status:200})});
assert.ok((await huge.get("https://www.dov.vlaanderen.be/x",{maxBytes:1<<20})).tooLarge,"bodies are cut at the byte cap");
const slow=makeDovClient({fetchImpl:async()=>{throw Object.assign(new Error("t"),{name:"TimeoutError"})}});
assert.match((await slow.get("https://www.dov.vlaanderen.be/x")).error,/did not answer/);
// A 200 response may fail after headers, including after a complete-looking
// JSON prefix. Never return that prefix as a successful source observation.
const brokenBody=name=>new Response(new ReadableStream({start(controller){controller.enqueue(new TextEncoder().encode('{"features":[]}'))},pull(controller){controller.error(Object.assign(new Error("broken stream"),{name}))}}),{status:200});
for(const name of ["TypeError","AbortError","TimeoutError"]){
  const client=makeDovClient({fetchImpl:async()=>brokenBody(name)});
  const result=await client.get("https://www.dov.vlaanderen.be/x");
  assert.equal(result.body_incomplete,true);assert.equal(result.transient,true);
  assert.equal(result.text,undefined);assert.equal(result.bytes,undefined);
  assert.equal(!!result.timeout,name!=="TypeError");
  const parsed=await _dov.getJson(client,"https://www.dov.vlaanderen.be/x");
  assert.equal(parsed.body_incomplete,true);assert.equal(parsed.json,undefined);
}
const mixedTransport=makeDovClient({fetchImpl:async url=>url.endsWith("/broken")?brokenBody("TypeError"):new Response('{"ok":true}')});
const [broken,successful]=await Promise.all([_dov.getJson(mixedTransport,"https://www.dov.vlaanderen.be/broken"),_dov.getJson(mixedTransport,"https://www.dov.vlaanderen.be/good")]);
assert.equal(broken.body_incomplete,true);assert.deepEqual(successful.json,{ok:true});
const splitBytes=()=>new Response(new ReadableStream({start(controller){controller.enqueue(Uint8Array.of(1,2));controller.enqueue(Uint8Array.of(3,4));controller.close()}}));
const bytesClient=makeDovClient({fetchImpl:async()=>splitBytes()});
assert.deepEqual((await bytesClient.get("https://www.dov.vlaanderen.be/x",{binary:true,maxBytes:4})).bytes,Uint8Array.of(1,2,3,4));
assert.equal((await bytesClient.get("https://www.dov.vlaanderen.be/x",{binary:true,maxBytes:3})).tooLarge,true);
const budget=makeDovClient({fetchImpl:fakeFetch});for(let i=0;i<20;i++)await budget.get("https://www.dov.vlaanderen.be/none");
assert.match((await budget.get("https://www.dov.vlaanderen.be/none")).error,/budget/);
const down=await subsurfaceAtLocation(makeDovClient({fetchImpl:async()=>new Response("",{status:503})}),{x_lambert72:173358,y_lambert72:174387});
assert.match(down.error,/boundary could not be checked/,"a failed coverage check must fail closed");

// ---------- through the MCP endpoint ----------
const env={ASSETS:{fetch:async()=>new Response("{}",{status:404})}};
const call=async(name,args,dov)=>{
  const r=await handleMcp(new Request("https://desk.example/mcp",{method:"POST",body:JSON.stringify({jsonrpc:"2.0",id:1,method:"tools/call",params:{name,arguments:args}})}),env,{dov});
  return(await r.json()).result;
};
const ok=await call("subsurface_at_location",{address:"Grote Markt 1, 3000 Leuven"},{fetchImpl:fakeFetch,rateLimit:async()=>true});
assert.equal(ok.isError,false);assert.equal(ok.structuredContent.nearby.boreholes.count,2);
assert.match((await call("get_subsurface_record",{id:"filter/1978-006372"},{fetchImpl:fakeFetch,rateLimit:async()=>false})).structuredContent.error,/Too many/);
assert.match((await call("get_subsurface_record",{id:"filter/1978-006372"},null)).structuredContent.error,/not available/);

// ---------- permits, soil profiles, key facts ----------
// Multiple regulatory entries with the same legal identifier are not known to be additive.
const permit=(id,v)=>({vergunning:"https://www.dov.vlaanderen.be/data/vergunning/"+id,installatie:"https://www.dov.vlaanderen.be/data/installatie/"+id,vergund_jaardebiet:v,aquifer_HCOVv2_vergunning:"A0100"});
const p1=permit("2023-071719",3203428),p2=permit("2023-071719",3203428);
const ambiguous=permitAggregate([p1,p2],2);
assert.equal(ambiguous.aggregation_complete,false);assert.equal(ambiguous.distinct_permit_ids,1);assert.equal(ambiguous.repeated_permit_ids,1);
assert.equal(ambiguous.licensed_m3_per_year,undefined);assert.match(ambiguous.aggregation_note,/additivity is unverified/);
assert.equal(permitAggregate([p1],2).aggregation_complete,false,"partial responses cannot support a full sum");
assert.equal(permitAggregate([permit("2023-071720",null)],1).aggregation_complete,false,"missing volume is not zero");
assert.equal(permitAggregate([{vergund_jaardebiet:50}],1).aggregation_complete,false,"identity is required");
assert.equal(permitAggregate([p1,permit("2023-071720",100)],2).licensed_m3_per_year,3203528);
const grouped=permitAggregate([{...p1,vlaremrubriek:"53.2.2",vergund_volume_per_projectdebiet:123},{...p2,vlaremrubriek:"53.11.1"}],2);
assert.equal(grouped.distinct_installation_ids,1);
assert.equal(grouped.repeated_installation_ids,1);
assert.deepEqual(grouped.repeated_permit_examples[0].headings,["53.11.1","53.2.2"]);
assert.deepEqual(grouped.repeated_permit_examples[0].annual_values_m3,[3203428]);
assert.equal(grouped.rows_with_project_volume,1);
assert.equal(grouped.licensed_m3_per_year,undefined);
const differentPermit={...permit("2023-071720",100),installatie:p1.installatie};
assert.equal(permitAggregate([p1,differentPermit],2).aggregation_complete,false);
assert.equal(permitAggregate([p1,differentPermit],2).repeated_installation_ids,1);
assert.equal(permitAggregate([{...p1,installatie:undefined}],1).aggregation_complete,false);
assert.equal(permitAggregate([{...p1,vergunning:"https://example.com/data/vergunning/2023-071719"}],1).rows_without_permit_identity,1);
assert.equal(permitAggregate([{...p1,installatie:p1.vergunning}],1).rows_without_installation_identity,1);
assert.equal(permitAggregate([{...p1,vergund_jaardebiet:0,vergund_volume_per_projectdebiet:123}],1).licensed_m3_per_year,0);
const view=_dov.permitView({...p1,id:1,vergund_volume_per_projectdebiet:123},null,true);
assert.equal(view.permit_id,"2023-071719");assert.equal(view.installation_id,"2023-071719");assert.equal(view.licensed_m3_per_project,123);
assert.equal(view.licensed_m3_per_year,3203428);
assert.equal(_dov.permitView({...p1,vergund_jaardebiet:-5},null).licensed_m3_per_year,undefined);

// Unstructured operator names are not a verified legal-person identity.
for(const p of [
  {exploitant_naam:"Example Person"},
  {exploitant_naam:"Example Person",exploitant_KBOnr:"0123456789"},
  {exploitant_naam:"Example CV – Example Person, met als adres Example Street 12, 9000 Gent"},
  {exploitant_naam:"EXAMPLE PERSON"},
  {exploitant_naam:"Gemeente Example – contact Example Person"},
  {exploitant_naam:"Example BV"}
]){
  assert.equal(operatorName(p),null);
  const output=JSON.stringify(_dov.permitView(p,10));
  assert.ok(!output.includes(p.exploitant_naam));
  assert.ok(!output.includes("Example Street"));
}
const L2=await subsurfaceAtLocation(makeDovClient({fetchImpl:fakeFetch}),{address:"Grote Markt 1, 3000 Leuven"});
const gp=L2.nearby.groundwater_permits;
assert.equal(gp.count,3);assert.equal(gp.radius_m,1000);assert.equal(gp.licensed_m3_per_year,2432500);
assert.deepEqual(gp.by_aquifer[0],{aquifer:"A0620: Zand van Brussel",permits:2,licensed_m3_per_year:2427500});
assert.equal(gp.nearest[0].operator,"not named (operator identity not independently verified)");assert.equal(gp.nearest[0].sector,"Fokken van varkens");
assert.ok(!JSON.stringify(L2).includes("Janssens"),"a private name never appears anywhere in the answer");
assert.equal(L2.nearby.soil_profiles.nearest[0].id,"bodemlocatie/1964-007478");
// the nearest pumping well's distance is in the key fact, not only in the nearby block
assert.ok(L2.key_facts.some(f=>new RegExp("^3 groundwater abstraction permit records within 1000 m; nearest "+gp.nearest[0].distance_m+" m away.*; licensed for 2\\.43 million m³ a year in total, mostly from A0620").test(f)),JSON.stringify(L2.key_facts));
assert.ok(L2.key_facts.some(f=>/^Modelled column \(3D model, not observed\): Lid van Dilsen/.test(f)));
assert.ok(L2.key_facts.includes("Not in a drinking-water protection zone."));
// soil profile: horizons in order with Munsell colour assembled, lab values matched to the horizon by depth, other profiles at the same
// point ignored, boilerplate descriptions dropped, the Belgian code decoded with the soil-map legend
const sp=await getSubsurfaceRecord(makeDovClient({fetchImpl:fakeFetch}),{id:"https://www.dov.vlaanderen.be/data/bodemlocatie/1964-007478"});
assert.deepEqual(sp.horizons.map(h=>[h.horizon,h.from_cm,h.to_cm]),[["A1",0,22],["B2h",22,42]]);
assert.equal(sp.horizons[0].munsell_colour,"10YR 3/1");assert.equal(sp.horizons[0].organic_carbon_pct,3.2);assert.equal(sp.horizons[0].description,undefined);
assert.equal(sp.horizons[1].ph_kcl,3.65);assert.equal(sp.horizons[1].description,"zwarte humusaanrijkingshorizont");
assert.deepEqual(sp.site,{groundwater_table_cm:90,drainage_class:"goed gedraineerd"});
assert.equal(sp.classification[0].texture,"Zand");assert.equal(sp.classification[1].code,"Albic Podzol");

// ---------- search_subsurface ----------
const S=(a)=>searchSubsurface(makeDovClient({fetchImpl:fakeFetch}),a);
seen.length=0;
const s1=await S({record_type:"groundwater_permits",municipality:"Leuven",aquifer:"A0620",min_annual_m3:1000});
assert.equal(s1.area.municipality,"Leuven");assert.equal(s1.area.nis_code,"24062");assert.equal(s1.summary.licensed_m3_per_year,2427500);
const sq=seen.find(s=>s.url.searchParams.get("typeNames")==="gw_vergunningen:huidige_verg"&&s.url.searchParams.get("sortBy")).url;
assert.equal(sq.searchParams.get("sortBy"),"vergund_jaardebiet DESC");
assert.equal(sq.searchParams.get("cql_filter"),"INTERSECTS(geom,MULTIPOLYGON(((169120 168240,178265 168240,178265 181581,169120 181581,169120 168240)))) AND vergund_jaardebiet>=1000 AND (aquifer_HCOVv2_vergunning LIKE 'A0620%') AND vergund_jaardebiet IS NOT NULL");
assert.ok(!JSON.stringify(s1).includes("Janssens"));
assert.equal(s1.count,2);assert.equal(s1.summary.distinct_installation_ids,2);assert.ok(s1.results.every(p=>p.permit_id&&p.installation_id));assert.equal(s1.filters.aquifer,"A0620");assert.equal(s1.filters.aquifer_match,"exact_code");
const unknownAquifer=await S({record_type:"groundwater_permits",aquifer:"A0000"});
assert.equal(unknownAquifer.count,0);assert.equal(unknownAquifer.filters.aquifer,"A0000");
const prefixAquifer=await S({record_type:"groundwater_permits",aquifer:"A06"});
assert.equal(prefixAquifer.count,2);assert.equal(prefixAquifer.filters.aquifer_match,"code_prefix");
const s2=await S({record_type:"groundwater_wells",address:"Grote Markt 1, 3000 Leuven",aquifer:"Brussel",with_quality_data:true});
assert.equal(s2.sort,"nearest");assert.equal(s2.results[0].id,"filter/1978-006372");assert.equal(s2.results[0].distance_m,42);assert.equal(s2.filters.aquifer,"A0620");
for(const [bad,re] of [[{record_type:"rocks"},/record_type must be/],[{record_type:"boreholes",date_from:"2020') OR (1=1"},/date_from must be/],[{record_type:"boreholes",purpose:"mining"},/purpose must be/],
  [{record_type:"cpts",aquifer:"A0620"},/aquifer applies/],[{record_type:"boreholes",sort:"nearest"},/needs an address/],[{record_type:"boreholes",municipality:"Leuven",address:"x"},/either a municipality/],
  [{record_type:"boreholes",municipality:"Atlantis"},/not found/],
  [{record_type:"boreholes",municipality:"Waterloo"},/could not be verified/],
  [{record_type:"boreholes",municipality:"Namur"},/could not be verified/],
  [{record_type:"groundwater_permits",sort:"deepest_first"},/sort for groundwater_permits/]])
  assert.match((await S(bad)).error,re,JSON.stringify(bad));

// OGC numberMatched is not numberReturned. Unknown/invalid totals may not
// become zero, page length, or a full permit-volume sum.
{
  const features=[{},{}];
  for(const meta of [{numberMatched:"unknown"},{numberMatched:null,totalFeatures:2},{numberMatched:-1},{numberMatched:""},{numberMatched:1},{numberMatched:2,totalFeatures:3},{numberMatched:2,numberReturned:1},{numberMatched:2.5},{}, {numberMatched:true}]){
    assert.deepEqual(wfsCountEvidence({features,...meta}),{matched:null,returned:2,complete:false},JSON.stringify(meta));
  }
  assert.deepEqual(wfsCountEvidence({features,totalFeatures:2}),{matched:2,returned:2,complete:true});
  assert.deepEqual(wfsCountEvidence({features,numberMatched:"4",numberReturned:2}),{matched:4,returned:2,complete:false});
  assert.deepEqual(wfsCountEvidence({features:[],numberMatched:0}),{matched:0,returned:0,complete:true});
  assert.equal(permitAggregate([p1],null).aggregation_complete,false);
  assert.match(permitAggregate([p1],null).aggregation_note,/unknown/);
  for(const v of [null,undefined,"",false,"bad"])assert.equal(recordDistance({X_mL72:v,Y_mL72:174387},173358,174387),null);
  assert.equal(recordDistance({X_mL72:"173368,0",Y_mL72:"174387"},173358,174387),10);
}
// Simulate the real Ghent failure shape: a truncated outer page omits the
// actual nearest records. The inner circle is complete and retains filters.
{
  const rows=[{...LAYERS["dov-pub:Boringen"][0],X_mL72:173658,Y_mL72:174387,diepte_tot_m:170},
    {...LAYERS["dov-pub:Boringen"][1],X_mL72:173368,Y_mL72:174387,diepte_tot_m:120}];
  const innerCalls=[];
  const fetchFor=({mode="complete",invalid=false,empty=false}={})=>async(url,init)=>{
    const u=new URL(url),layer=u.searchParams.get("typeNames");
    if(layer!=="dov-pub:Boringen")return fakeFetch(url,init);
    const cql=u.searchParams.get("cql_filter"),m=cql.match(/,(\d+),meters\)/),radius=Number(m?.[1]??1000);
    assert.match(cql,/diepte_tot_m>=100/);
    innerCalls.push(radius);
    const page=empty?[]:radius===1000?[rows[0]]:invalid?[{...rows[1],X_mL72:null}]:[...rows].reverse();
    const meta=mode==="unknown"?{numberMatched:"unknown"}:mode==="partial"?{numberMatched:100}:radius===1000?{numberMatched:4401}:{numberMatched:page.length};
    return new Response(JSON.stringify({...JSON.parse(fc(page)),...meta,numberReturned:page.length}));
  };
  const args={record_type:"boreholes",x_lambert72:173358,y_lambert72:174387,radius_m:1000,limit:1,min_depth_m:100};
  const verified=await searchSubsurface(makeDovClient({fetchImpl:fetchFor()}),args);
  assert.equal(verified.count,4401);
  assert.equal(verified.all_matching_records_retrieved,false);
  assert.equal(verified.nearest_verified,true);
  assert.equal(verified.results[0].distance_m,10);
  assert.equal(verified.results[0].id,"boring/2016-000001");
  assert.deepEqual(innerCalls,[1000,301]);
  assert.equal(verified.ranking_radius_m,301);
  const unknown=await searchSubsurface(makeDovClient({fetchImpl:fetchFor({mode:"unknown"})}),args);
  assert.equal(unknown.count,null);
  assert.equal(unknown.count_known,false);
  assert.equal(unknown.count_lower_bound,1);
  assert.equal(unknown.nearest_verified,false);
  assert.match(unknown.key_facts.join(" "),/Total matching count is unknown/);
  const invalid=await searchSubsurface(makeDovClient({fetchImpl:fetchFor({invalid:true})}),args);
  assert.equal(invalid.nearest_verified,false);
  assert.equal(invalid.results[0].distance_m,300);
  const partial=await searchSubsurface(makeDovClient({fetchImpl:fetchFor({mode:"partial"})}),args);
  assert.equal(partial.nearest_verified,false);
  assert.ok(partial.refinement_attempts<=3);
  const empty=await searchSubsurface(makeDovClient({fetchImpl:fetchFor({mode:"unknown",empty:true})}),args);
  assert.equal(empty.count,null);
  assert.equal(empty.count_lower_bound,0);
  assert.equal(empty.nearest_verified,false);
  const permitUnknown=await searchSubsurface(makeDovClient({fetchImpl:async(url,init)=>{
    if(new URL(url).searchParams.get("typeNames")!=="gw_vergunningen:huidige_verg")return fakeFetch(url,init);
    return new Response(JSON.stringify({...JSON.parse(fc(LAYERS["gw_vergunningen:huidige_verg"])),numberMatched:"unknown"}));
  }}),{record_type:"groundwater_permits",limit:3});
  assert.equal(permitUnknown.count,null);
  assert.equal(permitUnknown.summary.aggregation_complete,false);
  assert.equal(permitUnknown.summary.licensed_m3_per_year,undefined);
}
// No false "no boreholes", "nearest" or "not protected" from missing metadata.
{
  const result=await subsurfaceAtLocation(makeDovClient({fetchImpl:async(url,init)=>{
    const u=new URL(url),layer=u.searchParams.get("typeNames");
    if(layer==="dov-pub:Boringen"||layer==="gw_bescherming:beschermingszones")return new Response(JSON.stringify({...JSON.parse(fc([])),numberMatched:"unknown"}));
    return fakeFetch(url,init);
  }}),{x_lambert72:173358,y_lambert72:174387});
  assert.equal(result.nearby.boreholes.count,null);
  assert.equal(result.nearby.boreholes.nearest_verified,false);
  assert.ok(!result.key_facts.some(f=>/^No borehole|^Not in a drinking/.test(f)));
  assert.match(result.at_point.drinking_water_protection_zone.error,/complete coverage/);
  assert.match(keyFacts({radius_m:500,nearby:{boreholes:{count:5,count_known:true,nearest_verified:false,nearest:[{distance_m:283}]}}}).join(" "),/closest retrieved 283/);
}

console.log(JSON.stringify({ok:true,dov:"coordinates/ids/xml/levels/location/records/permits/soil/search/guards/mcp"}));
