// Counts the places that serve meals per municipality, for belgian_statistics: restaurants and similar, chip shops and pita bars
// registered with the federal food agency (FAVV-AFSCA, CC BY 4.0, refreshed weekly). Run by hand, then commit public/statbel/eating-places-v1.json:
//   node scripts/build-eating-places.mjs
// A registration gives a postcode and a locality. The municipality follows from the postcode when it lies in one municipality only,
// otherwise from the locality name as well. What still fits several municipalities is not counted, and its number is published.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"..");
const OPERATORS="https://www.static.favv.be/bo-documents/inter_actieve_actoren_NL.csv",PAGE="https://favv-afsca.be/nl/open-data/favv-operatoren";
const ODS="https://bruxellesdata.opendatasoft.com/explore/dataset/";
const POSTCODES=ODS+"codes-ins-nis-postaux-belgique/download/?format=csv",PARTS=ODS+"codes-ins6-des-parties-de-communes-belges-20250101/download/?format=csv";
const KINDS={918:0,838:1,697:2};   // Eetgelegenheid; Frituur; Pita-house, pita-bar
const get=async u=>{const r=await fetch(u,{headers:{"user-agent":"Belgium-Data-Desk/1.0 (+https://data.vecture.be)"},signal:AbortSignal.timeout(180e3)});if(!r.ok)throw new Error(u+" -> HTTP "+r.status);return new Uint8Array(await r.arrayBuffer())};
const norm=s=>String(s??"").normalize("NFKD").replace(/[\u0300-\u036f]/g,"").toLowerCase().replace(/\([^)]*\)/g," ").replace(/[^a-z0-9]+/g," ").trim();
/** Quoted CSV; the fields asked for only, by header name. */
function* csv(text,sep,fields){
  let row=[],field="",quoted=false,head=null;
  const pick=r=>{if(!head){head=fields.map(f=>r.findIndex(h=>h.replace(/^\uFEFF/,"").trim()===f));if(head.includes(-1))throw new Error("missing column in "+r.slice(0,20).join("|"));return null}return head.map(i=>(r[i]??"").trim())};
  for(let i=0;i<text.length;i++){
    const c=text[i];
    if(quoted){if(c==='"'){if(text[i+1]==='"'){field+='"';i++}else quoted=false}else field+=c}
    else if(c==='"')quoted=true;
    else if(c===sep){row.push(field);field=""}
    else if(c==="\n"){row.push(field.replace(/\r$/,""));field="";const v=pick(row);if(v)yield v;row=[]}
    else field+=c;
  }
  if(field||row.length){row.push(field);const v=pick(row);if(v)yield v}
}
const doc=JSON.parse(fs.readFileSync(path.join(root,"public/statbel/places-v1.json"),"utf8")),places=doc.places;
const [ob,gb,pb]=await Promise.all([get(OPERATORS),get(POSTCODES),get(PARTS)]);
const utf=b=>new TextDecoder("utf-8",{fatal:true}).decode(b);
const byPostcode=new Map(),names=new Map(Object.entries(places).map(([k,p])=>[k,new Set([norm(p.nl),norm(p.fr)])]));
for(const [pc,nis] of csv(utf(gb),";",["postal_code","refnis_code"])){if(!places[nis])throw new Error("unknown municipality "+nis);(byPostcode.get(pc)??byPostcode.set(pc,new Set()).get(pc)).add(nis)}
if(new Set([...byPostcode.values()].flatMap(s=>[...s])).size!==Object.keys(places).length)throw new Error("the postcode table does not cover every municipality");
for(const [nis,fr,nl] of csv(utf(pb),";",["cnis5_2025","t_nis6_fr","t_nis6_nl"])){if(!names.has(nis))throw new Error("unknown municipality "+nis);names.get(nis).add(norm(fr));names.get(nis).add(norm(nl))}
for(const m of Object.values(doc.meta.mergers_2025||{}))if(names.has(m.to)){names.get(m.to).add(norm(m.nl));names.get(m.to).add(norm(m.fr))}
const provinceOf=p=>new Set([norm(p.prov_nl).replace(/^provincie /,""),...(p.region==="04000"?["brussels hoofdstedelijk gewest"]:[])]);
const provinces=new Map(Object.entries(places).map(([k,p])=>[k,provinceOf(p)]));
const seen=new Map(),dates=new Set(),why={one_postcode:0,by_name:0,not_placed:0},failed={};let rows=0;
for(const [id,pap,pc,town,prov,day] of csv(new TextDecoder("windows-1252").decode(ob),",",["OP Uniek Nr Id","PAP Id","PC Postcode","GEM Naam","PR Naam","Datum vandaag"])){
  rows++;dates.add(day.slice(0,10).replaceAll("/","-"));if(!(pap in KINDS)||!id)continue;
  let e=seen.get(id);if(!e){
    const all=[...(byPostcode.get(pc)??[])],here=all.filter(n=>provinces.get(n).has(norm(prov))),named=here.filter(n=>names.get(n).has(norm(town)));
    const nis=all.length===1&&here.length===1?here[0]:named.length===1?named[0]:null;
    why[nis==null?"not_placed":all.length===1?"one_postcode":"by_name"]++;if(!nis)failed[pc+" "+town+" "+prov]=(failed[pc+" "+town+" "+prov]||0)+1;
    seen.set(id,e={nis,kinds:new Set()});
  }
  e.kinds.add(KINDS[pap]);
}
if(dates.size!==1||rows<250000)throw new Error("unexpected register: "+rows+" rows, days "+[...dates]);
const counts=Object.fromEntries(Object.keys(places).sort().map(k=>[k,[0,0,0,0]]));
for(const {nis,kinds} of seen.values())if(nis){counts[nis][0]++;for(const k of kinds)counts[nis][k+1]++}
const placed=seen.size-why.not_placed;if(why.not_placed/seen.size>.01)throw new Error("too many registrations without a municipality: "+JSON.stringify(why)+JSON.stringify(Object.entries(failed).sort((a,b)=>b[1]-a[1]).slice(0,20)));
const out={meta:{version:1,register_date:[...dates][0],fields:["places_serving_meals","restaurants_and_similar","chip_shops","pita_bars"],registered:seen.size,placed,not_placed:why.not_placed,
  publisher:"FAVV-AFSCA",licence:"CC BY 4.0",page:PAGE,file:OPERATORS,dataset_id:"national:favv-afsca-operators"},counts};
fs.writeFileSync(path.join(root,"public/statbel/eating-places-v1.json"),JSON.stringify(out));
console.log(rows,"rows;",seen.size,"places;",JSON.stringify(why),Object.entries(failed).sort((a,b)=>b[1]-a[1]).slice(0,12));
const per=Object.entries(counts).map(([k,c])=>[places[k].nl,c,Math.round(c[0]/places[k].pop*1e4)/10]).sort((a,b)=>b[2]-a[2]);
console.log("highest",JSON.stringify(per.slice(0,6)),"lowest",JSON.stringify(per.slice(-6)));for(const k of ["92094","62063","44021","11002","21004","41018"])console.log(places[k]?.nl,counts[k]);
