// Builds the municipal tax rates that belgian_statistics gives with a municipality's income figures:
//  - Flanders: the surcharge on personal income tax and the municipal surcharge on property tax (opcentiemen), per assessment year, from the
//    Flemish Agency for Home Affairs (ABB);
//  - Brussels and Wallonia: the surcharge on personal income tax from FPS Finance's open-data workbook (CC0), which runs behind.
// Run by hand when ABB publishes a new year (January-February), then commit public/statbel/municipal-tax-v1.json:
//   node scripts/build-municipal-tax.mjs
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";
import { zipMembers } from "../workbook-preview.mjs";

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"..");
const PAGE="https://www.vlaanderen.be/lokaal-bestuur/financiering/opcentiemen-en-aanvullende-lokale-belastingen/aanslagvoeten-per-gemeente";
const FPS="https://financien.belgium.be/sites/default/files/Statistieken_SD/open-data/Taux-IPP-Com.xlsx";
const UA={"user-agent":"Belgium-Data-Desk/1.0 (+https://data.vecture.be)"};
const get=async u=>{const r=await fetch(u,{headers:UA,signal:AbortSignal.timeout(60e3)});if(!r.ok)throw new Error(u+" -> HTTP "+r.status);return Buffer.from(await r.arrayBuffer())};
const fold=s=>String(s??"").normalize("NFKD").replace(/[\u0300-\u036f]/g,"").toLowerCase().replace(/[^a-z0-9]+/g," ").trim();
const number=(v,where)=>{const t=String(v??"").trim();if(!t)return null;if(!/^\d+(?:[.,]\d+)?$/.test(t))throw new Error("unexpected value '"+t+"' "+where);return Math.round(Number(t.replace(",","."))*100)/100};

const places=JSON.parse(fs.readFileSync(path.join(root,"public/statbel/places-v1.json"),"utf8")).places;
const flemish=Object.entries(places).filter(([,p])=>p.region==="02000");
/** ABB writes "Aalter (vanaf 2019)"; Statbel writes "Beveren (Sint-Niklaas)" for some names. */
const bare=s=>fold(String(s).replace(/\([^)]*\)/g," "));
const byName=new Map(flemish.map(([k,p])=>[bare(p.nl),k]));
if(byName.size!==flemish.length)throw new Error("two Flemish municipalities share a name");

function readAbb(buf,label){
  const text=new TextDecoder("windows-1252").decode(buf),lines=text.replace(/^\uFEFF/,"").split(/\r?\n/).filter(l=>l.trim()),head=lines[0].split(";").map(h=>h.trim());
  const years=head.filter(h=>/^20\d\d$/.test(h)).map(Number),latest=Math.max(...years),out={},unknown=[];
  for(const line of lines.slice(1)){
    const c=line.split(";"),at=y=>number(c[head.indexOf(String(y))],label+" "+c[0]+" "+y);
    if(c[head.indexOf(String(latest))]?.trim()===""||/t\/m/.test(c[0]))continue;   // merged away
    const nis=byName.get(bare(c[0]));if(!nis){unknown.push(c[0]);continue}
    if(out[nis])throw new Error(label+": two rows for "+c[0]);
    const remark=head.indexOf(latest+"_opmerkingen");
    out[nis]={now:at(latest),before:at(latest-1),remark:remark>0?c[remark]?.trim()||null:null};
  }
  return{latest,out,unknown};
}
async function readFps(buf){
  const members=zipMembers(new Uint8Array(buf)),part=n=>{const m=members.get(n);if(!m)throw new Error("workbook has no "+n);
    const s=m.at+30+buf.readUInt16LE(m.at+26)+buf.readUInt16LE(m.at+28),d=buf.subarray(s,s+m.size);return(m.method===8?zlib.inflateRawSync(d):d).toString("utf8")};
  const strings=[...part("xl/sharedStrings.xml").matchAll(/<si>([\s\S]*?)<\/si>/g)].map(m=>[...m[1].matchAll(/<t[^>]*>([^<]*)<\/t>/g)].map(x=>x[1]).join(""));
  const rows=[...part("xl/worksheets/sheet1.xml").matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)].map(r=>Object.fromEntries([...r[1].matchAll(/<c r="([A-Z]+)\d+"([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)]
    .map(([,col,a,body])=>{const v=/<v>([^<]*)<\/v>/.exec(body||"")?.[1];return[col,v==null?null:/t="s"/.test(a)?strings[Number(v)]:v]})));
  let latest=0,col=null;for(const r of rows.slice(0,6))for(const [c,v] of Object.entries(r)){const y=Number(/\b((?:19|20)\d\d)\s*$/.exec(v||"")?.[1]);if(y>latest){latest=y;col=c}}
  if(!col)throw new Error("no assessment-year columns in the FPS Finance workbook");
  const out={};for(const r of rows)if(/^\d{5}$/.test(r.A||"")&&r[col]!=null&&r[col]!=="")out[r.A]=Number(Number(r[col]).toFixed(2));
  return{latest,out};
}

const html=(await get(PAGE)).toString("utf8"),link=p=>{const m=new RegExp('href="(https://assets\\.vlaanderen\\.be/[^"]*/'+p+'_[^"]*\\.csv)"').exec(html);if(!m)throw new Error("no "+p+" file on "+PAGE);return m[1]};
const files={income:link("APB"),property:link("OOV")};
const [ib,pb,fb]=await Promise.all([get(files.income),get(files.property),get(FPS)]);
const income=readAbb(ib,"income tax"),property=readAbb(pb,"property tax"),fps=await readFps(fb);
if(income.latest!==property.latest)throw new Error("the two ABB files end in different years");
const missing=flemish.filter(([k])=>!(k in income.out)||!(k in property.out)).map(([,p])=>p.nl);
if(missing.length)throw new Error("no rate for: "+missing.join(", "));
const rows={},absent=[];
for(const [k,p] of Object.entries(places)){
  if(p.region==="02000"){const i=income.out[k],o=property.out[k];rows[k]=[income.latest,i.now,i.before,o.now,o.before,...(o.remark?[o.remark]:[])]}
  else if(fps.out[k]!=null)rows[k]=[fps.latest,fps.out[k]];else absent.push(p.nl);
}
// Guard against a shifted column or a unit change.
for(const [k,r] of Object.entries(rows))if(!(r[1]>=0&&r[1]<=12)||(r.length>2&&!(r[3]>=0&&r[3]<=3000)))throw new Error("implausible rate for "+k+": "+r);
// The two publishers must agree where both have the same year.
const text=new TextDecoder("windows-1252").decode(ib).split(/\r?\n/),h=text[0].split(";"),differ=[];let compared=0;
for(const l of text.slice(1)){const c=l.split(";"),nis=byName.get(bare(c[0]));if(!nis||/t\/m/.test(c[0])||fps.out[nis]==null)continue;const v=number(c[h.indexOf(String(fps.latest))],"check");if(v==null)continue;compared++;if(v!==fps.out[nis])differ.push(c[0]+" "+v+"/"+fps.out[nis])}
const mean=i=>Math.round(flemish.reduce((n,[k])=>n+rows[k][i],0)/flemish.length*100)/100;
const doc={meta:{version:1,built:new Date().toISOString().slice(0,10),fields:["assessment_year","income_tax_surcharge_pct","income_tax_surcharge_pct_year_before","property_tax_surcharge","property_tax_surcharge_year_before","remark"],
  flanders:{year:income.latest,municipalities:flemish.length,mean_income_tax_surcharge_pct:mean(1),mean_property_tax_surcharge:mean(3),page:PAGE,files},
  other:{year:fps.latest,page:"https://opendata-portal.minfin.fgov.be",file:FPS,not_available:absent}},rates:rows};
fs.writeFileSync(path.join(root,"public/statbel/municipal-tax-v1.json"),JSON.stringify(doc));
console.log(Object.keys(rows).length+" municipalities;",JSON.stringify(doc.meta.flanders.mean_income_tax_surcharge_pct),doc.meta.flanders.mean_property_tax_surcharge,"| not matched in ABB:",[...new Set([...income.unknown,...property.unknown])].join(", ")||"none","| no rate:",absent.join(", ")||"none");
console.log("cross-check "+fps.latest+": "+compared+" compared, "+differ.length+" differ",differ.slice(0,12).join("; "));
