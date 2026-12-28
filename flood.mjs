import { pointScopeLabel } from "./lib/tool-kit.mjs";
// flood_risk: is a place in Flanders flood-prone, by the maps the law uses. VMM's 'overstromingsgevoelige gebieden' (fluvial, pluvial
// and from the sea) are the maps behind the flood information that must be given when a property in Flanders is sold or let, and
// behind the water test for permits. Each map classes a location A-D; the class is read here with one ArcGIS 'identify' per map.
// Licence: Flemish free-reuse model licence; source VMM (Vlaamse Milieumaatschappij), via waterinfo.be.
import { _dov, GEO_ORIGIN } from "./dov.mjs";
import {cachedSource} from "./lib/source-cache.mjs";
import { placeContext } from "./place.mjs";
const {getJson,resolveLocation,clean,DAY}=_dov;

const BASE="https://inspirepub.waterinfo.be/arcgis/rest/services/informatieplicht/";
const MAPS=[["river","overstromingsgevoelige_gebieden_fluviaal","from rivers and watercourses (fluvial)"],
  ["rain","overstromingsgevoelige_gebieden_pluviaal","from heavy rain (pluvial)"],
  ["sea","overstromingsgevoelige_gebieden_vanuit_de_zee","from the sea"]];
// the classes and their Dutch labels exactly as in the services' legend (gridcode 0-3)
const CLASS=[["A","Geen overstroming gemodelleerd","no flooding modelled"],["B","Kleine kans op overstromingen onder klimaatverandering","small chance of flooding under climate change"],
  ["C","Kleine kans op overstromingen","small chance of flooding"],["D","Middelgrote kans op overstromingen","medium chance of flooding"]];

// Only a valid, complete empty identify result establishes no mapped flooding.
// The official VMM layer 0 renderers use gridcode 0–3. In particular null,
// blanks, booleans, unexpected layers and fractional codes are not class A.
export function interpretFloodIdentify(json){
  if(json?.error)return{error:"VMM's map service answered: "+String(json.error.message||"error").slice(0,80)};
  if(!Array.isArray(json?.results))return{error:"VMM did not return an identify results array; flood class unknown."};
  if(json.exceededTransferLimit===true||json.exceededTransferLimit==="true")return{error:"VMM identify results were truncated; flood class unknown."};
  if(json.results.length===0)return{code:0,evidence:"no_intersection",features:0};
  const codes=[];
  for(const row of json.results){
    if(row?.layerId!==undefined&&row.layerId!==0&&row.layerId!=="0")
      return{error:"VMM returned an unexpected map layer; flood class unknown."};
    const v=row?.attributes?.gridcode;
    if(!(typeof v==="number"&&Number.isInteger(v)&&v>=0&&v<=3)&&!(typeof v==="string"&&/^[0-3]$/.test(v)))
      return{error:"VMM returned a missing or unrecognised gridcode; flood class unknown."};
    codes.push(Number(v));
  }
  return{code:Math.max(...codes),evidence:"mapped_gridcode",features:codes.length};
}

// Each map is given 7 s, then asked once more: a slow map costs about 14 s, and the other maps answer meanwhile. Answers that arrive are
// cached only after classification validation; never use a map result older than 30 days.
const MAP_TIMEOUT_MS=7000;
async function identify(client,service,x,y,timeoutMs=MAP_TIMEOUT_MS){
  const q=new URLSearchParams({geometry:x+","+y,geometryType:"esriGeometryPoint",sr:"31370",layers:"all",tolerance:"0",
    mapExtent:[x-50,y-50,x+50,y+50].join(","),imageDisplay:"100,100,96",returnGeometry:"false",f:"json"});
  const endpoint=BASE+service+"/MapServer/identify?"+q;
  return cachedSource(client.sourceCache,{key:endpoint,freshSeconds:30*DAY,maxAgeSeconds:30*DAY,
    load:async()=>{
      const r=await getJson(client,endpoint,{maxBytes:64*1024,ttl:client.sourceCache?0:3600,timeoutMs});
      if(r.error)return{error:r.error,...(r.transient?{transient:true}:{})};
      return interpretFloodIdentify(r.json);
    },
    valid:v=>Number.isInteger(v.code)&&v.code>=0&&v.code<=3&&Number.isInteger(v.features)&&v.features>=0&&["no_intersection","mapped_gridcode"].includes(v.evidence)
  });
}

// The Lambert bounding box is only a quick reject: Brussels and parts of Wallonia are inside it.
// For coordinates, require a match in the actual 2025 Flemish municipality polygons.
async function verifyFlemishCoverage(client,loc){
  if(loc.input==="address")return{covered:true}; // resolved by the Flemish address register
  const q=new URLSearchParams({service:"WFS",version:"2.0.0",request:"GetFeature",typeNames:"VRBG2025:Refgem",
    outputFormat:"application/json",srsName:"EPSG:31370",count:"1",propertyName:"NAAM,NISCODE",
    cql_filter:`INTERSECTS(SHAPE,POINT(${loc.x} ${loc.y}))`});
  const r=await getJson(client,GEO_ORIGIN+"/VRBG2025/wfs?"+q,{maxBytes:64*1024,ttl:30*DAY});
  if(r.error||r.json?.error||!Array.isArray(r.json?.features))
    return{error:"The Flemish municipality boundary could not be checked; flood risk was not assessed."};
  if(!r.json.features.some(f=>f.properties?.NISCODE))
    return{error:"The location is outside the Flemish Region, which these maps cover."};
  return{covered:true};
}

/** For a town name: are there mapped flood zones (class C or D) near the centre? One point says nothing about the rest of a municipality. */
const NEAR_M=1000;
async function zonesNear(client,service,loc){
  const q=new URLSearchParams({where:"gridcode>=2",geometry:Math.round(loc.x)+","+Math.round(loc.y),geometryType:"esriGeometryPoint",inSR:"31370",distance:String(NEAR_M),units:"esriSRUnit_Meter",
    spatialRel:"esriSpatialRelIntersects",returnCountOnly:"true",f:"json"});
  const r=await getJson(client,BASE+service+"/MapServer/0/query?"+q,{maxBytes:16*1024,ttl:DAY,timeoutMs:MAP_TIMEOUT_MS});
  return !r.error&&Number.isInteger(r.json?.count)&&r.json.count>=0?r.json.count:null;
}
export async function floodRisk(client,args,{assets}={}){
  const w=await resolveLocation(client,args);if(w.error)return{error:w.error.replace("which is the area DOV covers","which these maps cover"),...(w.location?{location:w.location}:{})};
  const loc=w.loc;
  const coverage=await verifyFlemishCoverage(client,loc);
  if(coverage.error)return{error:coverage.error,location:{latitude:loc.latitude,longitude:loc.longitude}};
  const place=await placeContext(client,assets,loc).catch(()=>null);
  // An address may have resolved imprecisely; do not interpret missing coverage as class A.
  if((loc.input==="address"&&!place)||(place&&place.region!=="Vlaams Gewest"))
    return{error:!place?"Could not verify the address municipality; flood risk was not assessed.":"The location is outside the Flemish Region, which these maps cover.",
      location:{latitude:loc.latitude,longitude:loc.longitude},...(place?{place}:{})};
  const ask=s=>identify(client,s,Math.round(loc.x),Math.round(loc.y));
  const town=loc.precision==="municipality";
  const [res,near]=await Promise.all([Promise.all(MAPS.map(([,s])=>ask(s))),town?Promise.all(MAPS.slice(0,2).map(([,s])=>zonesNear(client,s,loc).catch(()=>null))):null]);
  // A map that timed out or answered 5xx is asked once more (the services are slow under load, rarely down), within the request budget.
  let retried=0;
  await Promise.all(res.map(async(r,i)=>{if(r.error&&r.transient){retried++;const again=await ask(MAPS[i][1]);res[i]=again.error?{...again,retried:true}:again}}));
  if(res.every(r=>r.error)){
    const allTransient=res.every(r=>r.transient);
    return{error:allTransient?"VMM's flood maps did not answer after retry.":"No VMM flood map returned a usable classification.",
      complete:false,map_errors:Object.fromEntries(MAPS.map(([k],i)=>[k,res[i].error])),
      ...(res.some(r=>r.source_cache)?{map_source_cache:Object.fromEntries(MAPS.flatMap(([k],i)=>res[i].source_cache?[[k,res[i].source_cache]]:[]))}:{}),
      ...(allTransient?{retry_after_seconds:60}:{}),location:loc};
  }
  const maps=Object.fromEntries(MAPS.map(([k,,desc],i)=>{const r=res[i];if(r.error)return[k,{error:r.error+(r.retried?" (asked twice)":""),...(r.source_cache?{source_cache:r.source_cache}:{})}];const c=CLASS[r.code];return[k,{class:c[0],label_nl:c[1],meaning:c[2],flooding:desc,evidence:r.evidence,matched_features:r.features,...(r.source_cache?{source_cache:r.source_cache}:{})}]}));
  const worst=Object.values(maps).filter(m=>m.class).sort((a,b)=>b.class.localeCompare(a.class))[0];
  const facts=[];
  const prone=Object.entries(maps).filter(([,m])=>m.class&&m.class!=="A");
  // Only claim what was checked: a map whose service did not answer rules nothing out.
  const failed=MAPS.filter(([k])=>maps[k].error),checked=MAPS.filter(([k])=>!maps[k].error);
  facts.push((pointScopeLabel(loc)?pointScopeLabel(loc)+": ":"")+(prone.length?"Flood-prone by the official VMM maps: "+prone.map(([,m])=>"class "+m.class+" ("+m.meaning+") "+m.flooding).join("; ")+"."
    :!failed.length?"Not flood-prone on any of the three official VMM maps (class A: no flooding modelled from rivers, rain or the sea)."
    :"Not flood-prone on the VMM map"+(checked.length>1?"s":"")+" that answered (class A, no flooding modelled "+checked.map(([,,d])=>d).join(" or ")+")."));
  if(town){
    const name=place?.municipality||loc.municipality||"this municipality",has=MAPS.slice(0,2).filter((_,i)=>near[i]>0),unknown=near.some(n=>n==null);
    facts[0]="No single class holds for "+name+" as a whole: flood risk differs from street to street, so ask for the address of the home. "+
      (has.length?"Zones with a small or medium chance of flooding (class C or D) "+has.map(([,,d])=>d).join(" and ")+" are mapped within 1 km of the centre."+(unknown?" The other map did not answer.":"")
        :unknown?"Whether flood zones are mapped near the centre could not be checked.":"No class C or D zone from rivers or heavy rain is mapped within 1 km of the centre; parts further out were not checked.")+
      " The one point checked in the centre: "+(prone.length?prone.map(([,m])=>"class "+m.class+" "+m.flooding).join("; "):failed.length?"class A on the maps that answered":"class A on all three maps")+".";
  }
  const cached=Object.entries(maps).filter(([,m])=>["cached_within_refresh_window","last_known_good_after_refresh_failure"].includes(m.source_cache?.status));
  if(cached.length)facts.push("Previously checked VMM map classifications are reused for "+cached.map(([k])=>k).join(", ")+"; see per-map check timestamps. Use the official report for a current property assessment.");
  const highestVerified=!failed.length||worst?.class==="D";
  if(failed.length){
    facts.push("Not established: flooding "+failed.map(([,,d])=>d).join(" and ")+". The corresponding map did not supply a usable classification; flooding is not ruled out.");
    facts.push(highestVerified?"Class D is already observed, the highest possible class, but the missing flood mechanisms remain unknown.":"Highest observed class "+worst.class+"; overall point class could be "+(worst.class==="C"?"C or D":worst.class+" through D")+". The missing maps prevent a definitive maximum.");
  }
  facts.push("These are the maps used for the legally required flood information when property in Flanders is sold or let, and for the water test; the official per-parcel (P) and per-building (G) scores are derived from them on waterinfo.vlaanderen.be.");
  return clean({key_facts:facts,location:clean({...loc,x_lambert72:loc.x,y_lambert72:loc.y,x:undefined,y:undefined,geocoded:undefined}),place,
    // A partial observation is a lower bound, except D which is the maximum.
    maps,highest_class:highestVerified?worst?.class:undefined,highest_observed_class:worst?.class,
    highest_class_verified:highestVerified,highest_class_range:{minimum:worst?.class,maximum:highestVerified?worst?.class:"D"},
    assessment_scope:town?"one point in the centre of the municipality; not a class for the municipality, a parcel or a building":"map point only; not an official parcel P-score or building G-score",
    ...(town?{flood_zones_near_centre:clean({radius_m:NEAR_M,classes:"C and D",rivers:near[0]==null?null:near[0]>0,heavy_rain:near[1]==null?null:near[1]>0})}:{}),
    ...(failed.length?{complete:false,retry:{after_seconds:60,maps:failed.map(([k])=>k),how:"Retry the same location for transient service failures; invalid classifications are not saved to the validated source cache. Use the official Waterinfo flood report for a property-level assessment."}}:{}),
    note:"Classes A-D as published by VMM: A no flooding modelled, B small chance under climate change, C small chance, D medium chance. The maps are modelled on a grid and describe the location, not a building's floor level, defences or insurance. A point on the edge of a zone can differ from the parcel score. Class A is no modelled flooding at the queried point, not proof of no actual flood risk. Point coordinates are rounded to the nearest metre for the map request.",
    provenance:{source:"Vlaamse Milieumaatschappij (VMM), overstromingsgevoelige gebieden (informatieplicht)",licence:"Modellicentie Gratis Hergebruik (Flemish free-reuse model licence)",
      services:MAPS.map(([,s])=>BASE+s+"/MapServer"),citation:"VMM, overstromingsgevoelige gebieden fluviaal, pluviaal en vanuit de zee (informatieplicht), geraadpleegd op "+new Date().toISOString().slice(0,10)+", via waterinfo.be."}});
}
