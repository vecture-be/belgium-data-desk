// Everyday questions for a live reading or a ranking: "weer morgen Brugge", "retards de train Bruxelles", "richest municipality in Belgium".
// As strict as figure-intent.mjs: one known subject, at most one exact place, and nothing else but filler words. Otherwise the question stays a dataset search.
import { reviewedSearchPlace } from "./statbel.mjs";

const fold=s=>String(s??"").toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g,"").replace(/[’'`]/g,"'").replace(/[^a-z0-9']+/g," ").trim();
const SUBJECTS=[
  ["train_punctuality","station","train_punctuality gives how punctual the trains are at a station, on an IC line or on the whole network, up to yesterday.",
    "(?:train|rail) (?:delays?|punctuality)|(?:delays?|punctuality)(?: of| on| for)?(?: the)? trains?|trein(?:en)? (?:vertraging(?:en)?|stiptheid)|treinvertraging(?:en)?|(?:vertraging(?:en)?|stiptheid)(?: van| op)?(?: de| het)? (?:treinen|trein|spoor|nmbs)|(?:retards?|ponctualite)(?: des| de| du)?(?: les?)? (?:trains?|sncb)"],
  ["air_quality","address","air_quality gives the air now, the forecast and the yearly averages at an address or place.",
    "air (?:quality|pollution)|lucht(?:kwaliteit|vervuiling|verontreiniging)|(?:qualite|pollution) de l'air|fijnstof|particules fines|fine dust|smog"],
  ["weather","address","weather gives what KMI measured now and in the last days, and a 48-hour forecast at a place.",
    "weather(?: forecast)?|weer(?:bericht|sverwachting|svoorspelling)?|meteo|temperatuur|temperature"]
].map(([name,argument,why,re])=>({name,argument,why,re:new RegExp("(?:^| )(?:"+re+")(?= |$)")}));
const FILLER=new Set("the of in for at a an is are what was how does do will it be there live current latest now today tonight tomorrow yesterday week weekend this wat is hoe het de van voor in te bij op een er wordt nu vandaag vanavond morgen gisteren deze huidige huidig actuele quel quelle quels est sera la le les l du des de d a au aux en dans pour y t il aujourd'hui demain hier ce cette semaine maintenant actuel actuelle".split(" "));
const filler=w=>!w||FILLER.has(w);
/** Place spellings to try from the words around a subject: names hold filler words too (De Haan, La Louvière). */
function spellings(words){
  let end=words.length;while(end&&filler(words[end-1]))end--;
  const out=[];
  for(let i=0;i<end;i++){out.push(words.slice(i,end).join(" "));const w=words[i];if(/^[dl]'./.test(w)){out.push([w.slice(2),...words.slice(i+1,end)].join(" "));break}if(!filler(w))break}
  return out;
}
const TOWN="(?:municipalit(?:y|ies)|gemeenten?|communes?|towns?|villages?|cit(?:y|ies))";
const RANKS=[
  ["income_per_inhabitant","highest","(?:richest|wealthiest|rijkste) "+TOWN+"|"+TOWN+" (?:les? |la )?plus riches?|highest income "+TOWN],
  ["income_per_inhabitant","lowest","(?:poorest|armste) "+TOWN+"|"+TOWN+" (?:les? |la )?plus pauvres?|lowest income "+TOWN],
  ["population","highest","most (?:populous|populated) "+TOWN+"|"+TOWN+" (?:met de meeste inwoners|(?:les? |la )?plus peuplees?)"],
  ["population","lowest","least (?:populous|populated) "+TOWN+"|"+TOWN+" (?:met de minste inwoners|(?:les? |la )?moins peuplees?)"]
].map(([rank_by,order,re])=>({rank_by,order,re:new RegExp("(?:^| )(?:"+re+")(?= |$)")}));
const split=(q,m)=>{const before=q.slice(0,m.index).trim().split(" "),after=q.slice(m.index+m[0].length).trim().split(" ");return before.every(filler)?after:after.every(filler)?before:null};

/** {name, why, arguments} for such a question, or null. */
export async function placeRoute(query,reader){
  const q=fold(query);if(!q||q.length>120)return null;
  const find=async words=>{for(const p of spellings(words)){const place=await reviewedSearchPlace(reader,p);if(place)return{...place,requested:p}}return null};
  for(const r of RANKS){
    const m=r.re.exec(q);if(!m)continue;
    const rest=split(q,m);if(!rest)return null;
    const place=rest.every(filler)?{type:"country",requested:"Belgium"}:await find(rest);
    if(!place||place.type==="municipality")return null;
    return{name:"belgian_statistics",why:"belgian_statistics ranks the municipalities by "+(r.rank_by==="population"?"population":"average net taxable income per inhabitant")+", from Statbel's figures.",rank_by:r.rank_by,within:place.requested,order:r.order};
  }
  for(const s of SUBJECTS){
    const m=s.re.exec(q);if(!m)continue;
    const rest=split(q,m);if(!rest)return null;
    if(rest.every(filler))return{name:s.name,why:s.why};
    const place=await find(rest);if(!place)return null;
    // A region or province is too large for one reading: the tool is named and the caller picks the place. Brussels works as a place.
    const point=place.type==="municipality"||/^(?:brussels?|bruxelles)$/.test(place.requested);
    return{name:s.name,why:s.why,...(point?{[s.argument]:place.requested}:{})};
  }
  return null;
}
