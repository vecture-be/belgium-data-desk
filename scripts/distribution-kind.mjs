import {limitedDistribution,isFeatureCountRequest} from "../public/tabular-records-v1.mjs";
// Catalogue distribution semantics: a source's description of a format is not
// evidence that an information page or registration portal returns those bytes.
export function distributionKind({name="",format="",url="",access=""}={},curated=false){
  let u;try{u=new URL(url)}catch{return"unknown"}
  const p=u.pathname.toLowerCase(),label=(name+" "+format).toLowerCase(),terms=String(access).toLowerCase();
  if(/registration|subscription|reuse application|licen[cs]e application|sftp request|paid access/.test(terms)||(/(^|\.)economie\.fgov\.be$/.test(u.hostname)&&/cbe-open-data|cbe-file-containing-all-public|kruispuntbank-van-0|banque-carrefour-des-0/.test(p))||/\/kbo-open-data\/?$/.test(p))return"restricted_access";
  if(/\{[^}]+\}|%7b[^%]+%7d/i.test(url)||/[?&](?:limit|offset)=/.test(u.search))return"service";
  // OGC API Features queryables is a schema, not a feature export (even when indexed as JSON).
  if(/\/queryables\/?$/.test(p)||/\bjson\s+schema\b/.test(label))return"service";
  const params=new Map([...u.searchParams].map(([k,v])=>[k.toLowerCase(),v.toLowerCase()]));
  const operation=params.get("request");
  if(["getcapabilities","describefeaturetype","getmap","getfeatureinfo","getcoverage","gettile"].includes(operation))return"service";
  // A filtered or bounded WFS response is not a whole-dataset export.
  if(isFeatureCountRequest(url)||limitedDistribution(url))return"service";
  // VMM's official Plone publication attachments are extensionless PDF downloads.
  if(u.protocol==="https:"&&u.hostname==="vmm.vlaanderen.be"&&/^\/publicaties\/[a-z0-9-]+\/(?:@@|%40%40)download\/attachment$/.test(p)&&/^pdf$/i.test(format))return"download";
  if(/\.(?:csv|tsv|txt|zip|gz|xlsx?|ods|json|geojson|xml|gml|kml|kmz|pdf|parquet|gpkg|shp|tiff?|ttl|rdf)$/i.test(p)||/^(csv|tsv|xlsx|json|geojson|zip)$/i.test(u.searchParams.get("format")||"")&&/download|export/.test(p))return"download";
  if((params.get("request")||"").toLowerCase()==="getfeature"&&/csv|tsv/i.test(params.get("outputformat")||"")&&!/[?&](?:count|maxfeatures|startindex)=/i.test(u.search))return"download";
  if(/\/(?:api|docs|documentation|developer-portal)\/?$/.test(p)||/\b(?:wfs|wms|wmts|sparql|sdmx|rest|api|service|feed|ldes)\b/.test(label))return"service";
  if(/\/open-data(?:\/|$)|\/explore\/dataset\/[^/]+\/?$|\/dataset\/[^/]+\/?$|\.html?$|\/catalogue\/?$/.test(p)||/\b(?:page|browser|documentation|portal|explorer|html)\b/.test(label))return"landing_page";
  if(!curated&&/^(?:csv|tsv|xlsx?|zip|json|geojson|xml|pdf|txt|parquet|gpkg|gml|kml|kmz|geotiff|shapefile)$/i.test(format))return"declared_download";
  return"unknown";
}

// Permit bounded previews only for explicitly indexed delimited feature responses.
// This is separate from the complete-download classification.
export function isPreviewableService(d){
 if(distributionKind(d)!=="service"||!limitedDistribution(d.url)||isFeatureCountRequest(d.url)||!/\b(?:csv|tsv)\b/i.test(String(d.format||"")))return false;
 try{
  const u=new URL(d.url),params=new Map([...u.searchParams].map(([k,v])=>[k.toLowerCase(),v.toLowerCase()]));
  const operation=params.get("request"),service=params.get("service");
  // An explicit map/schema operation or a service of another type never
  // qualifies, even if it carries a count parameter or claims CSV.
  if(operation&&operation!=="getfeature")return false;
  if(service&&service!=="wfs")return false;
  if(service==="wfs"||/\/wfs\/?$/i.test(u.pathname))return operation==="getfeature";
  return operation==="getfeature"||params.has("$top")||params.has("$skip")||/\/collections\/[^/]+\/items\/?$/i.test(u.pathname);
 }catch{return false}
}
