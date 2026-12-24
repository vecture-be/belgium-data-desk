// Reuse terms of hand-reviewed records that no catalogue record states, read by hand on the publisher's own page on 2026-12-24.
// Each entry names the page and what it says; the label is one that public/dataset-licence-v1.mjs knows. A publisher that is silent
// (or only shows a copyright footer) is NOT listed: silence is no licence. Used only when no catalogue record of the dataset states one.
export const LICENCE_CHECKED_ON="2026-12-24";
const FLEMISH="Flemish free-reuse model licence v1.0";
const meta=id=>"https://metadata.vlaanderen.be/srv/dut/catalog.search#/metadata/"+id;
/** The layers of Digitaal Vlaanderen's OGC services: the service's terms defer to the metadata of the data it serves, and that metadata states this licence. */
export const FLEMISH_SERVICE_METADATA={
  grb:meta("7C823055-7BBF-4D62-B55E-F85C30D53162"),
  gipod:meta("2b4b3bb7-cadc-41a0-b5ae-796a84a20b52"),
  buildings:meta("bfad8c70-e8f7-4f89-a141-8feba4a1fb8e"),
  perceelblokken:meta("58073169-6364-43af-8f0e-5e841b2cdba2"),
  wegenregister:meta("7863e3fa-63c2-4b08-9923-8990a6ad93d2"),
  adpf:meta("54877caf-3024-42b6-ad98-91d8434b9cda")
};
const R=[
  {ids:["statbel-pop-sector-2026-new","statbel-vat-region-sector-2025","statbel-population-density-municipality","statbel-accidents-geolocated-2017-2024"],license:"CC BY",
    url:"https://statbel.fgov.be/en/open-data",says:"Statbel's open data are published under the Creative Commons Attribution 4.0 licence; every Statbel page carries CC BY 4.0."},
  {ids:["ircel-pm10-station","ircel-rio-commune","ircel-atmostreet"],license:"CC BY",
    url:"https://www.irceline.be/en/documentation/open-data",says:"All data on the IRCEL-CELINE website is published under the Creative Commons Attribution 4.0 licence."},
  {ids:["brussels-environment-geodata"],license:"CC BY",
    url:"https://environnement.brussels/pro/documentation-et-outils/cartes/des-donnees-cartographiques-accessibles-publiquement-pour-vos-analyses-et-publications",says:"Free use, provided the administration the data come from is named (CC-By licence)."},
  {ids:["grb-adp","grb-adres"],license:FLEMISH,url:FLEMISH_SERVICE_METADATA.grb,says:"The official metadata of the GRB states the Flemish model licence for free reuse, with source credit."},
  {ids:["gipod-ogc"],license:FLEMISH,url:FLEMISH_SERVICE_METADATA.gipod,says:"The official metadata of the public GIPOD data states the Flemish model licence for free reuse."},
  {ids:["waterinfo-vha-watercourses","waterinfo-monitoring-points","waterinfo-water-quality-sites-2023","vmm-climate-high-impact-summer"],license:FLEMISH,
    url:"https://vmm.vlaanderen.be/disclaimer",says:"All datasets of the Vlaamse Milieumaatschappij are available under the Flemish model licence for free reuse; name the VMM website the data come from."},
  {ids:["agri-flanders-2026-s1"],license:FLEMISH,
    url:"https://landbouwcijfers.vlaanderen.be/disclaimer",says:"The downloadable datasets fall under the Flemish model licence for free reuse; include the stated source."},
  {ids:["onderwijs-bao-offering-v2"],license:FLEMISH,
    url:"https://www.vlaanderen.be/datavindplaats/catalogus/onderwijs-vomring-onderwijsaanbod-basisonderwijs",says:"The Flemish data catalogue states the model licence for free reuse."},
  {ids:["onderwijs-instellingen-v2"],license:FLEMISH,
    url:"https://www.vlaanderen.be/datavindplaats/catalogus/onderwijs-vorming-instellingen",says:"The Flemish data catalogue states the model licence for free reuse."},
  {ids:["onderwijs-locations-v1"],license:FLEMISH,
    url:"https://www.vlaanderen.be/datavindplaats/catalogus/onderwijs-vorming-instellingslocaties",says:"The Flemish data catalogue states the model licence for free reuse."},
  {ids:["dov-groundwater-locations","dov-h3dv2"],license:FLEMISH,
    url:"https://www.dov.vlaanderen.be/page/disclaimer",says:"DOV datasets may be used and reused free of charge and without formalities, with source credit; the metadata of these datasets state the Flemish model licence."},
  {ids:["ovam-known-landfills"],license:FLEMISH,
    url:"https://www.vlaanderen.be/datavindplaats/catalogus/stortplaatsen-in-vlaanderen",says:"The catalogue record behind this page states the Flemish model licence for free reuse."},
  {ids:["agri-wallonia-all-years"],license:"SPW Wallonia conditions of use",
    url:"https://geoportail.wallonie.be/files/documents/ConditionsSPW/LicServicesSPW.pdf",says:"The service falls under the SPW conditions for geographic services."},
  {ids:["onem-unemployment-municipality"],license:"Publisher's own terms: free reuse with source",
    url:"https://www.onem.be/conditions-de-reutilisation",says:"Reuse without conditions for private, non-profit, scientific and commercial purposes; name the source and the date of the information."},
  {ids:["riziv-nomensoft-full","riziv-nomensoft-delta"],license:"Publisher's own terms: use with source credit",
    url:"https://www.riziv.fgov.be/nl/disclaimer",says:"Information on the site is free of rights unless stated otherwise and may be used free of charge if the source is named."},
  {ids:["nbbstat-aa-sector","nbbstat-regional-gdp"],license:"Publisher's own terms: use with source credit",
    url:"https://www.nbb.be/en/disclaimer-and-legal-information/copyright-and-use-information",says:"Information may be used, distributed and reproduced if it stays accurate and the NBB is named; statistics may have specific conditions."},
  {ids:["opgroeien-childcare-capacity-2026","opgroeien-childcare-coverage-2026","opgroeien-school-childcare-capacity-2026"],license:"Publisher's own terms: use with source credit",
    url:"https://www.opgroeien.be/disclaimer",says:"Texts of the website may be used if the source is named; the page does not mention data files separately."},
  {ids:["brussels-peb-statistics","brussels-municipal-waste","brussels-bruwater","brussels-noisemonitoring","brussels-brugeotool","brussels-peb-register"],license:"Publisher's own terms: use with source credit",
    url:"https://environnement.brussels/pro/mentions-legales",says:"Use of the information is allowed and encouraged if Bruxelles Environnement is named as source; the same page speaks of personal use for downloads and reserves intellectual property rights, so ask before commercial reuse."},
  {ids:["awv-vdv"],license:"Publisher's own terms: use with source credit",
    url:"https://wegenenverkeer.be/DataportaalVerkeersgegevens",says:"All users of the portal may reuse the downloaded data free of charge."},
  {ids:["bipt-mobile-coverage-2016"],license:"Publisher's own terms: personal use only",
    url:"https://www.bipt.be/gebruikers/bipt/gebruiksvoorwaarden-en-auteursrechten",says:"Information may be used free of charge if the source is named and only for personal use."},
  {ids:["federal-police-recorded-crime"],license:"Publisher's own terms: prior permission required",
    url:"https://www.police.be/statistiques/fr/disclaimer",says:"Unless stated otherwise, the content of the site may only be used with the prior written permission of the Federal Police."},
  {ids:["kbo-reuse-full","kbo-reuse-delta"],license:"Publisher's own terms: agreement required",
    url:"https://economie.fgov.be/en/themes/enterprises/crossroads-bank-enterprises/services-everyone/public-data-available-reuse/cbe-file-containing-all-public",says:"Access after an approved application and a signed licence agreement; there is one for commercial and one for non-commercial reuse."}
];
export const LICENCE_REVIEWED=Object.fromEntries(R.flatMap(({ids,...r})=>ids.map(id=>["curated:"+id,{...r,checked:LICENCE_CHECKED_ON}])));
