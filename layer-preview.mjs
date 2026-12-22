// The first features of a map layer, as a table, for preview_dataset. Many map records name one layer of a WFS or OGC API Features service;
// both return a few features as GeoJSON on request, which gives the real column names, sample values and the number of features in the layer.
// The address comes from the published index, never from the caller, and only the hosts below are asked.
export const LAYER_BYTES=1024*1024;
export { layerOf } from "./public/layer-source-v1.mjs";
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
