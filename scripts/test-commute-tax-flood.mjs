// The house-hunting question of 28 December 2026: commute, municipal tax and flood risk of a town. Each check failed before.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { dayOff } from "../trains.mjs";
import { taxRoute } from "../tax-question.mjs";
import { belgianStatistics } from "../statbel.mjs";
import { subjectWords, tokenize } from "../mcp-server.mjs";
import { authoritiesFor } from "../public/dataset-authority-v1.mjs";

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"..");
const assets={json:async p=>{try{return JSON.parse(fs.readFileSync(path.join(root,"public",p),"utf8"))}catch{return null}}};

// weekends and all ten legal holidays, with the movable ones of two years
for(const d of ["2026-12-27","2026-12-26"])assert.equal(dayOff(d),"weekend",d);
for(const d of ["2026-01-01","2026-04-06","2026-05-01","2026-05-14","2026-05-25","2026-07-21","2026-11-11","2026-12-25","2027-03-29","2027-05-06","2027-05-17"])assert.equal(dayOff(d),"public holiday",d);
for(const d of ["2026-12-28","2026-04-07","2026-05-15","2027-01-04"])assert.equal(dayOff(d),null,d);

// tax questions with one or several towns; other municipal taxes stay a search
const places=async q=>(await taxRoute(q,assets))?.places??null;
assert.deepEqual(await places("Which municipality has the lowest municipal tax, Aalst or Geraardsbergen?"),["aalst","geraardsbergen"]);
assert.deepEqual(await places("aanvullende personenbelasting en opcentiemen per gemeente Aalst Denderleeuw Geraardsbergen"),["aalst","denderleeuw","geraardsbergen"]);
assert.deepEqual(await places("taxe communale à Namur"),["namur"]);
assert.deepEqual(await places("opcentiemen De Haan"),["de haan"]);
for(const q of ["tourist tax Brugge","opcentiemen Gent 2015","municipal tax","weather Aalst","municipal waste tax Gent"])assert.equal(await places(q),null,q);

// the rates: ABB for Flanders, FPS Finance elsewhere, and none with a population-only answer
const ask=a=>belgianStatistics({get:async()=>({error:"offline"})},a,{assets});
let r=await ask({places:["Aalst","Schaarbeek"],topic:"income"});
const t=JSON.parse(fs.readFileSync(path.join(root,"public/statbel/municipal-tax-v1.json"),"utf8"));
assert.equal(r.places[0].municipal_tax.income_tax_surcharge_pct,t.rates["41002"][1]);
assert.equal(r.places[0].municipal_tax.property_tax_surcharge_opcentiemen,t.rates["41002"][3]);
assert.match(r.key_facts[0],/municipal surcharge on income tax [\d.]+ %, municipal surcharge on property tax [\d,.]+ opcentiemen \(assessment year 20\d\d/);
assert.equal(r.places[1].municipal_tax.property_tax_surcharge_opcentiemen,undefined);assert.match(r.places[1].municipal_tax.source.publisher,/FPS Finance/);
assert.ok(r.definitions.municipal_tax);
r=await ask({places:["Aalst"],topic:"population"});assert.equal(r.places[0].municipal_tax,undefined);assert.doesNotMatch(r.key_facts.join(" "),/surcharge/);
r=await ask({places:["Flanders"]});assert.equal(r.places[0].municipal_tax,undefined);assert.equal(r.definitions.municipal_tax,undefined);
assert.equal(Object.keys(t.rates).filter(k=>t.rates[k].length>2).length,285);

// a long question is searched by its subject, and places come after it
assert.deepEqual(subjectWords(tokenize("Which municipality has the lowest municipal tax, Aalst or Geraardsbergen?"),new Set(["aalst","geraardsbergen"])),["municipality","municipal","tax","aalst","geraardsbergen"]);
assert.deepEqual(subjectWords(["how","many","trains"]),["how","many","trains"]);
for(const q of [["opcentiemen","gent"],["municipal","tax"],["taxe","communale"]])assert.equal(authoritiesFor(q)[0]?.need,"municipal tax rates",q.join(" "));
assert.notEqual(authoritiesFor(["waste","tax","municipal"])[0]?.need,"municipal tax rates");
console.log("commute, tax and flood questions ok");
