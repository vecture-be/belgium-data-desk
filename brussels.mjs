// Flood, zoning and heritage at a point in the Brussels-Capital Region, for the address page (address-check.mjs). The answer tools with
// the same subjects read the Flemish registers first and use these for a place in Brussels (mcp-server.mjs, otherRegion).
//
// Sources, no key:
//   ows.environnement.brussels/water (Bruxelles Environnement, QGIS server, "No Conditions Apply"): flood hazard map 2025
//   gis.urban.brussels/geoserver/ows (urban.brussels and perspective.brussels, CC BY 4.0): land-use plan (PRAS/GBP), protected heritage,
//   protection areas, UNESCO areas, legal inventory, region boundary
//
// What makes these answers true:
// - Nothing is concluded outside the region: the point is first tested against the regional boundary itself.
// - "Not in a flood zone" is only said when the map service answered; a failed or unreadable answer is an error, never a "no".
// - An address point sits inside the building, while mapped flood water mostly stands in the street: 25 m around it is checked too.
// - The land-use plan leaves streets blank, so a point that falls between zones gets the zones within 20 m, labelled as nearby.
import { _dov, makeDovClient } from "./dov.mjs";
import { placeContext } from "./place.mjs";
import { GEOCODER_HOSTS } from "./lib/tool-contract.mjs";
const {getJson,resolveLocation,DAY}=_dov;

const WATER="https://ows.environnement.brussels/water",URBAN="https://gis.urban.brussels/geoserver/ows";
export const BRUSSELS_HOSTS=Object.freeze([...GEOCODER_HOSTS,"ows.environnement.brussels","gis.urban.brussels"]);
export const NEAR_FLOOD_M=25,NEAR_ZONE_M=20,NEAR_INVENTORY_M=15;
const today=()=>new Date().toISOString().slice(0,10);
const quoted=s=>"'"+s+"'";
const listed=(names,max=3)=>names.slice(0,max).map(quoted).join(", ")+(names.length>max?" and "+(names.length-max)+" more":"");
const unique=a=>[...new Set(a.filter(Boolean))];

/** Rows of a feature answer, or {error}. A feature list is required: an exception page or an empty body is not "nothing found". */
async function rows(client,url,params){
  const r=await getJson(client,url+"?"+new URLSearchParams(params),{maxBytes:512*1024,ttl:DAY});
  if(r.error)return{error:r.error};
  if(r.json?.type!=="FeatureCollection"||!Array.isArray(r.json.features))return{error:"the map service answered without a feature list"};
  return{rows:r.json.features.map(f=>f.properties||{})};
}
const wkt=l=>"POINT("+l.x.toFixed(2)+" "+l.y.toFixed(2)+")";
const water=(client,layer,l,m)=>rows(client,WATER,{service:"WFS",version:"1.1.0",request:"GetFeature",typeName:layer,outputFormat:"application/vnd.geo+json",geometryName:"NONE",maxFeatures:"50",
  exp_filter:"intersects($geometry,"+(m?"buffer(geom_from_wkt('"+wkt(l)+"'),"+m+")":"geom_from_wkt('"+wkt(l)+"')")+")"});
const urban=(client,layer,l,props,m)=>rows(client,URBAN,{service:"WFS",version:"2.0.0",request:"GetFeature",typeNames:layer,outputFormat:"application/json",propertyName:props,count:"50",
  cql_filter:m?"DWITHIN(GEOMETRY,SRID=31370;"+wkt(l)+","+m+",meters)":"INTERSECTS(GEOMETRY,SRID=31370;"+wkt(l)+")"});

const HAZARD=[["T25","high","about once in 25 years"],["T100","medium","about once in 100 years"],["T1000","low","about once in 1,000 years"]];
/** The most severe class among the zones: [class, English level, meaning]. An unknown class is reported as such, not dropped. */
export function worstHazard(found){
  if(!found.length)return null;
  return HAZARD.find(([c])=>found.some(r=>r.class===c))||["?","unclassified","class not recognised"];
}
async function flood(client,l){
  const [at,near,rain,river]=await Promise.all([water(client,"flood_hazardmap_combined_2025",l),water(client,"flood_hazardmap_combined_2025",l,NEAR_FLOOD_M),
    water(client,"flood_hazardmap_pluvial_2025",l,NEAR_FLOOD_M),water(client,"flood_hazardmap_fluvial_2025",l,NEAR_FLOOD_M)]);
  if(at.error||near.error)return{error:"The Brussels flood map did not answer ("+(at.error||near.error)+"), so nothing can be said about flooding here. Try again in a minute."};
  const here=worstHazard(at.rows),around=worstHazard(near.rows),facts=[];
  const say=h=>h[1]+" flood hazard zone ("+h[2]+")";
  if(here)facts.push("The address point is in a "+say(here)+" on the official 2025 Brussels flood hazard map.");
  else facts.push("The address point is not in a flood hazard zone of the official 2025 Brussels map (floods expected up to about once in 1,000 years).");
  const worse=around&&(!here||HAZARD.findIndex(h=>h[0]===around[0])<HAZARD.findIndex(h=>h[0]===here[0]));
  if(worse)facts.push("Within "+NEAR_FLOOD_M+" m, often the street, the map does show a "+say(around)+".");
  else if(!around)facts.push("No flood hazard zone within "+NEAR_FLOOD_M+" m either.");
  const causes=[...(rain.rows?.length?["heavy rain running off"]:[]),...(river.rows?.length?["a river overflowing"]:[])];
  if(around&&causes.length)facts.push("Cause on the map: "+causes.join(" and ")+".");
  facts.push("Based on models, with sewer overflow only partly included. The map has no legal force, and basements can flood outside the zones.");
  return{key_facts:facts,complete:!(rain.error||river.error),provenance:{source:"Bruxelles Environnement / Leefmilieu Brussel, flood hazard map 2025",licence:"no conditions apply",
    url:"https://environnement.brussels/citoyen/documentation-et-outils/etat-des-lieux-de-lenvironnement/inondations-et-impermeabilisation-des-sols",
    citation:"Bruxelles Environnement, Aléa d'inondation 2025 (combinée), consulted "+today()+"."}};
}

export const ZONES=Object.freeze({AfZHabitat:"typical residential area",AfZHabPredResid:"mainly residential area",AfZMixite:"mixed-use area",AfZFMixite:"high mixed-use area",AfZAdmin:"office area",
  AfZIndustrie:"urban industry area",AfZTransPort:"port and transport area",AfZEntrMilUrb:"enterprise area in an urban setting",AfZEquipt:"area for public or community facilities",AfZir:"area of regional interest",
  AfZResFonc:"land reserve area",AfZChFer:"railway area",AfZParc:"park area",AfZParcKR:"royal domain",AfZVerte:"green area",AfZBio:"green area of high biological value",AfZForest:"forest area",AfZAgric:"agricultural area",
  AfZSport:"open-air sports or leisure area",AfZCimetiere:"cemetery area",AfEau:"water"});
const zoneName=p=>(ZONES[p.AFFECTATION]||"zone")+" ("+[p.NAME_FR,p.NAME_NL].filter(Boolean).join(" / ")+")";
async function zoning(client,l){
  const props="AFFECTATION,NAME_FR,NAME_NL,URL_P_FR",failed=e=>({error:"The Brussels land-use plan did not answer ("+e+"). Try again in a minute."});
  let r=await urban(client,"PERSPECTIVE:A10_AF_AFFECT",l,props),near=false;
  if(r.error)return failed(r.error);
  if(!r.rows.length){near=true;r=await urban(client,"PERSPECTIVE:A10_AF_AFFECT",l,props,NEAR_ZONE_M);if(r.error)return failed(r.error)}
  const names=unique(r.rows.map(zoneName)),rules=unique(r.rows.map(p=>p.URL_P_FR)).find(u=>/^https:\/\//.test(u));
  const facts=[!names.length?"The land-use plan shows no zone at this point or within "+NEAR_ZONE_M+" m. Streets and squares are left blank on the plan.":
    near?"The point falls outside the coloured zones, usually on a street. Within "+NEAR_ZONE_M+" m the regional land-use plan (PRAS / GBP) shows: "+names.join("; ")+".":
    "Regional land-use plan (PRAS / GBP): "+names.join("; ")+"."];
  facts.push("Not checked here: local plans (PPAS / BBP), the plan's overlay zones, municipal building rules and permits already granted. The municipality's planning information document (renseignements urbanistiques) covers those.");
  return{key_facts:facts,provenance:{source:"perspective.brussels, regional land-use plan (PRAS / GBP), via urban.brussels",licence:"CC BY 4.0",url:rules||"https://perspective.brussels/fr/outils-de-planification/pras",
    citation:"perspective.brussels, Plan régional d'affectation du sol (PRAS), via urban.brussels, consulted "+today()+"."}};
}

async function heritage(client,l){
  const props="ID_DOSSIER,BENAMING_FR,TYPE_VRIJWARING_FR,BESCHERMD_ALS_FR,DATUM_AG1,DATUM_AG2";
  const [own,area,unesco,legal]=await Promise.all([urban(client,"URBAN_DCH_IBH:Heritage",l,props),urban(client,"URBAN_DCH_IBH:Protection_area",l,props),urban(client,"URBAN_DCH_IBH:Protection_area_UNESCO",l,"NOM_FR"),
    urban(client,"URBAN_DCH_IBH:Irismonument_legal_inventory",l,"NOM_FR,STREET_FR,NUMBER,URL_FR,LEGAL",NEAR_INVENTORY_M)]);
  if(own.error)return{error:"The Brussels heritage register did not answer ("+own.error+"), so nothing can be said about protection here. Try again in a minute."};
  const facts=[],opened=own.rows.filter(p=>/AG1$/.test(p.TYPE_VRIJWARING_FR||"")),fixed=own.rows.filter(p=>!opened.includes(p));
  if(fixed.length)facts.push("Legally protected heritage at this point: "+listed(unique(fixed.map(p=>p.BENAMING_FR)))+(fixed.length===1&&fixed[0].DATUM_AG2?" (decision of "+String(fixed[0].DATUM_AG2).slice(0,10)+")":"")+". Works that change it need permission under Brussels heritage law.");
  if(opened.length)facts.push("A protection procedure has been opened for "+listed(unique(opened.map(p=>p.BENAMING_FR)))+".");
  if(!own.rows.length)facts.push("No protected monument, ensemble or site at this point in the Brussels register.");
  const files=new Set(own.rows.map(p=>p.ID_DOSSIER)),around=unique((area.rows||[]).filter(p=>!files.has(p.ID_DOSSIER)).map(p=>p.BENAMING_FR));
  if(around.length)facts.push("Inside the protection area of nearby protected heritage: "+listed(around)+". Works visible from it can be subject to extra rules.");
  const world=unique((unesco.rows||[]).map(p=>p.NOM_FR));if(world.length)facts.push("In a UNESCO World Heritage area on the register's map: "+listed(world)+".");
  const inv=unique((legal.rows||[]).map(p=>p.NOM_FR||[p.STREET_FR,p.NUMBER].filter(Boolean).join(" ")));
  if(inv.length)facts.push("On the legal inventory within "+NEAR_INVENTORY_M+" m: "+listed(inv,4)+". This may be the building next door. Being listed can bring extra heritage advice in a permit procedure.");
  const missing=[area.error&&"protection areas",unesco.error&&"UNESCO areas",legal.error&&"the legal inventory"].filter(Boolean);
  if(missing.length)facts.push("Not checked, because the source did not answer: "+missing.join(", ")+".");
  return{key_facts:facts,complete:!missing.length,provenance:{source:"urban.brussels, register of protected heritage and legal inventory",licence:"CC BY 4.0",url:"https://monument.heritage.brussels/",
    citation:"urban.brussels, Direction du Patrimoine culturel, consulted "+today()+"."}};
}
export const BRUSSELS_TOPICS=Object.freeze({flood,zoning,heritage});

/** One card for a place in Brussels, in the shape of an answer tool. */
export async function brusselsAnswer(topic,args,{fetchImpl,sourceCache,assets=null}){
  const client=makeDovClient({fetchImpl,sourceCache,hosts:BRUSSELS_HOSTS,maxRequests:12});
  const where=await resolveLocation(client,args,{area:"belgium"});if(where.error)return{error:where.error};
  const inside=await urban(client,"URBAN_DUP:Public_space_Regional_boundary",where.loc,"ID");
  const l=where.loc,{x,y,geocoded,...rest}=l,location={...rest,x_lambert72:x,y_lambert72:y};
  if(inside.error)return{located:true,location,error:"The Brussels regional boundary could not be checked ("+inside.error+"). Try again in a minute."};
  if(!inside.rows.length)return{outside_brussels:true,location,error:"This point is outside the Brussels-Capital Region."};
  const [out,place]=await Promise.all([BRUSSELS_TOPICS[topic](client,l),assets?placeContext(client,assets,l).catch(()=>null):null]);
  return out.error?{...out,located:true,location}:{key_facts:out.key_facts,region:"Brussels-Capital Region",complete:out.complete,location,...(place?{place}:{}),provenance:out.provenance};
}
