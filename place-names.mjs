// A bare place name ("Namur", "2600 Berchem", "Jambes") as one inhabited point. The address services know streets and buildings, but no Walloon
// town, and they rank a street called 'Porte de Namur' above the city. place-centres.mjs has every municipality and former municipality.
import { MUNICIPALITIES, PARTS } from "./place-centres.mjs";
export const foldPlace=s=>String(s??"").normalize("NFKD").replace(/[\u0300-\u036f]/g,"").toLowerCase().replace(/[^a-z0-9]+/g," ").trim();
const ENGLISH={"21004":["Brussels","City of Brussels","Brussels City","Brussel-Stad","Bruxelles-Ville"],"31005":["Bruges"],"44021":["Ghent"],"11002":["Antwerp"],"35013":["Ostend"],"33011":["Ypres"]};
// first digits of a postcode -> provinces (first digits of the NIS code) it can lie in; only used to choose between namesakes
const POSTAL=[[/^1/,/^2/],[/^2/,/^(1|46)/],[/^3[0-4]/,/^2/],[/^3/,/^7/],[/^4/,/^6/],[/^5/,/^9/],[/^6[0-5]/,/^5/],[/^6/,/^8/],[/^7/,/^5/],[/^8/,/^3/],[/^9/,/^4/]];
let INDEX=null;
function index(){
  if(INDEX)return INDEX;
  const municipal=new Map(),part=new Map(),byNis=new Map();
  const add=(m,name,v)=>{const k=foldPlace(name);if(!k)return;const l=m.get(k)||m.set(k,[]).get(k);if(!l.includes(v))l.push(v)};
  for(const [nis,nl,fr,de,pop,x,y] of MUNICIPALITIES){
    const v={kind:"municipality",nis,name:nl===fr?nl:nl+" / "+fr,municipality:nl,pop,x,y};byNis.set(nis,v);
    for(const n of [nl,fr,de,...(ENGLISH[nis]||[])])add(municipal,n,v);
  }
  for(const [nis,name,fr,pop,x,y] of PARTS){const v={kind:"part",nis,name:fr?name+" / "+fr:name,municipality:byNis.get(nis).municipality,pop,x,y};for(const n of [name,fr])add(part,n,v)}
  return INDEX={municipal,part};
}
/** 'Namur, Belgium' and '5000 Namur' -> {name,postcode}; null for anything that is more than a place name. */
export function barePlace(address){
  const s=String(address||"").trim().replace(/\s*,\s*(belgium|belgi[eë]|belgique|belgien)$/iu,""),m=s.match(/^(?:(?:B-)?(\d{4})\s+)?([^\d,]+)$/iu);
  return m?{name:m[2].trim(),postcode:m[1]||null}:null;
}
/** {place, others} for a known name, {ambiguous:[...]} when namesakes are of similar size, null when unknown. */
export function findPlace(address){
  const b=barePlace(address);if(!b)return null;
  const {municipal,part}=index(),k=foldPlace(b.name);let found=municipal.get(k)||part.get(k);if(!found)return null;
  // 'Limburg' nearly always means the province, not the small town of Limbourg near Verviers
  if(k==="limburg"&&!b.postcode)return{ambiguous:[...found,...municipal.get("hasselt")]};
  if(b.postcode){const zone=POSTAL.find(([p])=>p.test(b.postcode))?.[1];
    // a postcode can point to a smaller part-town with the name of a municipality elsewhere
    found=[...(municipal.get(k)||[]),...(part.get(k)||[])].filter(v=>zone?.test(v.nis));if(!found.length)return null}
  found=[...found].sort((a,b)=>b.pop-a.pop);
  if(found.length>1&&found[0].pop<10*found[1].pop&&!(b.postcode&&found[0].kind==="municipality"&&found[1].kind==="part"))return{ambiguous:found};
  return{place:found[0],others:found.slice(1),postcode:b.postcode};
}
/** 'Berchem' within 'Antwerpen' -> that part-town, in the shape of findPlace; null when the municipality has no such part. */
export function placeWithin(part,municipality){
  const {municipal,part:parts}=index(),nis=new Set((municipal.get(foldPlace(municipality))||[]).map(v=>v.nis));
  const found=(parts.get(foldPlace(part))||[]).filter(v=>nis.has(v.nis));
  return found.length===1?{place:found[0],others:[],postcode:null}:null;
}
export const describePlace=v=>v.kind==="part"?v.name+" (part of "+v.municipality+")":v.name;
/** Today's municipalities that a former municipality or part-town of this name belongs to, largest part first: 'Berchem' -> Antwerpen, Kluisbergen. */
export function partOf(name){
  const b=barePlace(name);if(!b)return[];
  return[...new Set([...(index().part.get(foldPlace(b.name))||[])].sort((x,y)=>y.pop-x.pop).map(v=>v.municipality))];
}
