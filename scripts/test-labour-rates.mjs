// Employment and unemployment rate searches: the survey source first, Dutch compounds understood, and a dataset whose columns contradict its title flagged.
import assert from "node:assert/strict";
import fs from "node:fs";
import { authoritiesFor } from "../public/dataset-authority-v1.mjs";
import { contentMismatch } from "../public/content-mismatch-v1.mjs";
import { trustChecks, trustVerdict } from "../public/dataset-trust-v1.mjs";
import { getDataset, makeReader, normalizeSearchIntent, searchDatasets, tokenize } from "../mcp-server.mjs";

const first=q=>authoritiesFor(tokenize(normalizeSearchIntent(q),{cap:10}))[0],E="national:NodeID5720",U="national:NodeID5759",BAD="harvest:open-data-wallonie-bruxelles:235301";
const RATES={"taux d'emploi":E,"taux d'emploi Wallonie":E,"taux d'emploi en Belgique":E,"employment rate Flanders":E,"werkzaamheidsgraad Vlaanderen":E,"tewerkstellingsgraad":E,"werkgelegenheidsgraad Brussel":E,"unemployment rate":U,"taux de chômage Wallonie":U,"werkloosheidsgraad Vlaanderen":U,"werkloosheidspercentage België":U};
for(const [q,id] of Object.entries(RATES)){assert.equal(first(q)?.ids[0],id,q);assert.equal(first(q).ids.length,/Wallonie/.test(q)?3:1,q)}
// counts, towns, ages and other subjects are not this question
for(const q of ["emploi Wallonie","werkloosheid","unemployment rate Ghent","employment rate Flanders age 20 64","youth unemployment rate","taux de chômage par commune","unemployment and employment rate","birth rate Belgium","zones de développement Wallonie"])assert.ok(![E,U].includes(first(q)?.ids[0]),q);
// the flag rests on the columns, and lifts when they change
assert.match(contentMismatch(BAD,["ins",{name:"taux_de_chomage_administratif_des_15_64_ans"}]),/unemployment/);
for(const [id,c] of [[BAD,[]],[BAD,["taux_d_emploi_administratif_des_15_64_ans"]],["harvest:x",["taux_de_chomage"]],["constructor",["taux_de_chomage"]]])assert.equal(contentMismatch(id,c),null);
const v=trustVerdict(trustChecks({id:BAD,officialUrl:"https://a.be",license:"CC0",licenseFamily:"open",fields:[{name:"taux_de_chomage_x"}],distributions:[]}));assert.equal(v.level,"check");assert.match(v.text,/^The columns do not match the title/);
// in the built index
const PUB=new URL("../public",import.meta.url),M=new URL("../public/mcp/manifest.json",import.meta.url);
if(fs.existsSync(M)&&JSON.parse(fs.readFileSync(M,"utf8")).records>1000){
  const env={ASSETS:{fetch:async r=>{const f=new URL(PUB.href+decodeURIComponent(new URL(r.url||r).pathname));return fs.existsSync(f)?new Response(fs.readFileSync(f)):new Response("",{status:404})}}},R=()=>makeReader(env,"https://x.example");
  for(const [query,id] of Object.entries(RATES)){const r=await searchDatasets(R(),{query,limit:5});assert.equal(r.results[0]?.id,id,query);assert.equal(r.results[0].authoritative_source,true)}
  assert.equal((await searchDatasets(R(),{query:"zones de développement Wallonie"})).results[0].id,"harvest:open-data-wallonie-bruxelles:zones-de-developpement-en-wallonie-2024-2027");
  const bad=await getDataset(R(),{id:BAD});assert.match(JSON.stringify(bad),/figures equal those/);assert.ok(!(bad.files||[]).length);
}
console.log("labour rate tests passed");
