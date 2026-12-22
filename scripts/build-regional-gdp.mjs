// GDP and GDP per inhabitant for Belgium, the regions, provinces and districts, from the National Bank of Belgium's regional accounts
// (NBB.Stat, DF_REGACSEC). Writes public/nbb/regional-gdp-v1.json only when every check passes; otherwise the file in place is kept.
//   node scripts/build-regional-gdp.mjs
// Reuse: https://www.nbb.be/en/disclaimer-and-legal-information/copyright-and-use-information (free, unaltered, NBB named as the source).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { AREAS } from "../regional-gdp.mjs";
export const FEED="https://nsidisseminate-stat.nbb.be/rest/data/BE2,DF_REGACSEC/A.B1QG00+B1QCAP....?dimensionAtObservation=AllDimensions&format=csvfile";
const POP="https://nsidisseminate-stat.nbb.be/rest/data/BE2,DF_REGPOP/all?dimensionAtObservation=AllDimensions&format=csvfile";
export function rows(csv){
  const [head,...lines]=csv.replace(/^\uFEFF/,"").trim().split(/\r?\n/),keys=head.split(",");
  // the feed answers what it does not understand (such as Node's default accept-language: *) with an HTML page and status 200
  if(keys[0]!=="DATAFLOW"||!keys.includes("OBS_VALUE"))throw Error("NBB.Stat did not send the table: "+csv.slice(0,80).replace(/\s+/g," "));
  return lines.map(l=>{const v=l.split(",");if(v.length!==keys.length)throw Error("unexpected row: "+l.slice(0,120));return Object.fromEntries(keys.map((k,i)=>[k,v[i]]))});
}
export function build(gdpRows,popRows,retrieved){
  const areas={},years=new Set(),provisional=new Set(),breaks=new Set(),get=c=>areas[c]||={gdp:{},per:{}};
  for(const r of gdpRows){
    if(!AREAS[r.NUTS]||r.OBS_VALUE==="")continue;
    const v=Number(r.OBS_VALUE),y=r.TIME_PERIOD;
    if(!(v>0)||!/^\d{4}$/.test(y)||r.CONF_STATUS!=="F"||r.SECTOR!=="S1")throw Error("unexpected observation "+JSON.stringify(r));
    if(r.ITEM==="B1QG00"&&r.UNIT==="CU"&&r.UNIT_MULT==="6")get(r.NUTS).gdp[y]=v;
    else if(r.ITEM==="B1QCAP"&&r.UNIT==="EU")get(r.NUTS).per[y]=v;
    else throw Error("unexpected measure "+r.ITEM+"/"+r.UNIT);
    years.add(y);if(r.OBS_STATUS==="P")provisional.add(y);if(r.OBS_STATUS==="B")breaks.add(y);
  }
  const Y=[...years].sort(),pop=new Map(popRows.filter(r=>r.OBS_VALUE).map(r=>[r.NUTS+r.TIME_PERIOD,Number(r.OBS_VALUE)]));
  const extra=new Map(gdpRows.filter(r=>r.NUTS==="400"&&r.ITEM==="B1QG00"&&r.OBS_VALUE).map(r=>[r.TIME_PERIOD,Number(r.OBS_VALUE)]));
  for(const [code,a] of Object.entries(AREAS))for(const y of Y){
    const x=areas[code];if(!(x?.gdp[y]>0)||!(x?.per[y]>0))throw Error("no value for "+a.en+" in "+y);
    const p=pop.get(code+y);if(!p||Math.abs(x.gdp[y]*1e6/p-x.per[y])>10)throw Error("GDP per inhabitant of "+a.en+" in "+y+" does not follow from GDP and population");
    const parts=Object.keys(AREAS).filter(c=>AREAS[c].parent===code);
    if(parts.length){const sum=parts.reduce((s,c)=>s+areas[c]?.gdp[y],code==="000"?extra.get(y)||0:0);if(!(Math.abs(sum-x.gdp[y])<=1))throw Error("the parts of "+a.en+" do not add up in "+y)}
  }
  if(!Y.length)throw Error("no observations");
  const series=o=>Y.map(y=>o[y]);
  return{schema:1,source:"National Bank of Belgium, regional accounts (NBB.Stat, DF_REGACSEC)",url:"https://dataexplorer.nbb.be/",feed:FEED,retrieved,years:[Number(Y[0]),Number(Y.at(-1))],provisional:[...provisional].map(Number).sort(),series_break:[...breaks].map(Number).sort(),
    unit:{gdp:"million euro, current prices",per:"euro per inhabitant, current prices"},areas:Object.fromEntries(Object.keys(AREAS).map(c=>[c,{gdp:series(areas[c].gdp),per:series(areas[c].per)}]))};
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const get=async u=>{const r=await fetch(u,{headers:{accept:"application/vnd.sdmx.data+csv","accept-language":"en","user-agent":"belgium-data-desk (+https://data.vecture.be)"},signal:AbortSignal.timeout(60000)});if(!r.ok)throw Error("NBB.Stat answered "+r.status);return rows(await r.text())};
  const out=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"../public/nbb/regional-gdp-v1.json");
  const next=build(...await Promise.all([get(FEED),get(POP)]),new Date().toISOString().slice(0,10));
  if(fs.existsSync(out)){const old=JSON.parse(fs.readFileSync(out,"utf8"));if(next.years[1]<old.years[1]||next.years[0]>old.years[0])throw Error("the new series is shorter than the one in place")}
  fs.mkdirSync(path.dirname(out),{recursive:true});fs.writeFileSync(out,JSON.stringify(next)+"\n");
  console.log("regional GDP: "+Object.keys(next.areas).length+" areas, "+next.years.join("-")+", provisional "+next.provisional.join(", "));
}
