// Geographic catalogue discovery evidence, not proof of row-level coverage.
// Only explicit region labels, unambiguous publisher identities or a title
// naming a region qualify. A distributing portal is not the producer.
const fold=s=>String(s??"").normalize("NFKD").replace(/[\u0300-\u036f]/g,"").toLowerCase().replace(/[^a-z0-9]+/g," ").trim();
const REGIONS={
 brussels:/\b(?:brussels|brussel|bruxelles|brussels capital|brussels hoofdstedelijk gewest|region bruxelloise|bruxellois(?:e|es)?|brusselse)\b/,
 flanders:/\b(?:flanders|vlaanderen|vlaams(?:e)?|flandre|flamand(?:e)?|flemish)\b/,
 wallonia:/\b(?:wallonia|wallonie|wallon(?:ne)?|waals(?:e)?|walloon)\b/
};
const matches=s=>Object.entries(REGIONS).filter(([,re])=>re.test(fold(s))).map(([k])=>k);
const PUB={
 brussels:/^(?:bruxelles environnement|leefmilieu brussel|brussels environment|brussels mobility|bruxelles mobilite|brussel mobiliteit|hydria|paradigm|perspective brussels|perspective bruxelles|city of brussels|ville de bruxelles|stad brussel)$/,
 flanders:/^(?:flanders environment agency|vlaamse milieumaatschappij|vmm|departement omgeving|agentschap wegen en verkeer|agentschap digitaal vlaanderen|databank ondergrond vlaanderen|city of ghent|stad gent)$/,
 wallonia:/^(?:spw(?: .*)?|service public de wallonie(?: spw)?|iweps(?: walstat)?)$/
};
const SUBJECTS=new Set(["roadnoiseexposure","soilconditioninventory","floodhazardconcept","greenspaceconcept","publicgreenspaceconcept","urbanheatconcept","impervioussurfaceconcept","energycertificateconcept","householdwasteconcept","floodriskconcept","treeinventoryconcept","groundwaterlevelconcept","environmentalpermitconcept","noisestationconcept","noiseobservationconcept","surfacewaterqualityconcept","groundwaterqualityconcept"]);
export function requestedRegion(q){
 const rs=matches(q);
 return rs.length===1?rs[0]:null;
}
// Explicit regional phrases are one geographic selection, not additional
// unrelated lexical qualifiers. Preserve city names and comparisons.
export function normalizeEnvironmentalGeography(normalized,raw){
 if(!String(normalized).split(/\s+/).some(t=>SUBJECTS.has(t))||!requestedRegion(raw))return normalized;
 return String(normalized).replace(/\b(?:brussels capital region|brussels capital|region de bruxelles capitale|region bruxelles capitale|region bruxelloise|brussels hoofdstedelijk gewest|brussels gewest)\b/g,"brussels")
  .replace(/\b(?:vlaams gewest|region flamande|flemish region)\b/g,"flanders")
  .replace(/\b(?:waals gewest|region wallonne|walloon region)\b/g,"wallonia");
}
export function regionalToolBlocked(query,name){
 return matches(query).some(region=>regionBlocksTool(region,name));
}
export function environmentalRegionIntent(q,tokens){
 // An exclusion or comparison is not a request for the excluded region.
 if(/\b(?:except|excluding|outside|without|hors|sauf|sans|behalve|buiten|zonder|exclusief)\b/.test(fold(q)))return null;
 return tokens.some(t=>SUBJECTS.has(t))?requestedRegion(q):null;
}
export function regionalCatalogueEvidence({geography,title,publisher}={}){
 const g=matches(geography);
 if(g.length)return g;
 const p=Object.entries(PUB).filter(([,re])=>re.test(fold(publisher))).map(([k])=>k);
 // A regional publisher can describe another region. Do not assign a
 // competing title to the publisher's region on publisher identity alone.
 const t=matches(title);
 if(p.length&&t.length&& !p.every(r=>t.includes(r)))return [];
 return t.length?t:p;
}
export const regionPostingKey=region=>"~cataloguegeo"+region;
export function regionBlocksTool(region,name){
 return (region==="brussels"||region==="wallonia")&&["flood_risk","subsurface_at_location","search_subsurface","river_levels","heritage_at_location","zoning_at_location"].includes(name);
}

// A title naming a map/model vintage establishes an edition label only.
// Do not use this as a covers_year observation facet or a validity period.
export function mapEditionEvidence(title,years){
 const t=fold(title);
 const m=/^(?:inspire )?(?:(?:flood hazard|flood risk)(?: maps?)? |(?:strategic )?(?:road|rail|railway|air) traffic noise map )((?:19|20)\d{2})(?: (?:lden|ln|lnight))?$/.exec(t);
 if(!m)return null;
 const year=Number(m[1]);
 return {title_edition_year:year,source:"dataset title",note:"Named map edition, not independently verified observation or validity period.",...(Array.isArray(years)&&(year<years[0]||year>years[1])?{differs_from_indexed_coverage:true}:{})};
}
