// Which map layer a catalogued link names, and which hosts may be asked for it. Used by the Worker (layer-preview.mjs), the weekly column reader and the website.
const HOSTS=new Set(["www.dov.vlaanderen.be","geo.api.vlaanderen.be","www.mercator.vlaanderen.be","ows.environnement.brussels","geoserver.gis.cloud.mow.vlaanderen.be",
  "spatial.naturalsciences.be","geoservices-vector.irisnet.be","gis.urban.brussels","opendata.apps.mow.vlaanderen.be","data.mobility.brussels","opendata.meteo.be","ows.parking.brussels","geoservice.waterinfo.be"]);
/** The layer a distribution names, or null: {kind, layer, host, request(count) -> url}. */
export function layerOf(file){
  let u;try{u=new URL(file?.u||"")}catch{return null}
  if(u.protocol!=="https:"||u.username||u.password||u.port||!HOSTS.has(u.hostname))return null;
  const items=/^(.*\/collections\/([^/]+))(?:\/items)?\/?$/.exec(u.pathname);
  if(items)return{kind:"OGC API Features",layer:decodeURIComponent(items[2]),host:u.hostname,request:n=>{const r=new URL(u.origin+items[1]+"/items");r.searchParams.set("f","application/geo+json");r.searchParams.set("limit",String(n));return r.href}};
  const params=[...u.searchParams],get=k=>params.find(([n])=>n.toLowerCase()===k)?.[1];
  const layer=get("typenames")||get("typename"),operation=(get("request")||"getfeature").toLowerCase(),service=(get("service")||"wfs").toLowerCase();
  if(!layer||layer.includes(",")||!["getfeature","describefeaturetype"].includes(operation)||service!=="wfs"||!/wfs|ows/i.test(u.pathname))return null;
  // a filter the publisher put in the address stays: it is part of what the record describes
  const keep=params.filter(([k])=>["cql_filter","filter","viewparams"].includes(k.toLowerCase()));
  return{kind:"WFS",layer,host:u.hostname,request:n=>{const r=new URL(u.origin+u.pathname);for(const [k,v] of [["service","WFS"],["version","2.0.0"],["request","GetFeature"],["typeNames",layer],["count",String(n)],["outputFormat","application/json"],...keep])r.searchParams.set(k,v);return r.href}};
}
/** What preview_dataset can open on the server for one link that a browser cannot read itself: "map layer", "Excel" or "ZIP", else null. */
export function serverPreviewKind({format="",url=""}={}){
  if(layerOf({u:url}))return"map layer";
  let u;try{u=new URL(url)}catch{return null}
  if(u.protocol!=="https:"||["www.sodha.be","datasets.omgeving.vlaanderen.be"].includes(u.hostname))return null;
  if(/^xls[xm]$/i.test(String(format).trim())||/\.xls[xm]$/i.test(u.pathname))return"Excel";
  return["statbel.fgov.be","opendata.fin.belgium.be"].includes(u.hostname)&&(/^zip$/i.test(String(format).trim())||/\.zip$/i.test(u.pathname))?"ZIP":null;
}
