import assert from "node:assert/strict";
import fs from "node:fs";
import {createHash} from "node:crypto";
import tool,{structuredEvidence} from "../tools/query-structured-dataset.mjs";
const root=new URL("../public/structured-data/property-counts/",import.meta.url);
const sha=b=>createHash("sha256").update(b).digest("hex");
const bytes=name=>fs.readFileSync(new URL(name,root));
const manifest=JSON.parse(bytes("manifest.json"));
const lock=JSON.parse(fs.readFileSync(new URL("../research/structured-property/source-lock-v1.json",import.meta.url),"utf8"));
assert.equal(manifest.version,lock.version);
assert.equal(manifest.review_run,lock.review_run);
assert.equal(manifest.measure,"MS_TOTAL_TRANSACTIONS");
assert.equal(manifest.first_year,1973);assert.equal(manifest.last_year,2018);
assert.deepEqual(manifest.periods,["Y","S1","S2","Q1","Q2","Q3","Q4"]);
const files=new Set(["manifest.json"]);
for(const p of lock.source_pairs){
  const d=manifest.datasets[p.dataset_id],counts={xlsx:0,zip:0};let shared=0,different=0,xlsxOnly=0,zipOnly=0;
  assert.equal(Object.keys(d.areas).length,p.name==="national"?1:43);
  for(const fmt of ["xlsx","zip"]){
    for(const k of Object.keys(p.sources[fmt]))assert.equal(d.sources[fmt][k],p.sources[fmt][k],fmt+" "+k);
  }
  for(const [area,meta] of Object.entries(d.areas)){
    assert.equal(meta.file,area+".json");files.add(meta.file);
    const b=bytes(meta.file),s=JSON.parse(b);
    assert.equal(sha(b),meta.sha256);assert.equal(s.area,area);assert.equal(s.dataset_id,p.dataset_id);assert.equal(s.version,manifest.version);
    assert.deepEqual(Object.keys(s.counts).sort(),Object.keys(manifest.scopes).sort());
    for(const {xlsx,zip_overrides} of Object.values(s.counts)){
      assert.equal(xlsx.length,322);
      for(const [k,v] of Object.entries(zip_overrides)){
        assert.match(k,/^(0|[1-9]\d*)$/);assert.ok(Number(k)<xlsx.length);assert.notEqual(v,xlsx[Number(k)]);
      }
      for(let i=0;i<xlsx.length;i++){
        const x=xlsx[i],z=Object.hasOwn(zip_overrides,i)?zip_overrides[i]:x;
        for(const v of [x,z])assert.ok(v===null||(Number.isSafeInteger(v)&&v>=0));
        if(x!==null)counts.xlsx++;if(z!==null)counts.zip++;
        if(x!==null&&z!==null){shared++;if(x!==z)different++}
        if(x!==null&&z===null)xlsxOnly++;if(z!==null&&x===null)zipOnly++;
      }
    }
  }
  assert.equal(counts.xlsx,p.sources.xlsx.rows);assert.equal(counts.zip,p.sources.zip.rows);
  assert.equal(shared,p.comparison.common_keys);assert.equal(xlsxOnly,p.comparison.xlsx_only);assert.equal(zipOnly,p.comparison.zip_only);
  assert.equal(different,p.comparison.differences_by_column.MS_TOTAL_TRANSACTIONS?.different_cells??0);
  assert.equal(d.counts_differ,different);
}
assert.deepEqual(fs.readdirSync(root).sort(),[...files].sort());
const assets={json:async p=>{try{return JSON.parse(bytes(p.split("/").at(-1)))}catch{return null}}};
const run=args=>tool.run(null,args,{assets});
const nat={dataset_id:"national:NodeID671",scope:"houses",edition:"xlsx",year_from:1973,year_to:1973};
const district={dataset_id:"national:NodeID674",scope:"apartments",edition:"compare",area:"23000",year_from:2005,year_to:2005};
assert.equal((await run(nat)).rows[0].transactions,53866);
assert.deepEqual((await run(district)).rows,[{year:2005,period:"Y",xlsx:1009,zip:1008,difference_zip_minus_xlsx:-1,status:"different"}]);
const extra={...district,scope:"houses",area:"44000",year_from:2018,year_to:2018,period:"Q1"};
assert.deepEqual((await run(extra)).rows,[{year:2018,period:"Q1",xlsx:null,zip:939,difference_zip_minus_xlsx:null,status:"zip_only"}]);
assert.deepEqual((await run({...extra,edition:"xlsx"})).missing_years,[2018]);
assert.equal((await run({...extra,edition:"zip"})).rows[0].transactions,939);
const missingAnnual=await run({...extra,period:"Y"});
assert.deepEqual(missingAnnual.rows,[]);assert.match(missingAnnual.key_facts.join(" "),/2018.*ZIP has Q1 only/);
for(const a of [{...district,area:undefined},{...district,area:"40000"},{...nat,area:"44000"},{...nat,edition:undefined},{...nat,year_from:1974},{...nat,year_to:2019},{...nat,period:"all"},{...nat,scope:"commercial_buildings"}])assert.ok((await run(a)).error);
const info=await structuredEvidence(assets,"national:NodeID674");
assert.equal(info.distributions.xlsx.observed_last_year,2017);assert.equal(info.distributions.zip.observed_last_year,2018);
assert.equal(info.distribution_comparison.differences_by_column.MS_TOTAL_TRANSACTIONS.different_cells,2585);
assert.equal(await structuredEvidence(assets,"national:other"),null);
console.log("Reviewed structured snapshot: all 44 areas, exact source counts and shard hashes, missing periods and source-edition regressions passed.");
