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
const brusselsEnvironmentalResources=[
  {
    "id": "curated:brussels-peb-statistics",
    "title": "Statistiques des certificats PEB des logements bruxellois",
    "topic": "energy",
    "dataKind": "publication",
    "officialUrl": "https://environnement.brussels/pro/reglementation-et-inspection/obligations-et-autorisations/les-statistiques-des-certificats-peb-des-logements-bruxellois",
    "description": "Annual residential energy performance certificate statistics (EPB certificaten, energy performance certificates). Reports cover issued certificates, not a representative census of the housing stock; revocations and coverage changes affect comparisons.",
    "provider": "Bruxelles Environnement",
    "geoCoverage": "Brussels-Capital",
    "license": "",
    "licenseFamily": "unknown",
    "formats": [
      "HTML"
    ],
    "fields": [],
    "distributions": [],
    "tier": "document",
    "curated": true,
    "provenance": "Official publisher landing page reviewed 2026-12-10; direct observation API, underlying file content and reuse licence not verified."
  },
  {
    "id": "curated:brussels-municipal-waste",
    "title": "Déchets municipaux et déchets ménagers — indicateurs bruxellois",
    "topic": "environment",
    "dataKind": "publication",
    "officialUrl": "https://environnement.brussels/citoyen/documentation-et-outils/etat-des-lieux-de-lenvironnement/dechets-municipaux",
    "description": "Official municipal waste indicators, including household waste (huishoudelijk afval). Municipal and household waste are not identical measures. Check definitions and reference periods in the published indicators.",
    "provider": "Bruxelles Environnement",
    "geoCoverage": "Brussels-Capital",
    "license": "",
    "licenseFamily": "unknown",
    "formats": [
      "HTML"
    ],
    "fields": [],
    "distributions": [],
    "tier": "document",
    "curated": true,
    "provenance": "Official publisher landing page reviewed 2026-12-10; direct observation API, underlying file content and reuse licence not verified."
  },
  {
    "id": "curated:brussels-bruwater",
    "title": "BruWater — surveillance des eaux de surface et des eaux souterraines",
    "topic": "water",
    "dataKind": "data-service",
    "officialUrl": "https://environnement.brussels/pro/documentation-et-outils/sites-web-et-outils-interactifs/bruwater-donnees-sur-les-eaux-de-surface-et-les-eaux-souterraines-en-region-bruxelloise",
    "description": "Official application for searching, viewing and downloading surface-water and groundwater quality monitoring observations and groundwater levels in Brussels. Station locations are not measurements. No machine-readable endpoint or reuse terms independently verified.",
    "provider": "Bruxelles Environnement",
    "geoCoverage": "Brussels-Capital",
    "license": "",
    "licenseFamily": "unknown",
    "formats": [
      "HTML"
    ],
    "fields": [],
    "distributions": [],
    "tier": "service",
    "curated": true,
    "provenance": "Official publisher landing page reviewed 2026-12-10; direct observation API, underlying file content and reuse licence not verified."
  },
  {
    "id": "curated:brussels-flowbru",
    "title": "Flowbru — Brussels water monitoring network",
    "topic": "water",
    "dataKind": "data-service",
    "officialUrl": "https://hydria.be/flowbru/",
    "description": "Hydria's quantitative water monitoring network in Brussels (waterstanden, niveaux d'eau, hydrological monitoring). Official access information, not a verified anonymous API or station-observation distribution.",
    "provider": "Hydria",
    "geoCoverage": "Brussels-Capital",
    "license": "",
    "licenseFamily": "unknown",
    "formats": [
      "HTML"
    ],
    "fields": [],
    "distributions": [],
    "tier": "service",
    "curated": true,
    "provenance": "Official publisher landing page reviewed 2026-12-10; direct observation API, underlying file content and reuse licence not verified."
  },
  {
    "id": "curated:brussels-noisemonitoring",
    "title": "Noisemonitoring.brussels — réseau de mesure du bruit",
    "topic": "environment",
    "dataKind": "data-service",
    "officialUrl": "https://environnement.brussels/citoyen/documentation-et-outils/sites-web-et-outils-interactifs/noisemonitoring-le-suivi-des-niveaux-sonores-en-region-bruxelloise",
    "description": "Current official Brussels acoustic monitoring application; measured noise levels by station and period. Older station metadata refers to WebNoise; this is the current official resource, not a claim that legacy endpoints are compatible. Distinct from modelled strategic noise maps.",
    "provider": "Bruxelles Environnement",
    "geoCoverage": "Brussels-Capital",
    "license": "",
    "licenseFamily": "unknown",
    "formats": [
      "HTML"
    ],
    "fields": [],
    "distributions": [],
    "tier": "service",
    "curated": true,
    "provenance": "Official publisher landing page reviewed 2026-12-10; direct observation API, underlying file content and reuse licence not verified."
  },
  {
    "id": "curated:brussels-brugeotool",
    "title": "BrugeoTool — sous-sol et géothermie",
    "topic": "geology",
    "dataKind": "map-service",
    "officialUrl": "https://environnement.brussels/pro/documentation-et-outils/sites-web-et-outils-interactifs/brugeotool-lapplication-sous-sol-et-geothermie-de-la-region-de-bruxelles-capitale",
    "description": "Official Brussels subsurface, hydrogeology and geothermal exploration application. Screening and pre-dimensioning only, not a site investigation. Terms and underlying source datasets are separate.",
    "provider": "Bruxelles Environnement",
    "geoCoverage": "Brussels-Capital",
    "license": "",
    "licenseFamily": "unknown",
    "formats": [
      "HTML"
    ],
    "fields": [],
    "distributions": [],
    "tier": "service",
    "curated": true,
    "provenance": "Official publisher landing page reviewed 2026-12-10; direct observation API, underlying file content and reuse licence not verified."
  },
  {
    "id": "curated:brussels-environment-geodata",
    "title": "Geodata — données cartographiques de Bruxelles Environnement",
    "topic": "environment",
    "dataKind": "map-service",
    "officialUrl": "https://environnement.brussels/pro/documentation-et-outils/cartes/des-donnees-cartographiques-accessibles-publiquement-pour-vos-analyses-et-publications",
    "description": "Official environmental geospatial catalogue and map resources for Brussels. Publisher provides map data and services; consult individual layer metadata for formats, access, reuse conditions, coordinate system and reference edition.",
    "provider": "Bruxelles Environnement",
    "geoCoverage": "Brussels-Capital",
    "license": "",
    "licenseFamily": "unknown",
    "formats": [
      "HTML"
    ],
    "fields": [],
    "distributions": [],
    "tier": "service",
    "curated": true,
    "provenance": "Official publisher landing page reviewed 2026-12-10; direct observation API, underlying file content and reuse licence not verified."
  },
  {
    "id": "curated:brussels-peb-register",
    "title": "Registre des certificats PEB des logements bruxellois",
    "topic": "energy",
    "dataKind": "data-service",
    "officialUrl": "https://environnement.brussels/pro/documentation-et-outils/sites-web-et-outils-interactifs/le-registre-des-certificats-peb-des-logements-bruxellois",
    "description": "Official address/certificate lookup of valid residential energy performance certificates (EPB certificaten). A lookup is not an open bulk download or a representative statistical sample. No bulk access or reuse licence established.",
    "provider": "Bruxelles Environnement",
    "geoCoverage": "Brussels-Capital",
    "license": "",
    "licenseFamily": "unknown",
    "formats": [
      "HTML"
    ],
    "fields": [],
    "distributions": [],
    "tier": "service",
    "curated": true,
    "provenance": "Official publisher landing page reviewed 2026-12-10; direct observation API, underlying file content and reuse licence not verified."
  }
];
export const REVIEWED_PUBLICATIONS=[...waterReports,...financialReports,...brusselsEnvironmentalResources.filter(r=>r.dataKind==="publication")];

// Interactive public resources are discoverable maps, not tabular distributions.
// Evidence: https://lokaal-bestuur.fluvius.be/nl/digitaal-aan-de-slag/open-data
// and https://www.fluvius.be/nl/nieuws/netcongestiemaatregelen-in-vlaanderen/cijfers-kaarten
export const REVIEWED_APPLICATIONS=[
 ...brusselsEnvironmentalResources.filter(r=>r.dataKind!=="publication"),
 {id:"curated:awv-vdv",provider:"Agentschap Wegen en Verkeer",title:"Vlaams Dataportaal Verkeersgegevens (VDV)",dataKind:"dataset",topic:"transport",description:"Official Flemish traffic-count portal: verkeerstellingen for motor traffic and bicycles on motorways, regional and local roads. Free access after signing in with a Belgian digital key; no anonymous data API verified.",officialUrl:"https://wegenenverkeer.be/DataportaalVerkeersgegevens",languages:["nl"],license:"",licenseFamily:"unknown",formats:["HTML"],fields:[],distributions:[{name:"Official portal access instructions",format:"HTML",url:"https://wegenenverkeer.be/DataportaalVerkeersgegevens",access:"registration / digital key required for portal"}],tier:"service",accessRights:"RESTRICTED",curated:true,provenance:"Publisher access page and VDV launch announcement checked 2026-12-09; portal requires a digital key. Access without payment does not establish anonymous download or an open reuse licence."},
 {id:"curated:fluvius-capaciteitswijzer",provider:"Fluvius",title:"Capaciteitswijzer – beschikbare capaciteit op het middenspanningsnet",dataKind:"map-service",topic:"energy",
 description:"Interactive distribution-grid hosting capacity map for Flanders; netcapaciteit, afname en injectie, capaciteit en aansluitbaarheid. Indicative snapshot, not observed congestion or a binding connection study. Public map, not a verified tabular API. On 2026-12-24 the map page that the Fluvius portal links to (/pages/map_perceel/) answered 'not found'; the link here goes to the portal.",
 officialUrl:"https://opendata.fluvius.be/",languages:["nl"],license:"",licenseFamily:"unknown",formats:["HTML"],fields:[],distributions:[{name:"Fluvius open data portal (links to the map)",format:"HTML",url:"https://opendata.fluvius.be/"}],tier:"service",curated:true,
 provenance:"Fluvius official open-data overview describes the Capaciteitswijzer; current map values and underlying API were not independently verified. Public access is not a reuse licence."},
 {id:"curated:fluvius-netcongestie-kaarten",provider:"Fluvius",title:"Netcongestie – cijfers en kaarten aansluitingsmogelijkheden",dataKind:"map-service",topic:"energy",
 description:"Official monthly map of connection possibilities for high and very high power by transformer supply area in Flanders. Indicates expected congestion and capacity in 2035, not a current observed congestion event or guaranteed connection. Conditions depend on the individual connection study.",
 officialUrl:"https://www.fluvius.be/nl/nieuws/netcongestiemaatregelen-in-vlaanderen/cijfers-kaarten",languages:["nl"],license:"",licenseFamily:"unknown",formats:["HTML"],fields:[],distributions:[{name:"Official map and figures page",format:"HTML",url:"https://www.fluvius.be/nl/nieuws/netcongestiemaatregelen-in-vlaanderen/cijfers-kaarten"}],tier:"service",curated:true,
 provenance:"Official Fluvius source reviewed 2026-12-08; no direct map data endpoint or downloadable file verified. Monthly map is indicative and non-binding."}
];
