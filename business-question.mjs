// Questions of someone starting or judging a business: "faillites horeca Liège Namur", "how many restaurants in Gent".
// The first goes to bankruptcy_statistics with the sector and place filled in, the second to belgian_statistics.
import { foldQuestion as fold, placesIn } from "./tax-question.mjs";

const BANKRUPT=/\b(?:bankrupt(?:cy|cies)?|faillissement(?:en)?|failliet(?:e)?|faillites?)\b/;
// A rate, a procedure or a single company is not in the monthly counts.
const NOT_COUNTS=/\b(?:rates?|taux|percentages?|ratio|weekly|wekelijks\w*|hebdomadaires?|law|loi|wet|court|tribunal|rechtbank|procedures?|curator\w*|curateurs?|aangifte|personal|personnelles?|persoonlijke?)\b/;
const SECTORS=[
  ["I","horeca|restaurants?|restauration|restauratie|cafes?|bars?|hotels?|eetgelegenhe(?:id|den)|catering|hospitality|frituren|friteries?"],
  ["F","construction|bouw|bouwsector|bouwbedrijven|building"],
  ["G","retail|detailhandel|kleinhandel|winkels?|shops?|magasins?|commerces?"],
  ["H","transports?|logistics?|logistiek|logistique"],
  ["C","industrie|industry|manufacturing|industriele?"]
].map(([code,re])=>[code,new RegExp("\\b(?:"+re+")\\b","g")]);
// Any other word left over ("excluding", "per inhabitant", a month) is a selection the route does not make: then it stays a search.
const SMALL=new Set("the of in for at a an and or is are were was there how many much number count went go gone have has had did since de het van voor in te op een en of er zijn is was waren gingen gaan hoeveel aantal sinds le la les l du des d au aux dans pour et ou a ont fait font sont combien nombre y t il depuis belgium belgie belgique sector secteur statistics statistieken statistiques gemeente commune ville stad city town".split(" "));
const YEAR=/\b(?:19|20)\d{2}\b/g;
const monthsBack=n=>{const d=new Date();d.setUTCDate(1);d.setUTCMonth(d.getUTCMonth()-n);return d.toISOString().slice(0,7)};

/** bankruptcy_statistics with its arguments for a question about bankruptcies in a sector or place, or null. */
export async function bankruptcyRoute(query,reader){
  let q=fold(query);if(!q||q.length>200||!BANKRUPT.test(q)||NOT_COUNTS.test(q))return null;
  const years=[...new Set(q.match(YEAR)||[])].map(Number);if(years.length>1||years[0]<2005||years[0]>new Date().getUTCFullYear())return null;
  q=q.replace(YEAR," ").replace(new RegExp(BANKRUPT.source,"g")," | ");
  const found=SECTORS.filter(([,re])=>q.search(re)>=0);if(found.length>1)return null;
  if(found.length)q=q.replace(found[0][1]," | ");
  const places=await placesIn(q,reader,["municipality","province","region"]);if(!places.length&&!found.length)return null;
  let rest=" "+q.replace(/\b([dl])'/g," ").replace(/\|/g," ").replace(/\s+/g," ").trim()+" ";for(const p of places)rest=rest.replace(" "+p.requested+" "," ");
  if(rest.trim().split(" ").some(w=>w&&!SMALL.has(w)))return null;
  const [first,...others]=places,now=new Date().getUTCFullYear();
  return{name:"bankruptcy_statistics",...(first?{geography_level:first.type,area:first.nis_code}:{geography_level:"country"}),...(found.length?{nace_section:found[0][0]}:{}),
    ...(years.length?{month_from:years[0]+"-01",...(years[0]<now?{month_to:years[0]+"-12"}:{})}:{month_from:monthsBack(12)}),
    ...(first?{place:first.place}:{}),...(others.length?{same_question_for:others.map(p=>({geography_level:p.type,area:p.nis_code,place:p.place}))}:{}),
    why:"bankruptcy_statistics gives Statbel's monthly bankruptcies for one place at a time"+(found[0]?.[0]==="I"?". Section I is accommodation and food service together; restaurants are not separate":found.length?", for the whole sector (NACE section "+found[0][0]+")":"")+"."};
}

const EATING=/\b(?:restaurants?|horecazaken|horeca zaken|horecabedrijven|eetgelegenheden|eating places|places to eat|(?:etablissements|commerces) horeca|horeca (?:businesses|establishments|etablissements)|frituren|friteries|chip shops|snack ?bars?)\b/;
const COUNT=/\b(?:how many|number of|count of|hoeveel|aantal|combien|nombre|per gemeente|par commune|(?:by|per) (?:municipality|commune)|par habitants?|per inwoners?|per 1000|pour 1000)\b/;
const NOT_PLACES=/\b(?:inspect\w*|controles?|hygiene|smileys?|workers?|werknemers|personeel|travailleurs|jobs?|employe\w*|omzet|turnover|chiffre|prices?|prix|prij[sz]\w*|michelin|sociaux|social\w*|sociale|scol\w+|school\w*|visitors?|bezoekers|visiteurs|closed|gesloten|fermes?|(?:19|20)\d{2})\b/;
/** belgian_statistics for "how many restaurants in ...", or null. */
export async function eatingPlacesRoute(query,reader){
  const q=fold(query);if(!q||q.length>200||!EATING.test(q)||!COUNT.test(q)||BANKRUPT.test(q)||NOT_PLACES.test(q))return null;
  const places=await placesIn(q.replace(EATING," | ").replace(COUNT," | "),reader);
  return{name:"belgian_statistics",topic:"profile",...(places.length?{places:places.map(p=>p.requested)}:{}),
    why:"belgian_statistics counts the places that serve meals in a municipality (restaurants and similar, chip shops, pita bars) from the food agency's register, with the number per 1,000 inhabitants."+(places.length?"":" Give up to ten municipalities.")};
}

// Which lists the food agency publishes on its inspections: asked with a place, "results" or "per municipality", it is still the same question.
const INSPECT=/^(?:inspect\w+|controles?|voedselcontroles?|voedselinspecties?|hygieneinspecties|contrôles?)$/,ABOUT=/^(?:favv|afsca|fasfc|restaurants?|horeca)$/;
const PLAIN=/^(?:van|de|du|des|la|le|les|l|d|the|by|of|in|a|au|aux|en|et|and|for|pour|per|par|voor|bij|results?|resultats?|resultaten|resultaat|scores?|reports?|rapports?|rapporten|municipality|gemeente|commune|food|safety|hygiene|voedsel|voedselveiligheid|belgium|belgique|belgie|smileys?)$/;
export async function inspectionQuestion(query,reader){
  const words=fold(query).split(/[ ']+/).filter(Boolean);
  if(words.length>14||!words.some(w=>INSPECT.test(w))||!words.some(w=>ABOUT.test(w)))return false;
  const rest=words.filter(w=>!INSPECT.test(w)&&!ABOUT.test(w)&&!PLAIN.test(w));if(!rest.length)return true;if(rest.length>4)return false;
  return(await placesIn(rest.join(" "),reader)).reduce((n,p)=>n+p.requested.split(" ").length,0)===rest.length;
}
const RENT=/\b(?:rents?|huur|huurprij[sz]\w*|loyers?)\b/,BUSINESS=/\b(?:commercia(?:l|ux|les?)|shops?|retail|offices?|winkel(?:s|pand|panden|ruimte)?|handels(?:pand|panden|ruimte|zaak|huur)|kantoor(?:ruimte)?|kantoren|bureaux?|magasins?|horeca(?:pand|zaak)?|restaurants?)\b/;
/** Rents of shops, offices and restaurants: the figures held here are for homes. */
export const businessRentQuestion=query=>{const q=fold(query);return RENT.test(q)&&BUSINESS.test(q)&&!/\bcharges\b/.test(q)};
