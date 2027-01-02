// Answers a question about one digitized archive table from the shards written by scripts/build-historical-answers.mjs.
// `select` is a few plain words ("diesel, cars", "Volkswagen Golf, Antwerp"). Every word must be understood: a word that fits
// nothing stops the answer and lists the choices, because a dropped qualifier would return a figure for something else.
import { HISTORICAL_TABLES, TABLE_OF_RECORD, areaShard, normText as norm } from "./historical-tables-config.mjs";

const MAX_POINTS=1000,MAX_SERIES=40,MAX_SHARDS=14,RANKED=15;
const FILLER=new Set("the of in for by per and a an how many much number numbers figures figure total de het een van voor en in op per hoeveel aantal le la les l du des d et par pour combien nombre year years jaar annee from to between until tot vanaf since sinds depuis belgian belgische belge registered registrations ingeschreven geregistreerde inschrijvingen immatriculations immatriculees road stock on vehicles voertuigen vehicules".split(" "));
const PLACE_WORDS=new Set("municipality municipalities gemeente gemeenten gemeentes commune communes".split(" "));
const say=v=>Number(v).toLocaleString("en-US",{maximumFractionDigits:2});
const lineOf=(s,i)=>s.slice(s.lastIndexOf("\n",i)+1,s.indexOf("\n",i)).split("\t");
const toOption=l=>({id:l[0],label:l[1],type:l[2]});

/** Options of one dimension whose words equal the phrase (or, for makes, start with it). */
function exact(list,phrase,prefix){
  const hits=new Map();
  const collect=needle=>{for(let i=list.indexOf(needle);i>=0&&hits.size<60;i=list.indexOf(needle,i+1)){const o=toOption(lineOf(list,i));hits.set(o.id,o)}};
  collect("|"+phrase+"|");
  if(prefix)collect("|"+phrase+" ");
  return[...hits.values()];
}
const byId=(list,id)=>{const i=list.indexOf("\n"+id+"\t");return i<0?null:toOption(lineOf(list,i+1))};
const all=list=>list.trim().split("\n").filter(Boolean).map(l=>toOption(l.split("\t")));
/** Options whose text contains every word (products, activities). */
function containing(list,words){
  const out=[];
  for(const l of list.split("\n")){const w=l.slice(l.lastIndexOf("\t")+1);if(w&&words.every(x=>w.includes(x)))out.push([toOption(l.split("\t")),words.every(x=>w.includes("|"+x)||w.includes(" "+x))])}
  // Words that start with it before words that merely contain it; broad groups (short codes) first.
  const starting=out.filter(o=>o[1]);
  return(starting.length?starting:out).map(o=>o[0]).sort((a,b)=>a.id.length-b.id.length);
}
const choices=(t,index)=>Object.fromEntries(t.dims.filter(d=>!d.inShard).map(d=>[d.key,d.fromData&&!d.options.length||d.words?"many; "+d.label:
  d.options.map(o=>o[1]).slice(0,20).join(", ")+(d.key==="area"?(d.fromData?", a municipality, arrondissement <name>":"")+" or a NIS code":d.fromData?" or a "+d.key+" name":"")]));

/** Reads the words of a question against the table's dimensions. */
function understand(t,index,text,areaArg){
  const chosen={},unknown=[],notes=[],lists=index.options;
  const areaDim=t.dims.find(d=>d.key==="area");
  const settle=(d,options,phrase,group=false)=>{
    let o=options;
    if(d.key==="area"&&!group){
      // "Gent" names a municipality and an arrondissement: the municipality is meant unless the word arrondissement is there.
      const own=o.filter(x=>x.type==="municipality"||!x.type);
      if(own.length&&own.length<o.length){notes.push("'"+phrase+"' is read as "+own.map(x=>x.label).join(" and ")+"; also available: "+o.filter(x=>!own.includes(x)).map(x=>x.label+" ("+x.id+")").join(", ")+".");o=own}
      if(o.length>1)notes.push("Several places are called '"+phrase+"': "+o.map(x=>x.label+" ("+x.id+")").join(", ")+". Give the code in brackets as area for one of them.");
    }
    chosen[d.key]=[...(chosen[d.key]||[]),...o.filter(x=>!(chosen[d.key]||[]).some(y=>y.id===x.id))];
  };
  if(areaArg!==undefined){
    if(!areaDim){if(!["01000","belgium","belgie","belgique"].includes(norm(areaArg)))return{error:"This table covers Belgium as a whole and has no areas."}}
    else for(const part of String(areaArg).split(/[,;]/).map(s=>s.trim()).filter(Boolean)){
      const g=Object.values(areaDim.groups||{}).find(g=>g.words.includes(norm(part)));
      const hit=g?g.ids.map(id=>byId(lists.area,id)):/^\d{5}$|^x-/.test(part)?[byId(lists.area,part)].filter(Boolean):exact(lists.area,norm(part));
      if(!hit.length)return{error:"No area '"+part.slice(0,60)+"' in this table. "+(areaDim.fromData?"Use the Dutch or French name of a municipality (as it was called then), 'arrondissement <name>' or a NIS code.":"Choose: "+areaDim.options.map(o=>o[1]).join(", ")+".")};
      settle(areaDim,hit,part,!!g);
    }
  }
  let words=norm(text).split(" ").filter(Boolean);const years=[];
  // Codes with a point ("15.96") are written without one in the PRODCOM table; NACE codes keep it.
  const codes=String(text||"").match(/\b\d{2,8}(?:\.\d{0,2}[A-Z]?)?\b/g)||[];
  const wordDim=t.dims.find(d=>d.words);
  if(wordDim)for(const c of codes){
    if(/^(19|20)\d\d$/.test(c)&&!byId(lists[wordDim.key],c))continue;
    const hit=[c,c.replace(".",""),"prodcom:"+c,"other:"+c].map(id=>byId(lists[wordDim.key],id)).filter(Boolean);
    if(hit.length){settle(wordDim,hit,c);const cw=norm(c).split(" ");for(let i=0;i+cw.length<=words.length;i++)if(cw.every((w,j)=>words[i+j]===w)){words.splice(i,cw.length);break}}
  }
  words=words.filter(w=>!(/^(1[89]|20)\d\d$/.test(w)&&years.push(Number(w))));
  const free=words.map(()=>true);
  for(let n=Math.min(6,words.length);n>=1;n--)for(let i=0;i+n<=words.length;i++){
    if(!free.slice(i,i+n).every(Boolean))continue;
    const phrase=words.slice(i,i+n).join(" ");
    // the whole name first in every dimension: "car" is a vehicle type before it is the start of a make
    for(const [d,start] of [...t.dims.map(d=>[d,false]),...t.dims.filter(d=>d.prefix&&phrase.length>2).map(d=>[d,true])]){
      if(d.inShard||d.words||start&&((t.ignore||[]).includes(phrase)||FILLER.has(phrase)))continue;
      if(d.key==="area"&&areaArg!==undefined)continue;
      const g=Object.values(d.groups||{}).find(g=>g.words.includes(phrase));
      const hit=g?g.ids.map(id=>byId(lists[d.key],id)):d.key==="area"&&/^\d{5}$/.test(phrase)?[byId(lists.area,phrase)].filter(Boolean):exact(lists[d.key],phrase,start);
      // "Opel" is also printed "OPEL OLYMPIA 1200" in 2005 and 2006
      if(hit.length&&d.prefix&&!start)for(const o of exact(lists[d.key],phrase,true))if(!hit.some(h=>h.id===o.id))hit.push(o);
      if(hit.length){settle(d,hit,phrase,!!g);free.fill(false,i,i+n);break}
    }
  }
  // "per municipality" without a name: the national figure is given, and the answer says that a name is needed for one place.
  if(areaDim?.fromData)words.forEach((w,i)=>{if(free[i]&&PLACE_WORDS.has(w)){free[i]=false;if(!chosen.area)notes.push("This is the figure for Belgium. Name a municipality (or 'arrondissement <name>') in area for its own figures; one answer cannot list them all.")}});
  const national=new Set(["belgium","belgie","belgique"]);
  let left=words.filter((w,i)=>free[i]&&!FILLER.has(w)&&!(t.ignore||[]).includes(w)&&!(!areaDim&&national.has(w)));
  if(wordDim&&left.length&&!chosen[wordDim.key]){
    const hits=containing(lists[wordDim.key],left);
    // Several products fit: the one that is named exactly so, else the caller chooses.
    if(hits.length===1){settle(wordDim,hits,left.join(" "));left=[]}
    else if(hits.length)return{candidates:hits,words:left,dim:wordDim};
  }
  const open=t.dims.find(d=>d.inShard);
  if(open){chosen[open.key]=left.length?{words:left}:undefined;left=[]}
  // "since 1969" runs to the last year of the table
  const open_ended=years.length===1&&/\b(?:since|sinds|vanaf|depuis) (?:19|20)\d\d\b/.test(norm(text));
  return{chosen,left,years:years.length?[Math.min(...years),open_ended?null:Math.max(...years)]:null,notes};
}

const parse=(s,index)=>s.split(";").map(p=>{const [period,value,src,page,note]=p.split("~");return{period,value:value===""?null:Number(value),src:Number(src),page,note:note===undefined?null:index.notes[Number(note)]}});

export async function queryTable(assets,args){
  const id=args.dataset,t=HISTORICAL_TABLES[id];
  if(args.scope!==undefined||args.metric!==undefined)return{error:"scope and metric belong to the property, freight and television series. For "+id+" put what you need in select, e.g. select: '"+exampleSelect(id)+"'."};
  const index=await assets.json("/mcp-history/"+id+"/index.json");
  if(!index)return{error:"The historical data are not available."};
  const u=understand(t,index,args.select||"",args.area);
  if(u.error)return{error:u.error};
  if(u.candidates)return{error:"Several entries contain '"+u.words.join(" ")+"'. Call again with one code in select: "+u.candidates.slice(0,25).map(o=>o.label).join("; ")+(u.candidates.length>25?"; and "+(u.candidates.length-25)+" more":"")+"."};
  if(u.left.length)return{error:"Not understood for this table: '"+u.left.join("', '")+"'. "+t.title+". Choices: "+Object.entries(choices(t,index)).map(([k,v])=>k+": "+v).join(" | ")+"."};
  const [lo,hi]=[index.years[0],index.years.at(-1)];
  const from=args.year_from??(args.year_to!==undefined&&args.year_to<lo?args.year_to:u.years?.[0]??lo),to=args.year_to??(args.year_from!==undefined?Math.max(hi,args.year_from):u.years?.[1]??hi);
  if(from>to)return{error:"year_from is after year_to."};
  if(from>hi||to<lo)return{error:t.title+": this table has "+lo+" to "+hi+", nothing for "+(from===to?from:from+"–"+to)+". Figures outside these years are not estimated."};
  const every=args.frequency!==undefined&&args.frequency!=="year";
  if(every&&!index.subannual)return{error:"This table has yearly figures only."};

  // what is selected per dimension, with the assumed choice where the question is silent
  const sel={},assumed=[];let rank=null;
  for(const d of t.dims){
    const c=u.chosen[d.key];
    if(d.inShard){if(c)sel[d.key]=c;else{rank=d.key;sel[d.key]=null}continue}
    if(c?.length){sel[d.key]=c;continue}
    if(d.fallback==="rank"){rank=d.key;sel[d.key]=null}
    else if(d.fallback==="*")sel[d.key]=d.fromData?null:all(index.options[d.key]);
    else if(d.fallback){sel[d.key]=[byId(index.options[d.key],d.fallback)];assumed.push(d.label.toLowerCase()+": "+sel[d.key][0].label)}
    else return{error:"Say which "+d.label.toLowerCase()+" you need in select, e.g. '"+exampleSelect(id)+"'."};
  }
  // which shards hold it
  const pos=k=>t.dims.findIndex(d=>d.key===k),s=t.shard;
  let names=["all"];
  if(s?.hash)names=sel[s.hash[0]].map(o=>areaShard(o.id,s.n));
  else if(s?.prefix)names=sel[t.dims[0].key].map(o=>o.id.slice(0,s.prefix).toLowerCase());
  else if(s?.by)names=s.by.reduce((acc,k)=>acc.flatMap(a=>sel[k].map(o=>a?a+"."+o.id:o.id)),[""]);
  names=[...new Set(names)];
  if(names.length>MAX_SHARDS)return{error:"That is too much for one answer; name fewer areas, animals or products."};
  const shards=(await Promise.all(names.map(n=>assets.json("/mcp-history/"+id+"/"+(every?"s":"y")+"-"+n+".json")))).filter(Boolean);

  const wanted=t.dims.map(d=>sel[d.key]&&!sel[d.key].words?new Set(sel[d.key].map(o=>o.id)):null);
  const modelWords=t.dims.some(d=>d.inShard)&&sel[t.dims.find(d=>d.inShard).key]?.words;
  let found=[];
  for(const shard of shards)for(const key of Object.keys(shard)){
    const k=key.split("|");
    if(!wanted.every((w,i)=>!w||w.has(k[i])))continue;
    if(modelWords){const m=" "+norm(k[pos("model")])+" ";if(!modelWords.every(w=>m.includes(" "+w+" ")||w.length>3&&m.includes(" "+w)))continue}
    found.push({k,raw:shard[key]});
  }
  const label=(d,v)=>d.inShard?v:byId(index.options[d.key],v)?.label||v;
  const describe=k=>Object.fromEntries(t.dims.map((d,i)=>[d.key,label(d,k[i])]));
  const inRange=p=>{const y=Number(p.period.slice(0,4));return y>=from&&y<=to};
  if(!found.length)return{error:modelWords?"No model '"+modelWords.join(" ")+"' for this selection in "+t.title+". Leave the model out to see the most registered ones.":"No released figure for this combination in "+t.title+". It may not have been printed or could not be verified; that is not zero."};

  const base={dataset:id,title:t.title,...(assumed.length?{assumed}:{})};
  const sources=new Set();
  const cite=p=>{const f=index.sources[p.src];if(f)sources.add(f);return[f||"sum of its parts in this table",p.page?Number(p.page)||p.page:null]};
  const facts=[];let body;
  const word=k=>t.dims.map((d,i)=>label(d,k[i])).filter((x,i,a)=>x&&a.indexOf(x)===i).join(", ");

  if(rank){
    // the largest of one year: a list of everything would be hundreds of series
    const ri=pos(rank),rows=[];let year=0;
    for(const f of found){f.points=parse(f.raw,index).filter(p=>inRange(p)&&p.value!==null);if(f.k[ri]!=="all makes")for(const p of f.points)year=Math.max(year,Number(p.period.slice(0,4)))}
    if(!year)return{error:"No released figure for "+(from===to?from:from+"–"+to)+" in this selection; missing is not zero."};
    const period=every?null:String(year);
    const isMake=o=>rank!=="make"||byId(index.options.make,o)?.type!=="country";
    let printedTotal=[];
    for(const f of found){const p=f.points.filter(p=>period?p.period===period:p.period.startsWith(String(year))).at(-1);if(!p)continue;
      if(f.k[ri]==="all makes")printedTotal.push([f,p]);else if(isMake(f.k[ri])&&p.value>0)rows.push([f,p])}
    rows.sort((a,b)=>b[1].value-a[1].value);
    const groups=new Map();for(const r of rows){const g=r[0].k.slice(0,t.dims.length).filter((_,i)=>i!==ri&&t.dims[i].key!=="make").join("|");(groups.get(g)||groups.set(g,[]).get(g)).push(r)}
    const ranking=[...groups.values()].slice(0,6).map(g=>{
      const k=g[0][0].k,context=Object.fromEntries(t.dims.map((d,i)=>[d.key,label(d,k[i])]).filter(([key])=>key!==rank&&key!=="make"));
      const tot=printedTotal.find(([f])=>f.k.every((v,i)=>i===ri||v===k[i]));
      facts.push((every?g[0][1].period:year)+", "+Object.values(context).join(", ")+": most "+(rank==="make"?"by make":"by model")+" were "+g.slice(0,3).map(([f,p])=>(rank==="model"&&pos("make")>=0?label(t.dims[pos("make")],f.k[pos("make")])+" ":"")+label(t.dims[ri],f.k[ri])+" "+say(p.value)).join(", ")+(tot?", of "+say(tot[1].value)+" in all":"")+".");
      return{...context,period:g[0][1].period,...(tot?{printed_total:tot[1].value}:{}),number_listed:g.length,
        columns:[...(rank==="model"?["make"]:[]),rank,"value","source","page"],
        rows:g.slice(0,RANKED).map(([f,p])=>[...(rank==="model"?[label(t.dims[pos("make")],f.k[pos("make")])]:[]),label(t.dims[ri],f.k[ri]),p.value,...cite(p)])};
    });
    if(!ranking.length)return{error:"No released figure for "+year+" in this selection; missing is not zero."};
    if(from!==to)facts.push("This list is for "+year+"; name a "+rank+" in select for its whole series, or set year_from and year_to for another year.");
    body={ranking,unit:t.unit};
  }else{
    const order=t.dims.map(d=>(d.options||[]).map(o=>o[0]));
    let series=found.map(f=>({k:f.k,unit:index.units[Number(f.k.at(-1))],points:parse(f.raw,index)}));
    const has=series.flatMap(s=>s.points.map(p=>Number(p.period.slice(0,4))));
    series=series.map(s=>({...s,points:s.points.filter(inRange)})).filter(s=>s.points.length);
    if(!series.length){const ys=[...new Set(has)].sort((a,b)=>a-b);return{error:"No released figure for "+(from===to?from:from+"–"+to)+" in this selection. Available years: "+ranges(ys)+". Missing is not zero."+(index.subannual&&!every?" Quarterly or monthly figures may exist for it: set frequency to quarter or month.":"")}}
    const at=(s,i)=>{const n=order[i].indexOf(s.k[i]);return n<0?999:n};
    const lead=s=>s.k.includes("total")||s.k.includes("all")?0:1;
    if(t.dims.some(d=>d.fromData&&d.key==="make")||modelWords)series.sort((a,b)=>Math.max(...b.points.map(p=>p.value||0))-Math.max(...a.points.map(p=>p.value||0)));
    else series.sort((a,b)=>lead(a)-lead(b)||order.map((_,i)=>at(a,i)-at(b,i)).find(x=>x)||0);
    const totalSeries=series.length;let n=0;
    const kept=[];for(const s of series){if(kept.length&&(n+s.points.length>MAX_POINTS||kept.length>=MAX_SERIES))break;kept.push(s);n+=s.points.length}
    if(n>MAX_POINTS*1.2)return{error:"That is "+say(n)+" figures; choose fewer years."};
    const seen=new Set(kept.flatMap(s=>s.points.map(p=>Number(p.period.slice(0,4))))),missing=[];
    for(let y=Math.max(from,lo);y<=Math.min(to,hi);y++)if(!seen.has(y))missing.push(y);
    for(const s of kept.slice(0,5)){
      const p=s.points.filter(p=>p.value!==null),a=p[0],z=p.at(-1),name=word(s.k.slice(0,-1));if(!p.length)continue;
      if(p.length===1){facts.push(name+", "+a.period+": "+say(a.value)+" ("+s.unit+").");continue}
      const top=p.reduce((m,r)=>r.value>m.value?r:m),low=p.reduce((m,r)=>r.value<m.value?r:m);
      facts.push(name+": "+say(a.value)+" in "+a.period+", "+say(z.value)+" in "+z.period+" ("+s.unit+")"+(p.length<3?".":"; highest "+say(top.value)+" in "+top.period+", lowest "+say(low.value)+" in "+low.period+"."));
    }
    for(const s of kept)for(const p of s.points)if(p.note&&facts.length<7)facts.push(word(s.k.slice(0,-1))+", "+p.period+": "+(p.value===null?"no figure released; ":"")+p.note+".");
    if(kept.length>5)facts.push((kept.length-5)+" more series are in the answer.");
    if(totalSeries>kept.length)facts.push("Shown: "+kept.length+" of "+totalSeries+" series; name fewer years, or be more specific in select, to see the others.");
    if(missing.length)facts.push("No released figure for "+ranges(missing)+" in this selection; missing is not zero.");
    if(t.mergers&&from<=1976&&to>=1977&&kept.some(s=>s.k[0]!=="01000"&&s.points[0].period<"1977"&&s.points.at(-1).period>="1977"))
      facts.push("On 1 January 1977 some 2,360 municipalities became 596: a jump between 1976 and 1977 can be the merger, not more "+(t.mergers===true?"vehicles":t.mergers)+".");
    body={value_columns:["period","value","source","page","note"],
      series:kept.map(s=>({...describe(s.k),unit:s.unit,values:s.points.map(p=>[p.period,p.value,...cite(p),...(p.note?[p.note]:[])])})),
      coverage:{table_years:lo+"–"+hi,asked:from+"–"+to,...(missing.length?{missing_years:ranges(missing)}:{}),...(index.subannual&&!every?{more_detail:"Quarterly or monthly figures exist: set frequency to quarter or month."}:{})}};
  }
  for(const n of u.notes)facts.push(n);
  if(assumed.length)facts.push("Assumed because the question did not say: "+assumed.join("; ")+".");
  // sources are numbered once: the same few PDF names would otherwise repeat on every figure
  const files=[...sources],no=new Map(files.map((f,i)=>[f,i+1]));
  const number=row=>row.map((c,i)=>typeof c==="string"&&no.has(c)?no.get(c):c);
  if(body.series)for(const s of body.series)s.values=s.values.map(number);
  if(body.ranking)for(const r of body.ranking)r.rows=r.rows.map(number);
  return{key_facts:facts.slice(0,10),...base,...body,sources:Object.fromEntries(files.map(f=>[no.get(f),t.base+f])),notes:t.notes,
    provenance:{source:"Statbel historical publications (archive PDFs)",publisher:"Statbel",processed_by:"Belgium Data Desk (Vecture BV)",processing:"Digitized from the printed tables and released only where printed sums or repeated printings confirm the figure; not an official Statbel distribution",licence:"CC BY 4.0",url:"https://data.vecture.be"+t.page}};
}
function ranges(ys){const out=[];for(const y of ys){const l=out.at(-1);if(l&&l[1]===y-1)l[1]=y;else out.push([y,y])}return out.map(([a,b])=>a===b?String(a):a+"–"+b).join(", ")}
const EXAMPLES={taxable_income:"average income, Gent",population_movement:"births, Gent",vehicle_stock:"cars, Gent",vehicles_by_fuel:"diesel, cars",vehicles_by_age:"cars",cars_by_engine_size:"diesel",cars_by_first_registration:"diesel, Limburg",vehicle_registrations:"cars, Namur",vehicle_registrations_by_make:"Volkswagen, cars",vehicle_registrations_by_fuel:"diesel, cars, Flanders",second_hand_vehicles:"cars, provinces",second_hand_by_fuel:"diesel, cars",second_hand_by_make:"BMW, Antwerp",second_hand_car_models:"Volkswagen Golf, Hainaut",slaughter:"pigs, West Flanders",milk_collection:"all milk, quantity",sea_fishing:"North Sea south, quantity",industrial_production:"1596",industry_activity:"15.2, persons employed"};
export const exampleSelect=id=>EXAMPLES[id];

// ---- from a search question to a table
const VEHICLE=/\b(cars?|vehicles?|trucks?|lorries|motorcycles?|tractors?|voertuig\w*|personenwagens?|\w*wagens?|autos?|vrachtwagens?|motorfiets\w*|motorrijwiel\w*|voitures?|vehicules?|camions?|motos?|wagenpark|automobiles?)\b/;
const SECOND_HAND=/\b(second ?hand|used|tweedehands\w*|occasions?|d occasion)\b/,NEW=/\b(new|newly|nieuwe?|neuf|neuves?|nouvel\w*|registrations?|registered|inschrijving\w*|ingeschreven|immatricul\w*)\b/;
const FUEL=/\b(diesel\w*|petrol|gasoline|benzine\w*|essence|lpg|electric|elektrisch\w*|electriques?|fuels?|brandstof\w*|carburants?)\b/,AGE=/\b(age|ages|old|older|ouderdom|leeftijd|oud|oude|ancienne|anciennete)\b/;
const ENGINE=/\b(engine|cylinder|cilinderinhoud|motorinhoud|cylindree)\b/,MAKE=/\b(makes?|brands?|merk|merken|marques?|automerk\w*)\b/,MODEL=/\b(models?|modellen|modeles?)\b/;
const PROVINCE=/\b(provinc\w*|vlaams brabant|waals brabant|flemish brabant|walloon brabant|brabant|oost vlaanderen|west vlaanderen|east flanders|west flanders|flandre (?:orientale|occidentale)|hainaut|henegouwen|limburg|limbourg)\b/;
const FIRST=/\b(first registration|first registered|eerste inschrijving|premiere immatriculation|bouwjaar)\b/,CAR=/\b(cars?|personenwagens?|autos?|wagens?|dieselwagens?|benzinewagens?|voitures?)\b/;
const PEOPLE=/\b(population|inhabitants|bevolking\w*|inwoner\w*|habitants|births|born|geboorte\w*|geboren|naissances|deaths|died|overlijdens|overleden|sterfgevallen|deces|marriages|huwelijken|mariages|divorces?|echtscheiding\w*)\b/;
const INCOME=/\b(incomes?|taxable|inkomens?|mediaaninkomen|belastbaar|belastbare|revenus?|imposables?)\b/;
/** The table a question is about, by its words; null when the words do not settle it. */
export function tableFor(query){
  const q=norm(query);
  if(/\b(slaughter\w*|slacht\w*|geslacht\w*|abattages?|abattus|abattoirs?)\b/.test(q))return"slaughter";
  if(/\b(milk|melk\w*|lait|laiteries?|dairies|dairy)\b/.test(q)&&/\b(collect\w*|dairies|dairy|laiteries?|melkerij\w*|opgehaald\w*|ophaling|melkophaling)\b/.test(q))return"milk_collection";
  if(/\b(fishing|fish landings?|sea fish\w*|zeevisserij|visserij|visvangst|visgrond\w*|peche)\b/.test(q))return"sea_fishing";
  if(/\bprodcom\b/.test(q))return"industrial_production";
  if(!VEHICLE.test(q)&&INCOME.test(q))return"taxable_income";
  if(!VEHICLE.test(q))return PEOPLE.test(q)?"population_movement":null;
  if(SECOND_HAND.test(q))return MODEL.test(q)?"second_hand_car_models":MAKE.test(q)?"second_hand_by_make":FUEL.test(q)?"second_hand_by_fuel":"second_hand_vehicles";
  if(MODEL.test(q))return null;
  if(CAR.test(q)&&!MAKE.test(q)&&!ENGINE.test(q)&&(FIRST.test(q)||!NEW.test(q)&&PROVINCE.test(q)&&(FUEL.test(q)||AGE.test(q))))return"cars_by_first_registration";
  if(NEW.test(q))return MAKE.test(q)?"vehicle_registrations_by_make":FUEL.test(q)?"vehicle_registrations_by_fuel":"vehicle_registrations";
  return MAKE.test(q)?"vehicle_registrations_by_make":ENGINE.test(q)?"cars_by_engine_size":AGE.test(q)?"vehicles_by_age":FUEL.test(q)?"vehicles_by_fuel":"vehicle_stock";
}
const ENERGY=/\b(gas\w*|gaz|\w*verbruik\w*|consumption|consommations?|electricit\w*|elektriciteit\w*|energ\w*)\b/;
const HISTORIC=/\b(histor\w*|archive\w*|archief\w*|vroeger\w*|ancien\w*|old|past)\b/;
/** The yearly figures of a short answer, so that a question about a change over time can be answered from the search itself (also by apps that still hold an older list of tools). */
function yearly(out){
  const s=out.series||[],points=s.reduce((n,x)=>n+x.values.length,0);
  if(!s.length||s.length>6||points<=s.length||points>200)return{};
  return{series:s.map(({values,...about})=>({...about,values:Object.fromEntries(values.map(v=>[v[0],v[1]]))})),...(out.coverage?.missing_years?{missing_years:out.coverage.missing_years}:{})};
}
/** Points a search to the digitized table that answers it, and answers right away when every word of the question is understood. */
export async function digitizedAnswer(assets,query,results,{year=null}={}){
  const q=norm(query),years=[...q.matchAll(/\b(?:18|19|20)\d\d\b/g)].map(m=>Number(m[0]));if(year)years.push(year);
  if(years.length&&Math.min(...years)>2007)return null;
  const records=results.slice(0,3).map(r=>TABLE_OF_RECORD[r.id]),dated=years.length>0||HISTORIC.test(q);
  // Without a year or a word such as "historical" the question may well be about today: only when an archive table comes first.
  if(!dated&&!records[0])return null;
  // The words name the table; a make or model ("Volkswagen Golf second-hand 2002") is only known to the record the search ranked.
  // Such a record counts only when the question says new or second-hand itself: the table must not decide that silently.
  const named=tableFor(query),fits=x=>x&&(!x.startsWith("second_hand")||SECOND_HAND.test(q))&&(!x.startsWith("vehicle_registrations")||NEW.test(q)||SECOND_HAND.test(q)===false&&named===x);
  const tables=[...new Set([named,...records.filter(fits)].filter(Boolean))].slice(0,3);
  // "gasverbruik per gemeente" shares only "per gemeente" with an archive title: without a subject word of these tables nothing is pointed to.
  const subject=named||VEHICLE.test(q)||PEOPLE.test(q)||INCOME.test(q)||SECOND_HAND.test(q)||MAKE.test(q)||MODEL.test(q);
  if(!subject&&ENERGY.test(q))return null;
  // "castles in Belgium" shares only the country with an archive title
  if(!subject&&!dated&&results[0]?.matches_only)return null;
  // What these tables hold about milk is the quantity collected, not its price.
  if(/\b(prices?|prijs|prijzen|melkprij\w*|prix)\b/.test(q)&&(named||records[0])==="milk_collection")return null;
  let dataset=tables[0]||records.find(Boolean);if(!dataset)return null;
  // Statbel publishes population from 1992 as data, with its own tool: the archive table is only for its own years.
  if(dataset==="population_movement"&&(!years.length||Math.max(...years)<1966||Math.min(...years)>1991))return null;
  // The same for income from 2005.
  if(dataset==="taxable_income"&&(!years.length||Math.max(...years)<1969||Math.min(...years)>2004))return null;
  const select=q.split(" ").filter(w=>!HISTORIC.test(w)&&!/^(data|dataset|datasets|statistics|statistiek|statistieken|statistiques|cijfers|chiffres|many|were|was|there|waren|er|y|avait|il|prodcom|age|ages|ouderdom|leeftijd|fuel|fuels|brandstof|carburant|engine|size|cilinderinhoud|cylindree|most|popular|best|top|selling|sold|meest|populairste|verkochte|populaires?|vendues?|which|when|did|does|pass|passed|overtake|overtook|exceed|exceeded|welk|wanneer|quelle|quand)$/.test(w)).join(" ");
  const span=year?{year_from:year,year_to:year}:{};let out=null;
  // An undated question may be about today: name the table and its years, but do not put an old figure in front.
  if(dated)for(const x of tables){out=await queryTable(assets,{dataset:x,select,...span}).catch(()=>null);if(out&&!out.error){dataset=x;break}out=null}
  const t=HISTORICAL_TABLES[dataset],base={name:"historical_statistics",dataset};
  if(!out)return{related_tool:{...base,why:t.title+". These digitized archive figures can be queried directly: say what you need in select, for example '"+exampleSelect(dataset)+"'. They do not cover recent years."}};
  return{related_tool:{...base,select,...span,why:t.title+": these arguments return the full answer with source pages."},
    digitized_answer:{table:t.title,key_facts:out.key_facts.slice(0,4),...yearly(out),source:"Statbel archive publications, digitized by Belgium Data Desk; confirmed by printed sums or repeated printings, not an official Statbel distribution",page:"https://data.vecture.be"+t.page}};
}
