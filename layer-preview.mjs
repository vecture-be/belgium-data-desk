// The first features of a map layer, as a table, for preview_dataset. Many map records name one layer of a WFS or OGC API Features service;
// both return a few features as GeoJSON on request, which gives the real column names, sample values and the number of features in the layer.
// The address comes from the published index, never from the caller, and only the hosts below are asked.
const HOSTS=new Set(["www.dov.vlaanderen.be","geo.api.vlaanderen.be","www.mercator.vlaanderen.be","ows.environnement.brussels","geoserver.gis.cloud.mow.vlaanderen.be",
  "spatial.naturalsciences.be","geoservices-vector.irisnet.be","gis.urban.brussels","opendata.apps.mow.vlaanderen.be","data.mobility.brussels","opendata.meteo.be","ows.parking.brussels","geoservice.waterinfo.be"]);
export const LAYER_BYTES=1024*1024;
/** The layer a distribution names, or null: {kind, layer, host, request(count) -> url}. */
export function layerOf(file){
  let u;try{u=new URL(file?.u||"")}catch{return null}
  if(u.protocol!=="https:"||u.username||u.password||u.port||!HOSTS.has(u.hostname))return null;
  const items=/^(.*\/collections\/([^/]+))\/items\/?$/.exec(u.pathname);
  if(items)return{kind:"OGC API Features",layer:decodeURIComponent(items[2]),host:u.hostname,request:n=>{const r=new URL(u.origin+items[1]+"/items");r.searchParams.set("f","application/geo+json");r.searchParams.set("limit",String(n));return r.href}};
  const params=[...u.searchParams],get=k=>params.find(([n])=>n.toLowerCase()===k)?.[1];
  const layer=get("typenames")||get("typename"),operation=(get("request")||"getfeature").toLowerCase(),service=(get("service")||"wfs").toLowerCase();
  if(!layer||layer.includes(",")||!["getfeature","describefeaturetype"].includes(operation)||service!=="wfs"||!/wfs|ows/i.test(u.pathname))return null;
  // a filter the publisher put in the address stays: it is part of what the record describes
  const keep=params.filter(([k])=>["cql_filter","filter","viewparams"].includes(k.toLowerCase()));
  return{kind:"WFS",layer,host:u.hostname,request:n=>{const r=new URL(u.origin+u.pathname);for(const [k,v] of [["service","WFS"],["version","2.0.0"],["request","GetFeature"],["typeNames",layer],["count",String(n)],["outputFormat","application/json"],...keep])r.searchParams.set(k,v);return r.href}};
}
const count=v=>Number.isSafeInteger(v)&&v>=0?v:null;
/** Table from a GeoJSON answer; throws plain words when it is not one. */
export function readFeatures(text){
  const t=text.trimStart();
  if(t.startsWith("<"))throw new Error(/exception|denied|unknown|not found/i.test(t.slice(0,2000))?"the map service answered with an error instead of features.":"the map service did not return GeoJSON.");
  let g;try{g=JSON.parse(t)}catch{throw new Error("the map service's answer could not be read.")}
  if(g?.type!=="FeatureCollection"||!Array.isArray(g.features))throw new Error("the map service did not return features.");
  const names=[],rows=g.features.map(f=>f?.properties&&typeof f.properties==="object"?f.properties:{});
  for(const r of rows)for(const k of Object.keys(r))if(!names.includes(k))names.push(k);
  const typeOf=k=>{const v=rows.map(r=>r[k]).filter(x=>x!==null&&x!==undefined&&x!=="");if(!v.length)return"string";if(v.every(x=>typeof x==="number"))return v.every(Number.isInteger)?"integer":"number";if(v.every(x=>typeof x==="boolean"))return"boolean";return v.every(x=>/^\d{4}-\d\d-\d\d(T|Z|$)/.test(String(x)))?"date":"string"};
  return{columns:names.map(name=>({name,type:typeOf(name)})),rows,geometry:[...new Set(g.features.map(f=>f?.geometry?.type).filter(Boolean))],total:count(g.numberMatched)??count(g.totalFeatures)};
}
