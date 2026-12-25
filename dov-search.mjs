// search_subsurface: find DOV records by area and attributes ("boreholes deeper than 100 m in Merelbeke-Melle", "wells in the Brussel
// sand with quality data near this address", "the largest groundwater permits in Mol"), the query style pydov offers, answered here
// with server-side filtering and sorting so only the requested top N rows travel.
//
// Every filter is built from validated numbers, dates, enumerations and codes; no caller text reaches a CQL filter. A municipality is
// matched with its official 2025 boundary (Digitaal Vlaanderen VRBG2025, generalised to 100 m), sent to DOV as the spatial filter:
// DOV's own municipality labels are missing on many records and still use pre-merger names.
import { _dov, GEO_ORIGIN, permitAggregate, countEvidence, recordDistance } from "./dov.mjs";
import { municipalitySummary } from "./statbel.mjs";
const {wfsQuery,getJson,resolveLocation,verifyDovCoverage,codeList,clean,num,round,provenance,byDistance,present,NEARBY,PERMIT_PROPS,PERMIT_IDENTITY_PROPS,permitView,SOIL_LOC_PROPS,soilLocView,fmtM3,DAY,HOUR,MAX_POINTS}=_dov;

export const SEARCH_LIMIT={default:10,max:25},SEARCH_RADIUS={default:1000,min:25,max:5000};
const MAX_WKT=6000;
const PURPOSES={geological:"Geologisch onderzoek",geotechnical:"Geotechnisch onderzoek",groundwater_abstraction:"Grondwaterwinning",dewatering:"Drainage en bemaling",
  hydrogeological:"Hydrogeologisch onderzoek",geothermal:"Geothermie",groundwater_monitoring:"Grondwatermonitoring",energy_exploration:"Exploratie energie bronnen",contaminated_site_monitoring:"Monitoring vervuilde sites"};
const nb=k=>NEARBY.find(n=>n.key===k);
export const TYPES={
  boreholes:{layer:"dov-pub:Boringen",props:nb("boreholes").props,map:nb("boreholes").map,depth:"diepte_tot_m",date:"datum_aanvang",dataset:"Boringen",
    sorts:{deepest:"diepte_tot_m DESC",newest:"datum_aanvang DESC",oldest:"datum_aanvang ASC"},defaultSort:"deepest"},
  cpts:{layer:"dov-pub:Sonderingen",props:nb("cone_penetration_tests").props,map:nb("cone_penetration_tests").map,depth:"diepte_tot_m",date:"datum_aanvang",dataset:"Sonderingen",
    sorts:{deepest:"diepte_tot_m DESC",newest:"datum_aanvang DESC",oldest:"datum_aanvang ASC"},defaultSort:"deepest"},
  groundwater_wells:{layer:"gw_meetnetten:grondwaterlocaties",props:nb("groundwater_wells").props,map:nb("groundwater_wells").map,depth:"onderkant_filter_m",date:"peilmetingen_tot",dataset:"Grondwatermeetnetten",
    sorts:{deepest:"onderkant_filter_m DESC",newest:"peilmetingen_tot DESC",oldest:"peilmetingen_van ASC"},defaultSort:"newest"},
  groundwater_permits:{layer:"gw_vergunningen:huidige_verg",props:PERMIT_PROPS,map:p=>permitView(p,null),depth:"vergunde_diepte_m",date:"van_datum_termijn",dataset:"Grondwatervergunningen (huidige)",
    xy:["installatie_X_mL72","installatie_Y_mL72"],sorts:{largest:"vergund_jaardebiet DESC",deepest:"vergunde_diepte_m DESC",newest:"van_datum_termijn DESC"},defaultSort:"largest"},
  soil_profiles:{layer:"bodem:bodemlocaties",props:SOIL_LOC_PROPS,map:p=>soilLocView(p,null),date:"Datum",dataset:"Bodemlocaties",
    sorts:{most_described:"Aantal_observaties DESC",newest:"Datum DESC",oldest:"Datum ASC"},defaultSort:"most_described"}
};
const SORT_FIELD=s=>s.split(" ")[0];
// Accept partial reporting dates, but never invent dates such as February 31.
export function isDate(s){
  if(typeof s!=="string"||!/^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?$/.test(s))return false;
  const [year,month="01",day="01"]=s.split("-").map(Number);
  return year>=1000&&month>=1&&month<=12&&day>=1&&day<=new Date(Date.UTC(year,month,0)).getUTCDate();
}
export function fullDate(s,end=false){
  const [year,month]=s.split("-").map(Number);
  if(s.length===4)return s+(end?"-12-31":"-01-01");
  if(s.length===7)return s+"-"+(end?String(new Date(Date.UTC(year,month,0)).getUTCDate()).padStart(2,"0"):"01");
  return s;
}

// ---------- area: municipality boundary as WKT ----------
function ringsToWkt(geom){
  const polys=geom?.type==="Polygon"?[geom.coordinates]:geom?.type==="MultiPolygon"?geom.coordinates:null;if(!polys)return null;
  const fmt=(rings,step)=>"MULTIPOLYGON("+polys.map(rs=>"("+rs.map(r=>{
    const pts=step>1?r.filter((_,i)=>i%step===0||i===r.length-1):r;   // keep the ring closed
    return"("+pts.map(([a,b])=>Math.round(a)+" "+Math.round(b)).join(",")+")"}).join(",")+")").join(",")+")";
  // GeoServer reads the filter from the URL: thin out vertices until it fits (a 100 m generalised boundary rarely needs it)
  for(let step=1;step<=16;step*=2){const w=fmt(polys,step);if(w.length<=MAX_WKT)return w}
  return null;
}
async function municipalityArea(client,name,assets){
  const q=String(name||"").trim().slice(0,80);if(!q)return{error:"municipality is empty."};
  // Resolve the user's municipality independently: the geocoder's top hit can be a street or business in another town.
  // Statbel knows French names and 2025 mergers; both that identity and the returned boundary's NIS code must agree.
  const expected=assets?await municipalitySummary(assets,q):null;
  if(assets&&(!expected||expected.region!=="Vlaams Gewest"))
    return{error:"Municipality '"+q+"' is not a municipality in Flanders."};
  // A reviewed place has its code, so its boundary is read by that code. The geocoder is fuzzy: it took 'Bruges' to Molenbeek and did not know 'Ghent'.
  if(expected?.nis_code){
    const r=await getJson(client,GEO_ORIGIN+"/VRBG2025/wfs?"+new URLSearchParams({service:"WFS",version:"2.0.0",request:"GetFeature",typeNames:"VRBG2025:RefgemG100",outputFormat:"application/json",
      srsName:"EPSG:31370",count:"1",cql_filter:"NISCODE='"+String(expected.nis_code).replace(/\D/g,"")+"'"}),{maxBytes:512*1024,ttl:30*DAY});
    const f=r.json?.features?.[0],ok=f&&String(f.properties?.NISCODE)===String(expected.nis_code),wkt=ok?ringsToWkt(f.geometry):null;
    if(!wkt)return{error:"The boundary of "+expected.municipality+" could not be read"+(r.error?": "+r.error:"")+"."};
    const current=f.properties.NAAM;
    return{cql:`INTERSECTS(geom,${wkt})`,area:clean({municipality:current,nis_code:f.properties.NISCODE,asked:q!==current?q:null,boundary:"official 2025 boundary (VRBG2025), generalised to 100 m"})};
  }
  // The geolocation service resolves Dutch names and old (pre-merger) names to the current municipality
  const g=await getJson(client,GEO_ORIGIN+"/geolocation/v4/Location?"+new URLSearchParams({q,c:"1"}),{maxBytes:64*1024,ttl:7*DAY});
  const hit=g.json?.LocationResult?.[0];
  if(g.error||!hit?.Municipality)return{error:"Municipality '"+q+"' not found in Flanders."+(g.error?" ("+g.error+")":"")};
  const current=hit.Municipality;
  // Offline/no-assets callers still fail closed on unrelated fuzzy geocoding matches.
  const fold=s=>String(s).normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"");
  if(!expected&&fold(current)!==fold(q)&&!fold(current).split("-").includes(fold(q)))
    return{error:"Municipality '"+q+"' could not be verified (geocoder matched '"+current+"')."};
  const r=await getJson(client,GEO_ORIGIN+"/VRBG2025/wfs?"+new URLSearchParams({service:"WFS",version:"2.0.0",request:"GetFeature",typeNames:"VRBG2025:RefgemG100",outputFormat:"application/json",
    srsName:"EPSG:31370",count:"1",cql_filter:"NAAM='"+current.replace(/'/g,"''")+"'"}),{maxBytes:512*1024,ttl:30*DAY});
  const f=r.json?.features?.[0];
  if(expected&&f&&String(f.properties?.NISCODE)!==String(expected.nis_code))
    return{error:"Municipality '"+q+"' did not match the registered NIS code (geocoder returned '"+current+"')."};
  const wkt=f?ringsToWkt(f.geometry):null;
  if(!wkt)return{error:"The boundary of "+current+" could not be read"+(r.error?": "+r.error:"")+"."};
  return{cql:`INTERSECTS(geom,${wkt})`,area:clean({municipality:current,nis_code:f.properties?.NISCODE,asked:q!==current?q:null,boundary:"official 2025 boundary (VRBG2025), generalised to 100 m"})};
}

// ---------- filters ----------
async function filtersFor(client,type,T,a,applied){
  const c=[];
  const minD=num(a.min_depth_m),maxD=num(a.max_depth_m);
  if((minD!==null||maxD!==null)&&!T.depth)return{error:"min_depth_m/max_depth_m do not apply to "+type+"."};
  if((minD!==null&&minD<0)||(maxD!==null&&maxD<0))return{error:"depth bounds must be non-negative metres."};
  if(minD!==null&&maxD!==null&&minD>maxD)return{error:"min_depth_m must be at most max_depth_m."};
  if(minD!==null){c.push(`${T.depth}>=${minD}`);applied.min_depth_m=minD}
  if(maxD!==null){c.push(`${T.depth}<=${maxD}`);applied.max_depth_m=maxD}
  for(const [k,end] of [["date_from",false],["date_to",true]]){
    if(a[k]===undefined||a[k]===null||a[k]==="")continue;
    if(!isDate(a[k]))return{error:k+" must be YYYY, YYYY-MM or YYYY-MM-DD."};
    c.push(`${T.date}${end?"<=":">="}'${fullDate(a[k],end)}'`);applied[k]=a[k];
  }
  if(a.date_from&&a.date_to&&isDate(a.date_from)&&isDate(a.date_to)&&fullDate(a.date_from,false)>fullDate(a.date_to,true))return{error:"date_from must be on or before date_to."};
  if(a.purpose!==undefined){
    if(type!=="boreholes")return{error:"purpose applies to boreholes only."};
    const d=PURPOSES[a.purpose];if(!d)return{error:"purpose must be one of: "+Object.keys(PURPOSES).join(", ")+"."};
    c.push(`doel='${d}'`);applied.purpose=a.purpose;
  }
  if(a.with_stratigraphy===true){if(type!=="boreholes")return{error:"with_stratigraphy applies to boreholes only."};c.push("(formele_stratigrafie=true OR hydrogeologische_stratigrafie=true OR quartaire_stratigrafie=true)");applied.with_stratigraphy=true}
  if(a.cpt_method!==undefined){
    if(type!=="cpts")return{error:"cpt_method applies to cpts only."};
    if(a.cpt_method==="electric")c.push("sondeermethode='continu elektrisch'");else if(a.cpt_method==="mechanical")c.push("sondeermethode LIKE '%mechanisch%'");else return{error:"cpt_method must be electric or mechanical."};
    applied.cpt_method=a.cpt_method;
  }
  if(a.with_quality_data===true){if(type!=="groundwater_wells")return{error:"with_quality_data applies to groundwater_wells only."};c.push("kwaliteitsmetingen_van IS NOT NULL");applied.with_quality_data=true}
  if(a.with_lab_data===true){if(type!=="soil_profiles")return{error:"with_lab_data applies to soil_profiles only."};c.push("Aantal_monsters>0");applied.with_lab_data=true}
  const minV=num(a.min_annual_m3);
  if(minV!==null){if(type!=="groundwater_permits")return{error:"min_annual_m3 applies to groundwater_permits only."};c.push(`vergund_jaardebiet>=${Math.max(0,minV)}`);applied.min_annual_m3=minV}
  if(a.aquifer!==undefined&&a.aquifer!==""){
    const field=type==="groundwater_wells"?"Aquifer_HCOVv2":type==="groundwater_permits"?"aquifer_HCOVv2_vergunning":null;
    if(!field)return{error:"aquifer applies to groundwater_wells and groundwater_permits."};
    // an HCOV code (A0620; A06 for the whole system) or words from the unit name ("Brussel", "Krijt"), resolved with DOV's code list
    const s=String(a.aquifer).trim();let codes,matchMode;
    // HCOV has fixed-width codes; trailing zeroes are part of the identifier.
    // Only an explicitly abbreviated code requests descendants.
    if(/^A\d{2,4}$/i.test(s)){codes=[s.toUpperCase()];matchMode=s.length===5?"exact_code":"code_prefix"}
    else{
      const words=s.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g,"").split(/[^a-z0-9]+/).filter(w=>w.length>=3).slice(0,4);
      const list=await codeList(client,"HydrogeologischeStratigrafieDataCodes","AquiferHCOVv2EnumType");
      if(!list)return{error:"DOV's aquifer code list could not be read; pass an HCOV code such as A0620."};
      codes=[...list].filter(([k,n])=>{if(!/^A\d{4}$/.test(k))return false;const t=n.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g,"");return words.length&&words.every(w=>t.includes(w))}).map(([k])=>k);
      if(codes.length>12)return{error:"Aquifer name matches more than 12 codes; use a more specific name or an explicit HCOV prefix."};
      matchMode="name_exact_codes";
      if(!codes.length)return{error:"No HCOV aquifer unit matches '"+s.slice(0,40)+"'. Use a code such as A0620 (Zand van Brussel) from subsurface_at_location."};
    }
    c.push("("+codes.map(k=>`${field} LIKE '${k}%'`).join(" OR ")+")");applied.aquifer=codes.join(", ");applied.aquifer_match=matchMode;
  }
  return{cql:c};
}

export async function searchSubsurface(client,args,{assets}={}){
  const a=args||{},asked=String(a.record_type||"").trim().toLowerCase().replace(/[\s-]+/g,"_"),type=Object.hasOwn(TYPES,asked)?asked:Object.hasOwn(TYPES,asked+"s")?asked+"s":a.record_type,T=Object.hasOwn(TYPES,type)?TYPES[type]:null;
  if(!T)return{error:"record_type must be one of: "+Object.keys(TYPES).join(", ")+"."};
  const limit=Math.min(SEARCH_LIMIT.max,Math.max(1,Math.round(num(a.limit)??SEARCH_LIMIT.default)));
  // Presence, not completeness, selects point mode. resolveLocation validates the pair.
  const hasPoint=a.address!=null||a.latitude!=null||a.longitude!=null||a.x_lambert72!=null||a.y_lambert72!=null;
  if(hasPoint&&a.municipality!=null)return{error:"Give either a municipality or a location (address or coordinates), not both."};
  if(a.radius_m!=null&&!hasPoint)return{error:"radius_m requires an address or coordinates."};
  const applied={};
  const f=await filtersFor(client,type,T,a,applied);if(f.error)return{error:f.error};
  let areaCql=null,area,pt=null,radius=null;
  if(a.municipality!=null){const m=await municipalityArea(client,a.municipality,assets);if(m.error)return{error:m.error};areaCql=m.cql;area=m.area}
  else if(hasPoint){
    const w=await resolveLocation(client,a);if(w.error)return{error:w.error};
    pt=w.loc;const coverage=await verifyDovCoverage(client,pt);if(coverage)return{...coverage,location:{latitude:pt.latitude,longitude:pt.longitude}};
    radius=Math.min(SEARCH_RADIUS.max,Math.max(SEARCH_RADIUS.min,Math.round(num(a.radius_m)??SEARCH_RADIUS.default)));
    areaCql=`DWITHIN(geom,POINT(${pt.x} ${pt.y}),${radius},meters)`;
    area=clean({location:clean({matched_address:pt.matched_address,latitude:pt.latitude,longitude:pt.longitude,x_lambert72:pt.x,y_lambert72:pt.y}),radius_m:radius});
  }else area={region:"Flemish Region (no area given)"};
  const sort=a.sort??(pt?"nearest":T.defaultSort);
  if(sort!=="nearest"&&!T.sorts[sort])return{error:"sort for "+type+" must be one of: "+["nearest",...Object.keys(T.sorts)].join(", ")+"."};
  if(sort==="nearest"&&!pt)return{error:"sort 'nearest' needs an address or coordinates."};
  const parts=[...(areaCql?[areaCql]:[]),...f.cql];
  if(sort!=="nearest")parts.push(SORT_FIELD(T.sorts[sort])+" IS NOT NULL");   // DOV sorts empty values first
  const cql=parts.join(" AND ")||"INCLUDE";
  const [xf,yf]=T.xy||["X_mL72","Y_mL72"];
  let rows,outer,nearestVerified=null,rankedRecords=null,rankingRadius=null,refinementAttempts=0,unrankableRecords=null;
  if(sort==="nearest"){
    outer=await wfsQuery(client,T.layer,{props:T.props,cql,count:MAX_POINTS,ttl:6*HOUR});if(outer.error)return{error:outer.error};
    let best=byDistance(outer.rows,pt.x,pt.y,radius,xf,yf);
    nearestVerified=outer.complete&&best.length===outer.rows.length;
    rankingRadius=radius;rankedRecords=best.length;unrankableRecords=outer.rows.length-best.length;
    // A complete inner circle containing at least limit records proves the
    // requested nearest set without reading every record in the outer circle.
    // Preserve all attribute filters and the original count. Never claim a
    // proof from an unknown count, inconsistent coordinates or a partial page.
    let candidateRadius=radius;
    while(!nearestVerified&&best.length>=limit&&refinementAttempts<3){
      const innerRadius=Math.max(1,Math.min(candidateRadius-1,Math.ceil(best[limit-1].d)+1));
      if(innerRadius>=candidateRadius||best[limit-1].d>innerRadius)break;
      refinementAttempts++;
      const innerCql=[`DWITHIN(geom,POINT(${pt.x} ${pt.y}),${innerRadius},meters)`,...f.cql].join(" AND ");
      const inner=await wfsQuery(client,T.layer,{props:T.props,cql:innerCql,count:MAX_POINTS,ttl:6*HOUR});
      if(inner.error)break;
      const ranked=byDistance(inner.rows,pt.x,pt.y,innerRadius,xf,yf);
      // A stale or inconsistent inner query must not certify an outer count.
      if(outer.matched!==null&&(inner.matched!==null&&inner.matched>outer.matched||inner.rows.length>outer.matched))break;
      if(ranked.length>=limit&&ranked[limit-1].d<=best[limit-1].d+1){
        best=ranked;rankingRadius=innerRadius;rankedRecords=ranked.length;unrankableRecords=inner.rows.length-ranked.length;
        nearestVerified=inner.complete&&ranked.length===inner.rows.length&&ranked[limit-1].d<=innerRadius;
      }else break;
      candidateRadius=innerRadius;
    }
    rows=best.slice(0,limit).map(o=>({distance_m:Math.round(o.d),...T.map(o.p)}));
  }else{
    outer=await wfsQuery(client,T.layer,{props:T.props,cql,count:limit,ttl:6*HOUR,sortBy:T.sorts[sort]});if(outer.error)return{error:outer.error};
    rows=outer.rows.map(p=>{const d=pt?recordDistance(p,pt.x,pt.y,xf,yf):null;return {...(d!==null?{distance_m:Math.round(d)}:{}),...T.map(p)}});
  }
  const matched=outer.matched;
  // Match the exact result query, including any sort-field availability filter.
  let summary=null;
  if(type==="groundwater_permits"&&(matched===null||matched>0)){
    if(matched===null)summary={aggregation_complete:false,aggregation_note:"Licensed volume total withheld: matching source count is unknown."};
    else if(matched>MAX_POINTS)summary={aggregation_complete:false,aggregation_note:"Licensed volume total withheld: too many matching source records to check additivity."};
    else{
      const all=await wfsQuery(client,T.layer,{props:PERMIT_IDENTITY_PROPS,cql,count:MAX_POINTS,ttl:6*HOUR});
      if(all.error)summary={aggregation_complete:false,aggregation_note:"Licensed volume total withheld: full result query unavailable."};
      else if(all.matched!==matched||!all.complete)summary={aggregation_complete:false,aggregation_note:"Licensed volume total withheld: complete matching source count did not reconcile between queries."};
      else summary=permitAggregate(all.rows,all.matched);
    }
  }
  const where=area.municipality?"in "+area.municipality:area.radius_m?"within "+area.radius_m+" m":"in Flanders";
  const facts=[(matched===null?"At least "+outer.rows.length:matched)+" "+(type==="groundwater_permits"?"groundwater permit records":type.replace(/_/g," "))+" "+where+(Object.keys(applied).length?" matching "+Object.entries(applied).map(([k,v])=>k+"="+v).join(", "):"")+"; showing "+rows.length+" by "+(sort==="nearest"&&!nearestVerified?"distance among retrieved rankable records":sort.replace(/_/g," "))+ "."+(matched===null?" Total matching count is unknown.":"")];
  if(sort==="nearest"&&!nearestVerified)facts.push("A closer unranked record may exist; the nearest set could not be verified.");
  // name the first records, so the answer says what was found and not only how many
  const told=rows.slice(0,3).map(r=>{const d=[r.depth_m!=null&&r.depth_m+" m deep",r.screen_bottom_m!=null&&"screen bottom at "+r.screen_bottom_m+" m",r.aquifer,r.date,r.levels&&"water levels "+r.levels,r.licensed_m3_per_year!=null&&fmtM3(r.licensed_m3_per_year)+" a year",
    r.distance_m!=null&&r.distance_m+" m away"].filter(Boolean);return r.id&&d.length?r.id+" ("+d.join(", ")+")":null}).filter(Boolean);
  if(told.length)facts.push("First "+(told.length===1?"record":told.length+" records")+": "+told.join("; ")+".");
  if(summary?.aggregation_complete)facts.push("Sum of published annual maxima "+where+": "+fmtM3(summary.licensed_m3_per_year)+" a year"+(summary.by_aquifer[0]?", mostly from "+summary.by_aquifer[0].aquifer:"")+".");
  else if(summary)facts.push(summary.aggregation_note);
  return {...clean({key_facts:facts,record_type:type,area,filters:applied,sort,results:rows,summary,
    ...(sort==="nearest"?{nearest_verified:nearestVerified,ranking_radius_m:rankingRadius,distance_ranked_records:rankedRecords,unrankable_records:unrankableRecords,refinement_attempts:refinementAttempts}:{}),
    note:(sort==="nearest"?(nearestVerified?(rankingRadius<radius?"Nearest set verified in a complete "+rankingRadius+" m inner circle; count still describes the original radius. ":""):"Nearest among retrieved rankable records only; use a smaller radius_m. "):"")+
      (matched===null?"The source did not establish the matching count; count_lower_bound is the retrieved row count. ":"count is every matching DOV record satisfying the area and filters. ")+
      (sort!=="nearest"?"Records without the sort field are excluded. ":"")+
      (type==="groundwater_permits"?"Follow each permit URL for the source record. Annual, daily and project limits are different quantities; they are not actual abstraction. Names of private persons are withheld.":"Use get_subsurface_record with a result id for details; the DOV page of any id is https://www.dov.vlaanderen.be/data/<id>."),
    provenance:provenance([T.dataset,...(area.municipality?["Voorlopig referentiebestand gemeentegrenzen 2025 (Digitaal Vlaanderen)"]:[])].sort(),{geocoded:pt?.geocoded===true})}),...countEvidence(outer)};
}
