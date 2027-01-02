// Everyday questions for one figure in three languages, and the many near misses that must stay a search for datasets.
import assert from "node:assert/strict";
import fs from "node:fs";
import { figureRoute, readFigureQuestion } from "../figure-intent.mjs";
import { searchDatasets } from "../mcp-server.mjs";

const PUB=new URL("../public",import.meta.url),reader={json:async p=>{const f=new URL(PUB.href+p);return fs.existsSync(f)?JSON.parse(fs.readFileSync(f,"utf8")):null}};
const route=async q=>{const r=await figureRoute(q,reader);return r?[r.topic||r.type||r.market||"all",r.verified_place.nis_code,r.year??r.income_year??null].join(" "):null};
const YES={
  "average income Leuven":"income 24062 ","gemiddeld inkomen in Gent":"income 44021 ","Revenu moyen à Liège":"income 62063 ","revenu par habitant Charleroi 2022":"income 52011 2022","income per capita Belgium":"income 01000 ",
  "huizenprijs mediaan Gent":"house 44021 ","huizenprijzen Gent 2023":"house 44021 2023","prijs van een huis in Mechelen":"house 12025 ","Wat kost een appartement in Oostende?":"apartment 35013 ","how much is a house in Ghent":"house 44021 ","what does an apartment cost in Ostend":"apartment 35013 ",
  "prix d'une maison à Namur":"house 92094 ","combien coûte un appartement à Ixelles ?":"apartment 21009 ","prix immobilier Wavre":"all 25112 ","woningprijzen Hasselt":"all 71072 ","Gent huizenprijzen":"house 44021 ",
  "how many people live in Bruges":"population 31005 ","hoeveel inwoners heeft Aalst?":"population 41002 ","combien d'habitants à Mons":"population 53053 ","nombre d'habitants de La Louvière":"population 58001 ","bevolking De Haan":"population 35029 ","inwoners Braine-l'Alleud":"population 25014 ",
  "rent prices Ghent":"rent 44021 ","huurprijzen Leuven":"rent 24062 ","loyer Liège":"rent 62063 ","chômage Bruxelles":"labour 04000 ","taux d'emploi en Wallonie":"labour 03000 "
};
for(const [q,want] of Object.entries(YES)){assert.equal(await route(q),want,q)}
// another measure, a qualifier, a comparison, a table request, no place, or a place these figures do not cover
for(const q of ["median income Leuven","mediaan inkomen Gent","average house price Antwerp","gemiddelde huizenprijs Gent","prix moyen appartement Namur","salary Ghent","gross income Leuven","household income Leuven","income tax Ghent","revenu cadastral Namur","house price index Ghent","house prices by municipality","huizenprijzen per gemeente","average rent Ghent","loyer moyen Liège","rent index Ghent","loyer d'un appartement à Liège","huurprijs appartement Gent",
  "house prices","population","bevolking","population density Leuven","population by age Ghent","bevolking Gent 65 plus","population Gent and Antwerp","inwoners Gent en Brugge","population Ghent 2019 2024","projection population Bruxelles","unemployment Ghent","chômage Liège","youth unemployment Flanders","unemployment Belgium 2015","unemployment benefits Flanders",
  "house prices Paris","income Atlantis","housing permits Ghent","prix du pain Namur","prijs elektriciteit huis Gent","school population Ghent","population des oiseaux Wallonie","",null,"population "+"x ".repeat(90)])assert.equal(await route(q),null,String(q));
assert.deepEqual(readFigureQuestion("population of De Haan").places,["of de haan","de haan","haan"]);
// in the search: arguments are filled in for an everyday question, never when filters or a settled selection say otherwise
if(fs.existsSync(new URL("../public/mcp/manifest.json",import.meta.url))&&JSON.parse(fs.readFileSync(new URL("../public/mcp/manifest.json",import.meta.url),"utf8")).records>1000){
  const { makeReader }=await import("../mcp-server.mjs"),env={ASSETS:{fetch:async r=>{const f=new URL(PUB.href+decodeURIComponent(new URL(r.url||r).pathname));return fs.existsSync(f)?new Response(fs.readFileSync(f)):new Response("",{status:404})}}},s=a=>searchDatasets(makeReader(env,"https://x.example"),a);   // one reader per search, as in production: each has a limited number of reads
  const a=await s({query:"huizenprijzen Gent"});assert.equal(a.related_tool.name,"real_estate_prices");assert.deepEqual(a.related_tool.places,["gent"]);assert.ok(a.results.length);
  // the dataset behind the figure comes first, once, within the limit
  for(const [query,title] of [["huizenprijzen Hasselt",/^Real estate sales/],["prix maison Namur",/^Real estate sales/],["average income Leuven",/^Fiscal statistics on income/i],["gemiddeld inkomen Gent",/^Fiscal statistics on income/i]]){
    const r=await s({query,limit:5});assert.match(r.results[0].title,title,query);assert.equal(r.results[0].matches_only,undefined);assert.equal(r.results.filter(x=>x.id===r.results[0].id).length,1);assert.notEqual(r.match_status,"partial_matches_only");assert.equal(r.results.length,5);
  }
  // belgian_statistics has income from 2005: an earlier year goes to the archive table, with its figure where one is released
  for(const [query,fact] of [["average income in Ghent in 1969",/158,700/],["gemiddeld inkomen Gent 1985",/625,300/],["income per inhabitant Leuven 1969",null]]){const r=await s({query,limit:5});assert.equal(r.related_tool.name,"historical_statistics",query);assert.equal(r.related_tool.dataset,"taxable_income");if(fact)assert.match(r.digitized_answer.key_facts[0],fact)}
  for(const query of ["average income in Ghent in 2020","average income Ghent 2005"])assert.equal((await s({query,limit:5})).related_tool.name,"belgian_statistics",query);
  assert.notEqual((await s({query:"soil map Hasselt"})).results[0].id,"national:NodeID1675");
  assert.equal((await s({query:"huizenprijzen Gent",language:"nl"})).related_tool?.places,undefined);
  assert.equal((await s({query:"median house price Ghent"})).related_tool.year,2025);
}
console.log("figure question tests passed");
