// Reviewed publication records: deliberately separate from structured atlas assets.
// All landing pages and PDF endpoints below were checked against the official
// publisher on 2026-12-07. Reference year describes the report edition, not
// every historical table it contains. Public access is not a reuse licence.
const base="https://vmm.vlaanderen.be/publicaties/";
const editions=[
  ["drinkwaterbalans-voor-vlaanderen-2025","Drinkwaterbalans voor Vlaanderen 2025",2025,"2026-11-19","balance"],
  ["drinkwaterbalans-voor-vlaanderen-2024","Drinkwaterbalans voor Vlaanderen 2024",2024,"2025-10-23","balance"],
  ["drinkwaterbalans-voor-vlaanderen-2023","Drinkwaterbalans voor Vlaanderen 2023",2023,"2024-10-15","balance"],
  ["kwaliteit-van-het-drinkwater-2024","Kwaliteit van het drinkwater 2024",2024,"2025-10-23","quality"],
  ["kwaliteit-van-het-drinkwater-2023","Kwaliteit van het drinkwater 2023",2023,"2024-12-11","quality"]
];
const descriptions={
  balance:"Annual drinking water balance report / jaarverslag drinkwater / rapport annuel bilan eau potable. Water abstraction, production, supply, consumption, transfers and leakage in Flanders.",
  quality:"Annual drinking water quality report / jaarverslag drinkwaterkwaliteit / rapport annuel qualité eau potable. Monitoring results and compliance with parameter limits in Flanders."
};
const waterReports=editions.map(([slug,title,year,issuedAt,series])=>({
  id:"curated:vmm-"+slug,title,provider:"Vlaamse Milieumaatschappij",dataKind:"publication",topic:"water",
  description:descriptions[series]+" Reference edition "+year+". Dutch-language PDF, not a structured data file.",
  officialUrl:base+slug,issuedAt,updatedAt:"",temporal:{start:year+"-01-01",end:year+"-12-31"},
  languages:["nl"],license:"",licenseFamily:"unknown",contactEmail:"info@vmm.be",
  formats:["PDF"],fields:[],distributions:[{name:"Official report",format:"PDF",url:base+slug+"/@@download/attachment"}],
  tier:"document",curated:true,provenance:"Publisher landing page and PDF cover checked 2026-12-07; coverage is the named reporting edition. Reuse licence not established."
}));

// Official landing pages reviewed 2026-12-08. The publisher offers PDF
// downloads, but the direct distribution URLs have not been independently
// verified. Do not construct them or claim a verified file profile.
const financialReports=[
  [2025,"2026-04-28"],[2024,"2025-05-15"],[2023,null]
].map(([year,issuedAt])=>({
  id:"curated:vmm-financieel-jaarverslag-"+year,title:"Financieel jaarverslag "+year,provider:"Vlaamse Milieumaatschappij",dataKind:"publication",topic:"government",
  description:"Financial annual report / financieel jaarverslag / rapport annuel financier of VMM for financial year "+year+". Dutch-language report covering agency finances, not environmental measurements.",
  officialUrl:base+"financieel-jaarverslag-"+year,...(issuedAt?{issuedAt}:{}),updatedAt:"",temporal:{start:year+"-01-01",end:year+"-12-31"},
  languages:["nl"],license:"",licenseFamily:"unknown",contactEmail:"info@vmm.be",formats:["PDF"],fields:[],distributions:[],tier:"document",curated:true,
  provenance:"Official VMM publication landing page reviewed 2026-12-08. The publisher advertises a PDF download; direct PDF URL and contents not verified. Reuse licence not established."
}));
export const REVIEWED_PUBLICATIONS=[...waterReports,...financialReports];
