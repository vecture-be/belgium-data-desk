// Long lists and whole provinces in real_estate_prices (realestate.mjs, rents.mjs), on the committed tables.
import assert from "node:assert/strict";
import fs from "node:fs";
import { checkAnswer } from "../lib/tool-contract.mjs";
import { liveTool } from "../tools/index.mjs";
import { _statbelPlaces } from "../statbel.mjs";

const assets={json:async p=>{try{return JSON.parse(fs.readFileSync(new URL("../public"+p,import.meta.url),"utf8"))}catch{return null}}};
const tool=liveTool("real_estate_prices"),ask=args=>tool.run(null,args,{assets});
const P=await _statbelPlaces.places(assets),all=Object.keys(P.data.places),hundred=all.slice(0,100);
const at=(o,c)=>o.table.columns.indexOf(c);

for(const market of [undefined,"sale","rent"]){
  const base=market?{market}:{};
  const out=await ask({...base,places:hundred});
  assert.equal(out.table.row_count,100,"every place gets a row: "+market);assert.deepEqual(out.table.rows.map(r=>r[1]),hundred,"in the order asked");
  assert.ok(out.table.rows.every(r=>r.length===out.table.columns.length));assert.deepEqual(checkAnswer(out),[],"size and shape: "+market);
  assert.ok((await ask({...base,places:all.slice(0,101)})).error,"too many is an error, not a shortened list");
  // six places keep the detailed answer, seven become a table, with the same figures
  const seven=hundred.slice(0,7),six=await ask({...base,places:seven.slice(0,6)}),t=await ask({...base,places:seven});
  assert.equal(six.places.length,6);assert.equal(six.table,undefined);assert.equal(t.table.row_count,7);
  six.places.forEach((p,i)=>{
    const row=t.table.rows[i];
    if(market==="rent"){assert.equal(row[at(t,"median_eur")],p.median_eur??null);assert.equal(row[at(t,"leases")],p.leases??null);assert.equal(row[at(t,"median_change_5y_pct")],p.median_change_5y_pct??null)}
    else{const f=p.by_type["houses (all)"],a=p.by_type.apartments;assert.equal(row[at(t,"house_median_eur")],f.median_eur??null);assert.equal(row[at(t,"house_sales")],f.sales??null);assert.equal(row[at(t,"house_change_5y_pct")],f.median_change_5y_pct??null);assert.equal(row[at(t,"apartment_median_eur")],a.median_eur??null)}
  });
  // unknown and repeated names are reported, not dropped
  const mixed=await ask({...base,places:[...seven,"Narnia",seven[0]]});
  assert.equal(mixed.table.row_count,7);assert.equal(mixed.place_errors[0].requested,"Narnia");assert.equal(mixed.partial_success,true);assert.deepEqual(mixed.shown_once,[seven[0]]);assert.deepEqual(checkAnswer(mixed),[]);
  assert.ok((await ask({...base,places:Array(7).fill("Narnia")})).error);
  // every municipality of every province: ranked or named as left out
  for(const prov of [...new Set(Object.values(P.data.places).map(p=>p.prov).filter(Boolean))]){
    const members=all.filter(k=>P.data.places[k].prov===prov),r=await ask({...base,rank_by:"median_price",within:prov,limit:100});
    assert.ok(members.length<=100);assert.equal(r.ranking.length,r.municipalities_compared);assert.deepEqual(checkAnswer(r),[],prov+" "+market);
    assert.equal(r.ranking.length+(market==="rent"?r.excluded_unavailable+r.excluded_low_count:(r.excluded_low_sales||0)+(r.excluded_unavailable||0)),members.length,prov);
  }
  const short=await ask({...base,rank_by:"median_price",within:"Limburg",limit:5}),long=await ask({...base,rank_by:"median_price",within:"Limburg",limit:100});
  assert.deepEqual(long.ranking.slice(0,5).map(x=>[x.nis_code,x.rank,x.median_eur]),short.ranking.map(x=>[x.nis_code,x.rank,x.median_eur]));
}
const typed=await ask({market:"rent",type:"apartment",places:[...hundred.slice(0,7),"Belgium"]});
assert.equal(typed.table.columns.includes("leases"),false);assert.equal(typed.place_errors[0].requested,"Belgium");
console.log(JSON.stringify({ok:true,long_place_lists:"100 places, whole provinces, same figures as the detailed answer"}));
