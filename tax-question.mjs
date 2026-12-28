// Questions about what a municipality taxes: "Which has the lowest municipal tax, Aalst or Geraardsbergen?", "opcentiemen Gent",
// "taxe communale à Namur". belgian_statistics gives the rates with the income figures; this recognises the question and its places.
import { reviewedSearchPlace } from "./statbel.mjs";

const fold=s=>String(s??"").toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g,"").replace(/[’`]/g,"'").replace(/[^a-z0-9']+/g," ").trim();
const TAX=new RegExp("(?:^| )(?:gemeentebelasting(?:en)?|opcentiemen|aanvullende (?:gemeentebelasting|personenbelasting)|gemeentelijke (?:belasting(?:en)?|opcentiemen)|(?:municipal|local|communal) (?:income |property )?(?:tax(?:es)?|surcharges?)(?: rates?)?|"
  +"taxes? (?:communales?|additionnelles?)|impots? communa(?:l|ux)|(?:centimes )?additionnels(?: communaux)?)(?= |$)");
// Other municipal taxes and other questions about them, which these two rates do not answer.
const OTHER=/\b(?:afval\w*|waste|dechets|toerist\w*|tourist|tourism|touristes?|sejour|leegstand\w*|vacan\w+|parking|parkeer\w*|parkeren|hond\w*|dogs?|chiens?|tweede verblijf\w*|second (?:home|residence)s?|secondaires?|revenue|opbrengst\w*|ontvangsten|recettes|provincia\w+|provinciale?s?)\b/;
const MAX_WORDS=5;

/** {name, why, places, topic} for such a question that names at least one municipality, or null. */
export async function taxRoute(query,reader){
  const q=fold(query);if(!q||q.length>200||!TAX.test(q)||OTHER.test(q)||/\b(?:19|20)\d{2}\b/.test(q))return null;
  const words=q.replace(TAX," | ").replace(/\b([dl])'/g," ").trim().split(/\s+/),places=[],seen=new Set();
  for(let i=0;i<words.length&&places.length<6;i++)for(let n=Math.min(MAX_WORDS,words.length-i);n>0;n--){
    const text=words.slice(i,i+n).join(" ");if(text.includes("|")||n===1&&text.length<4||/^(?:gemeente|stad|commune|ville|municipality|town|city|per|par|in|of|van|de|or|en|et)\b/.test(text)&&n>1&&!/^de (?:haan|panne|pinte)$/.test(text))continue;
    const place=await reviewedSearchPlace(reader,text);if(!place||place.type!=="municipality")continue;
    if(!seen.has(place.nis_code)){seen.add(place.nis_code);places.push(text)}
    i+=n-1;break;
  }
  if(!places.length)return null;
  return{name:"belgian_statistics",topic:"income",places,why:"belgian_statistics gives the municipal surcharge on income tax for each municipality and, in Flanders, on property tax (opcentiemen), with the assessment year."};
}
