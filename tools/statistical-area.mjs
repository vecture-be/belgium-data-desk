// A place name or REFNIS code -> the statistical area a table is keyed by. Names only resolve exactly (statbel.mjs); nothing is guessed.
import { _statbelPlaces } from "../statbel.mjs";
import { AREAS } from "../regional-gdp.mjs";
import { foldPlace } from "../place-names.mjs";
const DISTRICT=/^(?:arrondissement|district|arr)\s+(?:of\s+|de\s+|d\s+|du\s+|van\s+)?|\s+(?:district|arrondissement)$/g;
// Verviers has two parts in the National Bank's list; Statbel's district is one
const DISTRICTS=[...Object.values(AREAS).filter(a=>a.level==="district"&&a.nis),{level:"district",nis:"63000",en:"Verviers",names:["Verviers"]},{level:"district",nis:"21000",en:"Brussels-Capital",names:["Brussel-Hoofdstad","Bruxelles-Capitale","Brussels","Brussel","Bruxelles"]}];
const district=name=>{const q=foldPlace(name).replace(DISTRICT,"").trim();return DISTRICTS.find(a=>a.names.concat(a.en).some(n=>foldPlace(n)===q))};
export function areaName(level,code,places=null){
  if(level==="country")return"Belgium";
  if(level==="municipality"){const p=places?.[code];return p?p.nl===p.fr?p.nl:p.nl+" / "+p.fr:null}
  if(level==="district"){const d=DISTRICTS.find(a=>a.nis===code);return d?d.en+" district":null}
  const a=Object.values(AREAS).find(x=>x.level===level&&x.nis===code);return a?a.en+(level==="province"?" province":""):null;
}
/** {level, code, note?} or {error}. `level` is optional: without it the name decides, as in belgian_statistics (a town before its province). */
export async function statisticalArea(assets,raw,level=null){
  const text=String(raw??"").trim().slice(0,80);if(!text)return{error:"Give a place name or a five-digit REFNIS code."};
  const isDistrict=level==="district"||!level&&foldPlace(text).replace(DISTRICT,"")!==foldPlace(text);
  if(isDistrict){const d=district(text);return d?{level:"district",code:d.nis}:{error:"No arrondissement (district) named '"+text+"'. Districts: "+DISTRICTS.map(x=>x.en).join(", ")+"."}}
  const P=await _statbelPlaces.places(assets);if(!P)return{error:"The place list could not be read; give the five-digit REFNIS code."};
  const r=_statbelPlaces.resolvePlace(P,level==="municipality"?"gemeente "+text.replace(/^(?:gemeente|municipality of|commune de)\s+/i,""):text,{preferArea:!!level&&level!=="municipality"});
  if(r.error)return level==="municipality"?_statbelPlaces.resolvePlace(P,text).error?_statbelPlaces.resolvePlace(P,text):{error:"'"+text+"' is not a municipality."}:r;
  if(level&&r.type!==level)return{error:"'"+text+"' is a "+r.type+", not a "+level+": leave geography_level out or set it to "+r.type+"."};
  return{level:r.type,code:r.type==="country"?"01000":r.key,...(r.merged_from?{merged_from:r.merged_from}:{}),...(r.note?{note:r.note}:{})};
}
