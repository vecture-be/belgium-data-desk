import assert from "node:assert/strict";
import fs from "node:fs";
import {queryHistorical,asCsv} from "../public/historical-data/query-v1.mjs";
const data=JSON.parse(fs.readFileSync(new URL("../public/historical-data/observations-v1.json",import.meta.url),"utf8"));
assert.equal(data.rows.length,78);
assert.equal(new Set(data.rows.map(r=>[r.dataset,r.year,r.scope,r.metric].join(":"))).size,78);
for(const row of data.rows){
  assert.ok(Number.isSafeInteger(row.value)&&row.value>=0);
  assert.ok(data.datasets[row.dataset].scopes.includes(row.scope));
  assert.ok(Object.hasOwn(data.datasets[row.dataset].metrics,row.metric));
  const source=data.sources[row.source];
  assert.ok(source.url.startsWith("https://doc.statbel.fgov.be/publications/"));
  assert.match(source.sha256,/^[a-f0-9]{64}$/);
  assert.ok(source.page>=1&&source.edition>=row.year);
}
const result=queryHistorical(data,{dataset:"inland_navigation",year_from:2006,year_to:2006,scope:"total",metric:"goods_1000_t"});
assert.equal(result.rows.length,1);assert.equal(result.rows[0].value,166447);
assert.equal(result.sources[result.rows[0].source].page,10);
assert.match(asCsv(result),/166447/);assert.match(asCsv(result),/source_sha256/);
assert.equal(queryHistorical(data,{dataset:"television_registrations",year_from:1987,year_to:1987}).rows.length,0);
assert.ok(queryHistorical(data,{dataset:"__proto__"}).error);
assert.ok(queryHistorical(data,{dataset:"inland_navigation",scope:"belgium"}).error);
assert.ok(queryHistorical(data,{dataset:"inland_navigation",year_from:2000,year_to:1999}).error);
assert.equal(queryHistorical(data,{dataset:"inland_navigation",year_from:2001,year_to:2001}).rows.length,0);
assert.equal(queryHistorical(data,{dataset:"television_registrations",year_from:1977,year_to:1977}).rows[0].value,2811169);
console.log("Historical query tests passed: 78 unique source-linked observations, missing values not invented, CSV provenance retained");
