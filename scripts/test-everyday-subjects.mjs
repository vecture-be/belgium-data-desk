// Everyday subjects in three languages, look-alike words kept apart, and the contact an OpenDataSoft portal states.
import assert from "node:assert/strict";
import fs from "node:fs";
import { authoritiesFor, officialElsewhere } from "../public/dataset-authority-v1.mjs";
import { reviewedConceptKeys, reviewedSearchQuery } from "../public/dataset-synonyms-v1.mjs";
import { makeReader, normalizeSearchIntent, searchDatasets, tokenize } from "../mcp-server.mjs";
import { odsContact } from "./harvest-fetch.mjs";
import airTool from "../tools/air-quality.mjs";

for(const [q,t] of [["windmolens","windturbineconcept"],["éoliennes Wallonie","windturbineconcept wallonie"],["livestock","livestockconcept"],["levensverwachting","lifeexpectancyconcept"],["aires de jeux Namur","playgroundconcept namur"],["luchtfoto","aerialphotoconcept"],["luchtfoto's Gent","aerialphotoconcept gent"],["buitenlandse handel","foreigntradeconcept"],["parks","publicparkconcept"],["warmtepompen","heatpumpconcept"],["zelfdoding","suicideconcept"],["marchés","marketplaceconcept"],["éclairage public Liège","streetlightingconcept liege"]])assert.equal(reviewedSearchQuery(q),t,q);
// other subjects that share a word
for(const q of ["national parks","parcs d'activité","train stations","hospital beds","ziekenhuisbedden","Museumstraat","wind forecast","marchés publics","disability benefits","Port of Antwerp-Bruges","dogger bank"])assert.equal(reviewedSearchQuery(q),q);
assert.deepEqual(reviewedConceptKeys({title:"Stationnements vélo en Wallonie"}),[]);assert.ok(reviewedConceptKeys({title:"Veestapel in Vlaanderen"}).includes("~livestockconcept"));
const need=q=>authoritiesFor(tokenize(normalizeSearchIntent(q),{cap:10}))[0]?.need;
assert.notEqual(need("luchthaven Zaventem"),"air quality measurements");assert.equal(need("luchtkwaliteit"),"air quality measurements");assert.equal(need("lucht"),"air quality measurements");
assert.equal(need("gemeentegrenzen"),"municipality codes and boundaries");assert.equal(need("gemeentefusies"),"municipality codes and boundaries");
assert.notEqual(need("prison population"),"population counts");assert.equal(need("population Gent"),"population counts");assert.equal(need("treinvertragingen"),"train punctuality");
assert.equal(need("émissions de gaz à effet de serre"),"greenhouse gas emissions");assert.equal(need("number of companies"),"annual VAT enterprise statistics");assert.match(need("company register"),/enterprise register/);
for(const q of ["consumentenprijzen","prix à la consommation","indice des prix à la consommation","consumer prices","consumer price index","inflatie"])assert.equal(need(q),"consumer prices and inflation",q);
for(const q of ["consommation d'électricité","Harmonised Index of Consumer Prices (HICP)","energy consumption"])assert.notEqual(normalizeSearchIntent(q),"cpi",q);
const air=(airTool.routing||airTool.tool?.routing).words;for(const w of ["lucht","luchtkwaliteit","luchtverontreiniging","air","pm25"])assert.ok(air.test(w),w);for(const w of ["luchthaven","luchtfoto","airport","aires","airbnb"])assert.ok(!air.test(w),w);
// contacts: the dcat block, a contact page, never the supplier or a private mailbox
assert.deepEqual(odsContact({dcat:{contact_email:"walstat@iweps.be",contact_name:"X"}},{publisher:"IWEPS WalStat"}),{contactName:"IWEPS WalStat",contactEmail:"walstat@iweps.be",contactUrl:""});
assert.equal(odsContact({dcat:{contact_email:"https://opendata.brussels.be/pages/contact"}}).contactUrl,"https://opendata.brussels.be/pages/contact");
for(const e of ["data@huwise.com","x@gmail.com","not an address",null])assert.equal(odsContact({dcat:{contact_email:e}}).contactEmail,"");
// in the built index: the first result is about the subject
const PUB=new URL("../public",import.meta.url),M=new URL("../public/mcp/manifest.json",import.meta.url);
if(fs.existsSync(M)&&JSON.parse(fs.readFileSync(M,"utf8")).records>1000){
  const env={ASSETS:{fetch:async r=>{const f=new URL(PUB.href+decodeURIComponent(new URL(r.url||r).pathname));return fs.existsSync(f)?new Response(fs.readFileSync(f)):new Response("",{status:404})}}};
  for(const [q,re] of [["windmolens",/^windturbines|aangevraagde windturbines/],["speelpleinen",/speelplein/],["straatnamen",/straatnamen/],["livestock",/veestapel/],["levensverwachting",/life expectancy|esperance de vie/],["museums",/^musees/],["hospitals",/hopitaux generaux/],["playgrounds",/speel|jeux/],["luchtfoto",/ortho|luchtfoto|aerial/],["gemeentegrenzen",/refnis/],["foreign trade",/buitenlandse handel/],["vacatures",/vacatur|job vacancy|offres d.emploi/],["burgemeesters",/bourgmestre/],["zendmasten",/zendant|antennes/],["street names",/straatnamen|noms? de rue/],["parks",/parken|parcs/],["rusthuizen",/maisons de repos/],["zwembaden",/piscines/],["begraafplaatsen",/cimetiere/],["openbare verlichting",/luminaires/],["warmtepompen",/energieatlas|warmtepomp/],["melkproductie",/milk/],["reizigers per station",/voyageurs/],["staatsschuld",/public debt/],["voornamen",/first names/],["honden",/chiens|dog/],["griep",/influenza/],["containerparken",/recypar/],["richest municipalities",/income/],["number of companies",/vat-registered/],["how many companies in Belgium",/vat-registered/],["aantal bedrijven per gemeente",/vat-registered/]]){
    const r=await searchDatasets(makeReader(env,"https://x.example"),{query:q}),t=(r.results[0]?.title||"").normalize("NFKD").replace(/[\u0300-\u036f]/g,"").toLowerCase();assert.match(t,re,q+" -> "+t);assert.notEqual(r.related_tool?.name,"air_quality",q);
  }
}
// words that led to look-alikes: "real time" to balancing prices, "oppervlakte" to surface water, a university's name to its insect collection
for(const [q,want] of [["STIB real time",/^STIB-MIVB/],["bus stops de lijn",/^De Lijn stops/],["bushaltes De Lijn",/^De Lijn stops/],["university students",/^students in higher/],["leerlingen",/^pupils/],["sociale woningen",/^social housing in Wallonia/],
  ["car registrations 2026",/^recent vehicle registrations/],["landbouw oppervlakte",/^agricultural parcels/],["favv inspecties",/^food businesses/],["restaurant inspections",/^food businesses/]])assert.match(need(q)||"",want,q);
for(const [q,no] of [["nitraat oppervlaktewater landbouw",/^agricultural parcels/],["car registrations 1977",/^recent vehicle/],["second hand car registrations",/^recent vehicle/],["bushaltes de lijn Gent",/^De Lijn stops/],["STIB punctuality",/^STIB-MIVB/],["Ukrainian students",/^students in higher/],["social security",/^social housing/]])assert.doesNotMatch(need(q)||"",no,q);
const elsewhere=q=>officialElsewhere(tokenize(q,{cap:200}))?.need;
for(const q of ["glasvezel","internet speed","broadband coverage","fibre optique"])assert.equal(elsewhere(q),"fixed broadband and fibre coverage",q);
for(const q of ["mobile internet coverage","wind speed","coverage"])assert.equal(elsewhere(q),undefined,q);
assert.equal(elsewhere("landbouw oppervlakte"),"farm area, crops and livestock");assert.equal(elsewhere("organic farm area"),undefined);
console.log("everyday subject tests passed");
