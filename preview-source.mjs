// Where preview_dataset reads a hand-reviewed record that lists no file of its own. The reviewed records are what a search shows first, and many
// describe a feed, API or landing page while the publisher's own catalogue record, or a map service, holds the same data in readable form.
// Every pair is compared by hand: same publisher, contents and period. A record that only resembles the reviewed one is not listed.
const RECORDS={
  "curated:statbel-cpi-health":"national:NodeID669",
  "curated:statbel-road-accidents-2025":"national:NodeID6961",
  "curated:statbel-accidents-geolocated-2017-2024":"national:NodeID4713",
  "curated:statbel-pop-sector-2025-new":"national:NodeID6475",
  "curated:elia-ods001":"harvest:elia:ods001",
  "curated:elia-ods019":"harvest:elia:ods019",
  "curated:elia-ods201":"harvest:elia:ods201",
  "curated:infrabel-punct-monthly":"national:https://opendata.infrabel.be/explore/dataset/nationale-stiptheid-per-maand/",
  "curated:infrabel-punct-stop":"national:https://opendata.infrabel.be/explore/dataset/maandelijkse-stiptheid-per-stopplaats/",
  "curated:infrabel-brussels-arrival":"national:https://opendata.infrabel.be/explore/dataset/stiptheid-bij-aankomst-in-brussels/",
  "curated:infrabel-punct-raw":"national:https://opendata.infrabel.be/explore/dataset/stiptheid-gegevens-maandelijksebestanden/",
  "curated:awv-speed-regimes-archive":"national:7a744336-c0e9-4f81-ac61-e2a66a5a5739",
  "curated:vkbo-ogc":"national:f210222e-e5aa-4ac9-913b-1b3215b5276b"
};
const wfs=(base,layer)=>({f:"WFS",u:base+"?service=WFS&version=2.0.0&request=GetFeature&typeNames="+layer});
const LAYERS={
  "curated:rmi-aws":wfs("https://opendata.meteo.be/service/ows","aws:aws_1day"),   // the 10-minute and hourly layers take about 20 seconds to answer
  "curated:rmi-synop":wfs("https://opendata.meteo.be/service/ows","synop:synop_data"),
  "curated:gipod-ogc":wfs("https://geo.api.vlaanderen.be/GIPOD/wfs","GIPOD:INNAME"),
  "curated:wegenregister-ogc":wfs("https://geo.api.vlaanderen.be/Wegenregister/wfs","Wegenregister:Wegsegment"),
  "curated:waterinfo-vha-watercourses":wfs("https://geo.api.vlaanderen.be/VHAWaterlopen/wfs","VHAWaterlopen:Wlas"),
  "curated:waterinfo-monitoring-points":wfs("https://geoservice.waterinfo.be/wfs","Meetnetten:Waterstandmeetpunten"),
  "curated:brussels-urbis-contours":wfs("https://geoservices-vector.irisnet.be/geoserver/urbisvector/wfs","urbisvector:ContourLines")
};
const NOTES={"curated:rmi-aws":"This is the daily table; the service also has aws:aws_10min and aws:aws_1hour, which answer slowly without a filter."};
/** {record} or {file} to read instead for a reviewed record without a file of its own, or null. */
export function previewSource(id){
  if(Object.hasOwn(RECORDS,id))return{record:RECORDS[id]};
  return Object.hasOwn(LAYERS,id)?{file:LAYERS[id],...(Object.hasOwn(NOTES,id)?{note:NOTES[id]}:{})}:null;
}
export const PREVIEW_SOURCE_IDS=[...Object.keys(RECORDS),...Object.keys(LAYERS)];
