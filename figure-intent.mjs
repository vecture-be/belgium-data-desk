// Everyday questions for one official figure, in Dutch, French and English: "huizenprijs Gent", "revenu moyen à Liège", "how many people live in Mons".
// Strict on purpose: one known subject, at most one year, one exact place, and nothing else but filler words. Any word left over means no answer,
// so "house price index Ghent" or "population density Leuven" stays a search for datasets.
import { reviewedSearchPlace } from "./statbel.mjs";

const fold=s=>String(s??"").toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g,"").replace(/[’'`]/g,"'").replace(/[^a-z0-9']+/g," ").trim();
const HOUSE="houses?|huis|huizen|maisons?",FLAT="apartments?|flats?|appartement(?:en|s)?",ANY="homes?|property|properties|real estate|woning(?:en)?|vastgoed|immo|immobilier|logements?";
const PRICE=[
  `(${HOUSE}|${FLAT}|${ANY})(?: sales?| selling)? prices?`,`prices? (?:of |for )?(?:an? |the )?(${HOUSE}|${FLAT}|${ANY})`,
  `(huis|huizen|appartement(?:en|s)?|woning(?:en)?) (?:verkoop)?(?:prijs|prijzen)`,`(huis|huizen|appartements?|woning|vastgoed|immo)(?:verkoop)?(?:prijs|prijzen)`,`(?:prijs|prijzen|verkoopprijs|verkoopprijzen)(?: van| voor)?(?: een| het| de)? (${HOUSE}|${FLAT}|${ANY})`,
  `prix(?: de vente)?(?: des| de| du| d'une| d'un| d'| de l'| de la| une| un)? ?(${HOUSE}|${FLAT}|${ANY})`,
  `how much (?:is|are|does|do) (?:an? |the )?(${HOUSE}|${FLAT}|${ANY})(?: cost)?`,`what does an? (${HOUSE}|${FLAT}|${ANY}) cost`,
  `(?:hoeveel|wat) kost(?:en)?(?: een| de)? (${HOUSE}|${FLAT}|${ANY})`,`combien (?:coute|coutent|vaut)(?: une| un| les)? (${HOUSE}|${FLAT}|${ANY})`
].map(x=>new RegExp("(?:^| )"+x+"(?= |$)"));
const POPULATION=[
  "how many (?:people|inhabitants|residents)(?: live| are there)?","number of (?:people|inhabitants|residents)","population","inhabitants",
  "hoeveel (?:inwoners|mensen)(?: heeft| telt| wonen er| wonen)?","aantal inwoners","inwonersaantal","inwoners","bevolking(?:saantal|scijfers)?",
  "combien d'habitants(?: y a t il| compte)?","combien de (?:personnes|gens)(?: vivent| habitent)?","nombre d'habitants","habitants"
];
const INCOME=["(?:net )?(?:taxable )?incomes?(?: per (?:inhabitant|capita|person|head))?","(?:netto )?(?:belastbaar )?inkomens?(?: per (?:inwoner|persoon|hoofd))?","revenus?(?: net)?(?: imposable)?(?: par (?:habitant|personne|tete))?"];
// Rents are held for all dwellings together, so a question about an apartment or a house is left to the tool itself.
const RENT=["(?:median |monthly )?rents?(?: prices?)?","(?:mediane )?huurprij(?:s|zen)","loyers?(?: medians?)?"];
const LABOUR=["(?:un)?employment(?: rate)?","werkloosheid(?:sgraad|scijfers?|spercentage)?","tewerkstellingsgraad","(?:taux de )?chomage","taux d'emploi"];
const one=l=>new RegExp("(?:^| )(?:"+l.join("|")+")(?= |$)"),POP=one(POPULATION),REN=one(RENT),INC=one(INCOME),LAB=one(LABOUR);
const FILLER=new Set("the of in for at a an is are what was does do have has there live current latest now today average mean median typical wat is hoe hoog het de van voor in te bij op een heeft telt er huidige huidig actuele nu gemiddeld gemiddelde mediaan mediane doorsnee quel quelle quels est sont la le les l du des de d a au aux en dans pour compte y t il actuel actuelle moyen moyenne moyens median mediane".split(" "));
// Income is held as an average and sale prices as a median: a question for the other one is not answered with it.
const OTHER={income:/\b(?:median|mediane|mediaan)\b/,price:/\b(?:average|mean|gemiddelde?|moyen|moyenne|moyens)\b/,rent:/\b(?:average|mean|gemiddelde?|moyen|moyenne|moyens)\b/};
const years=q=>[...new Set((q.match(/\b(?:19|20)\d{2}\b/g)||[]).map(Number))];

/** {subject, year, type, places: spellings to try} or null. */
export function readFigureQuestion(query){
  let q=fold(query);if(!q||q.length>120)return null;
  const ys=years(q);if(ys.length>1)return null;
  q=q.replace(/\b(?:19|20)\d{2}\b/g," ").replace(/\s+/g," ").trim();
  let subject,m,type;
  for(const r of PRICE)if(m=r.exec(q)){subject="price";const w=m[1];type=/^(?:hous|hui|maison)/.test(w)?"house":/^(?:apart|appart|flat)/.test(w)?"apartment":null;break}
  if(!m&&(m=REN.exec(q)))subject="rent";
  if(!m&&(m=INC.exec(q)))subject="income";
  if(!m&&(m=LAB.exec(q)))subject="labour";
  if(!m&&(m=POP.exec(q)))subject="population";
  if(!m||OTHER[subject]?.test(q)||subject==="labour"&&ys.length)return null;
  const filler=w=>!w||FILLER.has(w),before=q.slice(0,m.index).trim().split(" "),after=q.slice(m.index+m[0].length).trim().split(" ");
  const side=before.every(filler)?after:after.every(filler)?before:null;if(!side||side.every(filler))return null;
  // place names contain filler words too (De Haan, La Louvière): try the name before each word that is dropped
  const places=[];let end=side.length;while(end>1&&filler(side[end-1]))end--;
  for(let i=0;i<end;i++){places.push(side.slice(i,end).join(" "));const w=side[i];if(/^[dl]'./.test(w)){places.push([w.slice(2),...side.slice(i+1,end)].join(" "));break}if(!filler(w))break}
  return{subject,year:ys[0]??null,type:type??null,places};
}
/** The answer tool and complete arguments for such a question, or null. */
export async function figureRoute(query,reader){
  const f=readFigureQuestion(query);if(!f)return null;
  let place=null;for(const p of f.places)if(place=await reviewedSearchPlace(reader,p)){place={...place,requested:p};break}
  if(!place||f.subject==="labour"&&!["region","country"].includes(place.type))return null;
  const places=[place.requested],base={places,verified_place:place};
  if(f.subject==="price")return{name:"real_estate_prices",why:"For what homes sell for in a place, real_estate_prices answers with Statbel's median sale prices.",...base,...(f.type?{type:f.type}:{}),...(f.year?{year:f.year}:{})};
  if(f.subject==="rent")return{name:"real_estate_prices",why:"For rents, real_estate_prices with market 'rent' answers with FPS Finance's median rent of registered leases.",...base,market:"rent",...(f.year?{year:f.year}:{})};
  const why={population:"belgian_statistics gives Statbel's population for this place.",income:"belgian_statistics gives Statbel's average net taxable income per inhabitant for this place.",labour:"belgian_statistics gives the latest quarterly Labour Force Survey rates for Belgium and its regions."}[f.subject];
  return{name:"belgian_statistics",why,topic:f.subject,...base,...(f.year?{[f.subject==="income"?"income_year":"year"]:f.year}:{})};
}
