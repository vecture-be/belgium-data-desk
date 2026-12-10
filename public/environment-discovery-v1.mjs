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
 brussels:/^(?:bruxelles environnement|leefmilieu brussel|brussels environment|brussels mobility|bruxelles mobilite|brussel mobiliteit|hydria|city of brussels|ville de bruxelles|stad brussel)$/,
 flanders:/^(?:flanders environment agency|vlaamse milieumaatschappij|vmm|departement omgeving|agentschap wegen en verkeer|agentschap digitaal vlaanderen|databank ondergrond vlaanderen|city of ghent|stad gent)$/,
 wallonia:/^(?:spw(?: .*)?|service public de wallonie(?: spw)?|iweps(?: walstat)?)$/
};
const SUBJECTS=new Set(["roadnoiseexposure","soilconditioninventory","floodhazardconcept","greenspaceconcept","urbanheatconcept","impervioussurfaceconcept","energycertificateconcept","householdwasteconcept"]);
export function requestedRegion(q){
 const rs=matches(q);
 return rs.length===1?rs[0]:null;
}
export function environmentalRegionIntent(q,tokens){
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
