// Everyday wording found by asking the live service: river names in three languages, English city names, whole-question tool pointers.
import assert from "node:assert/strict";
import {gaugesForRiver} from "../rivers.mjs";
import {wholeQuestionTool,researchHits} from "../mcp-server.mjs";
import historical from "../tools/historical-statistics.mjs";

const gauges=["Zeeschelde","Boven-Schelde","Westerschelde","Maas","Leie","Dender","Ijzer","Zenne","Zwalmbeek"].map(river=>({river}));
const on=r=>gaugesForRiver(gauges,r).map(g=>g.river);
for(const q of ["Schelde","Scheldt","Escaut","l'Escaut","the Scheldt","Scheldt river"])assert.deepEqual(on(q),["Zeeschelde","Boven-Schelde"],q);
for(const [q,want] of [["Meuse","Maas"],["la Meuse","Maas"],["Maas","Maas"],["Lys","Leie"],["Dendre","Dender"],["Yser","Ijzer"],["Senne","Zenne"],["Zwalm","Zwalmbeek"],["Bovenschelde","Boven-Schelde"],["Zeeschelde","Zeeschelde"]])assert.deepEqual(on(q),[want],q);
for(const q of ["Ourthe","Schel","","constructor"])assert.deepEqual(on(q),[],q);

const tool=q=>wholeQuestionTool(q)?.name;
for(const q of ["river levels","water level Meuse","Meuse water level","waterstand Schelde","niveau de la Meuse","niveau d'eau de l'Escaut","waterpeil van de Leie"])assert.equal(tool(q),"river_levels",q);
for(const q of ["flood risk","Overstromingsrisico","risque d'inondation","flood risk Flanders"])assert.equal(tool(q),"flood_risk",q);
for(const q of ["bankruptcies","faillissementen per maand","faillites en Belgique","number of bankruptcies in Belgium?"])assert.equal(tool(q),"bankruptcy_statistics",q);
for(const q of ["flood risk Wallonia","flood damage claims","groundwater level","river water quality","fish in the river Scheldt","trophic levels","bankruptcies 1995","bankruptcy law","river",""])assert.equal(tool(q),undefined,q);

// the country name is not an unmet condition; any other unmatched word is
const cpi={id:"x",title:"Consumer price index",publisher:"Statbel",authoritative_source:true};
const flagged=(publisher,...words)=>researchHits({results:[{...cpi,publisher,authority_qualifiers_not_established:words}]},"q").length;
assert.equal(flagged("Statbel","belgium"),1);assert.equal(flagged("Statbel","belgium","batteries"),0);assert.equal(flagged("City of Ghent","belgium"),0);
assert.equal(researchHits({results:[cpi],words_not_matched:["belgium"]},"inflation Belgium").length,1);
assert.equal(researchHits({results:[cpi],words_not_matched:["belgium","batteries"]},"inflation batteries Belgium").length,0);

const run=historical.run||historical.tool?.run,none=await run(null,{},{});
for(const name of ["property_sales","vehicle_stock","population_movement","slaughter","cars_by_engine_size"])assert.match(none.error,new RegExp("\\b"+name+"\\b"));
console.log("everyday question tests passed");
