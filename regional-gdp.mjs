// Regional GDP answers for the dataset search: 'GDP Antwerp', 'bbp per provincie', 'PIB par habitant Hainaut 2020'.
// Figures: public/nbb/regional-gdp-v1.json, built and checked by scripts/build-regional-gdp.mjs from the National Bank's regional accounts.
import { foldPlace, findPlace } from "./place-names.mjs";
const A=(level,parent,nis,en,...names)=>({level,parent,nis,en,names:[en,...names]});
/** NBB area code -> level, the area it is part of, NIS code, names. */
export const AREAS={
  "000":A("country",null,"01000","Belgium","België","Belgique","Belgien"),
  "100":A("region","000","04000","Brussels-Capital Region","Brussels","Brussel","Bruxelles","Brussels Hoofdstedelijk Gewest","Région de Bruxelles-Capitale","Brussels region","Brussels capital"),
  "200":A("region","000","02000","Flanders","Vlaanderen","Flandre","Vlaams Gewest","Flemish Region","Région flamande"),
  "300":A("region","000","03000","Wallonia","Wallonië","Wallonie","Waals Gewest","Walloon Region","Région wallonne"),
  "210":A("province","200","10000","Antwerp","Antwerpen","Anvers"),"220":A("province","200","70000","Limburg","Limbourg"),"230":A("province","200","40000","East Flanders","Oost-Vlaanderen","Flandre orientale"),
  "240":A("province","200","20001","Flemish Brabant","Vlaams-Brabant","Brabant flamand"),"250":A("province","200","30000","West Flanders","West-Vlaanderen","Flandre occidentale"),
  "310":A("province","300","20002","Walloon Brabant","Waals-Brabant","Brabant wallon"),"320":A("province","300","50000","Hainaut","Henegouwen"),"330":A("province","300","60000","Liège","Luik","Lüttich"),
  "340":A("province","300","80000","Luxembourg","Luxemburg"),"350":A("province","300","90000","Namur","Namen"),
  "211":A("district","210","11000","Antwerp","Antwerpen","Anvers"),"212":A("district","210","12000","Mechelen","Malines"),"213":A("district","210","13000","Turnhout"),
  "221":A("district","220","71000","Hasselt"),"222":A("district","220","72000","Maaseik"),"223":A("district","220","73000","Tongeren","Tongres"),
  "231":A("district","230","41000","Aalst","Alost"),"232":A("district","230","42000","Dendermonde","Termonde"),"233":A("district","230","43000","Eeklo"),"234":A("district","230","44000","Ghent","Gent","Gand"),"235":A("district","230","45000","Oudenaarde","Audenarde"),"236":A("district","230","46000","Sint-Niklaas","Saint-Nicolas"),
  "241":A("district","240","23000","Halle-Vilvoorde","Hal-Vilvorde"),"242":A("district","240","24000","Leuven","Louvain"),
  "251":A("district","250","31000","Bruges","Brugge"),"252":A("district","250","32000","Diksmuide","Dixmude"),"253":A("district","250","33000","Ypres","Ieper"),"254":A("district","250","34000","Kortrijk","Courtrai"),"255":A("district","250","35000","Ostend","Oostende","Ostende"),"256":A("district","250","36000","Roeselare","Roulers"),"257":A("district","250","37000","Tielt"),"258":A("district","250","38000","Veurne","Furnes"),
  "321":A("district","320","51000","Ath","Aat"),"322":A("district","320","52000","Charleroi"),"323":A("district","320","53000","Mons","Bergen"),"325":A("district","320","55000","Soignies","Zinnik"),"326":A("district","320","56000","Thuin"),"328":A("district","320","57000","Tournai-Mouscron","Doornik-Moeskroen","Tournai","Doornik","Mouscron","Moeskroen"),"329":A("district","320","58000","La Louvière"),
  "331":A("district","330","61000","Huy","Hoei"),"332":A("district","330","62000","Liège","Luik","Lüttich"),"334":A("district","330","64000","Waremme","Borgworm"),
  "335":A("district","330",null,"Verviers (French-speaking part)","Verviers"),"337":A("district","330",null,"Verviers (German-speaking Community)","German-speaking Community","Communauté germanophone","Duitstalige Gemeenschap","Ostbelgien","Verviers"),
  "341":A("district","340","81000","Arlon","Aarlen"),"342":A("district","340","82000","Bastogne","Bastenaken"),"343":A("district","340","83000","Marche-en-Famenne"),"344":A("district","340","84000","Neufchâteau"),"345":A("district","340","85000","Virton"),
  "351":A("district","350","91000","Dinant"),"352":A("district","350","92000","Namur","Namen"),"353":A("district","350","93000","Philippeville")
};
const LEVELS={province:["province","provinces","provincie","provincies","provincial"],district:["district","districts","arrondissement","arrondissementen","arrondissements"],region:["region","regions","regional","regio","gewest","gewesten"]};
const PER=["capita","inhabitant","inhabitants","inwoner","inwoners","habitant","habitants","head","person","persoon"];
const GERMAN=new Set(["63001","63012","63013","63023","63040","63048","63061","63067","63087"]);
// a different measure than nominal annual GDP: leave those searches to the catalogue
const OTHER=/\b(?:plan|plans|ppas|zoning|bestemmingsplan|historical|history|debt|schuld|dette|deficit|ratio|quarter|quarterly|kwartaal|trimestre|trimestriel|forecast|vooruitzichten|previsions|co2|intensity|real|reeel|volume|constant|deflator|ppp|sector|industry|component|components|share|aandeel|part)\b/;
const NOISE=new Set("the of in per by for and a an what is wat het de van voor en in le la les l du des d par au aux et dans what s show me give figures figure cijfers chiffres data dataset datasets statistics statistieken statistiques total totaal latest current laatste dernier highest lowest hoogste laagste rich richest ranking rank evolution evolutie growth groei croissance year jaar annee annual annuel jaarlijks vs versus compared compare vergelijk between tussen entre met with belge belges belgische belgian ten to".split(" "));
const title=c=>{const a=AREAS[c];return a.level==="province"?a.en+" province":a.level==="district"?a.en+" district":a.en};
const bn=v=>"€"+(v/1000).toLocaleString("en-US",{minimumFractionDigits:1,maximumFractionDigits:1})+" billion",eur=v=>"€"+Math.round(v).toLocaleString("en-US");
/** What a search asks about regional GDP, or null when it is about something else. */
export function gdpIntent(query){
  let q=" "+foldPlace(query)+" ";
  const p=/ (?:gdp|bbp|pib|gross domestic product|bruto binnenlands product|bruto regionaal product|produit interieur brut) /;
  if(!p.test(q)||OTHER.test(q))return null;
  q=q.replace(p," ");
  const years=[...new Set((q.match(/\b(?:19|20)\d{2}\b/g)||[]).map(Number))];q=q.replace(/\b(?:19|20)\d{2}\b/g," ");
  const growth=/\b(?:growth|groei|croissance)\b/.test(q),byName=[];
  // longest names first: 'Vlaams Brabant' before 'Vlaams', 'West Vlaanderen' before 'Vlaanderen'
  const names=Object.entries(AREAS).flatMap(([c,a])=>a.names.map(n=>[foldPlace(n),c])).sort((a,b)=>b[0].length-a[0].length);
  for(const [n] of names){if(!q.includes(" "+n+" "))continue;byName.push([...new Set(names.filter(x=>x[0]===n).map(x=>x[1]))]);q=q.split(" "+n+" ").join(" ").replace(/^ ?| ?$/g," ")}
  const words=q.trim().split(/\s+/).filter(Boolean),level=Object.keys(LEVELS).find(l=>words.some(w=>LEVELS[l].includes(w)))||null,per=words.some(w=>PER.includes(w));
  const rest=words.filter(w=>!NOISE.has(w)&&!PER.includes(w)&&!Object.values(LEVELS).flat().includes(w));
  let municipality=null;
  if(rest.length){
    // GDP does not exist per municipality: name the district the place lies in, and say so
    const f=byName.length?null:findPlace(rest.join(" "))?.place;if(!f)return null;
    const code=f.nis.startsWith("21")?"100":f.nis.startsWith("63")?(GERMAN.has(f.nis)?"337":"335"):Object.keys(AREAS).find(c=>AREAS[c].level==="district"&&AREAS[c].nis?.slice(0,2)===f.nis.slice(0,2));
    if(!code)return null;municipality=f.name;byName.push([code]);
  }
  return{years,areas:byName,level,per,growth,municipality};
}
/** The figures for that search: {key_facts, gdp_figures}. Never another year or another area than asked without saying so. */
export async function gdpAnswer(query,reader){
  const i=gdpIntent(query);if(!i)return null;
  const D=await reader.json("/nbb/regional-gdp-v1.json");if(!D?.areas)return null;
  const [from,to]=D.years,base={source:D.source,url:D.url,retrieved:D.retrieved,years_available:D.years,unit:D.unit};
  if(i.years.length>1)return{key_facts:["Ask for one year at a time; the series runs from "+from+" to "+to+"."],gdp_figures:{status:"one_year_at_a_time",...base}};
  const year=i.years[0]??to;
  if(year<from||year>to)return{key_facts:["The National Bank's regional GDP series used here runs from "+from+" to "+to+"; there is no figure for "+year+"."],gdp_figures:{status:"year_not_available",requested_year:year,...base}};
  const at=(c,y)=>({gdp:D.areas[c].gdp[y-from],per:D.areas[c].per[y-from]});
  const row=c=>{const a=AREAS[c],v=at(c,year),prev=year>from?at(c,year-1):null;return{area:title(c),level:a.level,...(a.nis?{nis_code:a.nis}:{}),gdp_million_eur:v.gdp,gdp_per_inhabitant_eur:v.per,...(prev?{change_on_previous_year_pct:Number(((v.gdp/prev.gdp-1)*100).toFixed(1))}:{})}};
  const prov=D.provisional.includes(year)?" (provisional)":"",facts=[],within=c=>{const out=[];for(let x=c;x;x=AREAS[x].parent)out.push(x);return out};
  let codes;
  const chosen=[...new Set(i.areas.flatMap(set=>{const l=i.level&&set.filter(c=>AREAS[c].level===i.level);return l?.length?l:set}))];
  const scope=chosen.length===1&&i.level&&AREAS[chosen[0]].level!==i.level?chosen[0]:null;
  const list=i.level&&(!chosen.length||scope);
  if(list){
    // Brussels is a region without provinces or districts; it is shown beside them so that the list adds up to Belgium
    codes=Object.keys(AREAS).filter(c=>(AREAS[c].level===i.level||c==="100"&&i.level!=="region")&&(!scope||within(c).includes(scope)));
    if(codes.length<2)return null;
    const rows=codes.map(row),key=i.per?"gdp_per_inhabitant_eur":"gdp_million_eur",other=i.per?"gdp_million_eur":"gdp_per_inhabitant_eur",show=k=>r=>r.area+" "+(k==="gdp_million_eur"?bn(r[k]):eur(r[k]));
    const what={gdp_million_eur:"GDP",gdp_per_inhabitant_eur:"GDP per inhabitant"},order=k=>[...rows].sort((a,b)=>b[k]-a[k]),n=11,cut=rows.length>n?" (highest "+n+" of "+rows.length+")":"";
    for(const k of [key,other])facts.push(what[k]+" in "+year+prov+", by "+i.level+(scope?" in "+title(scope):"")+cut+": "+order(k).slice(0,n).map(show(k)).join("; ")+".");
    const be=at("000",year);facts.push("Belgium: "+bn(be.gdp)+", "+eur(be.per)+" per inhabitant.");
    facts.push(...notes(i,year,from));
    return{key_facts:facts,gdp_figures:{status:"ok",year,...(prov?{provisional:true}:{}),areas:order(key),...base}};
  }
  codes=chosen.length?chosen:["000","200","300","100"];
  if(i.municipality)facts.push("GDP is not published for "+i.municipality+" itself, or for any municipality. These are the figures for the "+(codes[0]==="100"?"region":"district")+" it lies in.");
  const be=at("000",year),ago=year-10>=from?year-10:null;
  for(const c of codes){
    const r=row(c),old=ago&&at(c,ago);
    facts.push(r.area+": GDP "+bn(r.gdp_million_eur)+" in "+year+prov+", "+eur(r.gdp_per_inhabitant_eur)+" per inhabitant"+(c==="000"?"":" ("+Math.round(r.gdp_per_inhabitant_eur/be.per*100)+" % of the Belgian average, "+eur(be.per)+")")+
      (r.change_on_previous_year_pct!=null?"; "+(r.change_on_previous_year_pct>=0?"+":"")+r.change_on_previous_year_pct+" % on "+(year-1):"")+(old?", against "+bn(old.gdp)+" in "+ago:"")+".");
  }
  if(!i.municipality&&codes.length>1&&chosen.length)facts.push(...(new Set(codes.map(c=>AREAS[c].en)).size<codes.length?["The province and the district have the same name; say which one you mean when you quote a figure."]:[]));
  if(!i.municipality&&codes.some(c=>AREAS[c].level==="district"))facts.push("A district (arrondissement) covers the town and the municipalities around it; GDP is not published per municipality.");
  facts.push(...notes(i,year,from));
  return{key_facts:facts,gdp_figures:{status:"ok",year,...(prov?{provisional:true}:{}),areas:codes.map(row),...(codes.length===1?{series:D.areas[codes[0]].gdp.map((v,k)=>({year:from+k,gdp_million_eur:v,gdp_per_inhabitant_eur:D.areas[codes[0]].per[k]}))}:{}),...base}};
}
function notes(i,year){
  return[(i.growth?"This is not economic growth as usually quoted: the changes here are":"Amounts and changes are")+" in current prices, so they include inflation."+" GDP is counted where people work, not where they live: commuters raise the figure per inhabitant of places with many jobs, such as Brussels.",
    ...(year<2010&&year>2002?["The series has a break in 2009; be careful when comparing years before and after it."]:[]),"Source: National Bank of Belgium, regional accounts."];
}
