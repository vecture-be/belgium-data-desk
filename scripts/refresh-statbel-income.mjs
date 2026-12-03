// Refresh fiscal income independently of the much larger population archives.
// Only publish a year whose national and regional anchors were independently
// verified against the official be.STAT table. All validation happens in memory
// before replacing assets. A later year needs new independently verified anchors.
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {createHash} from "node:crypto";
import {unzipFirst} from "../statbel.mjs";
import {checkStatbel,loadStatbel} from "./data-sanity.mjs";
export const URL="https://statbel.fgov.be/sites/default/files/files/opendata/arbeid/TF_PSNL_INC_TAX_MUNTY.zip";
export const SOURCE="https://bestat.statbel.fgov.be/bestat/crosstable.xhtml?view=520b295c-bf04-4768-a14f-fa58a566ab8c";
export const ANCHORS={2024:{BE:[6856941,286717565381,65321680551],"02000":[4013543,177422688586,41885672319],"03000":[2176463,84665728279,17728294546],"04000":[666935,24629148517,5707713686]}};
const COLS=["CD_YEAR","CD_MUNTY_REFNIS","MS_NBR_NON_ZERO_INC","MS_TOT_RESIDENTS","MS_TOT_NET_TAXABLE_INC","MS_TOT_TAXES"];
const fail=m=>{throw Error("Fiscal refresh: "+m)};
export function parseIncomeYear(text,year,places){
  const [head,...lines]=text.replace(/^\uFEFF/,"").split(/\r?\n/),cols=head.split("|"),ix=COLS.map(k=>cols.indexOf(k));
  if(ix.some(i=>i<0)||new Set(cols).size!==cols.length)fail("required columns missing or duplicate header");
  const raw=new Map(),target=new Map(),mergers=places.meta.mergers_2025||{};
  for(const line of lines){
    if(!line.trim())continue;
    const c=line.split("|");if(+c[ix[0]]!==year)continue;
    if(c.length!==cols.length)fail("malformed source record");
    const code=c[ix[1]],dest=mergers[code]?.to||code;
    if(!/^\d{5}$/.test(code)||!places.places[dest])fail("unexpected municipality "+code);
    if(raw.has(code))fail("duplicate municipality row "+code);
    const v=ix.slice(2).map(i=>{const s=c[i].trim();if(!/^-?\d+(?:\.\d+)?$/.test(s)||!Number.isFinite(+s)||+s<0)fail("invalid value for "+code+": "+s);return +s});
    if(!Number.isSafeInteger(v[0])||!Number.isSafeInteger(v[1])||v[0]>v[1]||v[1]<=0||v[3]>v[2])fail("inconsistent measures for "+code);
    raw.set(code,v);const sum=target.get(dest)||[0,0,0,0];v.forEach((n,i)=>sum[i]+=n);target.set(dest,sum);
  }
  // Mixed boundary vintages must reconcile to the independently checked 2025 population for each municipality and official regional totals below.
  if(target.size!==Object.keys(places.places).length)fail("incomplete municipality coverage: "+target.size);
  return target;
}
export function applyIncomeYear(files,text,year,anchors=ANCHORS[year]){
  if(!anchors)fail("no independent official anchors for "+year);
  if(files.places.meta.income.years[1]!==year-1)fail("expected previous income year "+(year-1));
  const result=structuredClone(files),target=parseIncomeYear(text,year,result.places),sums={};
  for(const [nis,p] of Object.entries(result.places.places)){
    const row=target.get(nis),m=result.muni[nis],pop=m?.pop?.find(r=>r[0]===year+1)?.[1];
    if(!pop||Math.abs(row[1]-pop)>Math.max(5,pop*0.002))fail("resident denominator mismatch for "+nis);
    const v=row.map(Math.round);
    m.income.push([year,...v]);
    for(const k of new Set(["BE",p.region,p.prov||p.region])){
      const a=sums[k]??=[0,0,0,0];row.forEach((n,i)=>a[i]+=n);
    }
  }
  for(const [key,[declarations,income,taxes]] of Object.entries(anchors)){
    const s=sums[key];if(!s||s[0]!==declarations||Math.abs(s[2]-income)>565||Math.abs(s[3]-taxes)>565)fail("official anchor mismatch "+key+": "+JSON.stringify(s));
  }
  for(const [k,v] of Object.entries(sums)){
    if(!result.totals[k])fail("missing area "+k);
    result.totals[k].income.push([year,...v.map(Math.round)]);
  }
  result.places.meta.income.years[1]=year;
  result.rank.income_year=year;
  const F=result.rank.fields;
  for(const r of result.rank.rows){
    const v=target.get(r[0]);r[F.indexOf("income_per_inhabitant")]=Math.round(v[2]/v[1]);r[F.indexOf("income_per_declaration")]=v[0]?Math.round(v[2]/v[0]):null;
  }
  const check=checkStatbel(result);if(check.errors.length)fail("data sanity failed: "+JSON.stringify(check.errors.slice(0,10)));
  return result;
}
async function main(){
  const year=Number(process.env.STATBEL_INCOME_YEAR||2024);
  const dir=path.join(path.dirname(fileURLToPath(import.meta.url)),"../public/statbel");
  const files=loadStatbel();
  if(files.places.meta.income.years[1]===year){
    const anchors=ANCHORS[year];if(!anchors)fail("no independent anchors for current snapshot");
    for(const [key,[declarations,income,taxes]] of Object.entries(anchors)){
      const s=files.totals[key]?.income?.find(r=>r[0]===year);
      if(!s||s[1]!==declarations||Math.abs(s[3]-income)>565||Math.abs(s[4]-taxes)>565)fail("committed snapshot anchor mismatch "+key);
    }
    const check=checkStatbel(files);if(check.errors.length)fail("committed snapshot sanity failed: "+JSON.stringify(check.errors.slice(0,10)));
    console.log("Validated committed income "+year+" for "+Object.keys(files.muni).length+" municipalities; national row "+JSON.stringify(files.totals.BE.income.at(-1)));return;
  }
  if(!ANCHORS[year])fail("no independently verified national/regional anchors for "+year);
  // Never reuse the old indefinite .cache/statbel/income.zip.
  const r=await fetch(URL,{headers:{"user-agent":"Belgium-Data-Desk/1.0 (+https://data.vecture.be)"},signal:AbortSignal.timeout(60000)});
  if(!r.ok)fail("HTTP "+r.status);
  const bytes=new Uint8Array(await r.arrayBuffer());if(bytes.length>32*1024*1024)fail("unexpected ZIP size");
  const out=applyIncomeYear(files,await unzipFirst(bytes),year);
  out.places.meta.income.source_checked=new Date().toISOString().slice(0,10);
  out.places.meta.income.source_sha256=createHash("sha256").update(bytes).digest("hex");
  out.places.meta.income.validation_source=SOURCE;
  console.log("Validated "+year+" income for "+Object.keys(out.muni).length+" municipalities; national row "+JSON.stringify(out.totals.BE.income.at(-1)));
  if(process.argv.includes("--check-only"))return;
  const write=(f,v)=>fs.writeFileSync(path.join(dir,f),JSON.stringify(v));
  for(const f of fs.readdirSync(dir).filter(f=>/^m-\d+-v1\.json$/.test(f))){
    const old=JSON.parse(fs.readFileSync(path.join(dir,f),"utf8"));
    write(f,Object.fromEntries(Object.keys(old).map(k=>[k,out.muni[k]])));
  }
  write("places-v1.json",out.places);write("totals-v1.json",out.totals);write("rank-v1.json",out.rank);
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))await main();
