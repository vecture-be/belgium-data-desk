// The restaurant question of 28 December 2026: Namur or Liège, by bankruptcies, competition, inspections and rents. Each check failed before.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { bankruptcyRoute, eatingPlacesRoute, inspectionQuestion, businessRentQuestion } from "../business-question.mjs";
import { belgianStatistics } from "../statbel.mjs";
import bankruptcies from "../tools/bankruptcy-statistics.mjs";
import { authoritiesFor } from "../public/dataset-authority-v1.mjs";
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"..");
const assets={json:async p=>{try{return JSON.parse(fs.readFileSync(path.join(root,"public",p),"utf8"))}catch{return null}}};

// sector, place and year reach the tool; two towns give two calls; a rate, a procedure or two sectors stay a search
const b=async q=>{const r=await bankruptcyRoute(q,assets);return r&&[r.geography_level,r.area,r.nace_section,r.same_question_for?.map(x=>x.area)]};
assert.deepEqual(await b("faillites horeca Liège Namur"),["municipality","62063","I",["92094"]]);
assert.deepEqual(await b("faillissementen horeca Gent"),["municipality","44021","I",undefined]);
assert.deepEqual(await b("faillissementen bouw"),["country",undefined,"F",undefined]);
let r=await bankruptcyRoute("Combien de restaurants ont fait faillite à Liège en 2024 ?",assets);
assert.deepEqual([r.month_from,r.month_to,r.nace_section],["2024-01","2024-12","I"]);assert.match(r.why,/restaurants are not separate/);
for(const q of ["taux de faillite horeca Liège","faillissementen","faillites bouw horeca","rechtbank faillissement Gent","faillites Liège 2023 2024","bankruptcies Gent October 2026 per inhabitant","bankruptcies Gent 2025 excluding horeca","faillites horeca hors Liège","restaurants Liège"])assert.equal(await b(q),null,q);
// every selection the route gives is accepted by the tool
for(const q of ["faillites horeca Liège Namur","faillissementen bouw","bankruptcies in Flanders retail"]){const {geography_level,area,nace_section,month_from,month_to}=await bankruptcyRoute(q,assets);
  const out=await bankruptcies.run(null,JSON.parse(JSON.stringify({geography_level,area,nace_section,month_from,month_to})),{assets});assert.equal(out.error,undefined,q);assert.ok(out.rows.length,q)}

// a month without a figure no longer costs the yearly total, and the gap is named
r=await bankruptcies.run(null,{geography_level:"municipality",area:"92094",nace_section:"I",month_from:"2025-11",month_to:"2026-10"},{assets});
const total=r.rows.reduce((n,x)=>n+x.bankruptcies,0);assert.deepEqual(r.missing_months,["2026-08"]);
assert.ok(r.key_facts.some(f=>f.startsWith("Twelve months to 2026-10: "+total+" bankruptcies in the 11 months with a published figure (none for 2026-08")),r.key_facts.join("\n"));
assert.match(r.key_facts[0],/: 1 bankruptcy and 3 associated job losses/);

// restaurants per municipality
const e=async q=>(await eatingPlacesRoute(q,assets));
assert.deepEqual((await e("how many restaurants in Gent")).places,["gent"]);assert.equal((await e("nombre de restaurants par commune")).places,undefined);
for(const q of ["restaurants Namur","nombre d'inspections restaurants Liège","number of restaurant workers","number of restaurants 2015","aantal faillissementen restaurants"])assert.equal(await e(q),null,q);
const t=JSON.parse(fs.readFileSync(path.join(root,"public/statbel/eating-places-v1.json"),"utf8"));
assert.equal(Object.keys(t.counts).length,565);assert.equal(Object.values(t.counts).reduce((n,c)=>n+c[0],0),t.meta.placed);assert.ok(t.meta.not_placed/t.meta.registered<.01);
for(const [k,c] of Object.entries(t.counts))assert.ok(c[0]>=Math.max(c[1],c[2],c[3])&&c[0]<=c[1]+c[2]+c[3],k);
const ask=a=>belgianStatistics({get:async()=>({error:"offline"})},a,{assets});
r=await ask({places:["Namur","Liège"]});assert.equal(r.places[1].eating_places.places_serving_meals,t.counts["62063"][0]);assert.match(r.key_facts[1],/registered with the food agency on 20\d\d-\d\d-\d\d \([\d.]+ per 1,000 inhabitants\)/);assert.ok(r.definitions.eating_places);
for(const a of [{places:["Namur"],topic:"income"},{places:["Namur"],topic:"population"},{places:["Namur"],year:2020},{places:["Wallonie"]}]){r=await ask(a);assert.equal(r.places[0].eating_places,undefined);assert.equal(r.definitions.eating_places,undefined)}

// the lists of the food agency, also with a place or "results"
for(const q of ["inspections AFSCA restaurants Liège","résultats des contrôles AFSCA","voedselcontroles FAVV resultaten","food safety inspection results restaurants","FAVV inspecties"])assert.equal(await inspectionQuestion(q,assets),true,q);
for(const q of ["AFSCA","FAVV controles muggen","contrôles qualité de l'air Liège","food safety inspections"])assert.equal(await inspectionQuestion(q,assets),false,q);

// rents of homes are not offered for shops
for(const q of ["loyers commerciaux","huurprijzen winkelpanden","office rent Brussels"]){assert.ok(businessRentQuestion(q),q);assert.notEqual(authoritiesFor(q.toLowerCase().split(" "))[0]?.need,"rents per municipality",q)}
for(const q of ["loyers Liège","huurprijzen Gent","winkels Gent"])assert.equal(businessRentQuestion(q),false,q);
console.log("business questions ok");
